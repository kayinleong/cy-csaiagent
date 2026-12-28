/**
 * src/agents/finder/schema.ts — Zod schemas for the Finder agent.
 *
 * Two schemas:
 *   1. `CriteriaSchema`    — the generateObject input schema (LLM criteria parser).
 *      Mirrors the ParsedCriteria interface from src/inventory/search.ts.
 *      CRITICAL: enums include 'unknown' so the parser NEVER invents missing
 *      eligibility-critical fields (03-RESEARCH.md Pitfalls 23/36).
 *
 *   2. `FinderOutputSchema` — the Zod output schema for the Finder agent response.
 *      Matches pattern:
 *        - `matches` non-empty → found projects (each with projectId + rationale + matchedCriteria)
 *        - `refusal` present  → no match or ineligible (grounded refusal, no invented project)
 *        - `clarifyingQuestion` present → eligibility-critical data missing (ask, don't guess)
 *      App-level invariant: matches non-empty XOR refusal present XOR clarifyingQuestion present.
 *      (Same cross-field pattern as CoachOutputSchema — enforced at application level in index.ts)
 *
 * FIND-03, FIND-09, FIND-10, Pitfalls 23/36.
 * Core/shell rule: this file must NOT import from app/ or next.
 */

import { z } from 'zod'

// ─── 1. CriteriaSchema (generateObject input) ─────────────────────────────────

/**
 * The Zod schema used with `generateObject` to turn pasted free-text lead
 * criteria into a typed query object (03-RESEARCH.md Pattern 3).
 *
 * All eligibility-critical fields include 'unknown' in their enum / allow null:
 *   - nationality: 'unknown' — do NOT let the parser invent a nationality
 *   - segment: 'unknown' — do NOT let the parser invent investment/own_stay
 *   - monthlyIncome: null — do NOT invent income (FIND-10 affordability gate)
 *   - bumiputera: null — do NOT invent eligibility
 *
 * Missing eligibility-critical fields must cause the agent to ASK, not guess
 * (the prompt enforces this; the schema makes it possible to represent unknown).
 */
export const CriteriaSchema = z.object({
  /**
   * FIND-09 segment — drives ranking branch.
   * 'investment': investor criteria (yield-focus, VP status, price tier).
   * 'own_stay': lifestyle criteria (bedrooms, location, first-home).
   * 'unknown': segment not determinable from text → agent should ask.
   */
  segment: z.enum(['investment', 'own_stay', 'unknown']),

  /**
   * Minimum price in RM. null if not mentioned in the pasted text.
   */
  priceMin: z.number().nullable(),

  /**
   * Maximum price in RM. null if not mentioned.
   */
  priceMax: z.number().nullable(),

  /**
   * Monthly household income in RM (FIND-10 affordability gate).
   * null if not mentioned — do NOT invent; affordabilityCeiling(null) = Infinity
   * (no ceiling applied when income is unknown).
   */
  monthlyIncome: z.number().nullable(),

  /**
   * Financing note (e.g. "first-time buyer", "end-financing required").
   * null/optional if not mentioned. Informational; affordability gate uses monthlyIncome.
   */
  financingNote: z.string().nullable().optional(),

  /**
   * Lead nationality — determines foreign-eligibility filter in Stage A.
   * 'unknown': nationality not stated → do NOT apply foreignEligible filter;
   *   agent should ask if nationality affects eligibility (Pitfall 23).
   */
  nationality: z.enum(['malaysian', 'foreign', 'unknown']),

  /**
   * Whether the lead is bumiputera (affects bumiQuota filter in Stage A).
   * null: not stated → do NOT apply bumiQuota filter (Pitfall 23).
   * false: explicitly non-bumi → filter out bumi-reserved projects.
   * true: bumi buyer → all projects (incl. bumi-reserved) are eligible.
   */
  bumiputera: z.boolean().nullable(),

  /**
   * Location preference (e.g. "Cheras, KL", "Mont Kiara").
   * null if not mentioned.
   */
  locationPref: z.string().nullable(),

  /**
   * Preferred tenure (e.g. "freehold", "leasehold"). null/optional if not mentioned.
   */
  tenurePref: z.string().nullable().optional(),

  /**
   * Preferred number of bedrooms. null if not mentioned.
   */
  bedrooms: z.number().nullable(),

  /**
   * The largest accepted bedroom count for a range request ("2 or 3 bedroom" is bedrooms 2,
   * bedroomsMax 3; quick-kayinleong-117). null/absent means the exact count in `bedrooms`.
   */
  bedroomsMax: z.number().nullable().optional(),

  /**
   * Property type (quick-kayinleong-098). Omitted means 'residential' (searchProjects applies
   * the default): an office only belongs in a shortlist when the lead asks for commercial
   * space. 'any' skips the gate.
   */
  propertyType: z.enum(['residential', 'commercial', 'any']).optional(),

  /**
   * The raw pasted free-text criteria — feeds the Stage-B query vector.
   * Always present (this is the input; even if structured fields parse to unknown/null,
   * the raw text is preserved for semantic re-rank).
   */
  freeText: z.string(),
})

