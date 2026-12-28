/**
 * src/router/index.ts — Intent router public API.
 *
 * Phase 3: exports the full three-tier routing decision:
 *   routeAsync: override → heuristic → LLM classifier → low-confidence default
 *   route:      sync fast-path only (override → heuristic → 'coach' default)
 * quick-kayinleong-116: routeAsync (the chat's router) is restricted to finder | reply.
 *   The sync `route` keeps its three-pillar behaviour for its remaining callers.
 *
 * Consumers import from '@/src/router' — never from sub-modules directly.
 *
 * Phase 1: route() → always coach (heuristic-only, D-03).
 * Phase 3: routeAsync() adds the LLM classifier fallback for ambiguous conversations;
 *          sync route() preserved for callers that cannot await (T-03-18, Pitfall 7).
 *
 * Design: D-01 (classifier activation), D-02 (routeDecision observability),
 * 03-RESEARCH.md Pattern 1 + Pitfall 2/7.
 *
 * NEVER import from app/ or next — core module (CLAUDE.md core/shell rule).
 */

import { classifyIntent } from './classifier'
import { route as routeSync, heuristicChatPillar } from './heuristic'
import type { MessageTurn, RouteOptions, ChatPillar } from './heuristic'

// ─── Re-export sync fast-path + types ────────────────────────────────────────

export { routeSync as route }
export type { Pillar, ChatPillar, MessageTurn, RouteOptions, RouteDecision } from './heuristic'
export { classifyIntent } from './classifier'

/** The decision `routeAsync` returns: the chat only ever routes to finder or reply. */
export interface ChatRouteDecision {
  pillar: ChatPillar
  reason: string
}

// ─── Confidence threshold (A6 — tunable) ─────────────────────────────────────

/**
 * Minimum classifier confidence to use the classifier's pillar.
 * Below this threshold → default to 'finder' (the chat's default pillar).
 *
 * Exported so tests can assert boundary conditions; can be tuned via Remote Config
 * in a future iteration. Default of 0.5 balances precision vs mis-route risk (A6).
 */
export const ROUTER_CONFIDENCE_THRESHOLD = 0.5

// ─── routeAsync ──────────────────────────────────────────────────────────────

/**
 * Route one chat turn to Finder or Reply (quick-kayinleong-116, D1).
 *
 * Coach is no longer a routed pillar: the chat is one automatic Finder + Reply surface,
 * and "Talk to my coach" is a separate handoff flow. Every path below can only return
 * 'finder' or 'reply'.
 *
 * Decision order (D-01):
 *   1. Manual override (opts.override) → {pillar, reason:'manual-override'}, no classifier.
 *      'coach' maps to 'finder'. The chat UI offers no switch; this stays for evals / API use.
 *   2. heuristicChatPillar(messages) clear → heuristic decision, no classifier call.
 *      A pasted WhatsApp message or "draft a reply" phrase → reply; property vocabulary →
 *      finder; coach-like vocabulary → finder.
 *   3. classifyIntent → LLM classifier via generateObject (modelFor('router')), which can
 *      itself only answer finder or reply.
 *      a. confidence >= ROUTER_CONFIDENCE_THRESHOLD → the classifier's pillar,
 *         reason `classifier:${c.reason}`.
 *      b. confidence < threshold, or the classifier throws → 'finder' with a reason that says so.
 *
 * The returned reason string encodes the deciding tier for routeDecision (D-02):
 *   - 'manual-override'           → override
 *   - 'heuristic-reply:…'         → reply signal (phrase, WhatsApp paste, inbound block)
 *   - 'heuristic-finder:…'        → property vocabulary, or 'heuristic-finder:coach-like:…'
 *   - 'classifier:…'              → LLM classifier above threshold
 *   - 'low_confidence:…'          → classifier below threshold → finder
 *   - 'classifier_unavailable'    → classifier threw → finder
 *
 * PDPA: the heuristic is local regex, so it reads `messages` as typed. Only the classifier
 * calls a model, and it receives `opts.redactedMessages` (the GATE-3 pseudonymized turns)
 * when given. The route always passes it; the fallback to `messages` exists for callers
 * whose input is already redacted.
 *
 * @param messages  The conversation history (most-recent last).
 * @param opts      Optional routing options (override; redacted copy for the classifier).
 * @returns         ChatRouteDecision { pillar: 'finder' | 'reply', reason }
 */
export async function routeAsync(
  messages: MessageTurn[],
  opts?: RouteOptions & { redactedMessages?: MessageTurn[] }
): Promise<ChatRouteDecision> {
  // 1. Manual override — wins over all heuristics (T-03-19). Coach is not routable.
  if (opts?.override !== undefined) {
    return {
      pillar: opts.override === 'reply' ? 'reply' : 'finder',
      reason: 'manual-override',
    }
  }

  // 2. Content heuristic — clear keyword fast-path (no LLM call; T-03-17).
  const heuristic = heuristicChatPillar(messages)
  if (heuristic !== null) {
    return { pillar: heuristic.pillar, reason: heuristic.reason }
  }

  // 3. Ambiguous — call the LLM classifier.
  //
  // Wrapped, because a router is an OPTIMISATION over the heuristic and its failure must
  // not be fatal (quick-kayinleong-069). Reproduced end to end: when the Anthropic account
  // ran out of credit, classifyIntent threw an AI_APICallError, nothing caught it, and the
  // agent got HTTP 500 with an EMPTY body — no message, no explanation, and the turn dead
  // before the user message had even been written. A provider outage, a billing lapse, a
  // rate limit or a malformed model id should cost routing ACCURACY, not the whole turn.
  //
  // Falls back to 'finder', the chat's default pillar, with the reason recorded so the
  // failure is visible in routeDecision rather than silent.
  let classification: Awaited<ReturnType<typeof classifyIntent>>
  try {
    classification = await classifyIntent(opts?.redactedMessages ?? messages)
  } catch (err) {
    // Name only — never the provider's message, which can carry account details.
    console.error('[router] classifier unavailable; falling back to finder', {
      name: err instanceof Error ? err.name : typeof err,
    })
    return { pillar: 'finder', reason: 'classifier_unavailable' }
  }

  if (classification.confidence < ROUTER_CONFIDENCE_THRESHOLD) {
    // reason encodes 'low_confidence' so eval and the dashboard can observe it (D-02).
    return {
      pillar: 'finder',
      reason: `low_confidence:${classification.reason}`,
    }
  }

  // Above threshold → use the classifier's pillar. The schema only allows finder | reply,
  // but narrow defensively: anything else (a mocked or drifted model) is finder.
  return {
    pillar: classification.pillar === 'reply' ? 'reply' : 'finder',
    reason: `classifier:${classification.reason}`,
  }
}
