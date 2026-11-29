import os from 'node:os'
import type { DriveInfo, SystemOverview } from '../../shared/types'
import { isProcessElevated, runPowerShell } from '../core/elevation'
import type { AuditLogStore } from '../core/auditLog'
import type { QuarantineManager } from '../core/quarantine'

interface RawDriveRow {
  Letter: string
  Label: string
  FileSystem: string
  Size: number
  FreeSpace: number
  MediaType: string
}

export async function getDriveInfos(): Promise<DriveInfo[]> {
  const script = `
    $mediaMap = @{}
    try {
      Get-Partition -ErrorAction SilentlyContinue | Where-Object { $_.DriveLetter } | ForEach-Object {
        $dl = ($_.DriveLetter.ToString().ToUpper())
        $disk = Get-Disk -Number $_.DiskNumber -ErrorAction SilentlyContinue
        $pd = Get-PhysicalDisk -ErrorAction SilentlyContinue | Where-Object { $_.DeviceId -eq $disk.Number } | Select-Object -First 1
        if ($pd) {
          if ($pd.BusType -eq 'NVMe') { $mediaMap[$dl] = 'NVMe' }
          elseif ($pd.MediaType -eq 'SSD') { $mediaMap[$dl] = 'SSD' }
          elseif ($pd.MediaType -eq 'HDD') { $mediaMap[$dl] = 'HDD' }
          else { $mediaMap[$dl] = 'Unknown' }
        }
      }
    } catch {}

    $drives = Get-CimInstance -ClassName Win32_LogicalDisk -Filter "DriveType=3" -ErrorAction SilentlyContinue | ForEach-Object {
      $letter = $_.DeviceID.TrimEnd(':')
      [PSCustomObject]@{
        Letter     = $letter
        Label      = if ($_.VolumeName) { [string]$_.VolumeName } else { 'Local Disk' }
        FileSystem = if ($_.FileSystem) { [string]$_.FileSystem } else { 'NTFS' }
        Size       = [long]$_.Size
        FreeSpace  = [long]$_.FreeSpace
        MediaType  = if ($mediaMap.ContainsKey($letter.ToUpper())) { $mediaMap[$letter.ToUpper()] } else { 'Unknown' }
      }
    }
    @($drives) | ConvertTo-Json -Compress
  `
  const res = await runPowerShell(script, 15000)
  try {
    const trimmed = res.stdout.trim()
    if (!trimmed) return []
    const parsed = JSON.parse(trimmed)
    const list: RawDriveRow[] = Array.isArray(parsed) ? parsed : [parsed]
    return list
      .filter((d) => d && d.Size > 0)
      .map((d) => {
        const totalBytes = Number(d.Size) || 0
        const freeBytes = Number(d.FreeSpace) || 0
        const usedBytes = Math.max(0, totalBytes - freeBytes)
        const usedPercent = totalBytes > 0 ? Math.round((usedBytes / totalBytes) * 1000) / 10 : 0
        const mediaType: DriveInfo['mediaType'] =
          d.MediaType === 'NVMe' || d.MediaType === 'SSD' || d.MediaType === 'HDD'
            ? d.MediaType
            : 'Unknown'
        return {
          letter: d.Letter,
          root: `${d.Letter}:\\`,
          label: d.Label || 'Local Disk',
          fileSystem: d.FileSystem || 'NTFS',
          mediaType,
          totalBytes,
          usedBytes,
          freeBytes,
          usedPercent
        }
      })
      .sort((a, b) => a.letter.localeCompare(b.letter))
  } catch {
    return []
  }
}

let cachedOsCaption: { version: string; build: string } | null = null

async function getOsMetadata(): Promise<{ version: string; build: string }> {
  if (cachedOsCaption) return cachedOsCaption
  const res = await runPowerShell(
    `$os = Get-CimInstance Win32_OperatingSystem; @{ caption = $os.Caption; build = $os.BuildNumber } | ConvertTo-Json -Compress`,
    10000
  )
  try {
    const parsed = JSON.parse(res.stdout.trim()) as { caption?: string; build?: string }
    cachedOsCaption = {
      version: (parsed.caption || `Windows ${os.release()}`).replace(/^Microsoft\s+/i, '').trim(),
      build: parsed.build || os.release()
    }
    return cachedOsCaption
  } catch {
    return { version: `Windows ${os.release()}`, build: os.release() }
  }
}

export async function getSystemOverview(
  auditStore: AuditLogStore,
  quarantine: QuarantineManager
): Promise<SystemOverview> {
  const [drives, osMeta, isElevated] = await Promise.all([
    getDriveInfos(),
    getOsMetadata(),
    isProcessElevated()
  ])
  const stats = auditStore.getStats()
  const qStats = quarantine.getStats()

  return {
    hostname: os.hostname(),
    username: os.userInfo().username,
    osVersion: osMeta.version,
    osBuild: osMeta.build,
    totalMemoryBytes: os.totalmem(),
    isElevated,
    drives,
    lifetimeReclaimedBytes: stats.lifetimeReclaimedBytes,
    lifetimeItemsCleaned: stats.lifetimeItemsCleaned,
    quarantineCount: qStats.count,
    quarantineBytes: qStats.totalBytes,
    lastScanTimestamp: stats.lastScanTimestamp
  }
}
