import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import type { StartupEntry } from '../../shared/types'
import { runElevatedJob, runPowerShell } from '../core/elevation'

interface RawStartupRow {
  Name: string
  Command: string
  Location: StartupEntry['location']
  RegistryPath: string
  Enabled: boolean
}

export async function listStartupEntries(): Promise<StartupEntry[]> {
  const script = `
    $items = @()
    $specs = @(
      @{ Hive = [Microsoft.Win32.RegistryHive]::CurrentUser;  Sub = 'Software\\Microsoft\\Windows\\CurrentVersion\\Run'; Loc = 'HKCU-Run'; Enabled = $true; Reg = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' },
      @{ Hive = [Microsoft.Win32.RegistryHive]::CurrentUser;  Sub = 'Software\\SystemCleanUpper\\DisabledRun\\HKCU';     Loc = 'HKCU-Run'; Enabled = $false; Reg = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' },
      @{ Hive = [Microsoft.Win32.RegistryHive]::LocalMachine; Sub = 'SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run'; Loc = 'HKLM-Run'; Enabled = $true; Reg = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run' },
      @{ Hive = [Microsoft.Win32.RegistryHive]::LocalMachine; Sub = 'SOFTWARE\\SystemCleanUpper\\DisabledRun\\HKLM';     Loc = 'HKLM-Run'; Enabled = $false; Reg = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run' },
      @{ Hive = [Microsoft.Win32.RegistryHive]::LocalMachine; Sub = 'SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run'; Loc = 'HKLM-Run32'; Enabled = $true; Reg = 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run' },
      @{ Hive = [Microsoft.Win32.RegistryHive]::LocalMachine; Sub = 'SOFTWARE\\SystemCleanUpper\\DisabledRun\\HKLM32';   Loc = 'HKLM-Run32'; Enabled = $false; Reg = 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run' }
    )
    foreach ($s in $specs) {
      try {
        $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey($s.Hive, [Microsoft.Win32.RegistryView]::Registry64)
        $key = $base.OpenSubKey($s.Sub, $false)
        if ($null -ne $key) {
          foreach ($name in $key.GetValueNames()) {
            if (-not $name) { continue }
            $val = $key.GetValue($name)
            $items += @{
              Name         = [string]$name
              Command      = [string]$val
              Location     = $s.Loc
              RegistryPath = $s.Reg
              Enabled      = $s.Enabled
            }
          }
          $key.Close()
        }
        $base.Close()
      } catch {}
    }
    ConvertTo-Json -InputObject $items -Compress
  `

  const res = await runPowerShell(script, 15000)
  const entries: StartupEntry[] = []

  try {
    const trimmed = res.stdout.trim()
    if (trimmed) {
      const parsed = JSON.parse(trimmed)
      const list: RawStartupRow[] = Array.isArray(parsed) ? parsed : [parsed]
      for (const r of list) {
        entries.push({
          id: crypto.createHash('sha1').update(`${r.Location}::${r.Name}`).digest('hex').slice(0, 12),
          name: r.Name,
          command: r.Command,
          location: r.Location,
          registryPath: r.RegistryPath,
          enabled: Boolean(r.Enabled)
        })
      }
    }
  } catch {
    // ignore
  }

  // Include User & Common Startup folder items
  const startupFolders: Array<{ dir: string; location: StartupEntry['location'] }> = [
    {
      dir: path.join(
        process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
        'Microsoft',
        'Windows',
        'Start Menu',
        'Programs',
        'Startup'
      ),
      location: 'Startup-User'
    },
    {
      dir: path.join(
        process.env.ProgramData || 'C:\\ProgramData',
        'Microsoft',
        'Windows',
        'Start Menu',
        'Programs',
        'Startup'
      ),
      location: 'Startup-Common'
    }
  ]

  for (const folder of startupFolders) {
    if (!fs.existsSync(folder.dir)) continue
    try {
      for (const file of fs.readdirSync(folder.dir)) {
        if (file.toLowerCase() === 'desktop.ini') continue
        const full = path.join(folder.dir, file)
        const isDisabled = file.toLowerCase().endsWith('.disabled')
        entries.push({
          id: crypto.createHash('sha1').update(`${folder.location}::${full.toLowerCase()}`).digest('hex').slice(0, 12),
          name: file.replace(/\.disabled$/i, ''),
          command: full,
          location: folder.location,
          filePath: full,
          enabled: !isDisabled
        })
      }
    } catch {
      // ignore
    }
  }

  return entries.sort((a, b) => a.name.localeCompare(b.name))
}

