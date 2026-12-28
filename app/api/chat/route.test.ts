/**
 * app/api/chat/route.test.ts — Unit tests for the SSE chat route.
 *
 * Verified behaviors (offline, no live Anthropic/Firestore):
 *   1. Response includes X-Accel-Buffering: no + Cache-Control: no-store
 *   2. requireUser is called BEFORE ratelimit.check (auth gate first)
 *   3. ratelimit.check is called BEFORE assertRedacted/streamText (cost gate before spend)
 *   4. assertRedacted is called before streamText (PDPA gate before model call)
 *   5. after(() => audit.log()) is called for the audit write
 *   6. No hard-coded model ID — modelFor is called with the routed pillar
 *   7. Unauthenticated request returns 401
 *   8. Rate-limited request returns 429
 *
 * 03-07 additions (FIND-01/04/05/08/11), reworked by quick-kayinleong-116 (Finder + Reply, no lead):
 *   12. dispatch: routeAsync decides finder | reply; each goes to its own agent + modelFor(pillar);
 *       coach is never dispatched; body.override / body.leadId are ignored
 *   13. routeDecision-persist (D-02): messages get routeDecision === '<pillar>:<router reason>'
 *   14. pdpa-on-finder: assertRedacted is called BEFORE streamText on the finder path
 *   15. no lead: no leadContext read or write exists on either path
 *   16. reply without a lead: 200, drafts, redacted inbound in the system prompt, PDPA/audit/usage kept
 *
 * The full sign-in→stream→persist E2E and the model-swap integration test are
 * covered in 01-13 (capstone).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest'

// ─── Hoist mocks ─────────────────────────────────────────────────────────────

const mocks = vi.hoisted(() => {
  const mockRequireUser = vi.fn()
  const mockRatelimitCheck = vi.fn(async () => {})
  const mockRatelimitDecrement = vi.fn(async () => {})
  const mockAssertRedacted = vi.fn()
  const mockPseudonymize = vi.fn()
  const mockAuditLog = vi.fn(async () => {})
  const mockRoute = vi.fn()
  const mockRouteAsync = vi.fn()
  const mockModelFor = vi.fn()
  const mockStreamText = vi.fn()
  const mockAppendMessage = vi.fn(async () => 'msg-id-001')
  const mockUpdateMessage = vi.fn(async () => {})
  const mockAfter = vi.fn((fn: () => void) => fn()) // execute inline for test assertions
  const mockEnsurePrimaryThread = vi.fn(async () => 'coach-uid-001')
  // quick-033: a provided cid is resolved via ensureConversationOwned (creates/owns
  // the thread). The mock echoes the cid so downstream appendMessage(cid) assertions hold.
  const mockEnsureConversationOwned = vi.fn(async (_uid: string, cid: string) => cid)
  // 03-07: Finder-specific mocks
  const mockFinderBuildSystemPrompt = vi.fn(() => 'You are a D2 Property Finder.')
  const mockFinderMakeTools = vi.fn(() => ({ searchProjects: {}, queryInventory: {}, fetchCollateral: {} }))
  // 04-01 Wave 0: reply-dispatch + kb-miss mocks
  const mockReplyBuildSystemPrompt = vi.fn(() => 'You are the D2 Reply Assistant.')
  const mockReplyMakeTools = vi.fn(() => ({ retrieveReplySop: {}, fetchVoiceSamples: {} }))
  const mockRecordKnowledgeGap = vi.fn(async () => {})
  const mockRecordUsageEvent = vi.fn(async () => {})
  // agent-profile read (kb-miss coach scoping)
  const mockAgentProfileGet = vi.fn(async () => ({ data: () => ({ seniorCoachId: 'coach-uid-001' }) }))
  const mockAgentProfilesRef = vi.fn(() => ({ doc: vi.fn(() => ({ get: mockAgentProfileGet })) }))

  return {
    mockRequireUser,
    mockRatelimitCheck,
    mockRatelimitDecrement,
    mockAssertRedacted,
    mockPseudonymize,
    mockAuditLog,
    mockRoute,
    mockRouteAsync,
    mockModelFor,
    mockStreamText,
    mockAppendMessage,
    mockUpdateMessage,
    mockAfter,
    mockEnsurePrimaryThread,
    mockEnsureConversationOwned,
    mockFinderBuildSystemPrompt,
    mockFinderMakeTools,
    mockReplyBuildSystemPrompt,
    mockReplyMakeTools,
    mockRecordKnowledgeGap,
    mockRecordUsageEvent,
    mockAgentProfileGet,
    mockAgentProfilesRef,
  }
})

// ─── Module mocks ─────────────────────────────────────────────────────────────

vi.mock('@/src/firebase/auth', () => ({
  requireUser: mocks.mockRequireUser,
  UnauthorizedError: class UnauthorizedError extends Error {
    statusCode = 401
    constructor(msg = 'Unauthorized') { super(msg); this.name = 'UnauthorizedError' }
  },
}))

vi.mock('@/src/ratelimit', () => ({
  check: mocks.mockRatelimitCheck,
  decrement: mocks.mockRatelimitDecrement,
  RateLimitError: class RateLimitError extends Error {
    constructor(msg: string) { super(msg); this.name = 'RateLimitError' }
  },
}))

vi.mock('@/src/audit', () => ({
  pseudonymize: mocks.mockPseudonymize,
  assertRedacted: mocks.mockAssertRedacted,
  PdpaViolationError: class PdpaViolationError extends Error {
    constructor(msg = 'PDPA violation') { super(msg); this.name = 'PdpaViolationError' }
  },
  log: mocks.mockAuditLog,
}))

vi.mock('@/src/router', () => ({
  route: mocks.mockRoute,
  routeAsync: mocks.mockRouteAsync,
}))

vi.mock('@/src/llm/provider', () => ({
  modelFor: mocks.mockModelFor,
}))

vi.mock('ai', () => ({
  streamText: mocks.mockStreamText,
  // stepCountIs is imported by the route for the Finder multi-step loop bound (T-03-30)
  stepCountIs: vi.fn((n: number) => ({ _type: 'stepCountIs', n })),
}))

vi.mock('@/src/memory', () => ({
  appendMessage: mocks.mockAppendMessage,
  updateMessage: mocks.mockUpdateMessage,
  ensurePrimaryThread: mocks.mockEnsurePrimaryThread,
  ensureConversationOwned: mocks.mockEnsureConversationOwned,
  // quick-kayinleong-116: no leadContext exports exist any more (no lead).
}))

vi.mock('@/src/agents/finder', () => ({
  finderAgent: {
    systemPrompt: 'You are a D2 Property Finder.',
    outputSchema: {},
    buildSystemPrompt: mocks.mockFinderBuildSystemPrompt,
    makeTools: mocks.mockFinderMakeTools,
  },
}))

vi.mock('@/src/i18n/detect', () => ({
  detectLang: vi.fn(() => 'en'),
}))

vi.mock('next/server', () => ({
  after: mocks.mockAfter,
}))

vi.mock('@/src/firebase/collections', () => ({
  TENANT_ID: 'd2',
  // agent-profile read for kb-miss coach scoping (route reads agentProfiles/{uid}.seniorCoachId)
  agentProfilesRef: mocks.mockAgentProfilesRef,
}))

// 04-01 Wave 0: reply agent + kb-miss feed mocks (consumed once Plan 04-05/04-06 wire
// the reply dispatch + no_sop_match → recordKnowledgeGap path into the route).
vi.mock('@/src/agents/reply', () => ({
  replyAgent: {
    systemPrompt: 'You are the D2 Reply Assistant.',
    outputSchema: {},
    buildSystemPrompt: mocks.mockReplyBuildSystemPrompt,
    makeTools: mocks.mockReplyMakeTools,
  },
}))

vi.mock('@/src/usage/record', () => ({
  recordUsageEvent: mocks.mockRecordUsageEvent,
}))

vi.mock('@/src/escalation', () => ({
  recordKnowledgeGap: mocks.mockRecordKnowledgeGap,
}))

// ─── Imports ──────────────────────────────────────────────────────────────────

import { POST, replyAgentReportedSopGap, fullTurnText } from './route'

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Build a mock UIMessageStreamResponse with custom headers */
function makeStreamResponse(extraHeaders: Record<string, string> = {}) {
  const headers = new Headers({
    'Content-Type': 'text/event-stream',
    ...extraHeaders,
  })
  return {
    headers,
    consumeStream: vi.fn(async () => {}),
    toUIMessageStreamResponse: vi.fn(() => new Response('stream', { headers })),
  }
}

/** Build a mock onFinish result */
const mockFinalResult = {
  text: 'The D2 onboarding process starts with PowerBoost.',
  usage: { totalTokens: 150, promptTokens: 100, completionTokens: 50 },
}

/** Create a mock Request with an auth header and body */
function buildRequest(body: object, authHeader = 'Bearer valid-token-001') {
  return new Request('http://localhost/api/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: authHeader,
    },
    body: JSON.stringify(body),
  })
}

// ─── Setup ────────────────────────────────────────────────────────────────────

beforeEach(() => {
  vi.clearAllMocks()

  // Default: authenticated user
  mocks.mockRequireUser.mockResolvedValue({ uid: 'uid-001', role: 'new-agent', tenantId: 'd2' })

  // Default: rate limit OK
  mocks.mockRatelimitCheck.mockResolvedValue(undefined)

  // Default: PDPA pseudonymize returns a gate-passing result
  mocks.mockPseudonymize.mockReturnValue({
    redacted: { messages: [{ role: 'user', content: 'What is D2?' }] },
    pdpa_redacted: true,
    mapping: new Map(),
  })

  // Default: assertRedacted passes
  mocks.mockAssertRedacted.mockReturnValue(undefined)

  // The sync router is unused by the route.
  mocks.mockRoute.mockReturnValue({ pillar: 'finder', reason: 'heuristic-finder:keyword' })
  // quick-kayinleong-116: the route routes each turn through routeAsync. Default: finder.
  mocks.mockRouteAsync.mockResolvedValue({ pillar: 'finder', reason: 'heuristic-finder:keyword' })

  // Default: modelFor returns a mock model object
  mocks.mockModelFor.mockResolvedValue({ modelId: 'mock-model' })

  // Default: streamText returns a stream result with toUIMessageStreamResponse
  // NOTE: onFinish is called synchronously to prevent async leakage between tests.
  // Tests that need the onFinish result use mockImplementationOnce with their own await.
  const streamResult = {
    consumeStream: vi.fn(async () => {}),
    toUIMessageStreamResponse: vi.fn(({ headers }: { headers: Record<string, string> }) => {
      return new Response('data: mock stream\n\n', {
        headers: {
          'Content-Type': 'text/event-stream',
          ...headers,
        },
      })
    }),
    onFinish: undefined as unknown,
  }
  mocks.mockStreamText.mockImplementation((_opts: { onFinish?: (result: typeof mockFinalResult) => Promise<void> }) => {
    // Default: do NOT call onFinish — prevents async leakage between tests.
    // Tests that need onFinish behavior use mockImplementationOnce with their own logic.
    return streamResult
  })
})

