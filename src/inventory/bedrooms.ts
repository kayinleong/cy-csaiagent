/**
 * Bedroom helpers for the Finder (quick-kayinleong-113). Pure: no Firestore, no embedding, and
 * only TYPES from `@/src/firebase/collections`.
 *
 * WHY THIS EXISTS. `ProjectDoc.bedrooms` is a project MINIMUM (the smallest layout) and
 * `priceValue` is a "from" price (the cheapest layout of any size). Neither describes a 3-bed
 * unit, so a search for "3 bedroom under RM1m" that read them listed Royal Suites (from RM630k,
 * a Suite) as a 3-bed match. The real answer lives in the layouts (`unitTypes`), or, for a
 * project whose sheet row states a range, in the layout's `raw` text.
 *
 *   - `parseBedroomRange`: a range such as "1 bedroom up to 4+1 bedroom" read from `raw` (D7).
 *   - `bedroomsText`: the Beds column text, "1–3+1" (D7).
 *   - `bedroomFit`: does this project offer exactly N bedrooms (or any count in a set such as
 *     "2 or 3"), at what price, or is it sold out (D2, D3, D4; quick-kayinleong-117 F1/F2).
 *
 * D2: a request for N bedrooms matches `bedrooms === N` exactly. A "3+1" is stored as 3 and so
 * counts for 3. A 4-bed never counts for a 3-bed request, and neither does a 2-bed.
 * D3: a layout is sold out only when the sheet says so (`soldOut: true`). No price is not sold out.
 */

import type { ProjectDoc, UnitTypeEntry } from '@/src/firebase/collections'

/** A bedroom range, "1 bedroom up to 4+1 bedroom" = { min: 1, max: 4, plusOne: true }. */
export interface BedroomRange {
  min: number
  max: number
  /** True when a "+1" follows the top count. */
  plusOne: boolean
}

/** The cheapest available layout of the requested bedroom count, with its own price. */
export interface BedroomLayout {
  /** Stored unitTypes label, whitespace-collapsed, at most 60 characters ('Type M2'). */
  label: string
  /** The requested count (a 3+1 is stored as 3). */
  bedrooms: number
  /** '3' or '3+1': the "+1" test of D7 applied to THIS layout's label and raw text. */
  bedroomsText: string
  /** The layout's own price: positive priceMinRM, else positive grossMinRM. Never an estimate. */
  priceRM: number
  /**
   * The layout's own top price (quick-kayinleong-117, F2): positive priceMaxRM, else positive
   * grossMaxRM, never below `priceRM`. null when the layout states no top price.
   */
  priceMaxRM: number | null
  sizeSqft: number | null
}

/**
 * The bedroom counts a request accepts (quick-kayinleong-117, F1): "3" is { min: 3, max: 3 },
 * "2 or 3" and "2-3" are { min: 2, max: 3 }.
 */
export interface BedroomSet {
  min: number
  max: number
}

/** The budget a layout is checked against (quick-kayinleong-117, F2). null = that side is open. */
export interface BedroomBudget {
  priceMin: number | null
  priceMax: number | null
}

export interface BedroomFitOptions {
  /** The project's top price when it is a real stated or layout price (never a psf estimate). */
  projectTopRM?: number | null
  /** The budget; absent or fully open leaves the layout choice exactly as before 117. */
  budget?: BedroomBudget
}

export type BedroomFit =
  | {
      status: 'available'
      /** The n-bed price when it comes from a layout or the project from price; null when unpriced. */
      priceRM: number | null
      layout: BedroomLayout | null
      source: 'layouts' | 'range' | 'project'
    }
  | { status: 'sold_out'; soldOutLabels: string[] }
  | { status: 'not_offered' }
  /**
   * Priced layouts of the requested count exist, and every one tops out below the budget floor
   * (quick-kayinleong-117, F2). Never a match and never a closest option.
   */
  | { status: 'below_budget' }
  | { status: 'unknown' }

