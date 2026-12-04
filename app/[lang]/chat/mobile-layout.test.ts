/**
 * mobile-layout.test.ts — mobile layout pins (quick-kayinleong-081; header section rewritten
 * in quick-kayinleong-111 when the mode switch was removed).
 *
 * Both were found by driving a real 375x812 viewport, and both are the kind of class that
 * looks removable during a tidy-up. These are source assertions, which is honest for CSS —
 * for a utility class, being present IS the behaviour. They exist to carry the REASON, so
 * the next person does not delete them and re-break the layout.
 */

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const HEADER = readFileSync(new URL('./chat-header.tsx', import.meta.url), 'utf8')
const LIST = readFileSync(new URL('./conversation-list.tsx', import.meta.url), 'utf8')

describe('chat header at 375px', () => {
  // quick-kayinleong-111: the Auto / Coach / Finder / Reply strip is gone, so the header is
  // ONE fixed-height row at every width — there is nothing left to wrap onto a second row.
  // The wrap/order/basis rules from quick-081/082/083 existed only for that strip.
  it('is a single non-wrapping row at every width', () => {
    expect(HEADER).toContain('mx-auto flex h-14 max-w-6xl items-center justify-between')
    expect(HEADER).not.toContain('flex-wrap')
    expect(HEADER).not.toContain('order-last')
    expect(HEADER).not.toContain('basis-full')
    expect(HEADER).not.toContain('min-[400px]')
  })

  it('has no mode switch to squeeze in', () => {
    expect(HEADER).not.toContain('ToggleGroup')
    expect(HEADER).not.toContain('pillarOverride')
  })

  it('lets the left cluster shrink and the right cluster hold its size', () => {
    // min-w-0 on the left lets the badge/title truncate instead of pushing the page wider;
    // shrink-0 on the right keeps coach + sign-out tappable at 375px.
    expect(HEADER).toContain('flex min-w-0 items-center gap-2')
    expect(HEADER).toContain('flex shrink-0 items-center gap-1 sm:gap-2')
  })

  it('makes "Talk to my coach" icon-only on mobile', () => {
    expect(HEADER).toContain('sm:h-8 sm:w-auto sm:px-3')
    expect(HEADER).toMatch(/<span className="hidden sm:inline">\{t\('talkToCoach'\)\}<\/span>/)
    // Icon-only still has to be announced.
    expect(HEADER).toMatch(/aria-label=\{t\('talkToCoach'\)\}/)
  })

  it('keeps the AI badge on mobile — CHAT-05 requires it to be persistent', () => {
    // The decorative logo is what is dropped on mobile, not the disclosure.
    expect(HEADER).toContain("t('aiBadge')")
    expect(HEADER).not.toMatch(/hidden[^"']*sm:(flex|block)[^"']*"[^>]*>\s*\{t\('aiBadge'\)/)
  })
})

describe('conversation history drawer at 375px', () => {
  it('forces the Radix ScrollArea viewport wrapper to block', () => {
    // Radix renders `<div style="min-width:100%;display:table">` inside its Viewport. A
    // table box sizes to CONTENT, so `w-full` on the row resolved against the widest title,
    // `truncate` never engaged, and titles ran past the sheet edge with no ellipsis.
    expect(LIST).toContain('[&>[data-radix-scroll-area-viewport]>div]:!block')
  })

  it('still asks the row title to truncate', () => {
    // The override above is only half of it — without `truncate` there is no ellipsis.
    expect(LIST).toMatch(/text-sm font-medium truncate/)
  })

  it('caps the sheet against the viewport on small screens', () => {
    // w-80 is 320px; on a 360px phone that leaves 40px of scrim to tap out of.
    expect(LIST).toContain('w-[85vw] max-w-80 sm:w-80')
  })
})
