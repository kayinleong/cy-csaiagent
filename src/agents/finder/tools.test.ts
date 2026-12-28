/**
 * tools.test.ts — the searchProjects cap SPLIT (quick-kayinleong-085).
 *
 * `searchProjects` now returns up to `MAX_ROWS` (100) matches so the client table can show
 * every relevant project. That array must never reach the model: the tool result is
 * re-sent on EVERY step of the Finder's 5-step loop, and 82 uncapped projects measured
 * ~10,100 tokens per step — ~50k tokens on one turn against a 300,000/24h TOKEN_CAP.
 *
 * So there are two paths out of `execute`, and this file pins both:
 *   - `toModelOutput` bounds what the MODEL sees at `MAX_MATCHES` (8).
 *   - the request-scoped SINK holds every row, for the route to put on `messageMetadata`
 *     and into the persisted envelope.
 * Neither is redundant. Deleting either one is the failure this file exists to catch.
 *
 * Mock pattern mirrors src/inventory/search.test.ts and fetch-collateral.test.ts — the
 * default `npx vitest run` must stay green with no credentials.
 *
 * Run: npx vitest run src/agents/finder/tools.test.ts
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { ProjectMatch, SearchResult } from '@/src/inventory/search'

const mocks = vi.hoisted(() => ({
  mockSearchProjects: vi.fn(),
  mockQueryInventory: vi.fn(),
  mockCollateralGet: vi.fn(async () => ({ empty: true, docs: [] })),
}))

vi.mock('@/src/rag/embed', () => ({
  embedText: vi.fn(async () => []),
  EMBED_DIM: 1024,
}))

vi.mock('@/src/firebase/admin', () => ({ adminDb: {}, adminAuth: {}, remoteConfig: vi.fn() }))

vi.mock('@/src/inventory/search', () => ({
  searchProjects: mocks.mockSearchProjects,
  queryInventory: mocks.mockQueryInventory,
  getProjectDetail: vi.fn(),
  // The real value — the projection under test consumes it.
  MAX_MATCHES: 8,
}))

vi.mock('@/src/firebase/collections', () => ({
  collateralRef: vi.fn(() => ({ where: vi.fn(() => ({ get: mocks.mockCollateralGet })) })),
  projectsRef: vi.fn(),
  TENANT_ID: 'd2',
}))

import { makeSearchProjectsTool, type FinderRowSink } from './tools'
import { FinderRowSchema } from './schema'

const MAX_MATCHES = 8
const ROW_COUNT = 60

/** A ProjectMatch with the full server-side shape, including the fields FinderRow drops. */
function makeMatch(i: number): ProjectMatch {
  return {
    projectId: `proj-${i}`,
    name: `Project ${i}`,
    priceBand: i % 3 === 0 ? 'under_500k' : '800k_1.2m',
    // Every third project is unpriced — priceValue 0 means UNKNOWN (D2).
    priceValue: i % 3 === 0 ? 0 : 600_000 + i * 1_000,
    tenure: 'Freehold',
    vpStatus: i % 2 === 0,
    bumiQuota: false,
    foreignEligible: true,
    bedrooms: i % 4,
    locationText: `Area ${i}, Kuala Lumpur — near an LRT station`,
    sizeMinSqft: 600 + i,
    sizeMaxSqft: 1_200 + i,
    score: 0.9 - i * 0.001,
    matchedCriteria: {
      segment: 'unknown',
      priceMax: i % 3 === 0 ? null : 1_000_000,
      nationality: 'unknown',
      bumiputera: null,
      locationPref: null,
      bedrooms: null,
    },
  }
}

const BIG_RESULT: SearchResult = {
  found: true,
  matches: Array.from({ length: ROW_COUNT }, (_, i) => makeMatch(i)),
}

const INPUT = {
  segment: 'unknown' as const,
  priceMin: null,
  priceMax: 1_000_000,
  monthlyIncome: null,
  financingNote: null,
  nationality: 'unknown' as const,
  bumiputera: null,
  locationPref: 'Klang Valley',
  tenurePref: null,
  bedrooms: null,
  freeText: 'show me a list of 1mil property within Klang Valley',
}

async function runTool(result: SearchResult, sink?: FinderRowSink) {
  mocks.mockSearchProjects.mockResolvedValue(result)
  const t = makeSearchProjectsTool('en', sink)
  const execute = t.execute as NonNullable<typeof t.execute>
  const output = await execute(INPUT, {} as never)
  return { tool: t, output }
}

