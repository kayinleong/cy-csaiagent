/**
 * app/[lang]/(coach)/_components/dashboard-labels.ts — plain-language labels for the raw
 * keys the coach dashboard receives (KB doc status, KB pillar, stall reason).
 *
 * quick-kayinleong-115 (U8): the explorer and the stall inbox used to print the stored
 * key ("published", "coach", "kb_miss"). These map a known key to a `dashboard.*` label
 * and fall back to the key itself for anything new, so an unseen value never surfaces a
 * MISSING_MESSAGE.
 *
 * Pure module (no JSX): takes the `dashboard`-namespaced translator cast to a key→string
 * callable, like journey-label.ts.
 */

/** Minimal translator shape — a key→string callable (matches use-intl at runtime). */
export type LabelTranslator = (key: string) => string

const KB_STATUSES = new Set(['published', 'unpublished', 'superseded'])
const PILLARS = new Set(['coach', 'finder', 'reply'])

/** `dashboard.status.*` label for a KB document status (the raw key if unknown). */
export function kbStatusLabel(t: LabelTranslator, status: string): string {
  return KB_STATUSES.has(status) ? t(`status.${status}`) : status
}

/** `dashboard.pillar.*` label for the assistant a KB document is used by (raw key if unknown). */
export function pillarLabel(t: LabelTranslator, pillar: string): string {
  return PILLARS.has(pillar) ? t(`pillar.${pillar}`) : pillar
}

/** Short badge label for a stall escalation reason (the raw key if unknown). */
export function stallReasonBadge(t: LabelTranslator, reason: string): string {
  if (reason === 'kb_miss') return t('reasonKbMissBadge')
  if (reason === 'stall') return t('stalledBadge')
  return reason
}

/** Full explanation of a stall escalation reason (the raw key if unknown). */
export function stallReasonExplanation(t: LabelTranslator, reason: string): string {
  if (reason === 'kb_miss') return t('reasonKbMiss')
  if (reason === 'stall') return t('reasonStall')
  return reason
}
