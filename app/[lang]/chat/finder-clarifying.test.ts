/**
 * quick-kayinleong-111: a vague request's clarifying question renders as a readable list.
 */
import { describe, it, expect } from 'vitest'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import en from '@/src/i18n/messages/en.json'
import { MatchList } from './match-list'
import type { FinderOutput } from '@/src/agents/finder/schema'

function render(output: Partial<FinderOutput>): string {
  const full = { matches: [], rows: [], ...output } as FinderOutput
  return renderToStaticMarkup(
    createElement(NextIntlClientProvider, { locale: 'en', messages: en as never } as never, createElement(MatchList, { output: full })),
  )
}

describe('MatchList — clarifying question', () => {
  it('keeps the numbered questions as a list', () => {
    const html = render({
      clarifyingQuestion:
        'Happy to help. To narrow down the RM1.2M options:\n1. Which area does your client prefer?\n2. Is it for own stay or investment?\n3. How many bedrooms?\nOr say "just show me".',
    })
    expect(html).toContain('data-state="clarifying"')
    expect(html).toMatch(/<ol[^>]*>/)
    expect(html.match(/<li[^>]*>/g)?.length).toBe(3)
    expect(html).toContain('Which area does your client prefer?')
  })

  it('a one-line question still renders, and markup in it is not executed', () => {
    const html = render({ clarifyingQuestion: 'What is the lead\'s nationality? <script>alert(1)</script>' })
    expect(html).toContain('nationality')
    expect(html).not.toContain('<script>')
  })
})