export type ParsedCriteriaInput = z.infer<typeof CriteriaSchema>

// ─── 2. FinderOutputSchema ────────────────────────────────────────────────────

/**
 * A single collateral item attached to a project match.
 *
 * `url` is ALWAYS a web-addressable http/https URL. quick-kayinleong-050: this comment
 * used to say "Storage path resolved to download URL", but no such resolution existed
 * anywhere in the repo — the tool fell back to the raw bucket key, so 98% of collateral
 * reached the model as a dead path. Items without a usable URL are now OMITTED by
 * `fetchCollateral` rather than emitted as a path, because presenting a path as a link is
 * the model asserting something false.
 *
 * D-09/C2: Never a Drive API link — Firebase Storage download URL or a plain external URL.
 */
export const CollateralItemSchema = z.object({
  type: z.string().min(1),
  url: z.string().min(1),
})

/**
 * The caps for the two summary lines (quick-kayinleong-106). The prompt asks for ~100 and ~200
 * characters; these leave headroom so a slightly long line is not cut.
 */
const BEST_FOR_MAX = 140
const SELLING_POINTS_MAX = 260

/** Trim, and cut an over-long line at the last word boundary with an ellipsis, never mid-word. */
export function clipAtWord(text: string, max: number): string {
  const s = text.trim()
  if (s.length <= max) return s
  const cut = s.slice(0, max - 1)
  const at = cut.lastIndexOf(' ')
  return `${(at > max / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:.\-–—]+$/, '')}…`
}

/**
 * A single project match in the Finder output.
 * Each match carries a "why this match" rationale grounded in real project
 * fields (priceBand, tenure, vpStatus, bumiQuota, foreignEligible) + the
 * matched criteria — cites the projectId (D-04).
 *
 * Invariant: rationale must NOT invent fields absent from the project record.
 * Invariant: projectId comes from the searchProjects tool result — never fabricated.
 */
