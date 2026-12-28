/**
 * answer-progress.test.ts — quick-kayinleong-118: the progress card, and that MessageList
 * shows it INSTEAD of an in-flight answer.
 *
 * Real renders through react-dom/server (no jsdom in this repo), like finder-alternatives.test.ts.
 */

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { NextIntlClientProvider } from 'next-intl'
import { AnswerProgress } from './answer-progress'
import { MessageList, type ChatMessage } from './message-list'
import type { ProgressPillar, ProgressStage } from './answer-progress-stage'
import en from '@/src/i18n/messages/en.json'
import ms from '@/src/i18n/messages/ms.json'
import zh from '@/src/i18n/messages/zh.json'

const WITH_INTL = (node: ReturnType<typeof createElement>, messages: unknown = en, locale = 'en') =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, { locale, messages: messages as never } as never, node),
  )

function card(stage: ProgressStage, pillar?: ProgressPillar) {
  return WITH_INTL(createElement(AnswerProgress, { stage, pillar }))
}

describe('AnswerProgress', () => {
  it('is a polite status region named by the current label', () => {
    const html = card('searching', 'finder')
    expect(html).toContain('role="status"')
    expect(html).toContain('aria-live="polite"')
    expect(html).toContain('aria-label="Searching D2 projects"')
    expect(html).toContain('>Searching D2 projects<')
  })

  it('hides the skeleton from assistive tech', () => {
    const html = card('reading')
    const skeleton = html.slice(html.indexOf('aria-hidden="true" class="mt-3'))
    expect(skeleton).toContain('data-slot="answer-progress-line"')
    expect(html.match(/data-slot="answer-progress-line"/g)).toHaveLength(3)
    // The lines sit inside the aria-hidden wrapper; the mark is hidden too.
    expect(html).toMatch(/aria-hidden="true" class="mt-3[^"]*"><span data-slot="answer-progress-line"/)
    expect(html).toMatch(/data-slot="answer-progress-mark" aria-hidden="true"/)
  })

  it('has the Finder label for every stage', () => {
    expect(card('reading', 'finder')).toContain('>Understanding your request<')
    expect(card('searching', 'finder')).toContain('>Searching D2 projects<')
    expect(card('details', 'finder')).toContain('>Checking project details<')
    expect(card('writing', 'finder')).toContain('>Preparing your shortlist<')
  })

  it('has the Reply label for every stage', () => {
    expect(card('reading', 'reply')).toContain('>Reading the message<')
    expect(card('searching', 'reply')).toContain('>Checking D2 guidelines<')
    expect(card('writing', 'reply')).toContain('>Drafting a reply<')
  })

  it('uses the neutral label before the pillar is known', () => {
    expect(card('reading')).toContain('>Understanding your request<')
  })

  it('renders in BM and Chinese', () => {
    expect(WITH_INTL(createElement(AnswerProgress, { stage: 'searching', pillar: 'finder' }), ms, 'ms')).toContain(
      '>Mencari projek D2<',
    )
    expect(WITH_INTL(createElement(AnswerProgress, { stage: 'writing', pillar: 'reply' }), zh, 'zh')).toContain(
      '>正在起草回复<',
    )
  })
})

describe('MessageList with a pending assistant turn', () => {
  const NARRATION = 'Let me search the inventory now.{"matches":'
  const messages: ChatMessage[] = [
    { id: 'u1', role: 'user', content: 'Find me a 2-bedroom in Bangsar' },
    {
      id: 'a1',
      role: 'assistant',
      content: NARRATION,
      pending: true,
      progress: { stage: 'searching', pillar: 'finder' },
    },
  ]

  function list(msgs: ChatMessage[], isStreaming = true) {
    return WITH_INTL(createElement(MessageList, { messages: msgs, isStreaming }))
  }

  it('shows the progress card and none of the in-flight text', () => {
    const html = list(messages)
    expect(html).not.toContain('Let me search the inventory now.')
    expect(html).not.toContain('matches')
    expect(html).toContain('data-slot="answer-progress"')
    expect(html).toContain('>Searching D2 projects<')
  })

  it('shows exactly one indicator while streaming', () => {
    const html = list(messages)
    expect(html.match(/data-slot="answer-progress"/g)).toHaveLength(1)
    expect(html).not.toContain('data-slot="thinking"')
  })

  it('shows the card on its own in the gap before an assistant message exists', () => {
    const html = list([messages[0]])
    expect(html.match(/data-slot="answer-progress"/g)).toHaveLength(1)
  })

  it('shows the answer, not the card, once the turn is no longer pending', () => {
    const done: ChatMessage[] = [
      messages[0],
      { id: 'a1', role: 'assistant', content: 'Here are three options.', pending: false },
    ]
    const html = list(done, false)
    expect(html).toContain('Here are three options.')
    expect(html).not.toContain('data-slot="answer-progress"')
  })

  it('never shows a restored message (no pending flag) as a card', () => {
    const restored: ChatMessage[] = [
      messages[0],
      { id: 'a0', role: 'assistant', content: 'An earlier answer.' },
    ]
    const html = list(restored, false)
    expect(html).toContain('An earlier answer.')
    expect(html).not.toContain('data-slot="answer-progress"')
  })
})

describe('chat-input wiring (source pins; the hook needs Firebase so it is not rendered here)', () => {
  const INPUT = readFileSync(join(__dirname, 'chat-input.tsx'), 'utf8')

  it('creates the assistant placeholder pending, at send time', () => {
    expect(INPUT).toContain('pending: true')
    expect(INPUT).toContain("progress: { stage: 'reading' }")
  })

  it('clears pending in the finally block, so no path can leave a turn stuck', () => {
    const fin = INPUT.slice(INPUT.lastIndexOf('} finally {'))
    expect(fin).toContain('pending: false')
    expect(fin).toContain('setIsStreaming(false)')
  })

  it('drives progress from tool-start chunks and text', () => {
    expect(INPUT).toContain('parseToolStart(dataLine)')
    expect(INPUT).toContain("nextProgress(progressStage, { kind: 'tool', toolName })")
    expect(INPUT).toContain("nextProgress(progressStage, { kind: 'text' })")
  })
})
