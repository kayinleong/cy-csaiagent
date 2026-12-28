/**
 * Inventory search engine — two-stage searchProjects + queryInventory.
 *
 * The LOAD-BEARING rule (FIND-01/03/06/07/09/10, T-03-04, T-03-05, T-03-06):
 *
 *   STAGE A (deterministic — NEVER skipped):
 *     Firestore filters enforce `status:'active'` + eligibility (bumiQuota/foreignEligible)
 *     + optional priceBand equality pre-filter BEFORE any vector work.
 *     Sold-out, hidden, bumi-reserved, and foreign-ineligible projects are physically
 *     unreachable — the gate is code, not prompt-controlled (T-03-05).
 *
 *   LOCATION GATE (quick-kayinleong-050 — hard filter + honest refusal):
 *     `locationPref` used to be display-only: it never filtered and never scored, so a
 *     "2-bedroom in Cheras" query returned every active project and the model dutifully
 *     presented a RM6.4M Ampang unit. It is now a HARD in-memory filter against
 *     `name + locationText` (see `locationNeedles` for the exact matching rule).
 *     An empty post-gate set → {found:false, reason:'no_match'} — the Finder refuses
 *     rather than substituting a different area.
 *
 *   PRICE GATE (quick-kayinleong-050, loosened by quick-kayinleong-085 / D2, tightened by
 *   quick-kayinleong-113 / D6):
 *     `priceMin` / `priceMax` were likewise never applied — "budget 800k" did nothing.
 *     They are now hard in-memory bounds on `priceValue`. Projects with an UNKNOWN price
 *     (`priceValue <= 0`, 32 of the 82 imported) were ADMITTED by 085 — "unknown" is not "out
 *     of range" — with `matchedCriteria.priceMax` nulled so none claimed a budget match.
 *     quick-kayinleong-113 / D6 reverses the ADMISSION inside this gate only, when a budget
 *     (`priceMax`) is stated: an IN-AREA project with no price of any kind is not a match, it
 *     goes to the `noPrice` group ("No price indicated"), suggested but never presented as
 *     within budget. `projectMatchesPrice` itself is unchanged (the corpus gate tests read it).
 *     See `projectMatchesPrice` for the two invariants the old admission rested on.
 *
 *   BEDROOM GATE (quick-kayinleong-113 / D2, D4):
 *     `bedrooms` was never a filter, and `ProjectDoc.bedrooms` / `priceValue` are a project
 *     MINIMUM and a "from" price, so "3 bedroom under RM1m" listed Royal Suites (from RM630k,
 *     a Suite) as a 3-bed. When `bedrooms` is a positive integer N, `bedroomFit` (./bedrooms)
 *     reads the layouts: only a project with an available layout of EXACTLY N bedrooms, at or
 *     under the budget, is a match. N-bed layouts over the budget become `closest_bedrooms`
 *     alternatives, an N-bed price that is not on record becomes `noPrice`, and a project
 *     whose N-bed layouts are all sold out is only a note (`soldOutForBedrooms`), never a row.
 *     quick-kayinleong-117: `bedroomsMax` widens N to a set ("2 or 3"), and the budget FLOOR now
 *     applies to the layout choice (`bedroomFit` gets the budget): a layout fits when its range
 *     reaches `priceMin` and starts at or under `priceMax`; a project whose layouts of that
 *     count all top out below the floor is excluded (`below`).
 *
 *   AFFORDABILITY (FIND-10 — T-03-06):
 *     `affordabilityCeiling(monthlyIncome)` filters the Stage-A set in-memory by priceValue.
 *     An all-unaffordable eligible set → {found:false, reason:'ineligible', why:'financing'}.
 *     Never a stretch match (Pitfall 3). Runs AFTER the location/price gates so that
 *     'ineligible'/'financing' still means income was the eliminator, not the budget.
 *
 *   STAGE B (vector re-rank WITHIN eligible+affordable set):
 *     Embed criteria.freeText via embedText({inputType:'query'}).
 *     Compute dot-product in-memory against each candidate's embedding vector.
 *     Sort by score descending. Inventory is assumed ≤ a few hundred projects (A5 in
 *     03-RESEARCH.md) so in-memory scoring is viable and avoids the findNearest
 *     range-filter limitation (Pitfall 6).
 *     A MIN_RELEVANCE floor then drops noise, and MAX_ROWS caps the returned payload
 *     (MAX_MATCHES separately caps what reaches the MODEL — see both constants).
 *
 *   SEGMENT WEIGHTS (FIND-09):
 *     applySegmentWeights() reorders Stage-B output WITHIN a relevance tier:
 *       - 'investment': boosts vpStatus:true (VP completed = yield-ready) + priceValue rank
 *       - 'own_stay': boosts bedroom count
 *     Relevance tier is the PRIMARY key, so segment intent can no longer float a
 *     semantically irrelevant project to top-1 (it used to be a full re-sort with the
 *     vector score demoted to tertiary behind `locationText.length`).
 *     Investment vs own-stay MUST still produce a different top-1/top-3 for the same
 *     eligible set (Pitfall 4).
 *
 *   RANK ORDER (quick-kayinleong-112 — Skool heat):
 *     1. in-area before nearby (only when a location was given; quick-103).
 *     2. more Skool 🔥 first (`heatOf(doc)`, `ProjectDoc.heat`; absent = 0). 🔥🔥🔥 is D2's main
 *        focus project, 🔥 niche / cross-sell only.
 *     3. the relevance order above: relevance tier, then segment weights, then vector score.
 *     Heat runs AFTER every gate (status, eligibility, location, property type, price,
 *     affordability), so it only reorders what already passed them — it never admits a project.
 *     It is an invisible ranking signal: no table column, no prompt wording.
 *     "Other areas" alternatives of a no_match are heat-first too; `over_budget` alternatives
 *     stay cheapest-first. quick-kayinleong-113: the `noPrice` group is heat-first, then by
 *     relevance; `closest_bedrooms` alternatives are cheapest-first by their layout price.
 *
 *   GROUNDING (`matchedCriteria`):
 *     `matchedCriteria` echoes ONLY criteria that were genuinely applied to that project.
 *     It previously asserted "within budget (max RM800k)" and "location preference: Cheras"
 *     on projects where neither was ever evaluated — a false grounding claim rendered by
 *     `buildRationale` (src/agents/finder/index.ts) and badged in the chat UI.
 *
 *     quick-kayinleong-113: `priceMax` is claimed only when a price is on record for what was
 *     asked (the requested-bedroom layout's own price, else the project's stated price), and
 *     never by a `closest_bedrooms` or `noPrice` entry; `bedrooms` only when the fit is
 *     `available`.
 *
 *   RETURNING-CLIENT (FIND-06):
 *     Optional `since?: Date` parameter in ParsedCriteria.
 *     Applied in-memory BEFORE vector scoring: only eligible projects with
 *     `createdAt > since` (using vpDate if createdAt absent) pass through.
 *
 *   queryInventory (FIND-07):
 *     Structured Firestore query (status + vpDate + priceBand etc.) — NO vector search.
 *     The embedText function is NEVER called from queryInventory.
 *
 * DSR_MULTIPLE constant:
 *   affordabilityCeiling = monthlyIncome * 12 * DSR_MULTIPLE.
 *   DSR_MULTIPLE defaults to 4.5 (a conservative Malaysian DSR proxy for v1).
 *   Export it so Derek/A2 can confirm or revise the financing rule without touching
 *   other logic. The gate logic (all-exceed → ineligible refusal) is correct regardless
 *   of the constant (03-RESEARCH.md A2).
 *
 * Core/shell rule: NO imports from app/ or next.
 * References:
 *   - 03-02-PLAN.md
 *   - 03-RESEARCH.md Pattern 4 (two-stage), Pitfalls 1/3/4/6
 *   - src/rag/search.ts (findNearest pattern — inventory uses in-memory dot-product instead
 *     because range filters cannot be combined with findNearest: Pitfall 6)
 *   - src/firebase/collections.ts (ProjectDoc, projectsRef, priceBandFor, PRICE_BANDS)
 *   - src/rag/embed.ts (embedText 1024-d Gemini)
 */

import { projectsRef } from '@/src/firebase/collections'
import type { PriceBand, ProjectDoc, UnitTypeEntry } from '@/src/firebase/collections'
import { embedText } from '@/src/rag/embed'
import { MAX_DETAIL_LAYOUTS, quickFactsExcerpt, summaryLayouts, type SummaryLayout } from './quick-facts'
import { buildProjectDetails, type DetailSection } from './project-details'
import { bedroomFit, bedroomsText, type BedroomFit, type BedroomLayout, type BedroomSet } from './bedrooms'

// quick-kayinleong-113: the bedroom helpers are part of this module's public surface.
export { bedroomFit, bedroomsText, parseBedroomRange } from './bedrooms'
export type { BedroomBudget, BedroomFit, BedroomLayout, BedroomRange, BedroomSet } from './bedrooms'

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * The Finder agent's criteria-parser output.
 * Defined here so 03-04 (Finder agent tools.ts) imports from @/src/inventory/search.
 *
 * CRITICAL: Fields default to null/unknown — the parser MUST NOT invent missing values.
 * Missing eligibility-critical fields (nationality, income) → the agent asks, not guesses
 * (03-RESEARCH.md Pitfalls 23/36).
 */
export interface ParsedCriteria {
  /** FIND-09 ranking branch — drives segment weighting in Stage B */
  segment: 'investment' | 'own_stay' | 'unknown'
  priceMin: number | null
  priceMax: number | null
  /** FIND-10: affordability ceiling derived from income × DSR. null = no ceiling. */
  monthlyIncome: number | null
  /** Eligibility — foreignEligible filter (Stage A) */
  nationality: 'malaysian' | 'foreign' | 'unknown'
  /** Eligibility — bumiQuota filter (Stage A). null = unknown (do not filter) */
  bumiputera: boolean | null
  locationPref: string | null
  /** The smallest accepted bedroom count (or the exact count when `bedroomsMax` is absent). */
  bedrooms: number | null
  /**
   * The largest accepted bedroom count (quick-kayinleong-117, F1): "2 or 3 bedroom" is
   * `bedrooms: 2, bedroomsMax: 3`. Absent, null or equal to `bedrooms` is the exact match of
   * quick-kayinleong-113 / D2. Ignored unless `bedrooms <= bedroomsMax <= 10` (integers).
   */
  bedroomsMax?: number | null
  /**
   * Property-type gate (quick-kayinleong-098). Absent means 'residential': D2's leads buy
   * homes, and an office only belongs in a shortlist when the lead asks for one. 'any'
   * skips the gate.
   */
  propertyType?: 'residential' | 'commercial' | 'any'
  /** Raw free-text criteria → feeds the Stage-B query vector */
  freeText: string
  /** FIND-06 returning-client: only surface projects created/activated after this date. */
  since?: Date
}

/** A single match in searchProjects results — includes all fields the agent's rationale cites. */
export interface ProjectMatch {
  projectId: string
  name: string
  priceBand: PriceBand
  priceValue: number
  tenure: string
  vpStatus: boolean
  bumiQuota: boolean
  foreignEligible: boolean
  bedrooms: number
  locationText: string
  /**
   * Built-up sqft range, read STRAIGHT from the stored `ProjectDoc` fields
   * (quick-kayinleong-085 / D1) — never re-parsed from `description` here or at render
   * time. `null` means the project has no size on record; the table shows an empty cell.
   */
  sizeMinSqft: number | null
  sizeMaxSqft: number | null
  /** Dot-product score from Stage B (normalized unit vectors → range 0–1). */
  score: number
  /**
   * The cleaned Quick Facts excerpt (≤700 chars, no links or phone numbers), the model's
   * ONLY source for a match's "Best for" and "Key selling points" (quick-kayinleong-106).
   * Set for the top `MAX_MATCHES` only: the AI SDK streams this raw output to the browser,
   * so the tail of a 100-row result stays slim. Absent means none on record. The raw
   * `description` is never carried here.
   */
  quickFacts?: string
  /**
   * The layouts for the "Layouts & sizing" line, built from the stored `unitTypes`, on EVERY
   * returned row (quick-kayinleong-108). The model never sees these (`toModelOutput` strips them).
   */
  layouts?: SummaryLayout[]
  /**
   * The server-built full details (quick facts, prices & fees, other write-up sections,
   * reasons, focus lists), on EVERY returned row (quick-kayinleong-107/108). The model never
   * sees these either.
   */
  details?: DetailSection[]
  /**
   * Set only when a location preference was applied (quick-kayinleong-103). `nearby` means
   * the project passed the location gate but sits in another area that borders the
   * requested one. Present it as an alternative, never as being in the area.
   */
  locationMatch?: LocationMatch
  /**
   * The project's bedroom range for the Beds column, "1–3+1" (quick-kayinleong-113, D7), read
   * from the layouts by `bedroomsText`. Set on every match, alternative and noPrice entry when
   * it can be computed; absent means none on record.
   */
  bedroomsText?: string
  /**
   * The cheapest AVAILABLE layout of the requested bedroom count, with its own price
   * (quick-kayinleong-113, D4). Set only when `criteria.bedrooms` was requested and that fit is
   * `available` with a priced layout. Never a psf x size estimate: the price is the layout's
   * own priceMinRM / grossMinRM.
   */
  bedroomLayout?: BedroomLayout
  /**
   * The chosen layout's top price (quick-kayinleong-117, F2). Set only when that layout STRADDLES
   * the budget floor (its from price is below `priceMin`, its top reaches it), so the Price cell
   * shows the whole "RM 1,200,000 - 1,690,000" range and never looks under budget.
   */
  bedroomPriceMaxRM?: number
  /**
   * Set only on an ALTERNATIVE or noPrice entry, never on a match (quick-kayinleong-110/113).
   */
  alternative?: ProjectAlternative
  /**
   * Layout availability from the stored `unitTypes` sold-out flags (quick-kayinleong-111), for
   * the table's Availability column. `sold_out` only when the project lists layouts and every
   * one is sold out; otherwise `available` (search returns status 'active' projects only).
   * Optional so hand-built results (tests, the offline path) stay valid; searchProjects sets it.
   */
  availability?: { status: 'available' | 'sold_out'; soldOutLayouts: number; layoutCount: number }
  /** Criteria fields that drove this match — grounding citation. */
  matchedCriteria: {
    segment: ParsedCriteria['segment']
    priceMax: number | null
    nationality: ParsedCriteria['nationality']
    bumiputera: boolean | null
    locationPref: string | null
    bedrooms: number | null
  }
}

