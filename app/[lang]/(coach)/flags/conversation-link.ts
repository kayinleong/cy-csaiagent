/**
 * app/[lang]/(coach)/flags/conversation-link.ts
 *
 * Where a flag row's conversation id may link (quick-kayinleong-114). The audited viewer
 * (`/conversations`) is admin-only: a senior coach who followed that link would only be
 * redirected Home. So only admins get a deep-link; everyone else gets null and the row
 * renders the id as plain text.
 */

export function flagConversationHref(
  lang: string,
  conversationId: string,
  isAdmin: boolean,
): string | null {
  if (!isAdmin) return null
  return `/${lang}/conversations?cid=${encodeURIComponent(conversationId)}`
}
