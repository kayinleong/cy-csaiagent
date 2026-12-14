/**
 * scripts/sync-inventory-112.plan.ts — the pure planner behind scripts/sync-inventory-112.ts
 * (quick-kayinleong-112): sync the `projects` inventory with the Skool classroom and the
 * client's project info sheet.
 *
 * Inputs, all passed in (no Firestore, no network, no file reads, so it is unit-testable):
 *   - the live project docs (minus the embedding) and the live collateral URLs per project;
 *   - the Skool scrape: every project under a "Project List: …" section, with its 🔥 count
 *     (`heat`), section, write-up text and links. The "Archive Project" section is not
 *     scraped; its titles arrive as `config.archivedInSkool`;
 *   - the sheet's inventory names (every sheet project, mapped to its inventory name);
 *   - the reviewed decisions in `.planning/quick/quick-kayinleong-112/sync-config.json`:
 *     Skool name aliases, the records to create, the hidden records to re-activate, the
 *     records to retire and the hidden ones that stay hidden;
 *   - the sheet-built records for new sheet projects (`planNewProject`, built by the runner).
 *
 * What it plans:
 *   create      a source project no live doc has. Pinned docId; the runner writes it with
 *               create(), which refuses an existing id.
 *   update      a live project Skool lists: heat / skoolId / skoolSection, and the Skool
 *               write-up when it changed (description is embedded, so it re-embeds).
 *   reactivate  a hidden placeholder Skool lists: status 'active' plus reviewed fields.
 *   retire      a live project in neither source: status 'hidden' (the existing reversible
 *               soft delete; the admin UI can undo it). Already hidden = no-op.
 *   collateral  Skool Drive links not yet attached to the project.
 *
 * Rules it enforces (the quick-096/098/101 lessons):
 *   - every live doc and every source project must land in exactly one decision; anything
 *     unexplained is a PROBLEM and the runner refuses to apply;
 *   - matching is exact `projectNameKey` equality plus the reviewed alias table: no fuzzy match;
 *   - a project's `name` is never changed (KB docs link to projects by name);
 *   - a field the sheet owns (`clientWorkbookFields`) is never written from Skool;
 *   - heat is written as an integer.
 */

import { createHash } from 'node:crypto'

export const ACTOR = 'inventory-sync-112'

/** Fields whose change re-embeds a project (mirrors EMBEDDING_RELEVANT_FIELDS in src/inventory/crud.ts). */
export const EMBEDDING_FIELDS = ['name', 'description', 'locationText', 'tenure', 'bedrooms', 'priceValue'] as const

/** Every create must carry these (the ProjectDoc required fields the runner does not add). */
const REQUIRED_CREATE_FIELDS = [
  'name', 'status', 'tenure', 'locationText', 'bedrooms', 'priceValue', 'priceBand',
  'vpStatus', 'vpDate', 'bumiQuota', 'foreignEligible', 'description', 'tenantId',
] as const

export interface LiveProject {
  id: string
  name: string
  status: string
  description?: string
  clientWorkbookFields?: unknown
  [field: string]: unknown
}

export interface SkoolProject {
  id: string
  titleClean: string
  heat: number
  section: string
  bodyText: string
  links: { text: string; href: string }[]
}

export interface CreateSpec {
  docId: string
  name: string
  /** sheet: from the sheet only; sheet+skool: sheet record + the Skool write-up; skool: Skool only. */
  source: 'sheet' | 'sheet+skool' | 'skool'
  skoolTitle?: string
  /** Hand-extracted fields (skool) or overrides (sheet+skool); verbatim evidence alongside. */
  fields?: Record<string, unknown>
  evidence?: Record<string, string>
}

export interface ReactivateSpec {
  docId: string
  name: string
  skoolTitle: string
  fields: Record<string, unknown>
  evidence?: Record<string, string>
}

export interface SyncConfig {
  claim: string
  /** Skool titleClean -> live project name, for the reviewed name variants. */
  skoolAliases: Record<string, string>
  creates: CreateSpec[]
  reactivate: ReactivateSpec[]
  retire: { docId: string; name: string; reason: string }[]
  keepHidden: { docId: string; name: string; reason: string }[]
  archivedInSkool: string[]
}

