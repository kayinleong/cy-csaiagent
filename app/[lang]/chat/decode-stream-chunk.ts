/**
 * app/[lang]/chat/decode-stream-chunk.ts — pure SSE stream-chunk parsers.
 *
 * Extracted out of the chat-input.tsx 'use client' island so they can be unit-tested
 * without pulling in React/Firebase (mirrors decode-structured-output.ts).
 *
 * The route returns `result.toUIMessageStreamResponse()` (app/api/chat/route.ts), which
 * emits the AI SDK v5 **UI Message Stream** format: each SSE `data:` line is a JSON object
 * `{"type":"text-delta","id":"0","delta":"…"}` (ai@5.0.193 uiMessageChunkSchema). NOT the
 * legacy v4 data-stream format (`0:"token"`).
 */

import {
  FinderRowSchema,
  MatchSummarySchema,
  ProjectSheetSchema,
  type FinderRow,
  type MatchSummary,
  type ProjectSheet,
} from '@/src/agents/finder/schema'

/**
 * Parse one UI Message Stream SSE data line and return its text content.
 *
 * Returns the `delta` string only for `text-delta` chunks; every other chunk type
 * (start, start-step, text-start, text-end, finish-step, finish, tool-*, error) and any
 * malformed / non-JSON line returns null.
 */
export function parseTextDelta(line: string): string | null {
  try {
    const chunk = JSON.parse(line) as unknown
    if (
      chunk !== null &&
      typeof chunk === 'object' &&
      (chunk as { type?: unknown }).type === 'text-delta' &&
      typeof (chunk as { delta?: unknown }).delta === 'string'
    ) {
      return (chunk as { delta: string }).delta
    }
    return null
  } catch {
    return null
  }
}

/**
 * @deprecated quick-kayinleong-046 — use `parseMessageMetadata(line).kbMiss` instead.
 *
 * This was a raw substring sniff for 'kb_miss' / 'handoff' anywhere in the line. It only
 * ever fired because the Coach's `{answer,citations,handoff}` JSON envelope was leaking
 * into the stream as literal text — i.e. it depended on the very bug it sat next to. It
 * also false-positived on any turn where a user or the model merely mentioned the word
 * "handoff". The server now reports the miss authoritatively from the real retrieval tool
 * results. Retained only so external callers do not break; no longer used by chat-input.
 */
export function isHandoffChunk(line: string): boolean {
  return line.includes('kb_miss') || line.includes('handoff')
}

/**
 * Parse a UI Message Stream `error` chunk and return its message.
 *
 * Stream-level failures do NOT arrive as a non-2xx response — the AI SDK has already
 * sent HTTP 200 and its headers by the time the model call fails, so the failure
 * arrives mid-stream as `{"type":"error","errorText":"…"}`. `parseTextDelta` returns
 * null for it, which is correct (it is not text) but meant the caller silently dropped
 * it: the user got an empty assistant bubble, no toast, and a latched "streaming"
 * spinner. That is the "it didn't respond" symptom (quick-kayinleong-046 / RC-3).
 *
 * Returns the errorText for `error` chunks; null for every other chunk type and for
 * malformed / non-JSON lines.
 */
export function parseStreamError(line: string): string | null {
  try {
    const chunk = JSON.parse(line) as unknown
    if (
      chunk !== null &&
      typeof chunk === 'object' &&
      (chunk as { type?: unknown }).type === 'error'
    ) {
      const text = (chunk as { errorText?: unknown }).errorText
      return typeof text === 'string' && text.length > 0 ? text : 'stream error'
    }
    return null
  } catch {
    return null
  }
}

