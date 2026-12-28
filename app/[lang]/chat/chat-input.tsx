'use client'

/**
 * app/[lang]/chat/chat-input.tsx — Client-side chat input island.
 *
 * "use client" — this component uses React state + browser APIs (Firebase Auth,
 * ReadableStream, fetch). It is the ONLY interactive leaf in the chat shell;
 * the page.tsx remains a server component.
 *
 * Chat protocol:
 *   1. User types a message and presses Send or Enter (or taps a suggestion card).
 *   2. The ID token is fetched from Firebase Auth (getIdToken()).
 *   3. A POST request is sent to /api/chat with Bearer auth + messages array.
 *   4. The response body is a ReadableStream; tokens are decoded and appended
 *      incrementally to the assistant message (SSE proof).
 *   5. On a handoff signal in the response, a sonner toast is shown (D-10).
 *
 * AI SDK v5 note: useChat is not exported from ai@5.0.193.
 * This component implements the same chat-state pattern using React useState
 * + fetch + ReadableStream. The stream protocol parses UIMessageChunk format
 * by extracting text delta events from the SSE data lines.
 *
 * Redesign (quick-kayinleong-032): unified rounded input + lime icon send button
 * + footer AI-disclosure microcopy; `submittedSuggestion` seeds+sends a hero card.
 *
 * References: 01-PATTERNS.md Tier-A chat-input (lines 110-132).
 */

import { useState, useRef, useCallback, useEffect } from 'react'
import { useTranslations } from 'next-intl'
import { scrubPdpaTokens } from '@/src/audit/scrub'
import { toast } from 'sonner'
import { useRouter, useParams } from 'next/navigation'
import { signInUrlFor } from '@/src/auth/next-path'
import { loadConversationMessages } from './load-conversation-messages'
import { clientAuth } from '@/src/firebase/client'
import { Textarea } from '@/components/ui/textarea'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { ChatMessage } from './message-list'
import type { FinderRow, MatchSummary, ProjectSheet } from '@/src/agents/finder/schema'
import {
  decodeReplyOutput,
  decodeFinderOutput,
  attachCollateral,
  attachFinderRows,
  attachProjectSheets,
  attachSummaries,
  salvageStructuredText,
} from './decode-structured-output'
import {
  parseTextChunk,
  parseStreamError,
  parseMessageMetadata,
  isTextBlockEnd,
  parseToolStart,
  TEXT_BLOCK_SEPARATOR,
} from './decode-stream-chunk'
import { nextProgress, type ProgressStage } from './answer-progress-stage'

// ─── Types ────────────────────────────────────────────────────────────────────

/** A one-shot suggestion send from the hero cards. `id` de-dupes re-fires. */
export interface SubmittedSuggestion {
  id: number
  text: string
  /**
   * Put the text in the input and focus it instead of sending (quick-kayinleong-116). Used by
   * the "paste a WhatsApp message" card: it seeds "Draft a reply to this message:" so the
   * agent only has to paste the client's message under it.
   */
  prefill?: boolean
}

interface ChatInputProps {
  /** Callback: when messages update (the server page re-renders the list) */
  onMessagesChange: (messages: ChatMessage[]) => void
  /**
   * Report the REAL streaming state upward (quick-kayinleong-048).
   *
   * chat-shell used to infer it as "last message is an assistant with content === ''",
   * which goes false the instant the first token lands — so the whole tool-call
   * round-trip mid-turn (e.g. Finder's searchProjects) showed no indicator at all and
   * the bubble appeared frozen half-written. Only this hook knows when the turn is
   * actually still in flight.
   */
  onStreamingChange?: (isStreaming: boolean) => void
  /** Initial messages (from server-loaded conversation history) */
  initialMessages?: ChatMessage[]
  /** The conversation ID for persistence */
  conversationId?: string
  /**
   * Language override from the chat-header ToggleGroup chip (CHAT-08).
   * When set, overrides per-message auto-detect in the route handler.
   */
  langOverride?: 'en' | 'ms' | 'zh'
  /**
   * One-shot suggestion send (redesign). When this changes to a new id, the input
   * seeds the text and dispatches it.
   */
  submittedSuggestion?: SubmittedSuggestion
  /** i18n copy */
  placeholder?: string
  sendLabel?: string
}

