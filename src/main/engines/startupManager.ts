import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import type { StartupEntry } from '../../shared/types'
import { runPowerShell } from '../core/elevation'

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
      @{ Hive = [Microsoft.Win32.Registry]::CurrentUser;  Sub = 'Software\\Microsoft\\Windows\\CurrentVersion\\Run'; Loc = 'HKCU-Run'; Enabled = $true; Reg = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' },
      @{ Hive = [Microsoft.Win32.Registry]::CurrentUser;  Sub = 'Software\\SystemCleanUpper\\DisabledRun\\HKCU';     Loc = 'HKCU-Run'; Enabled = $false; Reg = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' },
      @{ Hive = [Microsoft.Win32.Registry]::LocalMachine; Sub = 'SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run'; Loc = 'HKLM-Run'; Enabled = $true; Reg = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run' },
      @{ Hive = [Microsoft.Win32.Registry]::LocalMachine; Sub = 'SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run'; Loc = 'HKLM-Run32'; Enabled = $true; Reg = 'HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run' }
    )
    foreach ($s in $specs) {
      try {
        $key = $s.Hive.OpenSubKey($s.Sub, $false)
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

  // Also include User Startup folder items
  const userStartup = path.join(
    process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'),
    'Microsoft',
    'Windows',
    'Start Menu',
    'Programs',
    'Startup'
  )
  if (fs.existsSync(userStartup)) {
    try {
      for (const file of fs.readdirSync(userStartup)) {
        if (file.toLowerCase() === 'desktop.ini') continue
        const full = path.join(userStartup, file)
        const isDisabled = file.endsWith('.disabled')
        entries.push({
          id: crypto.createHash('sha1').update(full.toLowerCase()).digest('hex').slice(0, 12),
          name: file.replace(/\.disabled$/i, ''),
          command: full,
          location: 'Startup-User',
          filePath: full,
          enabled: !isDisabled
        })
      }
    } catch {}
  }

  return entries.sort((a, b) => a.name.localeCompare(b.name))
}

export async function toggleStartupEntry(entry: StartupEntry, enable: boolean): Promise<{ success: boolean; message: string }> {
  if (entry.filePath) {
    try {
      const target = enable
        ? entry.filePath.replace(/\.disabled$/i, '')
        : entry.filePath.endsWith('.disabled')
          ? entry.filePath
          : `${entry.filePath}.disabled`
      fs.renameSync(entry.filePath, target)
      return { success: true, message: `${enable ? 'Enabled' : 'Disabled'} ${entry.name}.` }
    } catch (err) {
      return { success: false, message: (err as Error).message }
    }
  }

  if (entry.location !== 'HKCU-Run') {
    return {
      success: false,
      message: 'Machine-wide HKLM startup entries require running as Administrator.'
    }
  }

  const nameEsc = entry.name.replace(/'/g, "''")
  const cmdEsc = entry.command.replace(/'/g, "''")
  const activeKey = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'
  const disabledKey = 'HKCU:\\Software\\SystemCleanUpper\\DisabledRun\\HKCU'

  const script = enable
    ? `
      Set-ItemProperty -Path '${activeKey}' -Name '${nameEsc}' -Value '${cmdEsc}'
      Remove-ItemProperty -Path '${disabledKey}' -Name '${nameEsc}' -ErrorAction SilentlyContinue
      Write-Output 'OK'
    `
    : `
      if (-not (Test-Path '${disabledKey}')) { New-Item -Path '${disabledKey}' -Force | Out-Null }
      Set-ItemProperty -Path '${disabledKey}' -Name '${nameEsc}' -Value '${cmdEsc}'
      Remove-ItemProperty -Path '${activeKey}' -Name '${nameEsc}' -ErrorAction SilentlyContinue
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
