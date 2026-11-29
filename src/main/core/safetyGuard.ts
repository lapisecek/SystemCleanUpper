import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'

export interface PathValidationResult {
  allowed: boolean
  reason?: string
  normalizedPath: string
}

export function normalizeWinPath(inputPath: string): string {
  const cleaned = inputPath.replace(/^\\\\\?\\/, '').trim()
  const resolved = path.win32.resolve(cleaned)
  return resolved.replace(/[\\/]+$/, (match, offset) => (offset <= 2 ? '\\' : ''))
}

export function toLongPath(inputPath: string): string {
  const resolved = normalizeWinPath(inputPath)
  if (resolved.startsWith('\\\\?\\')) return resolved
  if (resolved.length >= 240 && /^[A-Za-z]:\\/.test(resolved)) {
    return `\\\\?\\${resolved}`
  }
  return resolved
}

function getExactProtectedRoots(): Set<string> {
  const winDir = (process.env.WINDIR || 'C:\\Windows').toLowerCase()
  const sysDrive = (process.env.SystemDrive || 'C:').toLowerCase()
  const userProfile = os.homedir().toLowerCase()
  const localAppData = (process.env.LOCALAPPDATA || path.win32.join(userProfile, 'AppData', 'Local')).toLowerCase()
  const appData = (process.env.APPDATA || path.win32.join(userProfile, 'AppData', 'Roaming')).toLowerCase()
  const programData = (process.env.ProgramData || `${sysDrive}\\ProgramData`).toLowerCase()
  const programFiles = (process.env.ProgramFiles || `${sysDrive}\\Program Files`).toLowerCase()
  const programFilesX86 = (process.env['ProgramFiles(x86)'] || `${sysDrive}\\Program Files (x86)`).toLowerCase()

  return new Set(
    [
      `${sysDrive}\\`,
      winDir,
      `${winDir}\\system32`,
      `${winDir}\\syswow64`,
      `${winDir}\\winsxs`,
      `${winDir}\\installer`,
      `${winDir}\\fonts`,
      `${winDir}\\boot`,
      `${winDir}\\inf`,
      `${winDir}\\drivers`,
      `${winDir}\\assembly`,
      `${winDir}\\microsoft.net`,
      `${winDir}\\security`,
      `${winDir}\\servicing`,
      `${winDir}\\systemapps`,
      `${winDir}\\immersivecontrolpanel`,
      `${sysDrive}\\users`,
      `${sysDrive}\\boot`,
      `${sysDrive}\\efi`,
      `${sysDrive}\\recovery`,
      `${sysDrive}\\system volume information`,
      programFiles,
      programFilesX86,
      `${programFiles}\\windowsapps`,
      `${programFiles}\\common files`,
      `${programFilesX86}\\common files`,
      programData,
      `${programData}\\microsoft`,
      userProfile,
      `${userProfile}\\appdata`,
      localAppData,
      appData,
      `${userProfile}\\appdata\\locallow`,
      `${localAppData}\\microsoft`,
      `${localAppData}\\packages`,
      `${appData}\\microsoft`,
      `${userProfile}\\desktop`,
      `${userProfile}\\documents`,
      `${userProfile}\\downloads`,
      `${userProfile}\\pictures`,
      `${userProfile}\\videos`,
      `${userProfile}\\music`,
      `${userProfile}\\.ssh`,
      `${userProfile}\\.gnupg`
    ].map((p) => normalizeWinPath(p).toLowerCase())
  )
}