/**
 * Which filter emptied a no_match result (quick-kayinleong-098).
 *
 * The Finder phrases its refusal and next steps from this. UAT F11 is the case it exists
 * for: "3-bedroom in Cheras, around 650k" was emptied by the LOCATION gate (D2 has no Cheras
 * project at all), yet the answer was qualified by bedrooms and budget and suggested that
 * "some 2-bedroom units in Cheras may fall within the range". Units that do not exist.
 *
 *   - eligibility:   the Stage-A nationality / bumiputera filters left nothing
 *   - location:      nothing active sits in the requested area, at any price
 *   - property_type: the area has stock, but none of the requested type (residential vs commercial)
 *   - price:         the area/type has stock, but none within the stated budget
 *   - bedrooms:      (quick-kayinleong-113) projects are within the budget, but none has an
 *                    available layout of the requested bedroom count within it (none offered,
 *                    all sold out, or priced above the budget)
 *   - relevance:     candidates existed, but none cleared MIN_RELEVANCE
 *   - inventory:     nothing was left to filter (no active projects, or the since filter)
 */
export type NoMatchGate = 'eligibility' | 'location' | 'property_type' | 'price' | 'bedrooms' | 'relevance' | 'inventory'

/**
 * What an alternative or noPrice entry is (quick-kayinleong-110, widened by 113):
 *   - `over_budget`: in the requested area, a stated from price above `priceMax` by `overByRM`
 *     (`overByPct` percent, rounded), at most `OVER_BUDGET_TOLERANCE` over. Searches without
 *     `bedrooms` only.
 *   - `other_area`: within the budget, outside the requested area. Its area is its own
 *     `locationText`; there is no distance data, so it is never "near".
 *   - `closest_bedrooms` (D5): in the requested area, the cheapest AVAILABLE layout of the
 *     requested bedroom count, above the budget by `overByRM` (`overByPct`). No 30% cap.
 *     `layout` is that layout and its own price.
 *   - `no_price` (D6): in the requested area, but this request cannot be priced for it.
 *     `reason` `no_price` = no price of any kind; `no_bedroom_price` = the requested bedroom
 *     count (`bedrooms`, present iff this reason) has no price on record.
 */
export type ProjectAlternative =
  | { kind: 'over_budget'; overByRM: number; overByPct: number }
  | { kind: 'other_area' }
  | { kind: 'closest_bedrooms'; overByRM: number; overByPct: number; layout: BedroomLayout }
  | { kind: 'no_price'; reason: 'no_price' | 'no_bedroom_price'; bedrooms?: number }

/**
 * A project whose layouts of the requested bedroom count are ALL sold out (quick-kayinleong-113,
 * D3/D4). A note for the model, never a row and never a suggestion: "its 3-bed layouts C1 and
 * E1 are sold out".
 */
export interface SoldOutForBedrooms {
  projectId: string
  name: string
  /** The requested count, or the smallest of a requested set (quick-kayinleong-117, F1). */
  bedrooms: number
  /** The largest of a requested set; absent for an exact count. */
  bedroomsMax?: number
  /** The sold-out layout labels of that bedroom count. */
  layouts: string[]
}

export type SearchResult =
  | {
      found: true
      matches: ProjectMatch[]
      /**
       * `closest_bedrooms` entries only (quick-kayinleong-113, I2): bedrooms and a budget were
       * given and every match is only AROUND the requested area. Absent when none.
       */
      alternatives?: ProjectMatch[]
      /** In-area projects this request cannot be priced for (D6). Absent when none. */
      noPrice?: ProjectMatch[]
      /** Projects whose requested-bedroom layouts are all sold out (D3). Absent when none. */
      soldOutForBedrooms?: SoldOutForBedrooms[]
    }
  // `gate` is optional only so hand-built results (tests, the offline path) stay valid;
  // searchProjects always sets it.
  | {
      found: false
      reason: 'no_match'
      gate?: NoMatchGate
      /**
       * Only with gate 'price' or 'bedrooms' (quick-kayinleong-117, F4): how many projects in the
       * requested area (every candidate when no area was given) had a price on record before the
       * budget gate ran. 0 means the area has no priced project at all, so a higher budget would
       * reveal nothing there.
       */
      pricedInArea?: number
      /**
       * Server-chosen alternatives when the location, price or bedroom gate emptied the result
       * (quick-kayinleong-110/113): closest-bedrooms and over-budget ones first, then other
       * areas. Absent when there are none. Each carries `alternative`; none is a match for the
       * request.
       */
      alternatives?: ProjectMatch[]
      /** In-area projects this request cannot be priced for (D6). Absent when none. */
      noPrice?: ProjectMatch[]
      /** Projects whose requested-bedroom layouts are all sold out (D3). Absent when none. */
      soldOutForBedrooms?: SoldOutForBedrooms[]
    }
  | { found: false; reason: 'ineligible'; why: 'financing' }

/** Filters accepted by queryInventory (FIND-07). All fields optional. */
export interface InventoryFilters {
  /** Include only projects with vpDate >= vpDateFrom (FIND-07 "completed VP this year") */
  vpDateFrom?: Date
  /** Include only projects with vpDate <= vpDateTo */
  vpDateTo?: Date
  /** Equality filter on discrete price band */
  priceBand?: PriceBand
  /** Include only projects with vpStatus === vpStatus */
  vpStatus?: boolean
}

// ─── Constants ─────────────────────────────────────────────────────────────────

/**
 * Debt-service ratio multiple for affordability ceiling v1.
 * affordabilityCeiling = monthlyIncome × 12 × DSR_MULTIPLE.
 *
 * Default: 4.5 (conservative Malaysian DSR proxy).
 * Export so Derek can confirm or revise (03-RESEARCH.md A2).
 * Gate logic (all-exceed → ineligible refusal) is correct regardless.
 */
export const DSR_MULTIPLE = 4.5

/**
 * Minimum Stage-B dot-product score for a project to be returned (quick-kayinleong-050).
 *
 * Mirrors `MIN_SIMILARITY` in src/rag/search.ts, but deliberately set LOWER (0.20 vs 0.35):
 *
 *   1. A false negative here is invisible — the Finder simply looks like it has no
 *      inventory. In the KB retriever a marginal chunk becomes a confidently-wrong
 *      grounded answer, so that floor must be strict. Here the model can only cite a
 *      projectId the tool returned, so a marginal match cannot become a fabrication.
 *   2. The pairing is length-asymmetric: a short lead-criteria phrase scored against a
 *      ~2,500-char marketing write-up (description is ~97% of the embedded text). That
 *      depresses dot product relative to the KB's question-to-chunk pairing.
 *   3. The correctness work is done by the deterministic location/price gates above, not
 *      by this number. This floor is a noise/payload guard.
 *
 * ⚠ MEASURED, AND CURRENTLY A NO-OP. The distribution has now been captured against the
 * real 83-project corpus with real Gemini query embeddings (quick-kayinleong-050):
 *
 *   "nice condo for a small family"              top 0.628  median 0.600  min 0.558
 *   "a 2-bedroom in Bangsar under 900k"          top 0.719  median 0.638  min 0.590
 *   "quantum chromodynamics lattice gauge theory" top 0.499  median 0.468  min 0.448
 *   "banana bread recipe"                        top 0.494  median 0.458  min 0.427
 *
 * Every project clears 0.20 for every query, including deliberate nonsense — 83/83 in all
 * four cases. So this floor filters NOTHING today; MAX_MATCHES below is doing all of the
 * payload work, and the hard location/price gates do the correctness work.
 *
 * It is left at 0.20 deliberately rather than retuned on four probe queries. A floor in
 * the 0.50-0.55 window WOULD separate the observed relevant scores (min 0.558) from the
 * observed irrelevant ones (max 0.499), but that gap is narrow, Gemini similarity ranges
 * are compressed, and a floor set too high produces silent false negatives on a real
 * agent's oddly-phrased query — the worst failure mode here, because it is invisible.
 * Raising it needs a proper eval set, not four samples.
 *
 * The constant is kept (not deleted) so the seam exists, but do NOT read it as an active
 * guard. Assuming a safety net that does not exist is exactly what left 11,774 collateral
 * docs as dead links in this same claim.
 */
export const MIN_RELEVANCE = 0.20

/**
 * Maximum number of projects handed to the MODEL (quick-kayinleong-050).
 *
 * ⚠ THIS IS NO LONGER THE SLICE. As of quick-kayinleong-085 `searchProjects` returns up to
 * `MAX_ROWS` and this constant is consumed in `src/agents/finder/tools.ts`, by the
 * `toModelOutput` projection that bounds what reaches the model's context. The cap was
 * split rather than raised, because the two consumers have opposite requirements: the
 * client table wants every relevant row, the model context cannot afford them.
 *
 * Sizing (unchanged, and the reason the MODEL cap has to stay small): the previous
 * uncapped result was all 83 active projects ≈ 36,400 chars ≈ 10,100 tokens, and the tool
 * result is re-sent on EVERY step of the Finder's `stopWhen: stepCountIs(5)` loop — so one
 * Finder turn could burn ~50k tokens on inventory payload alone, against a `TOKEN_CAP` of
 * 300,000 per 24h per agent (`src/ratelimit/window.ts`). At ~122 tokens/project, 8 matches
 * is ~1,000 tokens/step.
 *
 * Why 8 and not 3: the model still has to apply segment/eligibility judgement and to
 * narrate a shortlist, and a hard cap of 3 leaves no headroom when the top entries are
 * poor narrative fits. 8 is enough to choose from, ~90% smaller than the status quo.
 */
export const MAX_MATCHES = 8

/**
 * Maximum number of matches `searchProjects` returns — the CLIENT table's payload ceiling
 * (quick-kayinleong-085).
 *
 * This is a sanity ceiling, not a relevance decision. The corpus is 82 active projects
 * today, so 100 means "return everything relevant" while still bounding the array that
 * reaches `messageMetadata` and the persisted message doc (a 50-row envelope is roughly
 * 10-12 KB of JSON against Firestore's 1 MB doc limit). Revisit above a few hundred
 * projects, at which point the honest fix is server-side pagination rather than a bigger
 * number here.
 *
 * Returning more rows costs ZERO extra Firestore reads: Stage A already pulls every active
 * doc into memory and scoring is an in-memory dot product.
 */
export const MAX_ROWS = 100

/**
 * How far over the budget an over-budget alternative may start (quick-kayinleong-110): 30%.
 * The user's words were "could be slightly higher price"; at RM1.5M this reaches RM1.95M
 * (One Eleven Menerung @ Bangsar, from RM1.92M, is +28%), and keeps out a RM6.1M project.
 */
export const OVER_BUDGET_TOLERANCE = 0.3

/** The most alternatives of EACH kind a no_match carries (quick-kayinleong-110). */
export const MAX_ALTERNATIVES = 3

/** The most "No price indicated" entries a result carries (quick-kayinleong-113, D6). */
export const MAX_NO_PRICE = 5

/** The most sold-out-for-bedrooms notes a result carries (quick-kayinleong-113, D3). */
export const MAX_SOLD_OUT_NOTES = 5

/**
 * Width of a "relevance tier" for segment weighting (quick-kayinleong-050).
 *
 * Segment intent (FIND-09) orders projects WITHIN a tier; it can never promote a project
 * from a lower tier above a more relevant one. 0.05 is roughly the granularity at which
 * two dot-product scores are practically indistinguishable, so genuinely comparable
 * projects still get segment-aware ordering.
 */
const RELEVANCE_TIER_WIDTH = 0.05

// ─── Location matching (quick-kayinleong-050) ────────────────────────────────

/**
 * Fold a trailing plural "s" off one ASCII word (quick-kayinleong-105).
 *
 * The client sheet's Area reads "Damansara Height" for DC Residensi and PDH Imperial, and
 * agents type it that way too ("under damansara height"). Whole-word matching made
 * "height" miss "heights", so a correct project fell out of the gate. Folding is applied to
 * BOTH the needle and the haystack (inside `normalizeLocationText`), so it only ever equates
 * two spellings of one word: "heights"/"height", "suites"/"suite", "cheras"/"chera". Words
 * of under five letters and words ending in "ss" are left alone; CJK is untouched.
 */
function foldPlural(token: string): string {
  return /^[a-z]{3,}[a-rt-z]s$/.test(token) ? token.slice(0, -1) : token
}

/** A token set compared against folded tokens, so its members are folded the same way. */
function foldedSet(words: string[]): Set<string> {
  return new Set(words.map((w) => w.split(' ').map(foldPlural).join(' ')))
}

/**
 * Tokens that identify a city/state/country or are pure prose filler.
 *
 * Matching on these is indistinguishable from not filtering at all — "Kuala Lumpur"
 * appears in 23+ of 82 `locationText` values. If a location preference reduces to
 * nothing but these, the gate is SKIPPED (we cannot discriminate) and `matchedCriteria`
 * reports `locationPref: null` so the model never claims a location match it did not make.
 */
const LOCATION_QUALIFIER_TOKENS = foldedSet([
  'kl', 'kuala', 'lumpur', 'malaysia', 'wilayah', 'persekutuan', 'wp', 'selangor',
  'area', 'areas', 'near', 'nearby', 'around', 'in', 'at', 'the', 'of', 'and', 'or',
  'city', 'centre', 'center', 'town', 'district', 'region', 'zone', 'side', 'within',
])

/**
 * Multi-token REGION names that contain essentially the whole D2 corpus
 * (quick-kayinleong-085 / D4).
 *
 * `LOCATION_QUALIFIER_TOKENS` above handles the single-token case ("KL", "Selangor").
 * It cannot handle "Klang Valley", because neither word is a qualifier on its own — so
 * the gate matched it as a literal substring of `name + locationText` and behaved like a
 * narrow neighbourhood filter. MEASURED against the real 82-project corpus:
 * "Klang Valley" survived 5 of 82 projects, and 3 of 82 once a RM1,000,000 budget was
 * applied. That was the reported defect ("show me a list of 1mil property within Klang
 * Valley" returned almost nothing), NOT the MAX_MATCHES cap — the cap never engaged.
 *
 * Every active D2 project sits inside this region, so a region name carries no
 * discriminating information. The correct behaviour is identical to the existing bare
 * "Kuala Lumpur" handling: nothing discriminating survives, so the gate is SKIPPED (all
 * candidates pass) and `matchedCriteria.locationPref` stays null so no row claims a
 * location match it cannot back up.
 *
 * This is deliberately NOT a region-to-area mapping table. No drive-time data exists
 * anywhere in this codebase, and the only adjacency is the short user-confirmed
 * AREA_NEIGHBOURS list (quick-kayinleong-106); inventing more was ruled out of scope (D4 and
 * the KNOWN LIMITATION note on `locationNeedles` below). Adding a region here means
 * "do not filter on this", never "expand this into a list of areas".
 */
const REGION_ALIASES = foldedSet([
  'klang valley',
  'greater kl',
  'greater kuala lumpur',
  'lembah klang',
  '巴生谷',
])

