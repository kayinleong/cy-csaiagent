/**
 * quick-kayinleong-114: READ-ONLY live check of the /inventory serializer.
 *
 *   node_modules/.bin/tsx --env-file=.env .planning/quick/quick-kayinleong-114/check-inventory-serialize.ts
 *
 * Reads every `projects` doc (the same read listProjects makes, without the admin gate) and
 * reports how many values the RSC → Client boundary would reject BEFORE (raw doc) and AFTER
 * serializeProjectData. A value is rejected when it is an object whose prototype is not
 * Object.prototype, Array.prototype, Date.prototype or null. Prints counts and field paths only.
 */
import { adminDb } from '@/src/firebase/admin'
import { serializeProjectData } from '@/app/[lang]/(admin)/inventory/serialize-project'

const OK = new Set<unknown>([Object.prototype, Array.prototype, Date.prototype, null])

function badPaths(v: unknown, path: string, out: Map<string, number>) {
  if (v === null || typeof v !== 'object') return
  const proto = Object.getPrototypeOf(v)
  if (!OK.has(proto)) {
    const key = `${path} (${proto?.constructor?.name ?? 'null-proto'})`
    out.set(key, (out.get(key) ?? 0) + 1)
    return
  }
  if (v instanceof Date) return
  if (Array.isArray(v)) v.forEach((x) => badPaths(x, `${path}[]`, out))
  else for (const [k, x] of Object.entries(v)) badPaths(x, path ? `${path}.${k}` : k, out)
}

async function main() {
  const snap = await adminDb.collection('projects').orderBy('name').get()
  const before = new Map<string, number>()
  const after = new Map<string, number>()
  let cloneFailures = 0
  for (const d of snap.docs) {
    const raw = d.data()
    badPaths(raw, '', before)
    const out = serializeProjectData(raw as never)
    badPaths(out, '', after)
    try { structuredClone(out) } catch { cloneFailures++ }
  }
  console.log(`projects read: ${snap.size}`)
  console.log('BEFORE (raw doc, what the old page passed):', Object.fromEntries(before))
  console.log('AFTER  (serializeProjectData):', Object.fromEntries(after))
  console.log(`structuredClone failures after: ${cloneFailures}`)
}

main().then(() => process.exit(0)).catch((e) => { console.error(e?.name, e?.message); process.exit(1) })
