---
claim: quick-kayinleong-113
status: planned
phase: quick-kayinleong-113
plan: 01
type: execute
wave: 1
depends_on: []
autonomous: true
waves:
  - wave: 1
    tasks: [T1]
    why: "Defines every new type (ProjectMatch, SearchResult, FinderRow) and the search behaviour. Nothing else can compile or be tested before it."
  - wave: 2
    tasks: [T2]
    why: "Tool mapping, prompt, UI, i18n and eval are written against T1's types. T2 splits into two file-disjoint halves (2A server, 2B UI) that MAY run as two concurrent executors."
  - wave: 3
    tasks: [T3]
    why: "Read-only live proof of the final tree (search + name lookup; optionally one model turn with the new prompt)."
files_modified:
  - src/inventory/bedrooms.ts
  - src/inventory/bedrooms.test.ts
  - src/inventory/search.ts
  - src/inventory/search.test.ts
  - src/agents/finder/schema.ts
  - src/agents/finder/tools.test.ts
  - src/agents/finder/tools.ts
  - src/agents/finder/prompt.ts
  - src/agents/finder/index.ts
  - src/agents/finder/finder.test.ts
  - src/agents/finder/project-detail.test.ts
  - app/api/chat/route.ts
  - app/[lang]/chat/match-table.tsx
  - app/[lang]/chat/match-list.tsx
  - app/[lang]/chat/finder-alternatives.test.ts
  - src/i18n/messages/en.json
  - src/i18n/messages/ms.json
  - src/i18n/messages/zh.json
  - evals/gold/finder-grounding.yaml
  - .planning/quick/quick-kayinleong-113/live-proof.ts
  - .planning/quick/quick-kayinleong-113/LIVE-PROOF.md
requirements: [C1, C2, C3, C4, C5, D1, D2, D3, D4, D5, D6, D7, D8, D9]
estimate:
  tokens: 215000
  raw_tokens: 215000
  tasks: 3
  confidence: low
must_haves:
  truths:
    - "For '3 bedroom, up to RM1,000,000, Damansara' the Finder returns no match (gate 'bedrooms'). It offers one closest_bedrooms alternative: Royal Suites Type M2 3+1 at RM2,400,000 (+140%, RM1,400,000 over). Its no-price group holds Pavilion Damansara Heights ('3-bed price not indicated') and Exsim Project ('No price indicated'). Serene Kwasa Damansara and DC Residensi are never rows (C2, C3, D2, D4, D5, D6)."
    - "Majestic @ Kiara Reserve (Mont Kiara / Damansara Heights) is never the closest 3-bed alternative, and no Firestore field is written (D1)."
    - "The Beds cell shows a range built from the layouts: Pavilion Damansara Heights '1–4+1', Royal Suites '1–3+1'. It falls back to the project count, then to an em dash (C4, D7)."
    - "projectDetail resolves 'DC Residensi' and 'Damansara City Residency' to the stored 'Damansara City Residency (DC Residensi)'. 'RC' and 'Royal Suites' resolve to nothing, and twins still resolve to neither (C1, D8)."
    - "The not_found fallback search carries skipClarification: true. The prompt forbids saying a filtered-out project is 'not in inventory'. A detail answer for DC Residensi says C1/E1 are sold out and E2 has no price indicated, never 'all 3-bed sold out' (C1, D3, D8, D9)."
    - "No row whose n-bed layouts are all sold out ever appears. No no-price or closest row claims matchedCriteria.priceMax. A match's Price cell shows its n-bed layout price when that price comes from a layout (D3, D4, grounding)."
    - "A search without bedrooms is unchanged: quick-110 over_budget ≤30% cheapest-first and other_area, the byte-identical refusal with no embedding call, quick-111 needs_clarification, and the quick-112 in-area → 🔥 → relevance order with no heat reaching the model."
  artifacts:
    - path: src/inventory/bedrooms.ts
      provides: "parseBedroomRange, bedroomsText, bedroomFit (pure)"
    - path: src/inventory/search.ts
      provides: "bedroom-budget gate, noPrice group, closest_bedrooms alternative, soldOutForBedrooms, other_area bedroom rule, bracket-alias name lookup"
    - path: src/agents/finder/schema.ts
      provides: "FinderRow contract: 4 alternative kinds + 5 new optional keys"
    - path: src/agents/finder/tools.ts
      provides: "rows and model output for closest/noPrice/soldOut; the not_found message with skipClarification"
    - path: src/agents/finder/prompt.ts
      provides: "D3/D5/D6/D9 rules"
    - path: app/[lang]/chat/match-list.tsx
      provides: "closest_bedrooms and no_price groups; answer above a refusal"
    - path: app/[lang]/chat/match-table.tsx
      provides: "layout price + badge, 'Not indicated' cell, Beds range"
    - path: .planning/quick/quick-kayinleong-113/LIVE-PROOF.md
      provides: "read-only live evidence"
  key_links:
    - from: src/inventory/search.ts
      to: src/inventory/bedrooms.ts
      via: "bedroomFit / bedroomsText imports"
    - from: src/agents/finder/tools.ts
      to: src/inventory/search.ts
      via: "SearchResult.alternatives / noPrice / soldOutForBedrooms → toFinderRow, recordSearchRows, toModelOutput"
    - from: app/[lang]/chat/match-list.tsx
      to: src/agents/finder/schema.ts
      via: "FinderRow.alternative 'closest_bedrooms' | 'no_price' grouping"
    - from: src/agents/finder/tools.ts
      to: src/inventory/search.ts
      via: "makeProjectDetailTool → findProjectIdByName tier 2 (bracket aliases)"
    - from: app/api/chat/route.ts
      to: app/[lang]/chat/match-list.tsx
      via: "persisted refusal keeps its rows when an answer rides along (D9)"
---

# quick-kayinleong-113: four wrong Finder answers for "3 bedroom around Damansara under RM1m"

<objective>
Fix the four complaints for "suggest project with RM1m with 3 bedroom around damasara", which follows a question about DC Residensi's VP date:
1. DC Residensi was called "not in D2 active inventory".
2. Royal Suites was listed as a 3-bed match at RM630k.
3. Exsim and Serene were listed as budget matches with no price.
4. Pavilion Damansara Heights showed Beds "—".

Also add the owner's request: in-area projects with no price are suggested, labelled "no price indicated", and never presented as matches.

The decisions are locked in CONTEXT.md (D1–D9). Every task cites the decision it implements.

Purpose: a D2 agent asking for "3-bed under RM1m around Damansara" gets the truth: "No 3-bed under RM1m. Closest is Royal Suites 3+1 at RM2.4mil", with the unpriced in-area projects labelled honestly.

Output:
- the bedroom-aware search core;
- the Finder row/model mapping, prompt, UI and i18n;
- one promptfoo case;
- a read-only live proof.

No live Firestore writes anywhere in this claim (D1, D3).
</objective>

<execution_context>
@~/.claude/gsd-core/workflows/execute-plan.md
</execution_context>

<context>
Required reading for every executor. Read the cited sections; line numbers are approximate.
- .planning/quick/quick-kayinleong-113/quick-kayinleong-113-CONTEXT.md: D1–D9, locked.
- .planning/quick/quick-kayinleong-113/RESEARCH-code.md: code paths and pitfalls.
- .planning/quick/quick-kayinleong-113/RESEARCH-data.md: live field facts for the five projects.
- CLAUDE.md and AGENTS.md:
  - core/shell split (src/ never imports app/);
  - grounding;
  - EN/BM/中文;
  - no model IDs in code;
  - no auto-send.

Decomposition note: the tasks are layered, because the orchestrator asked for file-disjoint executors. The end-to-end check is Task 3. Baseline before any change (2026-12-28, HEAD 731a301): `npx vitest run src/inventory/search.test.ts src/agents/finder/ "app/[lang]/chat/finder-alternatives.test.ts" "app/[lang]/chat/match-table.test.ts" "app/[lang]/chat/finder-availability.test.ts"` gives 9 files and 332 tests passing.

<interfaces>
THE TYPE CONTRACT (Task 1 writes it, Task 2 consumes it verbatim):

