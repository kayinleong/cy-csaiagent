'use client'

/**
 * app/[lang]/(coach)/_components/kb-doc-explorer.tsx
 *
 * CDASH-04 (UX): A browsable table of KB documents so a coach can SEE and PICK
 * the document to correct — instead of typing a Firestore document ID that
 * business users do not know. Picking a row opens the inline correction dialog
 * pre-bound to that document.
 *
 * Data: listKbDocsForCorrection() Server Action (gated senior-coach|admin,
 * read-only metadata only). The full /kb admin management page stays admin-only.
 */

import { useEffect, useState } from 'react'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import {
  listKbDocsForCorrection,
  type KbDocSummary,
} from '../dashboard/actions'
import { InlineCorrectionDialog, type CorrectionTarget } from './inline-correction-dialog'
import { Paginator, usePagination } from '../../_components/paginator'
import { kbStatusLabel, pillarLabel, type LabelTranslator } from './dashboard-labels'

export function KbDocExplorer() {
  const t = useTranslations('dashboard')
  const tl = t as unknown as LabelTranslator
  const [docs, setDocs] = useState<KbDocSummary[] | null>(null)
  const [error, setError] = useState(false)
  const [search, setSearch] = useState('')
  const [correcting, setCorrecting] = useState<CorrectionTarget | null>(null)

  async function load() {
    // First statement is the await — no synchronous setState inside the effect.
    const result = await listKbDocsForCorrection()
    if (result.ok && result.docs) {
      setDocs(result.docs)
      setError(false)
    } else {
      setError(true)
      toast.error(result.error ?? t('kbExplorerError'))
    }
  }

  useEffect(() => {
    let ignore = false
    listKbDocsForCorrection().then((result) => {
      if (ignore) return
      if (result.ok && result.docs) {
        setDocs(result.docs)
        setError(false)
      } else {
        setError(true)
      }
    })
    return () => {
      ignore = true
    }
  }, [])

  function handleClose() {
    setCorrecting(null)
    // Reload — a successful correction bumps the version / supersedes the old doc.
    void load()
  }

  const filtered = (docs ?? []).filter((d) =>
    d.title.toLowerCase().includes(search.trim().toLowerCase()),
  )

  const { page, setPage, pageItems, pageCount } = usePagination(filtered)

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">{t('kbExplorerDescription')}</p>

      <Input
        value={search}
        onChange={(e) => { setSearch(e.target.value); setPage(1) }}
        placeholder={t('kbExplorerSearch')}
        aria-label={t('kbExplorerSearch')}
        className="w-full max-w-sm"
      />

      {docs === null && !error && (
        <p className="text-sm text-muted-foreground">{t('kbExplorerLoading')}</p>
      )}

      {error && (
        <div className="flex items-center gap-3">
          <p className="text-sm text-destructive">{t('kbExplorerError')}</p>
          <Button size="sm" variant="outline" onClick={() => void load()}>
            {t('kbExplorerRetry')}
          </Button>
        </div>
      )}

      {docs !== null && !error && filtered.length === 0 && (
        <p className="text-sm text-muted-foreground">{t('kbExplorerEmpty')}</p>
      )}

      {docs !== null && !error && filtered.length > 0 && (
        <div className="rounded-md border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{t('kbExplorerColTitle')}</TableHead>
                <TableHead className="hidden lg:table-cell">{t('kbExplorerColLang')}</TableHead>
                <TableHead className="hidden lg:table-cell">{t('kbExplorerColPillar')}</TableHead>
                <TableHead className="hidden lg:table-cell">{t('kbExplorerColVersion')}</TableHead>
                <TableHead>{t('kbExplorerColStatus')}</TableHead>
                <TableHead className="text-right" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {pageItems.map((doc) => (
                <TableRow key={doc.id}>
                  <TableCell className="whitespace-normal font-medium [overflow-wrap:anywhere]">
                    {doc.title}
                  </TableCell>
                  <TableCell className="hidden text-xs uppercase text-muted-foreground lg:table-cell">
                    {doc.lang}
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">
                    <Badge variant="secondary">{pillarLabel(tl, doc.pillar)}</Badge>
                  </TableCell>
                  <TableCell className="hidden text-sm tabular-nums lg:table-cell">
                    v{doc.version}
                  </TableCell>
                  <TableCell>
                    <Badge variant={doc.status === 'published' ? 'default' : 'outline'}>
                      {kbStatusLabel(tl, doc.status)}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setCorrecting({ id: doc.id, title: doc.title })}
                    >
                      {t('kbExplorerCorrect')}
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <Paginator page={page} pageCount={pageCount} onPageChange={setPage} />
        </div>
      )}

      <InlineCorrectionDialog doc={correcting} onClose={handleClose} />
    </div>
  )
}
