// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import { DataComparison } from "./DataComparison";
vi.mock("../../lib/signedIn", () => ({ signInMark: () => ({ userId: "owner", generation: 1 }) }));
vi.mock("./ActivityExplorer", () => ({ ActivityExplorer: ({ active }: { active: boolean }) => <p>Work dashboard {String(active)}</p> }));

it("is the work dashboard alone: the cost-code report and its tabs are gone", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const client = new QueryClient(), host = document.createElement("div"), root = createRoot(host);
  document.body.append(host);
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><DataComparison /></QueryClientProvider>));
    expect(host.textContent).toBe("Work dashboard true");
    expect(host.querySelector('[role="tab"]')).toBeNull();
  } finally { await act(async () => root.unmount()); client.clear(); host.remove(); }
});
