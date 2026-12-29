'use client';

import { MAX_RESUME_BYTES } from '@prepvox/shared';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, type DragEvent } from 'react';
import { Button, Choices, ErrorNote, Page, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { useAction, useLoad } from '@/lib/hooks';

export default function Start() {
  const router = useRouter();
  const [tab, setTab] = useState<'file' | 'paste'>('file');
  const [text, setText] = useState('');
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const { busy, error, setError, run } = useAction();

  const upload = (file: File | undefined) => {
    if (!file || busy) return;
    if (!/\.(pdf|docx)$/i.test(file.name)) return setError('Upload a PDF or DOCX file, or paste your resume text.');
    if (file.size > MAX_RESUME_BYTES) return setError('That file is over 5 MB. Export a smaller PDF or paste the text.');
    void run(async () => router.push(`/resumes/${(await api.uploadResume(file)).id}`));
  };
  const drop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    upload(event.dataTransfer.files[0]);
  };

  return (
    <Page narrow>
      <h1 className="text-4xl font-semibold">Add your resume</h1>
      <p className="text-muted mt-3 mb-8">You’ll check what we read before the interview is built.</p>
      <div className="space-y-6">
        <Choices
          legend="How would you like to add it?"
          name="source"
          value={tab}
          onChange={(value) => {
            setTab(value);
            setError(null);
          }}
          options={[
            { value: 'file', label: 'Upload a file' },
            { value: 'paste', label: 'Paste text' },
          ]}
        />
        {tab === 'file' ? (
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={drop}
            className={`bg-surface rounded-lg border-2 border-dashed px-6 py-14 text-center ${dragging ? 'border-pine' : 'border-line'}`}
          >
            <input ref={input} type="file" accept=".pdf,.docx" className="sr-only" tabIndex={-1} aria-label="Resume file" onChange={(e) => {
              upload(e.target.files?.[0]);
              e.target.value = '';
            }} />
            <p className="mb-4">Drop a PDF or DOCX here, up to 5 MB</p>
            <Button onClick={() => input.current?.click()} disabled={busy}>
              Choose a file
            </Button>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void run(async () => router.push(`/resumes/${(await api.pasteResume(text)).id}`));
            }}
          >
            <label htmlFor="resume-text" className="mb-2 block font-medium">
              Resume text
            </label>
            <textarea id="resume-text" className="field font-doc min-h-80" value={text} onChange={(e) => setText(e.target.value)} placeholder="Include section headings such as Experience, Projects and Skills" />
            <Button type="submit" className="mt-4" disabled={busy || !text.trim()}>
              Read my resume
            </Button>
          </form>
        )}
        {!busy && <SavedResumes />}
        {busy && <Spinner label="Reading your resume" />}
        {error && <ErrorNote>{error}</ErrorNote>}
      </div>
    </Page>
  );
}

/** Extra to the main task, so it stays out of the way while loading or if it fails. */
function SavedResumes() {
  const { data } = useLoad('resumes', api.resumes);
  if (!data?.length) return null;
  return (
    <section className="border-line border-t pt-6">
      <h2 className="font-medium">Or use one you added before</h2>
      <ul className="divide-line mt-2 divide-y">
        {data.slice(0, 5).map((r) => (
          <li key={r.id}>
            <Link href={`/resumes/${r.id}`} className="hover:text-pine flex justify-between gap-4 py-3">
              <span className="truncate">{r.fileName}</span>
              <span className="text-muted shrink-0">{r.targetRole}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
