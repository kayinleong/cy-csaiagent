/**
 * scripts/sync-inventory-112.ts — sync the `projects` inventory with the Skool classroom and
 * the client's project info sheet (quick-kayinleong-112). What is planned, and the rules, live
 * in scripts/sync-inventory-112.plan.ts; the reviewed decisions live in
 * .planning/quick/quick-kayinleong-112/sync-config.json.
 *
 * DRY RUN by default: reads the live projects and collateral, plans, writes SYNC-DRYRUN.md to
 * the claim directory (ids, names, field names, before -> after for every non-prose field; a
 * write-up only as its length) and prints the plan fingerprint. Writes nothing to Firestore.
 *
 *   node_modules/.bin/tsx --env-file=.env scripts/sync-inventory-112.ts --skool <scrape>/projects.json
 *   node_modules/.bin/tsx --env-file=.env scripts/sync-inventory-112.ts --skool <scrape>/projects.json \
 *       --apply --expect-plan <fingerprint>
 *   node_modules/.bin/tsx --env-file=.env scripts/sync-inventory-112.ts \
 *       --restore .planning/quick/quick-kayinleong-112/backups/<stamp>.json [--apply --expect-plan <sha>]
 *
 * The Skool scrape (scripts/scrape-skool/scrape.ts output) holds every write-up verbatim,
 * contact details included, so it stays in a scratch directory outside the repo.
 *
 * Apply order: backup (full docs minus the embedding, written and re-read BEFORE the first
 * write, to the gitignored claim backups dir) -> creates -> patches -> collateral. Each write
 * is re-read and checked and gets one audit row (hashes only). A changed embedded field
 * re-embeds the project; the vector is a plain number[] of 1024 (never the Firestore vector
 * wrapper, commit ac7cd28).
 *
 * Undo: `--restore <backup>` puts every patched field back (dry run, then apply with its own
 * fingerprint). Created projects and collateral are listed in SYNC-APPLY.md; removing them
 * is a delete and needs the user's go-ahead.
 *
 * SAFETY ORDER: `assertSafeTarget` runs first; every Firebase-touching module is imported
 * afterwards. Only the PRESENCE of the Gemini key is checked, never its value.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { assertSafeTarget } from '@/src/inventory/client-workbook-safety'
import {
  ACTOR,
  fingerprintPlan,
  planRestore,
  planSync,
  sameText,
  type BackupFile,
  type CollateralAction,
  type CreateAction,
  type FieldChange,
  type LiveProject,
  type PatchAction,
  type SkoolProject,
  type SyncConfig,
} from './sync-inventory-112.plan'

const CLAIM_DIR = '.planning/quick/quick-kayinleong-112'
const KNOWN_FLAGS = ['--apply', '--expect-plan', '--restore', '--skool', '--config', '--mapping', '--new-sheet', '--delay']
const EMBED_DIM = 1024

function flagValue(args: string[], name: string): string | undefined {
  const i = args.indexOf(name)
  if (i < 0) return undefined
  const v = args[i + 1]
  if (v === undefined || v.startsWith('--')) throw new Error(`${name} needs a value`)
  return v
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

function show(field: string, v: unknown): string {
  if (v === undefined) return '_(absent)_'
  if (field === 'description') return `${String(v ?? '').length} chars`
  const s = typeof v === 'string' ? v : JSON.stringify(v)
  return `\`${s.replace(/\|/g, '\\|').slice(0, 140)}\``
}

function withoutEmbedding(d: Record<string, unknown>): Record<string, unknown> {
  const { embedding: _e, ...rest } = d
  void _e
  return rest
}

async function main(): Promise<number> {
  // 1. Env guard, before anything can initialise the Admin SDK.
  const target = assertSafeTarget(process.env)

  const args = process.argv.slice(2)
  for (const a of args) if (a.startsWith('--') && !KNOWN_FLAGS.includes(a)) throw new Error(`unknown flag ${a}`)
  const apply = args.includes('--apply')
  const expectPlan = flagValue(args, '--expect-plan')
  const restoreFrom = flagValue(args, '--restore')
  const skoolPath = flagValue(args, '--skool')
  const configPath = flagValue(args, '--config') ?? `${CLAIM_DIR}/sync-config.json`
  const mappingPath = flagValue(args, '--mapping') ?? `${CLAIM_DIR}/build/project-mapping.json`
  const newSheetPath = flagValue(args, '--new-sheet') ?? `${CLAIM_DIR}/new-projects/client-sheet.new.json`
  const delayMs = Number(flagValue(args, '--delay') ?? '150')
  if (!Number.isFinite(delayMs) || delayMs < 0) throw new Error('--delay must be a non-negative number')
  if (expectPlan !== undefined && !apply) throw new Error('--expect-plan only applies together with --apply')
  if (apply && expectPlan === undefined) throw new Error('refusing to apply without --expect-plan')
  const restoring = restoreFrom !== undefined
  if (!restoring && !skoolPath) throw new Error('--skool <projects.json> is required')
  const hasEmbeddingKey = (process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? '') !== ''

  const mode = restoring ? (apply ? 'restore-apply' : 'restore-dry-run') : apply ? 'apply' : 'dry-run'
  const reportPath = `${CLAIM_DIR}/${{ 'dry-run': 'SYNC-DRYRUN.md', apply: 'SYNC-APPLY.md', 'restore-dry-run': 'SYNC-RESTORE-DRYRUN.md', 'restore-apply': 'SYNC-RESTORE-APPLY.md' }[mode]}`

  // 2. Only now load the Firebase-touching modules.
  const [{ adminDb }, firestore, collections, workbook, planner, embedText, audit] = await Promise.all([
    import('@/src/firebase/admin'),
    import('firebase-admin/firestore'),
    import('@/src/firebase/collections'),
    import('@/src/inventory/client-workbook'),
    import('@/src/inventory/client-workbook-new'),
    import('@/src/inventory/embedText'),
    import('@/src/audit/log'),
  ])

  // 3. Live state.
  const projects = adminDb.collection('projects')
  const live = new Map<string, Record<string, unknown>>()
  for (const d of (await projects.get()).docs) live.set(d.id, withoutEmbedding(d.data()))
  const liveCollateralUrls = new Map<string, Set<string>>()
  for (const d of (await adminDb.collection('collateral').select('projectId', 'externalUrl').get()).docs) {
    const pid = d.get('projectId')
    const url = d.get('externalUrl')
    if (typeof pid !== 'string' || typeof url !== 'string') continue
    if (!liveCollateralUrls.has(pid)) liveCollateralUrls.set(pid, new Set())
    liveCollateralUrls.get(pid)!.add(url)
  }

  // 4. Plan.
  let creates: CreateAction[] = []
  let patches: PatchAction[] = []
  let collateral: CollateralAction[] = []
  let notes: string[] = []
  let problems: string[] = []
  let coverage: ReturnType<typeof planSync>['coverage'] = []
  let backupIn: BackupFile | undefined
  if (restoring) {
    backupIn = JSON.parse(readFileSync(restoreFrom!, 'utf8')) as BackupFile
    if (backupIn.kind !== 'sync-112') throw new Error('not a quick-kayinleong-112 sync backup')
    const r = planRestore(backupIn, live)
    patches = r.patches
    notes = r.skipped
    if (backupIn.creates.length) notes.push(`created by the sync (NOT removed by a restore; deleting needs approval): ${backupIn.creates.join(', ')}`)
  } else {
    const config = JSON.parse(readFileSync(configPath, 'utf8')) as SyncConfig
    const scrape = JSON.parse(readFileSync(skoolPath!, 'utf8')) as {
      sections: string[]
      projects: { id: string; titleClean: string; heat: number; section: string; body: { text: string; links: { text: string; href: string }[] }; error?: string }[]
    }
    const scrapeErrors = scrape.projects.filter((p) => p.error).map((p) => p.titleClean)
    if (scrapeErrors.length) throw new Error(`the scrape has errors for: ${scrapeErrors.join(', ')}`)
    if (scrape.sections.some((s) => /archiv/i.test(s))) throw new Error('the scrape contains an archive section')
    const skool: SkoolProject[] = scrape.projects.map((p) => ({
      id: p.id, titleClean: p.titleClean, heat: p.heat, section: p.section, bodyText: p.body.text, links: p.body.links,
    }))
    const mapping = JSON.parse(readFileSync(mappingPath, 'utf8')) as { entries: { inventoryName: string }[]; skippedNew: string[] }
    const newSheet = workbook.parseClientSheet(JSON.parse(readFileSync(newSheetPath, 'utf8')))
    const importedAt = new Date(`${newSheet.meta.import_date}T00:00:00.000Z`)
    const sheetRecords: Record<string, Record<string, unknown>> = {}
    for (const p of newSheet.projects) {
      sheetRecords[p.docId] = planner.planNewProject({ sheet: p, sourceLabel: newSheet.meta.source_label, importedAt }).record
    }
    const plan = planSync({
      live: [...live.entries()].map(([id, d]) => ({ id, ...d }) as LiveProject),
      liveCollateralUrls,
      skool,
      sheetInventoryNames: [...mapping.entries.map((e) => e.inventoryName), ...mapping.skippedNew],
      config,
      sheetRecords,
      priceBandFor: (v) => collections.priceBandFor(v),
      tenantId: collections.TENANT_ID,
    })
    ;({ creates, patches, collateral, notes, problems, coverage } = plan)
  }
  const fingerprint = fingerprintPlan({ creates, patches, collateral })
  const embedsNeeded = creates.length + patches.filter((p) => p.reembed).length
  const collateralCount = collateral.reduce((n, c) => n + c.items.length, 0)

  // 5. Report.
  const L: string[] = [
    `# Inventory sync (quick-kayinleong-112): ${mode}`,
    '',
    `- Target: ${target}`,
    `- Read at: ${new Date().toISOString()}`,
    `- Live projects read: ${live.size} (${[...live.values()].filter((d) => d.status === 'active').length} active)`,
    `- Creates: ${creates.length} · patches: ${patches.length} (${patches.filter((p) => p.kind === 'retire').length} retire, ${patches.filter((p) => p.kind === 'reactivate').length} re-activate) · collateral links: ${collateralCount}`,
    `- Embeddings needed: ${embedsNeeded} (embedding key present: ${hasEmbeddingKey ? 'yes' : 'no'})`,
    `- Problems: ${problems.length}`,
    `- Plan fingerprint: \`${fingerprint}\``,
    '',
  ]
  if (problems.length) L.push('## Problems (apply refused until these are resolved)', '', ...problems.map((p) => `- ${p}`), '')
  L.push('## Creates', '')
  if (!creates.length) L.push('None.', '')
  for (const c of creates) {
    L.push(`### ${c.name} (\`${c.docId}\`, from ${c.source})`, '', '| Field | Value |', '|---|---|')
    for (const k of Object.keys(c.record).sort()) {
      const v = c.record[k]
      const shown = k === 'unitTypes' && Array.isArray(v) ? `${v.length} layouts` : k === 'clientFacts' && v && typeof v === 'object' ? `${Object.keys(v).length} facts` : show(k, v)
      L.push(`| ${k} | ${shown} |`)
    }
    L.push('')
  }
  L.push('## Patches', '')
  if (!patches.length) L.push('None.', '')
  for (const p of patches) {
    L.push(`### ${p.kind}: ${p.name} (\`${p.docId}\`)${p.reembed ? ' — re-embeds' : ''}`, '', `Why: ${p.why}`, '', '| Field | Before | After |', '|---|---|---|')
    for (const c of p.changes) L.push(`| ${c.field} | ${show(c.field, c.before)} | ${show(c.field, c.after)} |`)
    L.push('')
  }
  L.push('## Collateral links to attach', '')
  if (!collateral.length) L.push('None.', '')
  for (const c of collateral) L.push(`- ${c.name} (\`${c.projectId}\`): ${c.items.length} — ${c.items.map((i) => i.type).join(', ')}`)
  L.push('', '## Notes', '', ...(notes.length ? notes.map((n) => `- ${n}`) : ['None.']), '')
  if (coverage.length) {
    L.push('## Coverage (every live project)', '', '| Project | Skool | Sheet | 🔥 | Decision |', '|---|---|---|---|---|')
    for (const c of [...coverage].sort((a, b) => a.name.localeCompare(b.name))) {
      L.push(`| ${c.name} | ${c.skool ? 'yes' : '—'} | ${c.sheet ? 'yes' : '—'} | ${c.heat ?? '—'} | ${c.decision} |`)
    }
    L.push('')
  }
  const finish = (code: number) => {
    mkdirSync(dirname(reportPath), { recursive: true })
    writeFileSync(reportPath, L.join('\n') + '\n')
    console.log(`  report:      ${reportPath}`)
    return code
  }

  console.log(`═══ inventory sync (quick-kayinleong-112): ${mode} ═══`)
  console.log(`  target:      ${target}`)
  console.log(`  creates:     ${creates.length}   patches: ${patches.length}   collateral links: ${collateralCount}`)
  console.log(`  embeddings:  ${embedsNeeded}   problems: ${problems.length}`)
  for (const p of problems) console.log(`  PROBLEM: ${p}`)
  console.log(`  fingerprint: ${fingerprint}`)
  if (!apply) return finish(problems.length ? 1 : 0)

  // 6. Apply.
  if (problems.length) {
    L.push('## Refused', '', '- the plan has problems')
    return finish(1)
  }
  if (expectPlan !== fingerprint) {
    L.push('## Refused', '', `- the live plan fingerprint ${fingerprint} differs from the approved ${expectPlan}`)
    console.log('  REFUSED: the fingerprint differs from the approved one; re-run the dry run')
    return finish(1)
  }
  if (embedsNeeded > 0 && !hasEmbeddingKey) throw new Error('refusing to apply: GOOGLE_GENERATIVE_AI_API_KEY is not set')

  // Backup BEFORE the first write, then read it back.
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const backupPath = `${CLAIM_DIR}/backups/${restoring ? 'restore-' : ''}${stamp}.json`
  const backup: BackupFile = {
    kind: 'sync-112',
    fingerprint,
    takenAt: new Date().toISOString(),
    docs: Object.fromEntries(patches.map((p) => [p.docId, live.get(p.docId)!])),
    patches,
    creates: creates.map((c) => c.docId),
  }
  mkdirSync(dirname(backupPath), { recursive: true })
  writeFileSync(backupPath, JSON.stringify(backup, null, 2))
  const reread = JSON.parse(readFileSync(backupPath, 'utf8')) as BackupFile
  if (reread.fingerprint !== fingerprint || Object.keys(reread.docs).length !== patches.length) {
    throw new Error('the backup did not read back intact; nothing was written')
  }
  L.push('## Applied', '', `- Backup: \`${backupPath}\` (gitignored; full docs minus the embedding)`)

  const embedOf = async (doc: Record<string, unknown>) => {
    const v = await embedText.embedProject(doc as unknown as import('@/src/firebase/collections').ProjectDoc)
    if (!Array.isArray(v) || v.length !== EMBED_DIM) throw new Error(`embedding has ${v?.length} dims`)
    await sleep(delayMs)
    return Array.from(v) // plain number[] — never the vector wrapper
  }
  const changeHolds = (data: Record<string, unknown>, c: FieldChange) =>
    c.after === undefined ? !(c.field in data) : c.field === 'description' ? sameText(data[c.field], c.after) : JSON.stringify(data[c.field]) === JSON.stringify(c.after)

  // 6a. Creates.
  for (const c of creates) {
    const embedding = await embedOf(c.record)
    await projects.doc(c.docId).create({ ...c.record, embedding })
    const back = (await projects.doc(c.docId).get()).data() ?? {}
    const bad = Object.keys(c.record).filter((k) => JSON.stringify(back[k]) !== JSON.stringify(c.record[k]) && !(c.record[k] instanceof Date))
    if (bad.length || (back.embedding as unknown[] | undefined)?.length !== EMBED_DIM) throw new Error(`re-read mismatch on create ${c.name}: ${bad.join(', ') || 'embedding'}`)
    await audit.log({ actorUid: ACTOR, action: 'project.create', targetRef: `projects/${c.docId}`, raw: { docId: c.docId, fingerprint } })
    L.push(`- created \`projects/${c.docId}\` ${c.name}`)
    console.log(`  created   ${c.docId}  ${c.name}`)
  }

  // 6b. Patches.
  for (const p of patches) {
    const ref = projects.doc(p.docId)
    const update: Record<string, unknown> = {}
    for (const c of p.changes) update[c.field] = c.after === undefined ? firestore.FieldValue.delete() : c.after
    if (p.reembed) {
      const merged: Record<string, unknown> = { ...live.get(p.docId) }
      for (const c of p.changes) {
        if (c.after === undefined) delete merged[c.field]
        else merged[c.field] = c.after
      }
      update.embedding = await embedOf(merged)
    }
    await ref.update(update)
    const back = (await ref.get()).data() ?? {}
    const bad = p.changes.filter((c) => !changeHolds(back, c)).map((c) => c.field)
    if (bad.length || (p.reembed && (back.embedding as unknown[] | undefined)?.length !== EMBED_DIM)) throw new Error(`re-read mismatch on ${p.name}: ${bad.join(', ') || 'embedding'}`)
    await audit.log({
      actorUid: ACTOR,
      action: restoring ? 'project.restore' : p.kind === 'retire' ? 'project.retire' : 'project.update',
      targetRef: `projects/${p.docId}`,
      raw: { docId: p.docId, fields: p.changes.map((c) => c.field), fingerprint },
    })
    console.log(`  ${p.kind.padEnd(9)} ${p.docId}  ${p.name}  [${p.changes.map((c) => c.field).join(', ')}]${p.reembed ? ' (re-embedded)' : ''}`)
  }
  L.push(`- patched ${patches.length} project(s), ${patches.filter((p) => p.reembed).length} re-embedded`)

  // 6c. Collateral.
  const createdCollateral: string[] = []
  for (const c of collateral) {
    for (const item of c.items) {
      const ref = await adminDb.collection('collateral').add({
        tenantId: collections.TENANT_ID, projectId: c.projectId, type: item.type, lang: item.lang, storagePath: '', externalUrl: item.externalUrl,
      })
      createdCollateral.push(ref.id)
      await audit.log({ actorUid: ACTOR, action: 'collateral.create', targetRef: `collateral/${ref.id}`, raw: { projectId: c.projectId, fingerprint } })
    }
  }
  if (createdCollateral.length) {
    const ledger = `${CLAIM_DIR}/backups/${stamp}.collateral.json`
    writeFileSync(ledger, JSON.stringify({ fingerprint, collateralIds: createdCollateral }, null, 2))
    L.push(`- attached ${createdCollateral.length} collateral link(s); their ids: \`${ledger}\``)
  }
  L.push('', `Undo: \`scripts/sync-inventory-112.ts --restore ${backupPath}\` (patched fields). Created projects (${creates.map((c) => c.docId).join(', ') || 'none'}) and collateral are removed only by an approved delete.`)
  console.log(`  backup:      ${backupPath}`)
  return finish(0)
}

main().then(
  (code) => process.exit(code),
  (err) => {
    // Message only: a stack trace from the Admin SDK can carry request details.
    console.error(`failed: ${err instanceof Error ? err.message : String(err)}`)
    process.exit(1)
  },
)

