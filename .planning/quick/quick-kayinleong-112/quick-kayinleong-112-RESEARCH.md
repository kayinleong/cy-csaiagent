---
status: complete
claim: quick-kayinleong-112
researched: 2026-12-14
confidence: HIGH (code paths read this session); MEDIUM on the Skool Archive shape (not observable offline)
---

# quick-kayinleong-112 — Research: sync inventory with Skool (non-archived) + "_D2 Project Info.xlsx", rank by 🔥

Everything below was read from the repo this session (branch `quick-kayinleong-112`, HEAD `ab557ed`).
No live Firestore read was made. Live counts quoted come from the gitignored snapshot
`projects.export.json` (exported 2026-11-25T03:25Z, 90 records) and from earlier claim notes. No
`.env*`, service-account, `sa.json` or `*-state.json` file was opened.

## Project Constraints (from CLAUDE.md / STATE.md) that bind this task

- No Cloud Functions or other GCP surfaces. Embeddings go through the Gemini **Developer API** (`GOOGLE_GENERATIVE_AI_API_KEY`), not Vertex.
- Model IDs come from Firestore. Do not hard-code one. For this task, extraction is done by the Claude Code session, so **no production model call is needed** at all. The only paid calls are Gemini embeddings.
- PDPA: never log PII. Audit rows store hashes only (`src/audit/log.ts:76-97`). Project `description` prose carries PIC phone numbers, so any backup holding full docs must be gitignored (D13, `.gitignore:107-110`).
- Every Firestore doc carries `tenantId` (`'d2'`).
- STATE.md:307: "do NOT push to any remote without explicit confirmation."
- Live writes are orchestrator- or user-run, after a dry run, and fingerprint-approved. This is the 096 / 098 / 101 precedent.

---

## Q1. Project data model

**`ProjectDoc`** is defined at `src/firebase/collections.ts:233-425`. In the table below, "req" means non-optional in the TS type.

| Field | Type (verbatim) | Req | Notes |
|---|---|---|---|
| `tenantId` | `TenantId` | req | stamped `TENANT_ID` |
| `name` | `string` | req | the **only** name field. **No `aliases` field exists**: a grep of `src/` for "alias" finds no ProjectDoc field. |
| `status` | `'active' \| 'sold_out' \| 'hidden'` (`:236`) | req | |
| `priceBand` | `PriceBand` | req | derived by `priceBandFor(priceValue)` (`:223-231`). Bands at `:187-206`: `'price_unknown'`, `'under_500k'`, `'500k_800k'`, `'800k_1.2m'`, `'above_1.2m'` |
| `priceValue` | `number` | req | `0` means unknown |
| `tenure` | `string` | req | |
| `vpStatus` | `boolean` | req | |
| `vpDate` | `Date \| FieldValue \| null` | req | |
| `bumiQuota`, `foreignEligible` | `boolean` | req | hard Stage-A filters |
| `description` | `string` | req | the full write-up. It is embedded, and the Details/Quick Facts are parsed from it. |
| `locationText` | `string` | req | embedded; the location gate reads it |
| `area?` | `string` | opt | sheet Area (`:289`). The location gate reads it. Not embedded. |
| `clientFacts?` | `ClientFacts` (`:452-467`) | opt | sheet facts plus `focusLists?: string[]` |
| `bedrooms` | `number` | req | `0` means unknown |
| `sizeMinSqft?`/`sizeMaxSqft?` | `number \| null` | opt | **not** set by `createProject`. Run `scripts/backfill-project-sizes.ts` after an import (`:321-323`). |
| `propertyType?` | `'residential' \| 'commercial'` (`:337`) | opt | when absent, the name heuristic `propertyTypeOf` is used (`search.ts:969`) |
| `pricePsfMin?`/`pricePsfMax?` | `number \| null` | opt | **asking** psf, RM200–5,000 |
| `priceProvenance?` | `'stated' \| 'psf_only' \| 'unknown'` (`:368`) | opt | |
| `priceSource?` | `'whatsapp-kb' \| 'client-workbook'` (`:384`) | opt | |
| `priceSourceChunkId?` | `string` | opt | |
| `unitTypes?` | `UnitTypeEntry[]` (`:477-513`) | opt | `{label, sizeSqft, bedrooms, priceMinRM, priceMaxRM, grossMinRM?, grossMaxRM?, raw, soldOut?}` |
| `clientWorkbookFields?` | `ClientWorkbookField[]` (`:431-446`) | opt | the fields the sheet owns, which the backfills must skip |
| `clientWorkbookImportedAt?` | `Date \| FieldValue` | opt | |
| `embedding` | `number[]` | req | 1024-d. It is stored as a **plain array** and never as `FieldValue.vector()` (`scripts/reembed-projects.ts:94-107`, `search.ts:1067-1095`). |