const MAX_LABEL_CHARS = 60
const EN_DASH = '\u2013'

/**
 * The "+1" test (D7, amended by the orchestrator after planning). `3+1`, `4 + 1`, and the
 * sheet's `3 Bedroom + 1` / `3 Bedrooms + 1+1` spellings. A "1+1" layout is still stored as 1
 * bedroom; only the layout at the top bedroom count decides the "+1" in `bedroomsText`.
 */
const PLUS_ONE = /\d\s*\+\s*1|\bbed(?:room)?s?\s*\+\s*1\b/i

/**
 * "<a> [bedroom word] (up to | to | - | –) <b>[+1] <bedroom word>". The first number must not
 * continue a longer number or a decimal ("605-2803sqft" and "RM 6.4mil" are not ranges), and
 * the closing bedroom word is required, so "2 to 3 bathrooms" is not one either.
 */
const RANGE =
  /(?<![\d.])(\d{1,2})\s*(?:bed(?:room)?s?|br|rooms?)?\s*(?:up\s+to|to|-|–|—)\s*(\d{1,2})(\s*\+\s*1)?\s*(?:bed(?:room)?s?|br|rooms?)\b/gi

const MAX_RANGE_BEDROOMS = 10

function positiveOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : null
}

function finiteOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null
}

/** The first valid bedroom range in `raw`, or null. Never throws on a non-string. */
export function parseBedroomRange(raw: unknown): BedroomRange | null {
  if (typeof raw !== 'string') return null
  for (const m of raw.matchAll(RANGE)) {
    const min = Number(m[1])
    const max = Number(m[2])
    if (min < 0 || max > MAX_RANGE_BEDROOMS || min > max) continue
    return { min, max, plusOne: m[3] !== undefined }
  }
  return null
}

type LayoutLike = Pick<UnitTypeEntry, 'label' | 'raw' | 'bedrooms' | 'soldOut'> &
  Partial<Pick<UnitTypeEntry, 'sizeSqft' | 'priceMinRM' | 'priceMaxRM' | 'grossMinRM' | 'grossMaxRM'>>

/** The usable layout entries: objects only, so a malformed stored value never throws. */
function layoutsOf(doc: Pick<ProjectDoc, 'unitTypes'>): LayoutLike[] {
  const units: unknown = doc.unitTypes
  return Array.isArray(units) ? units.filter((u): u is LayoutLike => u !== null && typeof u === 'object') : []
}

/** Does this layout's label or raw text carry a "+1"? */
function hasPlusOne(u: Pick<UnitTypeEntry, 'label' | 'raw'>): boolean {
  return PLUS_ONE.test(typeof u.label === 'string' ? u.label : '') || PLUS_ONE.test(typeof u.raw === 'string' ? u.raw : '')
}

function cleanLabel(label: unknown): string {
  return typeof label === 'string' ? label.replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL_CHARS) : ''
}

function formatRange(min: number, max: number, plusOne: boolean): string {
  const top = `${max}${plusOne ? '+1' : ''}`
  return min === max ? top : `${min}${EN_DASH}${top}`
}

/** The range stated in the layouts' raw text: available layouts first, then all (D7). */
function rawRangeOf(layouts: LayoutLike[]): BedroomRange | null {
  const ranges = (list: LayoutLike[]) =>
    list.map((u) => parseBedroomRange(u.raw)).filter((r): r is BedroomRange => r !== null)
  let found = ranges(layouts.filter((u) => u.soldOut !== true))
  if (found.length === 0) found = ranges(layouts)
  if (found.length === 0) return null
  const min = Math.min(...found.map((r) => r.min))
  const max = Math.max(...found.map((r) => r.max))
  return { min, max, plusOne: found.some((r) => r.max === max && r.plusOne) }
}

