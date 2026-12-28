import { describe, it, expect } from 'vitest'
import { filterBySearch, searchTerms } from './list-search'

const docs = [
  { title: 'D2 New Agent Onboarding Guide' },
  { title: 'Sky Residences Price List' },
  { title: 'Majestic @ Kiara Reserve' },
]
const text = (d: { title: string }) => d.title

describe('searchTerms', () => {
  it('lower-cases and splits on whitespace', () => {
    expect(searchTerms('  Sky   RESIDENCES ')).toEqual(['sky', 'residences'])
  })
  it('is empty for a blank query', () => {
    expect(searchTerms('   ')).toEqual([])
  })
})

describe('filterBySearch', () => {
  it('returns the same array for a blank query', () => {
    expect(filterBySearch(docs, '  ', text)).toBe(docs)
  })
  it('matches case-insensitively as a substring', () => {
    expect(filterBySearch(docs, 'ONBOARD', text)).toEqual([docs[0]])
  })
  it('requires every word, in any order', () => {
    expect(filterBySearch(docs, 'list sky', text)).toEqual([docs[1]])
    expect(filterBySearch(docs, 'sky guide', text)).toEqual([])
  })
  it('searches the whole list, not a page of it', () => {
    const many = Array.from({ length: 142 }, (_, i) => ({ title: `Doc ${i}` }))
    many[141] = { title: 'Needle on the last page' }
    expect(filterBySearch(many, 'needle', text)).toEqual([many[141]])
  })
  it('returns nothing when no row matches', () => {
    expect(filterBySearch(docs, 'zzz', text)).toEqual([])
  })
})