**Retire / soft-delete already exists.**
- `hideProject` sets `status:'hidden'` and never deletes (`src/inventory/crud.ts:219-239`).
- The admin UI toggles hidden/unhidden (`app/[lang]/(admin)/inventory/project-list.tsx:78-88`, `actions.ts:113`).
- `searchProjects` and `queryInventory` hard-filter `where('status','==','active')` (`search.ts:1115`, `:1572`).
- `getProjectDetail` / `findProjectIdByName` deliberately do **not** filter on status (`search.ts:1693-1709`, `:1779`). `projectDetail` instead attaches the warning `NOT AVAILABLE: this project's status is "…"` (`src/agents/finder/tools.ts:1144-1151`).
- `'sold_out'` has never been written by any code path (096 RESEARCH-pipeline:32; snapshot: 0 sold_out).

**What "hidden" means today.** The snapshot has 86 active and 4 hidden: `Aetas Damansara` (`IG8NuxupiR5ooEmnW73A`), `Papyrus North Kiara` (`jfGktrDLSRQpHdS7oVOE`), `Stonor 3` (`VvE7zgXN71dllLsOV7Wz`) and `Tribeca Bukit Bintang` (`Xq0pRKvT24s0WRBRrZHk`).
- They are **WhatsApp-import placeholders.** The WhatsApp import in `mode:'new'` stamps `status: 'hidden'` (`app/[lang]/(admin)/whatsapp-import/whatsapp-import-form.tsx:355`; quick-088 RESEARCH-ingestion-coverage:60-62, 127).
- They have empty `locationText`/`tenure` (quick-095 RESEARCH-data:117).
- `Property 1` is an **active test record** that comes from neither source (096 RESEARCH-pipeline §7). It will fall into the "retire" set.

## Q2. Write path

**`createProject(user, input)`** (`src/inventory/crud.ts:131-158`)
1. Runs `assertAdmin`.
2. Sets `priceBand = priceBandFor(priceValue)`.
3. Calls **`embedProject(tempDoc)`, always** (Gemini `gemini-embedding-001`, 1024-d, via `src/inventory/embedText.ts:83-86` → `src/rag/embed.ts:67`).
4. Writes with `projectsRef().add()`. That gives a random ID with **no duplicate check**.

`CreateProjectInput = Omit<ProjectDoc,'tenantId'|'priceBand'|'embedding'>` (`:55`). Extra keys spread through (`...input`, `:143`).

**`updateProject(user, id, patch)`** (`crud.ts:177-217`)
- It **re-embeds only** when a key in `EMBEDDING_RELEVANT_FIELDS` is in the patch **and** differs from the stored value. Those fields are listed verbatim at `:90-97`: `'name','description','locationText','tenure','bedrooms','priceValue'`.
- It recomputes `priceBand` whenever `priceValue` is in the patch.
- It writes with `docRef.update()`, so the merge never clobbers other fields.
- It does **not** write collateral or an audit row. The embedding text is `name · priceBand · tenure · N bedrooms · locationText · description` (`embedText.ts:55-69`). `status` is never embedded.

**`attachCollateral`** (`crud.ts:262-288`) writes `collateral` `{tenantId, projectId, type, lang, storagePath:'' , externalUrl}`. There is no Drive API.

**Scripts that write projects with the Admin SDK**

All of them authenticate through `src/firebase/admin.ts:34-69`, using the env vars `FIREBASE_SERVICE_ACCOUNT_KEY` (JSON string) or `GOOGLE_APPLICATION_CREDENTIALS` (path), plus `FIREBASE_PROJECT_ID`. They are run as `node_modules/.bin/tsx --env-file=.env.local …`; 101 used `--env-file=.env`. Embedding needs `GOOGLE_GENERATIVE_AI_API_KEY`.

| Script | Path | Bypasses LLM? | Guard rails |
|---|---|---|---|
| `scripts/scrape-skool/to-inventory.ts` | dry-run = **LLM extract** → `projects.inventory.json`. `--apply` reads that preview and calls `createProject` + `attachCollateral` (`:428-517`) | **`--apply` makes no LLM call.** It only embeds, so a hand-written preview with `INVENTORY_PREVIEW=…` works. | No `assertSafeTarget`, no backup, no audit, create-only. Resume is by name via `projects.tokens.json` (**tracked in git**; set `TOKENS_JSON` to scratch). Loads `.env.local` via dotenv (`:35-36`). Synthetic actor `{uid:'skool-import-039', role:'admin', tenantId:'d2'}` (`:54`). |
| `scripts/import-client-workbook.ts` | merges the normalised sheet into **existing** docs through `runClientWorkbookImport` (`src/inventory/client-workbook-run.ts`) | yes (deterministic planner `planProjectPatch` in `client-workbook.ts`) | `assertSafeTarget` first (`:68`); dry run plus `--expect-plan` fingerprint; full-doc backup to `.planning/quick/quick-kayinleong-096/backups/` (gitignored); `update()` only; re-read assert; audit; selective plain-array re-embed; `--restore`. Flags `--sheet --mapping --holds --report-dir` (`:18-31`). |
| `scripts/add-client-workbook-projects.ts` | **creates** sheet projects via `planNewProject` (`src/inventory/client-workbook-new.ts:79-116`) | yes | `assertSafeTarget`; checks that the pinned docId is free and that no live doc has the same `norm(name)` (`:84-92`); `projects.doc(id).create()` (it **never overwrites**, `:157`); audit `project.create`; re-read. ⚠ `CLAIM_DIR` is hardcoded to quick-101 (`:34`), so the report would **overwrite 101's committed NEW-PROJECTS-*.md** (`:123`). |
| `scripts/fix-uat-location-and-type.ts` (+ `.plan.ts`, quick-098) | generic field patch over live projects | yes | the best template for arbitrary patches (status, new fields): `assertSafeTarget`, dry-run report, fingerprint, backup (doc, field, before, after) **before** the first write, re-embed on `locationText`, re-read, audit, `--restore` (`:1-34`) |
| `scripts/reembed-projects.ts` | re-embeds every project, plain `number[]` | yes | dry-run default, `--apply` |
| `scripts/backfill-project-sizes.ts`, `scripts/backfill-unit-types.ts` | deterministic parse of `description` → sizes / `unitTypes` | yes | dry-run default; skip fields listed in `clientWorkbookFields` |
| `scripts/ingest-client-factsheets.ts` | Finder KB fact sheets → `createDoc`/`updateDoc` → chunk embed | yes | fingerprint-gated, PII gate |