// ─── Test 1: Load-bearing SSE headers ────────────────────────────────────────

describe('Test 1: Load-bearing SSE headers are present', () => {
  it('includes X-Accel-Buffering: no in the response', async () => {
    const req = buildRequest({
      messages: [{ role: 'user', content: 'Hello' }],
      cid: 'conv-001',
    })

    const response = await POST(req)

    expect(response.headers.get('X-Accel-Buffering')).toBe('no')
  })

  it('includes Cache-Control: no-store in the response', async () => {
    const req = buildRequest({
      messages: [{ role: 'user', content: 'Hello' }],
      cid: 'conv-001',
    })

    const response = await POST(req)

    expect(response.headers.get('Cache-Control')).toBe('no-store')
  })
})

// ─── Test 2: Gate ordering — auth before ratelimit ───────────────────────────

describe('Test 2: Gate ordering — requireUser called before ratelimit.check', () => {
  it('requireUser is called on every request', async () => {
    const req = buildRequest({ messages: [{ role: 'user', content: 'Hi' }] })
    await POST(req)
    expect(mocks.mockRequireUser).toHaveBeenCalledWith(req)
  })

  it('ratelimit.check is called after requireUser succeeds', async () => {
    const callOrder: string[] = []
    mocks.mockRequireUser.mockImplementation(async () => {
      callOrder.push('requireUser')
      return { uid: 'uid-001', role: 'new-agent', tenantId: 'd2' }
    })
    mocks.mockRatelimitCheck.mockImplementation(async () => {
      callOrder.push('ratelimitCheck')
    })

    const req = buildRequest({ messages: [{ role: 'user', content: 'Hi' }] })
    await POST(req)

    expect(callOrder[0]).toBe('requireUser')
    expect(callOrder[1]).toBe('ratelimitCheck')
  })
})

// ─── Test 3: assertRedacted called before streamText ─────────────────────────

describe('Test 3: assertRedacted called before streamText (PDPA gate before model)', () => {
  it('assertRedacted is called before streamText', async () => {
    const callOrder: string[] = []

    mocks.mockAssertRedacted.mockImplementation(() => {
      callOrder.push('assertRedacted')
    })
    mocks.mockStreamText.mockImplementation(({ onFinish }: { onFinish: (r: typeof mockFinalResult) => Promise<void> }) => {
      callOrder.push('streamText')
      setTimeout(() => onFinish(mockFinalResult), 0)
      return {
        consumeStream: vi.fn(async () => {}),
        toUIMessageStreamResponse: vi.fn(({ headers }: { headers: Record<string, string> }) =>
          new Response('stream', { headers: { ...headers, 'Content-Type': 'text/event-stream' } })
        ),
      }
    })

    const req = buildRequest({ messages: [{ role: 'user', content: 'Hi' }] })
    await POST(req)

    const assertIdx = callOrder.indexOf('assertRedacted')
    const streamIdx = callOrder.indexOf('streamText')
    expect(assertIdx).toBeLessThan(streamIdx)
  })
})

// ─── Test 4: modelFor called with the routed pillar ──────────────────────────

describe('Test 4: modelFor called with the routed pillar — no hard-coded model ID', () => {
  it('calls modelFor with the pillar name to resolve the model from Remote Config', async () => {
    const req = buildRequest({ messages: [{ role: 'user', content: 'What is D2?' }] })
    await POST(req)

    expect(mocks.mockModelFor).toHaveBeenCalledWith('finder')
  })
})

// ─── Test 4b (quick-043): every pillar gets a multi-step budget so it can answer after a tool ─
//
// Regression guard: Finder and Reply are tool-then-answer agents — each MUST be allowed a
// step 2 after its first tool call, or it returns an empty response (finishReason
// "tool-calls", no text). Previously the route capped one pillar at stepCountIs(1). This
// asserts both routed pillars are given stopWhen = stepCountIs(n) with n >= 2.
describe.each(['finder', 'reply'] as const)('Test 4b (quick-043): %s streamText gets stopWhen allowing >= 2 steps', (pillar) => {
  it('passes a multi-step stopWhen (tool → answer)', async () => {
    mocks.mockRouteAsync.mockResolvedValue({ pillar, reason: 'heuristic' })
    const req = buildRequest({ messages: [{ role: 'user', content: 'tell me about the onboarding journey' }] })
    await POST(req)

    expect(mocks.mockStreamText).toHaveBeenCalled()
    const opts = mocks.mockStreamText.mock.calls[0][0] as { stopWhen?: { _type?: string; n?: number } }
    // stepCountIs is mocked as (n) => ({ _type: 'stepCountIs', n })
    expect(opts.stopWhen?._type).toBe('stepCountIs')
    expect(opts.stopWhen?.n ?? 0).toBeGreaterThanOrEqual(2)
  })
})

// ─── Test 5: Unauthenticated request returns 401 ─────────────────────────────

describe('Test 5: Auth gate returns 401 for unauthenticated requests', () => {
  it('returns 401 when requireUser throws UnauthorizedError', async () => {
    const { UnauthorizedError } = await import('@/src/firebase/auth')
    mocks.mockRequireUser.mockRejectedValue(new UnauthorizedError('Missing token'))

    const req = buildRequest({ messages: [{ role: 'user', content: 'Hi' }] }, 'Bearer bad-token')
    const response = await POST(req)

    expect(response.status).toBe(401)
    // ratelimit was NOT called (auth gate is first)
    expect(mocks.mockRatelimitCheck).not.toHaveBeenCalled()
    // streamText was NOT called
    expect(mocks.mockStreamText).not.toHaveBeenCalled()
  })
})

// ─── Test 6: Rate-limited request returns 429 ────────────────────────────────

describe('Test 6: Rate limit gate returns 429 when budget is exceeded', () => {
  it('returns 429 when ratelimit.check throws RateLimitError', async () => {
    const { RateLimitError } = await import('@/src/ratelimit')
    mocks.mockRatelimitCheck.mockRejectedValue(new RateLimitError('Over budget'))

    const req = buildRequest({ messages: [{ role: 'user', content: 'Hi' }] })
    const response = await POST(req)

    expect(response.status).toBe(429)
    // streamText was NOT called (rate limit gate before model spend)
    expect(mocks.mockStreamText).not.toHaveBeenCalled()
  })
})

// ─── Test 7: No "use server" pragma ──────────────────────────────────────────

describe('Test 7: Route Handler is not a Server Action', () => {
  it('does not export a "use server" directive (Route Handler, not Server Action)', async () => {
    // Read the route source to assert no "use server" directive
    const fs = await import('fs')
    const path = await import('path')
    const routeSource = fs.readFileSync(
      path.resolve(import.meta.dirname, './route.ts'),
      'utf-8',
    )
    expect(routeSource).not.toContain('"use server"')
    expect(routeSource).not.toContain("'use server'")
  })
})

// ─── Test 8 (02-03): Stable cid via ensurePrimaryThread ──────────────────────

describe('Test 8 (02-03): ensurePrimaryThread called when no cid provided', () => {
  it('calls ensurePrimaryThread when no cid is provided in body', async () => {
    const req = buildRequest({
      messages: [{ role: 'user', content: 'What is D2 onboarding?' }],
      // No cid provided
    })

    await POST(req)

    expect(mocks.mockEnsurePrimaryThread).toHaveBeenCalledWith('uid-001', expect.any(String))
  })

  it('does NOT call ensurePrimaryThread when cid is explicitly provided', async () => {
    const req = buildRequest({
      messages: [{ role: 'user', content: 'Hello' }],
      cid: 'coach-uid-explicit',
    })

    await POST(req)

    expect(mocks.mockEnsurePrimaryThread).not.toHaveBeenCalled()
  })

  it('resolves a provided cid via ensureConversationOwned (separate session, quick-033)', async () => {
    const req = buildRequest({
      messages: [{ role: 'user', content: 'Hello from a new session' }],
      cid: 'chat-new-session-xyz',
    })

    await POST(req)

    expect(mocks.mockEnsureConversationOwned).toHaveBeenCalledWith(
      'uid-001',
      'chat-new-session-xyz',
      expect.any(String),
      'coach',
      expect.any(String),
    )
  })
})

// ─── Test 9 (02-03): langOverride honored ────────────────────────────────────

describe('Test 9 (02-03): langOverride flows to RAG and reply language', () => {
  it('uses langOverride when provided in body', async () => {
    const { detectLang } = await import('@/src/i18n/detect')
    const mockDetect = detectLang as ReturnType<typeof vi.fn>
    mockDetect.mockReturnValue('en')

    const req = buildRequest({
      messages: [{ role: 'user', content: 'Hello' }],
      langOverride: 'ms',
    })

    await POST(req)

    // finderAgent.makeTools (the default route) gets the overridden lang as arg 1
    expect((mocks.mockFinderMakeTools.mock.calls.at(-1) as unknown[] | undefined)?.[0]).toBe('ms')
  })

  it('falls back to detectLang when langOverride is absent', async () => {
    const { detectLang } = await import('@/src/i18n/detect')
    const mockDetect = detectLang as ReturnType<typeof vi.fn>
    mockDetect.mockReturnValue('zh')

    const req = buildRequest({
      messages: [{ role: 'user', content: '你好' }],
    })

    await POST(req)

    expect((mocks.mockFinderMakeTools.mock.calls.at(-1) as unknown[] | undefined)?.[0]).toBe('zh')
  })
})