describe('searchProjects tool: the client gets every row', () => {
  beforeEach(() => {
    mocks.mockSearchProjects.mockReset()
    mocks.mockCollateralGet.mockReset()
    mocks.mockCollateralGet.mockResolvedValue({ empty: true, docs: [] })
  })

  it('execute returns all 60 matches', async () => {
    const { output } = await runTool(BIG_RESULT)
    expect(output).toMatchObject({ found: true })
    expect((output as { matches: unknown[] }).matches.length).toBe(ROW_COUNT)
  })

  it('the sink holds all 60 rows', async () => {
    const sink: FinderRowSink = { rows: [] }
    await runTool(BIG_RESULT, sink)
    expect(sink.rows.length).toBe(ROW_COUNT)
    expect(sink.rows[0].projectId).toBe('proj-0')
    expect(sink.rows[ROW_COUNT - 1].projectId).toBe(`proj-${ROW_COUNT - 1}`)
  })

  it('sink rows preserve the server ranking and validate against FinderRowSchema', async () => {
    const sink: FinderRowSink = { rows: [] }
    await runTool(BIG_RESULT, sink)
    expect(sink.rows.map((r) => r.projectId)).toEqual(
      BIG_RESULT.found ? BIG_RESULT.matches.map((m) => m.projectId) : [],
    )
    for (const row of sink.rows) {
      expect(FinderRowSchema.safeParse(row).success).toBe(true)
    }
  })

  it('the sink is REPLACED by a second search, not appended to', async () => {
    // The prompt tells the model only the CURRENT search result counts, so a narrowed
    // re-search must not leave the query it replaced stacked underneath it in the table.
    const sink: FinderRowSink = { rows: [] }
    await runTool(BIG_RESULT, sink)
    expect(sink.rows.length).toBe(ROW_COUNT)
    await runTool({ found: true, matches: [makeMatch(999)] }, sink)
    expect(sink.rows.length).toBe(1)
    expect(sink.rows[0].projectId).toBe('proj-999')
  })

  it('a found:false result leaves the sink untouched', async () => {
    const sink: FinderRowSink = { rows: [] }
    await runTool({ found: false, reason: 'no_match' }, sink)
    expect(sink.rows).toEqual([])
  })

  it('quick-098: propertyType reaches searchProjects, and the no_match gate reaches the model', async () => {
    mocks.mockSearchProjects.mockResolvedValue({ found: false, reason: 'no_match', gate: 'location' })
    const t = makeSearchProjectsTool('en')
    const execute = t.execute as NonNullable<typeof t.execute>

    const output = await execute({ ...INPUT, propertyType: 'commercial' }, {} as never)
    expect(mocks.mockSearchProjects).toHaveBeenLastCalledWith(expect.objectContaining({ propertyType: 'commercial' }))
    // The gate is the payload the model phrases its refusal from, so it must pass through.
    expect(output).toEqual({ found: false, reason: 'no_match', gate: 'location' })

    // Omitted means residential: undefined is passed and searchProjects applies the default.
    await execute(INPUT, {} as never)
    expect(mocks.mockSearchProjects).toHaveBeenLastCalledWith(expect.objectContaining({ propertyType: undefined }))
  })

  it('a row carries the stored size fields and NOT priceBand/description/embedding', async () => {
    const sink: FinderRowSink = { rows: [] }
    await runTool(BIG_RESULT, sink)
    const row = sink.rows[1] as Record<string, unknown>
    expect(row.sizeMinSqft).toBe(601)
    expect(row.sizeMaxSqft).toBe(1_201)
    // THE D2 INVARIANT, closed at the data layer: priceBandFor(0) === 'under_500k', so a
    // band on the wire would let a client render an unpriced project as the cheapest.
    // Asserted on the projection AND on the schema below, because either one alone can be
    // satisfied while the other leaks.
    expect('priceBand' in row).toBe(false)
    expect('description' in row).toBe(false)
    expect('embedding' in row).toBe(false)
  })
})

describe('FinderRowSchema is an allowlist', () => {
  it('has exactly the twenty-six intended keys — no priceBand', () => {
    const keys = Object.keys(FinderRowSchema.shape).sort()
    expect(keys).toEqual(
      [
        // quick-kayinleong-111: layout availability for the Availability column.
        'availability',
        'layoutCount',
        'soldOutLayouts',
        // quick-kayinleong-110: an alternative row's kind and how far over budget it is.
        'alternative',
        'overBudgetPct',
        'overBudgetRM',
        // quick-kayinleong-113: the Beds range, the requested-bedroom layout price and the
        // "No price indicated" reason (all SERVER-computed).
        'bedroomCount',
        'bedroomLayoutLabel',
        // quick-kayinleong-117 (F2): the top of a layout that straddles the budget floor.
        'bedroomPriceMaxRM',
        'bedroomPriceRM',
        'bedroomsText',
        'noPriceReason',
        'bedrooms',
        'bumiQuota',
        'foreignEligible',
        // quick-kayinleong-103: in-area vs nearby, and the area for the group heading.
        'locationArea',
        'locationMatch',
        'locationText',
        'name',
        'priceValue',
        'projectId',
        'score',
        'sizeMaxSqft',
        'sizeMinSqft',
        'tenure',
        'vpStatus',
      ].sort(),
    )
    // Spelled out separately so the failure message names the actual hazard.
    expect(keys).not.toContain('priceBand')
    expect(keys).not.toContain('description')
    expect(keys).not.toContain('embedding')
  })

  it('strips an unknown key rather than passing it through', () => {
    const parsed = FinderRowSchema.parse({
      projectId: 'p1',
      name: 'N',
      priceValue: 0,
      bedrooms: 0,
      tenure: 'Freehold',
      locationText: 'KL',
      vpStatus: false,
      bumiQuota: false,
      foreignEligible: true,
      score: 0.5,
      priceBand: 'under_500k',
      description: 'x'.repeat(2_553),
    })
    expect('priceBand' in parsed).toBe(false)
    expect('description' in parsed).toBe(false)
    // Size defaults to null, so a pre-backfill project decodes.
    expect(parsed.sizeMinSqft).toBeNull()
    expect(parsed.sizeMaxSqft).toBeNull()
  })
})

