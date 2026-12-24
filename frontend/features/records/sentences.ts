/** Splits text into sentences that are exact substrings of it (quotes must match the original verbatim). */
export function sentences(text: string): string[] {
  const out: string[] = [];
  const re = /[^。！？!?；;\n]+[。！？!?；;]*[”"』」）)]*/g;
  for (const m of text.matchAll(re)) {
    const s = m[0].trim();
    if (s.length >= 2 && text.includes(s)) out.push(s);
  }
  return out.length ? out : text.trim() ? [text.trim()] : [];
}
