import React, { useState } from 'react'
import {
  Cpu,
  Database,
  HardDrive,
  History,
  Layers,
  Power,
  RefreshCw,
  Search,
  Shield,
  Terminal,
  Trash2,
  Zap
} from 'lucide-react'
import type { DeepSystemStatus } from '@shared/types'
import { formatBytes, formatDateTime } from '@shared/format'
import { Button, SectionHeader, SurfaceCard } from '../components/UiPrimitives'

interface DeepSystemViewProps {
  status: DeepSystemStatus | null
  loading: boolean
  busyAction: string | null
  onRefresh: () => void
  onAnalyzeWinSxS: () => void
  onInspectVss: () => void
  onExecuteDeepAction: (action: string, params: Record<string, unknown>, confirmTitle: string, confirmDesc: string, danger?: boolean) => void
}

export const DeepSystemView: React.FC<DeepSystemViewProps> = ({
  status,
  loading,
  busyAction,
  onRefresh,
  onAnalyzeWinSxS,
  onInspectVss,
  onExecuteDeepAction
}) => {
  const [selectedDrivers, setSelectedDrivers] = useState<Set<string>>(new Set())
  const [vssCap, setVssCap] = useState('10GB')
  const [showAllDrivers, setShowAllDrivers] = useState(false)

  const supersededDrivers = (status?.drivers ?? []).filter((d) => d.isSuperseded)
  const visibleDrivers = showAllDrivers ? status?.drivers ?? [] : supersededDrivers

  const toggleDriver = (pubName: string): void => {
    setSelectedDrivers((prev) => {
      const next = new Set(prev)
      if (next.has(pubName)) next.delete(pubName)
      else next.add(pubName)
      return next
    })
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Deep System & Hidden Sinks"
        subtitle="Surgical reclamation for the multi-gigabyte Windows structures hidden from File Explorer: WinSxS, Shadow Copies, DriverStore, Hibernation, CompactOS, WSL2 VHDX, and Search Index."
        actions={
          <Button variant="secondary" onClick={onRefresh} loading={loading}>
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh Telemetry
          </Button>
        }
      />

      {/* Row 1: WinSxS & Volume Shadow Copies */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* WinSxS Component Store */}
        <SurfaceCard highlighted className="p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Layers className="w-4 h-4 text-[#f0c45a]" />
                <h2 className="text-[15px] font-medium text-[#faf8f9]">WinSxS Component Store (DISM)</h2>
              </div>
              <span className="text-[11px] uppercase tracking-wider text-[#a6a6a1] border border-[#2b2b28] rounded-[4px] px-1.5 py-0.5">
                Official DISM API
              </span>
            </div>
            <p className="text-[12px] text-[#a6a6a1] mt-1.5">
              Safely purges superseded Windows update components via DISM without ever corrupting C:\Windows\WinSxS.
            </p>

            {status?.winSxS.analyzed ? (
              <div className="mt-4 grid grid-cols-2 gap-2.5 bg-[#0d0e0c] border border-[#232321] rounded-[6px] p-3 text-[12px] tabular-nums">
                <div>
                  <div className="text-[#a6a6a1]">Actual Store Size</div>
                  <div className="text-[15px] font-medium text-[#faf8f9]">
                    {status.winSxS.actualSizeBytes !== null ? formatBytes(status.winSxS.actualSizeBytes) : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[#a6a6a1]">Backups & Disabled</div>
                  <div className="text-[15px] font-medium text-[#f0c45a]">
                    {status.winSxS.backupsAndDisabledBytes !== null
                      ? formatBytes(status.winSxS.backupsAndDisabledBytes)
                      : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[#a6a6a1]">Reclaimable Packages</div>
                  <div className="text-[#e5e5e4] font-medium">{status.winSxS.reclaimablePackages ?? '—'}</div>
                </div>
                <div>
                  <div className="text-[#a6a6a1]">Cleanup Recommended</div>
                  <div className={status.winSxS.cleanupRecommended ? 'text-[#f0c45a] font-medium' : 'text-[#8ec79b]'}>
                    {status.winSxS.cleanupRecommended ? 'Yes' : 'No'}
                  </div>
                </div>
              </div>
            ) : (
              <div className="mt-4 bg-[#0d0e0c] border border-[#232321] rounded-[6px] p-3 text-[12px] text-[#a6a6a1]">
                {status?.winSxS.rawSummary || 'Run DISM analysis to measure exact reclaimable component packages.'}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              onClick={onAnalyzeWinSxS}
              loading={busyAction === 'dism-analyze'}
            >
              Analyze Component Store
            </Button>
            <Button
              variant="primary"
              size="sm"
              loading={busyAction === 'dism-cleanup'}
              onClick={() =>
                onExecuteDeepAction(
                  'dism-cleanup',
                  { resetBase: false },
                  'Run DISM StartComponentCleanup?',
                  'Runs official DISM /Online /Cleanup-Image /StartComponentCleanup to safely remove expired component versions. Typically takes 1–4 minutes.'
                )
              }
            >
              Safe Component Cleanup
            </Button>
            <Button
              variant="amber"
              size="sm"
              loading={busyAction === 'dism-cleanup-reset'}
              onClick={() =>
                onExecuteDeepAction(
                  'dism-cleanup',
                  { resetBase: true },
                  'Run Deep DISM Cleanup (/ResetBase)?',
                  'Removes ALL superseded component versions for maximum space savings. Existing installed Windows Updates become permanent and cannot be uninstalled afterward.',
                  true
                )
              }
            >
              Deep Clean (/ResetBase)
            </Button>
          </div>
        </SurfaceCard>

        {/* Volume Shadow Copies (VSS) */}
        <SurfaceCard className="p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <History className="w-4 h-4 text-[#d6d6d5]" />
                <h2 className="text-[15px] font-medium text-[#faf8f9]">Volume Shadow Copies (VSS)</h2>
              </div>
              <span className="text-[12px] text-[#f0c45a] tabular-nums font-medium">
                {status?.vss.available ? formatBytes(status.vss.totalUsedBytes) : 'Admin Probe'}
              </span>
            </div>
            <p className="text-[12px] text-[#a6a6a1] mt-1.5">
              Windows stores System Restore &amp; Previous Versions snapshots inside hidden System Volume Information.
              Capping max storage keeps rollback protection active while preventing runaway growth.
            </p>

            {status?.vss.available ? (
              <div className="mt-4 bg-[#0d0e0c] border border-[#232321] rounded-[6px] p-3 space-y-2.5 text-[12px] tabular-nums">
                {status.vss.volumes.length === 0 ? (
                  <div className="text-[#a6a6a1]">No active shadow storage allocations detected.</div>
                ) : (
                  status.vss.volumes.map((v) => {
                    const pct =
                      !v.maxUnbounded && v.maxBytes && v.maxBytes > 0
                        ? Math.min(100, (v.usedBytes / v.maxBytes) * 100)
                        : null
                    return (
                      <div key={v.volume} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#faf8f9] font-medium">{v.volume} Shadow Storage</span>
                          <span className="text-[#d6d6d5]">
                            Used <strong className="text-[#faf8f9] font-medium">{formatBytes(v.usedBytes)}</strong> / Max{' '}
                            <strong className="text-[#f0c45a] font-medium">
                              {v.maxUnbounded ? 'Unbounded' : v.maxBytes ? formatBytes(v.maxBytes) : '—'}
                            </strong>
                          </span>
                        </div>
                        {pct !== null && (
                          <div className="h-1.5 w-full bg-[#1e1f1c] rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full transition-all duration-300 ${
                                pct >= 85 ? 'bg-[#f0c45a]' : 'bg-[#ece8df]'
                              }`}
                              style={{ width: `${Math.max(2, pct)}%` }}
                            />
                          </div>
                        )}
                      </div>
                    )
                  })
                )}

                <div className="text-[#a6a6a1] pt-1.5 border-t border-[#1e1f1c] flex items-center justify-between">
                  <span>
                    {status.vss.shadows.length} shadow snapshot(s) · {status.restorePoints.length} restore point(s)
                  </span>
                  {status.vss.volumes[0]?.allocatedBytes ? (
                    <span className="text-[11px] text-[#8a8a85]">
                      Allocated {formatBytes(status.vss.volumes[0].allocatedBytes)}
                    </span>
                  ) : null}
                </div>

                {status.restorePoints.length > 0 && (
                  <div className="pt-1.5 border-t border-[#1e1f1c] space-y-1 max-h-[84px] overflow-y-auto">
                    {status.restorePoints.slice(0, 6).map((rp) => (
                      <div key={rp.sequenceNumber} className="flex items-center justify-between gap-3 text-[11px]">
                        <span className="text-[#d6d6d5] truncate">{rp.description || `Restore Point #${rp.sequenceNumber}`}</span>
                        <span className="text-[#8a8a85] shrink-0">{formatDateTime(rp.creationTime)}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div className="mt-4 bg-[#0d0e0c] border border-[#232321] rounded-[6px] p-3 text-[12px] text-[#a6a6a1]">
                {status?.vss.error || 'Click Inspect Shadow Copies to query exact hidden VSS consumption.'}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={onInspectVss} loading={busyAction === 'vss-inspect'}>
              Inspect Shadow Copies
            </Button>
            <Button
              variant="secondary"
              size="sm"
              loading={busyAction === 'vss-create-restore-point'}
              onClick={() =>
                onExecuteDeepAction(
                  'vss-create-restore-point',
                  { description: 'SystemCleanUpper Pre-Cleanup Checkpoint' },
                  'Create System Restore Point?',
                  'Creates a fresh Windows System Restore checkpoint before performing aggressive cleanups.'
                )
              }
            >
              <Shield className="w-3.5 h-3.5" />
              Create Restore Point
            </Button>
            <select
              value={vssCap}
              onChange={(e) => setVssCap(e.target.value)}
              className="h-7 bg-[#0a0a09] border border-[#32322f] rounded-[6px] px-2 text-[12px] text-[#faf8f9]"
            >
              <option value="3GB">Cap 3 GB</option>
              <option value="5GB">Cap 5 GB</option>
              <option value="10GB">Cap 10 GB</option>
              <option value="20GB">Cap 20 GB</option>
              <option value="50GB">Cap 50 GB</option>
              <option value="5%">Cap 5%</option>
              <option value="10%">Cap 10%</option>
              <option value="UNBOUNDED">Unbounded</option>
            </select>
            <Button
              variant="amber"
              size="sm"
              loading={busyAction === 'vss-resize'}
              onClick={() =>
                onExecuteDeepAction(
                  'vss-resize',
                  { volume: 'C:', maxSize: vssCap },
                  `Set VSS Storage Cap to ${vssCap}?`,
                  `Sets maximum Volume Shadow Storage on C: to ${vssCap} via vssadmin resize shadowstorage. Windows will automatically trim older snapshots if current usage exceeds this cap.`
                )
              }
            >
              Apply Cap
            </Button>
            <Button
              variant="secondary"
              size="sm"
              disabled={status?.vss.available && status.vss.shadows.length === 0}
              loading={busyAction === 'vss-delete-oldest'}
              onClick={() =>
                onExecuteDeepAction(
                  'vss-delete-oldest',
                  { volume: 'C:' },
                  'Delete Oldest Shadow Copy on C:?',
                  'Removes only the oldest System Restore snapshot on C: while keeping newer restore points intact.',
                  true
                )
              }
            >
              Delete Oldest
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={status?.vss.available && status.vss.shadows.length === 0}
              loading={busyAction === 'vss-delete-all'}
              onClick={() =>
                onExecuteDeepAction(
                  'vss-delete-all',
                  { volume: 'C:' },
                  'Delete All Shadow Copies on C:?',
                  'Deletes all existing System Restore snapshots and Previous Versions on C: immediately to reclaim space. Consider creating a fresh restore point afterward.',
                  true
                )
              }
            >
              Purge All
            </Button>
          </div>
        </SurfaceCard>
      </div>

      {/* Row 2: Hibernation + CompactOS + Windows.old / Upgrade Artifacts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Root System Files: Hibernation, Pagefile & CompactOS */}
        <SurfaceCard className="p-5 space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Power className="w-4 h-4 text-[#d6d6d5]" />
              <h2 className="text-[15px] font-medium text-[#faf8f9]">Hibernation, Virtual Memory & CompactOS</h2>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3 bg-[#0d0e0c] border border-[#232321] rounded-[6px] p-3 text-[12px] tabular-nums">
            <div>
              <div className="text-[#a6a6a1]">hiberfil.sys</div>
              <div className="text-[16px] font-medium text-[#f0c45a] mt-0.5">
                {status ? formatBytes(status.rootFiles.hiberfilBytes) : '—'}
              </div>
              <div className="text-[11px] text-[#8a8a85] uppercase">{status?.rootFiles.hibernationType ?? '—'}</div>
            </div>
            <div>
              <div className="text-[#a6a6a1]">pagefile.sys</div>
              <div className="text-[16px] font-medium text-[#faf8f9] mt-0.5">
                {status ? formatBytes(status.rootFiles.pagefileBytes) : '—'}
              </div>
              <div className="text-[11px] text-[#8a8a85]">Virtual RAM</div>
            </div>
            <div>
              <div className="text-[#a6a6a1]">CompactOS</div>
              <div className="text-[16px] font-medium text-[#faf8f9] mt-0.5">
                {status?.rootFiles.compactOsEnabled === true
                  ? 'Active'
                  : status?.rootFiles.compactOsEnabled === false
                    ? 'Off'
                    : '—'}
              </div>
              <div className="text-[11px] text-[#8a8a85]">Saves 2–6 GB</div>
            </div>
          </div>

          <div className="space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[12px] text-[#d6d6d5]">Hibernation Footprint (powercfg /h)</span>
              <div className="flex items-center gap-1.5">
                <Button
                  variant={status?.rootFiles.hibernationType === 'off' ? 'primary' : 'secondary'}
                  size="sm"
                  loading={busyAction === 'powercfg-hibernation'}
                  onClick={() =>
                    onExecuteDeepAction(
                      'powercfg-hibernation',
                      { mode: 'off' },
                      'Disable Hibernation & Delete hiberfil.sys?',
                      'Immediately deletes C:\\hiberfil.sys (typically 6–25 GB). Disables Hibernate and Fast Startup; normal Sleep still works.'
                    )
                  }
                >
                  Off (Delete)
                </Button>
                <Button
                  variant={status?.rootFiles.hibernationType === 'reduced' ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() =>
                    onExecuteDeepAction(
                      'powercfg-hibernation',
                      { mode: 'reduced' },
                      'Reduce Hibernation File (~50% smaller)?',
                      'Shrinks hiberfil.sys to ~20% of RAM while preserving Windows Fast Startup.'
                    )
                  }
                >
                  Reduced (Fast Boot)
                </Button>
                <Button
                  variant={status?.rootFiles.hibernationType === 'full' ? 'primary' : 'secondary'}
                  size="sm"
                  onClick={() =>
                    onExecuteDeepAction(
                      'powercfg-hibernation',
                      { mode: 'full' },
                      'Enable Full Hibernation?',
                      'Restores full hibernation support and allocates hiberfil.sys.'
                    )
                  }
                >
                  Full
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#1e1f1c]">
              <span className="text-[12px] text-[#d6d6d5]">Windows OS Binary Compression</span>
              <Button
                variant="amber"
                size="sm"
                loading={busyAction === 'compact-os'}
                onClick={() => {
                  const nextEnable = !status?.rootFiles.compactOsEnabled
                  onExecuteDeepAction(
                    'compact-os',
                    { enable: nextEnable },
                    nextEnable ? 'Enable Windows CompactOS?' : 'Disable Windows CompactOS?',
                    nextEnable
                      ? 'Transparently compresses Windows system binaries via compact /CompactOS:always, recovering 2–6 GB on SSDs with negligible performance overhead.'
                      : 'Decompresses Windows OS binaries back to uncompressed state.'
                  )
                }}
              >
                <Zap className="w-3.5 h-3.5" />
                {status?.rootFiles.compactOsEnabled ? 'Disable CompactOS' : 'Enable CompactOS'}
              </Button>
            </div>
          </div>
        </SurfaceCard>

        {/* Windows.old & Upgrade Artifacts + Search Index & Event Logs */}
        <SurfaceCard className="p-5 space-y-4">
          <div className="flex items-center gap-2">
            <HardDrive className="w-4 h-4 text-[#d6d6d5]" />
            <h2 className="text-[15px] font-medium text-[#faf8f9]">Upgrade Leftovers, Search Index & Logs</h2>
          </div>

          <div className="divide-y divide-[#1e1f1c] border border-[#232321] rounded-[6px] overflow-hidden bg-[#0d0e0c]">
            {(status?.upgradeArtifacts ?? []).map((art) => (
              <div key={art.id} className="px-3 py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[13px] text-[#faf8f9] font-medium truncate">{art.name}</div>
                  <div className="text-[11px] font-mono text-[#a6a6a1]">{art.path}</div>
                </div>
                <div className="flex items-center gap-2.5 shrink-0 tabular-nums">
                  <span className={art.exists ? 'text-[#f0c45a] text-[13px] font-medium' : 'text-[#757570] text-[12px]'}>
                    {art.exists ? formatBytes(art.sizeBytes) : 'Not present'}
                  </span>
                  {art.exists && (
                    <Button
                      variant="danger"
                      size="sm"
                      loading={busyAction === 'clean-upgrade-artifact'}
                      onClick={() =>
                        onExecuteDeepAction(
                          'clean-upgrade-artifact',
                          { path: art.path },
                          `Remove ${art.name}?`,
                          `Takes ownership and permanently removes ${art.path} (${formatBytes(art.sizeBytes)}).`,
                          true
                        )
                      }
                    >
                      Remove
                    </Button>
                  )}
                </div>
              </div>
            ))}

            {/* Search Index */}
            <div className="px-3 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[13px] text-[#faf8f9] font-medium flex items-center gap-1.5">
                  <Search className="w-3.5 h-3.5 text-[#a6a6a1]" />
                  <span>Windows Search Index (Windows.edb)</span>
                </div>
                <div className="text-[11px] text-[#a6a6a1]">Bloated search databases rebuild cleanly after reset.</div>
              </div>
              <div className="flex items-center gap-2.5 shrink-0 tabular-nums">
                <span className="text-[13px] text-[#e5e5e4] font-medium">
                  {status ? formatBytes(status.searchIndexBytes) : '—'}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={busyAction === 'rebuild-search-index'}
                  onClick={() =>
                    onExecuteDeepAction(
                      'rebuild-search-index',
                      {},
                      'Reset & Rebuild Windows Search Index?',
                      'Stops Windows Search (WSearch), deletes the bloated Windows.edb database, and restarts the service to rebuild a compact index automatically.'
                    )
                  }
                >
                  Rebuild
                </Button>
              </div>
            </div>

            {/* Event Logs */}
            <div className="px-3 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[13px] text-[#faf8f9] font-medium flex items-center gap-1.5">
                  <Database className="w-3.5 h-3.5 text-[#a6a6a1]" />
                  <span>Windows Event Logs ({status?.eventLogChannelCount ?? 0} files)</span>
                </div>
                <div className="text-[11px] text-[#a6a6a1]">Clears non-critical channels while keeping Security & System logs.</div>
              </div>
              <div className="flex items-center gap-2.5 shrink-0 tabular-nums">
                <span className="text-[13px] text-[#e5e5e4] font-medium">
                  {status ? formatBytes(status.eventLogsBytes) : '—'}
                </span>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={busyAction === 'clear-event-logs'}
                  onClick={() =>
                    onExecuteDeepAction(
                      'clear-event-logs',
                      {},
                      'Clear Non-Critical Windows Event Logs?',
                      'Clears accumulated application and diagnostic event log channels via wevtutil while preserving Security and System logs.'
                    )
                  }
                >
                  Clear Logs
                </Button>
              </div>
            </div>
          </div>
        </SurfaceCard>
      </div>

      {/* Row 3: WSL2 & Docker Virtual Hard Disk Compactor (.vhdx) */}
      <SurfaceCard className="p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-[#f0c45a]" />
              <h2 className="text-[15px] font-medium text-[#faf8f9]">WSL2 & Docker Virtual Disk Compactor (.vhdx)</h2>
            </div>
            <p className="text-[12px] text-[#a6a6a1] mt-1">
              Linux virtual hard disks grow automatically but NEVER shrink when files are deleted inside WSL/Docker.
              Compacting runs wsl --shutdown + Optimize-VHD / diskpart compact vdisk safely.
            </p>
          </div>
          <span className="text-[12px] text-[#a6a6a1] tabular-nums">
            {status?.wslDisks.length ?? 0} disk(s) detected
          </span>
        </div>

        {!status || status.wslDisks.length === 0 ? (
          <div className="bg-[#0d0e0c] border border-[#232321] p-4 text-[12px] text-[#a6a6a1]">
            No WSL2 or Docker Desktop .vhdx virtual disks detected on this user profile.
          </div>
        ) : (
          <div className="divide-y divide-[#1e1f1c] border border-[#232321] rounded-[6px] overflow-hidden bg-[#0d0e0c]">
            {status.wslDisks.map((disk) => (
              <div key={disk.id} className="px-4 py-3 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-[13px] font-medium text-[#faf8f9] flex items-center gap-2">
                    <span>{disk.name}</span>
                    {disk.isDocker && (
                      <span className="text-[10px] uppercase px-1.5 py-0.5 bg-[#272216] text-[#f0c45a] border border-[#453a1d]">
                        Docker
                      </span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-[#a6a6a1] truncate mt-0.5">{disk.path}</div>
                </div>
                <div className="flex items-center gap-3 shrink-0 tabular-nums">
                  <span className="text-[14px] font-medium text-[#f0c45a]">{formatBytes(disk.physicalBytes)}</span>
                  <Button
                    variant="primary"
                    size="sm"
                    loading={busyAction === 'compact-wsl-vhdx'}
                    onClick={() =>
                      onExecuteDeepAction(
                        'compact-wsl-vhdx',
                        { vhdxPath: disk.path },
                        `Compact ${disk.name} Virtual Disk?`,
                        `Shuts down running WSL instances (wsl --shutdown) and compacts ${disk.path} (${formatBytes(disk.physicalBytes)}) to reclaim sparse unused space. Close any open WSL terminals first.`
                      )
                    }
                  >
                    Compact VHDX
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </SurfaceCard>

      {/* Row 4: DriverStore Legacy Driver Cleaner */}
      <SurfaceCard className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[#d6d6d5]" />
              <h2 className="text-[15px] font-medium text-[#faf8f9]">DriverStore Legacy Driver Packages</h2>
              <span className="text-[12px] text-[#f0c45a] tabular-nums font-medium">
                {supersededDrivers.length} superseded ({formatBytes(status?.supersededDriverBytes ?? 0)})
              </span>
            </div>
            <p className="text-[12px] text-[#a6a6a1] mt-1">
              Active drivers bound to hardware are locked and protected. Only superseded older driver versions can be
              selected and safely purged via pnputil.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <label className="inline-flex items-center gap-2 text-[12px] text-[#d6d6d5] cursor-pointer mr-2">
              <input
                type="checkbox"
                className="scu-check"
                checked={showAllDrivers}
                onChange={(e) => setShowAllDrivers(e.target.checked)}
              />
              <span>Show active drivers ({status?.drivers.length ?? 0} total)</span>
            </label>
            <Button
              variant="secondary"
              size="sm"
              disabled={supersededDrivers.length === 0}
              onClick={() => setSelectedDrivers(new Set(supersededDrivers.map((d) => d.publishedName)))}
            >
              Select All Superseded
            </Button>
            <Button
              variant="danger"
              size="sm"
              disabled={selectedDrivers.size === 0}
              loading={busyAction === 'driverstore-delete'}
              onClick={() =>
                onExecuteDeepAction(
                  'driverstore-delete',
                  { publishedNames: Array.from(selectedDrivers) },
                  `Delete ${selectedDrivers.size} Legacy Driver Package(s)?`,
                  'Removes superseded third-party driver packages from DriverStore via pnputil /delete-driver. Active hardware drivers remain untouched.',
                  true
                )
              }
            >
              <Trash2 className="w-3.5 h-3.5" />
              Delete Selected ({selectedDrivers.size})
            </Button>
          </div>
        </div>

        {visibleDrivers.length === 0 ? (
          <div className="bg-[#0d0e0c] border border-[#232321] rounded-[6px] p-6 text-center text-[13px] text-[#a6a6a1]">
            No superseded legacy drivers found in DriverStore. Toggle &quot;Show active drivers&quot; to inspect all installed packages.
          </div>
        ) : (
          <div className="border border-[#232321] rounded-[6px] overflow-hidden divide-y divide-[#1d1e1b] max-h-[340px] overflow-y-auto bg-[#0d0e0c]">
            {visibleDrivers.map((drv) => {
              const canSelect = drv.isSuperseded && !drv.isActive
              const checked = selectedDrivers.has(drv.publishedName)
              return (
                <div key={drv.publishedName} className="px-3.5 py-2.5 flex items-center gap-3 text-[12px]">
                  <input
                    type="checkbox"
                    className="scu-check"
                    disabled={!canSelect}
                    checked={checked}
                    onChange={() => toggleDriver(drv.publishedName)}
                  />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-medium text-[#faf8f9]">{drv.originalName || drv.publishedName}</span>
                      <span className="font-mono text-[11px] text-[#a6a6a1]">{drv.publishedName}</span>
                      {drv.isActive ? (
                        <span className="px-1.5 py-0.25 text-[10px] uppercase border border-[#26382b] bg-[#121c15] text-[#8ec79b]">
                          Active
                        </span>
                      ) : drv.isSuperseded ? (
                        <span className="px-1.5 py-0.25 text-[10px] uppercase border border-[#453a1d] bg-[#1e1a10] text-[#f0c45a]">
                          Superseded
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.25 text-[10px] uppercase border border-[#2d2d2a] text-[#a6a6a1]">
                          Installed
                        </span>
                      )}
                    </div>
                    <div className="text-[#a6a6a1] mt-0.5">
                      {drv.provider} · {drv.className} · v{drv.version} ({drv.date})
                      {drv.supersededBy ? ` · Replaced by ${drv.supersededBy}` : ''}
                    </div>
                  </div>
                  <div className="text-right tabular-nums shrink-0 font-medium text-[#e5e5e4]">
                    {drv.sizeBytes > 0 ? formatBytes(drv.sizeBytes) : '—'}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </SurfaceCard>
    </div>
  )
}
