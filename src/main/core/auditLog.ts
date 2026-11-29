import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import crypto from 'node:crypto'
import type { AuditLogEntry, DeleteMode } from '../../shared/types'

interface PersistentStats {
  lifetimeReclaimedBytes: number
  lifetimeItemsCleaned: number
  lastScanTimestamp: string | null
}

export class AuditLogStore {
  private readonly logFile: string
  private readonly statsFile: string
  private logs: AuditLogEntry[]
  private stats: PersistentStats

  constructor(baseDir?: string) {
    const dir = baseDir ?? path.join(os.homedir(), 'AppData', 'Roaming', 'SystemCleanUpper')
    fs.mkdirSync(dir, { recursive: true })
    this.logFile = path.join(dir, 'audit-log.json')
    this.statsFile = path.join(dir, 'stats.json')
    this.logs = this.loadLogs()
    this.stats = this.loadStats()
  }

  private loadLogs(): AuditLogEntry[] {
    try {
      if (fs.existsSync(this.logFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.logFile, 'utf-8'))
        if (Array.isArray(parsed)) return parsed as AuditLogEntry[]
      }
    } catch {
      // ignore
    }
    return []
  }

  private loadStats(): PersistentStats {
    try {
      if (fs.existsSync(this.statsFile)) {
        const parsed = JSON.parse(fs.readFileSync(this.statsFile, 'utf-8')) as Partial<PersistentStats>
        return {
          lifetimeReclaimedBytes: Number(parsed.lifetimeReclaimedBytes) || 0,
          lifetimeItemsCleaned: Number(parsed.lifetimeItemsCleaned) || 0,
          lastScanTimestamp: parsed.lastScanTimestamp ?? null
        }
      }
    } catch {
      // ignore
    }
    return { lifetimeReclaimedBytes: 0, lifetimeItemsCleaned: 0, lastScanTimestamp: null }
  }

  private saveLogs(): void {
    const trimmed = this.logs.slice(0, 500)
    const tmp = `${this.logFile}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(trimmed, null, 2), 'utf-8')
    fs.renameSync(tmp, this.logFile)
  }

  private saveStats(): void {
    const tmp = `${this.statsFile}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(this.stats, null, 2), 'utf-8')
    fs.renameSync(tmp, this.statsFile)
  }

  recordScan(): void {
    this.stats.lastScanTimestamp = new Date().toISOString()
    this.saveStats()
  }

  append(entry: Omit<AuditLogEntry, 'id' | 'timestamp'>): AuditLogEntry {
    const full: AuditLogEntry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      ...entry
    }
    this.logs.unshift(full)
    if (!entry.dryRun && entry.bytesReclaimed > 0) {
      this.stats.lifetimeReclaimedBytes += entry.bytesReclaimed
      this.stats.lifetimeItemsCleaned += entry.itemsProcessed
      this.saveStats()
    }
    this.saveLogs()
    return full
  }

  list(): AuditLogEntry[] {
    return [...this.logs]
  }

  getStats(): PersistentStats {
    return { ...this.stats }
  }

  clear(): void {
    this.logs = []
    this.saveLogs()
  }

  exportCSV(): string {
    const header = 'ID,Timestamp,Action,Mode,DryRun,BytesReclaimed,ItemsProcessed,ItemsFailed,DurationMs,Summary'
    const escape = (v: string | number | boolean): string => {
      const s = String(v).replace(/"/g, '""')
      return `"${s}"`
    }
    const rows = this.logs.map((l) =>
      [
        l.id,
        l.timestamp,
        l.action,
        l.mode,
        l.dryRun,
        l.bytesReclaimed,
        l.itemsProcessed,
        l.itemsFailed,
        l.durationMs,
        l.summary
      ]
        .map(escape)
        .join(',')
    )
    return [header, ...rows].join('\r\n')
  }
}

export type AuditMode = DeleteMode | 'system'
