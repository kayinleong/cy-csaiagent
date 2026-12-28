/**
 * quick-kayinleong-113 Task 3: READ-ONLY live proof of the bedroom-aware Finder search.
 *
 *   node_modules/.bin/tsx --env-file=.env .planning/quick/quick-kayinleong-113/live-proof.ts
 *
 * Calls only searchProjects, findProjectIdByName and getProjectDetail. Each search reads
 * Firestore and makes one Gemini query embedding. No Firestore write method is called and
 * adminDb is not imported. Prints project data fields only (no description, PIC or contact text).
 */
import {
  searchProjects,
  findProjectIdByName,
  getProjectDetail,
  type ParsedCriteria,
  type ProjectMatch,
  type SearchResult,
} from '@/src/inventory/search'

const FREE_TEXT = 'suggest project with RM1m with 3 bedroom around damasara'

function criteria(bedrooms: number | null, locationPref: string | null): ParsedCriteria {
  return {
    segment: 'unknown',
    priceMin: null,
    priceMax: 1_000_000,
    monthlyIncome: null,
    nationality: 'unknown',
    bumiputera: null,
    locationPref,
    bedrooms,
    freeText: FREE_TEXT,
  }
}

function fmtRow(m: ProjectMatch): string {
  const alt = m.alternative
  const altText = alt
    ? alt.kind === 'closest_bedrooms'
      ? `alt=closest_bedrooms layout=${alt.layout.label}/${alt.layout.bedroomsText}/RM${alt.layout.priceRM} overByPct=${alt.overByPct}`
      : alt.kind === 'over_budget'
        ? `alt=over_budget overByPct=${alt.overByPct}`
        : alt.kind === 'no_price'
          ? `alt=no_price reason=${alt.reason}${alt.bedrooms !== undefined ? ` bedrooms=${alt.bedrooms}` : ''}`
          : `alt=${alt.kind}`
    : 'alt=-'
  return [
    `name="${m.name}"`,
    `id=${m.projectId}`,
    `locationMatch=${m.locationMatch ?? '-'}`,
    `priceValue=${m.priceValue}`,
    `bedroomLayout.priceRM=${m.bedroomLayout?.priceRM ?? '-'}`,
    `bedroomsText=${m.bedroomsText ?? '-'}`,
    `mc.priceMax=${m.matchedCriteria.priceMax}`,
    `mc.bedrooms=${m.matchedCriteria.bedrooms}`,
    altText,
  ].join(' | ')
}

function report(label: string, r: SearchResult) {
  console.log(`\n=== SEARCH ${label} ===`)
  if (r.found) {
    console.log('found=true gate=-')
    console.log(`matches (${r.matches.length}):`)
    for (const m of r.matches) console.log('  M ' + fmtRow(m))
  } else if (r.reason === 'no_match') {
    console.log(`found=false reason=no_match gate=${r.gate ?? '-'}`)
  } else {
    console.log(`found=false reason=${r.reason}`)
  }
  if (r.found || r.reason === 'no_match') {
    const alts = r.alternatives ?? []
    console.log(`alternatives (${alts.length}):`)
    for (const a of alts) console.log('  A ' + fmtRow(a))
    const np = r.noPrice ?? []
    console.log(`noPrice (${np.length}):`)
    for (const n of np) console.log('  N ' + fmtRow(n))
    const so = r.soldOutForBedrooms ?? []
    console.log(`soldOutForBedrooms (${so.length}):`)
    for (const s of so) console.log(`  S name="${s.name}" id=${s.projectId} bedrooms=${s.bedrooms} layouts=${s.layouts.join(', ')}`)
  }
}

/**
 * Optional model turn: `live-proof.ts --model-turn "<prompt>"`. Mirrors scripts/diag-finder-toolpick.ts
 * (read-only: reads Firestore appConfig + inventory, one model call) but prints the full sink rows and
 * reply text, which the diag script truncates. Writes nothing.
 */
