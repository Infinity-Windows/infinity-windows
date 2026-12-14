// User-editable metadata is only a preference. Never accept a provider, model ID,
// price or permission from it. Unset and unrecognised values use the default.
export function askModelFor(preference: unknown) {
  return preference === "terra"
    ? { choice: "terra", provider: "openai", model: "gpt-6.1-terra" } as const
    : { choice: "haiku", provider: "anthropic", model: "claude-haiku-5-5" } as const;
}

export type AskChoice = ReturnType<typeof askModelFor>["choice"];
