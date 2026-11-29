import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import type { ProgressEvent, QuarantineRecord } from '../../shared/types'
import {
  normalizeWinPath,
  safeDeletePermanent,
  safeMeasurePath,
  toLongPath,
  validateDeletionPath
} from './safetyGuard'

export class QuarantineManager {
  private readonly vaultRoot: string
  private readonly manifestPath: string
  private records: QuarantineRecord[]

  constructor(customVaultDir?: string) {
    this.vaultRoot =
      customVaultDir ??
      path.join(
        process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
        'SystemCleanUpper',
        'Quarantine'
      )
    fs.mkdirSync(this.vaultRoot, { recursive: true })
    this.manifestPath = path.join(this.vaultRoot, 'manifest.json')
    this.records = this.loadManifest()
  }

  getVaultPath(): string {
    return this.vaultRoot
  }

  private loadManifest(): QuarantineRecord[] {
    try {
      if (fs.existsSync(this.manifestPath)) {
        const raw = fs.readFileSync(this.manifestPath, 'utf-8')
        const parsed = JSON.parse(raw)
        if (Array.isArray(parsed)) return parsed as QuarantineRecord[]
      }
    } catch {
      // Ignore corrupt manifest
    }
    return []
  }

  private saveManifest(): void {
    fs.mkdirSync(this.vaultRoot, { recursive: true })
    const tmp = `${this.manifestPath}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(this.records, null, 2), 'utf-8')
    fs.renameSync(tmp, this.manifestPath)
  }

  list(): QuarantineRecord[] {
    // Filter out any externally deleted payloads gracefully
    return [...this.records].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    )
  }

  getStats(): { count: number; totalBytes: number } {
    return {
      count: this.records.length,
      totalBytes: this.records.reduce((sum, r) => sum + r.sizeBytes, 0)
    }
  }

  async quarantinePath(
    targetPath: string,
    category: string,
    reason: string,
    exclusions: string[] = [],
    options: { allowWindowsInstallerFiles?: boolean; dryRun?: boolean } = {}
  ): Promise<{ record?: QuarantineRecord; status: 'quarantined' | 'skipped' | 'failed' | 'dry-run'; bytesFreed: number; message?: string }> {
    const check = validateDeletionPath(targetPath, exclusions, options)
    if (!check.allowed) {
      return { status: 'skipped', bytesFreed: 0, message: check.reason }
    }

    const srcLong = toLongPath(check.normalizedPath)
    let stat: fs.Stats
    try {
      stat = await fsp.lstat(srcLong)
    } catch (err) {
      return { status: 'failed', bytesFreed: 0, message: (err as Error).message }
    }

    if (stat.isSymbolicLink()) {
      return { status: 'skipped', bytesFreed: 0, message: 'Refused to quarantine NTFS symlink/junction.' }
    }

    const isDir = stat.isDirectory()
    const sizeBytes = isDir
      ? (await safeMeasurePath(check.normalizedPath, { exclusions })).sizeBytes
      : stat.size

    if (options.dryRun) {
      return { status: 'dry-run', bytesFreed: sizeBytes, message: 'Dry-run simulation: would move to Quarantine.' }
    }

    const id = crypto.randomUUID()
    const baseName = path.win32.basename(check.normalizedPath)
    const itemDir = path.join(this.vaultRoot, id)
    await fsp.mkdir(itemDir, { recursive: true })
    const destPath = path.join(itemDir, baseName)

    try {
      // Fast O(1) rename when on the same NTFS volume
      await fsp.rename(srcLong, toLongPath(destPath))
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code
      if (code === 'EXDEV') {
        try {
          await fsp.cp(srcLong, toLongPath(destPath), { recursive: true, verbatimSymlinks: true })
          await safeDeletePermanent(check.normalizedPath, exclusions, {
            allowWindowsInstallerFiles: options.allowWindowsInstallerFiles
          })
        } catch (copyErr) {
          await fsp.rm(itemDir, { recursive: true, force: true }).catch(() => {})
          return { status: 'failed', bytesFreed: 0, message: (copyErr as Error).message }
        }
      } else {
        await fsp.rm(itemDir, { recursive: true, force: true }).catch(() => {})
        return { status: 'failed', bytesFreed: 0, message: (err as Error).message }
      }
    }

    const record: QuarantineRecord = {
      id,
      originalPath: check.normalizedPath,
      quarantinedPath: destPath,
      sizeBytes,
      isDir,
      category,
      reason,
      createdAt: new Date().toISOString()
    }

    this.records.push(record)
    this.saveManifest()
    return { record, status: 'quarantined', bytesFreed: sizeBytes }
  }

  registerExternalQuarantine(record: QuarantineRecord): void {
    this.records.push(record)
    this.saveManifest()
  }

  async restore(id: string): Promise<{ success: boolean; message: string; restoredPath?: string }> {
    const idx = this.records.findIndex((r) => r.id === id)
    if (idx === -1) return { success: false, message: 'Quarantine record not found.' }
    const record = this.records[idx]

    const qLong = toLongPath(record.quarantinedPath)
    const origNorm = normalizeWinPath(record.originalPath)
    const origLong = toLongPath(origNorm)

    if (!fs.existsSync(qLong)) {
      this.records.splice(idx, 1)
      this.saveManifest()
      return { success: false, message: 'Quarantined payload no longer exists on disk.' }
    }

    if (fs.existsSync(origLong)) {
      return {
        success: false,
        message: `Cannot restore: a file or folder already exists at ${origNorm}. Rename or remove it first.`
      }
    }

    try {
      await fsp.mkdir(path.win32.dirname(origNorm), { recursive: true })
      try {
        await fsp.rename(qLong, origLong)
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EXDEV') {
          await fsp.cp(qLong, origLong, { recursive: true, verbatimSymlinks: true })
          await fsp.rm(qLong, { recursive: true, force: true })
        } else {
          throw err
        }
      }
      await fsp.rm(path.dirname(record.quarantinedPath), { recursive: true, force: true }).catch(() => {})
      this.records.splice(idx, 1)
      this.saveManifest()
      return { success: true, message: `Restored to ${origNorm}`, restoredPath: origNorm }
    } catch (err) {
      return { success: false, message: `Restore failed: ${(err as Error).message}` }
    }
  }

  async purge(id: string): Promise<{ success: boolean; bytesFreed: number; message: string }> {
    const idx = this.records.findIndex((r) => r.id === id)
    if (idx === -1) return { success: false, bytesFreed: 0, message: 'Record not found.' }
    const record = this.records[idx]
    try {
      const containerDir = path.dirname(record.quarantinedPath)
      if (fs.existsSync(toLongPath(containerDir))) {
        await fsp.rm(toLongPath(containerDir), { recursive: true, force: true })
      }
      this.records.splice(idx, 1)
      this.saveManifest()
      return { success: true, bytesFreed: record.sizeBytes, message: 'Permanently purged from Quarantine Vault.' }
    } catch (err) {
      return { success: false, bytesFreed: 0, message: (err as Error).message }
    }
  }

  async purgeExpired(
    days: number,
    onProgress?: (ev: ProgressEvent) => void
  ): Promise<{ purgedCount: number; bytesFreed: number }> {
    const cutoff = Date.now() - days * 24 * 60 * 60 * 1000
    const expired = this.records.filter((r) => new Date(r.createdAt).getTime() < cutoff)
    let purgedCount = 0
    let bytesFreed = 0
    for (let i = 0; i < expired.length; i++) {
      const rec = expired[i]
      onProgress?.({
        channel: 'quarantine',
        operation: 'delete',
        phase: `Purging expired vault item ${i + 1} of ${expired.length}...`,
        currentPath: rec.originalPath,
        bytesFound: bytesFreed,
        filesScanned: purgedCount,
        itemsTotal: expired.length,
        percent: Math.round(((i + 1) / Math.max(1, expired.length)) * 100)
      })
      const res = await this.purge(rec.id)
      if (res.success) {
        purgedCount++
        bytesFreed += res.bytesFreed
      }
    }
    return { purgedCount, bytesFreed }
  }

  async purgeAll(
    onProgress?: (ev: ProgressEvent) => void
  ): Promise<{ purgedCount: number; bytesFreed: number }> {
    const snapshot = [...this.records]
    let purgedCount = 0
    let bytesFreed = 0
    for (let i = 0; i < snapshot.length; i++) {
      const rec = snapshot[i]
      onProgress?.({
        channel: 'quarantine',
        operation: 'delete',
        phase: `Emptying Quarantine Vault (${i + 1}/${snapshot.length})...`,
        currentPath: rec.originalPath,
        bytesFound: bytesFreed,
        filesScanned: purgedCount,
        itemsTotal: snapshot.length,
        percent: Math.round(((i + 1) / Math.max(1, snapshot.length)) * 100)
      })
      const res = await this.purge(rec.id)
      if (res.success) {
        purgedCount++
        bytesFreed += res.bytesFreed
      }
    }
    return { purgedCount, bytesFreed }
  }
}
