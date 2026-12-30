import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prepvox/db';
import {
  QuestionGraph,
  ResumeProfile,
  interviewerPrompt,
  type ClientMessage,
  type QuestionNode,
  type ServerMessage,
  type SessionMode,
  type TranscriptTurn,
} from '@prepvox/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { Llm } from '../llm';
import { closingLine, decideMove, openingLine, type Move } from './controller';
import { GRACE_MS, completeSession, goLive, plannedEnd, toTurn } from './lifecycle';
import type { LiveStore } from './store';

type RunnerDeps = {
  db: PrismaClient;
  llm: Llm | null;
  store: LiveStore;
  log: FastifyBaseLogger;
  onCompleted: (sessionId: string) => void;
};

const loadSession = (db: PrismaClient, id: string) =>
  db.interviewSession.findUnique({ where: { id }, include: { blueprint: { include: { resume: true } } } });
type Loaded = NonNullable<Awaited<ReturnType<typeof loadSession>>>;

/** Runs one live interview over one connection. A reconnect creates a new runner. */
export class InterviewRunner {
  private turns: TranscriptTurn[] = [];
  private queue: Promise<void> = Promise.resolve();
  private deadline: NodeJS.Timeout | undefined;
  private finished = false;
  private readonly nodes: QuestionNode[];
  private readonly name: string;

  private constructor(
    private readonly deps: RunnerDeps,
    private readonly session: Loaded,
    private readonly startedAt: number,
    private readonly send: (message: ServerMessage) => void,
  ) {
    this.nodes = QuestionGraph.parse(session.blueprint.questionGraphJson).nodes;
    this.name = ResumeProfile.parse(session.blueprint.resume.parsedJson).name;
  }

  static async open(deps: RunnerDeps, sessionId: string, send: (m: ServerMessage) => void): Promise<InterviewRunner | null> {
    let session = await loadSession(deps.db, sessionId);
    if (session?.status === 'CREATED') {
      await goLive(deps.db, sessionId, new Date());
      session = await loadSession(deps.db, sessionId);
    }
    if (session?.status !== 'LIVE' || !session.startedAt) return null;
    return new InterviewRunner(deps, session, session.startedAt.getTime(), send);
  }

  start(): void {
    this.enqueue(async () => {
      this.turns = (await this.deps.store.get(this.session.id)) ?? (await this.loadTurns());
      this.send({ type: 'ready', transcript: this.turns, remainingMs: this.remainingMs() });
      if (!this.turns.length) {
        const { targetRole, durationMin, isDrill } = this.session.blueprint;
        const first = this.nodes[0]!;
        await this.say(openingLine(this.name, targetRole, durationMin, isDrill, this.nodes), first.id);
      } else if (this.turns.at(-1)!.role === 'CANDIDATE') {
        // The connection dropped before the interviewer could answer.
        await this.reply();
      }
    });
    const untilHardStop = Math.max(0, plannedEnd(this.session) + GRACE_MS - Date.now());
    this.deadline = setTimeout(() => this.enqueue(() => this.close(true)), untilHardStop);
  }

  handle(message: ClientMessage): void {
    switch (message.type) {
      case 'ping':
        return this.send({ type: 'pong' });
      case 'set_mode':
        return this.enqueue(() => this.setMode(message.mode));
      case 'end':
        return this.enqueue(() => this.close(false));
      case 'candidate_turn':
        return this.enqueue(async () => {
          // Already recorded: the client resent it after losing the connection.
          if (this.turns.some((t) => t.id === message.id)) return;
          const questionNodeId = this.turns.at(-1)?.questionNodeId ?? null;
          await this.record({
            id: message.id,
            role: 'CANDIDATE',
            content: message.text,
            questionNodeId,
            audioMeta: message.audioMeta,
          });
          await this.reply();
        });
    }
  }

  dispose(): void {
    clearTimeout(this.deadline);
    this.finished = true;
  }

