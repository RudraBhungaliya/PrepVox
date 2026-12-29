'use client';

import type { Capabilities, SessionDto, TranscriptTurn } from '@prepvox/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type FormEvent } from 'react';
import { InterviewClient, type Snapshot } from '@/lib/interview-client';
import { Visualizer } from './visualizer';

export function InterviewRoom({ session, capabilities }: { session: SessionDto; capabilities: Capabilities }) {
  const router = useRouter();
  const [client, setClient] = useState<InterviewClient | null>(null);
  useEffect(() => {
    const created = new InterviewClient(session.id, capabilities, session.mode);
    setClient(created);
    return () => created.dispose();
  }, [session, capabilities]);

  return (
    <div className="bg-room flex min-h-dvh flex-col text-white [--color-pine:var(--color-marker)]">
      {client && <Room client={client} session={session} onEnded={() => router.push(`/report/${session.id}`)} />}
    </div>
  );
}

function Room({ client, session, onEnded }: { client: InterviewClient; session: SessionDto; onEnded: () => void }) {
  const s = useSyncExternalStore(client.subscribe, client.getSnapshot, client.getSnapshot);
  const [showTranscript, setShowTranscript] = useState(false);
  const ended = s.connection === 'ended';
  const goToReport = useRef(onEnded);
  goToReport.current = onEnded;
  useEffect(() => {
    if (ended) goToReport.current();
  }, [ended]);

  // Hold the space bar to talk, unless typing or focused on a control.
  useEffect(() => {
    if (!s.pushToTalk) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (event.code !== 'Space' || target.closest('button, input, textarea, a')) return;
      event.preventDefault();
      if (!event.repeat) client.hold(event.type === 'keydown');
    };
    const release = () => client.hold(false);
    addEventListener('keydown', onKey);
    addEventListener('keyup', onKey);
    addEventListener('blur', release);
    return () => {
      removeEventListener('keydown', onKey);
      removeEventListener('keyup', onKey);
      removeEventListener('blur', release);
    };
  }, [client, s.pushToTalk]);

  if (s.connection === 'idle') return <Lobby client={client} session={session} />;
  const question = s.partial || s.transcript.findLast((t) => t.role === 'INTERVIEWER')?.content;

  return (
    <>
      <header className="border-room-line flex items-center justify-between border-b px-5 py-4 text-sm">
        <span>{session.blueprint.isDrill ? 'Retry drill' : session.blueprint.targetRole}</span>
        <Timer endsAt={s.endsAt} />
      </header>
      <div className="flex flex-1 flex-col lg:flex-row">
        <main className="flex flex-1 flex-col items-center justify-center gap-6 px-5 py-8">
          <Visualizer state={s.state} level={client.level} />
          <p role="status" className="text-room-muted">
            {statusText(s)}
          </p>
          <p className={`max-w-2xl text-center leading-snug text-balance ${(question?.length ?? 0) > 160 ? 'text-xl' : 'text-2xl sm:text-3xl'}`} aria-live="polite">
            {question}
          </p>
          {s.mode === 'VOICE' ? <Heard client={client} s={s} /> : <TypeAnswer disabled={s.state !== 'LISTENING' || s.connection !== 'live'} onSend={(text) => client.sendText(text)} />}
          {s.connection === 'live' && s.state === 'LISTENING' && (
            <div className="flex flex-wrap justify-center gap-3">
              <Control onClick={() => client.sendText('Could you repeat the question?')}>Repeat question</Control>
              <Control onClick={() => client.sendText('Can I have a hint?')}>Ask for a hint</Control>
            </div>
          )}
          {s.notice && <p className="border-marker max-w-xl border-l-2 px-4 text-sm">{s.notice}</p>}
          {s.error && (
            <div role="alert" className="border-marker max-w-xl space-y-3 border-l-2 px-4">
              <p>{s.error}</p>
              {s.connection === 'lost' && <Control onClick={() => void client.join()}>Reconnect</Control>}
            </div>
          )}
        </main>
        {showTranscript && <Transcript turns={s.transcript} partial={s.partial} />}
      </div>
      <Controls client={client} s={s} showTranscript={showTranscript} toggleTranscript={() => setShowTranscript(!showTranscript)} />
    </>
  );
}

function statusText(s: Snapshot): string {
  if (s.connection === 'connecting') return 'Connecting';
  if (s.connection === 'reconnecting') return 'Reconnecting. Your answers are saved.';
  if (s.connection === 'lost') return 'Disconnected';
  if (s.connection === 'ended') return 'Interview finished';
  if (s.state === 'SPEAKING') return 'Speaking';
  if (s.state === 'THINKING') return 'Thinking';
  if (s.mode === 'TEXT_FALLBACK') return 'Your turn';
  if (s.muted) return 'You’re muted';
  if (s.pushToTalk && !s.holding) return 'Hold space or the talk button to answer';
  return s.sendingSoon ? 'Sending. Keep talking to add more.' : 'Listening';
}

function Lobby({ client, session }: { client: InterviewClient; session: SessionDto }) {
  const voice = session.mode === 'VOICE';
  const resuming = session.status === 'LIVE';
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-5 py-16">
      <h1 className="text-4xl font-semibold">{resuming ? 'Pick up where you left off' : 'Ready when you are'}</h1>
      <p className="text-room-muted mt-4">
        {voice
          ? 'Your browser will ask to use the microphone. Headphones help, and a pause of a couple of seconds sends your answer.'
          : 'Questions appear on screen and you type your answers.'}{' '}
        You can ask for a hint, a repeat or a moment to think. You have {session.blueprint.durationMin} minutes{resuming ? ' in total, and the clock is running' : ' from when you join'}.
      </p>
      <div className="mt-8 flex flex-wrap items-center gap-6">
        <button type="button" className="bg-marker text-ink rounded-md px-6 py-3 font-medium hover:brightness-95" onClick={() => void client.join()}>
          {resuming ? 'Rejoin' : 'Join the interview'}
        </button>
        <Link href={`/blueprints/${session.blueprint.id}`} className="text-room-muted hover:text-white">
          Go back
        </Link>
      </div>
    </main>
  );
}

