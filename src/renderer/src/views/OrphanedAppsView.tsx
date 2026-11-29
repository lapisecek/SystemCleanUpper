import React, { useMemo, useState } from 'react'
import {
  Archive,
  ExternalLink,
  FolderSearch,
  PackageX,
  RefreshCw,
  Search,
  ShieldAlert,
  Trash2,
  Wrench
} from 'lucide-react'
import type {
  ConfidenceLevel,
  DeleteMode,
  OrphanItem,
  OrphanScanResult
} from '@shared/types'
import { formatBytes, formatCount, formatDaysAgo, formatDuration } from '@shared/format'
import {
  Button,
  EmptyState,
  LoadingPlaceholderCard,
  ModeSelector,
  SectionHeader,
  SegmentedTabs,
  SurfaceCard
} from '../components/UiPrimitives'

interface OrphanedAppsViewProps {
  result: OrphanScanResult | null
  scanning: boolean
  acting: boolean
  dryRun: boolean
  onScan: (includeWindowsInstaller?: boolean) => void
  onRemoveOrphans: (
    items: OrphanItem[],
    mode: DeleteMode,
    category: string,
    allowInstaller?: boolean,
    requiresElevation?: boolean
  ) => void
  onDeleteRegistryKey: (item: OrphanItem) => void
  onLaunchUninstaller: (uninstallString: string, appName: string) => void
  onAddExclusion: (path: string) => void
}

const CONFIDENCE_STYLES: Record<ConfidenceLevel, string> = {
  high: 'text-[#8ec79b] border-[#26382b] bg-[#121c15]',
  medium: 'text-[#f0c45a] border-[#453a1d] bg-[#1e1a10]',
  review: 'text-[#d6d6d5] border-[#353532] bg-[#171815]'
}