// ─── Test 10 (02-03): User + assistant messages both persisted ────────────────

describe('Test 10 (02-03): both user and assistant messages persisted in onFinish', () => {
  it('appendMessage is called with user role and then assistant role (via onFinish)', async () => {
    // Use a local tracking array — independent of accumulated mock history
    const persistedRoles: string[] = []
    ;(mocks.mockAppendMessage as ReturnType<typeof vi.fn>).mockImplementation(
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      async (_cid: unknown, msg: any) => {
        persistedRoles.push((msg as { role: string }).role)
        return 'msg-id-local'
      }
    )

    // Invoke onFinish synchronously via a custom streamText mock for this test
    mocks.mockStreamText.mockImplementationOnce(({ onFinish }: { onFinish: (r: Record<string, unknown>) => Promise<void> }) => {
      void onFinish({ ...mockFinalResult, steps: [] })
      return {
        consumeStream: vi.fn(async () => {}),
        toUIMessageStreamResponse: vi.fn(({ headers }: { headers: Record<string, string> }) =>
          new Response('stream', { headers: { ...headers, 'Content-Type': 'text/event-stream' } })
        ),
      }
    })

    const req = buildRequest({
      messages: [{ role: 'user', content: 'Tell me about D2 onboarding' }],
      cid: 'coach-uid-001',
    })

    await POST(req)
    // onFinish is awaited by streamText mock synchronously, but appendMessage is async
    await new Promise((r) => setImmediate(r))

    // Both user and assistant must have been persisted
    expect(persistedRoles).toContain('user')
    expect(persistedRoles).toContain('assistant')
    // user must come before assistant
    expect(persistedRoles.indexOf('user')).toBeLessThan(persistedRoles.indexOf('assistant'))
  })
})

// ─── Tests 12–16 (03-07, reworked by quick-kayinleong-116): dispatch, routeDecision, PDPA, no lead ───

/** Run POST with a streamText mock that fires onFinish and resolves when it has completed. */
async function postAndFinish(body: object, final: Record<string, unknown> = { ...mockFinalResult, steps: [] }) {
  let resolveOnFinish: () => void
  const onFinishDone = new Promise<void>((r) => { resolveOnFinish = r })
  mocks.mockStreamText.mockImplementationOnce(({ onFinish }: { onFinish: (r: Record<string, unknown>) => Promise<void> }) => {
    void onFinish(final).then(resolveOnFinish)
    return {
      consumeStream: vi.fn(async () => {}),
      toUIMessageStreamResponse: vi.fn(({ headers }: { headers: Record<string, string> }) =>
        new Response('stream', { headers: { ...headers, 'Content-Type': 'text/event-stream' } })
      ),
    }
  })
  const res = await POST(buildRequest(body))
  await onFinishDone
  return res
}

describe('Test 12 (03-07, quick-116): dispatch — routeAsync decides finder | reply', () => {
  it('finder: calls finderAgent.buildSystemPrompt + makeTools + modelFor("finder")', async () => {
    mocks.mockRouteAsync.mockResolvedValue({ pillar: 'finder', reason: 'heuristic-finder:keyword' })

    await POST(buildRequest({
      messages: [{ role: 'user', content: 'My lead budget RM600k, OC area, own stay' }],
      cid: 'conv-001',
    }))

    expect(mocks.mockFinderBuildSystemPrompt).toHaveBeenCalled()
    // userLang depends on detectLang mock; arg 2 is the uid, arg 3 (the old lead id) is always
    // undefined now. Arg 4 is the request-scoped Finder row sink (quick-085), asserted by shape.
    expect(mocks.mockFinderMakeTools).toHaveBeenCalledWith(
      expect.any(String),
      'uid-001',
      undefined,
      { rows: [], sheets: [], summaries: [] },
    )
    expect(mocks.mockModelFor).toHaveBeenCalledWith('finder')
    expect(mocks.mockReplyBuildSystemPrompt).not.toHaveBeenCalled()
  })

  it('reply: calls replyAgent.buildSystemPrompt + makeTools + modelFor("reply") and not the Finder', async () => {
    mocks.mockRouteAsync.mockResolvedValue({ pillar: 'reply', reason: 'heuristic-reply:whatsapp-paste' })

    const res = await POST(buildRequest({
      messages: [{ role: 'user', content: 'Aisyah: is the unit still available?' }],
      cid: 'conv-001',
    }))

    expect(res.status).toBe(200)
    expect(mocks.mockReplyBuildSystemPrompt).toHaveBeenCalled()
    expect(mocks.mockReplyMakeTools).toHaveBeenCalledWith(expect.any(String), 'uid-001')
    expect(mocks.mockModelFor).toHaveBeenCalledWith('reply')
    expect(mocks.mockFinderBuildSystemPrompt).not.toHaveBeenCalled()
    expect(mocks.mockFinderMakeTools).not.toHaveBeenCalled()
  })

  it('coach is never dispatched, whatever the body says (override is ignored)', async () => {
    // routeAsync is the ONLY thing that decides; a body.override is not even read.
    for (const override of ['coach', 'reply', 'finder']) {
      vi.clearAllMocks()
      mocks.mockRequireUser.mockResolvedValue({ uid: 'uid-001', role: 'new-agent', tenantId: 'd2' })
      mocks.mockPseudonymize.mockReturnValue({
        redacted: { messages: [{ role: 'user', content: 'What is D2 PowerBoost?' }] },
        pdpa_redacted: true,
        mapping: new Map(),
      })
      mocks.mockModelFor.mockResolvedValue({ modelId: 'mock-model' })
      mocks.mockRouteAsync.mockResolvedValue({ pillar: 'finder', reason: 'heuristic-finder:coach-like:x' })
      mocks.mockStreamText.mockImplementation(() => ({
        consumeStream: vi.fn(async () => {}),
        toUIMessageStreamResponse: vi.fn(() => new Response('s')),
      }))

      const res = await POST(buildRequest({
        messages: [{ role: 'user', content: 'What is D2 PowerBoost?' }],
        cid: 'conv-001',
        override,
      }))

      expect(res.status).toBe(200)
      expect(mocks.mockModelFor).toHaveBeenCalledWith('finder')
      expect(mocks.mockModelFor).not.toHaveBeenCalledWith('coach')
      // The router is consulted with NO override option.
      const opts = mocks.mockRouteAsync.mock.calls[0][1] as Record<string, unknown>
      expect(opts.override).toBeUndefined()
    }
  })

  it('the router gets the typed turns for its heuristic and the REDACTED turns for the classifier (PDPA)', async () => {
    mocks.mockPseudonymize.mockReturnValue({
      redacted: { messages: [{ role: 'user', content: 'Hi from <PHONE_HASH:abc>' }] },
      pdpa_redacted: true,
      mapping: new Map(),
    })

    await POST(buildRequest({
      messages: [{ role: 'user', content: 'Hi from 012-3456789' }],
      cid: 'conv-001',
    }))

    const [turns, opts] = mocks.mockRouteAsync.mock.calls[0] as [
      Array<{ content: string }>,
      { redactedMessages: Array<{ content: string }> },
    ]
    expect(turns[0].content).toBe('Hi from 012-3456789')
    expect(opts.redactedMessages[0].content).toBe('Hi from <PHONE_HASH:abc>')
    expect(opts.redactedMessages[0].content).not.toContain('012-3456789')
  })

  it('assertRedacted has run BEFORE the router, so a classifier call can never see an unchecked paste', async () => {
    const order: string[] = []
    mocks.mockAssertRedacted.mockImplementation(() => { order.push('assertRedacted') })
    mocks.mockRouteAsync.mockImplementation(async () => {
      order.push('routeAsync')
      return { pillar: 'finder', reason: 'x' }
    })

    await POST(buildRequest({ messages: [{ role: 'user', content: 'hi' }], cid: 'conv-001' }))

    expect(order.indexOf('assertRedacted')).toBeGreaterThan(-1)
    expect(order.indexOf('assertRedacted')).toBeLessThan(order.indexOf('routeAsync'))
  })
})

describe('Test 13 (03-07, quick-116): routeDecision persisted as "pillar:reason" (D-02)', () => {
  it('persists routeDecision as "finder:<router reason>" on both messages for a finder turn', async () => {
    mocks.mockRouteAsync.mockResolvedValue({ pillar: 'finder', reason: 'heuristic-finder:budget' })

    await postAndFinish({ messages: [{ role: 'user', content: 'Find me a project' }], cid: 'conv-001' })

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const calls = mocks.mockAppendMessage.mock.calls as any[]
    expect(calls.length).toBeGreaterThanOrEqual(2)
    for (const call of calls) {
      expect((call[1] as Record<string, unknown>).routeDecision).toBe('finder:heuristic-finder:budget')
    }
  })

  it('persists routeDecision as "reply:<router reason>" on both messages for a reply turn', async () => {
    mocks.mockRouteAsync.mockResolvedValue({ pillar: 'reply', reason: 'heuristic-reply:whatsapp-paste' })

    await postAndFinish({ messages: [{ role: 'user', content: '[10:45 PM] Aisyah: still available?' }], cid: 'conv-001' })

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const calls = mocks.mockAppendMessage.mock.calls as any[]
    expect(calls.length).toBeGreaterThanOrEqual(2)
    for (const call of calls) {
      expect((call[1] as Record<string, unknown>).routeDecision).toBe('reply:heuristic-reply:whatsapp-paste')
    }
  })
})

