---
status: complete
claim: quick-kayinleong-115
executor: C
---

## Goal

Make `/users`, `/usage`, `/audit-log`, `/model-config`, `/leads`, `/cohorts`, `/conversations` and Home usable and responsive at 375px (signs R2, R3, R4, R5, U6, U7, U9, U10), without changing features, gates or data.

## Changes Made

All paths under `app/[lang]/` unless noted.

- `(admin)/users/page.tsx:73` — R2: section grid is `grid-cols-[minmax(0,1fr)]`, so the table scrolls in its own box instead of widening the page.
- `(admin)/users/user-list.tsx:114-118,126-142` — R4: "Senior coach" and "Usage (24h)" are `hidden md:table-cell`; the email cell wraps below `md` so Email, Role and Actions fit at 375.
- `(admin)/usage/usage-dashboard.tsx` — R3: island grid is `grid-cols-[minmax(0,1fr)]`; header row is `flex-col` below `sm` with a full-width period select; KPI, days-to-close and cache/read-write grids are one column below `sm`; the chart cards are `min-w-0`. R4: Reads and Writes columns hidden below `md`; the agent cell wraps.
- `(admin)/usage/usage-dashboard.tsx` (agent cell, `AgentRow.email`) — U6: shows the agent's email, short uid only as fallback.
- `(admin)/usage/page.tsx` — U6: resolves emails server-side for admin viewers only (read-only never gets per-agent rows, so no lookup is made for them), using the new helper.
- `(admin)/usage/agent-emails.ts` (new) — U6: `resolveEmailsByUid` (chunks of 100, de-duplicated, never throws, never logs) and `shortUid`. `getUsers` is injected. There was no shared helper to reuse: every existing site inlines the same chunk loop (`roles/actions.ts`, `conversations/actions.ts`, `(coach)/agents/page.tsx`, `audit-log/actions.ts`), so this follows that pattern in one testable function.
- `(admin)/audit-log/labels.ts` (new) — U7: pure maps and helpers for action label key, target label key (collection), and `formatAuditTime` / `auditTimeIso`.
- `(admin)/audit-log/audit-log-viewer.tsx` — U7: Time shows a local date and time with the ISO value in `title`; Action shows a readable label with the raw key in `title` (unknown keys show the raw key); Target shows the collection label with the full reference in `title` (unknown shows the raw reference); the action filter options use the same labels. R4: Actor and Target columns are hidden below `md`, and the actor moves under the action so a row still says who did what; the filter Select is full width (the filter grid already wraps to one column at 375).
- `(admin)/model-config/model-config-form.tsx:161` — U9: label is `New model ID for {pillar}`.
- `(admin)/conversations/conversation-viewer.tsx` — U10 via i18n; R4: Pillar and Lead columns hidden below `md`, the agent email wraps. `initial-cid` behaviour is untouched.
- `(admin)/leads/lead-management.tsx` — R4: Owner, Segment and Nationality hidden below `md`; label wraps; fixed widths only from `md`.
- `(admin)/cohorts/cohort-management.tsx` — R4: Description hidden below `md`; the actions column width is only fixed from `md`.
- `_components/home-surface.tsx:150,243` — R5: section grid is `grid-cols-[minmax(0,1fr)]`; quick-action buttons can wrap their text (`whitespace-normal text-left`). `page.tsx` for Home was reviewed and needed no change (it is only an RSC composing props).
- `(admin)/roles/*` — checked, no change: the matrix keeps its horizontal scroll, and the assign selects are 288px and 192px wide.
- Tests added: `(admin)/audit-log/labels.test.ts` (label maps, prototype-name safety, time format, catalogue coverage in en/ms/zh) and `(admin)/usage/agent-emails.test.ts` (chunking, dedup, no-email fallback, partial failure, empty input).

i18n (all through the locked helper, patch `i18n-C-1.json`):
- Added `adminAuditLog.actionLabels.*` (21 keys) and `adminAuditLog.targetLabels.*` (11 keys), in en/ms/zh.
- Changed the value of `adminModelConfig.newValueLabel` to take `{pillar}` (en "New model ID for {pillar}", ms "ID model baharu untuk {pillar}", zh "{pillar}的新模型ID").
- Changed the value of `adminConversations.searchPlaceholder` to "Conversation ID or agent email" (ms "ID perbualan atau emel ejen", zh "对话ID或代理邮箱").
- No keys removed.

## Verification

- `npx vitest run` on users, usage, audit-log, model-config, leads, roles, cohorts, conversations, plus `home-surface.test.ts`: 11 files, 109 tests passed. The usage and audit-log directories alone: 3 files, 25 tests passed.
- `npx tsc --noEmit`: clean (no output) after fixing a typing error in my own new test.
- `npx eslint` on every changed or added file: 0 errors. The only warning is `_lang` unused at `conversation-viewer.tsx:88`, which predates this work.
- en/ms/zh key parity: no keys missing in ms or zh. ms and zh each carry the two metadata keys `_note` and `_review`, which en does not have. These predate this work.
- Not run: browser measurement at 375/1280 (the orchestrator does that).

## Regression

- The users table keeps Email, Role, Actions and the reset-limit dialog; the usage readout is hidden only below `md`.
- The usage page's read-only role still receives no per-agent rows, because the email lookup runs only for admin. The org KPIs and charts are unchanged apart from layout classes.
- The audit-log read action and its D-12 hashes-only contract are untouched. Only the rendering changed, and the raw values stay in `title`.
- The `model-config` publish flow is unchanged. The `{pillar}` label uses the same translated pillar name the confirm dialog already shows.
- The `conversations` search action is unchanged, and so are the `initial-cid` deep link and its test.
- Hidden columns use `hidden md:table-cell`, so desktop at or above 768px renders as before.

## Blockers

- Time zone: audit time is shown in Asia/Kuala_Lumpur (D2's zone and the one the usage rollups use), not the viewer's browser zone. A fixed zone keeps server HTML and client HTML identical on hydration.
- Out of scope, left alone: the hardcoded English strings "Search" and "View" in `conversation-viewer.tsx`, and "Open {label}" in `home-surface.tsx`. They predate this work and are not in the listed signs.
- Not measured in a browser, so the widths are reasoned from the classes. Check `/leads`, `/audit-log` and `/usage` at 375 first.
