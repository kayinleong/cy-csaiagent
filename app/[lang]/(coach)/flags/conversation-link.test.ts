import { describe, it, expect } from 'vitest'
import { flagConversationHref } from './conversation-link'

describe('flagConversationHref', () => {
  it('admins get the deep link to the audited viewer', () => {
    expect(flagConversationHref('en', 'abc123', true)).toBe('/en/conversations?cid=abc123')
  })

  it('url-encodes the conversation id', () => {
    expect(flagConversationHref('en', 'a b/c', true)).toBe('/en/conversations?cid=a%20b%2Fc')
  })

  it('coaches get no link (plain text) so they never click into a redirect', () => {
    expect(flagConversationHref('en', 'abc123', false)).toBeNull()
  })
})
