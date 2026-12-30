import Link from 'next/link';
import { useId, type ButtonHTMLAttributes, type ReactNode } from 'react';

const BUTTON = {
  primary: 'px-5 bg-pine text-white hover:bg-pine-deep',
  secondary: 'px-5 border border-line bg-surface hover:border-pine',
  quiet: 'text-pine underline-offset-4 hover:underline',
};
type Variant = keyof typeof BUTTON;
const base = 'inline-flex items-center justify-center gap-2 rounded-md py-2.5 font-medium transition-colors disabled:opacity-55';

export function Button({ variant = 'primary', className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return <button type="button" className={`${base} ${BUTTON[variant]} ${className}`} {...props} />;
}

export function ButtonLink({ href, variant = 'primary', children }: { href: string; variant?: Variant; children: ReactNode }) {
  return (
    <Link href={href} className={`${base} ${BUTTON[variant]}`}>
      {children}
    </Link>
  );
}

export function Page({ children, narrow = false }: { children: ReactNode; narrow?: boolean }) {
  return (
    <>
      <header className="mx-auto flex max-w-5xl items-center justify-between px-5 py-5">
        <Link href="/" className="text-lg font-semibold tracking-tight">
          PrepVox
        </Link>
        <nav className="flex gap-4 text-sm sm:gap-6">
          <Link href="/history" className="text-muted hover:text-ink">
            Your progress
          </Link>
          <Link href="/start" className="text-muted hover:text-ink">
            New interview
          </Link>
          <Link href="/account" className="text-muted hover:text-ink">
            Account
          </Link>
        </nav>
      </header>
      <main className={`mx-auto px-5 pt-8 pb-24 ${narrow ? 'max-w-2xl' : 'max-w-5xl'}`}>{children}</main>
    </>
  );
}

export function ErrorNote({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="border-alert text-alert bg-alert/5 border-l-2 px-4 py-3">
      {children}
    </p>
  );
}

export function Notice({ children }: { children: ReactNode }) {
  return <p className="border-line text-muted border-l-2 px-4 py-1 text-sm">{children}</p>;
}

export function Spinner({ label }: { label: string }) {
  return (
    <p role="status" className="text-muted flex items-center gap-3">
      <span className="border-line border-t-pine size-4 animate-spin rounded-full border-2" />
      {label}
    </p>
  );
}

/** Loading and failure states shared by every page that loads one thing. */
export function LoadState({ error, reload, label }: { error: string | null; reload: () => void; label: string }) {
  if (!error) return <Spinner label={label} />;
  return (
    <div className="space-y-4">
      <ErrorNote>{error}</ErrorNote>
      <div className="flex gap-3">
        <Button variant="secondary" onClick={reload}>
          Try again
        </Button>
        <ButtonLink href="/start" variant="quiet">
          Start a new interview
        </ButtonLink>
      </div>
    </div>
  );
}

export function Choices<T extends string | number>({ legend, name, value, options, onChange }: {
  legend: string;
  name: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-2 font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => (
          <label
            key={o.value}
            className="border-line bg-surface has-checked:border-pine has-checked:bg-pine has-focus-visible:outline-pine cursor-pointer rounded-md border px-4 py-2 has-checked:text-white has-focus-visible:outline-2 has-focus-visible:outline-offset-2"
          >
            <input type="radio" className="sr-only" name={name} checked={value === o.value} onChange={() => onChange(o.value)} />
            {o.label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function Input({ label, value, onChange, ...props }: { label: string; value: string; onChange: (value: string) => void; type: string; autoComplete: string; minLength?: number }) {
  const id = useId();
  return (
    <div className="max-w-sm">
      <label htmlFor={id} className="mb-1 block font-medium">
        {label}
      </label>
      <input id={id} required className="field" value={value} onChange={(e) => onChange(e.target.value)} {...props} />
    </div>
  );
}