export const OrphanedAppsView: React.FC<OrphanedAppsViewProps> = ({
  result,
  scanning,
  acting,
  dryRun,
  onScan,
  onRemoveOrphans,
  onDeleteRegistryKey,
  onLaunchUninstaller,
  onAddExclusion
}) => {
  const [tab, setTab] = useState<'appdata' | 'programdata' | 'installer' | 'installed' | 'registry'>('appdata')
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set())
  const [mode, setMode] = useState<DeleteMode>('quarantine')
  const [search, setSearch] = useState('')
  const [confidenceFilter, setConfidenceFilter] = useState<'all' | ConfidenceLevel>('all')

  React.useEffect(() => {
    setSelectedIds(new Set())
  }, [tab, result?.scannedAt])

  const appDataOrphans = useMemo(
    () => (result?.orphans ?? []).filter((o) => o.source.startsWith('appdata')),
    [result]
  )
  const programDataOrphans = useMemo(
    () => (result?.orphans ?? []).filter((o) => o.source === 'programdata' || o.source === 'programfiles'),
    [result]
  )

  const activeList = useMemo(() => {
    const q = search.trim().toLowerCase()
    const base =
      tab === 'appdata'
        ? appDataOrphans
        : tab === 'programdata'
          ? programDataOrphans
          : tab === 'installer'
            ? result?.installerOrphans ?? []
            : []
    return base.filter((item) => {
      if (confidenceFilter !== 'all' && item.confidence !== confidenceFilter) return false
      if (!q) return true
      return item.name.toLowerCase().includes(q) || item.path.toLowerCase().includes(q)
    })
  }, [tab, appDataOrphans, programDataOrphans, result, search, confidenceFilter])

  const selectedItems = useMemo(
    () => activeList.filter((i) => selectedIds.has(i.id)),
    [activeList, selectedIds]
  )
  const selectedBytes = selectedItems.reduce((s, i) => s + i.sizeBytes, 0)

  const filteredInstalled = useMemo(() => {
    const q = search.trim().toLowerCase()
    return (result?.installedApps ?? []).filter(
      (a) =>
        !q ||
        a.displayName.toLowerCase().includes(q) ||
        a.publisher.toLowerCase().includes(q) ||
        a.installLocation.toLowerCase().includes(q)
    )
  }, [result, search])

  const toggleItem = (id: string): void => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Orphaned Apps & Leftovers"
        subtitle={
          result
            ? `Cross-referenced installed software, Appx packages, and services in ${formatDuration(result.durationMs)} · ${formatBytes(result.totalOrphanBytes + result.installerOrphanBytes)} detected`
            : 'Forensic cross-reference finding leftover AppData, ProgramData, unreferenced C:\\Windows\\Installer patches, and broken registry keys.'
        }
        actions={
          <>
            {(tab === 'appdata' || tab === 'programdata' || tab === 'installer') && (
              <ModeSelector value={mode} onChange={setMode} />
            )}
            <Button variant="secondary" onClick={() => onScan(false)} loading={scanning} disabled={acting}>
              <RefreshCw className="w-3.5 h-3.5" />
              Scan Orphans
            </Button>
            {(tab === 'appdata' || tab === 'programdata' || tab === 'installer') && (
              <Button
                variant="primary"
                disabled={selectedItems.length === 0 || scanning}
                loading={acting}
                onClick={() =>
                  onRemoveOrphans(
                    selectedItems,
                    mode,
                    tab === 'installer' ? 'Windows Installer Orphans' : 'Orphaned App Leftovers',
                    tab === 'installer',
                    tab === 'installer' || tab === 'programdata'
                  )
                }
              >
                {mode === 'quarantine' ? <Archive className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
                {dryRun
                  ? `Simulate (${formatBytes(selectedBytes)})`
                  : `${mode === 'quarantine' ? 'Quarantine' : mode === 'recycle' ? 'Recycle' : 'Delete'} (${formatBytes(selectedBytes)})`}
              </Button>
            )}
          </>
        }
      />

      {!result && scanning && (
        <LoadingPlaceholderCard
          title="Cross-referencing installed software & AppData directories..."
          subtitle="Inspecting Uninstall registry hives, Appx packages, Windows services, and leftover user folders."
        />
      )}

      {!result && !scanning && (
        <EmptyState
          icon={<FolderSearch className="w-5 h-5" />}
          title="Uncover years of abandoned AppData & installer bloat"
          description="Cross-references your live Windows uninstall registry, Microsoft Store Appx inventory, running services, and Program Files against AppData (Local, Roaming, LocalLow), ProgramData, and C:\\Windows\\Installer. Defaults to Quarantine Vault for zero-regret 1-click restoration."
          action={
            <div className="flex items-center gap-3">
              <Button variant="primary" onClick={() => onScan(false)}>
                Scan AppData & Registry Orphans
              </Button>
              <Button variant="amber" onClick={() => onScan(true)}>
                Full Forensic Scan (+ C:\Windows\Installer)
              </Button>
            </div>
          }
        />
      )}

      {result && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <SegmentedTabs
              activeId={tab}
              onChange={(id) => setTab(id as typeof tab)}
              tabs={[
                { id: 'appdata', label: 'AppData Orphans', count: appDataOrphans.length },
                { id: 'programdata', label: 'ProgramData', count: programDataOrphans.length },
                { id: 'installer', label: 'Windows Installer (.msi/.msp)', count: result.installerOrphans.length },
                { id: 'installed', label: 'Installed Apps & Deep Uninstall', count: result.installedApps.length },
                { id: 'registry', label: 'Broken Uninstall Keys', count: result.brokenRegistryKeys.length }
              ]}
            />
          </div>

          {/* Search & Filter Row */}
          <SurfaceCard className="px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px] max-w-[380px]">
              <Search className="w-3.5 h-3.5 text-[#a6a6a1] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search folder name, publisher, or path..."
                className="w-full h-8 bg-[#0a0a09] border border-[#2a2a27] rounded-[6px] pl-8 pr-3 text-[13px] text-[#faf8f9] placeholder:text-[#757570]"
              />
            </div>

            {(tab === 'appdata' || tab === 'programdata' || tab === 'installer') && (
              <div className="flex items-center gap-2 text-[12px]">
                {(['all', 'high', 'medium', 'review'] as const).map((lvl) => (
                  <button
                    key={lvl}
                    onClick={() => setConfidenceFilter(lvl)}
                    className={`px-2.5 h-7 border rounded-[5px] uppercase tracking-wider text-[11px] cursor-pointer ${
                      confidenceFilter === lvl
                        ? 'border-[#f0c45a] bg-[#272216] text-[#f0c45a]'
                        : 'border-[#262623] bg-[#0e0f0d] text-[#a6a6a1] hover:text-[#faf8f9]'
                    }`}
                  >
                    {lvl}
                  </button>
                ))}
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setSelectedIds(new Set(activeList.filter((i) => i.confidence === 'high').map((i) => i.id)))}
                >
                  Select High Confidence
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setSelectedIds(new Set())}>
                  Clear
                </Button>
              </div>
            )}
          </SurfaceCard>

          {/* Special Banner for Windows Installer Tab */}
          {tab === 'installer' && (
            <SurfaceCard highlighted className="p-4 flex flex-wrap items-center justify-between gap-4">
              <div className="max-w-[740px]">
                <div className="text-[13px] font-medium text-[#f0c45a] flex items-center gap-2">
                  <ShieldAlert className="w-4 h-4" />
                  <span>C:\Windows\Installer COM API Forensic Audit (Scream-Test Recommended)</span>
                </div>
                <p className="text-[12px] text-[#d6d6d5] mt-1">
                  Uses Microsoft&apos;s official WindowsInstaller COM database + Registry LocalPackage whitelist to
                  isolate unreferenced .msi/.msp patch files. Always quarantine first and keep for 14–30 days before
                  purging.
                </p>
                {result.installerScanSkippedReason && (
                  <p className="text-[12px] text-[#a6a6a1] mt-1">{result.installerScanSkippedReason}</p>
                )}
              </div>
              <Button variant="amber" onClick={() => onScan(true)} loading={scanning}>
                Audit Windows Installer Cache (Admin)
              </Button>
            </SurfaceCard>
          )}

          {/* Orphan Items Table (AppData / ProgramData / Installer) */}
          {(tab === 'appdata' || tab === 'programdata' || tab === 'installer') && (
            <SurfaceCard>
              {activeList.length === 0 ? (
                <div className="p-10 text-center text-[13px] text-[#a6a6a1]">
                  No orphaned items match the current view or filter.
                </div>
              ) : (
                <div className="divide-y divide-[#1d1e1b]">
                  {activeList.map((item) => {
                    const checked = selectedIds.has(item.id)
                    return (
                      <div
                        key={item.id}
                        className={`px-4 py-3 flex items-center gap-3.5 hover:bg-[#181916] transition-colors ${
                          checked ? 'bg-[#161714]' : ''
                        }`}
                      >
                        <input
                          type="checkbox"
                          className="scu-check"
                          checked={checked}
                          onChange={() => toggleItem(item.id)}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-[13px] font-medium text-[#faf8f9]">{item.name}</span>
                            <span
                              className={`px-1.5 py-0.5 text-[10px] border rounded-[4px] uppercase tracking-wider ${CONFIDENCE_STYLES[item.confidence]}`}
                            >
                              {item.confidence} confidence
                            </span>
                            <span className="text-[11px] text-[#a6a6a1] border border-[#232321] rounded-[4px] px-1.5 py-0.5 uppercase">
                              {item.source}
                            </span>
                          </div>
                          <div className="text-[12px] text-[#a6a6a1] font-mono truncate mt-0.5">{item.path}</div>
                          <div className="text-[11px] text-[#8a8a85] mt-0.5">{item.reason}</div>
                        </div>

                        <div className="text-right tabular-nums shrink-0 mr-2">
                          <div
                            className={`text-[14px] font-medium ${
                              item.sizeBytes >= 250 * 1024 * 1024 ? 'text-[#f0c45a]' : 'text-[#faf8f9]'
                            }`}
                          >
                            {formatBytes(item.sizeBytes)}
                          </div>
                          <div className="text-[11px] text-[#a6a6a1]">
                            {formatCount(item.fileCount)} files · {formatDaysAgo(item.daysSinceModified)}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => window.systemCleaner.system.revealPath(item.path)}
                            title="Inspect in Explorer"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => onAddExclusion(item.path)}
                            title="Add to Exclusions (never flag again)"
                          >
                            Keep
                          </Button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </SurfaceCard>
          )}

          {/* Installed Apps & Deep Uninstaller */}
          {tab === 'installed' && (
            <SurfaceCard>
              <div className="px-4 py-2.5 bg-[#151613] border-b border-[#232321] text-[12px] text-[#a6a6a1] flex items-center justify-between">
                <span>Sorted by combined footprint (Install size + matched AppData folders)</span>
                <span>{filteredInstalled.length} installed programs</span>
              </div>
              <div className="divide-y divide-[#1d1e1b] max-h-[560px] overflow-y-auto">
                {filteredInstalled.map((app) => (
                  <div key={app.id} className="px-4 py-3 flex items-center justify-between gap-4 hover:bg-[#181916]">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-[13px] font-medium text-[#faf8f9] truncate">{app.displayName}</span>
                        {app.version && <span className="text-[11px] text-[#a6a6a1]">v{app.version}</span>}
                        {app.isBroken && (
                          <span className="text-[10px] uppercase px-1.5 py-0.5 bg-[#1c1110] text-[#f29182] border border-[#4d2722]">
                            Missing Files
                          </span>
                        )}
                      </div>
                      <div className="text-[12px] text-[#a6a6a1] truncate mt-0.5">
                        {app.publisher}
                        {app.installLocation ? ` · ${app.installLocation}` : ''}
                      </div>
                      {app.appDataPaths.length > 0 && (
                        <div className="text-[11px] text-[#f0c45a] mt-0.5 tabular-nums">
                          +{formatBytes(app.appDataSizeBytes)} across {app.appDataPaths.length} AppData folder(s)
                        </div>
                      )}
                    </div>
                    <div className="text-right tabular-nums shrink-0">
                      <div className="text-[14px] font-medium text-[#faf8f9]">
                        {app.totalFootprintBytes > 0 ? formatBytes(app.totalFootprintBytes) : '—'}
                      </div>
                      <div className="text-[11px] text-[#a6a6a1]">{app.installDate || 'Installed'}</div>
                    </div>
                    <Button
                      variant="secondary"
                      size="sm"
                      disabled={!app.uninstallString}
                      onClick={() => onLaunchUninstaller(app.uninstallString, app.displayName)}
                    >
                      <PackageX className="w-3.5 h-3.5" />
                      Uninstall
                    </Button>
                  </div>
                ))}
              </div>
            </SurfaceCard>
          )}

          {/* Broken Uninstall Registry Keys */}
          {tab === 'registry' && (
            <SurfaceCard>
              <div className="px-4 py-2.5 bg-[#151613] border-b border-[#232321] text-[12px] text-[#a6a6a1]">
                Every removal automatically exports a .reg backup to %LOCALAPPDATA%\SystemCleanUpper\RegistryBackups first.
              </div>
              {result.brokenRegistryKeys.length === 0 ? (
                <div className="p-10 text-center text-[13px] text-[#a6a6a1]">
                  No broken uninstall registry entries detected.
                </div>
              ) : (
                <div className="divide-y divide-[#1d1e1b]">
                  {result.brokenRegistryKeys.map((key) => (
                    <div key={key.id} className="px-4 py-3 flex items-center justify-between gap-4 hover:bg-[#181916]">
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-medium text-[#faf8f9]">{key.name}</div>
                        <div className="text-[11px] font-mono text-[#a6a6a1] truncate mt-0.5">{key.registryKey}</div>
                        <div className="text-[12px] text-[#8a8a85] mt-0.5">{key.reason}</div>
                      </div>
                      <Button variant="danger" size="sm" onClick={() => onDeleteRegistryKey(key)}>
                        <Wrench className="w-3.5 h-3.5" />
                        Backup & Remove Key
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </SurfaceCard>
          )}
        </>
      )}
    </div>
  )
}
