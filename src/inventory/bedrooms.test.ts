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
      layout: { label: 'Type M2', bedrooms: 3, bedroomsText: '3+1', priceRM: 2_400_000, priceMaxRM: 3_320_000, sizeSqft: 1550 },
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

// ─── quick-kayinleong-117: bedroom sets (F1) and the budget floor (F2) ─────────

describe('bedroomFit with a bedroom set and a budget (quick-kayinleong-117, F1/F2)', () => {
  // Live-like: Royal Suites' 2-beds are J3 RM1.2M-1.69M and M1 RM1.73M-2.35M; M2 (3-bed) RM2.4M-3.32M.
  const ROYAL_LIVE = {
    bedrooms: 1,
    unitTypes: [
      u({ label: 'Type J3', bedrooms: 2, priceMinRM: 1_200_000, priceMaxRM: 1_690_000 }),
      u({ label: 'Type M1', bedrooms: 2, priceMinRM: 1_730_000, priceMaxRM: 2_350_000, raw: 'Type M1: 2+1 Bedrooms' }),
      u({ label: 'Type M2', bedrooms: 3, priceMinRM: 2_400_000, priceMaxRM: 3_320_000, raw: 'Type M2: 3+1 Bedrooms' }),
    ],
  }
  const budget = { priceMin: 1_500_000, priceMax: 2_500_000 }
  const priceOf = (f: ReturnType<typeof bedroomFit>) => (f.status === 'available' ? f.priceRM : undefined)
  const labelOf = (f: ReturnType<typeof bedroomFit>) => (f.status === 'available' ? f.layout?.label : undefined)

  it('F2: the cheapest layout INSIDE the budget wins over a cheaper one that only straddles the floor', () => {
    const fit = bedroomFit(ROYAL_LIVE, 2, null, { budget })
    expect(labelOf(fit)).toBe('Type M1')
    expect(priceOf(fit)).toBe(1_730_000)
  })

  it('F2: with no layout inside the budget, the cheapest one that straddles the floor is chosen, with its top price', () => {
    const only = { bedrooms: 2, unitTypes: [u({ label: 'Type J3', bedrooms: 2, priceMinRM: 1_200_000, priceMaxRM: 1_690_000 })] }
    const fit = bedroomFit(only, 2, null, { budget })
    expect(fit.status).toBe('available')
    if (fit.status !== 'available') return
    expect(fit.layout).toMatchObject({ label: 'Type J3', priceRM: 1_200_000, priceMaxRM: 1_690_000 })
  })

  it('F2: no budget floor behaves exactly as before: the cheapest priced layout', () => {
    expect(labelOf(bedroomFit(ROYAL_LIVE, 2, null))).toBe('Type J3')
    expect(labelOf(bedroomFit(ROYAL_LIVE, 2, null, { budget: { priceMin: null, priceMax: 2_500_000 } }))).toBe('Type J3')
  })

  it('F2: every priced layout tops out under the floor is below_budget (Bangsar Hill Park-like)', () => {
    const bhp = { bedrooms: 2, unitTypes: [u({ label: '2BR', bedrooms: 2, priceMinRM: 841_000, priceMaxRM: 982_000 })] }
    expect(bedroomFit(bhp, 2, null, { budget })).toEqual({ status: 'below_budget' })
  })

  it('F2: no layout fits and one starts over the budget: available at that layout (the caller places it as over)', () => {
    const mixed = {
      bedrooms: 2,
      unitTypes: [
        u({ label: 'Low', bedrooms: 2, priceMinRM: 500_000, priceMaxRM: 700_000 }),
        u({ label: 'High', bedrooms: 2, priceMinRM: 3_000_000 }),
      ],
    }
    const fit = bedroomFit(mixed, 2, null, { budget })
    expect(labelOf(fit)).toBe('High')
    expect(priceOf(fit)).toBe(3_000_000)
  })

  it('F2: below the floor but an unpriced layout exists: unpriced (it could fit), not below_budget', () => {
    const unpriced = {
      bedrooms: 2,
      unitTypes: [
        u({ label: 'Low', bedrooms: 2, priceMinRM: 500_000, priceMaxRM: 700_000 }),
        u({ label: 'Villa', bedrooms: 2 }),
      ],
    }
    expect(bedroomFit(unpriced, 2, null, { budget })).toEqual({ status: 'available', priceRM: null, layout: null, source: 'layouts' })
  })

  it('F2: the layout top stays on the from-price basis (never a gross top on a nett from), and is never below the from price', () => {
    // quick-kayinleong-117 live check: a nett from-price with only a GROSS top used to borrow the
    // gross top, so a range read "nett from … gross to". The top now stays nett (here: none).
    const gross = { bedrooms: 2, unitTypes: [u({ label: 'G', bedrooms: 2, priceMinRM: 1_200_000, grossMaxRM: 1_600_000 })] }
    // No floor here: with the RM1.5M floor this layout now tops out at its nett RM1.2M and is
    // below_budget (asserted next), where the borrowed gross top used to make it straddle.
    const fit = bedroomFit(gross, 2, null, { budget: { priceMin: null, priceMax: 2_500_000 } })
    expect(fit.status === 'available' && fit.layout?.priceMaxRM).toBeNull()
    expect(bedroomFit(gross, 2, null, { budget }).status).toBe('below_budget')
    const grossOnly = { bedrooms: 2, unitTypes: [u({ label: 'GO', bedrooms: 2, grossMinRM: 1_600_000, grossMaxRM: 1_900_000 })] }
    const fitG = bedroomFit(grossOnly, 2, null, { budget })
    expect(fitG.status === 'available' && fitG.layout?.priceMaxRM).toBe(1_900_000)
    const noTop = { bedrooms: 2, unitTypes: [u({ label: 'N', bedrooms: 2, priceMinRM: 1_800_000 })] }
    const flat = bedroomFit(noTop, 2, null, { budget })
    expect(flat.status === 'available' && flat.layout?.priceMaxRM).toBeNull()
  })

  it('F1: a set {2,3} counts both, and the chosen layout carries its own bedroom count', () => {
    const fit = bedroomFit(ROYAL_LIVE, { min: 2, max: 3 }, null, { budget })
    expect(labelOf(fit)).toBe('Type M1')
    expect(fit.status === 'available' && fit.layout?.bedrooms).toBe(2)
    const threeOnly = { bedrooms: 3, unitTypes: [u({ label: 'E2', bedrooms: 3, priceMinRM: 1_600_000, priceMaxRM: 1_700_000, raw: '3 Bedrooms' })] }
    const fit3 = bedroomFit(threeOnly, { min: 2, max: 3 }, null, { budget })
    expect(fit3.status === 'available' && fit3.layout?.bedrooms).toBe(3)
    expect(bedroomFit(threeOnly, 2, null, { budget })).toEqual({ status: 'not_offered' })
  })

  it('F1: a set is not_offered when no layout is in it, and sold_out names every sold-out layout in it', () => {
    expect(bedroomFit(ROYAL_LIVE, { min: 4, max: 5 }, null, { budget })).toEqual({ status: 'not_offered' })
    const gone = {
      bedrooms: 2,
      unitTypes: [u({ label: 'A', bedrooms: 2, soldOut: true }), u({ label: 'B', bedrooms: 3, soldOut: true })],
    }
    expect(bedroomFit(gone, { min: 2, max: 3 }, null)).toEqual({ status: 'sold_out', soldOutLabels: ['A', 'B'] })
  })

  it('F1: a single-count set equals the plain number (D2 exact match, unchanged)', () => {
    expect(bedroomFit(ROYAL_LIVE, { min: 3, max: 3 }, null)).toEqual(bedroomFit(ROYAL_LIVE, 3, null))
  })

  it('F1: the D7 raw range counts when it intersects the set', () => {
    expect(bedroomFit(PAVILION, { min: 4, max: 6 }, 930_000)).toMatchObject({ status: 'available', source: 'range' })
    expect(bedroomFit(PAVILION, { min: 5, max: 6 }, 930_000)).toEqual({ status: 'not_offered' })
  })

  it('F1/F2: the project-level fallback uses min <= project bedrooms <= max, and [from, top] against the floor', () => {
    const p2 = { bedrooms: 2, unitTypes: [] }
    expect(bedroomFit(p2, { min: 2, max: 3 }, 900_000)).toMatchObject({ status: 'available', priceRM: 900_000, source: 'project' })
    expect(bedroomFit({ bedrooms: 4, unitTypes: [] }, { min: 2, max: 3 }, 900_000)).toEqual({ status: 'not_offered' })
    expect(bedroomFit({ bedrooms: 1, unitTypes: [] }, { min: 2, max: 3 }, 900_000)).toEqual({ status: 'unknown' })
    // The whole project tops out under the floor: below. One that reaches it stays available.
    expect(bedroomFit(p2, 2, 900_000, { projectTopRM: 1_200_000, budget })).toEqual({ status: 'below_budget' })
    expect(bedroomFit(p2, 2, 900_000, { projectTopRM: 1_800_000, budget })).toMatchObject({ status: 'available' })
    // With no top price known the from price stands in for it.
    expect(bedroomFit(p2, 2, 900_000, { budget })).toEqual({ status: 'below_budget' })
  })
})

