/**
 * answer-progress-stage.test.ts — quick-kayinleong-118: the stage reducer and label keys.
 */

import { describe, expect, it } from 'vitest'
import { nextProgress, progressLabelKey, type ProgressStage } from './answer-progress-stage'

const tool = (toolName: string) => ({ kind: 'tool' as const, toolName })
const text = { kind: 'text' as const }

describe('nextProgress', () => {
  it('moves reading -> searching -> details -> writing as the real events arrive', () => {
    let s: ProgressStage = 'reading'
    s = nextProgress(s, tool('searchProjects'))
    expect(s).toBe('searching')
    s = nextProgress(s, tool('projectDetail'))
    expect(s).toBe('details')
    s = nextProgress(s, text)
    expect(s).toBe('writing')
  })

  it('treats the reply KB tool as searching', () => {
    expect(nextProgress('reading', tool('retrieveReplySop'))).toBe('searching')
  })

  it('never goes back', () => {
    expect(nextProgress('details', tool('searchProjects'))).toBe('details')
    expect(nextProgress('writing', tool('projectDetail'))).toBe('writing')
    expect(nextProgress('writing', tool('searchProjects'))).toBe('writing')
    expect(nextProgress('searching', tool('searchProjects'))).toBe('searching')
  })

  it('ignores tools it does not know', () => {
    expect(nextProgress('reading', tool('fetchVoiceSamples'))).toBe('reading')
    expect(nextProgress('searching', tool('somethingNew'))).toBe('searching')
  })

  it('does not call narration before any tool "writing"', () => {
    expect(nextProgress('reading', text)).toBe('reading')
  })

  it('goes to writing on text once a tool has run', () => {
    expect(nextProgress('searching', text)).toBe('writing')
  })
})

describe('progressLabelKey', () => {
  it('uses the neutral label before the pillar is known', () => {
    expect(progressLabelKey(undefined, 'reading')).toBe('starting')
  })

  it('picks the Finder set for finder', () => {
    expect(progressLabelKey('finder', 'reading')).toBe('finder.reading')
    expect(progressLabelKey('finder', 'searching')).toBe('finder.searching')
    expect(progressLabelKey('finder', 'details')).toBe('finder.details')
    expect(progressLabelKey('finder', 'writing')).toBe('finder.writing')
  })

  it('picks the Reply set for reply and folds details into searching', () => {
    expect(progressLabelKey('reply', 'reading')).toBe('reply.reading')
    expect(progressLabelKey('reply', 'searching')).toBe('reply.searching')
    expect(progressLabelKey('reply', 'details')).toBe('reply.searching')
    expect(progressLabelKey('reply', 'writing')).toBe('reply.writing')
  })

  it('falls back to Finder labels for a later stage with no pillar, and for coach', () => {
    expect(progressLabelKey(undefined, 'searching')).toBe('finder.searching')
    expect(progressLabelKey('coach', 'reading')).toBe('finder.reading')
  })
})
