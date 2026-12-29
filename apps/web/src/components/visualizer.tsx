'use client';

import type { InterviewerState } from '@prepvox/shared';
import { useEffect, useRef } from 'react';

const BARS = 28;

/** Bars that follow the microphone while listening and move on their own otherwise. */
export function Visualizer({ state, level }: { state: InterviewerState; level: () => number }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const bars = [...(root.current?.children ?? [])] as HTMLElement[];
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let frame = 0;
    let smooth = 0;
    const draw = (now: number) => {
      const t = still ? 0 : now / 1000;
      smooth += (level() - smooth) * 0.25;
      bars.forEach((bar, i) => {
        const middle = 1 - Math.abs(i - (BARS - 1) / 2) / (BARS / 2);
        const wave = {
          LISTENING: 0.06 + smooth * middle * (0.6 + 0.4 * Math.sin(t * 9 + i * 1.7)),
          THINKING: 0.06 + 0.1 * Math.max(0, Math.sin(t * 3 - i * 0.35)),
          SPEAKING: 0.1 + middle * 0.55 * Math.abs(Math.sin(t * 4.1 + i * 0.9) * Math.sin(t * 2.3 + i * 0.37)),
        }[state];
        bar.style.transform = `scaleY(${Math.min(1, wave)})`;
      });
      if (!still || state === 'LISTENING') frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [state, level]);

  return (
    <div ref={root} aria-hidden className="flex h-28 items-center justify-center gap-1.5">
      {Array.from({ length: BARS }, (_, i) => (
        <span key={i} className={`h-full w-1 rounded-full transition-colors duration-300 ${state === 'LISTENING' ? 'bg-marker' : state === 'SPEAKING' ? 'bg-white' : 'bg-room-muted'}`} style={{ transform: 'scaleY(0.06)' }} />
      ))}
    </div>
  );
}
