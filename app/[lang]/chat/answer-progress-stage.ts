/**
 * app/[lang]/chat/answer-progress-stage.ts — the pure stage model behind the answer
 * progress card (quick-kayinleong-118).
 *
 * While an answer is in flight the chat no longer shows the model's narration or the raw
 * envelope as it is typed. It shows a calm progress card whose label follows what the agent
 * is really doing, read from the stream:
 *
 *   start metadata (pillar)  ->  reading
 *   searchProjects / queryInventory / retrieveReplySop  ->  searching
 *   projectDetail / fetchCollateral                     ->  details   (Finder only)
 *   first text after a tool ran                         ->  writing
 *
 * Kept pure (no React) so the transitions are unit-tested and so chat-input.tsx stays a thin
 * driver. A stage only ever moves forward: the card must never flicker backwards when the
 * model calls a second search after the first detail lookup.
 */

export type ProgressStage = 'reading' | 'searching' | 'details' | 'writing'

export type ProgressPillar = 'coach' | 'finder' | 'reply'

/** What the message carries while it is pending. */
export interface AnswerProgressState {
  stage: ProgressStage
  /** From the `start` chunk metadata; undefined until the server has said which pillar. */
  pillar?: ProgressPillar
}

export type ProgressEvent =
  | { kind: 'tool'; toolName: string }
  | { kind: 'text' }

const STAGE_RANK: Record<ProgressStage, number> = {
  reading: 0,
  searching: 1,
  details: 2,
  writing: 3,
}

/**
 * Tool name -> the stage it starts. Names come from the two agents' `makeTools`
 * (src/agents/finder/index.ts, src/agents/reply/index.ts). Anything not listed — e.g.
 * fetchVoiceSamples, or a tool added later — is ignored rather than guessed at.
 */
const TOOL_STAGE: Record<string, ProgressStage> = {
  searchProjects: 'searching',
  queryInventory: 'searching',
  retrieveReplySop: 'searching',
  projectDetail: 'details',
  fetchCollateral: 'details',
}

/**
 * Advance the stage for one stream event. Never returns an earlier stage than `stage`.
 *
 * A text delta only means "writing" once a tool has run: the model usually narrates first
 * ("Let me search the inventory now.") and jumping to "Preparing your shortlist" at that
 * point would be wrong and could not be taken back.
 */
export function nextProgress(stage: ProgressStage, event: ProgressEvent): ProgressStage {
  let target: ProgressStage | undefined
  if (event.kind === 'tool') {
    target = TOOL_STAGE[event.toolName]
  } else if (stage !== 'reading') {
    target = 'writing'
  }
  if (!target) return stage
  return STAGE_RANK[target] > STAGE_RANK[stage] ? target : stage
}

/** The i18n key (under `chat.progress`) for a stage + pillar. */
export function progressLabelKey(
  pillar: ProgressPillar | undefined,
  stage: ProgressStage,
): string {
  if (pillar === 'reply') {
    // Reply has no "details" step; fold it into searching.
    const replyStage = stage === 'details' ? 'searching' : stage
    return `reply.${replyStage}`
  }
  // Pillar not known yet: the first label is the neutral one. Beyond reading, an unknown (or
  // legacy coach) pillar is treated as Finder, which is what a server that never reported a
  // pillar always ran (see chat-input.tsx).
  if (pillar === undefined && stage === 'reading') return 'starting'
  return `finder.${stage}`
}
