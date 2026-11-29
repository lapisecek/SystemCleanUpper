import React, { useMemo, useState } from 'react'
import {
  Archive,
  Copy,
  ExternalLink,
  FileSearch,
  FolderMinus,
  FolderOpen,
  Link2Off,
  Play,
  Terminal,
  Trash2
} from 'lucide-react'
import type {
  BrokenShortcutEntry,
  DeleteMode,
  DevArtifactEntry,
  DuplicateGroup,
  EmptyFolderEntry,
  LargeFileEntry,
  ProgressEvent
} from '@shared/types'
import { formatBytes, formatCount, formatDaysAgo } from '@shared/format'
import {
  Button,
  EmptyState,
  LoadingPlaceholderCard,
  ModeSelector,
  SectionHeader,
  SegmentedTabs,
  SurfaceCard
} from '../components/UiPrimitives'

interface FileHuntersViewProps {
  scanning: boolean
  defaultMinLargeMb: number
  defaultStaleDays: number
  onSetProgress: (ev: ProgressEvent | null) => void
  onRemovePaths: (paths: string[], mode: DeleteMode, category: string, totalBytes: number) => Promise<boolean>
}

export const FileHuntersView: React.FC<FileHuntersViewProps> = ({
  scanning: globalScanning,
  defaultMinLargeMb,
  defaultStaleDays,
  onSetProgress,
  onRemovePaths
}) => {
  const [tab, setTab] = useState<'large' | 'duplicates' | 'dev' | 'hygiene'>('large')
  const [scanRoot, setScanRoot] = useState<string>('')
  const [minLargeMb, setMinLargeMb] = useState(defaultMinLargeMb)
  const [minDupMb, setMinDupMb] = useState(5)
  const [staleDays, setStaleDays] = useState(defaultStaleDays)
  const [mode, setMode] = useState<DeleteMode>('quarantine')
  const [busy, setBusy] = useState(false)

  const [largeFiles, setLargeFiles] = useState<LargeFileEntry[] | null>(null)
  const [largeCategory, setLargeCategory] = useState<string>('all')
  const [duplicates, setDuplicates] = useState<DuplicateGroup[] | null>(null)
  const [devArtifacts, setDevArtifacts] = useState<DevArtifactEntry[] | null>(null)
  const [emptyFolders, setEmptyFolders] = useState<EmptyFolderEntry[] | null>(null)
  const [brokenShortcuts, setBrokenShortcuts] = useState<BrokenShortcutEntry[] | null>(null)
  const [selectedPaths, setSelectedPaths] = useState<Set<string>>(new Set())

  const isWorking = busy || globalScanning

  const togglePath = (p: string): void => {
    setSelectedPaths((prev) => {
      const next = new Set(prev)
      if (next.has(p)) next.delete(p)
      else next.add(p)
      return next
    })
  }

  const pickRoot = async (): Promise<void> => {
    const picked = await window.systemCleaner.system.pickFolder()
    if (picked) setScanRoot(picked)
  }

  const runCurrentHunter = async (): Promise<void> => {
    setBusy(true)
    setSelectedPaths(new Set())
    const roots = scanRoot ? [scanRoot] : []
    try {
      if (tab === 'large') {
        onSetProgress({
          channel: 'hunters',
          operation: 'scan',
          phase: `Hunting files >= ${minLargeMb} MB...`,
          cancellable: true
        })
        const res = await window.systemCleaner.hunters.findLargeFiles(roots, minLargeMb)
        setLargeFiles(res)
      } else if (tab === 'duplicates') {
        onSetProgress({
          channel: 'hunters',
          operation: 'scan',
          phase: 'Stage 1/3: Indexing file sizes for SHA-256 duplicate analysis...',
          percent: 5,
          cancellable: true
        })
        const res = await window.systemCleaner.hunters.findDuplicates(roots, Math.max(1024, minDupMb * 1024 * 1024))
        setDuplicates(res)
      } else if (tab === 'dev') {
        onSetProgress({
          channel: 'hunters',
          operation: 'scan',
          phase: 'Scanning for stale node_modules, Rust target, .venv & old installers...',
          cancellable: true
        })
        const res = await window.systemCleaner.hunters.findDevArtifacts(roots, staleDays)
        setDevArtifacts(res)
      } else {
        onSetProgress({
          channel: 'hunters',
          operation: 'scan',
          phase: 'Scanning empty folder trees & broken shortcuts...',
          cancellable: true
        })
        const [ef, bs] = await Promise.all([
          window.systemCleaner.hunters.findEmptyFolders(roots),
          window.systemCleaner.hunters.findBrokenShortcuts(roots.length > 0 ? roots : undefined)
        ])
        setEmptyFolders(ef)
        setBrokenShortcuts(bs)
      }
    } finally {
      setBusy(false)
      onSetProgress(null)
    }
  }

  const autoSelectDuplicates = (rule: 'keep-oldest' | 'keep-newest' | 'keep-shortest'): void => {
    if (!duplicates) return
    const next = new Set<string>()
    for (const grp of duplicates) {
      const sorted = [...grp.files]
      if (rule === 'keep-oldest') sorted.sort((a, b) => a.modifiedAt - b.modifiedAt)
      else if (rule === 'keep-newest') sorted.sort((a, b) => b.modifiedAt - a.modifiedAt)
      else sorted.sort((a, b) => a.path.length - b.path.length)
      // Keep sorted[0], mark all duplicates sorted[1..] for removal
      for (let i = 1; i < sorted.length; i++) next.add(sorted[i].path)
    }
    setSelectedPaths(next)
  }

  const filteredLarge = useMemo(() => {
    if (!largeFiles) return []
    return largeCategory === 'all' ? largeFiles : largeFiles.filter((f) => f.category === largeCategory)
  }, [largeFiles, largeCategory])

  const selectedBytes = useMemo(() => {
    let sum = 0
    if (tab === 'large' && largeFiles) {
      for (const f of largeFiles) if (selectedPaths.has(f.path)) sum += f.sizeBytes
    } else if (tab === 'duplicates' && duplicates) {
      for (const g of duplicates) {
        for (const f of g.files) if (selectedPaths.has(f.path)) sum += f.sizeBytes
      }
    } else if (tab === 'dev' && devArtifacts) {
      for (const a of devArtifacts) if (selectedPaths.has(a.path)) sum += a.sizeBytes
    }
    return sum
  }, [tab, largeFiles, duplicates, devArtifacts, selectedPaths])

  const handleCleanSelected = async (): Promise<void> => {
    const paths = Array.from(selectedPaths)
    if (paths.length === 0) return
    const label =
      tab === 'large'
        ? 'Large Files'
        : tab === 'duplicates'
          ? 'Duplicate Files'
          : tab === 'dev'
            ? 'Stale Dev Artifacts & Installers'
            : 'Empty Folders & Broken Shortcuts'
    const ok = await onRemovePaths(paths, mode, label, selectedBytes)
    if (ok) {
      const removed = new Set(paths)
      setSelectedPaths(new Set())
      if (tab === 'large' && largeFiles) setLargeFiles(largeFiles.filter((f) => !removed.has(f.path)))
      if (tab === 'dev' && devArtifacts) setDevArtifacts(devArtifacts.filter((a) => !removed.has(a.path)))
      if (tab === 'duplicates' && duplicates) {
        setDuplicates(
          duplicates
            .map((g) => ({ ...g, files: g.files.filter((f) => !removed.has(f.path)) }))
            .filter((g) => g.files.length >= 2)
        )
      }
      if (tab === 'hygiene') {
        if (emptyFolders) setEmptyFolders(emptyFolders.filter((e) => !removed.has(e.path)))
        if (brokenShortcuts) setBrokenShortcuts(brokenShortcuts.filter((b) => !removed.has(b.shortcutPath)))
      }
    }
  }

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Files & Duplicate Hunters"
        subtitle="Precision hunters for giant forgotten files, SHA-256 verified duplicate clusters, stale build folders (node_modules, target, .venv), old installers, empty trees, and dead shortcuts."
        actions={
          <>
            <ModeSelector value={mode} onChange={setMode} />
            <Button variant="primary" disabled={selectedPaths.size === 0 || isWorking} onClick={handleCleanSelected}>
              {mode === 'quarantine' ? <Archive className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
              {mode === 'quarantine' ? 'Quarantine' : mode === 'recycle' ? 'Recycle' : 'Delete'} ({selectedPaths.size}
              {selectedBytes > 0 ? ` · ${formatBytes(selectedBytes)}` : ''})
            </Button>
          </>
        }
      />

      <SegmentedTabs
        activeId={tab}
        onChange={(id) => {
          setTab(id as typeof tab)
          setSelectedPaths(new Set())
        }}
        tabs={[
          { id: 'large', label: 'Large & Old Files', count: largeFiles?.length },
          { id: 'duplicates', label: 'Duplicate Finder (SHA-256)', count: duplicates?.length },
          { id: 'dev', label: 'Stale Dev Artifacts & Installers', count: devArtifacts?.length },
          {
            id: 'hygiene',
            label: 'Empty Folders & Broken Shortcuts',
            count: emptyFolders && brokenShortcuts ? emptyFolders.length + brokenShortcuts.length : undefined
          }
        ]}
      />

      {/* Unified Scope & Threshold Controls */}
      <SurfaceCard className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-wrap">
          <Button variant="secondary" size="sm" onClick={pickRoot} disabled={isWorking}>
            <FolderOpen className="w-3.5 h-3.5" />
            {scanRoot ? scanRoot : 'Scope: User Profile (Default)'}
          </Button>
          {scanRoot && (
            <Button variant="ghost" size="sm" onClick={() => setScanRoot('')}>
              Reset Scope
            </Button>
          )}

          {tab === 'large' && (
            <label className="inline-flex items-center gap-2 text-[12px] text-[#d6d6d5] pl-2 border-l border-[#232321]">
              <span>Min Size:</span>
              <select
                value={minLargeMb}
                onChange={(e) => setMinLargeMb(Number(e.target.value))}
                className="h-7 bg-[#0a0a09] border border-[#32322f] rounded-[6px] px-2 text-[#faf8f9]"
              >
                <option value={25}>25 MB</option>
                <option value={50}>50 MB</option>
                <option value={100}>100 MB</option>
                <option value={250}>250 MB</option>
                <option value={500}>500 MB</option>
                <option value={1024}>1 GB</option>
              </select>
            </label>
          )}

          {tab === 'duplicates' && (
            <label className="inline-flex items-center gap-2 text-[12px] text-[#d6d6d5] pl-2 border-l border-[#232321]">
              <span>Min File Size:</span>
              <select
                value={minDupMb}
                onChange={(e) => setMinDupMb(Number(e.target.value))}
                className="h-7 bg-[#0a0a09] border border-[#32322f] rounded-[6px] px-2 text-[#faf8f9]"
              >
                <option value={1}>1 MB</option>
                <option value={5}>5 MB</option>
                <option value={25}>25 MB</option>
                <option value={100}>100 MB</option>
              </select>
            </label>
          )}

          {tab === 'dev' && (
            <label className="inline-flex items-center gap-2 text-[12px] text-[#d6d6d5] pl-2 border-l border-[#232321]">
              <span>Untouched For:</span>
              <select
                value={staleDays}
                onChange={(e) => setStaleDays(Number(e.target.value))}
                className="h-7 bg-[#0a0a09] border border-[#32322f] rounded-[6px] px-2 text-[#faf8f9]"
              >
                <option value={0}>Any age (0+ days)</option>
                <option value={14}>14+ days</option>
                <option value={30}>30+ days</option>
                <option value={60}>60+ days</option>
                <option value={90}>90+ days</option>
              </select>
            </label>
          )}
        </div>

        <Button variant="primary" size="sm" onClick={runCurrentHunter} loading={isWorking}>
          <Play className="w-3.5 h-3.5 fill-current" />
          Run Hunter
        </Button>
      </SurfaceCard>

      {isWorking && (
        (tab === 'large' && !largeFiles) ||
        (tab === 'duplicates' && !duplicates) ||
        (tab === 'dev' && !devArtifacts) ||
        (tab === 'hygiene' && !emptyFolders && !brokenShortcuts)
      ) && (
        <LoadingPlaceholderCard
          title="Running file hunter..."
          subtitle="Live progress and item counters are streaming in the activity bar above."
        />
      )}

      {/* TAB 1: LARGE & OLD FILES */}
      {tab === 'large' && (
        <>
          {!largeFiles && !isWorking && (
            <EmptyState
              icon={<FileSearch className="w-5 h-5" />}
              title="Hunt oversized & forgotten files"
              description="Finds videos, ISOs, VHDX images, ZIP archives, installers, and backups exceeding your size threshold."
              action={
                <Button variant="primary" onClick={runCurrentHunter}>
                  Scan Files &gt;= {minLargeMb} MB
                </Button>
              }
            />
          )}
          {largeFiles && (
            <SurfaceCard>
              <div className="px-4 py-2.5 bg-[#151613] border-b border-[#232321] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 flex-wrap">
                  {['all', 'video', 'disk-image', 'archive', 'installer', 'backup', 'log', 'other'].map((c) => (
                    <button
                      key={c}
                      onClick={() => setLargeCategory(c)}
                      className={`px-2 py-0.5 text-[11px] uppercase border cursor-pointer ${
                        largeCategory === c
                          ? 'border-[#f0c45a] bg-[#272216] text-[#f0c45a]'
                          : 'border-[#262623] text-[#a6a6a1] hover:text-[#faf8f9]'
                      }`}
                    >
                      {c}
                    </button>
                  ))}
                </div>
                <span className="text-[12px] text-[#a6a6a1] tabular-nums">
                  {filteredLarge.length} files · {formatBytes(filteredLarge.reduce((s, f) => s + f.sizeBytes, 0))}
                </span>
              </div>
              <div className="divide-y divide-[#1d1e1b] max-h-[520px] overflow-y-auto">
                {filteredLarge.map((f) => (
                  <div key={f.path} className="px-4 py-2.5 flex items-center gap-3 hover:bg-[#181916]">
                    <input
                      type="checkbox"
                      className="scu-check"
                      checked={selectedPaths.has(f.path)}
                      onChange={() => togglePath(f.path)}
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-medium text-[#faf8f9] truncate">{f.name}</span>
                        <span className="text-[10px] uppercase px-1.5 py-0.25 border border-[#2b2b28] text-[#a6a6a1]">
                          {f.category}
                        </span>
                      </div>
                      <div className="text-[11px] font-mono text-[#a6a6a1] truncate">{f.path}</div>
                    </div>
                    <div className="text-right tabular-nums shrink-0">
                      <div className="text-[13px] font-medium text-[#f0c45a]">{formatBytes(f.sizeBytes)}</div>
                      <div className="text-[11px] text-[#a6a6a1]">{formatDaysAgo(f.daysOld)}</div>
                    </div>
                    <Button variant="ghost" size="sm" onClick={() => window.systemCleaner.system.revealPath(f.path)}>
                      <ExternalLink className="w-3.5 h-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            </SurfaceCard>
          )}
        </>
      )}

      {/* TAB 2: DUPLICATE FINDER */}
      {tab === 'duplicates' && (
        <>
          {!duplicates && !isWorking && (
            <EmptyState
              icon={<Copy className="w-5 h-5" />}
              title="Zero-collision 3-stage SHA-256 duplicate finder"
              description="Groups by exact size, verifies head+tail byte hashes, then confirms identical content with full streaming SHA-256 inside a background worker thread."
              action={
                <Button variant="primary" onClick={runCurrentHunter}>
                  Find Duplicates (&gt;= {minDupMb} MB)
                </Button>
              }
            />
          )}
          {duplicates && (
            <div className="space-y-3">
              <SurfaceCard className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[12px] text-[#e5e5e4] tabular-nums">
                  {duplicates.length} duplicate clusters ·{' '}
                  <strong className="text-[#f0c45a]">
                    {formatBytes(duplicates.reduce((s, g) => s + g.wastedBytes, 0))} wasted
                  </strong>
                </span>
                <div className="flex items-center gap-2">
                  <Button variant="secondary" size="sm" onClick={() => autoSelectDuplicates('keep-oldest')}>
                    Smart Select (Keep Oldest)
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => autoSelectDuplicates('keep-newest')}>
                    Keep Newest
                  </Button>
                  <Button variant="secondary" size="sm" onClick={() => autoSelectDuplicates('keep-shortest')}>
                    Keep Shortest Path
                  </Button>
                  <Button variant="ghost" size="sm" onClick={() => setSelectedPaths(new Set())}>
                    Clear
                  </Button>
                </div>
              </SurfaceCard>

              {duplicates.length === 0 ? (
                <SurfaceCard className="p-8 text-center text-[13px] text-[#a6a6a1]">
                  No identical duplicate files found matching your threshold.
                </SurfaceCard>
              ) : (
                <div className="space-y-3 max-h-[520px] overflow-y-auto">
                  {duplicates.map((grp) => (
                    <SurfaceCard key={grp.hash}>
                      <div className="px-4 py-2 bg-[#151613] border-b border-[#232321] flex items-center justify-between text-[12px] tabular-nums">
                        <span className="font-mono text-[#a6a6a1]">SHA-256: {grp.hash.slice(0, 16)}…</span>
                        <span className="text-[#f0c45a]">
                          {grp.files.length} copies × {formatBytes(grp.sizeBytes)} ({formatBytes(grp.wastedBytes)} wasted)
                        </span>
                      </div>
                      <div className="divide-y divide-[#1d1e1b]">
                        {grp.files.map((file, idx) => (
                          <div key={file.path} className="px-4 py-2 flex items-center gap-3 hover:bg-[#181916]">
                            <input
                              type="checkbox"
                              className="scu-check"
                              checked={selectedPaths.has(file.path)}
                              onChange={() => togglePath(file.path)}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-[12px] font-mono text-[#e5e5e4] truncate">{file.path}</div>
                            </div>
                            {idx === 0 && (
                              <span className="text-[10px] uppercase px-1.5 py-0.5 bg-[#121c15] text-[#8ec79b] border border-[#26382b]">
                                Oldest Copy
                              </span>
                            )}
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => window.systemCleaner.system.revealPath(file.path)}
                            >
                              <ExternalLink className="w-3.5 h-3.5" />
                            </Button>
                          </div>
                        ))}
                      </div>
                    </SurfaceCard>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      {/* TAB 3: STALE DEV ARTIFACTS & OLD INSTALLERS */}
      {tab === 'dev' && (
        <>
          {!devArtifacts && !isWorking && (
            <EmptyState
              icon={<Terminal className="w-5 h-5" />}
              title="Sweep stale node_modules, Rust target, .venv & old installers"
              description="Scans Downloads, Desktop, Documents (or your chosen code folder) for untouched build caches and leftover .exe/.msi/.iso installers."
              action={
                <Button variant="primary" onClick={runCurrentHunter}>
                  Scan Dev Artifacts & Old Installers
                </Button>
              }
            />
          )}
          {devArtifacts && (
            <SurfaceCard>
              <div className="px-4 py-2.5 bg-[#151613] border-b border-[#232321] flex items-center justify-between text-[12px]">
                <span className="text-[#a6a6a1] tabular-nums">
                  {devArtifacts.length} stale item(s) ·{' '}
                  <strong className="text-[#f0c45a]">
                    {formatBytes(devArtifacts.reduce((s, a) => s + a.sizeBytes, 0))}
                  </strong>
                </span>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedPaths(new Set(devArtifacts.map((a) => a.path)))}
                >
                  Select All
                </Button>
              </div>
              {devArtifacts.length === 0 ? (
                <div className="p-8 text-center text-[13px] text-[#a6a6a1]">No stale build artifacts or installers found.</div>
              ) : (
                <div className="divide-y divide-[#1d1e1b] max-h-[500px] overflow-y-auto">
                  {devArtifacts.map((art) => (
                    <div key={art.id} className="px-4 py-2.5 flex items-center gap-3 hover:bg-[#181916]">
                      <input
                        type="checkbox"
                        className="scu-check"
                        checked={selectedPaths.has(art.path)}
                        onChange={() => togglePath(art.path)}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-[13px] font-medium text-[#faf8f9]">{art.projectName}</span>
                          <span className="text-[10px] uppercase px-1.5 py-0.5 bg-[#1e1a10] text-[#f0c45a] border border-[#453a1d]">
                            {art.kind}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-[#a6a6a1] truncate">{art.path}</div>
                      </div>
                      <div className="text-right tabular-nums shrink-0">
                        <div className="text-[13px] font-medium text-[#faf8f9]">{formatBytes(art.sizeBytes)}</div>
                        <div className="text-[11px] text-[#a6a6a1]">
                          {formatCount(art.fileCount)} files · {formatDaysAgo(art.daysOld)}
                        </div>
                      </div>
                      <Button variant="ghost" size="sm" onClick={() => window.systemCleaner.system.revealPath(art.path)}>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </SurfaceCard>
          )}
        </>
      )}

      {/* TAB 4: EMPTY FOLDERS & BROKEN SHORTCUTS */}
      {tab === 'hygiene' && (
        <>
          {!emptyFolders && !brokenShortcuts && !isWorking && (
            <EmptyState
              icon={<FolderMinus className="w-5 h-5" />}
              title="Clean empty folder trees & dead shortcuts"
              description="Locates empty directory chains and broken .lnk shortcuts on Desktop and Start Menu pointing to uninstalled programs."
              action={
                <Button variant="primary" onClick={runCurrentHunter}>
                  Scan Hygiene Issues
                </Button>
              }
            />
          )}
          {(emptyFolders || brokenShortcuts) && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <SurfaceCard>
                <div className="px-4 py-2.5 bg-[#151613] border-b border-[#232321] flex items-center justify-between text-[12px]">
                  <span className="text-[#faf8f9] font-medium flex items-center gap-2">
                    <FolderMinus className="w-3.5 h-3.5 text-[#a6a6a1]" />
                    Empty Folders ({emptyFolders?.length ?? 0})
                  </span>
                  {emptyFolders && emptyFolders.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setSelectedPaths((prev) => new Set([...prev, ...emptyFolders.map((e) => e.path)]))
                      }
                    >
                      Select All
                    </Button>
                  )}
                </div>
                <div className="divide-y divide-[#1d1e1b] max-h-[420px] overflow-y-auto">
                  {(emptyFolders ?? []).length === 0 ? (
                    <div className="p-6 text-center text-[12px] text-[#a6a6a1]">No empty folders found.</div>
                  ) : (
                    (emptyFolders ?? []).map((e) => (
                      <div key={e.path} className="px-4 py-2 flex items-center gap-3 text-[12px]">
                        <input
                          type="checkbox"
                          className="scu-check"
                          checked={selectedPaths.has(e.path)}
                          onChange={() => togglePath(e.path)}
                        />
                        <span className="font-mono text-[#d6d6d5] truncate">{e.path}</span>
                      </div>
                    ))
                  )}
                </div>
              </SurfaceCard>

              <SurfaceCard>
                <div className="px-4 py-2.5 bg-[#151613] border-b border-[#232321] flex items-center justify-between text-[12px]">
                  <span className="text-[#faf8f9] font-medium flex items-center gap-2">
                    <Link2Off className="w-3.5 h-3.5 text-[#f0c45a]" />
                    Broken Shortcuts ({brokenShortcuts?.length ?? 0})
                  </span>
                  {brokenShortcuts && brokenShortcuts.length > 0 && (
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        setSelectedPaths((prev) => new Set([...prev, ...brokenShortcuts.map((b) => b.shortcutPath)]))
                      }
                    >
                      Select All
                    </Button>
                  )}
                </div>
                <div className="divide-y divide-[#1d1e1b] max-h-[420px] overflow-y-auto">
                  {(brokenShortcuts ?? []).length === 0 ? (
                    <div className="p-6 text-center text-[12px] text-[#a6a6a1]">No broken .lnk shortcuts found.</div>
                  ) : (
                    (brokenShortcuts ?? []).map((b) => (
                      <div key={b.shortcutPath} className="px-4 py-2.5 flex items-center gap-3 text-[12px]">
                        <input
                          type="checkbox"
                          className="scu-check"
                          checked={selectedPaths.has(b.shortcutPath)}
                          onChange={() => togglePath(b.shortcutPath)}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-[#faf8f9] font-medium truncate">{b.name}.lnk</div>
                          <div className="text-[11px] font-mono text-[#e26d5c] truncate">Missing: {b.targetPath}</div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </SurfaceCard>
            </div>
          )}
        </>
      )}
    </div>
  )
}