/** Server-authoritative per-turn metadata (app/api/chat/route.ts messageMetadata). */
export interface StreamMessageMetadata {
  /** The pillar that actually answered — NOT the client's override chip. */
  pillar?: 'coach' | 'finder' | 'reply'
  /** `${pillar}:${reason}` — observability only. */
  routeDecision?: string
  /** KB chunk IDs derived server-side from real tool results. */
  citations?: string[]
  /** True when a Coach turn ran retrieval and got nothing back (D-10). */
  kbMiss?: boolean
  /**
   * The turn did NOT end cleanly — the server saw a finishReason other than 'stop'
   * (quick-kayinleong-089).
   *
   * WHY THE CLIENT NEEDS THIS: a Finder/Reply turn streams a JSON envelope. When that
   * envelope arrives truncated, `decodeFinderOutput` fails, `finderOutput` stays undefined,
   * and the message falls back to rendering the SALVAGED prose — which looks like a clean,
   * finished answer while silently missing everything after the cut. A user reported a unit
   * price table that stopped mid-row and had no way to tell whether that was all the data
   * or a broken turn. The server knows; it just never said so.
   */
  truncated?: boolean
  /**
   * projectId -> the collateral the TOOLS returned (quick-kayinleong-071).
   *
   * Derived server-side, like `citations`, because the model transcribed a different subset
   * of URLs on every run — 19, then 10, then 9 across three identical queries, so the same
   * project showed a different file count each time.
   */
  collateralByProject?: Record<string, Array<{ type: string; url: string }>>
  /**
   * The COMPLETE Finder result table for this turn (quick-kayinleong-085).
   *
   * Derived server-side from the searchProjects tool result, like `citations` and
   * `collateralByProject`, because the model only ever sees `MAX_MATCHES` (8) of these and
   * is told not to transcribe them. The client renders every row.
   *
   * Absent on a truncated turn — `messageMetadata` fires only on `start` and `finish`. The
   * persisted envelope carries the rows for that case (see `attachFinderRows`).
   */
  finderRows?: FinderRow[]
  /**
   * The project sheets for a details answer (quick-kayinleong-103): PIC names, the
   * WhatsApp group link and the Skool project / marketing links. Server-built from the
   * projectDetail reads, like `finderRows`. Absent on a truncated turn; the persisted
   * envelope carries them for that case (see `attachProjectSheets`).
   */
  projectSheets?: ProjectSheet[]
  /**
   * The "Layouts & sizing" data of the shortlisted projects (quick-kayinleong-106).
   * Server-built from the stored unitTypes, like `finderRows`. Absent on a truncated turn;
   * the persisted envelope carries it for that case (see `attachSummaries`).
   */
  summaries?: MatchSummary[]
}

/**
 * Parse the `messageMetadata` payload out of a stream line.
 *
 * The route attaches metadata to the `start` chunk (pillar, so the client can pick a
 * renderer before any text arrives) and to the `finish` chunk (pillar + citations +
 * kbMiss). The SDK may also emit it as a standalone `message-metadata` chunk, so all
 * three shapes are accepted.
 *
 * This replaces two client-side guesses that caused real bugs:
 *   - decoding gated on `pillarOverride`, which is `undefined` in Auto mode (so no
 *     decoder ran and raw JSON reached the bubble) and stale after a hero-card tap;
 *   - `isHandoffChunk`, a raw substring sniff for 'kb_miss'/'handoff' that only worked
 *     while the Coach's JSON envelope was leaking into the stream as literal text.
 *
 * Returns null when the line carries no metadata.
 */
export function parseMessageMetadata(line: string): StreamMessageMetadata | null {
  try {
    const chunk = JSON.parse(line) as unknown
    if (chunk === null || typeof chunk !== 'object') return null
    const type = (chunk as { type?: unknown }).type
    if (type !== 'start' && type !== 'finish' && type !== 'message-metadata') return null

    const meta = (chunk as { messageMetadata?: unknown }).messageMetadata
    if (meta === null || typeof meta !== 'object') return null

    const m = meta as Record<string, unknown>
    const pillar = m.pillar
    const citations = m.citations
    const out: StreamMessageMetadata = {}
    if (pillar === 'coach' || pillar === 'finder' || pillar === 'reply') out.pillar = pillar
    if (typeof m.routeDecision === 'string') out.routeDecision = m.routeDecision
    if (Array.isArray(citations)) {
      out.citations = citations.filter((c): c is string => typeof c === 'string')
    }
    if (typeof m.kbMiss === 'boolean') out.kbMiss = m.kbMiss
    if (m.truncated === true) out.truncated = true

    // Validated item by item — this drives what the agent forwards to a lead, so a
    // malformed entry is dropped rather than rendered as a broken link.
    if (m.collateralByProject && typeof m.collateralByProject === 'object') {
      const byProject: Record<string, Array<{ type: string; url: string }>> = {}
      for (const [pid, items] of Object.entries(m.collateralByProject as Record<string, unknown>)) {
        if (!Array.isArray(items)) continue
        const clean = items.filter(
          (i): i is { type: string; url: string } =>
            !!i && typeof i === 'object' &&
            typeof (i as { type?: unknown }).type === 'string' &&
            typeof (i as { url?: unknown }).url === 'string',
        )
        if (clean.length > 0) byProject[pid] = clean
      }
      if (Object.keys(byProject).length > 0) out.collateralByProject = byProject
    }

    // Validated ITEM BY ITEM, same discipline as collateralByProject above: one malformed
    // row must cost that row, not the whole table. A non-array value yields no finderRows
    // at all rather than a half-built one.
    if (Array.isArray(m.finderRows)) {
      const rows = m.finderRows
        .map((r) => FinderRowSchema.safeParse(r))
        .filter((r) => r.success)
        .map((r) => r.data)
      if (rows.length > 0) out.finderRows = rows
    }

    // Item by item again: one malformed sheet costs that sheet only.
    if (Array.isArray(m.projectSheets)) {
      const sheets = m.projectSheets
        .map((s) => ProjectSheetSchema.safeParse(s))
        .filter((s) => s.success)
        .map((s) => s.data)
      if (sheets.length > 0) out.projectSheets = sheets
    }

    // Item by item once more: one malformed summary costs that project's layouts only.
    if (Array.isArray(m.summaries)) {
      const summaries = m.summaries
        .map((s) => MatchSummarySchema.safeParse(s))
        .filter((s) => s.success)
        .map((s) => s.data)
        .filter((s) => s.layouts.length > 0 || s.sections.length > 0)
      if (summaries.length > 0) out.summaries = summaries
    }

    return Object.keys(out).length > 0 ? out : null
  } catch {
    return null
  }
}