describe('searchProjects tool: the MODEL gets a bounded view', () => {
  beforeEach(() => {
    mocks.mockSearchProjects.mockReset()
    mocks.mockCollateralGet.mockReset()
    mocks.mockCollateralGet.mockResolvedValue({ empty: true, docs: [] })
  })

  it('toModelOutput caps a 60-row result at MAX_MATCHES', async () => {
    const { tool: t, output } = await runTool(BIG_RESULT)
    const toModelOutput = t.toModelOutput as NonNullable<typeof t.toModelOutput>
    const view = toModelOutput(output as never) as { type: string; value: { matches: unknown[] } }
    expect(view.type).toBe('json')
    expect(view.value.matches.length).toBe(MAX_MATCHES)
  })

  it("the model's serialized view of a 60-row result is under 8,000 characters", async () => {
    // The token-budget guard. Uncapped this same result serializes to many times that.
    const { tool: t, output } = await runTool(BIG_RESULT)
    const toModelOutput = t.toModelOutput as NonNullable<typeof t.toModelOutput>
    const serialized = JSON.stringify(toModelOutput(output as never))
    expect(serialized.length).toBeLessThan(8_000)
    // And prove the assertion is not vacuous: the FULL result really is much bigger.
    expect(JSON.stringify(output).length).toBeGreaterThan(8_000)
  })

  it("the model's view carries no embedding and no description", async () => {
    const { tool: t, output } = await runTool(BIG_RESULT)
    const toModelOutput = t.toModelOutput as NonNullable<typeof t.toModelOutput>
    const serialized = JSON.stringify(toModelOutput(output as never))
    expect(serialized).not.toContain('embedding')
    expect(serialized).not.toContain('description')
  })

  it('a found:false result passes through toModelOutput untouched', async () => {
    // The refusal signal IS the payload — projecting it would drop the reason the model
    // needs in order to explain the gate instead of inventing a match.
    const refusal: SearchResult = { found: false, reason: 'ineligible', why: 'financing' }
    const { tool: t, output } = await runTool(refusal)
    const toModelOutput = t.toModelOutput as NonNullable<typeof t.toModelOutput>
    expect(toModelOutput(output as never)).toEqual({ type: 'json', value: refusal })
  })
})

// ─── queryInventory: the 1024-float embedding never reaches the model ─────────
//
// quick-kayinleong-088. `queryInventory` returned the raw `ProjectDoc` — including the
// 1024-float `embedding` and the full ~2,150-char `description` — for EVERY active
// project, with no cap of any kind, and the result is re-sent on every step of the
// stepCountIs(5) loop. `searchProjects` was capped for exactly this reason in quick-050
// and again in quick-085; this path was simply missed.
//
// MEASURED LIVE against 83 active projects, one call:
//   full rows                  2,067,567 chars  ≈ 558,800 tokens
//   embedding stripped           254,375 chars  ≈  68,750 tokens  (-87.7%)
//   + description capped @300     59,469 chars  ≈  16,073 tokens  (-97.1%)
// Per project: embedding 21,857 chars, description 2,150, everything else 416 — the
// vector was 98% of the payload, and nothing could use it. TOKEN_CAP is 300,000 per
// agent per 24h, so ONE broad call could exceed a full day's budget nearly ten times.
//
// These tests reproduce the OLD payload from the same fixtures before asserting the new
// one, so the reduction is demonstrated rather than claimed.

