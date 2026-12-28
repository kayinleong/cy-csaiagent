'use client'

/**
 * app/[lang]/(admin)/kb/kb-doc-list.tsx
 *
 * Multi-doc KB list with status badges and publish toggles.
 *
 * Features:
 *   - Table of all KB docs showing title, lang, pillar, version, status badge.
 *   - Status badge: published (default/green) | unpublished (outline) | superseded (secondary).
 *   - Superseded docs hidden by default; toggle to show.
 *   - Each row links to /${lang}/kb/${id} (per-doc detail). `(admin)` is a Next.js
 *     route GROUP — it never appears in the URL, so the href must NOT include it
 *     (Pitfall 1 / T-06-16). The two sibling links in kb/[docId]/page.tsx:138,178
 *     are fixed in plan 06-07 which owns that file.
 *   - Publish/unpublish toggle via PublishToggle wired to Server Actions.
 *   - Delete action via deleteKbDocAction with a window.confirm guard.
 *
 * References:
 *   - T-02-24: admin gate on Server Action (assertAdmin in crud)
 *   - T-02-25: publish/unpublish flips chunk status via 02-02 backend
 *   - ADMIN-01/03: Derek sees all docs with status/version/lang/pillar
 *   - quick-kayinleong-115: title search (U1) filters the WHOLE list before it is paginated and
 *     combines with the pillar filter and the superseded toggle; status shows as a label (U4);
 *     Lang / Used by / Version drop below `md` so title, status and actions fit a phone (R4).
 *   - ADMIN-05 (04-09): pillar filter (All / Coach / Reply) over the fetched docs;
 *     Reply tab + zero Reply SOPs → kb.noReplySops empty state. Client-side filter
 *     on d.data.pillar — same useState pattern as the showSuperseded toggle. (D-10)
 */

import { useState, useTransition } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from '@/components/ui/table'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { PublishToggle } from './publish-toggle'
import {
  deleteKbDocAction,
  repillarKbDocsAction,
  copyKbDocsToPillarAction,
} from './actions'
import { Paginator, usePagination } from '../../_components/paginator'
import { filterBySearch } from '../../_lib/list-search'
import type { KbDocDoc } from '@/src/firebase/collections'

// ─── Client-serializable KB doc ─────────────────────────────────────────────────

/**
 * The RSC→Client boundary only accepts plain objects. A KB doc's `publishedAt` is
 * a Firestore `Timestamp` (a class instance) — passing it raw throws "Only plain
 * objects… can be passed to Client Components". The server shell (kb/page.tsx)
 * serializes it to epoch millis (or null) before handing the docs to this list.
 * `publishedAt` is the only non-serializable field on KbDocDoc; this component
 * never renders it, but it is kept on the type so the shape stays a faithful,
 * type-checked projection of KbDocDoc.
 */
export interface SerializedKbDocWithId {
  id: string
  data: Omit<KbDocDoc, 'publishedAt'> & { publishedAt: number | null }
}

// ─── Status badge helper ──────────────────────────────────────────────────────

type DocStatus = 'published' | 'unpublished' | 'superseded' | undefined

function StatusBadge({ status }: { status: DocStatus }) {
  const t = useTranslations('kb')
  if (status === 'published') {
    return <Badge variant="default">{t('statusPublished')}</Badge>
  }
  if (status === 'superseded') {
    return <Badge variant="secondary">{t('statusSuperseded')}</Badge>
  }
  // unpublished or undefined (legacy docs without status) — a draft, in an admin's words
  return <Badge variant="outline">{t('statusDraft')}</Badge>
}

// ─── Lang / pillar display helpers ────────────────────────────────────────────

const LANG_LABEL: Record<string, string> = { en: 'EN', ms: 'BM', zh: '中文' }
const PILLAR_LABEL: Record<string, string> = {
  coach: 'Coach',
  finder: 'Finder',
  reply: 'Reply',
}

