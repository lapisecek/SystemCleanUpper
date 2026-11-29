import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import type {
  ConfidenceLevel,
  InstalledAppEntry,
  OrphanItem,
  OrphanScanResult,
  OrphanSourceType,
  ProgressEvent
} from '../../shared/types'
import { isProcessElevated, runElevatedJob, runPowerShell } from '../core/elevation'
import { normalizeWinPath, safeMeasurePath, toLongPath } from '../core/safetyGuard'

// Strict core OS, hardware, and shared vendor whitelist — NEVER flagged as orphaned!
export const CORE_PROTECTED_VENDOR_NAMES = new Set([
  'microsoft',
  'windows',
  'windowsapps',
  'windows defender',
  'windows nt',
  'windows mail',
  'windows media player',
  'windows multimedia platform',
  'windows photo viewer',
  'windows portable devices',
  'windows security',
  'windows sidebar',
  'windows powershell',
  'powershell',
  'common files',
  'internet explorer',
  'reference assemblies',
  'msbuild',
  'dotnet',
  'packages',
  'temp',
  'cache',
  'caches',
  'crashdumps',
  'd3dscache',
  'fontcache',
  'elevateddiagnostics',
  'connecteddevicesplatform',
  'diagnostics',
  'history',
  'identities',
  'local',
  'locallow',
  'roaming',
  'programs',
  'publishers',
  'speech',
  'systemcertificates',
  'application data',
  'start menu',
  'templates',
  'sendto',
  'nethood',
  'printhood',
  'recent',
  'cookies',
  'desktop',
  'documents',
  'downloads',
  'intel',
  'amd',
  'nvidia',
  'nvidia corporation',
  'realtek',
  'qualcomm',
  'broadcom',
  'logitech',
  'razer',
  'corsair',
  'asus',
  'msi',
  'gigabyte',
  'dell',
  'hp',
  'lenovo',
  'acer',
  'google',
  'mozilla',
  'apple',
  'apple computer',
  'adobe',
  'systemcleanupper',
  'package cache',
  'regid.1991-06.com.microsoft',
  'usoshared',
  'usoprivate',
  'ssh',
  'gnupg',
  'npm-cache',
  'pip',
  'uv',
  'pnpm',
  'yarn',
  'pypoetry',
  'go-build',
  'pub',
  'electron',
  'electron-builder',
  'cypress',
  'nuget',
  'chocolatey',
  'scoop',
  'conda',
  'docker',
  'ollama',
  'virtualstore',
  'squirreltemp',
  'cef',
  'com.squirrel',
  'ms-playwright',
  'gtk-2.0',
  'gtk-3.0',
  'qtproject',
  'vulkan',
  'opengl',
  'khronos',
  'dotnetcli',
  'winget'
])

export function normalizeMatchToken(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\b(inc|llc|ltd|corp|corporation|gmbh|co|software|technologies|studios|labs|interactive|games|desktop|client|app|setup|installer|x64|x86|64-bit|32-bit)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '')
    .trim()
}

export function extractMatchTokens(raw: string): string[] {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
  const parts = cleaned.split(/\s+/).filter((t) => t.length >= 3)
  const full = normalizeMatchToken(raw)
  const set = new Set<string>()
  if (full.length >= 3) set.add(full)
  for (const p of parts) {
    if (
      ![
        'the',
        'for',
        'and',
        'app',
        'pro',
        'win',
        'windows',
        'desktop',
        'client',
        'software',
        'system',
        'data',
        'cache',
        'local',
        'user',
        'inc',
        'llc',
        'ltd',
        'corp',
        'update',
        'updater',
        'helper',
        'service',
        'runtime',
        'redistributable',
        'version',
        'edition'
      ].includes(p)
    ) {
      set.add(p)
    }
  }
  return Array.from(set)
}

export interface ActiveInventory {
  installedApps: InstalledAppEntry[]
  brokenRegistryKeys: OrphanItem[]
  activeNormalizedNames: Set<string>
  activeTokens: Set<string>
}

interface RawUninstallRow {
  RegistryKey: string
  DisplayName: string
  Publisher: string
  DisplayVersion: string
  InstallDate: string
  InstallLocation: string
  UninstallString: string
  QuietUninstallString: string
  EstimatedSizeKB: number
}

