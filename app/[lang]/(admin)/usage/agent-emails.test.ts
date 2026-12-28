/**
 * app/[lang]/(admin)/usage/agent-emails.test.ts — uid → email resolution for the
 * per-agent usage breakdown (quick-kayinleong-115, U6).
 */

import { describe, it, expect, vi } from 'vitest'
import { GET_USERS_CHUNK, resolveEmailsByUid, shortUid, type GetUsersFn } from './agent-emails'

describe('shortUid', () => {
  it('truncates a long uid to its last 8 characters', () => {
    expect(shortUid('abcdefghijklmnopqrstuvwx')).toBe('…qrstuvwx')
  })

  it('keeps a short uid as is', () => {
    expect(shortUid('abc')).toBe('abc')
  })
})

describe('resolveEmailsByUid', () => {
  it('maps each resolvable uid to its email', async () => {
    const getUsers = vi.fn<GetUsersFn>(async (ids) => ({
      users: ids.filter((i) => i.uid !== 'gone').map((i) => ({ uid: i.uid, email: `${i.uid}@example.com` })),
    }))
    const map = await resolveEmailsByUid(['a', 'b', 'gone'], getUsers)
    expect(map.get('a')).toBe('a@example.com')
    expect(map.get('b')).toBe('b@example.com')
    expect(map.has('gone')).toBe(false)
  })

  it('skips users with no email so the row falls back to the short uid', async () => {
    const getUsers: GetUsersFn = async () => ({ users: [{ uid: 'a', email: null }, { uid: 'b' }] })
    const map = await resolveEmailsByUid(['a', 'b'], getUsers)
    expect(map.size).toBe(0)
  })

  it('chunks at 100 identifiers per call and de-duplicates uids', async () => {
    const getUsers = vi.fn<GetUsersFn>(async () => ({ users: [] }))
    const uids = Array.from({ length: 250 }, (_, i) => `u${i}`)
    await resolveEmailsByUid([...uids, ...uids], getUsers)
    expect(getUsers).toHaveBeenCalledTimes(3)
    expect(getUsers.mock.calls.map((c) => c[0].length)).toEqual([GET_USERS_CHUNK, GET_USERS_CHUNK, 50])
  })

  it('does not call Auth when there is nothing to resolve', async () => {
    const getUsers = vi.fn<GetUsersFn>(async () => ({ users: [] }))
    const map = await resolveEmailsByUid([], getUsers)
    expect(map.size).toBe(0)
    expect(getUsers).not.toHaveBeenCalled()
  })

  it('keeps what resolved before a failure and never throws', async () => {
    let call = 0
    const getUsers: GetUsersFn = async (ids) => {
      call += 1
      if (call === 2) throw new Error('auth down')
      return { users: ids.map((i) => ({ uid: i.uid, email: `${i.uid}@example.com` })) }
    }
    const uids = Array.from({ length: 150 }, (_, i) => `u${i}`)
    const map = await resolveEmailsByUid(uids, getUsers)
    expect(map.size).toBe(100)
    expect(map.get('u0')).toBe('u0@example.com')
    expect(map.has('u120')).toBe(false)
  })
})
