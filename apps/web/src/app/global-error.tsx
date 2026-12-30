'use client';

/** Shown if the root layout itself fails, so it cannot rely on the app's styles or fonts. */
export default function GlobalError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: 'system-ui, sans-serif', padding: '4rem 1.5rem', maxWidth: '40rem', margin: '0 auto' }}>
        <title>PrepVox</title>
        <h1>PrepVox stopped working</h1>
        <p>Nothing you’ve saved is lost.</p>
        <button type="button" onClick={retry}>
          Try again
        </button>
      </body>
    </html>
  );
}
