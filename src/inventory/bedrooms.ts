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
 *   - `bedroomFit`: does this project offer exactly N bedrooms, at what price, or is it sold out
 *     (D2, D3, D4).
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
  sizeSqft: number | null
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
  Partial<Pick<UnitTypeEntry, 'sizeSqft' | 'priceMinRM' | 'grossMinRM'>>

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

/**
 * Does this project offer EXACTLY `n` bedrooms, and at what price? (D2, D3, D4, D7)
 *
 * `projectFromRM` is the project's from price when it is a real stated or layout price, never a
 * psf estimate (the caller decides), used only when the project states a bedroom count but no
 * layout does.
 *
 *   - Some layout states bedrooms: layouts with `bedrooms === n` decide. One not sold out is
 *     `available` (the cheapest priced one gives `priceRM` and `layout`; none priced gives
 *     null). All sold out is `sold_out`. None is `not_offered`.
 *   - No layout states bedrooms: a range parsed from the raw text decides (`available` with no
 *     price when it includes n, `not_offered` when it does not); else the project `bedrooms`
 *     (equal to n: `available` at the from price; above n: `not_offered`); else `unknown`.
 */
export function bedroomFit(
  doc: Pick<ProjectDoc, 'unitTypes' | 'bedrooms'>,
  n: number,
  projectFromRM: number | null,
): BedroomFit {
  const layouts = layoutsOf(doc)

  if (layouts.some((u) => finiteOrNull(u.bedrooms) !== null)) {
    const ofN = layouts.filter((u) => u.bedrooms === n)
    if (ofN.length === 0) return { status: 'not_offered' }
    const open = ofN.filter((u) => u.soldOut !== true)
    if (open.length === 0) {
      return { status: 'sold_out', soldOutLabels: ofN.map((u) => cleanLabel(u.label)).filter((l) => l.length > 0) }
    }
    let best: { u: LayoutLike; price: number } | null = null
    for (const u of open) {
      const price = positiveOrNull(u.priceMinRM) ?? positiveOrNull(u.grossMinRM)
      if (price !== null && (best === null || price < best.price)) best = { u, price }
    }
    if (best === null) return { status: 'available', priceRM: null, layout: null, source: 'layouts' }
    return {
      status: 'available',
      priceRM: best.price,
      layout: {
        label: cleanLabel(best.u.label),
        bedrooms: n,
        bedroomsText: `${n}${hasPlusOne(best.u) ? '+1' : ''}`,
        priceRM: best.price,
        sizeSqft: positiveOrNull(best.u.sizeSqft),
      },
      source: 'layouts',
    }
  }

  const range = rawRangeOf(layouts)
  if (range !== null) {
    return range.min <= n && n <= range.max
      ? { status: 'available', priceRM: null, layout: null, source: 'range' }
      : { status: 'not_offered' }
  }

  const project = finiteOrNull(doc.bedrooms)
  if (project !== null && project > 0) {
    if (project === n) return { status: 'available', priceRM: projectFromRM, layout: null, source: 'project' }
    if (project > n) return { status: 'not_offered' }
  }
  return { status: 'unknown' }
}
