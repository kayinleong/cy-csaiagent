/**
 * app/[lang]/(admin)/audit-log/labels.test.ts — readable action / target / time labels
 * for the audit-log viewer (quick-kayinleong-115, U7).
 */

import { describe, it, expect } from 'vitest'
import {
  ACTION_LABEL_KEYS,
  actionLabelKey,
  auditTimeIso,
  formatAuditTime,
  targetCollection,
  targetLabelKey,
} from './labels'
import en from '@/src/i18n/messages/en.json'
import ms from '@/src/i18n/messages/ms.json'
import zh from '@/src/i18n/messages/zh.json'

describe('actionLabelKey', () => {
  it('maps the raw key shown in the audit table to a label key', () => {
    expect(actionLabelKey('coach_drilldown')).toBe('coachDrilldown')
    expect(actionLabelKey('role-assign')).toBe('roleAssign')
  })

  it('returns null for an action it does not know, so the viewer shows the raw key', () => {
    expect(actionLabelKey('some-future-action')).toBeNull()
  })

  it('does not treat Object.prototype names as known actions', () => {
    expect(actionLabelKey('constructor')).toBeNull()
    expect(actionLabelKey('toString')).toBeNull()
  })
})

describe('targetLabelKey', () => {
  it('reads the collection from a target reference', () => {
    expect(targetCollection('agentProfiles/abc123')).toBe('agentProfiles')
    expect(targetCollection('agentProfiles')).toBe('agentProfiles')
    expect(targetLabelKey('agentProfiles')).toBe('agentProfiles')
    expect(targetLabelKey('conversationFlags/f1')).toBe('conversationFlags')
  })

  it('returns null for an unknown collection', () => {
    expect(targetLabelKey('somethingNew/x')).toBeNull()
    expect(targetLabelKey('constructor/x')).toBeNull()
  })
})

describe('formatAuditTime', () => {
  const ts = Date.parse('2026-12-28T04:04:47.969Z') // 12:04 in Asia/Kuala_Lumpur (UTC+8)

  it('shows a local date and time, not an ISO string', () => {
    const out = formatAuditTime(ts, 'en')
    expect(out).toContain('2026')
    expect(out).toContain('12:04')
    expect(out).not.toContain('T04:04')
    expect(out).not.toContain('Z')
  })

  it('uses the same fixed zone for every locale', () => {
    for (const locale of ['en', 'ms', 'zh']) {
      expect(formatAuditTime(ts, locale)).toContain('12:04')
    }
  })

  it('falls back to English formatting for an unknown locale', () => {
    expect(formatAuditTime(ts, 'xx')).toBe(formatAuditTime(ts, 'en'))
  })

  it('shows an em dash when there is no timestamp', () => {
    expect(formatAuditTime(null, 'en')).toBe('—')
  })
})

describe('auditTimeIso', () => {
  it('keeps the exact ISO value for the title attribute', () => {
    expect(auditTimeIso(Date.parse('2026-12-28T04:04:47.969Z'))).toBe('2026-12-28T04:04:47.969Z')
    expect(auditTimeIso(null)).toBeUndefined()
  })
})

describe('catalogue coverage', () => {
  it('has an en/ms/zh label for every mapped action and target', () => {
    for (const messages of [en, ms, zh]) {
      const audit = messages.adminAuditLog as unknown as {
        actionLabels: Record<string, string>
        targetLabels: Record<string, string>
      }
      for (const key of Object.values(ACTION_LABEL_KEYS)) {
        expect(audit.actionLabels[key], `actionLabels.${key}`).toBeTruthy()
      }
      for (const collection of ['conversations', 'users', 'rateBudgets', 'leads', 'cohorts', 'agentProfiles', 'appConfig', 'conversationFlags', 'kbDocs', 'erasureRequests', 'erasure']) {
        expect(targetLabelKey(collection), collection).not.toBeNull()
        expect(audit.targetLabels[targetLabelKey(collection)!], `targetLabels.${collection}`).toBeTruthy()
      }
    }
  })
})
