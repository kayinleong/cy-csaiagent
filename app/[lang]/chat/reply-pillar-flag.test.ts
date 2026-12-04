/**
 * reply-pillar-flag.test.ts — the chat has NO mode switch (quick-kayinleong-111).
 *
 * REWRITTEN. This file used to pin REPLY_PILLAR_ENABLED (the Reply tab + hero card flag,
 * quick-075/076). The client asked for the Auto / Coach / Finder (and Reply) switch to be
 * removed and the mode to always be the Finder, so that flag, tab and card no longer exist.
 * The filename is kept so the history stays attached; it now asserts the replacement
 * contract: no switch, four Finder cards, no pillar on a tap, Finder-only shell/input.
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

describe('the hero offers exactly the four Finder cards', () => {
  const onSuggestion = vi.fn()
  beforeEach(() => onSuggestion.mockClear())

  const tree = () => HeroEmptyState({ onSuggestion }) as ReactElement
  const cards = () => walk(tree()).filter((e) => e.type === 'button')

  it('uses the four Finder suggestion keys and nothing else', () => {
    expect(HERO_SUGGESTION_KEYS).toEqual(['finder', 'finderInvest', 'finderFamily', 'finderCompare'])
    expect(cards()).toHaveLength(4)
  })

  it('has no Coach/Reply card and no per-card pillar chip', () => {
    const text = everything(tree())
    expect(text).not.toMatch(/coachViewing|coachPricing|suggestions\.reply/)
    expect(text).not.toContain('pillarOverride')
    expect(SRC('./hero-empty-state.tsx')).not.toContain('REPLY_PILLAR_ENABLED')
  })

  it('uses the Finder subtitle', () => {
    const src = SRC('./hero-empty-state.tsx')
    expect(src).toContain("t('heroSubtitleFinder')")
    expect(src).not.toContain('heroSubtitleNoReply')
  })

  it('a tap sends the prompt and NO pillar', () => {
    for (const card of cards()) (card.props.onClick as () => void)()
    expect(onSuggestion).toHaveBeenCalledTimes(4)
    const prompts = onSuggestion.mock.calls.map((c) => {
      expect(c).toHaveLength(1)
      return c[0]
    })
    expect(prompts).toEqual(HERO_SUGGESTION_KEYS.map((k) => `suggestions.${k}`))
  })

  it('the cards and subtitle exist in every locale', () => {
    for (const lang of ['en', 'ms', 'zh']) {
      const m = JSON.parse(SRC(`../../../src/i18n/messages/${lang}.json`)) as {
        chat: { suggestions: Record<string, string>; heroSubtitleFinder: string }
      }
      for (const k of HERO_SUGGESTION_KEYS) expect(m.chat.suggestions[k], `${lang}.${k}`).toBeTruthy()
      expect(m.chat.heroSubtitleFinder, lang).toBeTruthy()
    }
  })
})

describe('the shell and input carry no pillar state', () => {
  const SHELL = SRC('./chat-shell.tsx')
  const INPUT = SRC('./chat-input.tsx')

  it('the shell holds no pillar override and no Reply lead gate', () => {
    expect(SHELL).not.toContain('pillarOverride')
    expect(SHELL).not.toContain('PillarOverride')
    expect(SHELL).not.toContain('LeadSelector')
    expect(SHELL).not.toContain('onBeforeSend')
  })

  it('every send posts override: "finder" and the output is always decoded as Finder', () => {
    expect(INPUT).toMatch(/cid: cidRef\.current,\s*override: 'finder',/)
    expect(INPUT).not.toContain("decodePillar === 'reply'")
    expect(INPUT).not.toContain('decodeReplyOutput')
    expect(INPUT).not.toContain('serverPillar')
    expect(INPUT).toContain('decodeFinderOutput(assistantContent)')
  })
})
