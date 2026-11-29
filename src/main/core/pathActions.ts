import crypto from 'node:crypto'
import type {
  CleanOperationDetail,
  CleanOperationResult,
  DeleteMode,
  QuarantineRecord
} from '../../shared/types'
import { safeDeletePermanent, safeMeasurePath, validateDeletionPath } from './safetyGuard'
import { runElevatedJob } from './elevation'
import type { QuarantineManager } from './quarantine'
import type { AuditLogStore } from './auditLog'

export interface PathRemovalRequest {
  paths: string[]
  mode: DeleteMode
  category: string
  reason: string
  allowWindowsInstallerFiles?: boolean
  requiresElevation?: boolean
}

export async function removePathsSafely(
  req: PathRemovalRequest,
  exclusions: string[],
  dryRun: boolean,
  quarantine: QuarantineManager,
  auditStore: AuditLogStore,
  trashFn?: (p: string) => Promise<void>
): Promise<CleanOperationResult> {
  const start = Date.now()
  const details: CleanOperationDetail[] = []
  let bytesReclaimed = 0
  let itemsProcessed = 0
  let itemsSkipped = 0
  let itemsFailed = 0

  // Special elevated quarantine batch for C:\Windows\Installer or ProgramData when needed
  if (req.requiresElevation && req.mode === 'quarantine' && !dryRun) {
    const validPaths: string[] = []
    for (const p of req.paths) {
      const check = validateDeletionPath(p, exclusions, {
        allowWindowsInstallerFiles: req.allowWindowsInstallerFiles
      })
      if (!check.allowed) {
        itemsSkipped++
        details.push({ path: p, status: 'skipped', bytesFreed: 0, message: check.reason })
      } else {
        validPaths.push(check.normalizedPath)
      }
    }

    if (validPaths.length > 0) {
      const jobRes = await runElevatedJob<QuarantineRecord[]>({
        action: 'quarantine-elevated-files',
        params: {
          paths: validPaths,
          vaultDir: quarantine.getVaultPath(),
          category: req.category,
          reason: req.reason
        }
      })

      if (jobRes.success && Array.isArray(jobRes.data)) {
        for (const rec of jobRes.data) {
          quarantine.registerExternalQuarantine(rec)
          bytesReclaimed += rec.sizeBytes
          itemsProcessed++
          details.push({
            path: rec.originalPath,
            status: 'quarantined',
            bytesFreed: rec.sizeBytes,
            message: 'Moved to Quarantine Vault (elevated).'
          })
        }
      } else {
        for (const p of validPaths) {
          itemsFailed++
          details.push({ path: p, status: 'failed', bytesFreed: 0, message: jobRes.message })
        }
      }
    }
  } else {
    for (const p of req.paths) {
      const check = validateDeletionPath(p, exclusions, {
        allowWindowsInstallerFiles: req.allowWindowsInstallerFiles
      })
      if (!check.allowed) {
        itemsSkipped++
        details.push({ path: p, status: 'skipped', bytesFreed: 0, message: check.reason })
        continue
      }

      if (req.mode === 'quarantine') {
        const res = await quarantine.quarantinePath(check.normalizedPath, req.category, req.reason, exclusions, {
          allowWindowsInstallerFiles: req.allowWindowsInstallerFiles,
          dryRun
        })
        bytesReclaimed += res.bytesFreed
        if (res.status === 'quarantined' || res.status === 'dry-run') itemsProcessed++
        else if (res.status === 'skipped') itemsSkipped++
        else itemsFailed++
        details.push({ path: check.normalizedPath, status: res.status, bytesFreed: res.bytesFreed, message: res.message })
      } else if (req.mode === 'recycle' && trashFn) {
        const m = await safeMeasurePath(check.normalizedPath, { exclusions })
        if (dryRun) {
          bytesReclaimed += m.sizeBytes
          itemsProcessed++
          details.push({
            path: check.normalizedPath,
            status: 'dry-run',
            bytesFreed: m.sizeBytes,
            message: 'Would move to Windows Recycle Bin.'
          })
        } else {
          try {
            await trashFn(check.normalizedPath)
            bytesReclaimed += m.sizeBytes
            itemsProcessed++
            details.push({ path: check.normalizedPath, status: 'recycled', bytesFreed: m.sizeBytes })
          } catch (err) {
            itemsFailed++
            details.push({ path: check.normalizedPath, status: 'failed', bytesFreed: 0, message: (err as Error).message })
          }
        }
      } else {
        const res = await safeDeletePermanent(check.normalizedPath, exclusions, {
          allowWindowsInstallerFiles: req.allowWindowsInstallerFiles,
          dryRun
        })
        bytesReclaimed += res.bytesFreed
        if (res.status === 'cleaned' || res.status === 'dry-run') itemsProcessed++
        else if (res.status === 'skipped') itemsSkipped++
        else itemsFailed++
        details.push({ path: check.normalizedPath, status: res.status, bytesFreed: res.bytesFreed, message: res.message })
      }
    }
  }

  const durationMs = Date.now() - start
  const op: CleanOperationResult = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    action: `${req.category} (${req.paths.length} item${req.paths.length === 1 ? '' : 's'})`,
    mode: req.mode,
    dryRun,
    bytesReclaimed,
    itemsProcessed,
    itemsSkipped,
    itemsFailed,
    durationMs,
    details
  }

  auditStore.append({
    action: op.action,
    mode: req.mode,
    dryRun,
    bytesReclaimed,
    itemsProcessed,
    itemsFailed,
    durationMs,
    summary: dryRun
      ? `Simulated ${req.mode} on ${req.paths.length} item(s).`
      : `${req.mode === 'quarantine' ? 'Quarantined' : req.mode === 'recycle' ? 'Recycled' : 'Removed'} ${itemsProcessed} item(s), reclaimed ${(bytesReclaimed / (1024 * 1024)).toFixed(1)} MB.`
  })

  return op
}