function getProtectedSubtreePrefixes(): string[] {
  const winDir = (process.env.WINDIR || 'C:\\Windows').toLowerCase()
  const sysDrive = (process.env.SystemDrive || 'C:').toLowerCase()
  const userProfile = os.homedir().toLowerCase()

  return [
    `${winDir}\\system32\\config`,
    `${winDir}\\system32\\drivers`,
    `${winDir}\\system32\\driverstore`,
    `${winDir}\\system32\\catroot`,
    `${winDir}\\system32\\catroot2`,
    `${winDir}\\winsxs`,
    `${winDir}\\servicing`,
    `${winDir}\\boot`,
    `${winDir}\\fonts`,
    `${winDir}\\systemapps`,
    `${sysDrive}\\boot`,
    `${sysDrive}\\efi`,
    `${sysDrive}\\recovery`,
    `${sysDrive}\\system volume information`,
    `${userProfile}\\.ssh`,
    `${userProfile}\\.gnupg`
  ].map((p) => normalizeWinPath(p).toLowerCase())
}

const PROTECTED_FILENAMES = new Set([
  'ntuser.dat',
  'ntuser.dat.log1',
  'ntuser.dat.log2',
  'usrclass.dat',
  'bootmgr',
  'bootnxt',
  'bcd',
  'pagefile.sys',
  'hiberfil.sys',
  'swapfile.sys',
  'desktop.ini',
  'ntoskrnl.exe',
  'hal.dll',
  'explorer.exe',
  'cmd.exe',
  'powershell.exe'
])

export function validateDeletionPath(
  rawPath: string,
  exclusions: string[] = [],
  options: { allowWindowsInstallerFiles?: boolean; allowUpgradeArtifacts?: boolean } = {}
): PathValidationResult {
  if (!rawPath || typeof rawPath !== 'string' || !rawPath.trim()) {
    return { allowed: false, reason: 'Empty path is not permitted.', normalizedPath: '' }
  }

  // Reject UNC network paths and relative traversal attempts
  if (rawPath.startsWith('\\\\') && !rawPath.startsWith('\\\\?\\')) {
    return { allowed: false, reason: 'UNC network paths are blocked for safety.', normalizedPath: rawPath }
  }

  if (/(^|[\\/])\.\.([\\/]|$)/.test(rawPath)) {
    return { allowed: false, reason: 'Path traversal segments (..) are blocked.', normalizedPath: rawPath }
  }

  const normalized = normalizeWinPath(rawPath)
  const lower = normalized.toLowerCase()

  // Must be absolute Windows drive path
  if (!/^[a-z]:\\/.test(lower)) {
    return { allowed: false, reason: 'Path must be an absolute local drive path.', normalizedPath: normalized }
  }

  // Never allow drive root (e.g. C:\ or D:\)
  if (/^[a-z]:\\$/.test(lower)) {
    return { allowed: false, reason: 'Drive root directories cannot be deleted.', normalizedPath: normalized }
  }

  // Check exact protected roots
  const exactRoots = getExactProtectedRoots()
  if (exactRoots.has(lower)) {
    return { allowed: false, reason: 'Critical OS or user root directory is protected.', normalizedPath: normalized }
  }

  // Check critical filenames
  const baseName = path.win32.basename(lower)
  if (PROTECTED_FILENAMES.has(baseName)) {
    return { allowed: false, reason: `Protected critical system file: ${baseName}`, normalizedPath: normalized }
  }

  // Check protected subtrees
  const winDir = (process.env.WINDIR || 'C:\\Windows').toLowerCase()
  const installerPrefix = `${winDir}\\installer\\`
  if (lower.startsWith(installerPrefix)) {
    if (!options.allowWindowsInstallerFiles || !/\.(msi|msp)$/i.test(lower)) {
      return {
        allowed: false,
        reason: 'Direct deletion inside C:\\Windows\\Installer requires explicit verified orphan mode.',
        normalizedPath: normalized
      }
    }
  }

  for (const prefix of getProtectedSubtreePrefixes()) {
    if (lower === prefix || lower.startsWith(`${prefix}\\`)) {
      return {
        allowed: false,
        reason: `Protected OS subtree (${prefix}) cannot be modified directly.`,
        normalizedPath: normalized
      }
    }
  }

  // Check system32 / syswow64 direct files (except LogFiles & spool)
  const sys32Prefix = `${winDir}\\system32\\`
  const syswowPrefix = `${winDir}\\syswow64\\`
  if (lower.startsWith(sys32Prefix) || lower.startsWith(syswowPrefix)) {
    const allowedSys32Sub = `${winDir}\\system32\\logfiles\\`
    if (!lower.startsWith(allowedSys32Sub)) {
      return {
        allowed: false,
        reason: 'System32/SysWOW64 binaries are strictly protected.',
        normalizedPath: normalized
      }
    }
  }

  // Check user exclusion list
  for (const rawExcl of exclusions) {
    if (!rawExcl || !rawExcl.trim()) continue
    const excl = normalizeWinPath(rawExcl).toLowerCase()
    if (lower === excl || lower.startsWith(`${excl}\\`)) {
      return {
        allowed: false,
        reason: `Protected by user exclusion rule: ${rawExcl}`,
        normalizedPath: normalized
      }
    }
  }

  return { allowed: true, normalizedPath: normalized }
}