export interface FieldChange {
  field: string
  /** `undefined` = the field is absent. */
  before: unknown
  after: unknown
}

export interface PatchAction {
  kind: 'update' | 'reactivate' | 'retire'
  docId: string
  name: string
  changes: FieldChange[]
  reembed: boolean
  why: string
}

export interface CreateAction {
  kind: 'create'
  docId: string
  name: string
  source: CreateSpec['source']
  record: Record<string, unknown>
}

export interface CollateralItem {
  type: string
  lang: 'en'
  externalUrl: string
}

export interface CollateralAction {
  projectId: string
  name: string
  items: CollateralItem[]
}

export interface SyncPlan {
  creates: CreateAction[]
  patches: PatchAction[]
  collateral: CollateralAction[]
  /** Human-readable no-ops (already hidden, already in sync). */
  notes: string[]
  /** Anything unexplained. A plan with problems must not be applied. */
  problems: string[]
  /** Per live doc: which source lists it (for the report). */
  coverage: { docId: string; name: string; skool: boolean; sheet: boolean; heat: number | null; decision: string }[]
}

export interface PlanInput {
  live: LiveProject[]
  liveCollateralUrls: Map<string, Set<string>>
  skool: SkoolProject[]
  sheetInventoryNames: string[]
  config: SyncConfig
  /** planNewProject records for the sheet / sheet+skool creates, by docId. */
  sheetRecords: Record<string, Record<string, unknown>>
  priceBandFor: (priceValue: number) => string
  tenantId: string
}

/** Same key as `projectNameKey` in src/inventory/search.ts (kept local: that module loads the Admin SDK). */
export function nameKey(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, '')
}

/** Whitespace-insensitive text comparison for write-ups. */
export function sameText(a: unknown, b: unknown): boolean {
  const n = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim()
  return n(a) === n(b)
}

/** Collateral type from a Skool link label (scripts/scrape-skool/to-inventory.ts `collateralType`). */
export function collateralType(text: string): string {
  const t = (text || '').toLowerCase()
  if (/project info|info|developer|internal/.test(t)) return 'project-info'
  if (/fb ads|ads/.test(t)) return 'fb-ads'
  if (/reel/.test(t)) return 'reels'
  if (/drone|fpv/.test(t)) return 'drone-footage'
  if (/showroom|walkthrough|video/.test(t)) return 'showroom-video'
  if (/demand gen/.test(t)) return 'demand-gen'
  if (/teaser/.test(t)) return 'teaser'
  if (/docs\.google/.test(t)) return 'google-doc'
  return 'drive'
}

/** The Skool project's Drive / Google Docs links as collateral, one per URL. */
export function skoolCollateral(p: SkoolProject): CollateralItem[] {
  const seen = new Set<string>()
  const out: CollateralItem[] = []
  for (const l of p.links) {
    if (!/^https:\/\/(drive|docs)\.google\.com\//.test(l.href) || seen.has(l.href)) continue
    seen.add(l.href)
    out.push({ type: collateralType(l.text || l.href), lang: 'en', externalUrl: l.href })
  }
  return out
}

function workbookOwned(doc: Record<string, unknown>): Set<string> {
  const f = doc.clientWorkbookFields
  return new Set(Array.isArray(f) ? f.filter((x): x is string => typeof x === 'string') : [])
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b)
}

function pushChange(changes: FieldChange[], doc: Record<string, unknown>, field: string, after: unknown) {
  const before = doc[field]
  if (field === 'description' ? !sameText(before, after) : !same(before, after)) changes.push({ field, before, after })
}

