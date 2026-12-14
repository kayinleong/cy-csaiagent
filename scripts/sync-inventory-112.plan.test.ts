import { describe, expect, it } from 'vitest'
import {
  collateralType,
  fingerprintPlan,
  nameKey,
  planRestore,
  planSync,
  type BackupFile,
  type LiveProject,
  type PlanInput,
  type SkoolProject,
  type SyncConfig,
} from './sync-inventory-112.plan'

const band = (v: number) => (v <= 0 ? 'price_unknown' : v > 1_200_000 ? 'above_1.2m' : '800k_1.2m')

function live(id: string, name: string, extra: Partial<LiveProject> = {}): LiveProject {
  return { id, name, status: 'active', description: `${name} write-up`, locationText: 'KL', tenure: 'Freehold', ...extra }
}
function sk(id: string, title: string, heat: number, extra: Partial<SkoolProject> = {}): SkoolProject {
  return { id, titleClean: title, heat, section: 'Project List: Centre of KL', bodyText: `${title} write-up`, links: [], ...extra }
}
function config(extra: Partial<SyncConfig> = {}): SyncConfig {
  return { claim: 'quick-kayinleong-112', skoolAliases: {}, creates: [], reactivate: [], retire: [], keepHidden: [], archivedInSkool: [], ...extra }
}
function input(extra: Partial<PlanInput>): PlanInput {
  return {
    live: [],
    liveCollateralUrls: new Map(),
    skool: [],
    sheetInventoryNames: [],
    config: config(),
    sheetRecords: {},
    priceBandFor: band,
    tenantId: 'd2',
    ...extra,
  }
}

