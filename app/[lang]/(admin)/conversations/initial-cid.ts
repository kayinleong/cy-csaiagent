/**
 * app/[lang]/(admin)/conversations/initial-cid.ts
 *
 * Pure validation for the `?cid=` deep-link the flag queue sends admins to
 * (quick-kayinleong-114). The value comes from the URL, so it is untrusted: accept a single
 * string that is non-empty, at most 200 chars, and only `[A-Za-z0-9_-]`; otherwise ignore it
 * (return null) and the viewer opens as the plain search page.
 */

export const MAX_CID_LENGTH = 200
const CID_PATTERN = /^[A-Za-z0-9_-]+$/

/** Raw `searchParams.cid` (string | string[] | undefined) -> a safe conversation id or null. */
export function parseInitialCid(raw: unknown): string | null {
  if (typeof raw !== 'string') return null // undefined, or repeated ?cid=a&cid=b (array)
  if (raw.length === 0 || raw.length > MAX_CID_LENGTH) return null
  return CID_PATTERN.test(raw) ? raw : null
}
