import { describe, it, expect } from 'vitest'
import { linkLabel } from './link-label'

describe('linkLabel', () => {
  it('uses the file name when the path ends in one', () => {
    expect(linkLabel('https://example.com/files/brochure.pdf')).toBe('brochure.pdf')
  })

  it('decodes a Firebase Storage download URL to the object file name', () => {
    expect(
      linkLabel('https://firebasestorage.googleapis.com/v0/b/app.appspot.com/o/collateral%2Fp1%2Fposter.pdf?alt=media&token=x'),
    ).toBe('poster.pdf')
  })

  it('falls back to the host, without www, when the path is not a file', () => {
    expect(linkLabel('https://www.example.com/share/abc123')).toBe('example.com')
    expect(linkLabel('https://drive.google.com/')).toBe('drive.google.com')
  })

  it('returns the input when it is not a URL', () => {
    expect(linkLabel('not a url')).toBe('not a url')
  })
})