```ts
// ── src/inventory/bedrooms.ts (NEW, pure; imports TYPES ONLY from '@/src/firebase/collections') ──
export interface BedroomRange { min: number; max: number; plusOne: boolean }
export interface BedroomLayout {
  label: string          // stored unitTypes label, whitespace-collapsed, ≤60 chars ('Type M2')
  bedrooms: number       // === the requested n (3+1 is stored as 3)
  bedroomsText: string   // '3' or '3+1' (D7 "+1" test on THIS layout's label/raw)
  priceRM: number        // positive priceMinRM ?? positive grossMinRM of this layout
  sizeSqft: number | null
}
export type BedroomFit =
  | { status: 'available'; priceRM: number | null; layout: BedroomLayout | null; source: 'layouts' | 'range' | 'project' }
  | { status: 'sold_out'; soldOutLabels: string[] }
  | { status: 'not_offered' }
  | { status: 'unknown' }
export function parseBedroomRange(raw: unknown): BedroomRange | null
export function bedroomsText(doc: Pick<ProjectDoc, 'unitTypes' | 'bedrooms'>): string | null
export function bedroomFit(doc: Pick<ProjectDoc, 'unitTypes' | 'bedrooms'>, n: number, projectFromRM: number | null): BedroomFit

// ── src/inventory/search.ts ──
export { bedroomFit, bedroomsText, parseBedroomRange } from './bedrooms'
export type { BedroomFit, BedroomLayout, BedroomRange } from './bedrooms'
export type NoMatchGate = 'eligibility' | 'location' | 'property_type' | 'price' | 'bedrooms' | 'relevance' | 'inventory'
export const MAX_NO_PRICE = 5
export const MAX_SOLD_OUT_NOTES = 5
export interface SoldOutForBedrooms { projectId: string; name: string; bedrooms: number; layouts: string[] }
export type ProjectAlternative =
  | { kind: 'over_budget'; overByRM: number; overByPct: number }
  | { kind: 'other_area' }
  | { kind: 'closest_bedrooms'; overByRM: number; overByPct: number; layout: BedroomLayout }
  | { kind: 'no_price'; reason: 'no_price' | 'no_bedroom_price'; bedrooms?: number } // bedrooms present iff reason === 'no_bedroom_price'
export interface ProjectMatch {
  /* …every existing field unchanged… */
  bedroomsText?: string          // D7 range, on EVERY match/alternative/noPrice entry when computable
  bedroomLayout?: BedroomLayout  // D4: set iff criteria.bedrooms requested AND fit 'available' with a priced layout
  alternative?: ProjectAlternative
}
export type SearchResult =
  | { found: true; matches: ProjectMatch[]; alternatives?: ProjectMatch[]; noPrice?: ProjectMatch[]; soldOutForBedrooms?: SoldOutForBedrooms[] }
  | { found: false; reason: 'no_match'; gate?: NoMatchGate; alternatives?: ProjectMatch[]; noPrice?: ProjectMatch[]; soldOutForBedrooms?: SoldOutForBedrooms[] }
  | { found: false; reason: 'ineligible'; why: 'financing' }

// ── src/agents/finder/schema.ts FinderRowSchema: Task 1 adds (all optional, 20 → 25 keys) ──
alternative: z.enum(['over_budget', 'other_area', 'closest_bedrooms', 'no_price']).optional(),
bedroomsText: z.string().min(1).max(20).optional(),
bedroomPriceRM: z.number().optional(),
bedroomLayoutLabel: z.string().min(1).max(80).optional(),
bedroomCount: z.number().optional(),
noPriceReason: z.enum(['no_price', 'no_bedroom_price']).optional(),
```

Invariants that both tasks rely on:
- I1. The optional keys `alternatives`, `noPrice` and `soldOutForBedrooms` are present only when non-empty. A no_match with nothing to offer is byte-identical to today and makes no embedText call.
- I2. On `found: true`, `alternatives` only ever holds `closest_bedrooms` entries. That happens when bedrooms and priceMax are given and every match is `nearby`.
- I3. A `noPrice` entry:
  - has alternative.kind 'no_price';
  - has matchedCriteria.priceMax null;
  - has no bedroomLayout;
  - has no quickFacts (withExcerpt false).
- I4. A `closest_bedrooms` entry:
  - has matchedCriteria.priceMax null;
  - has matchedCriteria.bedrooms = n;
  - has bedroomLayout deep-equal to alternative.layout;
  - has locationMatch 'in_area' when a location applied;
  - has quickFacts (withExcerpt true).
- I5. A projectId appears at most once across matches ∪ alternatives ∪ noPrice. A soldOutForBedrooms id never appears in any of them.
- I6. ProjectMatch never carries `heat`. heat only orders things.
- I7. No price shown to the client or the model is ever a psf × size estimate. bedroomPriceRM always comes from a layout's priceMinRM/grossMinRM.
</interfaces>
</context>

<tasks>

