// Pure Money domain logic ported from EGA House packages/domain/src/money.ts
// and money-rollover.ts. Every amount is whole MAD centimes (100 = 1.00 MAD).

export const MONEY_CURRENCY = 'MAD' as const
export const MONEY_DAILY_REFERENCE_ALGORITHM = 'safe-flexible-start-of-day-v1' as const
export const MONEY_AMOUNT_MINOR_MAX = 2_147_483_647

export const MONEY_KINDS = [
  'expense',
  'income',
  'opening',
  'savings_transfer',
  'reconciliation_adjustment',
] as const
export type MoneyKind = (typeof MONEY_KINDS)[number]

export const MONEY_DIRECTIONS = ['in', 'out'] as const
export type MoneyDirection = (typeof MONEY_DIRECTIONS)[number]

export const MONEY_PURPOSES = ['fixed', 'flexible', 'emergency'] as const
export type MoneyPurpose = (typeof MONEY_PURPOSES)[number]

export const MONEY_PERIOD_LIFECYCLES = ['tracking', 'superseded', 'ended', 'rolled_over'] as const
export type MoneyPeriodLifecycle = (typeof MONEY_PERIOD_LIFECYCLES)[number]

/** EGA House expense categories (packages/domain/src/expenses.ts, MONEY-05 taxonomy), in EGA order. */
export const MONEY_CATEGORIES = [
  'coffee',
  'groceries',
  'eating_out',
  'transport',
  'bills',
  'subscriptions',
  'household',
  'health',
  'other',
  'daily_usage',
  'personal_care',
  'work_tools',
  'fun',
  'emergency',
] as const
export type MoneyCategory = (typeof MONEY_CATEGORIES)[number]

export const MONEY_CATEGORY_LABELS: Readonly<Record<MoneyCategory, string>> = {
  coffee: 'Coffee',
  groceries: 'Groceries',
  eating_out: 'Eating out',
  transport: 'Transport',
  bills: 'Bills',
  subscriptions: 'Subscriptions',
  household: 'Household',
  health: 'Health',
  other: 'Other',
  daily_usage: 'Daily usage',
  personal_care: 'Personal care',
  work_tools: 'Work tools',
  fun: 'Fun',
  emergency: 'Emergency',
}

export function isMoneyCategory(value: unknown): value is MoneyCategory {
  return typeof value === 'string' && (MONEY_CATEGORIES as readonly string[]).includes(value)
}

/** Readable label; an imported category outside the EGA list is shown as stored, made readable. */
export function moneyCategoryLabel(value: string): string {
  if (isMoneyCategory(value)) return MONEY_CATEGORY_LABELS[value]
  const words = value.replaceAll('_', ' ').trim()
  return words ? words[0]!.toUpperCase() + words.slice(1) : value
}

export const MONEY_FIXED_EXPENSE_CATEGORIES: ReadonlySet<string> = new Set([
  'bills',
  'subscriptions',
])

export function canonicalDirection(kind: MoneyKind): MoneyDirection | null {
  if (kind === 'expense' || kind === 'savings_transfer') return 'out'
  if (kind === 'income' || kind === 'opening') return 'in'
  return null
}

/**
 * Canonical discretionary-classification rule (MONEY-001 Q19/FR-006):
 * Fixed expenses, savings transfers, income, openings and reconciliation
 * adjustments are excluded; flexible and emergency expenses are included;
 * bills/subscriptions default to fixed when no purpose is supplied.
 */
export function defaultCountsInDaily(
  kind: MoneyKind,
  purpose: MoneyPurpose | null = null,
  category: string | null = null,
): boolean {
  if (kind !== 'expense') return false
  if (purpose === 'fixed') return false
  if (purpose !== null) return true
  return !(category !== null && MONEY_FIXED_EXPENSE_CATEGORIES.has(category))
}

export type MoneyReserveInputs = Readonly<{
  recordedCashMinor: number
  unpaidCommitmentsMinor: number
  savingsTargetMinor: number
  savingsFundedMinor: number
  emergencyTargetMinor: number
  emergencyUsedMinor: number
}>

export type MoneyReserves = Readonly<{
  recordedCashMinor: number
  unpaidCommitmentsMinor: number
  savingsTargetMinor: number
  fundedSavingsMinor: number
  unfundedSavingsMinor: number
  emergencyTargetMinor: number
  emergencyUsedMinor: number
  remainingEmergencyMinor: number
  safeFlexibleMinor: number
}>