function Heard({ client, s }: { client: InterviewClient; s: Snapshot }) {
  return (
    <div className="flex min-h-28 w-full max-w-2xl flex-col items-center gap-4">
      <p className="text-room-muted text-center">{s.heard}</p>
      {s.heard && s.state === 'LISTENING' && !s.pushToTalk && <Control onClick={client.sendHeard}>Send answer now</Control>}
      {s.state === 'SPEAKING' && <Control onClick={() => client.skipSpeech()}>Answer now</Control>}
      {s.pushToTalk && (
        <button
          type="button"
          className={`touch-none rounded-full px-8 py-4 font-medium select-none ${s.holding ? 'bg-marker text-ink' : 'border-room-muted border'}`}
          onPointerDown={() => client.hold(true)}
          onPointerUp={() => client.hold(false)}
          onPointerCancel={() => client.hold(false)}
          onPointerLeave={() => client.hold(false)}
          onKeyDown={(e) => {
            if (e.code === 'Space') e.preventDefault();
            if (e.code === 'Space' && !e.repeat) client.hold(true);
          }}
          onKeyUp={(e) => e.code === 'Space' && client.hold(false)}
        >
          {s.holding ? 'Release to send' : 'Hold to talk'}
        </button>
      )}
    </div>
  );
}

function TypeAnswer({ disabled, onSend }: { disabled: boolean; onSend: (text: string) => void }) {
  const [text, setText] = useState('');
  const send = (event?: FormEvent) => {
    event?.preventDefault();
    if (disabled || !text.trim()) return;
    onSend(text);
    setText('');
  };
  return (
    <form onSubmit={send} className="w-full max-w-2xl">
      <label htmlFor="answer" className="sr-only">
        Your answer
      </label>
      <textarea
        id="answer"
        value={text}
        maxLength={6000}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) send(e as unknown as FormEvent);
        }}
        placeholder="Type your answer. Press Enter to send, or Shift and Enter for a new line."
        className="border-room-line placeholder:text-room-muted min-h-32 w-full rounded-md border bg-white/5 px-4 py-3"
      />
      <div className="mt-3 flex justify-end">
        <Control type="submit" disabled={disabled || !text.trim()}>
          Send answer
        </Control>
      </div>
    </form>
  );
}

function Transcript({ turns, partial }: { turns: TranscriptTurn[]; partial: string }) {
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [turns.length, partial]);
  return (
    <aside aria-label="Transcript" className="border-room-line max-h-[45dvh] overflow-y-auto border-t p-5 lg:h-[calc(100dvh-9rem)] lg:max-h-none lg:w-96 lg:border-t-0 lg:border-l">
      <ol className="space-y-5 text-sm">
        {turns.map((t) => (
          <li key={t.id}>
            <span className="text-room-muted block">{t.role === 'CANDIDATE' ? 'You' : 'Interviewer'}</span>
            {t.content}
          </li>
        ))}
        {partial && (
          <li>
            <span className="text-room-muted block">Interviewer</span>
            {partial}
          </li>
        )}
      </ol>
      <div ref={end} />
    </aside>
  );
}

function Controls({ client, s, showTranscript, toggleTranscript }: { client: InterviewClient; s: Snapshot; showTranscript: boolean; toggleTranscript: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const voice = s.mode === 'VOICE';
  return (
    <footer className="border-room-line flex flex-wrap items-center justify-center gap-3 border-t px-5 py-4">
      {confirming ? (
        <>
          <span>End now and get your report?</span>
          <Control className="border-marker! text-marker" onClick={() => void client.end().then(() => setConfirming(false))}>
            End interview
          </Control>
          <Control onClick={() => setConfirming(false)}>Keep going</Control>
        </>
      ) : (
        <>
          {voice && (
            <>
              <Control aria-pressed={s.muted} onClick={() => client.setMuted(!s.muted)}>
                {s.muted ? 'Unmute' : 'Mute'}
              </Control>
              <Control aria-pressed={s.pushToTalk} onClick={() => client.setPushToTalk(!s.pushToTalk)}>
                {s.pushToTalk ? 'Use hands-free' : 'Use push to talk'}
              </Control>
            </>
          )}
          <Control onClick={() => void client.setMode(voice ? 'TEXT_FALLBACK' : 'VOICE')}>{voice ? 'Type instead' : 'Use voice'}</Control>
          <Control aria-expanded={showTranscript} onClick={toggleTranscript}>
            {showTranscript ? 'Hide transcript' : 'Show transcript'}
          </Control>
          <Control onClick={() => setConfirming(true)}>End interview</Control>
        </>
      )}
    </footer>
  );
}

function Control({ className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" className={`border-room-line hover:border-room-muted rounded-md border px-4 py-2 text-sm disabled:opacity-50 ${className}`} {...props} />;
}

function Timer({ endsAt }: { endsAt: number | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const tick = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(tick);
  }, []);
  if (endsAt === null) return null;
  const left = Math.max(0, Math.round((endsAt - now) / 1000));
  return (
    <span className={`tabular-nums ${left < 60 ? 'text-marker' : 'text-room-muted'}`}>
      {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} left
    </span>
  );
}
