/**
 * app/[lang]/_lib/list-search.ts
 *
 * Pure text-search helper for the admin lists (quick-kayinleong-115, U1/U3).
 *
 * Lists are paginated client-side (see _components/paginator.tsx), so a search must run over the
 * WHOLE list BEFORE it is paginated; otherwise it would only match the ten rows on screen.
 * Callers filter first, then hand the result to usePagination.
 *
 * Matching is case-insensitive, ignores surrounding whitespace, and requires every
 * space-separated word of the query to appear somewhere in the text (any order).
 */

/** Lower-cased words of a query; empty when the query is blank. */
export function searchTerms(query: string): string[] {
  return query.toLowerCase().split(/\s+/).filter(Boolean)
}

/** Items whose text contains every word of the query. A blank query returns `items` unchanged. */
export function filterBySearch<T>(items: T[], query: string, textOf: (item: T) => string): T[] {
  const terms = searchTerms(query)
  if (terms.length === 0) return items
  return items.filter((item) => {
    const text = textOf(item).toLowerCase()
    return terms.every((term) => text.includes(term))
  })
}
