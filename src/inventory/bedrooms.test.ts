/**
 * Bedroom helpers: pure unit tests, no mocks (quick-kayinleong-113, D2/D4/D7).
 *
 * Fixtures mirror the live records in RESEARCH-data.md (Royal Suites, DC Residensi, Pavilion
 * Damansara Heights, Exsim, Serene Kwasa Damansara). `bedrooms` is a project MINIMUM, never
 * the bedroom count of a given unit, so every answer here is read from the layouts.
 */

import { describe, it, expect } from 'vitest'
import { bedroomFit, bedroomsText, parseBedroomRange } from '@/src/inventory/bedrooms'

const u = (o: Record<string, unknown>) => ({
  label: 'L',
  sizeSqft: null,
  bedrooms: null,
  priceMinRM: null,
  priceMaxRM: null,
  raw: 'r',
  ...o,
})

// Royal Suites(RC): suites carry bedrooms null, J1 is 1+1 (stored 1), M2 is the only 3-bed.
const ROYAL = {
  bedrooms: 1,
  unitTypes: [
    u({ label: 'Type S1 (Suite)', priceMinRM: 630_000, priceMaxRM: 959_000 }),
    u({ label: 'Type J1 (1+1)', bedrooms: 1, priceMinRM: 956_000, priceMaxRM: 1_400_000, raw: 'Type J1: 635 sqft | 1+1 Bedrooms' }),
    u({ label: 'Type J3', bedrooms: 2, priceMinRM: 1_200_000 }),
    u({ label: 'Type M1 (2+1)', bedrooms: 2, priceMinRM: 1_730_000 }),
    u({
      label: 'Type  M2',
      bedrooms: 3,
      sizeSqft: 1550,
      priceMinRM: 2_400_000,
      priceMaxRM: 3_320_000,
      raw: 'Type M2: 1,550 sqft | 3+1 Bedrooms | Nett: RM2.4mil - RM3.32mil',
    }),
    u({ label: 'Type DK1 (Dual Key)', priceMinRM: 2_240_000 }),
  ],
}

// DC Residensi: C1 and E1 sold out, E2 is 3+1 with no price and no sold-out flag (D3).
const DC_E2 = u({
  label: 'Type E2',
  bedrooms: 3,
  sizeSqft: 2982,
  raw: 'Type E2: 2982 Sqft | 277 Sqm | 3 Bedroom + 1',
})
const DC = {
  bedrooms: 1,
  unitTypes: [
    u({ label: 'Type S1', bedrooms: 1, priceMinRM: 1_200_000, raw: 'Type S1: 904 Sqft | 1 Bedroom' }),
    u({ label: 'Type A3', bedrooms: 1, priceMinRM: 1_360_000, raw: 'Type A3: 1,194 Sqft | 1 Bedroom + 1' }),
    u({ label: 'Type B1', bedrooms: 2, soldOut: true }),
    u({ label: 'Type C1', bedrooms: 3, soldOut: true, raw: 'Type C1: 2,077 Sqft | 3 Bedrooms + 1' }),
    u({ label: 'Type E1', bedrooms: 3, soldOut: true, raw: 'Type E1: size not confirmed | 3 Bedrooms + 1+1' }),
    DC_E2,
  ],
}
const DC_NO_E2 = { bedrooms: 1, unitTypes: DC.unitTypes.filter((l) => l.label !== 'Type E2') }

// Pavilion Damansara Heights: one 'Phase 1' layout, no per-layout bedrooms, a range in `raw`.
const PAVILION = {
  bedrooms: 0,
  unitTypes: [
    u({
      label: 'Phase 1',
      priceMinRM: 930_000,
      priceMaxRM: 6_400_000,
      raw: 'Phase 1: size not confirmed | 1 bedroom up to 4+1 bedroom | Nett: RM 930k-6.4mil | Gross not confirmed',
    }),
  ],
}
const EXSIM = { bedrooms: 0, unitTypes: undefined }
const SERENE = { bedrooms: 4, unitTypes: undefined }

