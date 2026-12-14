import { describe, expect, it } from "vitest";
import { askModelFor } from "../../../supabase/functions/_shared/askModel.ts";
import { MODEL_PRICES } from "../../../supabase/functions/_shared/spendGuard.ts";

describe("Ask account preference", () => {
  it("defaults to Haiku and ignores arbitrary provider or model IDs", () => {
    for (const input of [undefined, null, "haiku", "openai", "gpt-6-astra", ["terra"], { choice: "terra" }]) {
      expect(askModelFor(input)).toEqual({ choice: "haiku", provider: "anthropic", model: "claude-haiku-5-5" });
    }
  });

  it("maps only the explicit Terra choice to the priced OpenAI model", () => {
    expect(askModelFor("terra")).toEqual({ choice: "terra", provider: "openai", model: "gpt-6.1-terra" });
    for (const choice of ["haiku", "terra"]) expect(MODEL_PRICES[askModelFor(choice).model]).toBeDefined();
  });
});