/** Disjoint protections release when their matching cash movement is recorded. */
export function calculateMoneyReserves(input: MoneyReserveInputs): MoneyReserves {
  const unfundedSavingsMinor = Math.max(0, input.savingsTargetMinor - input.savingsFundedMinor)
  const remainingEmergencyMinor = Math.max(0, input.emergencyTargetMinor - input.emergencyUsedMinor)
  return {
    recordedCashMinor: input.recordedCashMinor,
    unpaidCommitmentsMinor: input.unpaidCommitmentsMinor,
    savingsTargetMinor: input.savingsTargetMinor,
    fundedSavingsMinor: input.savingsFundedMinor,
    unfundedSavingsMinor,
    emergencyTargetMinor: input.emergencyTargetMinor,
    emergencyUsedMinor: input.emergencyUsedMinor,
    remainingEmergencyMinor,
    safeFlexibleMinor:
      input.recordedCashMinor -
      input.unpaidCommitmentsMinor -
      unfundedSavingsMinor -
      remainingEmergencyMinor,
  }
}

export type MoneyDailyReferenceInput = Readonly<{
  startCashMinor: number | null
  startCommitmentsMinor: number | null
  startSavingsTargetMinor: number | null
  savingsFundedBeforeMinor: number | null
  startEmergencyTargetMinor: number | null
  emergencyUsedBeforeMinor: number | null
  periodEnd: string
  selectedDate: string
  dailyIncludedExpenseMinor: number
  periodLifecycle: MoneyPeriodLifecycle
}>

export type MoneyDailyReference =
  | Readonly<{ available: false; reason: 'baseline_incomplete' | 'no_days_left' }>
  | Readonly<{
      available: true
      historical: boolean
      allowanceAvailable: boolean
      algorithm: typeof MONEY_DAILY_REFERENCE_ALGORITHM
      daysRemaining: number
      safePoolMinor: number
      referenceMinor: number
      dailyIncludedExpenseMinor: number
      dailyRemainingMinor: number
    }>

/** Returns unavailable when baseline inputs are unknown; zero days has no allowance. */
export function calculateMoneyDailyReference(input: MoneyDailyReferenceInput): MoneyDailyReference {
  const values = [
    input.startCashMinor,
    input.startCommitmentsMinor,
    input.startSavingsTargetMinor,
    input.savingsFundedBeforeMinor,
    input.startEmergencyTargetMinor,
    input.emergencyUsedBeforeMinor,
  ]
  if (values.some((value) => value === null)) {
    return { available: false, reason: 'baseline_incomplete' }
  }
  const days = Math.max(
    0,
    Math.floor(
      (Date.parse(input.periodEnd + 'T00:00:00Z') - Date.parse(input.selectedDate + 'T00:00:00Z')) /
        86_400_000,
    ) + 1,
  )
  if (days === 0) return { available: false, reason: 'no_days_left' }
  const cash = input.startCashMinor as number
  const commitments = input.startCommitmentsMinor as number
  const savings = Math.max(
    0,
    (input.startSavingsTargetMinor as number) - (input.savingsFundedBeforeMinor as number),
  )
  const emergency = Math.max(
    0,
    (input.startEmergencyTargetMinor as number) - (input.emergencyUsedBeforeMinor as number),
  )
  const safePoolMinor = cash - commitments - savings - emergency
  const referenceMinor = Math.floor(Math.max(0, safePoolMinor) / days)
  return {
    available: true,
    historical: input.periodLifecycle !== 'tracking',
    allowanceAvailable: input.periodLifecycle === 'tracking',
    algorithm: MONEY_DAILY_REFERENCE_ALGORITHM,
    daysRemaining: days,
    safePoolMinor,
    referenceMinor,
    dailyIncludedExpenseMinor: input.dailyIncludedExpenseMinor,
    dailyRemainingMinor: referenceMinor - input.dailyIncludedExpenseMinor,
  }
}

/** Inclusive day count between two YYYY-MM-DD dates (0 if end < start). */
export function inclusiveDayCount(startDate: string, endDate: string): number {
  const startMs = Date.parse(startDate + 'T00:00:00Z')
  const endMs = Date.parse(endDate + 'T00:00:00Z')
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) return 0
  return Math.floor((endMs - startMs) / 86_400_000) + 1
}

function addIsoDays(iso: string, delta: number): string {
  const date = new Date(Date.parse(iso + 'T00:00:00Z') + delta * 86_400_000)
  return date.toISOString().slice(0, 10)
}

function isoParts(iso: string): { year: number; month: number; day: number } {
  const [year = 0, month = 1, day = 1] = iso.split('-').map(Number)
  return { year, month, day }
}

function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate()
}

/**
 * Default successor range, identical to EGA House money-rollover.ts:
 * a source covering whole calendar months (starts on the 1st, ends on a month's
 * last day) is followed by the same number of whole months; otherwise the
 * successor keeps the source length in days.
 */
