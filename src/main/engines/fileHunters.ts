import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import crypto from 'node:crypto'
import { Worker } from 'node:worker_threads'
import type {
  BrokenShortcutEntry,
  DevArtifactEntry,
  DuplicateGroup,
  EmptyFolderEntry,
  LargeFileEntry,
  ProgressEvent
} from '../../shared/types'
import { normalizeWinPath, safeMeasurePath, toLongPath } from '../core/safetyGuard'
import { runPowerShell } from '../core/elevation'

let activeHashWorker: Worker | null = null

function resolveHashWorkerPath(): string {
  const relative = path.join(__dirname, 'workers', 'hashWorker.js')
  if (fs.existsSync(relative)) return relative
  const parentRel = path.join(__dirname, '..', 'workers', 'hashWorker.js')
  if (fs.existsSync(parentRel)) return parentRel
  return path.resolve(process.cwd(), 'out', 'main', 'workers', 'hashWorker.js')
}

export function categorizeExtension(ext: string): LargeFileEntry['category'] {
  const e = ext.toLowerCase()
  if (['.mp4', '.mkv', '.mov', '.avi', '.wmv', '.webm', '.flv', '.m4v', '.mts'].includes(e)) return 'video'
  if (['.zip', '.7z', '.rar', '.tar', '.gz', '.bz2', '.xz', '.tgz', '.zst'].includes(e)) return 'archive'
  if (['.iso', '.img', '.vhdx', '.vhd', '.vmdk', '.vdi', '.wim', '.esd', '.dmg'].includes(e)) return 'disk-image'
  if (['.exe', '.msi', '.msix', '.appx', '.msu', '.msp', '.cab'].includes(e)) return 'installer'
  if (['.bak', '.old', '.dump', '.dmp', '.sql', '.tib', '.mrimg'].includes(e)) return 'backup'
  if (['.log', '.etl', '.evtx', '.trace'].includes(e)) return 'log'
  return 'other'
}

export async function findLargeFiles(
  rootPaths: string[],
  minSizeMb: number,
  exclusions: string[],
  onProgress?: (ev: ProgressEvent) => void,
  signal?: AbortSignal
): Promise<LargeFileEntry[]> {
  const minBytes = Math.max(1, minSizeMb) * 1024 * 1024
  const exclLower = exclusions.filter(Boolean).map((e) => normalizeWinPath(e).toLowerCase())
  const winDir = (process.env.WINDIR || 'C:\\Windows').toLowerCase()
  const results: LargeFileEntry[] = []
  const now = Date.now()
  let scanned = 0
  let lastEmit = 0

  const isExcluded = (lower: string): boolean => {
    if (lower === winDir || lower.startsWith(`${winDir}\\winsxs`) || lower.startsWith(`${winDir}\\system32`)) return true
    return exclLower.some((ex) => lower === ex || lower.startsWith(`${ex}\\`))
  }

  const walk = async (dirPath: string, depth: number): Promise<void> => {
    if (signal?.aborted || depth > 24) return
    if (isExcluded(dirPath.toLowerCase())) return

    let entries: fs.Dirent[]
    try {
      entries = await fsp.readdir(toLongPath(dirPath), { withFileTypes: true })
    } catch {
      return
    }

    const subdirs: string[] = []
    for (const entry of entries) {
      if (signal?.aborted || entry.isSymbolicLink()) continue
      const full = path.win32.join(dirPath, entry.name)
      if (isExcluded(full.toLowerCase())) continue

      if (entry.isDirectory()) {
        subdirs.push(full)
      } else if (entry.isFile()) {
        scanned++
        if (Date.now() - lastEmit > 140) {
          lastEmit = Date.now()
          onProgress?.({
            channel: 'hunters',
            operation: 'scan',
            phase: 'Scanning for large files...',
            currentPath: dirPath,
            filesScanned: scanned,
            cancellable: true
          })
        }
        try {
          const st = await fsp.lstat(toLongPath(full))
          if (!st.isSymbolicLink() && st.size >= minBytes) {
            const ext = path.win32.extname(entry.name).toLowerCase()
            results.push({
              path: full,
              name: entry.name,
              extension: ext || '(none)',
              category: categorizeExtension(ext),
              sizeBytes: st.size,
              modifiedAt: st.mtimeMs,
              daysOld: Math.max(0, Math.floor((now - st.mtimeMs) / (24 * 60 * 60 * 1000)))
            })
          }
        } catch {
          // ignore
        }
      }
    }

    for (let i = 0; i < subdirs.length; i += 6) {
      if (signal?.aborted) return
      await Promise.all(subdirs.slice(i, i + 6).map((d) => walk(d, depth + 1)))
    }
  }

  for (const root of rootPaths) {
    if (fs.existsSync(root)) await walk(normalizeWinPath(root), 0)
  }

  return results.sort((a, b) => b.sizeBytes - a.sizeBytes).slice(0, 500)
}

