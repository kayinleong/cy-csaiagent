/**
 * src/router/classifier.ts — LLM intent classifier (ACTIVATED in Phase 3).
 *
 * Classifies a conversation's intent into a pillar using structured output
 * (generateObject via AI SDK v5). Model is resolved from Firebase Remote Config
 * via modelFor('router') — NEVER hard-coded.
 *
 * Phase 3 activation: removed the NotActivatedError stub; implemented real
 * generateObject call with RouteSchema.
 * Phase 4 (REPLY-10): widened the schema to include 'reply'.
 * quick-kayinleong-116: narrowed to finder | reply (Coach is no longer a routed pillar).
 *
 * Design reference: TSD §3.2 router row + D-01 (classifier activation) + D-06.
 * Research reference: 03-RESEARCH.md Pattern 1 + Pitfall 2.
 *
 * NEVER import from app/ or next — this is a core module (CLAUDE.md core/shell rule).
 */

import { generateObject } from 'ai'
import { z } from 'zod'
import { modelFor } from '@/src/llm/provider'
import type { MessageTurn } from './heuristic'

// ─── Route schema ─────────────────────────────────────────────────────────────

/**
 * Zod schema for the structured routing decision returned by the classifier.
 * Binary as of quick-kayinleong-116: the chat routes between Finder and Reply only.
 */
const RouteSchema = z.object({
  // Two pillars only (quick-kayinleong-116, D1): Coach is no longer a routed pillar, so the
  // model CANNOT return it. 'reply' was added Phase 4 (REPLY-10).
  pillar: z.enum(['finder', 'reply']),
  confidence: z.number().min(0).max(1),
  reason: z.string(),
})

// ─── System prompt ────────────────────────────────────────────────────────────

/**
 * System prompt for the router model. Describes pillar scope in clear terms
 * so the model can classify ambiguous conversation intents.
 *
 * Kept concise — this runs on every ambiguous turn (cost/latency matters).
 */
const ROUTER_SYSTEM_PROMPT = `You are an intent classification system for a real-estate agency chat assistant.

Classify the user's latest message into one of two pillars:

- "finder": anything about properties and D2 projects: matching a client to projects, budget/RM amounts, bedroom count, location preferences, investment vs own-stay, eligibility, collateral requests, inventory questions, and general questions about D2 (the assistant answers those from its project knowledge). This is the default.
- "reply": the agent pastes an INCOMING WhatsApp message from a lead/client and wants a drafted reply (cold-prospect qualifying / objection-handling / financing). Choose "reply" when the message contains a pasted or quoted client message (chat lines, timestamps, "Name: message") or asks to draft/answer a reply (e.g. "draft a reply to this", "the client said …, what should I reply?"). Messages may be in English, Bahasa Malaysia or Chinese.

Use the earlier turns for context: if the agent is refining a reply draft ("make it shorter", "more casual", "add the price"), that is "reply".

Return:
- pillar: "finder" or "reply"
- confidence: 0.0 to 1.0 (how certain you are)
- reason: one short sentence explaining the classification

When in doubt, prefer "finder". Only return "reply" when the agent is clearly drafting a response to a client's message.`

// ─── Compact summary ──────────────────────────────────────────────────────────

/**
 * Build a compact text prompt from the last few message turns.
 * Keeps the classifier prompt short — we only need enough context to classify intent.
 * Messages are already PDPA-redacted upstream before reaching this function.
 */
function compactSummary(messages: MessageTurn[], maxTurns = 4): string {
  const relevant = messages.slice(-maxTurns)
  return relevant
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}: ${m.content}`)
    .join('\n')
}

// ─── classifyIntent ───────────────────────────────────────────────────────────

/**
 * Classify the intent of a conversation and return the appropriate pillar.
 *
 * Called only for ambiguous messages (after the heuristic fast-path and override chip).
 * Model resolved from Remote Config via modelFor('router') — key: model.router.default;
 * fallback: claude-haiku-4-5.
 *
 * @param messages  The conversation history (PDPA-redacted; most-recent last).
 * @returns         { pillar: 'finder'|'reply', confidence: number, reason: string }
 */
export async function classifyIntent(
  messages: MessageTurn[]
): Promise<{ pillar: 'finder' | 'reply'; confidence: number; reason: string }> {
  const model = await modelFor('router')  // Remote Config; NEVER hard-code the model ID

  const { object } = await generateObject({
    model,
    schema: RouteSchema,
    system: ROUTER_SYSTEM_PROMPT,
    prompt: compactSummary(messages),
  })

  return object
}
