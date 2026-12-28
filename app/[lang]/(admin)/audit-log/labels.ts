/**
 * app/[lang]/(admin)/audit-log/labels.ts — readable labels for the audit-log table
 * (quick-kayinleong-115, U7).
 *
 * The audit log stores machine values: an action key ("coach_drilldown"), a target
 * reference ("agentProfiles/abc") and an epoch-millisecond timestamp. The viewer shows
 * them in people's words. Everything here is pure so it can be unit-tested without React:
 * it returns i18n sub-keys (under `adminAuditLog.actionLabels` / `targetLabels`) and a
 * formatted time. A key we do not know yet returns null, and the viewer falls back to
 * the raw value instead of hiding it.
 */

/** Audit action key as written by the writers → i18n sub-key under `adminAuditLog.actionLabels`. */
export const ACTION_LABEL_KEYS: Record<string, string> = {
  chat: 'chat',
  'role-assign': 'roleAssign',
  'coach-assign': 'coachAssign',
  'cohort-create': 'cohortCreate',
  'cohort-update': 'cohortUpdate',
  'cohort-delete': 'cohortDelete',
  model_config_publish: 'modelConfigPublish',
  erasure: 'erasure',
  'debug-clear-all-data': 'debugClearAllData',
  'flag-conversation': 'flagConversation',
  'flag-review': 'flagReview',
  'flag-dismiss': 'flagDismiss',
  'user-create': 'userCreate',
  'ratelimit-reset': 'ratelimitReset',
  'lead-create': 'leadCreate',
  'lead-update': 'leadUpdate',
  'lead-delete': 'leadDelete',
  'record-first-close': 'recordFirstClose',
  client_factsheet_ingest: 'clientFactsheetIngest',
  kb_contribution: 'kbContribution',
  coach_drilldown: 'coachDrilldown',
}

/** Firestore collection (first path segment of a target reference) → i18n sub-key under `adminAuditLog.targetLabels`. */
export const TARGET_LABEL_KEYS: Record<string, string> = {
  conversations: 'conversations',
  users: 'users',
  rateBudgets: 'rateBudgets',
  leads: 'leads',
  cohorts: 'cohorts',
  agentProfiles: 'agentProfiles',
  appConfig: 'appConfig',
  conversationFlags: 'conversationFlags',
  kbDocs: 'kbDocs',
  knowledgeGaps: 'knowledgeGaps',
  projects: 'projects',
  erasureRequests: 'erasureRequests',
  erasure: 'erasure',
}

/** i18n sub-key for a known audit action, or null when the action is not in the map. */
export function actionLabelKey(action: string): string | null {
  return Object.hasOwn(ACTION_LABEL_KEYS, action) ? ACTION_LABEL_KEYS[action] : null
}

/** The collection a target reference points at ("agentProfiles/abc" → "agentProfiles"). */
export function targetCollection(targetRef: string): string {
  return targetRef.split('/')[0] ?? targetRef
}

/** i18n sub-key for a known target collection, or null when it is not in the map. */
export function targetLabelKey(targetRef: string): string | null {
  const collection = targetCollection(targetRef)
  return Object.hasOwn(TARGET_LABEL_KEYS, collection) ? TARGET_LABEL_KEYS[collection] : null
}

/** BCP-47 tag per app locale for the audit-time format. Unknown locales use English. */
const LOCALE_TAGS: Record<string, string> = {
  en: 'en-MY',
  ms: 'ms-MY',
  zh: 'zh-CN',
}

/**
 * D2's working timezone. A fixed zone (not the viewer's) keeps the server-rendered text
 * identical to what the browser renders on hydration, and matches the Asia/Kuala_Lumpur
 * day keys the usage rollups already use.
 */
export const AUDIT_TIME_ZONE = 'Asia/Kuala_Lumpur'

/** "28 Dec 2026, 12:04 pm" style local date and time; "—" when there is no timestamp. */
export function formatAuditTime(ts: number | null, locale: string): string {
  if (ts == null) return '—'
  const tag = LOCALE_TAGS[locale] ?? LOCALE_TAGS.en
  return new Intl.DateTimeFormat(tag, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: AUDIT_TIME_ZONE,
  }).format(new Date(ts))
}

/** The exact value, for a `title` attribute: the ISO string, or undefined when there is no timestamp. */
export function auditTimeIso(ts: number | null): string | undefined {
  return ts == null ? undefined : new Date(ts).toISOString()
}
