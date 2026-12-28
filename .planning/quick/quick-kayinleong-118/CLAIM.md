# Claim: quick-kayinleong-118
- owner: kayinleong
- session: claude-code
- branch: quick-kayinleong-118, from quick-kayinleong-117 c36d5b0. Nothing is pushed.
- started: 2026-12-28
- status: in-progress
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

(Filled in as work completes.)

## Verification

(Filled in before close.)