describe('queryInventory strips the embedding (quick-kayinleong-088)', () => {
  const EMBED_DIM = 1024
  const DESCRIPTION_CHARS = 2_150 // the live per-project average

  /** A project as Firestore actually returns it — vector, write-up and all. */
  function makeProjectDoc(i: number) {
    return {
      projectId: `proj-${i}`,
      tenantId: 'd2' as const,
      name: `Project ${i}`,
      status: 'active' as const,
      priceBand: '800k_1.2m' as const,
      priceValue: 900_000,
      tenure: 'Freehold',
      vpStatus: false,
      vpDate: null,
      bumiQuota: false,
      foreignEligible: true,
      description: `Quick Facts for project ${i}. `.padEnd(DESCRIPTION_CHARS, 'x'),
      locationText: 'Kuala Lumpur',
      bedrooms: 2,
      embedding: Array.from({ length: EMBED_DIM }, (_, d) => (d + i) / 3_301),
    }
  }

  const LIVE_PROJECT_COUNT = 83
  const DOCS = Array.from({ length: LIVE_PROJECT_COUNT }, (_, i) => makeProjectDoc(i))

  it('the OLD payload really was enormous — the baseline is not hypothetical', () => {
    const before = JSON.stringify(DOCS).length
    // Same order of magnitude as the live measurement (2,067,567 chars over 83 projects).
    expect(before).toBeGreaterThan(1_500_000)
    // And it is the vector, not the prose: ~22k chars of embedding per project.
    expect(JSON.stringify(DOCS[0].embedding).length).toBeGreaterThan(15_000)
  })

  it('projecting the rows cuts the payload by more than 95%', async () => {
    const { toInventoryRows } = await import('./tools')
    const before = JSON.stringify(DOCS).length
    const after = JSON.stringify(toInventoryRows(DOCS)).length

    expect(after).toBeLessThan(before * 0.05)
    // Absolute guard too, so a future fixture change cannot make the ratio pass trivially.
    expect(after).toBeLessThan(80_000)
  })

  it('no row carries an embedding, by key or by content', async () => {
    const { toInventoryRows } = await import('./tools')
    const rows = toInventoryRows(DOCS)
    const serialized = JSON.stringify(rows)
    expect(serialized).not.toContain('embedding')
    for (const row of rows) {
      expect('embedding' in row).toBe(false)
    }
    // Prove the assertion is not vacuous: the input rows DO carry one.
    expect(JSON.stringify(DOCS)).toContain('embedding')
  })

  it('the write-up is excerpted, with a flag telling the model to look further', async () => {
    const { toInventoryRows, INVENTORY_DESCRIPTION_CHARS } = await import('./tools')
    const rows = toInventoryRows(DOCS)
    expect(rows[0].descriptionExcerpt.length).toBe(INVENTORY_DESCRIPTION_CHARS)
    expect(rows[0].descriptionExcerpt).toBe(
      DOCS[0].description.slice(0, INVENTORY_DESCRIPTION_CHARS),
    )
    // The flag is what stops the excerpt from reading as the whole record — projectDetail
    // is the path that carries the full write-up.
    expect(rows[0].descriptionTruncated).toBe(true)
    expect('description' in rows[0]).toBe(false)
  })

  it('quick-kayinleong-112: the Skool sync fields never reach the model', async () => {
    const { toInventoryRows } = await import('./tools')
    const rows = toInventoryRows([
      { ...makeProjectDoc(0), heat: 3, skoolId: 'abc123', skoolSection: 'Project List: KL South' },
    ])
    for (const key of ['heat', 'skoolId', 'skoolSection']) expect(key in rows[0]).toBe(false)
    expect(JSON.stringify(rows)).not.toContain('abc123')
  })

  it('a short write-up is not flagged as truncated', async () => {
    const { toInventoryRows } = await import('./tools')
    const rows = toInventoryRows([{ ...makeProjectDoc(0), description: 'Short.' }])
    expect(rows[0].descriptionExcerpt).toBe('Short.')
    expect(rows[0].descriptionTruncated).toBe(false)
  })

  it('the scalar fields the tool exists to answer with all survive', async () => {
    const { toInventoryRows } = await import('./tools')
    const row = toInventoryRows(DOCS)[0]
    // FIND-07 is "which projects completed VP this year" — dropping vpStatus/vpDate or
    // the identity fields to save tokens would break the tool instead of bounding it.
    expect(row).toMatchObject({
      projectId: 'proj-0',
      name: 'Project 0',
      status: 'active',
      priceValue: 900_000,
      vpStatus: false,
      tenure: 'Freehold',
      locationText: 'Kuala Lumpur',
      bedrooms: 2,
    })
  })

  it('the tool execute returns the projected rows, not the raw docs', async () => {
    // The wiring assertion: a correct projection that execute never calls is worthless.
    const { makeQueryInventoryTool } = await import('./tools')
    mocks.mockQueryInventory.mockResolvedValue(DOCS)
    const t = makeQueryInventoryTool('en')
    const execute = t.execute as NonNullable<typeof t.execute>
    const out = await execute({}, {} as never)
    const serialized = JSON.stringify(out)
    expect(serialized).not.toContain('embedding')
    expect(serialized.length).toBeLessThan(80_000)
    expect((out as Array<{ descriptionTruncated: boolean }>)[0].descriptionTruncated).toBe(true)
  })
})

// ─── quick-kayinleong-106: per-project summaries under the table ──────────────

describe('searchProjects tool: summaries (quick-kayinleong-106)', () => {
  const LAYOUT = {
    label: 'Type A',
    sizeSqft: 1_076,
    bedrooms: 2,
    priceMinRM: 1_200_000,
    priceMaxRM: 1_350_000,
    grossMinRM: null,
    grossMaxRM: null,
    soldOut: false,
  }

  const DETAILS = { kind: 'quickFacts' as const, items: [{ key: 'developer', value: 'Test Developer Sdn Bhd' }] }

  /** Every match carries layouts + details; the first MAX_MATCHES also quickFacts (the real mapper, 108). */
  const RESULT: SearchResult = {
    found: true,
    matches: Array.from({ length: ROW_COUNT }, (_, i) => ({
      ...makeMatch(i),
      layouts: [LAYOUT],
      details: [DETAILS],
      ...(i < MAX_MATCHES ? { quickFacts: `Quick Facts:\nTitle: Freehold ${i}` } : {}),
    })),
  }

  beforeEach(() => {
    mocks.mockSearchProjects.mockReset()
    mocks.mockCollateralGet.mockReset()
    mocks.mockCollateralGet.mockResolvedValue({ empty: true, docs: [] })
  })

  it("the model's view carries quickFacts for the shortlist and never the layouts or details", async () => {
    const { tool: t, output } = await runTool(RESULT)
    const toModelOutput = t.toModelOutput as NonNullable<typeof t.toModelOutput>
    const view = toModelOutput(output as never) as unknown as {
      value: { matches: Array<Record<string, unknown>> }
    }
    expect(view.value.matches).toHaveLength(MAX_MATCHES)
    for (const m of view.value.matches) {
      expect(typeof m.quickFacts).toBe('string')
      expect('layouts' in m).toBe(false)
      expect('details' in m).toBe(false)
    }
    // The raw tool output still has them: the sink is built from it.
    expect(JSON.stringify(output)).toContain('"layouts"')
    expect(JSON.stringify(output)).toContain('"details"')
  })

  it('the sink gets the layouts and details of EVERY row, in rank order, and no description', async () => {
    const sink: FinderRowSink = { rows: [] }
    await runTool(RESULT, sink)
    expect(sink.summaries).toHaveLength(ROW_COUNT)
    expect(ROW_COUNT).toBeGreaterThan(MAX_MATCHES)
    expect(sink.summaries?.[0]).toEqual({ projectId: 'proj-0', layouts: [LAYOUT], sections: [DETAILS] })
    expect(sink.summaries?.map((s) => s.projectId)).toEqual(
      Array.from({ length: ROW_COUNT }, (_, i) => `proj-${i}`),
    )
    expect(JSON.stringify(sink.summaries)).not.toContain('Quick Facts:')
    // A match with neither layouts nor details has no summary entry; details alone is enough.
    const only = { ...makeMatch(0), details: [DETAILS] }
    const sink3: FinderRowSink = { rows: [] }
    await runTool({ found: true, matches: [only] }, sink3)
    expect(sink3.summaries).toEqual([{ projectId: 'proj-0', layouts: [], sections: [DETAILS] }])
    const sink2: FinderRowSink = { rows: [] }
    await runTool(BIG_RESULT, sink2)
    expect(sink2.summaries).toEqual([])
  })

  it('a second search REPLACES the summaries, like the rows', async () => {
    const sink: FinderRowSink = { rows: [] }
    await runTool(RESULT, sink)
    await runTool(BIG_RESULT, sink)
    expect(sink.summaries).toEqual([])
  })

  it('the client row stays at the 14-key allowlist: no quickFacts, no layouts', async () => {
    const sink: FinderRowSink = { rows: [] }
    await runTool(RESULT, sink)
    expect('quickFacts' in sink.rows[0]).toBe(false)
    expect('layouts' in sink.rows[0]).toBe(false)
    expect('details' in sink.rows[0]).toBe(false)
    expect(Object.keys(sink.rows[0]).length).toBeLessThanOrEqual(14)
  })
})