// ─── Pillar filter ────────────────────────────────────────────────────────────

// ADMIN-05 (D-10) originally exposed All / Coach / Reply only, on the reasoning that
// Finder inventory was not managed through this editor. quick-kayinleong-064 adds Finder:
// 1068 of the 1069 documents in the corpus are Finder, so leaving it out meant the entire
// KB was reachable only under "All" — which reads as the documents being somewhere else.
type PillarFilter = 'all' | 'coach' | 'finder' | 'reply'

// ─── Component ────────────────────────────────────────────────────────────────

interface KbDocListProps {
  docs: SerializedKbDocWithId[]
  lang: string
}

export function KbDocList({ docs, lang }: KbDocListProps) {
  const t = useTranslations('kb')
  const [showSuperseded, setShowSuperseded] = useState(false)
  // Same useState filter shape as showSuperseded — client-side over the fetched docs.
  const [pillarFilter, setPillarFilter] = useState<PillarFilter>('all')
  const [query, setQuery] = useState('')
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  // Bulk re-pillar (quick-kayinleong-064). Selection is by id and survives paging, so
  // "select all" on several pages accumulates rather than resetting.
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<{ done: number; total: number; mode: 'move' | 'copy' } | null>(null)

  // Apply the pillar filter first (ADMIN-05), then the title search (U1), then the superseded
  // toggle — all BEFORE pagination, so a search matches every document and not just the page.
  const pillarFilteredDocs =
    pillarFilter === 'all'
      ? docs
      : docs.filter((d) => d.data.pillar === pillarFilter)

  const searchedDocs = filterBySearch(pillarFilteredDocs, query, (d) => d.data.title)

  const visibleDocs = showSuperseded
    ? searchedDocs
    : searchedDocs.filter((d) => d.data.status !== 'superseded')

  const supersededCount = searchedDocs.filter(
    (d) => d.data.status === 'superseded',
  ).length

  const { page, setPage, pageItems, pageCount } = usePagination(visibleDocs)

  const pageAllSelected = pageItems.length > 0 && pageItems.every((d) => selected.has(d.id))

  function togglePage(next: boolean | 'indeterminate') {
    setSelected((prev) => {
      const out = new Set(prev)
      for (const d of pageItems) {
        if (next === true) out.add(d.id)
        else out.delete(d.id)
      }
      return out
    })
  }

  function toggleOne(id: string) {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  /**
   * Apply a bulk pillar operation to the selection, in bounded slices.
   *
   * Both Server Actions move/copy a small number of documents per call and return the ids
   * they did not reach; this loops until that list is empty. Same client-driven shape as KB
   * ingestion, and for the same reason — the corpus is ~25k chunks and one request cannot
   * rewrite them.
   *
   * `copy` is the non-destructive option and exists because Coach needs material that
   * Finder still has to serve; moving a sales kit out of Finder to feed Coach breaks Finder.
   */
  function handleBulk(mode: 'move' | 'copy', pillar: 'coach' | 'finder' | 'reply') {
    const ids = [...selected]
    if (ids.length === 0) return
    const label = PILLAR_LABEL[pillar]
    const noun = `${ids.length} document${ids.length === 1 ? '' : 's'}`
    const question =
      mode === 'move'
        ? `Move ${noun} to ${label}?\n\nTheir chunks move too, so ${label} gains them and ` +
          'the current pillar loses them.'
        : `Copy ${noun} to ${label}?\n\nThe originals stay where they are. ` +
          'Chunks are duplicated, so this adds to storage.'
    if (!window.confirm(question)) return

    startTransition(async () => {
      let queue = ids
      let docs = 0
      let chunks = 0
      let skipped = 0
      setBusy({ done: 0, total: ids.length, mode })

      while (queue.length > 0) {
        const result =
          mode === 'move'
            ? await repillarKbDocsAction(queue, pillar)
            : await copyKbDocsToPillarAction(queue, pillar)

        if (!result.ok) {
          setBusy(null)
          toast.error(result.error ?? `Failed to ${mode} documents`)
          // Not a rollback: what already changed stays changed, which is honest and safe to
          // re-run — both operations are no-ops when repeated on the same document.
          if (docs > 0) window.location.reload()
          return
        }

        if ('docsMoved' in result) {
          docs += result.docsMoved
          chunks += result.chunksMoved
        } else {
          docs += result.docsCopied
          chunks += result.chunksCopied
          skipped += result.skipped
        }

        // Guard against a call that reports no progress, so a bad id cannot spin forever.
        if (result.remaining.length >= queue.length) break
        queue = result.remaining
        setBusy({ done: ids.length - queue.length, total: ids.length, mode })
      }

      setBusy(null)
      const verb = mode === 'move' ? 'Moved' : 'Copied'
      toast.success(
        `${verb} ${docs} document${docs === 1 ? '' : 's'} (${chunks} chunks) to ${label}` +
          (skipped > 0 ? ` — ${skipped} skipped (already there)` : ''),
      )
      window.location.reload()
    })
  }

  function handleDelete(docId: string, title: string) {
    if (!window.confirm(`Delete "${title}"? This will also remove all its chunks.`)) return

    setDeletingId(docId)
    startTransition(async () => {
      const result = await deleteKbDocAction(docId)
      setDeletingId(null)
      if (!result.ok) {
        toast.error(result.error ?? 'Failed to delete document')
        return
      }
      toast.success('Document deleted')
      // Reload the page to reflect the deletion (RSC will re-fetch listDocs)
      window.location.reload()
    })
  }

  if (docs.length === 0) {
    return <p className="text-sm text-muted-foreground">No knowledge base documents yet.</p>
  }

  // Pillar filter control (ADMIN-05) — always shown when there are docs so Derek
  // can narrow to Reply SOPs even when none exist yet (the empty state guides him).
  const pillarTabs = (
    <Tabs
      value={pillarFilter}
      onValueChange={(v) => { setPillarFilter(v as PillarFilter); setPage(1) }}
    >
      <TabsList>
        <TabsTrigger value="all">{t('pillarFilter.all')}</TabsTrigger>
        <TabsTrigger value="coach">{t('pillarFilter.coach')}</TabsTrigger>
        <TabsTrigger value="finder">Finder</TabsTrigger>
        <TabsTrigger value="reply">{t('pillarFilter.reply')}</TabsTrigger>
      </TabsList>
    </Tabs>
  )

  // Title search (U1) — sits with the pillar filter and wraps under it on a phone.
  const searchBox = (
    <Input
      type="search"
      value={query}
      onChange={(e) => { setQuery(e.target.value); setPage(1) }}
      placeholder={t('searchPlaceholder')}
      aria-label={t('searchPlaceholder')}
      className="w-full sm:max-w-xs"
    />
  )

  // Reply tab selected but no Reply SOPs → reuse the existing empty-state pattern.
  if (pillarFilter === 'reply' && pillarFilteredDocs.length === 0) {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          {pillarTabs}
          {searchBox}
        </div>
        <p className="text-sm text-muted-foreground">{t('noReplySops')}</p>
      </div>
    )
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        {pillarTabs}
        {searchBox}
      </div>

      {/* Superseded filter toggle */}
      {supersededCount > 0 && (
        <div className="flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => { setShowSuperseded((v) => !v); setPage(1) }}
            className="text-xs text-muted-foreground"
          >
            {showSuperseded
              ? `Hide ${supersededCount} superseded`
              : `Show ${supersededCount} superseded`}
          </Button>
        </div>
      )}

      {/* Bulk re-pillar bar (quick-kayinleong-064). Only rendered when something is
          selected, so the default view is unchanged. Coach retrieval filters on the CHUNK
          pillar, so this is what makes a document answerable by a different agent — not the
          label in the table. */}
      {selected.size > 0 && (
        <div className="space-y-2 rounded-lg border bg-muted/40 px-3 py-2.5">
          <div className="flex items-center gap-2">
            <span className="text-sm font-medium">
              {busy
                ? `${busy.mode === 'move' ? 'Moving' : 'Copying'} ${busy.done}/${busy.total}…`
                : `${selected.size} selected`}
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={isPending}
              className="ml-auto text-xs text-muted-foreground"
              onClick={() => setSelected(new Set())}
            >
              Clear
            </Button>
          </div>

          {/* Two labelled rows rather than one long one: MOVE takes the documents away from
              their current pillar and COPY does not, and a row of six identical buttons
              would not say which is which. */}
          {(['move', 'copy'] as const).map((mode) => (
            <div key={mode} className="flex flex-wrap items-center gap-2">
              <span className="w-14 shrink-0 text-xs text-muted-foreground">
                {mode === 'move' ? 'Move to' : 'Copy to'}
              </span>
              {(['coach', 'finder', 'reply'] as const).map((p) => (
                <Button
                  key={p}
                  variant="outline"
                  size="sm"
                  disabled={isPending}
                  onClick={() => handleBulk(mode, p)}
                >
                  {PILLAR_LABEL[p]}
                </Button>
              ))}
            </div>
          ))}
        </div>
      )}

      {query.trim() !== '' && visibleDocs.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('noMatches')}</p>
      ) : (
        <Table className="text-xs md:text-sm">
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">
                {/* Selects the CURRENT page only — the label says so, and selection
                    accumulates across pages rather than resetting. */}
                <Checkbox
                  aria-label="Select all on this page"
                  checked={pageAllSelected}
                  onCheckedChange={togglePage}
                />
              </TableHead>
              <TableHead>Title</TableHead>
              <TableHead className="hidden lg:table-cell">Lang</TableHead>
              <TableHead className="hidden lg:table-cell">{t('pillarSelectLabel')}</TableHead>
              <TableHead className="hidden lg:table-cell">Version</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Publish</TableHead>
              <TableHead className="text-right">Actions</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {pageItems.map(({ id, data }) => (
              <TableRow key={id} data-selected={selected.has(id) ? 'true' : undefined}>
                <TableCell className="w-10">
                  <Checkbox
                    aria-label={`Select ${data.title}`}
                    checked={selected.has(id)}
                    onCheckedChange={() => toggleOne(id)}
                  />
                </TableCell>

                {/* Title → link to detail page */}
                <TableCell className="max-w-[6rem] font-medium whitespace-normal [overflow-wrap:anywhere] lg:max-w-[240px] lg:truncate lg:whitespace-nowrap lg:[overflow-wrap:normal]">
                  <Link
                    href={`/${lang}/kb/${id}`}
                    className="underline-offset-2 hover:underline"
                  >
                    {data.title}
                  </Link>
                </TableCell>

                <TableCell className="hidden lg:table-cell">
                  {LANG_LABEL[data.lang] ?? data.lang}
                </TableCell>
                <TableCell className="hidden lg:table-cell">
                  {PILLAR_LABEL[data.pillar] ?? data.pillar}
                </TableCell>
                <TableCell className="hidden lg:table-cell">v{data.version ?? 1}</TableCell>

                {/* Status badge */}
                <TableCell>
                  <StatusBadge status={data.status} />
                </TableCell>

                {/* Publish toggle */}
                <TableCell>
                  <PublishToggle
                    docId={id}
                    initialStatus={data.status}
                  />
                </TableCell>

                {/* Delete */}
                <TableCell className="text-right">
                  <Button
                    variant="ghost"
                    size="sm"
                    className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                    disabled={isPending && deletingId === id}
                    onClick={() => handleDelete(id, data.title)}
                  >
                    {deletingId === id ? 'Deleting…' : 'Delete'}
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Paginator page={page} pageCount={pageCount} onPageChange={setPage} />
    </div>
  )
}
