import React, { useCallback, useEffect, useState } from 'react'
import {
  Archive,
  Cpu,
  FileSearch,
  FolderSearch,
  Gauge,
  Layers,
  Minus,
  Settings,
  Shield,
  Sparkles,
  Square,
  X
} from 'lucide-react'
import type {
  AppSettings,
  AuditLogEntry,
  DeepSystemStatus,
  DeleteMode,
  DiskScanResult,
  JunkScanResult,
  NavSection,
  OrphanItem,
  OrphanScanResult,
  ProgressEvent,
  QuarantineRecord,
  SystemOverview
} from '@shared/types'
import { formatBytes } from '@shared/format'
import {
  ConfirmDialogState,
  ConfirmModal,
  ToastMessage,
  ToastStack
} from './components/UiPrimitives'
import { OverviewView } from './views/OverviewView'
import { JunkCleanerView } from './views/JunkCleanerView'
import { OrphanedAppsView } from './views/OrphanedAppsView'
import { DeepSystemView } from './views/DeepSystemView'
import { DiskMapView } from './views/DiskMapView'
import { FileHuntersView } from './views/FileHuntersView'
import { QuarantineView } from './views/QuarantineView'
import { SettingsView } from './views/SettingsView'

const DEFAULT_SETTINGS: AppSettings = {
  exclusions: [],
  defaultModeSafe: 'permanent',
  defaultModeModerate: 'quarantine',
  dryRun: false,
  lowSpaceAlertGb: 25,
  autoExpireQuarantineDays: 30,
  includeBrowserCookies: false,
  minLargeFileMb: 100,
  staleDevArtifactDays: 30,
  scheduleDeleteOnReboot: false
}

