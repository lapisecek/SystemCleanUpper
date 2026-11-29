import { execFile } from 'node:child_process'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'

export interface PsResult {
  stdout: string
  stderr: string
  exitCode: number
}

export function runPowerShell(script: string, timeoutMs = 45000): Promise<PsResult> {
  return new Promise((resolve) => {
    const fullScript = `$ErrorActionPreference = 'Continue'\n[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${script}`
    const encoded = Buffer.from(fullScript, 'utf16le').toString('base64')
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, windowsHide: true },
      (error, stdout, stderr) => {
        const exitCode = error && typeof (error as { code?: number }).code === 'number' ? (error as { code: number }).code : error ? 1 : 0
        resolve({
          stdout: (stdout ?? '').toString(),
          stderr: (stderr ?? '').toString(),
          exitCode
        })
      }
    )
  })
}

let cachedElevation: boolean | null = null

export async function isProcessElevated(): Promise<boolean> {
  if (cachedElevation !== null) return cachedElevation
  const res = await runPowerShell(
    '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)'
  )
  cachedElevation = res.stdout.trim().toLowerCase() === 'true'
  return cachedElevation
}

export function getElevatedWorkerScriptPath(): string {
  // Packaged app places scripts under process.resourcesPath/scripts
  const prodPath = path.join(process.resourcesPath || '', 'scripts', 'elevated-worker.ps1')
  if (fs.existsSync(prodPath)) return prodPath
  // Dev / test fallback inside project workspace
  const devPath = path.resolve(process.cwd(), 'resources', 'scripts', 'elevated-worker.ps1')
  return devPath
}

export interface ElevatedJobPayload {
  action:
    | 'scan-windows-installer-orphans'
    | 'dism-analyze'
    | 'dism-cleanup'
    | 'vss-status'
    | 'vss-create-restore-point'
    | 'vss-delete-oldest'
    | 'vss-delete-all'
    | 'vss-resize'
    | 'driverstore-delete'
    | 'clean-windows-update-cache'
    | 'clean-delivery-optimization'
    | 'clean-upgrade-artifact'
    | 'powercfg-hibernation'
    | 'compact-os'
    | 'compact-wsl-vhdx'
    | 'rebuild-search-index'
    | 'clear-event-logs'
    | 'quarantine-elevated-files'
    | 'delete-elevated-paths'
    | 'delete-registry-uninstall-key'
    | 'toggle-startup-entry'
  params?: Record<string, unknown>
}

export interface ElevatedJobResponse<T = unknown> {
  success: boolean
  cancelled?: boolean
  message: string
  data?: T
  bytesReclaimed?: number
  output?: string
}

export async function runElevatedJob<T = unknown>(
  job: ElevatedJobPayload,
  timeoutMs = 300000
): Promise<ElevatedJobResponse<T>> {
  const scriptPath = getElevatedWorkerScriptPath()
  if (!fs.existsSync(scriptPath)) {
    return { success: false, message: `Elevated worker script missing at ${scriptPath}` }
  }

  const id = crypto.randomUUID()
  const tempDir = os.tmpdir()
  const jobFile = path.join(tempDir, `scu-job-${id}.json`)
  const resultFile = path.join(tempDir, `scu-res-${id}.json`)

  await fsp.writeFile(jobFile, JSON.stringify(job, null, 2), 'utf-8')

  try {
    const elevated = await isProcessElevated()
    if (elevated) {
      await new Promise<void>((resolve) => {
        execFile(
          'powershell.exe',
          [
            '-NoProfile',
            '-NonInteractive',
            '-ExecutionPolicy',
            'Bypass',
            '-File',
            scriptPath,
            '-JobFile',
            jobFile,
            '-ResultFile',
            resultFile
          ],
          { timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024, windowsHide: true },
          () => resolve()
        )
      })
    } else {
      // Trigger on-demand Windows UAC prompt with strictly passed file paths
      const psCmd = `
        $argList = @('-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', '${scriptPath.replace(/'/g, "''")}', '-JobFile', '${jobFile.replace(/'/g, "''")}', '-ResultFile', '${resultFile.replace(/'/g, "''")}')
        try {
          $p = Start-Process -FilePath 'powershell.exe' -ArgumentList $argList -Verb RunAs -WindowStyle Hidden -Wait -PassThru
          Write-Output "EXIT:$($p.ExitCode)"
        } catch {
          Write-Output "CANCELLED:$($_.Exception.Message)"
        }
      `
      const launchRes = await runPowerShell(psCmd, timeoutMs)
      if (launchRes.stdout.includes('CANCELLED:')) {
        return {
          success: false,
          cancelled: true,
          message: 'Administrator UAC prompt was cancelled by the user.'
        }
      }
    }

    if (!fs.existsSync(resultFile)) {
      return {
        success: false,
        message: 'Elevated worker completed without producing a result file.'
      }
    }

    const raw = await fsp.readFile(resultFile, 'utf-8')
    const cleaned = raw.replace(/^\uFEFF/, '')
    return JSON.parse(cleaned) as ElevatedJobResponse<T>
  } catch (err) {
    return {
      success: false,
      message: `Elevated job failed: ${(err as Error).message}`
    }
  } finally {
    await fsp.unlink(jobFile).catch(() => {})
    await fsp.unlink(resultFile).catch(() => {})
  }
}

export async function relaunchAsAdmin(execPath: string, args: string[]): Promise<boolean> {
  const escapedExe = execPath.replace(/'/g, "''")
  const filteredArgs = args.slice(1).map((a) => `'${a.replace(/'/g, "''")}'`).join(', ')
  const script = filteredArgs
    ? `Start-Process -FilePath '${escapedExe}' -ArgumentList @(${filteredArgs}) -Verb RunAs`
    : `Start-Process -FilePath '${escapedExe}' -Verb RunAs`
  const res = await runPowerShell(script, 30000)
  return res.exitCode === 0
}
