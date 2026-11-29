import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import type { AppSettings } from '../../shared/types'

export const DEFAULT_SETTINGS: AppSettings = {
  exclusions: [],
  defaultModeSafe: 'permanent',
  defaultModeModerate: 'quarantine',
  dryRun: false,
  lowSpaceAlertGb: 25,
  autoExpireQuarantineDays: 30,
  includeBrowserCookies: false,
  minLargeFileMb: 100,
  staleDevArtifactDays: 30,
  scheduleDeleteOnReboot: false
}

export class SettingsStore {
  private readonly filePath: string
  private cache: AppSettings

  constructor(baseDir?: string) {
    const dir = baseDir ?? path.join(os.homedir(), 'AppData', 'Roaming', 'SystemCleanUpper')
    fs.mkdirSync(dir, { recursive: true })
    this.filePath = path.join(dir, 'settings.json')
    this.cache = this.load()
  }

  private load(): AppSettings {
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8')
        const parsed = JSON.parse(raw) as Partial<AppSettings>
        return {
          ...DEFAULT_SETTINGS,
          ...parsed,
          exclusions: Array.isArray(parsed.exclusions) ? parsed.exclusions : []
        }
      }
    } catch {
      // Fallback to defaults if corrupted
    }
    return { ...DEFAULT_SETTINGS }
  }

  get(): AppSettings {
    return { ...this.cache, exclusions: [...this.cache.exclusions] }
  }

  update(patch: Partial<AppSettings>): AppSettings {
    this.cache = {
      ...this.cache,
      ...patch,
      exclusions: patch.exclusions ? Array.from(new Set(patch.exclusions.filter(Boolean))) : this.cache.exclusions
    }
    const tmp = `${this.filePath}.tmp`
    fs.writeFileSync(tmp, JSON.stringify(this.cache, null, 2), 'utf-8')
    fs.renameSync(tmp, this.filePath)
    return this.get()
  }

  addExclusion(exclPath: string): AppSettings {
    const clean = exclPath.trim()
    if (!clean) return this.get()
    return this.update({ exclusions: [...this.cache.exclusions, clean] })
  }

  removeExclusion(exclPath: string): AppSettings {
    const target = exclPath.toLowerCase()
    return this.update({
      exclusions: this.cache.exclusions.filter((p) => p.toLowerCase() !== target)
    })
  }
}
