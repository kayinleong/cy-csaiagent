/**
 * lead-required.test.ts — what is left of the "pick a lead" handoff
 * (quick-kayinleong-077/079), after quick-kayinleong-111 made the chat Finder-only.
 *
 * REWRITTEN. The Reply lead gate (client picker, held text, auto-resend, the 400 handler)
 * was removed along with the Reply pillar's only way in; the route can no longer return the
 * leadId-required 400 because the pillar is always 'finder'. What still matters:
 *   - the wire string is one shared constant (the Reply branch is kept in route.ts), and
 *   - the assistantMsgId temporal-dead-zone guard, which protects chat-input.tsx generally.
 */

import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import { LEAD_REQUIRED_ERROR } from '@/src/agents/reply/schema'

const ROUTE = readFileSync(new URL('../../api/chat/route.ts', import.meta.url), 'utf8')
const INPUT = readFileSync(new URL('./chat-input.tsx', import.meta.url), 'utf8')
const SHELL = readFileSync(new URL('./chat-shell.tsx', import.meta.url), 'utf8')

describe('LEAD_REQUIRED_ERROR is one shared string', () => {
  it('is what the route emits — not a hand-typed copy', () => {
    expect(ROUTE).toContain('error: LEAD_REQUIRED_ERROR')
    expect(ROUTE).not.toMatch(/error: 'leadId required for reply'/)
  })

  it('has not drifted from the wire value the route has always sent', () => {
    expect(LEAD_REQUIRED_ERROR).toBe('leadId required for reply')
  })
})

describe('the client no longer has a lead-required handoff', () => {
  it('chat-input does not match on the error or take onLeadRequired / onBeforeSend', () => {
    expect(INPUT).not.toContain('LEAD_REQUIRED_ERROR')
    expect(INPUT).not.toContain('onLeadRequired')
    expect(INPUT).not.toContain('onBeforeSend')
  })

  it('the shell holds no pending-reply text or lead picker', () => {
    expect(SHELL).not.toContain('pendingReplyText')
    expect(SHELL).not.toContain('handleLeadRequired')
    expect(SHELL).not.toContain('LeadSelector')
  })
})

describe('chat-input ordering guard', () => {
  it('never touches assistantMsgId before it is declared (quick-kayinleong-079)', () => {
    // quick-077 removed an "empty assistant placeholder" by id in an error block that sits
    // ABOVE the declaration — a temporal dead zone that threw ReferenceError on every call.
    // tsc allows it inside a setMessages callback, so compare positions. Comments are
    // stripped first: several mention the identifier precisely because they explain this.
    const code = INPUT.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '')

    const declaration = code.indexOf('const assistantMsgId =')
    expect(declaration).toBeGreaterThan(-1)

    const firstUse = code.indexOf('assistantMsgId')
    expect(
      firstUse,
      `assistantMsgId is used at ${firstUse}, before its declaration at ${declaration}`,
    ).toBe(declaration + 'const '.length)
  })

  it('ChatInput FORWARDS every prop useChatStream asks for (quick-kayinleong-079)', () => {
    // ChatInput hand-lists what it forwards to useChatStream; an optional prop that is not
    // forwarded is legal TypeScript and silently reads `undefined`. Check each destructured
    // prop of useChatStream appears in the useChatStream({...}) call inside ChatInput.
    const hook = INPUT.slice(INPUT.indexOf('function useChatStream('))
    const params = hook.slice(hook.indexOf('({') + 2, hook.indexOf('}: Pick<'))
    const wanted = params.split(',').map((x) => x.trim().split(/[\s=:]/)[0]).filter(Boolean)
    expect(wanted.length).toBeGreaterThan(3)

    const callStart = INPUT.indexOf('useChatStream({', INPUT.indexOf('export function ChatInput'))
    const call = INPUT.slice(callStart, INPUT.indexOf('})', callStart))
    for (const name of wanted) {
      expect(call, `ChatInput does not forward ${name} to useChatStream`).toMatch(
        new RegExp(`\\b${name}\\b`),
      )
    }
  })
})
