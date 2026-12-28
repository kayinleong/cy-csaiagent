import { describe, it, expect } from 'vitest'
import { parseInitialCid, MAX_CID_LENGTH } from './initial-cid'

describe('parseInitialCid (flag deep-link ?cid=)', () => {
  it('accepts a normal Firestore-style id', () => {
    expect(parseInitialCid('aB3_x-9')).toBe('aB3_x-9')
    expect(parseInitialCid('a'.repeat(MAX_CID_LENGTH))).toBe('a'.repeat(MAX_CID_LENGTH))
  })

  it('ignores missing, empty, and array (repeated) values', () => {
    expect(parseInitialCid(undefined)).toBeNull()
    expect(parseInitialCid('')).toBeNull()
    expect(parseInitialCid(['a', 'b'])).toBeNull()
    expect(parseInitialCid(null)).toBeNull()
  })

  it('ignores values over 200 characters', () => {
    expect(parseInitialCid('a'.repeat(MAX_CID_LENGTH + 1))).toBeNull()
  })

  it('ignores values with characters outside [A-Za-z0-9_-]', () => {
    for (const bad of ['a/b', 'a b', 'a.b', '../x', 'a%2Fb', 'a?b', '<script>', 'conversations/x', 'a\n']) {
      expect(parseInitialCid(bad), bad).toBeNull()
    }
  })
})