/**
 * Generic place-type prefixes (Malay + property boilerplate).
 *
 * These are excluded from the SINGLE-TOKEN fallback tier only — never from the phrase
 * tier. "Bukit Jalil" and "Bukit Bintang" are different places; falling back to the bare
 * token "bukit" would conflate them. The phrase "bukit jalil" still matches exactly.
 */
const PLACE_TYPE_TOKENS = foldedSet([
  'bukit', 'taman', 'jalan', 'lorong', 'kampung', 'kg', 'sungai', 'batu', 'seksyen',
  'section', 'persiaran', 'desa', 'sri', 'seri', 'pusat', 'bandar', 'pantai', 'tanjung',
  'lembah', 'mont', 'residence', 'residences', 'residensi', 'condo', 'condominium',
  'apartment', 'apartments', 'suites', 'phase', 'block',
])

/**
 * Compass words, English and Malay (quick-kayinleong-098).
 *
 * Like PLACE_TYPE_TOKENS, these are excluded from the SINGLE-TOKEN fallback tier only. On its
 * own a compass word is not discriminating, and the stored location prose is full of region
 * tags ("KL North", "KL South"). Measured on the live corpus: with "north" as a free token,
 * "North Kiara" matched "Bukit Rahman Putra, Sungai Buloh, KL North (Mont Kiara/Dutamas
 * region)", because "north" came from "KL North" and "kiara" from "Mont Kiara". That was the
 * UAT F5 failure, and St. Regis (KL Sentral) passed the same gate. A preference that carries a
 * compass word must now match as an exact phrase, so "North Kiara" still finds "Miranda Hill
 * @ north kiara" and "Segambut / North Kiara".
 */
const COMPASS_TOKENS = foldedSet([
  'north', 'south', 'east', 'west', 'utara', 'selatan', 'timur', 'barat',
])

/**
 * Case-, punctuation- and diacritic-insensitive normalization.
 *
 * `\p{L}\p{N}` (not `[a-z0-9]`) so CJK location names survive normalization instead of
 * being silently erased into an empty needle — an empty needle would disable the gate and
 * reinstate the exact "returns everything" defect for the zh locale.
 */
function normalizeLocationText(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '') // strip combining diacritics
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
    .split(' ')
    .map(foldPlural)
    .join(' ')
}

/**
 * A `locationText` clause that describes what a project is NEAR, not where it IS.
 *
 * THIS IS THE FALSE-POSITIVE GUARD. `locationText` is prose that name-drops surrounding
 * landmarks, so a naive substring match is badly wrong: filtering for "KLCC" would match
 * "Bangsar Hill Park", whose locationText reads
 *   "Lorong Maarof, Bangsar, 400m to Bangsar LRT Station & 450m to Bangsar Village
 *    Shopping Mall, near KLCC and Bangsar CBD"
 * 27 of 83 active projects mention KLCC; only some of them are in KLCC.
 *
 * Any clause matching this pattern — a proximity phrase or a distance/time measure — is
 * DROPPED before matching, so only the clauses that assert the project's own address
 * remain. In the example above that leaves "Lorong Maarof, Bangsar": still a Bangsar hit,
 * no longer a KLCC hit.
 */
const PROXIMITY_CLAUSE =
  /\b(?:near|nearby|close\s+to|next\s+to|beside|opposite|adjacent|adjoining|facing|overlooking|walking\s+distance|walk\s+to|steps?\s+to|access\s+to|direct\s+link|link\s+bridge|linked\s+to|connected\s+to|integrated\s+with|surrounded\s+by|minutes?\s+to|mins?\s+to|stops?\s+from|views?)\b|\d+[\s-]*(?:m|km|mins?|minutes?|stops?)\b/i

/**
 * A comma clause that asserts an address or an area, and so ENDS a proximity run
 * (quick-kayinleong-098).
 *
 * It either opens with a street or place-type word ("Jalan Yap Kwan Seng", "Off Jalan Klang
 * Lama", "Bukit Jalil") or names an area outright ("KLCC district", "KLCC/Bukit Bintang area").
 * A bare name that follows a "near …" phrase ("KLCC", "Mid Valley", "Petaling Jaya") does
 * neither, so it is read as the next item in the landmark list.
 */