export async function isReparsePointOrSymlink(targetPath: string): Promise<boolean> {
  try {
    const stat = await fsp.lstat(toLongPath(targetPath))
    return stat.isSymbolicLink()
  } catch {
    return false
  }
}

export interface MeasureResult {
  sizeBytes: number
  fileCount: number
  dirCount: number
  lockedCount: number
  latestMtimeMs: number
}

export async function safeMeasurePath(
  targetPath: string,
  options: { maxDepth?: number; signal?: AbortSignal; exclusions?: string[] } = {}
): Promise<MeasureResult> {
  const maxDepth = options.maxDepth ?? 32
  const exclLower = (options.exclusions ?? [])
    .filter(Boolean)
    .map((e) => normalizeWinPath(e).toLowerCase())

  const result: MeasureResult = {
    sizeBytes: 0,
    fileCount: 0,
    dirCount: 0,
    lockedCount: 0,
    latestMtimeMs: 0
  }

  const walk = async (current: string, depth: number): Promise<void> => {
    if (options.signal?.aborted || depth > maxDepth) return
    const lower = current.toLowerCase()
    for (const ex of exclLower) {
      if (lower === ex || lower.startsWith(`${ex}\\`)) return
    }

    let stat: fs.Stats
    try {
      stat = await fsp.lstat(toLongPath(current))
    } catch {
      result.lockedCount++
      return
    }

    // NEVER follow NTFS junctions or symlinks
    if (stat.isSymbolicLink()) return

    if (stat.mtimeMs > result.latestMtimeMs) {
      result.latestMtimeMs = stat.mtimeMs
    }

    if (stat.isFile()) {
      result.sizeBytes += stat.size
      result.fileCount++
      return
    }

    if (!stat.isDirectory()) return
    result.dirCount++

    let entries: fs.Dirent[]
    try {
      entries = await fsp.readdir(toLongPath(current), { withFileTypes: true })
    } catch {
      result.lockedCount++
      return
    }

    // Process subdirectories in small concurrent batches to avoid EMFILE
    const subdirs: string[] = []
    for (const entry of entries) {
      if (options.signal?.aborted) return
      if (entry.isSymbolicLink()) continue
      const childPath = path.win32.join(current, entry.name)
      if (entry.isFile()) {
        try {
          const fstat = await fsp.lstat(toLongPath(childPath))
          if (!fstat.isSymbolicLink()) {
            result.sizeBytes += fstat.size
            result.fileCount++
            if (fstat.mtimeMs > result.latestMtimeMs) result.latestMtimeMs = fstat.mtimeMs
          }
        } catch {
          result.lockedCount++
        }
      } else if (entry.isDirectory()) {
        subdirs.push(childPath)
      }
    }

    const batchSize = 8
    for (let i = 0; i < subdirs.length; i += batchSize) {
      if (options.signal?.aborted) return
      await Promise.all(subdirs.slice(i, i + batchSize).map((d) => walk(d, depth + 1)))
    }
  }

  await walk(normalizeWinPath(targetPath), 0)
  return result
}

export interface DeleteProgressTick {
  currentPath: string
  bytesFreedDelta: number
  filesDelta: number
}