**Env guard.** `assertSafeTarget` (`src/inventory/client-workbook-safety.ts:51-70`) accepts the emulator only with a `demo-` project id. For live it requires `FIREBASE_PROJECT_ID === LIVE_PROJECT_ID`, where `export const LIVE_PROJECT_ID = 'cy-csaiagent'` (`:36`). It must run **before** any import of `src/firebase/collections.ts`, because that module initialises the Admin SDK at load (`:5-9`).

**quick-096 backup approach.** The runner writes the full docs minus the embedding to `.planning/quick/quick-kayinleong-096/backups/<ISO stamp>/projects-backup.json`. It re-reads the backup before the first write, and `--restore <backup>` plans the inverse (`import-client-workbook.ts:13-16, 99-101`). Only that directory is gitignored (`.gitignore:107-110`). A quick-112 backup dir would need its own ignore line, or should reuse the 096 dir.

## Q3. Finder ranking

How `searchProjects` (`src/inventory/search.ts:1108-1354`) orders results:

1. **Stage A (Firestore).** `status=='active'`, plus `foreignEligible==true` for a foreign buyer and `bumiQuota==false` for a non-bumi buyer (`:1115-1134`). There is no limit or orderBy; every active doc is read into memory.
2. In-memory gates:
   - since (`:1150-1180`);
   - **location**, including AREA_NEIGHBOURS (`:1191-1214`);
   - **property type**, residential by default (`:1221-1228`);
   - **price** (`:1232-1256`);
   - affordability (`:1262-1274`).

   An emptied set returns `no_match`, possibly with `withAlternatives` (`:1456-1533`).
3. **Stage B.** The query is embedded (`inputType:'query'`) and each project gets a dot-product score (`:1282-1290`). The `MIN_RELEVANCE` floor (`export const MIN_RELEVANCE = 0.20`, `:294`; documented as a no-op at `:279-281`) is applied, then `relevant.sort((a, b) => b.score - a.score)` (`:1311`).
4. **`applySegmentWeights`** (`:1014-1044`) runs only when the segment is not `'unknown'`. The primary key is `relevanceTier` (`Math.floor(score / RELEVANCE_TIER_WIDTH)`, `const RELEVANCE_TIER_WIDTH = 0.05`, `:352`). Within a tier, investment sorts by vpStatus, then priceValue desc; own_stay sorts by bedrooms desc; the score is the final tiebreak.
5. **In-area first** (`:1327-1337`): when a location was given, stable partition `in_area` then `nearby`.
6. `.slice(0, MAX_ROWS)` with `export const MAX_ROWS = 100` (`:332`). Each row is mapped by `toProjectMatch` (`:1371-1417`), and the top `MAX_MATCHES` (`export const MAX_MATCHES = 8`, `:316`) get a `quickFacts` excerpt.

**Downstream order.** Nothing downstream reorders the rows.
- `makeSearchProjectsTool` writes the full row set to the sink in that order (`tools.ts:287-298, 451`).
- `toModelOutput` slices the first 8 for the model (`tools.ts:488-491`).
- Inline collateral goes to the first `INLINE_COLLATERAL_MATCHES = 3` (`tools.ts:67, 426`).
- The route replaces the model's rows with the sink rows (`app/[lang]/chat/decode-structured-output.ts:454-460`, server-truth-wins).
- The table renders `rows` as given: "Order IS the ranking — never re-sort." (`app/[lang]/chat/match-table.tsx:50`). Summaries iterate `rows` (`match-summaries.tsx:124-133`).
- **The LLM cannot reorder the table.** It only supplies prose, and the prompt tells it to write matches "in the tool's order" (`src/agents/finder/prompt.ts:139`).

