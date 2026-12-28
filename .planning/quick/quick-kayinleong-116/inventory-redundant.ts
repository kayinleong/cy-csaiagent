/**
 * quick-kayinleong-116: READ-ONLY breakdown of what looks redundant in the KB, collateral and
 * project data. Counts and project names only.
 *   node_modules/.bin/tsx --env-file=.env .planning/quick/quick-kayinleong-116/inventory-redundant.ts
 */
import { adminDb } from '@/src/firebase/admin'

async function main() {
  for (const c of ['leads', 'leadContext']) console.log(`${c}:`, (await adminDb.collection(c).count().get()).data().count)

  const kb = await adminDb.collection('kbDocs').select('status').get()
  const superseded = new Set(kb.docs.filter((d) => d.get('status') === 'superseded').map((d) => d.id))
  const live = new Set(kb.docs.map((d) => d.id))
  const ch = await adminDb.collection('kbChunks').select('docId', 'kbDocId').get()
  let chSup = 0, chOrphan = 0
  for (const d of ch.docs) {
    const id = String(d.get('docId') ?? d.get('kbDocId') ?? '')
    if (superseded.has(id)) chSup++
    else if (!live.has(id)) chOrphan++
  }
  console.log(`kbChunks: ${ch.size} total, ${chSup} belong to superseded docs, ${chOrphan} point at no kbDoc`)

  const jobs = await adminDb.collection('kbIngestionJobs').select('status').get()
  const js: Record<string, number> = {}
  for (const d of jobs.docs) { const s = String(d.get('status') ?? 'none'); js[s] = (js[s] ?? 0) + 1 }
  console.log('kbIngestionJobs by status:', js)

  const projects = await adminDb.collection('projects').select('name', 'status').get()
  const pids = new Set(projects.docs.map((d) => d.id))
  console.log('hidden projects:', projects.docs.filter((d) => d.get('status') === 'hidden').map((d) => d.get('name')))

  const col = await adminDb.collection('collateral').select('projectId', 'externalUrl', 'storagePath', 'type', 'title', 'driveFileId').get()
  let noUrl = 0, orphan = 0, dup = 0
  const seen = new Set<string>()
  for (const d of col.docs) {
    const url = d.get('externalUrl')
    if (!url) noUrl++
    if (!pids.has(String(d.get('projectId')))) orphan++
    const k = `${d.get('projectId')}|${url ?? d.get('storagePath') ?? d.get('driveFileId') ?? d.get('title')}`
    if (seen.has(k)) dup++; else seen.add(k)
  }
  console.log(`collateral: ${col.size} total, ${noUrl} without externalUrl (not openable), ${orphan} for no existing project, ${dup} duplicates of project+link`)
  const sample = col.docs[0]?.data() ?? {}
  console.log('collateral fields:', Object.keys(sample))
}
main().then(() => process.exit(0)).catch((e) => { console.error(e?.name, e?.message); process.exit(1) })
