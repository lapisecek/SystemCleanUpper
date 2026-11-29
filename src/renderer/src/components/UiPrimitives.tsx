import React from 'react'
import { AlertTriangle, CheckCircle2, Info, Loader2, ShieldAlert, X } from 'lucide-react'
import type { DeleteMode, ProgressEvent, RiskTier } from '@shared/types'
import { formatBytes, formatCount } from '@shared/format'

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'amber'
  size?: 'sm' | 'md' | 'lg'
  loading?: boolean
}

export const Button: React.FC<ButtonProps> = ({
  variant = 'secondary',
  size = 'md',
  loading = false,
  disabled,
  className = '',
  children,
  ...rest
}) => {
  const base =
    'inline-flex items-center justify-center gap-2 font-medium tracking-[-0.01em] rounded-[6px] transition-colors cursor-pointer select-none disabled:opacity-40 disabled:cursor-not-allowed whitespace-nowrap'
  const sizes = {
    sm: 'h-7 px-2.5 text-[12px]',
    md: 'h-9 px-4 text-[13px]',
    lg: 'h-10 px-5 text-[14px]'
  }
  const variants = {
    primary: 'bg-[#ece8df] text-[#040404] hover:bg-[#faf8f9] border border-[#ece8df]',
    secondary: 'bg-[#121311] text-[#faf8f9] border border-[#32322f] hover:border-[#5a5a54] hover:bg-[#181916]',
    ghost: 'bg-transparent text-[#d6d6d5] hover:text-[#faf8f9] hover:bg-[#181916] border border-transparent',
    danger: 'bg-[#1a1110] text-[#f29182] border border-[#5e2d26] hover:bg-[#2a1715] hover:border-[#8a3f34]',
    amber: 'bg-[#272216] text-[#f0c45a] border border-[#5b4b24] hover:bg-[#332b1a] hover:border-[#8a7033]'
  }

  return (
    <button
      disabled={disabled || loading}
      className={`${base} ${sizes[size]} ${variants[variant]} ${className}`}
      {...rest}
    >
      {loading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
      {children}
    </button>
  )
}

export const SurfaceCard: React.FC<{
  children: React.ReactNode
  className?: string
  highlighted?: boolean
}> = ({ children, className = '', highlighted = false }) => (
  <div
    className={`bg-[#121311] rounded-[8px] overflow-hidden border ${
      highlighted ? 'border-[#3d3522]' : 'border-[#232321]'
    } ${className}`}
  >
    {children}
  </div>
)

export const SectionHeader: React.FC<{
  title: string
  subtitle: string
  actions?: React.ReactNode
}> = ({ title, subtitle, actions }) => (
  <div className="flex flex-wrap items-end justify-between gap-4 pb-5 border-b border-[#232321]">
    <div>
      <h1 className="text-[26px] font-medium tracking-[-0.025em] text-[#faf8f9] leading-tight">{title}</h1>
      <p className="text-[13px] text-[#a6a6a1] mt-1">{subtitle}</p>
    </div>
    {actions && <div className="flex items-center gap-2.5 flex-wrap">{actions}</div>}
  </div>
)

export const RiskBadge: React.FC<{ risk: RiskTier; elevated?: boolean }> = ({ risk, elevated }) => {
  const styles: Record<RiskTier, string> = {
    safe: 'text-[#8ec79b] border-[#26382b] bg-[#121c15]',
    moderate: 'text-[#f0c45a] border-[#453a1d] bg-[#1e1a10]',
    elevated: 'text-[#f29182] border-[#4d2722] bg-[#1c1110]'
  }
  const labels: Record<RiskTier, string> = {
    safe: 'Safe',
    moderate: 'Review',
    elevated: 'System'
  }
  return (
    <span className="inline-flex items-center gap-1.5">
      <span className={`px-1.5 py-0.5 text-[11px] font-medium border rounded-[4px] uppercase tracking-wider ${styles[risk]}`}>
        {labels[risk]}
      </span>
      {elevated && (
        <span className="px-1.5 py-0.5 text-[11px] font-medium border rounded-[4px] border-[#353532] bg-[#171815] text-[#d6d6d5] uppercase tracking-wider">
          Admin
        </span>
      )}
    </span>
  )
}

export const SegmentedTabs: React.FC<{
  tabs: Array<{ id: string; label: string; count?: number }>
  activeId: string
  onChange: (id: string) => void
}> = ({ tabs, activeId, onChange }) => (
  <div className="inline-flex flex-wrap border border-[#232321] bg-[#0e0f0d] rounded-[6px] overflow-hidden">
    {tabs.map((t) => {
      const active = t.id === activeId
      return (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          className={`px-3.5 py-2 text-[13px] font-medium transition-colors cursor-pointer flex items-center gap-2 border-r last:border-r-0 border-[#232321] ${
            active
              ? 'bg-[#1a1b18] text-[#f0c45a] shadow-[inset_0_-2px_0_0_#f0c45a]'
              : 'text-[#a6a6a1] hover:text-[#faf8f9] hover:bg-[#141512]'
          }`}
        >
          <span>{t.label}</span>
          {typeof t.count === 'number' && (
            <span
              className={`text-[11px] tabular-nums px-1.5 py-0.25 rounded-[4px] ${
                active ? 'bg-[#272216] text-[#f0c45a]' : 'bg-[#191a17] text-[#a6a6a1]'
              }`}
            >
              {t.count}
            </span>
          )}
        </button>
      )
    })}
  </div>
)

export const ModeSelector: React.FC<{
  value: DeleteMode
  onChange: (m: DeleteMode) => void
  allowPermanent?: boolean
}> = ({ value, onChange, allowPermanent = true }) => {
  const opts: Array<{ id: DeleteMode; label: string }> = [
    { id: 'quarantine', label: 'Quarantine' },
    { id: 'recycle', label: 'Recycle Bin' },
    ...(allowPermanent ? [{ id: 'permanent' as DeleteMode, label: 'Permanent' }] : [])
  ]
  return (
    <div className="inline-flex shrink-0 border border-[#32322f] bg-[#0a0a09] rounded-[6px] overflow-hidden">
      {opts.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => onChange(o.id)}
          className={`px-2.5 h-8 text-[12px] font-medium whitespace-nowrap cursor-pointer transition-colors border-r last:border-r-0 border-[#232321] ${
            value === o.id
              ? 'bg-[#ece8df] text-[#040404]'
              : 'text-[#a6a6a1] hover:text-[#faf8f9] hover:bg-[#181916]'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

function getOperationMeta(op?: ProgressEvent['operation']): { label: string; toneClass: string; barClass: string } {
  switch (op) {
    case 'delete':
      return {
        label: 'Deleting',
        toneClass: 'text-[#f29182] bg-[#1c1110] border-[#4d2722]',
        barClass: 'bg-[#f0c45a]'
      }
    case 'quarantine':
      return {
        label: 'Quarantining',
        toneClass: 'text-[#f0c45a] bg-[#272216] border-[#4d3f1d]',
        barClass: 'bg-[#f0c45a]'
      }
    case 'recycle':
      return {
        label: 'Recycling',
        toneClass: 'text-[#f0c45a] bg-[#272216] border-[#4d3f1d]',
        barClass: 'bg-[#f0c45a]'
      }
    case 'restore':
      return {
        label: 'Restoring',
        toneClass: 'text-[#8ec79b] bg-[#121c15] border-[#26382b]',
        barClass: 'bg-[#8ec79b]'
      }
    case 'system':
      return {
        label: 'System',
        toneClass: 'text-[#f0c45a] bg-[#272216] border-[#4d3f1d]',
        barClass: 'bg-[#f0c45a]'
      }
    case 'loading':
      return {
        label: 'Loading',
        toneClass: 'text-[#d6d6d5] bg-[#171815] border-[#2f2f2c]',
        barClass: 'bg-[#ece8df]'
      }
    default:
      return {
        label: 'Scanning',
        toneClass: 'text-[#f0c45a] bg-[#272216] border-[#4d3f1d]',
        barClass: 'bg-[#f0c45a]'
      }
  }
}

export const GlobalActivityBar: React.FC<{
  progress: ProgressEvent
  onCancel?: () => void
}> = ({ progress, onCancel }) => {
  const meta = getOperationMeta(progress.operation)
  const isDeterminate = typeof progress.percent === 'number' && Number.isFinite(progress.percent)
  const clampedPct = isDeterminate ? Math.min(100, Math.max(1, Math.round(progress.percent!))) : 0
  const isDeletion =
    progress.operation === 'delete' || progress.operation === 'quarantine' || progress.operation === 'recycle'

  return (
    <div className="shrink-0 bg-[#121311] border-b border-[#2b2922] px-6 py-2.5">
      <div className="max-w-[1260px] mx-auto space-y-2">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0 flex items-center gap-2.5 flex-1">
            <Loader2 className="w-3.5 h-3.5 text-[#f0c45a] animate-spin shrink-0" />
            <span
              className={`px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider border rounded-[4px] shrink-0 ${meta.toneClass}`}
            >
              {meta.label}
            </span>
            <span className="text-[13px] font-medium text-[#faf8f9] truncate">{progress.phase}</span>
            {progress.currentPath && (
              <span className="hidden xl:inline text-[11px] font-mono text-[#8a8a85] truncate max-w-[380px]">
                {progress.currentPath}
              </span>
            )}
          </div>

          <div className="flex items-center gap-3.5 shrink-0 text-[12px] tabular-nums">
            {typeof progress.bytesFound === 'number' && progress.bytesFound > 0 && (
              <span className="text-[#e5e5e4]">
                {isDeletion ? 'Freed ' : 'Found '}
                <strong className="font-medium text-[#f0c45a]">{formatBytes(progress.bytesFound)}</strong>
                {typeof progress.bytesTotal === 'number' && progress.bytesTotal > 0 && (
                  <span className="text-[#8a8a85]"> / {formatBytes(progress.bytesTotal)}</span>
                )}
              </span>
            )}
            {typeof progress.filesScanned === 'number' && progress.filesScanned > 0 && (
              <span className="text-[#a6a6a1]">
                {formatCount(progress.filesScanned)} {isDeletion ? 'removed' : 'items'}
              </span>
            )}
            {isDeterminate && (
              <span className="text-[#faf8f9] font-medium w-9 text-right">{clampedPct}%</span>
            )}
            {progress.cancellable && onCancel && (
              <Button variant="secondary" size="sm" onClick={onCancel}>
                Cancel
              </Button>
            )}
          </div>
        </div>

        {/* Sleek minimalist progress track (determinate OR sliding indeterminate) */}
        <div className="h-[3px] w-full bg-[#222320] rounded-full overflow-hidden">
          {isDeterminate ? (
            <div
              className={`h-full rounded-full transition-all duration-150 ${meta.barClass}`}
              style={{ width: `${clampedPct}%` }}
            />
          ) : (
            <div className={`h-full rounded-full scu-indeterminate-bar ${meta.barClass}`} />
          )}
        </div>
      </div>
    </div>
  )
}

export const ProgressBanner: React.FC<{
  progress: ProgressEvent
  onCancel?: () => void
}> = ({ progress, onCancel }) => {
  const meta = getOperationMeta(progress.operation)
  const isDeterminate = typeof progress.percent === 'number' && Number.isFinite(progress.percent)
  const clampedPct = isDeterminate ? Math.min(100, Math.max(1, Math.round(progress.percent!))) : 0
  const isDeletion =
    progress.operation === 'delete' || progress.operation === 'quarantine' || progress.operation === 'recycle'

  return (
    <div className="bg-[#121311] border border-[#3d3522] rounded-[8px] px-4 py-3 flex items-center justify-between gap-4">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2.5">
          <Loader2 className="w-4 h-4 text-[#f0c45a] animate-spin shrink-0" />
          <span
            className={`px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wider border rounded-[4px] shrink-0 ${meta.toneClass}`}
          >
            {meta.label}
          </span>
          <span className="text-[13px] font-medium text-[#faf8f9] truncate">{progress.phase}</span>
          {isDeterminate && (
            <span className="text-[12px] text-[#f0c45a] tabular-nums ml-auto">{clampedPct}%</span>
          )}
        </div>
        <div className="mt-1.5 flex items-center gap-4 text-[12px] text-[#a6a6a1] tabular-nums">
          {typeof progress.bytesFound === 'number' && progress.bytesFound > 0 && (
            <span>
              {isDeletion ? 'Reclaimed: ' : 'Found: '}
              {formatBytes(progress.bytesFound)}
            </span>
          )}
          {typeof progress.filesScanned === 'number' && progress.filesScanned > 0 && (
            <span>
              {isDeletion ? 'Processed: ' : 'Scanned: '}
              {formatCount(progress.filesScanned)} items
            </span>
          )}
          {progress.currentPath && (
            <span className="truncate max-w-[520px] font-mono text-[11px] text-[#8a8a85]">{progress.currentPath}</span>
          )}
        </div>
        <div className="mt-2 h-[3px] w-full bg-[#232321] rounded-full overflow-hidden">
          {isDeterminate ? (
            <div
              className={`h-full rounded-full transition-all duration-150 ${meta.barClass}`}
              style={{ width: `${clampedPct}%` }}
            />
          ) : (
            <div className={`h-full rounded-full scu-indeterminate-bar ${meta.barClass}`} />
          )}
        </div>
      </div>
      {progress.cancellable !== false && onCancel && (
        <Button variant="secondary" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      )}
    </div>
  )
}

export const SkeletonLine: React.FC<{ className?: string }> = ({ className = 'h-4 w-32' }) => (
  <div className={`scu-skeleton ${className}`} />
)

export const LoadingPlaceholderCard: React.FC<{
  title: string
  subtitle?: string
  rows?: number
}> = ({ title, subtitle, rows = 5 }) => (
  <div className="bg-[#121311] border border-[#232321] rounded-[8px] overflow-hidden">
    <div className="px-5 py-4 border-b border-[#1d1e1b] flex items-center justify-between gap-4">
      <div className="flex items-center gap-2.5">
        <Loader2 className="w-4 h-4 text-[#f0c45a] animate-spin shrink-0" />
        <div>
          <div className="text-[13px] font-medium text-[#faf8f9]">{title}</div>
          {subtitle && <div className="text-[12px] text-[#a6a6a1] mt-0.5">{subtitle}</div>}
        </div>
      </div>
      <div className="w-24 h-[3px] bg-[#222320] rounded-full overflow-hidden">
        <div className="h-full rounded-full bg-[#f0c45a] scu-indeterminate-bar" />
      </div>
    </div>
    <div className="divide-y divide-[#1a1b18]">
      {Array.from({ length: rows }).map((_, i) => (
        <div key={i} className="px-5 py-3.5 flex items-center justify-between gap-6">
          <div className="space-y-2 flex-1">
            <SkeletonLine className={`h-3.5 ${i % 2 === 0 ? 'w-52' : 'w-40'}`} />
            <SkeletonLine className={`h-2.5 ${i % 2 === 0 ? 'w-80' : 'w-64'}`} />
          </div>
          <SkeletonLine className="h-4 w-16 shrink-0" />
        </div>
      ))}
    </div>
  </div>
)

export const EmptyState: React.FC<{
  icon: React.ReactNode
  title: string
  description: string
  action?: React.ReactNode
}> = ({ icon, title, description, action }) => (
  <div className="bg-[#121311] border border-[#232321] rounded-[8px] py-14 px-6 flex flex-col items-center justify-center text-center">
    <div className="w-10 h-10 border border-[#2a2a27] rounded-[8px] bg-[#0e0f0d] flex items-center justify-center text-[#a6a6a1] mb-4">
      {icon}
    </div>
    <h3 className="text-[15px] font-medium text-[#faf8f9]">{title}</h3>
    <p className="text-[13px] text-[#a6a6a1] mt-1.5 max-w-[460px]">{description}</p>
    {action && <div className="mt-5">{action}</div>}
  </div>
)

export interface ConfirmDialogState {
  title: string
  description: string
  confirmLabel: string
  danger?: boolean
  details?: string[]
  onConfirm: () => Promise<void> | void
}

export const ConfirmModal: React.FC<{
  state: ConfirmDialogState | null
  onClose: () => void
}> = ({ state, onClose }) => {
  if (!state) return null

  const handleConfirm = (): void => {
    const action = state.onConfirm
    // Close modal immediately so the global live deletion/cleanup progress bar is unobstructed
    onClose()
    Promise.resolve(action()).catch(() => {})
  }

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-6">
      <div className="bg-[#121311] border border-[#353532] rounded-[10px] overflow-hidden w-full max-w-[520px] shadow-2xl">
        <div className="px-5 py-4 border-b border-[#232321] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            {state.danger ? (
              <ShieldAlert className="w-4 h-4 text-[#e26d5c]" />
            ) : (
              <AlertTriangle className="w-4 h-4 text-[#f0c45a]" />
            )}
            <h2 className="text-[15px] font-medium text-[#faf8f9]">{state.title}</h2>
          </div>
          <button
            onClick={onClose}
            className="text-[#a6a6a1] hover:text-[#faf8f9] p-1 rounded-[4px] cursor-pointer"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 py-4 space-y-3">
          <p className="text-[13px] text-[#e5e5e4] leading-relaxed">{state.description}</p>
          {state.details && state.details.length > 0 && (
            <div className="bg-[#0a0a09] border border-[#232321] rounded-[6px] p-3 max-h-[160px] overflow-y-auto space-y-1">
              {state.details.map((line, i) => (
                <div key={i} className="text-[12px] text-[#a6a6a1] font-mono truncate">
                  {line}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-[#232321] flex items-center justify-end gap-2.5 bg-[#0e0f0d]">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button variant={state.danger ? 'danger' : 'primary'} onClick={handleConfirm}>
            {state.confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}

export interface ToastMessage {
  id: string
  tone: 'success' | 'warning' | 'error' | 'info'
  title: string
  detail?: string
}

export const ToastStack: React.FC<{
  toasts: ToastMessage[]
  onDismiss: (id: string) => void
}> = ({ toasts, onDismiss }) => {
  if (toasts.length === 0) return null
  return (
    <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2 max-w-[400px]">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`bg-[#121311] border rounded-[8px] px-4 py-3 flex items-start gap-3 shadow-xl ${
            t.tone === 'error'
              ? 'border-[#6e322a]'
              : t.tone === 'warning'
                ? 'border-[#5c4b23]'
                : t.tone === 'success'
                  ? 'border-[#2f4a36]'
                  : 'border-[#353532]'
          }`}
        >
          {t.tone === 'success' && <CheckCircle2 className="w-4 h-4 text-[#8ec79b] mt-0.5 shrink-0" />}
          {t.tone === 'warning' && <AlertTriangle className="w-4 h-4 text-[#f0c45a] mt-0.5 shrink-0" />}
          {t.tone === 'error' && <ShieldAlert className="w-4 h-4 text-[#e26d5c] mt-0.5 shrink-0" />}
          {t.tone === 'info' && <Info className="w-4 h-4 text-[#ece8df] mt-0.5 shrink-0" />}
          <div className="min-w-0 flex-1">
            <div className="text-[13px] font-medium text-[#faf8f9]">{t.title}</div>
            {t.detail && <div className="text-[12px] text-[#a6a6a1] mt-0.5 break-words">{t.detail}</div>}
          </div>
          <button
            onClick={() => onDismiss(t.id)}
            className="text-[#a6a6a1] hover:text-[#faf8f9] cursor-pointer"
            aria-label="Dismiss"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  )
}
