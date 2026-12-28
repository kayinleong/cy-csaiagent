'use client'

/**
 * app/[lang]/chat/hero-empty-state.tsx — First-run hero for the chat surface
 * (redesign quick-kayinleong-032).
 *
 * Renders the serif greeting, subtitle, and a 2×2 grid of suggestion cards that
 * seed the first message. Shown by chat-shell only when the transcript is empty.
 *
 * One automatic chat (quick-kayinleong-116): four Finder prompts that send on tap, plus one
 * "paste a WhatsApp message" card that seeds the input (and waits for the paste) so the
 * agent can get a reply draft. Tapping a card pins no mode, because there is no mode to pin:
 * the server detects a pasted message and routes it to the Reply Assistant.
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
  /** Fired by the "paste a WhatsApp message" card — seeds the input, does NOT send. */
  onPrefill?: (text: string) => void
}

export function HeroEmptyState({ onSuggestion, onPrefill }: HeroEmptyStateProps) {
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

          {/* ── Reply card: draft a WhatsApp reply (seeds the input, waits for the paste) ── */}
          {onPrefill && (
            <button
              type="button"
              data-slot="hero-reply-card"
              onClick={() => onPrefill(t('suggestions.replyPrefill'))}
              className={cn(
                'group flex flex-col gap-1.5 rounded-xl border border-border bg-card p-4 text-left sm:col-span-2',
                'transition-colors hover:border-primary/60 hover:bg-accent/40',
                'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1',
              )}
            >
              <span className="text-sm font-medium leading-snug text-foreground">
                {t('suggestions.replyPaste')}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  )
}
