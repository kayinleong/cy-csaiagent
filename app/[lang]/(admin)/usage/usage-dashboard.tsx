'use client'

/**
 * app/[lang]/(admin)/usage/usage-dashboard.tsx — Admin usage+cost analytics island.
 *
 * MUST be a 'use client' component — recharts uses browser APIs and cannot render
 * in a Server Component (Pitfall 7 / HR-3).
 *
 * Fed plain serializable props from the RSC parent (page.tsx). The scope is
 * decided server-side (admin = org-wide, HR-4). This component ONLY displays;
 * it never re-queries Firestore or calls any action.
 *
 * RO-01 (Wave 3 / 06-04): a `read-only` analytics stakeholder also reaches this
 * surface. It sees the ORG usage/cost view (KPIs, volume trend, pillar spend) but
 * NOT the per-AGENT breakdown table — that surfaces agent UIDs (CONTEXT: read-only
 * sees org usage/cost only, no per-agent, no PII). The RSC already empties
 * perAgentRows for read-only; this component additionally hides the whole section
 * so no empty-state placeholder hints at per-agent data.
 *
 * Charts follow the VERBATIM metrics-panel.tsx recharts conventions (HR-3) — now
 * enforced centrally by ../../_components/charts/chart-canvas.tsx (height 220, margin
 * { top: 4, right: 8, left: -16, bottom: 4 }, tick fontSize 12, primary #6366f1 /
 * secondary #f59e0b, Bar radius [4, 4, 0, 0]).
 *
 * ⚡ PERF (quick-046): both charts render through ../../_components/charts/lazy-chart,
 * the single `next/dynamic` boundary for recharts (375 KB). This route was the second
 * heaviest in the app (1174 KB) purely because of the eager recharts chunk. Do NOT
 * import `recharts` here again.
 *
 * Empty state: centered muted p.py-8 with adminUsage.noRollups copy (HR-3, expected
 * on a fresh deploy before the lazy-cron usage-rollup window fires).
 *
 * References:
 *   - ADMIN-08 (usage analytics), QUAL-08 (cost view — single dashboard, HR-7)
 *   - 05-UI-SPEC.md Surface 4 (KPIs, states, window Select)
 *   - 05-PATTERNS.md section usage-dashboard.tsx
 *   - HR-1/HR-2/HR-3/HR-4/HR-7
 */

import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'
import type { Role } from '@/src/firebase/auth'
import {
  LazyBarChart,
  LazyLineChart,
  CHART_PRIMARY,
  CHART_SECONDARY,
} from '../../_components/charts/lazy-chart'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Alert, AlertDescription } from '@/components/ui/alert'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { Paginator, usePagination } from '../../_components/paginator'

// ─── Serializable prop types (from RSC page) ──────────────────────────────────

export interface VolumeTrendPoint {
  day: string
  count: number
}

export interface TokenByPillarPoint {
  pillar: string
  inputTokens: number
  outputTokens: number
  cachedTokens: number
}

export interface AgentRow {
  uid: string
  shortUid: string
  /** Resolved server-side from Firebase Auth; null → the table falls back to `shortUid`. */
  email: string | null
  inputTokens: number
  outputTokens: number
  reads: number
  writes: number
}

