# Claim: quick-kayinleong-118
- owner: kayinleong
- session: claude-code
- branch: quick-kayinleong-118, from quick-kayinleong-117 c36d5b0. Nothing is pushed.
- started: 2026-12-28
- status: done
- summary: The owner's request (2026-12-28): "when the user is prompting, it show the thought process. instead of showing, turn it into some animations to hide it".

## Cause (read in code)
- `app/[lang]/chat/chat-input.tsx:364-388` writes every streamed `text-delta` into the assistant message as it arrives. `message-list.tsx:147-170` then renders that message as a Markdown card before the structured output exists.
- So the agent watches the model's narration ("Let me search the inventory now.") and the raw answer envelope being typed out.
- `chat-shell` derives `isStreaming` from "last assistant message has empty content". The "thinking" dots therefore vanish at the first delta, and the input unlocks mid-answer.

## What will change
- **The in-progress answer is hidden.** The assistant message carries a `pending` flag from the moment it is created until the stream ends: done, error or truncated. While pending, MessageList renders an animated progress card instead of the content.
- **The steps are driven by real stream events, not a timer:**
  - the `start` metadata carries the pillar;
  - `tool-input-start` carries the tool name, e.g. searchProjects or projectDetail;
  - the first text delta after the tools means "writing".
- **Each pillar has its own wording:**
  - Finder: "Searching D2 projects", "Checking project details", "Preparing your shortlist".
  - Reply: "Reading the message", "Checking D2 guidelines", "Drafting a reply".
- The copy is in EN, BM and 中文. It respects `prefers-reduced-motion`, and screen readers get a polite `role=status`.
- **`isStreaming` follows `pending`,** so the input stays locked until the answer is complete.
- Restored history is never pending, and failed or truncated turns behave as before.

## What has changed

**New files**
- `app/[lang]/chat/answer-progress-stage.ts`: the pure stage model.
- `app/[lang]/chat/answer-progress.tsx`: the progress card.

**Changed files**
- `app/[lang]/chat/decode-stream-chunk.ts`: `parseToolStart`, for ai@5.0.193 `tool-input-start` and `tool-input-available`.
- `app/[lang]/chat/message-list.tsx`:
  - `ChatMessage` gains `pending` and `progress`;
  - a pending assistant message renders `AnswerProgress`;
  - the old dots are now only a fallback.
- `app/[lang]/chat/chat-input.tsx`:
  - the placeholder is created with `pending` at send time;
  - progress pushes on pillar, tool and text;
  - a single `finally` clears pending on every path.
- `app/globals.css`: the `answer-progress` keyframes and styles, with a reduced-motion guard.
- `src/i18n/messages/{en,ms,zh}.json`: 8 keys under `chat.progress`, through the locked helper.

**Tests**
- New: `answer-progress-stage.test.ts`, `answer-progress.test.ts`.
- Extended: `decode-stream-chunk.test.ts`.

**Correction to the plan above**
- `isStreaming` already came from the `useChatStream` hook for the whole turn (since quick-048), not from empty content, so the input was already locked. The real cause was only the live rendering of the deltas.

## Verification

### Regression report

**What was tested**
- `npx vitest run` (full, by the executor): 2,152 passed. The one failure is the known missing-corpus test.
- Chat and i18n suites re-run before commit: green. `tsc` is clean, and ESLint is clean on the changed files.
- **Live, Finder turn:** "2 bedroom in Mont Kiara under RM1.2 million", sampled every 250 ms.
  - "Understanding your request" at 0.25 s, "Searching D2 projects" at 2 s, and "Preparing your shortlist" at 7 s.
  - The answer table replaced the card at 15.75 s.
  - No narration or envelope text appeared in the assistant area at any sample.
  - The input was disabled until the answer arrived.
- **Live, Reply turn:** a pasted WhatsApp message.
  - "Reading the message" at 0.25 s, "Checking D2 guidelines" at 8.5 s, and "Drafting a reply" at 14.5 s.
  - The draft card appeared at 18.5 s, with no leaks.
- **Screenshot:** the card shows the lime mark, "Searching D2 projects" and three skeleton lines in the assistant-bubble style.

**What was ruled out**
- **Restored history is never pending** (pinned by a test).
- **Stale-thread fresh start** (from 116) is unchanged.
- **The decoders, rows and error toasts** are unchanged, as are server code and the Reply draft card.
- **`reply-pillar-flag.test.ts`** still finds its pinned source line.

**Not verified**
- Reduced motion could not be emulated in the preview. The CSS guard was read: every loop is set to `animation: none`.

**Other**
- The admin account's daily chat limit was reset once through /en/users (owner approved), because the 117 test chats had used it up. Two more test chats now exist under the admin account.
