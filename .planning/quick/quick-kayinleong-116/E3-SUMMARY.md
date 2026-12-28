---
status: complete
claim: quick-kayinleong-116
executor: E3
decision: D1 (Finder + Reply in one auto chat, no lead)
---

## Goal

One chat that finds D2 projects AND drafts WhatsApp replies when a client message is pasted, detected automatically, with no lead, no mode switch and Coach no longer routed ("Talk to my coach" unchanged).

## Changes Made

### Routing (finder | reply only)
- `src/router/heuristic.ts:327-453` new `heuristicChatPillar` + `looksLikeWhatsAppPaste` (+ `ChatPillar` type). Decides from the LATEST USER MESSAGE only (the old `heuristicPillar` scans 4 turns incl. assistant turns and stays for the sync `route()`).
  - Reply signals first: explicit phrases in EN/BM/中文 ("draft a reply", "tolong balas", "draf balasan", "帮我回复", "客户说"), WhatsApp export timestamps, two-sided `Name: msg` chat, a first line `Name: message` (name must be capitalised / phone / non-Latin; form labels like Budget/Area/Question are stop-listed), and the older quoted/multi-line paste + trigger word.
  - Then property vocabulary -> finder, a few chat-only words (project, compare, find me) -> finder, coach vocabulary -> finder (`heuristic-finder:coach-like:...`), else `null`.
- `src/router/index.ts:87` `routeAsync` is now restricted to finder | reply: override `coach` maps to finder; classifier failure and low confidence default to **finder** (was coach); a drifted `coach` answer is narrowed to finder. New `opts.redactedMessages` is what the classifier sees.
- `src/router/classifier.ts` schema is `finder | reply` (cannot return coach); prompt rewritten for two pillars, "when in doubt prefer finder", refinements of a draft -> reply. Model still `modelFor('router')`.

### Route (`app/api/chat/route.ts`)
- GATE 4 now calls `routeAsync` (`:520`); `routeDecision = pillar:reason`. `override` and `leadId` are no longer read from the body at all.
- Removed: `LEAD_REQUIRED_ERROR` 400, lead name lookup (`leadsRef`), `readFinderSlot`/`readReplySlot`/`mergeFinderCriteria`/`mergeDiscussed`/`writeLeadSlot`, the Coach branch and import.
- Reply branch: system prompt gets the REDACTED last user message (`:829`), tools `makeTools(lang, uid)`; strict mask kept for Reply, Finder budget carve-out kept for Finder.
- Kept: rate-limit check + decrement, audit (`targetRef: conversations/{cid}`, hashes only), usage event, `no_sop_match` -> knowledge gap (reply pillar only, redacted topic), persistence/checkpoint code untouched.

### Reply agent
- `src/agents/reply/{index,prompt,tools,schema}.ts`: no `leadId`, no `replySlot`, `fetchLeadContext` tool removed, `LEAD_REQUIRED_ERROR` removed; prompt says refinements revise the draft under the same grounding rules, and points to "Talk to my coach" instead of the old tabs.
- `app/[lang]/chat/reply-edit-actions.ts` + `src/firebase/collections.ts` (`ReplyEditDoc`): `leadId` is optional and written only when given (existing `replyEdits` data kept).

### Removed (git rm, listed files only)
- `app/[lang]/chat/lead-selector.tsx`, `lead-actions.ts`, `lead-required.test.ts`
- `src/memory/leadContext.ts` (nothing imports it any more); its tests were removed from `src/memory/memory.test.ts`; `src/memory/index.ts` export lines removed.
- i18n: `chat.leadSelector` (via the locked helper).

### Chat UI
- `chat-input.tsx`: no `leadId`, no `override` in the POST; decodes by the server-reported `start` pillar (`:287,:341,:420`): reply -> `decodeReplyOutput` -> `ReplyDraftCard`, otherwise Finder (exclusive if/else). `SubmittedSuggestion.prefill` seeds the input without sending and focuses it.
- `message-list.tsx`, `reply-draft-card.tsx`: lead id plumbing removed. Copy-to-clipboard stays the only egress.
- `conversation-messages-map.ts`: a restored Reply turn now renders the draft card (the previous "needs a lead id" reason is gone), quoting the preceding user message.
- `hero-empty-state.tsx:90` + `chat-shell.tsx`: fifth card "Paste a WhatsApp message to draft a reply" (EN/BM/中文) that prefills "Draft a reply to this WhatsApp message:". Placeholder and `heroSubtitleFinder` now mention both abilities. i18n patch: `/private/tmp/claude-502/s/016581270601/scratchpad/i18n-E3-1.json`, applied with the locked helper.