export interface UsageDashboardProps {
  windowDays: number
  activeAgents: number
  totalMsgCount: number
  totalInputTokens: number
  totalOutputTokens: number
  cacheHitRate: number
  avgResolutionTimeMs: number | null
  avgEscalationRate: number | null
  totalReads: number
  totalWrites: number
  volumeTrend: VolumeTrendPoint[]
  tokenByPillar: TokenByPillarPoint[]
  perAgentRows: AgentRow[]
  staleWatchdog: boolean
  latestRollupRelative: string | null
  /**
   * Org/cohort days-to-first-close aggregate (CLOSE-02 / D-22). Read-time only.
   * `avg`/`median` are null (→ em-dash) when no agent has a recorded close.
   * Admin-only surface section (read-only never reaches it — D-24).
   */
  daysToFirstClose: { avg: number | null; median: number | null; closedCount: number }
  lang: string
  /**
   * Verified role of the viewer (RO-01). Drives the read-only variant: a
   * `read-only` viewer sees org aggregates but NOT the per-agent breakdown.
   */
  role: Role
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function pct(ratio: number): string {
  return `${Math.round(ratio * 100)}%`
}

function fmtMs(ms: number | null): string {
  if (ms == null) return '—'
  const min = Math.round(ms / 60000)
  if (min < 1) return '<1 min'
  return `${min} min`
}

function kNum(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k`
  return String(n)
}

// ─── Component ───────────────────────────────────────────────────────────────

export function UsageDashboard({
  windowDays,
  activeAgents,
  totalMsgCount,
  totalInputTokens,
  totalOutputTokens,
  cacheHitRate,
  avgResolutionTimeMs,
  avgEscalationRate,
  totalReads,
  totalWrites,
  volumeTrend,
  tokenByPillar,
  perAgentRows,
  staleWatchdog,
  latestRollupRelative,
  daysToFirstClose,
  lang,
  role,
}: UsageDashboardProps) {
  const t = useTranslations('adminUsage')
  const router = useRouter()
  const { page, setPage, pageItems, pageCount } = usePagination(perAgentRows)

  const hasData = totalMsgCount > 0
  // RO-01: the per-agent breakdown surfaces agent UIDs — hidden from read-only.
  const showPerAgent = role !== 'read-only'
  // CLOSE-02 / D-24: the days-to-first-close org aggregate is an admin-only tile
  // (read-only never reaches this surface — the nav entry is admin-only).
  const showDaysToClose = role === 'admin'
  // Whole-day rounding for the avg/median display; em-dash when no close (D-22).
  const hasClose = daysToFirstClose.closedCount > 0

  // Window switch re-navigates so RSC re-fetches the correct window
  function handleWindowChange(value: string) {
    router.push(`/${lang}/usage?window=${value}`)
  }

  return (
    // grid-cols-[minmax(0,1fr)]: without it the single grid track grows to the widest child and the
    // whole page scrolls sideways on phones (quick-kayinleong-115, R3).
    <div className="grid grid-cols-[minmax(0,1fr)] gap-8">
      {/* ── Stale watchdog alert ─────────────────────────────────────────── */}
      {staleWatchdog && latestRollupRelative && (
        <Alert variant="default">
          <AlertDescription>
            {t('staleWatchdog', { relative: latestRollupRelative })}
          </AlertDescription>
        </Alert>
      )}

      {/* ── Window selector + subtitle ───────────────────────────────────── */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <p className="text-sm text-muted-foreground">
          {hasData ? `${activeAgents} agent(s), ${kNum(totalMsgCount)} messages` : ''}
        </p>
        <Select
          value={String(windowDays)}
          onValueChange={handleWindowChange}
        >
          <SelectTrigger className="w-full sm:w-40">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="7">{t('windowLast7')}</SelectItem>
            <SelectItem value="30">{t('windowLast30')}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {/* ── KPI stat tiles ───────────────────────────────────────────────── */}
      <div className="grid gap-6 grid-cols-1 sm:grid-cols-2 md:grid-cols-4">
        {/* Active agents */}
        <Card>
          <CardHeader>
            <p className="text-xs text-muted-foreground">{t('kpiActiveAgents')}</p>
            <span className="text-2xl font-bold">{hasData ? activeAgents : '—'}</span>
          </CardHeader>
        </Card>

        {/* Message volume */}
        <Card>
          <CardHeader>
            <p className="text-xs text-muted-foreground">{t('kpiMessageVolume')}</p>
            <span className="text-2xl font-bold">{hasData ? kNum(totalMsgCount) : '—'}</span>
          </CardHeader>
        </Card>

        {/* Resolution time */}
        <Card>
          <CardHeader>
            <p className="text-xs text-muted-foreground">{t('kpiResolutionTime')}</p>
            <span className="text-2xl font-bold">{fmtMs(avgResolutionTimeMs)}</span>
          </CardHeader>
        </Card>

        {/* Escalation rate */}
        <Card>
          <CardHeader>
            <p className="text-xs text-muted-foreground">{t('kpiEscalationRate')}</p>
            <span className="text-2xl font-bold">
              {avgEscalationRate != null ? pct(avgEscalationRate) : '—'}
            </span>
          </CardHeader>
        </Card>
      </div>

      {/* ── Days-to-first-close org aggregate (CLOSE-02 / D-22 — admin only) ── */}
      {showDaysToClose && (
        <section id="days-to-first-close" className="scroll-mt-8">
          <h2 className="mb-4 text-lg font-semibold">{t('daysToCloseTitle')}</h2>
          <div className="grid gap-6 grid-cols-1 sm:grid-cols-2 md:grid-cols-3">
            <Card>
              <CardHeader>
                <p className="text-xs text-muted-foreground">{t('daysToCloseAvg')}</p>
                <span className="text-2xl font-bold">
                  {hasClose && daysToFirstClose.avg != null
                    ? t('daysValue', { days: Math.round(daysToFirstClose.avg) })
                    : '—'}
                </span>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <p className="text-xs text-muted-foreground">{t('daysToCloseMedian')}</p>
                <span className="text-2xl font-bold">
                  {hasClose && daysToFirstClose.median != null
                    ? t('daysValue', { days: Math.round(daysToFirstClose.median) })
                    : '—'}
                </span>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <p className="text-xs text-muted-foreground">{t('daysToCloseCount')}</p>
                <span className="text-2xl font-bold">
                  {hasClose ? daysToFirstClose.closedCount : '—'}
                </span>
              </CardHeader>
            </Card>
          </div>
          {!hasClose && (
            <p className="mt-3 text-sm text-muted-foreground">{t('daysToCloseEmpty')}</p>
          )}
        </section>
      )}

      {/* ── Volume trend LineChart ───────────────────────────────────────── */}
      <section>
        <h2 className="mb-4 text-lg font-semibold">{t('volumeTrendTitle')}</h2>
        <Card className="min-w-0">
          <CardContent className="pt-4">
            {!hasData ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {t('noRollups')}
              </p>
            ) : (
              <LazyLineChart
                data={volumeTrend}
                xKey="day"
                series={[{ dataKey: 'count', color: CHART_PRIMARY }]}
              />
            )}
          </CardContent>
        </Card>
      </section>

      {/* ── Token spend by pillar BarChart ──────────────────────────────── */}
      <section>
        <h2 className="mb-4 text-lg font-semibold">{t('tokenSpendTitle')}</h2>
        <div className="grid gap-6 md:grid-cols-2">
          <Card className="min-w-0">
            <CardHeader>
              <h3 className="text-base font-semibold">{t('byPillarLabel')}</h3>
            </CardHeader>
            <CardContent>
              {!hasData ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  {t('noRollups')}
                </p>
              ) : (
                <LazyBarChart
                  data={tokenByPillar}
                  xKey="pillar"
                  series={[
                    { dataKey: 'inputTokens', color: CHART_PRIMARY },
                    { dataKey: 'outputTokens', color: CHART_SECONDARY },
                  ]}
                />
              )}
            </CardContent>
          </Card>

          {/* Cache hit + read/write KPI tiles */}
          <div className="grid gap-6 grid-cols-1 sm:grid-cols-2 content-start">
            <Card>
              <CardHeader>
                <p className="text-xs text-muted-foreground">{t('cacheHitLabel')}</p>
                <span className="text-2xl font-bold">{hasData ? pct(cacheHitRate) : '—'}</span>
              </CardHeader>
            </Card>
            <Card>
              <CardHeader>
                <p className="text-xs text-muted-foreground">{t('readWriteTitle')}</p>
                <span className="text-2xl font-bold">
                  {hasData ? `${kNum(totalReads)} / ${kNum(totalWrites)}` : '—'}
                </span>
              </CardHeader>
            </Card>
            <Card className="sm:col-span-2">
              <CardHeader>
                <p className="text-xs text-muted-foreground">{t('colTokensIn')} / {t('colTokensOut')}</p>
                <span className="text-2xl font-bold">
                  {hasData ? `${kNum(totalInputTokens)} / ${kNum(totalOutputTokens)}` : '—'}
                </span>
              </CardHeader>
            </Card>
          </div>
        </div>
      </section>

      {/* ── Per-agent breakdown Table (admin only — surfaces agent UIDs; RO-01) ── */}
      {showPerAgent && (
        <section>
          <h2 className="mb-4 text-lg font-semibold">{t('byAgentTitle')}</h2>
          <Card>
            <CardContent className="pt-4">
              {!hasData ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  {t('noRollups')}
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{t('colAgent')}</TableHead>
                        <TableHead className="text-right">{t('colTokensIn')}</TableHead>
                        <TableHead className="text-right">{t('colTokensOut')}</TableHead>
                        <TableHead className="hidden text-right lg:table-cell">{t('colReads')}</TableHead>
                        <TableHead className="hidden text-right lg:table-cell">{t('colWrites')}</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {pageItems.map((row) => (
                        <TableRow key={row.uid}>
                          {/* U6: the agent's email; the short uid only when none was found. */}
                          <TableCell
                            className={`whitespace-normal break-all lg:whitespace-nowrap lg:break-normal ${row.email ? 'text-sm' : 'font-mono text-xs'}`}
                          >
                            {row.email ?? row.shortUid}
                          </TableCell>
                          <TableCell className="text-right">{kNum(row.inputTokens)}</TableCell>
                          <TableCell className="text-right">{kNum(row.outputTokens)}</TableCell>
                          <TableCell className="hidden text-right lg:table-cell">{kNum(row.reads)}</TableCell>
                          <TableCell className="hidden text-right lg:table-cell">{kNum(row.writes)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                  <Paginator page={page} pageCount={pageCount} onPageChange={setPage} />
                </div>
              )}
            </CardContent>
          </Card>
        </section>
      )}
    </div>
  )
}
