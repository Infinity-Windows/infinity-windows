import { expect, it } from "vitest";
import { orderWorkdayUnits } from "./workdayUnitOrder";

const units = ["planned-1", "planned-2", "added-old", "added-new", "finished", "running"].map(id => ({ id }));
const worked: Record<string, number> = { "added-old": 100, "added-new": 200, finished: 300, running: 400 };

it("puts the running unit first, then worked-on units most recent first, then the Plan's, then done", () => {
  const order = orderWorkdayUnits(units, {
    running: id => id === "running",
    // Worked on most recently of all, and still last: done wins over recent.
    done: unit => unit.id === "finished",
    lastWorkedAt: id => worked[id] ?? 0,
  });
  expect(order.map(unit => unit.id)).toEqual(["running", "added-new", "added-old", "planned-1", "planned-2", "finished"]);
});
