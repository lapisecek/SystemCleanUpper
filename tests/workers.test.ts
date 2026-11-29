import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { runDiskAnalysis } from '../src/main/engines/diskAnalyzer'
import { findDuplicateFiles } from '../src/main/engines/fileHunters'
import { getDeepSystemStatus, parseHumanBytes } from '../src/main/engines/deepSystem'
import { listStartupEntries } from '../src/main/engines/startupManager'

describe('Compiled Worker Threads & Live Read-Only Engine Verification', () => {
  let tmpRoot: string

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scu-workers-test-'))
  })

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('runs compiled scanWorker.js for Disk Map tree, topFiles, and extensions', async () => {
    const dirA = path.join(tmpRoot, 'alpha')
    const dirB = path.join(tmpRoot, 'beta')
    fs.mkdirSync(dirA, { recursive: true })
    fs.mkdirSync(dirB, { recursive: true })
    fs.writeFileSync(path.join(dirA, 'big.mp4'), Buffer.alloc(64 * 1024, 1))
    fs.writeFileSync(path.join(dirB, 'small.txt'), Buffer.alloc(4 * 1024, 2))

    const result = await runDiskAnalysis(tmpRoot, [])
    expect(result.totalFiles).toBe(2)
    expect(result.totalBytes).toBe(68 * 1024)
    expect(result.topFiles[0].name).toBe('big.mp4')
    expect(result.extensions.some((e) => e.extension === '.mp4' && e.sizeBytes === 64 * 1024)).toBe(true)
    expect(result.root.children?.length).toBe(2)
  })

  it('runs compiled hashWorker.js for 3-stage SHA-256 duplicate detection', async () => {
    const payload = Buffer.alloc(16 * 1024, 0x77)
    fs.writeFileSync(path.join(tmpRoot, 'dup-a.dat'), payload)
    fs.writeFileSync(path.join(tmpRoot, 'dup-b.dat'), payload)
    fs.writeFileSync(path.join(tmpRoot, 'other.dat'), Buffer.alloc(16 * 1024, 0x88))

    const groups = await findDuplicateFiles([tmpRoot], 1024, [])
    expect(groups).toHaveLength(1)
    expect(groups[0].files).toHaveLength(2)
    expect(groups[0].wastedBytes).toBe(16 * 1024)
  })

  it('gathers real non-elevated Windows Deep System telemetry without crashing', async () => {
    const status = await getDeepSystemStatus({ runElevatedProbes: false })
    expect(status.scannedAt).toBeTruthy()
    expect(Array.isArray(status.drivers)).toBe(true)
    expect(Array.isArray(status.upgradeArtifacts)).toBe(true)
    expect(Array.isArray(status.wslDisks)).toBe(true)
    expect(status.rootFiles).toBeDefined()
    expect(status.rootFiles.pagefileBytes).toBeGreaterThan(0)
    expect(status.rootFiles.compactOsEnabled).not.toBeNull()
  })

  it('reads Windows startup entries via Registry API cleanly', async () => {
    const entries = await listStartupEntries()
    expect(Array.isArray(entries)).toBe(true)
    expect(entries.length).toBeGreaterThan(0)
  })

  it('parses European comma-decimal and US dot-decimal Windows CLI byte strings accurately', () => {
    const GB = 1024 ** 3
    const MB = 1024 ** 2
    // The exact regression case from Czech/European Windows vssadmin output:
    expect(parseHumanBytes('4,06 GB')).toBe(Math.round(4.06 * GB))
    expect(parseHumanBytes('5,00 GB')).toBe(5 * GB)
    expect(parseHumanBytes('1.234,50 MB')).toBe(Math.round(1234.5 * MB))
    expect(parseHumanBytes('1\u00A0234,50 MB')).toBe(Math.round(1234.5 * MB))
    // Standard English / US formats:
    expect(parseHumanBytes('4.06 GB')).toBe(Math.round(4.06 * GB))
    expect(parseHumanBytes('1,234.50 MB')).toBe(Math.round(1234.5 * MB))
    expect(parseHumanBytes('1,024 KB')).toBe(1024 * 1024)
  })
})
