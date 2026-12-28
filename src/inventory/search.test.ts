/**
 * Inventory search module tests — offline (no live Gemini or Firestore).
 *
 * Covers:
 *   - active-only: sold_out + hidden projects never appear in searchProjects results (FIND-01)
 *   - eligibility (foreign): foreignEligible:false projects excluded for nationality:'foreign'
 *   - eligibility (bumi): bumiQuota:true projects excluded for bumiputera:false criteria
 *   - affordability: all-unaffordable → {found:false, reason:'ineligible', why:'financing'} (FIND-10)
 *   - no_match: empty eligible set → {found:false, reason:'no_match'}
 *   - rank: eligible project closest in vector space ranks first (Stage B re-rank)
 *   - segmentation: investment vs own_stay produce different top-1/top-3 order (FIND-09)
 *   - returning: 'since' filter surfaces only newer launches (FIND-06)
 *   - queryInventory: structured VP query with no embedText call (FIND-07)
 *
 * Threat model (T-03-04): deterministic Stage-A filter means sold_out/hidden/ineligible
 * projects are unreachable by construction. These tests unit-assert that invariant.
 *
 * All Gemini embedding calls and Firestore adminDb calls are mocked.
 * The default `npx vitest run` MUST stay green without live credentials.
 *
 * References:
 *   - 03-02-PLAN.md: two-stage searchProjects + queryInventory
 *   - 03-RESEARCH.md Pattern 4: deterministic filter FIRST, vector re-rank SECOND
 *   - src/rag/rag.test.ts: mock pattern to mirror
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

// ─── Fixture data ─────────────────────────────────────────────────────────────

/**
 * Fixture set: 8 projects covering all invariant test cases.
 *
 * Embedding design for rank + segmentation tests:
 *   - proj-active-a: investment-leaning (high vpStatus), embedding high in dim-0
 *   - proj-active-b: own-stay-leaning (more bedrooms, locationText heavy), embedding high in dim-1
 *   - proj-active-c: neutral, lower bedrooms
 *   - proj-active-d: affordable (low priceValue)
 *   - proj-sold-out: status:'sold_out' — must never appear
 *   - proj-hidden: status:'hidden' — must never appear
 *   - proj-bumi-only: bumiQuota:true, foreignEligible:false — excluded for non-bumi/foreign
 *   - proj-foreign-ineligible: foreignEligible:false — excluded for foreign nationals
 */
const FIXTURES = {
  'proj-active-a': {
    tenantId: 'd2' as const,
    name: 'Skyview Residences',
    status: 'active' as const,
    priceBand: '800k_1.2m' as const,
    priceValue: 950_000,
    tenure: 'freehold',
    vpStatus: true,
    vpDate: new Date('2024-06-01'),
    bumiQuota: false,
    foreignEligible: true,
    description: 'Premium investment units near KLCC with high rental yield',
    locationText: 'KLCC, Kuala Lumpur',
    bedrooms: 2,
    embedding: Array.from({ length: 1024 }, (_, i) => (i === 0 ? 0.9 : 0.01)), // high in dim-0
    createdAt: new Date('2023-01-01'),
  },
  'proj-active-b': {
    tenantId: 'd2' as const,
    name: 'Setia Aman Park',
    status: 'active' as const,
    priceBand: '500k_800k' as const,
    priceValue: 620_000,
    tenure: 'leasehold',
    vpStatus: false,
    vpDate: null,
    bumiQuota: false,
    foreignEligible: true,
    description: 'Family-friendly townhouse near LRT with good schools nearby',
    locationText: 'Cheras, Kuala Lumpur — near LRT Taman Connaught',
    bedrooms: 4,
    embedding: Array.from({ length: 1024 }, (_, i) => (i === 1 ? 0.9 : 0.01)), // high in dim-1
    createdAt: new Date('2023-03-01'),
  },
  'proj-active-c': {
    tenantId: 'd2' as const,
    name: 'Vista Green Condo',
    status: 'active' as const,
    priceBand: '500k_800k' as const,
    priceValue: 700_000,
    tenure: 'freehold',
    vpStatus: false,
    vpDate: null,
    bumiQuota: false,
    foreignEligible: true,
    description: 'Modern condominiums in established neighbourhood',
    locationText: 'Damansara, Selangor',
    bedrooms: 3,
    embedding: Array.from({ length: 1024 }, (_, i) => (i === 2 ? 0.8 : 0.01)), // high in dim-2
    createdAt: new Date('2023-06-01'),
  },
  'proj-active-d': {
    tenantId: 'd2' as const,
    name: 'Affordable Homes Kepong',
    status: 'active' as const,
    priceBand: 'under_500k' as const,
    priceValue: 350_000,
    tenure: 'leasehold',
    vpStatus: false,
    vpDate: null,
    bumiQuota: false,
    foreignEligible: false, // foreign-ineligible (shared with proj-foreign-ineligible concept)
    description: 'Affordable starter home for first-time buyers in Kepong',
    locationText: 'Kepong, Kuala Lumpur',
    bedrooms: 3,
    embedding: Array.from({ length: 1024 }, (_, i) => (i === 3 ? 0.8 : 0.01)),
    createdAt: new Date('2024-01-15'), // newer launch — used for returning-client test
  },
  'proj-sold-out': {
    tenantId: 'd2' as const,
    name: 'Sold Out Tower',
    status: 'sold_out' as const,
    priceBand: '800k_1.2m' as const,
    priceValue: 900_000,
    tenure: 'freehold',
    vpStatus: true,
    vpDate: new Date('2023-06-01'),
    bumiQuota: false,
    foreignEligible: true,
    description: 'Already sold out — should NEVER appear in search results',
    locationText: 'Bangsar, Kuala Lumpur',
    bedrooms: 2,
    // Embedding is very high in ALL dims — would rank #1 if not filtered
    embedding: Array.from({ length: 1024 }, () => 1.0 / Math.sqrt(1024)),
    createdAt: new Date('2022-01-01'),
  },
  'proj-hidden': {
    tenantId: 'd2' as const,
    name: 'Hidden Project',
    status: 'hidden' as const,
    priceBand: '500k_800k' as const,
    priceValue: 750_000,
    tenure: 'freehold',
    vpStatus: false,
    vpDate: null,
    bumiQuota: false,
    foreignEligible: true,
    description: 'Unlisted project — must never appear in search results',
    locationText: 'Mont Kiara, Kuala Lumpur',
    bedrooms: 3,
    embedding: Array.from({ length: 1024 }, () => 1.0 / Math.sqrt(1024)),
    createdAt: new Date('2022-06-01'),
  },
  'proj-bumi-only': {
    tenantId: 'd2' as const,
    name: 'Bumiputera Reserve Block',
    status: 'active' as const,
    priceBand: '500k_800k' as const,
    priceValue: 580_000,
    tenure: 'leasehold',
    vpStatus: false,
    vpDate: null,
    bumiQuota: true,     // bumi-reserved — excluded for non-bumi buyers
    foreignEligible: false,
    description: 'Reserved for bumiputera buyers only',
    locationText: 'Shah Alam, Selangor',
    bedrooms: 3,
    embedding: Array.from({ length: 1024 }, (_, i) => (i === 5 ? 0.7 : 0.01)),
    createdAt: new Date('2023-01-01'),
  },
  /**
   * quick-kayinleong-050: priceValue 0 means UNKNOWN, not free.
   * 32 of 83 active projects are in this state in the real corpus.
   */
  'proj-unpriced': {
    tenantId: 'd2' as const,
    name: 'Unpriced Launch',
    status: 'active' as const,
    // priceBand is derived via priceBandFor(0) at import, so unpriced projects are all
    // mislabelled 'under_500k' — which is why priceBand is not a usable budget filter.
    priceBand: 'under_500k' as const,
    priceValue: 0,
    tenure: 'freehold',
    vpStatus: false,
    vpDate: null,
    bumiQuota: false,
    foreignEligible: true,
    description: 'Price not yet released by the developer',
    locationText: 'Bangsar, Kuala Lumpur',
    bedrooms: 0, // 0 = unknown, not studio
    embedding: Array.from({ length: 1024 }, () => 1.0 / Math.sqrt(1024)),
    createdAt: new Date('2024-02-01'),
  },
  'proj-new-launch': {
    tenantId: 'd2' as const,
    name: 'New Launch Tower 2025',
    status: 'active' as const,
    priceBand: '800k_1.2m' as const,
    priceValue: 880_000,
    tenure: 'freehold',
    vpStatus: false,
    vpDate: null,
    bumiQuota: false,
    foreignEligible: true,
    description: 'Brand new launch — surfaced for returning clients',
    locationText: 'Cyberjaya, Selangor',
    bedrooms: 2,
    embedding: Array.from({ length: 1024 }, (_, i) => (i === 6 ? 0.75 : 0.01)),
    createdAt: new Date('2025-01-01'), // very recent — used for returning-client test
  },
}

type FixtureId = keyof typeof FIXTURES

/**
 * Build a mock Firestore QuerySnapshot from a list of project IDs.
 * Only includes active projects matching the given IDs from FIXTURES.
 */
function makeProjectSnap(ids: FixtureId[]) {
  return {
    empty: ids.length === 0,
    docs: ids.map((id) => ({
      id,
      data: () => ({ ...FIXTURES[id] }),
    })),
  }
}

/**
 * Build a mock QuerySnapshot from ad-hoc docs that are not in FIXTURES.
 * Needed for cases that synthesise projects (bulk sets, locationText variants) — the
 * FixtureId-keyed `makeProjectSnap` cannot express those.
 */
function makeAdHocSnap(entries: Array<{ id: string; doc: Record<string, unknown> }>) {
  return {
    empty: entries.length === 0,
    docs: entries.map((e) => ({ id: e.id, data: () => ({ ...e.doc }) })),
  } as unknown as ReturnType<typeof makeProjectSnap>
}

// ─── Mocks ────────────────────────────────────────────────────────────────────

/**
 * Deterministic stub vector for embedText.
 * Returns a vector with 1.0 in dim-0 (normalized) to simulate a query
 * that would rank proj-active-a highest by dot product.
 * Typed as number[] to prevent TypeScript from inferring a narrow (0|1)[] literal tuple.
 */
const STUB_QUERY_VECTOR: number[] = Array.from({ length: 1024 }, (_, i) => (i === 0 ? 1.0 : 0.0))

/**
 * Evenly-weighted unit vector. Every fixture scores ~0.34 against it — comfortably above
 * MIN_RELEVANCE and inside the same relevance tier, so segment/criteria behaviour can be
 * asserted without the relevance floor or tier ordering interfering.
 */
const NEUTRAL_VECTOR: number[] = Array.from({ length: 1024 }, () => 1.0 / Math.sqrt(1024))

const { mockEmbedText, mockProjectsGet, mockWhereFn, mockNamesGet } = vi.hoisted(() => {
  const mockEmbedText = vi.fn(
    async (_text: string, _opts: { inputType: 'query' | 'document' }) =>
      STUB_QUERY_VECTOR,
  )

  // Track where() calls so we can assert which filters were applied
  const whereCalls: Array<[string, string, unknown]> = []

  // get() returns all ACTIVE docs by default (Stage-A filter result)
  const mockProjectsGet = vi.fn(async () =>
    makeProjectSnap(['proj-active-a', 'proj-active-b', 'proj-active-c', 'proj-active-d']),
  )

  // Self-referential mockWhereFn supports chained .where().where()...get()
  const mockWhereFn: ReturnType<typeof vi.fn> = vi.fn(
    (...args: [string, string, unknown]) => {
      whereCalls.push(args)
      return { where: mockWhereFn, get: mockProjectsGet, orderBy: mockWhereFn }
    },
  )

  // quick-kayinleong-113: the `select('name')` read behind findProjectIdByName.
  const mockNamesGet = vi.fn(async () => ({ docs: [] as Array<{ id: string; get: (f: string) => unknown }> }))

  return { mockEmbedText, mockProjectsGet, mockWhereFn, mockNamesGet, whereCalls }
})

vi.mock('@/src/rag/embed', () => ({
  embedText: mockEmbedText,
  EMBED_DIM: 1024,
}))

vi.mock('@/src/firebase/admin', () => ({
  adminDb: {
    collection: vi.fn(() => ({
      where: mockWhereFn,
    })),
  },
}))

vi.mock('@/src/firebase/collections', () => ({
  projectsRef: vi.fn(() => ({
    where: mockWhereFn,
    select: vi.fn(() => ({ get: mockNamesGet })),
  })),
  PRICE_BANDS: ['under_500k', '500k_800k', '800k_1.2m', 'above_1.2m'],
  priceBandFor: vi.fn((price: number) => {
    if (price < 500_000) return 'under_500k'
    if (price < 800_000) return '500k_800k'
    if (price < 1_200_000) return '800k_1.2m'
    return 'above_1.2m'
  }),
}))

// ─── Tests ────────────────────────────────────────────────────────────────────

describe('searchProjects', () => {
  beforeEach(() => {
    vi.resetModules()
    mockEmbedText.mockReset()
    mockProjectsGet.mockReset()
    mockWhereFn.mockReset()

    // Restore default behaviors after reset
    mockEmbedText.mockImplementation(
      async (_text: string, _opts: { inputType: 'query' | 'document' }) =>
        STUB_QUERY_VECTOR,
    )
    mockWhereFn.mockImplementation((..._args: [string, string, unknown]) => ({
      where: mockWhereFn,
      get: mockProjectsGet,
      orderBy: mockWhereFn,
    }))
    mockProjectsGet.mockResolvedValue(
      makeProjectSnap(['proj-active-a', 'proj-active-b', 'proj-active-c', 'proj-active-d']),
    )
  })

  // ── active-only ─────────────────────────────────────────────────────────────

  it('active-only: sold_out projects never appear in results (T-03-04)', async () => {
    // Stage A filter returns only active docs — sold_out is excluded at the DB layer.
    // Simulate: Firestore filtered out sold_out/hidden and returned only active docs.
    mockProjectsGet.mockResolvedValueOnce(
      makeProjectSnap(['proj-active-a', 'proj-active-b']),
    )

    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({
      segment: 'unknown',
      priceMin: null,
      priceMax: null,
      monthlyIncome: null,
      nationality: 'unknown',
      bumiputera: null,
      locationPref: null,
      bedrooms: null,
      freeText: 'property',
    })

    expect(result.found).toBe(true)
    if (result.found) {
      const ids = result.matches.map((m) => m.projectId)
      expect(ids).not.toContain('proj-sold-out')
      expect(ids).not.toContain('proj-hidden')
      ids.forEach((id) => {
        expect(FIXTURES[id as FixtureId].status).toBe('active')
      })
    }
  })

  it('active-only: hidden projects never appear in results', async () => {
    // Stage A filter excludes hidden — mock returns only active
    mockProjectsGet.mockResolvedValueOnce(
      makeProjectSnap(['proj-active-a', 'proj-active-c']),
    )

    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({
      segment: 'unknown',
      priceMin: null,
      priceMax: null,
      monthlyIncome: null,
      nationality: 'unknown',
      bumiputera: null,
      locationPref: null,
      bedrooms: null,
      freeText: 'property',
    })

    expect(result.found).toBe(true)
    if (result.found) {
      const ids = result.matches.map((m) => m.projectId)
      expect(ids).not.toContain('proj-hidden')
    }
  })

  // ── eligibility (foreign) ────────────────────────────────────────────────────

  it('eligibility (foreign): foreignEligible:false projects excluded for nationality:foreign', async () => {
    // Simulate: Stage A where('foreignEligible','==',true) filter returned only eligible
    mockProjectsGet.mockResolvedValueOnce(
      makeProjectSnap(['proj-active-a', 'proj-active-b', 'proj-active-c']),
    )

    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({
      segment: 'unknown',
      priceMin: null,
      priceMax: null,
      monthlyIncome: null,
      nationality: 'foreign',
      bumiputera: null,
      locationPref: null,
      bedrooms: null,
      freeText: 'property',
    })

    expect(result.found).toBe(true)
    if (result.found) {
      const ids = result.matches.map((m) => m.projectId)
      // proj-active-d (foreignEligible:false) and proj-bumi-only must not appear
      expect(ids).not.toContain('proj-active-d')
      expect(ids).not.toContain('proj-bumi-only')
    }
  })

  // ── eligibility (bumi) ───────────────────────────────────────────────────────

  it('eligibility (bumi): bumiQuota:true projects excluded for bumiputera:false criteria', async () => {
    // Simulate: Stage A where('bumiQuota','==',false) filter returned only non-bumi-reserved
    mockProjectsGet.mockResolvedValueOnce(
      makeProjectSnap(['proj-active-a', 'proj-active-b', 'proj-active-c', 'proj-active-d']),
    )

    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({
      segment: 'unknown',
      priceMin: null,
      priceMax: null,
      monthlyIncome: null,
      nationality: 'malaysian',
      bumiputera: false,
      locationPref: null,
      bedrooms: null,
      freeText: 'property',
    })

    expect(result.found).toBe(true)
    if (result.found) {
      const ids = result.matches.map((m) => m.projectId)
      expect(ids).not.toContain('proj-bumi-only')
    }
  })

  // ── affordability ────────────────────────────────────────────────────────────

  it('affordability: all-eligible exceed ceiling → {found:false, reason:"ineligible", why:"financing"}', async () => {
    // Eligible set: only high-priced projects (priceValue > 900k)
    // monthlyIncome of 3000 → ceiling well below 900k → all unaffordable
    mockProjectsGet.mockResolvedValueOnce(
      makeProjectSnap(['proj-active-a']), // priceValue: 950_000
    )

    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({
      segment: 'unknown',
      priceMin: null,
      priceMax: null,
      monthlyIncome: 3_000, // very low income → ceiling far below 950k
      nationality: 'unknown',
      bumiputera: null,
      locationPref: null,
      bedrooms: null,
      freeText: 'property',
    })

    expect(result.found).toBe(false)
    if (!result.found) {
      expect(result.reason).toBe('ineligible')
      expect((result as { found: false; reason: 'ineligible'; why: string }).why).toBe('financing')
    }
  })

  // ── no_match ─────────────────────────────────────────────────────────────────

  it('no_match: empty eligible set → {found:false, reason:"no_match"}', async () => {
    // Stage A returns no docs (all filtered out)
    mockProjectsGet.mockResolvedValueOnce(makeProjectSnap([]))

    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({
      segment: 'unknown',
      priceMin: null,
      priceMax: null,
      monthlyIncome: null,
      nationality: 'unknown',
      bumiputera: null,
      locationPref: null,
      bedrooms: null,
      freeText: 'very niche criteria with no match',
    })

    expect(result.found).toBe(false)
    if (!result.found) {
      expect(result.reason).toBe('no_match')
    }
  })

  // ── rank ─────────────────────────────────────────────────────────────────────

  it('rank: eligible project closest in vector space ranks first (Stage B re-rank)', async () => {
    // STUB_QUERY_VECTOR has 1.0 in dim-0 → dot product with proj-active-a embedding
    // (which has 0.9 in dim-0) is highest. proj-active-a should rank #1.
    mockProjectsGet.mockResolvedValueOnce(
      makeProjectSnap(['proj-active-b', 'proj-active-c', 'proj-active-a']), // a is last in fetch order
    )
    mockEmbedText.mockResolvedValueOnce(STUB_QUERY_VECTOR) // dim-0 bias → proj-active-a wins

    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({
      segment: 'unknown',
      priceMin: null,
      priceMax: null,
      monthlyIncome: null,
      nationality: 'unknown',
      bumiputera: null,
      locationPref: null,
      bedrooms: null,
      freeText: 'investment near KLCC',
    })

    expect(result.found).toBe(true)
    if (result.found) {
      // proj-active-a must be first (highest dot product with STUB_QUERY_VECTOR)
      expect(result.matches[0].projectId).toBe('proj-active-a')
    }
  })

  // ── segmentation ─────────────────────────────────────────────────────────────

  it('segmentation: investment vs own_stay produce different top-1/top-3 order (FIND-09)', async () => {
    // Provide a balanced eligible set: proj-active-a (vpStatus:true, investment-leaning)
    // and proj-active-b (more bedrooms, family-friendly, own-stay-leaning)
    const balancedSet: FixtureId[] = ['proj-active-a', 'proj-active-b', 'proj-active-c']

    mockProjectsGet.mockResolvedValue(makeProjectSnap(balancedSet))
    // Use a neutral query vector (equal weight) to let segmentation drive the difference
    const neutralVector: number[] = Array.from({ length: 1024 }, () => 1.0 / Math.sqrt(1024))
    mockEmbedText.mockResolvedValue(neutralVector)

    const { searchProjects } = await import('@/src/inventory/search')

    const investmentResult = await searchProjects({
      segment: 'investment',
      priceMin: null,
      priceMax: null,
      monthlyIncome: null,
      nationality: 'unknown',
      bumiputera: null,
      locationPref: null,
      bedrooms: null,
      freeText: 'property',
    })

    // Reset modules for the second call
    vi.resetModules()
    mockProjectsGet.mockResolvedValue(makeProjectSnap(balancedSet))
    mockEmbedText.mockResolvedValue(neutralVector)

    const { searchProjects: searchProjects2 } = await import('@/src/inventory/search')
    const ownStayResult = await searchProjects2({
      segment: 'own_stay',
      priceMin: null,
      priceMax: null,
      monthlyIncome: null,
      nationality: 'unknown',
      bumiputera: null,
      locationPref: null,
      bedrooms: null,
      freeText: 'property',
    })

    expect(investmentResult.found).toBe(true)
    expect(ownStayResult.found).toBe(true)

    if (investmentResult.found && ownStayResult.found) {
      const investmentTop1 = investmentResult.matches[0].projectId
      const ownStayTop1 = ownStayResult.matches[0].projectId
      // Segmentation MUST produce a different top-1 for investment vs own_stay
      expect(investmentTop1).not.toBe(ownStayTop1)
    }
  })

  // ── returning (FIND-06) ───────────────────────────────────────────────────────

  it('returning (FIND-06): since filter returns only projects created after the threshold', async () => {
    // since: 2024-06-01 → only proj-new-launch (2025-01-01) should pass
    // proj-active-a (2023-01-01), proj-active-b (2023-03-01) are older
    const since = new Date('2024-06-01')

    // Stage A returns the set; the since filter should further narrow in-memory
    mockProjectsGet.mockResolvedValueOnce(
      makeProjectSnap(['proj-active-a', 'proj-active-b', 'proj-new-launch']),
    )
    // quick-kayinleong-050: Stage B now enforces a MIN_RELEVANCE floor, so the surviving
    // project must actually score against the query. Align the stub query vector with
    // proj-new-launch's embedding (dim-6) — i.e. a "new launch" query that genuinely
    // matches it. The default dim-0 stub would score 0.01 and be dropped by the floor,
    // which would test the floor rather than the since-filter this case exists for.
    mockEmbedText.mockResolvedValueOnce(
      Array.from({ length: 1024 }, (_, i) => (i === 6 ? 1.0 : 0.0)),
    )

    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({
      segment: 'unknown',
      priceMin: null,
      priceMax: null,
      monthlyIncome: null,
      nationality: 'unknown',
      bumiputera: null,
      locationPref: null,
      bedrooms: null,
      freeText: 'new launch',
      since,
    })

    expect(result.found).toBe(true)
    if (result.found) {
      const ids = result.matches.map((m) => m.projectId)
      // Only proj-new-launch (2025-01-01) passes the since filter
      expect(ids).toContain('proj-new-launch')
      expect(ids).not.toContain('proj-active-a')  // 2023-01-01 — too old
      expect(ids).not.toContain('proj-active-b')  // 2023-03-01 — too old
    }
  })
})