// ─── quick-kayinleong-110: a no_match's alternatives become labelled rows ──────
describe('searchProjects tool: alternatives to a no_match', () => {
  beforeEach(() => {
    mocks.mockSearchProjects.mockReset()
  })

  const over = {
    ...makeMatch(1),
    locationMatch: 'in_area' as const,
    alternative: { kind: 'over_budget' as const, overByRM: 420_000, overByPct: 28 },
    layouts: [{ label: 'Type M1', sizeSqft: 1001, bedrooms: 2, priceMinRM: 1_920_000, priceMaxRM: 2_280_000, grossMinRM: null, grossMaxRM: null, soldOut: false }],
  }
  const other = { ...makeMatch(2), alternative: { kind: 'other_area' as const } }
  const MISS: SearchResult = { found: false, reason: 'no_match', gate: 'price', alternatives: [over, other] }

  it('the table gets one row per alternative, marked with its kind and how far over budget', async () => {
    const sink: FinderRowSink = { rows: [] }
    await runTool(MISS, sink)
    expect(sink.rows.map((r) => [r.projectId, r.alternative, r.overBudgetRM, r.overBudgetPct])).toEqual([
      ['proj-1', 'over_budget', 420_000, 28],
      ['proj-2', 'other_area', undefined, undefined],
    ])
    expect(sink.rows.every((r) => FinderRowSchema.safeParse(r).success)).toBe(true)
    // The Details dropdown gets the alternative's layouts like any row.
    expect(sink.summaries?.map((x) => x.projectId)).toEqual(['proj-1'])
  })

  it('a no_match REPLACES the table, so an earlier search never leaks into a refusal', async () => {
    const sink: FinderRowSink = { rows: [] }
    await runTool(BIG_RESULT, sink)
    expect(sink.rows.length).toBe(ROW_COUNT)
    await runTool({ found: false, reason: 'no_match', gate: 'location' }, sink)
    expect(sink.rows).toEqual([])
    expect(sink.summaries).toEqual([])
  })

  it('the model sees the alternatives without their layouts or details', async () => {
    const { tool: t, output } = await runTool(MISS)
    const toModelOutput = t.toModelOutput as NonNullable<typeof t.toModelOutput>
    const view = toModelOutput(output as never) as unknown as { value: { alternatives: Array<Record<string, unknown>>; gate: string } }
    expect(view.value.gate).toBe('price')
    expect(view.value.alternatives.map((a) => a.projectId)).toEqual(['proj-1', 'proj-2'])
    expect(view.value.alternatives.every((a) => !('layouts' in a) && !('details' in a))).toBe(true)
    expect(view.value.alternatives[0].alternative).toEqual({ kind: 'over_budget', overByRM: 420_000, overByPct: 28 })
  })
})

// ─── quick-kayinleong-111: the Availability column ────────────────────────────
describe('searchProjects tool: availability reaches the table row', () => {
  beforeEach(() => {
    mocks.mockSearchProjects.mockReset()
  })

  it('copies the status, and the layout counts only when the project lists layouts', async () => {
    const sink: FinderRowSink = { rows: [] }
    await runTool(
      {
        found: true,
        matches: [
          { ...makeMatch(1), availability: { status: 'available', soldOutLayouts: 14, layoutCount: 18 } },
          { ...makeMatch(2), availability: { status: 'sold_out', soldOutLayouts: 5, layoutCount: 5 } },
          { ...makeMatch(3), availability: { status: 'available', soldOutLayouts: 0, layoutCount: 0 } },
          makeMatch(4),
        ],
      },
      sink,
    )
    expect(sink.rows.map((r) => [r.availability, r.soldOutLayouts, r.layoutCount])).toEqual([
      ['available', 14, 18],
      ['sold_out', 5, 5],
      ['available', undefined, undefined],
      [undefined, undefined, undefined],
    ])
    expect(sink.rows.every((r) => FinderRowSchema.safeParse(r).success)).toBe(true)
  })
})

