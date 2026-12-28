# Claim: quick-kayinleong-117
- owner: kayinleong
- session: claude-code
- branch: quick-kayinleong-117, from quick-kayinleong-116 (ba9ed5f) with quick-kayinleong-113 merged in. This is the first branch that has all of 113–116 together. Nothing is pushed.
- started: 2026-12-28
- status: done
- summary: The owner's request (2026-12-28, with a screenshot from the deployed app):
  > "test on few chats, use the prompt in the image and change it few time to make sure the response and the data is matching in the db, also check if the response do not have the data check if the response is what user want"

  Prompt from the screenshot: "hi there im an real estate investor and currently is asking to find what is the best properties i need suggestion under damansara height for my client.. budget around RM1.5MIL TO RM2.5MI 2 OR 3 BEDROOM IDEALLY".

  The screenshot shows the deployed (older) app. Its answer has the bugs that 113 fixes: Royal Suites at RM630k for a RM1.5–2.5m 2- or 3-bed budget, bedrooms "—", and so on.

## What will change
1. Merge 113 (Finder fixes) onto 116 (one auto chat, admin cleanup).
   - The only conflict is in STATE.md.
   - The full suite passes: 2,084 tests, plus the known missing-corpus failure. tsc is clean.
2. Run the screenshot prompt and variations as real chats: this branch's code, live Firestore, real model calls, read-only.
3. Check every row and claim in each answer against Firestore. For answers with no matching data, judge whether the answer is what the user wants.
4. Fix what the checks find, under this claim.

## What has changed

| Commit | Change |
|---|---|
| `bf0057d` | Claim; merge of 113 onto 116. The only conflict was STATE.md. |
| `4326d12` | **Finder fixes.** F1: `bedroomsMax` for "2 or 3 bedroom". F2: the budget floor decides which bedroom layout counts and is shown; a new `below` placement; a straddling layout shows its range. F3: a prompt rule bans internal terms. F4: `pricedInArea`, so a no-price area is not described as "pricier stock". |
| `b2199eb` | A layout's price range never mixes nett and gross (`layoutTop`). |

Reports: `CHAT-CHECK-round1.md` (9 prompts, before the fixes) and `CHAT-CHECK-round2.md` (6 prompts, after). Checker: `check-chats.ts` (read-only). Fix details: `FIX-SUMMARY.md`.

## Verification

### Regression report

**What was tested**
- `npx vitest run`: 2,124 passed and 223 skipped. The one failure is the known missing-corpus test.
- `tsc` reports 0 errors. ESLint reports 0 errors on the changed files.
- **Live:** 15 real chats were checked against Firestore with `check-chats.ts`:
  - round 1: P1–P9 (with P2–P7 re-run after a detector fix);
  - round 2: R1, R3, R6, R7, R10, R11;
  - for each row: price shown versus the DB (layout or project), bedroom range versus the DB, budget fit, and every RM figure in the prose versus DB prices.

**What passed**
- **Round 2:** every row matches the DB and every answer is on target (details in `CHAT-CHECK-round2.md`).
  - The owner's screenshot prompt now gives Royal Suites 2+1 M1 at RM1.73M, Parkside 3-bed at RM1.6M and One Eleven at RM1.92M, with nothing below the RM1.5M floor.
  - It lists Pavilion DH and DC Residensi as no price indicated.
- **113 owner case** ("3 bed ≤RM1M Damansara") is unchanged: closest is Royal Suites M2 at RM2.4M (+140%).
- **Routing:** the WhatsApp paste goes to reply (editable copy-only draft, no invented price); fact questions answer correctly (DC Residensi VP 2017).

**Ruled out**
- **No-bedroom searches:** behaviour is unchanged. The F1/F2 code paths are gated on bedrooms and a floor being asked; the 110/111/112/113/116 tests pass.

**Left as notes for the owner**
- R7's last line still mentions a budget flex "in case new Penang listings come on record". It is harmless.
- Data: Papyrus North Kiara is stored as 4 bed from RM760K with no layouts.
- 21 test conversations remain in Firestore under the admin account.
- Not deployed; nothing pushed.