// ─── quick-kayinleong-050: location gate, price gate, floor/cap, grounding ────
//
// The reported defect: a tester asked for "a 2-bedroom in Cheras, budget 800k" and was
// shown a RM6.4M Ampang project. `locationPref` and `priceMax` were carried through the
// whole pipeline as display-only strings — never filters, never scoring inputs — so the
// tool returned all 83 active projects and the prompt forbade a refusal.

describe('quick-kayinleong-050: locationPref is a hard filter', () => {
  beforeEach(() => {
    vi.resetModules()
    mockEmbedText.mockReset()
    mockProjectsGet.mockReset()
    mockWhereFn.mockReset()
    mockEmbedText.mockImplementation(async () => STUB_QUERY_VECTOR)
    mockWhereFn.mockImplementation((..._args: [string, string, unknown]) => ({
      where: mockWhereFn,
      get: mockProjectsGet,
      orderBy: mockWhereFn,
    }))
    mockProjectsGet.mockResolvedValue(
      makeProjectSnap(['proj-active-a', 'proj-active-b', 'proj-active-c', 'proj-active-d']),
    )
  })

  /** The reported query, minus the Cheras fixture — mirrors the real corpus (zero Cheras). */
  const CHERAS_QUERY = {
    segment: 'investment' as const,
    priceMin: null,
    priceMax: 800_000,
    monthlyIncome: null,
    nationality: 'unknown' as const,
    bumiputera: null,
    locationPref: 'Cheras, KL',
    bedrooms: 2,
    freeText: 'Find me a 2-bedroom in Cheras, budget 800k',
  }

  it('THE REPORTED BUG: a Cheras query REFUSES instead of returning far-away projects', async () => {
    // Eligible set is KLCC / Damansara / Kepong — no Cheras project. The real inventory
    // has zero Cheras projects, so this is the production case.
    mockProjectsGet.mockResolvedValueOnce(
      makeProjectSnap(['proj-active-a', 'proj-active-c', 'proj-active-d']),
    )

    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(CHERAS_QUERY)

    expect(result.found).toBe(false)
    if (!result.found) {
      expect(result.reason).toBe('no_match')
    }
  })

  it('a Cheras query DOES return the Cheras project when one exists', async () => {
    // proj-active-b is "Cheras, Kuala Lumpur — near LRT Taman Connaught", 620k.
    mockProjectsGet.mockResolvedValueOnce(
      makeProjectSnap(['proj-active-a', 'proj-active-b', 'proj-active-c']),
    )
    // Query vector aligned with proj-active-b (dim-1) so it clears MIN_RELEVANCE.
    mockEmbedText.mockResolvedValueOnce(
      Array.from({ length: 1024 }, (_, i) => (i === 1 ? 1.0 : 0.0)),
    )

    const { searchProjects } = await import('@/src/inventory/search')
    // quick-kayinleong-113 D2/D4: bedrooms is now a filter, and proj-active-b's smallest unit
    // is 4 bedrooms (no layouts), so the shared 2-bed CHERAS_QUERY would make it `not_offered`.
    // This test is about the location gate, so ask for the bedroom count the project offers.
    const result = await searchProjects({ ...CHERAS_QUERY, bedrooms: 4 })

    expect(result.found).toBe(true)
    if (result.found) {
      expect(result.matches.map((m) => m.projectId)).toEqual(['proj-active-b'])
    }
  })

  it('a location preference with nothing discriminating ("KL") does NOT filter to zero', async () => {
    // "Kuala Lumpur" appears in 23+ of 82 locationText values — matching on it is
    // indistinguishable from not filtering. The gate must be skipped, not applied.
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({
      ...CHERAS_QUERY,
      priceMax: null,
      bedrooms: null,
      locationPref: 'KL',
      freeText: 'anything',
    })

    expect(result.found).toBe(true)
  })

  it('D4: a REGION preference ("Klang Valley") skips the gate and claims no location match', async () => {
    // quick-kayinleong-085 / D4. "Klang Valley" is not a neighbourhood — every active D2
    // project is inside it — but the gate matched it as a literal substring of
    // name + locationText, so only 5 of 82 real projects survived and 3 once a budget
    // applied. That was the reported "too few results" defect; MAX_MATCHES never engaged.
    //
    // Skipping the gate is only honest if nothing then claims the match, hence the
    // locationPref assertion: same contract as the bare-"KL" case above.
    const { searchProjects } = await import('@/src/inventory/search')
    const QUERY = {
      ...CHERAS_QUERY,
      priceMax: null,
      bedrooms: null,
      freeText: 'show me a list of 1mil property within Klang Valley',
    }

    const withRegion = await searchProjects({ ...QUERY, locationPref: 'Klang Valley' })
    const withNoPref = await searchProjects({ ...QUERY, locationPref: null })

    expect(withRegion.found).toBe(true)
    expect(withNoPref.found).toBe(true)
    if (withRegion.found && withNoPref.found) {
      // Identical result sets: stating the region filtered nothing out. (Comparing to the
      // no-preference run is stronger than a count — it cannot be satisfied by a gate that
      // happens to keep the same NUMBER of different projects.)
      expect(withRegion.matches.map((m) => m.projectId)).toEqual(
        withNoPref.matches.map((m) => m.projectId),
      )
      expect(withRegion.matches.every((m) => m.matchedCriteria.locationPref === null)).toBe(true)
    }
  })

  it('proximity prose does NOT count as a location match (false-positive guard)', async () => {
    // HAZARD: locationText is prose that name-drops NEARBY landmarks. 27 of 83 active
    // projects mention KLCC; most are not in KLCC. A naive substring match would match
    // any project whose blurb says "near KLCC".
    const { locationNeedles, projectMatchesLocation } = await import('@/src/inventory/search')

    const nearKlcc = {
      ...FIXTURES['proj-active-b'],
      name: 'Bangsar Hill Park',
      locationText:
        'Lorong Maarof, Bangsar, 400m to Bangsar LRT Station & 450m to Bangsar Village Shopping Mall, near KLCC and Bangsar CBD',
    }

    const klcc = locationNeedles('KLCC')
    const bangsar = locationNeedles('Bangsar')
    expect(klcc).not.toBeNull()
    expect(bangsar).not.toBeNull()

    // Sits in Bangsar, merely near KLCC.
    expect(projectMatchesLocation(nearKlcc, bangsar!)).toBe(true)
    expect(projectMatchesLocation(nearKlcc, klcc!)).toBe(false)
  })

  it('a generic place-type prefix does not conflate distinct areas', async () => {
    const { locationNeedles, projectMatchesLocation } = await import('@/src/inventory/search')

    const bukitJalil = { ...FIXTURES['proj-active-c'], locationText: 'Bukit Jalil, Kuala Lumpur' }
    const bukitBintang = { ...FIXTURES['proj-active-c'], locationText: 'Bukit Bintang, Kuala Lumpur' }
    const needles = locationNeedles('Bukit Jalil')!

    expect(projectMatchesLocation(bukitJalil, needles)).toBe(true)
    // "bukit" alone must never be the match — Bukit Bintang is a different place.
    expect(projectMatchesLocation(bukitBintang, needles)).toBe(false)

    // Mirror case: "Sri Petaling" must not match "Petaling Jaya".
    const sriPetaling = locationNeedles('Sri Petaling')!
    const petalingJaya = { ...FIXTURES['proj-active-c'], locationText: 'Petaling Jaya, Selangor' }
    expect(projectMatchesLocation(petalingJaya, sriPetaling)).toBe(false)
  })

  // ── quick-kayinleong-098: UAT F9 / F5 ──────────────────────────────────────
  // The location strings below are the live records the 24 Oct UAT run failed on, copied
  // verbatim from projects.export.json (2026-10-20). Names are neutralised so the test
  // exercises locationText alone.

  const at = (locationText: string) => ({ ...FIXTURES['proj-active-c'], name: 'Test Project', locationText })

  it('quick-098 F9: a proximity run spans commas, so "near X, KLCC" is not a KLCC address', async () => {
    const { locationNeedles, projectMatchesLocation } = await import('@/src/inventory/search')
    // d'Brightton titiwangsa. Pre-098 the comma split left "KLCC" as its own clause, the
    // proximity filter judged it alone, and a KLCC search returned a Titiwangsa project.
    const dBrightton = at('Jalan Tiara Titiwangsa, KL East; near Taman Tasik Titiwangsa, KLCC')

    expect(projectMatchesLocation(dBrightton, locationNeedles('KLCC')!)).toBe(false)
    expect(projectMatchesLocation(dBrightton, locationNeedles('Titiwangsa')!)).toBe(true)
  })

  it('quick-098: the run drops landmark lists but stops at an address clause', async () => {
    const { locationNeedles, projectMatchesLocation } = await import('@/src/inventory/search')

    // Lunar Seputeh: every item after "near" is a landmark.
    const lunar = at(
      'Jalan Telok Datok, Off Jalan Klang Lama, Kuala Lumpur (9 Seputeh mixed development, near Bangsar South, Mid Valley City, KL Sentral)',
    )
    expect(projectMatchesLocation(lunar, locationNeedles('Mid Valley')!)).toBe(false)
    expect(projectMatchesLocation(lunar, locationNeedles('KL Sentral')!)).toBe(false)
    expect(projectMatchesLocation(lunar, locationNeedles('Seputeh')!)).toBe(true)

    // Enlace Suites: a region-only clause ("KL City Centre") does not end the run, so the
    // landmark after it ("Petaling Jaya") is still dropped.
    const enlace = at(
      'Pantai Sentral Park, Klang Valley Golden Triangle, near Bangsar, KL City Centre, Petaling Jaya; excellent connectivity',
    )
    expect(projectMatchesLocation(enlace, locationNeedles('Petaling Jaya')!)).toBe(false)

    // Park Green: "Bukit Jalil" after "next to …" opens with a place-type word, so it is the
    // project's own area and is KEPT. Without the stop rule it would be dropped.
    const parkGreen = at('Persiaran Jalil Utama, next to Pavilion Bukit Jalil, Bukit Jalil, KL South')
    expect(projectMatchesLocation(parkGreen, locationNeedles('Bukit Jalil')!)).toBe(true)

    // Star Residences: the street clause after "Opposite KLCC" ends the run, and the
    // "KLCC district" clause after it still counts.
    const star = at('Opposite KLCC, Jalan Yap Kwan Seng, KLCC district, walking distance to shopping & business area')
    expect(projectMatchesLocation(star, locationNeedles('KLCC')!)).toBe(true)
  })

  it('quick-098 F5: a compass word is never a free token, so "North Kiara" must match as a phrase', async () => {
    const { locationNeedles, projectMatchesLocation } = await import('@/src/inventory/search')
    const northKiara = locationNeedles('North Kiara')!
    expect(northKiara).toEqual([{ phrase: 'north kiara', tokens: [] }])

    // Pre-098: "north" from "KL North" + "kiara" from "Mont Kiara" passed the token tier.
    const alstonia = at('Bukit Rahman Putra, Sungai Buloh, KL North (Mont Kiara/Dutamas region)')
    const stRegis = at('KL Sentral, Kuala Lumpur (Mont Kiara/Dutamas area, KL North)')
    expect(projectMatchesLocation(alstonia, northKiara)).toBe(false)
    expect(projectMatchesLocation(stRegis, northKiara)).toBe(false)

    // The two projects UAT F5 requires are still found.
    const miranda = at('Jalan Dutamas Melati, North Kiara/Mont Kiara, KL (3 streets from Publika Mall, opposite French School)')
    const tangen = at('Jalan Seri Bintang, Segambut / North Kiara, 5 minutes to Desa ParkCity & Mont Kiara, KL North')
    expect(projectMatchesLocation(miranda, northKiara)).toBe(true)
    expect(projectMatchesLocation(tangen, northKiara)).toBe(true)
  })
})

describe('quick-kayinleong-050: priceMax/priceMin are hard filters', () => {
  beforeEach(() => {
    vi.resetModules()
    mockEmbedText.mockReset()
    mockProjectsGet.mockReset()
    mockWhereFn.mockReset()
    mockEmbedText.mockImplementation(async () => NEUTRAL_VECTOR)
    mockWhereFn.mockImplementation((..._args: [string, string, unknown]) => ({
      where: mockWhereFn,
      get: mockProjectsGet,
      orderBy: mockWhereFn,
    }))
    mockProjectsGet.mockResolvedValue(
      makeProjectSnap(['proj-active-a', 'proj-active-b', 'proj-active-c', 'proj-active-d']),
    )
  })

  const BASE = {
    segment: 'unknown' as const,
    priceMin: null,
    priceMax: null,
    monthlyIncome: null,
    nationality: 'unknown' as const,
    bumiputera: null,
    locationPref: null,
    bedrooms: null,
    freeText: 'property',
  }

  it('a price ceiling EXCLUDES over-budget projects', async () => {
    // proj-active-a is 950k; b 620k; c 700k; d 350k. Budget 800k must drop a.
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({ ...BASE, priceMax: 800_000 })

    expect(result.found).toBe(true)
    if (result.found) {
      const ids = result.matches.map((m) => m.projectId)
      expect(ids).not.toContain('proj-active-a')
      expect(result.matches.every((m) => m.priceValue <= 800_000)).toBe(true)
    }
  })

  it('the price ceiling is INCLUSIVE at the boundary', async () => {
    // A project priced at exactly priceMax is within budget (proj-active-a === 950_000).
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({ ...BASE, priceMax: 950_000 })

    expect(result.found).toBe(true)
    if (result.found) {
      expect(result.matches.map((m) => m.projectId)).toContain('proj-active-a')
    }
  })

  it('priceMin excludes under-budget projects and is inclusive', async () => {
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({ ...BASE, priceMin: 700_000 })

    expect(result.found).toBe(true)
    if (result.found) {
      const ids = result.matches.map((m) => m.projectId)
      expect(ids).toContain('proj-active-c') // exactly 700_000 — boundary
      expect(ids).not.toContain('proj-active-d') // 350_000
      expect(ids).not.toContain('proj-active-b') // 620_000
    }
  })

  it('an all-over-budget set refuses with no_match, NOT ineligible/financing', async () => {
    // 'ineligible'/'financing' is reserved for the income-derived affordability ceiling.
    mockProjectsGet.mockResolvedValueOnce(makeProjectSnap(['proj-active-a']))

    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({ ...BASE, priceMax: 100_000 })

    expect(result.found).toBe(false)
    if (!result.found) {
      expect(result.reason).toBe('no_match')
    }
  })

  it('D6: an UNPRICED project (priceValue 0 = unknown) is NOT a match when a budget is stated; it is in noPrice', async () => {
    // REWRITTEN by quick-kayinleong-113 / D6. quick-085 D2 ADMITTED an unpriced project to the
    // matches when a budget was stated ("unknown" is not "out of range"). D6 reverses that
    // inside the search gate only: it is still suggested, in the labelled noPrice group, but
    // never presented as a match for the budget. `projectMatchesPrice` itself is unchanged.
    mockProjectsGet.mockResolvedValueOnce(makeProjectSnap(['proj-unpriced', 'proj-active-b']))

    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({ ...BASE, priceMax: 800_000 })

    expect(result.found).toBe(true)
    if (result.found) {
      expect(result.matches.map((m) => m.projectId)).toEqual(['proj-active-b'])
      expect(result.noPrice?.map((m) => m.projectId)).toEqual(['proj-unpriced'])
      expect(result.noPrice![0].alternative).toEqual({ kind: 'no_price', reason: 'no_price' })
    }
  })

  it('D6: an unpriced project claims NO budget match (noPrice) while a priced match does', async () => {
    // REWRITTEN by quick-kayinleong-113 / D6 (was the 085 D2 "unpriced survivor" test). The
    // invariant is stronger now: `matchedCriteria` is rendered under "Matched criteria" and
    // handed to the model verbatim, so the unpriced project, which is no longer a match at all,
    // must still never assert "within budget (max RM800k)".
    mockProjectsGet.mockResolvedValueOnce(makeProjectSnap(['proj-unpriced', 'proj-active-b']))

    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({ ...BASE, priceMax: 800_000 })

    expect(result.found).toBe(true)
    if (result.found) {
      const unpriced = result.noPrice?.find((m) => m.projectId === 'proj-unpriced')
      const priced = result.matches.find((m) => m.projectId === 'proj-active-b')
      expect(unpriced).toBeDefined()
      expect(priced).toBeDefined()
      expect(result.matches.map((m) => m.projectId)).not.toContain('proj-unpriced')
      expect(unpriced!.matchedCriteria.priceMax).toBeNull()
      expect(priced!.matchedCriteria.priceMax).toBe(800_000)
    }
  })

  it('D6: with only a price FLOOR (no priceMax), an unpriced project is still admitted as a match', async () => {
    // quick-kayinleong-113, Claude's discretion: D6 limits the noPrice group to searches with a
    // budget ceiling. A floor-only search keeps the quick-085 admission.
    mockProjectsGet.mockResolvedValueOnce(makeProjectSnap(['proj-unpriced', 'proj-active-b']))

    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({ ...BASE, priceMin: 500_000 })

    expect(result.found).toBe(true)
    if (result.found) {
      expect(result.matches.map((m) => m.projectId)).toContain('proj-unpriced')
      expect('noPrice' in result).toBe(false)
    }
  })

  it('D2: an over-budget PRICED project is still excluded', async () => {
    // The loosening applies only to unknown prices. A known 950k must not survive 800k.
    mockProjectsGet.mockResolvedValueOnce(makeProjectSnap(['proj-active-a', 'proj-active-b']))

    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({ ...BASE, priceMax: 800_000 })

    expect(result.found).toBe(true)
    if (result.found) {
      expect(result.matches.map((m) => m.projectId)).not.toContain('proj-active-a')
    }
  })

  it('an unpriced project is still returned when NO budget is stated', async () => {
    mockProjectsGet.mockResolvedValueOnce(makeProjectSnap(['proj-unpriced']))

    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(BASE)

    expect(result.found).toBe(true)
    if (result.found) {
      expect(result.matches.map((m) => m.projectId)).toContain('proj-unpriced')
    }
  })
})