export function planSync(input: PlanInput): SyncPlan {
  const { live, skool, config } = input
  const problems: string[] = []
  const notes: string[] = []
  const creates: CreateAction[] = []
  const patches: PatchAction[] = []
  const collateral: CollateralAction[] = []

  // ── live index ──
  const liveByKey = new Map<string, LiveProject>()
  for (const d of live) {
    const k = nameKey(d.name)
    if (liveByKey.has(k)) problems.push(`two live projects share the name key "${k}": ${liveByKey.get(k)!.id}, ${d.id}`)
    liveByKey.set(k, d)
  }
  const liveById = new Map(live.map((d) => [d.id, d]))
  const createBySkool = new Map(config.creates.filter((c) => c.skoolTitle).map((c) => [c.skoolTitle!, c]))
  const createByKey = new Map(config.creates.map((c) => [nameKey(c.name), c]))
  const reactivateById = new Map(config.reactivate.map((r) => [r.docId, r]))
  const retireById = new Map(config.retire.map((r) => [r.docId, r]))
  const keepHiddenById = new Map(config.keepHidden.map((r) => [r.docId, r]))

  // ── Skool -> live / create ──
  const skoolByDoc = new Map<string, SkoolProject>()
  const skoolSeen = new Set<string>()
  for (const s of skool) {
    if (skoolSeen.has(s.id)) problems.push(`Skool project listed twice: ${s.titleClean}`)
    skoolSeen.add(s.id)
    if (!Number.isInteger(s.heat) || s.heat < 0) problems.push(`Skool project ${s.titleClean}: heat ${s.heat} is not a count`)
    const target = config.skoolAliases[s.titleClean] ?? s.titleClean
    const doc = liveByKey.get(nameKey(target))
    if (doc) {
      if (skoolByDoc.has(doc.id)) problems.push(`two Skool projects match ${doc.name}`)
      skoolByDoc.set(doc.id, s)
    } else if (!createBySkool.has(s.titleClean)) {
      problems.push(`Skool project "${s.titleClean}" matches no live project and no planned create`)
    }
  }
  for (const a of Object.values(config.skoolAliases)) {
    if (!liveByKey.has(nameKey(a))) problems.push(`alias target "${a}" is not a live project name`)
  }

  // ── sheet -> live / create ──
  const sheetDocs = new Set<string>()
  for (const n of input.sheetInventoryNames) {
    const doc = liveByKey.get(nameKey(n))
    if (doc) sheetDocs.add(doc.id)
    else if (!createByKey.has(nameKey(n))) problems.push(`sheet project "${n}" matches no live project and no planned create`)
  }

  // ── archive ──
  for (const a of config.archivedInSkool) {
    const doc = liveByKey.get(nameKey(a))
    if (doc && !(retireById.has(doc.id) || (doc.status === 'hidden' && keepHiddenById.has(doc.id)))) {
      problems.push(`"${a}" is archived in Skool but live project ${doc.id} is not planned for retirement`)
    }
    if (createByKey.has(nameKey(a))) problems.push(`"${a}" is archived in Skool but planned as a create`)
  }

  // ── creates ──
  for (const c of config.creates) {
    // Idempotent re-run: the pinned doc already exists under this name, so it was created by an
    // earlier apply. It is a live project now and goes through the update path below.
    if (liveById.get(c.docId)?.name === c.name) {
      notes.push(`${c.name} (${c.docId}): already created`)
      continue
    }
    if (liveById.has(c.docId)) problems.push(`create ${c.name}: document ${c.docId} already exists`)
    if (liveByKey.has(nameKey(c.name))) problems.push(`create ${c.name}: a live project already has this name`)
    const s = c.skoolTitle ? skool.find((p) => p.titleClean === c.skoolTitle) : undefined
    if (c.source !== 'sheet' && !s) {
      problems.push(`create ${c.name}: Skool project "${c.skoolTitle}" is not in the scrape`)
      continue
    }
    let record: Record<string, unknown>
    if (c.source === 'skool') {
      const fields = c.fields ?? {}
      record = {
        tenantId: input.tenantId,
        name: c.name,
        status: 'active',
        ...fields,
        description: s!.bodyText,
        priceBand: input.priceBandFor(typeof fields.priceValue === 'number' ? fields.priceValue : 0),
      }
    } else {
      const base = input.sheetRecords[c.docId]
      if (!base) {
        problems.push(`create ${c.name}: no sheet record was built for ${c.docId}`)
        continue
      }
      if (base.name !== c.name) problems.push(`create ${c.name}: the sheet record is named "${String(base.name)}"`)
      record = { ...base }
      const owned = workbookOwned(base)
      for (const [k, v] of Object.entries(c.fields ?? {})) {
        if (owned.has(k)) problems.push(`create ${c.name}: "${k}" is a sheet field and cannot be overridden`)
        else record[k] = v
      }
      if (c.source === 'sheet+skool') record.description = s!.bodyText
    }
    if (s) {
      record.heat = s.heat
      record.skoolId = s.id
      record.skoolSection = s.section
    }
    for (const f of REQUIRED_CREATE_FIELDS) {
      if (!(f in record)) problems.push(`create ${c.name}: missing required field ${f}`)
    }
    if (record.status !== 'active') problems.push(`create ${c.name}: status must be active`)
    if ('embedding' in record) problems.push(`create ${c.name}: the record must not carry an embedding`)
    creates.push({ kind: 'create', docId: c.docId, name: c.name, source: c.source, record })
    if (s) {
      const items = skoolCollateral(s)
      if (items.length) collateral.push({ projectId: c.docId, name: c.name, items })
    }
  }

  // ── every live doc gets exactly one decision ──
  const coverage: SyncPlan['coverage'] = []
  for (const d of live) {
    const s = skoolByDoc.get(d.id)
    const inSheet = sheetDocs.has(d.id)
    const inSource = Boolean(s) || inSheet
    let decision = ''

    if (retireById.has(d.id) && inSource) problems.push(`${d.name} is planned for retirement but a source lists it`)
    if (keepHiddenById.has(d.id) && inSource) problems.push(`${d.name} is kept hidden but a source lists it`)
    if (reactivateById.has(d.id) && !s) problems.push(`${d.name} is planned for re-activation but Skool does not list it`)

    if (!inSource) {
      if (retireById.has(d.id)) {
        if (d.status === 'hidden') {
          notes.push(`${d.name} (${d.id}): in neither source and already hidden; stays hidden`)
          decision = 'retire (already hidden)'
        } else {
          patches.push({
            kind: 'retire', docId: d.id, name: d.name, reembed: false,
            changes: [{ field: 'status', before: d.status, after: 'hidden' }],
            why: retireById.get(d.id)!.reason,
          })
          decision = 'retire'
        }
      } else if (keepHiddenById.has(d.id)) {
        if (d.status !== 'hidden') problems.push(`${d.name} is listed to stay hidden but is ${d.status}`)
        notes.push(`${d.name} (${d.id}): stays hidden — ${keepHiddenById.get(d.id)!.reason}`)
        decision = 'keep hidden'
      } else {
        problems.push(`${d.name} (${d.id}) is in neither Skool nor the sheet and has no decision`)
        decision = 'UNDECIDED'
      }
      coverage.push({ docId: d.id, name: d.name, skool: false, sheet: false, heat: null, decision })
      continue
    }

    if (d.status !== 'active' && !reactivateById.has(d.id)) {
      problems.push(`${d.name} (${d.id}) is ${d.status} but a source lists it; re-activate it or explain`)
    }

    const changes: FieldChange[] = []
    const owned = workbookOwned(d)
    const why: string[] = []
    if (s) {
      pushChange(changes, d, 'heat', s.heat)
      pushChange(changes, d, 'skoolId', s.id)
      pushChange(changes, d, 'skoolSection', s.section)
      if (owned.has('description')) {
        notes.push(`${d.name}: description is a sheet field; the Skool write-up was not applied`)
      } else if (!sameText(d.description, s.bodyText)) {
        changes.push({ field: 'description', before: d.description, after: s.bodyText })
        why.push('Skool write-up changed')
      }
      const items = skoolCollateral(s).filter((i) => !(input.liveCollateralUrls.get(d.id)?.has(i.externalUrl)))
      if (items.length) collateral.push({ projectId: d.id, name: d.name, items })
    }
    let kind: PatchAction['kind'] = 'update'
    const r = reactivateById.get(d.id)
    if (r) {
      if (s && s.titleClean !== r.skoolTitle) {
        problems.push(`re-activate ${d.name}: Skool lists it as "${s.titleClean}", not "${r.skoolTitle}"`)
      }
      kind = 'reactivate'
      pushChange(changes, d, 'status', 'active')
      for (const [k, v] of Object.entries(r.fields)) {
        if (k === 'name' || k === 'status' || k === 'description') problems.push(`re-activate ${d.name}: "${k}" cannot be set here`)
        else if (owned.has(k)) notes.push(`${d.name}: ${k} is a sheet field; left as the sheet set it`)
        else pushChange(changes, d, k, v)
      }
      if (typeof r.fields.priceValue === 'number') pushChange(changes, d, 'priceBand', input.priceBandFor(r.fields.priceValue))
      why.push('hidden WhatsApp placeholder that Skool lists as a live project')
      if (!changes.some((c) => c.field === 'locationText') && !String(d.locationText ?? '').trim()) {
        problems.push(`re-activate ${d.name}: it would go live with no locationText`)
      }
    }
    if (s && changes.some((c) => c.field === 'heat')) why.push(`Skool ${'🔥'.repeat(s.heat) || 'no 🔥'}`)
    if (changes.length) {
      patches.push({
        kind, docId: d.id, name: d.name, changes,
        reembed: changes.some((c) => (EMBEDDING_FIELDS as readonly string[]).includes(c.field)),
        why: why.join('; ') || 'Skool sync fields',
      })
    }
    decision = r ? 'reactivate' : changes.length ? 'update' : 'no change'
    coverage.push({ docId: d.id, name: d.name, skool: Boolean(s), sheet: inSheet, heat: s ? s.heat : null, decision })
  }

  for (const id of [...retireById.keys(), ...keepHiddenById.keys(), ...reactivateById.keys()]) {
    if (!liveById.has(id)) problems.push(`decision for ${id}: no such live project`)
  }

  return { creates, patches, collateral, notes, problems, coverage }
}

