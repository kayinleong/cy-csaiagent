---
status: complete
claim: quick-kayinleong-113
scope: data (Firestore `projects` vs the client sheet vs Skool). Code analysis is in RESEARCH-code.md.
researched: 2026-12-28
---

# quick-kayinleong-113: data research

## Sources and how fresh they are

| Source | What | Freshness |
|---|---|---|
| **Live Firestore** | `snapshot-inventory.ts` run today, writing to the scratchpad outside the repo. 93 projects, 89 active. | **LIVE, 2026-12-28.** Every Firestore figure below comes from this snapshot. |
| 14 Dec sync backup | `.planning/quick/quick-kayinleong-112/backups/2026-12-14T10-55-30-767Z.json` | Cross-check only. For the 4 target docs that already existed, the sync patched only `heat`, `skoolId`, `skoolSection` (plus `description` on Royal Suites). `priceValue`, `bedrooms` and `unitTypes` were not touched, and Royal Suites still matches the backup (`priceValue 630000`, `bedrooms 1`, 10 layouts). |
| Client sheet (normalized) | `.planning/quick/quick-kayinleong-112/recheck/client-sheet.normalized.json` (workbook sha `a2737226…`) | 14 Dec 2026 sheet. **The original `.xlsx` is not on disk.** The `~/Downloads/_D2 Project Info.xlsx` path cited by 112 no longer exists, so blank cells cannot be re-checked against the workbook. |
| Skool facts | `.planning/quick/quick-kayinleong-112/sync-config.json` (`creates[2]` = Serene) | 14 Dec 2026. |

**Note on the snapshot command:** `.env.local` does not exist in this checkout. The snapshot ran with `--env-file=.env`, the file 112's Undo commands use. I did not open it.

Schema facts used below:
- ProjectDoc `status: 'active' | 'sold_out' | 'hidden'` [VERIFIED: src/firebase/collections.ts:235].
- There is **no `aliases` field** on ProjectDoc. The live docs have none (union of all keys checked).
- UnitTypeEntry fields [VERIFIED: src/firebase/collections.ts:499-535]: `label`, `sizeSqft: number | null`, `bedrooms: number | null`, `priceMinRM` / `priceMaxRM: number | null` (NETT), `grossMinRM?` / `grossMaxRM?`, `raw`, `soldOut?: boolean`. The comment there says: "Absent means "not stated sold out", never "available"."
- The importer derives project-level fields from the layouts [VERIFIED: src/inventory/client-workbook.ts:765-777]:
  - `// R4. The smallest bedroom count of 1 or more (0 means a studio / unknown).` → `planned.bedrooms = Math.min(...beds)`;
  - `// R5. priceValue: the lowest stated price among the AVAILABLE final entries.`

So **project `bedrooms` is a minimum and `priceValue` is a "from" price. Neither describes a 3-bed unit.**

---

## 1. Damansara City Residency (DC Residensi): `UI9V4ibcLUMuYQkd5lQK`