const ADDRESS_CLAUSE =
  /^\s*\(?\s*(?:jalan|jln|lorong|persiaran|lebuh|lingkaran|off|taman|bukit|kampung|kg|sungai|batu|seksyen|section|desa|sri|seri|bandar|pusat|tanjung|lembah|mont|no\.?\s*\d)\b|\b(?:area|district|region)\b/i

/** A clause made only of city/state qualifiers and compass words — "KL North", "Centre of KL". */
function isRegionOnlyClause(clause: string): boolean {
  const tokens = normalizeLocationText(clause).split(' ').filter((t) => t.length > 0)
  return tokens.length > 0 && tokens.every((t) => LOCATION_QUALIFIER_TOKENS.has(t) || COMPASS_TOKENS.has(t))
}

/**
 * Build the space-padded haystack a location needle is tested against.
 *
 * Haystack is `name` + the sheet's `area` (quick-kayinleong-104, see `sheetAreaText`) + the
 * clauses of `locationText` that say where the project IS:
 *   - `name` is included whole because D2 project names commonly carry the area
 *     ("Pinnacle Bangsar Residence", "Aria Luxury Residence @ KLCC"). This also rescues
 *     projects whose only in-clause area mention sits inside a "near X" phrase.
 *   - `description` is deliberately EXCLUDED. It is a ~2,500-char marketing write-up
 *     (~97% of the embedded text) that mentions every landmark within driving distance;
 *     including it would make the gate a no-op.
 *
 * A PROXIMITY RUN SPANS COMMAS (quick-kayinleong-098). The text is split into sentences on
 * `; . | – —` and each sentence into comma clauses. A proximity clause drops itself AND the
 * comma clauses that follow it, until the sentence ends or a clause asserts an address
 * (ADDRESS_CLAUSE). Until 098 each comma clause was judged alone, so
 *   "Jalan Tiara Titiwangsa, KL East; near Taman Tasik Titiwangsa, KLCC"
 * dropped "near Taman Tasik Titiwangsa" and kept "KLCC" as if it were the address. A KLCC
 * search then returned a Titiwangsa project (UAT F9). Measured over the 83 active projects,
 * the run drops only landmark lists. The changed searches are KLCC (d'Brightton leaves),
 * Mid Valley (Lunar Seputeh and Parkside leave), Petaling Jaya (Enlace leaves) and KL Sentral
 * (Lunar Seputeh leaves). Region-only clauses ("KL North", "Centre of KL") are kept but do
 * not end the run, so "near Bangsar, KL City Centre, Petaling Jaya" still drops "Petaling
 * Jaya".
 *
 * If every clause is dropped we fall back to the full text — a false positive is preferable
 * to dropping the project entirely.
 */
function locationHaystack(doc: ProjectDoc): string {
  const { all, address } = splitAddressClauses(doc.locationText ?? '', PROXIMITY_CLAUSE)
  const areaText = (address.length > 0 ? address : all).join(' , ')
  return ` ${normalizeLocationText(`${doc.name ?? ''} , ${sheetAreaText(doc, PROXIMITY_CLAUSE)} , ${areaText}`)} `
}

/**
 * The address clauses of the client sheet's Area cell (quick-kayinleong-104).
 *
 * `area` is where the client says the project IS ("Damansara Heights"), so it joins the
 * haystack beside `name` and `locationText`. DC Residensi is the reason: its stored
 * location reads "Pusat Bandar Damansara, Jalan Damanlela, …" and never names the area the
 * sheet gives. The proximity-run rule still applies, because a few Area cells name a
 * landmark too ("Happy Garden (Taman Gembira), near Kuchai Lama, Kuala Lumpur"): a Kuchai
 * Lama search must not pick that project up as being in Kuchai Lama.
 */
function sheetAreaText(doc: Pick<ProjectDoc, 'area'>, runStart: RegExp): string {
  if (typeof doc.area !== 'string' || doc.area.trim() === '') return ''
  return splitAddressClauses(doc.area, runStart).address.join(' , ')
}

/**
 * Split `locationText` into its clauses, and the clauses that assert an address
 * (the proximity-run rule documented on `locationHaystack`). `runStart` is the pattern
 * that opens a proximity run.
 */
function splitAddressClauses(raw: string, runStart: RegExp): { all: string[]; address: string[] } {
  const all: string[] = []
  const address: string[] = []
  // Sentence separators. ASCII hyphen is NOT one (it appears inside names and in "3-min");
  // en/em dashes are.
  for (const sentence of raw.split(/[;.|–—]/)) {
    let inProximityRun = false
    for (const clause of sentence.split(',')) {
      if (clause.trim().length === 0) continue
      all.push(clause)
      if (runStart.test(clause)) {
        inProximityRun = true
        continue
      }
      if (inProximityRun) {
        if (isRegionOnlyClause(clause)) {
          address.push(clause)
          continue
        }
        if (!ADDRESS_CLAUSE.test(clause)) continue
        inProximityRun = false
      }
      address.push(clause)
    }
  }
  return { all, address }
}

/**
 * Whole-word containment test against a space-padded haystack.
 *
 * CJK is not space-separated, so a space-padded probe can never match there. For a
 * non-ASCII needle we fall back to a plain substring test.
 */
function containsNeedle(paddedHaystack: string, needle: string): boolean {
  return /^[ -~]+$/.test(needle)
    ? paddedHaystack.includes(` ${needle} `)
    : paddedHaystack.includes(needle)
}

/** One comma-separated segment of a location preference, compiled into match needles. */
export interface LocationNeedleGroup {
  /** The segment's meaningful tokens joined — matched as a contiguous whole-word phrase. */
  phrase: string
  /** The same tokens minus generic place types — ALL must be present to match. */
  tokens: string[]
}

/**
 * Derive match needles from a free-text location preference.
 *
 * THE MATCHING RULE (deliberate, and deliberately NOT a geographic taxonomy — no area
 * list and no drive-time data exists anywhere in this codebase, and inventing one was
 * ruled out of scope; the one adjacency is AREA_NEIGHBOURS below, quick-kayinleong-106):
 *
 *   1. Split on comma / slash / semicolon / "or". Malaysian addresses run
 *      most-specific-first ("Cheras, Kuala Lumpur"), so each segment becomes its own
 *      group and ANY group matching is a match.
 *   2. Strip LOCATION_QUALIFIER_TOKENS from each segment. A segment that is nothing but
 *      qualifiers ("KL", "city centre") yields no needle and is dropped — matching on
 *      those is indistinguishable from not filtering.
 *   3. PHRASE tier: the segment's surviving tokens joined, matched as a contiguous
 *      whole-word phrase. This keeps "Bukit Jalil" from matching "Bukit Bintang".
 *   4. TOKEN tier (fallback, order-independent): requires **ALL** of the segment's tokens
 *      to be present, in any position. This absorbs word-order and filler variance
 *      without conflating distinct areas. Two guards, both learned from the real corpus:
 *        - ALL, not ANY. With ANY, "Petaling Jaya" matched "Aster Hill Sri Petaling" and
 *          "Luminar Residence Subang [Jaya]" — different areas that merely share a word.
 *        - The tier is DISABLED entirely when the segment leans on a generic place-type
 *          prefix (PLACE_TYPE_TOKENS), a compass word (COMPASS_TOKENS, quick-098) or 1–2
 *          char ASCII noise, because the remainder is not discriminating on its own: "Sri
 *          Petaling" would reduce to "petaling" and match Petaling Jaya, and "North Kiara"
 *          would match "KL North (Mont Kiara …)". Such a segment must match its exact phrase.
 *
 * Returns `null` when nothing discriminating survives — the caller then SKIPS the gate
 * rather than filtering to zero.
 *
 * KNOWN LIMITATION: there is no alias table. "KLCC" works only because the corpus
 * literally contains "KLCC", and a CJK-script area name will not match a romanized
 * `locationText`. An alias/taxonomy pass is explicitly out of scope for this claim.
 */
export function locationNeedles(pref: string): LocationNeedleGroup[] | null {
  const groups: LocationNeedleGroup[] = []

  for (const rawSegment of pref.split(/[,/;|]|\bor\b/i)) {
    const segment = normalizeLocationText(rawSegment)
    if (segment.length === 0) continue

    // REGION tier (quick-kayinleong-085 / D4). A segment that IS a region name carries no
    // discriminating information — see REGION_ALIASES. Dropped exactly like an
    // all-qualifier segment, so a pref made only of regions yields no groups and this
    // function returns null (gate skipped).
    if (REGION_ALIASES.has(segment)) continue

    const meaningful = segment
      .split(' ')
      .filter((t) => t.length > 0 && !LOCATION_QUALIFIER_TOKENS.has(t))
    if (meaningful.length === 0) continue

    // Also drop a segment that REDUCES to a region once qualifier tokens are removed, so
    // "in the Klang Valley area" behaves the same as bare "Klang Valley". Checked after
    // the raw check above because the two catch different phrasings: "greater kl" only
    // matches raw (its "kl" is a qualifier), "in the klang valley area" only matches here.
    if (REGION_ALIASES.has(meaningful.join(' '))) continue

    const tokens = meaningful.filter(
      (t) =>
        !PLACE_TYPE_TOKENS.has(t) &&
        !COMPASS_TOKENS.has(t) &&
        // Drop 1–2 char ASCII fragments (noise); keep short CJK, where 2 chars is a word.
        !(t.length < 3 && /^[ -~]+$/.test(t)),
    )

    groups.push({
      phrase: meaningful.join(' '),
      // Token tier is only trustworthy when nothing was stripped — see rule 4 above.
      tokens: tokens.length === meaningful.length ? tokens : [],
    })
  }

  return groups.length > 0 ? groups : null
}

/**
 * Areas the client treats as "around" another area (quick-kayinleong-106). THE ONE EXCEPTION
 * to "no adjacency data": the user confirmed that a Damansara Heights search should also list
 * the Bangsar projects as other projects around it. Directed (a Bangsar search is unchanged),
 * explicit and user-confirmed; there is still no distance data, so nothing here may be phrased
 * as "close to" or "next to". Add an area only when the user names it.
 */
const AREA_NEIGHBOURS: ReadonlyArray<{ area: string; around: readonly string[] }> = [
  { area: 'Damansara Heights', around: ['Bangsar'] },
]

/**
 * The needles of every area listed as around one of `needles`' areas, or null when none is.
 * A needle group counts only when its phrase IS the listed area (after normalising and the
 * plural fold): "Damansara Heights", "damansara height" and "Damansara Heights, KL" do;
 * "Pavilion Damansara Heights" and "Bukit Damansara" do not. A project these needles let in is
 * still classified against the ORIGINAL needles, so it can only ever be `nearby`.
 */
export function neighbourNeedles(needles: LocationNeedleGroup[]): LocationNeedleGroup[] | null {
  const out: LocationNeedleGroup[] = []
  const seen = new Set<string>()
  for (const { area, around } of AREA_NEIGHBOURS) {
    const key = locationNeedles(area)?.[0]?.phrase
    if (!key || !needles.some((g) => g.phrase === key)) continue
    for (const n of around) {
      for (const g of locationNeedles(n) ?? []) {
        if (seen.has(g.phrase) || needles.some((x) => x.phrase === g.phrase)) continue
        seen.add(g.phrase)
        out.push(g)
      }
    }
  }
  return out.length > 0 ? out : null
}

/** Does any needle group match this space-padded haystack? */
function haystackMatches(haystack: string, needles: LocationNeedleGroup[]): boolean {
  return needles.some(
    (group) =>
      containsNeedle(haystack, group.phrase) ||
      (group.tokens.length > 0 && group.tokens.every((t) => containsNeedle(haystack, t))),
  )
}

/** Does this project sit IN the requested location (not merely near it)? */
export function projectMatchesLocation(doc: ProjectDoc, needles: LocationNeedleGroup[]): boolean {
  return haystackMatches(locationHaystack(doc), needles)
}

/**
 * Where a project that passed the location gate sits relative to the requested area
 * (quick-kayinleong-103).
 *
 *   - `in_area`: the area is in the project's name or in its own address.
 *   - `nearby`:  the area appears only further along the location text, after the
 *                project's own area. The project is in another area that borders it.
 *                Or (quick-kayinleong-106) the project's area is listed as around the
 *                requested one in AREA_NEIGHBOURS (Bangsar for Damansara Heights).
 */
export type LocationMatch = 'in_area' | 'nearby'

/**
 * Opens a proximity run for `ownAddressText`: the gate's PROXIMITY_CLAUSE plus "between".
 * "between X & Y" is not in PROXIMITY_CLAUSE because the gate deliberately keeps those
 * projects (see `projectLocationMatch`).
 */
const OWN_ADDRESS_RUN_START = new RegExp(`${PROXIMITY_CLAUSE.source}|\\bbetween\\b`, 'i')

/** A slash list that names one district ("KLCC/Bukit Bintang area"), not alternatives. */
const DISTRICT_SUFFIX = /\b(?:area|district|region)\s*$/i

/**
 * The project's own address (quick-kayinleong-103): the address clauses of
 * `locationText`, as the location gate reads them, with "between …" also opening a
 * proximity run.
 *
 * In a slash list only the first name counts. "Mont Kiara / Damansara Heights" puts the
 * project in Mont Kiara. The exception is a list that names one district, ending in
 * area / district / region: "KLCC/Bukit Bintang area" is in both.
 */
function ownAddressText(locationText: string): string {
  const { address } = splitAddressClauses(locationText, OWN_ADDRESS_RUN_START)
  return address
    .map((clause) => (DISTRICT_SUFFIX.test(clause.trim()) ? clause : (clause.split('/')[0] ?? '')))
    .join(' , ')
}

/**
 * Is this location match in the requested area, or only around it? (quick-kayinleong-103)
 *
 * The location gate (`projectMatchesLocation`) admits a project when the area appears
 * anywhere in its address clauses. A Damansara Heights search therefore also returned:
 *   - "One Eleven Menerung @ Bangsar": "Bangsar, between BSC & Pavilion Damansara Heights, …"
 *   - "Majestic @ Kiara Reserve": "Mont Kiara / Damansara Heights, KL North (…)"
 * The table then showed them as Damansara Heights projects. The user asked for them to be
 * kept, but presented as other projects around the area.
 *
 * This classifies a project that ALREADY passed the gate. It never removes one. It is
 * `in_area` when a needle matches the project name or `ownAddressText`, otherwise `nearby`.
 *
 * Grounding: "around" rests on the project's own location text naming the area. There is
 * still no distance data, so callers must not turn this into a distance or a "next to" claim.
 */
export function projectLocationMatch(doc: ProjectDoc, needles: LocationNeedleGroup[]): LocationMatch {
  // The sheet's Area counts as the project's own address (quick-kayinleong-104), read with
  // the same rule as `locationText`: "between …" opens a proximity run, and in a slash list
  // only the first name counts.
  const area = typeof doc.area === 'string' ? ownAddressText(doc.area) : ''
  const own = ` ${normalizeLocationText(`${doc.name ?? ''} , ${area} , ${ownAddressText(doc.locationText ?? '')}`)} `
  return haystackMatches(own, needles) ? 'in_area' : 'nearby'
}

// ─── Price bounds (quick-kayinleong-050) ─────────────────────────────────────

/**
 * Hard price-bound test against the project's real `priceValue` field (RM).
 * Both bounds are INCLUSIVE — a project priced at exactly `priceMax` is within budget.
 *
 * UNPRICED PROJECTS (`priceValue <= 0`) PASS the bound test (quick-kayinleong-085 / D2).
 * 32 of 82 active projects carry priceValue 0, which means UNKNOWN, not free — and
 * "unknown" is not the same as "out of range".
 *
 * This reverses the earlier call. Until 085 this function returned false for them
 * whenever a bound was stated, and the comment here said "the remedy is to backfill
 * priceValue, not to loosen the gate". THE USER WAS SHOWN THAT TRADEOFF AND CHOSE TO
 * LOOSEN IT: excluding an unpriced project turns a DATA GAP into an invisible project,
 * and for the driving query ("1mil within Klang Valley") that silently hid 32 of 82
 * projects — 18 priced survivors versus 50 with unpriced admitted.
 *
 * The choice is only safe because of two HARD INVARIANTS enforced elsewhere. Breaking
 * either one turns this into a false grounding claim:
 *   1. `matchedCriteria.priceMax` is set PER PROJECT in `searchProjects` below — the
 *      requested bound only when this project's own `priceValue` is a real positive
 *      number, null otherwise. An unpriced survivor must never report a verified budget
 *      match.
 *   2. The price cell renders EMPTY for these rows (`formatPrice` in
 *      app/[lang]/chat/match-table.tsx returns null for `priceValue <= 0`), and
 *      `priceBand` is never used as a price fallback anywhere. `priceBand` is derived via
 *      `priceBandFor(priceValue)` at import and `priceBandFor(0) === 'under_500k'`, so it
 *      labels every unpriced project as the cheapest band. That is why `priceBand` is
 *      excluded from `FinderRow` entirely — a client that never receives it cannot render
 *      an unpriced project as cheap.
 *
 * Known prices are still compared exactly, and both bounds remain INCLUSIVE — a project
 * priced at exactly `priceMax` is within budget.
 *
 * THE TWO BOUNDS READ DIFFERENT PRICES (quick-kayinleong-104). `priceValue` is the project's
 * "from" price: its cheapest available layout. The ceiling (`priceMax`) is checked against
 * it, because a project whose cheapest layout is over budget has nothing in budget. The
 * floor (`priceMin`) is checked against `projectTopPrice`, the most a layout costs. Until 104
 * the floor also read the from price, so a RM1.5M-2.5M search dropped every project with one
 * small layout under RM1.5M, however many larger ones were in range (Pavilion Damansara
 * Heights, from RM861,120). A project whose from price is under the floor is therefore an
 * expected survivor.
 *
 * Exported so `tests/finder-corpus-gates.test.ts` can run it directly over the real
 * 82-project corpus.
 */
export function projectMatchesPrice(doc: ProjectDoc, priceMin: number | null, priceMax: number | null): boolean {
  if (priceMin === null && priceMax === null) return true
  // quick-kayinleong-106: a project with no from price is read from its other price fields
  // (priced layouts, then psf rate × size) before it counts as unknown. See projectPriceRange.
  const range = projectPriceRange(doc)
  // Unknown price — admitted, not asserted. See invariants 1 and 2 above.
  if (range === null) return true
  if (priceMax !== null && range.from > priceMax) return false
  if (priceMin !== null && range.top < priceMin) return false
  return true
}

/**
 * The price range the budget gate reads (quick-kayinleong-106).
 *
 * The user's rule: "sometimes the price also comes from other fields as well, so also check
 * other fields when querying". In order:
 *   1. `stated`: the from price (`priceValue`), topped by `projectTopPrice`. Exactly the
 *      pre-106 rule, so no priced project's result changes.
 *   2. `layouts`: no from price, but available layouts carry prices (nett or gross).
 *   3. `psf_estimate`: no total anywhere, but a psf rate and a size range are on record.
 *      From ≈ the lowest rate × the smallest size, top ≈ the highest rate × the largest size.
 *      The Lantern Bangsar: RM1,400 psf × 561-1,092 sqft ≈ RM785k-1.53M. A rate under RM100
 *      psf is not a sale rate (maintenance fees are quoted psf too), so it never counts.
 *
 * An estimate only decides whether the project is admitted. It is never shown as a price
 * and never claims a verified budget match: `matchedCriteria.priceMax` still needs a real
 * `priceValue` (invariant 1 above), and the Finder prompt forbids multiplying a rate by a
 * size in a reply. `null` when no price of any kind is on record.
 */
export interface ProjectPriceRange {
  from: number
  top: number
  source: 'stated' | 'layouts' | 'psf_estimate'
}

const MIN_SALE_PSF = 100

export function projectPriceRange(
  doc: Pick<ProjectDoc, 'priceValue' | 'unitTypes' | 'pricePsfMin' | 'pricePsfMax' | 'sizeMinSqft' | 'sizeMaxSqft'>,
): ProjectPriceRange | null {
  const stated = positiveOrNull(doc.priceValue)
  if (stated !== null) return { from: stated, top: projectTopPrice(doc) ?? stated, source: 'stated' }

  const units = Array.isArray(doc.unitTypes) ? doc.unitTypes : []
  let from: number | null = null
  for (const u of units) {
    if (u === null || typeof u !== 'object' || u.soldOut === true) continue
    const v = positiveOrNull(u.priceMinRM) ?? positiveOrNull(u.grossMinRM)
    if (v !== null && (from === null || v < from)) from = v
  }
  const top = projectTopPrice(doc)
  if (from !== null && top !== null) return { from, top: Math.max(top, from), source: 'layouts' }

  const rate = (v: unknown) => {
    const n = positiveOrNull(v)
    return n !== null && n >= MIN_SALE_PSF ? n : null
  }
  const psfLo = rate(doc.pricePsfMin) ?? rate(doc.pricePsfMax)
  const psfHi = rate(doc.pricePsfMax) ?? psfLo
  const sizeLo = positiveOrNull(doc.sizeMinSqft) ?? positiveOrNull(doc.sizeMaxSqft)
  const sizeHi = positiveOrNull(doc.sizeMaxSqft) ?? sizeLo
  if (psfLo === null || psfHi === null || sizeLo === null || sizeHi === null) return null
  const lo = Math.round(Math.min(psfLo, psfHi) * Math.min(sizeLo, sizeHi))
  const hi = Math.round(Math.max(psfLo, psfHi) * Math.max(sizeLo, sizeHi))
  return { from: lo, top: hi, source: 'psf_estimate' }
}

function positiveOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null
}

/**
 * The most a project's available layouts cost, for the budget floor (quick-kayinleong-104).
 *
 * Per available layout, the GROSS price when the client sheet states one (the user's call:
 * "use gross price"; gross is the list price, nett is after rebates), otherwise its nett /
 * stated price. The result is the highest of those and the from price. Sold-out layouts
 * never count. A psf rate is never in these fields, so nothing here multiplies a rate by a
 * size. (The psf estimate for a project with no total at all lives in `projectPriceRange`,
 * quick-kayinleong-106, and never feeds this function.)
 *
 * With no priced layout it falls back to the from price, which is the pre-104 rule.
 * Treating "no layout prices" as "top unknown, admit" was measured on the live corpus and
 * rejected: only 16 of 82 active projects carry layout prices, so an "above RM3M" search
 * would have admitted 74 of 82 projects instead of 33.
 *
 * `null` when nothing is priced at all.
 */
export function projectTopPrice(doc: Pick<ProjectDoc, 'priceValue' | 'unitTypes'>): number | null {
  let top = positiveOrNull(doc.priceValue)
  const units = Array.isArray(doc.unitTypes) ? doc.unitTypes : []
  for (const u of units) {
    if (u === null || typeof u !== 'object' || u.soldOut === true) continue
    const v =
      positiveOrNull(u.grossMaxRM) ??
      positiveOrNull(u.grossMinRM) ??
      positiveOrNull(u.priceMaxRM) ??
      positiveOrNull(u.priceMinRM)
    if (v !== null && (top === null || v > top)) top = v
  }
  return top
}

// ─── Property type (quick-kayinleong-098) ────────────────────────────────────

/**
 * Project names that mark a non-residential development.
 *
 * NAME ONLY, deliberately. The descriptions are useless for this: residential towers
 * routinely mention their "commercial title", "retail podium" or "office tower next door",
 * so a description match would tag Dawn KLCC, Parkside and most of KLCC as commercial.
 * Measured on the live corpus, this pattern matches exactly the four non-residential
 * projects: Aspire office @ KL ecocity, The Stride Office @ BBCC, E&O – City of Elmina
 * (Laman Embun Commercial) and The MET, Corporate Tower.
 */
const COMMERCIAL_NAME = /\b(?:offices?|commercial|corporate\s+towers?|retail|shop\s?lots?|shop-?offices?)\b/i

/**
 * The property type the gate uses: the stored `propertyType` when it is set, otherwise the
 * name heuristic, otherwise residential.
 *
 * The fallback matters because `createProject` and the Skool importer do not set the field.
 * A newly imported "X Office Tower" is still kept out of a home buyer's shortlist before an
 * admin tags it.
 *
 * Exported so the data patch script and tests share the exact rule the gate applies.
 */
export function propertyTypeOf(doc: Pick<ProjectDoc, 'name' | 'propertyType'>): 'residential' | 'commercial' {
  if (doc.propertyType === 'residential' || doc.propertyType === 'commercial') return doc.propertyType
  return COMMERCIAL_NAME.test(doc.name ?? '') ? 'commercial' : 'residential'
}

// ─── Affordability helper ────────────────────────────────────────────────────

/**
 * Derive a price ceiling from monthly income (FIND-10).
 *
 * ceiling = monthlyIncome × 12 × DSR_MULTIPLE
 * Returns Infinity when monthlyIncome is null (no ceiling applied).
 */
export function affordabilityCeiling(monthlyIncome: number | null): number {
  if (monthlyIncome === null) return Infinity
  return monthlyIncome * 12 * DSR_MULTIPLE
}

// ─── Segment weighting ────────────────────────────────────────────────────────