**No priority field exists today.** Grepping `src/inventory`, `src/agents/finder` and `collections.ts` for `heat|priority|featured|fireCount|rank` finds only local sort helpers (`quick-facts.ts:140` rank, collateral rank). The Skool scraper **already computes** the fire count:
- `heat: number` on each scraped record (`scripts/scrape-skool/scrape.ts:58`);
- `function heatOf(t) { return (t.match(/🔥/g) || []).length; }` (`:76-78`);
- `heat: heatOf(w.title)` (`:246`);
- `cleanTitle` strips `🔥` (`:73-75`).

`to-inventory.ts` never persists it: `name: p.titleClean` (`:190`). The snapshot has no 🔥 in any name.

**The cleanest insertion point** is `searchProjects` between `applySegmentWeights` (`:1321`) and the in-area partition (`:1331`): a stable sort by `heat` desc. Because `Array.prototype.sort` is stable and the partition at `:1334-1337` is a stable filter, this gives:
- `in_area` before `nearby` (location semantics preserved);
- then more 🔥 first;
- then the existing segment/score order.

Gates run earlier, so budget, location, type and eligibility filtering are untouched. A doc without `heat` reads as 0, so every existing fixture keeps its order.
- `withAlternatives` "other areas" (`:1503-1507`, by score) could use the same key.
- `over_budget` (`:1480`, cheapest first) should keep its price order; see Open Questions.

**Tests that pin ranking**, all in `src/inventory/search.test.ts`. Each one's fixtures lack `heat`, so all stay green if absent means 0. Baseline this session: search, crud and tools tests pass, 150/150.
- `rank:` (`:500`)
- `segmentation:` (`:530`)
- `segment weighting cannot outrank relevance across tiers` (`:1258`)
- `own_stay ranking no longer uses locationText.length` (`:1281`)
- quick-103 `ranks in-area projects first` (`:1681`)
- `no location … keeps its ranking` (`:1719`)
- quick-110 alternatives order (`:2108-2222`)

`tests/finder-corpus-gates.test.ts:53-55` loads the **gitignored** `/projects.inventory.json`. It is absent locally and already fails on load (noted in 096 and 101). Do **not** write a delta preview to that path.

## Q4. Matching and dedupe

- **No Skool id is stored on project docs.** Grepping `skoolId|sourceUrl|md=` finds it only in scraper output. `scrape.ts` records `id` (Skool course id) and `url: \`${BASE}?md=${w.id}\`` (`:247-248`). `to-inventory.ts` keeps `sourceId`/`sourceUrl` in the preview only (`:387`).
- **Skool ↔ Firestore** matching has only ever been by name. 039 resumed by exact `r.input.name` (`to-inventory.ts:467,477`). The quick-088 coverage check found "All 82 `titleClean` values … resolve to a Firestore `projects` doc (normalized name match)" (088 RESEARCH-ingestion-coverage:58-59). Firestore `name` equals Skool `titleClean` for those 82.
- **Workbook ↔ Firestore** uses an explicit `project-mapping.json`, `ProjectMappingSchema` (`src/inventory/client-workbook-run.ts:48-66`): `{sheet, sheetName, docId, inventoryName, matchedBy: z.enum(['exact', 'variant', 'sheet1-alias']), unitMode, labelPrefix}` plus `skippedNew`. The Python `resolve_names` (`.planning/quick/quick-kayinleong-096/wbparse.py:561-586`) works like this:
  - an exact name, else a reviewed `VARIANTS` dict, else a `SHEET1_ALIASES` dict (`build-client-sheet.py:39-47`);
  - otherwise it **raises**. "No fuzzy matching" was a 096 user decision.
  - Known variants: `"PDH: Royal Suites(RC)" → "Pavilion Damansara Heights: Royal Suites(RC)"`, `"Rafflesia @ Hill 4" → "Rafflesia @ Hill 2, 3 & 4"`; Sheet1 aliases `"Southpoint Residences (IGB)" → "Southpoint Residences (IGB )"`, `"AETAS TAMAN DESA"`, `"AETAS SEPUTEH"`.
- **Normalisation helpers.** The snapshot has 0 duplicate `projectNameKey`s across the 90 names.

| Helper | Location | Behaviour |
|---|---|---|
| `projectNameKey` | `src/inventory/search.ts:1764-1766` | `value.toLowerCase().replace(/[^a-z0-9]+/g, '')`. Used by `findProjectIdByName` (`:1783-1793`), which resolves only when **exactly one** doc matches, so a duplicate breaks detail-by-name. |
| `norm` | `scripts/add-client-workbook-projects.ts:48` | `.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()` |
| `kbNorm` | `src/agents/finder/tools.ts:848` | same, plus whitespace collapse (KB linkage) |
| — | 096 RESEARCH-pipeline §7 | warns of prefix collisions ("Pavilion Damansara Heights" vs "…: Royal Suites(RC)"; "IJM Sierra Hijauan" vs "Sierra Hijau (Landed)"), and that fuzzy matching misfired before (quick-089) |

## Q5. KB linkage