interface RawInventoryPayload {
  uninstalls: RawUninstallRow[]
  appxNames: string[]
  serviceNames: string[]
  processNames: string[]
}

export function extractExecutableFromUninstallString(cmd: string): string | null {
  if (!cmd) return null
  const trimmed = cmd.trim()
  // Ignore msiexec / rundll32 / cmd wrappers when checking broken paths
  if (/^(msiexec|rundll32|cmd|powershell)/i.test(trimmed)) return null
  const quoted = trimmed.match(/^"([^"]+\.(?:exe|bat|cmd|msi))"/i)
  if (quoted) return quoted[1]
  const unquoted = trimmed.match(/^([A-Za-z]:\\[^\s"]+\.(?:exe|bat|cmd|msi))/i)
  if (unquoted) return unquoted[1]
  return null
}

async function gatherActiveInventory(): Promise<ActiveInventory> {
  const script = `
    $regPaths = @(
      @{ Path = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'; Prefix = 'HKLM\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall' },
      @{ Path = 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'; Prefix = 'HKLM\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall' },
      @{ Path = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'; Prefix = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall' }
    )
    $uninstalls = @()
    foreach ($rp in $regPaths) {
      Get-ItemProperty -Path $rp.Path -ErrorAction SilentlyContinue | ForEach-Object {
        if ($_.DisplayName -and -not $_.SystemComponent) {
          $uninstalls += [PSCustomObject]@{
            RegistryKey          = "$($rp.Prefix)\\$($_.PSChildName)"
            DisplayName          = [string]$_.DisplayName
            Publisher            = [string]$_.Publisher
            DisplayVersion       = [string]$_.DisplayVersion
            InstallDate          = [string]$_.InstallDate
            InstallLocation      = [string]$_.InstallLocation
            UninstallString      = [string]$_.UninstallString
            QuietUninstallString = [string]$_.QuietUninstallString
            EstimatedSizeKB      = if ($_.EstimatedSize) { [long]$_.EstimatedSize } else { 0 }
          }
        }
      }
    }

    $appxNames = @()
    try {
      $appxNames = @(Get-AppxPackage -ErrorAction SilentlyContinue | ForEach-Object { @($_.Name, $_.PublisherId, $_.PackageFamilyName) } | Where-Object { $_ })
    } catch {}

    $serviceNames = @()
    try {
      $serviceNames = @(Get-CimInstance Win32_Service -ErrorAction SilentlyContinue | ForEach-Object { @($_.Name, $_.DisplayName, $_.PathName) } | Where-Object { $_ })
    } catch {}

    $processNames = @(Get-Process -ErrorAction SilentlyContinue | Select-Object -ExpandProperty ProcessName -Unique)

    [PSCustomObject]@{
      uninstalls   = $uninstalls
      appxNames    = $appxNames
      serviceNames = $serviceNames
      processNames = $processNames
    } | ConvertTo-Json -Depth 4 -Compress
  `

  const res = await runPowerShell(script, 30000)
  let payload: RawInventoryPayload = { uninstalls: [], appxNames: [], serviceNames: [], processNames: [] }
  try {
    const parsed = JSON.parse(res.stdout.trim()) as Partial<RawInventoryPayload>
    payload = {
      uninstalls: Array.isArray(parsed.uninstalls) ? parsed.uninstalls : [],
      appxNames: Array.isArray(parsed.appxNames) ? parsed.appxNames : [],
      serviceNames: Array.isArray(parsed.serviceNames) ? parsed.serviceNames : [],
      processNames: Array.isArray(parsed.processNames) ? parsed.processNames : []
    }
  } catch {
    // fallback empty
  }

  const activeNormalizedNames = new Set<string>()
  const activeTokens = new Set<string>()
  const installedApps: InstalledAppEntry[] = []
  const brokenRegistryKeys: OrphanItem[] = []

  const registerString = (s?: string): void => {
    if (!s) return
    const n = normalizeMatchToken(s)
    if (n.length >= 2) activeNormalizedNames.add(n)
    for (const t of extractMatchTokens(s)) activeTokens.add(t)
  }

  const seenNames = new Set<string>()
  for (const row of payload.uninstalls) {
    registerString(row.DisplayName)
    registerString(row.Publisher)
    if (row.InstallLocation) {
      registerString(path.win32.basename(row.InstallLocation.replace(/[\\/]+$/, '')))
    }

    const uninstExe = extractExecutableFromUninstallString(row.UninstallString || row.QuietUninstallString)
    const locExists = row.InstallLocation ? fs.existsSync(row.InstallLocation.replace(/"/g, '')) : true
    const exeExists = uninstExe ? fs.existsSync(uninstExe) : true
    const isBroken = Boolean((row.InstallLocation && !locExists && (!uninstExe || !exeExists)) || (uninstExe && !exeExists && !row.InstallLocation))

    if (isBroken) {
      brokenRegistryKeys.push({
        id: crypto.createHash('sha1').update(row.RegistryKey).digest('hex').slice(0, 14),
        name: row.DisplayName,
        path: row.InstallLocation || uninstExe || row.RegistryKey,
        source: 'registry-uninstall',
        sizeBytes: 0,
        fileCount: 0,
        lastModifiedAt: Date.now(),
        daysSinceModified: 0,
        confidence: 'high',
        reason: `Uninstall entry points to missing path (${row.InstallLocation || uninstExe}).`,
        requiresElevation: row.RegistryKey.startsWith('HKLM'),
        registryKey: row.RegistryKey,
        displayName: row.DisplayName,
        publisher: row.Publisher
      })
    }

    const dedupeKey = `${row.DisplayName.toLowerCase()}::${row.DisplayVersion}`
    if (!seenNames.has(dedupeKey)) {
      seenNames.add(dedupeKey)
      installedApps.push({
        id: crypto.createHash('sha1').update(row.RegistryKey).digest('hex').slice(0, 14),
        displayName: row.DisplayName,
        publisher: row.Publisher || 'Unknown',
        version: row.DisplayVersion || '',
        installDate: row.InstallDate || '',
        installLocation: (row.InstallLocation || '').replace(/"/g, ''),
        uninstallString: row.UninstallString || '',
        quietUninstallString: row.QuietUninstallString || undefined,
        registryKey: row.RegistryKey,
        estimatedSizeBytes: (Number(row.EstimatedSizeKB) || 0) * 1024,
        appDataPaths: [],
        appDataSizeBytes: 0,
        totalFootprintBytes: (Number(row.EstimatedSizeKB) || 0) * 1024,
        isBroken
      })
    }
  }

  for (const s of payload.appxNames) registerString(s)
  for (const s of payload.serviceNames) registerString(s)
  for (const s of payload.processNames) registerString(s)

  // Also index existing directories inside Program Files, Program Files (x86), and LocalAppData\Programs
  const sysDrive = process.env.SystemDrive || 'C:'
  const programRoots = [
    process.env.ProgramFiles || `${sysDrive}\\Program Files`,
    process.env['ProgramFiles(x86)'] || `${sysDrive}\\Program Files (x86)`,
    path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'Programs')
  ]
  for (const root of programRoots) {
    if (!fs.existsSync(root)) continue
    try {
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (entry.isDirectory()) registerString(entry.name)
      }
    } catch {
      // ignore
    }
  }

  return { installedApps, brokenRegistryKeys, activeNormalizedNames, activeTokens }
}

export function isFolderMatchedToActiveSoftware(
  folderName: string,
  activeNormalizedNames: Set<string>,
  activeTokens: Set<string>
): boolean {
  const lower = folderName.toLowerCase().trim()
  if (CORE_PROTECTED_VENDOR_NAMES.has(lower)) return true
  if (lower.startsWith('.') || lower.startsWith('ms-') || lower.startsWith('microsoft')) return true

  const norm = normalizeMatchToken(folderName)
  if (!norm || norm.length < 2) return true
  if (activeNormalizedNames.has(norm)) return true

  // Substring match against normalized installed names (for vendor/app folder like "JetBrains" matching "JetBrains Toolbox")
  for (const active of activeNormalizedNames) {
    if (active.length >= 4 && norm.length >= 4) {
      if (active.includes(norm) || norm.includes(active)) return true
    }
  }

  // Multi-token match check
  const folderTokens = extractMatchTokens(folderName)
  if (folderTokens.length > 0 && folderTokens.every((t) => activeTokens.has(t))) {
    return true
  }

  return false
}

export function scoreOrphanConfidence(daysSinceModified: number, sizeBytes: number): ConfidenceLevel {
  if (daysSinceModified >= 60 && sizeBytes >= 1024 * 1024) return 'high'
  if (daysSinceModified >= 14) return 'medium'
  return 'review'
}

export async function scanOrphanedApps(
  exclusions: string[],
  options: { includeWindowsInstaller?: boolean } = {},
  onProgress?: (ev: ProgressEvent) => void,
  signal?: AbortSignal
): Promise<OrphanScanResult> {
  const start = Date.now()
  onProgress?.({
    channel: 'orphans',
    operation: 'scan',
    phase: 'Building installed software & active service inventory...',
    percent: 10,
    cancellable: true
  })
  const inventory = await gatherActiveInventory()

  const home = os.homedir()
  const local = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local')
  const roaming = process.env.APPDATA || path.join(home, 'AppData', 'Roaming')
  const localLow = path.join(home, 'AppData', 'LocalLow')
  const programData = process.env.ProgramData || `${process.env.SystemDrive || 'C:'}\\ProgramData`

  const rootsToScan: Array<{ dir: string; source: OrphanSourceType; requiresElevation: boolean }> = [
    { dir: local, source: 'appdata-local', requiresElevation: false },
    { dir: roaming, source: 'appdata-roaming', requiresElevation: false },
    { dir: localLow, source: 'appdata-locallow', requiresElevation: false },
    { dir: programData, source: 'programdata', requiresElevation: true }
  ]

  const orphans: OrphanItem[] = []
  const now = Date.now()
  const exclLower = exclusions.map((e) => normalizeWinPath(e).toLowerCase())

  // Map AppData folders to installed apps too so the Uninstaller tab shows TRUE footprint!
  const appMatchIndex = inventory.installedApps.map((app) => ({
    app,
    normName: normalizeMatchToken(app.displayName),
    normPub: normalizeMatchToken(app.publisher)
  }))

  let stepIdx = 0
  for (const rootInfo of rootsToScan) {
    if (signal?.aborted) break
    stepIdx++
    onProgress?.({
      channel: 'orphans',
      operation: 'scan',
      phase: `Cross-referencing ${rootInfo.source}...`,
      currentPath: rootInfo.dir,
      percent: 15 + Math.round((stepIdx / rootsToScan.length) * 55),
      cancellable: true
    })

    if (!fs.existsSync(rootInfo.dir)) continue
    let entries: fs.Dirent[]
    try {
      entries = await fsp.readdir(toLongPath(rootInfo.dir), { withFileTypes: true })
    } catch {
      continue
    }

    for (const entry of entries) {
      if (signal?.aborted) break
      if (!entry.isDirectory() || entry.isSymbolicLink()) continue

      const fullPath = path.win32.join(rootInfo.dir, entry.name)
      const fullLower = fullPath.toLowerCase()
      if (exclLower.some((ex) => fullLower === ex || fullLower.startsWith(`${ex}\\`))) continue

      const matched = isFolderMatchedToActiveSoftware(
        entry.name,
        inventory.activeNormalizedNames,
        inventory.activeTokens
      )

      if (matched) {
        // Associate with installed app for true footprint display (fast top-level measure only for appdata)
        if (rootInfo.source !== 'programdata') {
          const folderNorm = normalizeMatchToken(entry.name)
          if (folderNorm.length >= 4 && !CORE_PROTECTED_VENDOR_NAMES.has(entry.name.toLowerCase())) {
            const matchApp = appMatchIndex.find(
              (a) => a.normName === folderNorm || (a.normName.length >= 5 && a.normName.includes(folderNorm))
            )
            if (matchApp) {
              matchApp.app.appDataPaths.push(fullPath)
            }
          }
        }
        continue
      }

      const measured = await safeMeasurePath(fullPath, { exclusions, signal, maxDepth: 16 })
      // Skip completely empty 0-byte stub folders under 1KB if recently touched
      const lastMod = measured.latestMtimeMs || now
      const daysOld = Math.max(0, Math.floor((now - lastMod) / (24 * 60 * 60 * 1000)))
      if (measured.sizeBytes < 4096 && daysOld < 30) continue

      const confidence = scoreOrphanConfidence(daysOld, measured.sizeBytes)
      orphans.push({
        id: crypto.createHash('sha1').update(fullLower).digest('hex').slice(0, 14),
        name: entry.name,
        path: fullPath,
        source: rootInfo.source,
        sizeBytes: measured.sizeBytes,
        fileCount: measured.fileCount,
        lastModifiedAt: lastMod,
        daysSinceModified: daysOld,
        confidence,
        reason: `No matching installed app, Appx package, service, or Program Files entry; untouched for ${daysOld} day(s).`,
        requiresElevation: rootInfo.requiresElevation
      })
    }
  }

  // Measure associated AppData for top installed apps (fast bounded pass)
  onProgress?.({
    channel: 'orphans',
    operation: 'scan',
    phase: 'Computing combined footprints for installed apps...',
    percent: 78,
    cancellable: true
  })
  const appsWithData = inventory.installedApps.filter((a) => a.appDataPaths.length > 0).slice(0, 60)
  for (const app of appsWithData) {
    if (signal?.aborted) break
    let adBytes = 0
    for (const p of app.appDataPaths) {
      const m = await safeMeasurePath(p, { exclusions, signal, maxDepth: 12 })
      adBytes += m.sizeBytes
    }
    app.appDataSizeBytes = adBytes
    app.totalFootprintBytes = app.estimatedSizeBytes + adBytes
  }

  // Optional / Elevated Windows Installer (C:\Windows\Installer) MSI/MSP Orphan Scan
  let installerOrphans: OrphanItem[] = []
  let installerScanSkippedReason: string | undefined
  const elevated = await isProcessElevated()

  if (options.includeWindowsInstaller || elevated) {
    onProgress?.({
      channel: 'orphans',
      operation: 'scan',
      phase: 'Auditing C:\\Windows\\Installer via COM API...',
      percent: 90,
      cancellable: false
    })
    const jobRes = await runElevatedJob<{
      activeCount: number
      orphans: Array<{ name: string; path: string; sizeBytes: number; lastModified: number; daysOld: number }>
      totalBytes: number
    }>({ action: 'scan-windows-installer-orphans' }, 120000)

    if (jobRes.success && jobRes.data?.orphans) {
      installerOrphans = jobRes.data.orphans.map((o) => ({
        id: crypto.createHash('sha1').update(o.path.toLowerCase()).digest('hex').slice(0, 14),
        name: o.name,
        path: o.path,
        source: 'windows-installer',
        sizeBytes: o.sizeBytes,
        fileCount: 1,
        lastModifiedAt: o.lastModified,
        daysSinceModified: o.daysOld,
        confidence: o.daysOld >= 30 ? 'high' : 'medium',
        reason: `Unreferenced by Windows Installer COM database & LocalPackage registry (${jobRes.data?.activeCount ?? 0} active packages verified).`,
        requiresElevation: true
      }))
    } else {
      installerScanSkippedReason = jobRes.message
    }
  } else {
    installerScanSkippedReason =
      'Click "Audit Windows Installer Cache" to run the elevated COM API check on C:\\Windows\\Installer.'
  }

  orphans.sort((a, b) => b.sizeBytes - a.sizeBytes)
  installerOrphans.sort((a, b) => b.sizeBytes - a.sizeBytes)
  inventory.installedApps.sort((a, b) => b.totalFootprintBytes - a.totalFootprintBytes)

  return {
    scannedAt: new Date().toISOString(),
    durationMs: Date.now() - start,
    orphans,
    installerOrphans,
    brokenRegistryKeys: inventory.brokenRegistryKeys,
    installedApps: inventory.installedApps,
    totalOrphanBytes: orphans.reduce((s, o) => s + o.sizeBytes, 0),
    installerOrphanBytes: installerOrphans.reduce((s, o) => s + o.sizeBytes, 0),
    installerScanSkippedReason
  }
}

export async function launchAppUninstaller(uninstallString: string): Promise<{ launched: boolean; message: string }> {
  if (!uninstallString.trim()) return { launched: false, message: 'No uninstall command registered.' }
  const escaped = uninstallString.replace(/'/g, "''")
  const res = await runPowerShell(`Start-Process -FilePath 'cmd.exe' -ArgumentList '/c', '${escaped}'`, 15000)
  return {
    launched: res.exitCode === 0,
    message: res.exitCode === 0 ? 'Launched native uninstaller. Re-scan Orphans once finished to sweep leftovers.' : res.stderr
  }
}
