/**
 * src/agents/finder/tools.ts — AI SDK tools for the D2 Property Finder agent.
 *
 * Tools (all READ-ONLY — no Firestore writes inside any tool execute):
 *   1. makeSearchProjectsTool    — wraps searchProjects (two-stage active/eligibility filter + vector re-rank)
 *   2. makeQueryInventoryTool    — wraps queryInventory (structured VP/priceBand filters, no vector, FIND-07)
 *   3. makeFetchCollateralTool   — reads collateralRef for a projectId → {type, url} (Storage path or externalUrl)
 *   4. makeProjectDetailTool     — reads projects/{pid} BY ID + its collateral + finder kbChunks
 *                                  (quick-kayinleong-088; the only path that carries `description`)
 *
 * Security (TSD §3.3, T-03-14 carried from T-02-15):
 *   - Tools are READ-ONLY: no Firestore writes (no .set(), .add(), .update()) inside execute().
 *   - finderSlot write happens in the route onFinish (mirrors Coach pattern — T-02-15).
 *   - Tools authenticate as the service account via adminDb (projects rules: signed-in tenant read).
 *   - No Google Drive API — collateral returns Storage path or externalUrl only (D-09/C2).
 *
 * Hard constraints:
 *   - No Google Drive API (C2 / D-09). fetchCollateral returns Storage refs / external URLs only.
 *   - searchProjects ALWAYS enforces status:'active' — done inside the imported searchProjects function.
 *   - Model cannot bypass the deterministic gate — tools are the only inventory source.
 *
 * Core/shell rule: this file must NOT import from app/ or next.
 */

import { tool } from 'ai'
import { z } from 'zod'
import {
  searchProjects,
  queryInventory,
  getProjectDetail,
  findProjectIdByName,
  MAX_MATCHES,
} from '@/src/inventory/search'
import { collateralRef, kbChunksRef, kbDocsRef } from '@/src/firebase/collections'
import { buildProjectSheet } from './project-sheet'
import { retrieve, buildCitations, isRetrievalMiss } from '@/src/rag'
import type { RetrievalResult } from '@/src/rag'
import { clientFactSheetTitle } from '@/src/kb/client-factsheets'
import type {
  SearchResult,
  InventoryFilters,
  ProjectMatch,
  ProjectDetail,
} from '@/src/inventory/search'
import type { ProjectDoc } from '@/src/firebase/collections'
import type { FinderRow, MatchSummary, ProjectSheet } from './schema'
import type { JSONValue } from '@ai-sdk/provider'

// ─── Infra-failure guard (quick-kayinleong-040) ───────────────────────────────

/**
 * Maximum collateral items returned per project (quick-kayinleong-054).
 *
 * Enough to attach a brochure, a sales kit, an FAQ, a price list and a folder link without
 * shipping a project's entire media library into the model context on every step.
 */
export const MAX_COLLATERAL_ITEMS = 12

/**
 * How many of a search's top matches get their collateral attached inline
 * (quick-kayinleong-067).
 *
 * Three, not all eight: the tail of a shortlist is rarely what the agent forwards, and
 * every attached item is re-sent to the model on every subsequent step of the tool loop —
 * the token blowup quick-054 was fixed to stop.
 */
export const INLINE_COLLATERAL_MATCHES = 3

/**
 * Sort key for collateral usefulness — LOWER is better.
 *
 * The corpus is dominated by WhatsApp media, so `type` alone does not discriminate: nearly
 * everything is `whatsapp-media` and the real signal is the file extension in the URL. An
 * agent sending something to a lead wants documents first.
 */
function collateralRank(item: { type: string; url: string }): number {
  const url = item.url.toLowerCase()
  // Strip the query string before testing the extension — Firebase download URLs always
  // carry ?alt=media&token=… so a naive endsWith() would never match.
  const path = url.split('?')[0]

  if (/\.(pdf|docx?|xlsx?|pptx?)$/.test(path)) return 0 // brochures, sales kits, FAQs, price lists
  // Curated folder/video links from the Drive importer — few, and high value.
  if (item.type !== 'whatsapp-media') return 1
  if (/\.(mp4|mov|webm)$/.test(path)) return 2 // walkthroughs
  if (/\.(jpe?g|png|webp)$/.test(path)) return 3 // photos
  return 4 // .opus voice notes, .vcf contacts, anything else
}

/**
 * Rank + cap a collateral list (quick-kayinleong-054).
 *
 * The single implementation — fetchCollateral calls this on its Firestore read, and the
 * tests exercise it directly without needing a Firestore mock. Stable within a rank band:
 * rank first, original order within a rank, so identical calls are deterministic.
 */
