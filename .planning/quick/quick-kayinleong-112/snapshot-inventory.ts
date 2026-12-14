/**
 * quick-kayinleong-112 — READ-ONLY snapshot of the inventory, for the Skool + Excel diff and as
 * the pre-write backup (D13: backups hold full docs incl. PIC prose → written OUTSIDE the repo).
 *
 *   node_modules/.bin/tsx --env-file=.env.local .planning/quick/quick-kayinleong-112/snapshot-inventory.ts <outDir>
 *
 * Writes <outDir>/projects.snapshot.json (every project doc minus `embedding`) and
 * <outDir>/kbdocs.snapshot.json (kbDocs metadata only — no chunk text).
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { adminDb } from '@/src/firebase/admin'

function plain(v: unknown): unknown {
  if (v == null) return v
  if (typeof v === 'object' && 'toDate' in (v as object) && typeof (v as { toDate: unknown }).toDate === 'function')
    return (v as { toDate: () => Date }).toDate().toISOString()
  if (Array.isArray(v)) return v.map(plain)
  if (typeof v === 'object') {
    const o: Record<string, unknown> = {}
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
      if (k === 'embedding') continue
      if (x && typeof x === 'object' && (x as { constructor?: { name?: string } }).constructor?.name === 'VectorValue') continue
      o[k] = plain(x)
    }
    return o
  }
  return v
}

async function main() {
  const out = process.argv[2]
  if (!out) throw new Error('usage: snapshot-inventory.ts <outDir>')
  mkdirSync(out, { recursive: true })
  const projects = await adminDb.collection('projects').get()
  const p = projects.docs.map((d) => ({ id: d.id, ...(plain(d.data()) as object) }))
  writeFileSync(join(out, 'projects.snapshot.json'), JSON.stringify(p, null, 2))
  const kb = await adminDb.collection('kbDocs').get()
  const k = kb.docs.map((d) => {
    const x = d.data() as Record<string, unknown>
    const meta: Record<string, unknown> = { id: d.id }
    for (const key of Object.keys(x)) {
      const v = x[key]
      if (typeof v === 'string' && v.length > 300) meta[key] = `<${v.length} chars>`
      else meta[key] = plain(v)
    }
    return meta
  })
  writeFileSync(join(out, 'kbdocs.snapshot.json'), JSON.stringify(k, null, 2))
  console.log(`[snapshot] projects=${p.length} kbDocs=${k.length} → ${out}`)
}

main().then(() => process.exit(0)).catch((e) => { console.error('[snapshot] fatal:', e?.message ?? e); process.exit(1) })
