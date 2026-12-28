---
claim: quick-kayinleong-117
date: 2026-12-28
round: 2 (after the fixes in 4326d12 and b2199eb)
how: Same method as round 1. Real chats in the local chat UI on this branch, signed in as admin, then read back from Firestore with check-chats.ts (read-only).
---

# Live chat check, round 2

| # | Prompt | Route | Matches the DB? | What the user wants? |
|---|---|---|---|---|
| R1 | The owner's screenshot prompt: Damansara Heights, RM1.5M–2.5M, 2 or 3 bed | finder | **Yes.** | **Yes.** No price below the RM1.5M floor, and 3-bed options are included. |
| R3 | Damansara Heights, 2 bed, RM1.5M–2.5M | finder | **Yes.** | **Yes.** The below-floor Bangsar 2-beds are gone. |
| R6 | Kwasa Damansara, landed 4 bed, ≤RM2M | finder | Yes. | Yes. No "gate" jargon. |
| R7 | Penang condo, ≤RM500k | finder | Yes. | Mostly. See the detail below. |
| R10 | NEW: Bangsar, 2 to 3 bed, RM1M–1.5M, own stay | finder | Yes. | Yes. |
| R11 | NEW: KLCC, 1 or 2 bed, ≤RM1.5M, Airbnb | finder | Yes. | Yes. |

## Detail per row

**R1**
- Matches:
  - Royal Suites 2+1 M1 at RM1.73M, in area;
  - Parkside 3-bed E2 at RM1.6M, nearby;
  - One Eleven Menerung 2-bed M1 at RM1.92M, nearby.
- No price indicated: Pavilion DH and DC Residensi (E2 3-bed has no price).

**R3**
- Royal Suites M1 at RM1.73M–2.35M and One Eleven at RM1.92M.
- It notes that DC Residensi's 2-beds B1–B7 are all sold out; the DB agrees.

**R6**
- "One priced Kwasa project is over budget": DAYA at RM2.6M, 6 bed.
- Serene has no price.
- The alternatives are flagged as high-rise, "for reference only".

**R7**
- "D2 has no active project in Penang with a price on record." Exsim has no price; the alternative is Luminar Subang at RM411K.
- One leftover line, "in case new Penang listings come on record", still suggests a budget flex. It is harmless, but noted.

**R10**
- Bangsar Hill Park 3-bed 2A1 at RM1.1M–1.25M. That is a gross-only pair, and correct.
- Parkside 2+1 D1 at RM1.09M–1.1M.
- No price indicated: The Lantern and Residensi 38.

**R11**
- TRX Residences 1-bed at RM1.032M.
- Five KLCC projects have no 1–2 bed price on record and are listed as no price indicated.

## UI (browser)
- R1 reloaded from history shows Royal Suites at "RM 1,730,000 · 2+1, M1 · Available · 1–3+1".
- The P8 reply draft shows as an editable textarea with "Copy draft" and no send control.

## Round 1 → round 2 changes
- `4326d12`: F1 (`bedroomsMax` for "2 or 3"), F2 (the budget floor in the bedroom layout choice, ranges for straddling layouts), F3 (no internal terms), F4 (`pricedInArea`).
- `b2199eb`: a layout's range never mixes a nett from-price with a gross top. The check spotted the risk on Bangsar Hill Park 2A1, a gross-only layout.

## Test conversations left in Firestore
These are under the admin account:
- round 1: 9 conversations, plus 6 re-runs;
- round 2: 6 conversations.

They are real test chats, so delete them if you want a clean history.