export function rankAndCapCollateral(
  items: Array<{ type: string; url: string }>,
): Array<{ type: string; url: string }> {
  return items
    .map((item, index) => ({ item, index, rank: collateralRank(item) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((r) => r.item)
    .slice(0, MAX_COLLATERAL_ITEMS)
}

/**
 * Structured failure a read-only Finder tool returns when an underlying infra
 * dependency (Gemini embedding, Firestore, network) throws.
 *
 * This is NOT a business refusal (no_match / ineligible) — those are legitimate
 * grounded results from searchProjects. This signals the tool could not run at all.
 * The system prompt instructs the agent to surface a "temporarily unavailable"
 * message and retry — never to invent a project or emit raw technical jargon.
 */
export interface ToolFailure {
  error: 'inventory_unavailable'
  message: string
}

/** The single user-facing message for any infra failure — no technical detail leaks to the model. */
const INVENTORY_UNAVAILABLE_MESSAGE =
  'The D2 inventory system is temporarily unavailable. This is a transient backend issue — ' +
  'no project information could be retrieved for this request. Please try again shortly.'

/**
 * Redact anything that could carry a secret before logging.
 *
 * The AI SDK's Gemini errors can embed the request URL (which may contain the API
 * key as a `?key=...` query param) or an `x-goog-api-key` header echo. We log only
 * the error name plus a key-stripped message so the global secrets-hygiene rule
 * (never log the Gemini key) holds even for caught provider errors.
 */
function redactedErrorLabel(err: unknown): string {
  const raw = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
  return raw
    .replace(/key=[^&\s"']+/gi, 'key=<redacted>')
    .replace(/(x-goog-api-key[":\s]*)[^&\s"']+/gi, '$1<redacted>')
}

/**
 * Run a read-only tool body, converting any thrown infra error into a structured
 * ToolFailure. Success values pass through unchanged.
 *
 * @param toolName  Short label for the log line (no secrets).
 * @param body      The tool's original execute logic.
 */
async function runReadOnly<T>(
  toolName: string,
  body: () => Promise<T>,
): Promise<T | ToolFailure> {
  try {
    return await body()
  } catch (err) {
    // console.error is intentional (server logs); message is secret-redacted.
    console.error(`[finder:${toolName}] tool execution failed — ${redactedErrorLabel(err)}`)
    return { error: 'inventory_unavailable', message: INVENTORY_UNAVAILABLE_MESSAGE }
  }
}

// ─── 1. makeSearchProjectsTool ────────────────────────────────────────────────

/**
 * Request-scoped collector the searchProjects tool writes its FULL row set into
 * (quick-kayinleong-085).
 *
 * WHY A SINK AND A `toModelOutput` BOTH EXIST — they do different jobs and neither is
 * redundant:
 *   - `toModelOutput` bounds what the MODEL sees (the context/token constraint).
 *   - the sink is what the ROUTE reads, to put rows on `messageMetadata` and into the
 *     persisted envelope.
 * Whether `onStepFinish` receives the raw or the projected tool output is an SDK-semantics
 * question this claim cannot settle offline, and getting it wrong renders an empty table.
 * Reading an explicit sink takes that question off the critical path. Do not delete either
 * mechanism as duplication.
 */
export type FinderRowSink = {
  rows: FinderRow[]
  /**
   * One project sheet per project the turn looked up with projectDetail
   * (quick-kayinleong-103), in lookup order, at most `MAX_PROJECT_SHEETS`. A repeat lookup
   * replaces its sheet. Optional so existing sinks and tests are unchanged.
   */
  sheets?: ProjectSheet[]
  /**
   * The "Layouts & sizing" data of the shortlisted projects (quick-kayinleong-106): the top
   * rows of the last search that have any layouts or detail sections, in rank order (all of them, quick-kayinleong-108). REPLACED on every
   * search, like `rows`. Optional so existing sinks and tests are unchanged.
   */
  summaries?: MatchSummary[]
}

/** The most sheets one answer carries: a comparison of two or three projects. */
export const MAX_PROJECT_SHEETS = 3

/** Record a project sheet in the sink, replacing an earlier one for the same project. */
export function recordProjectSheet(sink: FinderRowSink | undefined, sheet: ProjectSheet): void {
  if (!sink) return
  const sheets = (sink.sheets ?? []).filter((s) => s.projectId !== sheet.projectId)
  if (sheets.length >= MAX_PROJECT_SHEETS) return
  sink.sheets = [...sheets, sheet]
}

/**
 * Project a `ProjectMatch` down to the client row allowlist.
 *
 * Nothing is computed here — every value is copied from the tool result. `priceBand`,
 * `description` and `embedding` are dropped on purpose; see `FinderRowSchema`.
 */
function toFinderRow(m: ProjectMatch, locationPref: string | null): FinderRow {
  const area = locationPref?.trim().slice(0, 80)
  return {
    projectId: m.projectId,
    name: m.name,
    priceValue: m.priceValue,
    bedrooms: m.bedrooms,
    tenure: m.tenure,
    locationText: m.locationText,
    vpStatus: m.vpStatus,
    bumiQuota: m.bumiQuota,
    foreignEligible: m.foreignEligible,
    sizeMinSqft: m.sizeMinSqft,
    sizeMaxSqft: m.sizeMaxSqft,
    score: m.score,
    // quick-kayinleong-103: only when the location gate ran.
    ...(m.locationMatch ? { locationMatch: m.locationMatch } : {}),
    ...(m.locationMatch && area ? { locationArea: area } : {}),
    // quick-kayinleong-110: an alternative to a no_match, never a match.
    ...(m.alternative ? { alternative: m.alternative.kind } : {}),
    // quick-kayinleong-113 (D5): a closest-bedroom alternative is over budget by its layout price,
    // so it carries the same two numbers an over_budget one does.
    ...(m.alternative?.kind === 'over_budget' || m.alternative?.kind === 'closest_bedrooms'
      ? { overBudgetRM: m.alternative.overByRM, overBudgetPct: m.alternative.overByPct }
      : {}),
    // quick-kayinleong-113 (D7): the project's bedroom range, for the Beds cell.
    ...(m.bedroomsText ? { bedroomsText: m.bedroomsText } : {}),
    // quick-kayinleong-113 (D4): the price and label of the requested-bedroom layout. The UI shows
    // this price in place of priceValue (the cheapest unit of any size).
    ...(m.bedroomLayout
      ? {
          bedroomPriceRM: m.bedroomLayout.priceRM,
          bedroomLayoutLabel: `${m.bedroomLayout.bedroomsText}, ${m.bedroomLayout.label}`.slice(0, 80),
          bedroomCount: m.bedroomLayout.bedrooms,
        }
      : {}),
    // quick-kayinleong-117 (F2): the chosen layout starts under the budget floor and reaches it, so
    // the Price cell shows its whole range.
    ...(m.bedroomPriceMaxRM !== undefined ? { bedroomPriceMaxRM: m.bedroomPriceMaxRM } : {}),
    // quick-kayinleong-113 (D6): why a row has no price. The UI never formats a price for it.
    ...(m.alternative?.kind === 'no_price'
      ? {
          noPriceReason: m.alternative.reason,
          ...(m.alternative.bedrooms !== undefined ? { bedroomCount: m.alternative.bedrooms } : {}),
        }
      : {}),
    // quick-kayinleong-111: the Availability column.
    ...(m.availability
      ? {
          availability: m.availability.status,
          ...(m.availability.layoutCount > 0
            ? { soldOutLayouts: m.availability.soldOutLayouts, layoutCount: m.availability.layoutCount }
            : {}),
        }
      : {}),
  }
}

/**
 * A search held back because the request is vague (quick-kayinleong-111). The bosses' review:
 * "the AI should prompt more questions clarify with the user.. if the question is vague.. like
 * 'Suggest me RM 1.2 mil project'". A prompt rule alone asked in only 1 of 3 real runs, so the
 * tool enforces it: with at most ONE criterion stated, it returns this instead of searching,
 * and the model turns `missing` into its clarifying question.
 */
export type ClarificationNeeded = {
  found: false
  reason: 'needs_clarification'
  /** What the request states, e.g. ['budget']. */
  stated: string[]
  /** What to ask for, most useful first, at most three. */
  missing: string[]
}

/** The criteria a searchProjects input states, in a fixed order. */
export function statedCriteria(input: {
  locationPref: string | null
  priceMin: number | null
  priceMax: number | null
  bedrooms: number | null
  segment: 'investment' | 'own_stay' | 'unknown'
  tenurePref?: string | null
  propertyType?: 'residential' | 'commercial' | 'any'
}): string[] {
  const out: string[] = []
  if (input.locationPref !== null && input.locationPref.trim() !== '') out.push('area')
  if (input.priceMin !== null || input.priceMax !== null) out.push('budget')
  if (input.bedrooms !== null) out.push('bedrooms')
  if (input.segment !== 'unknown') out.push('purpose')
  if (input.tenurePref != null && input.tenurePref.trim() !== '') out.push('tenure')
  if (input.propertyType === 'commercial') out.push('property type')
  return out
}

/** What to ask for when a request is vague: area, then purpose, then bedrooms, then budget. */
function missingCriteria(stated: readonly string[]): string[] {
  return ['area', 'purpose', 'bedrooms', 'budget'].filter((c) => !stated.includes(c)).slice(0, 3)
}

/**
 * The projects a result puts in the table, in display order (quick-kayinleong-113): matches, then
 * the closest-bedroom / over-budget / other-area alternatives, then the no-price group. Anything
 * that is not a search result (ineligible, clarification) has none.
 */
function resultRows(result: SearchResult): ProjectMatch[] {
  if (result.found) return [...result.matches, ...(result.alternatives ?? []), ...(result.noPrice ?? [])]
  if (result.reason === 'no_match') return [...(result.alternatives ?? []), ...(result.noPrice ?? [])]
  return []
}

/** The table rows and Details data of a set of projects, written to the sink (REPLACE). */
function recordSearchRows(sink: FinderRowSink, matches: ProjectMatch[], locationPref: string | null): void {
  sink.rows = matches.map((m) => toFinderRow(m, locationPref))
  // Every returned row (quick-kayinleong-108): the table's Details dropdown opens
  // any row, not only the model's top MAX_MATCHES.
  sink.summaries = matches
    .filter((m) => (m.layouts?.length ?? 0) > 0 || (m.details?.length ?? 0) > 0)
    .map((m) => ({
      projectId: m.projectId,
      layouts: m.layouts ?? [],
      sections: m.details ?? [],
    }))
}

/** A match as the model sees it: no `layouts` (106), no `details` (107). */
function withoutLayouts(m: ProjectMatch): Omit<ProjectMatch, 'layouts' | 'details'> {
  const { layouts: _layouts, details: _details, ...rest } = m
  void _layouts
  void _details
  return rest
}

/**
 * AI SDK tool wrapping `searchProjects` — the two-stage active/eligibility filter
 * (Stage A: deterministic Firestore) + in-memory dot-product re-rank (Stage B).
 *
 * READ-ONLY: only calls searchProjects() — no Firestore writes.
 * The model receives the SearchResult and narrates it; the model does NOT override
 * the gate result — it can only explain a refusal, never invent a match.
 *
 * searchProjects ALWAYS enforces status:'active' (D-03 / grounding mandate).
 *
 * @param userLang  Injected via closure for future i18n of tool descriptions.
 * @param sink      Optional request-scoped collector for the FULL row set. Optional so the
 *                  offline/test path and `ReturnType<typeof finderAgent.makeTools>` are
 *                  unchanged.
 */
export function makeSearchProjectsTool(userLang: 'en' | 'ms' | 'zh', sink?: FinderRowSink) {
  // userLang is available for future description localisation
  void userLang

  return tool({
    description:
      'Search the D2 project inventory for active properties matching the lead\'s criteria. ' +
      'Always call this before recommending any project. ' +
      'Only returns projects with status=active — sold-out and hidden projects are excluded. ' +
      'Eligibility (bumiQuota / foreignEligible) and affordability (priceValue vs income ceiling) ' +
      'are enforced deterministically — the results are the ground truth. ' +
      'If the result is no_match or ineligible, deliver the grounded refusal — do NOT invent a project. ' +
      'A no_match may carry `alternatives` the server chose (over budget in the area, the closest_bedrooms ' +
      'layouts above the budget, or in other areas within budget): present them only as labelled ' +
      'alternatives, never as matches. Bedrooms is a filter: gate \'bedrooms\' means the area has projects ' +
      'in budget but none with an available layout of that bedroom count within it. A result may also ' +
      'carry `noPrice` (in-area projects the search cannot price for this request: say "no price ' +
      'indicated", never call them a match and never quote a price for them) and `soldOutForBedrooms` ' +
      '(projects whose layouts of that bedroom count are all sold out: a note, never a suggestion). ' +
      'A price or bedrooms no_match also carries `pricedInArea`, the number of projects in the area with a ' +
      'price on record: 0 means the area has no priced project at all. ' +
      'If the request states at most one of area / budget / bedrooms / purpose / tenure, the tool returns ' +
      'needs_clarification with the missing items instead of searching: then ask for them in a ' +
      'clarifyingQuestion and do not call the tool again this turn. ' +
      'The top matches already include their shareable collateral inline, so you do NOT need to call ' +
      'fetchCollateral for them — use what is attached.',
    inputSchema: z.object({
      segment: z
        .enum(['investment', 'own_stay', 'unknown'])
        .describe('Lead segment — drives ranking branch. Use "unknown" if not determinable.'),
      priceMin: z.number().nullable().describe('Minimum price in RM. null if not stated.'),
      priceMax: z.number().nullable().describe('Maximum price in RM. null if not stated.'),
      monthlyIncome: z
        .number()
        .nullable()
        .describe('Monthly household income in RM for affordability gate. null = no ceiling.'),
      financingNote: z.string().nullable().describe('Financing note (e.g. "end-financing required"). null if not stated.'),
      nationality: z
        .enum(['malaysian', 'foreign', 'unknown'])
        .describe('Lead nationality — determines foreignEligible filter. Use "unknown" if not stated.'),
      bumiputera: z.boolean().nullable().describe('Bumiputera status — determines bumiQuota filter. null if not stated.'),
      locationPref: z.string().nullable().describe('Location preference (e.g. "Cheras, KL"). null if not stated.'),
      tenurePref: z.string().nullable().describe('Preferred tenure (e.g. "freehold"). null if not stated.'),
      bedrooms: z
        .number()
        .nullable()
        .describe(
          'Preferred number of bedrooms. null if not stated. For a range ("2 or 3 bedroom", "2-3", ' +
            '"2 to 3") this is the SMALLEST count and bedroomsMax is the largest.',
        ),
      bedroomsMax: z
        .number()
        .nullable()
        .optional()
        .describe(
          'The LARGEST acceptable bedroom count, only for a range the lead states ("2 or 3 bedroom" is ' +
            'bedrooms 2 and bedroomsMax 3). Omit it, or leave null, for a single count: "3 bedroom" is ' +
            'bedrooms 3 only. A whole number from bedrooms to 10. Never set it to widen a search the lead ' +
            'did not widen.',
        ),
      // Optional, not .default(): omitted means residential inside searchProjects, and a
      // default would make the field required in execute()'s input type for every caller.
      propertyType: z
        .enum(['residential', 'commercial', 'any'])
        .optional()
        .describe(
          'Property type. Use "residential" (homes, including serviced residences) unless the lead ' +
            'explicitly asks for an office, shop or other commercial unit ("commercial"), or says ' +
            'either is fine ("any"). Omitted means "residential".',
        ),
      freeText: z.string().describe('Raw pasted criteria text — feeds the semantic re-rank vector.'),
      skipClarification: z
        .boolean()
        .optional()
        .describe(
          'Set true ONLY when the agent has said "just show me" / "any" / "doesn\'t matter" / "skip", has ' +
            'already answered your clarifying questions in this conversation, or the request is specific in ' +
            'another way (a named developer, or a project name you are looking up after projectDetail ' +
            'returned not_found). Never set it to avoid asking. Omitted means false.',
        ),
    }).refine(
      // quick-kayinleong-117 (F1): a bedroom range must be 0 <= bedrooms <= bedroomsMax <= 10, whole numbers.
      (v) =>
        v.bedroomsMax == null ||
        (v.bedrooms !== null &&
          Number.isInteger(v.bedrooms) &&
          Number.isInteger(v.bedroomsMax) &&
          v.bedrooms >= 0 &&
          v.bedrooms <= v.bedroomsMax &&
          v.bedroomsMax <= 10),
      { message: 'bedroomsMax needs whole-number bedrooms, and 0 <= bedrooms <= bedroomsMax <= 10', path: ['bedroomsMax'] },
    ),
    execute: async (input): Promise<SearchResult | ClarificationNeeded | ToolFailure> =>
      // READ-ONLY: calls searchProjects, no Firestore writes.
      // Infra errors (Gemini embed auth, Firestore, network) are caught and returned
      // as a grounded inventory_unavailable signal instead of a raw provider error.
      runReadOnly('searchProjects', async (): Promise<SearchResult | ClarificationNeeded> => {
        // quick-kayinleong-111: a vague request is asked about, not searched.
        const stated = statedCriteria(input)
        if (stated.length <= 1 && input.skipClarification !== true) {
          if (sink) recordSearchRows(sink, [], input.locationPref)
          return { found: false, reason: 'needs_clarification', stated, missing: missingCriteria(stated) }
        }
        const result = await searchProjects({
          segment: input.segment,
          priceMin: input.priceMin,
          priceMax: input.priceMax,
          monthlyIncome: input.monthlyIncome,
          nationality: input.nationality,
          bumiputera: input.bumiputera,
          locationPref: input.locationPref,
          bedrooms: input.bedrooms,
          bedroomsMax: input.bedroomsMax ?? null,
          propertyType: input.propertyType,
          freeText: input.freeText,
        })

        // Attach collateral INLINE for the top matches (quick-kayinleong-067).
        //
        // The model used to spend a whole extra STEP calling fetchCollateral, and a Finder
        // turn was already running past the platform's function timeout — killed mid-flight
        // with a 500 and an empty body, which is why onFinish never ran and replies were
        // never persisted. Measured: searchProjects is 4519ms cold, a model round trip is
        // seconds. Reading collateral here costs one more Firestore query in a step that is
        // already open, and removes a whole round trip from the common path.
        //
        // Only the top INLINE_COLLATERAL_MATCHES get it: the tail of a shortlist is rarely
        // the one the agent forwards, and every attached item is re-sent on every
        // subsequent step (the token blowup quick-054 fixed).
        if (!result.found || !result.matches?.length) {
          // quick-kayinleong-110: a no_match REPLACES the table too, with its alternatives or
          // with nothing. Before, it left the previous search's rows in the sink, which a
          // refusal would now carry (the route attaches rows to a refusal for alternatives).
          // quick-kayinleong-113: the closest-bedroom and no-price rows ride along.
          if (sink && !result.found) recordSearchRows(sink, resultRows(result), input.locationPref)
          return result
        }

        const top = result.matches.slice(0, INLINE_COLLATERAL_MATCHES)
        const collaterals = await Promise.all(
          top.map((m) =>
            collateralFor(m.projectId).catch(() => {
              // A collateral read must never fail the search. The match is still the
              // ground truth; the agent just gets no files for it.
              console.warn(`[searchProjects] inline collateral failed for ${m.projectId}`)
              return [] as Array<{ type: string; url: string }>
            }),
          ),
        )

        const enriched = {
          ...result,
          matches: result.matches.map((m, i) =>
            i < top.length && collaterals[i].length > 0
              ? { ...m, collateral: collaterals[i] }
              : m,
          ),
        }

        // Hand the ROUTE the complete row set (quick-kayinleong-085). REPLACE, never
        // append: the prompt already tells the model that only the CURRENT search result
        // counts, so the last search of the turn is the table. Appending would show a
        // narrowed re-search stacked on top of the query it replaced.
        // quick-kayinleong-113: then the found-arm alternatives and the no-price group, in that order.
        if (sink) recordSearchRows(sink, resultRows(enriched), input.locationPref)

        return enriched
      }),

    /**
     * What the MODEL sees — at most `MAX_MATCHES` entries (quick-kayinleong-085).
     *
     * `execute` now returns up to `MAX_ROWS` (100) matches so the client table is
     * complete. That array must NOT reach the model: the tool result is re-sent on every
     * step of the 5-step Finder loop, and 82 uncapped projects measured ~10,100 tokens per
     * step — ~50k tokens on one turn against a 300,000/24h TOKEN_CAP.
     *
     * Per-match shape is preserved exactly (including the inline collateral on the top
     * `INLINE_COLLATERAL_MATCHES`), so no prompt rule changes; only the LENGTH is bounded.
     * A found:false result passes through untouched — the refusal signal is the payload.
     *
     * Returns the SDK's tool-result envelope (`{ type: 'json', value }`), which is what
     * `LanguageModelV2ToolResultOutput` requires — verified against the installed
     * ai@5.0.193 types at node_modules/@ai-sdk/provider-utils/dist/index.d.ts:772.
     */
    toModelOutput: (output) => {
      if (!output || typeof output !== 'object' || !('found' in output)) {
        return { type: 'json', value: output as unknown as JSONValue }
      }
      if (!output.found) {
        // quick-kayinleong-110: alternatives go to the model without layouts or details, like
        // matches; the refusal signal itself passes through untouched.
        // quick-kayinleong-113: the no-price group is stripped the same way; soldOutForBedrooms
        // is small (ids and labels) and passes through.
        const value =
          output.reason === 'no_match'
            ? {
                ...output,
                ...(output.alternatives?.length ? { alternatives: output.alternatives.map(withoutLayouts) } : {}),
                ...(output.noPrice?.length ? { noPrice: output.noPrice.map(withoutLayouts) } : {}),
              }
            : output
        return { type: 'json', value: value as unknown as JSONValue }
      }
      // quickFacts stays (the model writes "Best for" / "Key selling points" from it);
      // layouts and details go: the SERVER shows those, and the model must not restate them
      // (quick-kayinleong-106).
      const bounded = {
        ...output,
        matches: (output.matches ?? []).slice(0, MAX_MATCHES).map(withoutLayouts),
        // quick-kayinleong-113: closest-bedroom alternatives and the no-price group (both capped
        // server-side at a handful) reach the model without layouts or details.
        ...(output.alternatives?.length ? { alternatives: output.alternatives.map(withoutLayouts) } : {}),
        ...(output.noPrice?.length ? { noPrice: output.noPrice.map(withoutLayouts) } : {}),
      }
      return { type: 'json', value: bounded as unknown as JSONValue }
    },
  })
}

// ─── 2. makeQueryInventoryTool ────────────────────────────────────────────────

/**
 * Characters of `description` kept per project in a `queryInventory` row
 * (quick-kayinleong-088).
 *
 * `queryInventory` answers LIST questions ("which projects completed VP this year"), and a
 * list does not need 83 full marketing write-ups — measured at 2,150 chars each. 300 is
 * enough for the model to recognise a project and decide whether to look it up properly;
 * `projectDetail` is the path that carries the whole write-up, for one project at a time.
 */
export const INVENTORY_DESCRIPTION_CHARS = 300

/** One project as `queryInventory` hands it to the model — no `embedding`, ever. */
export type InventoryRow = Omit<ProjectDoc, 'embedding' | 'description'> & {
  projectId: string
  /** First `INVENTORY_DESCRIPTION_CHARS` chars only. Call projectDetail for the rest. */
  descriptionExcerpt: string
  /** True when the write-up was longer than the excerpt — so the model knows to look. */
  descriptionTruncated: boolean
}

/**
 * Strip a `queryInventory` result down to what the model can actually use
 * (quick-kayinleong-088).
 *
 * MEASURED against live Firestore, 83 active projects, one call:
 *
 *   full ProjectDoc rows (what shipped before)  2,067,567 chars  ≈ 558,800 tokens
 *   `embedding` removed                           254,375 chars  ≈  68,750 tokens  (-87.7%)
 *   + `description` capped at 300                  59,469 chars  ≈  16,073 tokens  (-97.1%)
 *
 * Per project: `embedding` 21,857 chars, `description` 2,150, everything else 416. So the
 * 1024-float vector was **98%** of the payload and was pure waste — the model cannot use a
 * vector, and nothing downstream read it.
 *
 * The 558,800-token figure is the point: `TOKEN_CAP` is 300,000 per agent per 24h
 * (`src/ratelimit/window.ts`), and this result is re-sent on every step of the Finder's
 * `stepCountIs(5)` loop. ONE broad `queryInventory` call could exceed a full day's budget
 * nearly ten times over. `searchProjects` was capped for exactly this reason in quick-050
 * and quick-085; this path was simply missed.
 *
 * Exported so the test can assert the reduction on real-shaped rows.
 */
export function toInventoryRows(
  rows: Array<ProjectDoc & { projectId: string }>,
): InventoryRow[] {
  return rows.map((row) => {
    // Destructured out by name, so the vector cannot survive a future field addition.
    // quick-kayinleong-112: the Skool sync fields are ranking bookkeeping, not facts for the
    // model. 🔥 is an invisible ranking signal (queryInventory already returns hottest first).
    const { embedding: _embedding, description, heat: _heat, skoolId: _skoolId, skoolSection: _skoolSection, ...rest } = row
    void _embedding
    void _heat
    void _skoolId
    void _skoolSection
    const text = typeof description === 'string' ? description : ''
    return {
      ...rest,
      descriptionExcerpt: text.slice(0, INVENTORY_DESCRIPTION_CHARS),
      descriptionTruncated: text.length > INVENTORY_DESCRIPTION_CHARS,
    }
  })
}

/**
 * AI SDK tool wrapping `queryInventory` — structured Firestore query for
 * inventory questions like "which projects completed VP this year" (FIND-07).
 *
 * READ-ONLY: only calls queryInventory() — no Firestore writes.
 * embedText is NOT called from this tool — pure structured/filtered query.
 * Always enforces status:'active' (done inside queryInventory).
 *
 * The result is projected through `toInventoryRows` before the model sees it: the raw
 * `ProjectDoc` carries a 1024-float `embedding` that was 98% of a 558,800-token payload
 * (quick-kayinleong-088). See `toInventoryRows` for the measurements.
 *
 * @param userLang  Injected via closure for future i18n of tool descriptions.
 */
export function makeQueryInventoryTool(userLang: 'en' | 'ms' | 'zh') {
  void userLang

  return tool({
    description:
      'Query the D2 project inventory using structured filters (VP date, price band, VP status). ' +
      'Use this for inventory questions like "which projects completed VP this year" or ' +
      '"show active leasehold projects under RM500k". ' +
      'This tool does NOT do semantic/vector matching — use searchProjects for lead matching. ' +
      'Always returns only active projects. ' +
      'Each row carries a SHORT descriptionExcerpt only; when descriptionTruncated is true and ' +
      'you need the full write-up, layouts, fees or documents for a project, call projectDetail ' +
      'with its projectId.',
    inputSchema: z.object({
      vpDateFrom: z
        .string()
        .datetime()
        .nullable()
        .optional()
        .describe('ISO datetime string — include only projects with vpDate >= this date. null/absent for no lower bound.'),
      vpDateTo: z
        .string()
        .datetime()
        .nullable()
        .optional()
        .describe('ISO datetime string — include only projects with vpDate <= this date. null/absent for no upper bound.'),
      priceBand: z
        .enum(['under_500k', '500k_800k', '800k_1.2m', 'above_1.2m'])
        .optional()
        .describe('Discrete price band equality filter. Omit for all price bands.'),
      vpStatus: z
        .boolean()
        .optional()
        .describe('Filter by VP completion status. Omit for all statuses.'),
    }),
    execute: async (input): Promise<InventoryRow[] | ToolFailure> =>
      // READ-ONLY: calls queryInventory, no Firestore writes.
      // Infra errors are caught and returned as a grounded inventory_unavailable signal.
      runReadOnly('queryInventory', async () => {
        const filters: InventoryFilters = {}

        if (input.vpDateFrom) {
          filters.vpDateFrom = new Date(input.vpDateFrom)
        }
        if (input.vpDateTo) {
          filters.vpDateTo = new Date(input.vpDateTo)
        }
        if (input.priceBand) {
          filters.priceBand = input.priceBand
        }
        if (input.vpStatus !== undefined) {
          filters.vpStatus = input.vpStatus
        }

        // Project BEFORE returning, not in a toModelOutput: nothing anywhere wants the
        // vector, so it should not exist on this path at all. `searchProjects` uses
        // toModelOutput because its raw result IS needed (by the route, for the client
        // table); this one has no second consumer.
        return toInventoryRows(await queryInventory(filters))
      }),
  })
}

/**
 * Return `value` only if it is a complete, web-addressable http(s) URL.
 *
 * This is the guard that stops a raw Firebase Storage bucket key
 * (`collateral/{pid}/whatsapp/brochure.pdf`) from ever reaching the model as a
 * `url`. A bucket key is not a link: the model renders it as dead inline code and
 * the Finder card turns it into a relative href that 404s.
 *
 * Deliberately strict — protocol-relative (`//host/x`) and `data:`/`javascript:`
 * values are rejected too, since the value is emitted into chat markdown and into
 * an `<a href>` in the Finder card.
 */
function webAddressableUrl(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed.length === 0) return null
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? trimmed : null
  } catch {
    // Not an absolute URL — almost always a Storage bucket key.
    return null
  }
}

// ─── 3. makeFetchCollateralTool ───────────────────────────────────────────────

/**
 * AI SDK tool that reads the `collateral` collection for a given projectId.
 *
 * READ-ONLY: reads collateralRef().where('projectId','==',pid) — no Firestore writes.
 *
 * D-09 / C2 hard constraint: returns Storage path or externalUrl — NEVER calls
 * the Google Drive API. The Drive API is forbidden (no-GCP constraint). The
 * collateral document's `externalUrl` field may contain a Google Drive share link
 * (stored as a plain URL string) but this tool never calls the Drive API client.
 *
 * URL resolution (quick-kayinleong-050 — the "dead collateral link" fix):
 *   - `externalUrl` is the ONLY web-addressable field. It holds either a plain
 *     external share link (Drive/Skool importer) or a Firebase Storage *download
 *     URL* captured at upload time by the WhatsApp importer.
 *   - `storagePath` is a bucket key (`collateral/{pid}/whatsapp/x.pdf`). It is NOT a
 *     URL and NOTHING in this repo resolves it to one — no signed-URL minting exists
 *     anywhere (server-side Storage is deliberately not initialised; see the rejected
 *     option in .planning/quick/quick-kayinleong-050/RESEARCH-collateral.md).
 *
 * Guard: an item whose only location is a bucket key is **OMITTED** from the result.
 * Previously the bare key was handed to the model as `url`, which the model then
 * copied into its narration as a dead string (and `match-list.tsx` turned into a
 * relative href → 404). Grounding is a hard constraint: we never present something
 * as a link when it is not one. Omitting (rather than emitting a null/`unavailable`
 * marker) keeps the tool result shape `{type, url}` — so `CollateralItemSchema` and
 * the chat renderer need no change, and the model simply has nothing to attach.
 *
 * Docs whose `externalUrl` is missing are backfilled by
 * `scripts/backfill-collateral-urls.ts`.
 *
 * @param userLang  Injected via closure for future i18n of tool descriptions.
 */
export function makeFetchCollateralTool(userLang: 'en' | 'ms' | 'zh') {
  void userLang

  return tool({
    description:
      'Fetch the collateral (brochures, videos, fact-sheets) for a specific project by its ID. ' +
      'Returns an array of {type, url} items where url is ALWAYS a complete http(s) link that can be ' +
      'shared with a lead. Assets that have no shareable link are omitted, so an empty array means ' +
      'there is no collateral you can attach — say so plainly, never invent or guess a link. ' +
      'Only needed for a project whose collateral was NOT already attached by searchProjects — for example a ' +
      'project the agent names directly, or a lower-ranked match. Do not re-fetch collateral that the ' +
      'search result already gave you.',
    inputSchema: z.object({
      projectId: z
        .string()
        .min(1)
        .describe('The Firestore projects/{pid} document ID from the searchProjects result.'),
    }),
    execute: async ({ projectId }): Promise<Array<{ type: string; url: string }> | ToolFailure> =>
      // READ-ONLY: reads the collateral collection — no Firestore writes.
      // D-09/C2: NEVER calls the Google Drive API; returns Storage path or externalUrl only.
      // Infra errors are caught and returned as a grounded inventory_unavailable signal.
      runReadOnly('fetchCollateral', () => collateralFor(projectId)),
  })
}

/**
 * Read, rank and cap the shareable collateral for one project.
 *
 * Extracted so searchProjects can attach collateral INLINE (quick-kayinleong-067) rather
 * than the model spending a whole extra step calling fetchCollateral for it. A Firestore
 * read costs ~100-300ms; a model round trip costs seconds, and a Finder turn was running
 * past the platform's function timeout.
 */
async function collateralFor(projectId: string): Promise<Array<{ type: string; url: string }>> {
  return rankAndCapForModel(projectId, await readCollateral(projectId))
}

/**
 * Every web-addressable collateral item for one project, unranked and uncapped
 * (quick-kayinleong-103). Split out of `collateralFor` so projectDetail can build the
 * project sheet from the curated Skool links, which the model's ranked top 12 can push out
 * behind WhatsApp PDFs, without a second Firestore read.
 */
async function readCollateral(projectId: string): Promise<Array<{ type: string; url: string }>> {
  {
        const snap = await collateralRef().where('projectId', '==', projectId).get()

        if (snap.empty) {
          return []
        }

        const items: Array<{ type: string; url: string }> = []
        let omitted = 0

        for (const doc of snap.docs) {
          const data = doc.data()
          // externalUrl is the only web-addressable field. storagePath is a bucket
          // key and is deliberately NOT used as a fallback (quick-kayinleong-050).
          const url = webAddressableUrl(data.externalUrl)
          if (!url) {
            omitted += 1
            continue
          }
          items.push({ type: data.type, url })
        }

        if (omitted > 0) {
          // Counts + projectId only — never any document content (PDPA).
          console.warn(
            `[fetchCollateral] omitted ${omitted} collateral item(s) for project ${projectId}: ` +
              'no externalUrl (storage-path-only doc). Run scripts/backfill-collateral-urls.ts.',
          )
        }

        return items
  }
}

/** Rank and cap one project's collateral for the model, logging what the cap dropped. */
function rankAndCapForModel(
  projectId: string,
  items: Array<{ type: string; url: string }>,
): Array<{ type: string; url: string }> {
  {
        // Rank, then cap (quick-kayinleong-054). A raw SSE capture of a real turn showed
        // this returning ~200 items for one project, called three times in a turn, with
        // every result re-sent on each subsequent step of the stepCountIs(5) loop — tens
        // of thousands of tokens of Firebase download URLs. That fits the measured data:
        // Finder averages 7,209 tokens/turn vs Coach's 3,273, and one real user-day burned
        // 70,939 tokens in FOUR turns. quick-050 capped searchProjects; this path was left
        // unbounded.
        //
        // It is also simply the wrong content. An agent forwarding something to a lead
        // wants the brochure, sales kit, FAQ and price list — not 200 WhatsApp photos,
        // .opus voice notes and .vcf contact cards, which is what an unranked read returns.
        const ranked = rankAndCapCollateral(items)

        if (items.length > ranked.length) {
          // Counts + projectId only, never content (PDPA).
          console.warn(
            `[fetchCollateral] project ${projectId}: returned ${ranked.length} of ${items.length} items (ranked + capped).`,
          )
        }

        return ranked
  }
}

// ─── 4. makeProjectDetailTool (quick-kayinleong-088) ─────────────────────────

/**
 * How many `kbChunks` of sales-kit prose are attached to one detail lookup.
 *
 * Five, matching the Coach's `retrieveKnowledge` cap (`src/agents/coach/tools.ts`), for
 * the same reason: the tool result is re-sent to the model on EVERY step of the Finder's
 * 5-step loop, so the cost of a chunk is paid up to five times.
 */
export const KB_CHUNKS_FOR_DETAIL = 5

/**
 * Per-chunk character cap for the attached KB prose.
 *
 * Measured on the live finder corpus (400-chunk sample, 2026-09-05): min 80, median 956,
 * p90 1,340, p99 1,694, max 2,027 chars. 1,600 therefore passes ~99% of chunks through
 * whole while still bounding the worst case, so five chunks cost at most ~8,000 chars
 * (~2,200 tokens) per step instead of an unbounded amount.
 */
export const KB_CHUNK_CHARS = 1_600

/**
 * The default retrieval topics when the model asks for a project's details without
 * naming a specific question.
 *
 * These are the Quick-Facts headings that actually appear in the D2 sales kits and that
 * a D2 agent is expected to be able to recite to a client. They are RETRIEVAL TERMS, not
 * content: nothing here is asserted about the project, and a topic with no matching chunk
 * simply returns nothing.
 */
const DETAIL_TOPICS =
  'quick facts developer land tenure built-up sizes layouts price per square foot ' +
  'maintenance fee booking fee panel bankers margin of finance parking bays facilities ' +
  'furnishing selling points VP target completion'

/**
 * How many nearest chunks `projectDetail` fetches BEFORE keeping only the asked-about
 * project's own (quick-kayinleong-100).
 *
 * The retrieval is a similarity search over all 25k Finder chunks, and the 80 client fact
 * sheets are near-identical in shape, so a neighbouring project's fact sheet routinely ranks
 * inside the top 8. A wider pool leaves room for the project's own documents after the
 * foreign ones are dropped.
 */
export const KB_CANDIDATES_FOR_DETAIL = 40

const kbNorm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim()

/**
 * Does this KB document belong to the named project? (quick-kayinleong-100)
 *
 * Uses the two deterministic conventions the ingest paths write, the same ones
 * `scripts/data-completeness-report.ts` uses to count KB coverage per project:
 *   1. `kbDoc.category === project.name`. The WhatsApp and Drive importers put the inventory
 *      name there on every Finder document.
 *   2. The title subject: `"<project name> — <file>"` (Drive and the 096 client fact sheets) or
 *      `"WhatsApp — <project name>"`.
 * Exact after normalisation, with no fuzzy fallback. A near-miss name is exactly how one
 * project's facts end up in another project's answer.
 */
export function kbDocBelongsToProject(
  doc: { title?: string; category?: string },
  projectName: string,
): boolean {
  const key = kbNorm(projectName)
  if (!key) return false
  if (typeof doc.category === 'string' && kbNorm(doc.category) === key) return true
  const subject = kbNorm(String(doc.title ?? '').replace(/^WhatsApp\s*—\s*/i, '').split('—')[0] ?? '')
  return subject === key
}

/**
 * Keep only the retrieved chunks whose parent KB document belongs to `projectName`, in
 * their original similarity order (quick-kayinleong-100).
 *
 * Measured on the 2026-10-27 field-check re-test: with the unscoped search, St. Regis stated
 * a developer that is not in the St. Regis fact sheet it cited, and Aster Hill stated the
 * St. Regis fact sheet's developer word for word. If the parent documents cannot be read,
 * NOTHING is kept. A missing extract makes the agent say "not on record"; a foreign one
 * makes it state another project's facts.
 */
async function ownProjectChunks<T extends { docId: string }>(results: T[], projectName: string): Promise<T[]> {
  if (results.length === 0) return results
  const docIds = [...new Set(results.map((r) => r.docId).filter((id) => id.length > 0))]
  const snaps = await Promise.all(docIds.map((id) => kbDocsRef().doc(id).get()))
  const owned = new Set(
    snaps
      .filter((s) => s.exists && kbDocBelongsToProject(s.data() ?? {}, projectName))
      .map((s) => s.id),
  )
  return results.filter((r) => owned.has(r.docId))
}

/**
 * Upper bound on the client fact-sheet chunks `projectDetail` attaches (quick-kayinleong-101).
 *
 * Measured on the live corpus (2026-10-27): 67 of 79 sheets are one chunk, the largest is
 * four chunks and 2,645 chars. Six leaves headroom without letting a malformed sheet flood
 * the step.
 */
export const FACT_SHEET_CHUNKS_MAX = 6

/**
 * The project's own client fact sheet, every chunk in document order (quick-kayinleong-101).
 *
 * The sheet holds the values D2's project info workbook states: area, developer, land
 * title, tenure, maintenance fee, units, storeys, completion, furnishing, car parks and the
 * layout table. Before this it reached the model only when the similarity search happened
 * to rank it, so the same question returned the land title on one run and "not on record"
 * on the next (2026-10-27 re-test: DC Residensi land title, Parkside Type C1). It is now read
 * by its exact title, so it is attached every time.
 *
 * Exactly one published Finder document must carry the title. None or several returns
 * nothing: the ingest refuses duplicate titles, so several means something is wrong and
 * guessing which one is current is how stale facts get stated.
 */
async function clientFactSheetChunks(projectName: string): Promise<RetrievalResult[]> {
  const docs = await kbDocsRef().where('title', '==', clientFactSheetTitle(projectName)).get()
  const live = docs.docs.filter((d) => {
    const data = d.data()
    return data.status === 'published' && data.pillar === 'finder'
  })
  if (live.length !== 1) return []
  const chunks = await kbChunksRef().where('docId', '==', live[0].id).get()
  return chunks.docs
    .map((c) => ({ id: c.id, data: c.data() }))
    .filter(({ data }) => data.status === 'published')
    .sort((a, b) => (a.data.chunkIndex ?? 0) - (b.data.chunkIndex ?? 0))
    .slice(0, FACT_SHEET_CHUNKS_MAX)
    .map(({ id, data }) => ({
      chunkId: id,
      docId: data.docId,
      text: data.text,
      lang: data.lang,
      // Read by title, not ranked: there is no similarity score, and it must never be
      // mistaken for a weak match.
      score: 1,
      pillar: data.pillar,
      category: data.category,
    }))
}

/** What `projectDetail` hands the model. `embedding` is absent by construction. */
export type ProjectDetailToolResult =
  | {
      found: true
      project: ProjectDetail
      /**
       * Present ONLY when `project.status !== 'active'`. A plain sentence the prompt
       * requires the agent to lead with, so a sold-out or hidden project can be looked
       * up (see `getProjectDetail`) without ever being presented as available.
       */
      availability?: string
      /**
       * Present ONLY when the project was found by its name because the projectId given
       * was missing or did not exist (quick-kayinleong-102). Names the real projectId.
       */
      resolvedByName?: string
      collateral: Array<{ type: string; url: string }>
      /** Sales-kit prose from `kbChunks` (pillar:'finder') with its citation IDs. */
      kb: {
        found: boolean
        citations: Array<{ chunkId: string; docId: string; snippet: string }>
        context: string
      }
    }
  | { found: false; reason: 'not_found'; projectId: string; message: string }

/**
 * AI SDK tool that returns EVERYTHING on record for ONE named project
 * (quick-kayinleong-088).
 *
 * WHY IT EXISTS — two defects, one tool:
 *
 * 1. **Output depth.** Every other Finder path produces `ProjectMatch`, which copies 12
 *    scalars and drops `description` (`src/inventory/search.ts` → `ProjectMatch`). But
 *    `description` is the whole Skool write-up — developer, land tenure, sizes by layout,
 *    maintenance fee, booking fee, furnishing, facilities. So the agent could see a price
 *    and a bedroom count and nothing a client would actually ask about, even though the
 *    prose was sitting in Firestore the entire time. This tool carries it.
 *
 * 2. **Wrong project.** The "Details" button used to push a canned sentence back through
 *    a normal Finder turn, which re-ran `searchProjects` — a semantic re-rank capped at
 *    `MAX_MATCHES` for the model. Clicking row 37 of 50 handed the model eight OTHER
 *    projects, and the prompt then correctly made it say it could not find the project
 *    the agent had just clicked. A `projects/{pid}` read cannot miss.
 *
 * It ALSO retrieves from `kbChunks` (pillar:'finder') — 25,153 chunks of ingested Drive
 * sales kits that, until this claim, NO Finder tool queried. That is where the panel
 * bankers, margin-of-finance percentages and "top reasons to invest" content lives; the
 * Skool write-ups do not have it (2 of 82). Live probe: "panel bankers loan margin for
 * Imperial Residences" retrieves at 0.8337 similarity. Those chunks come back WITH their
 * chunk IDs so the answer stays citable (grounding is mandatory).
 *
 * READ-ONLY: `projects/{pid}` read + `collateral` read + `kbChunks` findNearest, plus one
 * name-field read of `projects` when the ID misses (`findProjectIdByName`). No writes.
 * Authenticates through the same accessors as every other inventory read — as the user's
 * request, never an escalated admin path from a user-facing surface.
 *
 * @param userLang  Language of the turn — threaded into `retrieve` for the lang pre-filter.
 */
export function makeProjectDetailTool(userLang: 'en' | 'ms' | 'zh', sink?: FinderRowSink) {
  return tool({
    description:
      'Get the FULL record for ONE specific D2 project by its projectId: every stored field, ' +
      'the complete project write-up, the per-layout size/price table when one is on record, ' +
      'the shareable documents, and the matching sales-kit knowledge-base extracts. ' +
      'USE THIS — never searchProjects — whenever the agent asks about a project they have ' +
      'already named or whose projectId is in the message (for example after tapping the ' +
      'Details button on a result row). searchProjects is a ranked semantic search: it can ' +
      'return eight DIFFERENT projects and miss the one that was asked about. This tool reads ' +
      'the document directly and cannot. ' +
      'When the agent only NAMED the project and you have no projectId, pass the name in ' +
      'projectName and leave projectId out — never build an ID from a name. ' +
      'Cite the kb chunkIds for any fact you take from the knowledge-base extracts. ' +
      'If it returns found:false, follow its message: search for the project by name before ' +
      'saying it is not on record, and never substitute another project. If it returns an ' +
      '"availability" warning the project is NOT active: lead with that and do not present ' +
      'it as available inventory.',
    inputSchema: z.object({
      projectId: z
        .string()
        .nullable()
        .optional()
        .describe(
          'The Firestore projects/{pid} document ID, copied EXACTLY from the search result ' +
            'row, from the agent\'s message, or from an earlier citation. Never invent or ' +
            'reconstruct one: when you do not have it, omit it and pass projectName.',
        ),
      projectName: z
        .string()
        .nullable()
        .optional()
        .describe(
          'The project\'s name exactly as the agent wrote it (e.g. "PDH: Imperial Residences ' +
            'RA"). Pass it whenever the agent named the project; it finds the project when ' +
            'there is no projectId or the one given does not exist.',
        ),
      question: z
        .string()
        .nullable()
        .optional()
        .describe(
          'What the agent actually wants to know, in their own words (e.g. "panel bankers and ' +
            'loan margin", "price per layout", "maintenance fee"). Sharpens the knowledge-base ' +
            'retrieval. Omit or null for a general overview.',
        ),
    }),
    execute: async ({ projectId, projectName, question }): Promise<ProjectDetailToolResult | ToolFailure> =>
      // READ-ONLY: three reads, no writes. Infra errors become a grounded
      // inventory_unavailable signal rather than a raw provider error.
      runReadOnly('projectDetail', async () => {
        const givenId = projectId?.trim() ?? ''
        let detail = givenId ? await getProjectDetail(givenId) : null

        // A missing or unknown ID gets one more try by exact name (quick-kayinleong-102).
        // The given ID is tried as a name too: what the model invents is a slug of the name.
        let resolvedByName: string | undefined
        if (!detail?.found) {
          const byName = await findProjectIdByName([projectName ?? '', givenId])
          const named = byName ? await getProjectDetail(byName) : null
          if (named?.found) {
            detail = named
            resolvedByName =
              `${givenId ? `No project has the ID "${givenId}". ` : ''}` +
              `This is the project named "${named.project.name}"; its projectId is ` +
              `"${named.project.projectId}". Use that projectId from now on.`
          }
        }

        if (!detail?.found) {
          return {
            found: false as const,
            reason: 'not_found' as const,
            projectId: givenId || (projectName?.trim() ?? ''),
            message:
              'No project has that ID or that exact name. Before telling the agent the ' +
              'project is not on record, call searchProjects with the project name as ' +
              'freeText and skipClarification: true and, if it returns that same project, ' +
              'call projectDetail with the projectId it gives. Do not substitute a different ' +
              'project. Only if that name search also misses may you say the project is ' +
              'not on record.',
          }
        }

        const project = detail.project

        // Collateral and KB retrieval are independent — run them together rather than
        // paying two sequential round trips inside a step that is already open. A Finder
        // turn has run past the platform's function timeout before (quick-067).
        const [allCollateral, factSheet, kbResults] = await Promise.all([
          readCollateral(project.projectId).catch(() => {
            // A collateral read must never fail the lookup. The stored record is still
            // the ground truth; the agent just gets no files.
            console.warn(`[projectDetail] collateral read failed for ${project.projectId}`)
            return [] as Array<{ type: string; url: string }>
          }),
          // The client fact sheet, by exact title (quick-kayinleong-101). A failed read
          // only loses the sheet; the ranked extracts below still arrive.
          clientFactSheetChunks(project.name).catch(() => {
            console.warn(`[projectDetail] fact sheet read failed for ${project.projectId}`)
            return [] as RetrievalResult[]
          }),
          // The sales-kit half. Scoped to pillar:'finder' so a project lookup can never
          // cite a Coach SOP or a Reply template as project data, and then to THIS
          // project's own documents (quick-kayinleong-100) so it can never cite a
          // neighbouring project's fact sheet either.
          retrieve(
            `${project.name} ${question?.trim() || DETAIL_TOPICS}`,
            userLang,
            { pillar: 'finder', limit: KB_CANDIDATES_FOR_DETAIL },
          )
            .then((candidates) => ownProjectChunks(candidates, project.name))
            .catch(() => {
              console.warn(`[projectDetail] kb retrieval failed for ${project.projectId}`)
              return []
            }),
        ])

        // The fact sheet first, so its ids survive the citation cap, then up to
        // KB_CHUNKS_FOR_DETAIL ranked extracts that are not already part of it.
        const sheetIds = new Set(factSheet.map((r) => r.chunkId))
        const kept = [
          ...factSheet,
          ...kbResults.filter((r) => !sheetIds.has(r.chunkId)).slice(0, KB_CHUNKS_FOR_DETAIL),
        ]
        const kbMiss = isRetrievalMiss(kept)
        const { citations } = buildCitations(kept)

        // The model gets the ranked top 12, exactly as fetchCollateral returns them.
        const collateral = rankAndCapForModel(project.projectId, allCollateral)
        // The project sheet goes to the ROUTE, never to the model (quick-kayinleong-103):
        // the PIC, the WhatsApp group and the Skool links are shown with the answer as parsed
        // here, so the model has nothing to type out.
        recordProjectSheet(sink, buildProjectSheet(project, allCollateral))

        return {
          found: true as const,
          project,
          // Availability travels WITH the payload, as a sentence the model cannot skim
          // past. getProjectDetail deliberately does not filter on status — see its doc
          // comment — so this warning is the guard rail that makes that safe.
          ...(project.status !== 'active'
            ? {
                availability:
                  `NOT AVAILABLE: this project's status is "${project.status}". ` +
                  'Lead with that. Answer the factual question if asked, but do NOT ' +
                  'present it as available inventory and do NOT put it in a shortlist.',
              }
            : {}),
          ...(resolvedByName ? { resolvedByName } : {}),
          collateral,
          kb: {
            found: !kbMiss,
            citations,
            context: kept
              .map((r) => `[KB:${r.chunkId}]\n${r.text.slice(0, KB_CHUNK_CHARS)}`)
              .join('\n\n---\n\n'),
          },
        }
      }),
  })
}