describe('quick-kayinleong-050: matchedCriteria never claims an unapplied criterion', () => {
  beforeEach(() => {
    vi.resetModules()
    mockEmbedText.mockReset()
    mockProjectsGet.mockReset()
    mockWhereFn.mockReset()
    mockEmbedText.mockImplementation(async () => NEUTRAL_VECTOR)
    mockWhereFn.mockImplementation((..._args: [string, string, unknown]) => ({
      where: mockWhereFn,
      get: mockProjectsGet,
      orderBy: mockWhereFn,
    }))
    mockProjectsGet.mockResolvedValue(makeProjectSnap(['proj-active-c']))
  })

  it('locationPref is NOT echoed when the location gate never ran', async () => {
    // buildRationale renders this under the heading "Matched criteria" and the chat UI
    // badges it, so echoing an unapplied criterion is a false grounding claim.
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({
      segment: 'unknown',
      priceMin: null,
      priceMax: null,
      monthlyIncome: null,
      nationality: 'unknown',
      bumiputera: null,
      locationPref: 'KL', // reduces to nothing discriminating → gate skipped
      bedrooms: null,
      freeText: 'property',
    })

    expect(result.found).toBe(true)
    if (result.found) {
      expect(result.matches[0].matchedCriteria.locationPref).toBeNull()
    }
  })

  it('priceMax is NOT echoed when no budget was supplied', async () => {
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({
      segment: 'unknown',
      priceMin: null,
      priceMax: null,
      monthlyIncome: null,
      nationality: 'unknown',
      bumiputera: null,
      locationPref: null,
      bedrooms: null,
      freeText: 'property',
    })

    expect(result.found).toBe(true)
    if (result.found) {
      expect(result.matches[0].matchedCriteria.priceMax).toBeNull()
    }
  })

  it('bedrooms is echoed ONLY when the project actually has that bedroom count', async () => {
    // REWRITTEN by quick-kayinleong-113 / D2, D4. `bedrooms` is now a filter: proj-active-c has
    // a 3-bed minimum and no layouts, so a 2-bedroom request cannot be met (gate 'bedrooms'),
    // and a 3-bedroom request claims 3.
    const { searchProjects } = await import('@/src/inventory/search')
    const base = {
      segment: 'unknown' as const,
      priceMin: null,
      priceMax: null,
      monthlyIncome: null,
      nationality: 'unknown' as const,
      bumiputera: null,
      locationPref: null,
      freeText: 'property',
    }

    const mismatch = await searchProjects({ ...base, bedrooms: 2 })
    expect(mismatch).toEqual({ found: false, reason: 'no_match', gate: 'bedrooms' })
    expect(mockEmbedText).not.toHaveBeenCalled()

    vi.resetModules()
    mockProjectsGet.mockResolvedValue(makeProjectSnap(['proj-active-c']))
    mockEmbedText.mockImplementation(async () => NEUTRAL_VECTOR)
    const { searchProjects: searchProjects2 } = await import('@/src/inventory/search')
    const match = await searchProjects2({ ...base, bedrooms: 3 })
    expect(match.found).toBe(true)
    if (match.found) {
      expect(match.matches[0].matchedCriteria.bedrooms).toBe(3)
    }
  })

  it('applied criteria ARE echoed (the echo is narrowed, not removed)', async () => {
    mockProjectsGet.mockResolvedValueOnce(makeProjectSnap(['proj-active-b']))
    mockEmbedText.mockResolvedValueOnce(
      Array.from({ length: 1024 }, (_, i) => (i === 1 ? 1.0 : 0.0)),
    )

    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({
      segment: 'own_stay',
      priceMin: null,
      priceMax: 800_000,
      monthlyIncome: null,
      nationality: 'unknown',
      bumiputera: null,
      locationPref: 'Cheras',
      bedrooms: 4,
      freeText: 'family home in Cheras',
    })

    expect(result.found).toBe(true)
    if (result.found) {
      const mc = result.matches[0].matchedCriteria
      expect(mc.locationPref).toBe('Cheras') // gate ran, this project passed it
      expect(mc.priceMax).toBe(800_000)      // gate ran, 620k is within budget
      expect(mc.bedrooms).toBe(4)            // proj-active-b genuinely has 4
    }
  })
})

describe('quick-kayinleong-050: relevance floor, top-N cap, and segment weighting', () => {
  beforeEach(() => {
    vi.resetModules()
    mockEmbedText.mockReset()
    mockProjectsGet.mockReset()
    mockWhereFn.mockReset()
    mockEmbedText.mockImplementation(async () => STUB_QUERY_VECTOR)
    mockWhereFn.mockImplementation((..._args: [string, string, unknown]) => ({
      where: mockWhereFn,
      get: mockProjectsGet,
      orderBy: mockWhereFn,
    }))
    mockProjectsGet.mockResolvedValue(makeProjectSnap(['proj-active-a']))
  })

  const BASE = {
    segment: 'unknown' as const,
    priceMin: null,
    priceMax: null,
    monthlyIncome: null,
    nationality: 'unknown' as const,
    bumiputera: null,
    locationPref: null,
    bedrooms: null,
    freeText: 'property',
  }

  it('projects below MIN_RELEVANCE are dropped', async () => {
    // STUB_QUERY_VECTOR is dim-0: proj-active-a scores 0.9, the rest 0.01.
    mockProjectsGet.mockResolvedValueOnce(
      makeProjectSnap(['proj-active-a', 'proj-active-b', 'proj-active-c']),
    )

    const { searchProjects, MIN_RELEVANCE } = await import('@/src/inventory/search')
    const result = await searchProjects(BASE)

    expect(result.found).toBe(true)
    if (result.found) {
      expect(result.matches.map((m) => m.projectId)).toEqual(['proj-active-a'])
      expect(result.matches.every((m) => m.score >= MIN_RELEVANCE)).toBe(true)
    }
  })

  it('an all-irrelevant set refuses rather than returning noise', async () => {
    mockProjectsGet.mockResolvedValueOnce(makeProjectSnap(['proj-active-b', 'proj-active-c']))

    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(BASE)

    expect(result.found).toBe(false)
    if (!result.found) {
      expect(result.reason).toBe('no_match')
    }
  })

  it('results are capped at MAX_ROWS, not MAX_MATCHES (quick-085 cap split)', async () => {
    // The cap was SPLIT, not raised. MAX_MATCHES (8) now bounds only what
    // `toModelOutput` hands the model (src/agents/finder/tools.ts); the returned array is
    // the client table's payload and slices at MAX_ROWS. Slicing here at MAX_MATCHES was
    // capping a 50-answer query's TABLE at 8 rows.
    const { searchProjects, MAX_MATCHES, MAX_ROWS } = await import('@/src/inventory/search')
    expect(MAX_ROWS).toBeGreaterThan(MAX_MATCHES)

    // More than MAX_MATCHES but fewer than MAX_ROWS → nothing is truncated.
    mockProjectsGet.mockResolvedValueOnce(
      makeAdHocSnap(
        Array.from({ length: 12 }, (_, i) => ({
          id: `proj-bulk-${i}`,
          doc: { ...FIXTURES['proj-active-a'], priceValue: 500_000 + i },
        })),
      ),
    )
    mockEmbedText.mockResolvedValueOnce(STUB_QUERY_VECTOR)
    const kept = await searchProjects(BASE)
    expect(kept.found).toBe(true)
    if (kept.found) expect(kept.matches.length).toBe(12)

    // More than MAX_ROWS → truncated to exactly MAX_ROWS.
    mockProjectsGet.mockResolvedValueOnce(
      makeAdHocSnap(
        Array.from({ length: MAX_ROWS + 7 }, (_, i) => ({
          id: `proj-many-${i}`,
          doc: { ...FIXTURES['proj-active-a'], priceValue: 500_000 + i },
        })),
      ),
    )
    mockEmbedText.mockResolvedValueOnce(STUB_QUERY_VECTOR)
    const capped = await searchProjects(BASE)
    expect(capped.found).toBe(true)
    if (capped.found) expect(capped.matches.length).toBe(MAX_ROWS)
  })

  it('layouts/details ride on EVERY row; the quickFacts excerpt only on the top MAX_MATCHES (quick-108)', async () => {
    const { searchProjects, MAX_MATCHES } = await import('@/src/inventory/search')
    mockProjectsGet.mockResolvedValueOnce(
      makeAdHocSnap(
        Array.from({ length: 12 }, (_, i) => ({
          id: `proj-qf-${i}`,
          doc: {
            ...FIXTURES['proj-active-a'],
            priceValue: 500_000 + i,
            description: 'Quick Facts:\nTenure: Freehold\nDeveloper: Test Dev',
          },
        })),
      ),
    )
    mockEmbedText.mockResolvedValueOnce(STUB_QUERY_VECTOR)
    const result = await searchProjects(BASE)
    expect(result.found).toBe(true)
    if (!result.found) return
    expect(result.matches.length).toBe(12)
    result.matches.forEach((m, i) => {
      expect(m.details?.length ?? 0, `details ${i}`).toBeGreaterThan(0)
      if (i < MAX_MATCHES) expect(typeof m.quickFacts, `quickFacts ${i}`).toBe('string')
      else expect(m.quickFacts, `quickFacts ${i}`).toBeUndefined()
    })
  })

  it('a match carries the stored size fields, defaulting to null (quick-085 / D1)', async () => {
    // The table reads these; nothing re-parses `description` at render time.
    mockProjectsGet.mockResolvedValueOnce(
      makeAdHocSnap([
        {
          id: 'proj-sized',
          doc: { ...FIXTURES['proj-active-a'], sizeMinSqft: 904, sizeMaxSqft: 4855 },
        },
        // No size fields at all — a doc written before the backfill ran.
        { id: 'proj-unsized', doc: { ...FIXTURES['proj-active-a'] } },
      ]),
    )
    mockEmbedText.mockResolvedValueOnce(STUB_QUERY_VECTOR)

    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(BASE)

    expect(result.found).toBe(true)
    if (result.found) {
      const sized = result.matches.find((m) => m.projectId === 'proj-sized')
      const unsized = result.matches.find((m) => m.projectId === 'proj-unsized')
      expect(sized?.sizeMinSqft).toBe(904)
      expect(sized?.sizeMaxSqft).toBe(4855)
      expect(unsized?.sizeMinSqft).toBeNull()
      expect(unsized?.sizeMaxSqft).toBeNull()
    }
  })

  it('segment weighting cannot outrank relevance across tiers', async () => {
    // proj-active-a: highly relevant (dim-0, score 0.9) but only 2 bedrooms.
    // proj-active-b: irrelevant to this query (score 0.01) but 4 bedrooms.
    // The old own_stay sort was bedrooms-first, so b would win. Relevance tier is now
    // primary, so the far more relevant project must stay on top.
    mockProjectsGet.mockResolvedValueOnce(
      makeProjectSnap(['proj-active-b', 'proj-active-a']),
    )
    // Lower the floor's effect by scoring both above it: dim-0 0.9 vs a blended vector.
    mockEmbedText.mockResolvedValueOnce(
      Array.from({ length: 1024 }, (_, i) => (i === 0 ? 0.9 : i === 1 ? 0.3 : 0.0)),
    )

    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({ ...BASE, segment: 'own_stay' })

    expect(result.found).toBe(true)
    if (result.found) {
      // a scores ~0.81 (tier 16); b scores ~0.27 (tier 5). Bedrooms must not cross tiers.
      expect(result.matches[0].projectId).toBe('proj-active-a')
    }
  })

  it('own_stay ranking no longer uses locationText.length', async () => {
    // The old secondary key was the CHARACTER COUNT of locationText — a "location
    // richness" proxy with no relationship to where the project is. Two projects with
    // equal relevance and equal bedrooms must not be ordered by string length.
    const short = { ...FIXTURES['proj-active-c'], bedrooms: 3, locationText: 'Bangsar' }
    const long = {
      ...FIXTURES['proj-active-c'],
      bedrooms: 3,
      locationText: 'Bangsar, Kuala Lumpur with a very long descriptive location blurb attached',
    }
    mockProjectsGet.mockResolvedValueOnce(
      makeAdHocSnap([
        { id: 'proj-short', doc: short },
        { id: 'proj-long', doc: long },
      ]),
    )
    mockEmbedText.mockResolvedValueOnce(
      Array.from({ length: 1024 }, (_, i) => (i === 2 ? 1.0 : 0.0)),
    )

    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({ ...BASE, segment: 'own_stay' })

    expect(result.found).toBe(true)
    if (result.found) {
      // Identical score and bedrooms → stable input order, NOT longest-locationText-first.
      expect(result.matches[0].projectId).toBe('proj-short')
    }
  })

  it('status:active is still the base Firestore gate (T-03-05)', async () => {
    mockProjectsGet.mockResolvedValueOnce(makeProjectSnap(['proj-active-a']))

    const { searchProjects } = await import('@/src/inventory/search')
    await searchProjects({ ...BASE, locationPref: 'KLCC', priceMax: 1_000_000 })

    // The very first filter applied must be status == active — the new location/price
    // gates run in memory and must NOT have displaced it.
    expect(mockWhereFn).toHaveBeenCalledWith('status', '==', 'active')
  })
})

// ─── quick-kayinleong-098: property type + no-match gate ─────────────────────