// ─── quick-kayinleong-111: a vague request is asked about, not searched ────────
describe('searchProjects tool: vague requests', () => {
  beforeEach(() => {
    mocks.mockSearchProjects.mockReset()
    mocks.mockSearchProjects.mockResolvedValue(BIG_RESULT)
  })

  const VAGUE = { ...INPUT, locationPref: null, priceMax: 1_200_000, freeText: 'Suggest me RM 1.2 mil project' }

  it('THE REPORTED CASE: a budget alone returns needs_clarification and never searches', async () => {
    const sink: FinderRowSink = { rows: [makeMatch(9) as never] }
    const t = makeSearchProjectsTool('en', sink)
    const execute = t.execute as NonNullable<typeof t.execute>
    const out = await execute(VAGUE, {} as never)
    expect(out).toEqual({ found: false, reason: 'needs_clarification', stated: ['budget'], missing: ['area', 'purpose', 'bedrooms'] })
    expect(mocks.mockSearchProjects).not.toHaveBeenCalled()
    // No table for a question.
    expect(sink.rows).toEqual([])
  })

  it('nothing stated asks for the first three; two stated searches', async () => {
    const t = makeSearchProjectsTool('en')
    const execute = t.execute as NonNullable<typeof t.execute>
    const none = await execute({ ...VAGUE, priceMax: null }, {} as never)
    expect(none).toMatchObject({ reason: 'needs_clarification', missing: ['area', 'purpose', 'bedrooms'] })
    await execute({ ...VAGUE, locationPref: 'Bangsar' }, {} as never)
    expect(mocks.mockSearchProjects).toHaveBeenCalledTimes(1)
  })

  it('skipClarification searches a vague request ("just show me")', async () => {
    const t = makeSearchProjectsTool('en')
    const execute = t.execute as NonNullable<typeof t.execute>
    await execute({ ...VAGUE, skipClarification: true }, {} as never)
    expect(mocks.mockSearchProjects).toHaveBeenCalledTimes(1)
  })

  it('statedCriteria counts purpose, tenure and a commercial property type', async () => {
    const { statedCriteria } = await import('./tools')
    expect(statedCriteria({ locationPref: null, priceMin: null, priceMax: null, bedrooms: null, segment: 'investment', tenurePref: 'freehold' })).toEqual(['purpose', 'tenure'])
    expect(statedCriteria({ locationPref: '  ', priceMin: null, priceMax: null, bedrooms: 3, segment: 'unknown', propertyType: 'commercial' })).toEqual(['bedrooms', 'property type'])
  })
})

