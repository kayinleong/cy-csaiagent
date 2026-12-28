/**
 * load-conversation-messages.test.ts — a remembered thread that no longer exists starts a
 * fresh thread cleanly (quick-kayinleong-116).
 *
 * chat-shell keeps the current conversation id in localStorage. When conversations are wiped
 * (a data cleanup), the next visit still holds the old id. The messages read for a missing
 * conversation is rejected by the rules (they key on the PARENT doc's ownerUid), so the loader
 * must treat that as "nothing to restore": return [] quietly, and the shell must then stay on
 * its fresh thread, with no toast, no retry and no error log.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { readFileSync } from 'node:fs'

const mocks = vi.hoisted(() => ({
  getDocs: vi.fn(),
}))

vi.mock('@/src/firebase/client', () => ({ getClientDb: vi.fn(async () => ({})) }))
vi.mock('firebase/firestore', () => ({
  collection: vi.fn(() => ({})),
  query: vi.fn(() => ({})),
  limit: vi.fn(() => ({})),
  getDocs: mocks.getDocs,
}))

import { loadConversationMessages, isMissingConversationError } from './load-conversation-messages'

describe('isMissingConversationError', () => {
  it('is true for permission-denied and not-found, false for anything else', () => {
    expect(isMissingConversationError({ code: 'permission-denied' })).toBe(true)
    expect(isMissingConversationError({ code: 'not-found' })).toBe(true)
    expect(isMissingConversationError({ code: 'unavailable' })).toBe(false)
    expect(isMissingConversationError(new Error('boom'))).toBe(false)
    expect(isMissingConversationError(null)).toBe(false)
    expect(isMissingConversationError(undefined)).toBe(false)
  })
})

describe('loadConversationMessages for a thread that does not exist', () => {
  let errorSpy: ReturnType<typeof vi.spyOn>
  beforeEach(() => {
    mocks.getDocs.mockReset()
    errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => errorSpy.mockRestore())

  it('returns [] and logs nothing for a permission-denied read (the deleted-conversation case)', async () => {
    mocks.getDocs.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'permission-denied' }))
    await expect(loadConversationMessages('chat-gone')).resolves.toEqual([])
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('returns [] and logs nothing for not-found', async () => {
    mocks.getDocs.mockRejectedValueOnce(Object.assign(new Error('nf'), { code: 'not-found' }))
    await expect(loadConversationMessages('chat-gone')).resolves.toEqual([])
    expect(errorSpy).not.toHaveBeenCalled()
  })

  it('still logs a genuine failure (offline, unavailable) and returns []', async () => {
    mocks.getDocs.mockRejectedValueOnce(Object.assign(new Error('down'), { code: 'unavailable' }))
    await expect(loadConversationMessages('chat-live')).resolves.toEqual([])
    expect(errorSpy).toHaveBeenCalledTimes(1)
  })

  it('returns [] for an empty snapshot (an existing but empty thread)', async () => {
    mocks.getDocs.mockResolvedValueOnce({ docs: [] })
    await expect(loadConversationMessages('chat-empty')).resolves.toEqual([])
  })

  it('reads once: there is no retry loop', async () => {
    mocks.getDocs.mockRejectedValue(Object.assign(new Error('denied'), { code: 'permission-denied' }))
    await loadConversationMessages('chat-gone')
    expect(mocks.getDocs).toHaveBeenCalledTimes(1)
  })
})

describe('chat-shell restore: an empty restore keeps the fresh thread', () => {
  const SHELL = readFileSync(new URL('./chat-shell.tsx', import.meta.url), 'utf8')

  it('returns before it adopts the stored id when there is nothing to restore', () => {
    const restore = SHELL.slice(SHELL.indexOf('const history = await loadConversationMessages(storedCid'))
    const guard = restore.indexOf('if (history.length === 0) return')
    const adopt = restore.indexOf('setActiveCid(storedCid)')
    expect(guard).toBeGreaterThan(-1)
    expect(adopt).toBeGreaterThan(guard)
  })

  it('shows no toast on the restore path and restores once (no retry)', () => {
    const effect = SHELL.slice(SHELL.indexOf('const restoredRef'), SHELL.indexOf('Real streaming state'))
    expect(effect).not.toMatch(/toast[.(]/)
    expect(effect).toContain('if (restoredRef.current || !storedCid) return')
    expect(effect).toContain('restoredRef.current = true')
  })

  it('the persist effect has already replaced the stale id with the fresh one', () => {
    expect(SHELL).toContain('window.localStorage.setItem(ACTIVE_CID_KEY, activeCid)')
  })
})