export const FinderMatchSchema = z.object({
  /**
   * The Firestore projects/{pid} document ID.
   * Comes from searchProjects results — NEVER fabricated.
   */
  projectId: z.string().min(1),

  /**
   * The project's display name, copied verbatim from the searchProjects result
   * (quick-kayinleong-056).
   *
   * Optional so an older persisted turn still decodes. When absent the card falls back to
   * the projectId — which is what every match card showed before this field existed, and
   * "QiQthTM3nC4SqWnST1Q6" is not a thing an agent can say to a lead.
   *
   * Invariant: copied from the tool result, NEVER composed. A name the search did not
   * return is a fabricated project by another route.
   */
  name: z.string().min(1).optional(),

  /**
   * Human-readable "why this match" explanation grounded in real project fields.
   * Must reference at least one of: projectId, priceBand, tenure, vpStatus, bedrooms,
   * locationText, foreignEligible, bumiQuota — no invented attributes.
   */
  rationale: z.string().min(1),

  /**
   * The criteria fields that drove this match — grounding citation.
   * Mirrors matchedCriteria in ProjectMatch.
   */
  matchedCriteria: z
    .object({
      // Every field defaults (quick-kayinleong-071). These are DISPLAY-ONLY — they render
      // as the quiet criteria line on the card, and criteriaToLabels() already skips
      // 'unknown' and null. Requiring all six made one omitted key drop the ENTIRE match:
      // a real turn came back with only { locationPref: 'Bangsar' } per match, so
      // dropUnrenderableMatches removed all of them and the agent got nothing.
      //
      // Losing a real, tool-verified project match over a missing display field is the
      // wrong trade. The grounding that matters — projectId, eligibility, availability —
      // is decided by the tool, not by this object.
      segment: z.enum(['investment', 'own_stay', 'unknown']).default('unknown'),
      priceMax: z.number().nullable().default(null),
      nationality: z.enum(['malaysian', 'foreign', 'unknown']).default('unknown'),
      bumiputera: z.boolean().nullable().default(null),
      locationPref: z.string().nullable().default(null),
      bedrooms: z.number().nullable().default(null),
    })
    // Spelled out rather than `{}`: zod's .default() substitutes the value WHOLE and does
    // not run the inner field defaults, so an omitted matchedCriteria would otherwise
    // decode to an empty object and break criteriaToLabels().
    .default({
      segment: 'unknown',
      priceMax: null,
      nationality: 'unknown',
      bumiputera: null,
      locationPref: null,
      bedrooms: null,
    }),

  /**
   * Collateral attached to this project (optional).
   * Populated by the fetchCollateral tool — type + URL (Storage or external).
   * Never a Drive API link (D-09/C2).
   */
  collateral: z.array(CollateralItemSchema).optional(),

  /**
   * One short model-authored phrase for the table's Highlight cell
   * (quick-kayinleong-085 / D3).
   *
   * PRESENTATION ONLY. It must never be load-bearing for filtering, ranking or
   * `matchedCriteria` — those are all decided by the tool. Run-to-run wording variance is
   * accepted (the D3 decision explicitly does), which is exactly why nothing may depend on
   * it: quick-071 is the record of what happens when a model-authored field becomes
   * load-bearing.
   *
   * `.optional()` and never required, and that is not stylistic.
   * `dropUnrenderableMatches` (app/[lang]/chat/decode-structured-output.ts) validates each
   * match against THIS schema, so a required new field would delete every real match that
   * omitted it — the quick-056 failure, where one over-strict requirement cost the agent
   * their whole answer. A missing highlight degrades to an empty cell.
   *
   * Capped at 120 chars so a chatty model cannot blow out a table row, and rendered as
   * plain text (never markdown, never dangerouslySetInnerHTML).
   */
  highlight: z.string().min(1).max(120).optional(),

  /**
   * "Best for", one short line under the table (quick-kayinleong-106). Written by the model
   * ONLY from this match's `quickFacts` excerpt; the prompt tells it to omit the field
   * rather than infer one.
   *
   * `.optional()` for the quick-056/071 reason above, and it also never rejects: a value
   * that is not a string is dropped, and an over-long one is trimmed to the cap instead of
   * failing, because a failed field here would delete the whole match through
   * `dropUnrenderableMatches`. Plain text only.
   */
  bestFor: z
    .string()
    .transform((s) => clipAtWord(s, BEST_FOR_MAX))
    .optional()
    .catch(undefined),

  /** "Key selling points" under the table. Same rules as `bestFor`, capped at 260 chars. */
  sellingPoints: z
    .string()
    .transform((s) => clipAtWord(s, SELLING_POINTS_MAX))
    .optional()
    .catch(undefined),
})