// ─── quick-kayinleong-113: bedrooms are a filter; closest and no-price rows ────
describe('searchProjects tool: bedroom alternatives and no-price rows (quick-kayinleong-113)', () => {
  beforeEach(() => {
    mocks.mockSearchProjects.mockReset()
    mocks.mockCollateralGet.mockReset()
    mocks.mockCollateralGet.mockResolvedValue({ empty: true, docs: [] })
  })

  const M2 = { label: 'Type M2', bedrooms: 3, bedroomsText: '3+1', priceRM: 2_400_000, priceMaxRM: 3_320_000 as number | null, sizeSqft: 1_550 }
  const LAYOUT_ROW = { label: 'Type M2', sizeSqft: 1_550, bedrooms: 3, priceMinRM: 2_400_000, priceMaxRM: 3_320_000, grossMinRM: null, grossMaxRM: null, soldOut: false }

  const closest: ProjectMatch = {
    ...makeMatch(1),
    name: 'Royal Suites',
    priceValue: 630_000,
    locationMatch: 'in_area',
    bedroomsText: '1–3+1',
    bedroomLayout: M2,
    alternative: { kind: 'closest_bedrooms', overByRM: 1_400_000, overByPct: 140, layout: M2 },
    layouts: [LAYOUT_ROW],
    matchedCriteria: { ...makeMatch(1).matchedCriteria, priceMax: null, bedrooms: 3 },
  }
  const pavilion: ProjectMatch = {
    ...makeMatch(2),
    name: 'Pavilion Damansara Heights',
    priceValue: 930_000,
    bedroomsText: '1–4+1',
    alternative: { kind: 'no_price', reason: 'no_bedroom_price', bedrooms: 3 },
    layouts: [{ ...LAYOUT_ROW, label: 'Phase 1', bedrooms: null }],
    matchedCriteria: { ...makeMatch(2).matchedCriteria, priceMax: null },
  }
  const exsim: ProjectMatch = {
    ...makeMatch(3),
    name: 'Exsim Project',
    priceValue: 0,
    alternative: { kind: 'no_price', reason: 'no_price' },
    matchedCriteria: { ...makeMatch(3).matchedCriteria, priceMax: null },
  }
  const sold = [{ projectId: 'dc', name: 'DC Residensi', bedrooms: 3, layouts: ['Type C1', 'Type E1'] }]

  const OWNERS_CASE: SearchResult = {
    found: false,
    reason: 'no_match',
    gate: 'bedrooms',
    alternatives: [closest],
    noPrice: [pavilion, exsim],
    soldOutForBedrooms: sold,
  }

  it('a bedrooms no_match gives sink rows [closest, ...noPrice], each a valid row', async () => {
    const sink: FinderRowSink = { rows: [] }
    await runTool(OWNERS_CASE, sink)
    expect(sink.rows.map((r) => [r.projectId, r.alternative])).toEqual([
      ['proj-1', 'closest_bedrooms'],
      ['proj-2', 'no_price'],
      ['proj-3', 'no_price'],
    ])
    const [c, p, e] = sink.rows
    expect(c).toMatchObject({
      bedroomPriceRM: 2_400_000,
      overBudgetRM: 1_400_000,
      overBudgetPct: 140,
      bedroomLayoutLabel: '3+1, Type M2',
      bedroomCount: 3,
      bedroomsText: '1–3+1',
    })
    expect(p).toMatchObject({ noPriceReason: 'no_bedroom_price', bedroomCount: 3, bedroomsText: '1–4+1' })
    expect(e).toMatchObject({ noPriceReason: 'no_price' })
    expect('bedroomCount' in e).toBe(false)
    expect('bedroomPriceRM' in p).toBe(false)
    expect(sink.rows.every((r) => FinderRowSchema.safeParse(r).success)).toBe(true)
    // Summaries cover every row that has layouts or details.
    expect(sink.summaries?.map((s) => s.projectId)).toEqual(['proj-1', 'proj-2'])
  })

  it('a found result gives rows [matches, alternatives, noPrice]; a match with a layout carries its price', async () => {
    const withLayout: ProjectMatch = { ...makeMatch(7), bedroomsText: '2–3', bedroomLayout: M2 }
    const sink: FinderRowSink = { rows: [] }
    await runTool({ found: true, matches: [withLayout], alternatives: [closest], noPrice: [exsim] }, sink)
    expect(sink.rows.map((r) => [r.projectId, r.alternative])).toEqual([
      ['proj-7', undefined],
      ['proj-1', 'closest_bedrooms'],
      ['proj-3', 'no_price'],
    ])
    expect(sink.rows[0]).toMatchObject({ bedroomPriceRM: 2_400_000, bedroomLayoutLabel: '3+1, Type M2', bedroomCount: 3, bedroomsText: '2–3' })
    expect('alternative' in sink.rows[0]).toBe(false)
  })

  it('execute returns the found-arm alternatives and noPrice, with no inline collateral on them', async () => {
    const { output } = await runTool({ found: true, matches: [makeMatch(7)], alternatives: [closest], noPrice: [exsim] })
    const out = output as { alternatives: unknown[]; noPrice: unknown[]; matches: Array<{ collateral?: unknown }> }
    expect(out.alternatives).toHaveLength(1)
    expect(out.noPrice).toHaveLength(1)
    expect('collateral' in (out.alternatives[0] as object)).toBe(false)
  })

  it('the model sees found alternatives and noPrice without layouts or details, matches still capped', async () => {
    const bigFound: SearchResult = {
      found: true,
      matches: Array.from({ length: ROW_COUNT }, (_, i) => makeMatch(i)),
      alternatives: [closest],
      noPrice: [pavilion, exsim],
      soldOutForBedrooms: sold,
    }
    const { tool: t, output } = await runTool(bigFound)
    const toModelOutput = t.toModelOutput as NonNullable<typeof t.toModelOutput>
    const view = toModelOutput(output as never) as unknown as {
      value: { matches: unknown[]; alternatives: Array<Record<string, unknown>>; noPrice: Array<Record<string, unknown>>; soldOutForBedrooms: unknown }
    }
    expect(view.value.matches).toHaveLength(MAX_MATCHES)
    for (const a of [...view.value.alternatives, ...view.value.noPrice]) {
      expect('layouts' in a).toBe(false)
      expect('details' in a).toBe(false)
    }
    expect(view.value.alternatives[0].alternative).toEqual(closest.alternative)
    expect(view.value.soldOutForBedrooms).toEqual(sold)
    // The 60-row view stays small even with the extras.
    expect(JSON.stringify(view).length).toBeLessThan(8_000)
  })

  it('a no_match passes noPrice (stripped) and soldOutForBedrooms through to the model', async () => {
    const { tool: t, output } = await runTool(OWNERS_CASE)
    const toModelOutput = t.toModelOutput as NonNullable<typeof t.toModelOutput>
    const view = toModelOutput(output as never) as unknown as {
      value: { gate: string; alternatives: Array<Record<string, unknown>>; noPrice: Array<Record<string, unknown>>; soldOutForBedrooms: unknown }
    }
    expect(view.value.gate).toBe('bedrooms')
    expect(view.value.noPrice.map((n) => n.projectId)).toEqual(['proj-2', 'proj-3'])
    expect(view.value.noPrice.every((n) => !('layouts' in n))).toBe(true)
    expect(view.value.alternatives.every((n) => !('layouts' in n))).toBe(true)
    expect(view.value.soldOutForBedrooms).toEqual(sold)
  })

  it('an ineligible result is still untouched', async () => {
    const refusal: SearchResult = { found: false, reason: 'ineligible', why: 'financing' }
    const { tool: t, output } = await runTool(refusal)
    const toModelOutput = t.toModelOutput as NonNullable<typeof t.toModelOutput>
    expect(toModelOutput(output as never)).toEqual({ type: 'json', value: refusal })
  })

  it('a no_match with only sold-out notes records no rows', async () => {
    const sink: FinderRowSink = { rows: [{ projectId: 'stale' } as never] }
    await runTool({ found: false, reason: 'no_match', gate: 'bedrooms', soldOutForBedrooms: sold }, sink)
    expect(sink.rows).toEqual([])
  })

  it('the tool description names the new result shapes', () => {
    const t = makeSearchProjectsTool('en')
    const d = t.description ?? ''
    expect(d).toContain('noPrice')
    expect(d).toContain('closest_bedrooms')
    expect(d).toContain("gate 'bedrooms'")
  })

  it('skipClarification names the project-name lookup after a projectDetail miss', () => {
    const t = makeSearchProjectsTool('en')
    const schema = t.inputSchema as unknown as { shape: Record<string, { description?: string }> }
    expect(schema.shape.skipClarification.description).toContain('after projectDetail returned not_found')
  })

  it('statedCriteria still ignores freeText; a freeText-only call without skipClarification asks', async () => {
    const { statedCriteria } = await import('./tools')
    expect(
      statedCriteria({ locationPref: null, priceMin: null, priceMax: null, bedrooms: null, segment: 'unknown', freeText: 'DC Residensi' } as never),
    ).toEqual([])
    mocks.mockSearchProjects.mockResolvedValue(BIG_RESULT)
    const t = makeSearchProjectsTool('en')
    const execute = t.execute as NonNullable<typeof t.execute>
    const out = await execute({ ...INPUT, locationPref: null, priceMax: null, freeText: 'DC Residensi' }, {} as never)
    expect(out).toMatchObject({ reason: 'needs_clarification' })
    expect(mocks.mockSearchProjects).not.toHaveBeenCalled()
    await execute({ ...INPUT, locationPref: null, priceMax: null, freeText: 'DC Residensi', skipClarification: true }, {} as never)
    expect(mocks.mockSearchProjects).toHaveBeenCalledTimes(1)
  })
})

