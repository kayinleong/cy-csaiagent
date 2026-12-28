/**
 * reply-pillar-flag.test.ts — the chat has NO mode switch (quick-kayinleong-111), and one
 * automatic Finder + Reply chat (quick-kayinleong-116).
 *
 * REWRITTEN twice. This file used to pin REPLY_PILLAR_ENABLED (the Reply tab + hero card flag,
 * quick-075/076). quick-111 removed the switch and pinned the chat to the Finder; quick-116
 * (decision D1) made it ONE chat again that finds projects AND drafts WhatsApp replies,
 * detected automatically. The filename is kept so the history stays attached; it now asserts:
 * no switch, four Finder cards + one "paste a WhatsApp message" card that seeds the input,
 * no pillar or lead on a send, and output decoded by the pillar the SERVER reports.
 *
 * The components are called as plain functions with React's hooks stubbed (the repo has no
 * DOM test library), and the returned element tree is walked.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'
import { readFileSync } from 'node:fs'
import type { ReactElement, ReactNode } from 'react'

vi.mock('react', async () => {
  const actual = await vi.importActual<typeof import('react')>('react')
  return {
    ...actual,
    useState: (init: unknown) => [typeof init === 'function' ? (init as () => unknown)() : init, vi.fn()],
    useEffect: vi.fn(),
  }
})
vi.mock('next-intl', () => ({
  useTranslations: () => (key: string) => key,
  useLocale: () => 'en',
}))
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/app/_actions/chat', () => ({ requestHandoff: vi.fn() }))
vi.mock('../_components/use-sign-out', () => ({
  useSignOut: () => ({ signOut: vi.fn(), isPending: false }),
}))
vi.mock('firebase/auth', () => ({ onAuthStateChanged: vi.fn(() => () => {}) }))
vi.mock('@/src/firebase/client', () => ({ clientAuth: {} }))

import { ChatHeader } from './chat-header'
import { HeroEmptyState, HERO_SUGGESTION_KEYS } from './hero-empty-state'
import { heuristicChatPillar } from '@/src/router/heuristic'

type El = ReactElement<Record<string, unknown>>

/** Every element in the returned tree (function components are not expanded). */
function walk(node: ReactNode, out: El[] = []): El[] {
  if (Array.isArray(node)) {
    node.forEach((n) => walk(n, out))
  } else if (node && typeof node === 'object' && 'props' in node) {
    const el = node as El
    out.push(el)
    walk(el.props.children as ReactNode, out)
  }
  return out
}

/** All string props of all elements plus all text children, joined — for "is X anywhere". */
function everything(node: ReactNode): string {
  const parts: string[] = []
  for (const el of walk(node)) {
    for (const v of Object.values(el.props)) if (typeof v === 'string') parts.push(v)
  }
  return parts.join('\n')
}

const SRC = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8')

describe('the header has no mode switch', () => {
  const tree = ChatHeader({
    conversationId: 'c1',
    onLangOverride: vi.fn(),
    onOpenHistory: vi.fn(),
  }) as ReactElement

  it('renders no pillar override control, labels or toggle items', () => {
    expect(everything(tree)).not.toMatch(/pillarOverride/)
    for (const el of walk(tree)) {
      const v = el.props.value
      expect(typeof v === 'string' && /^(auto|coach|finder|reply)$/.test(v)).toBe(false)
    }
  })

  it('exports no PillarOverride type or REPLY_PILLAR_ENABLED flag', () => {
    const src = SRC('./chat-header.tsx')
    expect(src).not.toContain('PillarOverride')
    expect(src).not.toContain('REPLY_PILLAR_ENABLED')
    expect(src).not.toContain('ToggleGroup')
  })

  it('keeps history, AI badge, language toggles, talk-to-coach and sign-out', () => {
    const els = walk(tree)
    expect(els.some((e) => e.props['data-slot'] === 'talk-to-coach-button')).toBe(true)
    expect(els.some((e) => e.props['data-slot'] === 'sign-out-button')).toBe(true)
    expect(els.some((e) => e.props['data-testid'] === 'ai-badge')).toBe(true)
    expect(els.some((e) => e.props['aria-label'] === 'history')).toBe(true)
    expect(everything(tree)).toContain('langOverride.zh')
  })
})