export async function safeDeletePermanent(
  targetPath: string,
  exclusions: string[] = [],
  options: {
    allowWindowsInstallerFiles?: boolean
    dryRun?: boolean
    signal?: AbortSignal
    onProgress?: (tick: DeleteProgressTick) => void
  } = {}
): Promise<{ status: 'cleaned' | 'skipped' | 'failed' | 'dry-run'; bytesFreed: number; filesRemoved: number; message?: string }> {
  const check = validateDeletionPath(targetPath, exclusions, options)
  if (!check.allowed) {
    return { status: 'skipped', bytesFreed: 0, filesRemoved: 0, message: check.reason }
  }

  const longPath = toLongPath(check.normalizedPath)
  let stat: fs.Stats
  try {
    stat = await fsp.lstat(longPath)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') return { status: 'skipped', bytesFreed: 0, filesRemoved: 0, message: 'Path no longer exists.' }
    return { status: 'failed', bytesFreed: 0, filesRemoved: 0, message: (err as Error).message }
  }

  if (stat.isSymbolicLink()) {
    return { status: 'skipped', bytesFreed: 0, filesRemoved: 0, message: 'Skipped NTFS symlink/junction for safety.' }
  }

  if (options.dryRun) {
    const measured = stat.isDirectory()
      ? await safeMeasurePath(check.normalizedPath, { exclusions, signal: options.signal })
      : { sizeBytes: stat.size, fileCount: 1, dirCount: 0, lockedCount: 0, latestMtimeMs: stat.mtimeMs }
    options.onProgress?.({
      currentPath: check.normalizedPath,
      bytesFreedDelta: measured.sizeBytes,
      filesDelta: Math.max(1, measured.fileCount)
    })
    return {
      status: 'dry-run',
      bytesFreed: measured.sizeBytes,
      filesRemoved: Math.max(1, measured.fileCount),
      message: 'Dry run simulation (no changes made).'
    }
  }

  if (stat.isFile()) {
    try {
      await fsp.unlink(longPath)
      options.onProgress?.({ currentPath: check.normalizedPath, bytesFreedDelta: stat.size, filesDelta: 1 })
      return { status: 'cleaned', bytesFreed: stat.size, filesRemoved: 1 }
    } catch (err) {
      try {
        await fsp.chmod(longPath, 0o666)
        await fsp.unlink(longPath)
        options.onProgress?.({ currentPath: check.normalizedPath, bytesFreedDelta: stat.size, filesDelta: 1 })
        return { status: 'cleaned', bytesFreed: stat.size, filesRemoved: 1 }
      } catch {
        return { status: 'failed', bytesFreed: 0, filesRemoved: 0, message: (err as Error).message }
      }
    }
  }

  // Recursive best-effort directory delete with throttled live progress streaming
  let freed = 0
  let filesRemoved = 0
  let failedAny = false
  let pendingBytes = 0
  let pendingFiles = 0
  let lastEmitAt = 0

  const flushProgress = (curPath: string, force = false): void => {
    if (!options.onProgress) return
    const now = Date.now()
    if (!force && now - lastEmitAt < 90) return
    if (pendingBytes > 0 || pendingFiles > 0 || force) {
      options.onProgress({
        currentPath: curPath,
        bytesFreedDelta: pendingBytes,
        filesDelta: pendingFiles
      })
      pendingBytes = 0
      pendingFiles = 0
      lastEmitAt = now
    }
  }

  const removeRecursive = async (dirPath: string): Promise<boolean> => {
    if (options.signal?.aborted) return false
    const subCheck = validateDeletionPath(dirPath, exclusions, options)
    if (!subCheck.allowed) return false

    let entries: fs.Dirent[]
    try {
      entries = await fsp.readdir(toLongPath(dirPath), { withFileTypes: true })
    } catch {
      failedAny = true
      return false
    }

    let allRemoved = true
    for (const entry of entries) {
      if (options.signal?.aborted) {
        allRemoved = false
        break
      }
      if (entry.isSymbolicLink()) {
        allRemoved = false
        continue
      }
      const child = path.win32.join(dirPath, entry.name)
      const childCheck = validateDeletionPath(child, exclusions, options)
      if (!childCheck.allowed) {
        allRemoved = false
        continue
      }
      const childLong = toLongPath(child)
      if (entry.isDirectory()) {
        const subOk = await removeRecursive(child)
        if (!subOk) allRemoved = false
      } else {
        try {
          const fstat = await fsp.lstat(childLong)
          if (fstat.isSymbolicLink()) {
            allRemoved = false
            continue
          }
          const sz = fstat.size
          try {
            await fsp.unlink(childLong)
          } catch {
            await fsp.chmod(childLong, 0o666)
            await fsp.unlink(childLong)
          }
          freed += sz
          filesRemoved++
          pendingBytes += sz
          pendingFiles++
          flushProgress(child)
        } catch {
          failedAny = true
          allRemoved = false
        }
      }
    }

    if (allRemoved && !options.signal?.aborted) {
      try {
        await fsp.rmdir(toLongPath(dirPath))
        return true
      } catch {
        failedAny = true
        return false
      }
    }
    return false
  }

  await removeRecursive(check.normalizedPath)
  flushProgress(check.normalizedPath, true)
  if (freed === 0 && filesRemoved === 0 && failedAny) {
    return { status: 'failed', bytesFreed: 0, filesRemoved: 0, message: 'In use or requires Administrator permissions.' }
  }
  return {
    status: 'cleaned',
    bytesFreed: freed,
    filesRemoved,
    message: failedAny ? 'Cleaned accessible items; some locked files were skipped.' : undefined
  }
}