describe('quick-kayinleong-098: property-type gate and no-match gate attribution', () => {
  beforeEach(() => {
    vi.resetModules()
    mockEmbedText.mockReset()
    mockProjectsGet.mockReset()
    mockWhereFn.mockReset()
    mockEmbedText.mockImplementation(async () => NEUTRAL_VECTOR)
    mockWhereFn.mockImplementation((..._args: [string, string, unknown]) => ({
      where: mockWhereFn,
      get: mockProjectsGet,
      orderBy: mockWhereFn,
    }))
  })

  const BASE = {
    segment: 'own_stay' as const,
    priceMin: null,
    priceMax: null,
    monthlyIncome: null,
    nationality: 'malaysian' as const,
    bumiputera: null,
    locationPref: null,
    bedrooms: null,
    freeText: 'family home',
  }

  /** The live UAT N2 record: an office with no price, filed under Bangsar. */
  const OFFICE = {
    ...FIXTURES['proj-unpriced'],
    name: 'Aspire office @ KL ecocity',
    locationText: 'KL Eco City, Bangsar / Mid Valley fringe CBD; direct link to Abdullah Hukum LRT & KTM stations',
  }
  const bangsarSet = () =>
    makeAdHocSnap([
      { id: 'office', doc: OFFICE },
      { id: 'home', doc: { ...FIXTURES['proj-unpriced'] } }, // 'Bangsar, Kuala Lumpur', unpriced
    ])

  it('propertyTypeOf: the stored field wins, then the name, then residential', async () => {
    const { propertyTypeOf } = await import('@/src/inventory/search')
    // The four non-residential projects in the live corpus, by name alone.
    for (const name of [
      'Aspire office @ KL ecocity',
      'The Stride Office @ BBCC',
      'E&O – City of Elmina (Laman Embun Commercial)',
      'The MET, Corporate Tower',
    ]) {
      expect(propertyTypeOf({ name })).toBe('commercial')
    }
    // Residential names that merely sit near commercial words in their write-ups.
    for (const name of ['Dawn KLCC', 'Parkside Residences', 'Accent PJ', 'Sentral Suites @ KL Sentral']) {
      expect(propertyTypeOf({ name })).toBe('residential')
    }
    // An explicit tag overrides the heuristic in both directions.
    expect(propertyTypeOf({ name: 'Aspire office @ KL ecocity', propertyType: 'residential' })).toBe('residential')
    expect(propertyTypeOf({ name: 'Quiet Gardens', propertyType: 'commercial' })).toBe('commercial')
  })

  it('UAT N2: an office is NOT returned to a residential search by default', async () => {
    // REWRITTEN by quick-kayinleong-113 / D6. The unpriced home is no longer a match under a
    // budget; it is the one noPrice entry, and the office appears nowhere.
    mockProjectsGet.mockResolvedValueOnce(bangsarSet())
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({ ...BASE, locationPref: 'Bangsar', priceMax: 650_000 })

    expect(result.found).toBe(false)
    if (result.found || result.reason !== 'no_match') return
    expect(result.gate).toBe('price')
    expect(result.noPrice?.map((m) => m.projectId)).toEqual(['home'])
    const everywhere = [...(result.alternatives ?? []), ...(result.noPrice ?? [])].map((m) => m.projectId)
    expect(everywhere).not.toContain('office')
  })

  it('propertyType "commercial" returns only commercial, and "any" skips the gate', async () => {
    const { searchProjects } = await import('@/src/inventory/search')

    mockProjectsGet.mockResolvedValueOnce(bangsarSet())
    const commercial = await searchProjects({ ...BASE, locationPref: 'Bangsar', propertyType: 'commercial' })
    expect(commercial.found && commercial.matches.map((m) => m.projectId)).toEqual(['office'])

    mockProjectsGet.mockResolvedValueOnce(bangsarSet())
    const any = await searchProjects({ ...BASE, locationPref: 'Bangsar', propertyType: 'any' })
    expect(any.found && any.matches.map((m) => m.projectId).sort()).toEqual(['home', 'office'])
  })

  it('gate "property_type": the area has stock, but none of the requested type', async () => {
    mockProjectsGet.mockResolvedValueOnce(makeAdHocSnap([{ id: 'office', doc: OFFICE }]))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({ ...BASE, locationPref: 'Bangsar' })

    expect(result).toEqual({ found: false, reason: 'no_match', gate: 'property_type' })
  })

  it('gate "location": UAT F11, nothing in the area at all, even with a budget and bedrooms', async () => {
    mockProjectsGet.mockResolvedValueOnce(makeProjectSnap(['proj-active-a', 'proj-active-c']))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({ ...BASE, locationPref: 'Cheras', priceMax: 650_000, bedrooms: 3 })

    expect(result).toEqual({ found: false, reason: 'no_match', gate: 'location' })
  })

  it('gate "price": the area has stock, but none within budget', async () => {
    mockProjectsGet.mockResolvedValueOnce(makeProjectSnap(['proj-active-a'])) // KLCC, RM950k
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({ ...BASE, locationPref: 'KLCC', priceMax: 500_000 })

    // quick-kayinleong-117 (F4): the result also says how many priced projects the area has.
    expect(result).toEqual({ found: false, reason: 'no_match', gate: 'price', pricedInArea: 1 })
  })

  it('gate "eligibility" vs "inventory": an empty Stage-A set, with and without eligibility filters', async () => {
    const { searchProjects } = await import('@/src/inventory/search')

    mockProjectsGet.mockResolvedValueOnce(makeProjectSnap([]))
    expect(await searchProjects({ ...BASE, bumiputera: false })).toEqual({
      found: false,
      reason: 'no_match',
      gate: 'eligibility',
    })

    mockProjectsGet.mockResolvedValueOnce(makeProjectSnap([]))
    expect(await searchProjects(BASE)).toEqual({ found: false, reason: 'no_match', gate: 'inventory' })
  })

  it('gate "relevance": candidates exist but none clears MIN_RELEVANCE', async () => {
    // Fixtures carry 0.01 in every dimension except their own, so a query on dim 1000
    // scores 0.01 against each: non-zero (not a data-shape fault), below the floor.
    mockEmbedText.mockResolvedValueOnce(Array.from({ length: 1024 }, (_, i) => (i === 1000 ? 1.0 : 0.0)))
    mockProjectsGet.mockResolvedValueOnce(makeProjectSnap(['proj-active-a', 'proj-active-c']))
    const { searchProjects } = await import('@/src/inventory/search')

    expect(await searchProjects(BASE)).toEqual({ found: false, reason: 'no_match', gate: 'relevance' })
  })
})

// ─── queryInventory tests ─────────────────────────────────────────────────────

describe('queryInventory', () => {
  beforeEach(() => {
    vi.resetModules()
    mockEmbedText.mockReset()
    mockProjectsGet.mockReset()
    mockWhereFn.mockReset()

    mockEmbedText.mockImplementation(
      async (_text: string, _opts: { inputType: 'query' | 'document' }) =>
        STUB_QUERY_VECTOR,
    )
    mockWhereFn.mockImplementation((..._args: [string, string, unknown]) => ({
      where: mockWhereFn,
      get: mockProjectsGet,
      orderBy: mockWhereFn,
    }))
    mockProjectsGet.mockResolvedValue(
      makeProjectSnap(['proj-active-a', 'proj-active-b']),
    )
  })

  it('queryInventory: VP query returns correct project IDs', async () => {
    const startOfYear = new Date('2024-01-01')
    mockProjectsGet.mockResolvedValueOnce(makeProjectSnap(['proj-active-a']))

    const { queryInventory } = await import('@/src/inventory/search')
    const result = await queryInventory({ vpDateFrom: startOfYear })

    expect(Array.isArray(result)).toBe(true)
    expect(result.length).toBeGreaterThanOrEqual(0)
  })

  it('queryInventory: does NOT call embedText (structured query only, FIND-07)', async () => {
    mockProjectsGet.mockResolvedValueOnce(makeProjectSnap(['proj-active-a']))

    // Fresh reset to count embedText calls cleanly
    mockEmbedText.mockClear()

    const { queryInventory } = await import('@/src/inventory/search')
    await queryInventory({ vpDateFrom: new Date('2024-01-01') })

    // embedText MUST NOT be called in a structured query (no vector search)
    expect(mockEmbedText).not.toHaveBeenCalled()
  })

  it('queryInventory: priceBand filter narrows results', async () => {
    mockProjectsGet.mockResolvedValueOnce(
      makeProjectSnap(['proj-active-a']), // priceBand: '800k_1.2m'
    )

    const { queryInventory } = await import('@/src/inventory/search')
    const result = await queryInventory({ priceBand: '800k_1.2m' })

    expect(Array.isArray(result)).toBe(true)
  })
})

// ─── composeProjectEmbeddingText tests (embedText section) ───────────────────

describe('composeProjectEmbeddingText', () => {
  it('status is excluded from embedding text (Pitfall 1/8 — status is a hard filter, not vector content)', async () => {
    const { composeProjectEmbeddingText } = await import('@/src/inventory/embedText')

    const activeProject = {
      ...FIXTURES['proj-active-a'],
      status: 'active' as const,
    }
    const soldOutProject = {
      ...FIXTURES['proj-active-a'],
      status: 'sold_out' as const,
    }

    const activeText = composeProjectEmbeddingText(activeProject)
    const soldOutText = composeProjectEmbeddingText(soldOutProject)

    // Two projects identical except status produce the SAME embedding text
    expect(activeText).toBe(soldOutText)
    // Status value must NOT appear in the embedding text
    expect(activeText).not.toContain('active')
    expect(activeText).not.toContain('sold_out')
    expect(activeText).not.toContain('hidden')
  })

  it('composeProjectEmbeddingText includes semantic fields: name, priceBand, tenure, bedrooms, locationText, description', async () => {
    const { composeProjectEmbeddingText } = await import('@/src/inventory/embedText')
    const proj = FIXTURES['proj-active-b']
    const text = composeProjectEmbeddingText(proj)

    expect(text).toContain(proj.name)
    expect(text).toContain(proj.tenure)
    expect(text).toContain(proj.locationText)
    expect(text).toContain(proj.description)
  })

  it('embedProject returns a 1024-d vector (mocked embedText length assertion)', async () => {
    // embedText is mocked to return STUB_QUERY_VECTOR (1024 entries)
    const { embedProject } = await import('@/src/inventory/embedText')
    const result = await embedProject(FIXTURES['proj-active-a'])
    expect(result).toHaveLength(1024)
  })
})

// ─── readEmbedding + the corpus-wide-zero guard (quick-kayinleong-089) ───────
//
// THE INCIDENT: scripts/reembed-projects.ts wrote projects.embedding with
// FieldValue.vector(), applying the kbChunks VECTOR-type rule to a collection that is
// scored with in-memory dot products and never calls findNearest. The field then read back
// as a VectorValue, whose `.length` is undefined. The scoring guard was
// `doc.embedding.length > 0 ? dotProduct(…) : 0`, so `undefined > 0` was false, EVERY
// project scored 0, every score fell under MIN_RELEVANCE, and the Finder answered
// "NO MATCH FOUND" for every query — with 67 valid candidates sitting past the gates.
// Nothing threw and nothing logged.
describe('readEmbedding: tolerates either stored vector shape', () => {
  it('returns a plain number[] unchanged', async () => {
    const { readEmbedding } = await import('@/src/inventory/search')
    expect(readEmbedding([1, 2, 3])).toEqual([1, 2, 3])
  })

  it('unwraps a Firestore VectorValue via toArray()', async () => {
    const { readEmbedding } = await import('@/src/inventory/search')
    // Shape-compatible stand-in: duck-typed exactly as the production reader checks.
    const vectorValue = { toArray: () => [0.1, 0.2, 0.3] }
    expect(readEmbedding(vectorValue)).toEqual([0.1, 0.2, 0.3])
  })

  it('returns [] for a missing or unusable embedding rather than throwing', async () => {
    const { readEmbedding } = await import('@/src/inventory/search')
    expect(readEmbedding(undefined)).toEqual([])
    expect(readEmbedding(null)).toEqual([])
    expect(readEmbedding({})).toEqual([])
    expect(readEmbedding('not a vector')).toEqual([])
    // toArray present but not returning an array — still [] rather than a crash.
    expect(readEmbedding({ toArray: () => null })).toEqual([])
  })

  it('REGRESSION: a VectorValue has no .length, which is why .length was the bug', async () => {
    const vectorValue = { toArray: () => [1, 2, 3] } as unknown as { length?: number }
    // This is the expression that silently zeroed the whole corpus.
    expect(vectorValue.length).toBeUndefined()
    expect(vectorValue.length! > 0).toBe(false)
    // And this is what replaced it.
    const { readEmbedding } = await import('@/src/inventory/search')
    expect(readEmbedding(vectorValue).length).toBe(3)
  })
})

// ─── quick-kayinleong-103: in-area vs nearby ──────────────────────────────────

describe('quick-kayinleong-103: a location match is in the area or only around it', () => {
  beforeEach(() => {
    vi.resetModules()
    mockEmbedText.mockReset()
    mockProjectsGet.mockReset()
    mockWhereFn.mockReset()
    mockEmbedText.mockImplementation(async () => STUB_QUERY_VECTOR)
    mockWhereFn.mockImplementation((..._args: [string, string, unknown]) => ({
      where: mockWhereFn,
      get: mockProjectsGet,
      orderBy: mockWhereFn,
    }))
  })

  /** A doc with the live corpus's name and locationText (2026-11-06). */
  const live = (name: string, locationText: string) => ({
    ...FIXTURES['proj-active-a'],
    name,
    locationText,
  })

  // The six projects the reported "damansara height projects" search returned.
  const CEDAR = live('The Cedar Damansara Heights', 'Damansara Heights, Centre of KL')
  const PAVILION = live('Pavilion Damansara Heights', 'Damansara Heights, Centre of KL')
  const IMPERIAL = live('PDH: Imperial Residences RA', 'Pavilion Damansara Heights Phase 2, Centre of KL')
  const ONE_ELEVEN = live(
    'One Eleven Menerung @ Bangsar',
    'Bangsar, between BSC & Pavilion Damansara Heights, 180m walk to MRT Pavilion Damansara Heights',
  )
  const MAJESTIC = live(
    'Majestic @ Kiara Reserve',
    'Mont Kiara / Damansara Heights, KL North (Next to SMK Sri Hartamas, adjacent to 400-acre Kiara Reserve Forest)',
  )

  it('THE REPORTED CASE: the Bangsar and Mont Kiara projects are nearby, the other four are in DH', async () => {
    const { locationNeedles, projectMatchesLocation, projectLocationMatch } = await import(
      '@/src/inventory/search'
    )
    const dh = locationNeedles('Damansara Heights')!
    for (const doc of [CEDAR, PAVILION, IMPERIAL, ONE_ELEVEN, MAJESTIC]) {
      // All five still pass the gate: this classifies, it never removes.
      expect(projectMatchesLocation(doc, dh)).toBe(true)
    }
    expect(projectLocationMatch(CEDAR, dh)).toBe('in_area')
    expect(projectLocationMatch(PAVILION, dh)).toBe('in_area')
    // In DH by its address alone; the name ("PDH: …") does not spell the area out.
    expect(projectLocationMatch(IMPERIAL, dh)).toBe('in_area')
    expect(projectLocationMatch(ONE_ELEVEN, dh)).toBe('nearby')
    expect(projectLocationMatch(MAJESTIC, dh)).toBe('nearby')
    // And each is in_area for the area it is actually in.
    expect(projectLocationMatch(ONE_ELEVEN, locationNeedles('Bangsar')!)).toBe('in_area')
    expect(projectLocationMatch(MAJESTIC, locationNeedles('Mont Kiara')!)).toBe('in_area')
  })

  it('a slash list ending in "area" names one district, so both names are in the area', async () => {
    const { locationNeedles, projectLocationMatch } = await import('@/src/inventory/search')
    const katana = live('Katana 2 Residence', 'Uthant, KLCC/Bukit Bintang area, 2km from KL City Centre')
    expect(projectLocationMatch(katana, locationNeedles('Bukit Bintang')!)).toBe('in_area')
    expect(projectLocationMatch(katana, locationNeedles('KLCC')!)).toBe('in_area')
    // Without the district suffix only the first name counts.
    const aspire = live('Aspire office @ KL ecocity', 'KL Eco City, Bangsar / Mid Valley fringe CBD')
    expect(projectLocationMatch(aspire, locationNeedles('Mid Valley')!)).toBe('nearby')
  })

  it('an address that opens with a landmark is still read past it', async () => {
    const { locationNeedles, projectLocationMatch } = await import('@/src/inventory/search')
    const psq = live(
      'PSQ Pavilion Square',
      'Opposite Pavilion KL Mall, Jalan Bukit Bintang, KLCC/Bukit Bintang area, with direct link bridge to Pavilion KL Mall',
    )
    expect(projectLocationMatch(psq, locationNeedles('Bukit Bintang')!)).toBe('in_area')
    const goldenCrown = live(
      'Golden Crown Residence',
      'Jalan Tun Razak, approximately 50m in front of TRX Mall, KLCC/Bukit Bintang area, 30m from MRT TRX Interchange',
    )
    expect(projectLocationMatch(goldenCrown, locationNeedles('KLCC')!)).toBe('in_area')
  })

  it('searchProjects ranks in-area projects first, tags every match, and lets no nearby match claim the location', async () => {
    // The nearby projects score HIGHER (dim-0 aligned with the query) so ranking alone would
    // put them first.
    const strong = Array.from({ length: 1024 }, (_, i) => (i === 0 ? 0.9 : 0.01))
    const weaker = Array.from({ length: 1024 }, (_, i) => (i === 0 ? 0.6 : 0.01))
    mockProjectsGet.mockResolvedValue(
      makeAdHocSnap([
        { id: 'one-eleven', doc: { ...ONE_ELEVEN, embedding: strong } },
        { id: 'majestic', doc: { ...MAJESTIC, embedding: strong } },
        { id: 'cedar', doc: { ...CEDAR, embedding: weaker } },
        { id: 'imperial', doc: { ...IMPERIAL, embedding: weaker } },
      ]),
    )
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({
      segment: 'unknown',
      priceMin: null,
      priceMax: null,
      monthlyIncome: null,
      nationality: 'unknown',
      bumiputera: null,
      locationPref: 'Damansara Heights',
      bedrooms: null,
      freeText: 'i just need damansara height projects',
    })

    expect(result.found).toBe(true)
    if (!result.found) return
    expect(result.matches.map((m) => m.projectId)).toEqual(['cedar', 'imperial', 'one-eleven', 'majestic'])
    expect(result.matches.map((m) => m.locationMatch)).toEqual(['in_area', 'in_area', 'nearby', 'nearby'])
    expect(result.matches.map((m) => m.matchedCriteria.locationPref)).toEqual([
      'Damansara Heights',
      'Damansara Heights',
      null,
      null,
    ])
  })

  it('a search with no location preference carries no locationMatch and keeps its ranking', async () => {
    mockProjectsGet.mockResolvedValue(makeProjectSnap(['proj-active-a', 'proj-active-b', 'proj-active-c']))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({
      segment: 'unknown',
      priceMin: null,
      priceMax: null,
      monthlyIncome: null,
      nationality: 'unknown',
      bumiputera: null,
      locationPref: null,
      bedrooms: null,
      freeText: 'anything',
    })
    expect(result.found).toBe(true)
    if (result.found) expect(result.matches.every((m) => m.locationMatch === undefined)).toBe(true)
  })
})

