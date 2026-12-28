'use client'

/**
 * app/[lang]/chat/chat-shell.tsx — Client island bridging all chat surface components.
 *
 * This is the root client component for the chat surface (one automatic Finder + Reply chat,
 * no mode switch, no lead). It owns:
 *   - Disclosure modal gate (first-run AI disclosure — CHAT-05)
 *   - Active conversation ID (cid) state (D-01 / CHAT-02 / CHAT-07)
 *   - Language override state (CHAT-08 — propagated to ChatInput → POST body)
 *   - Conversation history drawer (CHAT-07)
 *   - Chat header (CHAT-05/06/08 — AI badge, handoff button, lang chip)
 *   - MessageList (renders streamed tokens + citations)
 *   - ChatInput (sticky bottom, fires POST /api/chat with Bearer token)
 *
 * Layout:
 *   - ChatHeader: sticky top (z-10)
 *   - DisclosureModal: overlays the whole surface on first visit
 *   - ConversationList: Sheet/drawer (from the left)
 *   - MessageList: flex-1, scrollable
 *   - ChatInput: sticky bottom
 *
 * Core/shell rule: this file is in app/ — it may import from src/ but src/ must
 * never import from app/.
 */

import { useState, useEffect, useRef } from 'react'
import { useTranslations } from 'next-intl'
import { MessageList } from './message-list'
import { ChatInput, type SubmittedSuggestion } from './chat-input'
import { ChatHeader, type LangOverride } from './chat-header'
import { DisclosureModal } from './disclosure-modal'
import { ConversationList } from './conversation-list'
import { HeroEmptyState } from './hero-empty-state'
import { loadConversationMessages } from './load-conversation-messages'
import { clientAuth } from '@/src/firebase/client'
import type { ChatMessage } from './message-list'

/**
 * localStorage key holding the agent's current thread id (quick-kayinleong-046).
 *
 * Chosen over a `?c=` search param for the minimal fix: reading `useSearchParams()`
 * would force a <Suspense> boundary around this shell. A shareable URL is the better
 * long-term shape and is filed as a follow-up.
 */
const ACTIVE_CID_KEY = 'd2-active-cid'

/** Generate a unique conversation id for a brand-new session (quick-033). */
function newConversationId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  return `chat-${rand}`
}

interface ChatShellProps {
  placeholder: string
  sendLabel: string
}