describe('quick-kayinleong-117: a layout price range never mixes nett and gross', () => {
  it('a nett from-price with no nett top does not borrow the gross top', () => {
    const fit = bedroomFit(
      { bedrooms: 3, unitTypes: [{ label: 'Type X', bedrooms: 3, sizeSqft: 1000, priceMinRM: 1_100_000, priceMaxRM: null, grossMinRM: 1_300_000, grossMaxRM: 1_500_000, raw: '' }] } as never,
      { min: 3, max: 3 },
      null,
    )
    expect(fit.status).toBe('available')
    if (fit.status === 'available') {
      expect(fit.priceRM).toBe(1_100_000)
      expect(fit.layout?.priceMaxRM).toBeNull()
    }
  })
  it('a gross-only layout uses the gross pair', () => {
    const fit = bedroomFit(
      { bedrooms: 3, unitTypes: [{ label: 'Type 2A1', bedrooms: 3, sizeSqft: null, priceMinRM: null, priceMaxRM: null, grossMinRM: 1_100_000, grossMaxRM: 1_250_000, raw: '' }] } as never,
      { min: 3, max: 3 },
      null,
    )
    if (fit.status === 'available') {
      expect(fit.priceRM).toBe(1_100_000)
      expect(fit.layout?.priceMaxRM).toBe(1_250_000)
    } else throw new Error(`unexpected ${fit.status}`)
  })
})
