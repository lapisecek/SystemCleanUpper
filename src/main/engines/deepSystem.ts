import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import type {
  DeepActionResult,
  DeepSystemStatus,
  DriverPackageInfo,
  RestorePointInfo,
  RootSystemFilesStatus,
  UpgradeArtifact,
  VssShadowItem,
  VssStatus,
  VssVolumeInfo,
  WinSxSStatus,
  WslDiskInfo
} from '../../shared/types'
import { isProcessElevated, runElevatedJob, runPowerShell } from '../core/elevation'
import { safeMeasurePath, toLongPath } from '../core/safetyGuard'
import type { AuditLogStore } from '../core/auditLog'

export function parseHumanBytes(raw: string): number {
  const m = raw.trim().match(/([\d\s\u00A0.,]+)\s*(TB|GB|MB|KB|B)\b/i)
  if (!m) return 0

  // Strip regular & non-breaking spaces used as thousands grouping in Czech/French/etc.
  let numStr = m[1].replace(/[\s\u00A0]+/g, '')
  const hasComma = numStr.includes(',')
  const hasDot = numStr.includes('.')

  if (hasComma && hasDot) {
    // Whichever separator appears last is the decimal separator
    if (numStr.lastIndexOf(',') > numStr.lastIndexOf('.')) {
      numStr = numStr.replace(/\./g, '').replace(',', '.')
    } else {
      numStr = numStr.replace(/,/g, '')
    }
  } else if (hasComma) {
    // Single comma with 1-2 trailing digits (e.g. "4,06" or "5,00" on European Windows) is a decimal comma.
    // Multiple commas or comma followed by exactly 3 digits (e.g. "1,024") is a thousands separator.
    const parts = numStr.split(',')
    if (parts.length === 2 && parts[1].length !== 3) {
      numStr = `${parts[0]}.${parts[1]}`
    } else {
      numStr = numStr.replace(/,/g, '')
    }
  }

  const num = parseFloat(numStr)
  if (!Number.isFinite(num)) return 0
  const unit = m[2].toUpperCase()
  const mult: Record<string, number> = {
    B: 1,
    KB: 1024,
    MB: 1024 ** 2,
    GB: 1024 ** 3,
    TB: 1024 ** 4
  }
  return Math.round(num * (mult[unit] ?? 1))
}

interface RawVssPayload {
  volumes?: VssVolumeInfo[]
  shadows?: VssShadowItem[]
  restorePoints?: RestorePointInfo[]
  storageRaw?: string
  shadowsRaw?: string
}

function buildVssStatusFromPayload(payload: RawVssPayload): { vss: VssStatus; restorePoints: RestorePointInfo[] } {
  const restorePoints = Array.isArray(payload.restorePoints) ? payload.restorePoints : []
  // Prefer exact locale-independent Win32_ShadowStorage WMI byte counts whenever present
  if (Array.isArray(payload.volumes) && payload.volumes.length > 0) {
    const volumes: VssVolumeInfo[] = payload.volumes.map((v) => ({
      volume: v.volume || 'C:',
      usedBytes: Number(v.usedBytes) || 0,
      allocatedBytes: Number(v.allocatedBytes) || 0,
      maxBytes: v.maxUnbounded || v.maxBytes === null ? null : Number(v.maxBytes) || 0,
      maxUnbounded: Boolean(v.maxUnbounded)
    }))
    const shadows: VssShadowItem[] = Array.isArray(payload.shadows) ? payload.shadows : []
    return {
      vss: {
        available: true,
        requiresElevation: false,
        totalUsedBytes: volumes.reduce((s, v) => s + v.usedBytes, 0),
        volumes,
        shadows
      },
      restorePoints
    }
  }

  // Fallback to locale-safe vssadmin text parser if WMI returned empty
  const parsed = parseVssData(payload.storageRaw || '', payload.shadowsRaw || '')
  return { vss: parsed, restorePoints }
}