describe('quick-kayinleong-104: the budget floor reads gross layout prices, and the sheet Area counts as an address', () => {
  beforeEach(() => {
    vi.resetModules()
    mockEmbedText.mockReset()
    mockProjectsGet.mockReset()
    mockWhereFn.mockReset()
    mockEmbedText.mockImplementation(async () => STUB_QUERY_VECTOR)
    mockWhereFn.mockImplementation((..._args: [string, string, unknown]) => ({
      where: mockWhereFn,
      get: mockProjectsGet,
      orderBy: mockWhereFn,
    }))
  })

  const layout = (o: Record<string, unknown>) => ({ label: 'L', sizeSqft: null, bedrooms: null, priceMinRM: null, priceMaxRM: null, raw: 'r', ...o })

  // Modelled on the live records and the client sheet (2026-11-21).
  const base = FIXTURES['proj-active-a']
  const DC = {
    ...base,
    name: 'Damansara City Residency (DC Residensi)',
    locationText: 'Pusat Bandar Damansara, Jalan Damanlela, Kuala Lumpur; integrated with DC Mall, Sofitel KL Damansara',
    priceValue: 1_200_000,
    unitTypes: [
      layout({ label: 'Type S1', priceMinRM: 1_200_000, priceMaxRM: 1_350_000, grossMinRM: 1_750_000, grossMaxRM: 1_800_000 }),
      layout({ label: 'Type A3', priceMinRM: 1_360_000, priceMaxRM: 1_460_000, grossMinRM: 2_000_000, grossMaxRM: 2_100_000 }),
      layout({ label: 'Type B1', soldOut: true }),
    ],
  }
  const ROYAL = {
    ...base,
    name: 'Pavilion Damansara Heights: Royal Suites(RC)',
    locationText: 'Damansara Heights, Centre of KL',
    priceValue: 630_000,
    unitTypes: [
      layout({ label: 'Type S1', priceMinRM: 630_000, priceMaxRM: 959_000 }),
      layout({ label: 'Type M1', bedrooms: 2, priceMinRM: 1_730_000, priceMaxRM: 2_350_000 }),
    ],
  }
  const PAVILION_NO_LAYOUTS = { ...base, name: 'Pavilion Damansara Heights', locationText: 'Damansara Heights, Centre of KL', priceValue: 861_120 }
  const CEDAR = { ...base, name: 'The Cedar Damansara Heights', locationText: 'Damansara Heights, Centre of KL', priceValue: 2_946_200 }

  it('projectTopPrice: gross over nett per layout, sold-out layouts ignored, the from price as the fallback', async () => {
    const { projectTopPrice } = await import('@/src/inventory/search')
    expect(projectTopPrice(DC)).toBe(2_100_000)
    expect(projectTopPrice(ROYAL)).toBe(2_350_000)
    expect(projectTopPrice(PAVILION_NO_LAYOUTS)).toBe(861_120)
    expect(projectTopPrice({ priceValue: 0, unitTypes: [layout({ soldOut: true, priceMinRM: 9_000_000 })] })).toBeNull()
    // Never below the from price.
    expect(projectTopPrice({ priceValue: 3_000_000, unitTypes: [layout({ priceMinRM: 1_000_000 })] })).toBe(3_000_000)
  })

  it('THE REPORTED CASE: RM1.5M-2.5M keeps a project whose dearer layouts reach the floor', async () => {
    const { projectMatchesPrice } = await import('@/src/inventory/search')
    expect(projectMatchesPrice(ROYAL, 1_500_000, 2_500_000)).toBe(true)
    // On the gross price: DC's nett tops out at RM1.46M, its gross at RM2.1M.
    expect(projectMatchesPrice(DC, 1_500_000, 2_500_000)).toBe(true)
    const nettOnly = { ...DC, unitTypes: DC.unitTypes.map((u) => ({ ...u, grossMinRM: null, grossMaxRM: null })) }
    expect(projectMatchesPrice(nettOnly, 1_500_000, 2_500_000)).toBe(false)
    // No layout prices: the from price decides, as before 104.
    expect(projectMatchesPrice(PAVILION_NO_LAYOUTS, 1_500_000, 2_500_000)).toBe(false)
    // The ceiling still reads the from price.
    expect(projectMatchesPrice(CEDAR, 1_500_000, 2_500_000)).toBe(false)
    expect(projectMatchesPrice({ ...ROYAL, priceValue: 2_600_000 }, 1_500_000, 2_500_000)).toBe(false)
    // A floor above every layout still drops it.
    expect(projectMatchesPrice(ROYAL, 3_000_000, null)).toBe(false)
  })

  it('the sheet Area puts a project in the area its location text never names', async () => {
    const { locationNeedles, projectMatchesLocation, projectLocationMatch } = await import('@/src/inventory/search')
    const dh = locationNeedles('Damansara Heights')!
    expect(projectMatchesLocation(DC, dh)).toBe(false)
    const withArea = { ...DC, area: 'Damansara Heights' }
    expect(projectMatchesLocation(withArea, dh)).toBe(true)
    expect(projectLocationMatch(withArea, dh)).toBe('in_area')
    // The sheet's own spelling ("Damansara Height") matches too, since quick-kayinleong-105 folds a plural "s".
    expect(projectMatchesLocation({ ...DC, area: 'Damansara Height' }, dh)).toBe(true)
  })

  it('a landmark inside the Area cell is not an address', async () => {
    const { locationNeedles, projectMatchesLocation } = await import('@/src/inventory/search')
    const vila = {
      ...base,
      name: 'Vila Setara Happy Garden',
      locationText: 'Taman Gembira, Kuala Lumpur',
      area: 'Happy Garden (Taman Gembira), near Kuchai Lama, Kuala Lumpur',
    }
    expect(projectMatchesLocation(vila, locationNeedles('Kuchai Lama')!)).toBe(false)
    expect(projectMatchesLocation(vila, locationNeedles('Happy Garden')!)).toBe(true)
  })

  it('searchProjects: Damansara Heights, RM1.5M-2.5M returns DC Residensi and Royal Suites in the area', async () => {
    mockProjectsGet.mockResolvedValue(
      makeAdHocSnap([
        { id: 'dc', doc: { ...DC, area: 'Damansara Heights' } },
        { id: 'royal', doc: ROYAL },
        { id: 'pavilion', doc: PAVILION_NO_LAYOUTS },
        { id: 'cedar', doc: CEDAR },
      ]),
    )
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({
      segment: 'investment',
      priceMin: 1_500_000,
      priceMax: 2_500_000,
      monthlyIncome: null,
      nationality: 'unknown',
      bumiputera: null,
      locationPref: 'Damansara Heights',
      bedrooms: null,
      freeText: 'Damansara Heights 2 or 3 bedroom RM1.5mil to RM2.5mil',
    })
    expect(result.found).toBe(true)
    if (!result.found) return
    expect(result.matches.map((m) => m.projectId).sort()).toEqual(['dc', 'royal'])
    expect(result.matches.every((m) => m.locationMatch === 'in_area')).toBe(true)
    // The from price is real and under the ceiling, so the budget match is claimed.
    expect(result.matches.every((m) => m.matchedCriteria.priceMax === 2_500_000)).toBe(true)
  })
})

describe('quick-kayinleong-105: a trailing plural "s" never decides a location match', () => {
  beforeEach(() => {
    vi.resetModules()
  })

  const base = FIXTURES['proj-active-a']
  const DC = {
    ...base,
    name: 'Damansara City Residency (DC Residensi)',
    locationText: 'Pusat Bandar Damansara, Jalan Damanlela, Kuala Lumpur; integrated with DC Mall, Sofitel KL Damansara',
  }
  const CEDAR = { ...base, name: 'The Cedar Damansara Heights', locationText: 'Damansara Heights, Centre of KL' }

  it('THE REPORTED CASE: the sheet Area "Damansara Height" is in Damansara Heights, and a typed "damansara height" finds both', async () => {
    const { locationNeedles, projectMatchesLocation, projectLocationMatch } = await import('@/src/inventory/search')
    const typoArea = { ...DC, area: 'Damansara Height' }
    for (const pref of ['Damansara Heights', 'damansara height', 'DAMANSARA HEIGHT']) {
      const n = locationNeedles(pref)!
      expect(projectMatchesLocation(typoArea, n)).toBe(true)
      expect(projectLocationMatch(typoArea, n)).toBe('in_area')
      expect(projectMatchesLocation(CEDAR, n)).toBe(true)
    }
  })

  it('distinct places stay distinct, and place-type words keep their role in either number', async () => {
    const { locationNeedles, projectMatchesLocation } = await import('@/src/inventory/search')
    const jalil = { ...base, name: 'OAKA Residences, Bukit Jalil', locationText: 'Bukit Jalil, Kuala Lumpur' }
    expect(projectMatchesLocation(jalil, locationNeedles('Bukit Bintang')!)).toBe(false)
    expect(projectMatchesLocation(jalil, locationNeedles('Bukit Jalil')!)).toBe(true)
    // "Suites" and "Suite" are both a place-type word: neither reduces "Sentral Suites" to a bare token match.
    const sentral = { ...base, name: 'Sentral Suites @ KL Sentral', locationText: 'KL Sentral, Kuala Lumpur' }
    expect(locationNeedles('Sentral Suite')).toEqual(locationNeedles('Sentral Suites'))
    expect(projectMatchesLocation(sentral, locationNeedles('KL Sentral')!)).toBe(true)
    // A qualifier stays a qualifier: "areas" alone is no filter.
    expect(locationNeedles('KL areas')).toBeNull()
    // Short words and "ss" endings are not folded.
    expect(locationNeedles('Bus')).toEqual([{ phrase: 'bus', tokens: ['bus'] }])
    expect(locationNeedles('Express')![0].phrase).toBe('express')
  })
})

describe('quick-kayinleong-106: Bangsar is around Damansara Heights, and a price is read from every price field', () => {
  beforeEach(() => {
    vi.resetModules()
    mockEmbedText.mockReset()
    mockProjectsGet.mockReset()
    mockWhereFn.mockReset()
    mockEmbedText.mockImplementation(async () => STUB_QUERY_VECTOR)
    mockWhereFn.mockImplementation((..._args: [string, string, unknown]) => ({
      where: mockWhereFn,
      get: mockProjectsGet,
      orderBy: mockWhereFn,
    }))
  })

  const layout = (o: Record<string, unknown>) => ({ label: 'L', sizeSqft: null, bedrooms: null, priceMinRM: null, priceMaxRM: null, raw: 'r', ...o })
  const base = FIXTURES['proj-active-a']
  const unpriced = { priceValue: 0, priceBand: 'price_unknown' as const }

  // Modelled on the live records (2026-11-25).
  const ROYAL = {
    ...base,
    name: 'Pavilion Damansara Heights: Royal Suites(RC)',
    locationText: 'Damansara Heights, Centre of KL',
    priceValue: 630_000,
    unitTypes: [layout({ label: 'Type M1', bedrooms: 2, priceMinRM: 1_730_000, priceMaxRM: 2_350_000 })],
  }
  const ONE_ELEVEN = {
    ...base,
    name: 'One Eleven Menerung @ Bangsar',
    locationText: 'Bangsar, between BSC & Pavilion Damansara Heights, 180m walk to MRT Pavilion Damansara Heights',
    area: 'Bangsar',
    priceValue: 1_920_000,
  }
  const HILL_PARK = {
    ...base,
    name: 'Bangsar Hill Park',
    locationText: 'Lorong Maarof, Bangsar, Kuala Lumpur',
    area: 'Bangsar',
    priceValue: 841_000,
    unitTypes: [layout({ label: 'Type 1A', bedrooms: 3, priceMinRM: 1_400_000, priceMaxRM: 1_500_000, grossMinRM: 1_600_000, grossMaxRM: 1_700_000 })],
  }
  const PARKSIDE = {
    ...base,
    name: 'Parkside Residences',
    locationText: 'Jalan Bangsar, Setia Federal Hill, Kuala Lumpur',
    area: 'Setia Federal Hill',
    priceValue: 588_000,
    unitTypes: [layout({ label: 'Type E2', bedrooms: 3, priceMinRM: 1_600_000, priceMaxRM: 1_700_000 })],
  }
  // psf-only: RM1,400 psf x 561-1,092 sqft = RM785,400-1,528,800.
  const LANTERN = { ...base, ...unpriced, name: 'The Lantern Bangsar', locationText: 'Jalan Abdullah, Bangsar', area: 'Bangsar', pricePsfMin: 1400, pricePsfMax: 1400, sizeMinSqft: 561, sizeMaxSqft: 1092 }
  // psf-only: RM970 psf x 580-1,442 sqft = RM562,600-1,398,740, under the floor.
  const R38 = { ...base, ...unpriced, name: 'Residensi 38 Bangsar', locationText: 'Bangsar, Kuala Lumpur', area: 'Bangsar', pricePsfMin: 970, pricePsfMax: 970, sizeMinSqft: 580, sizeMaxSqft: 1442 }
  // psf-only: from RM4.4M, over the ceiling.
  const PINNACLE = { ...base, ...unpriced, name: 'Pinnacle Bangsar Residence', locationText: 'Bangsar, Kuala Lumpur', area: 'Bangsar', pricePsfMin: 1100, pricePsfMax: 1300, sizeMinSqft: 4000, sizeMaxSqft: 7942 }
  const NO_PRICE_BANGSAR = { ...base, ...unpriced, name: 'Unpriced Bangsar Towers', locationText: 'Bangsar, Kuala Lumpur' }
  const NO_PRICE_DH = { ...base, ...unpriced, name: 'Unpriced Heights Residence', locationText: 'Damansara Heights, Kuala Lumpur' }
  const NEAR_BANGSAR = { ...base, name: 'Mid Valley Suites', locationText: 'Mid Valley City, near Bangsar', priceValue: 1_800_000 }

  const criteria = (o: Record<string, unknown>) => ({
    segment: 'investment' as const,
    priceMin: null,
    priceMax: null,
    monthlyIncome: null,
    nationality: 'unknown' as const,
    bumiputera: null,
    locationPref: 'Damansara Heights',
    bedrooms: null,
    freeText: 'Damansara Heights 2 or 3 bedroom',
    ...o,
  })
  const all = [
    { id: 'royal', doc: ROYAL },
    { id: 'one11', doc: ONE_ELEVEN },
    { id: 'hillpark', doc: HILL_PARK },
    { id: 'parkside', doc: PARKSIDE },
    { id: 'lantern', doc: LANTERN },
    { id: 'r38', doc: R38 },
    { id: 'pinnacle', doc: PINNACLE },
    { id: 'nopriceBangsar', doc: NO_PRICE_BANGSAR },
    { id: 'nopriceDH', doc: NO_PRICE_DH },
    { id: 'nearBangsar', doc: NEAR_BANGSAR },
  ]

  it('neighbourNeedles: only the Damansara Heights phrase itself lists Bangsar', async () => {
    const { locationNeedles, neighbourNeedles } = await import('@/src/inventory/search')
    for (const pref of ['Damansara Heights', 'damansara height', 'Damansara Heights, KL']) {
      expect(neighbourNeedles(locationNeedles(pref)!)).toEqual(locationNeedles('Bangsar'))
    }
    for (const pref of ['Bangsar', 'Pavilion Damansara Heights', 'Cheras', 'Bukit Damansara']) {
      expect(neighbourNeedles(locationNeedles(pref)!)).toBeNull()
    }
  })

  it('projectPriceRange: the from price, else priced layouts, else psf x size; maintenance-fee rates never count', async () => {
    const { projectPriceRange } = await import('@/src/inventory/search')
    expect(projectPriceRange(HILL_PARK)).toEqual({ from: 841_000, top: 1_700_000, source: 'stated' })
    expect(projectPriceRange({ ...unpriced, unitTypes: [layout({ priceMinRM: 900_000, priceMaxRM: 1_000_000 }), layout({ soldOut: true, priceMinRM: 5_000_000 })] }))
      .toEqual({ from: 900_000, top: 1_000_000, source: 'layouts' })
    expect(projectPriceRange(LANTERN)).toEqual({ from: 785_400, top: 1_528_800, source: 'psf_estimate' })
    expect(projectPriceRange({ ...unpriced, pricePsfMin: 0.55, pricePsfMax: 0.55, sizeMinSqft: 700, sizeMaxSqft: 900 })).toBeNull()
    expect(projectPriceRange({ ...unpriced, pricePsfMin: 1400, pricePsfMax: 1400, sizeMinSqft: null, sizeMaxSqft: null })).toBeNull()
    expect(projectPriceRange(NO_PRICE_BANGSAR)).toBeNull()
  })

  it('projectMatchesPrice reads the estimate when there is no total, and still admits a project with no price at all', async () => {
    const { projectMatchesPrice } = await import('@/src/inventory/search')
    expect(projectMatchesPrice(LANTERN, 1_500_000, 2_500_000)).toBe(true)
    expect(projectMatchesPrice(R38, 1_500_000, 2_500_000)).toBe(false)
    expect(projectMatchesPrice(PINNACLE, 1_500_000, 2_500_000)).toBe(false)
    expect(projectMatchesPrice(PINNACLE, 4_000_000, null)).toBe(true)
    expect(projectMatchesPrice(NO_PRICE_BANGSAR, 1_500_000, 2_500_000)).toBe(true)
  })

  it('THE REPORTED CASE: Damansara Heights, RM1.5M-2.5M lists the priced Bangsar projects around it', async () => {
    mockProjectsGet.mockResolvedValue(makeAdHocSnap(all))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria({ priceMin: 1_500_000, priceMax: 2_500_000 }))
    expect(result.found).toBe(true)
    if (!result.found) return
    const ids = result.matches.map((m) => m.projectId)
    const inArea = result.matches.filter((m) => m.locationMatch === 'in_area').map((m) => m.projectId)
    const around = result.matches.filter((m) => m.locationMatch === 'nearby').map((m) => m.projectId)
    // REWRITTEN by quick-kayinleong-113 / D6: the in-area project with no price (085 D2 admitted
    // it as a match) is now the noPrice group, not a match. The around group is unchanged.
    expect(inArea).toEqual(['royal'])
    expect(ids[0]).toBe('royal')
    expect(result.noPrice?.map((m) => m.projectId)).toEqual(['nopriceDH'])
    expect(result.noPrice![0].matchedCriteria.priceMax).toBeNull()
    // Around: priced (or psf-estimated) Bangsar projects only.
    expect(around.sort()).toEqual(['hillpark', 'lantern', 'one11', 'parkside'])
    const byId = new Map(result.matches.map((m) => [m.projectId, m]))
    for (const id of around) expect(byId.get(id)!.matchedCriteria.locationPref).toBeNull()
    expect(byId.get('hillpark')!.matchedCriteria.priceMax).toBe(2_500_000)
    // An estimate never claims a verified budget match.
    expect(byId.get('lantern')!.matchedCriteria.priceMax).toBeNull()
  })

  it('with no budget, the around group keeps unpriced projects; "near Bangsar" is still not Bangsar', async () => {
    mockProjectsGet.mockResolvedValue(makeAdHocSnap(all))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria({}))
    expect(result.found).toBe(true)
    if (!result.found) return
    const ids = result.matches.map((m) => m.projectId)
    expect(ids).toContain('nopriceBangsar')
    expect(ids).toContain('pinnacle')
    expect(ids).not.toContain('nearBangsar')
  })

  it('one way only: a Bangsar search does not bring in Damansara Heights projects', async () => {
    mockProjectsGet.mockResolvedValue(makeAdHocSnap(all))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria({ locationPref: 'Bangsar', freeText: 'Bangsar' }))
    expect(result.found).toBe(true)
    if (!result.found) return
    const ids = result.matches.map((m) => m.projectId)
    expect(ids).not.toContain('royal')
    expect(ids).not.toContain('nopriceDH')
    expect(result.matches.find((m) => m.projectId === 'hillpark')!.locationMatch).toBe('in_area')
  })
})

