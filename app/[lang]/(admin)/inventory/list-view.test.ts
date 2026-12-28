/**
 * app/[lang]/(admin)/inventory/list-view.test.ts
 *
 * Pure filter + sort tests for the inventory table (quick-kayinleong-116).
 */

import { describe, it, expect } from 'vitest'
import {
  DEFAULT_VIEW,
  applyListView,
  ariaSortFor,
  clearFilters,
  filterProjects,
  isFiltered,
  normalizeTenure,
  sortProjects,
  toggleSort,
  type ListView,
  type ViewProject,
} from './list-view'

function row(id: string, data: Partial<ViewProject> & { name: string }) {
  return {
    id,
    data: {
      status: 'active',
      priceValue: 800_000,
      tenure: 'Freehold',
      bedrooms: 3,
      ...data,
    } as ViewProject,
  }
}

const rows = [
  row('a', { name: 'Aster Hill', priceValue: 450_000, tenure: 'Leasehold 2114', bedrooms: 2 }),
  row('b', { name: 'Bukit Pavilion', priceValue: 1_000_000, tenure: 'Freehold', bedrooms: 3 }),
  row('c', { name: 'Cova Suites', status: 'sold_out', priceValue: 2_500_000, tenure: '99-year leasehold', bedrooms: 4 }),
  row('d', { name: 'Dorset Place', status: 'hidden', priceValue: 0, tenure: '', bedrooms: 0 }),
  row('e', { name: 'Eco Park', priceValue: 1_900_000, tenure: 'Malay reserve', bedrooms: 5 }),
  row('f', { name: 'Fern Court', status: undefined, priceValue: 500_000, tenure: 'freehold', bedrooms: 1 }),
]

const view = (patch: Partial<ListView>): ListView => ({ ...DEFAULT_VIEW, ...patch })
const ids = (items: typeof rows) => items.map((r) => r.id)

describe('normalizeTenure', () => {
  it('reads Leasehold with a year, or a different case, as Leasehold', () => {
    expect(normalizeTenure('Leasehold 2114')).toBe('leasehold')
    expect(normalizeTenure('99-year LEASEHOLD')).toBe('leasehold')
  })
  it('reads Freehold in any case', () => {
    expect(normalizeTenure('freehold')).toBe('freehold')
  })
  it('is unknown when neither word is present, or the value is empty or missing', () => {
    expect(normalizeTenure('Malay reserve')).toBe('unknown')
    expect(normalizeTenure('')).toBe('unknown')
    expect(normalizeTenure(undefined)).toBe('unknown')
  })
})

describe('filterProjects', () => {
  it('keeps every row for the default view', () => {
    expect(ids(filterProjects(rows, DEFAULT_VIEW))).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
  })

  it('filters by status, treating a missing status as hidden (as the table shows it)', () => {
    expect(ids(filterProjects(rows, view({ status: 'active' })))).toEqual(['a', 'b', 'e'])
    expect(ids(filterProjects(rows, view({ status: 'sold_out' })))).toEqual(['c'])
    expect(ids(filterProjects(rows, view({ status: 'hidden' })))).toEqual(['d', 'f'])
  })

  it('filters by normalised tenure', () => {
    expect(ids(filterProjects(rows, view({ tenure: 'freehold' })))).toEqual(['b', 'f'])
    expect(ids(filterProjects(rows, view({ tenure: 'leasehold' })))).toEqual(['a', 'c'])
    expect(ids(filterProjects(rows, view({ tenure: 'unknown' })))).toEqual(['d', 'e'])
  })

  it('filters by bedrooms, with 4+ open-ended and unknown counts matching only Any', () => {
    expect(ids(filterProjects(rows, view({ beds: '3' })))).toEqual(['b'])
    expect(ids(filterProjects(rows, view({ beds: '4plus' })))).toEqual(['c', 'e'])
    expect(ids(filterProjects(rows, view({ beds: '1' })))).toEqual(['f'])
    expect(ids(filterProjects(rows, view({ beds: 'any' })))).toContain('d')
    for (const beds of ['1', '2', '3', '4plus'] as const) {
      expect(ids(filterProjects(rows, view({ beds })))).not.toContain('d')
    }
  })

  it('filters by half-open price bands, with an unknown price matching only Any', () => {
    expect(ids(filterProjects(rows, view({ price: 'under500k' })))).toEqual(['a'])
    // RM 500,000 is in 500k-1M, RM 1,000,000 is in 1M-2M.
    expect(ids(filterProjects(rows, view({ price: '500k-1m' })))).toEqual(['f'])
    expect(ids(filterProjects(rows, view({ price: '1m-2m' })))).toEqual(['b', 'e'])
    expect(ids(filterProjects(rows, view({ price: 'over2m' })))).toEqual(['c'])
    for (const price of ['under500k', '500k-1m', '1m-2m', 'over2m'] as const) {
      expect(ids(filterProjects(rows, view({ price })))).not.toContain('d')
    }
  })

  it('combines the name search with the filters', () => {
    expect(ids(filterProjects(rows, view({ query: 'park', status: 'active' })))).toEqual(['e'])
    expect(ids(filterProjects(rows, view({ query: 'hill pavilion' })))).toEqual([])
  })
})

