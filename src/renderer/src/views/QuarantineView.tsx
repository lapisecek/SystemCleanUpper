import React, { useState } from 'react'
import {
  Archive,
  Download,
  ExternalLink,
  History,
  RotateCcw,
  Shield,
  Trash2
} from 'lucide-react'
import type { AuditLogEntry, QuarantineRecord } from '@shared/types'
import { formatBytes, formatDateTime, formatDuration } from '@shared/format'
import { Button, EmptyState, SectionHeader, SegmentedTabs, SurfaceCard } from '../components/UiPrimitives'

interface QuarantineViewProps {
  records: QuarantineRecord[]
  vaultPath: string
  logs: AuditLogEntry[]
  autoExpireDays: number
  busy?: boolean
  onRestore: (record: QuarantineRecord) => void
  onPurge: (record: QuarantineRecord) => void
  onPurgeExpired: () => void
  onPurgeAll: () => void
  onCreateRestorePoint: () => void
  onExportAudit: (format: 'json' | 'csv') => void
  onClearLogs: () => void
}

export const QuarantineView: React.FC<QuarantineViewProps> = ({
  records,
  vaultPath,
  logs,
  autoExpireDays,
  busy = false,
  onRestore,
  onPurge,
  onPurgeExpired,
  onPurgeAll,
  onCreateRestorePoint,
  onExportAudit,
  onClearLogs
}) => {
  const [tab, setTab] = useState<'vault' | 'logs'>('vault')
  const totalVaultBytes = records.reduce((s, r) => s + r.sizeBytes, 0)

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Quarantine Vault & Audit Trail"
        subtitle="Zero-regret Scream-Test recovery vault for quarantined AppData, Windows Installer patches, and duplicate files — plus full exportable cleanup history."
        actions={
          <>
            <Button variant="secondary" onClick={onCreateRestorePoint} disabled={busy}>
              <Shield className="w-3.5 h-3.5" />
              Create Restore Point
            </Button>
            {tab === 'vault' && records.length > 0 && (
              <>
                <Button variant="secondary" onClick={onPurgeExpired} disabled={busy}>
                  Purge &gt;{autoExpireDays}d Old
                </Button>
                <Button variant="danger" onClick={onPurgeAll} disabled={busy}>
                  <Trash2 className="w-3.5 h-3.5" />
                  Empty Vault ({formatBytes(totalVaultBytes)})
                </Button>
              </>
            )}
            {tab === 'logs' && logs.length > 0 && (
              <>
                <Button variant="secondary" onClick={() => onExportAudit('csv')}>
                  <Download className="w-3.5 h-3.5" />
                  Export CSV
                </Button>
                <Button variant="secondary" onClick={() => onExportAudit('json')}>
                  <Download className="w-3.5 h-3.5" />
                  Export JSON
                </Button>
              </>
            )}
          </>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedTabs
          activeId={tab}
          onChange={(id) => setTab(id as typeof tab)}
          tabs={[
            { id: 'vault', label: 'Quarantine Vault', count: records.length },
            { id: 'logs', label: 'Audit History', count: logs.length }
          ]}
        />
        {vaultPath && (
          <button
            onClick={() => window.systemCleaner.system.revealPath(vaultPath)}
            className="text-[12px] font-mono text-[#a6a6a1] hover:text-[#f0c45a] flex items-center gap-1.5 cursor-pointer"
          >
            <span>Vault: {vaultPath}</span>
            <ExternalLink className="w-3 h-3" />
          </button>
        )}
      </div>

      {tab === 'vault' && (
        <>
          {records.length === 0 ? (
            <EmptyState
              icon={<Archive className="w-5 h-5" />}
              title="Quarantine Vault is empty"
              description="When you quarantine orphaned AppData folders, Windows Installer .msi/.msp files, or duplicate files, they are held safely here for instant 1-click restoration until you choose to permanently purge them."
            />
          ) : (
            <SurfaceCard className="divide-y divide-[#1d1e1b]">
              {records.map((rec) => (
                <div key={rec.id} className="px-4 py-3 flex items-center justify-between gap-4 hover:bg-[#181916]">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-[13px] font-medium text-[#faf8f9]">
                        {rec.originalPath.split('\\').pop() || rec.originalPath}
                      </span>
                      <span className="text-[10px] uppercase px-1.5 py-0.5 bg-[#272216] text-[#f0c45a] border border-[#453a1d]">
                        {rec.category}
                      </span>
                      <span className="text-[11px] text-[#a6a6a1]">{formatDateTime(rec.createdAt)}</span>
                    </div>
                    <div className="text-[11px] font-mono text-[#a6a6a1] truncate mt-0.5">
                      Original: {rec.originalPath}
                    </div>
                    <div className="text-[11px] text-[#8a8a85] mt-0.5">{rec.reason}</div>
                  </div>
                  <div className="text-right tabular-nums shrink-0 mr-2">
                    <div className="text-[14px] font-medium text-[#faf8f9]">{formatBytes(rec.sizeBytes)}</div>
                    <div className="text-[11px] text-[#a6a6a1]">{rec.isDir ? 'Directory' : 'File'}</div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Button variant="primary" size="sm" onClick={() => onRestore(rec)}>
                      <RotateCcw className="w-3.5 h-3.5" />
                      Restore
                    </Button>
                    <Button variant="danger" size="sm" onClick={() => onPurge(rec)}>
                      <Trash2 className="w-3.5 h-3.5" />
                      Purge
                    </Button>
                  </div>
                </div>
              ))}
            </SurfaceCard>
          )}
        </>
      )}

      {tab === 'logs' && (
        <>
          {logs.length === 0 ? (
            <EmptyState
              icon={<History className="w-5 h-5" />}
              title="No audit records yet"
              description="Every cleanup, quarantine, restore, and deep-system action is recorded with exact timestamps, modes, and reclaimed byte counts."
            />
          ) : (
            <SurfaceCard>
              <div className="px-4 py-2.5 bg-[#151613] border-b border-[#232321] flex items-center justify-between text-[12px]">
                <span className="text-[#a6a6a1]">{logs.length} recorded sessions</span>
                <Button variant="ghost" size="sm" onClick={onClearLogs}>
                  Clear Log History
                </Button>
              </div>
              <div className="divide-y divide-[#1d1e1b] max-h-[540px] overflow-y-auto">
                {logs.map((log) => (
                  <div key={log.id} className="px-4 py-3 flex items-center justify-between gap-4 text-[13px]">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-medium text-[#faf8f9]">{log.action}</span>
                        <span className="text-[10px] uppercase px-1.5 py-0.5 border border-[#2d2d2a] text-[#a6a6a1]">
                          {log.mode}
                        </span>
                        {log.dryRun && (
                          <span className="text-[10px] uppercase px-1.5 py-0.5 bg-[#272216] text-[#f0c45a] border border-[#453a1d]">
                            Dry Run
                          </span>
                        )}
                      </div>
                      <div className="text-[12px] text-[#a6a6a1] mt-0.5">{log.summary}</div>
                    </div>
                    <div className="text-right tabular-nums shrink-0">
                      <div className="font-medium text-[#f0c45a]">{formatBytes(log.bytesReclaimed)}</div>
                      <div className="text-[11px] text-[#a6a6a1]">
                        {formatDateTime(log.timestamp)} · {formatDuration(log.durationMs)}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </SurfaceCard>
          )}
        </>
      )}
    </div>
  )
}
