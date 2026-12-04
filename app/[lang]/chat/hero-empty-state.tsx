'use client'

/**
 * app/[lang]/chat/hero-empty-state.tsx — First-run hero for the chat surface
 * (redesign quick-kayinleong-032).
 *
 * Renders the serif greeting, subtitle, and a 2×2 grid of suggestion cards that
 * seed the first message. Shown by chat-shell only when the transcript is empty.
 *
 * The chat is Finder-only (quick-kayinleong-111): the four cards are all Finder prompts, tapping
 * one just sends its text — it pins no mode, because there is no mode to pin.
 *
 * The greeting uses the signed-in agent's first name when Firebase Auth exposes a
 * displayName; otherwise it falls back to a name-less greeting (heroGreetingNoName).
 */

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { onAuthStateChanged } from 'firebase/auth'
import { clientAuth } from '@/src/firebase/client'
import { cn } from '@/lib/utils'

/** Suggestion cards — i18n keys under `chat.suggestions.*`, all Finder prompts. */
export const HERO_SUGGESTION_KEYS = ['finder', 'finderInvest', 'finderFamily', 'finderCompare'] as const

interface HeroEmptyStateProps {
  /** Fired when a suggestion card is tapped — seeds + sends the prompt. */
  onSuggestion: (prompt: string) => void
}

export function HeroEmptyState({ onSuggestion }: HeroEmptyStateProps) {
  const t = useTranslations('chat')
  const [firstName, setFirstName] = useState<string>('')

  useEffect(() => {
    // Resolve the agent's first name for the greeting (best-effort — the hero
    // renders immediately with the name-less greeting until auth resolves).
    const unsub = onAuthStateChanged(clientAuth, (user) => {
      const display = user?.displayName?.trim() ?? ''
      setFirstName(display ? display.split(/\s+/)[0] : '')
    })
    return () => unsub()
  }, [])

  const greeting = firstName
    ? t('heroGreeting', { name: firstName })
    : t('heroGreetingNoName')

  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto flex min-h-full w-full max-w-2xl flex-col items-center justify-center px-4 py-10">
        {/* ── Hero ─────────────────────────────────────────────────────────── */}
        <h1 className="text-balance text-center font-heading text-3xl font-normal tracking-tight text-foreground sm:text-4xl md:text-5xl">
          {greeting}
        </h1>
        <p className="mx-auto mt-3 max-w-md text-balance text-center text-sm text-muted-foreground sm:text-base">
          {t('heroSubtitleFinder')}
        </p>

        {/* ── Suggestion cards (2×2) ───────────────────────────────────────── */}
        <div className="mt-8 grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
          {HERO_SUGGESTION_KEYS.map((key) => {
            const prompt = t(`suggestions.${key}`)
            return (
              <button
                key={key}
                type="button"
                onClick={() => onSuggestion(prompt)}
                className={cn(
                  'group flex flex-col gap-1.5 rounded-xl border border-border bg-card p-4 text-left',
                  'transition-colors hover:border-primary/60 hover:bg-accent/40',
                  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
                )}
              >
                <span className="text-sm font-medium leading-snug text-foreground">
                  {prompt}
                </span>
              </button>
            )
          })}
        </div>
      </div>
    </div>
  )
}
