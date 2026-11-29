import { contextBridge, ipcRenderer } from 'electron'
import type {
  AppSettings,
  AuditLogEntry,
  BrokenShortcutEntry,
  CleanOperationResult,
  DeepActionResult,
  DeepSystemStatus,
  DeleteMode,
  DevArtifactEntry,
  DiskScanResult,
  DuplicateGroup,
  EmptyFolderEntry,
  JunkScanResult,
  LargeFileEntry,
  OrphanScanResult,
  ProgressEvent,
  QuarantineRecord,
  RestorePointInfo,
  StartupEntry,
  SystemOverview,
  VssStatus,
  WinSxSStatus
} from '../shared/types'

const api = {
  window: {
    minimize: (): Promise<void> => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: (): Promise<boolean> => ipcRenderer.invoke('window:toggleMaximize'),
    isMaximized: (): Promise<boolean> => ipcRenderer.invoke('window:isMaximized'),
    close: (): Promise<void> => ipcRenderer.invoke('window:close'),
    onStateChange: (cb: (state: { isMaximized: boolean }) => void): (() => void) => {
      const listener = (_e: Electron.IpcRendererEvent, state: { isMaximized: boolean }) => cb(state)
      ipcRenderer.on('scu:window-state', listener)
      return () => ipcRenderer.removeListener('scu:window-state', listener)
    }
  },
  system: {
    getOverview: (): Promise<SystemOverview> => ipcRenderer.invoke('system:overview'),
    isElevated: (): Promise<boolean> => ipcRenderer.invoke('system:isElevated'),
    relaunchAdmin: (): Promise<boolean> => ipcRenderer.invoke('system:relaunchAdmin'),
    revealPath: (targetPath: string): Promise<boolean> => ipcRenderer.invoke('system:revealPath', targetPath),
    openExternal: (url: string): Promise<boolean> => ipcRenderer.invoke('system:openExternal', url),
    pickFolder: (): Promise<string | null> => ipcRenderer.invoke('dialog:pickFolder'),
    cancelActiveScan: (): Promise<boolean> => ipcRenderer.invoke('scan:cancel')
  },
  junk: {
    scan: (): Promise<JunkScanResult> => ipcRenderer.invoke('junk:scan'),
    clean: (targetIds: string[], mode: DeleteMode): Promise<CleanOperationResult> =>
      ipcRenderer.invoke('junk:clean', { targetIds, mode })
  },
  orphans: {
    scan: (opts?: { includeWindowsInstaller?: boolean }): Promise<OrphanScanResult> =>
      ipcRenderer.invoke('orphans:scan', opts),
    remove: (payload: {
      paths: string[]
      mode: DeleteMode
      category: string
      reason: string
      allowWindowsInstallerFiles?: boolean
      requiresElevation?: boolean
    }): Promise<CleanOperationResult> => ipcRenderer.invoke('orphans:remove', payload),
    deleteRegistryKey: (registryKey: string): Promise<{ success: boolean; message: string }> =>
      ipcRenderer.invoke('orphans:deleteRegistryKey', registryKey),
    launchUninstaller: (uninstallString: string): Promise<{ launched: boolean; message: string }> =>
      ipcRenderer.invoke('orphans:launchUninstaller', uninstallString)
  },
  deep: {
    getStatus: (opts?: { runElevatedProbes?: boolean }): Promise<DeepSystemStatus> =>
      ipcRenderer.invoke('deep:status', opts),
    analyzeWinSxS: (): Promise<WinSxSStatus> => ipcRenderer.invoke('deep:analyzeWinSxS'),
    inspectVss: (): Promise<{ vss: VssStatus; restorePoints: RestorePointInfo[] }> =>
      ipcRenderer.invoke('deep:inspectVss'),
    execute: (action: string, params?: Record<string, unknown>): Promise<DeepActionResult> =>
      ipcRenderer.invoke('deep:execute', { action, params })
  },
  disk: {
    analyze: (rootPath: string): Promise<DiskScanResult> => ipcRenderer.invoke('disk:analyze', rootPath),
    cancel: (): Promise<boolean> => ipcRenderer.invoke('disk:cancel'),
    compressNtfs: (
      folderPath: string,
      uncompress = false
    ): Promise<{ success: boolean; message: string; output: string }> =>
      ipcRenderer.invoke('disk:compressNtfs', { folderPath, uncompress })
  },
  hunters: {
    findLargeFiles: (roots: string[], minSizeMb: number): Promise<LargeFileEntry[]> =>
      ipcRenderer.invoke('hunters:largeFiles', { roots, minSizeMb }),
    findDuplicates: (roots: string[], minSizeBytes: number): Promise<DuplicateGroup[]> =>
      ipcRenderer.invoke('hunters:duplicates', { roots, minSizeBytes }),
    findDevArtifacts: (roots: string[], minStaleDays: number): Promise<DevArtifactEntry[]> =>
      ipcRenderer.invoke('hunters:devArtifacts', { roots, minStaleDays }),
    findEmptyFolders: (roots: string[]): Promise<EmptyFolderEntry[]> =>
      ipcRenderer.invoke('hunters:emptyFolders', roots),
    findBrokenShortcuts: (roots?: string[]): Promise<BrokenShortcutEntry[]> =>
      ipcRenderer.invoke('hunters:brokenShortcuts', roots)
  },
  quarantine: {
    list: (): Promise<QuarantineRecord[]> => ipcRenderer.invoke('quarantine:list'),
    vaultPath: (): Promise<string> => ipcRenderer.invoke('quarantine:vaultPath'),
    restore: (id: string): Promise<{ success: boolean; message: string; restoredPath?: string }> =>
      ipcRenderer.invoke('quarantine:restore', id),
    purge: (id: string): Promise<{ success: boolean; bytesFreed: number; message: string }> =>
      ipcRenderer.invoke('quarantine:purge', id),
    purgeExpired: (days: number): Promise<{ purgedCount: number; bytesFreed: number }> =>
      ipcRenderer.invoke('quarantine:purgeExpired', days),
    purgeAll: (): Promise<{ purgedCount: number; bytesFreed: number }> => ipcRenderer.invoke('quarantine:purgeAll')
  },
  audit: {
    list: (): Promise<AuditLogEntry[]> => ipcRenderer.invoke('audit:list'),
    clear: (): Promise<boolean> => ipcRenderer.invoke('audit:clear'),
    export: (format: 'json' | 'csv'): Promise<{ exported: boolean; path?: string }> =>
      ipcRenderer.invoke('audit:export', format)
  },
  settings: {
    get: (): Promise<AppSettings> => ipcRenderer.invoke('settings:get'),
    update: (patch: Partial<AppSettings>): Promise<AppSettings> => ipcRenderer.invoke('settings:update', patch),
    addExclusion: (exclPath: string): Promise<AppSettings> => ipcRenderer.invoke('settings:addExclusion', exclPath),
    removeExclusion: (exclPath: string): Promise<AppSettings> => ipcRenderer.invoke('settings:removeExclusion', exclPath)
  },
  startup: {
    list: (): Promise<StartupEntry[]> => ipcRenderer.invoke('startup:list'),
    toggle: (entry: StartupEntry, enable: boolean): Promise<{ success: boolean; message: string }> =>
      ipcRenderer.invoke('startup:toggle', { entry, enable })
  },
  onProgress: (cb: (ev: ProgressEvent) => void): (() => void) => {
    const listener = (_e: Electron.IpcRendererEvent, ev: ProgressEvent) => cb(ev)
    ipcRenderer.on('scu:progress', listener)
    return () => ipcRenderer.removeListener('scu:progress', listener)
  }
}

export type SystemCleanerApi = typeof api

contextBridge.exposeInMainWorld('systemCleaner', api)