/**
 * ONE ROW of the Finder result table — SERVER-attached, never model-authored
 * (quick-kayinleong-085).
 *
 * The model sees at most `MAX_MATCHES` (8) projects and writes a narrative shortlist into
 * `matches`. The client table renders THIS array instead, which the route fills from the
 * `searchProjects` tool result — so the table shows every relevant project (up to
 * `MAX_ROWS`) without the model having to retype any of them into its output. That is the
 * whole point of the cap split, and it is why the rows are trustworthy: they are tool
 * truth, not a transcription.
 *
 * THIS IS AN ALLOWLIST, and the omissions are deliberate:
 *   - NO `priceBand`. `priceBandFor(0) === 'under_500k'`, so every unpriced project is
 *     labelled the cheapest band. A client that never receives the band cannot render an
 *     unpriced project as cheap — this is D2's second hard invariant, enforced by making
 *     the data unavailable rather than by asking a renderer to remember.
 *   - NO `description` (2,553 chars average). It would multiply the persisted message doc
 *     and the metadata payload by ~50x for content no cell shows.
 *   - NO `embedding` (~8 KB per project). Never belongs in a client payload.
 * Zod `z.object` strips anything else, so an accidental addition upstream cannot leak.
 */
export const FinderRowSchema = z.object({
  /** Firestore projects/{pid} — the grounding citation (D-04) and the admin key. */
  projectId: z.string().min(1),
  name: z.string().min(1),
  /** Asking price in RM. 0 means UNKNOWN — the cell renders empty, never "RM 0". */
  priceValue: z.number(),
  /** 0 means UNKNOWN (29 of 82 projects) — the cell renders an em dash, not "0 beds". */
  bedrooms: z.number(),
  tenure: z.string(),
  locationText: z.string(),
  vpStatus: z.boolean(),
  bumiQuota: z.boolean(),
  foreignEligible: z.boolean(),
  /** Built-up sqft range from the stored ProjectDoc fields (D1). null = no size on record. */
  sizeMinSqft: z.number().nullable().default(null),
  sizeMaxSqft: z.number().nullable().default(null),
  /** Stage-B dot product — carried so the client can preserve the server's ranking. */
  score: z.number(),
  /**
   * Where the project sits relative to the requested area (quick-kayinleong-103). Present
   * only when the search applied a location preference. `nearby` rows render under
   * "Other projects around <locationArea>", after every `in_area` row.
   */
  locationMatch: z.enum(['in_area', 'nearby']).optional(),
  /** The location preference the search applied, for that heading. Same on every row. */
  locationArea: z.string().min(1).max(80).optional(),
  /**
   * Set only on a row the search returned as an ALTERNATIVE, never as a match for the request
   * (quick-kayinleong-110, widened by quick-kayinleong-113):
   *   - `over_budget`: in the requested area, its from price over the budget by
   *     `overBudgetRM` (`overBudgetPct` percent, rounded). Renders under "Slightly above your
   *     budget".
   *   - `other_area`: within the budget but outside the requested area. Renders under
   *     "In other areas"; its own area is its `locationText`. Never described as near.
   *   - `closest_bedrooms` (D5): in the requested area, the cheapest available layout of the
   *     requested bedroom count, above the budget by `overBudgetRM` / `overBudgetPct` (no 30%
   *     cap). Its price is `bedroomPriceRM`, the layout's own price. Renders under "Closest
   *     N-bedroom options above your budget".
   *   - `no_price` (D6): in the requested area, but the search cannot price it for this request
   *     (`noPriceReason`). Renders under "No price indicated" with a "Not indicated" price cell.
   */
  alternative: z.enum(['over_budget', 'other_area', 'closest_bedrooms', 'no_price']).optional(),
  overBudgetRM: z.number().optional(),
  overBudgetPct: z.number().optional(),
  /**
   * The project's bedroom range for the Beds cell, e.g. "1–3+1" (quick-kayinleong-113, D7).
   * SERVER-computed from the layouts, never model-authored. Absent means none on record: the
   * cell falls back to `bedrooms`, then an em dash.
   */
  bedroomsText: z.string().min(1).max(20).optional(),
  /**
   * The price of the requested-bedroom layout, in RM (quick-kayinleong-113, D4). SERVER-computed:
   * only ever a layout's own priceMinRM / grossMinRM, never a psf x size estimate. It replaces
   * `priceValue` (the project's cheapest unit of any size) in the Price cell.
   */
  bedroomPriceRM: z.number().optional(),
  /**
   * That layout's top price (quick-kayinleong-117, F2). SERVER-computed and set ONLY when the layout
   * starts under the budget floor and reaches it: the Price cell then reads "RM 1,200,000 -
   * 1,690,000" so the row never looks under budget. Absent otherwise.
   */
  bedroomPriceMaxRM: z.number().optional(),
  /** That layout, as "3+1, Type M2" (quick-kayinleong-113). SERVER-computed. */
  bedroomLayoutLabel: z.string().min(1).max(80).optional(),
  /** The bedroom count the search asked for (quick-kayinleong-113). SERVER-computed; drives headings and notes. */
  bedroomCount: z.number().optional(),
  /**
   * Why a `no_price` row has no price (quick-kayinleong-113, D6). SERVER-computed: `no_price`
   * (no price of any kind on record) or `no_bedroom_price` (the requested bedroom count has no
   * price on record). Drives the "Not indicated" cell's note.
   */
  noPriceReason: z.enum(['no_price', 'no_bedroom_price']).optional(),
  /**
   * Layout availability, from the stored `unitTypes` sold-out flags (quick-kayinleong-111).
   * SERVER-computed, never model-authored:
   *   - `sold_out`: the project lists layouts and EVERY one is sold out;
   *   - `available`: otherwise, including a project with no layout list (search returns
   *     status 'active' projects only, which D2 is selling).
   * `soldOutLayouts` / `layoutCount` back the "N of M layouts sold out" note; absent when the
   * project lists no layouts. Optional so an older persisted row decodes and shows no badge.
   */
  availability: z.enum(['available', 'sold_out']).optional(),
  soldOutLayouts: z.number().optional(),
  layoutCount: z.number().optional(),
})