function parseDismOutput(raw: string): WinSxSStatus {
  const grabBytes = (label: RegExp): number | null => {
    const m = raw.match(label)
    return m ? parseHumanBytes(m[1]) : null
  }
  const actual = grabBytes(/Actual Size of Component Store\s*:\s*([^\r\n]+)/i)
  const shared = grabBytes(/Shared with Windows\s*:\s*([^\r\n]+)/i)
  const backups = grabBytes(/Backups and Disabled Features\s*:\s*([^\r\n]+)/i)
  const cache = grabBytes(/Cache and Temporary Data\s*:\s*([^\r\n]+)/i)
  const pkgMatch = raw.match(/Number of Reclaimable Packages\s*:\s*(\d+)/i)
  const recMatch = raw.match(/Component Store Cleanup Recommended\s*:\s*(Yes|No)/i)

  return {
    analyzed: actual !== null || backups !== null,
    actualSizeBytes: actual,
    sharedWithWindowsBytes: shared,
    backupsAndDisabledBytes: backups,
    cacheAndTempBytes: cache,
    reclaimablePackages: pkgMatch ? parseInt(pkgMatch[1], 10) : null,
    cleanupRecommended: recMatch ? recMatch[1].toLowerCase() === 'yes' : null,
    rawSummary: raw.trim()
  }
}

