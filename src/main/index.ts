import { app, BrowserWindow, dialog, ipcMain, session, shell } from 'electron'
import path from 'node:path'
import fs from 'node:fs'
import os from 'node:os'
import type { AppSettings, DeleteMode, ProgressEvent, StartupEntry } from '../shared/types'
import { SettingsStore } from './core/settings'
import { QuarantineManager } from './core/quarantine'
import { AuditLogStore } from './core/auditLog'
import { isProcessElevated, relaunchAsAdmin, runElevatedJob } from './core/elevation'
import { removePathsSafely } from './core/pathActions'
import { getSystemOverview } from './engines/driveInfo'
import { cleanJunkTargets, scanJunkTargets } from './engines/junkScanner'
import { launchAppUninstaller, scanOrphanedApps } from './engines/orphanScanner'
import { analyzeWinSxS, executeDeepAction, getDeepSystemStatus, inspectVssElevated } from './engines/deepSystem'
import { cancelDiskScan, compressFolderNtfs, runDiskAnalysis } from './engines/diskAnalyzer'
import {
  cancelDuplicateScan,
  findBrokenShortcuts,
  findDuplicateFiles,
  findEmptyFolders,
  findLargeFiles,
  findStaleDevArtifactsAndInstallers
} from './engines/fileHunters'
import { listStartupEntries, toggleStartupEntry } from './engines/startupManager'

let mainWindow: BrowserWindow | null = null
let activeAbortController: AbortController | null = null

let settingsStore: SettingsStore
let quarantineManager: QuarantineManager
let auditStore: AuditLogStore

function emitProgress(ev: ProgressEvent): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('scu:progress', ev)
  }
}

function createWindow(): void {
  const iconPath = fs.existsSync(path.join(process.resourcesPath || '', 'icon.ico'))
    ? path.join(process.resourcesPath, 'icon.ico')
    : path.resolve(process.cwd(), 'build', 'icon.ico')

  mainWindow = new BrowserWindow({
    width: 1380,
    height: 860,
    minWidth: 1080,
    minHeight: 700,
    show: false,
    frame: false,
    title: 'SystemCleanUpper',
    backgroundColor: '#0a0a09',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false
    }
  })

  mainWindow.on('ready-to-show', () => {
    mainWindow?.show()
  })

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('scu:window-state', { isMaximized: true })
  })
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('scu:window-state', { isMaximized: false })
  })

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//i.test(url)) {
      shell.openExternal(url).catch(() => {})
    }
    return { action: 'deny' }
  })

  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    mainWindow.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'))
  }
}

