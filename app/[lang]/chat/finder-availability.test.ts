/**
 * quick-kayinleong-111: the Availability column of the Finder table.
 */
import { describe, it, expect } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import en from '@/src/i18n/messages/en.json'
import ms from '@/src/i18n/messages/ms.json'
import zh from '@/src/i18n/messages/zh.json'
import { MatchTable } from './match-table'
import type { FinderRow } from '@/src/agents/finder/schema'

const row = (id: string, extra: Partial<FinderRow> = {}): FinderRow => ({
  projectId: id,
  name: `Project ${id}`,
  priceValue: 900_000,
  bedrooms: 2,
  tenure: 'Freehold',
  locationText: 'Bangsar',
  vpStatus: false,
  bumiQuota: false,
  foreignEligible: true,
  sizeMinSqft: null,
  sizeMaxSqft: null,
  score: 0.5,
  ...extra,
})

function render(rows: FinderRow[], messages: unknown = en, locale = 'en'): string {
  return renderToStaticMarkup(
    createElement(NextIntlClientProvider, { locale, messages: messages as never } as never, createElement(MatchTable, { rows, matches: [] })),
  )
}

describe('MatchTable — Availability column', () => {
  it('has an Availability header right after Price', () => {
    const html = render([row('a', { availability: 'available' })])
    const price = html.indexOf('Price')
    const avail = html.indexOf('Availability')
    const size = html.indexOf('Size')
    expect(avail).toBeGreaterThan(price)
    expect(avail).toBeLessThan(size)
  })

  it('shows Available, Sold out, and the partly-sold-out note', () => {
    const html = render([
      row('a', { availability: 'available', soldOutLayouts: 14, layoutCount: 18 }),
      row('b', { availability: 'sold_out', soldOutLayouts: 5, layoutCount: 5 }),
      row('c', { availability: 'available' }),
    ])
    expect(html.match(/data-availability="available"/g)?.length).toBe(2)
    expect(html.match(/data-availability="sold_out"/g)?.length).toBe(1)
    expect(html).toContain('14 of 18 layouts sold out')
    expect(html.match(/data-slot="availability-partial"/g)?.length).toBe(1)
  })

  it('an older row without availability shows a dash, never a guess', () => {
    const html = render([row('old')])
    expect(html).not.toContain('data-availability=')
    expect(html).toContain('data-slot="availability-cell"')
  })

  it('renders in ms and zh with every new string present', () => {
    for (const [msgs, loc] of [[ms, 'ms'], [zh, 'zh']] as const) {
      const html = render([row('a', { availability: 'available', soldOutLayouts: 1, layoutCount: 6 }), row('b', { availability: 'sold_out' })], msgs, loc)
      const mt = (msgs as unknown as { chat: { matchTable: Record<string, string> } }).chat.matchTable
      expect(html).toContain(mt.availabilityHeader)
      expect(html).toContain(mt.availabilityAvailable)
      expect(html).toContain(mt.availabilitySoldOut)
      expect(html).not.toContain('chat.matchTable.')
    }
  })
})
