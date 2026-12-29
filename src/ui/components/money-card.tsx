import { Link } from '@tanstack/react-router'
import { useQuery } from '@tanstack/react-query'
import { Wallet } from 'lucide-react'
import { formatMadMinor } from '../../domain/money'
import { api } from '../lib/api'

type CardSummary =
  | { hasPeriod: false }
  | {
      hasPeriod: true
      cash: { recordedCashMinor: number | null }
      reserves: { safeFlexibleMinor: number } | null
      dailyAllowance: { available: false } | { available: true; allowanceAvailable: boolean; dailyRemainingMinor: number }
    }

/** Compact Money summary strip for Overview. */
export function MoneySummaryCard() {
  const query = useQuery({
    queryKey: ['native', 'money', 'summary', 'active'] as const,
    queryFn: ({ signal }) => api<CardSummary>('/api/native/money/summary', { signal }),
  })
  if (query.isError || !query.data || !query.data.hasPeriod) return null
  const { cash, reserves, dailyAllowance } = query.data
  return (
    <section aria-label="Money summary" className="rounded-panel border border-line bg-surface p-4">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 text-sm font-semibold">
          <Wallet aria-hidden="true" className="size-4 text-accent" />
          Money
        </span>
        <Link to="/money" className="inline-flex min-h-11 items-center text-xs font-medium">
          Open Money
        </Link>
      </div>
      <div className="grid grid-cols-3 gap-2 text-sm">
        <div>
          <p className="text-xs text-ink-soft">Cash</p>
          <p className="font-semibold tabular-nums">
            {cash.recordedCashMinor === null ? '—' : formatMadMinor(cash.recordedCashMinor)}
          </p>
        </div>
        <div>
          <p className="text-xs text-ink-soft">Safe to spend</p>
          <p className="font-semibold tabular-nums">
            {reserves ? formatMadMinor(reserves.safeFlexibleMinor) : '—'}
          </p>
        </div>
        <div>
          <p className="text-xs text-ink-soft">Today left</p>
          <p className="font-semibold tabular-nums">
            {dailyAllowance.available && dailyAllowance.allowanceAvailable ? formatMadMinor(dailyAllowance.dailyRemainingMinor) : "—"}
          </p>
        </div>
      </div>
    </section>
  )
}
