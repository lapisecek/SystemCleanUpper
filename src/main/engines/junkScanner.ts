import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import type {
  CleanOperationDetail,
  CleanOperationResult,
  DeleteMode,
  JunkCategoryId,
  JunkItemDetail,
  JunkScanResult,
  JunkTargetResult,
  ProgressEvent,
  RiskTier
} from '../../shared/types'
import {
  normalizeWinPath,
  safeDeletePermanent,
  safeEmptyDirectoryContents,
  safeMeasurePath,
  toLongPath
} from '../core/safetyGuard'
import { runElevatedJob, runPowerShell } from '../core/elevation'
import type { QuarantineManager } from '../core/quarantine'
import type { AuditLogStore } from '../core/auditLog'

interface TargetDefinition {
  id: string
  category: JunkCategoryId
  name: string
  description: string
  risk: RiskTier
  requiresElevation: boolean
  selectedByDefault: boolean
  resolvePaths: () => string[]
  fileExtensions?: string[]
  fileNamePrefix?: string
  note?: string
  specialAction?: 'recycle-bin' | 'dns-flush' | 'windows-update-cache' | 'delivery-optimization'
}

const HOME = os.homedir()
const LOCAL = process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local')
const ROAMING = process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming')
const LOCALLOW = path.join(HOME, 'AppData', 'LocalLow')
const WINDIR = process.env.WINDIR || 'C:\\Windows'
const SYSDRIVE = process.env.SystemDrive || 'C:'
const PROGDATA = process.env.ProgramData || `${SYSDRIVE}\\ProgramData`
const PROGFILES = process.env.ProgramFiles || `${SYSDRIVE}\\Program Files`
const PROGFILES86 = process.env['ProgramFiles(x86)'] || `${SYSDRIVE}\\Program Files (x86)`

function existingPaths(candidates: string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const c of candidates) {
    if (!c) continue
    const norm = normalizeWinPath(c)
    const lower = norm.toLowerCase()
    if (seen.has(lower)) continue
    seen.add(lower)
    try {
      if (fs.existsSync(toLongPath(norm))) out.push(norm)
    } catch {
      // ignore
    }
  }
  return out
}

function discoverChromiumCachePaths(userDataRoot: string, includeCookies = false): string[] {
  if (!fs.existsSync(userDataRoot)) return []
  const out: string[] = []
  const cacheSubs = [
    'Cache',
    'Cache\\Cache_Data',
    'Code Cache',
    'GPUCache',
    'Service Worker\\CacheStorage',
    'Service Worker\\ScriptCache',
    'DawnCache',
    'DawnWebGPUCache',
    'DawnGraphiteCache',
    'Storage\\ext'
  ]
  const rootCaches = ['ShaderCache', 'GrShaderCache', 'GraphiteDawnCache', 'Crashpad\\reports', 'BrowserMetrics']
  for (const rc of rootCaches) {
    const p = path.join(userDataRoot, rc)
    if (fs.existsSync(p)) out.push(p)
  }

  try {
    const entries = fs.readdirSync(userDataRoot, { withFileTypes: true })
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      if (entry.name === 'Default' || entry.name.startsWith('Profile ') || entry.name === 'Guest Profile') {
        const profDir = path.join(userDataRoot, entry.name)
        for (const sub of cacheSubs) {
          const p = path.join(profDir, sub)
          if (fs.existsSync(p)) out.push(p)
        }
        if (includeCookies) {
          const cookieFile = path.join(profDir, 'Network', 'Cookies')
          if (fs.existsSync(cookieFile)) out.push(cookieFile)
        }
      }
    }
  } catch {
    // ignore
  }
  return existingPaths(out)
}