/**
 * Reorder Stage-B ranked candidates based on buyer segment (FIND-09).
 *
 * RELEVANCE TIER IS THE PRIMARY KEY (quick-kayinleong-050). Segment intent orders projects
 * WITHIN a tier and can no longer promote a semantically irrelevant project above a
 * relevant one.
 *
 * This function used to be a FULL re-sort with the vector score demoted to tertiary:
 *   - investment sorted by vpStatus then priceValue DESC — which is what floated a
 *     RM6.4M Ampang unit to top-1 for a "2-bedroom, budget 800k" query;
 *   - own_stay sorted by bedrooms then by `locationText.length` — the character count of
 *     the location string, a "location richness" proxy with no relationship to WHERE the
 *     project is. That key is removed.
 * Because `priceValue` and `bedrooms` are near-unique across the corpus, the tertiary
 * vector score was effectively never reached, so the semantic signal was dead for any
 * segmented query.
 *
 * investment: within a tier, prefer vpStatus:true (VP completed = yield-ready), then
 *             higher priceValue (premium units → higher yield potential).
 * own_stay:   within a tier, prefer a higher bedroom count (family-size proxy).
 * unknown:    return Stage-B order unchanged.
 *
 * Must still produce a different top-1/top-3 for 'investment' vs 'own_stay' given the same
 * eligible set (Pitfall 4 — segment-blind ranking).
 */
function applySegmentWeights(
  ranked: Array<{ doc: ProjectDoc; score: number; id: string }>,
  segment: ParsedCriteria['segment'],
): Array<{ doc: ProjectDoc; score: number; id: string }> {
  // 'unknown': Stage-B vector score order unchanged
  if (segment === 'unknown') return ranked

  return [...ranked].sort((a, b) => {
    // PRIMARY: relevance tier. Segment intent never crosses a tier boundary.
    const tierDelta = relevanceTier(b.score) - relevanceTier(a.score)
    if (tierDelta !== 0) return tierDelta

    if (segment === 'investment') {
      if (a.doc.vpStatus !== b.doc.vpStatus) {
        return a.doc.vpStatus ? -1 : 1
      }
      if (a.doc.priceValue !== b.doc.priceValue) {
        return b.doc.priceValue - a.doc.priceValue
      }
    } else {
      // own_stay — bedrooms only. `bedrooms` is 0 ("unknown") on 29 of 83 projects, so
      // this is a soft preference inside a tier, never a filter.
      if (a.doc.bedrooms !== b.doc.bedrooms) {
        return b.doc.bedrooms - a.doc.bedrooms
      }
    }

    // Final tiebreak: raw vector score.
    return b.score - a.score
  })
}

/**
 * A project's Skool heat: its 🔥 count (quick-kayinleong-112). `ProjectDoc.heat` when it is a
 * finite number >= 0 (floored to an integer), else 0, so an absent, NaN, negative, infinite
 * or non-numeric value never ranks a project up or throws.
 */
export function heatOf(doc: { heat?: unknown }): number {
  const heat = doc.heat
  return typeof heat === 'number' && Number.isFinite(heat) && heat >= 0 ? Math.floor(heat) : 0
}

/** Bucket a dot-product score into a coarse relevance tier (higher = more relevant). */
function relevanceTier(score: number): number {
  return Math.floor(score / RELEVANCE_TIER_WIDTH)
}

// ─── Dot-product scoring ──────────────────────────────────────────────────────

/**
 * Score a single document embedding against the query vector using dot product.
 * Both vectors are assumed to be normalized unit vectors (Gemini guarantees this).
 * DOT_PRODUCT on unit vectors == cosine similarity.
 */
function dotProduct(a: number[], b: number[]): number {
  let sum = 0
  const len = Math.min(a.length, b.length)
  for (let i = 0; i < len; i++) {
    sum += a[i] * b[i]
  }
  return sum
}

/**
 * Read a stored project embedding as a plain `number[]` (quick-kayinleong-089).
 *
 * `ProjectDoc.embedding` is DECLARED `number[]`, and this collection is scored with
 * in-memory dot products — it never uses `findNearest`, so a plain array is the correct
 * storage shape here. That is the opposite of `kbChunks`, which MUST be the Firestore
 * VECTOR type because a vector index does not cover plain arrays.
 *
 * THE INCIDENT THIS EXISTS TO PREVENT: `scripts/reembed-projects.ts` wrote these with
 * `FieldValue.vector()` after a bulk price correction, applying the kbChunks rule to the
 * wrong collection. The field then read back as a `VectorValue`, whose `.length` is
 * `undefined`. The scoring line was `doc.embedding.length > 0 ? dotProduct(…) : 0`, so
 * `undefined > 0` was false, EVERY project scored 0, every score fell under
 * `MIN_RELEVANCE`, and the Finder answered "NO MATCH FOUND" for every query — including
 * ones with 67 valid candidates past the gates. Nothing threw. Nothing logged.
 *
 * So this accepts either shape, and returns `[]` only when there is genuinely no vector.
 * A caller that gets `[]` should treat it as missing data, not as a zero score.
 */
export function readEmbedding(raw: unknown): number[] {
  if (Array.isArray(raw)) return raw as number[]
  // Firestore VectorValue — duck-typed rather than imported, so this file stays free of a
  // firebase-admin value import (core/shell rule; it only imports types today).
  if (raw && typeof (raw as { toArray?: unknown }).toArray === 'function') {
    const arr = (raw as { toArray: () => number[] }).toArray()
    return Array.isArray(arr) ? arr : []
  }
  return []
}

// ─── Main search function ────────────────────────────────────────────────────

/**
 * Two-stage project search (FIND-01/03/06/09/10).
 *
 * STAGE A: deterministic Firestore filter (never skipped).
 * STAGE B: in-memory dot-product re-rank within eligible+affordable set.
 *
 * @param criteria ParsedCriteria from the Finder agent's criteria parser.
 * @returns        SearchResult — found:true with matches, or found:false with a reason signal.
 */
export async function searchProjects(criteria: ParsedCriteria): Promise<SearchResult> {
  // ── STAGE A: Deterministic eligibility/availability gate (NEVER skipped) ────
  //
  // Start unconditionally with status:'active' — the most critical gate.
  // All sold_out and hidden projects are unreachable from this point.
  // (T-03-04: deterministic filter runs BEFORE any vector work — T-03-05: code gate,
  //  not prompt-controlled.)
  let q = projectsRef().where('status', '==', 'active')

  // Eligibility: foreign buyer → only foreignEligible:true projects
  if (criteria.nationality === 'foreign') {
    q = q.where('foreignEligible', '==', true)
  }

  // Eligibility: non-bumiputera buyer → exclude bumi-reserved projects
  if (criteria.bumiputera === false) {
    q = q.where('bumiQuota', '==', false)
  }

  // priceBand equality pre-filter (optional, findNearest-safe):
  // If a maximum price is specified AND it maps to a specific band, we could add
  // where('priceBand','==',band) — BUT this would only filter to ONE band.
  // We skip the priceBand Firestore filter here and handle range in-memory via
  // affordabilityCeiling (Pitfall 6: findNearest pre-filters are equality-only,
  // and range filters on priceBand would miss adjacent bands).

  const eligibleSnap = await q.get()

  if (eligibleSnap.empty) {
    const eligibilityFiltered = criteria.nationality === 'foreign' || criteria.bumiputera === false
    return { found: false, reason: 'no_match', gate: eligibilityFiltered ? 'eligibility' : 'inventory' }
  }

  // Collect eligible docs with their IDs
  const eligibleDocs = eligibleSnap.docs.map((d) => ({
    id: d.id,
    doc: d.data() as ProjectDoc,
  }))

  // quick-kayinleong-113: the requested bedroom count (when it is a positive integer) and a
  // per-search memo of each project's bedroom fit.
  const bed = bedroomContext(criteria)

  // ── RETURNING-CLIENT filter (FIND-06) ────────────────────────────────────
  // Applied in-memory before affordability and vector scoring.
  // Uses createdAt if present (Phase-3 schema adds it); falls back to vpDate.
  let candidates = eligibleDocs
  // quick-kayinleong-110: the pools an alternative is drawn from, captured as the gates run.
  let eligiblePool = eligibleDocs
  if (criteria.since !== undefined) {
    const since = criteria.since
    candidates = eligibleDocs.filter(({ doc }) => {
      // createdAt is a runtime field — check if it exists on the doc
      // We treat the raw Firestore value as unknown and extract Date safely
      const rawDoc = doc as unknown as Record<string, unknown>
      const createdAtRaw = rawDoc['createdAt']
      if (createdAtRaw) {
        if (createdAtRaw instanceof Date) return createdAtRaw > since
        // Firestore Timestamp has a .toDate() method
        if (typeof createdAtRaw === 'object' && createdAtRaw !== null && 'toDate' in createdAtRaw) {
          const asTimestamp = createdAtRaw as { toDate: () => Date }
          return asTimestamp.toDate() > since
        }
      }
      // Fallback: vpDate (present when VP is completed)
      const vpDateRaw = rawDoc['vpDate']
      if (vpDateRaw) {
        if (vpDateRaw instanceof Date) return vpDateRaw > since
        if (typeof vpDateRaw === 'object' && vpDateRaw !== null && 'toDate' in vpDateRaw) {
          const asTimestamp = vpDateRaw as { toDate: () => Date }
          return asTimestamp.toDate() > since
        }
      }
      return false // no date field → exclude from returning-client results
    })
    eligiblePool = candidates
  }

  // ── LOCATION gate (quick-kayinleong-050) ─────────────────────────────────
  // HARD filter: `locationPref` used to be display-only, which is why "a 2-bedroom in
  // Cheras" returned every active project. In-memory because Firestore cannot do
  // substring matching on `locationText`.
  //
  // `needles` is null when the preference carries nothing discriminating (e.g. bare
  // "KL", which 23+ projects share). In that case the gate is SKIPPED rather than
  // filtering to zero — and `locationApplied` stays false so `matchedCriteria` does not
  // claim a location match that never happened.
  const needles = criteria.locationPref !== null ? locationNeedles(criteria.locationPref) : null
  const locationApplied = needles !== null
  if (needles !== null) {
    // Attribute the miss to the location gate only when it actually removed something.
    // An already-empty set (the since filter) is an 'inventory' miss, not "nothing in Cheras".
    const gate: NoMatchGate = candidates.length > 0 ? 'location' : 'inventory'
    // quick-kayinleong-106: an area listed as around the requested one (AREA_NEIGHBOURS)
    // passes too, through the same address-only haystack. It is classified `nearby` below.
    const around = neighbourNeedles(needles)
    candidates = candidates.filter(
      ({ doc }) => projectMatchesLocation(doc, needles) || (around !== null && projectMatchesLocation(doc, around)),
    )
    if (candidates.length === 0) {
      // Honest refusal: D2 has no active inventory in the requested area. The Finder must
      // never present a project from another area AS a match (the quick-050 defect). Since
      // quick-kayinleong-110 the miss carries labelled alternatives in other areas, chosen
      // here, so the model never has to substitute anything itself.
      return withAlternatives({ found: false, reason: 'no_match', gate }, criteria, {
        eligible: eligiblePool,
        areaPool: null,
        needles,
        bed,
      })
    }
  }

  // ── PROPERTY-TYPE gate (quick-kayinleong-098) ────────────────────────────
  // HARD filter: there was no property type, so an office tower came back in a residential
  // own-stay shortlist (UAT N2, Aspire office @ KL ecocity). Its unknown price is admitted by
  // the price gate below, so nothing else could exclude it. Runs after location so that a
  // 'location' miss still means "nothing in that area at all".
  const wantedType = criteria.propertyType ?? 'residential'
  if (wantedType !== 'any') {
    const gate: NoMatchGate = candidates.length > 0 ? 'property_type' : 'inventory'
    candidates = candidates.filter(({ doc }) => propertyTypeOf(doc) === wantedType)
    if (candidates.length === 0) {
      return { found: false, reason: 'no_match', gate }
    }
  }

  // quick-kayinleong-113: the candidates after the location and property-type gates, which the
  // closest-bedrooms alternatives are read from (a project priced over the budget never
  // survives the gates below, but its N-bed layout may be the closest answer).
  const areaPool = candidates

  // quick-kayinleong-113 (D6, D3): in-area projects this request cannot be priced for, and
  // projects whose requested-bedroom layouts are all sold out. Neither is ever a match.
  const noPricePool: NoPriceEntry[] = []
  const soldOutPool: SoldOutEntry[] = []
  const inArea = (doc: ProjectDoc) => needles === null || projectLocationMatch(doc, needles) === 'in_area'

  // ── PRICE gate (quick-kayinleong-050) ────────────────────────────────────
  // HARD filter: priceMin/priceMax were never applied, so "budget 800k" did nothing.
  const priceApplied = criteria.priceMin !== null || criteria.priceMax !== null
  // quick-kayinleong-117 (F4): how many in-area candidates have a price on record at all, before
  // the budget gate. 0 tells the model the area has no priced project, so no budget reveals one.
  let pricedInArea: number | undefined
  if (priceApplied) {
    pricedInArea = candidates.filter(({ doc }) => inArea(doc) && projectPriceRange(doc) !== null).length
    const gate: NoMatchGate = candidates.length > 0 ? 'price' : 'inventory'
    const kept: typeof candidates = []
    for (const entry of candidates) {
      const { id, doc } = entry
      if (projectPriceRange(doc) === null) {
        // quick-kayinleong-106, the user's rule: with a budget, a project that is only AROUND
        // the requested area shows only when some price is on record for it (its own, its
        // layouts' or psf × size).
        if (!inArea(doc)) continue
        // quick-kayinleong-113 / D6 reverses the quick-085 D2 admission HERE ONLY: with a
        // budget (`priceMax`), an in-area project with no price of any kind is not a match.
        // It is suggested in the labelled noPrice group instead, unless it cannot be N-bed
        // (not offered) or its N-bed layouts are sold out (a note, D3). With only a floor
        // (`priceMin`), unknown is still admitted, as before.
        if (criteria.priceMax !== null) {
          const fit = bed.fitFor(id, doc)
          if (fit?.status === 'sold_out') soldOutPool.push({ id, doc, labels: fit.soldOutLabels })
          else if (fit?.status !== 'not_offered') noPricePool.push({ id, doc, reason: 'no_price' })
          continue
        }
        kept.push(entry)
        continue
      }
      if (projectMatchesPrice(doc, criteria.priceMin, criteria.priceMax)) kept.push(entry)
    }
    candidates = kept
    if (candidates.length === 0) {
      // No active project in range. This is a budget miss, NOT a financing refusal —
      // 'ineligible'/'financing' is reserved for the income-derived ceiling below.
      // quick-kayinleong-110: with labelled alternatives (slightly over budget here, or
      // within budget elsewhere) when there are any.
      if (gate !== 'price') return { found: false, reason: 'no_match', gate }
      return withAlternatives({ found: false, reason: 'no_match', gate, pricedInArea }, criteria, {
        eligible: eligiblePool,
        areaPool,
        needles,
        bed,
        noPrice: noPricePool,
        soldOut: soldOutPool,
      })
    }
  }

  // ── BEDROOM gate (quick-kayinleong-113 / D2, D4) ─────────────────────────
  // HARD filter, only when a bedroom count was requested. Every survivor already passed the
  // price gate, so a project priced entirely above the budget (DC Residensi, from RM1.2mil)
  // never gets here. `bedroomPlacement` is the single encoding of the D4 table.
  if (bed.n !== null) {
    const kept: typeof candidates = []
    for (const entry of candidates) {
      const { id, doc } = entry
      const fit = bed.fitFor(id, doc)
      switch (bedroomPlacement(fit, criteria.priceMax)) {
        case 'match':
          kept.push(entry)
          break
        case 'no_bedroom_price':
          if (inArea(doc)) noPricePool.push({ id, doc, reason: 'no_bedroom_price' })
          break
        case 'sold_out':
          if (fit?.status === 'sold_out') soldOutPool.push({ id, doc, labels: fit.soldOutLabels })
          break
        default:
          // 'over' is offered as a closest_bedrooms alternative (read from areaPool);
          // 'excluded' (no such layout, D2) and 'below' (every layout of that count tops out under
          // the budget floor, quick-kayinleong-117 F2) are simply not candidates.
          break
      }
    }
    candidates = kept
    if (candidates.length === 0) {
      return withAlternatives({ found: false, reason: 'no_match', gate: 'bedrooms', ...(pricedInArea !== undefined ? { pricedInArea } : {}) }, criteria, {
        eligible: eligiblePool,
        areaPool,
        needles,
        bed,
        noPrice: noPricePool,
        soldOut: soldOutPool,
      })
    }
  }

  // ── AFFORDABILITY gate (FIND-10 — T-03-06) ──────────────────────────────
  // In-memory because range filters cannot be combined with findNearest (Pitfall 6).
  // Runs AFTER the location/price gates so 'ineligible'/'financing' still means income
  // was the eliminator.
  const ceiling = affordabilityCeiling(criteria.monthlyIncome)
  const affordableDocs = criteria.monthlyIncome !== null
    ? candidates.filter(({ doc }) => doc.priceValue <= ceiling)
    : candidates

  if (affordableDocs.length === 0) {
    if (criteria.monthlyIncome !== null) {
      // All eligible projects exceed the affordability ceiling
      return { found: false, reason: 'ineligible', why: 'financing' }
    }
    // No income specified but since-filter or other in-memory filter eliminated all candidates
    return { found: false, reason: 'no_match', gate: 'inventory' }
  }

  // ── STAGE B: Vector re-rank WITHIN the eligible+affordable set ─────────
  //
  // Embed the freeText query with Gemini (inputType:'query').
  // Score each candidate by dot product against its stored embedding.
  // In-memory scoring is viable for ≤ a few hundred projects (A5 in 03-RESEARCH.md)
  // and avoids the findNearest range-filter limitation (Pitfall 6).
  const queryVector = await embedText(criteria.freeText, { inputType: 'query' })

  // readEmbedding, NOT `doc.embedding.length` — see its doc comment. A VectorValue has no
  // `.length`, so the old guard scored every project 0 and the relevance floor below then
  // rejected the entire corpus, silently.
  const scored = affordableDocs.map(({ id, doc }) => {
    const vec = readEmbedding(doc.embedding)
    return { id, doc, score: vec.length > 0 ? dotProduct(queryVector, vec) : 0 }
  })

  // A corpus-wide zero means the embeddings are unreadable, not that nothing is relevant.
  // Distinguishing the two matters: 'no_match' tells the agent to widen the client's
  // criteria, which is advice that cannot help when the real cause is a data-shape bug.
  if (scored.length > 0 && scored.every(({ score }) => score === 0)) {
    throw new Error(
      `searchProjects: all ${scored.length} candidates scored 0 — projects.embedding is unreadable ` +
        `(expected number[] or VectorValue). This is a data-shape fault, not an empty result.`,
    )
  }

  // ── RELEVANCE FLOOR (quick-kayinleong-050) ───────────────────────────────
  // Mirrors the KB retriever's MIN_SIMILARITY gate (src/rag/search.ts). Inventory had
  // no equivalent, so a project scoring 0.05 was returned identically to one at 0.8.
  const relevant = scored.filter(({ score }) => score >= MIN_RELEVANCE)
  if (relevant.length === 0) {
    return { found: false, reason: 'no_match', gate: 'relevance' }
  }

  // Sort by score descending (highest dot product = most similar)
  relevant.sort((a, b) => b.score - a.score)

  // ── SEGMENT WEIGHTING (FIND-09) ──────────────────────────────────────────
  // ── TOP-N CAP (quick-kayinleong-050) ─────────────────────────────────────
  // Uncapped, this returned all 83 active projects ≈ 10,100 tokens, re-sent on every
  // step of the Finder's 5-step loop. See MAX_MATCHES for the sizing.
  //
  // quick-kayinleong-085 SPLIT the cap: this slice is now MAX_ROWS (the client table's
  // ceiling) and MAX_MATCHES bounds only what `toModelOutput` hands the model. Slicing
  // here at MAX_MATCHES was capping the TABLE at 8 rows for a query with 50 real answers.
  const segmentOrdered = applySegmentWeights(relevant, criteria.segment)

  // ── SKOOL HEAT FIRST (quick-kayinleong-112) ─────────────────────────────
  // More 🔥 in the Skool title = a higher marketing priority, so it ranks ahead of the
  // relevance/segment order. `Array.prototype.sort` is stable, so equal heat keeps the order
  // above. This runs AFTER every gate, so heat only reorders what already passed them.
  const weighted = [...segmentOrdered].sort((a, b) => heatOf(b.doc) - heatOf(a.doc))

  // ── IN-AREA FIRST (quick-kayinleong-103) ────────────────────────────────
  // A project that only sits around the requested area ranks after every project in it,
  // whatever its score or heat, so the in-area projects lead the table and the model's top
  // MAX_MATCHES. Stable: each group keeps the order above.
  const locationMatchById = new Map<string, LocationMatch>()
  if (needles !== null) {
    for (const { id, doc } of weighted) locationMatchById.set(id, projectLocationMatch(doc, needles))
  }
  const ordered =
    needles === null
      ? weighted
      : [
          ...weighted.filter(({ id }) => locationMatchById.get(id) === 'in_area'),
          ...weighted.filter(({ id }) => locationMatchById.get(id) === 'nearby'),
        ]
  const reranked = ordered.slice(0, MAX_ROWS)

  // ── Map to ProjectMatch ──────────────────────────────────────────────────
  const matches: ProjectMatch[] = reranked.map(({ id, doc, score }, rank) =>
    toProjectMatch(id, doc, score, criteria, {
      fit: bed.fitFor(id, doc),
      withExcerpt: rank < MAX_MATCHES,
      locationMatch: locationMatchById.get(id),
      // Only when the location gate ran and the project is IN the area. A `nearby`
      // project passed the gate but sits in another area (quick-kayinleong-103), so it
      // must not claim the location match.
      claimsLocation: locationApplied && locationMatchById.get(id) === 'in_area',
      claimsBudget: priceApplied,
    }),
  )

  // quick-kayinleong-113: the extras ride along with the matches. closest_bedrooms only when a
  // budget and a bedroom count were given and every match is merely AROUND the area (I2);
  // noPrice and the sold-out notes from the pools the gates filled. Each key only when
  // non-empty, and the query vector is reused (no second embed call).
  const extras = await buildExtras(
    criteria,
    { eligible: eligiblePool, areaPool, needles, bed, noPrice: noPricePool, soldOut: soldOutPool },
    {
      kind: 'found',
      queryVector,
      takenIds: new Set(matches.map((m) => m.projectId)),
      allNearby: needles !== null && matches.length > 0 && matches.every((m) => m.locationMatch === 'nearby'),
    },
  )
  return {
    found: true,
    matches,
    ...(extras.alternatives.length > 0 ? { alternatives: extras.alternatives } : {}),
    ...(extras.noPrice.length > 0 ? { noPrice: extras.noPrice } : {}),
    ...(extras.soldOut.length > 0 ? { soldOutForBedrooms: extras.soldOut } : {}),
  }
}

