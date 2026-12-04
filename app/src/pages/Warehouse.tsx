// The warehouse home is the yard (warehouse redesign wave 3, owner call
// 2026-09-06): a picture of the boxes, one Find bar, the next truck, and the
// problems that need a person — not a directory of buttons.
//
// The audit that led here counted nineteen tappable destinations on this page
// before any fold opened: a five-station strip, four count cards, a recap, job
// tallies, five sections and an "Other tools" fold. Eight menu rows had become
// nineteen buttons. The intended way to find a unit was to type its number and
// read a sentence. Now: Find lights up the box, the box is a box, and every
// door this page ever had is still here — as a chip under the yard, or inside
// the one "More" fold — so nothing lost its address while waves 4 and 5
// retire the screens behind them.
//
// What stayed the same on purpose: every role condition on every door
// (ADR-0007: the warehouse is crew work), the Find bar's logic, the count
// definitions (lib/warehouse/warehouseCards.ts) now read as chips, and the
// "N package · JOB ×n" tile wording.

import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { listLocations, listProjects, listProjectsAnyStatus } from "../lib/api";
import { formatApiError } from "../lib/errors";
import { isForemanPlus, isSupervisorPlus } from "../lib/install/types";
import { useEffectiveRole } from "../lib/useEffectiveRole";
import { Explain } from "../components/ui/Explain";
import { FindBar } from "../components/warehouse/FindBar";
import { CardList } from "../components/warehouse/CardList";
import { ContainerForm } from "../components/warehouse/ContainerForm";
import { MintForm } from "../components/warehouse/MintForm";
import { Yard } from "../components/warehouse/Yard";
import { Bays } from "../components/warehouse/Bays";
import { containerPostersPdf, downloadPdf } from "../lib/labels";
import { listJobModelRows } from "../lib/modelstudio/projects";
import { listIssues } from "../lib/issues";
import {
  groupByJob,
  listActivePackages,
  listContainers,
  listDeliveries,
  listMovementsSince,
  saveContainer,
  type StorageContainer,
} from "../lib/storage";
import { DayRecapCard } from "../components/warehouse/DayRecapCard";
import { dayRecap, localMidnightIso } from "../lib/warehouse/dayRecap";
import { jobTallies } from "../lib/warehouse/jobTally";
import { boxesForJob, jobChips } from "../lib/warehouse/jobStrip";
import { JobStrip } from "../components/warehouse/JobStrip";
import { partitionTestPackages, testProjectIds } from "../lib/warehouse/testPartition";
import { finalizedProjectIds, hideFinalized } from "../lib/warehouse/sendToSite";
import { filterSuppliesByName, listSupplies, lowStockFirst, onHandLabel } from "../lib/ops";
import { listTakeoffs } from "../lib/takeoffs";
import {
  cardLabel,
  cardLink,
  listScheduledMarks,
  untaggedMarks,
  WAREHOUSE_CARDS,
  warehouseCounts,
  type CardId,
} from "../lib/warehouse/warehouseCards";
import { toLocationsById } from "../lib/warehouse/containment";
import { splitUnits } from "../lib/warehouse/splitUnits";
import { useOutbox } from "../lib/offline/useOutbox";
import { useScanWedge } from "../lib/warehouse/scanWedge";
import type { FindAnswer } from "../lib/warehouse/find";
import { baysSummary, glowFromHits, splitYard, yardSummary, yardTiles, type YardTile } from "../lib/warehouse/yard";
import { prefetchWarehousePack } from "../lib/queryClient";
import { useT } from "../lib/i18n";

/** Stable empties, so a loading cache is not a new array every render. */
const NO_BOXES: StorageContainer[] = [];