export function cancelDuplicateScan(): void {
  if (activeHashWorker) {
    activeHashWorker.terminate().catch(() => {})
    activeHashWorker = null
  }
}

export function findDuplicateFiles(
  rootPaths: string[],
  minSizeBytes: number,
  exclusions: string[],
  onProgress?: (ev: ProgressEvent) => void
): Promise<DuplicateGroup[]> {
  cancelDuplicateScan()

  return new Promise((resolve, reject) => {
    const worker = new Worker(resolveHashWorkerPath(), {
      workerData: { rootPaths, minSizeBytes, exclusions }
    })
    activeHashWorker = worker

    worker.on('message', (msg: { type: string; payload: unknown }) => {
      if (msg.type === 'progress') onProgress?.(msg.payload as ProgressEvent)
      else if (msg.type === 'done') {
        activeHashWorker = null
        resolve(msg.payload as DuplicateGroup[])
      } else if (msg.type === 'error') {
        activeHashWorker = null
        reject(new Error(String(msg.payload)))
      }
    })

    worker.on('error', (err) => {
      activeHashWorker = null
      reject(err)
    })

    worker.on('exit', (code) => {
      if (activeHashWorker === worker) {
        activeHashWorker = null
        if (code !== 0) reject(new Error('Duplicate scan was cancelled.'))
      }
    })
  })
}