export function ChatShell({ placeholder, sendLabel }: ChatShellProps) {
  // Label for a PDPA token in a reloaded transcript (quick-kayinleong-106).
  const hiddenLabel = useTranslations('chat')('hiddenAmount')

  // ── Disclosure gate (CHAT-05) ────────────────────────────────────────────────
  // disclosureAcked: starts false; set to true once the modal is dismissed or
  // localStorage already contains the ack flag (handled inside DisclosureModal).
  const [disclosureAcked, setDisclosureAcked] = useState(false)

  // ── Conversation state (CHAT-07 / quick-033 / quick-035) ────────────────────
  // activeCid starts as a fresh chat-<uuid> session so EVERY conversation is a
  // chat-* thread — never the legacy empty-cid → coach-${uid} primary thread.
  // Lazy initializer: runs once; the id is internal state (not rendered), so the
  // server/client values differ harmlessly with no hydration mismatch.
  const [activeCid, setActiveCid] = useState<string>(() => newConversationId())

  // Read the persisted thread id ONCE, during the first client render — before any
  // effect can run. Doing this in an effect instead would race the persist effect
  // below, which would have already overwritten the stored value with the fresh uuid.
  // Guarded for SSR (no window on the server).
  const [storedCid] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null
    try {
      return window.localStorage.getItem(ACTIVE_CID_KEY)
    } catch {
      return null // private mode / storage disabled — fall back to a new thread
    }
  })

  // ── Language override (CHAT-08) ──────────────────────────────────────────────
  // undefined = auto-detect (franc-min per-message detection in the route).
  // 'en' | 'ms' | 'zh' = pinned language from the header chip.
  const [langOverride, setLangOverride] = useState<LangOverride | undefined>(undefined)

  // ── Conversation history drawer (CHAT-07) ────────────────────────────────────
  const [historyOpen, setHistoryOpen] = useState(false)

  // ── Messages state (shared between MessageList and ChatInput) ────────────────
  const [messages, setMessages] = useState<ChatMessage[]>([])

  // Transcript loaded from history when a past conversation is selected (CHAT-07 /
  // quick-018). Passed to ChatInput as `initialMessages`; ChatInput re-seeds its
  // canonical message state from it whenever the selected conversationId changes.
  const [historyMessages, setHistoryMessages] = useState<ChatMessage[]>([])

  // ── Suggestion-card dispatch (redesign quick-032) ────────────────────────────
  // A hero card tap pins its pillar then bumps this one-shot signal; ChatInput
  // seeds the text and sends. A monotonic id de-dupes React re-renders.
  const [submittedSuggestion, setSubmittedSuggestion] =
    useState<SubmittedSuggestion | undefined>(undefined)

  // ── Persist the active thread id ─────────────────────────────────────────────
  useEffect(() => {
    try {
      window.localStorage.setItem(ACTIVE_CID_KEY, activeCid)
    } catch {
      // Storage unavailable — refresh-restore degrades, nothing else breaks.
    }
  }, [activeCid])

  // ── Restore the previous thread on mount (quick-kayinleong-046) ──────────────
  // activeCid was minted fresh on EVERY mount, and loadConversationMessages had
  // exactly one call site — the history-drawer click handler. So nothing loaded a
  // transcript at mount: a browser refresh silently began a brand-new empty thread and
  // the conversation the agent was in the middle of appeared to be gone. That is the
  // reported "refreshed the chat history and it went missing".
  const restoredRef = useRef(false)
  useEffect(() => {
    if (restoredRef.current || !storedCid) return
    restoredRef.current = true
    let cancelled = false
    void (async () => {
      try {
        // Wait for Firebase to rehydrate LOCAL persistence: the transcript read is
        // rules-gated on ownerUid, so reading it before auth settles is denied and the
        // fresh empty thread silently wins.
        await clientAuth.authStateReady()
        if (cancelled || !clientAuth.currentUser) return
        const history = await loadConversationMessages(storedCid, hiddenLabel)
        if (cancelled) return
        // Nothing to restore: the remembered thread no longer exists (its conversation was
        // deleted, e.g. a data cleanup) or was never written to. Stay on the fresh thread
        // minted above, with no toast and no retry. The persist effect has already replaced
        // the stale id in localStorage with the fresh one, so a refresh does not look again
        // (quick-kayinleong-116). The server also copes if this id ever reaches it:
        // ensureConversationOwned creates a missing conversation instead of failing.
        if (history.length === 0) return
        // Set the transcript and the cid together, in one commit — ChatInput's re-seed
        // effect keys on [conversationId, initialMessages], so splitting them across
        // commits can clobber an in-flight stream.
        setHistoryMessages(history)
        setMessages(history)
        setActiveCid(storedCid)
      } catch {
        // Denied/offline read: stay on the fresh thread rather than showing a
        // half-restored surface.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [storedCid, hiddenLabel])

  // Real streaming state, reported by ChatInput's useChatStream (quick-kayinleong-048).
  //
  // This was previously DERIVED as "last message is an assistant with content === ''",
  // which is only true before the first token arrives. Mid-turn tool calls — Finder's
  // parseCriteria → searchProjects → getCollateral, Coach's retrieveKnowledge — happen
  // AFTER some text has already streamed, so the indicator vanished and the bubble sat
  // half-written with no feedback for the entire tool round-trip. That is the reported
  // "stops here without loading indicator, then appends the rest once it got the
  // response". Only the hook that owns the fetch knows the turn is still in flight.
  const [isStreaming, setIsStreaming] = useState(false)

  // Selecting a past thread (quick-018): load its persisted transcript, then set
  // activeCid + the loaded messages together so ChatInput re-seeds with history.
  // Previously this only cleared messages and never fetched the transcript, so the
  // selected conversation rendered empty.
  const handleSelectConversation = async (cid: string) => {
    const history = await loadConversationMessages(cid, hiddenLabel)
    setHistoryMessages(history)
    setMessages(history) // show immediately; ChatInput converges via onMessagesChange
    setActiveCid(cid)
  }

  // New conversation = a genuinely SEPARATE session (quick-033). Generate a fresh
  // unique cid and switch to it; the route creates the owned thread doc on the first
  // message. Previously this set activeCid='' which re-resolved to the single primary
  // thread (coach-${uid}), so "new" chats concatenated into the previous one.
  const handleNewConversation = () => {
    setActiveCid(newConversationId())
    setHistoryMessages([])
    setMessages([])
  }

  // Tapping a hero suggestion card (or a Finder row's "Details" button): dispatch its prompt.
  // The server picks Finder or Reply from the message itself (quick-kayinleong-116), so there
  // is no pillar to carry.
  const handleSuggestion = (prompt: string) => {
    setSubmittedSuggestion({ id: Date.now(), text: prompt })
  }

  // The "paste a WhatsApp message" card: seed the input and wait for the paste (the server then
  // detects the pasted message and routes it to Reply; there is no lead to pick).
  const handlePrefill = (text: string) => {
    setSubmittedSuggestion({ id: Date.now(), text, prefill: true })
  }

  return (
    <>
      {/* ── First-run AI disclosure modal (CHAT-05) ──────────────────────────── */}
      {!disclosureAcked && (
        <DisclosureModal onAck={() => setDisclosureAcked(true)} />
      )}

      {/* ── Conversation history drawer (CHAT-07) ────────────────────────────── */}
      <ConversationList
        open={historyOpen}
        onClose={() => setHistoryOpen(false)}
        onSelectConversation={handleSelectConversation}
        onNewConversation={handleNewConversation}
      />

      {/* ── Sticky chat header (CHAT-05/06/08) ─────────────────────── */}
      <ChatHeader
        conversationId={activeCid}
        langOverride={langOverride}
        onLangOverride={setLangOverride}
        onOpenHistory={() => setHistoryOpen(true)}
      />

      {/* ── Message list — flex-1, scrollable (hero when empty) ─────────────── */}
      {messages.length === 0 && !isStreaming ? (
        <HeroEmptyState onSuggestion={handleSuggestion} onPrefill={handlePrefill} />
      ) : (
        <MessageList
          messages={messages}
          isStreaming={isStreaming}
          // A Finder table row's "Details" button (quick-kayinleong-085). Reuses the
          // existing one-shot suggestion path exactly — handleSuggestion sets
          // submittedSuggestion, which chat-input.tsx picks up by id and dispatches with
          // No new dispatch mechanism.
          onAsk={handleSuggestion}
          className="flex-1"
        />
      )}

      {/* ── Chat input — sticky bottom ───────────────────────────────────────── */}
      <ChatInput
        onMessagesChange={setMessages}
        onStreamingChange={setIsStreaming}
        initialMessages={historyMessages}
        conversationId={activeCid || undefined}
        langOverride={langOverride}
        submittedSuggestion={submittedSuggestion}
        placeholder={placeholder}
        sendLabel={sendLabel}
      />
    </>
  )
}