// ─── Bedroom placement (quick-kayinleong-113) ───────────────────────────────

/** A project in a pool, with the id searchProjects keys it by. */
interface PoolEntry {
  id: string
  doc: ProjectDoc
}
interface NoPriceEntry extends PoolEntry {
  reason: 'no_price' | 'no_bedroom_price'
}
interface SoldOutEntry extends PoolEntry {
  labels: string[]
}

/** The requested bedroom count(s) and a per-search memo of each project's fit. */
interface BedroomContext {
  /** The smallest accepted count: a positive integer, or null (null, 0, or a non-integer leaves behaviour exactly as before). */
  n: number | null
  /** The largest accepted count; equal to `n` for an exact request, null when `n` is. */
  nMax: number | null
  /** null when no bedroom count was requested. */
  fitFor(id: string, doc: ProjectDoc): BedroomFit | null
}

/**
 * `bedroomsMax` is honoured only when `bedrooms` is a positive integer and `bedrooms <=
 * bedroomsMax <= MAX_REQUEST_BEDROOMS` (integers). Anything else leaves the exact match of
 * quick-kayinleong-113 / D2 (quick-kayinleong-117, F1).
 */
const MAX_REQUEST_BEDROOMS = 10

function bedroomContext(criteria: ParsedCriteria): BedroomContext {
  const n =
    typeof criteria.bedrooms === 'number' && Number.isInteger(criteria.bedrooms) && criteria.bedrooms > 0
      ? criteria.bedrooms
      : null
  const rawMax = criteria.bedroomsMax
  const nMax =
    n !== null &&
    typeof rawMax === 'number' &&
    Number.isInteger(rawMax) &&
    rawMax >= n &&
    rawMax <= MAX_REQUEST_BEDROOMS
      ? rawMax
      : n
  const set: BedroomSet | null = n !== null && nMax !== null ? { min: n, max: nMax } : null
  const budget = { priceMin: criteria.priceMin, priceMax: criteria.priceMax }
  const memo = new Map<string, BedroomFit>()
  return {
    n,
    nMax,
    fitFor(id, doc) {
      if (set === null) return null
      const hit = memo.get(id)
      if (hit) return hit
      // I7: only a real stated or layout price is a project "from" price here. A psf × size
      // estimate is never shown as a price, so it never reaches a bedroom fit.
      const range = projectPriceRange(doc)
      const real = range !== null && range.source !== 'psf_estimate' ? range : null
      const fit = bedroomFit(doc, set, real?.from ?? null, { projectTopRM: real?.top ?? null, budget })
      memo.set(id, fit)
      return fit
    },
  }
}

/**
 * Where a project goes for a requested bedroom count (quick-kayinleong-113, D4). The single
 * encoding of the table; a null fit (no bedroom count requested) is always a 'match'.
 *
 *   not_offered                       -> excluded
 *   sold_out                          -> sold_out (a note, never a row)
 *   below_budget                      -> below (quick-kayinleong-117 F2: every layout of that count
 *                                        tops out under the budget floor; never a match, a closest
 *                                        option or a sold-out note)
 *   available, no budget              -> match
 *   available, price <= budget        -> match (the layout fits; `bedroomFit` already checked the floor)
 *   available, price > budget         -> over (a closest_bedrooms candidate)
 *   available, price not on record    -> no_bedroom_price
 *   unknown                           -> match with no budget, else no_bedroom_price
 */
function bedroomPlacement(
  fit: BedroomFit | null,
  priceMax: number | null,
): 'match' | 'over' | 'no_bedroom_price' | 'sold_out' | 'below' | 'excluded' {
  if (fit === null) return 'match'
  switch (fit.status) {
    case 'not_offered':
      return 'excluded'
    case 'sold_out':
      return 'sold_out'
    case 'below_budget':
      return 'below'
    case 'unknown':
      return priceMax === null ? 'match' : 'no_bedroom_price'
    case 'available':
      if (priceMax === null) return 'match'
      if (fit.priceRM === null) return 'no_bedroom_price'
      return fit.priceRM <= priceMax ? 'match' : 'over'
  }
}

/**
 * One project as a `ProjectMatch` (the quick-050 grounding rules, shared by matches and, since
 * quick-kayinleong-110, alternatives).
 *
 * GROUNDING (quick-kayinleong-050): `matchedCriteria` echoes ONLY criteria genuinely applied
 * to THIS project. It is rendered under "Matched criteria" by buildRationale
 * (src/agents/finder/index.ts), badged in the chat UI and handed to the model verbatim, so an
 * unapplied criterion here is a false grounding claim, e.g. "within budget (max RM800k);
 * location preference: Cheras" on a RM2.5M Bangsar project.
 *   - `priceMax`: only when the price gate counts for this project (`claimsBudget`) AND a price
 *     is actually on record for what was asked (quick-085 / D2 invariant 1): the requested-
 *     bedroom layout's own price when there is one, else the project's stated price. An
 *     over-budget, closest or noPrice entry never claims it (quick-kayinleong-113, I3/I4).
 *   - `locationPref`: only when the project is IN the requested area (`claimsLocation`).
 *   - `bedrooms`: quick-kayinleong-113 / D2, D4: with a requested count N, only when the
 *     project's fit is `available` (an actual N-bed layout, or a stated range or minimum that
 *     covers N). Without one, the old rule: the project's minimum equals the request. With a
 *     requested set ("2 or 3", quick-kayinleong-117 F1) it claims the CHOSEN layout's count.
 */