function discoverGeckoCachePaths(localRoot: string): string[] {
  const profilesDir = path.join(localRoot, 'Profiles')
  if (!fs.existsSync(profilesDir)) return []
  const out: string[] = []
  try {
    for (const entry of fs.readdirSync(profilesDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      for (const sub of ['cache2', 'startupCache', 'jumpListCache', 'thumbnails', 'shader-cache']) {
        const p = path.join(profilesDir, entry.name, sub)
        if (fs.existsSync(p)) out.push(p)
      }
    }
  } catch {
    // ignore
  }
  return existingPaths(out)
}

function discoverUwpCachePaths(): string[] {
  const pkgRoot = path.join(LOCAL, 'Packages')
  if (!fs.existsSync(pkgRoot)) return []
  const out: string[] = []
  try {
    for (const entry of fs.readdirSync(pkgRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      for (const sub of ['TempState', 'AC\\Temp', 'AC\\INetCache']) {
        const p = path.join(pkgRoot, entry.name, sub)
        if (fs.existsSync(p)) out.push(p)
      }
    }
  } catch {
    // ignore
  }
  return out
}

function discoverJetBrainsCaches(): string[] {
  const jbRoot = path.join(LOCAL, 'JetBrains')
  if (!fs.existsSync(jbRoot)) return []
  const out: string[] = []
  try {
    for (const entry of fs.readdirSync(jbRoot, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      for (const sub of ['caches', 'log', 'tmp', 'index', 'httpFileSystem']) {
        const p = path.join(jbRoot, entry.name, sub)
        if (fs.existsSync(p)) out.push(p)
      }
    }
  } catch {
    // ignore
  }
  return existingPaths(out)
}

function discoverElectronAppCaches(appDir: string): string[] {
  if (!fs.existsSync(appDir)) return []
  const subs = ['Cache', 'Cache\\Cache_Data', 'Code Cache', 'GPUCache', 'DawnCache', 'DawnWebGPUCache', 'CachedData', 'logs', 'Crashpad\\reports']
  return existingPaths(subs.map((s) => path.join(appDir, s)))
}

export function buildJunkTargetCatalog(includeBrowserCookies = false): TargetDefinition[] {
  return [
    // ======================== 1. WINDOWS CORE & TEMP ========================
    {
      id: 'win-user-temp',
      category: 'windows-core',
      name: 'User Temporary Files',
      description: 'Application scratch files, unpacked installers, and temporary buffers in %TEMP%.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () => existingPaths([process.env.TEMP || path.join(LOCAL, 'Temp')])
    },
    {
      id: 'win-system-temp',
      category: 'windows-core',
      name: 'Windows System Temp',
      description: 'System-wide temporary setup files inside C:\\Windows\\Temp.',
      risk: 'safe',
      requiresElevation: true,
      selectedByDefault: true,
      resolvePaths: () => existingPaths([path.join(WINDIR, 'Temp')])
    },
    {
      id: 'win-recycle-bin',
      category: 'windows-core',
      name: 'Recycle Bin (All Drives)',
      description: 'Deleted files waiting inside $Recycle.Bin across every mounted volume.',
      risk: 'moderate',
      requiresElevation: false,
      selectedByDefault: true,
      specialAction: 'recycle-bin',
      resolvePaths: () => []
    },
    {
      id: 'win-update-cache',
      category: 'windows-core',
      name: 'Windows Update Download Cache',
      description: 'Downloaded cumulative updates in SoftwareDistribution\\Download (safely pauses update services).',
      risk: 'safe',
      requiresElevation: true,
      selectedByDefault: true,
      specialAction: 'windows-update-cache',
      resolvePaths: () => existingPaths([path.join(WINDIR, 'SoftwareDistribution', 'Download')])
    },
    {
      id: 'win-delivery-opt',
      category: 'windows-core',
      name: 'Delivery Optimization Peer Cache',
      description: 'Windows Update & Microsoft Store P2P sharing cache.',
      risk: 'safe',
      requiresElevation: true,
      selectedByDefault: true,
      specialAction: 'delivery-optimization',
      resolvePaths: () =>
        existingPaths([
          path.join(WINDIR, 'SoftwareDistribution', 'DeliveryOptimization'),
          path.join(WINDIR, 'ServiceProfiles', 'NetworkService', 'AppData', 'Local', 'Microsoft', 'Windows', 'DeliveryOptimization', 'Cache')
        ])
    },
    {
      id: 'win-crash-dumps',
      category: 'windows-core',
      name: 'Crash Dumps & Memory Dumps',
      description: 'Application crash dumps, BSOD minidumps, LiveKernelReports, and MEMORY.DMP.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () =>
        existingPaths([
          path.join(LOCAL, 'CrashDumps'),
          path.join(WINDIR, 'Minidump'),
          path.join(WINDIR, 'LiveKernelReports'),
          path.join(WINDIR, 'MEMORY.DMP')
        ])
    },
    {
      id: 'win-wer',
      category: 'windows-core',
      name: 'Windows Error Reporting (WER)',
      description: 'Queued and archived crash telemetry reports generated by Windows Error Reporting.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () =>
        existingPaths([
          path.join(LOCAL, 'Microsoft', 'Windows', 'WER', 'ReportArchive'),
          path.join(LOCAL, 'Microsoft', 'Windows', 'WER', 'ReportQueue'),
          path.join(LOCAL, 'Microsoft', 'Windows', 'WER', 'Temp'),
          path.join(PROGDATA, 'Microsoft', 'Windows', 'WER', 'ReportArchive'),
          path.join(PROGDATA, 'Microsoft', 'Windows', 'WER', 'ReportQueue'),
          path.join(PROGDATA, 'Microsoft', 'Windows', 'WER', 'Temp')
        ])
    },
    {
      id: 'win-logs',
      category: 'windows-core',
      name: 'Windows Diagnostic & Setup Logs',
      description: 'Accumulated CBS, DISM, Panther, MoSetup, Debug, and System32\\LogFiles traces.',
      risk: 'safe',
      requiresElevation: true,
      selectedByDefault: true,
      resolvePaths: () =>
        existingPaths([
          path.join(WINDIR, 'Logs', 'CBS'),
          path.join(WINDIR, 'Logs', 'DISM'),
          path.join(WINDIR, 'Logs', 'MoSetup'),
          path.join(WINDIR, 'Logs', 'WindowsUpdate'),
          path.join(WINDIR, 'Panther'),
          path.join(WINDIR, 'Debug'),
          path.join(WINDIR, 'System32', 'LogFiles')
        ])
    },
    {
      id: 'win-thumbnails',
      category: 'windows-core',
      name: 'Explorer Thumbnail & Icon Caches',
      description: 'Cached Explorer image/video thumbnails and icon databases (automatically regenerated).',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      fileNamePrefix: 'thumbcache_',
      resolvePaths: () => existingPaths([path.join(LOCAL, 'Microsoft', 'Windows', 'Explorer')])
    },
    {
      id: 'win-d3d-cache',
      category: 'windows-core',
      name: 'DirectX Shader Cache (D3DSCache)',
      description: 'Compiled DirectX shader pipelines from current and long-uninstalled games.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () => existingPaths([path.join(LOCAL, 'D3DSCache')])
    },
    {
      id: 'win-inet-crypt',
      category: 'windows-core',
      name: 'Windows INetCache & Cryptnet Cache',
      description: 'Legacy WinINet web cache and certificate URL cache.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () =>
        existingPaths([
          path.join(LOCAL, 'Microsoft', 'Windows', 'INetCache'),
          path.join(LOCALLOW, 'Microsoft', 'CryptnetUrlCache', 'Content'),
          path.join(LOCALLOW, 'Microsoft', 'CryptnetUrlCache', 'MetaData')
        ])
    },
    {
      id: 'win-uwp-caches',
      category: 'windows-core',
      name: 'Microsoft Store & UWP App Temp Caches',
      description: 'Temporary state and web caches inside %LOCALAPPDATA%\\Packages\\*\\TempState.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () => discoverUwpCachePaths()
    },
    {
      id: 'win-defender-logs',
      category: 'windows-core',
      name: 'Windows Defender Scan History & Support',
      description: 'Historical Defender scan telemetry and diagnostic logs.',
      risk: 'safe',
      requiresElevation: true,
      selectedByDefault: true,
      resolvePaths: () =>
        existingPaths([
          path.join(PROGDATA, 'Microsoft', 'Windows Defender', 'Scans', 'History', 'Results'),
          path.join(PROGDATA, 'Microsoft', 'Windows Defender', 'Support')
        ])
    },
    {
      id: 'win-font-cache',
      category: 'windows-core',
      name: 'Windows Font Cache',
      description: 'Cached font glyph files (rebuilt automatically on next launch).',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () =>
        existingPaths([
          path.join(LOCAL, 'FontCache'),
          path.join(WINDIR, 'ServiceProfiles', 'LocalService', 'AppData', 'Local', 'FontCache')
        ])
    },
    {
      id: 'win-prefetch',
      category: 'windows-core',
      name: 'Windows Prefetch Trace Cache',
      description: 'Legacy launch profiles in C:\\Windows\\Prefetch (may briefly slow next cold app launch).',
      risk: 'moderate',
      requiresElevation: true,
      selectedByDefault: false,
      resolvePaths: () => existingPaths([path.join(WINDIR, 'Prefetch')])
    },
    {
      id: 'win-root-extracted-setups',
      category: 'windows-core',
      name: 'Extracted Hardware Setup Folders & Config.Msi',
      description: 'Unpacked installer directories left at C:\\ root (C:\\NVIDIA, C:\\AMD, C:\\Intel, C:\\Config.Msi).',
      risk: 'moderate',
      requiresElevation: true,
      selectedByDefault: false,
      resolvePaths: () =>
        existingPaths([
          `${SYSDRIVE}\\Config.Msi`,
          `${SYSDRIVE}\\NVIDIA`,
          `${SYSDRIVE}\\AMD`,
          `${SYSDRIVE}\\Intel`
        ])
    },
    {
      id: 'win-recent-lists',
      category: 'windows-core',
      name: 'Recent Files & Jump Lists',
      description: 'Windows Explorer recent item shortcuts and AutomaticDestinations jump lists.',
      risk: 'moderate',
      requiresElevation: false,
      selectedByDefault: false,
      resolvePaths: () =>
        existingPaths([
          path.join(ROAMING, 'Microsoft', 'Windows', 'Recent', 'AutomaticDestinations'),
          path.join(ROAMING, 'Microsoft', 'Windows', 'Recent', 'CustomDestinations')
        ])
    },
    {
      id: 'win-dns-cache',
      category: 'windows-core',
      name: 'DNS Resolver Cache',
      description: 'Flushes stale Windows DNS cache entries via ipconfig /flushdns.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      specialAction: 'dns-flush',
      resolvePaths: () => []
    },

    // ======================== 2. GPU & GAMING ========================
    {
      id: 'gpu-nvidia',
      category: 'gpu-gaming',
      name: 'NVIDIA Shader, Driver & OTA Caches',
      description: 'DXCache, GLCache, NV_Cache, and leftover NVIDIA installer downloads.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () =>
        existingPaths([
          path.join(LOCAL, 'NVIDIA', 'DXCache'),
          path.join(LOCAL, 'NVIDIA', 'GLCache'),
          path.join(LOCAL, 'NVIDIA Corporation', 'NV_Cache'),
          path.join(LOCALLOW, 'NVIDIA', 'PerDriverVersion', 'DXCache'),
          path.join(PROGDATA, 'NVIDIA Corporation', 'Downloader'),
          path.join(PROGDATA, 'NVIDIA Corporation', 'UpdateFramework', 'ota-artifacts'),
          path.join(PROGDATA, 'NVIDIA Corporation', 'NetService')
        ])
    },
    {
      id: 'gpu-amd',
      category: 'gpu-gaming',
      name: 'AMD Radeon Shader Caches',
      description: 'AMD DxCache, DxcCache, GLCache, and Vulkan VkCache files.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () =>
        existingPaths([
          path.join(LOCAL, 'AMD', 'DxCache'),
          path.join(LOCAL, 'AMD', 'DxcCache'),
          path.join(LOCAL, 'AMD', 'GLCache'),
          path.join(LOCAL, 'AMD', 'VkCache'),
          path.join(LOCALLOW, 'AMD', 'DxCache')
        ])
    },
    {
      id: 'gpu-intel',
      category: 'gpu-gaming',
      name: 'Intel Graphics Shader Cache',
      description: 'Intel integrated/Arc compiled GPU shader caches.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () =>
        existingPaths([
          path.join(LOCAL, 'Intel', 'ShaderCache'),
          path.join(LOCALLOW, 'Intel', 'ShaderCache')
        ])
    },
    {
      id: 'game-steam',
      category: 'gpu-gaming',
      name: 'Steam Download, HTTP & Shader Caches',
      description: 'Steam htmlcache, httpcache, depotcache, dumps, logs, and orphaned downloading chunks.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () =>
        existingPaths([
          path.join(LOCAL, 'Steam', 'htmlcache'),
          path.join(PROGFILES86, 'Steam', 'appcache', 'httpcache'),
          path.join(PROGFILES86, 'Steam', 'depotcache'),
          path.join(PROGFILES86, 'Steam', 'dumps'),
          path.join(PROGFILES86, 'Steam', 'logs'),
          path.join(PROGFILES86, 'Steam', 'steamapps', 'downloading'),
          path.join(PROGFILES86, 'Steam', 'steamapps', 'shadercache')
        ])
    },
    {
      id: 'game-epic',
      category: 'gpu-gaming',
      name: 'Epic Games Launcher Cache & Logs',
      description: 'Webcache, logs, and crash dumps inside EpicGamesLauncher\\Saved.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () => {
        const saved = path.join(LOCAL, 'EpicGamesLauncher', 'Saved')
        const out = [path.join(saved, 'Logs'), path.join(saved, 'Crashes')]
        if (fs.existsSync(saved)) {
          try {
            for (const e of fs.readdirSync(saved, { withFileTypes: true })) {
              if (e.isDirectory() && e.name.toLowerCase().startsWith('webcache')) {
                out.push(path.join(saved, e.name))
              }
            }
          } catch {}
        }
        return existingPaths(out)
      }
    },
    {
      id: 'game-launchers-other',
      category: 'gpu-gaming',
      name: 'Battle.net, Riot, Ubisoft, EA & GOG Caches',
      description: 'Caches, crash dumps, and logs across third-party game launchers.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () =>
        existingPaths([
          path.join(PROGDATA, 'Blizzard Entertainment', 'Battle.net', 'Cache'),
          path.join(LOCAL, 'Battle.net', 'Cache'),
          path.join(LOCAL, 'Riot Games', 'Riot Client', 'Logs'),
          path.join(LOCAL, 'Riot Games', 'Riot Client', 'Crashes'),
          path.join(LOCAL, 'Ubisoft Game Launcher', 'cache'),
          path.join(LOCAL, 'Ubisoft Game Launcher', 'logs'),
          path.join(LOCAL, 'Electronic Arts', 'EA Desktop', 'Logs'),
          path.join(LOCAL, 'EADesktop', 'cache'),
          path.join(PROGDATA, 'GOG.com', 'Galaxy', 'webcache'),
          path.join(PROGDATA, 'GOG.com', 'Galaxy', 'logs'),
          path.join(ROAMING, '.minecraft', 'logs'),
          path.join(ROAMING, '.minecraft', 'crash-reports')
        ])
    },

    // ======================== 3. BROWSERS ========================
    {
      id: 'browser-chrome',
      category: 'browsers',
      name: 'Google Chrome (All Profiles)',
      description: 'HTTP Cache, Code Cache, GPUCache, Service Worker storage & Crashpad across all profiles.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () =>
        discoverChromiumCachePaths(path.join(LOCAL, 'Google', 'Chrome', 'User Data'), includeBrowserCookies)
    },
    {
      id: 'browser-edge',
      category: 'browsers',
      name: 'Microsoft Edge (All Profiles)',
      description: 'Edge HTTP Cache, Code Cache, GPUCache & Service Worker cache across all profiles.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () =>
        discoverChromiumCachePaths(path.join(LOCAL, 'Microsoft', 'Edge', 'User Data'), includeBrowserCookies)
    },
    {
      id: 'browser-brave',
      category: 'browsers',
      name: 'Brave Browser (All Profiles)',
      description: 'Brave HTTP Cache, Code Cache, GPUCache & Crashpad across all profiles.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () =>
        discoverChromiumCachePaths(
          path.join(LOCAL, 'BraveSoftware', 'Brave-Browser', 'User Data'),
          includeBrowserCookies
        )
    },
    {
      id: 'browser-opera',
      category: 'browsers',
      name: 'Opera & Opera GX',
      description: 'Opera and Opera GX browser caches and crash reports.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () => [
        ...discoverChromiumCachePaths(path.join(LOCAL, 'Opera Software', 'Opera Stable'), includeBrowserCookies),
        ...discoverChromiumCachePaths(path.join(LOCAL, 'Opera Software', 'Opera GX Stable'), includeBrowserCookies),
        ...discoverChromiumCachePaths(path.join(ROAMING, 'Opera Software', 'Opera Stable'), includeBrowserCookies),
        ...discoverChromiumCachePaths(path.join(ROAMING, 'Opera Software', 'Opera GX Stable'), includeBrowserCookies)
      ]
    },
    {
      id: 'browser-vivaldi-arc',
      category: 'browsers',
      name: 'Vivaldi & Arc Browser',
      description: 'Vivaldi and Arc Chromium profile caches.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () => [
        ...discoverChromiumCachePaths(path.join(LOCAL, 'Vivaldi', 'User Data'), includeBrowserCookies)
      ]
    },
    {
      id: 'browser-firefox',
      category: 'browsers',
      name: 'Firefox, Zen & Waterfox (All Profiles)',
      description: 'Gecko cache2, startupCache, thumbnails, and shader caches.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () => [
        ...discoverGeckoCachePaths(path.join(LOCAL, 'Mozilla', 'Firefox')),
        ...discoverGeckoCachePaths(path.join(LOCAL, 'zen')),
        ...discoverGeckoCachePaths(path.join(LOCAL, 'Waterfox')),
        ...discoverGeckoCachePaths(path.join(LOCAL, 'LibreWolf'))
      ]
    },

    // ======================== 4. COMMUNICATION, MEDIA & CREATIVE ========================
    {
      id: 'app-discord',
      category: 'apps-creative',
      name: 'Discord, Canary & PTB Caches',
      description: 'Cached media embeds, avatars, Code Cache, and GPUCache.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () => [
        ...discoverElectronAppCaches(path.join(ROAMING, 'discord')),
        ...discoverElectronAppCaches(path.join(ROAMING, 'discordptb')),
        ...discoverElectronAppCaches(path.join(ROAMING, 'discordcanary'))
      ]
    },
    {
      id: 'app-slack-teams',
      category: 'apps-creative',
      name: 'Slack, Microsoft Teams & Zoom',
      description: 'Cached attachments, Electron caches, and diagnostic logs.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () => [
        ...discoverElectronAppCaches(path.join(ROAMING, 'Slack')),
        ...discoverElectronAppCaches(path.join(ROAMING, 'Microsoft', 'Teams')),
        ...existingPaths([path.join(ROAMING, 'Zoom', 'logs')])
      ]
    },
    {
      id: 'app-spotify',
      category: 'apps-creative',
      name: 'Spotify Offline Stream Cache',
      description: 'Cached audio chunks and album artwork in %LOCALAPPDATA%\\Spotify\\Storage & Data.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () =>
        existingPaths([
          path.join(LOCAL, 'Spotify', 'Storage'),
          path.join(LOCAL, 'Spotify', 'Data'),
          path.join(LOCAL, 'Spotify', 'Browser', 'Cache')
        ])
    },
    {
      id: 'app-productivity-electron',
      category: 'apps-creative',
      name: 'Notion, Obsidian, Figma & Telegram Caches',
      description: 'Electron renderer caches and cached media downloads.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () => [
        ...discoverElectronAppCaches(path.join(ROAMING, 'Notion')),
        ...discoverElectronAppCaches(path.join(ROAMING, 'obsidian')),
        ...discoverElectronAppCaches(path.join(ROAMING, 'Figma')),
        ...existingPaths([path.join(ROAMING, 'Telegram Desktop', 'tdata', 'user_data', 'cache')])
      ]
    },
    {
      id: 'creative-adobe',
      category: 'apps-creative',
      name: 'Adobe Media Cache & Peak Files',
      description: 'Premiere Pro, After Effects, Photoshop, and Audition media cache & conformed audio files.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () =>
        existingPaths([
          path.join(ROAMING, 'Adobe', 'Common', 'Media Cache'),
          path.join(ROAMING, 'Adobe', 'Common', 'Media Cache Files'),
          path.join(ROAMING, 'Adobe', 'Common', 'Peak Files'),
          path.join(ROAMING, 'Adobe', 'Common', 'Team Projects Cache'),
          path.join(LOCAL, 'Adobe', 'Color'),
          path.join(ROAMING, 'Adobe', 'Logs')
        ])
    },
    {
      id: 'creative-unity-unreal-blender',
      category: 'apps-creative',
      name: 'Unity, Unreal Engine, Blender & OBS Caches',
      description: 'Unity GI/Asset caches, Unreal DerivedDataCache, Blender temp, and OBS logs.',
      risk: 'moderate',
      requiresElevation: false,
      selectedByDefault: false,
      resolvePaths: () =>
        existingPaths([
          path.join(LOCAL, 'Unity', 'cache'),
          path.join(LOCALLOW, 'Unity', 'Caches'),
          path.join(LOCAL, 'UnrealEngine', 'Common', 'DerivedDataCache'),
          path.join(ROAMING, 'obs-studio', 'logs'),
          path.join(ROAMING, 'obs-studio', 'crashes'),
          path.join(ROAMING, 'Blackmagic Design', 'DaVinci Resolve', 'Support', 'logs')
        ])
    },
    {
      id: 'mobile-apple-backups',
      category: 'apps-creative',
      name: 'Apple iOS / MobileSync Device Backups',
      description: 'Local iPhone/iPad backups stored by iTunes or Apple Devices (can consume 50–200 GB).',
      risk: 'moderate',
      requiresElevation: false,
      selectedByDefault: false,
      note: 'Review before removing — contains local iPhone/iPad backups.',
      resolvePaths: () =>
        existingPaths([
          path.join(ROAMING, 'Apple Computer', 'MobileSync', 'Backup'),
          path.join(HOME, 'Apple', 'MobileSync', 'Backup')
        ])
    },

    // ======================== 5. DEVELOPER & PACKAGE MANAGERS ========================
    {
      id: 'dev-js-packages',
      category: 'developer',
      name: 'npm, pnpm, Yarn & Bun Caches',
      description: 'Downloaded JavaScript/Node package archives (re-fetched automatically when needed).',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () =>
        existingPaths([
          path.join(LOCAL, 'npm-cache'),
          path.join(ROAMING, 'npm-cache'),
          path.join(LOCAL, 'pnpm', 'store'),
          path.join(LOCAL, 'Yarn', 'Cache'),
          path.join(HOME, '.bun', 'install', 'cache')
        ])
    },
    {
      id: 'dev-python',
      category: 'developer',
      name: 'Python pip, uv, Poetry & Conda Caches',
      description: 'Wheel archives and HTTP download caches for Python environments.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () =>
        existingPaths([
          path.join(LOCAL, 'pip', 'Cache'),
          path.join(LOCAL, 'uv', 'cache'),
          path.join(LOCAL, 'pypoetry', 'Cache'),
          path.join(HOME, '.conda', 'pkgs'),
          path.join(HOME, 'miniconda3', 'pkgs'),
          path.join(HOME, 'anaconda3', 'pkgs')
        ])
    },
    {
      id: 'dev-dotnet-rust-go',
      category: 'developer',
      name: 'NuGet, Cargo (Rust), Go & Flutter Caches',
      description: 'Local package caches for .NET NuGet, Rust Cargo registry, Go build/mod, and Dart Pub.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () =>
        existingPaths([
          path.join(LOCAL, 'NuGet', 'v3-cache'),
          path.join(LOCAL, 'NuGet', 'plugins-cache'),
          path.join(HOME, '.nuget', 'packages'),
          path.join(HOME, '.cargo', 'registry', 'cache'),
          path.join(HOME, '.cargo', 'registry', 'src'),
          path.join(LOCAL, 'go-build'),
          path.join(HOME, 'go', 'pkg', 'mod', 'cache'),
          path.join(LOCAL, 'Pub', 'Cache')
        ])
    },
    {
      id: 'dev-jvm',
      category: 'developer',
      name: 'Gradle & Maven Repository Caches',
      description: 'Downloaded JARs, Gradle build caches, and daemon logs.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () =>
        existingPaths([
          path.join(HOME, '.gradle', 'caches'),
          path.join(HOME, '.gradle', 'daemon'),
          path.join(HOME, '.m2', 'repository')
        ])
    },
    {
      id: 'dev-editors',
      category: 'developer',
      name: 'VS Code, Cursor, Antigravity & JetBrains Caches',
      description: 'Editor renderer caches, CachedData, CachedExtensionVSIXs, and old IDE log/index caches.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () => [
        ...discoverElectronAppCaches(path.join(ROAMING, 'Code')),
        ...existingPaths([path.join(ROAMING, 'Code', 'CachedExtensionVSIXs')]),
        ...discoverElectronAppCaches(path.join(ROAMING, 'Cursor')),
        ...discoverElectronAppCaches(path.join(ROAMING, 'Antigravity')),
        ...discoverJetBrainsCaches()
      ]
    },
    {
      id: 'dev-win-pkg-managers',
      category: 'developer',
      name: 'WinGet, Chocolatey & Scoop Download Caches',
      description: 'Cached Windows installer executables from package managers.',
      risk: 'safe',
      requiresElevation: false,
      selectedByDefault: true,
      resolvePaths: () =>
        existingPaths([
          path.join(LOCAL, 'Temp', 'WinGet'),
          path.join(HOME, 'scoop', 'cache'),
          path.join(PROGDATA, 'chocolatey', 'logs'),
          path.join(LOCAL, 'Temp', 'chocolatey')
        ])
    },
    {
      id: 'dev-electron-cypress-cache',
      category: 'developer',
      name: 'Electron, Playwright, Puppeteer & Cypress Binary Caches',
      description: 'Downloaded headless browser & Electron binaries cached across projects.',
      risk: 'moderate',
      requiresElevation: false,
      selectedByDefault: false,
      resolvePaths: () =>
        existingPaths([
          path.join(LOCAL, 'electron', 'Cache'),
          path.join(LOCAL, 'electron-builder', 'Cache'),
          path.join(LOCAL, 'ms-playwright'),
          path.join(HOME, '.cache', 'puppeteer'),
          path.join(LOCAL, 'Cypress', 'Cache')
        ])
    },
    {
      id: 'dev-pkg-cache-root',
      category: 'developer',
      name: 'Visual Studio / SDK Download Cache',
      description: 'Downloaded VS installer payloads inside %ProgramData%\\Microsoft\\VisualStudio\\Packages.',
      risk: 'moderate',
      requiresElevation: true,
      selectedByDefault: false,
      resolvePaths: () =>
        existingPaths([
          path.join(PROGDATA, 'Microsoft', 'VisualStudio', 'Packages'),
          path.join(PROGFILES, 'Microsoft Visual Studio', 'Installer', 'Feedback')
        ])
    }
  ]
}

