import { useId, useState, type FormEvent } from 'react'
import { Link } from '@tanstack/react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Pencil, Plus, Trash2, Undo2, Wallet, X } from 'lucide-react'
import { MONEY_CATEGORIES, formatMadMinor, moneyCategoryLabel, parseMadToMinor, type MoneyKind, type MoneyPurpose } from '../../domain/money'
import { api } from '../lib/api'
import { useMoneySummary, type MoneySummaryDto } from '../lib/money-summary'
import { formatDateRange, formatPlanDate, formatShortDate } from '../lib/format'
import { useIdempotencyKey } from '../lib/idempotency'
export { useMoneySummary }
import { useAppSearch, useSetSearch } from '../lib/search'
import { Button, IconButton, Select, TextInput } from '../components/button'
import { useAnnounce } from '../components/live-region'
import { PageHeader, Section } from '../components/section'

type MovementDto = {
  id: string
  kind: MoneyKind
  direction: 'in' | 'out'
  bookingDate: string
  amountMinor: number
  category: string | null
  itemLabel: string | null
  note: string | null
  merchant: string | null
  needVsWant: 'need' | 'want' | null
  purpose: MoneyPurpose | null
  countsInDaily: boolean
  version: number
}

type ObligationDto = {
  id: string
  description: string
  amountMinor: number
  dueDate: string | null
  category: string | null
  state: string
  stateEffectiveDate: string
  stateReason: string | null
  version: number
}

type TemplateDto = {
  id: string
  description: string
  amountMinor: number
  cadence: string
  dueDayOfMonth: number | null
  category: string | null
  lifecycle: string
}

const KIND_LABEL: Record<MoneyKind, string> = {
  expense: 'Expense',
  income: 'Income',
  opening: 'Opening',
  savings_transfer: 'Savings',
  reconciliation_adjustment: 'Adjustment',
}

function minorToInput(minor: number): string {
  return Math.floor(minor / 100) + '.' + String(minor % 100).padStart(2, '0')
}

/** Category picker options: the EGA list plus the current value when it is an imported category outside it. */
function CategoryOptions({ current }: { current?: string | null }) {
  const extra = current && !(MONEY_CATEGORIES as readonly string[]).includes(current) ? current : null
  return (
    <>
      {MONEY_CATEGORIES.map((c) => (
        <option key={c} value={c}>{moneyCategoryLabel(c)}</option>
      ))}
      {extra ? <option value={extra}>{moneyCategoryLabel(extra)} (imported)</option> : null}
    </>
  )
}

function useMoneyMutation<TInput>(fn: (input: TInput) => Promise<unknown>) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: fn,
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ['native', 'money'] })
      void client.invalidateQueries({ queryKey: ['native', 'analytics'] })
      void client.invalidateQueries({ queryKey: ['settings'] })
    },
  })
}

/** Compact Money summary strip for Overview and Today. */
export function MoneySummaryCard() {
  const query = useMoneySummary()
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
            {dailyAllowance.available && dailyAllowance.allowanceAvailable ? formatMadMinor(dailyAllowance.dailyRemainingMinor) : '—'}
          </p>
        </div>
      </div>
    </section>
  )
}

function InitPeriodForm({ today }: { today: string }) {
  const ids = { start: useId(), end: useId(), opening: useId() }
  const [startDate, setStartDate] = useState(today.slice(0, 7) + '-01')
  const [endDate, setEndDate] = useState(() => {
    const [y = 2026, m = 1] = today.split('-').map(Number)
    const last = new Date(Date.UTC(y, m, 0))
    return last.toISOString().slice(0, 10)
  })
  const [opening, setOpening] = useState('0')
  const [err, setErr] = useState<string | null>(null)
  const create = useMoneyMutation((body: Record<string, unknown>) =>
    api('/api/native/money/periods', { method: 'POST', body }),
  )

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setErr(null)
    const minor = parseMadToMinor(opening)
    if (minor === null) {
      setErr('Enter a valid MAD amount (up to 2 decimals).')
      return
    }
    create.mutate(
      { startDate, endDate, openingAmountMinor: minor },
      { onError: (error) => setErr(error instanceof Error ? error.message : 'Could not create period.') },
    )
  }

  return (
    <Section title="Start tracking Money">
      <form onSubmit={submit} className="space-y-3 rounded-panel border border-line bg-surface p-4">
        <div className="grid grid-cols-1 gap-3 min-[540px]:grid-cols-3">
          <div>
            <label htmlFor={ids.start} className="mb-1 block text-sm font-medium">Start date</label>
            <TextInput id={ids.start} type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
          </div>
          <div>
            <label htmlFor={ids.end} className="mb-1 block text-sm font-medium">End date</label>
            <TextInput id={ids.end} type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
          </div>
          <div>
            <label htmlFor={ids.opening} className="mb-1 block text-sm font-medium">Opening cash (MAD)</label>
            <TextInput id={ids.opening} inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} required />
          </div>
        </div>
        {err ? <p role="alert" className="text-sm text-warn">{err}</p> : null}
        <Button type="submit" pending={create.isPending}>Initialize period</Button>
      </form>
    </Section>
  )
}

