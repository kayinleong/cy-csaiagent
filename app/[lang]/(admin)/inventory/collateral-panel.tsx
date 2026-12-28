'use client'

/**
 * app/[lang]/(admin)/inventory/collateral-panel.tsx
 *
 * The "Collateral" tab of a project's slide-out panel (quick-kayinleong-116).
 *
 * Shows what is ALREADY on file before offering to add more:
 *   1. the project's distinct collateral links, grouped by type, each opening in a new tab;
 *   2. the project's knowledge-base documents (superseded versions left out), each linking to
 *      the KB page;
 *   3. an "Add collateral" button that opens the existing attach form below the lists.
 *
 * The data is loaded when this tab mounts (the Tabs content is only rendered while active), so
 * the table page itself carries none of it. Loading goes through `loadProjectLibraryAction`,
 * which re-checks the admin role on the server. A failed load shows a plain error with a retry.
 */

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { useTranslations } from 'next-intl'
import { ExternalLinkIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import type { ProjectLibrary } from '@/src/inventory/project-library'
import { CollateralForm } from './collateral-form'
import { loadProjectLibraryAction } from './actions'
import { linkLabel } from './link-label'

type LoadState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; library: ProjectLibrary }

/** Links shown per type before "Show all": one project can hold hundreds of WhatsApp media links. */
const GROUP_PREVIEW = 8

interface CollateralPanelProps {
  projectId: string
  lang: string
}

export function CollateralPanel({ projectId, lang }: CollateralPanelProps) {
  const t = useTranslations('inventory')
  const tKb = useTranslations('kb')
  const [state, setState] = useState<LoadState>({ status: 'loading' })
  const [reloadKey, setReloadKey] = useState(0)
  const [adding, setAdding] = useState(false)
  const [expanded, setExpanded] = useState<Set<string>>(new Set())

  useEffect(() => {
    let cancelled = false
    loadProjectLibraryAction(projectId)
      .then((result) => {
        if (cancelled) return
        setState(result.ok ? { status: 'ready', library: result.library } : { status: 'error' })
      })
      .catch(() => {
        if (!cancelled) setState({ status: 'error' })
      })
    return () => {
      cancelled = true
    }
  }, [projectId, reloadKey])

  function retry() {
    setState({ status: 'loading' })
    setReloadKey((k) => k + 1)
  }

  /** A readable name for a collateral type; any other type shows as written, as plain words. */
  function typeLabel(type: string): string {
    if (type === 'poster') return t('collateralTypePoster')
    if (type === 'video') return t('collateralTypeVideo')
    if (type === 'fact_sheet') return t('collateralTypeFactSheet')
    const words = type.replace(/[_-]+/g, ' ').trim()
    return words.charAt(0).toUpperCase() + words.slice(1)
  }

  function toggleExpanded(type: string) {
    setExpanded((prev) => {
      const next = new Set(prev)
      if (next.has(type)) next.delete(type)
      else next.add(type)
      return next
    })
  }

  return (
    <div className="space-y-6">
      {state.status === 'loading' && (
        <div className="space-y-3" role="status" aria-label={t('libraryLoading')}>
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-8 w-full" />
          <Skeleton className="h-5 w-48" />
          <Skeleton className="h-8 w-full" />
        </div>
      )}

      {state.status === 'error' && (
        <div className="space-y-3 rounded-lg border border-destructive/30 p-4" role="alert">
          <p className="text-sm text-destructive">{t('libraryError')}</p>
          <Button type="button" variant="outline" size="sm" onClick={retry}>
            {t('libraryRetry')}
          </Button>
        </div>
      )}

      {state.status === 'ready' && (
        <>
          {/* (a) Collateral links already on file */}
          <section aria-labelledby="library-collateral-heading" className="space-y-3">
            <h3 id="library-collateral-heading" className="text-sm font-semibold">
              {t('libraryCollateralHeading', { count: state.library.collateralCount })}
            </h3>

            {state.library.collateralCount === 0 ? (
              <p className="text-sm text-muted-foreground">{t('collateralNoItems')}</p>
            ) : (
              state.library.collateral.map((group) => {
                const isOpen = expanded.has(group.type)
                const shownItems = isOpen ? group.items : group.items.slice(0, GROUP_PREVIEW)
                return (
                  <div key={group.type} className="space-y-1">
                    <h4 className="text-xs font-medium text-muted-foreground">
                      {typeLabel(group.type)} ({group.items.length})
                    </h4>
                    <ul className="divide-y rounded-lg border">
                      {shownItems.map((item) => (
                        <li key={item.id} className="flex min-w-0 items-center gap-2 px-3 py-2">
                          {item.lang && (
                            <Badge variant="outline" className="shrink-0 uppercase">
                              {item.lang}
                            </Badge>
                          )}
                          {item.url ? (
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              title={item.url}
                              className="flex min-w-0 items-center gap-1 text-sm underline underline-offset-2"
                            >
                              <span className="min-w-0 truncate">{linkLabel(item.url)}</span>
                              <ExternalLinkIcon className="size-3 shrink-0" aria-hidden="true" />
                            </a>
                          ) : (
                            <span
                              className="min-w-0 truncate text-sm text-muted-foreground"
                              title={item.storagePath ?? undefined}
                            >
                              {t('libraryNoLink')}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                    {group.items.length > GROUP_PREVIEW && (
                      <Button type="button" variant="ghost" size="sm" onClick={() => toggleExpanded(group.type)}>
                        {isOpen ? t('libraryShowFewer') : t('libraryShowAll', { count: group.items.length })}
                      </Button>
                    )}
                  </div>
                )
              })
            )}
          </section>

          {/* (b) Knowledge-base documents of this project */}
          <section aria-labelledby="library-docs-heading" className="space-y-3">
            <h3 id="library-docs-heading" className="text-sm font-semibold">
              {t('libraryDocsHeading', { count: state.library.kbDocs.length })}
            </h3>

            {state.library.kbDocs.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t('libraryNoDocs')}</p>
            ) : (
              <ul className="divide-y rounded-lg border">
                {state.library.kbDocs.map((doc) => (
                  <li key={doc.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2">
                    <Link
                      href={`/${lang}/kb/${doc.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="min-w-0 flex-1 basis-40 text-sm underline underline-offset-2 [overflow-wrap:anywhere]"
                    >
                      {doc.title}
                    </Link>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {doc.lang && (
                        <Badge variant="outline" className="uppercase">
                          {doc.lang}
                        </Badge>
                      )}
                      <Badge variant={doc.status === 'published' ? 'default' : 'secondary'}>
                        {doc.status === 'published' ? tKb('statusPublished') : tKb('statusDraft')}
                      </Badge>
                      <span className="text-xs text-muted-foreground">
                        {t('libraryVersion', { version: doc.version })}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {/* Add more: behind a button, so the lists above are what the admin sees first */}
      <section className="space-y-3 border-t pt-4">
        {adding ? (
          <CollateralForm
            projectId={projectId}
            embedded
            onDone={() => setAdding(false)}
            onAttached={() => setReloadKey((k) => k + 1)}
          />
        ) : (
          <Button type="button" variant="outline" onClick={() => setAdding(true)}>
            {t('collateralAddButton')}
          </Button>
        )}
      </section>
    </div>
  )
}