async function measureRecycleBin(): Promise<{ sizeBytes: number; fileCount: number }> {
  const script = `
    $shell = New-Object -ComObject Shell.Application
    $bin = $shell.NameSpace(0xA)
    $count = 0
    $bytes = [long]0
    if ($bin) {
      foreach ($item in $bin.Items()) {
        $count++
        try {
          $p = $item.Path
          if (Test-Path -LiteralPath $p) {
            $gi = Get-Item -LiteralPath $p -Force -ErrorAction SilentlyContinue
            if ($gi.PSIsContainer) {
              $s = (Get-ChildItem -LiteralPath $p -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
              if ($s) { $bytes += [long]$s }
            } else {
              $bytes += [long]$gi.Length
            }
          }
        } catch {}
      }
    }
    @{ sizeBytes = $bytes; fileCount = $count } | ConvertTo-Json -Compress
  `
  const res = await runPowerShell(script, 15000)
  try {
    const parsed = JSON.parse(res.stdout.trim()) as { sizeBytes?: number; fileCount?: number }
    return { sizeBytes: Number(parsed.sizeBytes) || 0, fileCount: Number(parsed.fileCount) || 0 }
  } catch {
    return { sizeBytes: 0, fileCount: 0 }
  }
}

async function getSampleItems(paths: string[], prefix?: string): Promise<JunkItemDetail[]> {
  const items: JunkItemDetail[] = []
  for (const p of paths) {
    try {
      const st = await fsp.lstat(toLongPath(p))
      if (st.isSymbolicLink()) continue
      if (st.isFile()) {
        items.push({ path: p, sizeBytes: st.size, isDir: false, modifiedAt: st.mtimeMs })
        continue
      }
      const entries = await fsp.readdir(toLongPath(p), { withFileTypes: true })
      for (const entry of entries.slice(0, 25)) {
        if (entry.isSymbolicLink()) continue
        if (prefix && !entry.name.toLowerCase().startsWith(prefix.toLowerCase())) continue
        const child = path.win32.join(p, entry.name)
        try {
          const cst = await fsp.lstat(toLongPath(child))
          items.push({
            path: child,
            sizeBytes: cst.isFile() ? cst.size : 0,
            isDir: cst.isDirectory(),
            modifiedAt: cst.mtimeMs
          })
        } catch {
          // ignore
        }
      }
    } catch {
      // ignore
    }
    if (items.length >= 30) break
  }
  return items.sort((a, b) => b.sizeBytes - a.sizeBytes).slice(0, 20)
}

