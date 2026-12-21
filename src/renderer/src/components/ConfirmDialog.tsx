import { AlertTriangle, HelpCircle } from 'lucide-react'
import { Modal } from './Modal'

interface ConfirmDialogProps {
  open: boolean
  title: string
  description: string
  confirmLabel?: string
  cancelLabel?: string
  tone?: 'danger' | 'default'
  loading?: boolean
  onConfirm: () => void
  onCancel: () => void
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = '确认',
  cancelLabel = '取消',
  tone = 'danger',
  loading = false,
  onConfirm,
  onCancel
}: ConfirmDialogProps): React.JSX.Element | null {
  if (!open) return null
  return (
    <Modal
      title={title}
      onClose={onCancel}
      size="sm"
      busy={loading}
      tone={tone}
      icon={tone === 'danger' ? <AlertTriangle size={22} aria-hidden="true" /> : <HelpCircle size={22} aria-hidden="true" />}
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={loading}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={`btn ${tone === 'danger' ? 'btn-danger' : 'btn-primary'}`}
            onClick={onConfirm}
            disabled={loading}
            data-autofocus={tone === 'danger' ? undefined : ''}
          >
            {loading ? '处理中…' : confirmLabel}
          </button>
        </>
      }
    >
      <p className="confirm-description">{description}</p>
    </Modal>
  )
}
