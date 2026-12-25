import { useNavigate } from '@tanstack/react-router'
import { type FormEvent, useId, useRef, useState } from 'react'
import { SOURCE_LABEL } from '../../domain/labels'
import type { ActionDto, ItemDetailDto, QuestionDto } from '../../shared/api'
import { useAnswer, useItemAction, useQuestion } from '../lib/queries'
import { Button, Field, TextArea } from './button'
import { ConfirmDialog } from './confirm'
import { useAnnounce } from './live-region'
import { ErrorState, SkeletonRows } from './states'

/**
 * One ID per intended write. A retry of the same request keeps its ID, so the
 * source can recognise it. A success or a change of text starts a new one.
 */
export function useRequestId() {
  const current = useRef<string | null>(null)
  return {
    get: () => (current.current ??= crypto.randomUUID()),
    reset: () => {
      current.current = null
    },
  }
}

function Composer({
  action,
  pending,
  onSend,
  onEdit,
  onCancel,
}: {
  action: ActionDto & { input: NonNullable<ActionDto['input']> }
  pending: boolean
  onSend: (text: string) => void
  onEdit: () => void
  onCancel: () => void
}) {
  const id = useId()
  const [text, setText] = useState('')
  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (text.trim()) onSend(text.trim())
  }
  return (
    <form onSubmit={submit} className="space-y-3">
      <Field label={action.input.label} htmlFor={id}>
        <TextArea
          id={id}
          autoFocus
          rows={4}
          value={text}
          maxLength={action.input.maxLength}
          disabled={pending}
          onChange={(event) => {
            setText(event.target.value)
            onEdit()
          }}
        />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" pending={pending} disabled={!text.trim()}>
          {action.label}
        </Button>
        <Button variant="quiet" size="sm" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
      </div>
      {pending && action.id === 'ask' ? (
        <p role="status" className="text-sm text-ink-soft">
          Waiting for the bot, up to 40 seconds.
        </p>
      ) : null}
    </form>
  )
}

type Draft = Record<string, { chosen: string[]; custom: string }>

function QuestionForm({ id, pending }: { id: string; pending: QuestionDto }) {
  const answer = useAnswer()
  const announce = useAnnounce()
  const formId = useId()
  const [draft, setDraft] = useState<Draft>({})
  const entry = (key: string) => draft[key] ?? { chosen: [], custom: '' }
  const change = (key: string, next: Partial<Draft[string]>) =>
    setDraft((all) => ({ ...all, [key]: { ...entry(key), ...next } }))

  const answers: Record<string, string | string[]> = {}
  for (const question of pending.questions) {
    const { chosen, custom } = entry(question.id)
    const own = custom.trim()
    if (question.multiSelect) {
      const all = own ? [...chosen, own] : chosen
      if (all.length > 0) answers[question.id] = all
    } else if (own || chosen[0]) {
      answers[question.id] = own || (chosen[0] ?? '')
    }
  }
  const complete = pending.questions.every((question) => question.required === false || answers[question.id])

  const submit = (event: FormEvent) => {
    event.preventDefault()
    if (!complete) return
    answer.mutate(
      { id, requestId: pending.requestId, answers },
      { onSuccess: () => announce('Answer sent') },
    )
  }
  if (answer.isSuccess) {
    return (
      <p role="status" className="text-sm">
        Answer sent. The thread updates here within a minute.
      </p>
    )
  }
  return (
    <form onSubmit={submit} className="space-y-5">
      {pending.questions.map((question) => {
        const { chosen, custom } = entry(question.id)
        const type = question.multiSelect ? 'checkbox' : 'radio'
        return (
          <fieldset key={question.id} disabled={answer.isPending} className="min-w-0 space-y-2">
            <legend className="whitespace-pre-wrap break-words text-base font-medium">{question.question}</legend>
            {question.options.map((option) => {
              const value = option.value ?? option.label
              return (
                <label key={value} className="flex min-h-11 cursor-pointer items-start gap-3 py-2">
                  <input
                    type={type}
                    name={`${formId}-${question.id}`}
                    checked={chosen.includes(value)}
                    onChange={(event) =>
                      change(question.id, {
                        chosen: !question.multiSelect
                          ? [value]
                          : event.target.checked
                            ? [...chosen, value]
                            : chosen.filter((other) => other !== value),
                        ...(question.multiSelect ? {} : { custom: '' }),
                      })
                    }
                    className="mt-0.5 size-5 shrink-0 accent-accent"
                  />
                  <span className="min-w-0 break-words text-sm">
                    <span className="font-medium">{option.label}</span>
                    {option.description && option.description !== option.label ? (
                      <span className="block text-ink-soft">{option.description}</span>
                    ) : null}
                  </span>
                </label>
              )
            })}
            {question.allowCustomAnswer === false ? null : (
              <Field
                label={question.options.length > 0 ? 'Or write your own answer' : 'Your answer'}
                htmlFor={`${formId}-${question.id}-own`}
              >
                <TextArea
                  id={`${formId}-${question.id}-own`}
                  rows={2}
                  maxLength={8000}
                  value={custom}
                  onChange={(event) =>
                    change(question.id, {
                      custom: event.target.value,
                      ...(question.multiSelect ? {} : { chosen: [] }),
                    })
                  }
                />
              </Field>
            )}
          </fieldset>
        )
      })}
      <Button type="submit" size="sm" pending={answer.isPending} disabled={!complete}>
        Send answer
      </Button>
      {answer.isError ? <ErrorState error={answer.error} /> : null}
    </form>
  )
}

