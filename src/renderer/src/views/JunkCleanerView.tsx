import React, { useMemo, useState } from 'react'
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Filter,
  RefreshCw,
  Search,
  Sparkles,
  Trash2
} from 'lucide-react'
import type {
  DeleteMode,
  JunkCategoryId,
  JunkScanResult,
  JunkTargetResult
} from '@shared/types'
import { formatBytes, formatCount, formatDuration } from '@shared/format'
import {
  Button,
  EmptyState,
  LoadingPlaceholderCard,
  ModeSelector,
  RiskBadge,
  SectionHeader,
  SurfaceCard
} from '../components/UiPrimitives'

const CATEGORY_META: Record<JunkCategoryId, { label: string; description: string }> = {
  'windows-core': {
    label: 'Windows Core & System Temp',
    description: 'Temp folders, Recycle Bin, Windows Update downloads, crash dumps, logs, DirectX & UWP caches.'
  },
  'gpu-gaming': {
    label: 'GPU Shaders & Game Launchers',
    description: 'NVIDIA, AMD, Intel shader pipelines, Steam, Epic Games, Battle.net, Riot & EA caches.'
  },
  browsers: {
    label: 'Web Browsers (All Profiles)',
    description: 'Chromium & Gecko HTTP, Code, GPU, and Service Worker caches. Passwords & bookmarks untouched.'
  },
  'apps-creative': {
    label: 'Communication, Media & Creative Suites',
    description: 'Discord, Spotify, Slack, Teams, Adobe Media Cache, Unity/Unreal caches & Apple MobileSync.'
  },
  developer: {
    label: 'Developer & Package Manager Caches',
    description: 'npm, pnpm, pip, uv, NuGet, Cargo, Gradle, Maven, Go, WinGet, VS Code & JetBrains caches.'
  }
}

interface JunkCleanerViewProps {
  result: JunkScanResult | null
  scanning: boolean
  cleaning: boolean
  dryRun: boolean
  defaultMode: DeleteMode
  onScan: () => void
  onClean: (targetIds: string[], mode: DeleteMode, totalBytes: number) => void
}

