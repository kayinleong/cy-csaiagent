---
status: complete
quick: quick-kayinleong-118
---

## Goal
Hide the in-flight answer (model narration and the half-typed envelope) behind an animated progress card whose label follows real stream events, and keep the input locked until the turn is done.

## Changes Made
- `app/[lang]/chat/answer-progress-stage.ts` (new) - pure stage model: `nextProgress(stage, event)` (monotonic; searchProjects/queryInventory/retrieveReplySop -> searching, projectDetail/fetchCollateral -> details, text only after a tool -> writing, unknown tools ignored) and `progressLabelKey(pillar, stage)`.
- `app/[lang]/chat/answer-progress.tsx` (new) - the card: assistant-bubble shape/ring/background, one lime pulsing mark, keyed stage label (re-keyed per stage so it fades up), 3 aria-hidden skeleton lines, `role="status"`, `aria-live="polite"`, `aria-label` = label.
- `app/[lang]/chat/decode-stream-chunk.ts:330` - `parseToolStart(line)` for `tool-input-start` (fallback `tool-input-available`).
- `app/[lang]/chat/message-list.tsx:28-69,115-125,230-237` - `pending` and `progress` on `ChatMessage`; a pending assistant message renders `AnswerProgress` instead of its content; the old three-dot block is replaced by a fallback card shown only when streaming with no pending message.
- `app/[lang]/chat/chat-input.tsx:200-215` placeholder created pending at send time; `:323-325` `pushProgress`; `:360-364` pillar; `:388-394` tool events; `:417-421` text; `:598-` `finally` clears pending. The old post-response placeholder creation is removed.
- `app/globals.css:303-` keyframes (pulse, sweep, label-in) and `[data-slot='answer-progress*']` styles, with a reduced-motion block (no loops).
- `src/i18n/messages/{en,ms,zh}.json` - 8 keys under `chat.progress` (via the locked helper; patch at `/private/tmp/claude-502/s/016581270601/scratchpad/i18n-118-1.json`).
- Tests: `answer-progress-stage.test.ts` (new), `answer-progress.test.ts` (new: card render, MessageList hides the narration, chat-input source pins), `decode-stream-chunk.test.ts` (parseToolStart).

## Verification
- `npx vitest run "app/[lang]/chat" app/api/chat src/i18n`: 21 files, 459 tests pass.
- `npx vitest run`: 103 files pass, 2152 tests pass; only `tests/finder-corpus-gates.test.ts` fails (ENOENT, expected).
- `npx tsc --noEmit`: clean. `npx eslint` on all changed/added TS/TSX files: clean.
- i18n: the 8 `chat.progress` keys exist in en, ms and zh. (The wider ms/zh files already carry `_review`/`_note` keys that en lacks; not touched.)
- One existing test (`reply-pillar-flag.test.ts`) pins the exact source line `if (meta.pillar) serverPillar = meta.pillar`; the pillar-progress code was written as a separate statement so that line is unchanged.

## Regression
- Decoders, finder rows/summaries/collateral, reply card, toasts and error bubble untouched; the stream loop still accumulates `assistantContent` exactly as before.
- The request body is built from `nextMessages`, which excludes the placeholder.
- Restored history and the 116 stale-thread fresh start do not set `pending`.
- No browser run: the chat needs a signed-in session and a live model call, which were out of bounds. Visual check of the animation is still to do by eye.

## Blockers
None. Notes for the orchestrator:
- The CLAIM's "isStreaming derived from empty content" is out of date: since quick-048 chat-shell takes `isStreaming` from the hook (`onStreamingChange`), which is already true for the whole turn and is cleared in the same `finally` that clears `pending`. So the input was already locked until completion; I kept that rather than re-deriving from `pending`. Consumers checked: chat-shell hero condition, MessageList, ChatInput `disabled`.
- Abort/unmount are not handled (the existing code has no AbortController); an unmounted setState is a no-op.
- The old `[data-slot='thinking*']` CSS is left in place, now unused by the chat.