function MovementEditForm({ movement, onDone }: { movement: MovementDto; onDone: () => void }) {
  const [amount, setAmount] = useState(minorToInput(movement.amountMinor))
  const [category, setCategory] = useState(movement.category ?? 'other')
  const [needVsWant, setNeedVsWant] = useState<'' | 'need' | 'want'>(movement.needVsWant ?? '')
  const [label, setLabel] = useState(movement.itemLabel ?? '')
  const [date, setDate] = useState(movement.bookingDate)
  const [note, setNote] = useState(movement.note ?? '')
  const [err, setErr] = useState<string | null>(null)
  const ids = { amount: useId(), category: useId(), need: useId(), label: useId(), date: useId(), note: useId() }
  const announce = useAnnounce()
  const save = useMoneyMutation((body: Record<string, unknown>) =>
    api('/api/native/money/movements/' + encodeURIComponent(movement.id), { method: 'PATCH', body }),
  )
  const isExpense = movement.kind === 'expense'

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setErr(null)
    const minor = parseMadToMinor(amount)
    if (minor === null || (movement.kind !== 'opening' && minor < 1)) {
      setErr('Enter a valid MAD amount (e.g. 45.50).')
      return
    }
    if (!date) {
      setErr('Choose a date.')
      return
    }
    save.mutate(
      {
        amountMinor: minor,
        bookingDate: date,
        ...(isExpense ? { category: category || null, needVsWant: needVsWant || null } : {}),
        itemLabel: label.trim() || null,
        note: note.trim() || null,
        version: movement.version,
      },
      {
        onSuccess: () => {
          announce('Movement updated')
          onDone()
        },
        onError: (error) => setErr(error instanceof Error ? error.message : 'Could not save changes.'),
      },
    )
  }

  return (
    <form onSubmit={submit} aria-label={'Edit ' + (movement.itemLabel || KIND_LABEL[movement.kind])} className="my-2 space-y-2 rounded-panel border border-line bg-surface p-3">
      <div className="grid grid-cols-2 gap-2 min-[540px]:grid-cols-4">
        <div>
          <label htmlFor={ids.amount} className="mb-1 block text-xs font-medium text-ink-soft">Amount (MAD)</label>
          <TextInput id={ids.amount} inputMode="decimal" value={amount} disabled={save.isPending} onChange={(e) => setAmount(e.target.value)} required />
        </div>
        {isExpense ? (
          <div>
            <label htmlFor={ids.category} className="mb-1 block text-xs font-medium text-ink-soft">Category</label>
            <Select id={ids.category} value={category} disabled={save.isPending} onChange={(e) => setCategory(e.target.value)} className="w-full">
              <CategoryOptions current={movement.category} />
            </Select>
          </div>
        ) : null}
        {isExpense ? (
          <div>
            <label htmlFor={ids.need} className="mb-1 block text-xs font-medium text-ink-soft">Need or want</label>
            <Select id={ids.need} value={needVsWant} disabled={save.isPending} onChange={(e) => setNeedVsWant(e.target.value as '' | 'need' | 'want')} className="w-full">
              <option value="">Not marked</option>
              <option value="need">Need</option>
              <option value="want">Want</option>
            </Select>
          </div>
        ) : null}
        <div>
          <label htmlFor={ids.label} className="mb-1 block text-xs font-medium text-ink-soft">Label</label>
          <TextInput id={ids.label} value={label} maxLength={120} disabled={save.isPending} onChange={(e) => setLabel(e.target.value)} />
        </div>
        <div>
          <label htmlFor={ids.date} className="mb-1 block text-xs font-medium text-ink-soft">Date</label>
          <TextInput id={ids.date} type="date" value={date} disabled={save.isPending} onChange={(e) => setDate(e.target.value)} required />
        </div>
      </div>
      <div>
        <label htmlFor={ids.note} className="mb-1 block text-xs font-medium text-ink-soft">Note</label>
        <TextInput id={ids.note} value={note} maxLength={500} disabled={save.isPending} onChange={(e) => setNote(e.target.value)} className="w-full" />
      </div>
      {err ? <p role="alert" className="text-sm text-warn">{err}</p> : null}
      <div className="flex gap-2">
        <Button type="submit" size="sm" pending={save.isPending}>Save</Button>
        <Button type="button" size="sm" variant="quiet" onClick={onDone}>Cancel</Button>
      </div>
    </form>
  )
}