describe('Test 14 (03-07): assertRedacted called before streamText on FINDER path', () => {
  it('assertRedacted precedes streamText when routeAsync returns finder', async () => {

    const callOrder: string[] = []

    mocks.mockAssertRedacted.mockImplementationOnce(() => {
      callOrder.push('assertRedacted')
    })
    mocks.mockStreamText.mockImplementationOnce(({ onFinish }: { onFinish: (r: typeof mockFinalResult) => Promise<void> }) => {
      callOrder.push('streamText')
      setTimeout(() => onFinish(mockFinalResult), 0)
      return {
        consumeStream: vi.fn(async () => {}),
        toUIMessageStreamResponse: vi.fn(({ headers }: { headers: Record<string, string> }) =>
          new Response('stream', { headers: { ...headers, 'Content-Type': 'text/event-stream' } })
        ),
      }
    })

    const req = buildRequest({
      messages: [{ role: 'user', content: 'Find a project for budget RM600k' }],
      cid: 'conv-001',
    })

    await POST(req)

    const assertIdx = callOrder.indexOf('assertRedacted')
    const streamIdx = callOrder.indexOf('streamText')
    expect(assertIdx).toBeLessThan(streamIdx)
  })

  it('returns 422 on finder path when assertRedacted throws PdpaViolationError', async () => {

    const { PdpaViolationError } = await import('@/src/audit')
    mocks.mockAssertRedacted.mockImplementationOnce(() => {
      throw new PdpaViolationError('PII not redacted')
    })

    const req = buildRequest({
      messages: [{ role: 'user', content: 'Lead name is John, budget RM600k' }],
      cid: 'conv-001',
    })

    const response = await POST(req)
    expect(response.status).toBe(422)
    expect(mocks.mockStreamText).not.toHaveBeenCalled()
    // The router (and so the classifier) is never reached on a PDPA failure.
    expect(mocks.mockRouteAsync).not.toHaveBeenCalled()
  })
})

describe('Test 15 (quick-116): there is no lead — body.leadId is ignored and nothing keys on it', () => {
  it('a body.leadId changes nothing: the Finder tools get no lead id', async () => {
    await POST(buildRequest({
      messages: [{ role: 'user', content: 'Find project for my lead' }],
      cid: 'conv-001',
      leadId: 'lead-001',
    }))

    expect(mocks.mockFinderMakeTools).toHaveBeenCalledWith(
      expect.any(String),
      'uid-001',
      undefined,
      { rows: [], sheets: [], summaries: [] },
    )
  })

  it('the route source reads no lead record and no lead-context slot', async () => {
    const fs = await import('fs')
    const path = await import('path')
    const src = fs.readFileSync(path.resolve(import.meta.dirname, './route.ts'), 'utf-8')
    expect(src).not.toMatch(/leadsRef|leadContext|writeLeadSlot|readFinderSlot|readReplySlot|LEAD_REQUIRED/)
    expect(src).not.toMatch(/body\.leadId|body\.override/)
  })
})

describe('Test 16 (quick-116): reply works with no leadId', () => {
  beforeEach(() => {
    mocks.mockRouteAsync.mockResolvedValue({ pillar: 'reply', reason: 'heuristic-reply:whatsapp-paste' })
  })

  it('a reply turn with NO leadId is a 200 and reaches the model (it used to be a 400 before any spend)', async () => {
    const res = await POST(buildRequest({
      messages: [{ role: 'user', content: 'Aisyah: still available? draft a reply' }],
      cid: 'conv-reply-001',
    }))

    expect(res.status).toBe(200)
    expect(mocks.mockStreamText).toHaveBeenCalledTimes(1)
    expect(mocks.mockReplyBuildSystemPrompt).toHaveBeenCalled()
  })

  it('PDPA: the pasted message in the SYSTEM prompt is the REDACTED one, never the raw paste', async () => {
    mocks.mockPseudonymize.mockReturnValue({
      redacted: { messages: [{ role: 'user', content: 'Aisyah <PHONE_HASH:abc>: still available?' }] },
      pdpa_redacted: true,
      mapping: new Map(),
    })

    await POST(buildRequest({
      messages: [{ role: 'user', content: 'Aisyah 012-3456789: still available?' }],
      cid: 'conv-reply-002',
    }))

    const promptArgs = mocks.mockReplyBuildSystemPrompt.mock.calls[0] as unknown as [{ incoming?: string }]
    expect(promptArgs[0].incoming).toBe('Aisyah <PHONE_HASH:abc>: still available?')
    expect(promptArgs[0].incoming).not.toContain('012-3456789')
    // And the messages array sent to the model is the redacted one too.
    const streamArgs = mocks.mockStreamText.mock.calls[0][0] as { messages: Array<{ content: string }> }
    expect(streamArgs.messages.map((m) => m.content).join('\n')).not.toContain('012-3456789')
  })

  it('the Reply path gets the STRICT mask (no Finder budget carve-out): one assertRedacted, strict result sent', async () => {
    await POST(buildRequest({ messages: [{ role: 'user', content: 'client budget RM900k, draft a reply' }], cid: 'c-reply-003' }))

    // Finder: strict + carve-out pass = 2 calls. Reply: the strict pass only.
    expect(mocks.mockAssertRedacted).toHaveBeenCalledTimes(1)
    expect(mocks.mockPseudonymize).toHaveBeenCalledTimes(1)
  })

  it('keeps the rate-limit decrement, the audit row (keyed by the conversation, hashes only) and token tracking', async () => {
    await postAndFinish({
      messages: [{ role: 'user', content: 'Aisyah: still available? draft a reply' }],
      cid: 'conv-reply-004',
    })
    await new Promise((r) => setImmediate(r))

    expect(mocks.mockRatelimitDecrement).toHaveBeenCalledWith('uid-001', 150)
    // Filtered by conversation: earlier tests' mocks fire onFinish late and fire-and-forget.
    const entries = (mocks.mockAuditLog.mock.calls as unknown as Array<[Record<string, unknown>]>)
      .map((c) => c[0])
      .filter((e) => e.targetRef === 'conversations/conv-reply-004')
    expect(entries).toHaveLength(1)
    const entry = entries[0]
    expect(entry.action).toBe('chat')
    expect(entry.actorUid).toBe('uid-001')
    const raw = entry.raw as Record<string, unknown>
    expect(raw.pillar).toBe('reply')
    expect(raw.routeDecision).toBe('reply:heuristic-reply:whatsapp-paste')
    // audit.log hashes contentHash itself; the route must not add the paste or a lead anywhere.
    expect(JSON.stringify(entry)).not.toMatch(/lead/i)
    // Token tracking: one usage event for the reply pillar (counts only, no content).
    const usage = (mocks.mockRecordUsageEvent.mock.calls as unknown as Array<[Record<string, unknown>]>)
      .map((c) => c[0])
      .filter((u) => u.pillar === 'reply')
    expect(usage.length).toBeGreaterThanOrEqual(1)
    expect(JSON.stringify(usage[0])).not.toContain('Aisyah')
  })

  it('no_sop_match: records a knowledge gap from the REDACTED inbound, never a draft or the raw paste', async () => {
    mocks.mockPseudonymize.mockReturnValue({
      redacted: { messages: [{ role: 'user', content: 'client <NAME_HASH:1> asks: pay in crypto?' }] },
      pdpa_redacted: true,
      mapping: new Map(),
    })
    const noSop = JSON.stringify({ noSopMatch: { reason: 'no_sop_match', message: 'No D2 reply SOP for this.' } })

    await postAndFinish(
      { messages: [{ role: 'user', content: 'client Siti asks: pay in crypto?' }], cid: 'conv-reply-005' },
      {
        ...mockFinalResult,
        text: noSop,
        steps: [{ text: noSop, toolResults: [{ toolName: 'retrieveReplySop', output: { found: false, reason: 'no_sop_match' } }] }],
      },
    )

    expect(mocks.mockRecordKnowledgeGap).toHaveBeenCalledTimes(1)
    const gap = (mocks.mockRecordKnowledgeGap.mock.calls as unknown as Array<[Record<string, unknown>]>)[0][0]
    expect(gap.pillar).toBe('reply')
    expect(gap.topic).toBe('client <NAME_HASH:1> asks: pay in crypto?')
    expect(String(gap.topic)).not.toContain('Siti')
    // The persisted assistant row is the refusal, not an invented draft.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const assistant = (mocks.mockAppendMessage.mock.calls as any[]).map((c) => c[1]).filter((m) => m.role === 'assistant')
    expect(assistant.at(-1)?.content).toContain('no_sop_match')
    expect(assistant.at(-1)?.content).not.toContain('"draft"')
  })

  it('a finder turn never records a reply knowledge gap', async () => {
    mocks.mockRouteAsync.mockResolvedValue({ pillar: 'finder', reason: 'heuristic-finder:x' })
    const noSop = JSON.stringify({ noSopMatch: { reason: 'no_sop_match', message: 'm' } })
    await postAndFinish(
      { messages: [{ role: 'user', content: 'q' }], cid: 'conv-finder-gap' },
      { ...mockFinalResult, text: noSop, steps: [{ text: noSop, toolResults: [{ toolName: 'retrieveReplySop', output: { found: false, reason: 'no_sop_match' } }] }] },
    )
    expect(mocks.mockRecordKnowledgeGap).not.toHaveBeenCalled()
  })
})

// ─── Test 17 (03-07): extractFinderProjectIds helper ─────────────────────────

describe('Test 17 (03-07): extractFinderProjectIds extracts project IDs from searchProjects tool results', () => {
  it('returns projectIds from searchProjects tool result when found', async () => {
    const { extractFinderProjectIds } = await import('./route')

    const fakeFinish = {
      steps: [
        {
          toolResults: [
            {
              toolName: 'searchProjects',
              result: {
                found: true,
                matches: [
                  { projectId: 'proj-001' },
                  { projectId: 'proj-002' },
                ],
              },
            },
          ],
        },
      ],
    }

    const ids = extractFinderProjectIds(fakeFinish)
    expect(ids).toEqual(['proj-001', 'proj-002'])
  })

  it('returns [] when searchProjects returned no matches (found:false)', async () => {
    const { extractFinderProjectIds } = await import('./route')

    const fakeFinish = {
      steps: [
        {
          toolResults: [
            { toolName: 'searchProjects', result: { found: false, reason: 'no_match' } },
          ],
        },
      ],
    }

    const ids = extractFinderProjectIds(fakeFinish)
    expect(ids).toEqual([])
  })

  it('returns [] when no tool was called', async () => {
    const { extractFinderProjectIds } = await import('./route')
    const ids = extractFinderProjectIds({ steps: [] })
    expect(ids).toEqual([])
  })
})

