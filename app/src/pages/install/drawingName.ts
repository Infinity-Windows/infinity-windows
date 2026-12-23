// Display only. Keep original file names for draft recovery and source references.
export function drawingName(path: string) {
  const name = (path.split("/").pop() || path).replace(/^(?:\d{10,}[-_])+/, "")
    .replace(/\.pdf$/i, "").replace(/_/g, " ").replace(/\s+/g, " ").trim();
  if (!name) return "PDF";
  if (name.length <= 36) return name;
  // Keep the revision at the end when shortening long supplier names.
  const kind = /\bCADs?\b/i.test(name) ? "CAD" : /\bmarked plans?\b/i.test(name) ? "Marked plan" : "";
  const start = kind ? kind + " · " + name.slice(0, 14 - kind.length) : name.slice(0, 17);
  return start.trimEnd() + "…" + name.slice(-18).trimStart();
}
