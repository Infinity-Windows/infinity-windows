// Keep a suffix attached to its own number. A range or prose note is
// ambiguous. Don't split either into new openings.
export function numberedLabel(text: string): string[] | null {
  const label = text.normalize("NFKC").trim().toUpperCase()
    .replace(/[‐‑‒–—]/g, "-").replace(/\s*-\s*/g, "-").replace(/#\s+/g, "#").replace(/-#(?=\d)/g,"-");
  if (!label || /\d\s*\/\s*\d/.test(label)) return null;
  const tokens = label.split(/[\s,;|/]+/);
  if (!tokens.every(t => /^#?(?:[A-Z]{1,4}-)?\d{1,4}(?:-?[A-Z]|-ADD)?$/.test(t))) return null;
  return tokens.map(t=>t.replace(/^#/,""));
}