// ─── Test 11 (02-03): extractCitationChunkIds helper ─────────────────────────

describe('Test 11 (02-03): extractCitationChunkIds extracts chunk IDs from tool results', () => {
  it('returns chunk IDs from retrieveKnowledge tool result when found', async () => {
    const { extractCitationChunkIds } = await import('./route')

    const fakeFinish = {
      steps: [
        {
          toolResults: [
            {
              toolName: 'retrieveKnowledge',
              result: {
                found: true,
                citations: [
                  { chunkId: 'chunk-001', docId: 'doc-1', snippet: 'D2 onboarding content' },
                  { chunkId: 'chunk-002', docId: 'doc-1', snippet: 'PowerBoost content' },
                ],
                context: 'content here',
              },
            },
          ],
        },
      ],
    }

    const ids = extractCitationChunkIds(fakeFinish)
    expect(ids).toEqual(['chunk-001', 'chunk-002'])
  })

  it('returns [] when no tool was called', async () => {
    const { extractCitationChunkIds } = await import('./route')
    const ids = extractCitationChunkIds({ steps: [] })
    expect(ids).toEqual([])
  })

  it('returns [] when retrieveKnowledge returned a miss', async () => {
    const { extractCitationChunkIds } = await import('./route')

    const fakeFinish = {
      steps: [
        {
          toolResults: [
            { toolName: 'retrieveKnowledge', result: { found: false, reason: 'kb_miss' } },
          ],
        },
      ],
    }

    const ids = extractCitationChunkIds(fakeFinish)
    expect(ids).toEqual([])
  })
})

// quick-kayinleong-116: the 04-01 lead-name-injection test is gone (there is no lead record to read a
// name from). Its replacement lives in 'Test 16' above: the pasted message is pseudonymized
// before it reaches the model AND before it is embedded in the Reply system prompt.

// ─── quick-kayinleong-046: durability + server-authoritative turn metadata ────
//
// Three reported defects converge on this route:
//   - the Coach's {answer,citations,handoff} JSON envelope rendering raw in the chat
//     bubble, because the client guessed the pillar from its own override chip;
//   - a refresh mid-stream losing the whole turn, because both message writes lived in
//     onFinish, which the AI SDK skips when the consumer cancels;
//   - a KB miss detected by substring-sniffing 'kb_miss' out of the leaking envelope.

describe('quick-046: turn durability', () => {
  it('persists the user message BEFORE the model call, not in onFinish', async () => {
    const order: string[] = []
    mocks.mockAppendMessage.mockImplementation((async (
      _cid: string,
      msg: { role: string },
    ) => {
      order.push(`append:${msg.role}`)
      return 'msg-id'
    }) as unknown as () => Promise<string>)
    mocks.mockStreamText.mockImplementationOnce(() => {
      order.push('streamText')
      return {
        consumeStream: vi.fn(async () => {}),
        toUIMessageStreamResponse: vi.fn(() => new Response('s')),
      }
    })

    await POST(buildRequest({ messages: [{ role: 'user', content: 'hi' }], cid: 'c-046a' }))

    // The user's message is a fact the moment it clears the gates — it must not depend
    // on the model succeeding, or on the browser staying connected.
    expect(order[0]).toBe('append:user')
    expect(order).toContain('streamText')
    expect(order.indexOf('append:user')).toBeLessThan(order.indexOf('streamText'))
  })

  it('calls consumeStream() so onFinish still runs if the client disconnects', async () => {
    const consumeStream = vi.fn(async () => {})
    mocks.mockStreamText.mockImplementationOnce(() => ({
      consumeStream,
      toUIMessageStreamResponse: vi.fn(() => new Response('s')),
    }))

    await POST(buildRequest({ messages: [{ role: 'user', content: 'hi' }], cid: 'c-046b' }))

    // Without this, a browser refresh mid-stream skipped the TransformStream flush and
    // took the assistant message, the ratelimit decrement, the audit row and the usage
    // event down with it.
    expect(consumeStream).toHaveBeenCalledTimes(1)
  })
})

describe('quick-046: server-authoritative message metadata', () => {
  /** Drive the route, then return the messageMetadata callback + a step-feeder. */
  async function captureMetadata(
    steps: Array<{ toolResults?: Array<{ toolName?: string; result?: unknown }> }>,
  ) {
    let metaFn:
      | ((a: { part: { type: string } }) => Record<string, unknown> | undefined)
      | undefined
    mocks.mockStreamText.mockImplementationOnce(
      ({ onStepFinish }: { onStepFinish?: (s: unknown) => void }) => {
        for (const s of steps) onStepFinish?.(s)
        return {
          consumeStream: vi.fn(async () => {}),
          toUIMessageStreamResponse: vi.fn((opts: { messageMetadata?: typeof metaFn }) => {
            metaFn = opts.messageMetadata
            return new Response('s')
          }),
        }
      },
    )
    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid: 'c-046m' }))
    return metaFn
  }

  it('reports the routed pillar on the start chunk, before any text', async () => {
    const meta = await captureMetadata([])
    // quick-kayinleong-116: the client decodes Finder vs Reply output by THIS field.
    expect(meta?.({ part: { type: 'start' } })).toMatchObject({
      pillar: 'finder',
      routeDecision: 'finder:heuristic-finder:keyword',
    })
  })

  it('reports reply when the router chose reply', async () => {
    mocks.mockRouteAsync.mockResolvedValue({ pillar: 'reply', reason: 'heuristic-reply:whatsapp-paste' })
    const meta = await captureMetadata([])
    expect(meta?.({ part: { type: 'start' } })).toMatchObject({
      pillar: 'reply',
      routeDecision: 'reply:heuristic-reply:whatsapp-paste',
    })
    // A Reply turn carries no Finder rows / collateral on `finish`.
    const fin = meta?.({ part: { type: 'finish' } }) as Record<string, unknown>
    expect(fin.pillar).toBe('reply')
    expect(fin.finderRows).toBeUndefined()
    expect(fin.collateralByProject).toBeUndefined()
  })

  it('never flags kbMiss (a Coach KB lookup signal; Coach is not routed any more)', async () => {
    const meta = await captureMetadata([
      { toolResults: [{ toolName: 'retrieveKnowledge', result: { found: false } }] },
    ])
    expect(meta?.({ part: { type: 'finish' } })).toMatchObject({ pillar: 'finder', kbMiss: false })
  })

  it('returns undefined for chunk types that carry no metadata', async () => {
    const meta = await captureMetadata([])
    expect(meta?.({ part: { type: 'text-delta' } })).toBeUndefined()
  })
})

// ─── quick-kayinleong-047: false reply-SOP gaps ───────────────────────────────
//
// With the Reply chip pinned, typing "hi" made the agent search for a greeting SOP,
// miss, and the route recorded a knowledgeGaps row with the topic "hi" — corrupting the
// feed that tells the senior coach which SOPs to write. The gap write now requires the
// AGENT's own conclusion, not just a tool miss.

describe('quick-047: replyAgentReportedSopGap', () => {
  it('is true when the agent emitted noSopMatch', () => {
    expect(
      replyAgentReportedSopGap({
        text: JSON.stringify({
          noSopMatch: { reason: 'no_sop_match', message: 'no D2 reply SOP for this' },
        }),
      }),
    ).toBe(true)
  })

  it('tolerates a ```json fence and surrounding prose', () => {
    expect(
      replyAgentReportedSopGap({
        text: '```json\n{"noSopMatch":{"reason":"no_sop_match","message":"m"}}\n```',
      }),
    ).toBe(true)
  })

  it('is FALSE for a clarifying question — the non-inbound path, not a gap', () => {
    // This is the whole point: "hi" now yields a clarifyingQuestion, which must never
    // be recorded as a missing SOP.
    expect(
      replyAgentReportedSopGap({
        text: JSON.stringify({
          clarifyingQuestion: "Paste the client's message and I'll draft a reply.",
        }),
      }),
    ).toBe(false)
  })

  it('is FALSE when a clarifying question and noSopMatch both appear', () => {
    // Ambiguous output must not create a gap row — clarifyingQuestion wins.
    expect(
      replyAgentReportedSopGap({
        text: JSON.stringify({
          clarifyingQuestion: 'Which lead is this about?',
          noSopMatch: { reason: 'no_sop_match', message: 'm' },
        }),
      }),
    ).toBe(false)
  })

  it('is FALSE for a grounded draft', () => {
    expect(
      replyAgentReportedSopGap({
        text: JSON.stringify({ draft: { text: 'Hi there', sopDocIds: ['sop-1'] } }),
      }),
    ).toBe(false)
  })

  it('fails CLOSED on unparseable, empty, or missing output', () => {
    // A malformed turn is not evidence of a missing SOP. A missed gap row is far
    // cheaper than a false one.
    expect(replyAgentReportedSopGap({ text: 'I could not parse this' })).toBe(false)
    expect(replyAgentReportedSopGap({ text: '' })).toBe(false)
    expect(replyAgentReportedSopGap({ text: '   ' })).toBe(false)
    expect(replyAgentReportedSopGap({})).toBe(false)
  })
})

// quick-kayinleong-111: 'quick-047: a non-inbound reply turn records NO knowledge gap' was RETIRED —
// it routed to Reply, which is unreachable, so it only passed vacuously. The pure helper
// replyAgentReportedSopGap keeps its own unit tests above.

// ─── quick-kayinleong-050: persisted turns were truncated ─────────────────────
//
// A tester reported "some part of the response is truncated" and could not tell whether
// it was UI, backend length, or user error. It was none of those: onFinish's `final.text`
// is the LAST STEP's text only (ai@5.0.193 builds it from
// recordedSteps[recordedSteps.length - 1]), while the client accumulates every block. So
// the message was whole while it streamed and truncated once reloaded from Firestore.

