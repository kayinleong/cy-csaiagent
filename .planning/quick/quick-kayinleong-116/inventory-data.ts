/**
 * quick-kayinleong-116: READ-ONLY count of every Firestore collection, before any cleanup.
 *   node_modules/.bin/tsx --env-file=.env .planning/quick/quick-kayinleong-116/inventory-data.ts
 * Prints counts and field names only: no document contents, no PII.
 */
import { adminDb } from '@/src/firebase/admin'

async function main() {
  const cols = await adminDb.listCollections()
  for (const c of cols.sort((a, b) => a.id.localeCompare(b.id))) {
    const n = (await c.count().get()).data().count
    console.log(`${c.id}: ${n}`)
  }
  for (const sub of ['messages', 'chunks', 'versions', 'events']) {
    const n = (await adminDb.collectionGroup(sub).count().get()).data().count
    if (n) console.log(`collectionGroup ${sub}: ${n}`)
  }
  // KB: status breakdown and chunk linkage
  const kb = await adminDb.collection('kbDocs').select('status', 'pillar', 'version', 'supersededBy', 'projectId', 'published').get()
  const byStatus: Record<string, number> = {}
  for (const d of kb.docs) { const s = String(d.get('status') ?? 'none'); byStatus[s] = (byStatus[s] ?? 0) + 1 }
  console.log('kbDocs by status:', byStatus)
  // projects: status breakdown
  const pr = await adminDb.collection('projects').select('status').get()
  const ps: Record<string, number> = {}
  for (const d of pr.docs) { const s = String(d.get('status') ?? 'none'); ps[s] = (ps[s] ?? 0) + 1 }
  console.log('projects by status:', ps)
  const prof = await adminDb.collection('agentProfiles').where('cohortId', '!=', null).count().get()
  console.log('agentProfiles with cohortId:', prof.data().count)
}
main().then(() => process.exit(0)).catch((e) => { console.error(e?.name, e?.message); process.exit(1) })