async function modelTurn(prompt: string) {
  const { generateText, stepCountIs } = await import('ai')
  const { createAnthropic } = await import('@ai-sdk/anthropic')
  const { finderAgent } = await import('@/src/agents/finder')
  const { appConfigRef, MODEL_CONFIG_DOC_ID } = await import('@/src/firebase/collections')
  type Row = import('@/src/agents/finder/schema').FinderRow
  const base = (process.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com').replace(/\/+$/, '')
  const anthropic = createAnthropic({ baseURL: base.endsWith('/v1') ? base : `${base}/v1` })
  const snap = await appConfigRef().doc(MODEL_CONFIG_DOC_ID).get()
  const modelId = (snap.data()?.models?.finder as string) ?? 'claude-sonnet-4-6'
  const sink = { rows: [] as Row[] }
  const tools = finderAgent.makeTools('en', 'diag-uid', undefined, sink)
  const res = await generateText({
    model: anthropic(modelId),
    system: finderAgent.buildSystemPrompt({}),
    tools,
    stopWhen: stepCountIs(12),
    messages: [{ role: 'user', content: prompt }],
  })
  console.log(`model=${modelId}\nPROMPT: ${prompt}`)
  let i = 0
  for (const step of res.steps) {
    i++
    for (const c of step.toolCalls ?? []) console.log(`step ${i} TOOL ${c.toolName} input ${JSON.stringify(c.input)}`)
  }
  console.log(`SINK ROWS: ${sink.rows.length}`)
  for (const r of sink.rows) {
    console.log(JSON.stringify({
      name: r.name, alternative: r.alternative ?? null, priceValue: r.priceValue,
      bedroomPriceRM: r.bedroomPriceRM ?? null, bedroomLayoutLabel: r.bedroomLayoutLabel ?? null,
      bedroomsText: r.bedroomsText ?? null, bedrooms: r.bedrooms, noPriceReason: r.noPriceReason ?? null,
      overBudgetPct: r.overBudgetPct ?? null, locationMatch: r.locationMatch ?? null,
    }))
  }
  console.log(`FINISH: ${res.finishReason}`)
  console.log('REPLY_START')
  console.log(res.text)
  console.log('REPLY_END')
}

async function main() {
  if (process.argv[2] === '--model-turn') return modelTurn(process.argv[3] ?? '')
  const searches: Array<[string, number | null, string]> = [
    ['A bedrooms=3 locationPref="Damansara"', 3, 'Damansara'],
    ['B bedrooms=3 locationPref="damasara"', 3, 'damasara'],
    ['C bedrooms=3 locationPref="Damansara Heights"', 3, 'Damansara Heights'],
    ['D (control) bedrooms=null locationPref="Damansara"', null, 'Damansara'],
  ]
  for (const [label, beds, loc] of searches) {
    try {
      report(label, await searchProjects(criteria(beds, loc)))
    } catch (e) {
      console.log(`\n=== SEARCH ${label} ===\nFAILED: ${(e as Error).message}`)
    }
  }

  console.log('\n=== NAME LOOKUPS ===')
  const names = [
    'DC Residensi',
    'Damansara City Residency',
    'Damansara City Residency (DC Residensi)',
    'RC',
    'Royal Suites',
    'Pavilion Damansara Heights',
  ]
  for (const n of names) {
    const id = await findProjectIdByName([n])
    let readBack = '-'
    if (id) {
      const d = await getProjectDetail(id)
      readBack = d.found ? d.project.name : 'not_found'
    }
    console.log(`lookup "${n}" -> id=${id ?? 'null'} name="${readBack}"`)
  }

  console.log('\n=== DC RESIDENSI DETAIL ===')
  const dcId = await findProjectIdByName(['DC Residensi'])
  if (!dcId) {
    console.log('DC Residensi did not resolve')
  } else {
    const d = await getProjectDetail(dcId)
    if (d.found) {
      const p = d.project
      console.log(`status=${p.status} vpStatus=${p.vpStatus} vpDate=${p.vpDate ?? 'null'} priceValue=${p.priceValue} bedrooms=${p.bedrooms}`)
      for (const u of p.unitTypes.filter((x) => x.bedrooms === 3)) {
        console.log(`  3-bed layout label="${u.label}" soldOut=${u.soldOut === true ? 'true' : 'not flagged'} priceMinRM=${u.priceMinRM ?? 'null'}`)
      }
    } else {
      console.log('not_found')
    }
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error('FAILED:', (e as Error).message); process.exit(1) })