// ─── quick-kayinleong-117: bedroom ranges, floor-straddling layouts, pricedInArea ───
describe('searchProjects tool: bedroomsMax, bedroomPriceMaxRM and pricedInArea (quick-kayinleong-117)', () => {
  beforeEach(() => {
    mocks.mockSearchProjects.mockReset()
    mocks.mockCollateralGet.mockReset()
    mocks.mockCollateralGet.mockResolvedValue({ empty: true, docs: [] })
  })

  const J3 = { label: 'Type J3', bedrooms: 2, bedroomsText: '2', priceRM: 1_200_000, priceMaxRM: 1_690_000 as number | null, sizeSqft: null }

  it('F1: bedroomsMax is in the input schema and reaches searchProjects (null when omitted)', async () => {
    mocks.mockSearchProjects.mockResolvedValue({ found: false, reason: 'no_match', gate: 'bedrooms' })
    const t = makeSearchProjectsTool('en')
    const execute = t.execute as NonNullable<typeof t.execute>
    const schema = t.inputSchema as unknown as { shape: Record<string, { description?: string }> }
    expect(schema.shape.bedroomsMax.description).toContain('2 or 3')

    await execute({ ...INPUT, bedrooms: 2, bedroomsMax: 3 }, {} as never)
    expect(mocks.mockSearchProjects.mock.calls[0][0]).toMatchObject({ bedrooms: 2, bedroomsMax: 3 })
    await execute({ ...INPUT, bedrooms: 3 }, {} as never)
    expect(mocks.mockSearchProjects.mock.calls[1][0]).toMatchObject({ bedrooms: 3, bedroomsMax: null })
  })

  it('F1: the input is rejected unless 0 <= bedrooms <= bedroomsMax <= 10 in whole numbers', () => {
    const t = makeSearchProjectsTool('en')
    const schema = t.inputSchema as unknown as { safeParse: (v: unknown) => { success: boolean } }
    const ok = (o: Record<string, unknown>) => schema.safeParse({ ...INPUT, ...o }).success
    expect(ok({ bedrooms: 2, bedroomsMax: 3 })).toBe(true)
    expect(ok({ bedrooms: 3, bedroomsMax: 3 })).toBe(true)
    expect(ok({ bedrooms: 0, bedroomsMax: 10 })).toBe(true)
    expect(ok({ bedrooms: 3 })).toBe(true)
    expect(ok({ bedrooms: 3, bedroomsMax: null })).toBe(true)
    expect(ok({ bedrooms: 3, bedroomsMax: 2 })).toBe(false)
    expect(ok({ bedrooms: 2, bedroomsMax: 11 })).toBe(false)
    expect(ok({ bedrooms: 2, bedroomsMax: 2.5 })).toBe(false)
    expect(ok({ bedrooms: -1, bedroomsMax: 2 })).toBe(false)
    expect(ok({ bedrooms: null, bedroomsMax: 3 })).toBe(false)
  })

  it('F2: a straddling layout puts bedroomPriceMaxRM on its row; a row without one has no such key', async () => {
    const sink: FinderRowSink = { rows: [] }
    const straddle: ProjectMatch = { ...makeMatch(1), bedroomLayout: J3, bedroomPriceMaxRM: 1_690_000 }
    const plain: ProjectMatch = { ...makeMatch(2), bedroomLayout: { ...J3, priceRM: 1_800_000, priceMaxRM: null } }
    mocks.mockSearchProjects.mockResolvedValue({ found: true, matches: [straddle, plain] })
    const t = makeSearchProjectsTool('en', sink)
    const execute = t.execute as NonNullable<typeof t.execute>
    await execute({ ...INPUT, bedrooms: 2 }, {} as never)
    expect(sink.rows[0]).toMatchObject({ bedroomPriceRM: 1_200_000, bedroomPriceMaxRM: 1_690_000 })
    expect('bedroomPriceMaxRM' in sink.rows[1]).toBe(false)
    expect(FinderRowSchema.parse(sink.rows[0]).bedroomPriceMaxRM).toBe(1_690_000)
  })

  it('F4: pricedInArea reaches the model on a no_match, and the description names it', async () => {
    const refusal: SearchResult = { found: false, reason: 'no_match', gate: 'price', pricedInArea: 0 }
    mocks.mockSearchProjects.mockResolvedValue(refusal)
    const t = makeSearchProjectsTool('en')
    const execute = t.execute as NonNullable<typeof t.execute>
    const output = await execute(INPUT, {} as never)
    const toModelOutput = t.toModelOutput as NonNullable<typeof t.toModelOutput>
    expect(toModelOutput(output as never)).toEqual({ type: 'json', value: refusal })
    expect(t.description).toContain('pricedInArea')
  })
})