function parseVssData(storageRaw: string, shadowsRaw: string): VssStatus {
  const volumes: VssVolumeInfo[] = []
  const blocks = storageRaw.split(/Shadow Copy Storage association/i).slice(1)
  for (const blk of blocks) {
    const volM = blk.match(/For volume:\s*\(([A-Za-z]:\\)\)/i)
    const usedM = blk.match(/Used Shadow Copy Storage space:\s*([^\r\n(]+)/i)
    const allocM = blk.match(/Allocated Shadow Copy Storage space:\s*([^\r\n(]+)/i)
    const maxM = blk.match(/Maximum Shadow Copy Storage space:\s*([^\r\n(]+)/i)
    const maxText = maxM ? maxM[1].trim() : ''
    const unbounded = /unbounded/i.test(maxText)
    volumes.push({
      volume: volM ? volM[1].replace(/\\$/, '') : 'C:',
      usedBytes: usedM ? parseHumanBytes(usedM[1]) : 0,
      allocatedBytes: allocM ? parseHumanBytes(allocM[1]) : 0,
      maxBytes: unbounded ? null : parseHumanBytes(maxText),
      maxUnbounded: unbounded
    })
  }

  const shadows: VssShadowItem[] = []
  const shadowBlocks = shadowsRaw.split(/Contents of shadow copy set ID:/i).slice(1)
  for (const sb of shadowBlocks) {
    const idM = sb.match(/Shadow Copy ID:\s*(\{[^}]+\})/i)
    const volM = sb.match(/Original Volume:\s*\(([A-Za-z]:\\)\)/i)
    const dateM = sb.match(/creation time:\s*([^\r\n]+)/i)
    const machM = sb.match(/Originating Machine:\s*([^\r\n]+)/i)
    if (idM) {
      shadows.push({
        id: idM[1],
        volume: volM ? volM[1] : 'C:\\',
        createdAt: dateM ? dateM[1].trim() : '',
        originatingMachine: machM ? machM[1].trim() : ''
      })
    }
  }

  return {
    available: true,
    requiresElevation: false,
    totalUsedBytes: volumes.reduce((s, v) => s + v.usedBytes, 0),
    volumes,
    shadows
  }
}

async function scanDriverStorePackages(): Promise<{ drivers: DriverPackageInfo[]; supersededBytes: number }> {
  const script = `
    $activeInfs = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)
    Get-CimInstance Win32_PnPSignedDriver -ErrorAction SilentlyContinue | ForEach-Object {
      if ($_.InfName) { [void]$activeInfs.Add([string]$_.InfName) }
    }
    $pnpRaw = (& pnputil.exe /enum-drivers 2>&1 | Out-String)
    @{ activeInfs = @($activeInfs); pnpRaw = $pnpRaw } | ConvertTo-Json -Compress
  `
  const res = await runPowerShell(script, 25000)
  let activeInfs = new Set<string>()
  let pnpRaw = ''
  try {
    const parsed = JSON.parse(res.stdout.trim()) as { activeInfs?: string[]; pnpRaw?: string }
    activeInfs = new Set((parsed.activeInfs || []).map((x) => x.toLowerCase()))
    pnpRaw = parsed.pnpRaw || ''
  } catch {
    return { drivers: [], supersededBytes: 0 }
  }

  const repoDir = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'DriverStore', 'FileRepository')
  const repoEntries = fs.existsSync(repoDir)
    ? fs.readdirSync(repoDir, { withFileTypes: true }).filter((d) => d.isDirectory())
    : []

  const drivers: DriverPackageInfo[] = []
  const chunks = pnpRaw.split(/\r?\n\r?\n+/)
  for (const chunk of chunks) {
    const pubM = chunk.match(/Published Name\s*:\s*(oem\d+\.inf)/i)
    if (!pubM) continue
    const publishedName = pubM[1].trim()
    const origM = chunk.match(/Original Name\s*:\s*([^\r\n]+)/i)
    const provM = chunk.match(/Provider Name\s*:\s*([^\r\n]+)/i)
    const clsM = chunk.match(/Class Name\s*:\s*([^\r\n]+)/i)
    const verM = chunk.match(/Driver Version\s*:\s*([^\r\n]+)/i)

    const originalName = (origM?.[1] || '').trim()
    const versionFull = (verM?.[1] || '').trim()
    const [datePart = '', versionPart = versionFull] = versionFull.split(/\s+/)

    // Match FileRepository folder for size calculation (folders start with originalName + "_amd64_...")
    const baseInf = originalName.toLowerCase()
    const matchingDir = repoEntries.find((e) => e.name.toLowerCase().startsWith(`${baseInf}_`))
    let folderPath = ''
    let sizeBytes = 0
    if (matchingDir) {
      folderPath = path.join(repoDir, matchingDir.name)
      const m = await safeMeasurePath(folderPath, { maxDepth: 6 })
      sizeBytes = m.sizeBytes
    }

    drivers.push({
      publishedName,
      originalName,
      provider: (provM?.[1] || 'Unknown').trim(),
      className: (clsM?.[1] || 'Other').trim(),
      version: versionPart || versionFull,
      date: datePart,
      folderName: matchingDir?.name || '',
      folderPath,
      sizeBytes,
      isActive: activeInfs.has(publishedName.toLowerCase()),
      isSuperseded: false
    })
  }

  // Group by originalName + provider to identify older superseded versions
  const groups = new Map<string, DriverPackageInfo[]>()
  for (const d of drivers) {
    const key = `${d.originalName.toLowerCase()}::${d.provider.toLowerCase()}`
    const arr = groups.get(key) || []
    arr.push(d)
    groups.set(key, arr)
  }

  for (const arr of groups.values()) {
    if (arr.length <= 1) continue
    // Sort newest version / active first
    arr.sort((a, b) => {
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1
      return b.version.localeCompare(a.version, undefined, { numeric: true })
    })
    const newest = arr[0]
    for (let i = 1; i < arr.length; i++) {
      if (!arr[i].isActive) {
        arr[i].isSuperseded = true
        arr[i].supersededBy = `${newest.publishedName} (${newest.version})`
      }
    }
  }

  drivers.sort((a, b) => {
    if (a.isSuperseded !== b.isSuperseded) return a.isSuperseded ? -1 : 1
    return b.sizeBytes - a.sizeBytes
  })

  const supersededBytes = drivers.filter((d) => d.isSuperseded).reduce((s, d) => s + d.sizeBytes, 0)
  return { drivers, supersededBytes }
}

async function scanRootSystemFiles(): Promise<RootSystemFilesStatus> {
  const sysDrive = process.env.SystemDrive || 'C:'
  const statSize = (p: string): number => {
    try {
      return fs.statSync(p).size
    } catch {
      return 0
    }
  }

  // Note: hiberfil/pagefile/swapfile are hidden system files; PowerShell Get-Item -Force reads size even as standard user
  const res = await runPowerShell(
    `
    $getSz = { param($p) try { (Get-Item -LiteralPath $p -Force -ErrorAction Stop).Length } catch { 0 } }
    $hib = & $getSz '${sysDrive}\\hiberfil.sys'
    $pg  = & $getSz '${sysDrive}\\pagefile.sys'
    if ($pg -eq 0) {
      try {
        $pfSum = (Get-CimInstance Win32_PageFileUsage -ErrorAction SilentlyContinue | Measure-Object -Property AllocatedBaseSize -Sum).Sum
        if ($pfSum) { $pg = [long]$pfSum * 1048576 }
      } catch {}
    }
    $swp = & $getSz '${sysDrive}\\swapfile.sys'
    $compactOut = (& compact.exe /CompactOs:query 2>&1 | Out-String)
    $hibType = 'off'
    if ($hib -gt 0) {
      $regVal = (Get-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Power' -Name 'HiberFileType' -ErrorAction SilentlyContinue).HiberFileType
      if ($regVal -eq 1) { $hibType = 'reduced' } elseif ($regVal -eq 2) { $hibType = 'full' } else { $hibType = 'full' }
    }
    @{ hiberfil = [long]$hib; pagefile = [long]$pg; swapfile = [long]$swp; hibType = $hibType; compactRaw = $compactOut } | ConvertTo-Json -Compress
    `,
    12000
  )

  try {
    const parsed = JSON.parse(res.stdout.trim()) as {
      hiberfil?: number
      pagefile?: number
      swapfile?: number
      hibType?: string
      compactRaw?: string
    }
    const hiberfilBytes = Number(parsed.hiberfil) || statSize(`${sysDrive}\\hiberfil.sys`)
    const compactRaw = (parsed.compactRaw || '').trim()
    let compactOsEnabled: boolean | null = null
    if (/is in the Compact state/i.test(compactRaw)) compactOsEnabled = true
    else if (/is not in the Compact state/i.test(compactRaw)) compactOsEnabled = false

    return {
      hiberfilBytes,
      hibernationEnabled: hiberfilBytes > 0,
      hibernationType:
        parsed.hibType === 'full' || parsed.hibType === 'reduced' || parsed.hibType === 'off'
          ? parsed.hibType
          : hiberfilBytes > 0
            ? 'full'
            : 'off',
      pagefileBytes: Number(parsed.pagefile) || 0,
      swapfileBytes: Number(parsed.swapfile) || 0,
      compactOsEnabled,
      compactOsRaw: compactRaw
    }
  } catch {
    return {
      hiberfilBytes: 0,
      hibernationEnabled: false,
      hibernationType: 'unknown',
      pagefileBytes: 0,
      swapfileBytes: 0,
      compactOsEnabled: null,
      compactOsRaw: ''
    }
  }
}

async function scanUpgradeArtifacts(): Promise<UpgradeArtifact[]> {
  const sysDrive = process.env.SystemDrive || 'C:'
  const defs = [
    {
      id: 'windows-old',
      name: 'Previous Windows Installation (Windows.old)',
      path: `${sysDrive}\\Windows.old`,
      description: 'Rollback copy from previous Windows feature update (often 20–40 GB).'
    },
    {
      id: 'windows-bt',
      name: 'Windows Upgrade Staging ($Windows.~BT)',
      path: `${sysDrive}\\$Windows.~BT`,
      description: 'Hidden feature update setup files left behind after an upgrade.'
    },
    {
      id: 'windows-ws',
      name: 'Windows Upgrade Source ($Windows.~WS)',
      path: `${sysDrive}\\$Windows.~WS`,
      description: 'Media Creation Tool / Windows Upgrade Assistant temporary staging folder.'
    },
    {
      id: 'windows-esd',
      name: 'Windows ESD Image Folder (C:\\ESD)',
      path: `${sysDrive}\\ESD`,
      description: 'Extracted Windows installation ESD files.'
    }
  ]

  const out: UpgradeArtifact[] = []
  for (const d of defs) {
    const exists = fs.existsSync(d.path)
    const sizeBytes = exists ? (await safeMeasurePath(d.path, { maxDepth: 12 })).sizeBytes : 0
    out.push({ ...d, exists, sizeBytes })
  }
  return out
}

async function scanWslAndDockerDisks(): Promise<WslDiskInfo[]> {
  const found = new Map<string, WslDiskInfo>()
  const local = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local')

  // 1. Query Lxss registry keys for registered WSL distributions
  const res = await runPowerShell(
    `
    $lxss = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Lxss'
    $rows = @()
    if (Test-Path $lxss) {
      Get-ChildItem $lxss -ErrorAction SilentlyContinue | ForEach-Object {
        $p = Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue
        if ($p.BasePath) {
          $bp = ([string]$p.BasePath) -replace '^\\\\\\\\\\?\\\\', ''
          $rows += @{ name = [string]$p.DistributionName; basePath = $bp }
        }
      }
    }
    @($rows) | ConvertTo-Json -Compress
    `,
    10000
  )

  try {
    const trimmed = res.stdout.trim()
    if (trimmed) {
      const parsed = JSON.parse(trimmed)
      const list = Array.isArray(parsed) ? parsed : [parsed]
      for (const row of list) {
        if (!row?.basePath) continue
        const candidate = path.join(row.basePath, 'ext4.vhdx')
        if (fs.existsSync(candidate)) {
          const st = fs.statSync(candidate)
          const lower = candidate.toLowerCase()
          found.set(lower, {
            id: crypto.createHash('sha1').update(lower).digest('hex').slice(0, 12),
            name: row.name || path.basename(row.basePath),
            path: candidate,
            physicalBytes: st.size,
            isDocker: /docker/i.test(row.name || candidate)
          })
        }
      }
    }
  } catch {
    // ignore
  }

  // 2. Check Docker Desktop default WSL disk locations
  const dockerCandidates = [
    path.join(local, 'Docker', 'wsl', 'data', 'ext4.vhdx'),
    path.join(local, 'Docker', 'wsl', 'disk', 'docker_data.vhdx'),
    path.join(local, 'Docker', 'wsl', 'distro', 'ext4.vhdx')
  ]
  for (const dc of dockerCandidates) {
    if (fs.existsSync(dc) && !found.has(dc.toLowerCase())) {
      try {
        const st = fs.statSync(dc)
        found.set(dc.toLowerCase(), {
          id: crypto.createHash('sha1').update(dc.toLowerCase()).digest('hex').slice(0, 12),
          name: `Docker Desktop (${path.basename(dc)})`,
          path: dc,
          physicalBytes: st.size,
          isDocker: true
        })
      } catch {}
    }
  }

  return Array.from(found.values()).sort((a, b) => b.physicalBytes - a.physicalBytes)
}

export async function getDeepSystemStatus(options: { runElevatedProbes?: boolean } = {}): Promise<DeepSystemStatus> {
  const elevated = await isProcessElevated()
  const [driverRes, rootFiles, upgradeArtifacts, wslDisks] = await Promise.all([
    scanDriverStorePackages(),
    scanRootSystemFiles(),
    scanUpgradeArtifacts(),
    scanWslAndDockerDisks()
  ])

  const progData = process.env.ProgramData || `${process.env.SystemDrive || 'C:'}\\ProgramData`
  const searchIndexPath = path.join(progData, 'Microsoft', 'Search', 'Data', 'Applications', 'Windows', 'Windows.edb')
  let searchIndexBytes = 0
  try {
    if (fs.existsSync(toLongPath(searchIndexPath))) {
      searchIndexBytes = (await fsp.stat(toLongPath(searchIndexPath))).size
    }
  } catch {}

  const evtxDir = path.join(process.env.WINDIR || 'C:\\Windows', 'System32', 'winevt', 'Logs')
  const evtxMeasure = fs.existsSync(evtxDir)
    ? await safeMeasurePath(evtxDir, { maxDepth: 2 })
    : { sizeBytes: 0, fileCount: 0 }

  let winSxS: WinSxSStatus = {
    analyzed: false,
    actualSizeBytes: null,
    sharedWithWindowsBytes: null,
    backupsAndDisabledBytes: null,
    cacheAndTempBytes: null,
    reclaimablePackages: null,
    cleanupRecommended: null,
    rawSummary: 'Click "Analyze Component Store" to run DISM analysis (requires Administrator).',
    requiresElevation: !elevated
  }

  let vss: VssStatus = {
    available: false,
    requiresElevation: !elevated,
    totalUsedBytes: 0,
    volumes: [],
    shadows: [],
    error: elevated ? undefined : 'Click "Inspect Shadow Copies" to query VSS storage (requires Administrator).'
  }

  let restorePoints: RestorePointInfo[] = []

  if (elevated || options.runElevatedProbes) {
    const vssJob = await runElevatedJob<RawVssPayload>({ action: 'vss-status' }, 60000)

    if (vssJob.success && vssJob.data) {
      const built = buildVssStatusFromPayload(vssJob.data)
      vss = built.vss
      restorePoints = built.restorePoints
    } else {
      vss.error = vssJob.message
    }
  }

  return {
    scannedAt: new Date().toISOString(),
    isElevated: elevated,
    winSxS,
    vss,
    drivers: driverRes.drivers,
    supersededDriverBytes: driverRes.supersededBytes,
    upgradeArtifacts,
    rootFiles,
    wslDisks,
    searchIndexPath,
    searchIndexBytes,
    eventLogsBytes: evtxMeasure.sizeBytes,
    eventLogChannelCount: evtxMeasure.fileCount,
    restorePoints
  }
}

export async function analyzeWinSxS(): Promise<WinSxSStatus> {
  const res = await runElevatedJob({ action: 'dism-analyze' }, 240000)
  if (!res.success && !res.output) {
    return {
      analyzed: false,
      actualSizeBytes: null,
      sharedWithWindowsBytes: null,
      backupsAndDisabledBytes: null,
      cacheAndTempBytes: null,
      reclaimablePackages: null,
      cleanupRecommended: null,
      rawSummary: res.message,
      requiresElevation: true
    }
  }
  return parseDismOutput(res.output || '')
}

export async function inspectVssElevated(): Promise<{ vss: VssStatus; restorePoints: RestorePointInfo[] }> {
  const res = await runElevatedJob<RawVssPayload>({ action: 'vss-status' }, 60000)

  if (!res.success || !res.data) {
    return {
      vss: {
        available: false,
        requiresElevation: true,
        totalUsedBytes: 0,
        volumes: [],
        shadows: [],
        error: res.message
      },
      restorePoints: []
    }
  }
  return buildVssStatusFromPayload(res.data)
}

export async function executeDeepAction(
  action: string,
  params: Record<string, unknown>,
  dryRun: boolean,
  auditStore: AuditLogStore
): Promise<DeepActionResult> {
  const start = Date.now()
  if (dryRun) {
    return {
      success: true,
      action,
      message: `Dry-run enabled: simulated deep system action "${action}" with no disk changes.`,
      bytesReclaimed: 0
    }
  }

  let res: Awaited<ReturnType<typeof runElevatedJob>>
  switch (action) {
    case 'dism-cleanup':
      res = await runElevatedJob({ action: 'dism-cleanup', params }, 600000)
      break
    case 'vss-create-restore-point':
      res = await runElevatedJob({ action: 'vss-create-restore-point', params }, 120000)
      break
    case 'vss-delete-oldest':
      res = await runElevatedJob({ action: 'vss-delete-oldest', params }, 120000)
      break
    case 'vss-delete-all':
      res = await runElevatedJob({ action: 'vss-delete-all', params }, 120000)
      break
    case 'vss-resize':
      res = await runElevatedJob({ action: 'vss-resize', params }, 60000)
      break
    case 'driverstore-delete':
      res = await runElevatedJob({ action: 'driverstore-delete', params }, 180000)
      break
    case 'clean-upgrade-artifact':
      res = await runElevatedJob({ action: 'clean-upgrade-artifact', params }, 300000)
      break
    case 'powercfg-hibernation':
      res = await runElevatedJob({ action: 'powercfg-hibernation', params }, 60000)
      break
    case 'compact-os':
      res = await runElevatedJob({ action: 'compact-os', params }, 600000)
      break
    case 'compact-wsl-vhdx':
      res = await runElevatedJob({ action: 'compact-wsl-vhdx', params }, 600000)
      break
    case 'rebuild-search-index':
      res = await runElevatedJob({ action: 'rebuild-search-index' }, 120000)
      break
    case 'clear-event-logs':
      res = await runElevatedJob({ action: 'clear-event-logs' }, 120000)
      break
    default:
      return { success: false, action, message: `Unsupported deep action: ${action}` }
  }

  auditStore.append({
    action: `Deep System: ${action}`,
    mode: 'system',
    dryRun: false,
    bytesReclaimed: res.bytesReclaimed ?? 0,
    itemsProcessed: res.success ? 1 : 0,
    itemsFailed: res.success ? 0 : 1,
    durationMs: Date.now() - start,
    summary: res.message
  })

  let vssData: { vss: VssStatus; restorePoints: RestorePointInfo[] } | undefined
  if (
    action.startsWith('vss-') &&
    res.data &&
    typeof res.data === 'object'
  ) {
    vssData = buildVssStatusFromPayload(res.data as RawVssPayload)
  }

  return {
    success: res.success,
    action,
    message: res.message,
    bytesReclaimed: res.bytesReclaimed ?? 0,
    output: res.output,
    requiresElevation: res.cancelled,
    vssData
  }
}