export async function scanJunkTargets(
  exclusions: string[],
  includeBrowserCookies: boolean,
  onProgress?: (ev: ProgressEvent) => void,
  signal?: AbortSignal
): Promise<JunkScanResult> {
  const start = Date.now()
  const catalog = buildJunkTargetCatalog(includeBrowserCookies)
  const results: JunkTargetResult[] = []

  let runningBytes = 0
  let runningFiles = 0

  for (let i = 0; i < catalog.length; i++) {
    if (signal?.aborted) break
    const def = catalog[i]
    onProgress?.({
      channel: 'junk',
      operation: 'scan',
      phase: `Scanning ${def.name}`,
      currentPath: def.id,
      bytesFound: runningBytes,
      filesScanned: runningFiles,
      itemsTotal: catalog.length,
      percent: Math.round(((i + 1) / catalog.length) * 100),
      cancellable: true
    })

    if (def.specialAction === 'recycle-bin') {
      const rb = await measureRecycleBin()
      runningBytes += rb.sizeBytes
      runningFiles += rb.fileCount
      results.push({
        id: def.id,
        category: def.category,
        name: def.name,
        description: def.description,
        risk: def.risk,
        requiresElevation: def.requiresElevation,
        selectedByDefault: def.selectedByDefault,
        sizeBytes: rb.sizeBytes,
        fileCount: rb.fileCount,
        paths: ['$Recycle.Bin (All Drives)'],
        sampleItems: [],
        lockedCount: 0,
        specialAction: 'recycle-bin'
      })
      continue
    }

    if (def.specialAction === 'dns-flush') {
      results.push({
        id: def.id,
        category: def.category,
        name: def.name,
        description: def.description,
        risk: def.risk,
        requiresElevation: false,
        selectedByDefault: def.selectedByDefault,
        sizeBytes: 0,
        fileCount: 1,
        paths: ['Windows DNS Resolver Service'],
        sampleItems: [],
        lockedCount: 0,
        specialAction: 'dns-flush'
      })
      continue
    }

    const paths = def.resolvePaths()
    let sizeBytes = 0
    let fileCount = 0
    let lockedCount = 0

    for (const p of paths) {
      if (signal?.aborted) break
      if (def.fileNamePrefix) {
        try {
          const entries = await fsp.readdir(toLongPath(p), { withFileTypes: true })
          for (const entry of entries) {
            if (entry.isFile() && entry.name.toLowerCase().startsWith(def.fileNamePrefix.toLowerCase())) {
              try {
                const st = await fsp.lstat(toLongPath(path.win32.join(p, entry.name)))
                sizeBytes += st.size
                fileCount++
              } catch {
                lockedCount++
              }
            }
          }
        } catch {
          lockedCount++
        }
      } else {
        const m = await safeMeasurePath(p, { exclusions, signal, maxDepth: 20 })
        sizeBytes += m.sizeBytes
        fileCount += m.fileCount
        lockedCount += m.lockedCount
      }
    }

    const sampleItems = sizeBytes > 0 ? await getSampleItems(paths, def.fileNamePrefix) : []
    runningBytes += sizeBytes
    runningFiles += fileCount

    results.push({
      id: def.id,
      category: def.category,
      name: def.name,
      description: def.description,
      risk: def.risk,
      requiresElevation: def.requiresElevation,
      selectedByDefault: def.selectedByDefault,
      sizeBytes,
      fileCount,
      paths,
      sampleItems,
      lockedCount,
      note: def.note,
      specialAction: def.specialAction
    })
  }

  const totalBytes = results.reduce((s, r) => s + r.sizeBytes, 0)
  const totalFiles = results.reduce((s, r) => s + r.fileCount, 0)
  const safeBytes = results.filter((r) => r.risk === 'safe').reduce((s, r) => s + r.sizeBytes, 0)
  const moderateBytes = results.filter((r) => r.risk === 'moderate').reduce((s, r) => s + r.sizeBytes, 0)
  const elevatedBytes = results.filter((r) => r.requiresElevation).reduce((s, r) => s + r.sizeBytes, 0)

  return {
    scannedAt: new Date().toISOString(),
    durationMs: Date.now() - start,
    totalBytes,
    totalFiles,
    safeBytes,
    moderateBytes,
    elevatedBytes,
    targets: results.sort((a, b) => b.sizeBytes - a.sizeBytes)
  }
}

