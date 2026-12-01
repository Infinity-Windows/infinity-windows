import type { Planset } from "./types";

const KIND: Record<string, [string, string]> = {
  building: ["Building plans", "Planos del edificio"],
  specs: ["Window specs", "Especificaciones"],
};

/**
 * What a planset is called on screen: the name someone gave it, or a short
 * default from what it is. Never the stored file path, which is an upload
 * timestamp and the supplier's file name (Ammon, 2026-12-01).
 *
 * A job with several of one kind numbers them oldest first ("Window specs 2"
 * is the addendum that came later), so the default names stay apart.
 */
export function plansetName(planset: Planset, all: readonly Planset[], es: boolean): string {
  const given = planset.display_name?.trim();
  if (given) return given;
  const base = KIND[planset.kind]?.[es ? 1 : 0] ?? (es ? "Planos" : "Plans");
  const alike = all.filter(item => item.kind === planset.kind)
    .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  return alike.length > 1 ? `${base} ${alike.findIndex(item => item.id === planset.id) + 1}` : base;
}
