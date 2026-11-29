import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  safeDeletePermanent,
  safeMeasurePath,
  validateDeletionPath
} from '../src/main/core/safetyGuard'

describe('SafetyGuard — Protected OS & Exclusion Guardrails', () => {
  let tmpRoot: string

  beforeEach(() => {
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'scu-safety-test-'))
  })

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  it('blocks drive roots, Windows OS roots, System32, WinSxS, and critical files', () => {
    const blockedCases = [
      'C:\\',
      'D:\\',
      'C:\\Windows',
      'C:\\Windows\\System32',
      'C:\\Windows\\System32\\kernel32.dll',
      'C:\\Windows\\SysWOW64\\ntdll.dll',
      'C:\\Windows\\WinSxS\\amd64_something',
      'C:\\Windows\\System32\\DriverStore\\FileRepository\\nv_dispig',
      'C:\\Program Files',
      'C:\\Program Files (x86)',
      'C:\\Users',
      os.homedir(),
      path.join(os.homedir(), 'AppData'),
      path.join(os.homedir(), 'AppData', 'Local'),
      path.join(os.homedir(), 'AppData', 'Roaming'),
      path.join(os.homedir(), 'NTUSER.DAT'),
      'C:\\pagefile.sys',
      'C:\\hiberfil.sys',
      '\\\\server\\share\\file.txt',
      'C:\\Temp\\..\\Windows\\System32'
    ]

    for (const p of blockedCases) {
      const res = validateDeletionPath(p)
      expect(res.allowed, `Expected path to be BLOCKED: ${p}`).toBe(false)
    }
  })

  it('blocks C:\\Windows\\Installer files unless explicit verified orphan flag is set', () => {
    const msiPath = 'C:\\Windows\\Installer\\abc123.msi'
    expect(validateDeletionPath(msiPath).allowed).toBe(false)
    expect(validateDeletionPath(msiPath, [], { allowWindowsInstallerFiles: true }).allowed).toBe(true)
    expect(validateDeletionPath('C:\\Windows\\Installer\\other.exe', [], { allowWindowsInstallerFiles: true }).allowed).toBe(false)
  })

  it('enforces user exclusion whitelist for exact paths and nested descendants', () => {
    const protectedDir = path.join(tmpRoot, 'KeepMe')
    const nestedFile = path.join(protectedDir, 'sub', 'data.bin')
    const exclusions = [protectedDir]

    expect(validateDeletionPath(protectedDir, exclusions).allowed).toBe(false)
    expect(validateDeletionPath(nestedFile, exclusions).allowed).toBe(false)
    expect(validateDeletionPath(path.join(tmpRoot, 'OtherFile.tmp'), exclusions).allowed).toBe(true)
  })

  it('dry-run never touches files while reporting accurate byte size', async () => {
    const f = path.join(tmpRoot, 'sample.tmp')
    const payload = Buffer.alloc(16384, 0x41)
    fs.writeFileSync(f, payload)

    const res = await safeDeletePermanent(f, [], { dryRun: true })
    expect(res.status).toBe('dry-run')
    expect(res.bytesFreed).toBe(16384)
    expect(fs.existsSync(f)).toBe(true)
  })

  it('deletes allowed files while skipping excluded children inside a directory', async () => {
    const dir = path.join(tmpRoot, 'cache')
    const keep = path.join(dir, 'keep.txt')
    const drop = path.join(dir, 'drop.txt')
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(keep, 'keep-me')
    fs.writeFileSync(drop, 'delete-me-12345')

    const res = await safeDeletePermanent(dir, [keep], { dryRun: false })
    expect(res.status).toBe('cleaned')
    expect(res.bytesFreed).toBe(15)
    expect(fs.existsSync(drop)).toBe(false)
    expect(fs.existsSync(keep)).toBe(true)
  })

  it('never follows directory junctions during safeMeasurePath or safeDeletePermanent', async () => {
    const realSecret = path.join(tmpRoot, 'real-secret')
    const secretFile = path.join(realSecret, 'secret.txt')
    const junctionDir = path.join(tmpRoot, 'cache-with-junction')
    const linkPath = path.join(junctionDir, 'link-to-secret')
    fs.mkdirSync(realSecret, { recursive: true })
    fs.mkdirSync(junctionDir, { recursive: true })
    fs.writeFileSync(secretFile, 'important-user-data')
    fs.symlinkSync(realSecret, linkPath, 'junction')

    const measured = await safeMeasurePath(junctionDir)
    expect(measured.sizeBytes).toBe(0)

    await safeDeletePermanent(junctionDir)
    // Target behind junction must remain completely intact!
    expect(fs.existsSync(secretFile)).toBe(true)
    expect(fs.readFileSync(secretFile, 'utf-8')).toBe('important-user-data')
  })

  it('streams real-time deletion progress ticks while removing nested files', async () => {
    const batchDir = path.join(tmpRoot, 'batch-delete')
    fs.mkdirSync(batchDir, { recursive: true })
    for (let i = 0; i < 20; i++) {
      fs.writeFileSync(path.join(batchDir, `chunk-${i}.tmp`), Buffer.alloc(4096, i))
    }

    const ticks: Array<{ bytes: number; files: number; currentPath: string }> = []
    const res = await safeDeletePermanent(batchDir, [], {
      onProgress: (t) => ticks.push({ bytes: t.bytesFreedDelta, files: t.filesDelta, currentPath: t.currentPath })
    })

    expect(res.status).toBe('cleaned')
    expect(res.filesRemoved).toBe(20)
    expect(res.bytesFreed).toBe(20 * 4096)
    expect(ticks.length).toBeGreaterThan(0)
    expect(ticks.reduce((s, t) => s + t.bytes, 0)).toBe(20 * 4096)
    expect(ticks.reduce((s, t) => s + t.files, 0)).toBe(20)
  })
})
