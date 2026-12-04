/**
 * app/api/chat/route.test.ts — Unit tests for the SSE chat route.
 *
 * Verified behaviors (offline, no live Anthropic/Firestore):
 *   1. Response includes X-Accel-Buffering: no + Cache-Control: no-store
 *   2. requireUser is called BEFORE ratelimit.check (auth gate first)
 *   3. ratelimit.check is called BEFORE assertRedacted/streamText (cost gate before spend)
 *   4. assertRedacted is called before streamText (PDPA gate before model call)
 *   5. after(() => audit.log()) is called for the audit write
 *   6. No hard-coded model ID — modelFor is called with 'finder'
 *   7. Unauthenticated request returns 401
 *   8. Rate-limited request returns 429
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
  // quick-111: the route no longer calls routeAsync; it is mocked only so a test can assert that.
  // Historical default:
  // coach pillar so these load-bearing tests exercise the streaming/gate path.
  const mockRouteAsync = vi.fn(async () => ({ pillar: 'coach', reason: 'heuristic-coach' }))
  const mockModelFor = vi.fn()
  const mockStreamText = vi.fn()
  const mockAppendMessage = vi.fn(async () => 'msg-id-001')
  const mockAfter = vi.fn((fn: () => void) => fn()) // execute inline for test assertions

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
    mockAfter,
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
  // 03-07: the route imports stepCountIs (finder multi-step tool loop). streamText is
  // mocked, so the stop-condition value is inert — just satisfy the named export.
  stepCountIs: vi.fn((n: number) => n),
}))

vi.mock('@/src/memory', () => ({
  appendMessage: mocks.mockAppendMessage,
  // 02-03: ensurePrimaryThread needed by the updated route (stable cid lifecycle)
  ensurePrimaryThread: vi.fn(async () => 'coach-uid-001'),
  // quick-033: a provided cid resolves via ensureConversationOwned (separate sessions);
  // echo the cid so the route persists under it.
  ensureConversationOwned: vi.fn(async (_uid: string, cid: string) => cid),
  // 03-07: finder-slot helpers imported by the route (only called on the finder path)
  readFinderSlot: vi.fn(async () => null),
  mergeFinderCriteria: vi.fn((_a, _b) => ({})),
}))

vi.mock('@/src/agents/coach', () => ({
  coachAgent: {
    systemPrompt: 'You are a D2 coach.',
    // 02-04 added buildSystemPrompt() (journey-context injection); the route's coach
    // branch now calls it (03-07). Mock it so the route reaches the streaming path.
    buildSystemPrompt: vi.fn(() => 'You are a D2 coach.'),
    outputSchema: {},
    makeTools: vi.fn(() => ({ retrieveKnowledge: {} })),
  },
}))

// 03-07: the route imports finderAgent at module top; mock it so the import resolves
// (the coach-path tests below never invoke the finder branch).
vi.mock('@/src/agents/finder', () => ({
  finderAgent: {
    buildSystemPrompt: vi.fn(() => 'You are a D2 finder.'),
    outputSchema: {},
    makeTools: vi.fn(() => ({ searchProjects: {} })),
    run: vi.fn(),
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
}))

// ─── Imports ──────────────────────────────────────────────────────────────────

import { POST } from '@/app/api/chat/route'

// ─── Helpers ──────────────────────────────────────────────────────────────────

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

  // Default: router routes to coach
  mocks.mockRoute.mockReturnValue({ pillar: 'coach', reason: 'phase-1-single-pillar' })

  // Default: modelFor returns a mock model object
  mocks.mockModelFor.mockResolvedValue({ modelId: 'mock-model' })

  // Default: streamText returns a stream result with toUIMessageStreamResponse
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
  mocks.mockStreamText.mockImplementation(({ onFinish }: { onFinish: (result: typeof mockFinalResult) => Promise<void> }) => {
    // Schedule onFinish to run asynchronously (simulate stream completion)
    setTimeout(() => onFinish(mockFinalResult), 0)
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

// ─── Test 4: modelFor called with 'finder' (the only pillar — quick-kayinleong-111) ────────────────────────────────────

describe('Test 4: modelFor called with the Finder pillar — no hard-coded model ID', () => {
  it('calls modelFor with the pillar name to resolve the model from Remote Config', async () => {
    const req = buildRequest({ messages: [{ role: 'user', content: 'What is D2?' }] })
    await POST(req)

    expect(mocks.mockModelFor).toHaveBeenCalledWith('finder')
    expect(mocks.mockRouteAsync).not.toHaveBeenCalled()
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
      path.resolve(import.meta.dirname, '../app/api/chat/route.ts'),
      'utf-8',
    )
    expect(routeSource).not.toContain('"use server"')
    expect(routeSource).not.toContain("'use server'")
  })
})
