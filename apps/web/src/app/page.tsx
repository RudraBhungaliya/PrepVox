import { ButtonLink, Page } from '@/components/ui';

export default function Landing() {
  return (
    <Page>
      <section className="grid items-center gap-12 pt-6 pb-20 lg:grid-cols-[1.05fr_1fr] lg:pt-14">
        <div>
          <h1 className="text-5xl leading-[1.05] font-semibold sm:text-6xl">Your resume says it. Can you?</h1>
          <p className="text-muted mt-6 max-w-md text-lg">
            PrepVox reads your resume and interviews you about it, out loud. It asks why you chose Redis, where the 40% came from, and what broke.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-6">
            <ButtonLink href="/start">Start with your resume</ButtonLink>
            <span className="text-muted text-sm">No account needed</span>
          </div>
        </div>
        <Example />
      </section>

      <section className="border-line grid gap-10 border-t pt-14 md:grid-cols-3">
        <Point title="Questions with a source">
          Each question points to the exact line on your resume that prompted it. Fix anything we misread before you begin.
        </Point>
        <Point title="Follow-ups that listen">
          Give a thin answer and you’ll be asked for the missing detail. Give a strong one and it goes a level deeper.
        </Point>
        <Point title="Feedback you can act on">
          See what was missing from every answer, get an outline built on your own project, and retry the weak ones.
        </Point>
      </section>
    </Page>
  );
}

function Example() {
  return (
    <figure className="bg-surface border-line rounded-lg border p-6 sm:p-8">
      <figcaption className="sr-only">Example of a resume line and the questions it leads to</figcaption>
      <p className="font-doc text-lg leading-relaxed">
        <span className="text-muted">Software Engineer, Finlytics</span>
        <br />
        <span className="marked">Cut checkout p95 latency from 900ms to 210ms</span> by adding a Redis read-through cache
      </p>
      <ol className="border-line mt-6 space-y-5 border-t pt-6">
        <Line who="Interviewer">How did you measure that 900 milliseconds, and over what period?</Line>
        <Line who="You">From our dashboard. It was the week before we shipped the cache.</Line>
        <Line who="Interviewer">Was traffic the same in both weeks? What else changed?</Line>
      </ol>
    </figure>
  );
}

function Line({ who, children }: { who: string; children: string }) {
  return (
    <li>
      <span className="text-muted block text-sm">{who}</span>
      {children}
    </li>
  );
}

function Point({ title, children }: { title: string; children: string }) {
  return (
    <div>
      <h2 className="text-xl font-semibold">{title}</h2>
      <p className="text-muted mt-2">{children}</p>
    </div>
  );
}
