import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, LoaderCircle, RefreshCw } from "lucide-react";
import anthropic from "../assets/providers/anthropic.svg";
import openai from "../assets/providers/openai.svg";
import "./AskModelPicker.css";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { askModelFor, type AskChoice } from "../../../supabase/functions/_shared/askModel.ts";
import { useT } from "../lib/i18n";
import { signedInUserId } from "../lib/signedIn";
import { supabase } from "../lib/supabase";

const providers = {
  haiku: { name: "Anthropic · Claude Haiku 5.5", icon: anthropic },
  terra: { name: "OpenAI · GPT-6.1 Terra", icon: openai },
};

function ProviderLogo({ choice }: { choice: AskChoice }) {
  const mask = `url("${providers[choice].icon}") center / contain no-repeat`;
  return <span className="ask-provider-logo" aria-hidden="true" style={{ mask, WebkitMask: mask }} />;
}

export function AskModelPicker({ userId, disabled }: { userId: string; disabled: boolean }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);
  const cache = useQueryClient();
  const queryKey = ["askModel", userId];
  const preference = useQuery({
    queryKey,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase.auth.getUser();
      if (error || !data.user || data.user.id !== userId) throw new Error("Account unavailable");
      return askModelFor(data.user.user_metadata?.forge_ask_model).choice;
    },
  });
  const save = useMutation({
    retry: false,
    mutationFn: async (choice: AskChoice) => {
      if (!userId || userId !== signedInUserId()) throw new Error("Account changed");
      const { data, error } = await supabase.auth.updateUser({ data: { forge_ask_model: choice } });
      if (error || data.user?.id !== userId || data.user.user_metadata?.forge_ask_model !== choice) {
        throw new Error("Preference unavailable");
      }
      return choice;
    },
    onSuccess: (choice) => {
      cache.setQueryData(queryKey, choice);
      setOpen(false);
      trigger.current?.focus();
    },
  });
  const current = preference.data;
  const retry = !current && preference.isError;
  const label = retry ? t("askModel.retry") : [
    t("askModel.heading"), current && providers[current].name, t("askModel.help"),
  ].filter(Boolean).join(" · ");
  return (
    <div className="ask-provider" ref={root}
      onBlur={(e) => { if (e.relatedTarget && !e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}
      onKeyDown={(e) => {
        if (e.key === "Escape" && open) {
          e.stopPropagation();
          setOpen(false);
          trigger.current?.focus();
        }
      }}>
      <button type="button" ref={trigger} className="ask-provider-trigger"
        aria-label={label} title={label} aria-expanded={open} aria-controls={open ? panelId : undefined}
        disabled={disabled || (!current && !retry)}
        onClick={() => {
          if (retry) { void preference.refetch(); return; }
          if (!open && save.isError) save.reset();
          setOpen(!open);
        }}>
        {current ? <ProviderLogo choice={current} /> : retry ? <RefreshCw size={16} /> : <LoaderCircle size={16} />}
        {current && <ChevronDown size={13} aria-hidden="true" />}
      </button>
      {open && current && (
        <div className="ask-provider-options" id={panelId} role="group" aria-label={t("askModel.heading")} aria-busy={save.isPending}>
          {(["haiku", "terra"] as const).map((choice) => (
            <button type="button" key={choice} aria-pressed={current === choice}
              title={providers[choice].name} aria-label={providers[choice].name}
              disabled={disabled || preference.isFetching || save.isPending}
              onClick={() => {
                if (choice !== current) save.mutate(choice);
                else { setOpen(false); trigger.current?.focus(); }
              }}>
              {save.isPending && save.variables === choice ? <LoaderCircle size={18} /> : <ProviderLogo choice={choice} />}
            </button>
          ))}
          {save.isError && <span role="alert">{t("askModel.error")}</span>}
        </div>
      )}
    </div>
  );
}
