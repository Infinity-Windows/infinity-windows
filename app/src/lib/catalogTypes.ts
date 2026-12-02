/**
 * Provisional window types are not catalog products.
 *
 * Spec extraction creates a row per unresolved mark on a planset — "Mark #1",
 * "Mark #2" — and flags it `provisional`. There are dozens of them, roughly a
 * fifth of the table, and they crowd out real products in every list that shows
 * the catalog. They are kept (openings point at them) but never browsed.
 */
export function isProvisional(type: { provisional?: boolean | null }): boolean {
  return type.provisional === true;
}

/**
 * The real catalog: every non-provisional type, plus whichever type is already
 * selected, so an opening that points at an extracted mark still shows what it
 * points at instead of appearing blank.
 */
export function realCatalogTypes<T extends { id: string; provisional?: boolean | null }>(
  types: T[],
  keepId?: string | null,
): T[] {
  return types.filter((t) => !isProvisional(t) || (keepId != null && t.id === keepId));
}

/**
 * The code to SHOW for a type. A provisional type shows its plan mark, which
 * its name always carries ("Mark #14", or "<spec text> (#14)"): since
 * 2026-12-01 each job files its marks under its own code ("RICHARDSON-14"),
 * and that is too long for the opening sheet's one-line phone header, where
 * it squeezed the unit number to "…". A real catalog product shows its code.
 */
export function typeCodeLabel(
  type: { type_code: string; name?: string | null; provisional?: boolean | null } | null | undefined,
): string | null {
  if (!type) return null;
  if (!isProvisional(type)) return type.type_code;
  const mark = /(?:^Mark #|\(#)([^()]+)\)?$/.exec(type.name ?? "")?.[1]?.trim();
  return mark || type.type_code;
}