export async function cleanJunkTargets(
  targetIds: string[],
  mode: DeleteMode,
  exclusions: string[],
  dryRun: boolean,
  includeBrowserCookies: boolean,
  quarantine: QuarantineManager,
  auditStore: AuditLogStore,
  trashFn?: (p: string) => Promise<void>,
  onProgress?: (ev: ProgressEvent) => void,
  signal?: AbortSignal
): Promise<CleanOperationResult> {
  const start = Date.now()
  const catalog = buildJunkTargetCatalog(includeBrowserCookies)
  const selectedDefs = catalog.filter((d) => targetIds.includes(d.id))
  const details: CleanOperationDetail[] = []

  let bytesReclaimed = 0
  let itemsProcessed = 0
  let itemsSkipped = 0
  let itemsFailed = 0

  const opType: ProgressEvent['operation'] =
    mode === 'quarantine' ? 'quarantine' : mode === 'recycle' ? 'recycle' : 'delete'
  const verb = dryRun
    ? 'Simulating'
    : mode === 'quarantine'
      ? 'Quarantining'
      : mode === 'recycle'
        ? 'Recycling'
        : 'Deleting'

  const totalTargets = Math.max(1, selectedDefs.length)
  onProgress?.({
    channel: 'clean',
    operation: opType,
    phase: `${verb} ${selectedDefs.length} selected target(s)...`,
    bytesFound: 0,
    filesScanned: 0,
    itemsTotal: totalTargets,
    percent: 2,
    cancellable: true
  })

  for (let i = 0; i < selectedDefs.length; i++) {
    if (signal?.aborted) break
    const def = selectedDefs[i]
    const basePct = Math.round((i / totalTargets) * 100)
    const spanPct = Math.max(1, Math.round(100 / totalTargets))

    onProgress?.({
      channel: 'clean',
      operation: opType,
      phase: `${verb} ${def.name} (${i + 1}/${totalTargets})`,
      currentPath: def.name,
      bytesFound: bytesReclaimed,
      filesScanned: itemsProcessed,
      itemsTotal: totalTargets,
      percent: Math.max(2, basePct),
      cancellable: true
    })

    if (def.specialAction === 'recycle-bin') {
      const rb = await measureRecycleBin()
      if (dryRun) {
        details.push({
          path: '$Recycle.Bin (All Drives)',
          status: 'dry-run',
          bytesFreed: rb.sizeBytes,
          message: 'Would empty Windows Recycle Bin across all drives.'
        })
        bytesReclaimed += rb.sizeBytes
        itemsProcessed += rb.fileCount
      } else {
        const res = await runPowerShell('Clear-RecycleBin -Force -ErrorAction SilentlyContinue', 30000)
        if (res.exitCode === 0) {
          bytesReclaimed += rb.sizeBytes
          itemsProcessed += Math.max(1, rb.fileCount)
          details.push({
            path: '$Recycle.Bin (All Drives)',
            status: 'cleaned',
            bytesFreed: rb.sizeBytes,
            message: 'Emptied Recycle Bin.'
          })
        } else {
          itemsFailed++
          details.push({
            path: '$Recycle.Bin (All Drives)',
            status: 'failed',
            bytesFreed: 0,
            message: res.stderr || 'Failed to empty Recycle Bin.'
          })
        }
      }
      continue
    }

    if (def.specialAction === 'dns-flush') {
      if (dryRun) {
        details.push({ path: 'DNS Resolver Cache', status: 'dry-run', bytesFreed: 0, message: 'Would flush DNS cache.' })
      } else {
        await runPowerShell('ipconfig /flushdns', 10000)
        itemsProcessed++
        details.push({ path: 'DNS Resolver Cache', status: 'cleaned', bytesFreed: 0, message: 'Flushed DNS resolver cache.' })
      }
      continue
    }

    if (def.specialAction === 'windows-update-cache') {
      const paths = def.resolvePaths()
      const approx = paths[0] ? (await safeMeasurePath(paths[0], { exclusions })).sizeBytes : 0
      if (dryRun) {
        bytesReclaimed += approx
        details.push({ path: paths[0] || 'SoftwareDistribution\\Download', status: 'dry-run', bytesFreed: approx })
      } else {
        const res = await runElevatedJob({ action: 'clean-windows-update-cache' })
        const freed = res.bytesReclaimed ?? 0
        bytesReclaimed += freed
        if (res.success) {
          itemsProcessed++
          details.push({ path: 'SoftwareDistribution\\Download', status: 'cleaned', bytesFreed: freed, message: res.message })
        } else {
          itemsFailed++
          details.push({ path: 'SoftwareDistribution\\Download', status: 'failed', bytesFreed: 0, message: res.message })
        }
      }
      continue
    }

    if (def.specialAction === 'delivery-optimization') {
      const paths = def.resolvePaths()
      let approx = 0
      for (const p of paths) approx += (await safeMeasurePath(p, { exclusions })).sizeBytes
      if (dryRun) {
        bytesReclaimed += approx
        details.push({ path: 'DeliveryOptimization Cache', status: 'dry-run', bytesFreed: approx })
      } else {
        const res = await runElevatedJob({ action: 'clean-delivery-optimization' })
        const freed = res.bytesReclaimed ?? 0
        bytesReclaimed += freed
        if (res.success) {
          itemsProcessed++
          details.push({ path: 'DeliveryOptimization Cache', status: 'cleaned', bytesFreed: freed, message: res.message })
        } else {
          itemsFailed++
          details.push({ path: 'DeliveryOptimization Cache', status: 'failed', bytesFreed: 0, message: res.message })
        }
      }
      continue
    }

    const paths = def.resolvePaths()
    for (let pIdx = 0; pIdx < paths.length; pIdx++) {
      if (signal?.aborted) break
      const p = paths[pIdx]
      const subPct = Math.min(99, Math.max(2, basePct + Math.round(((pIdx + 0.5) / Math.max(1, paths.length)) * spanPct)))

      if (def.fileNamePrefix) {
        try {
          const entries = await fsp.readdir(toLongPath(p), { withFileTypes: true })
          for (const entry of entries) {
            if (signal?.aborted) break
            if (!entry.isFile() || !entry.name.toLowerCase().startsWith(def.fileNamePrefix.toLowerCase())) continue
            const child = path.win32.join(p, entry.name)
            const r = await safeDeletePermanent(child, exclusions, { dryRun, signal })
            bytesReclaimed += r.bytesFreed
            if (r.status === 'cleaned' || r.status === 'dry-run') itemsProcessed++
            else if (r.status === 'skipped') itemsSkipped++
            else itemsFailed++
          }
          details.push({ path: p, status: dryRun ? 'dry-run' : 'cleaned', bytesFreed: 0, message: `Processed ${def.name}` })
        } catch (err) {
          itemsFailed++
          details.push({ path: p, status: 'failed', bytesFreed: 0, message: (err as Error).message })
        }
        continue
      }

      if (mode === 'quarantine' && def.risk !== 'safe') {
        const qRes = await quarantine.quarantinePath(p, def.name, `Junk & Cache cleanup (${def.category})`, exclusions, {
          dryRun
        })
        bytesReclaimed += qRes.bytesFreed
        if (qRes.status === 'quarantined' || qRes.status === 'dry-run') itemsProcessed++
        else if (qRes.status === 'skipped') itemsSkipped++
        else itemsFailed++
        details.push({ path: p, status: qRes.status, bytesFreed: qRes.bytesFreed, message: qRes.message })
      } else if (mode === 'recycle' && trashFn && !dryRun) {
        const m = await safeMeasurePath(p, { exclusions, signal })
        try {
          await trashFn(p)
          bytesReclaimed += m.sizeBytes
          itemsProcessed += Math.max(1, m.fileCount)
          details.push({ path: p, status: 'recycled', bytesFreed: m.sizeBytes })
        } catch (err) {
          itemsFailed++
          details.push({ path: p, status: 'failed', bytesFreed: 0, message: (err as Error).message })
        }
      } else {
        // Empty contents inside cache directory so the parent folder remains intact for the app
        try {
          const st = await fsp.lstat(toLongPath(p))
          if (st.isFile()) {
            const r = await safeDeletePermanent(p, exclusions, { dryRun, signal })
            bytesReclaimed += r.bytesFreed
            if (r.status === 'cleaned' || r.status === 'dry-run') itemsProcessed++
            else if (r.status === 'skipped') itemsSkipped++
            else itemsFailed++
            details.push({ path: p, status: r.status, bytesFreed: r.bytesFreed, message: r.message })
          } else {
            let liveSubBytes = 0
            let liveSubFiles = 0
            const res = await safeEmptyDirectoryContents(p, exclusions, {
              dryRun,
              signal,
              onProgress: (tick) => {
                liveSubBytes += tick.bytesFreedDelta
                liveSubFiles += tick.filesDelta
                onProgress?.({
                  channel: 'clean',
                  operation: opType,
                  phase: `${verb} ${def.name} (${i + 1}/${totalTargets})`,
                  currentPath: tick.currentPath,
                  bytesFound: bytesReclaimed + liveSubBytes,
                  filesScanned: itemsProcessed + liveSubFiles,
                  itemsTotal: totalTargets,
                  percent: subPct,
                  cancellable: true
                })
              }
            })
            bytesReclaimed += res.bytesFreed
            itemsProcessed += res.filesRemoved
            itemsSkipped += res.skippedCount
            itemsFailed += res.failedCount
            details.push({
              path: p,
              status: dryRun ? 'dry-run' : res.bytesFreed > 0 || res.failedCount === 0 ? 'cleaned' : 'failed',
              bytesFreed: res.bytesFreed,
              message:
                res.failedCount > 0
                  ? `${res.filesRemoved} removed, ${res.failedCount} locked/in-use skipped`
                  : undefined
            })
          }
        } catch (err) {
          itemsFailed++
          details.push({ path: p, status: 'failed', bytesFreed: 0, message: (err as Error).message })
        }
      }
    }

    onProgress?.({
      channel: 'clean',
      operation: opType,
      phase: `${verb} ${def.name} (${i + 1}/${totalTargets})`,
      currentPath: def.name,
      bytesFound: bytesReclaimed,
      filesScanned: itemsProcessed,
      itemsTotal: totalTargets,
      percent: Math.round(((i + 1) / totalTargets) * 100),
      cancellable: true
    })
  }

  const durationMs = Date.now() - start
  const opResult: CleanOperationResult = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    action: `Junk & Cache Cleanup (${selectedDefs.length} targets)`,
    mode,
    dryRun,
    bytesReclaimed,
    itemsProcessed,
    itemsSkipped,
    itemsFailed,
    durationMs,
    details
  }

  auditStore.append({
    action: opResult.action,
    mode,
    dryRun,
    bytesReclaimed,
    itemsProcessed,
    itemsFailed,
    durationMs,
    summary: dryRun
      ? `Simulated cleanup of ${selectedDefs.length} targets.`
      : `Reclaimed ${(bytesReclaimed / (1024 * 1024)).toFixed(1)} MB across ${selectedDefs.length} targets.`
  })

  return opResult
}
