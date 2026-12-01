/**
 * The order of the Workday's unit tiles for the activity in hand.
 *
 * The running unit first. Then what is still to do: the units this person has
 * worked on today, in any activity, most recent first, ahead of the rest in
 * the Plan's order. Then what is done for this activity.
 *
 * Worked-on units lead because the crew take one unit through several
 * activities in a row, and an unplanned unit used to drop off the list at
 * each change of activity and had to be added again (Matt, 2026-12-01). Done
 * still wins over recent: going back to an activity already finished on a
 * unit must not put that unit back at the front.
 */
export function orderWorkdayUnits<T extends { id: string }>(
  units: readonly T[],
  is: { running: (id: string) => boolean; done: (unit: T) => boolean | undefined; lastWorkedAt: (id: string) => number },
): T[] {
  const rank = (unit: T) => (is.running(unit.id) ? 0 : is.done(unit) ? 2 : 1);
  // The sort is stable, so units never worked on (0) keep the order they came in.
  return [...units].sort((a, b) =>
    rank(a) - rank(b) || (rank(a) === 1 ? is.lastWorkedAt(b.id) - is.lastWorkedAt(a.id) : 0));
}
