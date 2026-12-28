/**
 * app/[lang]/(admin)/inventory/list-view.ts
 *
 * Pure filter + sort logic for the inventory table (quick-kayinleong-116).
 *
 * The table holds every project (93 live) and paginates on the client, so search, filters and
 * sorting must all run over the WHOLE list BEFORE it is paginated; the page then slices the
 * result. This file is the single place that decides which rows match and in what order, so
 * it stays testable without React.
 *
 * Rules worth knowing:
 *   - Name search is the shared `filterBySearch` from `_lib/list-search` (every word, any order).
 *   - Tenure is normalised: "Leasehold 2114" and "99-year leasehold" both count as Leasehold;
 *     anything that names neither is Unknown (including an empty value).
 *   - Price bands are half-open [from, to): exactly RM 1,000,000 is in "1M to 2M".
 *   - A project with no price (0) or no bedroom count (0) matches ONLY "Any" for that filter,
 *     and is sorted LAST whichever way the column is sorted, so unknowns never crowd the top.
 */

import { filterBySearch } from '../../_lib/list-search'

// ─── Types ──────────────────────────────────────────────────────────────────────

export type StatusFilter = 'all' | 'active' | 'sold_out' | 'hidden'
export type TenureFilter = 'all' | 'freehold' | 'leasehold' | 'unknown'
export type BedsFilter = 'any' | '1' | '2' | '3' | '4plus'
export type PriceFilter = 'any' | 'under500k' | '500k-1m' | '1m-2m' | 'over2m'
export type SortKey = 'name' | 'price' | 'beds' | 'status'
export type SortDir = 'asc' | 'desc'

export interface ListView {
  query: string
  status: StatusFilter
  tenure: TenureFilter
  beds: BedsFilter
  price: PriceFilter
  sortKey: SortKey
  sortDir: SortDir
}

/** The fields of a project row the view reads. */
export interface ViewProject {
  name: string
  status?: 'active' | 'sold_out' | 'hidden'
  priceValue: number
  tenure: string
  bedrooms: number
}

export const DEFAULT_VIEW: ListView = {
  query: '',
  status: 'all',
  tenure: 'all',
  beds: 'any',
  price: 'any',
  sortKey: 'name',
  sortDir: 'asc',
}

export const STATUS_FILTERS: StatusFilter[] = ['all', 'active', 'sold_out', 'hidden']
export const TENURE_FILTERS: TenureFilter[] = ['all', 'freehold', 'leasehold', 'unknown']
export const BEDS_FILTERS: BedsFilter[] = ['any', '1', '2', '3', '4plus']
export const PRICE_FILTERS: PriceFilter[] = ['any', 'under500k', '500k-1m', '1m-2m', 'over2m']

// ─── Normalisers ────────────────────────────────────────────────────────────────

/** Freehold / Leasehold / Unknown from a free-text tenure ("Leasehold 2114" is Leasehold). */
export function normalizeTenure(raw: string | undefined | null): 'freehold' | 'leasehold' | 'unknown' {
  const text = (raw ?? '').toLowerCase()
  if (text.includes('freehold')) return 'freehold'
  if (text.includes('leasehold')) return 'leasehold'
  return 'unknown'
}

/** Half-open [from, to) bounds of each price band, in RM. */
const PRICE_BANDS: Record<Exclude<PriceFilter, 'any'>, [number, number]> = {
  under500k: [0, 500_000],
  '500k-1m': [500_000, 1_000_000],
  '1m-2m': [1_000_000, 2_000_000],
  over2m: [2_000_000, Number.POSITIVE_INFINITY],
}

function matchesPrice(priceValue: number, filter: PriceFilter): boolean {
  if (filter === 'any') return true
  if (!(priceValue > 0)) return false // no price: only "Any" matches
  const [from, to] = PRICE_BANDS[filter]
  return priceValue >= from && priceValue < to
}