function registerIpcHandlers(): void {
  // Window chrome controls
  ipcMain.handle('window:minimize', () => mainWindow?.minimize())
  ipcMain.handle('window:toggleMaximize', () => {
    if (!mainWindow) return false
    if (mainWindow.isMaximized()) mainWindow.unmaximize()
    else mainWindow.maximize()
    return mainWindow.isMaximized()
  })
  ipcMain.handle('window:isMaximized', () => mainWindow?.isMaximized() ?? false)
  ipcMain.handle('window:close', () => mainWindow?.close())

  // System & Overview
  ipcMain.handle('system:overview', async () => getSystemOverview(auditStore, quarantineManager))
  ipcMain.handle('system:isElevated', async () => isProcessElevated())
  ipcMain.handle('system:relaunchAdmin', async () => {
    const ok = await relaunchAsAdmin(process.execPath, process.argv)
    if (ok) app.quit()
    return ok
  })
  ipcMain.handle('system:revealPath', async (_e, targetPath: string) => {
    if (targetPath && fs.existsSync(targetPath)) {
      shell.showItemInFolder(targetPath)
      return true
    }
    return false
  })
  ipcMain.handle('system:openExternal', async (_e, url: string) => {
    if (/^https:\/\//i.test(url)) {
      await shell.openExternal(url)
      return true
    }
    return false
  })
  ipcMain.handle('dialog:pickFolder', async () => {
    if (!mainWindow) return null
    const res = await dialog.showOpenDialog(mainWindow, {
      properties: ['openDirectory']
    })
    return res.canceled ? null : res.filePaths[0] ?? null
  })
  ipcMain.handle('scan:cancel', () => {
    activeAbortController?.abort()
    activeAbortController = null
    cancelDiskScan()
    cancelDuplicateScan()
    return true
  })

  // Junk & Caches
  ipcMain.handle('junk:scan', async () => {
    activeAbortController?.abort()
    activeAbortController = new AbortController()
    const cfg = settingsStore.get()
    const result = await scanJunkTargets(
      cfg.exclusions,
      cfg.includeBrowserCookies,
      emitProgress,
      activeAbortController.signal
    )
    auditStore.recordScan()
    return result
  })
  ipcMain.handle('junk:clean', async (_e, payload: { targetIds: string[]; mode: DeleteMode }) => {
    activeAbortController?.abort()
    activeAbortController = new AbortController()
    const cfg = settingsStore.get()
    return cleanJunkTargets(
      payload.targetIds,
      payload.mode,
      cfg.exclusions,
      cfg.dryRun,
      cfg.includeBrowserCookies,
      quarantineManager,
      auditStore,
      (p) => shell.trashItem(p),
      emitProgress,
      activeAbortController.signal
    )
  })

  // Orphaned Apps & Leftovers
  ipcMain.handle('orphans:scan', async (_e, opts?: { includeWindowsInstaller?: boolean }) => {
    activeAbortController?.abort()
    activeAbortController = new AbortController()
    const cfg = settingsStore.get()
    const result = await scanOrphanedApps(
      cfg.exclusions,
      opts ?? {},
      emitProgress,
      activeAbortController.signal
    )
    auditStore.recordScan()
    return result
  })
  ipcMain.handle(
    'orphans:remove',
    async (
      _e,
      payload: {
        paths: string[]
        mode: DeleteMode
        category: string
        reason: string
        allowWindowsInstallerFiles?: boolean
        requiresElevation?: boolean
      }
    ) => {
      activeAbortController?.abort()
      activeAbortController = new AbortController()
      const cfg = settingsStore.get()
      return removePathsSafely(
        payload,
        cfg.exclusions,
        cfg.dryRun,
        quarantineManager,
        auditStore,
        (p) => shell.trashItem(p),
        emitProgress,
        activeAbortController.signal
      )
    }
  )
  ipcMain.handle('orphans:deleteRegistryKey', async (_e, registryKey: string) => {
    const cfg = settingsStore.get()
    if (cfg.dryRun) {
      return { success: true, message: `Dry-run: would back up and delete ${registryKey}` }
    }
    const res = await runElevatedJob({
      action: 'delete-registry-uninstall-key',
      params: { registryKey }
    })
    auditStore.append({
      action: 'Remove Broken Uninstall Registry Entry',
      mode: 'system',
      dryRun: false,
      bytesReclaimed: 0,
      itemsProcessed: res.success ? 1 : 0,
      itemsFailed: res.success ? 0 : 1,
      durationMs: 0,
      summary: `${registryKey}: ${res.message}`
    })
    return res
  })
  ipcMain.handle('orphans:launchUninstaller', async (_e, uninstallString: string) => {
    return launchAppUninstaller(uninstallString)
  })

  // Deep System & Hidden Sinks
  ipcMain.handle('deep:status', async (_e, opts?: { runElevatedProbes?: boolean }) => {
    emitProgress({
      channel: 'deep',
      operation: 'loading',
      phase: 'Reading DriverStore, Hibernation, Pagefile, CompactOS & WSL2 disks...',
      cancellable: false
    })
    return getDeepSystemStatus(opts ?? {})
  })
  ipcMain.handle('deep:analyzeWinSxS', async () => {
    emitProgress({
      channel: 'deep',
      operation: 'system',
      phase: 'Analyzing WinSxS Component Store via DISM (this can take 1–2 min)...',
      cancellable: false
    })
    return analyzeWinSxS()
  })
  ipcMain.handle('deep:inspectVss', async () => {
    emitProgress({
      channel: 'deep',
      operation: 'system',
      phase: 'Querying Volume Shadow Copy storage & restore points...',
      cancellable: false
    })
    return inspectVssElevated()
  })
  ipcMain.handle('deep:execute', async (_e, payload: { action: string; params?: Record<string, unknown> }) => {
    const cfg = settingsStore.get()
    emitProgress({
      channel: 'deep',
      operation: 'system',
      phase: `Executing deep system action: ${payload.action}...`,
      cancellable: false
    })
    return executeDeepAction(payload.action, payload.params ?? {}, cfg.dryRun, auditStore)
  })

  // Disk Map Analyzer
  ipcMain.handle('disk:analyze', async (_e, rootPath: string) => {
    const cfg = settingsStore.get()
    return runDiskAnalysis(rootPath, cfg.exclusions, emitProgress)
  })
  ipcMain.handle('disk:cancel', () => {
    cancelDiskScan()
    return true
  })
  ipcMain.handle('disk:compressNtfs', async (_e, payload: { folderPath: string; uncompress?: boolean }) => {
    const cfg = settingsStore.get()
    if (cfg.dryRun) {
      return { success: true, message: `Dry-run: would toggle NTFS compression on ${payload.folderPath}`, output: '' }
    }
    emitProgress({
      channel: 'disk',
      operation: 'system',
      phase: `${payload.uncompress ? 'Decompressing' : 'Compressing'} NTFS folder...`,
      currentPath: payload.folderPath,
      cancellable: false
    })
    return compressFolderNtfs(payload.folderPath, payload.uncompress ?? false)
  })

  // File Hunters
  ipcMain.handle('hunters:largeFiles', async (_e, payload: { roots: string[]; minSizeMb: number }) => {
    activeAbortController?.abort()
    activeAbortController = new AbortController()
    const cfg = settingsStore.get()
    const roots = payload.roots.length > 0 ? payload.roots : [os.homedir()]
    return findLargeFiles(roots, payload.minSizeMb, cfg.exclusions, emitProgress, activeAbortController.signal)
  })
  ipcMain.handle('hunters:duplicates', async (_e, payload: { roots: string[]; minSizeBytes: number }) => {
    const cfg = settingsStore.get()
    const roots = payload.roots.length > 0 ? payload.roots : [os.homedir()]
    return findDuplicateFiles(roots, payload.minSizeBytes, cfg.exclusions, emitProgress)
  })
  ipcMain.handle('hunters:devArtifacts', async (_e, payload: { roots: string[]; minStaleDays: number }) => {
    activeAbortController?.abort()
    activeAbortController = new AbortController()
    const cfg = settingsStore.get()
    const home = os.homedir()
    const roots =
      payload.roots.length > 0
        ? payload.roots
        : [path.join(home, 'Downloads'), path.join(home, 'Desktop'), path.join(home, 'Documents')]
    return findStaleDevArtifactsAndInstallers(
      roots,
      payload.minStaleDays,
      cfg.exclusions,
      emitProgress,
      activeAbortController.signal
    )
  })
  ipcMain.handle('hunters:emptyFolders', async (_e, roots: string[]) => {
    activeAbortController?.abort()
    activeAbortController = new AbortController()
    const cfg = settingsStore.get()
    const home = os.homedir()
    const targets = roots.length > 0 ? roots : [path.join(home, 'Downloads'), path.join(home, 'Documents')]
    return findEmptyFolders(targets, cfg.exclusions, activeAbortController.signal, emitProgress)
  })
  ipcMain.handle('hunters:brokenShortcuts', async (_e, roots?: string[]) => {
    emitProgress({
      channel: 'hunters',
      operation: 'scan',
      phase: 'Checking Desktop & Start Menu shortcuts...',
      cancellable: false
    })
    return findBrokenShortcuts(roots)
  })

  // Quarantine Vault & Audit Logs
  ipcMain.handle('quarantine:list', () => quarantineManager.list())
  ipcMain.handle('quarantine:vaultPath', () => quarantineManager.getVaultPath())
  ipcMain.handle('quarantine:restore', async (_e, id: string) => {
    emitProgress({
      channel: 'quarantine',
      operation: 'restore',
      phase: 'Restoring item from Quarantine Vault...',
      cancellable: false
    })
    const res = await quarantineManager.restore(id)
    if (res.success) {
      auditStore.append({
        action: 'Quarantine Restore',
        mode: 'system',
        dryRun: false,
        bytesReclaimed: 0,
        itemsProcessed: 1,
        itemsFailed: 0,
        durationMs: 0,
        summary: res.message
      })
    }
    return res
  })
  ipcMain.handle('quarantine:purge', async (_e, id: string) => {
    emitProgress({
      channel: 'quarantine',
      operation: 'delete',
      phase: 'Permanently purging item from Quarantine Vault...',
      cancellable: false
    })
    return quarantineManager.purge(id)
  })
  ipcMain.handle('quarantine:purgeExpired', async (_e, days: number) =>
    quarantineManager.purgeExpired(days, emitProgress)
  )
  ipcMain.handle('quarantine:purgeAll', async () => quarantineManager.purgeAll(emitProgress))

  ipcMain.handle('audit:list', () => auditStore.list())
  ipcMain.handle('audit:clear', () => {
    auditStore.clear()
    return true
  })
  ipcMain.handle('audit:export', async (_e, format: 'json' | 'csv') => {
    if (!mainWindow) return { exported: false }
    const res = await dialog.showSaveDialog(mainWindow, {
      title: 'Export SystemCleanUpper Audit Log',
      defaultPath: `systemcleanupper-audit-${new Date().toISOString().slice(0, 10)}.${format}`,
      filters:
        format === 'csv'
          ? [{ name: 'CSV Spreadsheet', extensions: ['csv'] }]
          : [{ name: 'JSON Report', extensions: ['json'] }]
    })
    if (res.canceled || !res.filePath) return { exported: false }
    const content = format === 'csv' ? auditStore.exportCSV() : JSON.stringify(auditStore.list(), null, 2)
    fs.writeFileSync(res.filePath, content, 'utf-8')
    return { exported: true, path: res.filePath }
  })

  // Settings & Startup Items
  ipcMain.handle('settings:get', () => settingsStore.get())
  ipcMain.handle('settings:update', (_e, patch: Partial<AppSettings>) => settingsStore.update(patch))
  ipcMain.handle('settings:addExclusion', (_e, exclPath: string) => settingsStore.addExclusion(exclPath))
  ipcMain.handle('settings:removeExclusion', (_e, exclPath: string) => settingsStore.removeExclusion(exclPath))
  ipcMain.handle('startup:list', async () => listStartupEntries())
  ipcMain.handle('startup:toggle', async (_e, payload: { entry: StartupEntry; enable: boolean }) => {
    return toggleStartupEntry(payload.entry, payload.enable)
  })
}

app.whenReady().then(() => {
  const userDataDir = app.getPath('userData')
  settingsStore = new SettingsStore(userDataDir)
  quarantineManager = new QuarantineManager()
  auditStore = new AuditLogStore(userDataDir)

  // Apply strict CSP in production builds
  if (app.isPackaged) {
    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
      callback({
        responseHeaders: {
          ...details.responseHeaders,
          'Content-Security-Policy': [
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:;"
          ]
        }
      })
    })
  }

  registerIpcHandlers()
  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  cancelDiskScan()
  cancelDuplicateScan()
  if (process.platform !== 'darwin') app.quit()
})