function Question({ id }: { id: string }) {
  const query = useQuestion(id)
  return (
    <section aria-label="Question from the agent" className="border-y border-line py-4">
      {query.data?.question ? (
        // A new question starts with an empty form.
        <QuestionForm key={query.data.question.requestId} id={id} pending={query.data.question} />
      ) : query.data ? (
        <p className="text-sm text-ink-soft">
          No question is open now. If the agent asks for a permission, approve it in T3 Code.
        </p>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <SkeletonRows rows={2} />
      )}
    </section>
  )
}

/** `chat` leaves the text action to the message box under the conversation. */
export function ItemActions({ detail, chat = false }: { detail: ItemDetailDto; chat?: boolean }) {
  const { item, asksQuestion, needsAccess } = detail
  const actions = chat ? detail.actions.filter((action) => !action.input) : detail.actions
  const run = useItemAction()
  const announce = useAnnounce()
  const navigate = useNavigate()
  const request = useRequestId()
  const [open, setOpen] = useState<string | null>(null)
  const [confirming, setConfirming] = useState<ActionDto | null>(null)
  const writing = actions.find((action) => action.id === open)

  const start = (action: ActionDto, text?: string) =>
    run.mutate(
      { id: item.id, action: action.id, requestId: request.get(), ...(text ? { text } : {}) },
      {
        onSuccess: () => {
          request.reset()
          setOpen(null)
          announce(`${action.label}: done`)
        },
      },
    )
  const press = (action: ActionDto) => {
    // A failed action keeps its ID only when the same one is tried again.
    if (run.variables?.action !== action.id) request.reset()
    run.reset()
    if (action.input) setOpen(action.id)
    else if (action.confirm) setConfirming(action)
    else start(action)
  }

  return (
    <div className="space-y-4">
      {asksQuestion ? <Question id={item.id} /> : null}
      {writing?.input ? (
        <Composer
          key={writing.id}
          action={{ ...writing, input: writing.input }}
          pending={run.isPending}
          onSend={(text) => start(writing, text)}
          onEdit={request.reset}
          onCancel={() => setOpen(null)}
        />
      ) : actions.length > 0 ? (
        <div role="group" aria-label={`Actions in ${SOURCE_LABEL[item.source]}`} className="flex flex-wrap gap-2">
          {actions.map((action, index) => (
            <Button
              key={action.id}
              size="sm"
              variant={index === 0 && !asksQuestion && !chat ? 'primary' : 'quiet'}
              disabled={run.isPending}
              pending={run.isPending && run.variables.action === action.id}
              onClick={() => press(action)}
            >
              {action.label}
            </Button>
          ))}
        </div>
      ) : null}
      {run.isSuccess ? (
        run.data.reply ? (
          <section aria-label="Answer" className="rounded-panel border border-line bg-surface p-3">
            <p className="whitespace-pre-wrap break-words text-sm">{run.data.reply}</p>
            <p className="mt-2 text-xs text-ink-soft">Not stored in Qamra. It is gone when you leave this item.</p>
          </section>
        ) : (
          <p role="status" className="text-sm text-ink-soft">
            {SOURCE_LABEL[item.source]} accepted this. The status here follows shortly.
          </p>
        )
      ) : null}
      {run.isError ? <ErrorState error={run.error} /> : null}
      {needsAccess ? (
        <p className="flex flex-wrap items-center gap-x-3 text-sm text-ink-soft">
          Some actions need more access to {SOURCE_LABEL[item.source]}.
          <Button variant="quiet" size="sm" onClick={() => void navigate({ to: '/settings/connections' })}>
            Open Connections
          </Button>
        </p>
      ) : null}
      <ConfirmDialog
        open={confirming !== null}
        onOpenChange={(next) => {
          if (!next) setConfirming(null)
        }}
        title={`${confirming?.label ?? ''}?`}
        description={confirming?.confirm}
        confirmLabel={confirming?.label ?? ''}
        tone="primary"
        onConfirm={() => {
          if (confirming) start(confirming)
        }}
      />
    </div>
  )
}
