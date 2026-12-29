import { useQuery } from '@tanstack/react-query'
import { api } from './api'

export type PeriodDto = {
  id: string
  startDate: string
  endDate: string
  activeDate: string
  lifecycle: string
  version: number
}

export type MoneySummaryDto =
  | { hasPeriod: false; today: string; periods: []; caps: { category: string; capMinor: number; spentMinor: number }[] }
  | {
      hasPeriod: true
      today: string
      selectedDate: string
      period: PeriodDto
      periods: PeriodDto[]
      cash: {
        openingMinor: number | null
        inflowsMinor: number
        outflowsMinor: number
        expensesTotalMinor: number
        recordedCashMinor: number | null
      }
      reserves: {
        recordedCashMinor: number
        unpaidCommitmentsMinor: number
        savingsTargetMinor: number
        fundedSavingsMinor: number
        unfundedSavingsMinor: number
        emergencyTargetMinor: number
        emergencyUsedMinor: number
        remainingEmergencyMinor: number
        safeFlexibleMinor: number
      } | null
      dailyAllowance:
        | { available: false; reason: string; basis: string | null }
        | {
            available: true
            basis: string
            daysRemaining: number
            allowanceAvailable: boolean
            safePoolMinor: number
            referenceMinor: number
            dailyIncludedExpenseMinor: number
            dailyRemainingMinor: number
          }
      pendingObligations: { count: number; totalMinor: number }
      budgetPlan: {
        id: string | null
        allocations: Record<string, number>
        savingsTargetMinor: number
        emergencyTargetMinor: number
        version: number
      }
      caps: { category: string; capMinor: number; spentMinor: number }[]
      spendByCategory: Record<string, number>
      dayCloses: {
        id: string
        closeDate: string
        note: string | null
        activeDateAfter: string
        lifecycleAfter: string
        isFinalDay: boolean
        snapshot: Record<string, unknown>
      }[]
      rolloverSuggestion: { startDate: string; endDate: string }
    }

export const useMoneySummary = (periodId?: string) =>
  useQuery({
    queryKey: ['native', 'money', 'summary', periodId ?? 'active'] as const,
    queryFn: ({ signal }) =>
      api<MoneySummaryDto>(
        '/api/native/money/summary' + (periodId ? '?periodId=' + encodeURIComponent(periodId) : ''),
        { signal },
      ),
  })