// Pure in-process duplicate finder for Vitest unit tests (identical 3-stage algorithm without needing compiled worker JS)
export async function findDuplicateFilesDirect(
  rootPaths: string[],
  minSizeBytes = 1,
  exclusions: string[] = []
): Promise<DuplicateGroup[]> {
  const exclLower = exclusions.filter(Boolean).map((e) => normalizeWinPath(e).toLowerCase())
  const sizeGroups = new Map<number, Array<{ path: string; name: string; sizeBytes: number; modifiedAt: number }>>()

  const walk = async (dir: string): Promise<void> => {
    const lower = dir.toLowerCase()
    if (exclLower.some((ex) => lower === ex || lower.startsWith(`${ex}\\`))) return
    let entries: fs.Dirent[]
    try {
      entries = await fsp.readdir(toLongPath(dir), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const full = path.win32.join(dir, entry.name)
      if (entry.isDirectory()) await walk(full)
      else if (entry.isFile()) {
        const st = await fsp.lstat(toLongPath(full))
        if (!st.isSymbolicLink() && st.size >= minSizeBytes) {
          const arr = sizeGroups.get(st.size) || []
          arr.push({ path: full, name: entry.name, sizeBytes: st.size, modifiedAt: st.mtimeMs })
          sizeGroups.set(st.size, arr)
        }
      }
    }
  }

  for (const r of rootPaths) await walk(normalizeWinPath(r))

  const partialGroups = new Map<string, Array<{ path: string; name: string; sizeBytes: number; modifiedAt: number }>>()
  for (const group of sizeGroups.values()) {
    if (group.length < 2) continue
    for (const file of group) {
      const fh = await fsp.open(toLongPath(file.path), 'r')
      try {
        const h = crypto.createHash('sha256')
        const head = Buffer.alloc(Math.min(4096, file.sizeBytes))
        const r1 = await fh.read(head, 0, head.length, 0)
        h.update(head.subarray(0, r1.bytesRead))
        if (file.sizeBytes > 4096) {
          const tailLen = Math.min(4096, file.sizeBytes - 4096)
          const tail = Buffer.alloc(tailLen)
          const r2 = await fh.read(tail, 0, tailLen, file.sizeBytes - tailLen)
          h.update(tail.subarray(0, r2.bytesRead))
        }
        h.update(String(file.sizeBytes))
        const key = h.digest('hex')
        const arr = partialGroups.get(key) || []
        arr.push(file)
        partialGroups.set(key, arr)
      } finally {
        await fh.close()
      }
    }
  }

  const fullGroups = new Map<string, Array<{ path: string; name: string; sizeBytes: number; modifiedAt: number }>>()
  for (const group of partialGroups.values()) {
    if (group.length < 2) continue
    for (const file of group) {
      const data = await fsp.readFile(toLongPath(file.path))
      const digest = crypto.createHash('sha256').update(data).digest('hex')
      const arr = fullGroups.get(digest) || []
      arr.push(file)
      fullGroups.set(digest, arr)
    }
  }

  const out: DuplicateGroup[] = []
  for (const [hash, files] of fullGroups.entries()) {
    if (files.length < 2) continue
    files.sort((a, b) => a.modifiedAt - b.modifiedAt)
    out.push({
      hash,
      sizeBytes: files[0].sizeBytes,
      wastedBytes: files[0].sizeBytes * (files.length - 1),
      files
    })
  }
  return out.sort((a, b) => b.wastedBytes - a.wastedBytes)
}

export async function findStaleDevArtifactsAndInstallers(
  rootPaths: string[],
  minStaleDays: number,
  exclusions: string[],
  onProgress?: (ev: ProgressEvent) => void,
  signal?: AbortSignal
): Promise<DevArtifactEntry[]> {
  const results: DevArtifactEntry[] = []
  const now = Date.now()
  const exclLower = exclusions.filter(Boolean).map((e) => normalizeWinPath(e).toLowerCase())

  const isExcluded = (lower: string): boolean => exclLower.some((ex) => lower === ex || lower.startsWith(`${ex}\\`))

  const ARTIFACT_DIR_MAP: Record<string, DevArtifactEntry['kind']> = {
    node_modules: 'node_modules',
    '.next': 'nextjs',
    __pycache__: 'python-cache',
    '.venv': 'python-venv',
    venv: 'python-venv'
  }

  const walk = async (dirPath: string, depth: number): Promise<void> => {
    if (signal?.aborted || depth > 7) return
    if (isExcluded(dirPath.toLowerCase())) return

    let entries: fs.Dirent[]
    try {
      entries = await fsp.readdir(toLongPath(dirPath), { withFileTypes: true })
    } catch {
      return
    }

    const namesLower = new Set(entries.map((e) => e.name.toLowerCase()))
    const isRustProj = namesLower.has('cargo.toml')
    const isDotnetProj = entries.some((e) => /\.(csproj|fsproj|vbproj)$/i.test(e.name))

    for (const entry of entries) {
      if (signal?.aborted || entry.isSymbolicLink()) continue
      const full = path.win32.join(dirPath, entry.name)
      const lowerName = entry.name.toLowerCase()
      if (isExcluded(full.toLowerCase())) continue

      if (entry.isDirectory()) {
        let kind: DevArtifactEntry['kind'] | null = ARTIFACT_DIR_MAP[lowerName] ?? null
        if (!kind && lowerName === 'target' && isRustProj) kind = 'rust-target'
        if (!kind && (lowerName === 'obj' || lowerName === 'bin') && isDotnetProj) kind = 'dotnet-obj-bin'

        if (kind) {
          onProgress?.({
            channel: 'hunters',
            operation: 'scan',
            phase: `Measuring ${entry.name}...`,
            currentPath: full,
            cancellable: true
          })
          const m = await safeMeasurePath(full, { exclusions, signal, maxDepth: 16 })
          const daysOld = Math.max(0, Math.floor((now - (m.latestMtimeMs || now)) / (24 * 60 * 60 * 1000)))
          if (daysOld >= minStaleDays && m.sizeBytes >= 1024 * 1024) {
            results.push({
              id: crypto.createHash('sha1').update(full.toLowerCase()).digest('hex').slice(0, 14),
              kind,
              path: full,
              projectName: path.win32.basename(dirPath),
              sizeBytes: m.sizeBytes,
              fileCount: m.fileCount,
              modifiedAt: m.latestMtimeMs || now,
              daysOld
            })
          }
          // Do not recurse into matched artifact directory
          continue
        }

        // Skip hidden system/git dirs
        if (lowerName === '.git' || lowerName === 'appdata') continue
        await walk(full, depth + 1)
      } else if (entry.isFile()) {
        // Detect old installer binaries inside Downloads / Desktop / chosen roots
        if (/\.(exe|msi|msix|iso)$/i.test(lowerName) && depth <= 2) {
          try {
            const st = await fsp.lstat(toLongPath(full))
            const daysOld = Math.max(0, Math.floor((now - st.mtimeMs) / (24 * 60 * 60 * 1000)))
            if (daysOld >= minStaleDays && st.size >= 5 * 1024 * 1024) {
              results.push({
                id: crypto.createHash('sha1').update(full.toLowerCase()).digest('hex').slice(0, 14),
                kind: 'old-installer',
                path: full,
                projectName: entry.name,
                sizeBytes: st.size,
                fileCount: 1,
                modifiedAt: st.mtimeMs,
                daysOld
              })
            }
          } catch {}
        }
      }
    }
  }

  for (const r of rootPaths) {
    if (fs.existsSync(r)) await walk(normalizeWinPath(r), 0)
  }

  return results.sort((a, b) => b.sizeBytes - a.sizeBytes)
}

export async function findEmptyFolders(
  rootPaths: string[],
  exclusions: string[],
  signal?: AbortSignal,
  onProgress?: (ev: ProgressEvent) => void
): Promise<EmptyFolderEntry[]> {
  const emptyList: EmptyFolderEntry[] = []
  const exclLower = exclusions.filter(Boolean).map((e) => normalizeWinPath(e).toLowerCase())
  let dirsChecked = 0
  let lastEmit = 0

  const isEmptyRecursive = async (dirPath: string, depth: number, isRoot: boolean): Promise<boolean> => {
    if (signal?.aborted || depth > 18) return false
    const lower = dirPath.toLowerCase()
    if (exclLower.some((ex) => lower === ex || lower.startsWith(`${ex}\\`))) return false
    dirsChecked++
    if (Date.now() - lastEmit > 140) {
      lastEmit = Date.now()
      onProgress?.({
        channel: 'hunters',
        operation: 'scan',
        phase: 'Scanning for empty folder trees...',
        currentPath: dirPath,
        filesScanned: dirsChecked,
        cancellable: true
      })
    }

    let entries: fs.Dirent[]
    try {
      entries = await fsp.readdir(toLongPath(dirPath), { withFileTypes: true })
    } catch {
      return false
    }

    if (entries.length === 0) {
      if (!isRoot) {
        try {
          const st = await fsp.lstat(toLongPath(dirPath))
          emptyList.push({ path: dirPath, modifiedAt: st.mtimeMs })
        } catch {}
      }
      return true
    }

    let allChildrenEmpty = true
    const childEmptySnapshots: string[] = []
    for (const entry of entries) {
      if (entry.isSymbolicLink() || entry.isFile()) {
        allChildrenEmpty = false
        continue
      }
      if (entry.isDirectory()) {
        if (entry.name.toLowerCase() === '.git' || entry.name.toLowerCase() === 'node_modules') {
          allChildrenEmpty = false
          continue
        }
        const childPath = path.win32.join(dirPath, entry.name)
        const childEmpty = await isEmptyRecursive(childPath, depth + 1, false)
        if (!childEmpty) allChildrenEmpty = false
        else childEmptySnapshots.push(childPath)
      }
    }

    if (allChildrenEmpty && !isRoot) {
      // Collapse child empty folders into this parent empty chain
      for (const cp of childEmptySnapshots) {
        const idx = emptyList.findIndex((e) => e.path === cp)
        if (idx !== -1) emptyList.splice(idx, 1)
      }
      try {
        const st = await fsp.lstat(toLongPath(dirPath))
        emptyList.push({ path: dirPath, modifiedAt: st.mtimeMs })
      } catch {}
      return true
    }
    return false
  }

  for (const r of rootPaths) {
    if (fs.existsSync(r)) await isEmptyRecursive(normalizeWinPath(r), 0, true)
  }

  return emptyList.slice(0, 500)
}

export async function findBrokenShortcuts(customRoots?: string[]): Promise<BrokenShortcutEntry[]> {
  const home = os.homedir()
  const roots =
    customRoots && customRoots.length > 0
      ? customRoots
      : [
          path.join(home, 'Desktop'),
          path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs')
        ]

  const rootsJson = JSON.stringify(roots.filter((r) => fs.existsSync(r)))
  const script = `
    $roots = '${rootsJson.replace(/'/g, "''")}' | ConvertFrom-Json
    $ws = New-Object -ComObject WScript.Shell
    $broken = @()
    foreach ($root in $roots) {
      Get-ChildItem -LiteralPath $root -Filter '*.lnk' -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
        try {
          $sc = $ws.CreateShortcut($_.FullName)
          $target = $sc.TargetPath
          if ($target -and $target -match '^[A-Za-z]:\\\\' -and -not (Test-Path -LiteralPath $target)) {
            $broken += [PSCustomObject]@{
              shortcutPath = $_.FullName
              targetPath   = $target
              name         = $_.BaseName
            }
          }
        } catch {}
      }
    }
    @($broken) | ConvertTo-Json -Compress
  `
  const res = await runPowerShell(script, 25000)
  try {
    const trimmed = res.stdout.trim()
    if (!trimmed) return []
    const parsed = JSON.parse(trimmed)
    return Array.isArray(parsed) ? parsed : [parsed]
  } catch {
    return []
  }
}
