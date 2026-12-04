// The Work screen's phrasebook (crew redesign Release 1, 2026-09-23) —
// English and Spanish side by side, the same contract as catalog.ts.
//
// WHY A SECOND FILE: the main catalog ships in the entry chunk every phone
// downloads before it can draw anything, and that chunk sits a hair under
// its budget (scripts/check-bundle-budget.mjs). The Work screen, the new
// Schedule tab and their sheets are lazy routes, so their strings ride
// in THEIR chunk and register themselves into the live catalog the moment it
// loads (registerCatalog below) — before any of those components renders.
// Type-wise the keys are still part of TKey (catalog.ts imports this file's
// key TYPE only, which costs the entry nothing), so t("work.…") is checked
// like every other key.
//
// Every component under components/work/ and pages/work/ imports this file
// for its side effect, so a component rendered on its own — in a test, say —
// still speaks. A key used before registration renders empty, never a bare
// key (translate() never returns the key), and never crashes.

import type { CatalogEntry } from "./translate";
import { registerCatalog } from "./catalog";

export const WORK_CATALOG = {
  "work.goal.title": { en: "Crew goal", es: "Meta del equipo" },
  "work.goal.loading": { en: "Loading crew hours…", es: "Cargando horas del equipo…" },
  "work.goal.unavailable": { en: "Crew hours are unavailable right now.", es: "Las horas del equipo no están disponibles ahora." },
  "work.goal.retry": { en: "Retry", es: "Reintentar" },
  "work.goal.goal": { en: "Approved goal · crew labor hours", es: "Meta aprobada · horas de trabajo del equipo" },
  "work.goal.unset": { en: "Not set", es: "Sin definir" },
  "work.goal.revision": { en: "revision", es: "revisión" },
  "work.goal.recorded": { en: "Recorded hours", es: "Horas registradas" },
  "work.goal.running": { en: "Running time · provisional", es: "Tiempo en curso · provisional" },
  "work.goal.allowance": { en: "Available within goal", es: "Disponible dentro de la meta" },
  "work.goal.notForecast": { en: "Available hours are not work left.", es: "Las horas disponibles no son el trabajo pendiente." },
  "work.goal.needsReview": { en: "{count} time records need review", es: "{count} registros de tiempo necesitan revisión" },
  "work.goal.details": { en: "Time details", es: "Detalles del tiempo" },
  "work.goal.counts": { en: "{open} open shifts · {unresolved} need review", es: "{open} turnos abiertos · {unresolved} necesitan revisión" },
  "work.goal.saved": { en: "Saved snapshot from", es: "Copia guardada del" },
  "work.goal.asOf": { en: "As of", es: "Actualizado al" },
  "work.goal.caveat": { en: "Available hours are not a forecast of work left. Open and unresolved time can change this total; finishing and QC must be checked separately.", es: "Las horas disponibles no predicen el trabajo pendiente. El tiempo abierto y sin resolver puede cambiar este total; la terminación y el control de calidad se revisan por separado." },
  "work.today.starts": { en: "Starts {time}", es: "Empieza {time}" },
  "work.today.noTime": { en: "Start time not set", es: "Hora de inicio sin definir" },
  "work.today.with": { en: "With {names}", es: "Con {names}" },
  "work.today.truck": { en: "Truck: {truck}", es: "Camión: {truck}" },
  "work.today.updated": { en: "Updated {time}", es: "Actualizado {time}" },
  "work.today.changed": { en: "Changed", es: "Cambió" },
  "work.today.savedFrom": {
    en: "Showing your schedule from {time} — can't reach Forge",
    es: "Mostrando tu horario de las {time}: no hay conexión con Forge",
  },
  "work.today.unreachable": {
    en: "Can't reach Forge right now. Your schedule shows when you're back in signal.",
    es: "No hay conexión con Forge ahora. Tu horario aparecerá cuando vuelva la señal.",
  },
  "work.today.viewSchedule": { en: "Schedule", es: "Horario" },
  "work.today.directions": { en: "Directions", es: "Cómo llegar" },
  "work.today.meetTruck": { en: "Meet the truck — {label}", es: "Recibe el camión — {label}" },
  "work.today.delivery": { en: "delivery", es: "entrega" },
  "work.prep.reason.Gathering": { en: "Gathering", es: "Juntando material" },
  "work.prep.reason.Hauling": { en: "Hauling", es: "Acarreando" },
  "work.prep.reason.Setup": { en: "Setup", es: "Preparación" },
  "work.prep.reason.Errand": { en: "Errand", es: "Mandado" },
  "work.prep.reason.Cleanup": { en: "Cleanup", es: "Limpieza" },
  "work.prep.reason.Other": { en: "Other", es: "Otro" },
  "work.problem.title": { en: "Report a problem", es: "Reportar un problema" },
  "work.problem.help": { en: "Your lead sees it right away.", es: "Tu encargado lo ve de inmediato." },
  "work.problem.kind.blocker": { en: "I'm blocked", es: "Estoy bloqueado" },
  "work.problem.kind.damage": { en: "Damage", es: "Daño" },
  "work.problem.kind.missing": { en: "Missing material", es: "Falta material" },
  "work.problem.kind.complication": { en: "Something else", es: "Otra cosa" },
  "work.problem.urgent": { en: "Urgent", es: "Urgente" },
  "work.problem.note": { en: "What's going on?", es: "¿Qué está pasando?" },
  "work.problem.send": { en: "Send to my lead", es: "Enviar a mi encargado" },
  "work.problem.sending": { en: "Sending…", es: "Enviando…" },
  "work.problem.sent": { en: "Sent. Your lead will see it.", es: "Enviado. Tu encargado lo verá." },
  "work.problem.onUnit": { en: "About {label}", es: "Sobre {label}" },
  "work.problem.cancel": { en: "Cancel", es: "Cancelar" },
  "work.headsUp.toolbox": { en: "Toolbox talk not signed yet", es: "Charla de seguridad sin firmar" },
  "work.headsUp.photo.one": {
    en: "1 photo hasn't sent for over an hour",
    es: "1 foto lleva más de una hora sin enviarse",
  },
  "work.headsUp.photo.many": {
    en: "{n} photos haven't sent for over an hour",
    es: "{n} fotos llevan más de una hora sin enviarse",
  },
  "work.headsUp.assignment": { en: "Your schedule changed", es: "Tu horario cambió" },
  "work.headsUp.qc.one": { en: "1 unit is waiting for QC", es: "1 unidad espera QC" },
  "work.headsUp.qc.many": { en: "{n} units are waiting for QC", es: "{n} unidades esperan QC" },
  "work.headsUp.a11y": { en: "Heads-ups", es: "Avisos" },
  "work.lead.jobs": { en: "Jobs", es: "Trabajos" },
  "work.lead.crew": { en: "Crew", es: "Equipo" },
  // K1.6: the Schedule tab.
  "work.schedule.showMore": { en: "Show more · through {day}", es: "Mostrar más · hasta el {day}" },
  "work.schedule.nothingThrough": {
    en: "Nothing published through {day} yet.",
    es: "Todavía no hay nada publicado hasta el {day}.",
  },
  "work.schedule.editInScheduling": { en: "View only — edit in Scheduling", es: "Solo lectura: edita en Programación" },
  "work.lead.overview": { en: "Overview", es: "Panorama" },
  "work.lead.timecards": { en: "Team timecards", es: "Tarjetas del equipo" },

  // ---- The cross-job Daily Logs page (Horizon parity, 2026-10-01) --------
  "dailyLogsPage.title": { en: "Daily Logs", es: "Registros diarios" },
  "dailyLogsPage.subtitle": { en: "All logs across your jobs", es: "Todos los registros de tus trabajos" },
  "dailyLogsPage.search": { en: "Search project, summary, author", es: "Buscar trabajo, resumen, autor" },
  "dailyLogsPage.searchJob": { en: "Search jobs", es: "Buscar trabajos" },
  "dailyLogsPage.noJobsMatch": { en: "No jobs match that search.", es: "Ningún trabajo coincide con esa búsqueda." },
  "dailyLogsPage.from": { en: "From", es: "Desde" },
  "dailyLogsPage.to": { en: "To", es: "Hasta" },
  "dailyLogsPage.rangeNote": { en: "Showing {from} – {to}. A progress reading on a card is as of that log's own date, not today.", es: "Mostrando {from} – {to}. El progreso de una tarjeta es a la fecha de ese registro, no de hoy." },
  "dailyLogsPage.loadMore": { en: "Load more", es: "Cargar más" },
  "dailyLogsPage.notFound": { en: "That log couldn't be found.", es: "No se encontró ese registro." },
  "dailyLogsPage.unknownJob": { en: "Job no longer in Forge", es: "Trabajo ya no está en Forge" },
  "dailyLogsPage.back": { en: "Back", es: "Atrás" },
  "dailyLogsPage.copyLink": { en: "Copy link", es: "Copiar enlace" },
  "dailyLogsPage.print": { en: "Print", es: "Imprimir" },
  "dailyLogsPage.linkCopied": { en: "Link copied", es: "Enlace copiado" },
  "dailyLogsPage.linkCopyFailed": { en: "Couldn't copy the link", es: "No se pudo copiar el enlace" },
  "dailyLogsPage.submitted": { en: "SUBMITTED", es: "ENVIADO" },
  "dailyLogsPage.submittedOn": { en: "Submitted {date}", es: "Enviado {date}" },
  "dailyLogsPage.facts.project": { en: "Project", es: "Proyecto" },
  "dailyLogsPage.facts.date": { en: "Date", es: "Fecha" },
  "dailyLogsPage.facts.submittedBy": { en: "Submitted by", es: "Enviado por" },
  "dailyLogsPage.allJobs": { en: "All jobs", es: "Todos los trabajos" },
  "dailyLogsPage.card.photos": { en: "{count} photo(s)", es: "{count} foto(s)" },
  "dailyLogsPage.card.stopped": { en: "Stopped", es: "Detenido" },
  "dailyLogsPage.card.needed": { en: "Needed tomorrow", es: "Se necesita mañana" },
  "dailyLogsPage.card.noPhotos": { en: "No photos", es: "Sin fotos" },
  "dailyLogsPage.card.latestAsOf": { en: "Latest in this range, as of {date}", es: "Más reciente en este rango, al {date}" },
  "dailyLogsPage.card.reportedAsOf": { en: "Reported as of {date}", es: "Reportado al {date}" },
  "dailyLogsPage.card.latestUnknown": { en: "Latest — date unknown", es: "Más reciente — fecha desconocida" },
  "dailyLogsPage.card.firstReading": { en: "first", es: "primera" },
  "dailyLogsPage.overview.title": { en: "Latest progress in this range", es: "Progreso más reciente en este rango" },
  "dailyLogsPage.overview.noneInWindow": { en: "No report for this job in the selected dates.", es: "No hay reporte de este trabajo en las fechas seleccionadas." },
  "dailyLogsPage.searchNoMatchYet": { en: "No matches in the {count} logs loaded so far. Load more to search further back.", es: "Sin coincidencias en los {count} registros cargados. Carga más para buscar más atrás." },
} satisfies Record<string, CatalogEntry>;

export type WorkKey = keyof typeof WORK_CATALOG;

registerCatalog(WORK_CATALOG);