export async function toggleStartupEntry(
  entry: StartupEntry,
  enable: boolean
): Promise<{ success: boolean; message: string }> {
  if (entry.filePath) {
    if (entry.location === 'Startup-Common') {
      const jobRes = await runElevatedJob({
        action: 'toggle-startup-entry',
        params: {
          location: entry.location,
          name: entry.name,
          command: entry.command,
          filePath: entry.filePath,
          enable
        }
      })
      return { success: jobRes.success, message: jobRes.message }
    }

    try {
      const target = enable
        ? entry.filePath.replace(/\.disabled$/i, '')
        : entry.filePath.endsWith('.disabled')
          ? entry.filePath
          : `${entry.filePath}.disabled`
      if (entry.filePath !== target) {
        fs.renameSync(entry.filePath, target)
      }
      return { success: true, message: `${enable ? 'Enabled' : 'Disabled'} ${entry.name}.` }
    } catch (err) {
      return { success: false, message: (err as Error).message }
    }
  }

  // Machine-wide HKLM entries run through our elevated worker (runs directly without UAC if already Admin, or prompts UAC on demand)
  if (entry.location === 'HKLM-Run' || entry.location === 'HKLM-Run32') {
    const jobRes = await runElevatedJob({
      action: 'toggle-startup-entry',
      params: {
        location: entry.location,
        name: entry.name,
        command: entry.command,
        enable
      }
    })
    return { success: jobRes.success, message: jobRes.message }
  }

  // User-scoped HKCU-Run uses .NET RegistryKey API directly (handles special chars like backslashes in value names safely)
  const payloadJson = JSON.stringify({ name: entry.name, command: entry.command, enable })
  const payloadB64 = Buffer.from(payloadJson, 'utf-8').toString('base64')
  const script = `
    $data = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${payloadB64}')) | ConvertFrom-Json
    $activeSub = 'Software\\Microsoft\\Windows\\CurrentVersion\\Run'
    $disabledSub = 'Software\\SystemCleanUpper\\DisabledRun\\HKCU'
    $hkcu = [Microsoft.Win32.Registry]::CurrentUser
    if ($data.enable) {
      $activeKey = $hkcu.OpenSubKey($activeSub, $true)
      if ($null -eq $activeKey) { $activeKey = $hkcu.CreateSubKey($activeSub) }
      $activeKey.SetValue($data.name, $data.command, [Microsoft.Win32.RegistryValueKind]::String)
      $activeKey.Close()
      $disKey = $hkcu.OpenSubKey($disabledSub, $true)
      if ($null -ne $disKey) {
        $disKey.DeleteValue($data.name, $false)
        $disKey.Close()
      }
    } else {
      $disKey = $hkcu.CreateSubKey($disabledSub)
      $disKey.SetValue($data.name, $data.command, [Microsoft.Win32.RegistryValueKind]::String)
      $disKey.Close()
      $activeKey = $hkcu.OpenSubKey($activeSub, $true)
      if ($null -ne $activeKey) {
        $activeKey.DeleteValue($data.name, $false)
        $activeKey.Close()
      }
    }
    Write-Output 'OK'
  `

  const res = await runPowerShell(script, 10000)
  return {
    success: res.stdout.includes('OK'),
    message: res.stdout.includes('OK')
      ? `${enable ? 'Enabled' : 'Disabled'} startup item "${entry.name}".`
      : res.stderr || 'Failed to update startup item.'
  }
}
