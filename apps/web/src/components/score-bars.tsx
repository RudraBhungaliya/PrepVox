/** Labelled bars out of 100. Every value is printed, so nothing depends on hovering. */
export function ScoreBars({ title, rows }: { title: string; rows: { label: string; hint?: string; value: number }[] }) {
  return (
    <section>
      <h3 className="font-semibold">{title}</h3>
      <dl className="mt-4 space-y-4">
        {rows.map((row) => (
          <div key={row.label}>
            <dt>
              {row.label} {row.hint && <span className="text-muted text-sm">{row.hint}</span>}
            </dt>
            <dd className="mt-1.5 flex items-center gap-4">
              <span aria-hidden className="bg-line h-2 flex-1 rounded-r">
                <span className="bg-series block h-full rounded-r" style={{ width: `${row.value}%` }} />
              </span>
              <span className="w-8 text-right font-medium tabular-nums">{row.value}</span>
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