function matchesBeds(bedrooms: number, filter: BedsFilter): boolean {
  if (filter === 'any') return true
  if (!(bedrooms > 0)) return false // unknown count: only "Any" matches
  if (filter === '4plus') return bedrooms >= 4
  return bedrooms === Number(filter)
}

// ─── Filtering ──────────────────────────────────────────────────────────────────

/** True when the view narrows the list at all (search or any filter set). Sorting does not count. */
export function isFiltered(view: ListView): boolean {
  return (
    view.query.trim() !== '' ||
    view.status !== 'all' ||
    view.tenure !== 'all' ||
    view.beds !== 'any' ||
    view.price !== 'any'
  )
}

/** The view with every filter and the search cleared, keeping the current sort. */
export function clearFilters(view: ListView): ListView {
  return { ...view, query: '', status: 'all', tenure: 'all', beds: 'any', price: 'any' }
}

/** Rows that pass the search and every filter, in their original order. */
export function filterProjects<T extends { data: ViewProject }>(items: T[], view: ListView): T[] {
  const searched = filterBySearch(items, view.query, (p) => p.data.name)
  return searched.filter(({ data }) => {
    // A missing status reads as Hidden in the table (StatusBadge), so it filters as Hidden too.
    if (view.status !== 'all' && (data.status ?? 'hidden') !== view.status) return false
    if (view.tenure !== 'all' && normalizeTenure(data.tenure) !== view.tenure) return false
    if (!matchesBeds(data.bedrooms, view.beds)) return false
    if (!matchesPrice(data.priceValue, view.price)) return false
    return true
  })
}

// ─── Sorting ────────────────────────────────────────────────────────────────────

const STATUS_ORDER: Record<string, number> = { active: 0, sold_out: 1, hidden: 2 }

function compareName(a: string, b: string): number {
  return a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' })
}

/**
 * A new array sorted by the view's key and direction. Equal rows fall back to name ascending, so
 * the order is stable and predictable. Rows with an unknown price / bedroom count go last in
 * both directions.
 */
export function sortProjects<T extends { data: ViewProject }>(items: T[], view: ListView): T[] {
  const dir = view.sortDir === 'asc' ? 1 : -1

  const compare = (a: T, b: T): number => {
    const byName = compareName(a.data.name, b.data.name)
    switch (view.sortKey) {
      case 'name':
        return dir * byName
      case 'status': {
        const d = (STATUS_ORDER[a.data.status ?? 'hidden'] ?? 3) - (STATUS_ORDER[b.data.status ?? 'hidden'] ?? 3)
        return d !== 0 ? dir * d : byName
      }
      case 'price':
      case 'beds': {
        const av = view.sortKey === 'price' ? a.data.priceValue : a.data.bedrooms
        const bv = view.sortKey === 'price' ? b.data.priceValue : b.data.bedrooms
        const aKnown = av > 0
        const bKnown = bv > 0
        if (aKnown !== bKnown) return aKnown ? -1 : 1 // unknown last, whichever the direction
        const d = av - bv
        return d !== 0 ? dir * d : byName
      }
    }
  }

  return [...items].sort(compare)
}

/** Filter, then sort. Pagination comes after this. */
export function applyListView<T extends { data: ViewProject }>(items: T[], view: ListView): T[] {
  return sortProjects(filterProjects(items, view), view)
}

/**
 * The view after the user clicks a column header: the same column flips direction, a new
 * column starts ascending.
 */
export function toggleSort(view: ListView, key: SortKey): ListView {
  if (view.sortKey === key) {
    return { ...view, sortDir: view.sortDir === 'asc' ? 'desc' : 'asc' }
  }
  return { ...view, sortKey: key, sortDir: 'asc' }
}

/** The `aria-sort` value of a column header. */
export function ariaSortFor(view: ListView, key: SortKey): 'ascending' | 'descending' | 'none' {
  if (view.sortKey !== key) return 'none'
  return view.sortDir === 'asc' ? 'ascending' : 'descending'
}