function digest(v: unknown): string {
  return createHash('sha256').update(String(v ?? '')).digest('hex').slice(0, 16)
}

/** Canonical JSON of a value with object keys sorted (Dates as ISO strings). */
function canonical(v: unknown): unknown {
  if (v instanceof Date) return v.toISOString()
  if (Array.isArray(v)) return v.map(canonical)
  if (v && typeof v === 'object') {
    const o: Record<string, unknown> = {}
    for (const k of Object.keys(v as Record<string, unknown>).sort()) o[k] = canonical((v as Record<string, unknown>)[k])
    return o
  }
  return v === undefined ? '__absent__' : v
}

/** Write-up text is fingerprinted by hash, so the fingerprint input carries no prose. */
export function fingerprintPlan(plan: Pick<SyncPlan, 'creates' | 'patches' | 'collateral'>): string {
  const body = {
    creates: plan.creates.map((c) => ({ ...c, record: { ...c.record, description: digest(c.record.description) } })),
    patches: plan.patches.map((p) => ({
      ...p,
      changes: p.changes.map((c) =>
        c.field === 'description' ? { field: c.field, before: digest(c.before), after: digest(c.after) } : c,
      ),
    })),
    collateral: plan.collateral,
  }
  return createHash('sha256').update(JSON.stringify(canonical(body))).digest('hex')
}