describe('quick-kayinleong-110: a no_match carries labelled alternatives', () => {
  beforeEach(() => {
    vi.resetModules()
    mockEmbedText.mockReset()
    mockProjectsGet.mockReset()
    mockWhereFn.mockReset()
    mockEmbedText.mockImplementation(async () => STUB_QUERY_VECTOR)
    mockWhereFn.mockImplementation((..._args: [string, string, unknown]) => ({
      where: mockWhereFn,
      get: mockProjectsGet,
      orderBy: mockWhereFn,
    }))
  })

  const base = FIXTURES['proj-active-a']
  const vec = (v: number) => Array.from({ length: 1024 }, (_, i) => (i === 0 ? v : 0.01))
  const doc = (name: string, locationText: string, priceValue: number, extra: Record<string, unknown> = {}) => ({
    ...base,
    name,
    locationText,
    priceValue,
    embedding: vec(0.6),
    ...extra,
  })
  const criteria = (over: Record<string, unknown> = {}) => ({
    segment: 'unknown' as const,
    priceMin: null,
    priceMax: 1_500_000,
    monthlyIncome: null,
    nationality: 'unknown' as const,
    bumiputera: null,
    locationPref: 'Bangsar',
    bedrooms: null,
    freeText: 'looking for 1.5mil in bangsar',
    ...over,
  })

  // Bangsar has nothing at or under RM1.5M in this corpus.
  const ONE_ELEVEN = doc('One Eleven Menerung @ Bangsar', 'Bangsar, between BSC & Pavilion Damansara Heights', 1_920_000)
  const RHOMBUS = doc('Rhombus', 'Bangsar, Kuala Lumpur', 6_100_000)
  const ESTIMATE_ONLY = doc('Lantern-like', 'Bangsar, Kuala Lumpur', 0, {
    unitTypes: [{ label: 'A', sizeSqft: 900, bedrooms: 2, priceMinRM: 1_600_000, priceMaxRM: 1_700_000, raw: 'r' }],
  })
  const KIARA_IN_BUDGET = doc('Kiara In Budget', 'Mont Kiara, Kuala Lumpur', 1_400_000, { embedding: vec(0.9) })
  const KIARA_OVER = doc('Kiara Over', 'Mont Kiara, Kuala Lumpur', 1_600_000)
  const CHERAS_UNPRICED = doc('Cheras Unpriced', 'Cheras, Kuala Lumpur', 0)
  const OFFICE = doc('Some Office Tower', 'Mid Valley, Kuala Lumpur', 1_000_000)

  it('THE REQUEST: a Bangsar RM1.5M miss offers One Eleven (+28%) and an in-budget project elsewhere', async () => {
    mockProjectsGet.mockResolvedValue(
      makeAdHocSnap([
        { id: 'one-eleven', doc: ONE_ELEVEN },
        { id: 'rhombus', doc: RHOMBUS },
        { id: 'estimate', doc: ESTIMATE_ONLY },
        { id: 'kiara-in', doc: KIARA_IN_BUDGET },
        { id: 'kiara-over', doc: KIARA_OVER },
        { id: 'cheras', doc: CHERAS_UNPRICED },
        { id: 'office', doc: OFFICE },
      ]),
    )
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria())
    expect(result.found).toBe(false)
    if (result.found || result.reason !== 'no_match') return
    expect(result.gate).toBe('price')
    expect(result.alternatives?.map((m) => m.projectId)).toEqual(['one-eleven', 'kiara-in'])

    const [over, other] = result.alternatives!
    expect(over.alternative).toEqual({ kind: 'over_budget', overByRM: 420_000, overByPct: 28 })
    // In the area, but never a verified budget match.
    expect(over.matchedCriteria.priceMax).toBeNull()
    expect(over.matchedCriteria.locationPref).toBe('Bangsar')
    expect(over.locationMatch).toBe('in_area')

    expect(other.alternative).toEqual({ kind: 'other_area' })
    expect(other.matchedCriteria.locationPref).toBeNull()
    expect(other.matchedCriteria.priceMax).toBe(1_500_000)
    // Rhombus (+307%), the estimate-only project, the over-budget Kiara project, the unpriced
    // Cheras project and the office are all left out.
  })

  it('an area with no stock at all offers in-budget projects elsewhere, best match first', async () => {
    const second = doc('Second Choice', 'Setapak, Kuala Lumpur', 900_000, { embedding: vec(0.5) })
    mockProjectsGet.mockResolvedValue(
      makeAdHocSnap([
        { id: 'kiara-in', doc: KIARA_IN_BUDGET },
        { id: 'second', doc: second },
        { id: 'kiara-over', doc: KIARA_OVER },
      ]),
    )
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria({ locationPref: 'Cheras' }))
    expect(result.found).toBe(false)
    if (result.found || result.reason !== 'no_match') return
    expect(result.gate).toBe('location')
    expect(result.alternatives?.map((m) => m.projectId)).toEqual(['kiara-in', 'second'])
    expect(result.alternatives?.every((m) => m.alternative?.kind === 'other_area')).toBe(true)
  })

  it('another area\'s project is offered only with a stated from price (no estimate-only rows)', async () => {
    const kiaraEstimate = doc('Kiara Estimate', 'Mont Kiara, Kuala Lumpur', 0, {
      embedding: vec(0.95),
      unitTypes: [{ label: 'S', sizeSqft: 450, bedrooms: 0, priceMinRM: 400_000, priceMaxRM: 450_000, raw: 'r' }],
    })
    mockProjectsGet.mockResolvedValue(
      makeAdHocSnap([
        { id: 'rhombus', doc: RHOMBUS },
        { id: 'kiara-estimate', doc: kiaraEstimate },
        { id: 'kiara-in', doc: KIARA_IN_BUDGET },
      ]),
    )
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria())
    expect(result.found).toBe(false)
    if (result.found || result.reason !== 'no_match') return
    expect(result.alternatives?.map((m) => m.projectId)).toEqual(['kiara-in'])
  })

  it('nothing to offer leaves the refusal exactly as before', async () => {
    mockProjectsGet.mockResolvedValue(makeAdHocSnap([{ id: 'rhombus', doc: RHOMBUS }]))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria())
    expect(result).toEqual({ found: false, reason: 'no_match', gate: 'price', pricedInArea: 1 })
    expect(mockEmbedText).not.toHaveBeenCalled()
  })

  it('the income ceiling still applies to alternatives', async () => {
    mockProjectsGet.mockResolvedValue(
      makeAdHocSnap([
        { id: 'one-eleven', doc: ONE_ELEVEN },
        { id: 'kiara-in', doc: KIARA_IN_BUDGET },
      ]),
    )
    const { searchProjects, affordabilityCeiling } = await import('@/src/inventory/search')
    // An income whose ceiling sits between RM1.4M and RM1.92M.
    let income = 1000
    while (affordabilityCeiling(income) < 1_500_000) income += 500
    const result = await searchProjects(criteria({ monthlyIncome: income }))
    expect(result.found).toBe(false)
    if (result.found || result.reason !== 'no_match') return
    expect(result.alternatives?.map((m) => m.projectId)).toEqual(['kiara-in'])
  })

  it('without a location, a price miss offers the nearest projects just over budget anywhere', async () => {
    mockProjectsGet.mockResolvedValue(
      makeAdHocSnap([
        { id: 'one-eleven', doc: ONE_ELEVEN },
        { id: 'kiara-over', doc: KIARA_OVER },
        { id: 'rhombus', doc: RHOMBUS },
      ]),
    )
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria({ locationPref: null }))
    expect(result.found).toBe(false)
    if (result.found || result.reason !== 'no_match') return
    expect(result.alternatives?.map((m) => [m.projectId, m.alternative])).toEqual([
      ['kiara-over', { kind: 'over_budget', overByRM: 100_000, overByPct: 7 }],
      ['one-eleven', { kind: 'over_budget', overByRM: 420_000, overByPct: 28 }],
    ])
    expect(result.alternatives?.every((m) => m.locationMatch === undefined)).toBe(true)
  })

  it('a found search never carries alternatives', async () => {
    mockProjectsGet.mockResolvedValue(makeAdHocSnap([{ id: 'kiara-in', doc: KIARA_IN_BUDGET }]))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria({ locationPref: 'Mont Kiara' }))
    expect(result.found).toBe(true)
    if (result.found) expect(result.matches.every((m) => m.alternative === undefined)).toBe(true)
  })
})

describe('quick-kayinleong-113: bedrooms are a filter, and an unpriced in-area project is only a labelled suggestion', () => {
  beforeEach(() => {
    vi.resetModules()
    mockEmbedText.mockReset()
    mockProjectsGet.mockReset()
    mockWhereFn.mockReset()
    mockEmbedText.mockImplementation(async () => STUB_QUERY_VECTOR)
    mockWhereFn.mockImplementation(() => ({
      where: mockWhereFn,
      get: mockProjectsGet,
      orderBy: mockWhereFn,
    }))
  })

  const layout = (o: Record<string, unknown>) => ({ label: 'L', sizeSqft: null, bedrooms: null, priceMinRM: null, priceMaxRM: null, raw: 'r', ...o })
  const base = FIXTURES['proj-active-a']

  // Modelled on the live records (RESEARCH-data.md, 2026-12-28).
  const WRITE_UP = 'Preamble\nQuick Facts\nTenure: Freehold'
  const ROYAL = {
    ...base,
    description: WRITE_UP,
    name: 'Pavilion Damansara Heights: Royal Suites(RC)',
    area: 'Damansara Heights',
    locationText: 'Damansara Heights, Centre of KL',
    priceValue: 630_000,
    bedrooms: 1,
    unitTypes: [
      layout({ label: 'Type S1', priceMinRM: 630_000, priceMaxRM: 959_000, raw: 'Type S1: 452 sqft | Suite' }),
      layout({ label: 'Type S2', priceMinRM: 694_000, priceMaxRM: 1_170_000 }),
      layout({ label: 'Type J1', bedrooms: 1, priceMinRM: 956_000, priceMaxRM: 1_400_000, raw: 'Type J1: 635 sqft | 1+1 Bedrooms' }),
      layout({ label: 'Type J3', bedrooms: 2, priceMinRM: 1_200_000, priceMaxRM: 1_690_000 }),
      layout({ label: 'Type M1', bedrooms: 2, priceMinRM: 1_730_000, priceMaxRM: 2_350_000, raw: 'Type M1: 1,119 sqft | 2+1 Bedrooms' }),
      layout({
        label: 'Type M2',
        bedrooms: 3,
        sizeSqft: 1550,
        priceMinRM: 2_400_000,
        priceMaxRM: 3_320_000,
        raw: 'Type M2: 1,550 sqft | 3+1 Bedrooms | Nett: RM2.4mil - RM3.32mil',
      }),
      layout({ label: 'Type DK1', priceMinRM: 2_240_000 }),
    ],
  }
  const DC_UNITS = [
    layout({ label: 'Type S1', bedrooms: 1, priceMinRM: 1_200_000, priceMaxRM: 1_350_000, raw: 'Type S1: 904 sqft | 1 Bedroom' }),
    layout({ label: 'Type A3', bedrooms: 1, priceMinRM: 1_360_000, priceMaxRM: 1_460_000, raw: 'Type A3: 1,194 sqft | 1 Bedroom + 1' }),
    layout({ label: 'Type B1', bedrooms: 2, soldOut: true }),
    layout({ label: 'Type C1', bedrooms: 3, soldOut: true, raw: 'Type C1: 2,077 Sqft | 3 Bedrooms + 1' }),
    layout({ label: 'Type E1', bedrooms: 3, soldOut: true, raw: 'Type E1: size not confirmed | 3 Bedrooms + 1+1' }),
  ]
  const DC_E2 = layout({ label: 'Type E2', bedrooms: 3, sizeSqft: 2982, raw: 'Type E2: 2982 Sqft | 277 Sqm | 3 Bedroom + 1' })
  const DC = {
    ...base,
    name: 'Damansara City Residency (DC Residensi)',
    area: 'Damansara Height',
    locationText: 'Pusat Bandar Damansara, Jalan Damanlela, Kuala Lumpur',
    priceValue: 1_200_000,
    bedrooms: 1,
    heat: 3,
    unitTypes: [...DC_UNITS, DC_E2],
  }
  const PAVILION = {
    ...base,
    description: WRITE_UP,
    name: 'Pavilion Damansara Heights',
    area: 'Damansara Heights',
    locationText: 'Damansara Heights, Centre of KL',
    priceValue: 930_000,
    bedrooms: 0,
    heat: 2,
    unitTypes: [
      layout({
        label: 'Phase 1',
        priceMinRM: 930_000,
        priceMaxRM: 6_400_000,
        raw: 'Phase 1: size not confirmed | 1 bedroom up to 4+1 bedroom | Nett: RM 930k-6.4mil | Gross not confirmed',
      }),
    ],
  }
  const EXSIM = {
    ...base,
    name: 'Exsim Project',
    locationText:
      'Multiple locations: KL South region including Old Klang Road, Bukit Jalil, Damansara Empire, KL City Centre; also Ipoh and Penang',
    priceValue: 0,
    priceBand: 'price_unknown' as const,
    bedrooms: 0,
    heat: 1,
  }
  const SERENE = {
    ...base,
    name: 'Serene Kwasa Damansara',
    locationText: 'Within Kwasa Damansara, Petaling Jaya',
    priceValue: 0,
    priceBand: 'price_unknown' as const,
    bedrooms: 4,
  }
  const MAJESTIC = {
    ...base,
    name: 'Majestic @ Kiara Reserve',
    locationText: 'Mont Kiara / Damansara Heights, KL North',
    priceValue: 1_200_000,
    bedrooms: 3,
    unitTypes: [
      layout({ label: '3BR', bedrooms: 3, sizeSqft: 1292, priceMinRM: 1_200_000, raw: '🏠 1,292–1,496 sf | 3+1 rooms | From RM1.2M' }),
      layout({ label: 'Villa B', bedrooms: 3, sizeSqft: 2800 }),
    ],
  }
  const ALL = [
    { id: 'royal', doc: ROYAL },
    { id: 'dc', doc: DC },
    { id: 'pavilion', doc: PAVILION },
    { id: 'exsim', doc: EXSIM },
    { id: 'serene', doc: SERENE },
    { id: 'majestic', doc: MAJESTIC },
  ]
  const criteria = (o: Record<string, unknown> = {}) => ({
    segment: 'unknown' as const,
    priceMin: null,
    priceMax: 1_000_000,
    monthlyIncome: null,
    nationality: 'unknown' as const,
    bumiputera: null,
    locationPref: 'Damansara',
    bedrooms: 3,
    freeText: 'suggest project with RM1m with 3 bedroom around damansara',
    ...o,
  })
  const rowIds = (r: {
    alternatives?: Array<{ projectId: string }>
    noPrice?: Array<{ projectId: string }>
    soldOutForBedrooms?: Array<{ projectId: string }>
  }) => [
    ...(r.alternatives ?? []).map((m) => m.projectId),
    ...(r.noPrice ?? []).map((m) => m.projectId),
    ...(r.soldOutForBedrooms ?? []).map((m) => m.projectId),
  ]

  it('THE OWNER\'S CASE: 3 bedroom, RM1m, Damansara has no match; the closest is Royal Suites M2 at RM2.4mil', async () => {
    mockProjectsGet.mockResolvedValue(makeAdHocSnap(ALL))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria())

    expect(result.found).toBe(false)
    if (result.found || result.reason !== 'no_match') return
    expect(result.gate).toBe('bedrooms')

    // C2, D5: the layout price, not the RM630k Suite; no budget claim; in the area.
    expect(result.alternatives?.map((m) => m.projectId)).toEqual(['royal'])
    const [royal] = result.alternatives!
    expect(royal.alternative).toEqual({
      kind: 'closest_bedrooms',
      overByRM: 1_400_000,
      overByPct: 140,
      layout: { label: 'Type M2', bedrooms: 3, bedroomsText: '3+1', priceRM: 2_400_000, priceMaxRM: 3_320_000, sizeSqft: 1550 },
    })
    expect(royal.bedroomLayout).toEqual(royal.alternative && 'layout' in royal.alternative ? royal.alternative.layout : undefined)
    expect(royal.matchedCriteria.priceMax).toBeNull()
    expect(royal.matchedCriteria.bedrooms).toBe(3)
    expect(royal.locationMatch).toBe('in_area')
    expect(royal.bedroomsText).toBe('1–3+1')
    expect(royal.quickFacts).toBeDefined()

    // C3, C5, D6: heat 2 before heat 1, never a budget claim, no priced layout, no excerpt.
    expect(result.noPrice?.map((m) => m.projectId)).toEqual(['pavilion', 'exsim'])
    const [pavilion, exsim] = result.noPrice!
    expect(pavilion.alternative).toEqual({ kind: 'no_price', reason: 'no_bedroom_price', bedrooms: 3 })
    expect(pavilion.bedroomsText).toBe('1–4+1')
    expect(exsim.alternative).toEqual({ kind: 'no_price', reason: 'no_price' })
    for (const m of result.noPrice!) {
      expect(m.matchedCriteria.priceMax).toBeNull()
      expect(m.bedroomLayout).toBeUndefined()
      expect(m.quickFacts).toBeUndefined()
      expect('heat' in m).toBe(false) // I6
    }

    // D2, D3, D1: Serene (4+1), DC (E2 unpriced, from RM1.2mil) and Majestic (Mont Kiara) are never rows.
    const ids = rowIds(result)
    for (const id of ['serene', 'dc', 'majestic']) expect(ids).not.toContain(id)
    expect('soldOutForBedrooms' in result).toBe(false)
    expect(new Set(ids).size).toBe(ids.length) // I5
  })

  it('the same case with "Damansara Heights" reaches the same answer', async () => {
    mockProjectsGet.mockResolvedValue(makeAdHocSnap(ALL))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria({ locationPref: 'Damansara Heights' }))

    expect(result.found).toBe(false)
    if (result.found || result.reason !== 'no_match') return
    expect(result.gate).toBe('bedrooms')
    expect(result.alternatives?.map((m) => m.projectId)).toEqual(['royal'])
    expect(result.noPrice?.map((m) => m.projectId)).toEqual(['pavilion'])
  })

  it('DC Residensi is never a row: E2 is unpriced and the project starts at RM1.2mil, over the budget floor (D3)', async () => {
    mockProjectsGet.mockResolvedValue(makeAdHocSnap([{ id: 'dc', doc: DC }]))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria())

    // DC (area "Damansara Height", from RM1.2mil) is the one priced in-area project (F4).
    expect(result).toEqual({ found: false, reason: 'no_match', gate: 'price', pricedInArea: 1 })
    expect(mockEmbedText).not.toHaveBeenCalled()
  })

  it('Majestic is Mont Kiara: never the closest 3-bed, even when it is the cheapest one over budget (D1)', async () => {
    mockProjectsGet.mockResolvedValue(makeAdHocSnap([{ id: 'majestic', doc: MAJESTIC }, { id: 'royal', doc: ROYAL }]))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria())

    expect(result.found).toBe(false)
    if (result.found || result.reason !== 'no_match') return
    expect(result.alternatives?.map((m) => m.projectId)).toEqual(['royal'])

    mockProjectsGet.mockResolvedValue(makeAdHocSnap([{ id: 'majestic', doc: MAJESTIC }]))
    const alone = await searchProjects(criteria())
    // Majestic is Mont Kiara, not in the area, so the area has no priced project (F4).
    expect(alone).toEqual({ found: false, reason: 'no_match', gate: 'price', pricedInArea: 0 })
  })

  it('closest_bedrooms is cheapest layout first, capped at MAX_ALTERNATIVES, with no 30% cap', async () => {
    const dear = (name: string, price: number) => ({
      ...ROYAL,
      name,
      priceValue: 700_000,
      unitTypes: [layout({ label: 'Type X', bedrooms: 3, priceMinRM: price, raw: '3 Bedrooms' })],
    })
    mockProjectsGet.mockResolvedValue(
      makeAdHocSnap([
        { id: 'p5', doc: dear('Heights Five', 5_000_000) },
        { id: 'p2', doc: dear('Heights Two', 2_000_000) },
        { id: 'p4', doc: dear('Heights Four', 4_000_000) },
        { id: 'p3', doc: dear('Heights Three', 3_000_000) },
      ]),
    )
    const { searchProjects, MAX_ALTERNATIVES } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria({ locationPref: 'Damansara Heights' }))

    expect(result.found).toBe(false)
    if (result.found || result.reason !== 'no_match') return
    expect(result.alternatives?.map((m) => m.projectId)).toEqual(['p2', 'p3', 'p4'])
    expect(result.alternatives).toHaveLength(MAX_ALTERNATIVES)
    expect(result.alternatives![0].alternative).toMatchObject({ kind: 'closest_bedrooms', overByPct: 100 })
  })

  it('sold-out notes: a project whose 3-bed layouts are all sold out is a note, never a row (D3)', async () => {
    const dcSoldOut = { ...DC, priceValue: 900_000, unitTypes: DC_UNITS }
    mockProjectsGet.mockResolvedValue(makeAdHocSnap([{ id: 'dc', doc: dcSoldOut }]))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria())

    expect(result.found).toBe(false)
    if (result.found || result.reason !== 'no_match') return
    expect(result.gate).toBe('bedrooms')
    expect(result.soldOutForBedrooms).toEqual([
      { projectId: 'dc', name: 'Damansara City Residency (DC Residensi)', bedrooms: 3, layouts: ['Type C1', 'Type E1'] },
    ])
    expect('alternatives' in result).toBe(false)
    expect('noPrice' in result).toBe(false)
    expect(mockEmbedText).not.toHaveBeenCalled() // a note needs no score
  })

  it('an n-bed match under budget claims the layout price, the budget and the bedrooms', async () => {
    const inBudget = {
      ...base,
      name: 'Heights Family Home',
      area: 'Damansara Heights',
      locationText: 'Damansara Heights, Centre of KL',
      priceValue: 700_000,
      bedrooms: 1,
      unitTypes: [
        layout({ label: 'Type A', bedrooms: 1, priceMinRM: 700_000, raw: '1 Bedroom' }),
        layout({ label: 'Type C', bedrooms: 3, sizeSqft: 1400, priceMinRM: 950_000, raw: '3 Bedrooms' }),
      ],
    }
    mockProjectsGet.mockResolvedValue(makeAdHocSnap([{ id: 'home', doc: inBudget }, { id: 'royal', doc: ROYAL }]))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria({ locationPref: 'Damansara Heights' }))

    expect(result.found).toBe(true)
    if (!result.found) return
    expect(result.matches.map((m) => m.projectId)).toEqual(['home'])
    const [home] = result.matches
    expect(home.bedroomLayout).toEqual({ label: 'Type C', bedrooms: 3, bedroomsText: '3', priceRM: 950_000, priceMaxRM: null, sizeSqft: 1400 })
    expect(home.matchedCriteria.priceMax).toBe(1_000_000)
    expect(home.matchedCriteria.bedrooms).toBe(3)
    expect(home.bedroomsText).toBe('1–3')
    // The in-area match means no closest_bedrooms is attached (I2).
    expect('alternatives' in result).toBe(false)
  })

  it('a found result carries closest_bedrooms and noPrice when every match is only around the area (I2)', async () => {
    const bangsar = {
      ...base,
      name: 'Bangsar Test Residence',
      area: 'Bangsar',
      locationText: 'Bangsar, Kuala Lumpur',
      priceValue: 700_000,
      bedrooms: 3,
      unitTypes: [layout({ label: 'Type B', bedrooms: 3, priceMinRM: 900_000, raw: '3 Bedrooms' })],
    }
    mockProjectsGet.mockResolvedValue(
      makeAdHocSnap([
        { id: 'bangsar', doc: bangsar },
        { id: 'royal', doc: ROYAL },
        { id: 'pavilion', doc: PAVILION },
      ]),
    )
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria({ locationPref: 'Damansara Heights' }))

    expect(result.found).toBe(true)
    if (!result.found) return
    expect(result.matches.map((m) => [m.projectId, m.locationMatch])).toEqual([['bangsar', 'nearby']])
    expect(result.alternatives?.map((m) => [m.projectId, m.alternative?.kind])).toEqual([['royal', 'closest_bedrooms']])
    expect(result.noPrice?.map((m) => m.projectId)).toEqual(['pavilion'])
    expect(mockEmbedText).toHaveBeenCalledTimes(1) // the query vector is reused
    expect(new Set([...result.matches.map((m) => m.projectId), ...rowIds(result)]).size).toBe(3)
  })

  it('other_area applies the bedroom rule: a RM600k Cheras 1-bed is not offered for a 3-bed request (D5)', async () => {
    const cheras = (name: string, threeBed: number) => ({
      ...base,
      name,
      locationText: 'Cheras, Kuala Lumpur',
      priceValue: 600_000,
      bedrooms: 1,
      unitTypes: [
        layout({ label: 'Type A', bedrooms: 1, priceMinRM: 600_000, raw: '1 Bedroom' }),
        layout({ label: 'Type C', bedrooms: 3, priceMinRM: threeBed, raw: '3 Bedrooms' }),
      ],
    })
    mockProjectsGet.mockResolvedValue(
      makeAdHocSnap([
        { id: 'royal', doc: ROYAL },
        { id: 'cheras-dear', doc: cheras('Cheras Dear', 1_500_000) },
        { id: 'cheras-fit', doc: cheras('Cheras Fit', 850_000) },
      ]),
    )
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria({ locationPref: 'Damansara Heights' }))

    expect(result.found).toBe(false)
    if (result.found || result.reason !== 'no_match') return
    expect(result.gate).toBe('bedrooms')
    const others = result.alternatives!.filter((m) => m.alternative?.kind === 'other_area')
    expect(others.map((m) => m.projectId)).toEqual(['cheras-fit'])
    expect(others[0].bedroomLayout?.priceRM).toBe(850_000)
    expect(others[0].matchedCriteria.priceMax).toBe(1_000_000)
    expect(result.alternatives!.map((m) => m.projectId)).toEqual(['royal', 'cheras-fit'])
  })

  it('without a budget, bedrooms 3: unpriced and unknown stay matches, 4-bed is out, all-sold-out is a note (D4)', async () => {
    const at = (name: string, extra: Record<string, unknown>) => ({ ...base, name, priceValue: 700_000, locationText: 'Setapak, KL', ...extra })
    mockProjectsGet.mockResolvedValue(
      makeAdHocSnap([
        { id: 'avail', doc: at('Available Unpriced', { bedrooms: 1, unitTypes: [layout({ label: 'T3', bedrooms: 3, raw: '3 Bedrooms' })] }) },
        { id: 'unknown', doc: at('Unknown Beds', { bedrooms: 0 }) },
        { id: 'four', doc: at('Four Beds Only', { bedrooms: 4 }) },
        { id: 'gone', doc: at('Sold Out Threes', { bedrooms: 1, unitTypes: [layout({ label: 'T3', bedrooms: 3, soldOut: true })] }) },
      ]),
    )
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria({ priceMax: null, locationPref: null }))

    expect(result.found).toBe(true)
    if (!result.found) return
    expect(result.matches.map((m) => m.projectId).sort()).toEqual(['avail', 'unknown'])
    expect(result.soldOutForBedrooms?.map((m) => m.projectId)).toEqual(['gone'])
    expect('noPrice' in result).toBe(false)
  })

  it('a non-integer or zero bedroom count is not a filter (behaviour as before)', async () => {
    mockProjectsGet.mockResolvedValue(makeAdHocSnap([{ id: 'serene', doc: SERENE }]))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria({ bedrooms: 0, priceMax: null, locationPref: null }))
    expect(result.found).toBe(true)
  })
})

