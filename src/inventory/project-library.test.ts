/**
 * src/inventory/project-library.test.ts
 *
 * Tests for the admin inventory panel's read-only library (quick-kayinleong-116): link
 * de-duplication and grouping, project <-> KB document matching, the admin gate, and the
 * Firestore projection. Firestore is mocked; nothing here touches live data.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

// ─── Hoisted mocks ─────────────────────────────────────────────────────────────

const h = vi.hoisted(() => {
  const mk = (docs: Array<{ id: string; data: Record<string, unknown> }>) => ({
    docs: docs.map((d) => ({ id: d.id, data: () => d.data })),
  })
  const state = {
    project: { exists: true, data: { name: 'Sky Residences' } } as { exists: boolean; data: Record<string, unknown> },
    collateral: [] as Array<{ id: string; data: Record<string, unknown> }>,
    kbByCategory: [] as Array<{ id: string; data: Record<string, unknown> }>,
    kbByPrefix: [] as Array<{ id: string; data: Record<string, unknown> }>,
    kbByWhatsApp: [] as Array<{ id: string; data: Record<string, unknown> }>,
  }
  const collateralSelect = vi.fn()
  const kbSelect = vi.fn()
  const collateralWhere = vi.fn()
  return { mk, state, collateralSelect, kbSelect, collateralWhere }
})

vi.mock('@/src/firebase/collections', () => ({
  projectsRef: () => ({
    doc: () => ({
      get: async () => ({ exists: h.state.project.exists, data: () => h.state.project.data }),
    }),
  }),
  collateralRef: () => ({
    where: (...args: unknown[]) => {
      h.collateralWhere(...args)
      return {
        select: (...fields: unknown[]) => {
          h.collateralSelect(...fields)
          return { get: async () => h.mk(h.state.collateral) }
        },
      }
    },
  }),
  kbDocsRef: () => ({
    where: (field: string, op: string) => {
      const which =
        field === 'category' ? 'kbByCategory' : op === '==' ? 'kbByWhatsApp' : 'kbByPrefix'
      const chain: { where: () => typeof chain; select: (...f: unknown[]) => { get: () => Promise<unknown> } } = {
        where: () => chain,
        select: (...fields: unknown[]) => {
          h.kbSelect(...fields)
          return { get: async () => h.mk(h.state[which]) }
        },
      }
      return chain
    },
  }),
}))

vi.mock('@/src/inventory/crud', () => ({
  assertAdmin: (user: { role: string }) => {
    if (user.role !== 'admin') throw new Error('Forbidden: admin role required for inventory CRUD operations')
  },
}))

import {
  groupCollateral,
  kbDocBelongsToProject,
  readProjectLibrary,
  selectProjectKbDocs,
  webUrl,
} from './project-library'

const admin = { uid: 'u1', role: 'admin' } as never
const agent = { uid: 'u2', role: 'agent' } as never

beforeEach(() => {
  h.state.project = { exists: true, data: { name: 'Sky Residences' } }
  h.state.collateral = []
  h.state.kbByCategory = []
  h.state.kbByPrefix = []
  h.state.kbByWhatsApp = []
  h.collateralSelect.mockClear()
  h.kbSelect.mockClear()
  h.collateralWhere.mockClear()
})

describe('webUrl', () => {
  it('accepts http and https links only', () => {
    expect(webUrl('https://example.com/a.pdf')).toBe('https://example.com/a.pdf')
    expect(webUrl('  http://example.com ')).toBe('http://example.com')
    expect(webUrl('javascript:alert(1)')).toBeNull()
    expect(webUrl('data:text/html,x')).toBeNull()
    expect(webUrl('collateral/p/poster.pdf')).toBeNull()
    expect(webUrl(undefined)).toBeNull()
    expect(webUrl('')).toBeNull()
  })
})

describe('groupCollateral', () => {
  it('de-duplicates by link, counts distinct links and groups by type', () => {
    const { groups, count } = groupCollateral([
      { id: '1', type: 'poster', lang: 'en', externalUrl: 'https://x.test/a.pdf', storagePath: 'c/a.pdf' },
      { id: '2', type: 'poster', lang: 'en', externalUrl: 'https://x.test/a.pdf', storagePath: 'c/a.pdf' },
      { id: '3', type: 'video', lang: 'en', externalUrl: 'https://x.test/v.mp4' },
      { id: '4', type: 'poster', lang: 'ms', externalUrl: 'https://x.test/b.pdf' },
    ])
    expect(count).toBe(3)
    expect(groups.map((g) => [g.type, g.items.length])).toEqual([
      ['poster', 2],
      ['video', 1],
    ])
    // The first doc carrying a link is the one kept.
    expect(groups[0].items.find((i) => i.url === 'https://x.test/a.pdf')?.id).toBe('1')
  })

  it('keeps a storage-path-only item as not-a-link and drops an item with no link at all', () => {
    const { groups, count } = groupCollateral([
      { id: '1', type: 'poster', lang: 'en', storagePath: 'collateral/p/poster.pdf' },
      { id: '2', type: 'poster', lang: 'en' },
      { id: '3', type: 'poster', lang: 'en', externalUrl: '   ', storagePath: '' },
    ])
    expect(count).toBe(1)
    expect(groups[0].items[0]).toMatchObject({ url: null, storagePath: 'collateral/p/poster.pdf' })
  })

  it('never turns a non-http externalUrl into a link', () => {
    const { groups } = groupCollateral([
      { id: '1', type: 'poster', lang: 'en', externalUrl: 'javascript:alert(1)', storagePath: 'c/p.pdf' },
    ])
    expect(groups[0].items[0].url).toBeNull()
  })

  it('files a doc with no type under "other"', () => {
    const { groups } = groupCollateral([{ id: '1', lang: 'en', externalUrl: 'https://x.test/a' }])
    expect(groups[0].type).toBe('other')
  })

  it('returns nothing for no rows', () => {
    expect(groupCollateral([])).toEqual({ groups: [], count: 0 })
  })
})

describe('kbDocBelongsToProject', () => {
  it('matches the category, ignoring case and punctuation', () => {
    expect(kbDocBelongsToProject({ category: 'sky  residences' }, 'Sky Residences')).toBe(true)
    expect(kbDocBelongsToProject({ category: 'Sky-Residences' }, 'Sky Residences')).toBe(true)
  })
  it('matches the title subject, with or without the WhatsApp prefix', () => {
    expect(kbDocBelongsToProject({ title: 'Sky Residences — brochure.pdf' }, 'Sky Residences')).toBe(true)
    expect(kbDocBelongsToProject({ title: 'WhatsApp — Sky Residences' }, 'Sky Residences')).toBe(true)
  })
  it('does not match a near-miss name', () => {
    expect(kbDocBelongsToProject({ title: 'Sky Residences 2 — brochure.pdf' }, 'Sky Residences')).toBe(false)
    expect(kbDocBelongsToProject({ category: 'Sky' }, 'Sky Residences')).toBe(false)
    expect(kbDocBelongsToProject({ title: 'Sky Residences — x' }, '')).toBe(false)
  })
})

describe('selectProjectKbDocs', () => {
  it('drops superseded versions and other projects, de-duplicates, and puts published first', () => {
    const docs = selectProjectKbDocs(
      [
        { id: 'b', title: 'Sky Residences — B sheet', lang: 'en', status: 'published', version: 2 },
        { id: 'a', title: 'Sky Residences — A sheet', lang: 'ms', status: 'unpublished', version: 1 },
        { id: 'old', title: 'Sky Residences — B sheet', lang: 'en', status: 'superseded', version: 1 },
        { id: 'other', title: 'Moon Tower — sheet', lang: 'en', status: 'published', version: 1 },
        { id: 'b', title: 'Sky Residences — B sheet', lang: 'en', status: 'published', version: 2 },
        { id: 'legacy', title: 'Sky Residences — legacy', lang: 'zh', version: 1 },
      ],
      'Sky Residences',
    )
    expect(docs.map((d) => d.id)).toEqual(['b', 'a', 'legacy'])
    expect(docs[0]).toEqual({ id: 'b', title: 'Sky Residences — B sheet', lang: 'en', status: 'published', version: 2 })
    // A missing status reads as a draft.
    expect(docs[2].status).toBe('unpublished')
  })
})

describe('readProjectLibrary', () => {
  it('rejects a non-admin before reading anything', async () => {
    await expect(readProjectLibrary(agent, 'p1')).rejects.toThrow(/Forbidden/)
    expect(h.collateralWhere).not.toHaveBeenCalled()
  })

  it('rejects an unknown project', async () => {
    h.state.project = { exists: false, data: {} }
    await expect(readProjectLibrary(admin, 'nope')).rejects.toThrow('Project not found')
  })

  it('reads this project\'s collateral and KB docs with a narrow projection', async () => {
    h.state.collateral = [
      { id: 'c1', data: { type: 'poster', lang: 'en', externalUrl: 'https://x.test/a.pdf', storagePath: 'c/a.pdf' } },
      { id: 'c2', data: { type: 'poster', lang: 'en', externalUrl: 'https://x.test/a.pdf', storagePath: 'c/a.pdf' } },
    ]
    h.state.kbByCategory = [
      { id: 'k1', data: { title: 'Sky Residences — brochure', lang: 'en', status: 'published', version: 1, category: 'Sky Residences' } },
    ]
    // Same doc found by the title prefix too: it must appear once.
    h.state.kbByPrefix = [
      { id: 'k1', data: { title: 'Sky Residences — brochure', lang: 'en', status: 'published', version: 1, category: 'Sky Residences' } },
      { id: 'k2', data: { title: 'Sky Residences — old', lang: 'en', status: 'superseded', version: 1 } },
    ]

    const lib = await readProjectLibrary(admin, 'p1')

    expect(h.collateralWhere).toHaveBeenCalledWith('projectId', '==', 'p1')
    expect(h.collateralSelect).toHaveBeenCalledWith('type', 'lang', 'externalUrl', 'storagePath')
    expect(h.kbSelect).toHaveBeenCalledWith('title', 'lang', 'status', 'version', 'category')
    expect(lib.collateralCount).toBe(1)
    expect(lib.collateral).toHaveLength(1)
    expect(lib.kbDocs.map((d) => d.id)).toEqual(['k1'])
    // Nothing but the projected fields: no embedding / chunk text on the way out.
    expect(Object.keys(lib.kbDocs[0]).sort()).toEqual(['id', 'lang', 'status', 'title', 'version'])
  })
})
