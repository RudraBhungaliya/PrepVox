import { MAX_RESUME_BYTES, MAX_RESUME_CHARS, MIN_RESUME_CHARS } from '@prepvox/shared';
import mammoth from 'mammoth';
import { extractText, getDocumentProxy } from 'unpdf';
import { AppError } from '../errors';

const MAX_PDF_PAGES = 15;
const MAX_DOCX_UNZIPPED = 40 * 1024 * 1024;

export async function extractResumeText(file: Buffer): Promise<string> {
  if (file.length > MAX_RESUME_BYTES) {
    throw new AppError(413, 'FILE_TOO_LARGE', 'That file is over 5 MB. Export a smaller PDF or paste the text.');
  }
  const kind = sniff(file);
  if (!kind) {
    throw new AppError(415, 'UNSUPPORTED_FILE', 'Upload a PDF or DOCX file, or paste your resume text.');
  }
  let text: string;
  try {
    text = kind === 'pdf' ? await readPdf(file) : await readDocx(file);
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw new AppError(422, 'UNREADABLE_FILE', 'We could not read that file. If it is password protected, remove the password, or paste the text.');
  }
  return validateResumeText(text, true);
}

/** Normalises text and rejects anything too short or long to build an interview from. */
export function validateResumeText(raw: string, fromFile = false): string {
  const text = raw
    .normalize('NFKC')
    .replace(/\r\n?/g, '\n')
    // Postgres rejects NUL, and other control characters only confuse parsing.
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F\u200B-\u200D\uFEFF]/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (text.length < MIN_RESUME_CHARS) {
    throw new AppError(
      422,
      'RESUME_TOO_SHORT',
      fromFile
        ? 'We found almost no text in that file. Scanned resumes cannot be read; paste the text instead.'
        : 'Paste a bit more: include at least one job or project with a few details.',
    );
  }
  if (text.length > MAX_RESUME_CHARS) {
    throw new AppError(422, 'RESUME_TOO_LONG', 'That is longer than a resume should be. Trim it to the last few roles and projects.');
  }
  return text;
}

/** Trusts file contents, not the name or MIME type the browser sent. */
function sniff(file: Buffer): 'pdf' | 'docx' | null {
  if (file.subarray(0, 1024).includes('%PDF-')) return 'pdf';
  if (file.subarray(0, 4).equals(Buffer.from('PK\x03\x04')) && file.includes('word/document.xml')) return 'docx';
  return null;
}

async function readPdf(file: Buffer): Promise<string> {
  const pdf = await getDocumentProxy(new Uint8Array(file));
  try {
    if (pdf.numPages > MAX_PDF_PAGES) {
      throw new AppError(422, 'RESUME_TOO_LONG', `That PDF has ${pdf.numPages} pages. Upload one with ${MAX_PDF_PAGES} or fewer.`);
    }
    const { text } = await extractText(pdf, { mergePages: false });
    return text.join('\n');
  } finally {
    await pdf.cleanup();
  }
}

async function readDocx(file: Buffer): Promise<string> {
  if (declaredUnzippedSize(file) > MAX_DOCX_UNZIPPED) {
    throw new AppError(413, 'FILE_TOO_LARGE', 'That document is too large once unpacked. Paste the text instead.');
  }
  const { value } = await mammoth.convertToHtml({ buffer: file });
  // HTML keeps list items distinguishable from headings, which raw text extraction loses.
  return value
    .replace(/<li>/g, '\n• ')
    .replace(/<\/(p|h\d|li|tr|ul|ol)>|<br\s*\/?>/g, '\n')
    .replace(/<\/td>/g, ' | ')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

/** Adds up the sizes in the zip's central directory, to turn away zip bombs before unpacking. */
function declaredUnzippedSize(file: Buffer): number {
  let total = 0;
  for (let at = file.indexOf('PK\x01\x02'); at !== -1 && at + 28 <= file.length; at = file.indexOf('PK\x01\x02', at + 4)) {
    total += file.readUInt32LE(at + 24);
  }
  return total;
}
