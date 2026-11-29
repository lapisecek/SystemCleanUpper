import { parentPort, workerData } from 'node:worker_threads'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import crypto from 'node:crypto'
import type { DuplicateFileEntry, DuplicateGroup } from '../../shared/types'

interface HashWorkerData {
  rootPaths: string[]
  minSizeBytes: number
  exclusions: string[]
}

function normalizeWin(p: string): string {
  const cleaned = p.replace(/^\\\\\?\\/, '').trim()
  const resolved = path.win32.resolve(cleaned)
  return resolved.replace(/[\\/]+$/, (m, off) => (off <= 2 ? '\\' : ''))
}

function toLong(p: string): string {
  if (p.startsWith('\\\\?\\')) return p
  if (p.length >= 240 && /^[A-Za-z]:\\/.test(p)) return `\\\\?\\${p}`
  return p
}

async function computePartialHash(filePath: string, size: number): Promise<string> {
  const chunkSize = 4096
  const fh = await fsp.open(toLong(filePath), 'r')
  try {
    const hash = crypto.createHash('sha256')
    const head = Buffer.alloc(Math.min(chunkSize, size))
    const { bytesRead } = await fh.read(head, 0, head.length, 0)
    hash.update(head.subarray(0, bytesRead))

    if (size > chunkSize) {
      const tailLen = Math.min(chunkSize, size - chunkSize)
      const tail = Buffer.alloc(tailLen)
      const tailRes = await fh.read(tail, 0, tailLen, size - tailLen)
      hash.update(tail.subarray(0, tailRes.bytesRead))
    }
    hash.update(String(size))
    return hash.digest('hex')
  } finally {
    await fh.close()
  }
}

function computeFullSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(toLong(filePath), { highWaterMark: 256 * 1024 })
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
    stream.on('error', reject)
  })
}

async function run(): Promise<void> {
  const { rootPaths, minSizeBytes, exclusions } = workerData as HashWorkerData
  const exclLower = exclusions.filter(Boolean).map((e) => normalizeWin(e).toLowerCase())

  // Never scan core OS directories for duplicates
  const winDir = (process.env.WINDIR || 'C:\\Windows').toLowerCase()
  exclLower.push(winDir, `${(process.env.SystemDrive || 'C:').toLowerCase()}\\$recycle.bin`)

  const isExcluded = (lower: string): boolean => {
    for (const ex of exclLower) {
      if (lower === ex || lower.startsWith(`${ex}\\`)) return true
    }
    return false
  }

  // Stage 1: Group files by exact byte size
  const sizeGroups = new Map<number, DuplicateFileEntry[]>()
  let scanned = 0
  let lastEmit = 0

  const emit = (phase: string, currentPath?: string, percent?: number): void => {
    const now = Date.now()
    if (now - lastEmit < 150 && percent !== 100) return
    lastEmit = now
    parentPort?.postMessage({
      type: 'progress',
      payload: {
        channel: 'hunters',
        operation: 'scan',
        phase,
        currentPath,
        filesScanned: scanned,
        percent,
        cancellable: true
      }
    })
  }

  const walk = async (dirPath: string): Promise<void> => {
    if (isExcluded(dirPath.toLowerCase())) return
    let entries: fs.Dirent[]
    try {
      entries = await fsp.readdir(toLong(dirPath), { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isSymbolicLink()) continue
      const full = path.win32.join(dirPath, entry.name)
      if (isExcluded(full.toLowerCase())) continue
      if (entry.isDirectory()) {
        await walk(full)
      } else if (entry.isFile()) {
        try {
          const st = await fsp.lstat(toLong(full))
          if (st.isSymbolicLink()) continue
          scanned++
          if (scanned % 250 === 0) emit('Stage 1/3: Indexing file sizes...', dirPath, 20)
          if (st.size >= minSizeBytes) {
            const arr = sizeGroups.get(st.size) || []
            arr.push({ path: full, name: entry.name, sizeBytes: st.size, modifiedAt: st.mtimeMs })
            sizeGroups.set(st.size, arr)
          }
        } catch {
          // skip unreadable
        }
      }
    }
  }

  for (const root of rootPaths) {
    await walk(normalizeWin(root))
  }

  // Stage 2: Partial 4KB head+tail hash for size collisions
  const sizeCandidates = Array.from(sizeGroups.values()).filter((g) => g.length >= 2)
  const partialGroups = new Map<string, DuplicateFileEntry[]>()

  for (let i = 0; i < sizeCandidates.length; i++) {
    const group = sizeCandidates[i]
    if (i % 20 === 0) {
      emit('Stage 2/3: Fast partial hashing...', group[0].path, 35 + Math.round((i / Math.max(1, sizeCandidates.length)) * 30))
    }
    for (const file of group) {
      try {
        const ph = await computePartialHash(file.path, file.sizeBytes)
        const arr = partialGroups.get(ph) || []
        arr.push(file)
        partialGroups.set(ph, arr)
      } catch {
        // skip locked
      }
    }
  }

  // Stage 3: Full SHA-256 verification
  const partialCandidates = Array.from(partialGroups.values()).filter((g) => g.length >= 2)
  const fullGroups = new Map<string, DuplicateFileEntry[]>()

  for (let i = 0; i < partialCandidates.length; i++) {
    const group = partialCandidates[i]
    emit('Stage 3/3: Full SHA-256 verification...', group[0].path, 65 + Math.round((i / Math.max(1, partialCandidates.length)) * 34))
    for (const file of group) {
      try {
        const fh = await computeFullSha256(file.path)
        const arr = fullGroups.get(fh) || []
        arr.push(file)
        fullGroups.set(fh, arr)
      } catch {
        // skip locked
      }
    }
  }

  const duplicates: DuplicateGroup[] = []
  for (const [hash, files] of fullGroups.entries()) {
    if (files.length < 2) continue
    files.sort((a, b) => a.modifiedAt - b.modifiedAt)
    const sizeBytes = files[0].sizeBytes
    duplicates.push({
      hash,
      sizeBytes,
      wastedBytes: sizeBytes * (files.length - 1),
      files
    })
  }

  duplicates.sort((a, b) => b.wastedBytes - a.wastedBytes)
  parentPort?.postMessage({ type: 'done', payload: duplicates.slice(0, 500) })
}

run().catch((err) => {
  parentPort?.postMessage({ type: 'error', payload: (err as Error).message })
})