  /** One step at a time, so quick messages cannot interleave turns. */
  private enqueue(work: () => Promise<void>): void {
    this.queue = this.queue.then(async () => {
      if (this.finished) return;
      try {
        await work();
      } catch (err) {
        this.deps.log.error({ err, sessionId: this.session.id }, 'live interview step failed');
        await this.deps.store.delete(this.session.id);
        this.send({ type: 'error', message: 'We lost our place for a moment. Reconnecting.', recoverable: true });
      }
    });
  }

  private remainingMs(): number {
    return Math.max(0, plannedEnd(this.session) - Date.now());
  }

  private async reply(): Promise<void> {
    this.send({ type: 'thinking' });
    const move = decideMove({
      nodes: this.nodes,
      turns: this.turns,
      remainingMs: this.remainingMs(),
      candidateName: this.name,
    });
    if (move.action === 'WRAP_UP') return this.close(true);
    const turnId = randomUUID();
    const text = await this.phrase(move, turnId);
    // The connection dropped while thinking. Whoever reconnects gets a fresh reply, so do not record two.
    if (this.finished) return;
    await this.say(text, move.node.id, { id: turnId });
  }

  /** Streams the model's wording, falling back to the prepared line if it fails. */
  private async phrase(move: Move, turnId: string): Promise<string> {
    if (!this.deps.llm || !move.directive) return move.fallback;
    const { targetRole, difficulty } = this.session.blueprint;
    const prompt = interviewerPrompt({
      candidateName: this.name,
      targetRole,
      difficulty,
      directive: move.directive,
      node: move.node,
      recentTurns: this.turns.slice(-8),
      remainingMin: Math.round(this.remainingMs() / 60_000),
    });
    let text = '';
    try {
      for await (const part of this.deps.llm.stream(prompt)) {
        const clean = part.replace(/[*_#`]/g, '');
        text += clean;
        this.send({ type: 'interviewer_delta', turnId, text: clean });
        // The prompt asks for 45 words; stop a model that will not, or one nobody is listening to.
        if (text.length > 700 || this.finished) break;
      }
    } catch (err) {
      this.deps.log.warn({ err }, 'LLM reply failed; using the prepared line');
    }
    if (text.includes('?')) return text.trim();
    // Nothing usable, or cut off before the question: finish with the prepared one.
    const rest = text.trim() ? ` ${move.fallback}` : move.fallback;
    if (text.trim()) this.send({ type: 'interviewer_delta', turnId, text: rest });
    return (text.trim() + rest).trim();
  }

  private async say(content: string, questionNodeId: string | null, options: { id?: string; final?: boolean } = {}): Promise<void> {
    const turn = await this.record({
      id: options.id ?? randomUUID(),
      role: 'INTERVIEWER',
      content,
      questionNodeId,
      audioMeta: null,
    });
    this.send({ type: 'turn', turn, remainingMs: this.remainingMs(), final: options.final ?? false });
  }

  private async record(input: Omit<TranscriptTurn, 'timestampMs'>): Promise<TranscriptTurn> {
    const turn = { ...input, timestampMs: Date.now() - this.startedAt };
    const { audioMeta, ...columns } = turn;
    await this.deps.db.transcriptTurn.create({
      data: { ...columns, sessionId: this.session.id, audioMetaJson: audioMeta ?? Prisma.DbNull },
    });
    this.turns.push(turn);
    await this.deps.store.set(this.session.id, this.turns);
    return turn;
  }

  private async close(speak: boolean): Promise<void> {
    if (speak) await this.say(closingLine(this.name), null, { final: true });
    const completed = await completeSession(this.deps.db, this.session);
    await this.deps.store.delete(this.session.id);
    this.dispose();
    this.send({ type: 'ended' });
    if (completed) this.deps.onCompleted(this.session.id);
  }

  private async setMode(mode: SessionMode): Promise<void> {
    await this.deps.db.interviewSession.update({ where: { id: this.session.id }, data: { mode } });
  }

  private async loadTurns(): Promise<TranscriptTurn[]> {
    const rows = await this.deps.db.transcriptTurn.findMany({
      where: { sessionId: this.session.id },
      orderBy: { timestampMs: 'asc' },
    });
    return rows.map(toTurn);
  }
}