describe('quick-050: fullTurnText', () => {
  it('joins every step, not just the last', () => {
    expect(
      fullTurnText({
        text: 'second half only',
        steps: [{ text: 'Got it, searching now.' }, { text: 'second half only' }],
      }),
    ).toBe('Got it, searching now.\n\nsecond half only')
  })

  it('uses a blank line so the reloaded transcript matches the live one', () => {
    // The client joins blocks with TEXT_BLOCK_SEPARATOR ('\n\n', quick-048). A single
    // newline would render as one run-on paragraph through MarkdownMessage.
    const out = fullTurnText({ steps: [{ text: 'a' }, { text: 'b' }] })
    expect(out).toBe('a\n\nb')
  })

  it('handles a single-step turn unchanged', () => {
    expect(fullTurnText({ text: 'only', steps: [{ text: 'only' }] })).toBe('only')
  })

  it('skips empty step texts rather than emitting blank gaps', () => {
    // A tool-only step carries no text; joining it blindly would produce leading or
    // doubled separators.
    expect(
      fullTurnText({ steps: [{ text: 'a' }, { text: '' }, {}, { text: 'b' }] }),
    ).toBe('a\n\nb')
  })

  it('falls back to final.text when no step carries text', () => {
    // Never persist an empty message just because the step shape was unexpected.
    expect(fullTurnText({ text: 'fallback', steps: [] })).toBe('fallback')
    expect(fullTurnText({ text: 'fallback' })).toBe('fallback')
    expect(fullTurnText({ text: 'fallback', steps: [{}, { text: '' }] })).toBe('fallback')
  })

  it('returns empty string when there is nothing at all', () => {
    expect(fullTurnText({})).toBe('')
  })
})

describe('quick-050: the persisted message is the FULL turn', () => {
  it('appendMessage stores every step, not the last one', async () => {
    const stored: string[] = []
    mocks.mockAppendMessage.mockImplementation((async (
      _cid: string,
      msg: { role: string; content: string },
    ) => {
      if (msg.role === 'assistant') stored.push(msg.content)
      return 'id'
    }) as unknown as () => Promise<string>)

    let resolveOnFinish: () => void
    const done = new Promise<void>((r) => { resolveOnFinish = r })

    mocks.mockStreamText.mockImplementationOnce(
      ({ onFinish }: { onFinish: (r: Record<string, unknown>) => Promise<void> }) => {
        void onFinish({
          ...mockFinalResult,
          text: 'The two strongest candidates are…',
          steps: [
            { text: 'Got it. Let me search now.' },
            { text: 'The two strongest candidates are…' },
          ],
        }).then(resolveOnFinish)
        return {
          consumeStream: vi.fn(async () => {}),
          toUIMessageStreamResponse: vi.fn(() => new Response('s')),
        }
      },
    )

    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid: 'c-050' }))
    await done

    expect(stored).toHaveLength(1)
    expect(stored[0]).toBe('Got it. Let me search now.\n\nThe two strongest candidates are…')
    // The regression: storing final.text alone silently dropped the opening block.
    expect(stored[0]).not.toBe('The two strongest candidates are…')
  })
})

// ─── quick-kayinleong-055: the assistant reply must ALWAYS persist ────────────
//
// Measured in production: 19 lost responses across 26% of conversations. onFinish was the
// ONLY path that wrote an assistant message, so any turn that errored or aborted saved the
// user's question and nothing else — the agent revisits a chat and sees their own messages
// with no replies.

describe('quick-055: assistant message survives a failed turn', () => {
  /** Capture just the assistant writes. */
  function captureAssistantWrites(): string[] {
    const written: string[] = []
    mocks.mockAppendMessage.mockImplementation((async (
      _cid: string,
      msg: { role: string; content: string },
    ) => {
      if (msg.role === 'assistant') written.push(msg.content)
      return 'id'
    }) as unknown as () => Promise<string>)
    return written
  }

  it('persists partial text when the stream ERRORS (onFinish never runs)', async () => {
    const written = captureAssistantWrites()
    mocks.mockStreamText.mockImplementationOnce(
      ({ onStepFinish, onError }: {
        onStepFinish?: (s: unknown) => void
        onError?: (e: { error: unknown }) => void
      }) => {
        onStepFinish?.({ text: 'Here are the two strongest matches', toolResults: [] })
        onError?.({ error: new Error('overloaded_error') })
        return {
          consumeStream: vi.fn(async () => {}),
          toUIMessageStreamResponse: vi.fn(() => new Response('s')),
        }
      },
    )

    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid: 'c-055a' }))

    expect(written).toEqual(['Here are the two strongest matches'])
  })

  it('persists partial text when the turn is ABORTED', async () => {
    const written = captureAssistantWrites()
    mocks.mockStreamText.mockImplementationOnce(
      ({ onStepFinish, onAbort }: {
        onStepFinish?: (s: unknown) => void
        onAbort?: () => void
      }) => {
        onStepFinish?.({ text: 'Searching inventory', toolResults: [] })
        onAbort?.()
        return {
          consumeStream: vi.fn(async () => {}),
          toUIMessageStreamResponse: vi.fn(() => new Response('s')),
        }
      },
    )

    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid: 'c-055b' }))

    expect(written).toEqual(['Searching inventory'])
  })

  it('writes EXACTLY ONCE when both onError and onFinish fire', async () => {
    // The double-write quick-046 was rightly worried about when it declined to pair
    // consumeStream() with onAbort. The idempotency guard is what makes covering every
    // path safe.
    const written = captureAssistantWrites()
    mocks.mockStreamText.mockImplementationOnce(
      ({ onStepFinish, onError, onFinish }: {
        onStepFinish?: (s: unknown) => void
        onError?: (e: { error: unknown }) => void
        onFinish?: (r: Record<string, unknown>) => Promise<void>
      }) => {
        onStepFinish?.({ text: 'partial', toolResults: [] })
        onError?.({ error: new Error('boom') })
        void onFinish?.({ ...mockFinalResult, text: 'partial', steps: [{ text: 'partial' }] })
        return {
          consumeStream: vi.fn(async () => {}),
          toUIMessageStreamResponse: vi.fn(() => new Response('s')),
        }
      },
    )

    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid: 'c-055c' }))

    expect(written).toHaveLength(1)
  })

  it('does NOT write an empty bubble when nothing was generated', async () => {
    // An empty assistant message reads as the agent having answered with silence, which
    // is worse than an honest gap.
    const written = captureAssistantWrites()
    mocks.mockStreamText.mockImplementationOnce(
      ({ onError }: { onError?: (e: { error: unknown }) => void }) => {
        onError?.({ error: new Error('failed before any text') })
        return {
          consumeStream: vi.fn(async () => {}),
          toUIMessageStreamResponse: vi.fn(() => new Response('s')),
        }
      },
    )

    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid: 'c-055d' }))

    expect(written).toEqual([])
  })

  it('marks an incomplete turn in routeDecision, not in the content', async () => {
    // The agent should not be shown scaffolding, but the transcript must stay honest.
    // quick-061: the row is APPENDED at the step boundary as ':partial' and FINALISED by
    // an update, so the honest end state is the LAST write of either kind — not the append.
    const decisions: string[] = []
    // Filtered by cid — the microtask flush below also drains write chains left pending by
    // earlier tests in this file, whose mocks fire-and-forget onFinish.
    const record = (cid: string, msg: { role: string; routeDecision?: string }) => {
      if (msg.role === 'assistant' && cid === 'c-055e') decisions.push(String(msg.routeDecision))
    }
    mocks.mockAppendMessage.mockImplementation((async (
      cid: string,
      msg: { role: string; routeDecision?: string },
    ) => {
      record(cid, msg)
      return 'id'
    }) as unknown as () => Promise<string>)
    mocks.mockUpdateMessage.mockImplementation((async (
      cid: string,
      _mid: string,
      msg: { role: string; routeDecision?: string },
    ) => {
      record(cid, msg)
    }) as unknown as () => Promise<void>)

    mocks.mockStreamText.mockImplementationOnce(
      ({ onStepFinish, onError }: {
        onStepFinish?: (s: unknown) => void
        onError?: (e: { error: unknown }) => void
      }) => {
        onStepFinish?.({ text: 'half an answer', toolResults: [] })
        onError?.({ error: new Error('x') })
        return {
          consumeStream: vi.fn(async () => {}),
          toUIMessageStreamResponse: vi.fn(() => new Response('s')),
        }
      },
    )

    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid: 'c-055e' }))

    await new Promise((r) => setTimeout(r, 0))
    expect(decisions.at(-1)).toMatch(/:error$/)
  })
})

// ─── quick-kayinleong-057: an EMPTY early callback must not claim the write ───
//
// Reported for the third time: "the chat history still not save, revisit still doesnt show
// the meesasge". The cause was in quick-055's own fix. `persistAssistantOnce` set its
// `persisted` flag BEFORE testing for empty text, and 055 also wired
// `abortSignal: req.signal` — so a client disconnect fired onAbort with nothing
// accumulated, latched the flag, and then REFUSED the completed reply that consumeStream()
// kept alive. Before 055 that same disconnect was saved.

