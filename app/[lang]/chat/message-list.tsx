/**
 * app/[lang]/chat/message-list.tsx — Streamed message list with citations.
 *
 * RSC-by-default (no "use client" needed — render-only component).
 * Composes vendored ScrollArea + Card from @/components/ui (do NOT re-add shadcn).
 *
 * Renders:
 *   - User messages: right-aligned bubble
 *   - Assistant messages: Card with answer text + citations as badge row (grounding proof)
 *   - Pending assistant turn: an AnswerProgress card in place of the content (quick-kayinleong-118)
 *
 * Citations (chunk IDs) are displayed as badge chips in the CardFooter.
 * This is the visible grounding proof — users see which KB chunks were cited.
 *
 * References: 01-PATTERNS.md Tier-A (lines 82-107), TSD §6 grounding mandate.
 */

import { ScrollArea } from '@/components/ui/scroll-area'
import { Card, CardContent, CardFooter } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'
import { ReplyDraftCard } from './reply-draft-card'
import { MatchList } from './match-list'
import { MarkdownMessage } from './markdown-message'
import { AnswerProgress } from './answer-progress'
import type { AnswerProgressState } from './answer-progress-stage'
import type { ReplyOutput } from '@/src/agents/reply/schema'
import type { FinderOutput } from '@/src/agents/finder/schema'

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  /** KB chunk IDs cited in this response (grounding mandate — visible proof) */
  citations?: Array<{ chunkId: string; docId?: string; snippet?: string }>
  /**
   * Structured Reply output (Plan 05) — present on assistant turns the router
   * dispatched to the Reply pillar (no lead involved: quick-kayinleong-116). When set, the turn renders the interactive
   * copy-only ReplyDraftCard variant (Surface 1) instead of the plain text bubble.
   */
  replyOutput?: ReplyOutput
  /** The de-pseudonymized-for-display incoming WhatsApp paste (Reply turns only). */
  replyIncoming?: string
  /** The agent's language for this Reply turn (carried into the edit-capture write). */
  replyLang?: 'en' | 'ms' | 'zh'
  /**
   * Structured Finder output (Plan 03) — present on assistant turns the router
   * dispatched to the Finder pillar. When set, the turn renders the ranked
   * MatchList variant instead of the plain text bubble (FIND-01/03).
   */
  finderOutput?: FinderOutput
  /**
   * The server reported this turn did not finish cleanly (quick-kayinleong-089).
   *
   * Rendered as a visible notice because the failure is otherwise INVISIBLE: a truncated
   * JSON envelope fails to decode, the message falls back to the salvaged prose, and a
   * unit-price table that stopped mid-row looks exactly like a finished answer. An agent
   * could quote it to a client believing it complete.
   */
  truncated?: boolean
  /**
   * The turn is still in flight (quick-kayinleong-118). While true the message renders as an
   * AnswerProgress card and its `content` — the model's narration and the half-typed answer
   * envelope — is never shown. Cleared on every path out of a turn; messages restored from
   * history never carry it.
   */
  pending?: boolean
  /** Where a pending turn is up to; drives the progress card's label. */
  progress?: AnswerProgressState
}

interface MessageListProps {
  messages: ChatMessage[]
  /** True while the assistant is streaming a response */
  isStreaming?: boolean
  /**
   * Dispatch a follow-up chat turn for one project (quick-kayinleong-085).
   * Forwarded from chat-shell straight through to MatchList -> MatchTable's row button.
   *
   * ⚠ This file hand-lists the props it forwards, which is exactly how quick-080 silently
   * dropped a callback. A guard test in match-table.test.ts pins the forward.
   */
  onAsk?: (prompt: string) => void
  className?: string
}

/**
 * Scrollable message list with citation badges on assistant turns.
 *
 * The list auto-scrolls via a ref scroll-into-view (handled in the parent
 * client island chat-input.tsx where the ref updates on message change).
 */