/**
 * The project sheet shown with a details answer (quick-kayinleong-103). SERVER-BUILT
 * from the projectDetail reads, never model-authored. See `src/agents/finder/project-sheet.ts`.
 *
 * It holds what the Skool project page shows around the quick facts, the parts an agent
 * acts on:
 *   - `contacts`: the PIC / project leaders, names ONLY. The write-ups often put a personal
 *     phone number or a wa.me link beside the name, and those are stripped.
 *   - `whatsappGroupUrl`: the project's WhatsApp group invite.
 *   - `links`: the Skool "Sales Resources" and "Marketing Resources" links.
 */
export const ProjectSheetSchema = z.object({
  projectId: z.string().min(1),
  name: z.string().min(1),
  contacts: z
    .array(
      z.object({
        role: z.enum(['pic', 'leader', 'co_leader']),
        name: z.string().min(1).max(60),
      }),
    )
    .max(6)
    .default([]),
  whatsappGroupUrl: z
    .string()
    .regex(/^https:\/\/chat\.whatsapp\.com\/[A-Za-z0-9]+$/)
    .nullable()
    .default(null),
  links: z
    .array(
      z.object({
        type: z.string().min(1),
        url: z.string().url(),
        group: z.enum(['project', 'marketing']),
      }),
    )
    .max(12)
    .default([]),
})

/**
 * One layout of a project summary's "Layouts & sizing" line (quick-kayinleong-106).
 * SERVER-BUILT from the stored `unitTypes` (`summaryLayouts` in src/inventory/quick-facts.ts),
 * never model-authored. A sold-out layout carries no price, and null means "not on record":
 * a renderer must print nothing for a null price, never "RM 0".
 */
export const SummaryLayoutSchema = z.object({
  label: z.string().min(1).max(80),
  sizeSqft: z.number().nullable().default(null),
  bedrooms: z.number().nullable().default(null),
  priceMinRM: z.number().nullable().default(null),
  priceMaxRM: z.number().nullable().default(null),
  grossMinRM: z.number().nullable().default(null),
  grossMaxRM: z.number().nullable().default(null),
  soldOut: z.boolean().default(false),
})

/** One line of a details section (quick-kayinleong-107). `key` is a fixed i18n label key. */
export const DetailItemSchema = z.object({
  key: z.string().min(1).max(40).optional(),
  label: z.string().min(1).max(60).optional(),
  value: z.string().min(1).max(320),
})

