import { supabase } from './supabase';
import { BUILD_ID } from './pwa/buildInfo';

// Only announcements included in THIS client build may appear. A backend-first
// rollout must not advertise a feature the phone has not downloaded yet.
export const INCLUDED_UPDATE_IDS = [
  '2026-10-03-unit-size-history',
  '2026-10-03-work-configuration-controls',
  '2026-10-03-crew-goal',
  // Monthly core-value reviews (20261106000000/20261106010000). The feature
  // itself stays behind company_settings.values_scheduler_enabled (off by
  // default) — this id only controls whether the ANNOUNCEMENT may show once
  // this client build is live; it does not turn on assignment dealing.
  '2026-10-03-monthly-values-review',
  '2026-10-01-ask-ai-issues', '2026-10-01-learning-rounds', '2026-10-01-model-contrast', '2026-10-01-schedule-date-inputs',
  '2026-10-01-searchable-supply-jobs', '2026-10-01-searchable-costing-jobs',
  '2026-10-01-daily-logs-page',
  // Release 1, the new front door (20261031000000).
  '2026-09-23-new-design-choice', '2026-09-23-prep-time', '2026-09-23-new-design-owner-switches',
  '2026-09-22-ai-field-work', '2026-09-22-ai-crew-records', '2026-09-22-field-job-notices',
  '2026-09-22-crew-unit-records',
  '2026-09-22-hex-portal', '2026-09-23-learning-review',
  '2026-09-22-easier-clock-and-forms',
  '2026-09-21-photos', '2026-09-21-voice', '2026-09-21-time-off',
  '2026-09-21-team-reports', '2026-09-21-leave-review',
  '2026-09-22-update-popup', '2026-09-22-ask-text', '2026-09-22-export-scroll',
  '2026-09-23-using-forge-previews',
  '2026-09-25-signed-in-offline',
  '2026-09-23-clock-counts-once', '2026-09-23-time-needs-review',
  '2026-09-23-ai-daily-log', '2026-09-23-ask-actions',
  '2026-09-25-unit-complete', '2026-09-25-weak-signal-screen',
  '2026-09-25-unit-photos-send',
  '2026-09-25-ask-latest-in-view',
  '2026-09-25-pin-lock',
  '2026-09-25-toolbox-signing',
  '2026-09-25-pin-setting',
  '2026-09-25-queued-work-stays-yours',
  '2026-09-28-legacy-clock-recovery',
  '2026-09-25-offline-toolbox-signing',
  '2026-09-28-update-reload',
  '2026-09-27-bill-to',
  '2026-09-24-ai-schedule-review',
  '2026-09-30-schedule-time-conflicts',
  '2026-09-30-schedule-conflict-details',
  '2026-09-28-faster-first-open',
  '2026-09-29-phone-work-unit-plan',
  '2026-09-30-monday-plan-files',
  '2026-09-30-monday-file-status',
  '2026-09-29-install-photo-queue-visibility',
  '2026-09-30-voice-descriptions',
  '2026-09-30-qc-photo-suggestions',
  '2026-09-30-safety-picture-review',
  '2026-09-30-qc-review-record',
  '2026-09-30-qc-review-history',
  '2026-09-30-ask-take-me-there',
  '2026-09-30-ask-guided-clock',
  '2026-09-30-ask-timing-readiness',
  '2026-10-01-smoother-unit-work',
  '2026-09-30-unit-contributors',
  '2026-10-01-daily-log-drafts',
  '2026-10-01-semimonthly-pay-periods',
  '2026-10-01-job-phone-layout',
  '2026-10-01-receipt-viewer',
  // Photo and receipt export (20261118000000).
  '2026-10-06-photo-receipt-export',
  // Export content choice: job photos only or receipts only (20261121000000).
  '2026-10-06-export-job-photos-only',
  '2026-10-07-job-grouped-photo-exports',
  '2026-10-07-photo-zip-batch',
  '2026-10-08-site-readiness',
  '2026-10-08-job-location',
  '2026-10-08-glass-shimmer-icon',
  '2026-10-20-clock-refresh-recovery',
  // The Workday release (20261130230000): one note for everyone, one for foremen and above.
  '2026-11-22-new-look-workday', '2026-11-22-plan-and-activities',
  '2026-11-22-workday-tidy', '2026-11-23-job-search-upcoming',
  // Plans, company work, job scopes, unit flags and undo (20261201030000): everyone, then foremen and above.
  '2026-12-01-workday-plans-company-work', '2026-12-01-foreman-scopes-and-flags',
  '2026-12-01-unit-sizes-from-own-plans',
  // Release 1 clean-up and access changes (20261204010000): office, foremen and above, then everyone.
  '2026-12-04-workday-for-everyone', '2026-12-04-foreman-crew-time', '2026-12-04-installer-access',
  // Time off and importing units from drawings (20261221000000).
  '2026-12-21-request-time-off', '2026-12-21-review-time-off', '2026-12-21-import-units-from-drawings',
  '2026-12-22-unit-card-map-materials', '2026-12-22-job-material-totals',
] as const;
export interface AppUpdate {
  id: string; published_on: string; audience: number[]; kind: 'fix' | 'improvement';
  title_en: string; title_es: string; body_en: string; body_es: string; href: string | null;
}
export function updateRoleRank(role: string | null | undefined): number | null {
  if (role === 'installer') return 0;
  if (role === 'foreman' || role === 'lead') return 1;
  if (role === 'supervisor' || role === 'admin') return 2;
  if (role === 'owner' || role === 'big_boss') return 3;
  return null;
}
export function visibleUpdates(rows: AppUpdate[], role: string | null | undefined): AppUpdate[] {
  const rank = updateRoleRank(role);
  if (rank === null) return [];
  return rows.filter(r => INCLUDED_UPDATE_IDS.includes(r.id as typeof INCLUDED_UPDATE_IDS[number]) && r.audience.includes(rank))
    .sort((a,b) => b.published_on.localeCompare(a.published_on) || a.id.localeCompare(b.id));
}
export const updateBuildReceipt = (buildId = BUILD_ID) => `build:${buildId || 'unversioned'}`;
export async function listAppUpdates(): Promise<{rows: AppUpdate[]; allowed: boolean}> {
  const {data,error} = await supabase.from('app_release_notes')
    .select('id,published_on,audience,kind,title_en,title_es,body_en,body_es,href')
    .in('id', [...INCLUDED_UPDATE_IDS]).order('published_on', {ascending:false});
  if (error) throw error;
  // An empty, role-filtered feed alone does not distinguish another-role
  // release from a partner or revoked account. Do not show those a crew popup.
  const access = await supabase.rpc('can_read_app_update', {p_audience:[0,1,2,3]});
  if (access.error) throw access.error;
  return {rows: data ?? [], allowed: access.data === true};
}
export function safeUpdateLink(href: string | null): string | null {
  return href && /^\/[a-z0-9][a-z0-9/-]*$/.test(href) ? href : null;
}
const EVENT = 'forge-updates-read';
const key = (userId:string) => `forge.updates.read.${userId}`;
const memory = new Map<string,string>();
export function readUpdateReceipt(userId:string): string {
  try { return memory.get(userId) ?? localStorage.getItem(key(userId)) ?? '[]'; }
  catch { return memory.get(userId) ?? '[]'; }
}
export function receiptIds(raw:string): string[] {
  try { const v:unknown = JSON.parse(raw); return Array.isArray(v) ? v.filter((id):id is string => typeof id==='string') : []; }
  catch { return []; }
}
export function markUpdatesRead(userId:string, ids:string[]): void {
  const raw=JSON.stringify([...new Set([...receiptIds(readUpdateReceipt(userId)),...ids])]);
  memory.set(userId,raw);
  try { localStorage.setItem(key(userId),raw); } catch { /* Session dismissal still works when storage is unavailable. */ }
  window.dispatchEvent(new Event(EVENT));
}
export function subscribeUpdateReceipts(callback:()=>void):()=>void {
  const storage=(event:StorageEvent)=>{if(event.key?.startsWith('forge.updates.read.')){memory.delete(event.key.slice('forge.updates.read.'.length));callback();}};
  window.addEventListener(EVENT,callback);window.addEventListener('storage',storage);
  return ()=>{window.removeEventListener(EVENT,callback);window.removeEventListener('storage',storage);};
}
