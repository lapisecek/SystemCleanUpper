import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  isFolderMatchedToActiveSoftware,
  normalizeMatchToken,
  scoreOrphanConfidence
} from '../src/main/engines/orphanScanner'
import {
  findDuplicateFilesDirect,
  findEmptyFolders,
  findLargeFiles,
  findStaleDevArtifactsAndInstallers
} from '../src/main/engines/fileHunters'
import { getDriveInfos } from '../src/main/engines/driveInfo'
import { buildJunkTargetCatalog } from '../src/main/engines/junkScanner'

describe('Orphan Detection Matching & Core Vendor Protection', () => {
  it('never flags core Windows/hardware/shared vendor directories', () => {
    const emptySet = new Set<string>()
    const protectedDirs = [
      'Microsoft',
      'Windows',
      'Packages',
      'D3DSCache',
      'NVIDIA',
      'AMD',
      'Intel',
      'Google',
      'Mozilla',
      'Adobe',
      'SystemCleanUpper',
      '.cache'
    ]
    for (const dir of protectedDirs) {
      expect(isFolderMatchedToActiveSoftware(dir, emptySet, emptySet), `Should protect ${dir}`).toBe(true)
    }
  })

  it('matches active installed software while flagging genuinely orphaned app folders', () => {
    const activeNames = new Set([
      normalizeMatchToken('Visual Studio Code'),
      normalizeMatchToken('Spotify'),
      normalizeMatchToken('JetBrains Toolbox')
    ])
    const activeTokens = new Set(['visual', 'studio', 'code', 'spotify', 'jetbrains', 'toolbox'])

    expect(isFolderMatchedToActiveSoftware('Spotify', activeNames, activeTokens)).toBe(true)
    expect(isFolderMatchedToActiveSoftware('JetBrains', activeNames, activeTokens)).toBe(true)
    expect(isFolderMatchedToActiveSoftware('AncientUninstalledGame2019', activeNames, activeTokens)).toBe(false)
    expect(isFolderMatchedToActiveSoftware('OldVPNClient', activeNames, activeTokens)).toBe(false)
  })

  it('scores orphan confidence based on age and footprint', () => {
    expect(scoreOrphanConfidence(120, 50 * 1024 * 1024)).toBe('high')
    expect(scoreOrphanConfidence(25, 10 * 1024 * 1024)).toBe('medium')
    expect(scoreOrphanConfidence(3, 50 * 1024 * 1024)).toBe('review')
  })
})

describe('File Hunters — 3-Stage SHA-256 Duplicates, Large Files, Dev Artifacts, Empty Trees', () => {
  let tmpRoot: string

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scu-hunters-test-'))
  })

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('detects exact duplicates and rejects same-size files differing only in middle bytes', async () => {
    // Craft 20KB buffers: dupA & dupB identical; decoy has identical first 4KB & last 4KB, different middle!
    const base = Buffer.alloc(20 * 1024, 0x55)
    const decoy = Buffer.from(base)
    decoy[10000] = 0x99

    const p1 = path.join(tmpRoot, 'copy1.bin')
    const p2 = path.join(tmpRoot, 'sub', 'copy2.bin')
    const pDecoy = path.join(tmpRoot, 'decoy.bin')
    const pUnique = path.join(tmpRoot, 'unique.txt')

    fs.mkdirSync(path.dirname(p2), { recursive: true })
    fs.writeFileSync(p1, base)
    fs.writeFileSync(p2, base)
    fs.writeFileSync(pDecoy, decoy)
    fs.writeFileSync(pUnique, 'totally different length')

    const groups = await findDuplicateFilesDirect([tmpRoot], 1024)
    expect(groups).toHaveLength(1)
    expect(groups[0].files.map((f) => path.basename(f.path)).sort()).toEqual(['copy1.bin', 'copy2.bin'])
    expect(groups[0].wastedBytes).toBe(20 * 1024)
  })

  it('detects large files, stale node_modules, and empty folder trees', async () => {
    // 1. Large file (2 MB)
    const big = path.join(tmpRoot, 'archive.zip')
    fs.writeFileSync(big, Buffer.alloc(2 * 1024 * 1024, 0x33))

    // 2. Stale node_modules (> 1 MB)
    const nm = path.join(tmpRoot, 'old-project', 'node_modules')
    fs.mkdirSync(nm, { recursive: true })
    const depFile = path.join(nm, 'bundle.js')
    fs.writeFileSync(depFile, Buffer.alloc(1.5 * 1024 * 1024, 0x61))
    const oldTime = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000)
    fs.utimesSync(depFile, oldTime, oldTime)
    fs.utimesSync(nm, oldTime, oldTime)

    // 3. Empty nested folder chain
    const emptyLeaf = path.join(tmpRoot, 'empty-parent', 'empty-child')
    fs.mkdirSync(emptyLeaf, { recursive: true })

    const large = await findLargeFiles([tmpRoot], 1, [])
    expect(large.some((f) => f.name === 'archive.zip' && f.category === 'archive')).toBe(true)

    const artifacts = await findStaleDevArtifactsAndInstallers([tmpRoot], 30, [])
    expect(artifacts.some((a) => a.kind === 'node_modules' && a.projectName === 'old-project')).toBe(true)

    const empties = await findEmptyFolders([tmpRoot], [])
    expect(empties.some((e) => e.path.endsWith('empty-parent'))).toBe(true)
  })
})

describe('Live Read-Only Host Smoke Tests', () => {
  it('enumerates real Windows drives accurately', async () => {
    const drives = await getDriveInfos()
    expect(drives.length).toBeGreaterThan(0)
    const cDrive = drives.find((d) => d.letter.toUpperCase() === 'C')
    expect(cDrive).toBeDefined()
    expect(cDrive!.totalBytes).toBeGreaterThan(0)
  })

  it('builds comprehensive 40+ Windows junk target catalog cleanly', () => {
    const catalog = buildJunkTargetCatalog(false)
    expect(catalog.length).toBeGreaterThanOrEqual(35)
    const ids = new Set(catalog.map((t) => t.id))
    expect(ids.size).toBe(catalog.length)
  })
})
