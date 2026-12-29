/**
 * Splits streamed text into speakable sentences. Returns the complete sentences found so far
 * and the unfinished remainder, so speech can start before the full reply has arrived.
 */
export function takeSentences(buffer: string): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  let start = 0;
  // Trailing whitespace is required: "3.5" and "Node.js" must not split.
  const boundary = /[.!?]+["')\]]*\s+/g;
  for (let m = boundary.exec(buffer); m; m = boundary.exec(buffer)) {
    const end = m.index + m[0].length;
    const candidate = buffer.slice(start, end).trim();
    if (/\b(e\.g|i\.e|vs|etc|Mr|Ms|Dr)\.$/i.test(candidate)) continue;
    sentences.push(candidate);
    start = end;
  }
  return { sentences, rest: buffer.slice(start) };
}