/**
 * The Beds column text (D7): "1–3+1", or "3+1" when min equals max, from the layouts.
 *
 * Basis: layouts that state 1 or more bedrooms and are not sold out, else all such layouts.
 * With no layout stating bedrooms at all, a range parsed from the layouts' raw text
 * ("1 bedroom up to 4+1 bedroom" gives "1–4+1"). Otherwise the project `bedrooms` when it is
 * above 0. `null` when nothing says: the table then shows an em dash.
 */
export function bedroomsText(doc: Pick<ProjectDoc, 'unitTypes' | 'bedrooms'>): string | null {
  const layouts = layoutsOf(doc)
  const stated = layouts.filter((u) => (finiteOrNull(u.bedrooms) ?? 0) >= 1)
  const basis = stated.filter((u) => u.soldOut !== true)
  const used = basis.length > 0 ? basis : stated
  if (used.length > 0) {
    const counts = used.map((u) => u.bedrooms as number)
    const min = Math.min(...counts)
    const max = Math.max(...counts)
    const plusOne = used.some((u) => u.bedrooms === max && hasPlusOne(u))
    return formatRange(min, max, plusOne)
  }
  if (!layouts.some((u) => finiteOrNull(u.bedrooms) !== null)) {
    const range = rawRangeOf(layouts)
    if (range !== null) return formatRange(range.min, range.max, range.plusOne)
  }
  const project = finiteOrNull(doc.bedrooms)
  return project !== null && project > 0 ? String(project) : null
}

/** A bedroom count or a set, as a `{min, max}` set. */
function asSet(n: number | BedroomSet): BedroomSet {
  return typeof n === 'number' ? { min: n, max: n } : n
}

interface PricedLayout {
  u: LayoutLike
  lo: number
  hi: number
}

/**
 * The top of a layout's price range, from the same basis as its from-price
 * (quick-kayinleong-117): the nett top when a nett from-price exists, otherwise the gross
 * top. null when the layout states no top. Mixing a nett "from" with a gross "to" would
 * overstate the range.
 */
function layoutTop(u: Partial<Pick<UnitTypeEntry, 'priceMinRM' | 'priceMaxRM' | 'grossMinRM' | 'grossMaxRM'>>): number | null {
  if (positiveOrNull(u.priceMinRM) !== null) return positiveOrNull(u.priceMaxRM)
  return positiveOrNull(u.grossMaxRM)
}

/**
 * Does this project offer EXACTLY the requested bedroom count(s), and at what price?
 * (D2, D3, D4, D7; quick-kayinleong-117 F1, F2)
 *
 * `n` is one count or a set `{min, max}` ("2 or 3"). A layout counts when `min <= bedrooms <=
 * max`. `projectFromRM` is the project's from price when it is a real stated or layout price,
 * never a psf estimate (the caller decides), used only when the project states a bedroom count
 * but no layout does.
 *
 *   - Some layout states bedrooms: layouts in the set decide. One not sold out is `available`;
 *     all sold out is `sold_out`; none is `not_offered`.
 *   - Layout choice (F2). Each priced layout has the range lo = priceMinRM ?? grossMinRM to hi =
 *     priceMaxRM ?? grossMaxRM ?? lo. With a budget it FITS when `hi >= priceMin` and `lo <=
 *     priceMax`. The cheapest fitting layout whose lo is inside the budget is chosen, else the
 *     cheapest one that straddles the floor. With no fit: `available` with the cheapest layout
 *     above the budget (the caller places it as over budget), else, when every priced layout
 *     tops out below the floor, `below_budget`. No budget: the cheapest priced layout, as before.
 *     An unpriced available layout and no priced one that fits or is over: `available` with a
 *     null price.
 *   - No layout states bedrooms: a range parsed from the raw text decides (`available` with no
 *     price when it intersects the set, `not_offered` when it does not); else the project
 *     `bedrooms` (inside the set: `available` at the from price, judged against the project
 *     [from, top] range; above max: `not_offered`); else `unknown`.
 */