describe('parseBedroomRange (D7)', () => {
  it('reads "1 bedroom up to 4+1 bedroom" with its "+1"', () => {
    expect(
      parseBedroomRange('Phase 1: size not confirmed | 1 bedroom up to 4+1 bedroom | Nett: RM 930k-6.4mil'),
    ).toEqual({ min: 1, max: 4, plusOne: true })
  })

  it('reads "2 to 3 bedrooms" and "2-4 BR"', () => {
    expect(parseBedroomRange('2 to 3 bedrooms')).toEqual({ min: 2, max: 3, plusOne: false })
    expect(parseBedroomRange('2-4 BR')).toEqual({ min: 2, max: 4, plusOne: false })
  })

  it('returns null for everything that is not a bedroom range', () => {
    for (const raw of [
      '605-2803sqft',
      'Nett: RM 930k-6.4mil',
      '3+1 Bedrooms', // a single count
      'Type A: 485sft | 1 flexi room 1 bath',
      '2 to 3 bathrooms',
      '5-4 bedrooms', // inverted
    ]) {
      expect(parseBedroomRange(raw), raw).toBeNull()
    }
    expect(parseBedroomRange(undefined)).toBeNull()
    expect(parseBedroomRange(42)).toBeNull()
    expect(parseBedroomRange(null)).toBeNull()
  })
})

describe('bedroomsText (D7)', () => {
  it('Royal-like: layouts 1 to 3, the top layout is a 3+1', () => {
    expect(bedroomsText(ROYAL)).toBe('1–3+1')
  })

  it('Pavilion-like: no layout bedrooms, so the range is parsed from the raw text', () => {
    expect(bedroomsText(PAVILION)).toBe('1–4+1')
  })

  it('DC-like: "3 Bedroom + 1" on the top available layout reads as a +1 (D7 amended)', () => {
    // The amended regex catches the sheet's "N Bedroom(s) + 1" spelling. Only the layout at
    // the MAX bedroom count decides it, so the 1+1 on Type A3 adds nothing.
    expect(bedroomsText(DC)).toBe('1–3+1')
  })

  it('a "1+1" layout still reads as 1 bedroom: only the max layout decides the +1', () => {
    expect(
      bedroomsText({
        bedrooms: 1,
        unitTypes: [
          u({ label: 'Type A (1+1)', bedrooms: 1, raw: '1+1 Bedrooms' }),
          u({ label: 'Type B', bedrooms: 2, raw: '2 Bedrooms' }),
        ],
      }),
    ).toBe('1–2')
    expect(bedroomsText({ bedrooms: 1, unitTypes: [u({ label: 'A (1+1)', bedrooms: 1, raw: '1+1 Bedrooms' })] })).toBe('1+1')
  })

  it('Serene-like: no layouts, project bedrooms 4', () => {
    expect(bedroomsText(SERENE)).toBe('4')
  })

  it('Exsim-like: bedrooms 0 and no layouts is null', () => {
    expect(bedroomsText(EXSIM)).toBeNull()
  })

  it('a project whose layouts are all sold out uses all layouts', () => {
    expect(
      bedroomsText({
        bedrooms: 2,
        unitTypes: [u({ bedrooms: 2, soldOut: true }), u({ bedrooms: 3, soldOut: true, raw: '3 Bedrooms' })],
      }),
    ).toBe('2–3')
  })

  it('min equal to max with a "+1" label reads "3+1"', () => {
    expect(bedroomsText({ bedrooms: 3, unitTypes: [u({ label: 'Type A', bedrooms: 3, raw: '3+1 Bedrooms' })] })).toBe('3+1')
  })

  it('the separator is an en dash (U+2013)', () => {
    expect(bedroomsText(ROYAL)!.includes('\u2013')).toBe(true)
    expect(bedroomsText(ROYAL)!.includes('-')).toBe(false)
  })
})