function SearchedMovement({id,onClose}:{id:string;onClose:()=>void}) {
  const query=useQuery({queryKey:['native','money','movement',id],queryFn:({signal})=>api<MovementDto>('/api/native/money/movements/'+encodeURIComponent(id),{signal})})
  const m=query.data
  return <section className="mb-4 rounded-panel border border-accent bg-surface p-4" aria-label="Selected expense">
    <div className="flex items-center justify-between gap-2"><h2 className="text-base font-semibold">Selected expense</h2><Button variant="quiet" size="sm" onClick={onClose}>Close expense</Button></div>
    {query.isPending?<p>Loading expense…</p>:query.isError?<p role="alert">This expense is no longer available.</p>:m?<>
      <p className="mt-2 text-sm font-semibold">{m.itemLabel??m.merchant??m.category??'Expense'}</p>
      <p className="text-sm text-ink-soft">{formatMadMinor(m.amountMinor)} · {m.bookingDate} {m.merchant?' · '+m.merchant:''}</p>
    </>:null}
  </section>
}

const MOVEMENTS_PAGE = 100

function MovementsTab({ periodId, preview }: { periodId: string; preview?: number }) {
  const [editingId, setEditingId] = useState<string | null>(null)
  const [pages, setPages] = useState(1)
  const query = useQuery({
    queryKey: ['native', 'money', 'movements', periodId, pages] as const,
    queryFn: async ({ signal }) => {
      const data: MovementDto[] = []
      let nextOffset: number | null = 0
      for (let page = 0; page < pages && nextOffset !== null; page++) {
        const res: { data: MovementDto[]; nextOffset: number | null } = await api(
          '/api/native/money/movements?periodId=' + encodeURIComponent(periodId) + '&limit=' + MOVEMENTS_PAGE + '&offset=' + nextOffset,
          { signal },
        )
        data.push(...res.data)
        nextOffset = res.nextOffset
      }
      return { data, nextOffset }
    },
    placeholderData: (previous) => previous,
  })
  const remove = useMoneyMutation((id: string) =>
    api('/api/native/money/movements/' + encodeURIComponent(id), { method: 'DELETE' }),
  )
  if (query.isError) return <p role="alert" className="text-sm text-warn">Could not load movements.</p>
  const allRows = query.data?.data ?? []
  const rows = preview ? allRows.slice(0, preview) : allRows
  if (rows.length === 0) return <p className="py-3 text-sm text-ink-soft">No movements in this period yet.</p>
  return (
    <>
    {remove.isError ? <p role="alert" className="text-xs text-warn">{remove.error instanceof Error ? remove.error.message : 'The movement was not deleted.'}</p> : null}
    <ul className="divide-y divide-line">
      {rows.map((m) => {
        const title = m.itemLabel || m.merchant || (m.category ? moneyCategoryLabel(m.category) : KIND_LABEL[m.kind])
        return (
          <li key={m.id} className="py-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{title}</p>
                <p className="flex flex-wrap gap-x-2 text-xs text-ink-soft tabular-nums">
                  <span>{formatShortDate(m.bookingDate)}</span>
                  <span>{KIND_LABEL[m.kind]}</span>
                  {m.category ? <span>· {moneyCategoryLabel(m.category)}</span> : null}
                  {m.note ? <span>· {m.note}</span> : null}
                </p>
              </div>
              <span className={'shrink-0 font-semibold tabular-nums ' + (m.direction === 'in' ? 'text-accent' : '')}>
                {m.direction === 'in' ? '+' : '-'}{formatMadMinor(m.amountMinor)}
              </span>
              <IconButton
                label={'Edit ' + title}
                aria-expanded={editingId === m.id}
                onClick={() => setEditingId(editingId === m.id ? null : m.id)}
              >
                <Pencil aria-hidden="true" className="size-4" />
              </IconButton>
              {m.kind !== 'opening' ? (
                <IconButton label={'Delete ' + title} onClick={() => remove.mutate(m.id)}>
                  <Trash2 aria-hidden="true" className="size-4" />
                </IconButton>
              ) : null}
            </div>
            {editingId === m.id ? <MovementEditForm key={m.version} movement={m} onDone={() => setEditingId(null)} /> : null}
          </li>
        )
      })}
    </ul>
    {!preview && query.data?.nextOffset != null ? (
      <div className="flex items-center gap-2 pt-2">
        <Button variant="quiet" size="sm" pending={query.isFetching} onClick={() => setPages((n) => n + 1)}>
          Load more
        </Button>
        <span className="text-xs text-ink-soft">{rows.length} shown</span>
      </div>
    ) : null}
    </>
  )
}