export const JunkCleanerView: React.FC<JunkCleanerViewProps> = ({
  result,
  scanning,
  cleaning,
  dryRun,
  defaultMode,
  onScan,
  onClean
}) => {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [expandedTargets, setExpandedTargets] = useState<Set<string>>(new Set())
  const [collapsedCats, setCollapsedCats] = useState<Set<string>>(new Set())
  const [search, setSearch] = useState('')
  const [onlyNonEmpty, setOnlyNonEmpty] = useState(true)
  const [mode, setMode] = useState<DeleteMode>(defaultMode)

  // Initialize default selection whenever a fresh scan arrives
  React.useEffect(() => {
    if (!result) return
    const defaults = new Set<string>()
    for (const t of result.targets) {
      if (t.selectedByDefault && (t.sizeBytes > 0 || t.specialAction === 'dns-flush')) {
        defaults.add(t.id)
      }
    }
    setSelectedIds(defaults)
  }, [result?.scannedAt])

  const filteredTargets = useMemo(() => {
    if (!result) return []
    const q = search.trim().toLowerCase()
    return result.targets.filter((t) => {
      if (onlyNonEmpty && t.sizeBytes === 0 && !t.specialAction) return false
      if (!q) return true
      return (
        t.name.toLowerCase().includes(q) ||
        t.description.toLowerCase().includes(q) ||
        t.paths.some((p) => p.toLowerCase().includes(q))
      )
    })
  }, [result, search, onlyNonEmpty])

  const grouped = useMemo(() => {
    const map = new Map<JunkCategoryId, JunkTargetResult[]>()
    for (const cat of Object.keys(CATEGORY_META) as JunkCategoryId[]) map.set(cat, [])
    for (const t of filteredTargets) {
      map.get(t.category)?.push(t)
    }
    return map
  }, [filteredTargets])

  const selectedStats = useMemo(() => {
    if (!result) return { count: 0, bytes: 0, files: 0 }
    let count = 0
    let bytes = 0
    let files = 0
    for (const t of result.targets) {
      if (selectedIds.has(t.id)) {
        count++
        bytes += t.sizeBytes
        files += t.fileCount
      }
    }
    return { count, bytes, files }
  }, [result, selectedIds])

  const toggleTarget = (id: string): void => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const selectPreset = (preset: 'safe' | 'all' | 'none'): void => {
    if (!result) return
    if (preset === 'none') {
      setSelectedIds(new Set())
      return
    }
    const next = new Set<string>()
    for (const t of result.targets) {
      if (t.sizeBytes === 0 && !t.specialAction) continue
      if (preset === 'all' || (preset === 'safe' && t.risk === 'safe')) {
        next.add(t.id)
      }
    }
    setSelectedIds(next)
  }

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Junk & App Caches"
        subtitle={
          result
            ? `Scanned ${result.targets.length} Windows & application targets in ${formatDuration(result.durationMs)} · ${formatBytes(result.totalBytes)} found`
            : 'Reclaim gigabytes of regenerable temporary files, shader caches, browser bloat, and developer stores.'
        }
        actions={
          <>
            <ModeSelector value={mode} onChange={setMode} />
            <Button variant="secondary" onClick={onScan} loading={scanning} disabled={cleaning}>
              <RefreshCw className="w-3.5 h-3.5" />
              {result ? 'Re-scan' : 'Scan Targets'}
            </Button>
            <Button
              variant="primary"
              disabled={selectedStats.count === 0 || scanning}
              loading={cleaning}
              onClick={() => onClean(Array.from(selectedIds), mode, selectedStats.bytes)}
            >
              <Trash2 className="w-3.5 h-3.5" />
              {dryRun
                ? `Simulate (${formatBytes(selectedStats.bytes)})`
                : `Clean Selected (${formatBytes(selectedStats.bytes)})`}
            </Button>
          </>
        }
      />

      {!result && scanning && (
        <LoadingPlaceholderCard
          title="Scanning Windows & application cache targets..."
          subtitle="Measuring temporary folders, GPU shader caches, browser profiles, creative & developer stores."
        />
      )}

      {!result && !scanning && (
        <EmptyState
          icon={<Sparkles className="w-5 h-5" />}
          title="Ready to inspect 40+ Windows & app cache zones"
          description="Scans temporary directories, Recycle Bin, Windows Update downloads, GPU shader caches, all browser profiles, Discord/Spotify/Adobe/Unity caches, and npm/pip/NuGet/Cargo/Gradle stores."
          action={
            <Button variant="primary" onClick={onScan}>
              Start Junk & Cache Scan
            </Button>
          }
        />
      )}

      {result && (
        <>
          {/* Filter & Preset Toolbar */}
          <SurfaceCard className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 flex-1 min-w-[240px]">
              <div className="relative flex-1 max-w-[340px]">
                <Search className="w-3.5 h-3.5 text-[#a6a6a1] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter targets or paths..."
                  className="w-full h-8 bg-[#0a0a09] border border-[#2a2a27] rounded-[6px] pl-8 pr-3 text-[13px] text-[#faf8f9] placeholder:text-[#757570]"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-[12px] text-[#d6d6d5] cursor-pointer select-none">
                <input
                  type="checkbox"
                  className="scu-check"
                  checked={onlyNonEmpty}
                  onChange={(e) => setOnlyNonEmpty(e.target.checked)}
                />
                <span>Hide empty targets</span>
              </label>
            </div>

            <div className="flex items-center gap-2 text-[12px]">
              <Filter className="w-3.5 h-3.5 text-[#a6a6a1]" />
              <Button variant="ghost" size="sm" onClick={() => selectPreset('safe')}>
                Select Safe Only
              </Button>
              <Button variant="ghost" size="sm" onClick={() => selectPreset('all')}>
                Select All
              </Button>
              <Button variant="ghost" size="sm" onClick={() => selectPreset('none')}>
                Clear
              </Button>
              <span className="pl-2 border-l border-[#232321] text-[#f0c45a] tabular-nums font-medium">
                {selectedStats.count} selected · {formatBytes(selectedStats.bytes)}
              </span>
            </div>
          </SurfaceCard>

          {/* Categorized Groups */}
          <div className="space-y-4">
            {(Object.keys(CATEGORY_META) as JunkCategoryId[]).map((catId) => {
              const items = grouped.get(catId) ?? []
              if (items.length === 0) return null
              const catBytes = items.reduce((s, i) => s + i.sizeBytes, 0)
              const collapsed = collapsedCats.has(catId)
              const meta = CATEGORY_META[catId]

              return (
                <SurfaceCard key={catId}>
                  <button
                    onClick={() =>
                      setCollapsedCats((prev) => {
                        const next = new Set(prev)
                        if (next.has(catId)) next.delete(catId)
                        else next.add(catId)
                        return next
                      })
                    }
                    className="w-full px-4 py-3 bg-[#151613] border-b border-[#232321] flex items-center justify-between gap-4 hover:bg-[#191a17] transition-colors cursor-pointer text-left"
                  >
                    <div className="flex items-center gap-2.5">
                      {collapsed ? (
                        <ChevronRight className="w-4 h-4 text-[#a6a6a1]" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-[#a6a6a1]" />
                      )}
                      <div>
                        <div className="text-[14px] font-medium text-[#faf8f9]">{meta.label}</div>
                        <div className="text-[12px] text-[#a6a6a1]">{meta.description}</div>
                      </div>
                    </div>
                    <div className="text-right tabular-nums shrink-0">
                      <div className="text-[15px] font-medium text-[#faf8f9]">{formatBytes(catBytes)}</div>
                      <div className="text-[11px] text-[#a6a6a1]">{items.length} targets</div>
                    </div>
                  </button>

                  {!collapsed && (
                    <div className="divide-y divide-[#1d1e1b]">
                      {items.map((target) => {
                        const checked = selectedIds.has(target.id)
                        const expanded = expandedTargets.has(target.id)
                        return (
                          <div key={target.id} className={checked ? 'bg-[#151613]' : ''}>
                            <div className="px-4 py-3 flex items-center gap-3.5 hover:bg-[#181916] transition-colors">
                              <input
                                type="checkbox"
                                className="scu-check"
                                checked={checked}
                                onChange={() => toggleTarget(target.id)}
                              />

                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedTargets((prev) => {
                                    const next = new Set(prev)
                                    if (next.has(target.id)) next.delete(target.id)
                                    else next.add(target.id)
                                    return next
                                  })
                                }
                                className="min-w-0 flex-1 text-left cursor-pointer"
                              >
                                <div className="flex items-center gap-2.5 flex-wrap">
                                  <span className="text-[13px] font-medium text-[#faf8f9]">{target.name}</span>
                                  <RiskBadge risk={target.risk} elevated={target.requiresElevation} />
                                </div>
                                <div className="text-[12px] text-[#a6a6a1] mt-0.5">{target.description}</div>
                                {target.note && (
                                  <div className="text-[11px] text-[#f0c45a] mt-0.5">{target.note}</div>
                                )}
                              </button>

                              <div className="text-right tabular-nums shrink-0">
                                <div
                                  className={`text-[14px] font-medium ${
                                    target.sizeBytes >= 500 * 1024 * 1024 ? 'text-[#f0c45a]' : 'text-[#faf8f9]'
                                  }`}
                                >
                                  {formatBytes(target.sizeBytes)}
                                </div>
                                <div className="text-[11px] text-[#a6a6a1]">
                                  {formatCount(target.fileCount)} files
                                  {target.lockedCount > 0 ? ` · ${target.lockedCount} locked` : ''}
                                </div>
                              </div>
                            </div>

                            {expanded && (
                              <div className="px-11 pb-3.5 pt-2 bg-[#0d0e0c] border-t border-[#1d1e1b] space-y-2">
                                <div className="text-[11px] uppercase tracking-wider text-[#a6a6a1]">
                                  Matched Locations ({target.paths.length})
                                </div>
                                <div className="space-y-1 max-h-[140px] overflow-y-auto">
                                  {target.paths.map((p) => (
                                    <div key={p} className="flex items-center justify-between gap-2 text-[12px] font-mono text-[#d6d6d5]">
                                      <span className="truncate">{p}</span>
                                      {!target.specialAction && (
                                        <button
                                          onClick={() => window.systemCleaner.system.revealPath(p)}
                                          className="text-[#a6a6a1] hover:text-[#f0c45a] shrink-0 cursor-pointer"
                                          title="Open in Explorer"
                                        >
                                          <ExternalLink className="w-3.5 h-3.5" />
                                        </button>
                                      )}
                                    </div>
                                  ))}
                                </div>
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </SurfaceCard>
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