/** One section of a project's server-built full details. */
export const DetailSectionSchema = z.object({
  kind: z.enum(['quickFacts', 'pricesFees', 'topReasons', 'focusLists', 'other']),
  title: z.string().min(1).max(80).optional(),
  items: z.array(DetailItemSchema).max(30),
})

/** The server-built layouts and detail sections for one shortlisted project. */
export const MatchSummarySchema = z.object({
  projectId: z.string().min(1),
  layouts: z.array(SummaryLayoutSchema).max(40).default([]),
  /** Absent on a turn persisted before quick-kayinleong-107: decodes to []. */
  sections: z.array(DetailSectionSchema).max(14).default([]),
})

/** Longest summary line kept; a longer one is trimmed at a word, never rejected. */
const SUMMARY_LINE_MAX = 600

const summaryLine = z
  .string()
  .transform((s) => clipAtWord(s.trim(), SUMMARY_LINE_MAX))
  .optional()
  .catch(undefined)

/**
 * The closing summary of a search answer (quick-kayinleong-110), MODEL-WRITTEN: what the agent
 * asked for, what the search found, and what to look at first. Rendered after the tables.
 *
 * Every line is optional and never rejects (the quick-056/071 rule): a malformed summary is
 * dropped, never the answer it belongs to. Plain text only.
 */
export const FinderSummarySchema = z.object({
  /** The request as the model understood and applied it: area, budget, bedrooms, type, purpose. */
  asked: summaryLine,
  /** What the search returned: matches in / around the area, or no exact match and why. */
  found: summaryLine,
  /** What to look at first and why, naming only projects the search returned. */
  suggestion: summaryLine,
})

/**
 * Grounded refusal signal — emitted when searchProjects returns no match or ineligible.
 * The agent can EXPLAIN the refusal but never OVERRIDE the deterministic gate.
 */
export const FinderRefusalSchema = z.object({
  reason: z.enum(['no_match', 'ineligible']),
  /**
   * Grounded explanation referencing the real gate result.
   * For 'ineligible': must reference the why (e.g., 'financing') — not an invented reason.
   * For 'no_match': explains that no active projects matched the criteria.
   */
  explanation: z.string().min(1),

  /**
   * 1–3 concrete actions the agent can take next (quick-kayinleong-098).
   *
   * The prompt REQUIRES this on every refusal. UAT F11 run 3 shows why: the next step lived
   * only in the prose, and an identical prompt came back with none.
   *
   * `.optional()` is still deliberate. This schema is the decode gate
   * (`decodeFinderOutput`), not a generation constraint, and quick-056/071 are the record
   * of a required field deleting a real answer. An older persisted turn, or a model that
   * omits the field, must still decode. The refusal card shows translated default steps
   * when this is absent, so the agent never gets a dead end. `normalizeFinderShape` coerces a
   * bare string and caps the list at 3 before validation.
   */
  nextSteps: z.array(z.string().min(1)).optional(),
})

/**
 * The validated output schema for the Finder agent.
 *
 * App-level invariants (checked in index.ts):
 *   - `matches` non-empty → found projects → no refusal, no clarifyingQuestion
 *   - `refusal` present   → tool returned no_match or ineligible → matches must be empty
 *   - `clarifyingQuestion` present → eligibility-critical field unknown → agent asks, doesn't guess
 *
 * The Zod schema allows all three to be optional/empty — the application-level
 * gate in index.ts enforces the XOR invariant (same pattern as CoachOutputSchema).
 */
