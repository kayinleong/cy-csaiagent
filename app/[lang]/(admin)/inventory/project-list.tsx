'use client'

/**
 * app/[lang]/(admin)/inventory/project-list.tsx
 *
 * Inventory project list with status badges, hide/unhide toggle, edit affordance,
 * and inline collateral attach (ADMIN-04, FIND-04).
 *
 * Mirrors app/[lang]/(admin)/kb/kb-doc-list.tsx — table + Badge + action buttons.
 *
 * References:
 *   - 03-08-PLAN.md Task 2
 *   - app/[lang]/(admin)/kb/kb-doc-list.tsx (table/badge pattern)
 *   - app/[lang]/(admin)/kb/publish-toggle.tsx (soft-toggle pattern)
 *   - src/inventory/list.ts (ProjectWithId)
 */

import { useState, useTransition } from 'react'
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
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ProjectForm } from './project-form'
import { CollateralForm } from './collateral-form'
import { hideProjectAction, unhideProjectAction } from './actions'
import { Paginator, usePagination } from '../../_components/paginator'
import { filterBySearch } from '../../_lib/list-search'
import type { ClientProjectData } from './serialize-project'

// ─── Client-serializable project ────────────────────────────────────────────────

/**
 * The RSC→Client boundary only accepts plain objects. The server shell
 * (inventory/page.tsx) runs each doc through `serializeProjectData`, which converts every
 * Firestore Timestamp to a `Date` (keeping `vpDate` a `Date` so the `instanceof Date`
 * checks here and in ProjectForm work) and drops `embedding` — so neither is on the client
 * props (quick-kayinleong-114).
 */
export interface SerializableProjectWithId {
  id: string
  data: ClientProjectData
}

// ─── Status badge helper ──────────────────────────────────────────────────────

function StatusBadge({ status }: { status: 'active' | 'sold_out' | 'hidden' | undefined }) {
  const t = useTranslations('inventory')
  if (status === 'active') return <Badge variant="default">{t('statusActive')}</Badge>
  if (status === 'sold_out') return <Badge variant="secondary">{t('statusSoldOut')}</Badge>
  return <Badge variant="outline">{t('statusHidden')}</Badge>
}

// ─── Component ────────────────────────────────────────────────────────────────

interface ProjectListProps {
  projects: SerializableProjectWithId[]
  lang: string
}

export function ProjectList({ projects, lang: _lang }: ProjectListProps) {
  const t = useTranslations('inventory')
  const [editingId, setEditingId] = useState<string | null>(null)
  const [collateralProjectId, setCollateralProjectId] = useState<string | null>(null)
  const [hidingId, setHidingId] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const [query, setQuery] = useState('')
  // Name search (U3): filter the WHOLE list first, then paginate the matches.
  const matchedProjects = filterBySearch(projects, query, (p) => p.data.name)
  const { page, setPage, pageItems, pageCount } = usePagination(matchedProjects)

  function handleHideToggle(projectId: string, currentStatus: string) {
    setHidingId(projectId)
    startTransition(async () => {
      const isHidden = currentStatus === 'hidden'
      const result = isHidden
        ? await unhideProjectAction(projectId)
        : await hideProjectAction(projectId)

      setHidingId(null)
      if (!result.ok) {
        toast.error(isHidden ? t('unhideError') : t('hideError'))
        return
      }
      toast.success(isHidden ? t('unhidden') : t('hidden'))
      window.location.reload()
    })
  }

  if (projects.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('noProjects')}</p>
  }

  return (
    <div className="space-y-4">
      <Input
        type="search"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setPage(1)
        }}
        placeholder={t('searchPlaceholder')}
        aria-label={t('searchPlaceholder')}
        className="w-full sm:max-w-xs"
      />

      {matchedProjects.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('noMatches')}</p>
      ) : (
        <Table className="text-xs md:text-sm">
          <TableHeader>
            <TableRow>
              <TableHead>{t('colName')}</TableHead>
              <TableHead>{t('colStatus')}</TableHead>
              <TableHead>{t('colPrice')}</TableHead>
              <TableHead className="hidden xl:table-cell">{t('colTenure')}</TableHead>
              <TableHead className="hidden lg:table-cell">{t('colBedrooms')}</TableHead>
              <TableHead className="hidden lg:table-cell">{t('colLocation')}</TableHead>
              <TableHead className="text-right">{t('colActions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {pageItems.map(({ id, data }) => (
              <TableRow key={id}>
                <TableCell className="max-w-[6rem] font-medium break-words whitespace-normal lg:max-w-[200px] lg:truncate lg:whitespace-nowrap">
                  {data.name}
                </TableCell>

                <TableCell>
                  <StatusBadge status={data.status} />
                </TableCell>

                <TableCell className="whitespace-normal lg:whitespace-nowrap">
                  RM {data.priceValue.toLocaleString()}
                </TableCell>
                <TableCell className="hidden xl:table-cell">{data.tenure}</TableCell>
                {/* U5: a bedroom count of 0 (the placeholder a WhatsApp import writes) or a
                    missing one is "unknown", not "0 bedrooms". */}
                <TableCell className="hidden lg:table-cell">
                  {data.bedrooms > 0 ? data.bedrooms : '—'}
                </TableCell>

                <TableCell className="hidden max-w-[160px] truncate text-sm text-muted-foreground lg:table-cell">
                  {data.locationText}
                </TableCell>

                <TableCell className="text-right">
                  <div className="flex flex-col items-end gap-1 xl:flex-row xl:items-center xl:justify-end">
                    {/* Edit affordance */}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setEditingId((prev) => (prev === id ? null : id))
                      }
                    >
                      {t('actionEdit')}
                    </Button>

                    {/* Collateral affordance */}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setCollateralProjectId((prev) => (prev === id ? null : id))
                      }
                    >
                      {t('collateralSection')}
                    </Button>

                    {/* Hide / Unhide */}
                    <Button
                      variant="ghost"
                      size="sm"
                      className={
                        data.status !== 'hidden'
                          ? 'text-destructive hover:bg-destructive/10 hover:text-destructive'
                          : ''
                      }
                      disabled={isPending && hidingId === id}
                      onClick={() => handleHideToggle(id, data.status)}
                    >
                      {hidingId === id
                        ? t('hiding')
                        : data.status === 'hidden'
                          ? t('actionUnhide')
                          : t('actionHide')}
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}

      <Paginator page={page} pageCount={pageCount} onPageChange={setPage} />

      {/* Inline edit form */}
      {editingId && (
        <div className="mt-4">
          {projects
            .filter(({ id }) => id === editingId)
            .map(({ id, data }) => (
              <ProjectForm
                key={id}
                projectId={id}
                initialValues={{
                  name: data.name,
                  status: data.status,
                  priceValue: data.priceValue,
                  tenure: data.tenure,
                  bedrooms: data.bedrooms,
                  locationText: data.locationText,
                  description: data.description,
                  vpStatus: data.vpStatus,
                  vpDate: data.vpDate instanceof Date ? data.vpDate : null,
                  bumiQuota: data.bumiQuota,
                  foreignEligible: data.foreignEligible,
                }}
                onSuccess={() => {
                  setEditingId(null)
                  window.location.reload()
                }}
                onCancel={() => setEditingId(null)}
              />
            ))}
        </div>
      )}

      {/* Inline collateral form */}
      {collateralProjectId && (
        <div className="mt-4">
          <CollateralForm
            projectId={collateralProjectId}
            onDone={() => setCollateralProjectId(null)}
          />
        </div>
      )}
    </div>
  )
}
