import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { askModelFor, type AskChoice } from "../../../supabase/functions/_shared/askModel.ts";
import { useT } from "../lib/i18n";
import { signedInUserId } from "../lib/signedIn";
import { supabase } from "../lib/supabase";

export function AskModelPicker() {
  const t = useT();
  const userId = signedInUserId();
  const cache = useQueryClient();
  const queryKey = ["askModel", userId];
  const preference = useQuery({
    queryKey,
    enabled: !!userId,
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
    onSuccess: (choice) => cache.setQueryData(queryKey, choice),
  });
  if (!userId) return null;
  return (
    <section className="detail-card" style={{ marginBottom: 12 }}>
      <h2 style={{ marginTop: 0, fontSize: 18 }}>{t("askModel.heading")}</h2>
      <p className="muted" style={{ marginTop: 0, fontSize: 13 }}>{t("askModel.help")}</p>
      <div className="row-gap" role="group" aria-label={t("askModel.heading")}>
        {(["haiku", "terra"] as const).map((choice) => (
          <button type="button" key={choice} aria-pressed={preference.data === choice}
            className={preference.data === choice ? "button-like active-pill" : "button-like"}
            disabled={!preference.data || preference.isFetching || save.isPending}
            onClick={() => { if (choice !== preference.data) save.mutate(choice); }}>
            {choice === "haiku" ? "Claude Haiku 5.5" : "GPT-6.1 Terra"}
          </button>
        ))}
      </div>
      {preference.isError && <button className="button-like" onClick={() => void preference.refetch()}>{t("askModel.retry")}</button>}
      {save.isError && <p role="alert">{t("askModel.error")}</p>}
    </section>
  );
}
