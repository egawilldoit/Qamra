import { type ComponentProps, useState } from 'react'
import { useMediaQuery } from '@astryxdesign/core/hooks'
import { DateInput } from '@astryxdesign/core/DateInput'
import { FormLayout } from '@astryxdesign/core/FormLayout'
import { Stack } from '@astryxdesign/core/Stack'
import { TimeInput } from '@astryxdesign/core/TimeInput'
import { type When, timesProblem, withEnd, withStart } from '../../domain/task-times'
import { addDays } from '../../domain/time'
import { Chip } from './button'

type IsoDate = ComponentProps<typeof DateInput>['value']
type IsoTime = ComponentProps<typeof TimeInput>['value']
const TOUCH_HEIGHT = 'pointer-coarse:min-h-11'

/**
 * Start and end of a task. Changing the start keeps the length. onUnreadable tells the form that a field holds
 * text that is no time, because its value is then still the one from before.
 */
export function TimeFields({ when, onChange, onUnreadable, problem }: {
  when: When
  onChange: (when: When) => void
  onUnreadable: (unreadable: boolean) => void
  /** Shown on the field that is empty or wrong. */
  problem: string | null
}) {
  const [bad, setBad] = useState({ start: false, end: false })
  // The system's own time picker on a phone only works in single minutes.
  const touch = useMediaQuery('(pointer: coarse)')
  const report = (field: 'start' | 'end', wrong: boolean) => {
    const next = { ...bad, [field]: wrong }
    setBad(next)
    onUnreadable(next.start || next.end)
  }
  const shared = { hourFormat: '24h', increment: touch ? 1 : 15, size: 'lg', width: '100%', statusVariant: 'detached', controlClassName: TOUCH_HEIGHT } as const
  const error = (shown: boolean) => (problem && shown ? { status: { type: 'error' as const, message: problem } } : {})
  return <div className="grid grid-cols-2 gap-3">
    <TimeInput {...shared} {...error(!when.start)} label="Start" value={(when.start || undefined) as IsoTime}
      onChange={(v) => onChange(withStart(when, v?.slice(0, 5) ?? ''))} onEntryErrorChange={(e) => report('start', e !== null)} />
    <TimeInput {...shared} {...error(Boolean(when.start))} label="End" value={(when.end || undefined) as IsoTime}
      onChange={(v) => onChange(withEnd(when, v?.slice(0, 5) ?? ''))} onEntryErrorChange={(e) => report('end', e !== null)} />
  </div>
}

/** The day, start and end a new task must have. */
export function TaskWhen({ when, today, onChange, onUnreadable, showErrors }: {
  when: When
  today: string
  onChange: (when: When) => void
  onUnreadable: (unreadable: boolean) => void
  showErrors: boolean
}) {
  const [bad, setBad] = useState<Record<'day' | 'times', boolean>>({ day: false, times: false })
  const report = (field: 'day' | 'times', wrong: boolean) => {
    const next = { ...bad, [field]: wrong }
    setBad(next)
    onUnreadable(next.day || next.times)
  }
  const late = when.start && when.end ? timesProblem(when.day || today, when.start, when.end) : null
  const missing = showErrors && (!when.start || !when.end) ? (when.start ? 'Choose an end time.' : 'Choose a start time.') : null
  return <FormLayout defaultOptionality="required">
    <Stack direction="horizontal" wrap="wrap" align="end" gap={1.5}>
      <div className="min-w-0 flex-1 basis-52">
        <DateInput label="Day" size="lg" width="100%" format="date_weekday" weekStartsOn={1} statusVariant="detached" controlClassName={TOUCH_HEIGHT} value={(when.day || undefined) as IsoDate}
          onChange={(v) => onChange({ ...when, day: v ?? '' })} onEntryErrorChange={(e) => report('day', e !== null)}
          {...(showErrors && !when.day ? { status: { type: 'error' as const, message: 'Choose a day.' } } : {})} />
      </div>
      <Stack direction="horizontal" gap={1.5}>
        {([[today, 'Today'], [addDays(today, 1), 'Tomorrow']] as const).map(([day, label]) =>
          <Chip key={label} pressed={when.day === day} className="min-h-9" onClick={() => onChange({ ...when, day })}>{label}</Chip>)}
      </Stack>
    </Stack>
    <TimeFields when={when} onChange={onChange} onUnreadable={(wrong) => report('times', wrong)} problem={late ?? missing} />
  </FormLayout>
}