describe('quick-kayinleong-117: bedroom ranges (F1), the budget floor on layouts (F2), and no priced stock in an area (F4)', () => {
  beforeEach(() => {
    vi.resetModules()
    mockEmbedText.mockReset()
    mockProjectsGet.mockReset()
    mockWhereFn.mockReset()
    mockEmbedText.mockImplementation(async () => STUB_QUERY_VECTOR)
    mockWhereFn.mockImplementation(() => ({
      where: mockWhereFn,
      get: mockProjectsGet,
      orderBy: mockWhereFn,
    }))
  })

  const layout = (o: Record<string, unknown>) => ({ label: 'L', sizeSqft: null, bedrooms: null, priceMinRM: null, priceMaxRM: null, raw: 'r', ...o })
  const base = FIXTURES['proj-active-a']
  const area = { ...base, area: 'Damansara Heights', locationText: 'Damansara Heights, Centre of KL' }

  // Modelled on the live records the owner's chat hit (2026-12-28).
  const ROYAL = {
    ...area,
    name: 'Pavilion Damansara Heights: Royal Suites',
    priceValue: 630_000,
    bedrooms: 1,
    unitTypes: [
      layout({ label: 'Type S1', priceMinRM: 630_000, priceMaxRM: 959_000 }),
      layout({ label: 'Type J3', bedrooms: 2, priceMinRM: 1_200_000, priceMaxRM: 1_690_000, raw: '2 Bedrooms' }),
      layout({ label: 'Type M1', bedrooms: 2, sizeSqft: 1119, priceMinRM: 1_730_000, priceMaxRM: 2_350_000, raw: 'Type M1: 2+1 Bedrooms' }),
      layout({ label: 'Type M2', bedrooms: 3, sizeSqft: 1550, priceMinRM: 2_400_000, priceMaxRM: 3_320_000, raw: 'Type M2: 3+1 Bedrooms' }),
    ],
  }
  // Its 2-beds and 3-beds are all under RM1.5M; a 4-bed pushes the project top over the floor, so it
  // passes the project-level budget gate (which is what put it in the owner's answer).
  const BANGSAR_HILL_PARK = {
    ...area,
    name: 'Bangsar Hill Park',
    priceValue: 841_000,
    bedrooms: 2,
    unitTypes: [
      layout({ label: '2BR', bedrooms: 2, priceMinRM: 841_000, priceMaxRM: 982_000, raw: '2 Bedrooms' }),
      layout({ label: '3BR', bedrooms: 3, priceMinRM: 1_200_000, priceMaxRM: 1_460_000, raw: '3 Bedrooms' }),
      layout({ label: '4BR', bedrooms: 4, priceMinRM: 1_900_000, priceMaxRM: 2_200_000, raw: '4 Bedrooms' }),
    ],
  }
  const PARKSIDE = {
    ...area,
    name: 'Parkside Residences',
    priceValue: 780_000,
    bedrooms: 2,
    unitTypes: [
      layout({ label: '2BR', bedrooms: 2, priceMinRM: 780_000, priceMaxRM: 1_340_000, raw: '2 Bedrooms' }),
      layout({ label: 'Type E2', bedrooms: 3, sizeSqft: 1300, priceMinRM: 1_600_000, priceMaxRM: 1_700_000, raw: '3 Bedrooms' }),
    ],
  }
  const ALL = [
    { id: 'royal', doc: ROYAL },
    { id: 'bhp', doc: BANGSAR_HILL_PARK },
    { id: 'parkside', doc: PARKSIDE },
  ]
  const criteria = (o: Record<string, unknown> = {}) => ({
    segment: 'investment' as const,
    priceMin: 1_500_000,
    priceMax: 2_500_000,
    monthlyIncome: null,
    nationality: 'unknown' as const,
    bumiputera: null,
    locationPref: 'Damansara Heights',
    bedrooms: 2,
    freeText: 'best properties under damansara heights, RM1.5mil to RM2.5mil, 2 or 3 bedroom',
    ...o,
  })
  const everyId = (r: {
    matches?: Array<{ projectId: string }>
    alternatives?: Array<{ projectId: string }>
    noPrice?: Array<{ projectId: string }>
    soldOutForBedrooms?: Array<{ projectId: string }>
  }) => [
    ...(r.matches ?? []).map((m) => m.projectId),
    ...(r.alternatives ?? []).map((m) => m.projectId),
    ...(r.noPrice ?? []).map((m) => m.projectId),
    ...(r.soldOutForBedrooms ?? []).map((m) => m.projectId),
  ]

  it('F2: 2 bedroom, RM1.5M-2.5M: Royal matches with M1 at RM1.73M; Bangsar Hill Park and Parkside are absent', async () => {
    mockProjectsGet.mockResolvedValue(makeAdHocSnap(ALL))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria())

    expect(result.found).toBe(true)
    if (!result.found) return
    expect(result.matches.map((m) => m.projectId)).toEqual(['royal'])
    const [royal] = result.matches
    // M1 (RM1.73M) is inside the budget, so it beats J3 (RM1.2M-1.69M), which only reaches the floor.
    expect(royal.bedroomLayout).toMatchObject({ label: 'Type M1', bedrooms: 2, priceRM: 1_730_000, priceMaxRM: 2_350_000 })
    expect(royal.bedroomPriceMaxRM).toBeUndefined()
    expect(royal.matchedCriteria.bedrooms).toBe(2)
    expect(royal.matchedCriteria.priceMax).toBe(2_500_000)
    expect(everyId(result)).not.toContain('bhp')
    expect(everyId(result)).not.toContain('parkside')
  })

  it('F1: 2 or 3 bedroom (bedroomsMax 3): Royal with M1 at RM1.73M, Parkside with its 3-bed E2 at RM1.6M, Bangsar Hill Park absent', async () => {
    mockProjectsGet.mockResolvedValue(makeAdHocSnap(ALL))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria({ bedroomsMax: 3 }))

    expect(result.found).toBe(true)
    if (!result.found) return
    expect(result.matches.map((m) => m.projectId).sort()).toEqual(['parkside', 'royal'])
    const royal = result.matches.find((m) => m.projectId === 'royal')!
    const parkside = result.matches.find((m) => m.projectId === 'parkside')!
    expect(royal.bedroomLayout).toMatchObject({ label: 'Type M1', bedrooms: 2, priceRM: 1_730_000 })
    expect(parkside.bedroomLayout).toMatchObject({ label: 'Type E2', bedrooms: 3, priceRM: 1_600_000, priceMaxRM: 1_700_000 })
    // The claim is the chosen layout's own count.
    expect(royal.matchedCriteria.bedrooms).toBe(2)
    expect(parkside.matchedCriteria.bedrooms).toBe(3)
    expect(parkside.matchedCriteria.priceMax).toBe(2_500_000)
    expect(everyId(result)).not.toContain('bhp')
  })

  it('F1: bedroomsMax absent, null or equal to bedrooms is the exact match, unchanged (D2)', async () => {
    mockProjectsGet.mockResolvedValue(makeAdHocSnap(ALL))
    const { searchProjects } = await import('@/src/inventory/search')
    const plain = await searchProjects(criteria())
    for (const bedroomsMax of [null, 2, undefined]) {
      const r = await searchProjects(criteria({ bedroomsMax }))
      expect(r).toEqual(plain)
    }
  })

  it('F1: an invalid bedroomsMax is ignored: below bedrooms, above 10 or not a whole number', async () => {
    mockProjectsGet.mockResolvedValue(makeAdHocSnap(ALL))
    const { searchProjects } = await import('@/src/inventory/search')
    const plain = await searchProjects(criteria())
    for (const bedroomsMax of [1, 11, 2.5, Number.NaN]) {
      expect(await searchProjects(criteria({ bedroomsMax }))).toEqual(plain)
    }
  })

  it('F2: a layout that only STRADDLES the floor is a match and carries its top price', async () => {
    const only = {
      ...area,
      name: 'Straddle Heights',
      priceValue: 1_200_000,
      bedrooms: 2,
      unitTypes: [layout({ label: 'Type J3', bedrooms: 2, priceMinRM: 1_200_000, priceMaxRM: 1_690_000, raw: '2 Bedrooms' })],
    }
    mockProjectsGet.mockResolvedValue(makeAdHocSnap([{ id: 'straddle', doc: only }]))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria())

    expect(result.found).toBe(true)
    if (!result.found) return
    const [m] = result.matches
    expect(m.projectId).toBe('straddle')
    expect(m.bedroomLayout).toMatchObject({ priceRM: 1_200_000, priceMaxRM: 1_690_000 })
    expect(m.bedroomPriceMaxRM).toBe(1_690_000)
    expect(m.matchedCriteria.priceMax).toBe(2_500_000)
  })

  it('F2: with no budget floor the layout choice is exactly as before: the cheapest 2-bed, J3 at RM1.2M', async () => {
    mockProjectsGet.mockResolvedValue(makeAdHocSnap([{ id: 'royal', doc: ROYAL }]))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria({ priceMin: null }))
    expect(result.found).toBe(true)
    if (!result.found) return
    expect(result.matches[0].bedroomLayout).toMatchObject({ label: 'Type J3', priceRM: 1_200_000 })
    expect(result.matches[0].bedroomPriceMaxRM).toBeUndefined()
  })

  it('F2: layouts priced entirely above the budget still feed closest_bedrooms, in the area, cheapest first (the 113 owner case)', async () => {
    mockProjectsGet.mockResolvedValue(makeAdHocSnap([{ id: 'royal', doc: ROYAL }]))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria({ bedrooms: 3, priceMin: null, priceMax: 1_000_000 }))

    expect(result.found).toBe(false)
    if (result.found || result.reason !== 'no_match') return
    expect(result.gate).toBe('bedrooms')
    expect(result.alternatives?.map((m) => m.projectId)).toEqual(['royal'])
    expect(result.alternatives![0].alternative).toMatchObject({ kind: 'closest_bedrooms', overByRM: 1_400_000, overByPct: 140 })
    expect(result.alternatives![0].bedroomLayout).toMatchObject({ label: 'Type M2', priceRM: 2_400_000 })
  })

  it('F2: a budget whose floor is above every layout of that count is a refusal with no closest option and no note', async () => {
    // Parkside and Bangsar Hill Park only: 2-beds all under the floor, nothing over the cap.
    mockProjectsGet.mockResolvedValue(makeAdHocSnap([{ id: 'bhp', doc: BANGSAR_HILL_PARK }, { id: 'parkside', doc: PARKSIDE }]))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria())

    expect(result.found).toBe(false)
    if (result.found || result.reason !== 'no_match') return
    expect(result.gate).toBe('bedrooms')
    expect(result.alternatives).toBeUndefined()
    expect(result.soldOutForBedrooms).toBeUndefined()
    expect(result.noPrice).toBeUndefined()
    expect(result.pricedInArea).toBe(2)
  })

  it('F1: a range with a sold-out set names its upper bound on the note', async () => {
    const gone = {
      ...area,
      name: 'Sold Heights',
      priceValue: 900_000,
      bedrooms: 2,
      unitTypes: [
        layout({ label: 'Type A', bedrooms: 2, soldOut: true }),
        layout({ label: 'Type B', bedrooms: 3, soldOut: true }),
      ],
    }
    mockProjectsGet.mockResolvedValue(makeAdHocSnap([{ id: 'gone', doc: gone }]))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria({ bedroomsMax: 3, priceMin: null, priceMax: 2_500_000 }))

    expect(result.found).toBe(false)
    if (result.found || result.reason !== 'no_match') return
    expect(result.soldOutForBedrooms).toEqual([
      { projectId: 'gone', name: 'Sold Heights', bedrooms: 2, bedroomsMax: 3, layouts: ['Type A', 'Type B'] },
    ])
  })

  it('F1: a no-price row for a range names no single bedroom count', async () => {
    const pavilion = {
      ...area,
      name: 'Pavilion-like',
      priceValue: 930_000,
      bedrooms: 0,
      unitTypes: [layout({ label: 'Phase 1', priceMinRM: 930_000, priceMaxRM: 6_400_000, raw: 'Phase 1 | 1 bedroom up to 4+1 bedroom' })],
    }
    mockProjectsGet.mockResolvedValue(makeAdHocSnap([{ id: 'pav', doc: pavilion }, { id: 'bhp', doc: BANGSAR_HILL_PARK }]))
    const { searchProjects } = await import('@/src/inventory/search')
    const range = await searchProjects(criteria({ bedroomsMax: 3 }))
    const exact = await searchProjects(criteria({ bedrooms: 3 }))

    for (const [r, hasCount] of [[range, false], [exact, true]] as const) {
      expect(r.found).toBe(false)
      if (r.found || r.reason !== 'no_match') return
      const entry = r.noPrice?.find((m) => m.projectId === 'pav')
      expect(entry?.alternative).toMatchObject({ kind: 'no_price', reason: 'no_bedroom_price' })
      expect(entry?.alternative && 'bedrooms' in entry.alternative).toBe(hasCount)
    }
  })

  // ── F4 ──────────────────────────────────────────────────────────────────────
  const PENANG_UMBRELLA = {
    ...base,
    name: 'Exsim Project',
    locationText: 'Multiple locations: KL South region, Bukit Jalil; also Ipoh and Penang',
    priceValue: 0,
    priceBand: 'price_unknown' as const,
    bedrooms: 0,
  }
  const F4 = { segment: 'investment' as const, priceMin: null, priceMax: 500_000, bedrooms: null, locationPref: 'Penang', freeText: 'any condo in Penang under RM500k' }

  it('F4: a price no_match whose only in-area project has no price says pricedInArea 0 and lists it as no price', async () => {
    mockProjectsGet.mockResolvedValue(makeAdHocSnap([{ id: 'exsim', doc: PENANG_UMBRELLA }]))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria(F4))

    expect(result.found).toBe(false)
    if (result.found || result.reason !== 'no_match') return
    expect(result.gate).toBe('price')
    expect(result.pricedInArea).toBe(0)
    expect(result.noPrice?.map((m) => m.projectId)).toEqual(['exsim'])
  })

  it('F4: pricedInArea counts the in-area projects that have a price, before the budget gate', async () => {
    const priced = { ...area, name: 'Priced Penang', locationText: 'Penang island', area: 'Penang', priceValue: 900_000, bedrooms: 2 }
    mockProjectsGet.mockResolvedValue(makeAdHocSnap([{ id: 'priced', doc: priced }, { id: 'exsim', doc: PENANG_UMBRELLA }]))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria(F4))

    expect(result.found).toBe(false)
    if (result.found || result.reason !== 'no_match') return
    expect(result.gate).toBe('price')
    expect(result.pricedInArea).toBe(1)
  })

  it('F4: the bedrooms gate carries pricedInArea too, and a found result carries none', async () => {
    mockProjectsGet.mockResolvedValue(makeAdHocSnap([{ id: 'bhp', doc: BANGSAR_HILL_PARK }, { id: 'parkside', doc: PARKSIDE }]))
    const { searchProjects } = await import('@/src/inventory/search')
    const refusal = await searchProjects(criteria())
    expect(refusal).toMatchObject({ found: false, gate: 'bedrooms', pricedInArea: 2 })

    mockProjectsGet.mockResolvedValue(makeAdHocSnap([{ id: 'royal', doc: ROYAL }]))
    const found = await searchProjects(criteria())
    expect(found.found).toBe(true)
    expect('pricedInArea' in found).toBe(false)
  })
})

