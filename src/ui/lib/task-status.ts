export type NativeTaskStatus = 'todo' | 'in_progress' | 'review' | 'done' | 'blocked' | 'canceled'

export const STATUS_LABEL: Record<NativeTaskStatus, string> = {
  todo: 'To do',
  in_progress: 'In progress',
  review: 'Review',
  done: 'Done',
  blocked: 'Blocked',
  canceled: 'Canceled',
}
