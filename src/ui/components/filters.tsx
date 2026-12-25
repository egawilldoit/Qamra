import { ListFilter } from 'lucide-react'
import { useId, useState } from 'react'
import { DELIVERY_LABEL, KIND_LABEL, SOURCE_LABEL, STATE_LABEL } from '../../domain/labels'
import { DELIVERY_STATES, type ItemKind, type ItemState, PROVIDERS } from '../../domain/types'
import { useProjects } from '../lib/queries'
import { type FilterKey, type Search, useAppSearch, useSetSearch } from '../lib/search'
import { Button, Select, TextInput } from './button'

type Option = { value: string; label: string }

/** Active filters this page offers. Others in the URL are ignored here. */
export function useFilters<K extends FilterKey>(keys: readonly K[]) {
  const search = useAppSearch()
  const setSearch = useSetSearch()
  const values = Object.fromEntries(
    keys.flatMap((key) => (search[key] === undefined ? [] : [[key, search[key]]])),
  ) as Pick<Search, K>
  return {
    values,
    active: Object.keys(values).length > 0,
    clear: () => setSearch(Object.fromEntries(keys.map((key) => [key, undefined]))),
  }
}

function Filter({
  label,
  name,
  options,
  blank = `${label}: all`,
}: {
  label: string
  name: FilterKey
  options: Option[]
  blank?: string | undefined
}) {
  const id = useId()
  const value = useAppSearch()[name] ?? ''
  const setSearch = useSetSearch()
  return (
    <div className="min-w-0 flex-1 basis-32">
      <label htmlFor={id} className="sr-only">
        {label}
      </label>
      <Select
        id={id}
        value={value}
        onChange={(event) => setSearch({ [name]: event.target.value || undefined })}
      >
        <option value="">{blank}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
    </div>
  )
}

export function Filters({
  keys,
  kinds = [],
  states = [],
  blankState,
}: {
  keys: readonly FilterKey[]
  kinds?: readonly ItemKind[]
  states?: readonly ItemState[]
  /** What the list shows while no status is chosen, if that is not every status. */
  blankState?: string
}) {
  const dateId = useId()
  const panelId = useId()
  const { active, clear } = useFilters(keys)
  const [open, setOpen] = useState(active)
  const projects = useProjects()
  const { date } = useAppSearch()
  const setSearch = useSetSearch()
  const options: Record<Exclude<FilterKey, 'date'>, Option[]> = {
    project: [
      ...(projects.data?.data ?? []).map((project) => ({ value: project.id, label: project.name })),
      { value: 'unmapped', label: 'Unmapped' },
    ],
    source: PROVIDERS.map((value) => ({ value, label: SOURCE_LABEL[value] })),
    kind: kinds.map((value) => ({ value, label: KIND_LABEL[value].many })),
    state: states.map((value) => ({ value, label: STATE_LABEL[value] })),
    delivery: DELIVERY_STATES.map((value) => ({ value, label: `Delivery: ${DELIVERY_LABEL[value].toLowerCase()}` })),
  }
  const labels = { project: 'Project', source: 'Source', kind: 'Kind', state: 'Status', delivery: 'Delivery' }
  return (
    <search className="block pb-2" aria-label="Filters">
      <Button variant="quiet" size="sm" aria-expanded={open} aria-controls={panelId} onClick={() => setOpen(!open)}>
        <ListFilter aria-hidden="true" className="size-4" />
        {active ? 'Filters on' : 'Filter'}
      </Button>
      <div id={panelId} className={open ? 'flex flex-wrap items-center gap-2 pt-2' : 'hidden'}>
      {keys.map((key) =>
        key === 'date' ? (
          <div key={key} className="min-w-0 flex-1 basis-36">
            <label htmlFor={dateId} className="sr-only">
              Date
            </label>
            <TextInput
              id={dateId}
              type="date"
              value={date ?? ''}
              onChange={(event) => setSearch({ date: event.target.value || undefined })}
            />
          </div>
        ) : (
          <Filter key={key} name={key} label={labels[key]} options={options[key]} blank={key === 'state' ? blankState : undefined} />
        ),
      )}
      {active ? (
        <Button variant="quiet" size="sm" onClick={clear}>
          Clear
        </Button>
      ) : null}
      </div>
    </search>
  )
}
