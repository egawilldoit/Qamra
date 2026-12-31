import { useId, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronLeft } from 'lucide-react'
import { formatMadMinor } from '../../domain/money'
import { api } from '../lib/api'
import { formatDateRange, formatPlanDate } from '../lib/format'
import { useAppSearch, useSetSearch } from '../lib/search'
import { Button, Select, TextInput } from '../components/button'
import { PageHeader, Section } from '../components/section'

type Range = '7d' | '30d' | '90d' | 'ytd' | 'all'
const RANGES: { value: Range; label: string }[] = [
  { value: '7d', label: '7 days' },
  { value: '30d', label: '30 days' },
  { value: '90d', label: '90 days' },
  { value: 'ytd', label: 'This year' },
  { value: 'all', label: 'All time' },
]

type WorkDto = {
  range: Range
  zone: string
  today: string
  window: { startDate: string; endDate: string; dayCount: number }
  previousWindow: { startDate: string; endDate: string } | null
  totals: {
    totalSeconds: number
    previousSeconds: number | null
    deltaSeconds: number | null
    deltaPercent: number | null
    dailyAverageSeconds: number
    previousDailyAverageSeconds: number | null
    activeDays: number
    excludedOtherActorSeconds: number
  }
  dailyTargetMinutes: number | null
  bucket: 'day' | 'week'
  series: { key: string; label: string; seconds: number; targetSeconds: number | null; days: number }[]
  projects: { projectId: string; name: string; seconds: number; previousSeconds: number; sharePercent: number }[]
  drilldown: { projectId: string; projectName: string | null; tasks: { taskId: string; title: string; seconds: number; estimateMinutes: number | null }[] } | null
  rhythm: number[][]
  tasks: { completed: number; previousCompleted: number | null; blockedNow: number; currentCounts?: { inbox:number; today:number; blocked:number; done:number; doneToday:number } }
  estimates: { taskCount: number; estimateMinutes: number; actualMinutes: number; enoughData: boolean }
  staleProjects: { projectId: string; name: string; lastSessionDate: string | null; daysSince: number | null }[]
  staleAfterDays: number
}

type MoneyDto =
  | { hasPeriod: false; today: string; periods: [] }
  | {
      hasPeriod: true
      today: string
      period: { id: string; startDate: string; endDate: string; lifecycle: string }
      periods: { id: string; startDate: string; endDate: string; lifecycle: string }[]
      totals: {
        spendMinor: number
        incomeMinor: number
        savingsMinor: number
        netCashflowMinor: number
        savingsRatePercent: number | null
        savingsTargetMinor: number | null
        movementCount: number
        averageDailySpendMinor: number
      }
      daily: { days: { date: string; spendMinor: number; dailySpendMinor: number }[]; allowanceMinor: number | null; allowanceDate: string; allowanceAvailable: boolean }
      categories: { category: string; label: string; spendMinor: number; allocationMinor: number | null; capMinor: number | null }[]
      needVsWant: { needMinor: number; wantMinor: number; unsetMinor: number; needCount: number; wantCount: number; unsetCount: number }
      fixedBills: {
        totalMinor: number
        paid: { count: number; amountMinor: number }
        pending: { count: number; amountMinor: number }
        waived: { count: number; amountMinor: number }
        shareOfIncomePercent: number | null
        shareOfSpendPercent: number | null
      }
      comparison: null | { periodId: string; startDate: string; endDate: string; spendMinor: number; incomeMinor: number; savingsMinor: number; netCashflowMinor: number }
      comparisonAvailable: boolean
    }

function hours(seconds: number): string {
  const mins = Math.round(seconds / 60)
  const h = Math.floor(mins / 60)
  const m = mins % 60
  if (h === 0) return m + ' min'
  return h + ' h' + (m ? ' ' + m + ' min' : '')
}

const shortDate = (d: string) => d.slice(8, 10)
const mad = (minor: number) => formatMadMinor(minor)