export function bedroomFit(
  doc: Pick<ProjectDoc, 'unitTypes' | 'bedrooms'>,
  n: number | BedroomSet,
  projectFromRM: number | null,
  options: BedroomFitOptions = {},
): BedroomFit {
  const set = asSet(n)
  const inSet = (count: number) => set.min <= count && count <= set.max
  const floor = options.budget?.priceMin ?? 0
  const cap = options.budget?.priceMax ?? Number.POSITIVE_INFINITY
  const layouts = layoutsOf(doc)

  if (layouts.some((u) => finiteOrNull(u.bedrooms) !== null)) {
    const ofN = layouts.filter((u) => typeof u.bedrooms === 'number' && Number.isFinite(u.bedrooms) && inSet(u.bedrooms))
    if (ofN.length === 0) return { status: 'not_offered' }
    const open = ofN.filter((u) => u.soldOut !== true)
    if (open.length === 0) {
      return { status: 'sold_out', soldOutLabels: ofN.map((u) => cleanLabel(u.label)).filter((l) => l.length > 0) }
    }
    const priced: PricedLayout[] = []
    for (const u of open) {
      // quick-kayinleong-117: a range never mixes NETT and GROSS. A nett from-price takes the
      // nett top (or itself); only a layout with no nett price falls back to the gross pair.
      const top = layoutTop(u)
      const lo = positiveOrNull(u.priceMinRM) ?? positiveOrNull(u.grossMinRM)
      if (lo === null) continue
      priced.push({ u, lo, hi: Math.max(lo, top ?? lo) })
    }
    const cheapest = (list: PricedLayout[]) => list.reduce((a, b) => (b.lo < a.lo ? b : a))

    let chosen: PricedLayout | null = null
    const fitting = priced.filter((p) => p.hi >= floor && p.lo <= cap)
    if (fitting.length > 0) {
      const inside = fitting.filter((p) => p.lo >= floor)
      chosen = cheapest(inside.length > 0 ? inside : fitting)
    } else if (priced.length > 0) {
      const over = priced.filter((p) => p.lo > cap)
      if (over.length > 0) chosen = cheapest(over)
      else if (priced.length === open.length) return { status: 'below_budget' }
      // else: every priced layout tops out below the floor and an unpriced one could fit.
    }
    if (chosen === null) return { status: 'available', priceRM: null, layout: null, source: 'layouts' }
    const top = layoutTop(chosen.u)
    return {
      status: 'available',
      priceRM: chosen.lo,
      layout: {
        label: cleanLabel(chosen.u.label),
        bedrooms: chosen.u.bedrooms as number,
        bedroomsText: `${chosen.u.bedrooms as number}${hasPlusOne(chosen.u) ? '+1' : ''}`,
        priceRM: chosen.lo,
        priceMaxRM: top !== null ? Math.max(top, chosen.lo) : null,
        sizeSqft: positiveOrNull(chosen.u.sizeSqft),
      },
      source: 'layouts',
    }
  }

  const range = rawRangeOf(layouts)
  if (range !== null) {
    return range.min <= set.max && set.min <= range.max
      ? { status: 'available', priceRM: null, layout: null, source: 'range' }
      : { status: 'not_offered' }
  }

  const project = finiteOrNull(doc.bedrooms)
  if (project !== null && project > 0) {
    if (inSet(project)) {
      // The project minimum is in the set, so the cheapest unit is a requested-count one. Judge it
      // by the project [from, top] range (F2); a project with no from price stays unpriced.
      if (projectFromRM !== null && options.budget !== undefined) {
        const top = Math.max(options.projectTopRM ?? projectFromRM, projectFromRM)
        if (top < floor) return { status: 'below_budget' }
      }
      return { status: 'available', priceRM: projectFromRM, layout: null, source: 'project' }
    }
    if (project > set.max) return { status: 'not_offered' }
  }
  return { status: 'unknown' }
}