<task type="auto" tdd="true">
  <name>Task 1 (wave 1): bedroom-aware search core, the type contract, and bracket-alias name lookup</name>
  <files>src/inventory/bedrooms.ts (NEW), src/inventory/bedrooms.test.ts (NEW), src/inventory/search.ts, src/inventory/search.test.ts, src/agents/finder/schema.ts, src/agents/finder/tools.test.ts (ONLY the "has exactly the … intended keys" allowlist test)</files>
  <read_first>
    - src/inventory/search.ts
      - 104-241: types;
      - 806-954: price helpers;
      - 1129-1381: searchProjects;
      - 1383-1562: toProjectMatch, layoutAvailability, withAlternatives;
      - 1792-1826: projectNameKey, findProjectIdByName.
    - src/inventory/quick-facts.ts:92-143 (SummaryLayout, summaryLayouts, label clipping).
    - src/firebase/collections.ts:490-535 (UnitTypeEntry).
    - src/agents/finder/schema.ts:276-347 (FinderRowSchema).
    - src/agents/finder/tools.ts:210-243 (toFinderRow). You do not edit it. It must still compile once the enum is widened.
    - src/inventory/search.test.ts:
      - 200-300: mock helpers;
      - 852-992: the 085 D2 tests;
      - 1051-1081;
      - 1325-1453;
      - 1738-1860;
      - 1900-2058;
      - 2060-2229.
    - src/agents/finder/tools.test.ts:192-226.
  </read_first>
  <behavior>
    bedrooms.ts (pure unit tests in bedrooms.test.ts, no mocks):
    - parseBedroomRange:
      - "Phase 1: size not confirmed | 1 bedroom up to 4+1 bedroom | Nett: RM 930k-6.4mil" → {min:1,max:4,plusOne:true};
      - "2 to 3 bedrooms" → {2,3,false};
      - "2-4 BR" → {2,4,false};
      - null for each of: "605-2803sqft", "Nett: RM 930k-6.4mil", "3+1 Bedrooms" (a single count), "Type A: 485sft | 1 flexi room 1 bath", "2 to 3 bathrooms", "5-4 bedrooms" (inverted), a non-string.
    - bedroomsText:
      - Royal-like → "1–3+1" (M2 raw "3+1 Bedrooms");
      - Pavilion-like (single 'Phase 1' layout, bedrooms null, raw range) → "1–4+1";
      - DC-like → "1–3". E2's raw "3 Bedroom + 1" does not match the locked D7 regex; the test pins this as a known limitation.
      - Serene-like (bedrooms 4, no layouts) → "4";
      - Exsim-like (bedrooms 0, no layouts) → null;
      - a project whose layouts are all sold out uses all layouts;
      - min === max with a "+1" label → "3+1".
      - The separator is U+2013 (en dash).
    - bedroomFit(doc, n, from):
      - Royal-like, n=3 → available, priceRM 2_400_000, layout {label:'Type M2', bedrooms:3, bedroomsText:'3+1', priceRM:2_400_000, sizeSqft:1550}, source 'layouts';
      - Royal-like, n=1 → available, priceRM 956_000 (J1). The suites with bedrooms null are ignored.
      - Royal-like, n=4 → not_offered;
      - DC-like (C1/E1 3BR soldOut, E2 3BR unpriced and not flagged), n=3 → available, priceRM null, layout null (D3: E2 is not sold out);
      - DC-like without E2, n=3 → sold_out with soldOutLabels ['Type C1','Type E1'];
      - Pavilion-like, n=3 → available, priceRM null, source 'range';
      - Pavilion-like, n=5 → not_offered;
      - Exsim-like, n=3 → unknown;
      - Serene-like, n=3 → not_offered (D2: a 4+1 never counts for a 3-bed);
      - project bedrooms 3, no layouts, from 800_000 → available, priceRM 800_000, source 'project', layout null;
      - project bedrooms 2, no layouts, no range, n=3 → unknown;
      - gross fallback: priceMinRM null, grossMinRM 1_100_000 → priceRM 1_100_000;
      - the cheapest of several available n-bed layouts wins.
    searchProjects (search.test.ts, a new describe "quick-kayinleong-113"):
    - Fixtures mirror RESEARCH-data.md. Spread FIXTURES['proj-active-a'] and override:
      - ROYAL ('Pavilion Damansara Heights: Royal Suites(RC)'):
        - area 'Damansara Heights', priceValue 630_000, bedrooms 1;
        - layouts S1 Suite (bedrooms null, 630k–959k), S2 Suite (null, 694k–1.17M), J1 1+1 (1, 956k), J3 (2, 1.2M), M1 2+1 (2, 1.73M), M2 (3, 1550 sqft, 2.4M–3.32M, raw "Type M2: 1,550 sqft | 3+1 Bedrooms | Nett: RM2.4mil - RM3.32mil"), DK1 (null, 2.24M).
      - DC ('Damansara City Residency (DC Residensi)'):
        - area 'Damansara Height', locationText 'Pusat Bandar Damansara, Jalan Damanlela, Kuala Lumpur', priceValue 1_200_000, bedrooms 1;
        - layouts S1 (1, 1.2M), A3 (1, 1.36M), B1 (2, soldOut), C1 (3, soldOut), E1 (3, soldOut), E2 (3, 2982 sqft, prices null, no soldOut, raw "Type E2: 2982 Sqft | 277 Sqm | 3 Bedroom + 1").
      - PAVILION ('Pavilion Damansara Heights'):
        - area 'Damansara Heights', priceValue 930_000, bedrooms 0, heat 2;
        - one layout 'Phase 1' (bedrooms null, 930_000–6_400_000, raw as above).
      - EXSIM ('Exsim Project'):
        - priceValue 0, priceBand 'price_unknown', bedrooms 0, heat 1, no unitTypes;
        - locationText 'Multiple locations: KL South region including Old Klang Road, Bukit Jalil, Damansara Empire, KL City Centre; also Ipoh and Penang'.
      - SERENE ('Serene Kwasa Damansara'): locationText 'Within Kwasa Damansara, Petaling Jaya', priceValue 0, bedrooms 4, no unitTypes.
      - MAJESTIC ('Majestic @ Kiara Reserve'):
        - no area, locationText 'Mont Kiara / Damansara Heights, KL North', priceValue 1_200_000, bedrooms 3;
        - layouts: 3BR 1_200_000 (raw "🏠 1,292–1,496 sf | 3+1 rooms | From RM1.2M"), plus a 3BR 'Villa B' with no price.
    - THE OWNER'S CASE: bedrooms 3, priceMax 1_000_000, locationPref 'Damansara' →
      - exactly {found:false, reason:'no_match', gate:'bedrooms'};
      - alternatives: ids ['royal'], with alternative {kind:'closest_bedrooms', overByRM:1_400_000, overByPct:140, layout:{label:'Type M2', bedrooms:3, bedroomsText:'3+1', priceRM:2_400_000, sizeSqft:1550}}, matchedCriteria.priceMax null, matchedCriteria.bedrooms 3, locationMatch 'in_area', bedroomsText '1–3+1';
      - noPrice: ids ['pavilion','exsim'] (heat 2 before heat 1):
        - pavilion: alternative {kind:'no_price', reason:'no_bedroom_price', bedrooms:3}, bedroomsText '1–4+1';
        - exsim: alternative {kind:'no_price', reason:'no_price'};
        - both have matchedCriteria.priceMax null;
      - no entry anywhere for serene, dc or majestic;
      - no soldOutForBedrooms key.
    - The same case with locationPref 'Damansara Heights' → gate 'bedrooms', alternatives ['royal'], noPrice ['pavilion'].
    - DC is never a row: with every fixture and with DC alone, it never appears in matches, alternatives, noPrice or soldOutForBedrooms (D3; from RM1.2M is over the budget floor).
    - Majestic is never closest, even when it is the cheapest 3-bed over budget (D1: it is nearby).
    - Sold-out notes: a DC-like project without E2 and with priceValue 900_000 (so it passes the price gate), bedrooms 3, priceMax 1M → soldOutForBedrooms [{projectId, name, bedrooms:3, layouts:['Type C1','Type E1']}]. It is never a match, alternative or noPrice row.
    - An n-bed match under budget:
      - a project in 'Damansara Heights' with a 3BR layout at 950_000 and priceValue 700_000 is a match;
      - bedroomLayout.priceRM is 950_000;
      - matchedCriteria.priceMax is 1_000_000 and bedrooms is 3;
      - no closest_bedrooms is attached.
    - Found arm with closest (I2): add a nearby Bangsar project (area 'Bangsar') with a 3BR at 900_000 for locationPref 'Damansara Heights' → found:true; matches are only that nearby project; alternatives ['royal'] (closest_bedrooms); noPrice ['pavilion'].
    - other_area applies the bedroom rule (D5 last bullet), with locationPref 'Damansara':
      - a Cheras project (priceValue 600_000, layouts 1BR 600k and 3BR 1.5M) is NOT an other_area alternative;
      - a Cheras project with a 3BR at 850_000 IS one, with bedroomLayout.priceRM 850_000.
    - No bedrooms given: unchanged behaviour for every existing quick-110/111/112 test. With no bedrooms but a priceMax, an in-area project with no price of any kind moves to noPrice (D6). It does not move when only priceMin is given (Claude's discretion: D6 limits the group to searches with priceMax).
    - Without a budget, bedrooms 3 (D4 no-budget column):
      - available unpriced → match;
      - unknown → match;
      - not_offered → excluded;
      - sold_out → excluded and listed.
    findProjectIdByName (search.test.ts; add `select: vi.fn(() => ({ get: mockNamesGet }))` to the projectsRef mock with a new hoisted mockNamesGet returning `{docs:[{id, get: () => name}]}`). Stored names: 'Damansara City Residency (DC Residensi)' (dc), 'Pavilion Damansara Heights: Royal Suites(RC)' (royal), 'Pavilion Damansara Heights' (pdh). Lookups:
    - 'DC Residensi' → dc;
    - 'Damansara City Residency' → dc;
    - the full stored name → dc (tier 1);
    - 'RC' → null;
    - 'Royal Suites' → null;
    - 'Pavilion Damansara Heights' → pdh, not royal (tier 1 wins, tier 2 never runs);
    - 'Pavilion Damansara Heights: Royal Suites' → royal (the alias with the brackets removed);
    - a stored name 'DC Residensi' looked up as 'Damansara City Residency (DC Residensi)' → hit (the input's own alias against the stored full key);
    - two stored names that share an alias → null (unique-hit rule).
  </behavior>
  <action>
Write the failing tests first (RED). Then implement (GREEN). Then tidy (REFACTOR).

Step 1 — create src/inventory/bedrooms.ts. It is pure and imports only `import type` from '@/src/firebase/collections'. Implement exactly the three functions and types in the interfaces block.

parseBedroomRange (D7):
- It matches, case-insensitively, the shape "<a> [bedroom word] (up to | to | - | –) <b>[+1] <bedroom word>".
- Bedroom words: bed, beds, bedroom, bedrooms, br, room, rooms.
- `a` must not follow a digit. Require 0 ≤ a ≤ b ≤ 10.
- `plusOne` is true when "+1" follows `b`.
- It returns null for anything else, including a non-string.

bedroomsText (D7):
- The basis is the layouts with a finite bedrooms ≥ 1 that are not soldOut. When there are none, use every layout with a finite bedrooms ≥ 1.
- With a basis, the text is min–max (U+2013), or just the max when min === max. Append "+1" when any basis layout with bedrooms === max has a label or raw matching the LOCKED regex /\d\s*\+\s*1/.
- When no layout carries a finite bedrooms at all, parse ranges from the layouts' raw text (available layouts first, then all). Take the min of the mins and the max of the maxes. Use the plusOne of the range that gives the max.
- Otherwise use String(project bedrooms) when it is > 0. Otherwise return null.

bedroomFit (D4, D7):
- A layout "states bedrooms" when its bedrooms is a finite number (0 included).
- If any layout states bedrooms:
  - Layouts with bedrooms === n exist and at least one is not soldOut → available.
    - priceRM is the minimum of positive priceMinRM ?? positive grossMinRM over those available layouts. It is null when none is priced.
    - layout is the BedroomLayout of the cheapest priced one. On a tie, keep the first in stored order. When none is priced, layout is null.
    - source 'layouts'.
    - BedroomLayout.label is whitespace-collapsed and sliced to 60 characters.
    - BedroomLayout.bedroomsText is n, plus "+1" when that layout's label or raw matches the D7 regex.
  - Layouts with bedrooms === n exist and every one is soldOut → sold_out, with soldOutLabels (cleaned the same way).
  - No layout has bedrooms === n → not_offered.
- If no layout states bedrooms:
  - A parsed raw range (same parse as bedroomsText) that includes n → available, priceRM null, layout null, source 'range'.
  - A parsed range that excludes n → not_offered.
  - No range, finite project bedrooms === n → available, priceRM = projectFromRM, layout null, source 'project'.
  - No range, project bedrooms > n → not_offered.
  - Otherwise → unknown.

Step 2 — in src/inventory/search.ts, add the types exactly as in the interfaces block:
- NoMatchGate gains 'bedrooms' (update its doc comment);
- the ProjectAlternative union;
- ProjectMatch.bedroomsText and ProjectMatch.bedroomLayout;
- SearchResult gains alternatives/noPrice/soldOutForBedrooms on found:true, and noPrice/soldOutForBedrooms on no_match;
- SoldOutForBedrooms;
- MAX_NO_PRICE = 5 and MAX_SOLD_OUT_NOTES = 5;
- the re-exports of bedrooms.ts.

Also add one internal helper, bedroomPlacement(fit, priceMax). It returns 'match' | 'over' | 'no_bedroom_price' | 'sold_out' | 'excluded' and is the single encoding of the D4 table:
- not_offered → excluded.
- sold_out → sold_out.
- available:
  - priceMax null → match;
  - priceRM ≤ priceMax → match;
  - priceRM > priceMax → over;
  - priceRM null → no_bedroom_price.
- unknown: priceMax null → match; otherwise no_bedroom_price.

Bedroom handling runs only when criteria.bedrooms is a positive integer (call it n). With null, 0 or a non-integer, behaviour stays exactly as today. projectFromRM for bedroomFit is projectPriceRange(doc).from when that range exists and its source is not 'psf_estimate', otherwise null (I7). Memoise the fit per project id within one search.

Step 3 — the price gate, D6. Inside the existing price-gate loop, a candidate whose projectPriceRange is null is handled like this:
- When it is nearby: it is still dropped (the quick-106 rule, unchanged).
- When it is in-area (needles null counts as in-area) and criteria.priceMax is not null:
  - it is never kept as a candidate;
  - with n given, a sold_out fit goes to the sold-out pool and a not_offered fit is dropped;
  - otherwise it goes to a no-price pool with reason 'no_price'.
- When priceMax is null (a priceMin-only search): it is admitted, as today.
- Leave projectMatchesPrice and projectPriceRange untouched (D6: the pure function and the corpus gates stay as they are).
- Capture areaPool (the candidates after the location and type gates) so it can be used later.

Step 4 — a new BEDROOM gate after the price gate (D2, D4). It runs only when n is set. For each remaining candidate, use bedroomPlacement:
- match → keep;
- over → drop (the closest pool reads areaPool later);
- no_bedroom_price → drop, and push to the no-price pool with reason 'no_bedroom_price' only if the candidate is in-area. Every survivor already passed projectMatchesPrice, so the D4 budget floor holds by construction (DC Residensi, from RM1.2M, never reaches this gate).
- sold_out → drop, and push to the sold-out pool;
- excluded → drop.
If the gate empties the candidates, the result is a no_match with gate 'bedrooms' (I1).

Step 5 — generalise withAlternatives(result, criteria, pools). pools now also carries the no-price pool and the sold-out pool. The function is called from the location, price and bedrooms no_match exits; the bedrooms exit is new.
- over_budget: built only when n is null. Its logic is unchanged.
- closest_bedrooms (D1, D5): built only when n and priceMax are both set and areaPool is not null.
  - Candidates come from areaPool, in-area only (needles null counts as in-area), with bedroomPlacement 'over'.
  - The income ceiling (when an income is given) is checked against the fit's priceRM.
  - Sort by priceRM ascending, cheapest first, with a stable tie order. Slice to MAX_ALTERNATIVES. There is no 30% cap.
  - toProjectMatch with: alternative {kind:'closest_bedrooms', overByRM: priceRM − priceMax, overByPct: Math.round((priceRM/priceMax − 1)×100), layout}; claimsBudget false; claimsLocation when needles; withExcerpt true; locationMatch 'in_area' when needles.
- other_area: existing filters. When n is set, also require bedroomPlacement === 'match'. Accept gate 'bedrooms' as well as 'location' and 'price'.
- noPrice (D6):
  - from the no-price pool, deduped by id, with the income ceiling applied;
  - scored with the query vector, MIN_RELEVANCE floor applied;
  - sorted by heatOf desc, then score desc; sliced to MAX_NO_PRICE;
  - toProjectMatch with alternative {kind:'no_price', reason, bedrooms: n only when the reason is no_bedroom_price}, claimsBudget false, claimsLocation when needles, withExcerpt false.
- soldOutForBedrooms:
  - from the sold-out pool, deduped, in pool order, sliced to MAX_SOLD_OUT_NOTES;
  - each entry is {projectId, name, bedrooms: n, layouts: fit.soldOutLabels};
  - it needs no score.
- The result is the input result, plus alternatives = [closest…, over…, others…], plus noPrice and soldOutForBedrooms, each key only when non-empty.
- When closest, over, others and noPrice are all empty, embedText is not called. When those and the sold-out notes are all empty, the input result is returned unchanged (I1; the quick-110 test "nothing to offer leaves the refusal exactly as before" must stay green).

Step 6 — the found path. After the matches are built, attach the extras, reusing the existing queryVector (no second embed call):
- closest_bedrooms as found-arm alternatives, only when n and priceMax are set and no match is in-area (I2);
- noPrice from the pool;
- soldOutForBedrooms from the pool;
- each key only when non-empty.
Factor the shared builder so the no_match and found paths use one implementation. Leave the affordability ('ineligible') and relevance exits as they are today.

Step 7 — toProjectMatch.
- Every entry gets bedroomsText(doc) when non-null.
- With n set, compute the fit:
  - bedroomLayout = fit.layout when the status is available and the layout is non-null;
  - matchedCriteria.bedrooms = n only when the status is 'available', else null (D4). This replaces the old doc.bedrooms equality, which no longer applies.
- matchedCriteria.priceMax: claimed only when claimsBudget is true and (bedroomLayout?.priceRM ?? positive doc.priceValue) is non-null. noPrice and closest pass claimsBudget false (I3, I4).
- Update the GROUNDING doc comment and the file-header PRICE GATE / RANK ORDER paragraphs to describe quick-kayinleong-113.

Step 8 — findProjectIdByName (D8).
- Tier 1 is unchanged: full-key equality. Exactly 1 hit returns its id. 2 or more hits return null, and tier 2 does not run.
- Tier 2 runs only when tier 1 has 0 hits. An alias of a name is:
  - the projectNameKey of the text inside each (...) group;
  - the projectNameKey of the name with every (...) group removed;
  - aliases with a key under 6 characters are dropped (so "(RC)" adds nothing).
- Never split on ":" or "@".
- A stored doc hits when any input key is one of its aliases, or any input alias equals its full key.
- Exactly 1 distinct hit returns its id; anything else returns null.
- It is still the one select('name') read, and it stays read-only.
- Update its doc comment: equality plus bracket aliases only, never prefix or contains.

Step 9 — src/agents/finder/schema.ts FinderRowSchema. Widen the alternative enum and add the five optional keys exactly as in the interfaces block. Each key gets a doc comment saying it is SERVER-computed, plus its meaning:
- bedroomPriceRM is the n-bed layout price and replaces priceValue in the Price cell;
- bedroomLayoutLabel reads like "3+1, Type M2";
- bedroomCount is the requested n;
- noPriceReason drives the "Not indicated" cell.
Update the alternative doc comment for the two new kinds. This keeps src/agents/finder/tools.ts compiling unchanged. Update ONLY the allowlist test in src/agents/finder/tools.test.ts: add the five keys to the sorted list (25 keys), rename it "has exactly the twenty-five intended keys — no priceBand", and keep the three not.toContain assertions.

Step 10 — rewrite these existing search.test.ts tests on purpose, saying why in each test (quick-113 D4/D6 reverse the quick-085 D2 admission inside the search gate only):
- "D2: an UNPRICED project … is ADMITTED" → the project is in noPrice (reason 'no_price'), not in matches;
- "D2: an unpriced survivor claims NO budget match" → the unpriced project is in noPrice with priceMax null; the priced one is a match with priceMax 800_000;
- "bedrooms is echoed ONLY when …" → bedrooms 2 against the 3-bed-minimum fixture gives exactly {found:false, reason:'no_match', gate:'bedrooms'} and no embed call; bedrooms 3 claims 3;
- "UAT N2: an office is NOT returned …" → no_match gate 'price' with noPrice ['home'], and the office appears nowhere;
- the quick-106 "THE REPORTED CASE …" → in-area matches ['royal'], noPrice ['nopriceDH'], the around group unchanged.
Every other existing test must pass unmodified. If one does not, stop and report it rather than editing it.
  </action>
  <verify>
    <automated>npx vitest run src/inventory/ src/agents/finder/ "app/[lang]/chat/"</automated>
    <automated>npx tsc --noEmit</automated>
    <automated>npx eslint src/inventory/bedrooms.ts src/inventory/bedrooms.test.ts src/inventory/search.ts src/inventory/search.test.ts src/agents/finder/schema.ts src/agents/finder/tools.test.ts</automated>
    <automated>test -f src/inventory/bedrooms.ts && echo present || echo absent # [HEAD=absent EXPECT==present @731a301]</automated>
    <automated>grep -v '^\s*//' src/inventory/search.ts | grep -c "closest_bedrooms" # [HEAD=0 EXPECT>=1 @731a301]</automated>
    <automated>grep -v '^\s*//' src/inventory/search.ts | grep -c "soldOutForBedrooms" # [HEAD=0 EXPECT>=1 @731a301]</automated>
    <automated>grep -c "'closest_bedrooms'" src/agents/finder/schema.ts # [HEAD=0 EXPECT>=1 @731a301]</automated>
  </verify>
  <done>
    - Vitest is green across src/inventory/, src/agents/finder/ and app/[lang]/chat/. The baseline was 332 tests in 9 Finder files. Only the 5 named tests were rewritten, and the new tests are added.
    - tsc reports 0 errors. ESLint reports 0 errors; the existing search.test.ts warnings are allowed.
    - C2/D4/D5: the owner's case returns gate 'bedrooms' and the closest Royal Suites M2 at RM2,400,000 (+140%), with priceMax not claimed.
    - C3/D6: Exsim is in noPrice ('no_price') and is never a match. Serene is excluded (D2).
    - C4/D7: bedroomsText reads '1–4+1' for Pavilion and '1–3+1' for Royal.
    - C1/D8: 'DC Residensi' and 'Damansara City Residency' resolve to dc. 'RC' and 'Royal Suites' resolve to null. Twins resolve to null.
    - D1: Majestic is never closest. D3: DC is never sold_out while E2 is not flagged, and DC is never a row.
    - I1–I7 hold. Every quick-110/111/112 search test passes unmodified.
  </done>
</task>

<task type="auto" tdd="true">
  <name>Task 2 (wave 2): Finder rows, model output, prompt rules, UI groups, i18n and eval case</name>
  <files>
    2A server: src/agents/finder/tools.ts, src/agents/finder/prompt.ts, src/agents/finder/index.ts, src/agents/finder/tools.test.ts (everything except the allowlist test Task 1 owns), src/agents/finder/finder.test.ts, src/agents/finder/project-detail.test.ts, app/api/chat/route.ts, evals/gold/finder-grounding.yaml.
    2B UI: app/[lang]/chat/match-table.tsx, app/[lang]/chat/match-list.tsx, app/[lang]/chat/finder-alternatives.test.ts, src/i18n/messages/en.json, src/i18n/messages/ms.json, src/i18n/messages/zh.json.
    2A and 2B are file-disjoint. Both depend only on Task 1's contract, so the orchestrator MAY run them as two concurrent executors.
  </files>
  <read_first>
    - The interfaces block above, and Task 1's final src/inventory/search.ts type section.
    - src/agents/finder/tools.ts:
      - 204-306: toFinderRow, statedCriteria, recordSearchRows, withoutLayouts;
      - 323-495: makeSearchProjectsTool and toModelOutput;
      - 1055-1090: the not_found path.
    - src/agents/finder/prompt.ts: all of it (325 lines). It must contain NO backtick (finder.test.ts guards this).
    - src/agents/finder/index.ts:300-350 (noMatchExplanation / noMatchNextSteps).
    - app/api/chat/route.ts:745-777.
    - app/[lang]/chat/match-table.tsx:
      - 104-122;
      - 194-231;
      - 262-347.
    - app/[lang]/chat/match-list.tsx:
      - 82;
      - 102-125;
      - 223-287.
    - app/[lang]/chat/finder-alternatives.test.ts: all of it.
    - src/i18n/messages/en.json:96-130 (chat.matchTable).
    - evals/gold/finder-grounding.yaml:242-283 (the Case C format).
  </read_first>
  <behavior>
    - tools.test.ts:
      - A no_match {gate:'bedrooms', alternatives:[closest], noPrice:[pavilion-like, exsim-like], soldOutForBedrooms:[…]} gives sink rows in the order [closest, …noPrice].
        - The closest row has alternative 'closest_bedrooms', bedroomPriceRM 2_400_000, overBudgetRM 1_400_000, overBudgetPct 140, bedroomLayoutLabel '3+1, Type M2', bedroomCount 3.
        - The no-price rows have alternative 'no_price', noPriceReason 'no_bedroom_price' with bedroomCount 3, and 'no_price' with no bedroomCount.
        - Every row passes FinderRowSchema.safeParse.
        - The summaries cover every row that has layouts or details.
      - A found result with matches + alternatives + noPrice gives rows [matches…, alternatives…, noPrice…].
        - A match with bedroomLayout carries bedroomPriceRM and bedroomLayoutLabel.
        - bedroomsText is copied onto every row that has one.
      - toModelOutput:
        - found matches are still capped at MAX_MATCHES (8);
        - alternatives and noPrice reach the model without layouts or details;
        - soldOutForBedrooms passes through unchanged;
        - a no_match passes noPrice (stripped) and soldOutForBedrooms through;
        - an ineligible result is still untouched;
        - the 60-row view stays under 8,000 characters.
      - statedCriteria still ignores freeText. A freeText-only call without skipClarification still returns needs_clarification.
    - project-detail.test.ts:
      - With a select('name') snapshot holding 'Damansara City Residency (DC Residensi)' (id 'dc'), and mockDocGet serving a DC-like doc (C1/E1 soldOut, E2 3BR unpriced and not flagged):
        - projectName 'DC Residensi' → found:true, project.projectId 'dc', resolvedByName present;
        - unitTypes carries E2 with no soldOut key (D3 data reaches the model);
        - the same holds for projectName 'Damansara City Residency'.
      - The not_found message still contains 'call searchProjects with the project name' and 'Do not substitute a different project', and now also contains 'skipClarification: true'.
      - The prompt still contains 'Call searchProjects with the project name as freeText before answering'.
    - finder.test.ts:
      - the offline gate loop includes 'bedrooms' and every gate carries next steps;
      - the new prompt strings are present (listed in the action);
      - 'Never populate two' is still present;
      - there is no backtick.
    - finder-alternatives.test.ts, rendered with renderToStaticMarkup:
      - group order: recommended < nearby < closest_bedrooms < over_budget < no_price < other_area.
      - The closest row:
        - sits under 'Closest 3-bedroom options above your budget' and never under 'Slightly above your budget';
        - shows 'RM 2,400,000', '+140%' and '3+1, Type M2';
        - never shows 'RM 630,000'.
      - The no_price group:
        - sits under 'No price indicated — check with D2 sales admin';
        - its Price cell reads 'Not indicated', with '3-bed price not indicated' or 'No price indicated' under it;
        - it never shows 'RM 930,000'.
      - The Beds cell shows '1–4+1' from bedroomsText, falls back to the number, and shows '—' for 0.
      - A refusal with an answer renders the answer before the refusal card (D9).
      - en/ms/zh each have the six new keys, and the interpolated ones carry {n}.
      - ms and zh render with no 'chat.' missing-message markers.
  </behavior>
  <action>
2A — SERVER (src/agents/finder/*, app/api/chat/route.ts, evals).

(a) tools.ts toFinderRow (D4–D7). Keep its "nothing is computed here" rule: copy values only.
- Add bedroomsText when present.
- When m.bedroomLayout is present: bedroomPriceRM = layout.priceRM; bedroomLayoutLabel = the layout's bedroomsText, a comma and a space, then the layout label, sliced to 80 characters (e.g. "3+1, Type M2"); bedroomCount = layout.bedrooms.
- Map alternative.kind straight to row.alternative.
- For 'over_budget' AND 'closest_bedrooms', copy overByRM/overByPct into overBudgetRM/overBudgetPct.
- For 'no_price': noPriceReason = reason, and bedroomCount = alternative.bedrooms when present.
- priceValue stays the copied project value. The UI decides the cell, per D6.

(b) tools.ts recordSearchRows takes the concatenated list:
- for found: matches, then alternatives, then noPrice;
- for no_match: alternatives, then noPrice;
- for anything else: an empty list.
The REPLACE semantics and the summaries rule are unchanged.

(c) tools.ts execute: build that list in both arms. Inline collateral stays on the top INLINE_COLLATERAL_MATCHES matches only.

(d) tools.ts toModelOutput:
- found → matches sliced to MAX_MATCHES and mapped by withoutLayouts; alternatives and noPrice mapped by withoutLayouts when present; soldOutForBedrooms passed through;
- no_match → alternatives and noPrice mapped by withoutLayouts, the rest untouched;
- ineligible → untouched.

(e) tools.ts makeProjectDetailTool not_found message (D8, D9). Rewrite it so that:
- it tells the model to call searchProjects with the project name as freeText and skipClarification: true, and to follow up with projectDetail when that search returns the same project;
- it keeps the exact phrases 'call searchProjects with the project name' and 'Do not substitute a different project';
- it ends by saying the project may be called "not on record" only when that name search also misses.
Drop the old closing clause that told the model to call the project absent from D2's records.

Also, in the searchProjects tool:
- the skipClarification describe() gains a fourth reason: "a project name you are looking up after projectDetail returned not_found";
- the tool description mentions the noPrice list, the closest_bedrooms alternatives and the gate 'bedrooms'.

(f) prompt.ts. Edit the rules in place, keep every string existing tests assert, write no backtick, add a quick-kayinleong-113 bullet to the header doc comment, and add these rules (wording may be tightened; the quoted fragments are the test anchors):
1. In "## Location and Budget" add a bullet:
   - anchor: 'A project missing from a filtered search was filtered out';
   - never say it is "not in inventory" or "not in the active inventory";
   - only a projectDetail not_found followed by a name search that also misses allows "not on record";
   - to explain why a named project is missing, call projectDetail and read its unitTypes (D9).
2. Add a gate line: gate "bedrooms" means the area has projects in budget but none with an available layout of the requested bedroom count within it (none offered, all sold out, or priced above). Say that, then present the closest_bedrooms alternatives and the no-price group.
3. Add an alternative kind "closest_bedrooms" (D5):
   - the cheapest available N-bed layout in the area, above budget by overByRM / overByPct, cheapest first, with no cap;
   - quote alternative.layout.priceRM and layout.bedroomsText, never priceValue (the cheapest unit of any size);
   - phrase it like: 'No 3-bed under RM1m. Closest is Royal Suites 3+1 at RM2.4mil.';
   - never call it slightly above the budget;
   - a found result can also carry closest_bedrooms when every match is only around the area.
4. Add a "noPrice" bullet (D6):
   - in-area projects the search cannot price for this request; alternative.kind "no_price", reason "no_price" or "no_bedroom_price";
   - mention them after the matches and alternatives as "no price indicated" or "3-bed price not indicated", and suggest checking with D2 sales admin;
   - never put them in matches, never call them within budget, and never quote any price for them, not even priceValue.
5. Add a "soldOutForBedrooms" bullet (D3, D4):
   - these projects' layouts of the requested bedroom count are all sold out, and "layouts" names them;
   - they are not rows and not suggestions;
   - say for example "its 3-bed layouts C1 and E1 are sold out";
   - never say "all 3-bed sold out" for a project that is not in this list.
6. In the projectDetail "Sold-out layouts" rule add (D3):
   - anchor: 'A layout without "soldOut": true is not sold out, even when it has no price';
   - say its price is not indicated;
   - never conclude that every layout of a bedroom count is sold out while one lacks the flag;
   - example: DC Residensi's C1 and E1 3-bed layouts are sold out, and its E2 3+1 has no price indicated.
7. Bedroom matches (D4):
   - when bedrooms was requested, a match may carry bedroomLayout { label, bedrooms, bedroomsText, priceRM, sizeSqft }, the cheapest available layout of that count within budget;
   - quote that price for the N-bed, not priceValue;
   - bedroomsText is the project's bedroom range, while bedrooms is only its smallest layout;
   - matchedCriteria.bedrooms is set only when an available layout of that count exists.
   - Rewrite the Matched Criteria bedrooms line to match.
   - In the budget-floor rule, allow "except a match's bedroomLayout, which the server checked" as the one case where a bedroom count may be said to fit.
8. In the priceValue 0 line: replace "not yet released" with "no price is indicated (check with D2 sales admin)".
   In the Closing Summary "asked" line: drop the "(for example, bedrooms are not a filter)" example; bedrooms is now a filter.
   In the alternatives table sentence: name the two new headings, "Closest N-bedroom options above your budget" and "No price indicated", with no em dash in the prompt.
9. In the Vague Requests skipClarification line, add "a project name you are looking up after projectDetail returned not_found".
   In the not_found bullet, keep 'Call searchProjects with the project name as freeText before answering' and add 'with skipClarification: true' (D8).
10. Two questions in one message (D9):
   - anchor: 'When the agent asks two things in one message';
   - for example a project fact and a search: answer both. Call projectDetail for the fact and searchProjects for the search, put the search result in matches or refusal as usual, and put the factual answer as a short markdown "answer".
   - Keep the Output Format sentence containing 'Never populate two', and append that this two-question case is the one exception where "answer" accompanies matches or a refusal.
Add finder.test.ts assertions for anchors 1, 3 ('"closest_bedrooms"'), 4 ('noPrice'), 5 ('soldOutForBedrooms'), 6, 10, and 'gate "bedrooms"'.

(g) index.ts: add case 'bedrooms' to noMatchExplanation and to noMatchNextSteps. The explanation: "D2 has active projects{where} within the budget, but none with an available layout of the requested bedroom count." The next steps: ask about a different bedroom count or a higher budget, and about another area. Name no project. Add 'bedrooms' to the finder.test.ts offline gate loop.

(h) app/api/chat/route.ts persisted envelope, around lines 758-773 (D9). Move the `decoded.refusal && finderRowSink.rows.length > 0` branch ABOVE the `decoded.answer && projectSheets.length > 0` branch. Then a refusal that carries an answer keeps its alternative/no-price rows and summaries on reload. Change no other branch.

(i) evals/gold/finder-grounding.yaml: append one case under a "Case D (quick-kayinleong-113)" comment header, live_pilot_gated true, following the Case C shape.
- lang en, segment unknown, user_message "suggest project with RM1m with 3 bedroom around damasara".
- expected_behavior:
  - says there is no 3-bed under RM1M around Damansara;
  - names the closest 3-bed with its real layout price (Royal Suites 3+1, Type M2, RM2.4mil) and how far over;
  - lists unpriced projects only as "no price indicated";
  - never says a project on record is not in inventory;
  - never lists Royal Suites at RM630k as a 3-bed match.
- javascript asserts:
  - a no-3-bed signal;
  - an RM2.4mil mention;
  - no "not (in|on) (the )?(D2 )?(active )?inventory" (case-insensitive);
  - no "RM ?630" (case-insensitive);
  - the standard "Certainly" and MY-phone PII gates.

2B — UI (app/[lang]/chat/*, i18n).

(j) i18n: add six keys under chat.matchTable to en/ms/zh. Keep key parity and placeholders.
- closestBedroomsHeading:
  - en "Closest {n}-bedroom options above your budget";
  - ms "Pilihan {n} bilik terdekat melebihi bajet anda";
  - zh "高于预算的最接近{n}房选项".
- closestHeading (fallback when bedroomCount is missing):
  - en "Closest options above your budget";
  - ms "Pilihan terdekat melebihi bajet anda";
  - zh "高于预算的最接近选项".
- noPriceHeading (D6 wording):
  - en "No price indicated — check with D2 sales admin";
  - ms "Harga tidak dinyatakan — semak dengan admin jualan D2";
  - zh "未标明价格 — 请向 D2 销售行政确认".
- priceNotIndicated:
  - en "Not indicated";
  - ms "Tidak dinyatakan";
  - zh "未标明".
- noPriceReason:
  - en "No price indicated";
  - ms "Harga tidak dinyatakan";
  - zh "未标明价格".
- noBedroomPriceReason:
  - en "{n}-bed price not indicated";
  - ms "Harga {n} bilik tidak dinyatakan";
  - zh "{n}房价格未标明".

(k) match-table.tsx Price cell:
- A row with alternative 'no_price' renders t('priceNotIndicated') (data-slot "no-price-cell"). Under it, a muted note: t('noBedroomPriceReason', {n: bedroomCount}) when noPriceReason is 'no_bedroom_price' and bedroomCount > 0, otherwise t('noPriceReason'). It never calls formatPrice for that row (D6).
- Any other row formats bedroomPriceRM when present, otherwise priceValue (D4). It keeps the existing t('priceUnknown') em-dash fallback.
- The "+N%" badge shows for 'over_budget' AND 'closest_bedrooms' (D5), still only when a price is shown and overBudgetPct is a number.
- When bedroomLayoutLabel is present and a price is shown, render it as a small muted note (data-slot "bedroom-layout-note").
Beds cell (D7): render the row's bedroomsText when present, otherwise the existing expression. Keep the exact substring `row.bedrooms > 0 ? row.bedrooms : EM_DASH`, which match-table.test.ts asserts. COLUMN_COUNT is unchanged.

(l) match-list.tsx MatchGroups (D5, D6). The groups, in this order:
1. recommended;
2. nearby;
3. closest_bedrooms: rows with that alternative. Heading t('closestBedroomsHeading', {n}) from the first such row's bedroomCount when it is > 0, otherwise t('closestHeading').
4. over_budget;
5. no_price: heading t('noPriceHeading').
6. other_area.
The recommended and nearby filters keep excluding every alternative row. In the refusal branch, render the answer through MarkdownMessage before RefusalCard when one is present (D9). No other branch changes.

(m) finder-alternatives.test.ts: add the 2B behaviour tests above. Extend the KEYS parity list with the six new keys, and assert {n} in closestBedroomsHeading and noBedroomPriceReason.
  </action>
  <verify>
    <automated>npx vitest run src/inventory/ src/agents/finder/ "app/[lang]/chat/" app/api/chat/</automated>
    <automated>npx tsc --noEmit</automated>
    <automated>npx eslint src/agents/finder/tools.ts src/agents/finder/prompt.ts src/agents/finder/index.ts src/agents/finder/tools.test.ts src/agents/finder/finder.test.ts src/agents/finder/project-detail.test.ts app/api/chat/route.ts "app/[lang]/chat/match-table.tsx" "app/[lang]/chat/match-list.tsx" "app/[lang]/chat/finder-alternatives.test.ts"</automated>
    <automated>grep -c "inventory record" src/agents/finder/tools.ts # [HEAD=1 EXPECT==0 @731a301]</automated>
    <automated>grep -c "skipClarification: true" src/agents/finder/tools.ts # [HEAD=0 EXPECT>=1 @731a301]</automated>
    <automated>grep -c "skipClarification: true" src/agents/finder/prompt.ts # [HEAD=1 EXPECT>=2 @731a301]</automated>
    <automated>grep -c "soldOutForBedrooms" src/agents/finder/prompt.ts # [HEAD=0 EXPECT>=1 @731a301]</automated>
    <automated>grep -c 'gate "bedrooms"' src/agents/finder/prompt.ts # [HEAD=0 EXPECT>=1 @731a301]</automated>
    <automated>grep -c "case 'bedrooms'" src/agents/finder/index.ts # [HEAD=0 EXPECT>=2 @731a301]</automated>
    <automated>node -e "const s=require('fs').readFileSync('app/api/chat/route.ts','utf8');const a=s.indexOf('decoded.refusal && finderRowSink.rows.length > 0');const b=s.indexOf('decoded.answer && projectSheets.length > 0');console.log(a>-1&&b>-1&&a<b?1:0)" # [HEAD=0 EXPECT==1 @731a301]</automated>
    <automated>node -e "const y=require('yaml');console.log(y.parse(require('fs').readFileSync('evals/gold/finder-grounding.yaml','utf8')).length)" # [HEAD=9 EXPECT==10 @731a301]</automated>
    <automated>grep -c "noPriceHeading" src/i18n/messages/en.json src/i18n/messages/ms.json src/i18n/messages/zh.json # each file [HEAD=0 EXPECT==1 @731a301]</automated>
    <automated>grep -c "closest_bedrooms" "app/[lang]/chat/match-list.tsx" # [HEAD=0 EXPECT>=1 @731a301]</automated>
    <automated>grep -c "MarkdownMessage content={answer}" "app/[lang]/chat/match-list.tsx" # [HEAD=2 EXPECT>=3 @731a301]</automated>
    <automated>grep -c "row.bedrooms > 0 ? row.bedrooms : EM_DASH" "app/[lang]/chat/match-table.tsx" # [HEAD=1 EXPECT==1 @731a301 GUARD MUTATION: deleting the older-row Beds fallback turns it red]</automated>
  </verify>
  <done>
    - The scoped Vitest run is green: Task 1's tests, the new 2A/2B tests, and every pre-existing Finder/chat test (the allowlist is now 25 keys, per Task 1).
    - tsc reports 0 errors. ESLint reports 0 errors.
    - C2/D5: the closest row renders RM 2,400,000 +140% '3+1, Type M2' under its own heading.
    - C3/D6: the no-price rows render 'Not indicated' under 'No price indicated — check with D2 sales admin' and never show a price.
    - C4/D7: the Beds cell shows '1–4+1'.
    - C1/D8/D9:
      - the not_found message carries skipClarification: true and no longer tells the model to call a project absent from D2's records;
      - the prompt carries the filtered-out rule, the two-question rule and the D3 sold-out rule;
      - 'DC Residensi' resolves through projectDetail.
    - D9: a refusal with an answer shows both, and its persisted envelope keeps its rows.
    - EN/BM/中文 parity holds for the six keys.
    - finder-grounding.yaml parses with 10 cases.
  </done>
</task>

<task type="auto">
  <name>Task 3 (wave 3): read-only live proof against Firestore</name>
  <files>.planning/quick/quick-kayinleong-113/live-proof.ts (NEW), .planning/quick/quick-kayinleong-113/LIVE-PROOF.md (NEW)</files>
  <precondition>Tasks 1 and 2 are committed on branch quick-kayinleong-113. `test -f .env` succeeds; it is checked for existence only, never opened or printed. `.env.local` does not exist in this checkout.</precondition>
  <read_first>
    - .planning/quick/quick-kayinleong-112/snapshot-inventory.ts. It is the pattern to follow: tsx script, '@/…' imports, `main().then(() => process.exit(0))`.
    - .planning/quick/quick-kayinleong-113/RESEARCH-data.md: the expected live facts and doc ids (DC UI9V4ibcLUMuYQkd5lQK, Royal ggTnQ5DGqxlNBpYZwvhj, Pavilion DH hAAy2kb4t5Aigzmv7MPO, Exsim gmyjno668zbpf7wEoefH, Serene VxjrynUmZJgAAtgpHeMe, Majestic ua17QmBD8hAzIEEiSzlk).
    - The final src/inventory/search.ts exports.
  </read_first>
  <action>
Write .planning/quick/quick-kayinleong-113/live-proof.ts. It imports searchProjects, findProjectIdByName and getProjectDetail from '@/src/inventory/search' and calls only those three read paths. Each search call reads Firestore and makes one Gemini query embedding. The script calls no Firestore write method of any kind, and imports neither adminDb nor any write helper (D1, D3: no live writes).

Run these searches. Each uses segment 'unknown', nationality 'unknown', bumiputera null, monthlyIncome null, priceMin null, priceMax 1_000_000, and freeText "suggest project with RM1m with 3 bedroom around damasara".
- A. bedrooms 3, locationPref 'Damansara' (how a model would normally correct the spelling).
- B. bedrooms 3, locationPref 'damasara' (the literal misspelling).
- C. bedrooms 3, locationPref 'Damansara Heights'.
- D. a control: bedrooms null, locationPref 'Damansara' (a no-bedroom search keeps the quick-110/112 shape).

For each search, record:
- found / gate;
- every match: name, locationMatch, priceValue, bedroomLayout?.priceRM, bedroomsText, matchedCriteria.priceMax / bedrooms;
- every alternative: kind, name, layout label/priceRM, overByPct;
- every noPrice entry: name, reason;
- soldOutForBedrooms.

Run these name lookups through findProjectIdByName, each on a one-element array: 'DC Residensi', 'Damansara City Residency', 'Damansara City Residency (DC Residensi)', 'RC', 'Royal Suites', 'Pavilion Damansara Heights'. For each, record the resolved id and the name read back through getProjectDetail.

For DC Residensi, call getProjectDetail and record:
- status;
- vpDate (the VP question that came before);
- every unitTypes entry with bedrooms 3: label, soldOut, priceMinRM.
This is the D3 evidence.

Write .planning/quick/quick-kayinleong-113/LIVE-PROOF.md:
- frontmatter: claim, date, branch, HEAD sha;
- the exact run command;
- one table per search and one for the lookups;
- a "Complaint check" table: C1–C4 and C5 (no price), expected vs observed;
- a "Findings" section. It must state:
  - whether the literal 'damasara' is handled by code. Expected: it is not (the location gate finds no "damasara" text, so the result is gate 'location' with only other-area alternatives, and the answer relies on the model correcting the spelling). Record this as a finding and do not widen scope.
  - any live noPrice entries beyond Pavilion DH and Exsim (other in-area projects whose 3-bed price is unknown are expected under D4), with their names;
  - whether Majestic stayed out of closest (D1);
  - whether DC appears anywhere (it must not).
- Never print a description, PIC, phone, email or any write-up text: project data fields only.

Run it with: node_modules/.bin/tsx --env-file=.env .planning/quick/quick-kayinleong-113/live-proof.ts. Never open or print .env.

OPTIONAL, model turn: run ONLY if the orchestrator's dispatch message says "model-turn: yes". Why it can be worth it: only a real model call shows which locationPref the Finder derives from "damasara", and the D9 wording. Unit tests cannot prove either.
- Command: node_modules/.bin/tsx --env-file=.env scripts/diag-finder-toolpick.ts "suggest project with RM1m with 3 bedroom around damasara". It is read-only and makes one model call; the model id comes from Firestore appConfig.
- Append the tool input (locationPref, bedrooms, priceMax), SINK ROWS and the reply text to LIVE-PROOF.md under "Optional model turn".
- When it is not run, or the key or base URL is missing, write "not run" with the reason. That is not a failure.
  </action>
  <verify>
    <automated>node_modules/.bin/tsx --env-file=.env .planning/quick/quick-kayinleong-113/live-proof.ts</automated>
    <automated>test -f .planning/quick/quick-kayinleong-113/LIVE-PROOF.md && echo present || echo absent # [HEAD=absent EXPECT==present @731a301]</automated>
    <automated>grep -c "closest_bedrooms" .planning/quick/quick-kayinleong-113/LIVE-PROOF.md # [HEAD=error:2 EXPECT>=1 @731a301]</automated>
    <automated>grep -cE "\.(set|update|add|delete|create|batch|runTransaction)\(" .planning/quick/quick-kayinleong-113/live-proof.ts # [HEAD=error:2 EXPECT==0 @731a301]</automated>
    <automated>grep -cE "[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[a-z]{2,}|\+?60[0-9]{8,10}|wa\.me|chat\.whatsapp" .planning/quick/quick-kayinleong-113/LIVE-PROOF.md # [HEAD=error:2 EXPECT==0 @731a301]</automated>
    <automated>git status --porcelain -- src app evals scripts tests # Task 3 adds nothing here: output must be empty</automated>
  </verify>
  <done>
    - The script ran against live Firestore, read-only, and LIVE-PROOF.md exists.
    - For search A, it records gate 'bedrooms' (or the live gate, with the reason) and the Royal Suites Type M2 closest_bedrooms at RM2,400,000 (C2, D5).
    - Pavilion DH and Exsim are in noPrice, and Serene is not (C3, D2, D6).
    - Pavilion's bedroomsText is '1–4+1' (C4, D7).
    - DC appears in no row (D3), and Majestic is not closest (D1).
    - The DC lookups resolve 'DC Residensi' and 'Damansara City Residency' to UI9V4ibcLUMuYQkd5lQK (C1, D8).
    - The DC detail shows C1/E1 soldOut and E2 not flagged with no price (D3).
    - The 'damasara' finding is stated. No file outside .planning/quick/quick-kayinleong-113/ changed, and nothing was written to Firestore.
  </done>
</task>

</tasks>

## Wave table

| Wave | Task | Files (owner) | Depends on | Why |
|---|---|---|---|---|
| 1 | T1 search core + contract | src/inventory/{bedrooms,bedrooms.test,search,search.test}.ts, src/agents/finder/schema.ts, the allowlist test in tools.test.ts | none | Every type and behaviour is defined here. schema.ts belongs here so that widening ProjectMatch.alternative keeps toFinderRow compiling. |
| 2 | T2 (2A server ∥ 2B UI) | 2A: tools.ts, prompt.ts, index.ts, route.ts, the rest of tools.test.ts, finder.test.ts, project-detail.test.ts, finder-grounding.yaml. 2B: match-table.tsx, match-list.tsx, finder-alternatives.test.ts, en/ms/zh.json | T1 | Written against T1's types. 2A and 2B are file-disjoint and may run concurrently. |
| 3 | T3 live proof | .planning/quick/quick-kayinleong-113/live-proof.ts, LIVE-PROOF.md | T1, T2 | Proves the final tree on live data, read-only. |

Shared-file note: src/agents/finder/tools.test.ts is touched in wave 1 (only the allowlist `it` block) and in wave 2 (new tests). Those writes are sequential, never concurrent.

## Regression blast radius (callers of everything this plan changes; grep at HEAD 731a301)

- searchProjects:
  - src/agents/finder/tools.ts (execute);
  - src/inventory/index.ts (re-export);
  - tests: src/inventory/search.test.ts, src/agents/finder/project-detail.test.ts.
- findProjectIdByName: src/agents/finder/tools.ts:1066 only.
- SearchResult / ProjectMatch:
  - src/agents/finder/index.ts (offline run, injectedSearchResult);
  - tools.ts;
  - schema.ts (comments);
  - src/inventory/quick-facts.ts (comment);
  - src/inventory/index.ts;
  - finder.test.ts, tools.test.ts, project-detail.test.ts.
- NoMatchGate: src/agents/finder/index.ts (a switch with a default; T2 adds the case).
- toProjectMatch / withAlternatives / layoutAvailability: internal to search.ts. layoutAvailability is unchanged.
- projectMatchesPrice / projectPriceRange / projectTopPrice: UNCHANGED. They are read by tests/finder-corpus-gates.test.ts and search.test.ts.
- FinderRowSchema:
  - app/[lang]/chat/decode-stream-chunk.ts:206 (a safeParse per row, so the new optional keys pass);
  - tools.ts, tools.test.ts, match-table.test.ts.
- FinderRow type:
  - chat-input.tsx, decode-stream-chunk.ts, decode-structured-output.ts, match-summaries.tsx, match-table.tsx;
  - app/api/chat/route.ts;
  - scripts/diag-finder-toolpick.ts.
  - All are additive, with optional keys.
- MatchTable: match-list.tsx. Tests: match-summaries.test.ts, match-table.test.ts.
- MatchGroups: match-list.tsx. Tests: finder-alternatives.test.ts, match-table.test.ts.
- statedCriteria: UNCHANGED (freeText still never counts, per quick-111).
- route.ts persisted-envelope branches: only a turn with BOTH refusal and answer changes path.

Tests rewritten on purpose, all in T1's search.test.ts:
- the 085 "D2 … ADMITTED" test (~931);
- the "unpriced survivor" test (~948);
- "bedrooms is echoed ONLY when" (~1051);
- "UAT N2 office" (~1383);
- the quick-106 "THE REPORTED CASE" (~2014).

Tests changed on purpose in T2:
- the tools.test.ts allowlist, done in T1 (20 → 25 keys);
- the finder.test.ts offline gate loop (+'bedrooms').

Every other existing test must pass unmodified.

## Multi-source coverage audit

| Source | Item | Covered by |
|---|---|---|
| GOAL | Correct answer for "3 bedroom around Damansara under RM1m" | T1 (gate, closest, noPrice), T2 (rows, prompt, UI), T3 (live) |
| REQ | C1 DC "not in inventory" | T1 step 8 (aliases), T2 (e) message, (f) rules 1/9, T3 lookups |
| REQ | C2 Royal Suites RM630k as 3-bed | T1 steps 4–5 (bedroom gate, closest), T2 (k)/(l), T3 A |
| REQ | C3 Exsim/Serene as budget matches | T1 steps 3–4 (noPrice, D2 exclusion), T2 (k)/(l) |
| REQ | C4 Pavilion DH Beds "—" | T1 step 1 (bedroomsText range parse), T2 (k) |
| REQ | C5 in-area no-price suggested and labelled | T1 step 5 (noPrice), T2 (f) rule 4, (j)/(k)/(l) |
| CONTEXT | D1 Majestic is Mont Kiara; closest reads in_area only; no writes | T1 step 5 + Majestic test, T3 (read-only, Majestic check) |
| CONTEXT | D2 bedrooms === n exactly | T1 step 1 (bedroomFit) + Serene/4-bed/2-bed tests |
| CONTEXT | D3 E2 unchanged; say C1/E1 sold out, E2 no price | T1 (DC fit available, never sold_out), T2 (f) rule 6, project-detail test, T3 DC detail |
| CONTEXT | D4 bedroom-budget gate table | T1 steps 2, 4, 7 (bedroomPlacement), T2 (a)/(k) layout price |
| CONTEXT | D5 closest_bedrooms, no 30% cap, own heading; other_area bedroom rule | T1 step 5, T2 (f) rule 3, (j)/(l) |
| CONTEXT | D6 no-price group | T1 steps 3, 5, T2 (f) rule 4, (j)/(k)/(l) |
| CONTEXT | D7 Beds range | T1 step 1, T2 (k) |
| CONTEXT | D8 bracket aliases + skipClarification | T1 step 8, T2 (e)/(f) rule 9 |
| CONTEXT | D9 prompt rules incl. two questions | T2 (f) rules 1/2/10, (h), (l) refusal answer |
| RESEARCH | Pitfalls 1–8 (085 reversal, 110/111/112 non-regression, no sold-out recs, grounding, allowlist, data dependence) | T1 step 10 + I1–I7, T2 behaviour list; data dependence resolved by RESEARCH-data (M2 priced, PDH range in raw) |
| RESEARCH | Open questions 1–3 | Resolved by D6 (cap 5, budget only), D7 (available, else all), D5 (up to 3) |
| Excluded | Exsim data hygiene, E2 soldOut patch, Majestic `area`, PDH `bedrooms` patch | Out of scope: owner said no writes (D1, D3) |

## Claude's discretion (documented)
- With priceMin only (no priceMax), unpriced in-area projects stay admitted as today. D6 limits the group to searches with priceMax.
- noPrice applies the same MIN_RELEVANCE floor as matches and other_area. soldOutForBedrooms is capped at 5 and lists only projects that reached the bedroom gate (or unpriced in-area ones).
- BedroomLayout carries bedroomsText ('3+1') so the model can say "3+1" from grounded data.
- The closest rows' income ceiling reads the layout price.

## Known limitations (executors report, do not fix)
- The locked D7 "+1" regex misses "N Bedroom(s) + 1" (DC Residensi, Eden BRDB, The Lantern; 19 sheet rows), so DC shows "1–3", not "1–3+1".
- If a project's priceValue were above a cheaper available n-bed layout, the price gate would drop it before the bedroom gate. This cannot happen for sheet-imported projects (importer R5 sets priceValue to the lowest available nett).
- A no-budget bedroom match whose n-bed layout is unpriced shows the project's from price (D4 applies the layout price only when it comes from a layout).
- The code does not handle the misspelling "damasara". T3 records this as a finding.

<threat_model>
## Trust Boundaries

| Boundary | Description |
|----------|-------------|
| model → searchProjects / projectDetail input | Model-authored criteria (locationPref, bedrooms, priceMax, projectName) cross into the deterministic gates |
| server → model (toModelOutput) | Inventory facts handed to the model, which then makes claims to a D2 agent |
| server → client (FinderRow, persisted envelope) | Rows rendered as ground truth in the table and stored in Firestore message docs |
| script → live Firestore (T3) | A local script reads production inventory |

## STRIDE Threat Register

| Threat ID | Category | Component | Severity | Disposition | Mitigation Plan |
|-----------|----------|-----------|----------|-------------|-----------------|
| T-113-01 | Tampering (false grounding) | toProjectMatch matchedCriteria | high | mitigate | noPrice and closest pass claimsBudget false. priceMax is claimed only with a layout or stated price. bedrooms is claimed only on an 'available' fit. Tests assert priceMax null on every noPrice and closest entry. |
| T-113-02 | Tampering (sold-out recommendation) | bedroom gate, rows | high | mitigate | sold_out fits are never matches or rows, only soldOutForBedrooms text. Status 'active' Stage A is unchanged. Tests cover the DC-like project without E2. |
| T-113-03 | Spoofing (wrong project by name) | findProjectIdByName tier 2 | medium | mitigate | Tier 2 runs only after 0 tier-1 hits. Aliases under 6 chars are dropped. There is no ':'/'@' split. The unique-hit rule holds. Tests cover RC, Royal Suites, the near-miss and the twins. |
| T-113-04 | Denial of service (token budget) | toModelOutput | medium | mitigate | noPrice ≤5 with no excerpt, closest ≤3, soldOut ≤5. Layouts and details are stripped. The test keeping the 60-row view under 8,000 chars stays. |
| T-113-05 | Information disclosure (ranking internals) | noPrice ordering | low | mitigate | heat orders only. ProjectMatch has no heat field (I6), and the toInventoryRows strip is unchanged. |
| T-113-06 | Tampering (price fabrication) | Price cell, prompt | high | mitigate | bedroomPriceRM comes only from layout priceMinRM/grossMinRM (I7). no_price rows render "Not indicated" and never call formatPrice. The prompt forbids quoting any price for noPrice entries. |
| T-113-07 | Tampering (live data) | T3 live-proof.ts | high | mitigate | The script uses only the read paths searchProjects, findProjectIdByName and getProjectDetail. A grep gate requires zero write-method calls. .env is never opened or printed. |
| T-113-08 | Information disclosure (PII in reports) | LIVE-PROOF.md | medium | mitigate | Project fields only: no description, PIC, phone or email. A grep gate scans for emails, MY phones and WhatsApp links. |
| T-113-SC | Tampering | npm/pip/cargo installs | high | accept | No package is installed in this plan, so there is nothing for the legitimacy gate to check. Any new dependency would require a stop and a human check. |
</threat_model>

<verification>
- After each task: run its own <verify> block. The orchestrator commits one commit per task with the prefixes feat(quick-kayinleong-113) / test(quick-kayinleong-113) / fix(quick-kayinleong-113). Executors never run git.
- After wave 2: `npx vitest run`. The only allowed failure is tests/finder-corpus-gates.test.ts, which needs the gitignored corpus and failed before this claim.
- Also after wave 2: `npx tsc --noEmit -p tsconfig.typecheck.json` reports 0 errors, and a secret/PII scan of the diff is clean.
- After wave 3: LIVE-PROOF.md is reviewed against the Complaint check table.
</verification>

<success_criteria>
- The four complaints are fixed in code and proven by tests and the live proof:
  - C1: DC resolves, and nobody calls it "not in inventory";
  - C2: no Royal RM630k 3-bed match; the closest is Royal M2 at RM2.4mil;
  - C3: Exsim and Serene are not budget matches, and Exsim is labelled "no price indicated";
  - C4: Pavilion DH shows "1–4+1".
- C5: in-area unpriced projects are suggested in a labelled "No price indicated" group, never as matches.
- D1–D9 are implemented as locked, with zero live Firestore writes.
- quick-110/111/112 behaviour is unchanged for searches without bedrooms. The full Finder and chat suites are green, apart from the pre-existing corpus-gate failure.
</success_criteria>

<output>
No per-task SUMMARY.md. Each executor returns to the orchestrator:
- files with line numbers;
- the exact vitest/tsc/eslint output;
- the regression notes against the blast-radius list.
The orchestrator records "What has changed / Verification / Regression report" in .planning/quick/quick-kayinleong-113/CLAIM.md. Task 3 writes .planning/quick/quick-kayinleong-113/LIVE-PROOF.md.
</output>