- **There is no `projectId` on kbDocs or kbChunks.** `KbDocDoc` (`collections.ts:543-581`) links to a project **by name only**.
- `kbDocBelongsToProject` (`src/agents/finder/tools.ts:862-871`) treats a doc as the project's when either holds:
  - `kbDoc.category === project.name` (normalised); this is what the WhatsApp and Drive importers write, e.g. `scripts/scrape-skool/to-kb.ts:178` `category: project`;
  - the title subject before `—` equals the name: `"<name> — <file>"`, `"WhatsApp — <name>"`, or the client fact sheet `${inventoryName} — D2 project facts (client sheet)` (`src/kb/client-factsheets.ts:41-43`).
- **Consequence:** renaming a project's `name` silently detaches its fact sheet, Drive docs and WhatsApp docs.
- **`collateral`** links by `projectId` (`collections.ts:515-541`).
- **Status.** `status?: 'published' | 'unpublished' | 'superseded'` sits on kbDocs (`:557`) and is denormalised onto kbChunks (`:597`). `unpublishDoc` sets both doc and chunks (`src/kb/crud.ts:786-789`). `scripts/backfill-kb-status.ts` only stamps `published` where the status is missing; it is not a retire tool.
- **Is retiring KB required?** Finder KB is only retrieved inside `projectDetail`, scoped to the asked-about project. It uses `retrieve(…, { pillar: 'finder' })` then `ownProjectChunks` (`tools.ts:1109-1117`), plus the exact-title fact sheet. Coach and Reply retrieve `pillar:'coach'`/`'reply'` only (`src/agents/coach/tools.ts:120,241`, `src/agents/reply/tools.ts:96`). The chat is now Finder-only (quick-111).
- So a hidden project's KB reaches the model **only** when someone opens that project's details, and that answer carries the NOT AVAILABLE warning. **Unpublishing the KB of retired projects is optional hygiene, not a correctness requirement.** If done, use `unpublishDoc`, which is reversible, never delete. Note that 096 RESEARCH-pipeline:136 records `scripts/fix-coach-pillar-mislabels.ts` writing backups *after* its deletes; do not copy that.

## Q6. Client workbook history (089–096, 101, 103–107)

- **090–094** only produced workbooks; they never wrote Firestore (096 RESEARCH-pipeline:138). **091** is the precedent for "extraction by this Claude session, zero API tokens": it parsed `projects.json` `Label: value` lines, with 84 Skool projects × 240 columns (091 CLAIM:10-27).
- **096** introduced the pipeline: `build-client-sheet.py` → `client-sheet.normalized.json` + `project-mapping.json` + `HELD-BACK.md` + fact sheets, then `import-client-workbook.ts`. Column → field mapping (`HEADERS_16`, `build-client-sheet.py:33-37`, with the planner `src/inventory/client-workbook.ts`):

| Sheet column | Field |
|---|---|
| Size / Rooms / Nett / Gross per row | `unitTypes[]` (`sizeSqft`, `bedrooms`, `priceMinRM/MaxRM` = **nett**, `grossMinRM/MaxRM`, `raw`, `soldOut`) |
| derived from unitTypes | `sizeMinSqft/Max`, `bedrooms` |
| lowest **available nett** | `priceValue` + `priceBand`, `priceProvenance`, `priceSource:'client-workbook'` |
| Tenure | `tenure` |
| Expected Completion | `vpStatus/vpDate` |
| Area | `area` (since 104; **not** `locationText`) |
| Developer, Land Title, Maintenance Fee, Total Units, Floors, Completion, Top Reasons, Furnishing, Car Park, Sheet1 focus lists | `clientFacts` (since 107) and the Finder KB fact sheet |

  Every set field is added to `clientWorkbookFields`.
- **Rules/lessons** (096 CLAIM decisions; RESEARCH-pipeline §6):
  - the workbook wins field by field;
  - **a blank cell never clears**;
  - units merge by label;
  - sold-out units are flagged per unit and the project status is **never** changed automatically;
  - name variants are mapped explicitly;
  - suspect values are **held back** (23 in 096, e.g. DC E1 sqft vs sqm, Imperial "Rm6,59mil"; `=AI()` formula cells in 105; Sentral Suites column shift in 106);
  - the Developer column offset (rows 91-93, 114-125) is a known sheet defect (101 CLAIM:13-16).
- **quick-088 invented-price failure** (21 of 51 prices were psf × an invented size):
  - never multiply psf by a size;
  - asking psf must be RM200–5,000 (maintenance fee is RM0.20–2.00 psf, one line away);
  - `0` means unknown;
  - record provenance;
  - keep verbatim evidence;
  - never overwrite with weaker evidence;
  - re-embed after a priceBand change.
- **101** created the 3 sheet-only projects. It used pinned docIds (`new-project-ids.json`), `planNewProject` defaults (status active, priceValue 0/'unknown', bumi/foreign false, `locationText` = Area, description = labelled sheet cells) and `create()`.
- **105/106/107** are incremental re-imports: the builder is re-run into `<claim>/build/`, then `import-client-workbook.ts --sheet … --mapping … --report-dir .planning/quick/<claim>`. Each repeat dry run planned 0 changes. Live after 107: 90 projects, 86 active; `clientWorkbookFields` on 83 (snapshot).
- **103** — Details "read like its Skool page": PIC, WhatsApp link, Skool Sales/Marketing links, built from `description` + collateral (`src/agents/finder/project-sheet.ts:5-19`). New Skool projects therefore need the **verbatim Skool write-up** in `description` and the Drive links as collateral (`to-inventory.ts:220-242`, `collateralFor`).