function toProjectMatch(
  id: string,
  doc: ProjectDoc,
  score: number,
  criteria: ParsedCriteria,
  opts: {
    withExcerpt: boolean
    locationMatch?: LocationMatch
    claimsLocation: boolean
    claimsBudget: boolean
    alternative?: ProjectAlternative
    /** The bedroom fit (quick-kayinleong-113); null/absent when no bedroom count was requested. */
    fit?: BedroomFit | null
    /** A noPrice entry never carries a priced layout (I3). */
    omitBedroomLayout?: boolean
  },
): ProjectMatch {
  const fit = opts.fit ?? null
  const bedroomLayout = fit?.status === 'available' && fit.layout !== null && !opts.omitBedroomLayout ? fit.layout : null
  const bedroomRange = bedroomsText(doc)
  // quick-kayinleong-117 (F2): a layout that starts under the budget floor but reaches it shows its
  // whole range, so the row never looks under budget.
  const straddlesFloor =
    bedroomLayout !== null &&
    criteria.priceMin !== null &&
    bedroomLayout.priceRM < criteria.priceMin &&
    bedroomLayout.priceMaxRM !== null &&
    bedroomLayout.priceMaxRM > bedroomLayout.priceRM
  const pricedFor = bedroomLayout?.priceRM ?? positiveOrNull(doc.priceValue)
  return {
    projectId: id,
    name: doc.name,
    priceBand: doc.priceBand,
    priceValue: doc.priceValue,
    tenure: doc.tenure,
    vpStatus: doc.vpStatus,
    bumiQuota: doc.bumiQuota,
    foreignEligible: doc.foreignEligible,
    bedrooms: doc.bedrooms,
    locationText: doc.locationText,
    // Stored fields, coerced to null for a doc written before the backfill ran
    // (quick-kayinleong-085 / D1).
    sizeMinSqft: typeof doc.sizeMinSqft === 'number' ? doc.sizeMinSqft : null,
    sizeMaxSqft: typeof doc.sizeMaxSqft === 'number' ? doc.sizeMaxSqft : null,
    score,
    // Layouts and details for EVERY returned row (quick-kayinleong-108: the table's Details
    // dropdown needs them for any row); the quickFacts excerpt for the top MAX_MATCHES only
    // (the model's input). Bedrooms only ORDERS the layouts; the budget never filters them.
    ...summaryFields(doc, criteria.bedrooms, opts.withExcerpt),
    // quick-kayinleong-113 / D7: the Beds range, and (D4) the requested-bedroom layout price.
    ...(bedroomRange !== null ? { bedroomsText: bedroomRange } : {}),
    ...(bedroomLayout !== null ? { bedroomLayout } : {}),
    ...(straddlesFloor ? { bedroomPriceMaxRM: bedroomLayout.priceMaxRM as number } : {}),
    // Present only when the location gate ran (quick-kayinleong-103).
    ...(opts.locationMatch ? { locationMatch: opts.locationMatch } : {}),
    ...(opts.alternative ? { alternative: opts.alternative } : {}),
    availability: layoutAvailability(doc.unitTypes),
    matchedCriteria: {
      segment: criteria.segment,
      priceMax: opts.claimsBudget && pricedFor !== null ? criteria.priceMax : null,
      nationality: criteria.nationality,
      bumiputera: criteria.bumiputera,
      locationPref: opts.claimsLocation ? criteria.locationPref : null,
      // quick-kayinleong-117 (F1): the chosen layout's own count; a stated project minimum is its own
      // count; a parsed range claims the request only when it is a single count.
      bedrooms:
        fit !== null
          ? fit.status === 'available'
            ? fit.layout !== null
              ? fit.layout.bedrooms
              : fit.source === 'project'
                ? doc.bedrooms
                : criteria.bedroomsMax == null || criteria.bedroomsMax === criteria.bedrooms
                  ? criteria.bedrooms
                  : null
            : null
          : criteria.bedrooms !== null && doc.bedrooms === criteria.bedrooms
            ? criteria.bedrooms
            : null,
    },
  }
}

/**
 * A project's layout availability (quick-kayinleong-111): every layout in the stored list
 * (not the capped summary list), sold out only when all of them are.
 */
export function layoutAvailability(units: unknown): NonNullable<ProjectMatch['availability']> {
  const list = Array.isArray(units) ? units.filter((u) => u !== null && typeof u === 'object') : []
  const soldOutLayouts = list.filter((u) => (u as { soldOut?: unknown }).soldOut === true).length
  return {
    status: list.length > 0 && soldOutLayouts === list.length ? 'sold_out' : 'available',
    soldOutLayouts,
    layoutCount: list.length,
  }
}

/** The pools an alternative is drawn from, captured as `searchProjects`'s gates run. */
interface AlternativePools {
  eligible: ReadonlyArray<PoolEntry>
  /** The candidates after the location and property-type gates; null when the location gate exited. */
  areaPool: ReadonlyArray<PoolEntry> | null
  needles: LocationNeedleGroup[] | null
  bed: BedroomContext
  /** In-area projects this request cannot be priced for (D6). */
  noPrice?: ReadonlyArray<NoPriceEntry>
  /** Projects whose requested-bedroom layouts are all sold out (D3). */
  soldOut?: ReadonlyArray<SoldOutEntry>
}

/**
 * Attach labelled alternatives to a no_match emptied by the location, price or bedroom gate
 * (quick-kayinleong-110/113). The user's request: "if the property and price we wanted isnt in
 * the list ... ai can suggest other project but could be slightly higher price", and other
 * areas too.
 *
 * Kinds, at most `MAX_ALTERNATIVES` each, closest-bedrooms and over budget first:
 *   1. CLOSEST BEDROOMS (quick-kayinleong-113 / D1, D5; a `bedrooms` request with a `priceMax`).
 *      From `areaPool`, IN the requested area only, the projects whose cheapest available
 *      N-bed layout is priced above the budget. Cheapest layout price first, no 30% cap. The
 *      row shows the layout's own price, never the project's from price (the cheapest unit of
 *      any size). Majestic @ Kiara Reserve, whose address reads "Mont Kiara / Damansara
 *      Heights", is `nearby` and so never offered for a Damansara request (D1).
 *   2. OVER BUDGET (price miss with a `priceMax`, and NO `bedrooms`). From `areaPool`, IN the
 *      requested area only, with a STATED from price above `priceMax` by at most
 *      `OVER_BUDGET_TOLERANCE`, cheapest first. A stated price only: the row shows it and how
 *      far over it is, so an estimate (projectPriceRange's layouts or psf × size) never
 *      qualifies.
 *   3. OTHER AREAS (a location was given). Every eligible project OUTSIDE the requested area
 *      (by its own address and Area; the AREA_NEIGHBOURS "around" projects count as other
 *      areas here), of the requested property type, passing the budget gate with a STATED from
 *      price when a budget was given (an estimate-only project showed an empty price cell in
 *      the first real run, so the agent could not see why it was "in budget"), and, with a
 *      bedroom count, the same bedroom-budget rule as a match (D5). Ranked by Skool heat (more
 *      🔥 first, quick-kayinleong-112) and then by relevance to the query above
 *      `MIN_RELEVANCE`. There is no distance data, so the order is never proximity, and
 *      nothing may call these "near". Over-budget alternatives ignore heat: cheapest first.
 * Plus, from the pools the gates filled (D6, D3): `noPrice`, capped at `MAX_NO_PRICE`, heat then
 * relevance; and `soldOutForBedrooms` notes, capped at `MAX_SOLD_OUT_NOTES`.
 * All respect the income ceiling when an income was given. The result is unchanged when there
 * is nothing to offer, so a refusal with nothing to offer reads exactly as before and makes no
 * embedding call.
 */
async function withAlternatives(
  result: Extract<SearchResult, { found: false; reason: 'no_match' }>,
  criteria: ParsedCriteria,
  pools: AlternativePools,
): Promise<SearchResult> {
  const extras = await buildExtras(criteria, pools, { kind: 'refusal', gate: result.gate })
  if (extras.alternatives.length === 0 && extras.noPrice.length === 0 && extras.soldOut.length === 0) return result
  return {
    ...result,
    ...(extras.alternatives.length > 0 ? { alternatives: extras.alternatives } : {}),
    ...(extras.noPrice.length > 0 ? { noPrice: extras.noPrice } : {}),
    ...(extras.soldOut.length > 0 ? { soldOutForBedrooms: extras.soldOut } : {}),
  }
}

/**
 * The alternatives, noPrice entries and sold-out notes for a result (quick-kayinleong-113).
 * Shared by the no_match path (`kind: 'refusal'`) and the found path (`kind: 'found'`, which
 * carries only closest_bedrooms, noPrice and the notes, and reuses its query vector).
 * I5: a project appears at most once across matches, alternatives and noPrice, and a sold-out
 * note never repeats one of them.
 */
async function buildExtras(
  criteria: ParsedCriteria,
  pools: AlternativePools,
  mode:
    | { kind: 'refusal'; gate: NoMatchGate | undefined }
    | { kind: 'found'; queryVector: number[]; takenIds: ReadonlySet<string>; allNearby: boolean },
): Promise<{ alternatives: ProjectMatch[]; noPrice: ProjectMatch[]; soldOut: SoldOutForBedrooms[] }> {
  const { eligible, areaPool, needles, bed } = pools
  const ceiling = affordabilityCeiling(criteria.monthlyIncome)
  const affordable = (doc: ProjectDoc) => criteria.monthlyIncome === null || doc.priceValue <= ceiling
  const wantedType = criteria.propertyType ?? 'residential'
  const priceApplied = criteria.priceMin !== null || criteria.priceMax !== null
  const priceMax = criteria.priceMax
  const refusalGate = mode.kind === 'refusal' ? mode.gate : undefined
  const inArea = (doc: ProjectDoc) => needles === null || projectLocationMatch(doc, needles) === 'in_area'

  // 1. CLOSEST BEDROOMS: the N-bed layouts over the budget, in the requested area only.
  const wantsClosest =
    bed.n !== null &&
    priceMax !== null &&
    priceMax > 0 &&
    areaPool !== null &&
    (mode.kind === 'refusal' || mode.allNearby)
  const closest: Array<{ id: string; doc: ProjectDoc; layout: BedroomLayout }> = []
  if (wantsClosest) {
    for (const { id, doc } of areaPool) {
      if (!inArea(doc)) continue
      const fit = bed.fitFor(id, doc)
      if (fit?.status !== 'available' || fit.layout === null || bedroomPlacement(fit, priceMax) !== 'over') continue
      // The income ceiling reads the layout price (Claude's discretion, quick-kayinleong-113).
      if (criteria.monthlyIncome !== null && fit.layout.priceRM > ceiling) continue
      closest.push({ id, doc, layout: fit.layout })
    }
    // Array.prototype.sort is stable: equal layout prices keep the stored order.
    closest.sort((a, b) => a.layout.priceRM - b.layout.priceRM)
    closest.length = Math.min(closest.length, MAX_ALTERNATIVES)
  }

  // 2. OVER BUDGET: searches without a bedroom count only (the project from price says nothing
  // about an N-bed unit).
  const over =
    mode.kind === 'refusal' && refusalGate === 'price' && bed.n === null && priceMax !== null && priceMax > 0 && areaPool !== null
      ? areaPool
          .filter(({ doc }) => inArea(doc))
          .filter(({ doc }) => {
            const p = positiveOrNull(doc.priceValue)
            return p !== null && p > priceMax && p <= priceMax * (1 + OVER_BUDGET_TOLERANCE) && affordable(doc)
          })
          .sort((a, b) => a.doc.priceValue - b.doc.priceValue)
          .slice(0, MAX_ALTERNATIVES)
      : []

  // 3. OTHER AREAS.
  const otherPool =
    mode.kind === 'refusal' &&
    needles !== null &&
    (refusalGate === 'location' || refusalGate === 'price' || refusalGate === 'bedrooms')
      ? eligible.filter(
          ({ id, doc }) =>
            !projectMatchesLocation(doc, needles) &&
            (wantedType === 'any' || propertyTypeOf(doc) === wantedType) &&
            projectMatchesPrice(doc, criteria.priceMin, criteria.priceMax) &&
            (!priceApplied || positiveOrNull(doc.priceValue) !== null) &&
            // D5: with a bedroom count, another area's project needs the same bedroom-budget
            // rule as a match, so a RM600k Cheras studio is not offered for a 3-bed request.
            bedroomPlacement(bed.fitFor(id, doc), priceMax) === 'match' &&
            affordable(doc),
        )
      : []

  // 4. NO PRICE INDICATED (D6): from the pool the gates filled, once per project, never a project
  // that is already a match or alternative.
  const taken = new Set<string>(mode.kind === 'found' ? mode.takenIds : [])
  const closestIds = new Set(closest.map(({ id }) => id))
  const overIds = new Set(over.map(({ id }) => id))
  const noPricePool: NoPriceEntry[] = []
  for (const entry of pools.noPrice ?? []) {
    if (taken.has(entry.id) || closestIds.has(entry.id) || overIds.has(entry.id)) continue
    if (noPricePool.some((e) => e.id === entry.id)) continue
    if (affordable(entry.doc)) noPricePool.push(entry)
  }

  // 5. SOLD-OUT NOTES (D3): no score needed.
  const soldOutIds = new Set<string>()
  const soldOut: SoldOutForBedrooms[] = []
  for (const { id, doc, labels } of pools.soldOut ?? []) {
    if (soldOutIds.has(id) || taken.has(id) || closestIds.has(id) || overIds.has(id) || soldOut.length >= MAX_SOLD_OUT_NOTES) continue
    soldOutIds.add(id)
    soldOut.push({
      projectId: id,
      name: doc.name,
      bedrooms: bed.n as number,
      ...(bed.nMax !== null && bed.nMax !== bed.n ? { bedroomsMax: bed.nMax } : {}),
      layouts: labels,
    })
  }

  if (closest.length === 0 && over.length === 0 && otherPool.length === 0 && noPricePool.length === 0) {
    return { alternatives: [], noPrice: [], soldOut }
  }

  const queryVector =
    mode.kind === 'found' ? mode.queryVector : await embedText(criteria.freeText, { inputType: 'query' })
  const scoreOf = (doc: ProjectDoc) => {
    const vec = readEmbedding(doc.embedding)
    return vec.length > 0 ? dotProduct(queryVector, vec) : 0
  }
  const others = otherPool
    .map(({ id, doc }) => ({ id, doc, score: scoreOf(doc) }))
    .filter(({ score }) => score >= MIN_RELEVANCE)
    // quick-kayinleong-112: more Skool 🔥 first, then the relevance order.
    .sort((a, b) => heatOf(b.doc) - heatOf(a.doc) || b.score - a.score)
    .slice(0, MAX_ALTERNATIVES)
  const noPrice = noPricePool
    .map((entry) => ({ ...entry, score: scoreOf(entry.doc) }))
    .filter(({ score }) => score >= MIN_RELEVANCE)
    .sort((a, b) => heatOf(b.doc) - heatOf(a.doc) || b.score - a.score)
    .slice(0, MAX_NO_PRICE)

  const alternatives: ProjectMatch[] = [
    ...closest.map(({ id, doc, layout }) =>
      toProjectMatch(id, doc, scoreOf(doc), criteria, {
        withExcerpt: true,
        fit: bed.fitFor(id, doc),
        ...(needles !== null ? { locationMatch: 'in_area' as const } : {}),
        claimsLocation: needles !== null,
        claimsBudget: false,
        alternative: {
          kind: 'closest_bedrooms',
          overByRM: layout.priceRM - (priceMax as number),
          overByPct: Math.round((layout.priceRM / (priceMax as number) - 1) * 100),
          layout,
        },
      }),
    ),
    ...over.map(({ id, doc }) =>
      toProjectMatch(id, doc, scoreOf(doc), criteria, {
        withExcerpt: true,
        ...(needles !== null ? { locationMatch: 'in_area' as const } : {}),
        claimsLocation: needles !== null,
        claimsBudget: false,
        alternative: {
          kind: 'over_budget',
          overByRM: doc.priceValue - (priceMax as number),
          overByPct: Math.round((doc.priceValue / (priceMax as number) - 1) * 100),
        },
      }),
    ),
    ...others.map(({ id, doc, score }) =>
      toProjectMatch(id, doc, score, criteria, {
        withExcerpt: true,
        fit: bed.fitFor(id, doc),
        claimsLocation: false,
        claimsBudget: priceApplied,
        alternative: { kind: 'other_area' },
      }),
    ),
  ]
  const noPriceRows: ProjectMatch[] = noPrice.map(({ id, doc, score, reason }) =>
    toProjectMatch(id, doc, score, criteria, {
      withExcerpt: false,
      fit: bed.fitFor(id, doc),
      omitBedroomLayout: true,
      ...(needles !== null ? { locationMatch: 'in_area' as const } : {}),
      claimsLocation: needles !== null,
      claimsBudget: false,
      alternative:
        reason === 'no_bedroom_price' && bed.n !== null && bed.nMax === bed.n
          ? { kind: 'no_price', reason, bedrooms: bed.n }
          : { kind: 'no_price', reason },
    }),
  )
  return { alternatives, noPrice: noPriceRows, soldOut }
}

