import type { Metadata } from 'next';
import { Schibsted_Grotesk, Source_Serif_4 } from 'next/font/google';
import type { ReactNode } from 'react';
import './globals.css';

const ui = Schibsted_Grotesk({ subsets: ['latin'], variable: '--font-ui' });
const doc = Source_Serif_4({ subsets: ['latin'], variable: '--font-document' });

const title = 'PrepVox: mock interviews from your own resume';
const description = 'Practise out loud with an interviewer that asks about the projects and numbers on your resume.';
export const metadata: Metadata = {
  title: { default: title, template: '%s | PrepVox' },
  description,
  openGraph: { title, description, siteName: 'PrepVox', type: 'website' },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${ui.variable} ${doc.variable}`}>
      <body>{children}</body>
    </html>
  );
}
