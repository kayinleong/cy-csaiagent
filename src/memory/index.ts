/**
 * src/memory/index.ts — Shared memory layer public API.
 *
 * Two sub-modules (quick-kayinleong-116 removed leadContext.ts: there is no lead any more):
 *   - conversation.ts: appendMessage (subcollection) + loadRecent (paginated)
 *   - agentProfile.ts: updateJourneyStage + touchLastActive (journey-state seam)
 *
 * All writes go through typed refs from 01-03 (collections.ts).
 * Framework-free — no Next.js, no React, no app/ imports.
 *
 * Consumed by: chat route (01-11), stall-detect job (01-10).
 */

export { appendMessage, updateMessage, loadRecent, ensurePrimaryThread, ensureConversationOwned, truncateTitle, listConversations, searchConversations } from './conversation'
export type { MessageRecord, ConversationRecord } from './conversation'

export { updateJourneyStage, touchLastActive, getAgentProfile } from './agentProfile'