## Q7. Archive in Skool

- `scrape.ts:221-231` iterates **top-level** classroom children and keeps `if (!/^Project List/i.test(st)) continue;`. Only each section's direct children become projects (one level). 039 saw **9** "Project List" sections and 82 projects. 091 later counted 84.
- **No "Archive" handling exists anywhere.** Grepping `archiv` in `scripts/scrape-skool/` and the 039/088/091–093 notes finds nothing Skool-related.
- Two risks, **unverified offline [ASSUMED]**:
  - (a) an archive section titled e.g. "Project List: Archived" **would pass the regex** and be scraped as live;
  - (b) archived projects may be nested sub-folders, or flagged in course metadata, rather than sitting in a section.
- The executor must first dump **all** top-level section titles and each leaf's title/children before deciding what counts as archived.
- The fire count comes from the raw title (`heat`); `titleClean` is the name.
- Env names for the scraper: `SKOOL_CLASSROOM_URL`, `SCRAPE_OUT`, `PROJECTS_JSON`, `SKOOL_LIMIT`, `SKOOL_HEADLESS`. Login uses `SKOOL_EMAIL`/`SKOOL_PASSWORD` via `login.ts`, and the session is saved to `$SCRAPE_OUT/skool-state.json` (`scrape.ts:23-27`, README "Run").

## Q8. STATE.md constraints relevant to inventory writes

- STATE.md:307: no push without explicit confirmation.
- 096/098/101/105–107 pattern: the dry-run report goes to the user, then a fingerprint-gated `--apply` that the user approves. 096 live runs were done by the user in their own terminal after the auto-mode classifier blocked the live read.
- D13: backups hold full docs with PIC contact prose and must stay gitignored.
- Embedding cost is small: `projects.tokens.json` totals show `embeddingTokens: 67657` over 82 projects, about 825 per project. `reembed-projects.ts:22-25` estimates about 130k for a full pass. Pace calls at 120–1200 ms.
- Never log PII. Reports list ids, names, field names and counts, never descriptions (`import-client-workbook.ts:44-45`).
- The `ac7cd28` incident: never write `FieldValue.vector()` to `projects.embedding`.

---

## Recommended approach

### (a) Write path: add / update / retire

**Stage 0 — sources (read-only, orchestrator)**
1. Re-scrape Skool with `scripts/scrape-skool/scrape.ts` into a scratch `projects.json`. Print every top-level section title and decide the Archive rule (Q7) **before** anything else.
2. Rebuild the workbook with the 096 builder into `.planning/quick/quick-kayinleong-112/build/`:
   ```
   uv run --with openpyxl python .planning/quick/quick-kayinleong-096/build-client-sheet.py \
     --workbook <xlsx> --export projects.export.json --out-dir … --workbook-sha256 <sha> --regen-mapping
   ```
   Refresh `projects.export.json` first with `scripts/export-projects-for-workbook.ts`, which is read-only. Note that the export **omits `propertyType`** (it is not in its keys), so it is not a full backup.
3. The Claude session hand-builds **one reconciliation table** (`plan.json` in the claim dir):

   | Column | Content |
   |---|---|
   | Skool | `id`, `section`, `titleClean`, `heat`, `archived` |
   | Workbook | `sheetName` |
   | Firestore | matched `docId` / `name` |
   | Decision | `create` \| `update` \| `retire` \| `noop` |

   Matching uses exact `projectNameKey` equality, plus a **reviewed** variant table (the 096 `VARIANTS`/`SHEET1_ALIASES` style). There is **no fuzzy match**. Any unmatched name is listed for the user, not guessed. The table is user-reviewed before anything is written.

**Stage 1 — existing projects, workbook fields.** Reuse `scripts/import-client-workbook.ts --sheet build/client-sheet.normalized.json --mapping build/project-mapping.json --report-dir .planning/quick/quick-kayinleong-112`. This gives the dry run, fingerprint, backup in the 096 dir (gitignored), update-only writes, audit, re-embed and restore. Do not hand-roll it.