describe('the hero offers four Finder cards plus one paste-a-WhatsApp card', () => {
  const onSuggestion = vi.fn()
  const onPrefill = vi.fn()
  beforeEach(() => {
    onSuggestion.mockClear()
    onPrefill.mockClear()
  })

  const tree = () => HeroEmptyState({ onSuggestion, onPrefill }) as ReactElement
  const cards = () => walk(tree()).filter((e) => e.type === 'button')

  it('uses the four Finder suggestion keys, plus the reply card', () => {
    expect(HERO_SUGGESTION_KEYS).toEqual(['finder', 'finderInvest', 'finderFamily', 'finderCompare'])
    expect(cards()).toHaveLength(5)
    expect(cards().filter((e) => e.props['data-slot'] === 'hero-reply-card')).toHaveLength(1)
  })

  it('the reply card is absent when no prefill handler is wired (never a dead button)', () => {
    const els = walk(HeroEmptyState({ onSuggestion }) as ReactElement).filter((e) => e.type === 'button')
    expect(els).toHaveLength(4)
  })

  it('has no Coach card and no per-card pillar chip', () => {
    const text = everything(tree())
    expect(text).not.toMatch(/coachViewing|coachPricing/)
    expect(text).not.toContain('pillarOverride')
    expect(SRC('./hero-empty-state.tsx')).not.toContain('REPLY_PILLAR_ENABLED')
  })

  it('shows the paste-a-WhatsApp-message card text', () => {
    expect(everything(tree())).toContain('suggestions.replyPaste')
  })

  it('uses the combined subtitle', () => {
    const src = SRC('./hero-empty-state.tsx')
    expect(src).toContain("t('heroSubtitleFinder')")
    expect(src).not.toContain('heroSubtitleNoReply')
  })

  it('a Finder tap sends the prompt and NO pillar; the reply card PREFILLS and sends nothing', () => {
    const finderCards = cards().filter((e) => e.props['data-slot'] !== 'hero-reply-card')
    for (const card of finderCards) (card.props.onClick as () => void)()
    expect(onSuggestion).toHaveBeenCalledTimes(4)
    const prompts = onSuggestion.mock.calls.map((c) => {
      expect(c).toHaveLength(1)
      return c[0]
    })
    expect(prompts).toEqual(HERO_SUGGESTION_KEYS.map((k) => `suggestions.${k}`))
    expect(onPrefill).not.toHaveBeenCalled()

    const replyCard = cards().find((e) => e.props['data-slot'] === 'hero-reply-card')!
    ;(replyCard.props.onClick as () => void)()
    expect(onPrefill).toHaveBeenCalledWith('suggestions.replyPrefill')
    expect(onSuggestion).toHaveBeenCalledTimes(4) // unchanged: the reply card never sends
  })

  it('the cards, the prefill and the subtitle exist in every locale, and the prefill names a reply', () => {
    for (const lang of ['en', 'ms', 'zh']) {
      const m = JSON.parse(SRC(`../../../src/i18n/messages/${lang}.json`)) as {
        chat: { suggestions: Record<string, string>; heroSubtitleFinder: string; placeholder: string }
      }
      for (const k of [...HERO_SUGGESTION_KEYS, 'replyPaste', 'replyPrefill']) {
        expect(m.chat.suggestions[k], `${lang}.${k}`).toBeTruthy()
      }
      expect(m.chat.heroSubtitleFinder, lang).toBeTruthy()
      expect(m.chat.placeholder, lang).toBeTruthy()
    }
    // The prefilled text must itself route to Reply (heuristic) in every language.
    for (const lang of ['en', 'ms', 'zh']) {
      const m = JSON.parse(SRC(`../../../src/i18n/messages/${lang}.json`)) as {
        chat: { suggestions: { replyPrefill: string } }
      }
      expect(heuristicChatPillar([{ role: 'user', content: m.chat.suggestions.replyPrefill }])?.pillar, lang).toBe('reply')
    }
  })
})

describe('the shell and input carry no pillar state and no lead', () => {
  const SHELL = SRC('./chat-shell.tsx')
  const INPUT = SRC('./chat-input.tsx')

  it('the shell holds no pillar override and no lead gate or picker', () => {
    expect(SHELL).not.toContain('pillarOverride')
    expect(SHELL).not.toContain('PillarOverride')
    expect(SHELL).not.toContain('LeadSelector')
    expect(SHELL).not.toContain('onBeforeSend')
    expect(SHELL).not.toMatch(/leadId|onLeadRequired/)
  })

  it('a send posts no override and no leadId; the server routes', () => {
    expect(INPUT).not.toMatch(/override: 'finder'/)
    expect(INPUT).not.toMatch(/requestBody\.leadId|leadId\?:/)
    expect(INPUT).not.toContain('LEAD_REQUIRED_ERROR')
    expect(INPUT).not.toContain('onLeadRequired')
  })

  it('the output is decoded by the pillar the SERVER reported: reply -> reply card, otherwise Finder', () => {
    expect(INPUT).toContain("if (meta.pillar) serverPillar = meta.pillar")
    expect(INPUT).toContain("serverPillar === 'reply'")
    expect(INPUT).toContain('decodeReplyOutput(assistantContent)')
    expect(INPUT).toContain('decodeFinderOutput(assistantContent)')
    // Never "try every decoder": the Reply branch is an if/else with the Finder branch.
    expect(INPUT).toMatch(/serverPillar === 'reply'\) \{[\s\S]*\} else \{\s*const decoded = decodeFinderOutput/)
  })

  it('the Reply card is given no lead id', () => {
    expect(INPUT).not.toContain('replyLeadId')
    expect(SRC('./message-list.tsx')).not.toContain('replyLeadId')
    expect(SRC('./reply-draft-card.tsx')).not.toMatch(/leadId/)
  })
})
