'use client'

/**
 * app/[lang]/(admin)/inventory/project-list.tsx
 *
 * Inventory project list: status badges, hide/unhide, name search, filters, sortable columns,
 * and a right-side slide-out panel for edit + collateral (ADMIN-04, FIND-04).
 *
 * Search, filters and sort all run over the WHOLE list BEFORE it is paginated (list-view.ts),
 * and any change to them returns to page 1. Opening or closing the panel never touches them, and
 * saving or hiding refreshes the server data in place (router.refresh) instead of reloading the
 * page, so the admin keeps their place.
 *
 * Mirrors app/[lang]/(admin)/kb/kb-doc-list.tsx — table + Badge + action buttons.
 *
 * References:
 *   - 03-08-PLAN.md Task 2
 *   - quick-kayinleong-116 (slide-out panel, sort + filters)
 *   - app/[lang]/(admin)/kb/kb-doc-list.tsx (table/badge pattern)
 *   - src/inventory/list.ts (ProjectWithId)
 */

import { useMemo, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { useTranslations } from 'next-intl'
import { toast } from 'sonner'
import { ArrowDownIcon, ArrowUpIcon, ChevronsUpDownIcon } from 'lucide-react'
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
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { ProjectPanel, type PanelTab } from './project-panel'
import { hideProjectAction, unhideProjectAction } from './actions'
import { Paginator, usePagination } from '../../_components/paginator'
import {
  BEDS_FILTERS,
  DEFAULT_VIEW,
  PRICE_FILTERS,
  STATUS_FILTERS,
  TENURE_FILTERS,
  applyListView,
  ariaSortFor,
  clearFilters,
  isFiltered,
  toggleSort,
  type BedsFilter,
  type ListView,
  type PriceFilter,
  type SortKey,
  type StatusFilter,
  type TenureFilter,
} from './list-view'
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

// ─── Sortable column header ───────────────────────────────────────────────────

interface SortHeadProps {
  view: ListView
  sortKey: SortKey
  onSort: (key: SortKey) => void
  className?: string
  children: React.ReactNode
}

/** A column header that is a button: click to sort, click again to flip. `aria-sort` on the th. */
function SortHead({ view, sortKey, onSort, className, children }: SortHeadProps) {
  const active = view.sortKey === sortKey
  const Icon = !active ? ChevronsUpDownIcon : view.sortDir === 'asc' ? ArrowUpIcon : ArrowDownIcon
  return (
    <TableHead aria-sort={ariaSortFor(view, sortKey)} className={className}>
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className="-mx-1 inline-flex items-center gap-1 rounded px-1 py-0.5 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        {children}
        <Icon className={active ? 'size-3.5' : 'size-3.5 opacity-40'} aria-hidden="true" />
      </button>
    </TableHead>
  )
}

// ─── Filter control ───────────────────────────────────────────────────────────

interface FilterFieldProps {
  label: string
  className?: string
  children: React.ReactNode
}

/** A visible label above a native select: the right control on a phone, and fine on a desktop. */
function FilterField({ label, className, children }: FilterFieldProps) {
  return (
    <label className={`flex min-w-0 flex-col gap-1 text-xs text-muted-foreground ${className ?? ''}`}>
      {label}
      {children}
    </label>
  )
}

// ─── Component ────────────────────────────────────────────────────────────────

interface ProjectListProps {
  projects: SerializableProjectWithId[]
  lang: string
}

export function ProjectList({ projects, lang }: ProjectListProps) {
  const t = useTranslations('inventory')
  const router = useRouter()
  const [panel, setPanel] = useState<{ id: string; tab: PanelTab } | null>(null)
  const [hidingId, setHidingId] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()
  const [view, setView] = useState<ListView>(DEFAULT_VIEW)

  // Search, filters and sort all run over the WHOLE list, then the matches are paginated.
  const visibleProjects = useMemo(() => applyListView(projects, view), [projects, view])
  const { page, setPage, pageItems, pageCount } = usePagination(visibleProjects)
  const filtered = isFiltered(view)
  const panelProject = panel ? (projects.find((p) => p.id === panel.id) ?? null) : null

  /** Any change to search, filters or sort returns to page 1. */
  function updateView(next: ListView) {
    setView(next)
    setPage(1)
  }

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
      // Re-fetch the list in place: the admin's search, filters, sort and page stay as they were.
      router.refresh()
    })
  }

  if (projects.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('noProjects')}</p>
  }

  const statusLabels: Record<StatusFilter, string> = {
    all: t('filterStatusAll'),
    active: t('statusActive'),
    sold_out: t('statusSoldOut'),
    hidden: t('statusHidden'),
  }
  const tenureLabels: Record<TenureFilter, string> = {
    all: t('filterTenureAll'),
    freehold: t('tenureFreehold'),
    leasehold: t('tenureLeasehold'),
    unknown: t('tenureUnknown'),
  }
  const bedsLabels: Record<BedsFilter, string> = {
    any: t('filterBedsAny'),
    '1': t('bedsCount', { count: 1 }),
    '2': t('bedsCount', { count: 2 }),
    '3': t('bedsCount', { count: 3 }),
    '4plus': t('bedsFourPlus'),
  }
  const priceLabels: Record<PriceFilter, string> = {
    any: t('filterPriceAny'),
    under500k: t('priceUnder500k'),
    '500k-1m': t('price500k1m'),
    '1m-2m': t('price1m2m'),
    over2m: t('priceOver2m'),
  }
  const sortLabels: Record<SortKey, string> = {
    name: t('colName'),
    price: t('colPrice'),
    beds: t('colBedrooms'),
    status: t('colStatus'),
  }

  return (
    <div className="space-y-4">
      {/* Search + filters. Two columns on a phone, one wrapping row from sm. */}
      <div className="grid grid-cols-2 gap-3 sm:flex sm:flex-wrap sm:items-end">
        <label className="col-span-2 flex min-w-0 flex-col gap-1 text-xs text-muted-foreground sm:w-64">
          {t('searchLabel')}
          <Input
            type="search"
            value={view.query}
            onChange={(e) => updateView({ ...view, query: e.target.value })}
            placeholder={t('searchPlaceholder')}
            className="w-full"
          />
        </label>

        <FilterField label={t('filterStatus')}>
          <NativeSelect
            className="w-full sm:w-auto sm:min-w-32"
            value={view.status}
            onChange={(e) => updateView({ ...view, status: e.target.value as StatusFilter })}
          >
            {STATUS_FILTERS.map((v) => (
              <NativeSelectOption key={v} value={v}>
                {statusLabels[v]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FilterField>

        <FilterField label={t('filterTenure')}>
          <NativeSelect
            className="w-full sm:w-auto sm:min-w-32"
            value={view.tenure}
            onChange={(e) => updateView({ ...view, tenure: e.target.value as TenureFilter })}
          >
            {TENURE_FILTERS.map((v) => (
              <NativeSelectOption key={v} value={v}>
                {tenureLabels[v]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FilterField>

        <FilterField label={t('filterBeds')}>
          <NativeSelect
            className="w-full sm:w-auto sm:min-w-32"
            value={view.beds}
            onChange={(e) => updateView({ ...view, beds: e.target.value as BedsFilter })}
          >
            {BEDS_FILTERS.map((v) => (
              <NativeSelectOption key={v} value={v}>
                {bedsLabels[v]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FilterField>

        <FilterField label={t('filterPrice')}>
          <NativeSelect
            className="w-full sm:w-auto sm:min-w-36"
            value={view.price}
            onChange={(e) => updateView({ ...view, price: e.target.value as PriceFilter })}
          >
            {PRICE_FILTERS.map((v) => (
              <NativeSelectOption key={v} value={v}>
                {priceLabels[v]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </FilterField>

        {/* The table hides some columns below lg, so a phone sorts from here instead. */}
        <div className="col-span-2 flex items-end gap-2 lg:hidden">
          <FilterField label={t('sortBy')} className="flex-1">
            <NativeSelect
              className="w-full"
              value={view.sortKey}
              onChange={(e) => updateView({ ...view, sortKey: e.target.value as SortKey })}
            >
              {(Object.keys(sortLabels) as SortKey[]).map((k) => (
                <NativeSelectOption key={k} value={k}>
                  {sortLabels[k]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </FilterField>
          <Button
            type="button"
            variant="outline"
            onClick={() => updateView({ ...view, sortDir: view.sortDir === 'asc' ? 'desc' : 'asc' })}
            aria-label={view.sortDir === 'asc' ? t('sortAscending') : t('sortDescending')}
            title={view.sortDir === 'asc' ? t('sortAscending') : t('sortDescending')}
          >
            {view.sortDir === 'asc' ? <ArrowUpIcon aria-hidden="true" /> : <ArrowDownIcon aria-hidden="true" />}
          </Button>
        </div>
      </div>

      {filtered && (
        <div className="flex flex-wrap items-center gap-3 text-sm" aria-live="polite">
          <span className="text-muted-foreground">
            {t('resultCount', { shown: visibleProjects.length, total: projects.length })}
          </span>
          <Button type="button" variant="ghost" size="sm" onClick={() => updateView(clearFilters(view))}>
            {t('clearFilters')}
          </Button>
        </div>
      )}

      {visibleProjects.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('noMatches')}</p>
      ) : (
        <Table className="text-xs md:text-sm">
          <TableHeader>
            <TableRow>
              <SortHead view={view} sortKey="name" onSort={(k) => updateView(toggleSort(view, k))}>
                {t('colName')}
              </SortHead>
              <SortHead view={view} sortKey="status" onSort={(k) => updateView(toggleSort(view, k))}>
                {t('colStatus')}
              </SortHead>
              <SortHead view={view} sortKey="price" onSort={(k) => updateView(toggleSort(view, k))}>
                {t('colPrice')}
              </SortHead>
              <TableHead className="hidden xl:table-cell">{t('colTenure')}</TableHead>
              <SortHead
                view={view}
                sortKey="beds"
                onSort={(k) => updateView(toggleSort(view, k))}
                className="hidden lg:table-cell"
              >
                {t('colBedrooms')}
              </SortHead>
              <TableHead className="hidden lg:table-cell">{t('colLocation')}</TableHead>
              <TableHead className="text-right">{t('colActions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {pageItems.map(({ id, data }) => (
              <TableRow key={id}>
                <TableCell className="max-w-[6rem] font-medium break-words whitespace-normal lg:max-w-[200px] lg:whitespace-nowrap">
                  {/* The name opens the same panel as Edit. */}
                  <button
                    type="button"
                    onClick={() => setPanel({ id, tab: 'details' })}
                    title={data.name}
                    className="block max-w-full text-left underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none lg:truncate"
                  >
                    {data.name}
                  </button>
                </TableCell>

                <TableCell>
                  <StatusBadge status={data.status} />
                </TableCell>

                {/* A price of 0 is "not set", not "RM 0" (same rule as unknown beds below). */}
                <TableCell className="whitespace-normal lg:whitespace-nowrap">
                  {data.priceValue > 0 ? `RM ${data.priceValue.toLocaleString()}` : '—'}
                </TableCell>
                <TableCell className="hidden xl:table-cell">{data.tenure || '—'}</TableCell>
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
                    {/* Edit affordance: opens the Details tab of the panel */}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setPanel({ id, tab: 'details' })}
                    >
                      {t('actionEdit')}
                    </Button>

                    {/* Collateral affordance: opens the Collateral tab of the panel */}
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setPanel({ id, tab: 'collateral' })}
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

      {/* Slide-out panel: Details (edit form) and Collateral (what is on file + add). */}
      <ProjectPanel
        project={panelProject}
        tab={panel?.tab ?? 'details'}
        onTabChange={(tab) => setPanel((prev) => (prev ? { ...prev, tab } : prev))}
        onClose={() => setPanel(null)}
        onSaved={() => {
          setPanel(null)
          router.refresh()
        }}
        lang={lang}
      />
    </div>
  )
}