// ─── useChatStream hook ───────────────────────────────────────────────────────

function useChatStream({
  onMessagesChange,
  onStreamingChange,
  initialMessages = [],
  conversationId,
  langOverride,
  submittedSuggestion,
}: Pick<
  ChatInputProps,
  | 'onMessagesChange'
  | 'onStreamingChange'
  | 'initialMessages'
  | 'conversationId'
  | 'langOverride'
  | 'submittedSuggestion'
>) {
  // Localized copy for the failed-turn bubble. Reuses the existing `chat.error` key
  // rather than adding one, so this claim does not touch the i18n catalogs.
  const t = useTranslations('chat')
  const router = useRouter()
  const routeParams = useParams()

  /**
   * Send the agent to sign-in, carrying where they are so they come straight back
   * (quick-kayinleong-073).
   *
   * The chat page has a server-side gate, but a session can also lapse WHILE the tab is
   * open — the cookie holds a raw ID token good for one hour (quick-059) — and then the
   * only feedback was a toast on a surface that could no longer answer.
   */
  const bounceToSignIn = useCallback(() => {
    const lang = (routeParams?.lang as string) ?? 'en'
    router.push(signInUrlFor(lang, `/${lang}/chat`))
  }, [router, routeParams])

  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages)
  const [isStreaming, setIsStreaming] = useState(false)
  const [input, setInput] = useState('')
  const cidRef = useRef<string>(conversationId ?? '')
  // Initialize cidRef on mount; update when conversationId prop changes
  // (happens when user selects a thread from the history drawer — CHAT-07).
  useEffect(() => {
    if (conversationId) {
      // New thread selected from history — use it directly
      cidRef.current = conversationId
    } else if (!cidRef.current) {
      // No cid yet and no prop — leave empty; ensurePrimaryThread on the server
      // will create/look up the stable coach-${uid} thread (D-01 / Pitfall 2 fix).
      cidRef.current = ''
    }
  }, [conversationId])

  // Re-seed the visible transcript when the SELECTED conversation changes —
  // history select loads a thread's persisted messages, New conversation clears
  // them (quick-018). chat-shell sets historyMessages + activeCid together, so
  // both deps update in one commit. These deps only change on select/new (never
  // during a stream — onMessagesChange feeds back into chat-shell's own mirror,
  // not historyMessages), so this re-seed never clobbers an in-flight response.
  // setState-in-effect is intentional here (same pattern as conversation-list.tsx).
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    setMessages(initialMessages ?? [])
  }, [conversationId, initialMessages])
  /* eslint-enable react-hooks/set-state-in-effect */

  // Keep parent in sync when messages update
  useEffect(() => {
    onMessagesChange(messages)
  }, [messages, onMessagesChange])

  // Keep parent in sync with the real streaming state (quick-kayinleong-048).
  useEffect(() => {
    onStreamingChange?.(isStreaming)
  }, [isStreaming, onStreamingChange])

  const sendMessage = useCallback(async (
    textOverride?: string,
  ) => {
    // textOverride lets a suggestion card dispatch its prompt without waiting on
    // the async setInput state to settle (avoids a stale-input race).
    const text = (textOverride ?? input).trim()
    if (!text || isStreaming) return

    // Optimistically add the user message
    const userMsg: ChatMessage = {
      id: `user-${Date.now()}`,
      role: 'user',
      content: text,
    }
    const nextMessages = [...messages, userMsg]
    // The assistant placeholder exists from the moment the turn is sent and is PENDING until
    // the turn ends, so the chat shows one progress card for the whole wait and never the
    // model's narration or the half-typed envelope (quick-kayinleong-118). The request body
    // below is built from `nextMessages`, so the placeholder is never sent to the server.
    // Every path out of this function clears it — see the `finally` at the bottom.
    const assistantMsgId = `assistant-${Date.now()}`
    const assistantMsg: ChatMessage = {
      id: assistantMsgId,
      role: 'assistant',
      content: '',
      citations: [],
      pending: true,
      progress: { stage: 'reading' },
    }
    setMessages([...nextMessages, assistantMsg])
    setInput('')
    setIsStreaming(true)

    try {
      // Get a fresh Firebase ID token for the Bearer auth header.
      // authStateReady() first (quick-kayinleong-046 / RC-5): Firebase restores LOCAL
      // persistence asynchronously, so immediately after a page reload `currentUser` is
      // still null for a beat. Reading it synchronously made the FIRST send after a
      // refresh bail out with a bogus "You are not signed in" — one of the two halves of
      // the reported "refreshed and it stopped responding".
      await clientAuth.authStateReady()
      const currentUser = clientAuth.currentUser
      if (!currentUser) {
        // Send them to sign-in rather than leaving them on a chat surface that cannot
        // answer (quick-kayinleong-073). They come straight back here afterwards.
        toast.error('Please sign in to continue.')
        setIsStreaming(false)
        bounceToSignIn()
        return
      }
      const idToken = await currentUser.getIdToken()

      // POST to /api/chat with Bearer auth
      // langOverride: passed when the user has pinned a language via the header chip (CHAT-08)
      // No pillar and no lead in the body (quick-kayinleong-116): the server decides between
      // Finder and Reply from the message itself and says which on the stream's `start` chunk.
      const requestBody: {
        messages: Array<{ role: string; content: string }>
        cid: string
        langOverride?: 'en' | 'ms' | 'zh'
      } = {
        messages: nextMessages.map((m) => ({ role: m.role, content: m.content })),
        cid: cidRef.current,
      }
      if (langOverride) {
        requestBody.langOverride = langOverride
      }

      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(requestBody),
      })

      if (!response.ok) {
        const status = response.status

        if (status === 401) {
          // The cookie holds a raw ID token that expires after an hour (quick-059), so a
          // long-lived tab lands here routinely. A toast alone left the agent stuck.
          toast.error('Session expired. Please sign in again.')
          setIsStreaming(false)
          bounceToSignIn()
          return
        } else if (status === 429) {
          // TOKEN_CAP is a 24-HOUR window (src/ratelimit/window.ts), not hourly — the
          // old copy told agents to "wait a few minutes" for a limit that resets
          // tomorrow (quick-kayinleong-046).
          toast.warning("You've reached your daily usage limit. It resets in 24 hours.")
        } else {
          toast.error('Something went wrong. Please try again.')
        }
        setIsStreaming(false)
        return
      }

      // Read the SSE stream incrementally (the pending placeholder was added at send time)
      const reader = response.body?.getReader()
      if (!reader) {
        setIsStreaming(false)
        return
      }

      const decoder = new TextDecoder()
      // Server-authoritative per-turn signal (quick-kayinleong-046). The client used to
      // infer all of this itself and got it wrong in Auto mode.
      let serverPillar: 'coach' | 'finder' | 'reply' | undefined
      let serverCitations: string[] = []
      let kbMiss = false
      let truncated = false
      // Authoritative collateral keyed by projectId (quick-kayinleong-071). Derived from
      // the tool results server-side, because the model chose a different subset of URLs to
      // transcribe on every run — 19, then 10, then 9 for the same projects.
      let serverCollateral: Record<string, Array<{ type: string; url: string }>> | undefined
      // The COMPLETE Finder result table, server-derived (quick-085). Undefined on a
      // truncated turn — the persisted envelope carries the rows for that path.
      let serverFinderRows: FinderRow[] | undefined
      // The project sheets for a details answer, server-built (quick-kayinleong-103).
      let serverProjectSheets: ProjectSheet[] | undefined
      let serverSummaries: MatchSummary[] | undefined
      // Did the stream reach its `finish` chunk? A turn cut short by the platform never
      // does, and that is where the server's collateral map rides (quick-kayinleong-072).
      let sawFinish = false
      let streamError: string | null = null
      // Did the model just CLOSE a text block? The next delta then opens a new one and
      // needs a paragraph break before it (quick-kayinleong-054).
      //
      // This tracks the `text-end` EVENT rather than watching the delta id change, because
      // the SDK reuses id "0" for every block in a turn — so the id-change test from
      // quick-048 never fired and the blocks welded together anyway.
      let sawTextBlockEnd = false
      let buffer = ''
      // Where the card's progress is up to (quick-kayinleong-118). Driven by real stream
      // events; only pushed into state when the stage or pillar actually changes, not per token.
      let progressStage: ProgressStage = 'reading'
      let progressPillar: 'coach' | 'finder' | 'reply' | undefined
      const pushProgress = () => {
        const stage = progressStage
        const pillar = progressPillar
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId && m.pending ? { ...m, progress: { stage, pillar } } : m,
          ),
        )
      }
      // Accumulate the full assistant text so we can decode a Reply/Finder turn's
      // structured-output JSON on completion (the card-variant decode bridge).
      let assistantContent = ''
      let rawAssistantContent = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })

        // Process complete lines from the buffer
        const lines = buffer.split('\n')
        buffer = lines.pop() ?? '' // Keep the incomplete last line in the buffer

        for (const line of lines) {
          const trimmed = line.trim()
          if (!trimmed || trimmed.startsWith(':')) continue // SSE comment / heartbeat

          // Strip "data: " prefix if present (SSE format)
          const dataLine = trimmed.startsWith('data: ') ? trimmed.slice(6) : trimmed

          // Server-reported metadata: pillar arrives on the `start` chunk (before any
          // text, so the decoder below is never a guess); citations + kbMiss arrive on
          // `finish`. Replaces the old isHandoffChunk substring sniff, which only
          // worked while the Coach's JSON envelope was leaking as literal text.
          const meta = parseMessageMetadata(dataLine)
          if (meta) {
            if (meta.pillar) serverPillar = meta.pillar
            if (meta.pillar && progressPillar !== meta.pillar) {
              progressPillar = meta.pillar
              pushProgress()
            }
            if (meta.citations) serverCitations = meta.citations
            if (meta.kbMiss !== undefined) kbMiss = meta.kbMiss
            if (meta.truncated) truncated = true
            if (meta.collateralByProject) serverCollateral = meta.collateralByProject
            if (meta.finderRows) serverFinderRows = meta.finderRows
            if (meta.projectSheets) serverProjectSheets = meta.projectSheets
            if (meta.summaries) serverSummaries = meta.summaries
            // `citations` and `kbMiss` only ever ride on `finish`, so their presence is how
            // we know the turn completed.
            if (meta.kbMiss !== undefined || meta.citations) sawFinish = true
          }

          // A mid-stream failure arrives as an `error` chunk on an already-200 response.
          // Capturing it is what turns "empty bubble, spinner stuck forever" into a real
          // error state (RC-3).
          const errText = parseStreamError(dataLine)
          if (errText) streamError = errText

          // A closed block means the next delta starts a new one.
          if (isTextBlockEnd(dataLine)) sawTextBlockEnd = true

          // A tool call moves the progress card on (searching / details). The text is still
          // accumulated below exactly as before — the decoders need it — it just is not shown.
          const toolName = parseToolStart(dataLine)
          if (toolName) {
            const next = nextProgress(progressStage, { kind: 'tool', toolName })
            if (next !== progressStage) {
              progressStage = next
              pushProgress()
            }
          }

          // Extract text delta, separating step boundaries.
          const textChunk = parseTextChunk(dataLine)
          if (textChunk) {
            // The model closed a block and is writing again — usually it narrated, called
            // a tool, and resumed. Without a break the two weld together:
            // "Let me search the inventory now.{"matches": …". Only inserted when there is
            // already text, so a turn never opens with a blank line.
            const isNewBlock = sawTextBlockEnd && assistantContent.length > 0
            sawTextBlockEnd = false
            const addition =
              isNewBlock
                ? TEXT_BLOCK_SEPARATOR + textChunk.delta
                : textChunk.delta

            // Scrub the WHOLE accumulated text (not the chunk): a PDPA token split across
            // stream chunks is only recognizable once complete (quick-kayinleong-106).
            rawAssistantContent += addition
            assistantContent = scrubPdpaTokens(rawAssistantContent, t('hiddenAmount'))
            const scrubbed = assistantContent
            // Text after a tool ran means the answer itself is being written.
            const afterText = nextProgress(progressStage, { kind: 'text' })
            if (afterText !== progressStage) {
              progressStage = afterText
              pushProgress()
            }
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? { ...m, content: scrubbed }
                  : m,
              ),
            )
          }
        }
      }

      // ── Stream-level failure → visible error state (RC-3) ────────────────────
      // Must run BEFORE the decoders: a failed turn has no structured output to decode,
      // and leaving the placeholder bubble empty is what latched chat-shell's
      // `isStreaming` derivation (last message is an assistant with content === '').
      if (streamError || assistantContent.length === 0) {
        toast.error('The assistant could not finish that response. Please try again.')
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId && m.content.length === 0
              ? { ...m, content: t('error') }
              : m,
          ),
        )
        return
      }

      // ── Decode the structured output → MatchList / ReplyDraftCard ────────────
      // Gated on the pillar the SERVER reported on the `start` chunk (quick-kayinleong-046):
      // only the server knows whether the router chose Finder or Reply. The chain is
      // deliberately exclusive (never "try every decoder"), because ReplyOutput and
      // FinderOutput share an all-optional `clarifyingQuestion` field that would otherwise let
      // one pillar's output render as the other's card. No pillar reported (an older server)
      // means Finder, which is what that server always ran.
      //
      // Both agents emit their output as a JSON envelope in the final text (see the agents'
      // "Output Format"); on completion we decode it so message-list renders the interactive
      // card instead of a raw-JSON bubble.
      if (serverPillar === 'reply') {
        const replyOutput = decodeReplyOutput(assistantContent)
        if (replyOutput) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId
                ? {
                    ...m,
                    replyOutput,
                    replyIncoming: text,
                    replyLang: langOverride ?? 'en',
                  }
                : m,
            ),
          )
        } else {
          // A truncated Reply envelope must not reach the agent as raw JSON (quick-051).
          const salvaged = salvageStructuredText(assistantContent)
          if (salvaged) {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantMsgId ? { ...m, content: salvaged } : m)),
            )
          }
        }
      } else {
        const decoded = decodeFinderOutput(assistantContent)
        // Merge the server's collateral over whatever the model did or did not emit
        // (quick-071). The same map is written into the persisted envelope server-side, so
        // a revisited turn shows exactly these files too.
        const finderOutput = decoded
          ? attachSummaries(
              attachProjectSheets(
                attachFinderRows(attachCollateral(decoded, serverCollateral), serverFinderRows),
                serverProjectSheets,
              ),
              serverSummaries,
            )
          : null
        if (finderOutput) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId ? { ...m, finderOutput } : m,
            ),
          )
        } else {
          // The envelope did not decode — most often because it arrived truncated, so the
          // JSON has no closing brace. Without this the raw text falls through to
          // MarkdownMessage and the agent gets a wall of {"matches":[{"projectId":...
          // Recover the prose the model actually wrote for them (quick-051).
          const salvaged = salvageStructuredText(assistantContent)
          if (salvaged) {
            setMessages((prev) =>
              prev.map((m) => (m.id === assistantMsgId ? { ...m, content: salvaged } : m)),
            )
          }
        }
      }

      // Attach the server's citation chunk IDs to the rendered message (grounding
      // mandate, D-09). These come from the real retrieval tool results, not from the
      // model restating them — see app/api/chat/route.ts messageMetadata.
      if (serverCitations.length > 0) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? { ...m, citations: serverCitations.map((chunkId) => ({ chunkId })) }
              : m,
          ),
        )
      }

      // ── Truncated turn → reload the row the server actually stored (quick-072) ──
      //
      // The server checkpoints the reply mid-generation (quick-070) and attaches the real
      // collateral to every checkpoint, so what is ON DISK is richer than what reached the
      // browser when a turn is cut short: the agent otherwise sees project cards with no
      // files, then the files appear if they navigate away and back.
      //
      // Only on the truncated path. A completed turn already has everything and must not
      // pay a Firestore read.
      // NO `finish` metadata means the stream DIED rather than ended (quick-kayinleong-089).
      //
      // This is the case the server-reported `truncated` flag cannot cover: when the Netlify
      // function is killed at its 30s ceiling the process is gone, so onFinish never runs,
      // no finish metadata is ever emitted, and nothing server-side gets a chance to say so.
      // Observed in production: `Duration: 30000 ms` exactly, against 5187.21 ms for a
      // healthy request on the same route — a wall-clock kill, not a slow answer.
      //
      // The absence of `finish` IS the signal, and the client is the only party still
      // running. Without this, a turn cut off mid unit-price table renders as a clean,
      // finished answer.
      if (!sawFinish) truncated = true

      // Written HERE, after both signals are known — the server's `truncated` metadata AND
      // the missing-`finish` inference above. An earlier write would miss the timeout case
      // entirely, which is the one that actually happens.
      if (truncated) {
        setMessages((prev) =>
          prev.map((m) => (m.id === assistantMsgId ? { ...m, truncated: true } : m)),
        )
      }

      const liveCid = cidRef.current
      if (!sawFinish && liveCid) {
        try {
          // The final checkpoint may still be in flight as the stream dies.
          await new Promise((r) => setTimeout(r, 1200))
          const restored = await loadConversationMessages(liveCid, t('hiddenAmount'))
          const lastAssistant = [...restored].reverse().find((m) => m.role === 'assistant')
          if (lastAssistant && (lastAssistant.finderOutput || lastAssistant.content.length > 0)) {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantMsgId
                  ? {
                      ...m,
                      content: lastAssistant.content || m.content,
                      finderOutput: lastAssistant.finderOutput ?? m.finderOutput,
                    }
                  : m,
              ),
            )
          }
        } catch {
          // Best-effort: the agent keeps the partial render they already have.
        }
      }

      // Surface KB-miss as a toast (D-10). Now driven by the server's tool-result-derived
      // signal instead of a substring match on the leaked JSON envelope.
      if (kbMiss) {
        toast.info(
          "I couldn't find a D2 knowledge base article for this. Your senior coach has been notified.",
          { duration: 6000 },
        )
      }
    } catch (err) {
      void err
      toast.error('Something went wrong. Please try again.')
    } finally {
      // The one place a turn stops being pending, whatever way it ended: completed, stream
      // error, truncated, 401/429/other non-OK, a thrown exception, or a missing body. A turn
      // must never be left pending, or its card would spin forever and hide the answer.
      //
      // A placeholder that never received anything (a non-OK response, a sign-in bounce, a
      // thrown fetch) is removed rather than shown as an empty bubble — the toast already told
      // the agent what happened, as before this change. A stream failure wrote the error text
      // into the bubble, so it has content and stays.
      setMessages((prev) =>
        prev
          .filter(
            (m) =>
              !(
                m.id === assistantMsgId &&
                m.pending &&
                m.content.length === 0 &&
                !m.finderOutput &&
                !m.replyOutput
              ),
          )
          .map((m) =>
            m.id === assistantMsgId && m.pending
              ? { ...m, pending: false, progress: undefined }
              : m,
          ),
      )
      setIsStreaming(false)
    }
  }, [input, isStreaming, messages, langOverride, t, bounceToSignIn])

  // ── Suggestion-card dispatch (redesign) ──────────────────────────────────────
  // When a hero card is tapped, chat-shell bumps submittedSuggestion. Seed the input and
  // dispatch with an explicit text argument.
  const lastSuggestionId = useRef<number>(0)
  useEffect(() => {
    if (
      submittedSuggestion &&
      !submittedSuggestion.prefill &&
      submittedSuggestion.id !== lastSuggestionId.current
    ) {
      lastSuggestionId.current = submittedSuggestion.id
      setInput(submittedSuggestion.text)
      void sendMessage(submittedSuggestion.text)
    }
  }, [submittedSuggestion, sendMessage])

  // A prefill (the "paste a WhatsApp message" card) only seeds the input and waits for the
  // agent to paste; it is never sent (quick-kayinleong-116).
  const lastPrefillId = useRef<number>(0)
  useEffect(() => {
    if (
      submittedSuggestion?.prefill &&
      submittedSuggestion.id !== lastPrefillId.current
    ) {
      lastPrefillId.current = submittedSuggestion.id
      setInput(submittedSuggestion.text)
    }
  }, [submittedSuggestion])

  return { messages, isStreaming, input, setInput, sendMessage }
}

