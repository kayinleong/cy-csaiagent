/**
 * app/[lang]/(admin)/usage/agent-emails.ts — resolve agent emails for the per-agent
 * usage breakdown (quick-kayinleong-115, U6).
 *
 * The usage rollups carry only a uid. Email lives only in Firebase Auth, so the page
 * resolves it server-side, in chunks of 100 (the `adminAuth.getUsers` identifier cap) —
 * the same pattern quick-kayinleong-011/012 used for the conversations table and the
 * audit log. `getUsers` is injected so this stays a plain function that is unit-tested
 * without the Admin SDK.
 *
 * PII: emails are returned to the caller and never logged. A failed lookup returns what
 * was resolved so far (possibly nothing); the row then falls back to the short uid.
 */

/** Shape of the part of `adminAuth.getUsers` this helper relies on. */
export type GetUsersFn = (
  identifiers: Array<{ uid: string }>,
) => Promise<{ users: Array<{ uid: string; email?: string | null }> }>

/** `adminAuth.getUsers` accepts at most 100 identifiers per call. */
export const GET_USERS_CHUNK = 100

/** The truncated uid shown when no email can be found ("…ioGryhN2"). */
export function shortUid(uid: string): string {
  return uid.length > 8 ? `…${uid.slice(-8)}` : uid
}

/** uid → email for every uid Auth can resolve. Never throws; never logs. */
export async function resolveEmailsByUid(
  uids: string[],
  getUsers: GetUsersFn,
): Promise<Map<string, string>> {
  const emailByUid = new Map<string, string>()
  const unique = [...new Set(uids.filter(Boolean))]
  try {
    for (let i = 0; i < unique.length; i += GET_USERS_CHUNK) {
      const chunk = unique.slice(i, i + GET_USERS_CHUNK)
      const { users } = await getUsers(chunk.map((uid) => ({ uid })))
      for (const u of users) {
        if (u.email) emailByUid.set(u.uid, u.email)
      }
    }
  } catch {
    // Auth hiccup — keep whatever resolved; the remaining rows show the short uid.
  }
  return emailByUid
}