export function defaultMoneyRolloverRange(source: Readonly<{ startDate: string; endDate: string }>): {
  startDate: string
  endDate: string
} {
  const startDate = addIsoDays(source.endDate, 1)
  const sourceStart = isoParts(source.startDate)
  const sourceEnd = isoParts(source.endDate)
  const fullMonths =
    sourceStart.day === 1 &&
    sourceEnd.day === daysInMonth(sourceEnd.year, sourceEnd.month)
  if (fullMonths) {
    const monthSpan =
      (sourceEnd.year - sourceStart.year) * 12 +
      (sourceEnd.month - sourceStart.month) +
      1
    const successorStart = isoParts(startDate)
    const endMonthIndex = successorStart.month - 1 + (monthSpan - 1)
    const endYear = successorStart.year + Math.floor(endMonthIndex / 12)
    const endMonth = (endMonthIndex % 12) + 1
    const endDay = daysInMonth(endYear, endMonth)
    return {
      startDate,
      endDate: String(endYear).padStart(4, '0') + '-' + String(endMonth).padStart(2, '0') + '-' + String(endDay).padStart(2, '0'),
    }
  }
  const length = inclusiveDayCount(source.startDate, source.endDate)
  return {
    startDate,
    endDate: addIsoDays(startDate, Math.max(length, 1) - 1),
  }
}

export type MoneyRolloverUnpaidTreatment = 'keep_pending' | 'carry_forward' | 'cancel'
export type MoneyRolloverOpeningMode = 'carry_forward' | 'verified'

export type MoneyRolloverAssessment = Readonly<{
  canProceed: boolean
  blockers: string[]
  choices: string[]
  modeledClosingCashMinor: number | null
  verifiedClosingCashMinor: number | null
  differenceMinor: number | null
  pendingCount: number
  pendingMinor: number
}>

export function assessMoneyRollover(input: Readonly<{
  modeledClosingCashMinor: number | null
  verifiedClosingCashMinor: number | null
  differenceAccepted: boolean
  pendingOccurrences: readonly { id: string; amountMinor: number }[]
  unpaidTreatment: MoneyRolloverUnpaidTreatment | null
  openingMode: MoneyRolloverOpeningMode
}>): MoneyRolloverAssessment {
  const blockers: string[] = []
  const choices: string[] = []
  const pendingMinor = input.pendingOccurrences.reduce((sum, o) => sum + o.amountMinor, 0)

  if (input.modeledClosingCashMinor === null && input.openingMode === 'carry_forward') {
    blockers.push('Closing cash is unknown; supply a verified opening amount.')
  }

  let differenceMinor: number | null = null
  if (input.modeledClosingCashMinor !== null && input.verifiedClosingCashMinor !== null) {
    differenceMinor = input.verifiedClosingCashMinor - input.modeledClosingCashMinor
    if (differenceMinor !== 0 && !input.differenceAccepted) {
      choices.push('Accept the difference between modeled and verified closing cash.')
    }
  }

  if (input.pendingOccurrences.length > 0 && input.unpaidTreatment === null) {
    choices.push('Choose keep_pending, carry_forward, or cancel for unpaid obligations.')
  }

  return {
    canProceed: blockers.length === 0 && choices.length === 0,
    blockers,
    choices,
    modeledClosingCashMinor: input.modeledClosingCashMinor,
    verifiedClosingCashMinor: input.verifiedClosingCashMinor,
    differenceMinor,
    pendingCount: input.pendingOccurrences.length,
    pendingMinor,
  }
}

/** Format integer MAD centimes as "1,319.50 MAD" (or "-45.50 MAD"). */
export function formatMadMinor(minor: number): string {
  const sign = minor < 0 ? '-' : ''
  const abs = Math.abs(Math.trunc(minor))
  const whole = Math.floor(abs / 100)
  const frac = String(abs % 100).padStart(2, '0')
  return sign + whole.toLocaleString('en-US') + '.' + frac + ' MAD'
}

/** Parse a user-entered MAD string ("45.5", "45.50", "120") into integer centimes. */
export function parseMadToMinor(raw: string): number | null {
  const trimmed = raw.trim().replaceAll(',', '.')
  if (!/^\d+(?:\.\d{1,2})?$/.test(trimmed)) return null
  const [wholeStr = '0', fracStr = ''] = trimmed.split('.')
  const minor = Number(wholeStr) * 100 + Number(fracStr.padEnd(2, '0'))
  if (!Number.isSafeInteger(minor) || minor > MONEY_AMOUNT_MINOR_MAX) return null
  return minor
}