describe('sortProjects', () => {
  it('sorts by name ascending by default and descending when asked', () => {
    expect(ids(sortProjects(rows, DEFAULT_VIEW))).toEqual(['a', 'b', 'c', 'd', 'e', 'f'])
    expect(ids(sortProjects(rows, view({ sortDir: 'desc' })))).toEqual(['f', 'e', 'd', 'c', 'b', 'a'])
  })

  it('sorts by price and puts unknown prices last in both directions', () => {
    expect(ids(sortProjects(rows, view({ sortKey: 'price' })))).toEqual(['a', 'f', 'b', 'e', 'c', 'd'])
    expect(ids(sortProjects(rows, view({ sortKey: 'price', sortDir: 'desc' })))).toEqual(['c', 'e', 'b', 'f', 'a', 'd'])
  })

  it('sorts by bedrooms and puts unknown counts last in both directions', () => {
    expect(ids(sortProjects(rows, view({ sortKey: 'beds' })))).toEqual(['f', 'a', 'b', 'c', 'e', 'd'])
    expect(ids(sortProjects(rows, view({ sortKey: 'beds', sortDir: 'desc' })))).toEqual(['e', 'c', 'b', 'a', 'f', 'd'])
  })

  it('sorts by status (active, sold out, hidden), then by name', () => {
    expect(ids(sortProjects(rows, view({ sortKey: 'status' })))).toEqual(['a', 'b', 'e', 'c', 'd', 'f'])
  })

  it('compares names naturally and ignoring case', () => {
    const items = [row('1', { name: 'Tower 10' }), row('2', { name: 'tower 2' }), row('3', { name: 'Alpha' })]
    expect(ids(sortProjects(items, DEFAULT_VIEW))).toEqual(['3', '2', '1'])
  })

  it('does not mutate its input', () => {
    const copy = [...rows]
    sortProjects(rows, view({ sortKey: 'price', sortDir: 'desc' }))
    expect(rows).toEqual(copy)
  })
})

describe('applyListView', () => {
  it('filters over the whole list and then sorts the matches', () => {
    const out = applyListView(rows, view({ status: 'active', sortKey: 'price', sortDir: 'desc' }))
    expect(ids(out)).toEqual(['e', 'b', 'a'])
  })
})

describe('view helpers', () => {
  it('isFiltered is false for the default view and for a sort change, true for search or any filter', () => {
    expect(isFiltered(DEFAULT_VIEW)).toBe(false)
    expect(isFiltered(view({ sortKey: 'price', sortDir: 'desc' }))).toBe(false)
    expect(isFiltered(view({ query: '  ' }))).toBe(false)
    expect(isFiltered(view({ query: 'sky' }))).toBe(true)
    expect(isFiltered(view({ status: 'active' }))).toBe(true)
    expect(isFiltered(view({ tenure: 'freehold' }))).toBe(true)
    expect(isFiltered(view({ beds: '2' }))).toBe(true)
    expect(isFiltered(view({ price: 'over2m' }))).toBe(true)
  })

  it('clearFilters resets search and filters but keeps the sort', () => {
    const cleared = clearFilters(view({ query: 'x', status: 'hidden', tenure: 'unknown', beds: '4plus', price: 'over2m', sortKey: 'beds', sortDir: 'desc' }))
    expect(cleared).toEqual({ ...DEFAULT_VIEW, sortKey: 'beds', sortDir: 'desc' })
  })

  it('toggleSort flips the direction of the same column and starts a new column ascending', () => {
    expect(toggleSort(DEFAULT_VIEW, 'name').sortDir).toBe('desc')
    expect(toggleSort(view({ sortDir: 'desc' }), 'name').sortDir).toBe('asc')
    expect(toggleSort(view({ sortDir: 'desc' }), 'price')).toMatchObject({ sortKey: 'price', sortDir: 'asc' })
  })

  it('ariaSortFor reports ascending, descending or none', () => {
    expect(ariaSortFor(DEFAULT_VIEW, 'name')).toBe('ascending')
    expect(ariaSortFor(view({ sortDir: 'desc' }), 'name')).toBe('descending')
    expect(ariaSortFor(DEFAULT_VIEW, 'price')).toBe('none')
  })
})