describe('quick-057: a completed reply survives an early empty callback', () => {
  /**
   * Drain pending microtasks. The mock calls `void onFinish?.(...)` fire-and-forget, where
   * the real SDK awaits it — and the writer now serialises through a promise chain, so the
   * write lands a few hops after POST resolves. Production awaits it properly inside
   * onFinish; this only compensates for the mock's shortcut.
   */
  const flushWrites = () => new Promise((r) => setTimeout(r, 0))

  /** Capture assistant appends and in-place upgrades separately. */
  function captureAssistant(cid: string): { appended: string[]; updated: string[] } {
    const appended: string[] = []
    const updated: string[] = []
    // Filtered by cid: flushWrites() also drains write chains left pending by EARLIER
    // tests in this file (their mocks call `void onFinish?.()` and never await it), and
    // those late writes would otherwise land in this test's array.
    mocks.mockAppendMessage.mockImplementation((async (
      writtenCid: string,
      msg: { role: string; content: string },
    ) => {
      if (msg.role === 'assistant' && writtenCid === cid) appended.push(msg.content)
      return 'assistant-mid'
    }) as unknown as () => Promise<string>)
    mocks.mockUpdateMessage.mockImplementation((async (
      writtenCid: string,
      _mid: string,
      msg: { role: string; content: string },
    ) => {
      if (msg.role === 'assistant' && writtenCid === cid) updated.push(msg.content)
    }) as unknown as () => Promise<void>)
    return { appended, updated }
  }

  it('onAbort with NO text does not block the onFinish write — the reported bug', async () => {
    const { appended } = captureAssistant('c-057a')
    mocks.mockStreamText.mockImplementationOnce(
      ({ onAbort, onFinish }: {
        onAbort?: () => void
        onFinish?: (r: Record<string, unknown>) => Promise<void>
      }) => {
        // The client went away before the first token — nothing accumulated yet.
        onAbort?.()
        // consumeStream() keeps the model call alive and the turn completes anyway.
        void onFinish?.({
          ...mockFinalResult,
          text: 'the complete answer',
          steps: [{ text: 'the complete answer' }],
        })
        return {
          consumeStream: vi.fn(async () => {}),
          toUIMessageStreamResponse: vi.fn(() => new Response('s')),
        }
      },
    )

    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid: 'c-057a' }))
    await flushWrites()

    expect(appended).toEqual(['the complete answer'])
  })

  it('onError with NO text does not block the onFinish write either', async () => {
    const { appended } = captureAssistant('c-057b')
    mocks.mockStreamText.mockImplementationOnce(
      ({ onError, onFinish }: {
        onError?: (e: { error: unknown }) => void
        onFinish?: (r: Record<string, unknown>) => Promise<void>
      }) => {
        onError?.({ error: new Error('transient') })
        void onFinish?.({
          ...mockFinalResult,
          text: 'recovered answer',
          steps: [{ text: 'recovered answer' }],
        })
        return {
          consumeStream: vi.fn(async () => {}),
          toUIMessageStreamResponse: vi.fn(() => new Response('s')),
        }
      },
    )

    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid: 'c-057b' }))
    await flushWrites()

    expect(appended).toEqual(['recovered answer'])
  })

  it('UPGRADES a partial in place rather than appending a second bubble', async () => {
    const { appended, updated } = captureAssistant('c-057c')
    mocks.mockStreamText.mockImplementationOnce(
      ({ onStepFinish, onAbort, onFinish }: {
        onStepFinish?: (s: unknown) => void
        onAbort?: () => void
        onFinish?: (r: Record<string, unknown>) => Promise<void>
      }) => {
        onStepFinish?.({ text: 'half an', toolResults: [] })
        onAbort?.()
        void onFinish?.({
          ...mockFinalResult,
          text: 'half an answer, now complete',
          steps: [{ text: 'half an answer, now complete' }],
        })
        return {
          consumeStream: vi.fn(async () => {}),
          toUIMessageStreamResponse: vi.fn(() => new Response('s')),
        }
      },
    )

    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid: 'c-057c' }))
    await flushWrites()

    // ONE row, whatever the write count: quick-061 appends it at the step boundary, the
    // abort finalises the marker, and onFinish extends it to the complete text.
    expect(appended).toEqual(['half an'])
    expect(updated.at(-1)).toBe('half an answer, now complete')
  })

  it('never lets a SHORTER later text overwrite what is already stored', async () => {
    const { appended, updated } = captureAssistant('c-057d')
    mocks.mockStreamText.mockImplementationOnce(
      ({ onStepFinish, onError, onFinish }: {
        onStepFinish?: (s: unknown) => void
        onError?: (e: { error: unknown }) => void
        onFinish?: (r: Record<string, unknown>) => Promise<void>
      }) => {
        onStepFinish?.({ text: 'the long complete answer', toolResults: [] })
        onError?.({ error: new Error('late failure') })
        // A finish payload whose last step is shorter must not truncate the record.
        void onFinish?.({ ...mockFinalResult, text: 'oops', steps: [{ text: 'oops' }] })
        return {
          consumeStream: vi.fn(async () => {}),
          toUIMessageStreamResponse: vi.fn(() => new Response('s')),
        }
      },
    )

    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid: 'c-057d' }))
    await flushWrites()

    // The point is that the stored text is never truncated. quick-061 does write once more
    // here (finalising ':partial' to ':error'), but always with the LONG text — the short
    // onFinish payload is refused.
    expect(appended).toEqual(['the long complete answer'])
    expect(updated.every((c) => c === 'the long complete answer')).toBe(true)
    expect(updated).not.toContain('oops')
  })

  it('does NOT pass abortSignal — cancelling the model is what loses the reply', async () => {
    // consumeStream() exists to finish a turn the client walked away from. Passing
    // req.signal cancels that same call, so the two are contradictory; 046 chose
    // finish-and-save and 055 silently reversed it.
    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid: 'c-057e' }))
    const args = mocks.mockStreamText.mock.calls.at(-1)?.[0] as Record<string, unknown>
    expect(args.abortSignal).toBeUndefined()
    expect(typeof args.onAbort).toBe('function')
  })
})

// ─── quick-kayinleong-061: the text must be on disk BEFORE the turn ends ──────
//
// Measured on live Firestore: 25 lost replies, every one of them Finder (coach 24/24 and
// reply 4/4 lost nothing). usageEvents — written at the END of onFinish — matched the
// stored assistant count, so onFinish never ran; and there were zero :error / :aborted
// markers, so onError and onAbort did not run either. When NO callback fires the process is
// being killed, and callback plumbing cannot save the turn.

describe('quick-061: the assistant row is written at each step boundary', () => {
  const flushWrites = () => new Promise((r) => setTimeout(r, 0))

  function captureAssistant(cid: string) {
    const appended: Array<{ content: string; routeDecision: string }> = []
    const updated: Array<{ content: string; routeDecision: string }> = []
    mocks.mockAppendMessage.mockImplementation((async (
      writtenCid: string,
      msg: { role: string; content: string; routeDecision: string },
    ) => {
      if (msg.role === 'assistant' && writtenCid === cid) {
        appended.push({ content: msg.content, routeDecision: msg.routeDecision })
      }
      return 'assistant-mid'
    }) as unknown as () => Promise<string>)
    mocks.mockUpdateMessage.mockImplementation((async (
      writtenCid: string,
      _mid: string,
      msg: { role: string; content: string; routeDecision: string },
    ) => {
      if (msg.role === 'assistant' && writtenCid === cid) {
        updated.push({ content: msg.content, routeDecision: msg.routeDecision })
      }
    }) as unknown as () => Promise<void>)
    return { appended, updated }
  }

  it('persists step-1 text even when NO callback ever fires — the reported failure', async () => {
    const { appended } = captureAssistant('c-061a')
    mocks.mockStreamText.mockImplementationOnce(
      ({ onStepFinish }: { onStepFinish?: (s: unknown) => void }) => {
        // Two steps land, then the process is killed: no onFinish, no onError, no onAbort.
        onStepFinish?.({ text: 'Here are the two strongest matches', toolResults: [] })
        onStepFinish?.({ text: '', toolResults: [] })
        return {
          consumeStream: vi.fn(async () => {}),
          toUIMessageStreamResponse: vi.fn(() => new Response('s')),
        }
      },
    )

    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid: 'c-061a' }))
    await flushWrites()

    expect(appended).toHaveLength(1)
    expect(appended[0].content).toBe('Here are the two strongest matches')
    // Marked incomplete in the observable D-02 field, never in the content.
    expect(appended[0].routeDecision).toMatch(/:partial$/)
  })

  it('extends the SAME row across steps rather than appending one per step', async () => {
    const { appended, updated } = captureAssistant('c-061b')
    mocks.mockStreamText.mockImplementationOnce(
      ({ onStepFinish }: { onStepFinish?: (s: unknown) => void }) => {
        onStepFinish?.({ text: 'first', toolResults: [] })
        onStepFinish?.({ text: 'second', toolResults: [] })
        onStepFinish?.({ text: 'third', toolResults: [] })
        return {
          consumeStream: vi.fn(async () => {}),
          toUIMessageStreamResponse: vi.fn(() => new Response('s')),
        }
      },
    )

    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid: 'c-061b' }))
    await flushWrites()

    expect(appended).toHaveLength(1)
    expect(updated).toHaveLength(2)
    expect(updated.at(-1)!.content).toBe('first\n\nsecond\n\nthird')
  })

  it('a completed turn ends CLEAN — onFinish clears the :partial marker', async () => {
    const { appended, updated } = captureAssistant('c-061c')
    mocks.mockStreamText.mockImplementationOnce(
      ({ onStepFinish, onFinish }: {
        onStepFinish?: (s: unknown) => void
        onFinish?: (r: Record<string, unknown>) => Promise<void>
      }) => {
        onStepFinish?.({ text: 'searching', toolResults: [] })
        void onFinish?.({
          ...mockFinalResult,
          text: 'searching\n\nthe full ranked answer',
          steps: [{ text: 'searching' }, { text: 'the full ranked answer' }],
        })
        return {
          consumeStream: vi.fn(async () => {}),
          toUIMessageStreamResponse: vi.fn(() => new Response('s')),
        }
      },
    )

    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid: 'c-061c' }))
    await flushWrites()

    expect(appended).toHaveLength(1)
    const final = updated.at(-1)!
    expect(final.content).toBe('searching\n\nthe full ranked answer')
    expect(final.routeDecision).not.toMatch(/:partial$/)
  })

  it('a tool-only step writes nothing — no empty bubble mid-loop', async () => {
    const { appended, updated } = captureAssistant('c-061d')
    mocks.mockStreamText.mockImplementationOnce(
      ({ onStepFinish }: { onStepFinish?: (s: unknown) => void }) => {
        onStepFinish?.({ text: '', toolResults: [{ toolName: 'searchProjects' }] })
        return {
          consumeStream: vi.fn(async () => {}),
          toUIMessageStreamResponse: vi.fn(() => new Response('s')),
        }
      },
    )

    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid: 'c-061d' }))
    await flushWrites()

    expect(appended).toEqual([])
    expect(updated).toEqual([])
  })
})

// ─── quick-kayinleong-063: the write must be AWAITED, not floating ────────────
//
// A Finder turn the user watched render a complete card left the user message and nothing
// else — no usageEvent, no assistant row, not even quick-061's ':partial'. The user message
// is the only write the request handler awaits; every other one was a floating promise
// inside an SDK callback, and the serverless invocation dropped them at response close.