| Field | Firestore (live) | Sheet (row 2–19, "Damansara City Residency (DC Residensi)") |
|---|---|---|
| name | `Damansara City Residency (DC Residensi)` | same (mapping `matchedBy: exact`) |
| status | `active` | — |
| area / locationText | `area: "Damansara Height"` (the sheet's own spelling, missing "s"); locationText "Pusat Bandar Damansara, Jalan Damanlela, Kuala Lumpur; …" | Area "Damansara Height" |
| priceValue / band / provenance | 1,200,000 / `above_1.2m` / `stated` (priceSource `client-workbook`) | lowest available nett, RM1.2mil (S1/S2) |
| bedrooms (project) | **1** (minimum over available layouts) | — |
| size range | 904–2,982 | — |
| tenure / VP | Freehold / `vpStatus true`, `vpDate 2017-01-01`; clientFacts.completion "Completion Date: 2017 — Ready to Move In" | Freehold; completed 2017 |
| heat | 3 | — |

3-bed layouts:

| Layout | Firestore | Sheet raw |
|---|---|---|
| Type C1, 2,077 sf, 3BR | `soldOut: true`, prices null | "Type C1: 2,077 Sqft \| 193 Sqm \| 3 Bedrooms + 1 \| Nett: Sold out" |
| Type E1, size null, 3BR | `soldOut: true`, prices null | "Type E1: size not confirmed \| 3 Bedrooms + 1+1 \| Nett: Sold out". Size held back: the sheet's 2,072 sf disagrees with its 251 sqm; the brochure says 2,702. |
| **Type E2, 2,982 sf, 3BR** | **no `soldOut`, prices null** | "Type E2: 2982 Sqft \| 277 Sqm \| 3 Bedroom + 1". **The Nett cell is blank: neither a price nor "Sold out".** |

Other layouts: S1/S2 (1BR, 904 sf) RM1.2–1.35mil available; A3 (1BR+1, 1,194 sf) RM1.36–1.46mil available. Every other A*/B* layout is sold out.

**Verdict for complaint 1: CODE, plus one small DATA gap.**
- The data cannot produce "not in D2 active inventory":
  - the doc is `active`;
  - its `name` literally contains "DC Residensi";
  - VP data (2017) exists for the earlier question.
- Likely code causes (see RESEARCH-code.md):
  - the budget gate drops it because `priceValue` 1.2M is over RM1m;
  - project `bedrooms` is 1;
  - the user typed "**damasara**", a misspelling that no stored text contains, so it only matches through normalisation or the embedding;
  - when a named project is filtered out, the model reports it as absent rather than "filtered out".
- **Data gap:** the sheet does not say E2 is sold out. In Firestore, E2 is "not stated sold out" with no price. To state "3-bed sold out" truthfully, E2 needs `soldOut: true`. The source for that is the owner's statement, not the sheet [ASSUMED until the owner confirms E2 specifically].

---

## 2. Pavilion Damansara Heights: Royal Suites(RC): `ggTnQ5DGqxlNBpYZwvhj`

| Field | Firestore (live) | Sheet (rows 50–59, "PDH: Royal Suites(RC)") |
|---|---|---|
| name | `Pavilion Damansara Heights: Royal Suites(RC)` | "PDH: Royal Suites(RC)" (mapping `variant`, plus Skool alias in sync-config) |
| status / area | `active` / `Damansara Heights` | Damansara Heights |
| priceValue / band | **630,000** / `500k_800k` (priceSource `client-workbook`) | lowest nett is Type S1 Suite, RM630k |
| bedrooms (project) | **1** (minimum: J1/J2/J4 are 1+1) | — |
| size range | 452–1,679 | — |
| tenure / VP | Freehold / `vpStatus false`, clientFacts.completion "Completion Date: Planned for 2029 (52 monhs)" | Freehold |

Layouts (Firestore, which matches the sheet's nett figures exactly):

| Layout | sf | bedrooms | Nett RM | sold out |
|---|---|---|---|---|
| Type S1 (Suite) | 452 | null | 630,000–959,000 | no |
| Type S2 (Suite) | 538 | null | 694,000–1,170,000 | no |
| Type J1 (1+1) | 635 | 1 | 956,000–1,400,000 | no |
| Type J2 (1+1) | 753 | 1 | 1,180,000–1,600,000 | no |
| Type J4 (1+1) | 850 | 1 | 1,240,000–1,770,000 | no |
| J3 (2) | 743 | 2 | 1,200,000–1,690,000 | no |
| M1 (2+1) | 1,119 | 2 | 1,730,000–2,350,000 | no |
| **M2 (3+1)** | **1,550** | **3** | **2,400,000–3,320,000** | no |
| DK1 (Dual Key) | 1,302 | null | 2,240,000–2,650,000 | no |
| DK2 (Dual Key) | 1,679 | null | 3,140,000–3,720,000 | no |

The gross column for every row is psf only ("RM 1.6k-2.3k psf") and was held back, so no `grossMinRM` is stored.

**Verdict for complaint 2: the DATA is correct; the CODE is wrong.**
- M2 is stored as `bedrooms: 3, priceMinRM: 2400000`, exactly the owner's "3+1, Type M2, 1,550 sqft, RM2.4mil".
- The RM630k shown is the project `priceValue`, which is the S1 *Suite* (bedrooms null).
- The Beds "1" is the project `bedrooms` minimum.
- The Finder must read the layout price for layouts with `bedrooms >= 3` when the lead asks for 3 bedrooms (→ M2 at RM2.4mil, over budget).
- **No data fix applies.** Raising `priceValue` would break every 1-bed and suite search.

---

## 3a. Exsim Project: `gmyjno668zbpf7wEoefH`

| Field | Firestore (live) | Sheet (row 114) | Skool |
|---|---|---|---|
| name / status | `Exsim Project` / `active` | name only, every cell empty (`unitMode: none`). The Developer cell was held back as a probable copy-paste from Southpoint. | "Project List: KL South", heat 1 |
| area / locationText | no `area`; "Multiple locations: KL South region including Old Klang Road, Bukit Jalil, **Damansara Empire**, KL City Centre, KL Metropolis, Bukit Ceylon; also Ipoh and Penang" | — | The write-up is an umbrella list of Exsim sub-projects, e.g. Paxtonz, D'Tessera, D'Terra and D'Clover (Damansara Empire), with Drive links. It states no prices. |
| priceValue / band / provenance | 0 / `price_unknown` / `unknown` | — | — |
| bedrooms / sizes / layouts | 0 / none / none | — | — |
| tenure | the literal string `"Unknown"` | — | — |

**Verdict: the DATA honestly reflects the sources (nothing is stated); the CODE is wrong.**
- Its only "Damansara" link is "Damansara Empire" inside a multi-location umbrella entry. It is a developer catalogue card, not one project.
- `priceBand 'price_unknown'` is documented as "never treat it as satisfying a budget bound" (collections.ts PRICE_BANDS comment), yet the Finder listed it as a budget match. That is code.
- Optional data hygiene, owner's call:
  - give it `propertyType`;
  - or narrow its `locationText`;
  - or hide it as a non-project card.
  - Not required for the fix.

## 3b. Serene Kwasa Damansara: `VxjrynUmZJgAAtgpHeMe` (created by 112 from Skool)

| Field | Firestore (live) | Sheet (row 259) | Skool evidence (sync-config `creates[2]`) |
|---|---|---|---|
| status / area | `active` / no `area`; locationText "Within Kwasa Damansara, Petaling Jaya" | name only, no cells | "Project List: Landed", heat 2 |
| priceValue / band / provenance | 0 / `price_unknown` / `unknown` | — | "no total price in the write-up (only booking fees RM50,000 / RM100,000), so 0 = unknown" |
| tenure | `Leasehold` | — | "Tenure: Leasehold" |
| bedrooms | **4** (the smallest layout) | — | "3-Storey Semi-D: … 4+1 / 5+1 bedrooms; 2-Storey Bungalow: … 6+1 bedrooms (smallest layout = 4)" |
| sizes | 4,798–8,667 | — | Semi-D 4,798–5,199; Bungalow 8,142–8,667 |
| unitTypes | none | — | — |

**Verdict: only the price is missing, and the source has none. The CODE is wrong to list it as a budget match.**
- Tenure, bedrooms and size **are** stored. If the table showed them blank, that is a rendering bug for RESEARCH-code.md.
- It is also not a 3-bed project: the smallest layout is 4+1 landed.
- No data fix is possible without a price from the developer.

---

## 4. Pavilion Damansara Heights: `hAAy2kb4t5Aigzmv7MPO`

| Field | Firestore (live) | Sheet (row 49) |
|---|---|---|
| name / status / area | `Pavilion Damansara Heights` / `active` / `Damansara Heights` | Damansara Heights |
| priceValue / band | 930,000 / `800k_1.2m` (priceSource `client-workbook`) | Phase 1 nett RM930k–6.4mil |
| **bedrooms (project)** | **0** ("unknown"). `bedrooms` is **not** in `clientWorkbookFields`. | — |
| size range | 605–2,803 (from the write-up: Windsor 614–1,831, Regent 605–1,878, Crown 2,303 & 2,803) | "Phase 1: 605-2803sqft" held back (a range, not one layout) |
| tenure / VP | Freehold / `vpStatus true`, `vpDate 2025-01-01` | Freehold, completed 2025 |
| unitTypes | one entry: `Phase 1`, sizeSqft null, **bedrooms null**, 930,000–6,400,000 | raw "Phase 1: size not confirmed \| 1 bedroom up to 4+1 bedroom \| Nett: RM 930k-6.4mil \| Gross not confirmed". Gross "RM 2k psf +" held back. |

**Verdict: DATA gap, made worse by a code limit.**
- The sheet states a bedroom *range* in a single row. The 096 parser rejects ranges by design (112 `c160895`), so the unit stores `bedrooms: null`. Importer rule R4 then finds no count of 1 or more and leaves project `bedrooms` at 0, which renders "—".
- A data fix can set `bedrooms: 1`. The table would then show "1", the same convention as Royal Suites and DC, but **not** "1 to 4+1".
- Showing a range needs code: render min–max, for example from layout bedrooms or a new max field. ProjectDoc has no bedroom-max field today.

---

## Other Damansara-area active projects with a 3-bed layout (live)

| Project (id) | area field | Project price / beds | 3-bed+ layouts (sf, BR, nett RM, sold out) |
|---|---|---|---|
| PDH: Imperial Residences RA (`WsCKdwpNCvFwHy5cHTH6`) | Damansara Height | 5,050,000 / 4 | All 4BR+: H1 3,380sf RM5.05–7.15mil; H2a 4,090sf RM6.12–8.13mil; H1A and H2 have no price; IR1 penthouse 5BR RM19.2mil. No 3BR. |
| Majestic @ Kiara Reserve (`ua17QmBD8hAzIEEiSzlk`) | *none*; locationText "Mont Kiara / Damansara Heights, KL North…" | 1,200,000 / 3 | "🏠 1,292" 1,292sf 3BR RM1.2mil (raw "🏠 1,292–1,496 sf \| 3+1 rooms \| From RM1.2M"); Villa B 2,800sf 3BR, B-2/B-3 2,960sf 3BR and B-3A 3,153sf 3BR have no price. Not from the sheet; only clientFacts came from the sheet. |
| Rafflesia @ Hill 2, 3 & 4 (`t384yiOBBy3lwLl3m28w`) | none; Damansara Perdana | 2,900,000 / 5 | 5BR only: RM3.717–4.217mil |
| DAYA Residence (`uIYSO5uCU40WD5kKEMi1`) | Kwasa Damansara | 2,600,000 / 6 | Layouts have bedrooms null (land sizes only) |
| The Cedar Damansara Heights (`tnWxI6GSEzsMM7uXaZT6`) | Damansara Heights | 2,946,200 / 0 | No layouts |
| One Eleven Menerung @ Bangsar (`LS3WGSiybvG85aMdGoVT`) | Bangsar ("between BSC & Pavilion Damansara Heights") | 1,920,000 / 2 | Type L 3,714sf 4BR RM6.4–6.6mil |
| Accent PJ (`Tg0VA12fHdK8vdZXPv6s`) | Petaling Jaya (not Damansara) | 0 psf_only RM900–950psf / 3 | B1/B2 1,574sf 3BR, C 1,165sf 3BR, A 1,880sf 4BR, all with no total price |

**Data-level answer to "3-bed under RM1m around Damansara":**
- **None.**
- No in-area layout with `bedrooms >= 3` has a nett price at or below RM1,000,000.
- Priced 3-bed options, cheapest first:
  - Majestic @ Kiara Reserve 3+1 from RM1.2mil, *if* Mont Kiara/Damansara Heights counts as in-area (its `area` is empty);
  - Royal Suites M2 3+1 RM2.4mil, the owner's expected "closest".
- **Open question for the owner:** should Majestic (1,292 sf 3+1 from RM1.2mil) be the "closest" instead of Royal Suites?

**"No price indicated" in-area candidates (for the owner's last question):**
- Serene Kwasa Damansara (landed 4+1 and up);
- Exsim Project (umbrella; Damansara Empire);
- DC Residensi Type E2 (3+1, 2,982 sf, Nett blank in the sheet; the owner says it is sold out).
- Nearby PJ, psf-only:
  - Accent PJ (RM900–950psf);
  - The Atera PJ (RM780–820psf);
  - 26 Araville PJ (unknown).

---

## Verdict list

| # | Complaint | Cause | Exact field facts |
|---|---|---|---|
| 1 | DC Residensi "not in active inventory" | **CODE** (gate or wording), plus a small **DATA** gap for "3-bed sold out" | `status: active`; name contains "DC Residensi"; `priceValue 1200000` (over RM1m); `bedrooms 1`; C1/E1 `soldOut: true`; **E2 (3BR, 2,982sf) has no `soldOut` and no price, because the sheet's Nett cell is blank** |
| 2 | Royal Suites shown at RM630k, Beds 1 | **CODE** (data correct) | `priceValue 630000` = Type S1 Suite (bedrooms null); `bedrooms 1` = min; **M2 `bedrooms 3`, `priceMinRM 2400000`, `priceMaxRM 3320000`, `sizeSqft 1550`** is stored correctly |
| 3 | Exsim and Serene listed with no price | **CODE** (data honestly has no price) | Both have `priceValue 0`, `priceBand 'price_unknown'`, `priceProvenance 'unknown'`. Exsim also has `tenure "Unknown"`, `bedrooms 0`, no sizes or layouts. Serene **does** have `tenure Leasehold`, `bedrooms 4`, sizes 4,798–8,667. |
| 4 | Pavilion DH Beds "—" | **DATA** gap (parser rejects ranges), plus **CODE** if a range must be shown | `bedrooms 0`; single layout `Phase 1` `bedrooms null`, raw "1 bedroom up to 4+1 bedroom" |

## Would a data fix alone work?

| # | Data fix alone? | Exact field changes (NOT applied) |
|---|---|---|
| 1 | **No.** The "not in inventory" wording is code. The fix only makes "3-bed sold out" true in data. | `projects/UI9V4ibcLUMuYQkd5lQK.unitTypes[label="Type E2"].soldOut = true`; prices stay null; `raw` = "Type E2: 2982 Sqft \| 277 Sqm \| 3 Bedroom + 1 \| kept from previous record: soldOut" (the importer's own form, so a re-import is a no-op).<br>`sizeMaxSqft 2982 → 1194`, the importer's R3 over available layouts.<br>Owner confirmation needed. |
| 2 | **No.** The data is already correct. | None. |
| 3 | **No.** No price exists in any source. | None required.<br>Optional, owner's call: Exsim `status: 'hidden'` or a narrowed `locationText` (re-embeds).<br>Serene needs a developer price before `priceValue` can be set. |
| 4 | **Partly.** The table shows "1", not "1 to 4+1". | `projects/hAAy2kb4t5Aigzmv7MPO.bedrooms: 0 → 1` (embedded field, so re-embed).<br>Optionally `unitTypes[label="Phase 1"].bedrooms: null → 1` so a layout-aware matcher can see it.<br>A true range needs code or a schema field. |

## Is there a safe runner for such a fix?

- **096 importer** (`scripts/import-client-workbook.ts`, `--apply --expect-plan`, backup into the gitignored 096 backups folder, re-read, audit, re-embed):
  - it only applies what the **sheet** says, and its `--holds` can only *withhold* sheet fields;
  - so it cannot set E2 `soldOut` or Pavilion `bedrooms` unless the client edits the sheet (E2 Nett → "Sold out"; Pavilion → per-bedroom rows).
  - **A hand-set E2 `soldOut` survives a sheet re-import** [VERIFIED: src/inventory/client-workbook.ts:560-568, 579]. The merge code reads:

    ```
    // soldOut: stated by the sheet, or kept only when the row states no availability.
    const statesAvailability =
      su.nettMinRM !== null || su.grossMinRM !== null || su.held.includes('Nett') || su.held.includes('Gross')
    ...
    else if (!statesAvailability && entry.soldOut === true) {
      soldOut = true
      kept.push('soldOut')
    ```

    The E2 sheet row has nett null, gross null and `held: []`, so the stored flag is kept.
  - Two side effects on the next re-import:
    - the importer rewrites `raw` to `` `${su.raw} | kept from previous record: soldOut` ``;
    - it recomputes `sizeMaxSqft` over available layouts only (R3, lines 755-763), so 2982 → 1194.

    To keep a later re-import from planning changes, the 113 patch should write those two values itself: `raw` = "Type E2: 2982 Sqft | 277 Sqm | 3 Bedroom + 1 | kept from previous record: soldOut" and `sizeMaxSqft: 1194`. `priceValue` (1.2M) and `bedrooms` (1) are unchanged by E2.
- **112 sync runner** (`scripts/sync-inventory-112.ts`): Skool fields only. Its planner says "a field the sheet owns (`clientWorkbookFields`) is never written from Skool" (`scripts/sync-inventory-112.plan.ts:32`). It is not suitable.
- **Best template:** `scripts/fix-uat-location-and-type.ts` plus `.plan.ts` (quick-kayinleong-098). It is a hand-authored per-field patch with the same guarantees:
  - dry run with fingerprint;
  - `--apply --expect-plan`;
  - backup before the first write;
  - re-read;
  - one audit row per write;
  - re-embed when an embedded field changes;
  - `--restore`.

  A 113 data patch should copy that pattern (2 docs, 2–3 fields). It should probably add `bedrooms` to Pavilion's `clientWorkbookFields` (or record its own provenance) so prose backfills leave it alone.

## Assumptions

| # | Claim | Risk if wrong |
|---|---|---|
| A1 | The owner's "3-bed sold out" covers Type E2. The sheet's blank Nett is not a pending price. | Marking E2 sold out could hide an available unit. Confirm with the owner. |
| ~~A2~~ | Resolved: a re-import keeps a hand-set E2 `soldOut` (client-workbook.ts:560-568). It rewrites `raw` and `sizeMaxSqft`, which the patch should pre-empt. | — |
| A3 | Majestic @ Kiara Reserve may count as "around Damansara". | It changes the expected "closest" answer: RM1.2mil vs Royal Suites RM2.4mil. |
