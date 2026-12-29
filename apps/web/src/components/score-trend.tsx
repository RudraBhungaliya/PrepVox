'use client';

import type { Progress } from '@prepvox/shared';
import { useEffect, useRef, useState } from 'react';

const HEIGHT = 220;
const PAD = { top: 16, right: 40, bottom: 28, left: 32 };
const date = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** Overall score for each full interview, in order. Every value is also in the list of interviews. */
export function ScoreTrend({ interviews }: { interviews: Progress['interviews'] }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  const [active, setActive] = useState<number | null>(null);
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setWidth(entry!.contentRect.width));
    if (box.current) observer.observe(box.current);
    return () => observer.disconnect();
  }, []);

  const last = interviews.length - 1;
  const x = (i: number) => PAD.left + (i / last) * (width - PAD.left - PAD.right);
  const y = (score: number) => PAD.top + (1 - score / 100) * (HEIGHT - PAD.top - PAD.bottom);
  const nearest = (px: number) => Math.min(last, Math.max(0, Math.round(((px - PAD.left) / (width - PAD.left - PAD.right)) * last)));
  const shown = active === null ? null : interviews[active];

  return (
    <figure>
      <figcaption className="text-muted mb-2 text-sm">Overall score in each full interview, out of 100</figcaption>
      <div
        ref={box}
        role="group"
        tabIndex={0}
        aria-label={`Score trend. Use the arrow keys to step through ${interviews.length} interviews.`}
        className="relative"
        style={{ height: HEIGHT }}
        onPointerMove={(e) => setActive(nearest(e.clientX - e.currentTarget.getBoundingClientRect().left))}
        onPointerLeave={() => setActive(null)}
        onFocus={() => setActive((a) => a ?? last)}
        onBlur={() => setActive(null)}
        onKeyDown={(e) => {
          const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
          if (!step) return;
          e.preventDefault();
          setActive((a) => Math.min(last, Math.max(0, (a ?? last) + step)));
        }}
      >
        {width > 0 && (
          <svg width={width} height={HEIGHT} aria-hidden className="text-muted text-xs">
            {[0, 50, 100].map((tick) => (
              <g key={tick}>
                <line x1={PAD.left} x2={width - PAD.right} y1={y(tick)} y2={y(tick)} className="stroke-line" />
                <text x={PAD.left - 8} y={y(tick)} dy="0.32em" textAnchor="end" className="fill-current tabular-nums">
                  {tick}
                </text>
              </g>
            ))}
            <text x={x(0)} y={HEIGHT - 6} className="fill-current">
              {date(interviews[0]!.createdAt)}
            </text>
            <text x={x(last)} y={HEIGHT - 6} textAnchor="end" className="fill-current">
              {date(interviews[last]!.createdAt)}
            </text>
            {active !== null && <line x1={x(active)} x2={x(active)} y1={PAD.top} y2={HEIGHT - PAD.bottom} className="stroke-muted" />}
            <polyline points={interviews.map((p, i) => `${x(i)},${y(p.overallScore)}`).join(' ')} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" className="stroke-series" />
            {[...new Set([last, ...(active === null ? [] : [active])])].map((i) => (
              <circle key={i} cx={x(i)} cy={y(interviews[i]!.overallScore)} r={5} strokeWidth={2} className="fill-series stroke-ground" />
            ))}
            <text x={x(last) + 10} y={y(interviews[last]!.overallScore)} dy="0.32em" className="fill-ink text-sm font-semibold tabular-nums">
              {interviews[last]!.overallScore}
            </text>
          </svg>
        )}
        {shown && active !== null && (
          <div
            role="status"
            className="bg-surface border-line pointer-events-none absolute top-0 rounded-md border px-3 py-2 text-sm whitespace-nowrap"
            style={active > last / 2 ? { right: width - x(active) + 12 } : { left: x(active) + 12 }}
          >
            <span className="font-semibold tabular-nums">{shown.overallScore}</span> <span className="text-muted">{shown.targetRole}, {date(shown.createdAt)}</span>
          </div>
        )}
      </div>
    </figure>
  );
}
