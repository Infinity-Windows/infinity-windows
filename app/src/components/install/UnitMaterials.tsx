import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLanguage } from "../../lib/i18n";
import { buildFactsKey, getBuildFacts } from "../../lib/install/buildFacts";
import type { UnitDetails } from "../../lib/install/unitDetails";
import { unitMaterials, UNIT_MATERIAL_RULES, type SetMaterials } from "../../lib/install/unitMaterials";
import "./unitMaterials.css";

function Amount({ label, value, onChange }: { label: string; value: number | null; onChange: (value: number | null) => void }) {
  const [typed, setTyped] = useState<string>();
  // "Use estimate" and a changed size write the box from outside.
  useEffect(() => { setTyped(undefined); }, [value]);
  return <input type="number" inputMode="decimal" min={0} max={99999} step="any" aria-label={label} value={typed ?? value ?? ""}
    onChange={event => setTyped(event.target.value)}
    onBlur={() => {
      if (typed === undefined) return;
      const next = typed.trim() === "" ? null : Number(typed);
      setTyped(undefined);
      if (next === null || (Number.isFinite(next) && next >= 0 && next <= 99999)) onChange(next);
    }} />;
}

/** What one unit takes: the saved estimate, or the amount somebody set. */
export function UnitMaterials({ projectId, details, onChange }: {
  projectId: string;
  details: UnitDetails;
  /** Left out while the card is only being read. */
  onChange?: (materials: SetMaterials) => void;
}) {
  const language = useLanguage().lang === "es" ? 1 : 0;
  const facts = useQuery({ queryKey: buildFactsKey(projectId), queryFn: () => getBuildFacts(projectId) }).data;
  const rows = unitMaterials(details);
  return <div className="unit-materials">
    <ul>{UNIT_MATERIAL_RULES.map((rule, index) => {
      const row = rows[index], name = rule.name[language], unit = rule.unit[language];
      const put = (amount: number | null) => {
        const next = { ...details.materials };
        if (amount !== null) next[rule.key] = { estimate: row.estimate, amount };
        else if (row.estimate !== null) next[rule.key] = { estimate: row.estimate };
        else delete next[rule.key];
        onChange?.(next);
      };
      return <li key={rule.key}>
        <div><strong>{name}</strong><small>{row.set && row.estimate !== null
          ? `${language ? "Estimado" : "Estimate"}: ${row.estimate} ${unit}` : rule.rule(facts)[language]}</small></div>
        <div>{onChange ? <span className="unit-materials-entry"><Amount label={`${name}, ${unit}`} value={row.amount} onChange={put} />{unit}</span>
          : <b>{row.amount === null ? "--" : `${row.amount} ${unit}`}</b>}
          <small data-set={row.set}>{row.set ? (language ? "Fijado" : "Set") : row.amount === null ? "" : language ? "Estimado" : "Estimate"}
            {onChange && row.set && <button type="button" onClick={() => put(null)}>{language ? "Usar estimado" : "Use estimate"}</button>}</small></div>
      </li>;
    })}</ul>
  </div>;
}