function ObligationsTab({ periodId }: { periodId: string }) {
  const query = useQuery({
    queryKey: ['native', 'money', 'obligations', periodId] as const,
    queryFn: ({ signal }) =>
      api<{ obligations: ObligationDto[]; templates: TemplateDto[] }>(
        '/api/native/money/obligations?periodId=' + encodeURIComponent(periodId),
        { signal },
      ),
  })
  const [desc, setDesc] = useState('')
  const [amount, setAmount] = useState('')
  const [dueDay, setDueDay] = useState('1')
  const [recurring, setRecurring] = useState(true)
  const [err, setErr] = useState<string | null>(null)
  const ids = { desc: useId(), amount: useId(), day: useId() }

  const pay = useMoneyMutation((ob: ObligationDto) =>
    api('/api/native/money/obligations/' + encodeURIComponent(ob.id) + '/pay', { method: 'POST', body: { version: ob.version } }),
  )
  const waive = useMoneyMutation((ob: ObligationDto) =>
    api('/api/native/money/obligations/' + encodeURIComponent(ob.id) + '/waive', { method: 'POST', body: { version: ob.version } }),
  )
  const undo = useMoneyMutation((ob: ObligationDto) =>
    api('/api/native/money/obligations/' + encodeURIComponent(ob.id) + '/undo', { method: 'POST', body: {} }),
  )
  const createTpl = useMoneyMutation((body: Record<string, unknown>) =>
    api('/api/native/money/obligation-templates', { method: 'POST', body }),
  )
  const createOne = useMoneyMutation((body: Record<string, unknown>) =>
    api('/api/native/money/obligations', { method: 'POST', body }),
  )

  const submit = (e: FormEvent) => {
    e.preventDefault()
    setErr(null)
    const minor = parseMadToMinor(amount)
    if (!desc.trim() || minor === null || minor < 1) {
      setErr('Enter a bill name and positive MAD amount.')
      return
    }
    const done = {
      onSuccess: () => {
        setDesc('')
        setAmount('')
      },
      onError: (error: unknown) => setErr(error instanceof Error ? error.message : 'Could not add bill.'),
    }
    if (recurring) {
      createTpl.mutate({ periodId, description: desc.trim(), amountMinor: minor, dueDayOfMonth: Number(dueDay) || 1, cadence: 'monthly' }, done)
    } else {
      createOne.mutate({ periodId, description: desc.trim(), amountMinor: minor }, done)
    }
  }

  const obligations = query.data?.obligations ?? []
  return (
    <div className="space-y-4">
      <form onSubmit={submit} className="flex flex-wrap items-end gap-2 rounded-panel border border-line bg-surface p-3">
        <div className="min-w-0 flex-1 basis-40">
          <label htmlFor={ids.desc} className="mb-1 block text-xs font-medium text-ink-soft">Bill / obligation</label>
          <TextInput id={ids.desc} value={desc} placeholder="Internet, Rent..." onChange={(e) => setDesc(e.target.value)} required />
        </div>
        <div className="w-28">
          <label htmlFor={ids.amount} className="mb-1 block text-xs font-medium text-ink-soft">MAD</label>
          <TextInput id={ids.amount} inputMode="decimal" value={amount} placeholder="250" onChange={(e) => setAmount(e.target.value)} required />
        </div>
        {recurring ? (
          <div className="w-20">
            <label htmlFor={ids.day} className="mb-1 block text-xs font-medium text-ink-soft">Day</label>
            <TextInput id={ids.day} type="number" min={1} max={31} value={dueDay} onChange={(e) => setDueDay(e.target.value)} />
          </div>
        ) : null}
        <label className="inline-flex min-h-11 items-center gap-1.5 text-xs">
          <input type="checkbox" className="size-4" checked={recurring} onChange={(e) => setRecurring(e.target.checked)} />
          Monthly
        </label>
        <Button type="submit" size="sm" pending={createTpl.isPending || createOne.isPending}>Add bill</Button>
        {err ? <p role="alert" className="w-full text-xs text-warn">{err}</p> : null}
      </form>

      {[pay, waive, undo].some((m) => m.isError) ? (
        <p role="alert" className="text-xs text-warn">
          {[pay, waive, undo].find((m) => m.isError)?.error instanceof Error
            ? ([pay, waive, undo].find((m) => m.isError)?.error as Error).message
            : 'The bill was not updated.'}{' '}
          Refresh and try again.
        </p>
      ) : null}
      {obligations.length === 0 ? (
        <p className="text-sm text-ink-soft">No obligations for this period.</p>
      ) : (
        <ul className="divide-y divide-line">
          {obligations.map((ob) => (
            <li key={ob.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
              <div className="min-w-0 flex-1">
                <p className={'font-medium ' + (ob.state !== 'pending' ? 'text-ink-soft line-through' : '')}>
                  {ob.description}
                </p>
                <p className="text-xs text-ink-soft tabular-nums">
                  {formatMadMinor(ob.amountMinor)} · {ob.state}
                  {ob.dueDate ? ' · due ' + formatShortDate(ob.dueDate) : ''}
                </p>
              </div>
              <div className="flex items-center gap-1">
                {ob.state === 'pending' ? (
                  <>
                    <Button size="sm" onClick={() => pay.mutate(ob)} pending={pay.isPending}>
                      <Check aria-hidden="true" className="size-3.5" />
                      Pay
                    </Button>
                    <Button size="sm" variant="quiet" onClick={() => waive.mutate(ob)} pending={waive.isPending}>
                      <X aria-hidden="true" className="size-3.5" />
                      Waive
                    </Button>
                  </>
                ) : (
                  <Button size="sm" variant="quiet" onClick={() => undo.mutate(ob)} pending={undo.isPending}>
                    <Undo2 aria-hidden="true" className="size-3.5" />
                    Undo
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function BudgetCapsTab({ data }: { data: Extract<MoneySummaryDto, { hasPeriod: true }> }) {
  const [savings, setSavings] = useState(String((data.budgetPlan.savingsTargetMinor / 100).toFixed(2)))
  const [emergency, setEmergency] = useState(String((data.budgetPlan.emergencyTargetMinor / 100).toFixed(2)))
  const [capCat, setCapCat] = useState<string>('groceries')
  const [capAmt, setCapAmt] = useState('')
  const [msg, setMsg] = useState<string | null>(null)
  const ids = { savings: useId(), emergency: useId(), capCat: useId(), capAmt: useId() }

  const savePlan = useMoneyMutation((body: Record<string, unknown>) =>
    api('/api/native/money/budget', { method: 'PUT', body }),
  )
  const saveCap = useMoneyMutation((body: Record<string, unknown>) =>
    api('/api/native/money/caps', { method: 'PUT', body }),
  )

  const submitPlan = (e: FormEvent) => {
    e.preventDefault()
    const s = parseMadToMinor(savings)
    const em = parseMadToMinor(emergency)
    if (s === null || em === null) return
    savePlan.mutate(
      { periodId: data.period.id, savingsTargetMinor: s, emergencyTargetMinor: em },
      { onSuccess: () => setMsg('Budget targets saved.'), onError: () => setMsg(null) },
    )
  }

  const submitCap = (e: FormEvent) => {
    e.preventDefault()
    const minor = parseMadToMinor(capAmt)
    if (minor === null) return
    saveCap.mutate({ category: capCat, capMinor: minor }, { onSuccess: () => setCapAmt('') })
  }

  return (
    <div className="space-y-6">
      <form onSubmit={submitPlan} className="space-y-3 rounded-panel border border-line bg-surface p-4">
        <h3 className="text-sm font-semibold">Period protection targets</h3>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor={ids.savings} className="mb-1 block text-xs font-medium text-ink-soft">Savings target (MAD)</label>
            <TextInput id={ids.savings} inputMode="decimal" value={savings} onChange={(e) => setSavings(e.target.value)} />
          </div>
          <div>
            <label htmlFor={ids.emergency} className="mb-1 block text-xs font-medium text-ink-soft">Emergency target (MAD)</label>
            <TextInput id={ids.emergency} inputMode="decimal" value={emergency} onChange={(e) => setEmergency(e.target.value)} />
          </div>
        </div>
        <Button type="submit" size="sm" pending={savePlan.isPending}>Save targets</Button>
        {msg ? <p className="text-xs text-ink-soft">{msg}</p> : null}
        {savePlan.isError ? <p role="alert" className="text-xs text-warn">{savePlan.error instanceof Error ? savePlan.error.message : 'The budget targets were not saved.'}</p> : null}
      </form>

      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Monthly category caps</h3>
        <form onSubmit={submitCap} className="flex flex-wrap items-end gap-2">
          <Select id={ids.capCat} aria-label="Cap category" value={capCat} onChange={(e) => setCapCat(e.target.value)}>
            <CategoryOptions />
          </Select>
          <TextInput id={ids.capAmt} aria-label="Cap amount (MAD)" inputMode="decimal" placeholder="Cap (MAD)" value={capAmt} onChange={(e) => setCapAmt(e.target.value)} className="w-32" />
          <Button type="submit" size="sm" pending={saveCap.isPending}>Set cap</Button>
        </form>
        {saveCap.isError ? <p role="alert" className="text-xs text-warn">{saveCap.error instanceof Error ? saveCap.error.message : 'The category cap was not saved.'}</p> : null}
        {data.caps.length === 0 ? (
          <p className="text-sm text-ink-soft">No category caps set.</p>
        ) : (
          <ul className="divide-y divide-line">
            {data.caps.map((cap) => {
              const over = cap.spentMinor > cap.capMinor
              return (
                <li key={cap.category} className="flex items-center justify-between gap-2 py-2 text-sm">
                  <span className="font-medium">{moneyCategoryLabel(cap.category)}</span>
                  <span className={'tabular-nums ' + (over ? 'text-warn font-semibold' : 'text-ink-soft')}>
                    {formatMadMinor(cap.spentMinor)} / {formatMadMinor(cap.capMinor)}
                  </span>
                  <Button variant="quiet" size="sm" onClick={() => saveCap.mutate({ category: cap.category, capMinor: null })}>
                    Remove
                  </Button>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </div>
  )
}

function CloseRolloverTab({ data }: { data: Extract<MoneySummaryDto, { hasPeriod: true }> }) {
  const [closeNote, setCloseNote] = useState('')
  const [unpaidTreatment, setUnpaidTreatment] = useState<'carry_forward' | 'keep_pending' | 'cancel'>('carry_forward')
  const [err, setErr] = useState<string | null>(null)

  const closeDay = useMoneyMutation((body: Record<string, unknown>) =>
    api('/api/native/money/day-close', { method: 'POST', body }),
  )
  const rollover = useMoneyMutation((body: Record<string, unknown>) =>
    api('/api/native/money/rollover', { method: 'POST', body }),
  )

  return (
    <div className="space-y-6">
      {data.period.lifecycle === 'tracking' ? (
        <div className="space-y-2 rounded-panel border border-line bg-surface p-4">
          <h3 className="text-sm font-semibold">Close day {formatPlanDate(data.period.activeDate)}</h3>
          <p className="text-xs text-ink-soft">
            Snapshots today&apos;s cash and reserves, records tomorrow&apos;s baseline, and advances the active date.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <TextInput
              value={closeNote}
              aria-label="Day close note"
              placeholder="Optional note"
              onChange={(e) => setCloseNote(e.target.value)}
              className="min-w-0 flex-1"
            />
            <Button
              size="sm"
              pending={closeDay.isPending}
              onClick={() => {
                setErr(null)
                closeDay.mutate(
                  { periodId: data.period.id, closeDate: data.period.activeDate, note: closeNote.trim() || null },
                  {
                    onSuccess: () => setCloseNote(''),
                    onError: (e) => setErr(e instanceof Error ? e.message : 'Day close failed.'),
                  },
                )
              }}
            >
              Close day
            </Button>
          </div>
        </div>
      ) : null}

      {data.period.lifecycle !== 'rolled_over' ? (
        <div className="space-y-2 rounded-panel border border-line bg-surface p-4">
          <h3 className="text-sm font-semibold">Roll over to next period</h3>
          <p className="text-xs text-ink-soft tabular-nums">
            Suggested next period: {formatDateRange(data.rolloverSuggestion.startDate, data.rolloverSuggestion.endDate)}.
            Carries forward {data.cash.recordedCashMinor === null ? 'unknown' : formatMadMinor(data.cash.recordedCashMinor)}.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Select value={unpaidTreatment} onChange={(e) => setUnpaidTreatment(e.target.value as typeof unpaidTreatment)}>
              <option value="carry_forward">Carry forward unpaid bills</option>
              <option value="keep_pending">Keep unpaid bills in old period</option>
              <option value="cancel">Cancel unpaid bills</option>
            </Select>
            <Button
              size="sm"
              pending={rollover.isPending}
              onClick={() => {
                setErr(null)
                rollover.mutate(
                  {
                    sourcePeriodId: data.period.id,
                    startDate: data.rolloverSuggestion.startDate,
                    endDate: data.rolloverSuggestion.endDate,
                    openingMode: 'carry_forward',
                    unpaidTreatment,
                  },
                  { onError: (e) => setErr(e instanceof Error ? e.message : 'Rollover failed.') },
                )
              }}
            >
              Roll over period
            </Button>
          </div>
        </div>
      ) : null}

      {err ? <p role="alert" className="text-sm text-warn">{err}</p> : null}

      <div>
        <h3 className="mb-2 text-sm font-semibold">Day-close history</h3>
        {data.dayCloses.length === 0 ? (
          <p className="text-sm text-ink-soft">No closed days in this period yet.</p>
        ) : (
          <ul className="divide-y divide-line text-sm">
            {data.dayCloses.map((dc) => (
              <li key={dc.id} className="flex items-center justify-between gap-2 py-2">
                <span className="tabular-nums font-medium">{formatPlanDate(dc.closeDate)}</span>
                <span className="truncate text-xs text-ink-soft">{dc.note || 'Closed'}</span>
                <span className="text-xs text-ink-soft tabular-nums">
                  {typeof dc.snapshot.recordedCashMinor === 'number'
                    ? formatMadMinor(dc.snapshot.recordedCashMinor)
                    : ''}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

const LIFECYCLE_LABEL: Record<string, string> = {
  tracking: 'Current',
  ended: 'Ended',
  rolled_over: 'Rolled over',
  superseded: 'Replaced',
}

function periodLabel(p: { startDate: string; endDate: string; lifecycle: string }): string {
  return formatDateRange(p.startDate, p.endDate) + ' · ' + (LIFECYCLE_LABEL[p.lifecycle] ?? p.lifecycle)
}

type MoneySection = 'overview' | 'movements' | 'obligations' | 'budget' | 'close'

const MONEY_SECTIONS: { section: MoneySection; label: string }[] = [
  { section: 'overview', label: 'Overview' },
  { section: 'movements', label: 'Spending' },
  { section: 'obligations', label: 'Bills' },
  { section: 'budget', label: 'Budget' },
  { section: 'close', label: 'Close month' },
]

/** Compact one-line expense entry for the Spending page. The full form lives in Add expense. */
function CompactExpenseEntry({ periodId, defaultDate }: { periodId: string; defaultDate: string }) {
  const [amount, setAmount] = useState('')
  const [label, setLabel] = useState('')
  const [err, setErr] = useState<string | null>(null)
  // Keep the date this entry was started with. If a save loses its response and the
  // summary refreshes after midnight, an unchanged retry must send the same payload and key.
  // Once a save is attempted, keep that booking date until it succeeds, so a retry of an
  // unchanged entry after midnight sends the same payload and idempotency key.
  const [attemptedDate, setAttemptedDate] = useState<string | null>(null)
  const bookingDate = attemptedDate ?? defaultDate
  const idem = useIdempotencyKey()
  const announce = useAnnounce()
  const amountId = useId()
  const add = useMoneyMutation((body: Record<string, unknown>) =>
    api('/api/native/money/movements', { method: 'POST', body }),
  )
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const minor = parseMadToMinor(amount)
    if (minor === null || minor < 1) {
      setErr('Enter a positive MAD amount (e.g. 45.50).')
      return
    }
    setErr(null)
    setAttemptedDate(bookingDate)
    const payload = {
        periodId,
        kind: 'expense',
        amountMinor: minor,
        bookingDate,
        category: null,
        itemLabel: label.trim() || null,
        note: null,
    }
    add.mutate(
      { ...payload, idempotencyKey: idem.keyFor(payload) },
      {
        onSuccess: () => {
          announce('Expense saved')
          setAmount('')
          setLabel('')
          setAttemptedDate(null)
          idem.reset()
        },
        onError: (error) => setErr(error instanceof Error ? error.message : 'Could not save entry.'),
      },
    )
  }
  return (
    <form onSubmit={submit} aria-label="Quick expense" className="space-y-1.5">
      <div className="flex items-center gap-2 rounded-panel border border-line bg-surface p-1.5 pl-3">
        <Plus aria-hidden="true" className="size-4 shrink-0 text-ink-soft" />
        <TextInput
          id={amountId}
          aria-label="Amount (MAD)"
          inputMode="decimal"
          placeholder="0.00"
          value={amount}
          disabled={add.isPending}
          onChange={(e) => setAmount(e.target.value)}
          className="!w-24 shrink-0"
        />
        <TextInput
          aria-label="What was it?"
          placeholder="Add an expense…"
          value={label}
          maxLength={120}
          disabled={add.isPending}
          onChange={(e) => setLabel(e.target.value)}
          className="!w-auto min-w-0 flex-1 border-transparent bg-transparent"
        />
        <Button type="submit" size="sm" pending={add.isPending}>Add</Button>
      </div>
      {err ? <p role="alert" className="text-sm text-warn">{err}</p> : null}
    </form>
  )
}

export function MoneyView() {
  const [selectedPeriodId, setSelectedPeriodId] = useState<string | undefined>(undefined)
  const search = useAppSearch()
  const setSearch = useSetSearch()
  const section: MoneySection =
    search.section === 'movements' || search.section === 'obligations' || search.section === 'budget' || search.section === 'close'
      ? search.section
      : 'overview'
  const query = useMoneySummary(search.period??selectedPeriodId)
  const title = MONEY_SECTIONS.find((s) => s.section === section)?.label ?? 'Overview'

  return (
    <div className="mx-auto max-w-[var(--content-wide-width)]">
      <PageHeader title={section === 'overview' ? 'Money' : title}>
        {query.data?.hasPeriod ? (
          query.data.periods.length > 1 ? (
            <Select
              aria-label="Money period"
              value={query.data.period.id}
              onChange={(e) => {setSelectedPeriodId(e.target.value);setSearch({period:undefined,movement:undefined})}}
              className="max-w-full"
            >
              {query.data.periods.map((p) => (
                <option key={p.id} value={p.id}>
                  {periodLabel(p)}
                </option>
              ))}
            </Select>
          ) : (
            <p className="text-xs text-ink-soft tabular-nums">{periodLabel(query.data.period)}</p>
          )
        ) : null}
      </PageHeader>
      {section==='movements'&&search.movement?<SearchedMovement id={search.movement} onClose={()=>setSearch({movement:undefined})}/>:null}

      {/* Phone: compact section switcher, since the sidebar is hidden. */}
      {query.data?.hasPeriod ? (
        <div className="mb-4 min-[760px]:hidden">
          <Select
            aria-label="Money section"
            value={section}
            onChange={(e) => {
              const next = e.target.value as MoneySection
              setSearch({ section: next === 'overview' ? undefined : next })
            }}
            className="w-full"
          >
            {MONEY_SECTIONS.map(({ section: key, label }) => (
              <option key={key} value={key}>
                {key === 'obligations' && query.data?.hasPeriod
                  ? label + ' (' + query.data.pendingObligations.count + ')'
                  : label}
              </option>
            ))}
          </Select>
        </div>
      ) : null}

      {query.isError ? (
        <div role="alert" className="rounded-panel border border-line bg-surface p-4 text-sm">
          Money could not be loaded.{' '}
          <Button variant="quiet" size="sm" onClick={() => void query.refetch()}>Try again</Button>
        </div>
      ) : !query.data ? (
        <p className="py-4 text-sm text-ink-soft">Loading Money...</p>
      ) : !query.data.hasPeriod ? (
        <InitPeriodForm today={query.data.today} />
      ) : (
        <div className="space-y-6">
          {section === 'overview' ? (
            <>
              <div className="grid grid-cols-2 gap-2.5 min-[540px]:grid-cols-4 [&>*]:min-w-0">
                <div className="rounded-panel border border-line bg-surface p-3">
                  <p className="text-xs text-ink-soft">Recorded cash</p>
                  <p className="mt-1 truncate text-lg font-semibold tabular-nums">
                    {query.data.cash.recordedCashMinor === null
                      ? '—'
                      : formatMadMinor(query.data.cash.recordedCashMinor)}
                  </p>
                </div>
                <div className="rounded-panel border border-line bg-surface p-3">
                  <p className="text-xs text-ink-soft">Safe to spend</p>
                  <p className="mt-1 truncate text-lg font-semibold tabular-nums">
                    {query.data.reserves ? formatMadMinor(query.data.reserves.safeFlexibleMinor) : '—'}
                  </p>
                </div>
                <div className="rounded-panel border border-line bg-surface p-3">
                  <p className="truncate text-xs text-ink-soft">
                    Today left
                    {query.data.dailyAllowance.available && query.data.dailyAllowance.allowanceAvailable ? ' (' + query.data.dailyAllowance.daysRemaining + 'd)' : ''}
                  </p>
                  <p className="mt-1 truncate text-lg font-semibold tabular-nums">
                    {query.data.dailyAllowance.available && query.data.dailyAllowance.allowanceAvailable
                      ? formatMadMinor(query.data.dailyAllowance.dailyRemainingMinor)
                      : '—'}
                  </p>
                </div>
                <div className="rounded-panel border border-line bg-surface p-3">
                  <p className="text-xs text-ink-soft">Unpaid bills</p>
                  <p className="mt-1 truncate text-lg font-semibold tabular-nums">
                    {formatMadMinor(query.data.pendingObligations.totalMinor)}
                  </p>
                </div>
              </div>

              <div className="flex items-baseline justify-between gap-3">
                <h2 className="text-lg font-semibold text-ink">Recent spending</h2>
                <Link to="/money" search={{ section: 'movements' }} className="inline-flex min-h-11 items-center text-sm font-medium">
                  See all
                </Link>
              </div>
              <div className="-mt-6">
                <MovementsTab periodId={query.data.period.id} preview={6} />
              </div>
            </>
          ) : null}

          {section === 'movements' ? (
            <>
              <CompactExpenseEntry key={query.data.period.id} periodId={query.data.period.id} defaultDate={query.data.selectedDate} />
              <MovementsTab periodId={query.data.period.id} />
            </>
          ) : null}
          {section === 'obligations' ? <ObligationsTab periodId={query.data.period.id} /> : null}
          {section === 'budget' ? <BudgetCapsTab key={query.data.period.id} data={query.data} /> : null}
          {section === 'close' ? <CloseRolloverTab data={query.data} /> : null}
        </div>
      )}
    </div>
  )
}