// ─── ChatInput component ──────────────────────────────────────────────────────

/**
 * Chat input component — the "use client" island for the chat surface.
 *
 * Composes the vendored Textarea + Button into a single rounded input bar with a
 * lime icon send button, plus a persistent AI-disclosure microcopy line.
 */
export function ChatInput({
  onMessagesChange,
  onStreamingChange,
  initialMessages,
  conversationId,
  langOverride,
  submittedSuggestion,
  placeholder = 'Ask about D2 projects, or paste a WhatsApp message to draft a reply…',
  sendLabel = 'Send',
}: ChatInputProps) {
  const t = useTranslations('chat')
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const { input, setInput, sendMessage, isStreaming } = useChatStream({
    onMessagesChange,
    onStreamingChange,
    initialMessages,
    conversationId,
    langOverride,
    submittedSuggestion,
  })

  // A prefilled suggestion (the "paste a WhatsApp message" card) leaves the cursor in the box,
  // after the seeded text, ready for the paste (quick-kayinleong-116).
  const prefillId = submittedSuggestion?.prefill ? submittedSuggestion.id : null
  useEffect(() => {
    if (prefillId === null) return
    const el = textareaRef.current
    if (!el) return
    const timer = window.setTimeout(() => {
      el.focus()
      el.setSelectionRange(el.value.length, el.value.length)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [prefillId])

  // Handle keyboard submit: Enter = send (Shift+Enter = new line)
  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault()
      void sendMessage()
    }
  }

  return (
    <div
      data-slot="chat-input-bar"
      className="shrink-0 bg-background px-3 pb-3 pt-2"
    >
      <div className="mx-auto w-full max-w-2xl">
        {/* Unified rounded input surface — textarea + lime send button */}
        <div
          className={cn(
            'flex items-end gap-2 rounded-2xl border border-border bg-card p-2 shadow-sm',
            'transition-colors focus-within:border-primary/60 focus-within:ring-2 focus-within:ring-ring/40',
          )}
        >
          <Textarea
            ref={textareaRef}
            data-slot="chat-textarea"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={placeholder}
            disabled={isStreaming}
            rows={1}
            className={cn(
              'flex-1 resize-none border-0 bg-transparent px-2 py-1.5 shadow-none',
              'min-h-9 max-h-40 field-sizing-content',
              'focus-visible:border-0 focus-visible:ring-0',
              // Mobile-readable text size (per 01-PATTERNS.md textarea pattern)
              'text-base md:text-sm',
            )}
            aria-label="Chat message"
          />

          <Button
            data-slot="send-button"
            size="icon"
            onClick={() => void sendMessage()}
            disabled={isStreaming || !input.trim()}
            aria-label={sendLabel}
            className="size-9 shrink-0 self-end rounded-xl"
          >
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              strokeLinecap="round"
              strokeLinejoin="round"
              className="h-4 w-4"
              aria-hidden="true"
            >
              <path d="m22 2-7 20-4-9-9-4Z" />
              <path d="M22 2 11 13" />
            </svg>
          </Button>
        </div>

        {/* Persistent AI-disclosure microcopy (CHAT-05) */}
        <p className="mt-2 text-center text-xs text-muted-foreground">
          {t('footerDisclosure')}
        </p>
      </div>
    </div>
  )
}
