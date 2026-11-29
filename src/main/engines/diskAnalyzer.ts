import path from 'node:path'
import fs from 'node:fs'
import { Worker } from 'node:worker_threads'
import type { DiskScanResult, ProgressEvent } from '../../shared/types'
import { runPowerShell } from '../core/elevation'
import { normalizeWinPath } from '../core/safetyGuard'

let activeWorker: Worker | null = null

function resolveWorkerPath(workerFileName: string): string {
  // Compiled main output puts workers at out/main/workers/<name>.js
  const relative = path.join(__dirname, 'workers', workerFileName)
  if (fs.existsSync(relative)) return relative
  const parentRel = path.join(__dirname, '..', 'workers', workerFileName)
  if (fs.existsSync(parentRel)) return parentRel
  const cwdOut = path.resolve(process.cwd(), 'out', 'main', 'workers', workerFileName)
  return cwdOut
}

export function cancelDiskScan(): void {
  if (activeWorker) {
    activeWorker.terminate().catch(() => {})
    activeWorker = null
  }
}

export function runDiskAnalysis(
  rootPath: string,
  exclusions: string[],
  onProgress?: (ev: ProgressEvent) => void,
  maxDepth = 5
): Promise<DiskScanResult> {
  cancelDiskScan()

  return new Promise((resolve, reject) => {
    const workerPath = resolveWorkerPath('scanWorker.js')
    const worker = new Worker(workerPath, {
      workerData: {
        rootPath: normalizeWinPath(rootPath),
        exclusions,
        maxDepth
      }
    })
    activeWorker = worker

    worker.on('message', (msg: { type: string; payload: unknown }) => {
      if (msg.type === 'progress') {
        onProgress?.(msg.payload as ProgressEvent)
      } else if (msg.type === 'done') {
        activeWorker = null
        resolve(msg.payload as DiskScanResult)
      } else if (msg.type === 'error') {
        activeWorker = null
        reject(new Error(String(msg.payload)))
      }
    })

    worker.on('error', (err) => {
      activeWorker = null
      reject(err)
    })

    worker.on('exit', (code) => {
      if (activeWorker === worker) {
        activeWorker = null
        if (code !== 0) reject(new Error('Disk analysis was cancelled.'))
      }
    })
  })
}

export async function compressFolderNtfs(
  folderPath: string,
  uncompress = false
): Promise<{ success: boolean; message: string; output: string }> {
  const norm = normalizeWinPath(folderPath)
  if (!fs.existsSync(norm)) {
    return { success: false, message: 'Target folder does not exist.', output: '' }
  }
  const flag = uncompress ? '/u' : '/c'
  const escaped = norm.replace(/'/g, "''")
  const res = await runPowerShell(`& compact.exe ${flag} /s:'${escaped}' /i /q`, 180000)
  return {
    success: res.exitCode === 0,
    message:
      res.exitCode === 0
        ? uncompress
          ? `Decompressed NTFS folder ${norm}`
          : `Enabled transparent NTFS compression on ${norm}`
        : `NTFS compression finished with warnings.`,
    output: res.stdout.trim()
  }
}
