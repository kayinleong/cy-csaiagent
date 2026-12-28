/**
 * quick-kayinleong-117: READ-ONLY cross-check of real chat answers against Firestore.
 *   node_modules/.bin/tsx --env-file=.env .planning/quick/quick-kayinleong-117/check-chats.ts <runs.json>
 * runs.json: [{ label, cid, criteria: { area?, priceMin?, priceMax?, bedrooms?: number[] } }]
 * For each conversation: the stored assistant envelope (route, rows, explanation/summary/answer).
 * For each row: the DB truth for the price shown, the bedroom range, the layouts of the asked
 * bedroom counts, and whether the shown price fits the asked budget. Every RM figure in the
 * prose is matched against the DB prices of the projects in the rows. No PII is printed.
 */
import { readFileSync } from 'node:fs'
import { adminDb } from '@/src/firebase/admin'
import { bedroomsText } from '@/src/inventory/bedrooms'

type Crit = { area?: string; priceMin?: number; priceMax?: number; bedrooms?: number[] }
type Layout = { label?: string; bedrooms?: number | null; soldOut?: boolean; priceMinRM?: number | null; priceMaxRM?: number | null; grossMinRM?: number | null; grossMaxRM?: number | null }
type Row = { projectId: string; name: string; alternative?: string; priceValue?: number; bedroomPriceRM?: number; bedroomPriceMaxRM?: number; bedroomLayoutLabel?: string; bedroomCount?: number; bedroomsText?: string; locationMatch?: string }
type Envelope = { rows?: Row[]; answer?: string; draft?: { text?: string }; noSopMatch?: boolean; refusal?: { explanation?: string; nextSteps?: string[] }; summary?: { found?: string; suggestion?: string }; matches?: Array<{ rationale?: string }> }
type Project = { status?: string; area?: string; priceValue?: number; bedrooms?: number; unitTypes?: Layout[] }
const fmt = (n: unknown) => (typeof n === 'number' && n > 0 ? `RM${(n / 1e6).toFixed(n % 1e5 ? 3 : 2)}M` : '—')

function moneyIn(text: string): number[] {
  const out: number[] = []
  const re = /RM\s?([\d,.]+)\s?(mil(?:lion)?|m\b|k\b)?/gi
  for (const m of text.matchAll(re)) {
    let v = parseFloat(m[1].replace(/,/g, ''))
    const u = (m[2] ?? '').toLowerCase()
    if (u.startsWith('m')) v *= 1e6
    else if (u === 'k') v *= 1e3
    if (v > 1000) out.push(v)
  }
  return out
}

async function main() {
  const runs: Array<{ label: string; cid: string; criteria: Crit }> = JSON.parse(readFileSync(process.argv[2], 'utf8'))
  for (const run of runs) {
    console.log(`\n══ ${run.label}  ${run.cid}`)
    const msgs = await adminDb.collection('conversations').doc(run.cid).collection('messages').get()
    const asst = msgs.docs.map((d) => d.data()).filter((m) => m.role === 'assistant').at(-1)
    if (!asst) { console.log('  no assistant message stored'); continue }
    console.log(`  route: ${asst.routeDecision}`)
    let env: Envelope | null = null
    try { env = JSON.parse(String(asst.content).trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')) } catch { console.log('  (not a JSON envelope) text:', String(asst.content).slice(0, 400)); continue }
    const rows: Row[] = env.rows ?? []
    const prose = [env.draft?.text, env.noSopMatch ? 'NO_SOP_MATCH' : null, env.answer, env.refusal?.explanation, ...(env.refusal?.nextSteps ?? []), env.summary?.found, env.summary?.suggestion, ...(env.matches ?? []).map((m) => m.rationale)].filter(Boolean).join('\n')
    const priceSet: number[] = []
    const c = run.criteria
    for (const r of rows) {
      const snap = await adminDb.collection('projects').doc(r.projectId).get()
      const d = snap.data() as Project | undefined
      if (!d) { console.log(`  ✗ ${r.name}: project not found`); continue }
      const layouts: Layout[] = d.unitTypes ?? []
      for (const u of layouts) for (const k of ['priceMinRM', 'priceMaxRM', 'grossMinRM', 'grossMaxRM']) if (u[k] > 0) priceSet.push(u[k])
      if (d.priceValue > 0) priceSet.push(d.priceValue)
      const shown = r.alternative === 'no_price' ? null : (r.bedroomPriceRM ?? r.priceValue)
      const issues: string[] = []
      if (d.status !== 'active') issues.push(`status ${d.status}`)
      const dbBeds = bedroomsText(d)
      if ((r.bedroomsText ?? null) !== (dbBeds ?? null)) issues.push(`beds shown ${r.bedroomsText} vs DB ${dbBeds}`)
      if (r.bedroomPriceRM) {
        const hit = layouts.find((u) => u.priceMinRM === r.bedroomPriceRM || u.grossMinRM === r.bedroomPriceRM)
        if (!hit) issues.push(`layout price ${fmt(r.bedroomPriceRM)} not in DB`)
      } else if (shown && shown !== d.priceValue) issues.push(`price ${fmt(shown)} vs DB priceValue ${fmt(d.priceValue)}`)
      const kind = r.alternative ?? 'match'
      if (kind === 'match' && shown) {
        if (c.priceMax && shown > c.priceMax) issues.push(`shown ${fmt(shown)} ABOVE budget ${fmt(c.priceMax)}`)
        if (c.priceMin && shown < c.priceMin && !(r.bedroomPriceMaxRM >= c.priceMin)) issues.push(`shown ${fmt(shown)} BELOW floor ${fmt(c.priceMin)}`)
      }
      if (kind === 'match' && c.bedrooms?.length && r.bedroomCount && !c.bedrooms.includes(r.bedroomCount)) issues.push(`bedroom ${r.bedroomCount} not asked`)
      // layouts of the asked bedroom counts, so the reviewer can see what the DB offers
      const asked = (c.bedrooms ?? []).flatMap((n) => layouts.filter((u) => u.bedrooms === n).map((u) => `${n}BR ${String(u.label).slice(0, 18)} ${fmt(u.priceMinRM ?? u.grossMinRM)}${u.priceMaxRM ? '–' + fmt(u.priceMaxRM) : ''}${u.soldOut ? ' SOLD' : ''}`))
      console.log(`  ${issues.length ? '✗' : '✓'} [${kind}] ${r.name} | shown ${shown ? fmt(shown) : 'not indicated'}${r.bedroomPriceMaxRM ? '–' + fmt(r.bedroomPriceMaxRM) : ''}${r.bedroomLayoutLabel ? ' (' + r.bedroomLayoutLabel + ')' : ''} | beds ${r.bedroomsText ?? '—'} | ${r.locationMatch ?? ''} | area ${d.area ?? '-'}`)
      if (asked.length) console.log(`      DB asked-bedroom layouts: ${asked.join('; ')}`)
      for (const i of issues) console.log(`      ! ${i}`)
    }
    const figs = moneyIn(prose)
    const bad = figs.filter((v) => !priceSet.some((p) => Math.abs(p - v) / p < 0.02 || Math.abs(Math.round(p / 1e4) * 1e4 - v) < 1))
    console.log(`  prose RM figures: ${figs.map(fmt).join(', ') || 'none'}${bad.length ? `  ⚠ not matching any row's DB price: ${bad.map(fmt).join(', ')}` : ''}`)
    console.log(`  prose: ${prose.replace(/\s+/g, ' ').slice(0, 600)}`)
  }
}
main().then(() => process.exit(0)).catch((e) => { console.error(e?.name, e?.message); process.exit(1) })