export default function App(): React.ReactElement {
  const [section, setSection] = useState<NavSection>('overview')
  const [overview, setOverview] = useState<SystemOverview | null>(null)
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS)
  const [junkResult, setJunkResult] = useState<JunkScanResult | null>(null)
  const [orphanResult, setOrphanResult] = useState<OrphanScanResult | null>(null)
  const [deepStatus, setDeepStatus] = useState<DeepSystemStatus | null>(null)
  const [diskResult, setDiskResult] = useState<DiskScanResult | null>(null)
  const [quarantineRecords, setQuarantineRecords] = useState<QuarantineRecord[]>([])
  const [vaultPath, setVaultPath] = useState<string>('')
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([])

  const [scanningChannel, setScanningChannel] = useState<string | null>(null)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [progress, setProgress] = useState<ProgressEvent | null>(null)
  const [confirmState, setConfirmState] = useState<ConfirmDialogState | null>(null)
  const [toasts, setToasts] = useState<ToastMessage[]>([])

  const notify = useCallback(
    (tone: ToastMessage['tone'], title: string, detail?: string): void => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      setToasts((prev) => [...prev.slice(-3), { id, tone, title, detail }])
      setTimeout(() => {
        setToasts((prev) => prev.filter((t) => t.id !== id))
      }, 6500)
    },
    []
  )

  const refreshCore = useCallback(async (): Promise<void> => {
    const [ov, cfg, qList, qPath, logs] = await Promise.all([
      window.systemCleaner.system.getOverview(),
      window.systemCleaner.settings.get(),
      window.systemCleaner.quarantine.list(),
      window.systemCleaner.quarantine.vaultPath(),
      window.systemCleaner.audit.list()
    ])
    setOverview(ov)
    setSettings(cfg)
    setQuarantineRecords(qList)
    setVaultPath(qPath)
    setAuditLogs(logs)
  }, [])

  useEffect(() => {
    refreshCore().catch((err) => notify('error', 'Initialization Failed', String(err)))
    const unsubProgress = window.systemCleaner.onProgress((ev) => setProgress(ev))
    return () => {
      unsubProgress()
    }
  }, [refreshCore, notify])

  // Auto-load deep system status when opening Deep System view for the first time
  useEffect(() => {
    if (section === 'deep-system' && !deepStatus && !scanningChannel) {
      setScanningChannel('deep')
      window.systemCleaner.deep
        .getStatus({ runElevatedProbes: false })
        .then(setDeepStatus)
        .catch((err) => notify('error', 'Deep Telemetry Failed', String(err)))
        .finally(() => setScanningChannel(null))
    }
  }, [section, deepStatus, scanningChannel, notify])

  const handleCancelScan = async (): Promise<void> => {
    await window.systemCleaner.system.cancelActiveScan()
    setScanningChannel(null)
    setProgress(null)
    notify('info', 'Scan Cancelled', 'Background operation stopped safely.')
  }

  const handleScanJunk = async (): Promise<JunkScanResult | null> => {
    setScanningChannel('junk')
    setProgress({ channel: 'junk', phase: 'Scanning Windows & application caches...', percent: 5 })
    try {
      const res = await window.systemCleaner.junk.scan()
      setJunkResult(res)
      await refreshCore()
      return res
    } catch (err) {
      notify('error', 'Junk Scan Error', String(err))
      return null
    } finally {
      setScanningChannel(null)
      setProgress(null)
    }
  }

  const handleScanOrphans = async (includeWindowsInstaller = false): Promise<OrphanScanResult | null> => {
    setScanningChannel('orphans')
    setProgress({ channel: 'orphans', phase: 'Cross-referencing installed apps & AppData...', percent: 5 })
    try {
      const res = await window.systemCleaner.orphans.scan({ includeWindowsInstaller })
      setOrphanResult(res)
      await refreshCore()
      return res
    } catch (err) {
      notify('error', 'Orphan Scan Error', String(err))
      return null
    } finally {
      setScanningChannel(null)
      setProgress(null)
    }
  }

  const handleRefreshDeep = async (): Promise<void> => {
    setScanningChannel('deep')
    try {
      const st = await window.systemCleaner.deep.getStatus({ runElevatedProbes: false })
      setDeepStatus(st)
    } catch (err) {
      notify('error', 'Deep Telemetry Error', String(err))
    } finally {
      setScanningChannel(null)
    }
  }

  const handleFullSystemAudit = async (): Promise<void> => {
    setScanningChannel('overview')
    try {
      const junk = await handleScanJunk()
      const orphans = await handleScanOrphans(false)
      setScanningChannel('deep')
      const deep = await window.systemCleaner.deep.getStatus({ runElevatedProbes: false })
      setDeepStatus(deep)
      const total = (junk?.totalBytes ?? 0) + (orphans?.totalOrphanBytes ?? 0) + deep.supersededDriverBytes
      notify('success', 'Full System Audit Complete', `Identified ${formatBytes(total)} in reclaimable caches, orphans, and legacy drivers.`)
    } finally {
      setScanningChannel(null)
      setProgress(null)
    }
  }

  const handleCleanJunk = (targetIds: string[], mode: DeleteMode, totalBytes: number): void => {
    setConfirmState({
      title: settings.dryRun ? 'Simulate Junk & Cache Cleanup?' : 'Confirm Junk & Cache Cleanup',
      description: settings.dryRun
        ? `Dry-Run is active. This will simulate cleaning ${targetIds.length} selected target(s) (~${formatBytes(totalBytes)}) without modifying disk.`
        : `Clean ${targetIds.length} selected target(s) (~${formatBytes(totalBytes)}) using mode "${mode.toUpperCase()}". Locked files in active apps are skipped safely.`,
      confirmLabel: settings.dryRun ? 'Run Simulation' : `Clean ${formatBytes(totalBytes)}`,
      danger: mode === 'permanent' && !settings.dryRun,
      onConfirm: async () => {
        setBusyAction('junk-clean')
        try {
          const res = await window.systemCleaner.junk.clean(targetIds, mode)
          notify(
            'success',
            settings.dryRun ? 'Dry-Run Completed' : 'Junk Cleanup Complete',
            `${formatBytes(res.bytesReclaimed)} ${settings.dryRun ? 'would be freed' : 'reclaimed'} (${res.itemsProcessed} items).`
          )
          await handleScanJunk()
        } catch (err) {
          notify('error', 'Cleanup Error', String(err))
        } finally {
          setBusyAction(null)
        }
      }
    })
  }

  const handleSmartCleanSafe = (): void => {
    if (!junkResult) return
    const safeIds = junkResult.targets.filter((t) => t.risk === 'safe' && t.sizeBytes > 0).map((t) => t.id)
    if (safeIds.length === 0) {
      notify('info', 'Nothing to Clean', 'No safe junk targets have reclaimable bytes.')
      return
    }
    handleCleanJunk(safeIds, settings.defaultModeSafe, junkResult.safeBytes)
  }

  const handleRemoveOrphans = (
    items: OrphanItem[],
    mode: DeleteMode,
    category: string,
    allowInstaller = false,
    requiresElevation = false
  ): void => {
    const total = items.reduce((s, i) => s + i.sizeBytes, 0)
    setConfirmState({
      title: `${mode === 'quarantine' ? 'Quarantine' : mode === 'recycle' ? 'Recycle' : 'Permanently Delete'} ${items.length} Orphan Item(s)?`,
      description:
        mode === 'quarantine'
          ? `Moves ${items.length} item(s) (${formatBytes(total)}) into the Quarantine Vault. You can restore any item with 1 click if an app ever needs it.`
          : `Removes ${items.length} item(s) (${formatBytes(total)}) via ${mode}.`,
      details: items.slice(0, 12).map((i) => `${formatBytes(i.sizeBytes)} — ${i.path}`),
      confirmLabel: mode === 'quarantine' ? `Quarantine (${formatBytes(total)})` : `Remove (${formatBytes(total)})`,
      danger: mode === 'permanent',
      onConfirm: async () => {
        setBusyAction('orphan-remove')
        try {
          const res = await window.systemCleaner.orphans.remove({
            paths: items.map((i) => i.path),
            mode,
            category,
            reason: `${category} cleanup`,
            allowWindowsInstallerFiles: allowInstaller,
            requiresElevation
          })
          notify(
            'success',
            `${category} Processed`,
            `${res.itemsProcessed} item(s) processed · ${formatBytes(res.bytesReclaimed)} reclaimed.`
          )
          await handleScanOrphans(allowInstaller)
        } catch (err) {
          notify('error', 'Orphan Cleanup Failed', String(err))
        } finally {
          setBusyAction(null)
        }
      }
    })
  }

  const handleDeleteRegistryKey = (item: OrphanItem): void => {
    if (!item.registryKey) return
    setConfirmState({
      title: 'Backup & Remove Broken Uninstall Key?',
      description: `Exports a .reg backup first, then deletes the orphaned Uninstall registry entry for "${item.name}".`,
      details: [item.registryKey, item.reason],
      confirmLabel: 'Backup & Remove Key',
      danger: true,
      onConfirm: async () => {
        const res = await window.systemCleaner.orphans.deleteRegistryKey(item.registryKey!)
        notify(res.success ? 'success' : 'error', res.success ? 'Registry Key Removed' : 'Registry Action Failed', res.message)
        await handleScanOrphans(false)
      }
    })
  }

  const handleAnalyzeWinSxS = async (): Promise<void> => {
    setBusyAction('dism-analyze')
    try {
      const ws = await window.systemCleaner.deep.analyzeWinSxS()
      setDeepStatus((prev) => (prev ? { ...prev, winSxS: ws } : prev))
      notify(ws.analyzed ? 'success' : 'warning', 'WinSxS DISM Analysis', ws.analyzed ? 'Component Store metrics updated.' : ws.rawSummary)
    } finally {
      setBusyAction(null)
    }
  }

  const handleInspectVss = async (): Promise<void> => {
    setBusyAction('vss-inspect')
    try {
      const { vss, restorePoints } = await window.systemCleaner.deep.inspectVss()
      setDeepStatus((prev) => (prev ? { ...prev, vss, restorePoints } : prev))
      notify(vss.available ? 'success' : 'warning', 'VSS Inspection', vss.available ? `Found ${formatBytes(vss.totalUsedBytes)} in Shadow Copies.` : vss.error)
    } finally {
      setBusyAction(null)
    }
  }

  const handleExecuteDeepAction = (
    action: string,
    params: Record<string, unknown>,
    confirmTitle: string,
    confirmDesc: string,
    danger = false
  ): void => {
    setConfirmState({
      title: confirmTitle,
      description: confirmDesc,
      confirmLabel: settings.dryRun ? 'Simulate Action' : 'Execute',
      danger,
      onConfirm: async () => {
        setBusyAction(action)
        try {
          const res = await window.systemCleaner.deep.execute(action, params)
          notify(
            res.success ? 'success' : 'error',
            res.success ? 'Deep System Action Complete' : 'Action Failed',
            `${res.message}${res.bytesReclaimed ? ` · Reclaimed ${formatBytes(res.bytesReclaimed)}` : ''}`
          )
          await Promise.all([handleRefreshDeep(), refreshCore()])
        } finally {
          setBusyAction(null)
        }
      }
    })
  }

  const handleAnalyzeDisk = async (rootPath: string): Promise<void> => {
    setScanningChannel('disk')
    setProgress({ channel: 'disk', phase: `Mapping ${rootPath}...`, currentPath: rootPath })
    try {
      const res = await window.systemCleaner.disk.analyze(rootPath)
      setDiskResult(res)
    } catch (err) {
      if (!String(err).includes('cancelled')) notify('error', 'Disk Map Error', String(err))
    } finally {
      setScanningChannel(null)
      setProgress(null)
    }
  }

  const handleRemoveGenericPaths = (
    paths: string[],
    mode: DeleteMode,
    category: string,
    totalBytes: number
  ): Promise<boolean> => {
    return new Promise((resolve) => {
      setConfirmState({
        title: `${mode === 'quarantine' ? 'Quarantine' : mode === 'recycle' ? 'Recycle' : 'Delete'} ${paths.length} item(s)?`,
        description: `Action: ${category} · Estimated size: ${formatBytes(totalBytes)} · Mode: ${mode.toUpperCase()}.`,
        details: paths.slice(0, 12),
        confirmLabel: `Proceed (${paths.length})`,
        danger: mode === 'permanent',
        onConfirm: async () => {
          const res = await window.systemCleaner.orphans.remove({
            paths,
            mode,
            category,
            reason: `${category} cleanup`
          })
          notify(
            res.itemsFailed > 0 && res.itemsProcessed === 0 ? 'error' : 'success',
            `${category} Complete`,
            `${res.itemsProcessed} processed · ${formatBytes(res.bytesReclaimed)} reclaimed${res.itemsFailed ? ` · ${res.itemsFailed} failed` : ''}`
          )
          await refreshCore()
          resolve(res.itemsProcessed > 0)
        }
      })
    })
  }

  const handleAddExclusion = async (exclPath: string): Promise<void> => {
    const updated = await window.systemCleaner.settings.addExclusion(exclPath)
    setSettings(updated)
    notify('info', 'Added to Exclusions', exclPath)
  }

  const handleRemoveExclusion = async (exclPath: string): Promise<void> => {
    const updated = await window.systemCleaner.settings.removeExclusion(exclPath)
    setSettings(updated)
  }

  const navItems: Array<{ id: NavSection; label: string; icon: React.ReactNode; badge?: string }> = [
    { id: 'overview', label: 'Overview', icon: <Gauge className="w-4 h-4" /> },
    {
      id: 'junk',
      label: 'Junk & Caches',
      icon: <Sparkles className="w-4 h-4" />,
      badge: junkResult && junkResult.totalBytes > 0 ? formatBytes(junkResult.totalBytes, 0) : undefined
    },
    {
      id: 'orphans',
      label: 'Orphaned Apps',
      icon: <FolderSearch className="w-4 h-4" />,
      badge:
        orphanResult && orphanResult.totalOrphanBytes + orphanResult.installerOrphanBytes > 0
          ? formatBytes(orphanResult.totalOrphanBytes + orphanResult.installerOrphanBytes, 0)
          : undefined
    },
    { id: 'deep-system', label: 'Deep System', icon: <Cpu className="w-4 h-4" /> },
    { id: 'disk-map', label: 'Disk Map', icon: <Layers className="w-4 h-4" /> },
    { id: 'hunters', label: 'File Hunters', icon: <FileSearch className="w-4 h-4" /> },
    {
      id: 'quarantine',
      label: 'Quarantine & Logs',
      icon: <Archive className="w-4 h-4" />,
      badge: quarantineRecords.length > 0 ? String(quarantineRecords.length) : undefined
    },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4" /> }
  ]

  const primaryDrive = overview?.drives[0]

  return (
    <div className="h-screen w-screen flex flex-col bg-[#0a0a09] text-[#faf8f9] overflow-hidden border border-[#232321]">
      {/* Custom Frameless Swiss Title Bar */}
      <header className="h-9 shrink-0 bg-[#121311] border-b border-[#232321] flex items-center justify-between pl-3.5 pr-0 select-none drag-region">
        <div className="flex items-center gap-2.5">
          {/* Brand geometric square mark matching the reference's crisp square icon */}
          <span className="w-3.5 h-3.5 bg-[#ece8df] inline-block relative shrink-0">
            <span className="absolute right-0 top-0 w-1.5 h-1.5 bg-[#f0c45a]" />
          </span>
          <span className="text-[13px] font-medium tracking-[-0.02em] text-[#faf8f9]">SystemCleanUpper</span>
          <span className="text-[11px] text-[#757570] border-l border-[#232321] pl-2.5">Windows Storage Engine</span>
        </div>

        <div className="flex items-center gap-2 no-drag">
          {settings.dryRun && (
            <span className="px-2 py-0.5 text-[10px] uppercase tracking-wider bg-[#272216] text-[#f0c45a] border border-[#453a1d]">
              Dry Run
            </span>
          )}
          <button
            onClick={() => {
              if (!overview?.isElevated) window.systemCleaner.system.relaunchAdmin()
            }}
            title={
              overview?.isElevated
                ? 'Running with Administrator privileges'
                : 'Click to relaunch session as Administrator'
            }
            className={`px-2 py-0.5 text-[10px] uppercase tracking-wider border flex items-center gap-1 cursor-pointer transition-colors ${
              overview?.isElevated
                ? 'bg-[#121c15] text-[#8ec79b] border-[#26382b]'
                : 'bg-[#161714] text-[#d6d6d5] border-[#2e2e2b] hover:border-[#f0c45a] hover:text-[#f0c45a]'
            }`}
          >
            <Shield className="w-3 h-3" />
            <span>{overview?.isElevated ? 'Admin' : 'Standard · Elevate'}</span>
          </button>

          <div className="flex items-center ml-1 border-l border-[#232321]">
            <button
              onClick={() => window.systemCleaner.window.minimize()}
              className="w-10 h-9 flex items-center justify-center text-[#a6a6a1] hover:text-[#faf8f9] hover:bg-[#1d1e1a] cursor-pointer"
              aria-label="Minimize"
            >
              <Minus className="w-3.5 h-3.5" />
            </button>
            <button
              onClick={() => window.systemCleaner.window.toggleMaximize()}
              className="w-10 h-9 flex items-center justify-center text-[#a6a6a1] hover:text-[#faf8f9] hover:bg-[#1d1e1a] cursor-pointer"
              aria-label="Maximize"
            >
              <Square className="w-3 h-3" />
            </button>
            <button
              onClick={() => window.systemCleaner.window.close()}
              className="w-10 h-9 flex items-center justify-center text-[#a6a6a1] hover:text-[#faf8f9] hover:bg-[#5e2d26] cursor-pointer"
              aria-label="Close"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Desktop Split: Left Rail + Workspace */}
      <div className="flex-1 flex min-h-0">
        {/* Left Navigation Rail — exact visual echo of the reference's slim sidebar + #f0c45a active indicator */}
        <aside className="w-[224px] shrink-0 bg-[#0e0f0d] border-r border-[#232321] flex flex-col justify-between select-none">
          <nav className="py-3">
            {navItems.map((item) => {
              const active = section === item.id
              return (
                <button
                  key={item.id}
                  onClick={() => setSection(item.id)}
                  className={`w-full px-4 py-2.5 flex items-center justify-between gap-2 text-[13px] font-medium transition-colors cursor-pointer relative ${
                    active
                      ? 'bg-[#171815] text-[#f0c45a]'
                      : 'text-[#a6a6a1] hover:text-[#faf8f9] hover:bg-[#141512]'
                  }`}
                >
                  {active && <span className="absolute left-0 top-0 bottom-0 w-[2px] bg-[#f0c45a]" />}
                  <span className="flex items-center gap-2.5 truncate">
                    {item.icon}
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge && (
                    <span
                      className={`text-[11px] tabular-nums px-1.5 py-0.25 ${
                        active ? 'bg-[#272216] text-[#f0c45a]' : 'bg-[#1a1b18] text-[#d6d6d5]'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              )
            })}
          </nav>

          {/* Compact Primary Drive Gauge anchored at sidebar base */}
          {primaryDrive && (
            <div className="p-4 border-t border-[#232321] bg-[#121311]">
              <div className="flex items-center justify-between text-[11px] uppercase tracking-wider text-[#a6a6a1]">
                <span>Drive {primaryDrive.letter}:</span>
                <span className={primaryDrive.usedPercent >= 88 ? 'text-[#f0c45a] font-medium' : 'text-[#d6d6d5]'}>
                  {primaryDrive.usedPercent.toFixed(0)}% used
                </span>
              </div>
              <div className="mt-2 h-1.5 bg-[#1e1f1c] w-full">
                <div
                  className={`h-full ${primaryDrive.usedPercent >= 88 ? 'bg-[#f0c45a]' : 'bg-[#ece8df]'}`}
                  style={{ width: `${Math.min(100, primaryDrive.usedPercent)}%` }}
                />
              </div>
              <div className="mt-2 flex items-center justify-between text-[12px] tabular-nums">
                <span className="text-[#faf8f9] font-medium">{formatBytes(primaryDrive.freeBytes)} free</span>
                <span className="text-[#8a8a85]">{formatBytes(primaryDrive.totalBytes, 0)}</span>
              </div>
            </div>
          )}
        </aside>

        {/* Scrollable Primary Workspace */}
        <main className="flex-1 min-w-0 overflow-y-auto px-7 py-6">
          <div className="max-w-[1260px] mx-auto pb-8">
            {section === 'overview' && (
              <OverviewView
                overview={overview}
                junkResult={junkResult}
                orphanResult={orphanResult}
                deepStatus={deepStatus}
                recentLogs={auditLogs}
                scanning={scanningChannel !== null}
                progress={progress}
                dryRun={settings.dryRun}
                onRunSmartAudit={handleFullSystemAudit}
                onSmartCleanSafe={handleSmartCleanSafe}
                onRefreshOverview={refreshCore}
                onCancelScan={handleCancelScan}
                onNavigate={setSection}
              />
            )}

            {section === 'junk' && (
              <JunkCleanerView
                result={junkResult}
                scanning={scanningChannel === 'junk'}
                cleaning={busyAction === 'junk-clean'}
                progress={progress}
                dryRun={settings.dryRun}
                defaultMode={settings.defaultModeSafe}
                onScan={handleScanJunk}
                onClean={handleCleanJunk}
                onCancel={handleCancelScan}
              />
            )}

            {section === 'orphans' && (
              <OrphanedAppsView
                result={orphanResult}
                scanning={scanningChannel === 'orphans'}
                acting={busyAction === 'orphan-remove'}
                progress={progress}
                dryRun={settings.dryRun}
                onScan={handleScanOrphans}
                onRemoveOrphans={handleRemoveOrphans}
                onDeleteRegistryKey={handleDeleteRegistryKey}
                onLaunchUninstaller={async (cmd, name) => {
                  const res = await window.systemCleaner.orphans.launchUninstaller(cmd)
                  notify(res.launched ? 'info' : 'error', `Uninstaller: ${name}`, res.message)
                }}
                onAddExclusion={handleAddExclusion}
                onCancel={handleCancelScan}
              />
            )}

            {section === 'deep-system' && (
              <DeepSystemView
                status={deepStatus}
                loading={scanningChannel === 'deep'}
                busyAction={busyAction}
                onRefresh={handleRefreshDeep}
                onAnalyzeWinSxS={handleAnalyzeWinSxS}
                onInspectVss={handleInspectVss}
                onExecuteDeepAction={handleExecuteDeepAction}
              />
            )}

            {section === 'disk-map' && (
              <DiskMapView
                drives={overview?.drives ?? []}
                username={overview?.username}
                result={diskResult}
                scanning={scanningChannel === 'disk'}
                progress={progress}
                onAnalyze={handleAnalyzeDisk}
                onCancel={handleCancelScan}
                onRemovePath={async (targetPath, mode, sizeBytes) => {
                  const ok = await handleRemoveGenericPaths([targetPath], mode, 'Disk Map Removal', sizeBytes)
                  if (ok && diskResult) handleAnalyzeDisk(diskResult.rootPath)
                }}
                onCompressNtfs={async (folderPath) => {
                  const res = await window.systemCleaner.disk.compressNtfs(folderPath, false)
                  notify(res.success ? 'success' : 'warning', 'NTFS Folder Compression', res.message)
                }}
                onAddExclusion={handleAddExclusion}
              />
            )}

            {section === 'hunters' && (
              <FileHuntersView
                scanning={scanningChannel === 'hunters'}
                progress={progress}
                defaultMinLargeMb={settings.minLargeFileMb}
                defaultStaleDays={settings.staleDevArtifactDays}
                onCancel={handleCancelScan}
                onRemovePaths={handleRemoveGenericPaths}
              />
            )}

            {section === 'quarantine' && (
              <QuarantineView
                records={quarantineRecords}
                vaultPath={vaultPath}
                logs={auditLogs}
                autoExpireDays={settings.autoExpireQuarantineDays}
                onRestore={async (rec) => {
                  const res = await window.systemCleaner.quarantine.restore(rec.id)
                  notify(res.success ? 'success' : 'error', res.success ? 'Restored' : 'Restore Conflict', res.message)
                  await refreshCore()
                }}
                onPurge={(rec) => {
                  setConfirmState({
                    title: 'Permanently Purge Quarantined Item?',
                    description: `Permanently deletes ${rec.originalPath} (${formatBytes(rec.sizeBytes)}) from the Quarantine Vault. This cannot be undone.`,
                    confirmLabel: 'Purge Permanently',
                    danger: true,
                    onConfirm: async () => {
                      const res = await window.systemCleaner.quarantine.purge(rec.id)
                      notify(res.success ? 'success' : 'error', 'Quarantine Purge', res.message)
                      await refreshCore()
                    }
                  })
                }}
                onPurgeExpired={async () => {
                  const res = await window.systemCleaner.quarantine.purgeExpired(settings.autoExpireQuarantineDays)
                  notify(
                    'info',
                    'Expired Quarantine Sweep',
                    `Purged ${res.purgedCount} item(s) older than ${settings.autoExpireQuarantineDays} days (${formatBytes(res.bytesFreed)}).`
                  )
                  await refreshCore()
                }}
                onPurgeAll={() => {
                  setConfirmState({
                    title: 'Empty Entire Quarantine Vault?',
                    description: `Permanently deletes all ${quarantineRecords.length} quarantined item(s). This frees disk space immediately and cannot be undone.`,
                    confirmLabel: 'Empty Vault',
                    danger: true,
                    onConfirm: async () => {
                      const res = await window.systemCleaner.quarantine.purgeAll()
                      notify('success', 'Vault Emptied', `Purged ${res.purgedCount} item(s) · Freed ${formatBytes(res.bytesFreed)}.`)
                      await refreshCore()
                    }
                  })
                }}
                onCreateRestorePoint={() =>
                  handleExecuteDeepAction(
                    'vss-create-restore-point',
                    { description: 'SystemCleanUpper Manual Checkpoint' },
                    'Create Windows System Restore Point?',
                    'Creates a fresh restore checkpoint via Windows System Protection.'
                  )
                }
                onExportAudit={async (fmt) => {
                  const res = await window.systemCleaner.audit.export(fmt)
                  if (res.exported) notify('success', 'Audit Exported', res.path)
                }}
                onClearLogs={async () => {
                  await window.systemCleaner.audit.clear()
                  await refreshCore()
                  notify('info', 'Audit History Cleared')
                }}
              />
            )}

            {section === 'settings' && (
              <SettingsView
                settings={settings}
                isElevated={overview?.isElevated ?? false}
                onUpdateSettings={async (patch) => {
                  const updated = await window.systemCleaner.settings.update(patch)
                  setSettings(updated)
                  notify('info', 'Settings Saved')
                }}
                onAddExclusion={handleAddExclusion}
                onRemoveExclusion={handleRemoveExclusion}
                onRelaunchAdmin={() => window.systemCleaner.system.relaunchAdmin()}
                onNotify={notify}
              />
            )}
          </div>
        </main>
      </div>

      <ConfirmModal state={confirmState} onClose={() => setConfirmState(null)} />
      <ToastStack toasts={toasts} onDismiss={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))} />
    </div>
  )
}