export interface BackupFile {
  kind: 'sync-112'
  fingerprint: string
  takenAt: string
  /** Full docs (minus embedding) of every project this run patches, as read before the write. */
  docs: Record<string, Record<string, unknown>>
  patches: PatchAction[]
  creates: string[]
}

/**
 * The inverse of an applied sync, from its backup: each patched field goes back to its
 * `before` (absent -> delete) when it still holds the `after` this run wrote. A field that
 * changed since is skipped and reported. Created projects and collateral are NOT removed
 * here: that is a delete and needs the user's go-ahead (the apply report lists them).
 */
export function planRestore(backup: BackupFile, live: Map<string, Record<string, unknown>>): {
  patches: PatchAction[]
  skipped: string[]
} {
  const patches: PatchAction[] = []
  const skipped: string[] = []
  for (const p of backup.patches) {
    const doc = live.get(p.docId)
    if (!doc) {
      skipped.push(`${p.name}: no longer exists`)
      continue
    }
    const changes: FieldChange[] = []
    for (const c of p.changes) {
      const now = doc[c.field]
      const holds = c.field === 'description' ? sameText(now, c.after) : same(now, c.after)
      if (!holds) skipped.push(`${p.name}.${c.field}: changed since the sync; left alone`)
      else changes.push({ field: c.field, before: now, after: c.before })
    }
    if (changes.length) {
      patches.push({
        kind: p.kind, docId: p.docId, name: p.name, changes,
        reembed: changes.some((c) => (EMBEDDING_FIELDS as readonly string[]).includes(c.field)),
        why: `restore of ${backup.fingerprint.slice(0, 12)}`,
      })
    }
  }
  return { patches, skipped }
}