function StateNote({ children, alert }: { children: React.ReactNode; alert?: boolean }) {
  return (
    <p role={alert ? 'alert' : 'status'} className={'rounded-panel border border-line bg-surface p-3 text-sm ' + (alert ? 'text-warn' : 'text-ink-soft')}>
      {children}
    </p>
  )
}

function Metric({ label, value, children }: { label: string; value: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="rounded-panel border border-line bg-surface p-3">
      <p className="text-xs text-ink-soft">{label}</p>
      <p className="mt-1 text-lg font-semibold tabular-nums">{value}</p>
      {children ? <div className="mt-1 space-y-0.5 text-xs text-ink-soft">{children}</div> : null}
    </div>
  )
}

function Panel({ title, children, action }: { title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <Section title={title}>
      {action}
      <div className="rounded-panel border border-line bg-surface p-3">{children}</div>
    </Section>
  )
}

/** Vertical bars with an optional reference line. The table beside it is the text equivalent. */
function BarChart({
  label,
  data,
  format,
  reference,
  referenceLabel,
  weekly = false,
}: {
  label: string
  weekly?: boolean
  data: { key: string; label: string; value: number; reference?: number | null }[]
  format: (v: number) => string
  reference?: number | null
  referenceLabel?: string
}) {
  const max = Math.max(1, ...data.map((d) => d.value), reference ?? 0, ...data.map((d) => d.reference ?? 0))
  const step = data.length > 16 ? Math.ceil(data.length / 6) : 1
  return (
    <figure className="m-0">
      <div role="img" aria-label={label} className="relative flex h-40 items-end gap-px border-b border-line">
        {reference != null && reference > 0 ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 border-t border-dashed border-warn"
            style={{ bottom: (reference / max) * 100 + '%' }}
          />
        ) : null}
        {data.map((d) => (
          <div key={d.key} className="relative flex h-full min-w-0 flex-1 items-end" title={d.key + ': ' + format(d.value)}>
            <div className="w-full rounded-t-[3px] bg-accent-fill" style={{ height: Math.max(d.value > 0 ? 2 : 0, (d.value / max) * 100) + '%' }} />
          </div>
        ))}
      </div>
      <div aria-hidden="true" className="mt-1 flex gap-px text-xs text-ink-soft tabular-nums">
        {data.map((d, i) => (
          <span key={d.key} className="min-w-0 flex-1 overflow-visible whitespace-nowrap text-center">
            {i % step === 0 ? d.label : ''}
          </span>
        ))}
      </div>
      {reference != null && reference > 0 && referenceLabel ? (
        <p className="mt-1 text-xs text-ink-soft">
          <span aria-hidden="true" className="mr-1 inline-block w-4 border-t border-dashed border-warn align-middle" />
          {referenceLabel}: {format(reference)}
        </p>
      ) : null}
      <details className="mt-2">
        <summary className="min-h-11 cursor-pointer text-xs font-medium text-ink-soft">Show as table</summary>
        <table className="w-full text-xs tabular-nums">
          <caption className="sr-only">{label}</caption>
          <thead>
            <tr className="text-left text-ink-soft">
              <th scope="col" className="py-1 font-medium">{weekly ? 'Week starting' : 'Date'}</th>
              <th scope="col" className="py-1 text-right font-medium">Value</th>
            </tr>
          </thead>
          <tbody>
            {data.map((d) => (
              <tr key={d.key} className="border-t border-line">
                <td className="py-1"><time dateTime={d.key}>{d.key}</time></td>
                <td className="py-1 text-right">{format(d.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  )
}

function Bars({
  rows,
  format,
  onSelect,
}: {
  rows: { id: string; label: string; value: number; limit?: number | null; detail?: string }[]
  format: (v: number) => string
  onSelect?: (id: string) => void
}) {
  const max = Math.max(1, ...rows.map((r) => Math.max(r.value, r.limit ?? 0)))
  return (
    <ul className="space-y-2">
      {rows.map((r) => {
        const over = r.limit != null && r.value > r.limit
        const body = (
          <>
            <div className="flex items-baseline justify-between gap-2 text-sm">
              <span className="min-w-0 truncate font-medium">{r.label}</span>
              <span className="shrink-0 tabular-nums">
                {format(r.value)}
                {r.limit != null ? <span className="text-ink-soft"> / {format(r.limit)}</span> : null}
              </span>
            </div>
            <div className="relative mt-1 h-2 rounded-full bg-ground">
              <div className={'h-2 rounded-full ' + (over ? 'bg-warn' : 'bg-accent-fill')} style={{ width: (r.value / max) * 100 + '%' }} />
              {r.limit != null ? (
                <span aria-hidden="true" className="absolute -top-0.5 h-3 border-l-2 border-ink" style={{ left: 'calc(' + (r.limit / max) * 100 + '% - 1px)' }} />
              ) : null}
            </div>
            {r.detail || over ? (
              <p className="mt-0.5 text-xs text-ink-soft">
                {over ? 'Over by ' + format(r.value - (r.limit ?? 0)) + (r.detail ? ' · ' : '') : ''}
                {r.detail}
              </p>
            ) : null}
          </>
        )
        return (
          <li key={r.id}>
            {onSelect ? (
              <button type="button" onClick={() => onSelect(r.id)} className="block w-full rounded-control py-1 text-left hover:bg-ground">
                {body}
              </button>
            ) : (
              body
            )}
          </li>
        )
      })}
    </ul>
  )
}

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

function Rhythm({ matrix, zone }: { matrix: number[][]; zone: string }) {
  const max = Math.max(1, ...matrix.flat())
  const totals = matrix.map((row) => row.reduce((a, b) => a + b, 0))
  return (
    <figure className="m-0">
      <div className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-px text-xs tabular-nums">
          <caption className="sr-only">Tracked time by weekday and hour, {zone}</caption>
          <thead>
            <tr>
              <th scope="col" className="text-left font-medium text-ink-soft">Day</th>
              {Array.from({ length: 24 }, (_, h) => (
                <th key={h} scope="col" className="font-normal text-ink-soft">
                  {h % 3 === 0 ? String(h).padStart(2, '0') : <span className="sr-only">{h}</span>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {matrix.map((row, d) => (
              <tr key={d}>
                <th scope="row" className="pr-1 text-left font-medium text-ink-soft">{WEEKDAYS[d]}</th>
                {row.map((v, h) => (
                  <td
                    key={h}
                    title={WEEKDAYS[d] + ' ' + String(h).padStart(2, '0') + ':00 · ' + hours(v)}
                    className="h-4 min-w-2 rounded-[2px]"
                    style={{ backgroundColor: v > 0 ? 'color-mix(in oklch, var(--accent) ' + Math.round(20 + (v / max) * 80) + '%, var(--ground))' : 'var(--ground)' }}
                  >
                    <span className="sr-only">{v > 0 ? hours(v) : ''}</span>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-ink-soft">
        Busiest day: {totals.some((t) => t > 0) ? WEEKDAYS[totals.indexOf(Math.max(...totals))] : '—'}. Times are in {zone}; sessions are split across the hours they span.
      </p>
    </figure>
  )
}

function TargetForm({ current }: { current: number | null }) {
  const id = useId()
  const client = useQueryClient()
  const [value, setValue] = useState(current === null ? '' : String(current / 60))
  const [err, setErr] = useState<string | null>(null)
  const save = useMutation({
    mutationFn: (minutes: number | null) => api('/api/native/analytics/target', { method: 'PUT', body: { dailyTargetMinutes: minutes } }),
    onSettled: () => void client.invalidateQueries({ queryKey: ['native', 'analytics'] }),
  })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    setErr(null)
    if (value.trim() === '') {
      save.mutate(null)
      return
    }
    const h = Number(value.replace(',', '.'))
    if (!Number.isFinite(h) || h <= 0 || h > 24) {
      setErr('Enter hours between 0 and 24.')
      return
    }
    save.mutate(Math.round(h * 60))
  }
  return (
    <form onSubmit={submit} className="mb-3 flex flex-wrap items-end gap-2">
      <div>
        <label htmlFor={id} className="mb-1 block text-xs font-medium text-ink-soft">Daily target (hours)</label>
        <TextInput id={id} inputMode="decimal" value={value} onChange={(e) => setValue(e.target.value)} className="w-28" placeholder="e.g. 6" />
      </div>
      <Button type="submit" size="sm" pending={save.isPending}>{current === null ? 'Set target' : 'Update target'}</Button>
      {current !== null ? (
        <Button type="button" size="sm" variant="quiet" onClick={() => { setValue(''); save.mutate(null) }}>Remove</Button>
      ) : null}
      {err ? <p role="alert" className="w-full text-xs text-warn">{err}</p> : null}
      {save.isError ? <p role="alert" className="w-full text-xs text-warn">The target was not saved. Try again.</p> : null}
    </form>
  )
}

function WorkTab() {
  const [range, setRange] = useState<Range>('30d')
  const [projectId, setProjectId] = useState<string | null>(null)
  const rangeId = useId()
  const query = useQuery({
    queryKey: ['native', 'analytics', 'work', range, projectId] as const,
    queryFn: ({ signal }) =>
      api<WorkDto>('/api/native/analytics/work?range=' + range + (projectId ? '&projectId=' + encodeURIComponent(projectId) : ''), { signal }),
    placeholderData: (prev) => prev,
  })
  const controls = (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor={rangeId} className="text-sm font-medium">Range</label>
      <Select id={rangeId} value={range} onChange={(e) => setRange(e.target.value as Range)}>
        {RANGES.map((r) => (
          <option key={r.value} value={r.value}>{r.label}</option>
        ))}
      </Select>
    </div>
  )
  if (query.isError && !query.data) {
    return (
      <div className="space-y-4">
        {controls}
        <StateNote alert>
          Work analytics could not be loaded.{' '}
          <Button variant="quiet" size="sm" onClick={() => void query.refetch()}>Try again</Button>
        </StateNote>
      </div>
    )
  }
  if (!query.data) {
    return (
      <div className="space-y-4">
        {controls}
        <StateNote>Loading work analytics…</StateNote>
      </div>
    )
  }
  const d = query.data
  const t = d.totals
  const delta = t.deltaSeconds
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {controls}
        <p className="text-xs text-ink-soft tabular-nums">{formatDateRange(d.window.startDate, d.window.endDate)} · {d.zone}</p>
      </div>
      {query.isError ? (
        <StateNote alert>
          Could not refresh. Showing the last loaded data.{' '}
          <Button variant="quiet" size="sm" onClick={() => void query.refetch()}>Try again</Button>
        </StateNote>
      ) : null}
      <div className="grid grid-cols-2 gap-2 min-[640px]:grid-cols-4">
        <Metric label="Tracked time" value={hours(t.totalSeconds)}>
          {delta === null ? (
            <p>No earlier period to compare.</p>
          ) : (
            <p>
              {delta > 0 ? '+' : delta < 0 ? '−' : ''}{hours(Math.abs(delta))}
              {t.deltaPercent !== null ? ' (' + (t.deltaPercent > 0 ? '+' : '') + t.deltaPercent + '%)' : ''} vs previous {d.window.dayCount} days
            </p>
          )}
          <p>{t.activeDays} of {d.window.dayCount} days with tracked time</p>
        </Metric>
        <Metric label="Daily average" value={hours(t.dailyAverageSeconds)}>
          <p>Per calendar day in the range</p>
          {t.previousDailyAverageSeconds !== null ? <p>Previous: {hours(t.previousDailyAverageSeconds)}</p> : null}
          {d.dailyTargetMinutes !== null ? <p>Target: {hours(d.dailyTargetMinutes * 60)}</p> : null}
        </Metric>
        <Metric label="Tasks completed" value={d.tasks.completed}>
          {d.tasks.previousCompleted !== null ? <p>Previous period: {d.tasks.previousCompleted}</p> : null}
        </Metric>
        <Metric label="Tasks blocked now" value={d.tasks.blockedNow}>
          <p>Current visible projects</p>
        </Metric>
      </div>
      {d.tasks.currentCounts ? <Panel title="Current work lists">
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Metric label="Inbox" value={d.tasks.currentCounts.inbox} />
          <Metric label="Today" value={d.tasks.currentCounts.today} />
          <Metric label="Blocked" value={d.tasks.currentCounts.blocked} />
          <Metric label="Done (all time)" value={d.tasks.currentCounts.done} />
        </div>
      </Panel> : null}
      {t.totalSeconds === 0 ? <StateNote>No tracked time in this range.</StateNote> : null}
      {t.excludedOtherActorSeconds > 0 ? (
        <p className="text-xs text-ink-soft">{hours(t.excludedOtherActorSeconds)} tracked by agents or system sessions is not included.</p>
      ) : null}

      <Panel title={d.bucket === 'week' ? 'Hours per week' : 'Hours per day'}>
        <TargetForm key={d.dailyTargetMinutes ?? 'none'} current={d.dailyTargetMinutes} />
        <BarChart
          label={(d.bucket === 'week' ? 'Tracked hours per week' : 'Tracked hours per day') + ', ' + formatDateRange(d.window.startDate, d.window.endDate)}
          data={d.series.map((s) => ({ key: s.key, label: shortDate(s.key), value: s.seconds }))}
          format={hours}
          reference={d.bucket === 'day' && d.dailyTargetMinutes !== null ? d.dailyTargetMinutes * 60 : null}
          referenceLabel="Daily target"
          weekly={d.bucket === 'week'}
        />
        <p className="mt-1 text-xs text-ink-soft">Sessions that cross midnight are split between the days in your planning time zone.</p>
        {d.bucket === 'week' && d.dailyTargetMinutes !== null ? (
          <p className="mt-1 text-xs text-ink-soft">Weekly target: {hours(d.dailyTargetMinutes * 60 * 7)} for a full week (daily target × days in the week).</p>
        ) : null}
      </Panel>

      <Panel title={projectId && d.drilldown ? 'Time by task · ' + (d.drilldown.projectName ?? 'Project') : 'Time by project'}>
        {projectId && d.drilldown ? (
          <>
            <Button variant="quiet" size="sm" onClick={() => setProjectId(null)} className="mb-2">
              <ChevronLeft aria-hidden="true" className="size-4" />
              All projects
            </Button>
            {d.drilldown.tasks.length === 0 ? (
              <p className="text-sm text-ink-soft">No tracked time for this project in this range.</p>
            ) : (
              <Bars
                rows={d.drilldown.tasks.map((task) => ({
                  id: task.taskId,
                  label: task.title,
                  value: task.seconds,
                  detail: task.estimateMinutes ? 'Estimate ' + hours(task.estimateMinutes * 60) : undefined,
                }))}
                format={hours}
              />
            )}
          </>
        ) : d.projects.length === 0 ? (
          <p className="text-sm text-ink-soft">No project time in this range.</p>
        ) : (
          <>
            <p className="mb-2 text-xs text-ink-soft">Select a project to see its tasks.</p>
            <Bars
              rows={d.projects.map((p) => ({
                id: p.projectId,
                label: p.name,
                value: p.seconds,
                detail: p.sharePercent + '% of tracked time' + (d.previousWindow ? ' · previous ' + hours(p.previousSeconds) : ''),
              }))}
              format={hours}
              onSelect={setProjectId}
            />
          </>
        )}
      </Panel>

      <Panel title="Timing rhythm">
        <Rhythm matrix={d.rhythm} zone={d.zone} />
      </Panel>

      <Panel title="Estimated vs actual time">
        {d.estimates.taskCount === 0 ? (
          <p className="text-sm text-ink-soft">Not enough data: no task completed in this range has an estimate.</p>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-2 text-sm">
              <div><dt className="text-xs text-ink-soft">Estimated</dt><dd className="font-semibold tabular-nums">{hours(d.estimates.estimateMinutes * 60)}</dd></div>
              <div><dt className="text-xs text-ink-soft">Actual tracked</dt><dd className="font-semibold tabular-nums">{hours(d.estimates.actualMinutes * 60)}</dd></div>
            </dl>
            <p className="mt-2 text-xs text-ink-soft">
              {d.estimates.taskCount} completed {d.estimates.taskCount === 1 ? 'task' : 'tasks'} with an estimate.
              {d.estimates.enoughData ? '' : ' Fewer than 3 tasks, so treat this as a rough signal.'}
              {d.estimates.estimateMinutes > 0 ? ' Actual is ' + Math.round((d.estimates.actualMinutes / d.estimates.estimateMinutes) * 100) + '% of estimated.' : ''}
            </p>
          </>
        )}
      </Panel>

      <Panel title={'Active projects not touched in ' + d.staleAfterDays + '+ days'}>
        {d.staleProjects.length === 0 ? (
          <p className="text-sm text-ink-soft">Every active project was touched recently.</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {d.staleProjects.map((p) => (
              <li key={p.projectId} className="flex items-center justify-between gap-2 py-2">
                <span className="min-w-0 truncate">{p.name}</span>
                <span className="shrink-0 text-xs text-ink-soft tabular-nums">
                  {p.daysSince === null ? 'Never tracked' : p.daysSince + ' days since last session'}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  )
}

function MoneyTab() {
  const [periodId, setPeriodId] = useState<string | null>(null)
  const periodSelectId = useId()
  const query = useQuery({
    queryKey: ['native', 'analytics', 'money', periodId] as const,
    queryFn: ({ signal }) =>
      api<MoneyDto>('/api/native/analytics/money' + (periodId ? '?periodId=' + encodeURIComponent(periodId) : ''), { signal }),
    placeholderData: (prev) => prev,
  })
  if (query.isError && !query.data) {
    return (
      <StateNote alert>
        Money analytics could not be loaded.{' '}
        <Button variant="quiet" size="sm" onClick={() => void query.refetch()}>Try again</Button>
      </StateNote>
    )
  }
  if (!query.data) return <StateNote>Loading Money analytics…</StateNote>
  const d = query.data
  const refreshError = query.isError ? (
    <StateNote alert>
      Could not refresh. Showing the last loaded data.{' '}
      <Button variant="quiet" size="sm" onClick={() => void query.refetch()}>Try again</Button>
    </StateNote>
  ) : null
  if (!d.hasPeriod) {
    return (
      <div className="space-y-3">
        {refreshError}
        <StateNote>No Money period yet. Start one on the Money page to see analytics.</StateNote>
      </div>
    )
  }
  const t = d.totals
  const nw = d.needVsWant
  const classified = nw.needMinor + nw.wantMinor
  return (
    <div className="space-y-6">
      {refreshError}
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={periodSelectId} className="text-sm font-medium">Period</label>
        <Select id={periodSelectId} value={d.period.id} onChange={(e) => setPeriodId(e.target.value)}>
          {d.periods.map((p) => (
            <option key={p.id} value={p.id}>{formatDateRange(p.startDate, p.endDate)}</option>
          ))}
        </Select>
      </div>
      <div className="grid grid-cols-2 gap-2 min-[640px]:grid-cols-4">
        <Metric label="Total spend" value={mad(t.spendMinor)}>
          <p>{mad(t.averageDailySpendMinor)} per day so far</p>
        </Metric>
        <Metric label="Income" value={mad(t.incomeMinor)} />
        <Metric label="Net cashflow" value={mad(t.netCashflowMinor)}>
          <p>Income − spend − savings</p>
        </Metric>
        <Metric label="Savings" value={mad(t.savingsMinor)}>
          {t.savingsRatePercent !== null ? <p>{t.savingsRatePercent}% of income</p> : null}
          {t.savingsTargetMinor ? <p>Target {mad(t.savingsTargetMinor)}</p> : null}
        </Metric>
      </div>

      <Panel title="Daily spend against the daily allowance">
        {d.daily.days.every((x) => x.dailySpendMinor === 0) ? (
          <p className="text-sm text-ink-soft">No spending that counts against the daily allowance recorded in this period yet.</p>
        ) : (
          <BarChart
            label={'Spending against the daily allowance per day, ' + formatDateRange(d.period.startDate, d.period.endDate)}
            data={d.daily.days.map((x) => ({ key: x.date, label: shortDate(x.date), value: x.dailySpendMinor }))}
            format={mad}
            reference={d.daily.allowanceMinor}
            referenceLabel={'Daily allowance on ' + formatPlanDate(d.daily.allowanceDate)}
          />
        )}
        {!d.daily.allowanceAvailable ? (
          <p className="mt-1 text-xs text-ink-soft">The daily allowance is only calculated for the period being tracked, so no allowance line is shown.</p>
        ) : null}
      </Panel>

      <Panel title="Spend by category">
        {d.categories.length === 0 ? (
          <p className="text-sm text-ink-soft">No spending in this period.</p>
        ) : (
          <>
            <p className="mb-2 text-xs text-ink-soft">Compared with the budget allocation for the period, or the monthly cap when shown after “cap”.</p>
            <Bars
              rows={d.categories.map((c) => ({
                id: c.category,
                label: c.label,
                value: c.spendMinor,
                limit: c.allocationMinor ?? c.capMinor,
                detail: c.allocationMinor !== null && c.capMinor !== null ? 'cap ' + mad(c.capMinor) + ' per month' : c.allocationMinor === null && c.capMinor !== null ? 'monthly cap' : undefined,
              }))}
              format={mad}
            />
          </>
        )}
      </Panel>

      <Panel title="Need vs want">
        {nw.needCount + nw.wantCount + nw.unsetCount === 0 ? (
          <p className="text-sm text-ink-soft">No expenses in this period.</p>
        ) : (
          <>
            <Bars
              rows={[
                { id: 'need', label: 'Need', value: nw.needMinor, detail: nw.needCount + ' expenses' },
                { id: 'want', label: 'Want', value: nw.wantMinor, detail: nw.wantCount + ' expenses' },
                { id: 'unset', label: 'Not marked', value: nw.unsetMinor, detail: nw.unsetCount + ' expenses' },
              ]}
              format={mad}
            />
            {classified === 0 ? (
              <p className="mt-2 text-xs text-ink-soft">No expense is marked need or want yet. Choose it when adding or editing an expense in Money.</p>
            ) : nw.unsetMinor > 0 ? (
              <p className="mt-2 text-xs text-ink-soft">{mad(nw.unsetMinor)} is not marked yet.</p>
            ) : null}
          </>
        )}
      </Panel>

      <Panel title="Fixed bills load">
        {d.fixedBills.totalMinor === 0 ? (
          <p className="text-sm text-ink-soft">No fixed bills in this period.</p>
        ) : (
          <dl className="divide-y divide-line text-sm">
            <div className="flex justify-between py-1.5"><dt>Fixed bills total</dt><dd className="tabular-nums font-semibold">{mad(d.fixedBills.totalMinor)}</dd></div>
            <div className="flex justify-between py-1.5"><dt>Paid ({d.fixedBills.paid.count})</dt><dd className="tabular-nums">{mad(d.fixedBills.paid.amountMinor)}</dd></div>
            <div className="flex justify-between py-1.5"><dt>Still to pay ({d.fixedBills.pending.count})</dt><dd className="tabular-nums">{mad(d.fixedBills.pending.amountMinor)}</dd></div>
            {d.fixedBills.shareOfIncomePercent !== null ? (
              <div className="flex justify-between py-1.5"><dt>Share of income</dt><dd className="tabular-nums">{d.fixedBills.shareOfIncomePercent}%</dd></div>
            ) : null}
            {d.fixedBills.shareOfSpendPercent !== null ? (
              <div className="flex justify-between py-1.5"><dt>Share of spending</dt><dd className="tabular-nums">{d.fixedBills.shareOfSpendPercent}%</dd></div>
            ) : null}
          </dl>
        )}
      </Panel>

      <Panel title="Compared with the previous period">
        {!d.comparisonAvailable || !d.comparison ? (
          <p className="text-sm text-ink-soft">No earlier Money period is available for comparison.</p>
        ) : (
          <dl className="divide-y divide-line text-sm">
            <div className="flex justify-between py-1.5"><dt>Previous period</dt><dd className="tabular-nums">{formatDateRange(d.comparison.startDate, d.comparison.endDate)}</dd></div>
            <div className="flex justify-between py-1.5"><dt>Spend</dt><dd className="tabular-nums">{mad(t.spendMinor)} vs {mad(d.comparison.spendMinor)}</dd></div>
            <div className="flex justify-between py-1.5"><dt>Income</dt><dd className="tabular-nums">{mad(t.incomeMinor)} vs {mad(d.comparison.incomeMinor)}</dd></div>
            <div className="flex justify-between py-1.5"><dt>Savings</dt><dd className="tabular-nums">{mad(t.savingsMinor)} vs {mad(d.comparison.savingsMinor)}</dd></div>
            <div className="flex justify-between py-1.5"><dt>Net cashflow</dt><dd className="tabular-nums">{mad(t.netCashflowMinor)} vs {mad(d.comparison.netCashflowMinor)}</dd></div>
          </dl>
        )}
      </Panel>
    </div>
  )
}

export function AnalyticsView() {
  const search = useAppSearch()
  const setSearch = useSetSearch()
  const tab: 'work' | 'money' = search.tab === 'money' ? 'money' : 'work'
  const setTab = (next: 'work' | 'money') => setSearch({ tab: next })
  return (
    <>
      <PageHeader title="Analytics" />
      <div role="tablist" aria-label="Analytics" className="mb-4 flex gap-1 border-b border-line">
        {(['work', 'money'] as const).map((k) => (
          <button
            key={k}
            type="button"
            role="tab"
            id={'analytics-tab-' + k}
            aria-selected={tab === k}
            aria-controls={'analytics-panel-' + k}
            tabIndex={tab === k ? 0 : -1}
            onClick={() => setTab(k)}
            onKeyDown={(e) => {
              let next: 'work' | 'money' | null = null
              if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') next = k === 'work' ? 'money' : 'work'
              else if (e.key === 'Home') next = 'work'
              else if (e.key === 'End') next = 'money'
              if (next === null) return
              e.preventDefault()
              setTab(next)
              document.getElementById('analytics-tab-' + next)?.focus()
            }}
            className={'min-h-11 border-b-2 px-3 text-sm font-medium ' + (tab === k ? 'border-accent text-ink' : 'border-transparent text-ink-soft')}
          >
            {k === 'work' ? 'Work' : 'Money'}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={'analytics-panel-' + tab} aria-labelledby={'analytics-tab-' + tab}>
        {tab === 'work' ? <WorkTab /> : <MoneyTab />}
      </div>
    </>
  )
}