describe('quick-kayinleong-112 sync planner', () => {
  it('writes heat, skoolId and section for a Skool project, and never touches name', () => {
    const plan = planSync(input({ live: [live('a', 'Alpha')], skool: [sk('s1', 'Alpha', 3)] }))
    expect(plan.problems).toEqual([])
    expect(plan.patches).toHaveLength(1)
    const fields = plan.patches[0].changes.map((c) => c.field)
    expect(fields).toEqual(['heat', 'skoolId', 'skoolSection'])
    expect(plan.patches[0].changes[0].after).toBe(3)
    expect(plan.patches[0].reembed).toBe(false)
    expect(fields).not.toContain('name')
  })

  it('an unchanged project plans nothing', () => {
    const plan = planSync(
      input({ live: [live('a', 'Alpha', { heat: 2, skoolId: 's1', skoolSection: 'Project List: Centre of KL' })], skool: [sk('s1', 'Alpha', 2)] }),
    )
    expect(plan.patches).toEqual([])
    expect(plan.coverage[0].decision).toBe('no change')
  })

  it('a changed Skool write-up replaces the description and re-embeds; whitespace alone does not', () => {
    const changed = planSync(input({ live: [live('a', 'Alpha')], skool: [sk('s1', 'Alpha', 1, { bodyText: 'new PIC' })] }))
    const d = changed.patches[0].changes.find((c) => c.field === 'description')
    expect(d?.after).toBe('new PIC')
    expect(changed.patches[0].reembed).toBe(true)
    const spaced = planSync(input({ live: [live('a', 'Alpha')], skool: [sk('s1', 'Alpha', 1, { bodyText: '  Alpha\n write-up ' })] }))
    expect(spaced.patches[0].changes.map((c) => c.field)).not.toContain('description')
  })

  it('never writes a sheet-owned description from Skool', () => {
    const plan = planSync(
      input({ live: [live('a', 'Alpha', { clientWorkbookFields: ['description'] })], skool: [sk('s1', 'Alpha', 1, { bodyText: 'other' })] }),
    )
    expect(plan.patches[0].changes.map((c) => c.field)).not.toContain('description')
    expect(plan.notes.join(' ')).toMatch(/sheet field/)
  })

  it('matches a reviewed alias, and only exact name keys otherwise (no fuzzy match)', () => {
    const aliased = planSync(
      input({
        live: [live('a', 'Pavilion Damansara Heights: Royal Suites(RC)')],
        skool: [sk('s1', 'PDH: Royal Suites(RC)', 3)],
        config: config({ skoolAliases: { 'PDH: Royal Suites(RC)': 'Pavilion Damansara Heights: Royal Suites(RC)' } }),
      }),
    )
    expect(aliased.problems).toEqual([])
    const fuzzy = planSync(input({ live: [live('a', 'Sierra Hijau (Landed)')], skool: [sk('s1', 'IJM Sierra Hijauan', 1)] }))
    expect(fuzzy.problems.join('\n')).toMatch(/IJM Sierra Hijauan" matches no live project/)
    expect(nameKey('Southpoint Residences (IGB )')).toBe(nameKey('Southpoint Residences (IGB)'))
  })

  it('every live project needs a decision: one in neither source is a problem until retired', () => {
    const undecided = planSync(input({ live: [live('a', 'Alpha')] }))
    expect(undecided.problems.join('\n')).toMatch(/neither Skool nor the sheet and has no decision/)
    const retired = planSync(input({ live: [live('a', 'Alpha')], config: config({ retire: [{ docId: 'a', name: 'Alpha', reason: 'test' }] }) }))
    expect(retired.problems).toEqual([])
    expect(retired.patches[0]).toMatchObject({ kind: 'retire', reembed: false, changes: [{ field: 'status', before: 'active', after: 'hidden' }] })
  })

  it('retiring an already hidden project is a no-op note', () => {
    const plan = planSync(
      input({ live: [live('a', 'Alpha', { status: 'hidden' })], config: config({ retire: [{ docId: 'a', name: 'Alpha', reason: 'x' }] }) }),
    )
    expect(plan.patches).toEqual([])
    expect(plan.notes[0]).toMatch(/already hidden/)
  })

  it('refuses to retire a project a source lists, and flags a listed hidden project with no decision', () => {
    const a = planSync(
      input({ live: [live('a', 'Alpha')], skool: [sk('s1', 'Alpha', 1)], config: config({ retire: [{ docId: 'a', name: 'Alpha', reason: 'x' }] }) }),
    )
    expect(a.problems.join('\n')).toMatch(/planned for retirement but a source lists it/)
    const b = planSync(input({ live: [live('a', 'Alpha', { status: 'hidden' })], skool: [sk('s1', 'Alpha', 1)] }))
    expect(b.problems.join('\n')).toMatch(/is hidden but a source lists it/)
  })

  it('a project archived in Skool must be retired', () => {
    const plan = planSync(input({ live: [live('a', 'Alfa Bangsar')], sheetInventoryNames: ['Alfa Bangsar'], config: config({ archivedInSkool: ['Alfa Bangsar'] }) }))
    expect(plan.problems.join('\n')).toMatch(/archived in Skool but live project a is not planned for retirement/)
  })

  it('re-activates a hidden placeholder only with a location', () => {
    const base = { live: [live('p', 'Papyrus', { status: 'hidden', locationText: '' })], skool: [sk('s1', 'Papyrus', 1)] }
    const noLoc = planSync(input({ ...base, config: config({ reactivate: [{ docId: 'p', name: 'Papyrus', skoolTitle: 'Papyrus', fields: { tenure: 'Freehold' } }] }) }))
    expect(noLoc.problems.join('\n')).toMatch(/no locationText/)
    const ok = planSync(
      input({ ...base, config: config({ reactivate: [{ docId: 'p', name: 'Papyrus', skoolTitle: 'Papyrus', fields: { locationText: 'Dutamas', bedrooms: 4 } }] }) }),
    )
    expect(ok.problems).toEqual([])
    const p = ok.patches[0]
    expect(p.kind).toBe('reactivate')
    expect(p.changes.find((c) => c.field === 'status')?.after).toBe('active')
    expect(p.reembed).toBe(true)
  })

  it('creates: a Skool-only record carries the write-up, heat and a price band; a duplicate name or id is refused', () => {
    const cfg = config({
      creates: [{
        docId: 'new1', name: 'Serene', source: 'skool', skoolTitle: 'Serene',
        fields: { tenure: 'Leasehold', locationText: 'PJ', bedrooms: 4, priceValue: 0, vpStatus: false, vpDate: null, bumiQuota: false, foreignEligible: false },
      }],
    })
    const plan = planSync(input({ skool: [sk('s9', 'Serene', 2, { bodyText: 'the write-up' })], sheetInventoryNames: ['Serene'], config: cfg }))
    expect(plan.problems).toEqual([])
    expect(plan.creates[0].record).toMatchObject({ name: 'Serene', status: 'active', description: 'the write-up', heat: 2, skoolId: 's9', priceBand: 'price_unknown', tenantId: 'd2' })
    const dupName = planSync(input({ live: [live('x', 'Serene')], skool: [sk('s9', 'Serene', 2)], config: cfg }))
    expect(dupName.problems.join('\n')).toMatch(/a live project already has this name/)
    const dupId = planSync(input({ live: [live('new1', 'Other')], skool: [sk('s9', 'Serene', 2)], sheetInventoryNames: ['Other'], config: cfg }))
    expect(dupId.problems.join('\n')).toMatch(/already exists/)
  })

  it('a re-run after apply is a no-op: the created doc is matched, not created again', () => {
    const cfg = config({ creates: [{ docId: 'new1', name: 'Serene', source: 'skool', skoolTitle: 'Serene', fields: {} }] })
    const created = live('new1', 'Serene', { description: 'the write-up', heat: 2, skoolId: 's9', skoolSection: 'Project List: Centre of KL' })
    const plan = planSync(input({ live: [created], skool: [sk('s9', 'Serene', 2, { bodyText: 'the write-up' })], sheetInventoryNames: ['Serene'], config: cfg }))
    expect(plan.problems).toEqual([])
    expect(plan.creates).toEqual([])
    expect(plan.patches).toEqual([])
    expect(plan.notes.join(' ')).toMatch(/already created/)
  })

  it('creates: a sheet record keeps its sheet fields; Skool adds the write-up and heat; a missing field is refused', () => {
    const sheetRecord = {
      tenantId: 'd2', name: 'Beverly', status: 'active', tenure: 'Freehold', locationText: 'TRX', bedrooms: 1, priceValue: 1712270,
      priceBand: 'above_1.2m', vpStatus: false, vpDate: null, bumiQuota: false, foreignEligible: false, description: 'sheet lines',
      clientWorkbookFields: ['tenure', 'priceValue'],
    }
    const cfg = config({ creates: [{ docId: 'b1', name: 'Beverly', source: 'sheet+skool', skoolTitle: 'Beverly', fields: { tenure: 'Leasehold' } }] })
    const plan = planSync(input({ skool: [sk('s2', 'Beverly', 3, { bodyText: 'skool text' })], sheetInventoryNames: ['Beverly'], config: cfg, sheetRecords: { b1: sheetRecord } }))
    expect(plan.problems.join('\n')).toMatch(/"tenure" is a sheet field/)
    expect(plan.creates[0].record).toMatchObject({ tenure: 'Freehold', description: 'skool text', heat: 3 })
    const { locationText: _l, ...missing } = sheetRecord
    void _l
    const bad = planSync(input({ sheetInventoryNames: ['Beverly'], config: config({ creates: [{ docId: 'b1', name: 'Beverly', source: 'sheet' }] }), sheetRecords: { b1: missing } }))
    expect(bad.problems.join('\n')).toMatch(/missing required field locationText/)
  })

  it('collateral: only Drive/Docs links, one per URL, minus what the project already has', () => {
    const links = [
      { text: 'Reels', href: 'https://drive.google.com/drive/folders/r1' },
      { text: 'Reels again', href: 'https://drive.google.com/drive/folders/r1' },
      { text: 'Drone Footage', href: 'https://drive.google.com/drive/folders/d1' },
      { text: 'WhatsApp', href: 'https://chat.whatsapp.com/xyz' },
      { text: 'Video', href: 'https://vimeo.com/1' },
    ]
    const plan = planSync(
      input({ live: [live('a', 'Alpha')], skool: [sk('s1', 'Alpha', 1, { links })], liveCollateralUrls: new Map([['a', new Set(['https://drive.google.com/drive/folders/d1'])]]) }),
    )
    expect(plan.collateral).toEqual([{ projectId: 'a', name: 'Alpha', items: [{ type: 'reels', lang: 'en', externalUrl: 'https://drive.google.com/drive/folders/r1' }] }])
    expect(collateralType('Project Info')).toBe('project-info')
    expect(collateralType('Showroom Walkthrough')).toBe('showroom-video')
  })

  it('the fingerprint is stable, carries no prose, and changes with any planned value', () => {
    const mk = (heat: number) => planSync(input({ live: [live('a', 'Alpha')], skool: [sk('s1', 'Alpha', heat, { bodyText: 'secret PIC 012-3456789' })] }))
    expect(fingerprintPlan(mk(2))).toBe(fingerprintPlan(mk(2)))
    expect(fingerprintPlan(mk(2))).not.toBe(fingerprintPlan(mk(3)))
    expect(fingerprintPlan(mk(2))).toMatch(/^[0-9a-f]{64}$/)
  })

  it('restore puts patched fields back, deletes added ones, and skips a field changed since', () => {
    const plan = planSync(input({ live: [live('a', 'Alpha', { description: 'old' })], skool: [sk('s1', 'Alpha', 3, { bodyText: 'new' })] }))
    const backup: BackupFile = { kind: 'sync-112', fingerprint: 'f'.repeat(64), takenAt: '', docs: {}, patches: plan.patches, creates: ['c1'] }
    const after = new Map([['a', { name: 'Alpha', heat: 3, skoolId: 's1', skoolSection: 'Project List: Centre of KL', description: 'edited by an admin' }]])
    const r = planRestore(backup, after)
    const ch = r.patches[0].changes
    expect(ch.find((c) => c.field === 'heat')).toMatchObject({ before: 3, after: undefined })
    expect(ch.map((c) => c.field)).not.toContain('description')
    expect(r.skipped.join('\n')).toMatch(/description: changed since the sync/)
  })
})