**Stage 2 — one new runner for everything else**: `scripts/sync-inventory-112.ts` plus a pure `scripts/sync-inventory-112.plan.ts`, cloned from `fix-uat-location-and-type.ts` and `add-client-workbook-projects.ts`. It does:
- `assertSafeTarget` first, then dynamic imports.
- Dry run by default, writing `SYNC-DRYRUN.md` (ids, names, field names, before→after for non-prose fields).
- A fingerprint, with `--apply --expect-plan <sha>` refusing on mismatch.
- A full-doc (minus embedding) backup written and re-read **before** the first write. Put it under `.planning/quick/quick-kayinleong-096/backups/` (already ignored), or add `/.planning/quick/quick-kayinleong-112/backups/` to `.gitignore` in the same commit.
- Per action:
  - **create** (Skool-only new project): pinned docId (pre-generated in `plan.json`) via `projects.doc(id).create()`, which refuses an existing id. Refuse too if any live doc has the same `projectNameKey`. The record is `tenantId`, `name = titleClean`, `status:'active'`, hand-extracted fields under the quick-088 price rules, and `description` = the verbatim Skool write-up. Run `priceBandFor`, then `embedProject`, and write the vector as a plain `number[]` of length 1024. Collateral goes in via `attachCollateral` with `externalUrl` (Drive links, using `to-inventory.ts` `collateralFor`/`collateralType` logic). Add `heat`/`skoolId`. Excel-only new projects reuse `planNewProject` (`client-workbook-new.ts`) **through this runner or a copy of `add-client-workbook-projects.ts` with a 112 `CLAIM_DIR`** (not the 101 file, see Q2 ⚠).
  - **update** (Skool content: new write-up, heat): `update()` with a patch. Re-embed iff `name/description/locationText/tenure/bedrooms/priceValue` changed (same rule as `crud.ts:90-97`). **Never** write a field where `isClientWorkbookField(doc, field)` is true (`client-workbook-safety.ts:87-95`): the workbook outranks Skool. **Never change `name`** (it breaks KB linkage, Q5) unless the plan also renames the KB docs. List renames for the user instead.
  - **retire**: `update({ status: 'hidden' })`. This is the existing soft-delete, reversible in the admin UI. Already-hidden docs are a noop. Retirement needs no re-embed (status is not embedded). Leave collateral and KB in place. Optionally `unpublishDoc` the project's fact sheet, but that is not required (Q5).
  - **re-activate** (hidden → active, e.g. a sheet row that matches a WhatsApp placeholder): only with `locationText`/`tenure` filled in the same patch. An empty `locationText` makes the project unreachable by any location search.
- Every write is re-read and asserted, and gets one `audit.log({actorUid:'inventory-sync-112', action:'project.create'|'project.update'|'project.retire', targetRef, raw:{docId, fingerprint}})`. `--restore <backup>` restores the prior field values and status. A created doc needs an explicit delete, which requires user approval.

**Stage 3 — deterministic follow-ups for new docs** (each dry run first): `scripts/backfill-project-sizes.ts --apply`, `scripts/backfill-unit-types.ts --apply`, then `scripts/ingest-client-factsheets.ts --manifest build/factsheets/index.json` for new sheet projects. Re-export the snapshot, then do a repeat dry run of Stages 1–2, which should show 0 changes.

**Skool-only path alternative.** It works but is not recommended. Write a hand-authored preview and run `INVENTORY_PREVIEW=<scratch>/preview.json TOKENS_JSON=<scratch>/tokens.json PROJECTS_JSON=<scratch>/projects.json tsx scripts/scrape-skool/to-inventory.ts --apply`. This makes no LLM call, but it has no target guard, no backup, no audit, no dedupe against live and random ids.

### (b) Ranking change

1. `src/firebase/collections.ts` `ProjectDoc` gets:
   - `heat?: number`: Skool 🔥 count, 0..N; absent means 0; not embedded; set only by the sync.
   - `skoolId?: string`: Skool course id `?md=`, the stable key for future syncs.
   - optionally `skoolSection?: string`.
   - Do **not** add them to `EMBEDDING_RELEVANT_FIELDS`.
2. `src/inventory/search.ts`:
   - Add `export function heatOf(doc: Pick<ProjectDoc,'heat'>): number` (finite, ≥0, integer, else 0).
   - In `searchProjects` insert `const hot = [...weighted].sort((a, b) => heatOf(b.doc) - heatOf(a.doc))` after `:1321`, and feed `hot` into the in-area partition at `:1331-1337`.
   - Decide whether `withAlternatives` "other areas" (`:1503-1507`) also sorts heat first, then score (recommended), while `over_budget` keeps cheapest-first.
   - Optionally add `heat` to `ProjectMatch` (`:127`) and `FinderRowSchema` (`src/agents/finder/schema.ts:297`) if the table should show 🔥. `FinderRowSchema` is a `z.object` allowlist that strips unknown keys, so this is opt-in and not required.
3. Header comments: update the `search.ts:34-51` doc block (ranking order) and the `prompt.ts` header if 🔥 is mentioned to the model.
4. Tests to add in `src/inventory/search.test.ts`, a new `describe('quick-kayinleong-112: Skool heat ranks first')`:
   - (i) a higher `heat` outranks a higher score with no location;
   - (ii) `in_area` low-heat still precedes `nearby` high-heat;
   - (iii) heat never admits a gated project (over budget, wrong area, commercial, bumi/foreign, non-active stays out);
   - (iv) equal heat keeps the score/segment order (stable);
   - (v) absent/NaN/negative heat = 0;
   - (vi) the model's top `MAX_MATCHES` are the hottest within the area.

   Existing tests at `:500, :530, :1258, :1281, :1681, :1719, :2108-2222` must stay green unchanged. Add a `heatOf` unit test and, if added, a `FinderRowSchema` passthrough test in `src/agents/finder/tools.test.ts`.