/** `quickFacts` (top rows only) / `layouts` / `details` for one project; a field with nothing is left off. */
function summaryFields(
  doc: Pick<
    ProjectDoc,
    'description' | 'unitTypes' | 'priceValue' | 'pricePsfMin' | 'pricePsfMax' | 'clientFacts'
  >,
  bedrooms: number | null,
  withExcerpt: boolean,
): Pick<ProjectMatch, 'quickFacts' | 'layouts' | 'details'> {
  const quickFacts = withExcerpt ? quickFactsExcerpt(doc.description) : ''
  const layouts = summaryLayouts(doc.unitTypes, bedrooms, MAX_DETAIL_LAYOUTS)
  const details = buildProjectDetails(doc)
  return {
    ...(quickFacts ? { quickFacts } : {}),
    ...(layouts.length > 0 ? { layouts } : {}),
    ...(details.length > 0 ? { details } : {}),
  }
}

// ─── Structured inventory query ───────────────────────────────────────────────

/**
 * Structured filtered query over the projects collection (FIND-07).
 *
 * Answers questions like "which projects completed VP this year" without any
 * vector search. embedText is NEVER called from this function.
 *
 * Always enforces status:'active' as the base filter — sold_out/hidden projects
 * are excluded from structured queries too.
 *
 * @param filters  Optional structured filters (vpDateFrom, vpDateTo, priceBand, vpStatus).
 * @returns        Array of matching projects (raw ProjectDoc shape + projectId).
 */
export async function queryInventory(
  filters: InventoryFilters,
): Promise<Array<ProjectDoc & { projectId: string }>> {
  // Always active-only — same deterministic gate as searchProjects
  let q = projectsRef().where('status', '==', 'active')

  // VP-date range filters (FIND-07)
  if (filters.vpDateFrom !== undefined) {
    q = q.where('vpDate', '>=', filters.vpDateFrom)
  }
  if (filters.vpDateTo !== undefined) {
    q = q.where('vpDate', '<=', filters.vpDateTo)
  }

  // Equality filter on discrete price band (findNearest-safe — but this is structured, no vector)
  if (filters.priceBand !== undefined) {
    q = q.where('priceBand', '==', filters.priceBand)
  }

  // VP status boolean filter
  if (filters.vpStatus !== undefined) {
    q = q.where('vpStatus', '==', filters.vpStatus)
  }

  const snap = await q.get()
  const rows = snap.docs.map((d) => ({
    ...(d.data() as ProjectDoc),
    projectId: d.id,
  }))
  // quick-kayinleong-112: no caller-requested sort exists here (Firestore returns document-id
  // order), so the default order is Skool heat first. Stable: equal heat keeps that order, and
  // the filters above are untouched — heat only reorders rows that already passed them.
  return rows.sort((a, b) => heatOf(b) - heatOf(a))
}

// ─── Single-project detail lookup (quick-kayinleong-088) ──────────────────────

/**
 * One project's full record as the Finder's `projectDetail` tool returns it —
 * everything on the doc EXCEPT the 1024-float `embedding` (quick-kayinleong-088).
 *
 * WHY THIS TYPE EXISTS AT ALL: `ProjectMatch` (the shape every other Finder path
 * produces) copies 12 scalars and drops `description` — and `description` is where every
 * Quick Fact a D2 agent needs actually lives. `to-inventory.ts` writes the whole Skool
 * write-up into it (developer, land tenure, sizes by layout, maintenance fee, booking fee,
 * furnishing, facilities), so the data was in Firestore the whole time and no tool ever
 * handed it to the model. That is a carry-through gap, not a source-data gap.
 *
 * It is safe to carry `description` HERE and nowhere else because this shape is only ever
 * produced for ONE explicitly-named project. A search result carries up to `MAX_ROWS`
 * projects and is re-sent on every step of the Finder's 5-step loop — 82 descriptions in
 * that position measured ~10,100 tokens per step (see `MAX_MATCHES`). One is ~700.
 *
 * `embedding` is structurally absent, not merely omitted at the call site: the mapper
 * below builds this object field-by-field rather than spreading the doc, so a new field
 * added to `ProjectDoc` cannot leak into a model payload by accident.
 */
export interface ProjectDetail {
  projectId: string
  name: string
  /**
   * Availability. `projectDetail` deliberately does NOT filter on this — see the
   * `getProjectDetail` doc comment for the decision and its guard rail. Read it before
   * assuming every value here is `'active'`.
   */
  status: ProjectDoc['status']
  /** Asking price in RM. 0 means UNKNOWN — never render or quote it as a price. */
  priceValue: number
  priceBand: PriceBand
  /** Stated asking rate per sqft. null = no rate on record. NEVER multiply by a size. */
  pricePsfMin: number | null
  pricePsfMax: number | null
  /** Where `priceValue` came from. Absent on legacy docs → 'unknown'. */
  priceProvenance: NonNullable<ProjectDoc['priceProvenance']>
  tenure: string
  vpStatus: boolean
  /** ISO-8601 date string, or null when VP is not yet completed / no date on record. */
  vpDate: string | null
  bumiQuota: boolean
  foreignEligible: boolean
  bedrooms: number
  locationText: string
  sizeMinSqft: number | null
  sizeMaxSqft: number | null
  /** Per-layout breakdown. Empty when the write-up states no layout table. */
  unitTypes: UnitTypeEntry[]
  /** The full stored write-up — the Quick Facts prose. Never truncated here. */
  description: string
}

export type ProjectDetailResult =
  | { found: true; project: ProjectDetail }
  | { found: false; reason: 'not_found'; projectId: string }

/** ISO-8601 for a Firestore Timestamp / Date / null, without throwing on anything else. */
function toIsoDate(value: unknown): string | null {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString()
  }
  // Firestore returns a Timestamp, which has toDate(). Do not import the class — this
  // module is used offline in tests with plain-object fixtures.
  if (
    value !== null &&
    typeof value === 'object' &&
    'toDate' in value &&
    typeof (value as { toDate: unknown }).toDate === 'function'
  ) {
    const d = (value as { toDate: () => Date }).toDate()
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d.toISOString() : null
  }
  return null
}

/** A finite number, or null. Guards `0`-vs-absent and any legacy string value. */
function finiteOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/**
 * Read ONE project by its Firestore document ID — no vector search, no guessing
 * (quick-kayinleong-088).
 *
 * This is the lookup the repo did not have. `grep "where('name'"` returned zero hits and
 * `queryInventory`'s filters are VP-date / priceBand / vpStatus only, so there was no way
 * to address a specific project: the Finder's "Details" action re-ran the same semantic
 * search, which is capped at `MAX_MATCHES` for the model, so clicking row 37 of 50 handed
 * the model eight OTHER projects and it correctly reported it could not find the one the
 * agent had clicked. A direct `doc(id).get()` cannot fail that way.
 *
 * ── STATUS DECISION (deliberate, and the reason for the `status` field above) ──
 * `searchProjects` and `queryInventory` both hard-filter `status:'active'` and MUST keep
 * doing so: they RECOMMEND, and a recommendation is where a sold-out project does real
 * damage (D-03 / the grounding mandate).
 *
 * This function does NOT filter on status, because it does not recommend. It answers
 * "what is X?" about a project the agent has already named or clicked — most often
 * BECAUSE a lead asked about it. Filtering here would make a sold-out project return
 * `not_found`, and "I have no record of that project" is a worse, less true answer than
 * "that project is sold out — here are its details". An agent who cannot look up a
 * sold-out project cannot tell a lead it is sold out.
 *
 * The guard rail that makes this safe is that the status travels WITH the payload and the
 * tool wrapper (`makeProjectDetailTool`) raises a `availability` warning string for
 * anything not `'active'`, which the system prompt requires the agent to lead with. The
 * gate that matters — "never put a non-active project in a shortlist" — is unchanged and
 * still enforced in code by `searchProjects`, not by this function's silence.
 *
 * READ-ONLY. Reads through `projectsRef()` (the same accessor every other inventory read
 * uses), so it inherits the caller's credentials rather than escalating: on the chat path
 * that is the server's service account acting for an authenticated, tenant-scoped user
 * request, exactly as `searchProjects` does one function above.
 *
 * @param projectId  Firestore `projects/{pid}` document ID — the grounding citation (D-04).
 */
export async function getProjectDetail(projectId: string): Promise<ProjectDetailResult> {
  const trimmed = projectId.trim()
  if (trimmed.length === 0) {
    return { found: false, reason: 'not_found', projectId }
  }

  const snap = await projectsRef().doc(trimmed).get()
  if (!snap.exists) {
    return { found: false, reason: 'not_found', projectId: trimmed }
  }

  const doc = snap.data() as ProjectDoc

  // Field-by-field, NOT a spread: `embedding` must be structurally unreachable from this
  // payload, and a future ProjectDoc field must not become a model payload by default.
  const project: ProjectDetail = {
    projectId: trimmed,
    name: doc.name ?? '',
    status: doc.status,
    priceValue: finiteOrNull(doc.priceValue) ?? 0,
    priceBand: doc.priceBand,
    pricePsfMin: finiteOrNull(doc.pricePsfMin),
    pricePsfMax: finiteOrNull(doc.pricePsfMax),
    // Absent on every doc written before quick-088 — treat as unverified, not as 'stated'.
    priceProvenance: doc.priceProvenance ?? 'unknown',
    tenure: doc.tenure ?? '',
    vpStatus: doc.vpStatus === true,
    vpDate: toIsoDate(doc.vpDate),
    bumiQuota: doc.bumiQuota === true,
    foreignEligible: doc.foreignEligible === true,
    bedrooms: finiteOrNull(doc.bedrooms) ?? 0,
    locationText: doc.locationText ?? '',
    sizeMinSqft: finiteOrNull(doc.sizeMinSqft),
    sizeMaxSqft: finiteOrNull(doc.sizeMaxSqft),
    unitTypes: Array.isArray(doc.unitTypes) ? doc.unitTypes : [],
    description: typeof doc.description === 'string' ? doc.description : '',
  }

  return { found: true, project }
}

/**
 * A project name reduced to lowercase letters and digits, so the stored name
 * "PDH: Imperial Residences RA" and the slug "pdh-imperial-residences-ra" compare equal.
 * Empty for a string with no Latin letters or digits.
 */
export function projectNameKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '')
}

/** Bracket-alias keys shorter than this are dropped, so "(RC)" never identifies a project. */
const MIN_ALIAS_KEY_LENGTH = 6

/**
 * The alias keys of a project name (quick-kayinleong-113, D8): the `projectNameKey` of the text
 * inside each `(...)` group, and of the name with every `(...)` group removed. "Damansara City
 * Residency (DC Residensi)" has the aliases "dcresidensi" and "damansaracityresidency".
 * "Pavilion Damansara Heights: Royal Suites(RC)" has "paviliondamansaraheightsroyalsuites"
 * ("rc" is too short). Never split on ":" or "@": "Pavilion Damansara Heights" must not become
 * an alias of its Royal Suites twin.
 */
function nameAliasKeys(name: string): Set<string> {
  const keys = new Set<string>()
  for (const m of name.matchAll(/\(([^)]*)\)/g)) keys.add(projectNameKey(m[1] ?? ''))
  keys.add(projectNameKey(name.replace(/\([^)]*\)/g, ' ')))
  for (const k of [...keys]) if (k.length < MIN_ALIAS_KEY_LENGTH) keys.delete(k)
  return keys
}

/**
 * The projectId of the ONE project whose stored name matches one of `names`, or null
 * (quick-kayinleong-102, extended by quick-kayinleong-113 / D8).
 *
 * Why: asked for "Full details for PDH: Imperial Residences RA" with no search result in
 * hand, the live model called projectDetail with an ID it built from the name
 * (`pdh-imperial-residences-ra`), got not_found, and told the agent the project did not
 * exist. This recovers that case and nothing looser: equality and bracket aliases only, never a
 * prefix or a contains match, so a project that is not on record can never resolve to a
 * neighbour with a similar name.
 *
 *   TIER 1: the full `projectNameKey` equals one of the input's. Exactly one hit resolves; two
 *   or more resolve to NEITHER, and tier 2 does not run.
 *   TIER 2 (only when tier 1 has no hit): bracket aliases (`nameAliasKeys`). A stored name hits
 *   when an input key is one of ITS aliases ("DC Residensi" and "Damansara City Residency"
 *   both find "Damansara City Residency (DC Residensi)"), or when one of the INPUT's own aliases
 *   equals the stored full key. Exactly one distinct hit resolves; otherwise null.
 *
 * Status is not filtered, for the same reason `getProjectDetail` does not filter it.
 * READ-ONLY: one `projects` read of the name field, shared by both tiers. Callers only reach it
 * after a by-ID miss, and an input with no usable key reads nothing.
 */
export async function findProjectIdByName(names: ReadonlyArray<string>): Promise<string | null> {
  const keys = new Set(names.map(projectNameKey).filter((k) => k.length > 0))
  if (keys.size === 0) return null

  const snap = await projectsRef().select('name').get()
  const stored: Array<{ id: string; name: string; key: string }> = []
  for (const d of snap.docs) {
    const name = d.get('name')
    if (typeof name === 'string') stored.push({ id: d.id, name, key: projectNameKey(name) })
  }

  const exact = stored.filter((s) => keys.has(s.key))
  if (exact.length > 0) return exact.length === 1 ? exact[0].id : null

  const inputAliases = new Set<string>()
  for (const name of names) for (const k of nameAliasKeys(name)) inputAliases.add(k)
  const aliased = stored.filter((s) => {
    if (inputAliases.has(s.key)) return true
    for (const alias of nameAliasKeys(s.name)) if (keys.has(alias)) return true
    return false
  })
  return aliased.length === 1 ? aliased[0].id : null
}