export function Warehouse() {
  // Pick 30: a desk-mounted hardware scanner routes straight to the package
  // or container it reads, same as the camera flow.
  useScanWedge();
  const t = useT();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { effectiveRole } = useEffectiveRole();
  const supervisor = isSupervisorPlus(effectiveRole);
  // The yard's shape is a foreman's call since 2026-12-04 (owner's capability
  // map): adding a container, its posters, and turning a bay off. Installers
  // keep every everyday warehouse action. save_storage_container agrees.
  const lead = isForemanPlus(effectiveRole);
  const { counts: outbox } = useOutbox();
  const [searchParams] = useSearchParams();
  const initialQuery = searchParams.get("q") ?? undefined;
  const cardParam = searchParams.get("card");
  const card = WAREHOUSE_CARDS.some((c) => c.id === cardParam) ? (cardParam as CardId) : null;
  const [newContainer, setNewContainer] = useState(false);
  const [minting, setMinting] = useState(false);
  const [answer, setAnswer] = useState<FindAnswer | null>(null);
  // A tapped job chip lights up the boxes holding its material.
  const [jobKey, setJobKey] = useState<string | null>(null);
  // Two pictures of the yard (owner call 2026-09-06): the boxes, or the bays.
  const [yardView, setYardView] = useState<"boxes" | "bays">("boxes");

  useEffect(() => {
    void prefetchWarehousePack();
  }, []);

  const studioJobModels = useQuery({ queryKey: ["studioJobModels"], queryFn: listJobModelRows });
  const jobsWithModels = useMemo(
    () => new Set((studioJobModels.data ?? []).map((r) => r.project_id)),
    [studioJobModels.data],
  );
  const waiting = outbox.warehouse;

  const projects = useQuery({ queryKey: ["projects"], queryFn: listProjects });
  const projectsAll = useQuery({ queryKey: ["projectsAll"], queryFn: listProjectsAnyStatus });
  const packages = useQuery({ queryKey: ["storagePackages"], queryFn: listActivePackages });
  const containers = useQuery({ queryKey: ["storageContainers"], queryFn: listContainers });
  const locations = useQuery({ queryKey: ["locations"], queryFn: listLocations });
  // Foremen and above only: list_issues refuses an installer, and the open
  // damage it feeds below is theirs to act on. Asked unconditionally, every
  // installer who opened this page got a refused read and its retry.
  const issues = useQuery({ queryKey: ["issues"], queryFn: listIssues, enabled: isForemanPlus(effectiveRole) });
  const todayIso = localMidnightIso(new Date());
  const movementsToday = useQuery({
    queryKey: ["movementsSince", todayIso],
    queryFn: () => listMovementsSince(todayIso),
  });
  const deliveries = useQuery({ queryKey: ["deliveries"], queryFn: listDeliveries });
  const supplies = useQuery({ queryKey: ["supplies"], queryFn: listSupplies });
  const takeoffs = useQuery({ queryKey: ["takeoffs"], queryFn: listTakeoffs });
  const openTakeoffs = (takeoffs.data ?? []).filter(
    (t) => t.status === "requested" || t.status === "acknowledged" || t.status === "ready",
  ).length;

  const [supplyQ, setSupplyQ] = useState("");
  const supplyMatches = useMemo(
    () => lowStockFirst(filterSuppliesByName(supplies.data ?? [], supplyQ)),
    [supplies.data, supplyQ],
  );
  const SUPPLY_ROWS_SHOWN = 12;
  const supplyPreview = supplyMatches.slice(0, SUPPLY_ROWS_SHOWN);

  const testIds = testProjectIds(projects.data ?? []);
  const activeIds = useMemo(
    () => (projects.data ?? []).map((p) => p.id).filter((id) => !testIds.has(id)),
    [projects.data, testIds],
  );
  const marks = useQuery({
    queryKey: ["scheduledMarks", activeIds],
    queryFn: () => listScheduledMarks(activeIds),
    enabled: activeIds.length > 0,
  });

  const rows = packages.data ?? [];
  const boxes = containers.data ?? NO_BOXES;
  const byId = useMemo(() => new Map(boxes.map((c) => [c.id, c])), [boxes]);
  const locsById = useMemo(() => toLocationsById(locations.data ?? []), [locations.data]);
  const jobCode = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of projectsAll.data ?? []) m.set(p.id, p.job_code);
    return m;
  }, [projectsAll.data]);
  const openDamage = (issues.data ?? []).filter(
    (i) => i.kind === "damage" && i.status === "open",
  );

  // A finalized job's material is off this page (owner ask 2026-09-06) and
  // on /warehouse/history; the Boneyard is always here.
  const finalized = useMemo(() => finalizedProjectIds(projectsAll.data ?? []), [projectsAll.data]);
  const { real: realAll, testing } = partitionTestPackages(rows, testIds);
  const real = useMemo(() => hideFinalized(realAll, finalized), [realAll, finalized]);
  const counts = warehouseCounts(real, boxes, marks.data ?? [], openDamage.length);
  const ready = packages.isSuccess && containers.isSuccess;
  const recap = dayRecap(
    movementsToday.data ?? [],
    real,
    (deliveries.data ?? []).map((d) => ({ id: d.id, label: d.label ?? t("warehouse.page.aDelivery") })),
  );
  const untagged = untaggedMarks(real, marks.data ?? []);
  const split = splitUnits(real, byId, locsById, t);
  const goingOut = real.filter((p) => p.status === "checked_out");
  const testingByJob = groupByJob(testing);

  // What Find points at lights up on the yard.
  const glow = useMemo(() => {
    if (!answer) return new Set<string>();
    if (answer.kind === "container") return glowFromHits(answer.hits, answer.container.id);
    if ("hits" in answer) return glowFromHits(answer.hits);
    if (answer.kind === "package") return glowFromHits([answer.hit]);
    return new Set<string>();
  }, [answer]);
  const chips = useMemo(() => jobChips(jobTallies(real, jobCode), t), [real, jobCode, t]);
  const lit = useMemo(() => {
    const chip = chips.find((c) => c.key === jobKey);
    if (!chip) return glow;
    return new Set([...glow, ...boxesForJob(chip, real)]);
  }, [chips, jobKey, glow, real]);
  const tiles = useMemo(
    () => yardTiles(boxes, real, jobCode, new Date(), lit, t),
    [boxes, real, jobCode, lit, t],
  );
  const yard = useMemo(() => splitYard(tiles), [tiles]);
  // The bays view lights the same way the boxes do: a job chip or a Find
  // answer pointing at a bay flips the picture over so the glow is seen.
  useEffect(() => {
    if (yard.bays.some((b) => b.glow) && !yard.boxes.some((b) => b.glow)) setYardView("bays");
  }, [yard]);

  // Turning a bay off once the job's material has gone out. The rule (empty
  // first) is checked by the button AND here, so a stale screen cannot
  // archive a bay somebody just set material aside in.
  const turnOff = useMutation({
    mutationFn: async (bay: YardTile) => {
      const row = byId.get(bay.id);
      if (!row) throw new Error(t("warehouse.page.bayGone"));
      if (real.some((p) => p.status === "stored" && p.container_id === bay.id)) {
        throw new Error(t("warehouse.page.bayStillHolds", { name: bay.name }));
      }
      // save_storage_container overwrites the whole row, so the untouched
      // fields go back as they came — sending only `active` would wipe notes.
      await saveContainer({
        id: row.id,
        name: row.name,
        address: row.address,
        accessCode: row.access_code,
        notes: row.notes,
        active: false,
      });
    },
    onSuccess: () => void qc.invalidateQueries({ queryKey: ["storageContainers"] }),
    onError: (e) => alert(formatApiError(e)),
  });

  // The next truck: the soonest expected delivery that has not arrived.
  const nextTruck = useMemo(() => {
    const today = new Date().toISOString().slice(0, 10);
    return (deliveries.data ?? [])
      .filter((d) => !d.arrived_on && d.expected_at && d.expected_at.slice(0, 10) >= today)
      .sort((a, b) => (a.expected_at ?? "").localeCompare(b.expected_at ?? ""))[0] ?? null;
  }, [deliveries.data]);

  const posters = useMutation({
    mutationFn: async (list: StorageContainer[]) => {
      const pdf = await containerPostersPdf(list);
      downloadPdf(pdf, "container-posters.pdf");
    },
    onError: (e) => alert(formatApiError(e)),
  });

  return (
    <div className="page wh-page">
      <header className="page-header">
        <div>
          <p className="home-greeting">{t("warehouse.page.title")}</p>
          <h1>{t("warehouse.page.h1")}</h1>
        </div>
      </header>

      {/* Pinned: the one question, always on screen. */}
      <FindBar
        packages={rows}
        containers={boxes}
        projects={projects.data ?? []}
        scheduledMarks={marks.data ?? []}
        supplies={supplies.data ?? []}
        locationsById={locsById}
        initialQuery={initialQuery}
        jobsWithModels={jobsWithModels}
        onAnswer={setAnswer}
      />

      {waiting > 0 && (
        <p className="wh-pending">
          {t(waiting === 1 ? "warehouse.page.pending.one" : "warehouse.page.pending.many", { n: waiting })}
        </p>
      )}

      {/* The yard. */}
      <section className="yard-section" aria-label={t("warehouse.yard.ariaLabel")}>
        <div className="wh-row" style={{ marginBottom: 6 }}>
          <div className="yard-views" role="group" aria-label={t("warehouse.page.whatToShow")}>
            <button
              type="button"
              className="yard-view"
              aria-pressed={yardView === "boxes"}
              onClick={() => setYardView("boxes")}
            >
              {t("warehouse.page.boxes")}<b>{yard.boxes.length}</b>
            </button>
            <button
              type="button"
              className="yard-view"
              aria-pressed={yardView === "bays"}
              onClick={() => setYardView("bays")}
            >
              {t("warehouse.page.baysLabel")}<b>{yard.bays.length}</b>
            </button>
          </div>
          {lead && <div className="wh-actions">
            <button
              className="button-like"
              disabled={posters.isPending || boxes.length === 0}
              onClick={() =>
                posters.mutate(
                  boxes.filter((c) => (yardView === "bays") === ((c.kind ?? "conex") === "bay")),
                )
              }
              title={yardView === "bays" ? t("warehouse.page.postersBay") : t("warehouse.page.postersBox")}
            >
              {t("warehouse.page.allPosters")}
            </button>
          </div>}
        </div>
        <p className="muted yard-summary">
          {!ready ? t("warehouse.page.loadingYard") : yardView === "bays" ? baysSummary(yard.bays, t) : yardSummary(yard.boxes, t)}
        </p>
        {yardView === "bays" ? (
          <Bays
            bays={yard.bays}
            busyId={turnOff.isPending ? turnOff.variables?.id ?? null : null}
            onTurnOff={lead ? (b) => turnOff.mutate(b) : undefined}
          />
        ) : (
          <Yard tiles={yard.boxes} onAdd={lead ? () => setNewContainer(true) : undefined} />
        )}
        {packages.isError && <p className="error">{formatApiError(packages.error)}</p>}
      </section>

      {/* The next truck — checking one in and logging one both belong to
          whoever is at the tailgate (S3), open to everyone. */}
      <section className="detail-card wh-card yard-truck" aria-label={t("warehouse.page.nextTruck")}>
        <div className="wh-row">
          <div className="wh-row-main">
            <span className="wh-row-title">
              {nextTruck
                ? t("warehouse.page.truckLine", { date: nextTruck.expected_at!.slice(0, 10), label: nextTruck.label ?? t("warehouse.page.delivery") })
                : t("warehouse.page.noTruck")}
            </span>
            <span className="wh-row-sub">
              {nextTruck ? t("warehouse.page.checkAgainstList") : t("warehouse.page.logWhenLands")}
            </span>
          </div>
          <div className="wh-actions">
            {nextTruck ? (
              <Link className="button-like active-pill" to={`/storage/d/${nextTruck.id}`}>
                {t("warehouse.page.openItsList")}
              </Link>
            ) : null}
          </div>
        </div>
        <div className="row-gap" style={{ marginTop: 8 }}>
          <Link className="button-like" to="/storage/deliveries">
            {t("warehouse.page.deliveriesCheckIn")}
          </Link>
          <Link className="button-like" to="/storage/log-delivery">
            {t("warehouse.page.logDelivery")}
          </Link>
        </div>
      </section>

      {/* Problems that need a person. The counts ARE the warehouse's health
          (lib/warehouse/warehouseCards.ts), for everyone (ADR-0007). */}
      <div className="yard-chips" role="group" aria-label={t("warehouse.page.needsAttention")}>
        {WAREHOUSE_CARDS.map((c) => (
          <Link
            key={c.id}
            to={cardLink(c.id)}
            className={`yard-chip${c.tone && ready && counts[c.id] > 0 ? ` yard-chip--${c.tone}` : ""}${card === c.id ? " yard-chip--on" : ""}`}
          >
            <b>{ready ? counts[c.id] : "–"}</b> {cardLabel(c.id, t)}
          </Link>
        ))}
        {split.length > 0 ? (
          <span className="yard-chip yard-chip--warn" title={split.slice(0, 5).map((s) => `W${s.markCode}`).join(", ")}>
            <b>{split.length}</b> {t("warehouse.page.splitAcross")}
          </span>
        ) : null}
        {openDamage.length > 0 ? (
          <Link to="/issues" className="yard-chip yard-chip--danger">
            <b>{openDamage.length}</b> {t(openDamage.length === 1 ? "warehouse.page.damageReport.one" : "warehouse.page.damageReport.many")}
          </Link>
        ) : null}
      </div>
      {untagged.length > 0 ? (
        <p className="muted" style={{ margin: "6px 0 0", fontSize: 13 }}>
          <strong>{untagged.length}</strong>{" "}
          {t(untagged.length === 1 ? "warehouse.page.untagged.one" : "warehouse.page.untagged.many")}
          {" "}— <Link to={cardLink("not-tagged")}>{t("warehouse.page.seeWhich")}</Link>.
        </p>
      ) : null}
      {card && <CardList card={card} packages={real} containers={boxes} jobCode={jobCode} />}

      {/* Every other door, one row. Same role conditions as before: all crew. */}
      <div className="row-gap yard-actions" role="group" aria-label={t("warehouse.page.actions")}>
        <Link className="button-like" to="/storage/tag">
          {t("warehouse.page.tagPackages")}
        </Link>
        <Link className="button-like" to="/storage/arrive">
          {t("warehouse.page.arrivalCheck")}
        </Link>
        <Link className="button-like" to="/storage/out">
          {t("warehouse.page.setAsideCheckOut")}
        </Link>
        <Link className="button-like" to="/warehouse/materials">
          {t("warehouse.page.jobMaterials")}
        </Link>
        <Link className="button-like" to="/takeoffs">
          {t("warehouse.page.takeoffs")}{openTakeoffs > 0 ? ` · ${t("warehouse.page.openCount", { n: openTakeoffs })}` : ""}
        </Link>
        <Link className="button-like" to="/supplies">
          {t("warehouse.page.takeSupplies")}
        </Link>
        <button className="button-like" onClick={() => setMinting(true)}>
          {t("warehouse.mintForm.title")}
        </button>
        <Link className="button-like" to="/warehouse/history">
          {t("storage.history.title")}
        </Link>
      </div>

      {/* Jobs on the yard (owner ask 2026-09-06): the per-job unit tally,
          drawn in the job's colour and tied to the picture — tap a job and
          the boxes holding its material light up. */}
      {packages.isSuccess && <JobStrip chips={chips} selected={jobKey} onSelect={setJobKey} />}

      <Explain id="wh-more" summary={t("warehouse.page.moreFold")} raw>
        {packages.isSuccess && movementsToday.isSuccess && deliveries.isSuccess && (
          <DayRecapCard recap={recap} />
        )}
        {goingOut.length > 0 && (
          <div className="home-projects" style={{ marginTop: 8 }}>
            {groupByJob(goingOut).slice(0, 40).map((g) => (
              <div key={g.projectId ?? "none"} className="project-card home-project">
                <div className="home-project-head">
                  <div className="wh-row-main">
                    <div className="wh-row-title">{jobCode.get(g.projectId ?? "") ?? t("warehouse.page.noJob")}</div>
                    <div className="wh-row-sub">
                      {t(g.packages.length === 1 ? "warehouse.page.packagesOut.one" : "warehouse.page.packagesOut.many", { n: g.packages.length })}
                    </div>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
        <div style={{ marginTop: 10 }}>
          <input
            type="search"
            placeholder={t("supplies.searchPlaceholder")}
            value={supplyQ}
            onChange={(e) => setSupplyQ(e.target.value)}
            style={{ width: "100%", margin: "6px 0" }}
            aria-label={t("supplies.searchAria")}
          />
          <ul className="unit-list" style={{ margin: 0 }}>
            {supplyPreview.map((s2) => (
              <li key={s2.id} className="find-row">
                <div style={{ minWidth: 0 }}>
                  <strong>{s2.name}</strong> <span className="wh-row-sub">{onHandLabel(s2)}</span>
                </div>
              </li>
            ))}
          </ul>
          {supplyMatches.length === 0 && (
            <p className="muted" style={{ margin: "6px 0 0" }}>
              {supplyQ.trim() ? t("supplies.nothingNamedLike", { q: supplyQ.trim() }) : t("warehouse.page.catalogEmpty")}
            </p>
          )}
          {supplyMatches.length > SUPPLY_ROWS_SHOWN && (
            <p className="muted" style={{ margin: "6px 0 0", fontSize: 12 }}>
              {t("warehouse.page.showingOf", { shown: SUPPLY_ROWS_SHOWN, total: supplyMatches.length })}
            </p>
          )}
        </div>
      </Explain>

      {/* Supervisor+ only — an installer or foreman's `projects` list never
          has a testing project in it (RLS), so this section would always be
          empty for them; showing it anyway would just be confusing clutter. */}
      {supervisor && (
        <section id="testing">
          <h2>{t("warehouse.page.testing")}</h2>
          <Explain id="wh-testing">{t("warehouse.page.testingBlurb")}</Explain>
          {testingByJob.length > 0 ? (
            <div className="home-projects">
              {testingByJob.map((g) => (
                <div key={g.projectId ?? "none"} className="project-card home-project">
                  <div className="home-project-head">
                    <div className="wh-row-main">
                      <div className="wh-row-title">{jobCode.get(g.projectId ?? "") ?? t("warehouse.page.testing")}</div>
                      <div className="wh-row-sub">
                        {t(g.packages.length === 1 ? "warehouse.page.testPackages.one" : "warehouse.page.testPackages.many", { n: g.packages.length })}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="muted">{t("warehouse.page.noTestPackages")}</p>
          )}
        </section>
      )}

      {/* Absorbed from the Storage hub (ticket 18). */}
      {newContainer && (
        <ContainerForm
          onClose={() => setNewContainer(false)}
          onSaved={(c) => {
            setNewContainer(false);
            void qc.invalidateQueries({ queryKey: ["storageContainers"] });
            navigate(`/storage/c/${c.id}`);
          }}
        />
      )}
      {minting && (
        <MintForm
          onClose={() => setMinting(false)}
          onMinted={() => {
            setMinting(false);
            void qc.invalidateQueries({ queryKey: ["storagePackages"] });
            void qc.invalidateQueries({ queryKey: ["storageBlanks"] });
          }}
        />
      )}
    </div>
  );
}