describe('quick-063: onStepFinish awaits the persist', () => {
  it('resolves only AFTER the row is written — no flush hack needed', async () => {
    const appended: string[] = []
    mocks.mockAppendMessage.mockImplementation((async (
      cid: string,
      msg: { role: string; content: string },
    ) => {
      if (msg.role === 'assistant' && cid === 'c-063a') appended.push(msg.content)
      return 'mid'
    }) as unknown as () => Promise<string>)

    // The SDK does `await onStepFinish(step)` — ai/dist/index.mjs:2469. Capture exactly
    // that promise so the test can assert on what awaiting it guarantees.
    let stepSettled: Promise<unknown> | null = null
    mocks.mockStreamText.mockImplementationOnce(
      ({ onStepFinish }: { onStepFinish?: (s: unknown) => unknown }) => {
        stepSettled = Promise.resolve(onStepFinish?.({ text: 'ranked matches', toolResults: [] }))
        return {
          consumeStream: vi.fn(async () => {}),
          toUIMessageStreamResponse: vi.fn(() => new Response('s')),
        }
      },
    )

    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid: 'c-063a' }))

    expect(stepSettled).not.toBeNull()
    await stepSettled
    // No setTimeout flush anywhere in this test: awaiting the callback IS the guarantee.
    expect(appended).toEqual(['ranked matches'])
  })

  it('returns a promise from onStepFinish so the SDK can await it', async () => {
    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid: 'c-063b' }))
    const args = mocks.mockStreamText.mock.calls.at(-1)?.[0] as Record<string, unknown>
    const onStepFinish = args.onStepFinish as (s: unknown) => unknown
    const returned = onStepFinish({ text: 'x', toolResults: [] })
    expect(returned).toBeInstanceOf(Promise)
    await returned
  })
})

// ─── quick-kayinleong-070: checkpoint the reply WHILE it generates ────────────
//
// Measured on a real 34.2s Finder turn: the assistant row's createTime and updateTime were
// 95ms apart — both at the very end. Finder's steps are searchProjects (no text, the
// quick-048 anti-narration rule forbids it) -> fetchCollateral (no text) -> the whole JSON
// envelope. EVERY character arrives in the final step, so step-boundary writes have nothing
// to save until generation has already finished.

describe('quick-070: onChunk checkpoints the reply mid-generation', () => {
  const flush = () => new Promise((r) => setTimeout(r, 0))

  function capture(cid: string) {
    const writes: string[] = []
    mocks.mockAppendMessage.mockImplementation((async (
      c: string,
      msg: { role: string; content: string },
    ) => {
      if (msg.role === 'assistant' && c === cid) writes.push(msg.content)
      return 'mid'
    }) as unknown as () => Promise<string>)
    mocks.mockUpdateMessage.mockImplementation((async (
      c: string,
      _mid: string,
      msg: { role: string; content: string },
    ) => {
      if (msg.role === 'assistant' && c === cid) writes.push(msg.content)
    }) as unknown as () => Promise<void>)
    return writes
  }

  /**
   * Drive onChunk with text deltas, advancing the clock between them.
   *
   * The route does `void result.consumeStream()`, so POST returns before the stream is
   * drained — the test has to await the stream promise itself, exactly as the runtime does.
   */
  async function stream(cid: string, deltas: Array<{ text: string; waitMs?: number }>) {
    let settled: Promise<void> | null = null
    mocks.mockStreamText.mockImplementationOnce(
      ({ onChunk }: { onChunk?: (e: { chunk: { type: string; text: string } }) => unknown }) => {
        settled = (async () => {
          for (const d of deltas) {
            if (d.waitMs) await new Promise((r) => setTimeout(r, d.waitMs))
            await onChunk?.({ chunk: { type: 'text-delta', text: d.text } })
          }
        })()
        return {
          consumeStream: vi.fn(() => settled),
          toUIMessageStreamResponse: vi.fn(() => new Response('s')),
        }
      },
    )
    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid }))
    await settled
    await flush()
  }

  it('writes the reply BEFORE generation finishes — the whole point', async () => {
    const writes = capture('c-070a')
    // Enough text and enough elapsed time to cross both thresholds.
    await stream('c-070a', [
      { text: 'x'.repeat(700), waitMs: 2100 },
      { text: 'y'.repeat(700), waitMs: 2100 },
    ])
    // No onFinish, no onStepFinish — nothing but streaming. Before quick-070 this turn
    // persisted NOTHING.
    expect(writes.length).toBeGreaterThan(0)
    expect(writes.at(-1)!.length).toBeGreaterThanOrEqual(700)
  })

  it('is throttled — a long reply costs a handful of writes, not one per token', async () => {
    const writes = capture('c-070b')
    // 100 small deltas with no waiting: the char threshold is crossed but not the time one.
    await stream('c-070b', Array.from({ length: 100 }, () => ({ text: 'abcdefghij' })))
    expect(writes.length).toBeLessThanOrEqual(2)
  })

  it('ignores non-text chunks', async () => {
    const writes = capture('c-070c')
    let settled: Promise<void> | null = null
    mocks.mockStreamText.mockImplementationOnce(
      ({ onChunk }: { onChunk?: (e: { chunk: { type: string } }) => unknown }) => {
        settled = (async () => {
          await onChunk?.({ chunk: { type: 'tool-call' } })
          await onChunk?.({ chunk: { type: 'tool-result' } })
        })()
        return {
          consumeStream: vi.fn(() => settled),
          toUIMessageStreamResponse: vi.fn(() => new Response('s')),
        }
      },
    )
    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid: 'c-070c' }))
    await settled
    await flush()
    expect(writes).toEqual([])
  })

  it('does not double-count a step’s text once onStepFinish has banked it', async () => {
    const writes = capture('c-070d')
    let settled: Promise<void> | null = null
    mocks.mockStreamText.mockImplementationOnce(
      ({ onChunk, onStepFinish }: {
        onChunk?: (e: { chunk: { type: string; text: string } }) => unknown
        onStepFinish?: (s: unknown) => unknown
      }) => {
        settled = (async () => {
          await new Promise((r) => setTimeout(r, 2100))
          await onChunk?.({ chunk: { type: 'text-delta', text: 'A'.repeat(700) } })
          // The step ends: its text moves into turnText and the live buffer resets.
          await onStepFinish?.({ text: 'A'.repeat(700), toolResults: [] })
          await new Promise((r) => setTimeout(r, 2100))
          await onChunk?.({ chunk: { type: 'text-delta', text: 'B'.repeat(700) } })
        })()
        return {
          consumeStream: vi.fn(() => settled),
          toUIMessageStreamResponse: vi.fn(() => new Response('s')),
        }
      },
    )
    await POST(buildRequest({ messages: [{ role: 'user', content: 'q' }], cid: 'c-070d' }))
    await settled
    await flush()
    const last = writes.at(-1)!
    // 700 A + separator + 700 B — the A block must appear once, not twice.
    expect(last.split('A'.repeat(700)).length - 1).toBe(1)
    expect(last).toContain('B'.repeat(700))
  })
})

// ─── quick-kayinleong-106: Finder reads the property budget; everything else stays masked ───

describe('quick-106: Finder budget carve-out (real pseudonymize)', () => {
  /** Wire the mocked gate to the REAL pseudonymize, then POST one turn. */
  async function sentToModel(content: string, extra: object = {}) {
    const actual = await vi.importActual<typeof import('@/src/audit/pdpa')>('@/src/audit/pdpa')
    mocks.mockPseudonymize.mockImplementation(actual.pseudonymize)
    await POST(buildRequest({ messages: [{ role: 'user', content }], cid: 'c-106', ...extra }))
    const args = mocks.mockStreamText.mock.calls.at(-1)?.[0] as {
      messages: Array<{ content: string }>
    }
    return args.messages.map((m) => m.content).join('\n')
  }

  it('Finder turn sends RM1.5mil-RM2.5mil to streamText unmasked', async () => {
    const sent = await sentToModel('Damansara Heights RM1.5mil-RM2.5mil')
    expect(sent).toContain('RM1.5mil-RM2.5mil')
    expect(sent).not.toContain('<FIN_HASH:')
  })

  it('Finder turn with RM1.5MIL TO RM2.5MIL passes unmasked', async () => {
    const sent = await sentToModel('RM1.5MIL TO RM2.5MIL')
    expect(sent).toBe('RM1.5MIL TO RM2.5MIL')
  })

  it('Finder income line is still masked', async () => {
    const sent = await sentToModel('I earn RM6000 a month, budget RM800k')
    expect(sent).toContain('<FIN_HASH:')
    expect(sent).not.toContain('RM6000')
    expect(sent).toContain('budget RM800k')
  })

  it('Finder still masks phone/IC/email', async () => {
    const sent = await sentToModel('RM1.5mil, 880101-14-5678, a@b.example.com, +60123456789')
    expect(sent).toContain('RM1.5mil')
    expect(sent).toMatch(/<IC_HASH:/)
    expect(sent).toMatch(/<EMAIL_HASH:/)
    expect(sent).toMatch(/<PHONE_HASH:/)
  })

  it('a REPLY turn keeps the strict mask: every RM figure is tokenized (no Finder carve-out)', async () => {
    // quick-kayinleong-116: the strict path is back for Reply. A pasted client message can carry
    // the client's own money figures, so nothing is read through.
    mocks.mockRouteAsync.mockResolvedValue({ pillar: 'reply', reason: 'heuristic-reply:x' })
    const sent = await sentToModel('Aisyah said her budget is RM1.5mil, draft a reply')
    expect(sent).not.toContain('RM1.5mil')
    expect(sent).toContain('<FIN_HASH:')
  })

  it('the Finder re-pass is also gated: assertRedacted runs for it before streamText', async () => {
    await POST(buildRequest({ messages: [{ role: 'user', content: 'RM1.5mil' }], cid: 'c-106b' }))
    expect(mocks.mockAssertRedacted).toHaveBeenCalledTimes(2)
  })

  it('the router heuristic still sees the budget as typed (the strict mask would hide it)', async () => {
    await sentToModel('3 bedroom under RM1.2mil')
    const [turns] = mocks.mockRouteAsync.mock.calls.at(-1) as [Array<{ content: string }>]
    expect(turns[0].content).toBe('3 bedroom under RM1.2mil')
  })
})