export function MessageList({ messages, isStreaming, onAsk, className }: MessageListProps) {
  return (
    <ScrollArea
      data-slot="chat-message-list"
      // min-h-0 is required: as a flex-1 child of the h-[100dvh] overflow-hidden
      // chat column, the default min-height:auto would let this grow to fit all
      // messages (bounding the Radix viewport to content height) instead of
      // scrolling. min-h-0 lets it shrink so the viewport scrolls. (quick-020)
      // overflow-hidden clips the Radix viewport to this flex-bounded box so its
      // content can never bleed past into the input bar below. (quick-022)
      // Bottom breathing room is on the inner content (pb-8) so it scrolls WITH
      // the messages and the last bubble always clears the composer. (quick-021/022)
      className={cn('flex-1 min-h-0 overflow-hidden px-3 pt-4', className)}
    >
      <div className="flex flex-col gap-4 max-w-2xl mx-auto pb-8">
        {messages.length === 0 && !isStreaming && (
          <div className="text-center text-muted-foreground text-sm py-8">
            {/* Empty state copy is injected by the server page via messages[] */}
          </div>
        )}

        {messages.map((msg, i) =>
          msg.role === 'assistant' && msg.pending ? (
            // In-flight assistant turn — an animated progress card instead of the content.
            // The text that is streaming in is deliberately not rendered (quick-kayinleong-118).
            <div
              key={msg.id}
              className="flex justify-start"
              data-role="assistant"
              data-pending="true"
            >
              <AnswerProgress stage={msg.progress?.stage} pillar={msg.progress?.pillar} />
            </div>
          ) : msg.role === 'user' ? (
            // User bubble — right-aligned, background accent
            <div
              key={msg.id}
              className="flex justify-end"
              data-role="user"
            >
              <div
                className={cn(
                  'max-w-[80%] rounded-2xl rounded-br-md px-4 py-2.5',
                  'bg-primary text-primary-foreground text-sm md:text-[0.8125rem]',
                )}
              >
                {msg.content}
              </div>
            </div>
          ) : msg.replyOutput ? (
            // Assistant Reply turn — the interactive copy-only draft card variant
            // (Surface 1). Mirrors how Finder output would render MatchList, but the
            // card is a client island (textarea + clipboard + edit-capture).
            <div
              key={msg.id}
              className="flex justify-start"
              data-role="assistant"
            >
              <ReplyDraftCard
                output={msg.replyOutput}
                incoming={msg.replyIncoming ?? ''}
                draftId={msg.id}
                lang={msg.replyLang ?? 'en'}
                className="max-w-[90%]"
              />
            </div>
          ) : msg.finderOutput ? (
            // Assistant Finder turn — the ranked project MatchList variant
            // (FIND-01/03). Render-only card; mirrors the Reply branch above.
            <div
              key={msg.id}
              className="flex justify-start"
              data-role="assistant"
            >
              <MatchList output={msg.finderOutput} onAsk={onAsk} className="max-w-[90%]" />
            </div>
          ) : (
            // Assistant turn — Card with answer + citations footer
            <div
              key={msg.id}
              className="flex justify-start"
              data-role="assistant"
            >
              <Card
                data-slot="assistant-message"
                // Only the turn that just arrived animates in — otherwise restoring a
                // long transcript on refresh would blur-in every card at once
                // (quick-kayinleong-046).
                data-latest={i === messages.length - 1 ? 'true' : undefined}
                data-size="sm"
                className={cn(
                  'max-w-[90%] rounded-2xl rounded-bl-md',
                  'bg-card ring-1 ring-foreground/10 shadow-sm',
                )}
              >
                <CardContent
                  data-slot="card-content"
                  className="px-4 py-3 text-sm md:text-[0.8125rem] leading-relaxed"
                >
                  <MarkdownMessage content={msg.content} />
                  {msg.truncated && (
                    <p
                      data-slot="truncated-notice"
                      className="mt-3 rounded-md bg-amber-500/10 px-3 py-2 text-xs text-amber-700 ring-1 ring-amber-500/25 dark:text-amber-400"
                    >
                      ⚠ This answer was cut off before it finished. Ask again, or narrow the
                      question — do not treat the list above as complete.
                    </p>
                  )}
                </CardContent>

                {/* Citations footer — the visible grounding proof (D-09) */}
                {msg.citations && msg.citations.length > 0 && (
                  <CardFooter
                    data-slot="card-footer"
                    className="px-4 pb-3 pt-0 flex flex-wrap gap-1.5"
                  >
                    <span className="text-[0.6875rem] text-muted-foreground mr-1">
                      Sources:
                    </span>
                    {msg.citations.map((c) => (
                      <Badge
                        key={c.chunkId}
                        variant="secondary"
                        className="text-[0.625rem] font-mono px-1.5 py-0.5 h-auto"
                        title={c.snippet ?? c.chunkId}
                      >
                        {c.chunkId}
                      </Badge>
                    ))}
                  </CardFooter>
                )}
              </Card>
            </div>
          ),
        )}

        {/* Covers only the gap before an assistant message exists (the placeholder is created
            when the turn is sent, so normally the pending card above is the one indicator).
            quick-kayinleong-118 replaced the three "thinking" dots. */}
        {isStreaming && !messages.some((m) => m.role === 'assistant' && m.pending) && (
          <div className="flex justify-start" data-streaming="true">
            <AnswerProgress />
          </div>
        )}
      </div>
    </ScrollArea>
  )
}