/** One text delta plus the id of the text BLOCK it belongs to. */
export interface TextChunk {
  /** The `text-start` block id this delta belongs to. */
  id: string
  delta: string
}

/**
 * Parse a `text-delta` chunk, keeping the block id (quick-kayinleong-048).
 *
 * A multi-step turn emits ONE text block per step: `text-start` opens a block with an
 * `id`, every `text-delta` carries that same id, `text-end` closes it, and the next step
 * opens a fresh block with a NEW id (ai@5.0.193 uiMessageChunkSchema,
 * ai/dist/index.d.ts:1730-1736).
 *
 * `parseTextDelta` discards the id, so a caller that simply concatenates every delta
 * welds the last character of step 1 onto the first character of step 2 — which is how a
 * Finder turn rendered "Got it. Let me search now.The search returned results…". Keeping
 * the id lets the caller insert a paragraph break exactly at a block boundary, and
 * nowhere else (mid-block newlines must stay untouched, or markdown breaks).
 *
 * Returns null for every non-`text-delta` chunk and for malformed lines.
 */
export function parseTextChunk(line: string): TextChunk | null {
  try {
    const chunk = JSON.parse(line) as unknown
    if (
      chunk !== null &&
      typeof chunk === 'object' &&
      (chunk as { type?: unknown }).type === 'text-delta' &&
      typeof (chunk as { delta?: unknown }).delta === 'string'
    ) {
      const c = chunk as { id?: unknown; delta: string }
      return { id: typeof c.id === 'string' ? c.id : '', delta: c.delta }
    }
    return null
  } catch {
    return null
  }
}

/**
 * Separator inserted between two adjacent text blocks of the same assistant turn.
 *
 * A blank line, not a single newline: the bubble renders through MarkdownMessage, where a
 * lone newline is only a soft break and would still read as one run-on paragraph.
 */
export const TEXT_BLOCK_SEPARATOR = '\n\n'

/**
 * Is this line a `text-end` chunk — i.e. the model just closed a text block?
 *
 * quick-kayinleong-054. quick-048 detected step boundaries by watching for the
 * `text-delta` id to CHANGE. A raw SSE capture of a real Finder turn proved that wrong:
 *
 *     {"type":"text-start","id":"0"}   -> "Let me search the inventory now."
 *     {"type":"text-end","id":"0"}
 *     ...tool calls...
 *     {"type":"text-start","id":"0"}   -> "{\n  \"matches\": [ ..."
 *
 * The SDK REUSES id "0" for the next block, so the id never changes and the separator
 * never fired — the two blocks welded together exactly as before the "fix". The 048 tests
 * passed because they used a synthetic stream with distinct ids.
 *
 * `text-end` is the reliable signal: it means the next `text-delta` opens a NEW block,
 * whatever id it carries.
 */
export function isTextBlockEnd(line: string): boolean {
  try {
    const chunk = JSON.parse(line) as unknown
    return (
      chunk !== null &&
      typeof chunk === 'object' &&
      (chunk as { type?: unknown }).type === 'text-end'
    )
  } catch {
    return false
  }
}

/**
 * Parse a tool-call chunk and return the tool's name (quick-kayinleong-118).
 *
 * The progress card follows what the agent is really doing, and the stream says so: a tool
 * call opens with `{"type":"tool-input-start","toolCallId":"…","toolName":"searchProjects"}`
 * (ai@5.0.193 uiMessageChunkSchema, ai/dist/index.d.ts:1746) and later carries the finished
 * input as `{"type":"tool-input-available","toolCallId":"…","toolName":"…","input":{…}}`
 * (:1756). The first is the earliest signal; the second is accepted as a fallback for a
 * provider/path that skips the start chunk.
 *
 * Returns null for every other chunk type (text, start, finish, error, tool-input-delta,
 * tool-output-*) and for malformed lines or a missing/empty `toolName`.
 */
export function parseToolStart(line: string): string | null {
  try {
    const chunk = JSON.parse(line) as unknown
    if (chunk === null || typeof chunk !== 'object') return null
    const type = (chunk as { type?: unknown }).type
    if (type !== 'tool-input-start' && type !== 'tool-input-available') return null
    const name = (chunk as { toolName?: unknown }).toolName
    return typeof name === 'string' && name.length > 0 ? name : null
  } catch {
    return null
  }
}
