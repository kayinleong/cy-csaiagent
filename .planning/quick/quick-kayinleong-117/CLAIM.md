# Claim: quick-kayinleong-117
- owner: kayinleong
- session: claude-code
- branch: quick-kayinleong-117, from quick-kayinleong-116 (ba9ed5f) with quick-kayinleong-113 merged in. This is the first branch that has all of 113–116 together. Nothing is pushed.
- started: 2026-12-28
- status: in-progress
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

(Filled in as work completes.)

## Verification

(Filled in before close.)