### Stale stored thread
- `load-conversation-messages.ts:42,87` `isMissingConversationError` (permission-denied / not-found): returns `[]` without logging; other errors still log.
- `chat-shell.tsx:148` the restore effect returns when the history is empty, so the fresh thread stays, the persist effect has already replaced the stale id in localStorage, no toast, one read, no retry. Server side `ensureConversationOwned` already creates a missing conversation (unchanged).

### Evals (not run, live-pilot gated)
- `evals/gold/router-precision.yaml` rewritten for finder | reply (coach cases now "coach-like -> finder, not a draft", ambiguous -> finder, pasted WhatsApp -> reply in EN/BM/ZH, canonical cases: `Name: message` paste -> reply, property query -> finder, each with an `expected_route_decision_prefix`). 13 cases; YAML and JS assertions parse.
- `evals/gold/reply-*.yaml`: were already lead-free (no `leadId`/`override` var); a header note added. All 6 prompts verified to route to reply by the heuristic.
- `e2e/reply-draft.spec.ts`: un-skipped (still gated on `E2E_BASE_URL`), lead-selector test replaced with "pasted message drafts with no lead".

### Tests changed / added
- New: `app/[lang]/chat/load-conversation-messages.test.ts` (9), router heuristic block in `src/router/heuristic.test.ts` (WhatsApp -> reply, finder, coach-like -> finder, latest-user-message-only), classifier/routeAsync cases incl. PDPA redacted classifier input, `route.test.ts` Tests 12-16 (reply with no leadId is 200, redacted inbound in system prompt, strict mask for reply, audit keyed by conversation, usage event, no_sop_match gap), reply agent "no auto-send / no_sop_match holds / no lead tool", reply-edit with no leadId.
- Updated on purpose (the 111 "always finder" assertions): `route.test.ts`, `tests/chat-route.test.ts` (router is consulted again; default mock is finder), `reply-pillar-flag.test.ts` (four Finder cards + one prefill reply card, no override/lead in the POST, decode by server pillar), `conversation-messages-map.test.ts` (history renders the Reply card), `classifier.test.ts` (coach -> finder). Why: D1 reverses 111's "every turn is Finder" decision.

## Verification

- `npx vitest run app/api/chat "app/[lang]/chat" src/router src/agents src/memory src/i18n src/reply tests/chat-route.test.ts`: 32 files, 846 tests, all pass.
- Whole suite: 100 files pass, 1996 tests pass; the only failure is `tests/finder-corpus-gates.test.ts` (needs the gitignored `projects.inventory.json`, fails on a clean tree too).
- `npx tsc --noEmit`: clean (after siblings' transient `inventory/import-form` error cleared).
- `npx eslint` on all 29 changed/added files: 0 errors, 6 warnings (unused-mock names in existing test files, same pattern as before).
- en/ms/zh key parity: identical real keys (726 vs 728 flat; the 2 extra in ms/zh are the pre-existing `_review`/`_note` metadata keys already at HEAD).

## Regression

- Finder path: tools, prompt, budget carve-out, row sink, collateral/sheets/summaries metadata, persistence, checkpointing: untouched (route tests for 046-106 all pass). Finder agent API untouched (its optional `leadContext` / `leadId` params stay, unused; its tests assert them).
- Sync `route()` / `heuristicPillar` unchanged (coach.test.ts and 100+ heuristic tests pass).
- PDPA: all GATE 1-3 ordering tests pass; added assertions that the router/classifier is never reached on a PDPA failure and gets redacted turns.
- Retained on purpose: `leadsRef`/`leadContextRef` in `src/firebase/collections.ts` are still used by `src/pdpa/erasure.ts`/`coverage.ts` (erasure of historical data) and the collections tests, so they stay. `src/memory/leadContext.ts` was removed because nothing else imported it.

## Blockers

None blocking. Notes for the orchestrator:
- **Two latent PDPA defects found and fixed on the Reply path** (unreachable since 111, would have reappeared): (1) the pasted message was put RAW into the Reply system prompt; (2) the router classifier received raw turns (a model call before this fix).
- Persisted user messages are still stored as typed (existing behaviour: `redacted: true` marks that the model call was gated). A pasted WhatsApp therefore sits in `conversations/*/messages` as pasted. Not changed here.
- Scripts that mention `writeLeadSlot`/`leadContext` as text only: `scripts/inspect-reply-readiness.ts`, `scripts/pdpa-erasure-drill.ts`, `app/[lang]/_components/debug-collections.ts` (not mine, left).
- Deleted-for-good copy that may now be unused: `chat.pillarOverride`, `heroSubtitle`, `heroSubtitleNoReply` keys (111 leftovers, not lead-only, left).
- No CHANGELOG.md exists in the repo; the CLAIM "What has changed" section is the orchestrator's.
- Nothing was committed; the only git writes were the 4 `git rm` calls (3 chat lead files + `src/memory/leadContext.ts`), staged as deletions.