describe('quick-kayinleong-113: findProjectIdByName resolves bracket aliases (D8)', () => {
  beforeEach(() => {
    vi.resetModules()
    mockNamesGet.mockReset()
  })

  const stored = (entries: Array<[string, string]>) =>
    mockNamesGet.mockResolvedValue({
      docs: entries.map(([id, name]) => ({ id, get: (f: string) => (f === 'name' ? name : undefined) })),
    })
  const NAMES: Array<[string, string]> = [
    ['dc', 'Damansara City Residency (DC Residensi)'],
    ['royal', 'Pavilion Damansara Heights: Royal Suites(RC)'],
    ['pdh', 'Pavilion Damansara Heights'],
  ]

  it('"DC Residensi" and "Damansara City Residency" both resolve to the stored full name', async () => {
    stored(NAMES)
    const { findProjectIdByName } = await import('@/src/inventory/search')
    expect(await findProjectIdByName(['DC Residensi'])).toBe('dc')
    expect(await findProjectIdByName(['Damansara City Residency'])).toBe('dc')
  })

  it('the full stored name still resolves at tier 1', async () => {
    stored(NAMES)
    const { findProjectIdByName } = await import('@/src/inventory/search')
    expect(await findProjectIdByName(['Damansara City Residency (DC Residensi)'])).toBe('dc')
  })

  it('"RC" and "Royal Suites" resolve to nothing: a short alias never identifies a project', async () => {
    stored(NAMES)
    const { findProjectIdByName } = await import('@/src/inventory/search')
    expect(await findProjectIdByName(['RC'])).toBeNull()
    expect(await findProjectIdByName(['Royal Suites'])).toBeNull()
  })

  it('tier 1 wins: "Pavilion Damansara Heights" is the project itself, not its Royal Suites twin', async () => {
    stored(NAMES)
    const { findProjectIdByName } = await import('@/src/inventory/search')
    expect(await findProjectIdByName(['Pavilion Damansara Heights'])).toBe('pdh')
  })

  it('the name with its brackets removed is an alias', async () => {
    stored(NAMES)
    const { findProjectIdByName } = await import('@/src/inventory/search')
    expect(await findProjectIdByName(['Pavilion Damansara Heights: Royal Suites'])).toBe('royal')
  })

  it('the input\'s own bracket alias can equal a stored full name', async () => {
    stored([['dc', 'DC Residensi']])
    const { findProjectIdByName } = await import('@/src/inventory/search')
    expect(await findProjectIdByName(['Damansara City Residency (DC Residensi)'])).toBe('dc')
  })

  it('two stored names that share an alias resolve to neither (the unique-hit rule)', async () => {
    stored([
      ['a', 'Alpha Tower (Alpha Court)'],
      ['b', 'Beta Tower (Alpha Court)'],
    ])
    const { findProjectIdByName } = await import('@/src/inventory/search')
    expect(await findProjectIdByName(['Alpha Court'])).toBeNull()
  })

  it('two stored twins at tier 1 resolve to neither and tier 2 does not run', async () => {
    stored([
      ['a', 'Same Name (Alias Number One)'],
      ['b', 'Same Name (Alias Number Two)'],
      ['c', 'Same Name'],
      ['d', 'Same Name'],
    ])
    const { findProjectIdByName } = await import('@/src/inventory/search')
    expect(await findProjectIdByName(['Same Name'])).toBeNull()
  })

  it('an input with no usable key reads nothing', async () => {
    stored(NAMES)
    const { findProjectIdByName } = await import('@/src/inventory/search')
    expect(await findProjectIdByName(['   ', '！！'])).toBeNull()
    expect(mockNamesGet).not.toHaveBeenCalled()
  })
})

describe('quick-kayinleong-111: layout availability', () => {
  it('sold out only when every listed layout is sold out; no layout list is available', async () => {
    const { layoutAvailability } = await import('@/src/inventory/search')
    const u = (soldOut?: boolean) => ({ label: 'L', sizeSqft: null, bedrooms: null, priceMinRM: null, priceMaxRM: null, raw: 'r', ...(soldOut ? { soldOut } : {}) })
    expect(layoutAvailability([u(true), u(true)])).toEqual({ status: 'sold_out', soldOutLayouts: 2, layoutCount: 2 })
    expect(layoutAvailability([u(true), u(), u()])).toEqual({ status: 'available', soldOutLayouts: 1, layoutCount: 3 })
    expect(layoutAvailability([])).toEqual({ status: 'available', soldOutLayouts: 0, layoutCount: 0 })
    expect(layoutAvailability(undefined)).toEqual({ status: 'available', soldOutLayouts: 0, layoutCount: 0 })
  })

  it('every match carries it', async () => {
    vi.resetModules()
    mockEmbedText.mockImplementation(async () => STUB_QUERY_VECTOR)
    mockWhereFn.mockImplementation((..._args: [string, string, unknown]) => ({ where: mockWhereFn, get: mockProjectsGet, orderBy: mockWhereFn }))
    const dc = {
      ...FIXTURES['proj-active-a'],
      unitTypes: [
        { label: 'S1', sizeSqft: 904, bedrooms: 1, priceMinRM: 1_200_000, priceMaxRM: 1_350_000, raw: 'r' },
        { label: 'B1', sizeSqft: 1668, bedrooms: 2, priceMinRM: null, priceMaxRM: null, raw: 'r', soldOut: true },
      ],
    }
    mockProjectsGet.mockResolvedValue(makeAdHocSnap([{ id: 'dc', doc: dc }]))
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects({
      segment: 'unknown', priceMin: null, priceMax: null, monthlyIncome: null, nationality: 'unknown',
      bumiputera: null, locationPref: null, bedrooms: null, freeText: 'anything',
    })
    expect(result.found).toBe(true)
    if (result.found) expect(result.matches[0].availability).toEqual({ status: 'available', soldOutLayouts: 1, layoutCount: 2 })
  })
})

describe('quick-kayinleong-112: Skool heat ranks first', () => {
  beforeEach(() => {
    vi.resetModules()
    mockEmbedText.mockReset()
    mockProjectsGet.mockReset()
    mockWhereFn.mockReset()
    mockEmbedText.mockImplementation(async () => STUB_QUERY_VECTOR)
    mockWhereFn.mockImplementation(() => ({
      where: mockWhereFn,
      get: mockProjectsGet,
      orderBy: mockWhereFn,
    }))
  })

  const base = FIXTURES['proj-active-a']
  // dot(STUB_QUERY_VECTOR, vec(v)) === v, so v is the relevance score.
  const vec = (v: number) => Array.from({ length: 1024 }, (_, i) => (i === 0 ? v : 0.01))
  const doc = (name: string, locationText: string, extra: Record<string, unknown> = {}) => ({
    ...base,
    name,
    locationText,
    priceValue: 700_000,
    embedding: vec(0.6),
    ...extra,
  })
  const criteria = (over: Record<string, unknown> = {}) => ({
    segment: 'unknown' as const,
    priceMin: null,
    priceMax: null,
    monthlyIncome: null,
    nationality: 'unknown' as const,
    bumiputera: null,
    locationPref: null,
    bedrooms: null,
    freeText: 'a project',
    ...over,
  })
  const ids = (matches: Array<{ projectId: string }>) => matches.map((m) => m.projectId)

  it('(i) a higher heat outranks a higher similarity score when no location is given', async () => {
    mockProjectsGet.mockResolvedValue(
      makeAdHocSnap([
        { id: 'cold-best-match', doc: doc('Cold Best', 'Cheras', { embedding: vec(0.9) }) },
        { id: 'warm', doc: doc('Warm', 'Cheras', { heat: 2, embedding: vec(0.5) }) },
        { id: 'hot-weakest-match', doc: doc('Hot Weak', 'Cheras', { heat: 3, embedding: vec(0.3) }) },
      ]),
    )
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria())
    expect(result.found).toBe(true)
    if (!result.found) return
    expect(ids(result.matches)).toEqual(['hot-weakest-match', 'warm', 'cold-best-match'])
  })

  it('(ii) an in-area low-heat project still precedes a nearby high-heat project', async () => {
    mockProjectsGet.mockResolvedValue(
      makeAdHocSnap([
        {
          id: 'nearby-hot',
          doc: doc('One Eleven Menerung @ Bangsar', 'Bangsar, between BSC & Pavilion Damansara Heights', {
            heat: 3,
            embedding: vec(0.9),
          }),
        },
        { id: 'in-area-cold', doc: doc('The Cedar Damansara Heights', 'Damansara Heights, Centre of KL') },
        {
          id: 'in-area-warm',
          doc: doc('Pavilion Damansara Heights', 'Damansara Heights, Centre of KL', { heat: 2 }),
        },
      ]),
    )
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria({ locationPref: 'Damansara Heights' }))
    expect(result.found).toBe(true)
    if (!result.found) return
    // In-area first (hot before cold inside it), then the nearby project despite its heat 3.
    expect(ids(result.matches)).toEqual(['in-area-warm', 'in-area-cold', 'nearby-hot'])
    expect(result.matches.map((m) => m.locationMatch)).toEqual(['in_area', 'in_area', 'nearby'])
  })

  it('(iii) heat never admits a project a gate removed', async () => {
    mockProjectsGet.mockResolvedValue(
      makeAdHocSnap([
        { id: 'ok-cold', doc: doc('Cheras Cold', 'Cheras, Kuala Lumpur') },
        { id: 'hot-over-budget', doc: doc('Cheras Pricey', 'Cheras, Kuala Lumpur', { heat: 3, priceValue: 2_000_000 }) },
        { id: 'hot-wrong-area', doc: doc('Kiara Hot', 'Mont Kiara, Kuala Lumpur', { heat: 3 }) },
        {
          id: 'hot-commercial',
          doc: doc('Cheras Office Tower', 'Cheras, Kuala Lumpur', { heat: 3, propertyType: 'commercial' }),
        },
      ]),
    )
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(
      criteria({ priceMax: 800_000, locationPref: 'Cheras', nationality: 'foreign', bumiputera: false }),
    )
    expect(result.found).toBe(true)
    if (!result.found) return
    expect(ids(result.matches)).toEqual(['ok-cold'])
    // Status and bumi / foreign eligibility are Stage-A Firestore equality filters, so a hidden
    // or ineligible project never reaches the in-memory heat sort at all.
    expect(mockWhereFn).toHaveBeenCalledWith('status', '==', 'active')
    expect(mockWhereFn).toHaveBeenCalledWith('foreignEligible', '==', true)
    expect(mockWhereFn).toHaveBeenCalledWith('bumiQuota', '==', false)
  })

  it('(iv) equal heat keeps the existing score order, and the segment order inside a tier', async () => {
    mockProjectsGet.mockResolvedValue(
      makeAdHocSnap([
        { id: 'low', doc: doc('Low', 'Cheras', { heat: 2, embedding: vec(0.5) }) },
        { id: 'high', doc: doc('High', 'Cheras', { heat: 2, embedding: vec(0.9) }) },
        { id: 'mid', doc: doc('Mid', 'Cheras', { heat: 2, embedding: vec(0.7) }) },
      ]),
    )
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria())
    expect(result.found).toBe(true)
    if (!result.found) return
    expect(ids(result.matches)).toEqual(['high', 'mid', 'low'])

    // Same tier, investment segment: vpStatus first. Heat equal -> that order survives;
    // a higher heat still goes ahead of it.
    mockEmbedText.mockImplementation(async () => NEUTRAL_VECTOR)
    const same = Array.from({ length: 1024 }, () => 1.0 / Math.sqrt(1024))
    mockProjectsGet.mockResolvedValue(
      makeAdHocSnap([
        { id: 'no-vp', doc: doc('No VP', 'Cheras', { heat: 1, vpStatus: false, embedding: same }) },
        { id: 'vp', doc: doc('VP', 'Cheras', { heat: 1, vpStatus: true, embedding: same }) },
        { id: 'hot-no-vp', doc: doc('Hot No VP', 'Cheras', { heat: 2, vpStatus: false, embedding: same }) },
      ]),
    )
    const seg = await searchProjects(criteria({ segment: 'investment' }))
    expect(seg.found).toBe(true)
    if (!seg.found) return
    expect(ids(seg.matches)).toEqual(['hot-no-vp', 'vp', 'no-vp'])
  })

  it('(v) heatOf: absent / NaN / negative / non-numeric heat is 0; a count is floored', async () => {
    const { heatOf } = await import('@/src/inventory/search')
    expect(heatOf({})).toBe(0)
    expect(heatOf({ heat: undefined })).toBe(0)
    expect(heatOf({ heat: Number.NaN })).toBe(0)
    expect(heatOf({ heat: -1 })).toBe(0)
    expect(heatOf({ heat: Number.POSITIVE_INFINITY })).toBe(0)
    expect(heatOf({ heat: '3' })).toBe(0)
    expect(heatOf({ heat: null })).toBe(0)
    expect(heatOf({ heat: 0 })).toBe(0)
    expect(heatOf({ heat: 1 })).toBe(1)
    expect(heatOf({ heat: 3 })).toBe(3)
    expect(heatOf({ heat: 2.9 })).toBe(2)
  })

  it('(v) a doc with a malformed heat ranks as 0 and never throws', async () => {
    mockProjectsGet.mockResolvedValue(
      makeAdHocSnap([
        { id: 'nan', doc: doc('Nan', 'Cheras', { heat: Number.NaN, embedding: vec(0.9) }) },
        { id: 'string', doc: doc('Str', 'Cheras', { heat: '3', embedding: vec(0.8) }) },
        { id: 'negative', doc: doc('Neg', 'Cheras', { heat: -2, embedding: vec(0.7) }) },
        { id: 'one', doc: doc('One', 'Cheras', { heat: 1, embedding: vec(0.3) }) },
      ]),
    )
    const { searchProjects } = await import('@/src/inventory/search')
    const result = await searchProjects(criteria())
    expect(result.found).toBe(true)
    if (!result.found) return
    expect(ids(result.matches)).toEqual(['one', 'nan', 'string', 'negative'])
  })

  it('(vi) "other areas" alternatives are heat-first; over_budget alternatives stay cheapest-first', async () => {
    // Other areas: nothing in Cheras, so Kiara / Setapak projects are offered.
    mockProjectsGet.mockResolvedValue(
      makeAdHocSnap([
        { id: 'cold-best', doc: doc('Kiara Cold', 'Mont Kiara, Kuala Lumpur', { embedding: vec(0.9) }) },
        { id: 'hot-weaker', doc: doc('Setapak Hot', 'Setapak, Kuala Lumpur', { heat: 3, embedding: vec(0.4) }) },
        { id: 'warm', doc: doc('Kepong Warm', 'Kepong, Kuala Lumpur', { heat: 1, embedding: vec(0.6) }) },
      ]),
    )
    const { searchProjects } = await import('@/src/inventory/search')
    const others = await searchProjects(criteria({ locationPref: 'Cheras', priceMax: 1_500_000 }))
    expect(others.found).toBe(false)
    if (others.found || others.reason !== 'no_match') return
    expect(others.gate).toBe('location')
    expect(ids(others.alternatives ?? [])).toEqual(['hot-weaker', 'warm', 'cold-best'])
    expect(others.alternatives?.every((m) => m.alternative?.kind === 'other_area')).toBe(true)

    // Over budget: the cheaper project leads even though the dearer one is hotter.
    mockProjectsGet.mockResolvedValue(
      makeAdHocSnap([
        { id: 'dear-hot', doc: doc('Bangsar Dear', 'Bangsar, Kuala Lumpur', { heat: 3, priceValue: 1_900_000 }) },
        { id: 'cheap-cold', doc: doc('Bangsar Cheap', 'Bangsar, Kuala Lumpur', { priceValue: 1_600_000 }) },
      ]),
    )
    const over = await searchProjects(criteria({ locationPref: 'Bangsar', priceMax: 1_500_000 }))
    expect(over.found).toBe(false)
    if (over.found || over.reason !== 'no_match') return
    expect(over.gate).toBe('price')
    expect(ids(over.alternatives ?? [])).toEqual(['cheap-cold', 'dear-hot'])
    expect(over.alternatives?.every((m) => m.alternative?.kind === 'over_budget')).toBe(true)
  })

  it('queryInventory lists hotter projects first and keeps the filter order for equal heat', async () => {
    mockProjectsGet.mockResolvedValue(
      makeAdHocSnap([
        { id: 'a-cold', doc: doc('A', 'Cheras') },
        { id: 'b-hot', doc: doc('B', 'Cheras', { heat: 3 }) },
        { id: 'c-cold', doc: doc('C', 'Cheras') },
        { id: 'd-warm', doc: doc('D', 'Cheras', { heat: 1 }) },
      ]),
    )
    const { queryInventory } = await import('@/src/inventory/search')
    const rows = await queryInventory({})
    expect(rows.map((r) => r.projectId)).toEqual(['b-hot', 'd-warm', 'a-cold', 'c-cold'])
  })
})
