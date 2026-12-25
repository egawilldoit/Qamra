import type { ReactNode } from 'react'
import { AlertDialog } from 'radix-ui'
import { Button } from './button'

export type ConfirmDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description?: ReactNode
  confirmLabel: string
  cancelLabel?: string
  onConfirm: () => void
  pending?: boolean
  tone?: 'danger' | 'primary'
}

export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  cancelLabel = 'Cancel',
  onConfirm,
  pending = false,
  tone = 'danger',
}: ConfirmDialogProps) {
  return (
    <AlertDialog.Root open={open} onOpenChange={onOpenChange}>
      <AlertDialog.Portal>
        <AlertDialog.Overlay className="fixed inset-0 z-40 bg-rail/60 transition-opacity duration-[160ms] ease-out data-[state=closed]:opacity-0 data-[state=open]:opacity-100" />
        <AlertDialog.Content className="fixed left-1/2 top-1/2 z-50 w-[calc(100vw_-_2rem)] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-panel border border-line bg-surface p-5 text-ink shadow-overlay transition-opacity duration-[160ms] ease-out data-[state=closed]:opacity-0 data-[state=open]:opacity-100">
          <AlertDialog.Title className="text-lg font-semibold text-ink">
            {title}
          </AlertDialog.Title>
          <AlertDialog.Description
            className={description ? 'mt-2 text-sm text-ink-soft' : 'sr-only'}
          >
            {description ?? title}
          </AlertDialog.Description>
          <div className="mt-5 flex flex-wrap justify-end gap-2">
            <AlertDialog.Cancel asChild>
              <Button variant="quiet" size="sm">
                {cancelLabel}
              </Button>
            </AlertDialog.Cancel>
            <AlertDialog.Action asChild>
              <Button
                variant={tone === 'danger' ? 'danger' : 'primary'}
                size="sm"
                pending={pending}
                onClick={onConfirm}
              >
                {confirmLabel}
              </Button>
            </AlertDialog.Action>
          </div>
        </AlertDialog.Content>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  )
}