5. Commands:
   - `npx vitest run src/inventory/search.test.ts src/agents/finder/tools.test.ts src/inventory/crud.test.ts`, a ~2 s baseline (150 pass).
   - Then `npx tsc --noEmit` and the full `npx vitest run`. `tests/finder-corpus-gates.test.ts` is expected to fail on load: it needs the gitignored corpus.

### (c) Risks

| Risk | Mitigation |
|---|---|
| Duplicates from name drift (Skool title vs sheet name vs Firestore, e.g. "Southpoint Residences (IGB )" with a trailing space) | exact `projectNameKey`, a reviewed variant table, a refuse-on-collision create, pinned ids, and a post-apply dup-key check (0 today) |
| Renaming `name` detaches the fact sheet, Drive and WhatsApp KB (by-name linkage) | never rename in this claim; list proposed renames |
| Skool data overwriting stronger workbook data | `isClientWorkbookField` guard on every Skool patch; the workbook import runs first |
| Fabricated prices from hand extraction | quick-088 rules: verbatim evidence, no psf × size, psf 200–5,000, 0 = unknown, `priceProvenance` set |
| Archive regex false positive (Q7) | dump section titles first; exclude `/archiv/i` explicitly; user confirms the archived list |
| Retiring by mistake (e.g. a Skool title that changed, so it looks "absent") | the retire list is shown by name with reason (`not in Skool or sheet` / `Skool Archive`) and approved; status flip only, reversible via `--restore` or the admin UI |
| Embedding shape regression (`ac7cd28`) | plain `number[]`, length-1024 re-read assert |
| PII leak via backups or reports | backup dir gitignored and checked with `git check-ignore`; reports without description/contact text; `scanForContactDetails` on any generated description |
| New docs lacking sizes/unitTypes/propertyType | Stage 3 backfills; set `propertyType:'commercial'` explicitly for office/shop projects (the default heuristic is name-only) |
| Heat dominating relevance for a vague query | gates still bound the set, and 111's clarification gate stops one-criterion searches. Accept per user intent; note it in the CLAIM. |
| `Property 1` (active test record) gets retired | expected; call it out to the user |

## Assumptions Log

| # | Claim | Risk if wrong |
|---|---|---|
| A1 | Skool marks archived projects by section (or title) in a way the tree dump can see | Archive set wrong. Mitigation: inspect the tree first, and the user confirms. |
| A2 | "More 🔥 ranks higher" should sit **below** in-area-first and **above** semantic score | Ordering disputes. Confirm with the user (alternative: heat as a tiebreak inside a relevance tier). |
| A3 | Retire = `status:'hidden'` (not `'sold_out'`), keeping KB/collateral | If the user wants "sold out" wording in details, use `'sold_out'`: the projectDetail warning prints the status verbatim. |
| A4 | Live counts (90 / 86 active / 4 hidden) are still current | Re-export before planning the diff. |

## Open Questions (for the user before apply)

1. A project archived in Skool **but** present in the Excel: retire (archive wins) or keep active (the Excel says active)?
2. Should over-budget alternatives also prefer 🔥, or stay cheapest-first?
3. Show 🔥 in the Finder table / tell the model it is a "hot" project, or keep it as an invisible ranking signal?
4. Unpublish the KB fact sheets and docs of retired projects (reversible), or leave them (only reachable via the details of a hidden project, with the NOT AVAILABLE warning)?
5. Who runs the live dry run and apply: the orchestrator, or the user's terminal as in 096?

## Validation Architecture

- Framework: Vitest 4.1.7 (`npx vitest run <files>`); typecheck `npx tsc --noEmit`.
- Ranking: unit tests above in `src/inventory/search.test.ts` (mocked `projectsRef`/`embedText`, existing fixture style `:240-330`).
- Plan purity: a `scripts/sync-inventory-112.plan.test.ts` modeled on `scripts/fix-uat-location-and-type.test.ts`. It covers: create refuses a duplicate key/id, update skips workbook-owned fields, update never changes `name`, retire sets only `status`, the fingerprint is stable, and restore inverts.
- Live gate: dry-run report review, `--expect-plan`, re-read asserts, audit count, a repeat dry run showing 0 changes, and a re-export showing (active count = |Skool non-archived ∪ sheet|) with 0 duplicate name keys.

## Sources (all read this session)

`src/firebase/collections.ts`, `src/inventory/{crud,embedText,search,list,index,client-workbook-new,client-workbook-safety,client-workbook-run}.ts`, `src/agents/finder/{tools,prompt,schema}.ts`, `src/kb/{crud,client-factsheets}.ts`, `src/audit/log.ts`, `src/firebase/admin.ts`, `app/[lang]/chat/{match-table.tsx,match-summaries.tsx,decode-structured-output.ts}`, `scripts/{reembed-projects,import-client-workbook,add-client-workbook-projects,fix-uat-location-and-type,backfill-kb-status}.ts`, `scripts/scrape-skool/{scrape,to-inventory}.ts` + README, `.gitignore`, `.planning/STATE.md`, quick-039/088/091/095/096/101/105/106/107 notes, `projects.export.json` (keys, status counts, hidden names only).