describe('bedroomFit (D2, D3, D4, D7)', () => {
  it('Royal-like, 3: the M2 layout, priced, from the layouts', () => {
    expect(bedroomFit(ROYAL, 3, 630_000)).toEqual({
      status: 'available',
      priceRM: 2_400_000,
      layout: { label: 'Type M2', bedrooms: 3, bedroomsText: '3+1', priceRM: 2_400_000, sizeSqft: 1550 },
      source: 'layouts',
    })
  })

  it('Royal-like, 1: the J1 price; the suites with bedrooms null are ignored', () => {
    const fit = bedroomFit(ROYAL, 1, 630_000)
    expect(fit.status).toBe('available')
    if (fit.status === 'available') {
      expect(fit.priceRM).toBe(956_000)
      expect(fit.layout?.label).toBe('Type J1 (1+1)')
      // A 1+1 reads as 1 bedroom for the count, but its own text still says "1+1".
      expect(fit.layout?.bedrooms).toBe(1)
    }
  })

  it('Royal-like, 4: not offered', () => {
    expect(bedroomFit(ROYAL, 4, 630_000)).toEqual({ status: 'not_offered' })
  })

  it('DC-like, 3: E2 is not flagged sold out, so it is available with no price (D3)', () => {
    expect(bedroomFit(DC, 3, 1_200_000)).toEqual({ status: 'available', priceRM: null, layout: null, source: 'layouts' })
  })

  it('DC-like without E2, 3: sold out, naming the layouts', () => {
    expect(bedroomFit(DC_NO_E2, 3, 1_200_000)).toEqual({ status: 'sold_out', soldOutLabels: ['Type C1', 'Type E1'] })
  })

  it('Pavilion-like: the raw range decides (3 in, 5 out)', () => {
    expect(bedroomFit(PAVILION, 3, 930_000)).toEqual({ status: 'available', priceRM: null, layout: null, source: 'range' })
    expect(bedroomFit(PAVILION, 5, 930_000)).toEqual({ status: 'not_offered' })
  })

  it('Exsim-like, 3: unknown', () => {
    expect(bedroomFit(EXSIM, 3, null)).toEqual({ status: 'unknown' })
  })

  it('Serene-like, 3: not offered, a 4+1 never counts for a 3-bed (D2)', () => {
    expect(bedroomFit(SERENE, 3, null)).toEqual({ status: 'not_offered' })
  })

  it('project bedrooms equal to n with no layouts: available at the from price', () => {
    expect(bedroomFit({ bedrooms: 3, unitTypes: [] }, 3, 800_000)).toEqual({
      status: 'available',
      priceRM: 800_000,
      layout: null,
      source: 'project',
    })
  })

  it('project bedrooms below n with no layouts and no range: unknown', () => {
    expect(bedroomFit({ bedrooms: 2, unitTypes: [] }, 3, 800_000)).toEqual({ status: 'unknown' })
  })

  it('project bedrooms above n with no layouts: not offered', () => {
    expect(bedroomFit({ bedrooms: 4, unitTypes: [] }, 3, 800_000)).toEqual({ status: 'not_offered' })
  })

  it('falls back to the gross price when the nett price is null', () => {
    const fit = bedroomFit(
      { bedrooms: 3, unitTypes: [u({ label: 'G', bedrooms: 3, priceMinRM: null, grossMinRM: 1_100_000 })] },
      3,
      null,
    )
    expect(fit.status === 'available' && fit.priceRM).toBe(1_100_000)
  })

  it('the cheapest of several available n-bed layouts wins; the first wins a tie', () => {
    const fit = bedroomFit(
      {
        bedrooms: 3,
        unitTypes: [
          u({ label: 'Dear', bedrooms: 3, priceMinRM: 1_500_000 }),
          u({ label: 'Cheap A', bedrooms: 3, priceMinRM: 900_000 }),
          u({ label: 'Cheap B', bedrooms: 3, priceMinRM: 900_000 }),
          u({ label: 'Gone', bedrooms: 3, priceMinRM: 100_000, soldOut: true }),
        ],
      },
      3,
      null,
    )
    expect(fit.status === 'available' && fit.priceRM).toBe(900_000)
    expect(fit.status === 'available' && fit.layout?.label).toBe('Cheap A')
  })

  it('an unpriced n-bed layout beside a priced one still yields the priced one', () => {
    const fit = bedroomFit(
      { bedrooms: 3, unitTypes: [u({ label: 'Villa B', bedrooms: 3 }), u({ label: 'Plain', bedrooms: 3, priceMinRM: 1_200_000 })] },
      3,
      null,
    )
    expect(fit.status === 'available' && fit.layout?.label).toBe('Plain')
  })

  it('clips a long label to 60 characters', () => {
    const fit = bedroomFit(
      { bedrooms: 3, unitTypes: [u({ label: `Type ${'X'.repeat(100)}`, bedrooms: 3, priceMinRM: 1 })] },
      3,
      null,
    )
    expect(fit.status === 'available' && fit.layout?.label.length).toBe(60)
  })
})
