import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { QuarantineManager } from '../src/main/core/quarantine'

describe('QuarantineManager — Scream-Test Vault & 1-Click Restore', () => {
  let tmpRoot: string
  let vaultDir: string
  let workDir: string

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scu-quarantine-test-'))
    vaultDir = path.join(tmpRoot, 'vault')
    workDir = path.join(tmpRoot, 'work')
    fs.mkdirSync(workDir, { recursive: true })
  })

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('quarantines a nested directory, persists manifest, and restores byte-for-byte', async () => {
    const orphanDir = path.join(workDir, 'OldUninstalledApp')
    const subFile = path.join(orphanDir, 'config', 'state.json')
    fs.mkdirSync(path.dirname(subFile), { recursive: true })
    fs.writeFileSync(subFile, JSON.stringify({ hello: 'world', count: 42 }))

    const qm = new QuarantineManager(vaultDir)
    const qRes = await qm.quarantinePath(orphanDir, 'Orphaned AppData', 'Test orphan')

    expect(qRes.status).toBe('quarantined')
    expect(qRes.record).toBeDefined()
    expect(fs.existsSync(orphanDir)).toBe(false)
    expect(qm.list()).toHaveLength(1)
    expect(qm.getStats().totalBytes).toBeGreaterThan(0)

    // Reload from disk manifest to confirm persistence
    const qmReloaded = new QuarantineManager(vaultDir)
    expect(qmReloaded.list()).toHaveLength(1)

    const restoreRes = await qmReloaded.restore(qRes.record!.id)
    expect(restoreRes.success).toBe(true)
    expect(fs.existsSync(subFile)).toBe(true)
    expect(JSON.parse(fs.readFileSync(subFile, 'utf-8'))).toEqual({ hello: 'world', count: 42 })
    expect(qmReloaded.list()).toHaveLength(0)
  })

  it('refuses to overwrite existing file on restore conflict', async () => {
    const fileA = path.join(workDir, 'important.dat')
    fs.writeFileSync(fileA, 'original-v1')

    const qm = new QuarantineManager(vaultDir)
    const qRes = await qm.quarantinePath(fileA, 'Duplicates', 'Test')
    expect(qRes.status).toBe('quarantined')

    // Recreate a new file at original location
    fs.writeFileSync(fileA, 'newer-v2')

    const restoreRes = await qm.restore(qRes.record!.id)
    expect(restoreRes.success).toBe(false)
    expect(restoreRes.message).toMatch(/already exists/i)
    expect(fs.readFileSync(fileA, 'utf-8')).toBe('newer-v2')
    expect(qm.list()).toHaveLength(1)
  })

  it('purges single item and empties vault cleanly', async () => {
    const f1 = path.join(workDir, 'a.bin')
    const f2 = path.join(workDir, 'b.bin')
    fs.writeFileSync(f1, Buffer.alloc(1024, 1))
    fs.writeFileSync(f2, Buffer.alloc(2048, 2))

    const qm = new QuarantineManager(vaultDir)
    const r1 = await qm.quarantinePath(f1, 'Test', 'r1')
    await qm.quarantinePath(f2, 'Test', 'r2')
    expect(qm.list()).toHaveLength(2)

    const p1 = await qm.purge(r1.record!.id)
    expect(p1.success).toBe(true)
    expect(p1.bytesFreed).toBe(1024)
    expect(qm.list()).toHaveLength(1)

    const pAll = await qm.purgeAll()
    expect(pAll.purgedCount).toBe(1)
    expect(pAll.bytesFreed).toBe(2048)
    expect(qm.list()).toHaveLength(0)
  })
})
