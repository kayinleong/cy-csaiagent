---
claim: quick-kayinleong-117
date: 2026-12-28
round: 1 (before the F1–F4 fixes)
how: |
  - Real chats, typed into the chat UI of the local dev server on branch quick-kayinleong-117 (113 + 116), signed in as admin.
  - Then read back from Firestore and checked with check-chats.ts (read-only).
---

# Live chat check, round 1

| # | Prompt | Route | Matches the DB? | What the user wants? |
|---|---|---|---|---|
| P1 | The owner's prompt: Damansara Heights, RM1.5M–2.5M, 2 or 3 bed | finder | **No.** The bedroom prices shown are below the floor: Royal Suites J3 RM1.2M, Bangsar Hill Park RM841K, Parkside RM780K. One Eleven M1 RM1.92M is correct. | **No.** 3-bed options are missed ("2 or 3" was searched as 2). The DB has Royal Suites M1 2-bed RM1.73M–2.35M and M2 3+1 RM2.4M, plus Parkside 3-bed E2 RM1.6M. |
| P2 | Damansara, ≤RM1M, 3 bed | finder | Yes. Royal Suites M2 3+1 RM2.4M (+140%) is the closest; the other-area 3-beds are priced correctly. | Yes: "none … within RM1 million; closest 3-bed … RM2.4 million, 140% above". |
| P3 | Damansara Heights, 2 bed, RM1.5M–2.5M | finder | **No.** It has the same floor problem as P1. | Partly. The prose admits the larger layouts reach the band, but the rows are off target. |
| P4 | KLCC, 1 bed, ≤RM1M | finder | Yes. The closest are SO Sofitel B1A RM1.525M (+53%) and Jewel B2 RM1.602M (+60%); the other areas and the 5 no-price projects are correct. | Yes. |
| P5 | Mont Kiara, 3 bed, ~RM1.5M | finder | Yes: Majestic 3+1 RM1.2M. | Yes. |
| P6 | Kwasa Damansara, landed 4 bed, ≤RM2M | finder | Yes. Serene has no price; the other-area 4-beds match the DB. Papyrus North Kiara is stored as 4 bed from RM760K with no layouts, which looks like a data question. | Mostly. It flags that the alternatives are high-rise. **Jargon leaked:** "The search gate is 'price'". |
| P7 | Penang condo ≤RM500k | finder | Yes. Luminar Subang RM411K; Exsim has no price. | **No.** It implies priced Penang stock above RM500k exists, which it does not. **Jargon leaked:** "The price gate eliminated…" |
| P8 | Pasted WhatsApp: Mr Tan asks about price, 3 bed, discount | **reply** | Yes. No price is invented; Pavilion DH has no per-bedroom price on record. | Yes. Copy-only draft; it asks own-stay or investment. |
| P9 | VP date for DC Residensi | finder | Yes: VP 2017, ready. | Yes. |

Also checked: P3 says "DC Residensi's 7 two-bedroom layouts are all sold out". The DB has 7 two-bed layouts (B1–B7), all `soldOut`. Correct.

Runs P2–P7 were re-run (P2r–P7r) because the first attempt's completion detector moved on mid-stream. The first-attempt conversations stay in Firestore as test history.
