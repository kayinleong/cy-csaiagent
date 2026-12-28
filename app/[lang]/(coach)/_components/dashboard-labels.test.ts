import { describe, expect, it } from 'vitest'
import {
  kbStatusLabel,
  pillarLabel,
  stallReasonBadge,
  stallReasonExplanation,
} from './dashboard-labels'

// Echo the key so the test shows exactly which catalog key a value maps to.
const t = (key: string) => `T(${key})`

describe('dashboard-labels (quick-kayinleong-115 U8)', () => {
  it('maps known KB statuses to dashboard.status.*', () => {
    expect(kbStatusLabel(t, 'published')).toBe('T(status.published)')
    expect(kbStatusLabel(t, 'unpublished')).toBe('T(status.unpublished)')
    expect(kbStatusLabel(t, 'superseded')).toBe('T(status.superseded)')
  })

  it('falls back to the raw status for an unknown value', () => {
    expect(kbStatusLabel(t, 'archived')).toBe('archived')
  })

  it('maps known pillars to dashboard.pillar.*', () => {
    expect(pillarLabel(t, 'coach')).toBe('T(pillar.coach)')
    expect(pillarLabel(t, 'finder')).toBe('T(pillar.finder)')
    expect(pillarLabel(t, 'reply')).toBe('T(pillar.reply)')
  })

  it('falls back to the raw pillar for an unknown value', () => {
    expect(pillarLabel(t, 'router')).toBe('router')
  })

  it('maps stall reasons to a short badge and a full explanation', () => {
    expect(stallReasonBadge(t, 'kb_miss')).toBe('T(reasonKbMissBadge)')
    expect(stallReasonBadge(t, 'stall')).toBe('T(stalledBadge)')
    expect(stallReasonExplanation(t, 'kb_miss')).toBe('T(reasonKbMiss)')
    expect(stallReasonExplanation(t, 'stall')).toBe('T(reasonStall)')
  })

  it('falls back to the raw reason for an unknown value', () => {
    expect(stallReasonBadge(t, 'other')).toBe('other')
    expect(stallReasonExplanation(t, 'other')).toBe('other')
  })
})
