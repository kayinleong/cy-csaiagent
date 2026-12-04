'use client'

/**
 * app/[lang]/chat/chat-header.tsx — Top navigation bar for the chat surface
 * (redesign quick-kayinleong-032).
 *
 * Layout (left → right), matching the D2 brand screenshot:
 *   LEFT   — conversation-history button, D2 lime logo, app name, persistent "AI" badge
 *   RIGHT  — EN / BM / 中文 reply-language toggles (CHAT-08), "Talk to my coach" pill
 *            (CHAT-06), and sign-out (quick-kayinleong-074)
 *
 * Preserved contracts (do not remove — referenced by e2e + PDPA):
 *   - data-slot="chat-header"        (e2e/finder-flow.spec.ts)
 *   - AI badge, text "AI", visible   (e2e/disclosure.spec.ts getByTestId('ai-badge'), CHAT-05)
 *   - data-slot="talk-to-coach-button" + requestHandoff Server Action (CHAT-06)
 *
 * Security:
 *   - requestHandoff re-verifies the session server-side (fail-closed).
 *   - contextBundle carries references/summaries only — no raw PII (T-02-11).
 *   - langOverride is validated on the server too (T-02-12).
 *
 * There is NO mode switch (quick-kayinleong-111): every message goes to the Finder, so the
 * old Auto / Coach / Finder / Reply control was removed.
 *
 * References: D-04, D-05, CHAT-05, CHAT-06, CHAT-08.
 */

import { useState } from 'react'
import { useLocale, useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { LogOut, LifeBuoy } from 'lucide-react'
import { useSignOut } from '../_components/use-sign-out'
import { cn } from '@/lib/utils'
import { requestHandoff } from '@/app/_actions/chat'

export type LangOverride = 'en' | 'ms' | 'zh'

const LANG_OPTIONS: LangOverride[] = ['en', 'ms', 'zh']

interface ChatHeaderProps {
  /** The active conversation ID — passed into the handoff context bundle. */
  conversationId: string
  /** Callback: invoked when the user selects a language override. */
  onLangOverride: (lang: LangOverride | undefined) => void
  /** Current override value (controlled — parent owns state). */
  langOverride?: LangOverride
  /** Callback: open the conversation history drawer. */
  onOpenHistory: () => void
}

/**
 * Top navigation for the chat surface. See file header for the preserved contracts.
 */
export function ChatHeader({
  conversationId,
  onLangOverride,
  langOverride,
  onOpenHistory,
}: ChatHeaderProps) {
  const t = useTranslations('chat')
  // 'nav' already carries the signOut label used by the sidebar — no new catalog key.
  const tNav = useTranslations('nav')
  const { signOut, isPending } = useSignOut()
  const locale = useLocale()
  const [isHandoffPending, setIsHandoffPending] = useState(false)

  // The visually-active language: the pinned override, else the current UI locale
  // (so something is always highlighted, matching the screenshot). Clicking the
  // active one clears the override back to per-message auto-detect (CHAT-08).
  const activeLang = (langOverride ?? locale) as LangOverride

  const handleHandoff = async () => {
    if (isHandoffPending) return
    setIsHandoffPending(true)
    try {
      const result = await requestHandoff(conversationId)
      if (result.ok) {
        toast.success(t('talkToCoachSent'), { duration: 5000 })
      } else {
        toast.error(t('talkToCoachError'))
      }
    } catch {
      toast.error(t('talkToCoachError'))
    } finally {
      setIsHandoffPending(false)
    }
  }

  const handleLangClick = (lang: LangOverride) => {
    // Toggle-off when the pinned language is clicked again → revert to auto-detect.
    onLangOverride(lang === langOverride ? undefined : lang)
  }

  return (
    <header
      data-slot="chat-header"
      className="shrink-0 sticky top-0 z-20 border-b border-border bg-background/85 backdrop-blur"
    >
      <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-2 px-3 sm:px-4">
        {/* ── LEFT: history · logo · name · AI badge ─────────────────────────── */}
        <div className="flex min-w-0 items-center gap-2">
          <Button
            variant="ghost"
            size="icon"
            onClick={onOpenHistory}
            className="size-8 shrink-0 text-muted-foreground"
            aria-label={t('history')}
          >
            <HistoryIcon className="h-4 w-4" />
          </Button>

          {/* D2 lime logo mark — hidden below sm (quick-kayinleong-081).
              It is decorative (aria-hidden) and the wordmark beside it is already hidden on
              mobile, so it is dropped to keep a 375px header on one row. The AI badge stays: CHAT-05 requires that one to be
              persistent. */}
          <div
            aria-hidden="true"
            className="hidden size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-[0.8rem] font-bold tracking-tight text-primary-foreground sm:flex"
          >
            D2
          </div>

          <span className="hidden truncate text-sm font-medium sm:block">
            D2 Agent Assistant
          </span>

          {/* Persistent AI disclosure badge (CHAT-05) — e2e getByTestId('ai-badge') */}
          <Badge
            data-slot="ai-badge"
            data-testid="ai-badge"
            variant="secondary"
            className="h-auto shrink-0 px-1.5 py-0.5 text-[0.625rem] font-medium"
          >
            {t('aiBadge')}
          </Badge>
        </div>

        {/* ── RIGHT: language toggles + talk-to-coach + sign-out ─────────────── */}
        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <div className="hidden items-center gap-0.5 sm:flex" aria-label={t('langOverride.label')}>
            {LANG_OPTIONS.map((lang) => (
              <button
                key={lang}
                type="button"
                onClick={() => handleLangClick(lang)}
                aria-label={t(`langOverride.${lang}`)}
                aria-pressed={activeLang === lang}
                className={cn(
                  'rounded-md px-1.5 py-1 text-xs font-medium transition-colors',
                  activeLang === lang
                    ? 'text-foreground'
                    : 'text-muted-foreground/60 hover:text-foreground',
                )}
              >
                {t(`langOverride.${lang}`)}
              </button>
            ))}
          </div>

          {/* Icon-only below sm (quick-kayinleong-081). The full pill is ~135px of a 375px
              header. aria-label carries the meaning either way. */}
          <Button
            data-slot="talk-to-coach-button"
            onClick={() => void handleHandoff()}
            disabled={isHandoffPending}
            aria-label={t('talkToCoach')}
            title={t('talkToCoach')}
            className="size-8 shrink-0 rounded-full p-0 text-xs font-semibold sm:h-8 sm:w-auto sm:px-3"
          >
            <LifeBuoy className="h-4 w-4 sm:hidden" aria-hidden="true" />
            <span className="hidden sm:inline">{t('talkToCoach')}</span>
          </Button>

          {/* Sign out (quick-kayinleong-074). The chat surface renders no sidebar, so this
              was the only authenticated page with no way out — and it is where a new agent
              lands by default after signing in.

              Icon-only: this header already carries history, three
              language chips and the coach pill, and it has to survive a 375px phone. The
              aria-label carries the meaning, and `title` gives pointer users a tooltip. */}
          <Button
            data-slot="sign-out-button"
            variant="ghost"
            size="icon"
            onClick={signOut}
            disabled={isPending}
            aria-label={tNav('signOut')}
            title={tNav('signOut')}
            className="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </Button>
        </div>
      </div>
    </header>
  )
}

// ─── Inline icon ─────────────────────────────────────────────────────────────

function HistoryIcon({ className }: { className?: string }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
      aria-hidden="true"
    >
      <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l4 2" />
    </svg>
  )
}