export async function safeEmptyDirectoryContents(
  dirPath: string,
  exclusions: string[] = [],
  options: {
    dryRun?: boolean
    olderThanMs?: number
    fileExtensions?: string[]
    signal?: AbortSignal
    onProgress?: (tick: DeleteProgressTick) => void
  } = {}
): Promise<{ bytesFreed: number; filesRemoved: number; skippedCount: number; failedCount: number }> {
  const normalized = normalizeWinPath(dirPath)
  let bytesFreed = 0
  let filesRemoved = 0
  let skippedCount = 0
  let failedCount = 0

  if (await isReparsePointOrSymlink(normalized)) {
    return { bytesFreed: 0, filesRemoved: 0, skippedCount: 1, failedCount: 0 }
  }

  let entries: fs.Dirent[]
  try {
    entries = await fsp.readdir(toLongPath(normalized), { withFileTypes: true })
  } catch {
    return { bytesFreed: 0, filesRemoved: 0, skippedCount: 0, failedCount: 1 }
  }

  const now = Date.now()
  const extSet = options.fileExtensions ? new Set(options.fileExtensions.map((e) => e.toLowerCase())) : null

  for (const entry of entries) {
    if (options.signal?.aborted) break
    if (entry.isSymbolicLink()) {
      skippedCount++
      continue
    }
    const child = path.win32.join(normalized, entry.name)
    if (extSet && entry.isFile()) {
      const ext = path.win32.extname(entry.name).toLowerCase()
      if (!extSet.has(ext)) continue
    }
    if (options.olderThanMs) {
      try {
        const st = await fsp.lstat(toLongPath(child))
        if (now - st.mtimeMs < options.olderThanMs) {
          skippedCount++
          continue
        }
      } catch {
        skippedCount++
        continue
      }
    }

    const res = await safeDeletePermanent(child, exclusions, {
      dryRun: options.dryRun,
      signal: options.signal,
      onProgress: options.onProgress
    })
    if (res.status === 'cleaned' || res.status === 'dry-run') {
      bytesFreed += res.bytesFreed
      filesRemoved += Math.max(1, res.filesRemoved)
    } else if (res.status === 'skipped') {
      skippedCount++
    } else {
      failedCount++
    }
  }

  return { bytesFreed, filesRemoved, skippedCount, failedCount }
}