export const FinderOutputSchema = z.object({
  /**
   * Array of ranked project matches (empty when refusal or clarifyingQuestion is present).
   * Never contains an invented project — all entries come from searchProjects results.
   *
   * Defaults to `[]` (quick-kayinleong-100). The prompt asks for an empty array alongside a
   * refusal, a question or an answer, but a model that simply omits the key (Gemini in the
   * 2026-10-27 re-test) produced a valid refusal with next steps that failed this schema
   * outright, so the agent saw a bare sentence instead of the refusal card. `rows` defaults
   * the same way. `decodeFinderOutput` still requires a populated state, so `{}` is not a card.
   */
  matches: z.array(FinderMatchSchema).default([]),

  /**
   * Present ONLY when searchProjects returns no_match or ineligible.
   * Grounded refusal — the agent explains the result, never fabricates a match.
   */
  refusal: FinderRefusalSchema.optional(),

  /**
   * Present ONLY when eligibility-critical data (nationality/income) is unknown.
   * The agent asks rather than guesses (Pitfalls 23/36).
   * When present, matches must be empty and refusal must be absent.
   */
  clarifyingQuestion: z.string().min(1).optional(),

  /**
   * A conversational answer, in markdown, for when the agent asked ABOUT a project rather
   * than FOR a set of matches (quick-kayinleong-051).
   *
   * "tell me about Kensho @ Taman Desa, good for stay or rental?" is not a search — it is
   * a question about one known project. Before this field existed the model had only
   * matches/refusal/clarifyingQuestion to choose from, so it stuffed a full markdown essay
   * into `matches[0].rationale` and the agent saw a raw JSON envelope. Coach got a
   * greetings branch (quick-046) and Reply got a not-an-inbound branch (quick-047);
   * this is Finder's equivalent escape hatch.
   *
   * Still grounded: the answer may only describe projects the tools actually returned.
   * When present, `matches` must be empty and `refusal` absent.
   */
  answer: z.string().min(1).optional(),

  /**
   * The complete result table — SERVER-ATTACHED, never model-authored
   * (quick-kayinleong-085).
   *
   * The model is told to OMIT this field; whatever it writes is replaced by
   * `attachFinderRows`, exactly as `collateral` is replaced by `attachCollateral`
   * (quick-071). Rows come from the `searchProjects` tool result, so the table is complete
   * and stable even though the model only ever saw `MAX_MATCHES` of them.
   *
   * Defaults to `[]`, which makes an older persisted turn decode unchanged and renders the
   * MatchCard fallback rather than an empty table. `rows` alone is NOT a populated state
   * in `decodeFinderOutput` — the server only attaches rows to an envelope that already
   * decoded.
   */
  rows: z.array(FinderRowSchema).default([]),

  /**
   * One sheet per project the turn looked up with projectDetail, at most 3
   * (quick-kayinleong-103). SERVER-ATTACHED to an `answer`, like `rows`: the model is told
   * not to write the PIC, the WhatsApp group link or any document link. Optional, so an
   * older persisted turn decodes unchanged and shows the answer alone.
   */
  projectSheets: z.array(ProjectSheetSchema).max(3).optional(),

  /**
   * The layouts and detail sections of every table row, at most 100
   * (quick-kayinleong-106/108). SERVER-ATTACHED to a matches answer, like `rows`: the model is
   * told not to write layouts, sizes or prices, and anything it writes here is replaced.
   * Optional, so an older persisted turn decodes unchanged and shows no summaries block.
   */
  summaries: z.array(MatchSummarySchema).max(100).optional(),

  /**
   * The closing summary (quick-kayinleong-110), on every answer that follows a searchProjects
   * call: matches, or a refusal with or without alternatives. Optional: an older persisted
   * turn, or a model that omits it, decodes and renders without the summary box. A value that
   * is not an object is dropped rather than failing the envelope.
   */
  summary: FinderSummarySchema.optional().catch(undefined),
})

export type FinderOutput = z.infer<typeof FinderOutputSchema>
export type FinderMatch = z.infer<typeof FinderMatchSchema>
export type FinderRow = z.infer<typeof FinderRowSchema>
export type FinderRefusal = z.infer<typeof FinderRefusalSchema>
export type CollateralItem = z.infer<typeof CollateralItemSchema>
export type ProjectSheet = z.infer<typeof ProjectSheetSchema>
export type MatchSummary = z.infer<typeof MatchSummarySchema>
export type DetailSectionRow = z.infer<typeof DetailSectionSchema>
export type SummaryLayoutRow = z.infer<typeof SummaryLayoutSchema>
export type FinderSummary = z.infer<typeof FinderSummarySchema>
