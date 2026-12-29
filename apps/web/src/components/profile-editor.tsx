'use client';

import { useId, type ReactNode } from 'react';
import type { ProfileForm } from '@/lib/profile-form';
import { Button } from './ui';

type ListKey = 'skills' | 'experiences' | 'projects' | 'education';
const EMPTY: { [K in ListKey]: ProfileForm[K][number] } = {
  skills: { category: '', items: '' },
  experiences: { company: '', role: '', duration: '', bullets: '' },
  projects: { name: '', stack: '', highlights: '' },
  education: { institution: '', degree: '', duration: '' },
};

export function ProfileEditor({ form, onChange }: { form: ProfileForm; onChange: (form: ProfileForm) => void }) {
  function rows<K extends ListKey>(key: K, title: string, noun: string, render: (row: ProfileForm[K][number], set: (patch: Partial<ProfileForm[K][number]>) => void) => ReactNode) {
    const items = form[key] as ProfileForm[K][number][];
    const save = (next: ProfileForm[K][number][]) => onChange({ ...form, [key]: next });
    return (
      <section className="border-line border-t pt-8">
        <h2 className="mb-4 text-2xl font-semibold">{title}</h2>
        <div className="space-y-8">
          {items.map((row, i) => (
            <div key={i} className="space-y-3">
              {render(row, (patch) => save(items.map((r, n) => (n === i ? { ...r, ...patch } : r))))}
              <Button variant="quiet" className="py-0! text-sm" onClick={() => save(items.filter((_, n) => n !== i))} aria-label={`Remove ${noun} ${i + 1}`}>
                Remove
              </Button>
            </div>
          ))}
          {!items.length && <p className="text-muted">We didn’t find any. Add one if it’s missing.</p>}
          <Button variant="secondary" onClick={() => save([...items, EMPTY[key]])}>
            Add {noun}
          </Button>
        </div>
      </section>
    );
  }

  return (
    <div className="space-y-10">
      <Field label="Name" value={form.name} onChange={(name) => onChange({ ...form, name })} />
      {rows('experiences', 'Experience', 'a job', (e, set) => (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Role" value={e.role} onChange={(role) => set({ role })} />
            <Field label="Company" value={e.company} onChange={(company) => set({ company })} />
            <Field label="Dates" value={e.duration} onChange={(duration) => set({ duration })} />
          </div>
          <Field multiline label="What you did, one item per line" value={e.bullets} onChange={(bullets) => set({ bullets })} />
        </>
      ))}
      {rows('projects', 'Projects', 'a project', (p, set) => (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name" value={p.name} onChange={(name) => set({ name })} />
            <Field label="Stack, separated by commas" value={p.stack} onChange={(stack) => set({ stack })} />
          </div>
          <Field multiline label="Details and results, one per line" value={p.highlights} onChange={(highlights) => set({ highlights })} />
        </>
      ))}
      {rows('skills', 'Skills', 'a group', (g, set) => (
        <div className="grid gap-3 sm:grid-cols-[1fr_2fr]">
          <Field label="Group" value={g.category} onChange={(category) => set({ category })} />
          <Field label="Skills, separated by commas" value={g.items} onChange={(items) => set({ items })} />
        </div>
      ))}
      {rows('education', 'Education', 'an entry', (e, set) => (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Degree" value={e.degree} onChange={(degree) => set({ degree })} />
          <Field label="Institution" value={e.institution} onChange={(institution) => set({ institution })} />
          <Field label="Dates" value={e.duration} onChange={(duration) => set({ duration })} />
        </div>
      ))}
      <section className="border-line border-t pt-8">
        <Field label="Topics to focus on, separated by semicolons" value={form.focusAreas} onChange={(focusAreas) => onChange({ ...form, focusAreas })} />
      </section>
    </div>
  );
}

export function Field({ label, value, onChange, multiline = false }: { label: string; value: string; onChange: (value: string) => void; multiline?: boolean }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="text-muted mb-1 block text-sm">
        {label}
      </label>
      {multiline ? (
        <textarea id={id} className="field font-doc field-sizing-content min-h-24 leading-relaxed" value={value} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input id={id} className="field" maxLength={600} value={value} onChange={(e) => onChange(e.target.value)} />
      )}
    </div>
  );
}
