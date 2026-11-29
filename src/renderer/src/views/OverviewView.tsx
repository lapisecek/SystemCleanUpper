import React from 'react'
import {
  ArrowRight,
  Cpu,
  FolderSearch,
  HardDrive,
  Layers,
  Play,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2
} from 'lucide-react'
import type {
  AuditLogEntry,
  DeepSystemStatus,
  JunkScanResult,
  NavSection,
  OrphanScanResult,
  ProgressEvent,
  SystemOverview
} from '@shared/types'
import { formatBytes, formatCount, formatDateTime, formatDuration } from '@shared/format'
import { Button, SectionHeader, SkeletonLine, SurfaceCard } from '../components/UiPrimitives'

interface OverviewViewProps {
  overview: SystemOverview | null
  initialLoading: boolean
  junkResult: JunkScanResult | null
  orphanResult: OrphanScanResult | null
  deepStatus: DeepSystemStatus | null
  recentLogs: AuditLogEntry[]
  scanning: boolean
  dryRun: boolean
  onRunSmartAudit: () => void
  onSmartCleanSafe: () => void
  onRefreshOverview: () => void
  onNavigate: (section: NavSection) => void
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  overview,
  initialLoading,
  junkResult,
  orphanResult,
  deepStatus,
  recentLogs,
  scanning,
  dryRun,
  onRunSmartAudit,
  onSmartCleanSafe,
  onRefreshOverview,
  onNavigate
}) => {
  const safeJunkBytes = junkResult?.safeBytes ?? 0
  const totalJunkBytes = junkResult?.totalBytes ?? 0
  const totalOrphanBytes = (orphanResult?.totalOrphanBytes ?? 0) + (orphanResult?.installerOrphanBytes ?? 0)

  const deepHiddenBytes = deepStatus
    ? (deepStatus.supersededDriverBytes || 0) +
      (deepStatus.vss.totalUsedBytes || 0) +
      deepStatus.upgradeArtifacts.reduce((s, a) => s + a.sizeBytes, 0) +
      (deepStatus.rootFiles.hiberfilBytes || 0) +
      deepStatus.wslDisks.reduce((s, w) => s + w.physicalBytes, 0)
    : 0

  const combinedReclaimable = totalJunkBytes + totalOrphanBytes + (deepStatus?.supersededDriverBytes ?? 0) + (deepStatus?.upgradeArtifacts.reduce((s, a) => s + a.sizeBytes, 0) ?? 0)

  const totalDriveBytes = overview?.drives.reduce((s, d) => s + d.totalBytes, 0) ?? 0
  const totalFreeBytes = overview?.drives.reduce((s, d) => s + d.freeBytes, 0) ?? 0

  return (
    <div className="space-y-6">
      <SectionHeader
        title="System Overview"
        subtitle={
          overview
            ? `${overview.osVersion} (Build ${overview.osBuild}) · ${overview.hostname} · ${formatBytes(overview.totalMemoryBytes, 0)} RAM`
            : 'Inspecting Windows storage architecture...'
        }
        actions={
          <>
            <Button variant="secondary" onClick={onRefreshOverview} disabled={scanning}>
              <RefreshCw className="w-3.5 h-3.5" />
              Refresh
            </Button>
            {safeJunkBytes > 0 && (
              <Button variant="amber" onClick={onSmartCleanSafe} disabled={scanning}>
                <Trash2 className="w-3.5 h-3.5" />
                {dryRun ? 'Simulate Safe Clean' : `Clean Safe (${formatBytes(safeJunkBytes)})`}
              </Button>
            )}
            <Button variant="primary" onClick={onRunSmartAudit} loading={scanning}>
              <Play className="w-3.5 h-3.5 fill-current" />
              Run Full System Audit
            </Button>
          </>
        }
      />

      {/* 3-Column Primary Telemetry Cards */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <SurfaceCard highlighted className="flex flex-col justify-between">
          <div className="p-5">
            <div className="flex items-center justify-between text-[12px] text-[#a6a6a1] uppercase tracking-wider">
              <span>Junk & App Caches</span>
              <Sparkles className="w-3.5 h-3.5 text-[#f0c45a]" />
            </div>
            <div className="mt-3 text-[34px] font-medium tracking-[-0.03em] text-[#faf8f9] tabular-nums leading-none">
              {junkResult ? formatBytes(totalJunkBytes) : '—'}
            </div>
            <div className="mt-2 text-[12px] text-[#a6a6a1] tabular-nums">
              {junkResult
                ? `${formatBytes(safeJunkBytes)} safe · ${formatCount(junkResult.totalFiles)} files across 40+ targets`
                : 'Temp, browsers, GPU shaders, dev & creative caches'}
            </div>
          </div>
          <button
            onClick={() => onNavigate('junk')}
            className="w-full px-5 py-3 bg-[#272216] border-t border-[#3d3522] flex items-center justify-between text-[12px] font-medium text-[#f0c45a] hover:bg-[#332b1a] transition-colors cursor-pointer"
          >
            <span>Inspect Junk & Caches</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </SurfaceCard>

        <SurfaceCard className="flex flex-col justify-between">
          <div className="p-5">
            <div className="flex items-center justify-between text-[12px] text-[#a6a6a1] uppercase tracking-wider">
              <span>Orphaned App Leftovers</span>
              <FolderSearch className="w-3.5 h-3.5 text-[#d6d6d5]" />
            </div>
            <div className="mt-3 text-[34px] font-medium tracking-[-0.03em] text-[#faf8f9] tabular-nums leading-none">
              {orphanResult ? formatBytes(totalOrphanBytes) : '—'}
            </div>
            <div className="mt-2 text-[12px] text-[#a6a6a1] tabular-nums">
              {orphanResult
                ? `${orphanResult.orphans.length} AppData/ProgramData folders · ${orphanResult.installerOrphans.length} MSI/MSP orphans`
                : 'Uninstalled AppData, ProgramData & C:\\Windows\\Installer'}
            </div>
          </div>
          <button
            onClick={() => onNavigate('orphans')}
            className="w-full px-5 py-3 bg-[#161714] border-t border-[#232321] flex items-center justify-between text-[12px] font-medium text-[#e5e5e4] hover:text-[#faf8f9] hover:bg-[#1c1d19] transition-colors cursor-pointer"
          >
            <span>Inspect Orphaned Apps</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </SurfaceCard>

        <SurfaceCard className="flex flex-col justify-between">
          <div className="p-5">
            <div className="flex items-center justify-between text-[12px] text-[#a6a6a1] uppercase tracking-wider">
              <span>Deep OS & Hidden Sinks</span>
              <Cpu className="w-3.5 h-3.5 text-[#d6d6d5]" />
            </div>
            <div className="mt-3 text-[34px] font-medium tracking-[-0.03em] text-[#faf8f9] tabular-nums leading-none">
              {deepStatus ? formatBytes(deepHiddenBytes) : '—'}
            </div>
            <div className="mt-2 text-[12px] text-[#a6a6a1] tabular-nums">
              {deepStatus
                ? `${deepStatus.drivers.filter((d) => d.isSuperseded).length} legacy drivers · ${deepStatus.wslDisks.length} WSL/Docker VHDX · Hiberfil ${formatBytes(deepStatus.rootFiles.hiberfilBytes)}`
                : 'WinSxS, Shadow Copies, DriverStore, WSL2 VHDX, CompactOS'}
            </div>
          </div>
          <button
            onClick={() => onNavigate('deep-system')}
            className="w-full px-5 py-3 bg-[#161714] border-t border-[#232321] flex items-center justify-between text-[12px] font-medium text-[#e5e5e4] hover:text-[#faf8f9] hover:bg-[#1c1d19] transition-colors cursor-pointer"
          >
            <span>Open Deep System Tools</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </SurfaceCard>
      </div>

      {/* Inline Metric Strip (matching the reference's thin vertical-divider stat strip) */}
      <SurfaceCard className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-[#232321]">
        <div className="p-4">
          <div className="text-[11px] uppercase tracking-wider text-[#a6a6a1]">Immediate Reclaimable</div>
          <div className="mt-1 text-[22px] font-medium text-[#f0c45a] tabular-nums">
            {junkResult || orphanResult ? formatBytes(combinedReclaimable) : 'Run Audit'}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[11px] uppercase tracking-wider text-[#a6a6a1]">Total Free Across Drives</div>
          <div className="mt-1 text-[22px] font-medium text-[#faf8f9] tabular-nums">
            {overview ? formatBytes(totalFreeBytes) : '—'}
            {totalDriveBytes > 0 && (
              <span className="text-[12px] text-[#a6a6a1] font-normal ml-1.5">
                / {formatBytes(totalDriveBytes, 0)}
              </span>
            )}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[11px] uppercase tracking-wider text-[#a6a6a1]">Lifetime Reclaimed</div>
          <div className="mt-1 text-[22px] font-medium text-[#faf8f9] tabular-nums">
            {overview ? formatBytes(overview.lifetimeReclaimedBytes) : '0 B'}
          </div>
        </div>
        <div className="p-4">
          <div className="text-[11px] uppercase tracking-wider text-[#a6a6a1]">Quarantine Vault</div>
          <div className="mt-1 text-[22px] font-medium text-[#faf8f9] tabular-nums">
            {overview ? `${overview.quarantineCount} items` : '0 items'}
            {overview && overview.quarantineBytes > 0 && (
              <span className="text-[12px] text-[#a6a6a1] font-normal ml-1.5">
                ({formatBytes(overview.quarantineBytes)})
              </span>
            )}
          </div>
        </div>
      </SurfaceCard>

      {/* Mounted Drives Telemetry */}
      <div className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-[14px] font-medium text-[#faf8f9] uppercase tracking-wider">Storage Volumes</h2>
          <button
            onClick={() => onNavigate('disk-map')}
            className="text-[12px] text-[#a6a6a1] hover:text-[#f0c45a] transition-colors flex items-center gap-1.5 cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5" />
            Visualize with Disk Map
          </button>
        </div>

        <div
          className={`grid grid-cols-1 gap-4 ${
            (overview?.drives.length ?? 0) > 1 ? 'md:grid-cols-2' : ''
          }`}
        >
          {initialLoading && !overview && (
            <SurfaceCard className="p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <SkeletonLine className="w-9 h-9 rounded-[6px]" />
                  <div className="space-y-1.5">
                    <SkeletonLine className="h-4 w-32" />
                    <SkeletonLine className="h-3 w-44" />
                  </div>
                </div>
                <SkeletonLine className="h-6 w-20" />
              </div>
              <SkeletonLine className="h-2 w-full rounded-full" />
            </SurfaceCard>
          )}
          {(overview?.drives ?? []).map((drive) => {
            const critical = drive.usedPercent >= 88
            return (
              <SurfaceCard key={drive.letter} className="p-5">
                <div className="flex items-start justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <div
                      className={`w-9 h-9 border rounded-[6px] flex items-center justify-center font-medium text-[14px] ${
                        critical
                          ? 'border-[#5b4b24] bg-[#272216] text-[#f0c45a]'
                          : 'border-[#2d2d2a] bg-[#0e0f0d] text-[#faf8f9]'
                      }`}
                    >
                      {drive.letter}:
                    </div>
                    <div>
                      <div className="text-[14px] font-medium text-[#faf8f9] flex items-center gap-2">
                        <span>{drive.label}</span>
                        <span className="text-[11px] text-[#a6a6a1] border border-[#262623] rounded-[4px] px-1.5 py-0.25 uppercase">
                          {drive.mediaType !== 'Unknown' ? drive.mediaType : drive.fileSystem}
                        </span>
                      </div>
                      <div className="text-[12px] text-[#a6a6a1] tabular-nums mt-0.5">
                        {formatBytes(drive.usedBytes)} used of {formatBytes(drive.totalBytes)}
                      </div>
                    </div>
                  </div>
                  <div className="text-right tabular-nums">
                    <div className={`text-[18px] font-medium ${critical ? 'text-[#f0c45a]' : 'text-[#faf8f9]'}`}>
                      {formatBytes(drive.freeBytes)}
                    </div>
                    <div className="text-[11px] text-[#a6a6a1]">free ({(100 - drive.usedPercent).toFixed(1)}%)</div>
                  </div>
                </div>

                <div className="mt-4 h-2 w-full bg-[#1b1c19] border border-[#232321] rounded-full overflow-hidden">
                  <div
                    className={`h-full rounded-full transition-all duration-300 ${critical ? 'bg-[#f0c45a]' : 'bg-[#ece8df]'}`}
                    style={{ width: `${Math.min(100, drive.usedPercent)}%` }}
                  />
                </div>

                <div className="mt-3 flex items-center justify-between text-[12px]">
                  <span className={critical ? 'text-[#f0c45a]' : 'text-[#a6a6a1]'}>
                    {critical ? 'High storage pressure — deep cleanup recommended' : 'Healthy headroom'}
                  </span>
                  <button
                    onClick={() => onNavigate('disk-map')}
                    className="text-[#d6d6d5] hover:text-[#faf8f9] underline underline-offset-4 cursor-pointer"
                  >
                    Map {drive.letter}:\
                  </button>
                </div>
              </SurfaceCard>
            )
          })}
          {overview && overview.drives.length === 0 && (
            <SurfaceCard className="p-5 text-[13px] text-[#a6a6a1] flex items-center gap-2.5">
              <HardDrive className="w-4 h-4" />
              No local drives reported.
            </SurfaceCard>
          )}
        </div>
      </div>

      {/* Recent Activity & Safety Guarantee Footer Strip */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <SurfaceCard className="lg:col-span-2 p-5">
          <div className="flex items-center justify-between pb-3 border-b border-[#232321]">
            <h2 className="text-[13px] font-medium text-[#faf8f9] uppercase tracking-wider">Recent Audit Trail</h2>
            <button
              onClick={() => onNavigate('quarantine')}
              className="text-[12px] text-[#a6a6a1] hover:text-[#faf8f9] cursor-pointer"
            >
              View full history
            </button>
          </div>
          {recentLogs.length === 0 ? (
            <p className="text-[13px] text-[#a6a6a1] py-6">
              No cleanup actions recorded yet. Run a Full System Audit to discover hidden disk bloat safely.
            </p>
          ) : (
            <div className="divide-y divide-[#1e1f1c] mt-1">
              {recentLogs.slice(0, 5).map((log) => (
                <div key={log.id} className="py-2.5 flex items-center justify-between gap-4 text-[13px]">
                  <div className="min-w-0">
                    <div className="text-[#faf8f9] font-medium truncate">
                      {log.action}
                      {log.dryRun && (
                        <span className="ml-2 text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded-[4px] bg-[#272216] text-[#f0c45a] border border-[#453a1d]">
                          Dry Run
                        </span>
                      )}
                    </div>
                    <div className="text-[12px] text-[#a6a6a1] truncate">{log.summary}</div>
                  </div>
                  <div className="text-right shrink-0 tabular-nums">
                    <div className="text-[#ece8df] font-medium">{formatBytes(log.bytesReclaimed)}</div>
                    <div className="text-[11px] text-[#a6a6a1]">
                      {formatDateTime(log.timestamp)} · {formatDuration(log.durationMs)}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}
        </SurfaceCard>

        <SurfaceCard className="p-5 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-2 text-[13px] font-medium text-[#faf8f9] uppercase tracking-wider">
              <ShieldCheck className="w-4 h-4 text-[#8ec79b]" />
              <span>Protection Guardrails</span>
            </div>
            <ul className="mt-3 space-y-2 text-[12px] text-[#a6a6a1]">
              <li>• Protected OS roots, System32 & direct WinSxS deletions strictly blocked.</li>
              <li>• NTFS junctions & symlinks are never traversed or deleted.</li>
              <li>• Sensitive orphans default to Quarantine Vault with 1-click Restore.</li>
              <li>• Zero telemetry — 100% offline local execution.</li>
            </ul>
          </div>
          <div className="mt-4 pt-3 border-t border-[#232321] flex items-center justify-between text-[12px]">
            <span className="text-[#a6a6a1]">Session Mode</span>
            <span className={dryRun ? 'text-[#f0c45a] font-medium' : 'text-[#8ec79b] font-medium'}>
              {dryRun ? 'Dry-Run Simulation' : 'Live Reclamation'}
            </span>
          </div>
        </SurfaceCard>
      </div>
    </div>
  )
}
