import { parentPort, workerData } from 'node:worker_threads'
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import type { DiskMapNode, DiskScanResult, ExtensionStat } from '../../shared/types'

interface ScanWorkerData {
  rootPath: string
  exclusions: string[]
  maxDepth: number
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

async function run(): Promise<void> {
  const { rootPath, exclusions, maxDepth } = workerData as ScanWorkerData
  const start = Date.now()
  const normRoot = normalizeWin(rootPath)
  const exclLower = exclusions.filter(Boolean).map((e) => normalizeWin(e).toLowerCase())

  let totalFiles = 0
  let totalDirs = 0
  let totalBytes = 0
  let skippedCount = 0
  let lastProgressAt = 0

  const extMap = new Map<string, { sizeBytes: number; fileCount: number }>()
  const topFiles: DiskMapNode[] = []
  const MAX_TOP_FILES = 200
  let minTopFileSize = 0

  const recordTopFile = (node: DiskMapNode): void => {
    if (node.sizeBytes <= 0) return
    if (topFiles.length < MAX_TOP_FILES || node.sizeBytes > minTopFileSize) {
      topFiles.push(node)
      if (topFiles.length > MAX_TOP_FILES * 2) {
        topFiles.sort((a, b) => b.sizeBytes - a.sizeBytes)
        topFiles.length = MAX_TOP_FILES
        minTopFileSize = topFiles[topFiles.length - 1].sizeBytes
      }
    }
  }

  const isExcluded = (lowerPath: string): boolean => {
    for (const ex of exclLower) {
      if (lowerPath === ex || lowerPath.startsWith(`${ex}\\`)) return true
    }
    return false
  }

  const emitProgress = (currentPath: string): void => {
    const now = Date.now()
    if (now - lastProgressAt < 140) return
    lastProgressAt = now
    parentPort?.postMessage({
      type: 'progress',
      payload: {
        channel: 'disk',
        operation: 'scan',
        phase: 'Mapping filesystem hierarchy...',
        currentPath,
        bytesFound: totalBytes,
        filesScanned: totalFiles,
        cancellable: true
      }
    })
  }

  const walk = async (dirPath: string, depth: number): Promise<DiskMapNode> => {
    const name = path.win32.basename(dirPath) || dirPath
    const node: DiskMapNode = {
      name,
      path: dirPath,
      sizeBytes: 0,
      fileCount: 0,
      dirCount: 0,
      isDir: true,
      children: []
    }

    if (isExcluded(dirPath.toLowerCase())) {
      skippedCount++
      return node
    }

    totalDirs++
    emitProgress(dirPath)

    let entries: fs.Dirent[]
    try {
      entries = await fsp.readdir(toLong(dirPath), { withFileTypes: true })
    } catch {
      skippedCount++
      return node
    }

    const subdirs: string[] = []
    const childNodes: DiskMapNode[] = []

    for (const entry of entries) {
      if (entry.isSymbolicLink()) {
        skippedCount++
        continue
      }
      const childPath = path.win32.join(dirPath, entry.name)
      if (isExcluded(childPath.toLowerCase())) {
        skippedCount++
        continue
      }

      if (entry.isDirectory()) {
        subdirs.push(childPath)
      } else if (entry.isFile()) {
        try {
          const st = await fsp.lstat(toLong(childPath))
          if (st.isSymbolicLink()) {
            skippedCount++
            continue
          }
          const sz = st.size
          const ext = (path.win32.extname(entry.name) || '(none)').toLowerCase()
          totalFiles++
          totalBytes += sz
          node.sizeBytes += sz
          node.fileCount++

          const existing = extMap.get(ext)
          if (existing) {
            existing.sizeBytes += sz
            existing.fileCount++
          } else {
            extMap.set(ext, { sizeBytes: sz, fileCount: 1 })
          }

          const fNode: DiskMapNode = {
            name: entry.name,
            path: childPath,
            sizeBytes: sz,
            fileCount: 1,
            dirCount: 0,
            isDir: false,
            extension: ext,
            modifiedAt: st.mtimeMs
          }
          recordTopFile(fNode)
          if (depth < maxDepth) {
            childNodes.push(fNode)
          }
        } catch {
          skippedCount++
        }
      }
    }

    // Parallel bounded walk for subdirectories
    const concurrency = depth <= 2 ? 6 : 4
    for (let i = 0; i < subdirs.length; i += concurrency) {
      const batch = subdirs.slice(i, i + concurrency)
      const results = await Promise.all(
        batch.map(async (sub) => {
          try {
            const st = await fsp.lstat(toLong(sub))
            if (st.isSymbolicLink()) {
              skippedCount++
              return null
            }
            return await walk(sub, depth + 1)
          } catch {
            skippedCount++
            return null
          }
        })
      )
      for (const child of results) {
        if (!child) continue
        node.sizeBytes += child.sizeBytes
        node.fileCount += child.fileCount
        node.dirCount += child.dirCount + 1
        if (depth < maxDepth) {
          childNodes.push(child)
        }
      }
    }

    if (depth < maxDepth && childNodes.length > 0) {
      childNodes.sort((a, b) => b.sizeBytes - a.sizeBytes)
      // Cap serialized tree breadth per node so full-drive C:\ scans stay snappy in renderer memory
      const keepLimit = depth <= 2 ? 120 : 60
      if (childNodes.length > keepLimit) {
        const kept = childNodes.slice(0, keepLimit)
        const rest = childNodes.slice(keepLimit)
        const otherBytes = rest.reduce((s, c) => s + c.sizeBytes, 0)
        const otherFiles = rest.reduce((s, c) => s + c.fileCount, 0)
        const otherDirs = rest.reduce((s, c) => s + c.dirCount + (c.isDir ? 1 : 0), 0)
        kept.push({
          name: `[${rest.length} smaller items]`,
          path: dirPath,
          sizeBytes: otherBytes,
          fileCount: otherFiles,
          dirCount: otherDirs,
          isDir: false
        })
        node.children = kept
      } else {
        node.children = childNodes
      }
    } else {
      delete node.children
    }

    return node
  }

  const root = await walk(normRoot, 0)

  topFiles.sort((a, b) => b.sizeBytes - a.sizeBytes)
  const finalTopFiles = topFiles.slice(0, MAX_TOP_FILES)

  const extensions: ExtensionStat[] = Array.from(extMap.entries())
    .map(([extension, info]) => ({
      extension,
      sizeBytes: info.sizeBytes,
      fileCount: info.fileCount
    }))
    .sort((a, b) => b.sizeBytes - a.sizeBytes)
    .slice(0, 35)

  const result: DiskScanResult = {
    rootPath: normRoot,
    scannedAt: new Date().toISOString(),
    durationMs: Date.now() - start,
    totalBytes,
    totalFiles,
    totalDirs,
    skippedCount,
    root,
    topFiles: finalTopFiles,
    extensions
  }

  parentPort?.postMessage({ type: 'done', payload: result })
}

run().catch((err) => {
  parentPort?.postMessage({ type: 'error', payload: (err as Error).message })
})
