import React, { useMemo, useState } from 'react'
import {
  Archive,
  ChevronRight,
  ExternalLink,
  File,
  Folder,
  FolderOpen,
  HardDrive,
  Layers,
  Minimize2,
  Play,
  Trash2
} from 'lucide-react'
import type { DeleteMode, DiskMapNode, DiskScanResult, DriveInfo } from '@shared/types'
import { formatBytes, formatCount, formatDuration } from '@shared/format'
import {
  Button,
  EmptyState,
  LoadingPlaceholderCard,
  ModeSelector,
  SectionHeader,
  SegmentedTabs,
  SurfaceCard
} from '../components/UiPrimitives'
import { SquarifiedTreemap } from '../components/SquarifiedTreemap'

interface DiskMapViewProps {
  drives: DriveInfo[]
  username?: string
  result: DiskScanResult | null
  scanning: boolean
  onAnalyze: (rootPath: string) => void
  onRemovePath: (targetPath: string, mode: DeleteMode, sizeBytes: number) => void
  onCompressNtfs: (folderPath: string) => void
  onAddExclusion: (path: string) => void
}

export const DiskMapView: React.FC<DiskMapViewProps> = ({
  drives,
  username,
  result,
  scanning,
  onAnalyze,
  onRemovePath,
  onCompressNtfs,
  onAddExclusion
}) => {
  const [targetPath, setTargetPath] = useState<string>(drives[0]?.root || 'C:\\')
  const quickFolders = useMemo(() => {
    if (!username) return []
    const base = `C:\\Users\\${username}`
    return [
      { label: `User Profile (${base})`, path: base },
      { label: `AppData (${base}\\AppData)`, path: `${base}\\AppData` },
      { label: `Downloads (${base}\\Downloads)`, path: `${base}\\Downloads` }
    ]
  }, [username])
  const [drillStack, setDrillStack] = useState<DiskMapNode[]>([])
  const [selectedNode, setSelectedNode] = useState<DiskMapNode | null>(null)
  const [subTab, setSubTab] = useState<'folders' | 'top-files' | 'extensions'>('folders')
  const [mode, setMode] = useState<DeleteMode>('quarantine')

  React.useEffect(() => {
    if (result) {
      setDrillStack([result.root])
      setSelectedNode(result.root.children?.[0] ?? result.root)
    }
  }, [result?.scannedAt])

  const currentNode = drillStack[drillStack.length - 1] ?? result?.root ?? null

  const sortedChildren = useMemo(() => {
    return [...(currentNode?.children ?? [])].sort((a, b) => b.sizeBytes - a.sizeBytes)
  }, [currentNode])

  const handlePickFolder = async (): Promise<void> => {
    const picked = await window.systemCleaner.system.pickFolder()
    if (picked) {
      setTargetPath(picked)
      onAnalyze(picked)
    }
  }

  const handleDrillDown = (node: DiskMapNode): void => {
    if (!node.isDir || !node.children || node.children.length === 0) return
    setDrillStack((prev) => [...prev, node])
    setSelectedNode(node.children[0] ?? node)
  }

  return (
    <div className="space-y-5">
      <SectionHeader
        title="Disk Map & Space Analyzer"
        subtitle={
          result
            ? `Mapped ${result.rootPath} in ${formatDuration(result.durationMs)} · ${formatBytes(result.totalBytes)} across ${formatCount(result.totalFiles)} files`
            : 'Visualize exact storage consumption with a parallel multi-threaded scanner and interactive squarified treemap.'
        }
        actions={
          <>
            <select
              value={targetPath}
              onChange={(e) => setTargetPath(e.target.value)}
              className="h-9 bg-[#121311] border border-[#32322f] rounded-[6px] px-3 text-[13px] text-[#faf8f9]"
            >
              {drives.map((d) => (
                <option key={d.root} value={d.root}>
                  {d.root} ({d.label} · {formatBytes(d.usedBytes)} used)
                </option>
              ))}
              {quickFolders.map((qf) => (
                <option key={qf.path} value={qf.path}>
                  {qf.label}
                </option>
              ))}
              {!drives.some((d) => d.root === targetPath) &&
                !quickFolders.some((qf) => qf.path === targetPath) && (
                  <option value={targetPath}>{targetPath}</option>
                )}
            </select>
            <Button variant="secondary" onClick={handlePickFolder} disabled={scanning}>
              <FolderOpen className="w-3.5 h-3.5" />
              Pick Folder
            </Button>
            <Button variant="primary" onClick={() => onAnalyze(targetPath)} loading={scanning}>
              <Play className="w-3.5 h-3.5 fill-current" />
              Analyze Storage
            </Button>
          </>
        }
      />

      {!result && scanning && (
        <LoadingPlaceholderCard
          title={`Mapping storage hierarchy for ${targetPath}...`}
          subtitle="Running parallel multi-threaded directory scan for treemap, largest files, and extension breakdown."
          rows={6}
        />
      )}

      {!result && !scanning && (
        <EmptyState
          icon={<Layers className="w-5 h-5" />}
          title="Locate where every gigabyte actually lives"
          description="Choose an entire drive (e.g. C:\) or a specific folder like your User Profile to build an interactive squarified treemap, extension breakdown, and Top 200 Largest Files leaderboard."
          action={
            <div className="flex items-center gap-3">
              <Button variant="primary" onClick={() => onAnalyze(targetPath)}>
                <HardDrive className="w-3.5 h-3.5" />
                Analyze {targetPath}
              </Button>
              <Button variant="secondary" onClick={handlePickFolder}>
                Browse Custom Folder
              </Button>
            </div>
          }
        />
      )}

      {result && currentNode && (
        <>
          {/* Breadcrumbs + Action Toolbar for Selected Node */}
          <SurfaceCard className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 flex-wrap text-[12px]">
              {drillStack.map((node, idx) => (
                <React.Fragment key={`${node.path}-${idx}`}>
                  {idx > 0 && <ChevronRight className="w-3.5 h-3.5 text-[#757570]" />}
                  <button
                    onClick={() => {
                      const next = drillStack.slice(0, idx + 1)
                      setDrillStack(next)
                      setSelectedNode(node)
                    }}
                    className={`px-1.5 py-0.5 rounded-[4px] cursor-pointer transition-colors ${
                      idx === drillStack.length - 1
                        ? 'text-[#f0c45a] font-medium bg-[#272216]'
                        : 'text-[#d6d6d5] hover:text-[#faf8f9]'
                    }`}
                  >
                    {node.name}
                  </button>
                </React.Fragment>
              ))}
              <span className="ml-2 text-[#a6a6a1] tabular-nums">({formatBytes(currentNode.sizeBytes)})</span>
            </div>

            {selectedNode && !selectedNode.name.startsWith('[') && (
              <div className="flex items-center gap-2 flex-wrap">
                <ModeSelector value={mode} onChange={setMode} />
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => window.systemCleaner.system.revealPath(selectedNode.path)}
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  Explorer
                </Button>
                {selectedNode.isDir && (
                  <Button variant="secondary" size="sm" onClick={() => onCompressNtfs(selectedNode.path)}>
                    <Minimize2 className="w-3.5 h-3.5" />
                    NTFS Compress
                  </Button>
                )}
                <Button variant="ghost" size="sm" onClick={() => onAddExclusion(selectedNode.path)}>
                  Exclude
                </Button>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => onRemovePath(selectedNode.path, mode, selectedNode.sizeBytes)}
                >
                  {mode === 'quarantine' ? <Archive className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
                  {mode === 'quarantine' ? 'Quarantine' : mode === 'recycle' ? 'Recycle' : 'Delete'}
                </Button>
              </div>
            )}
          </SurfaceCard>

          {/* Interactive Squarified Treemap */}
          <SquarifiedTreemap
            node={currentNode}
            selectedPath={selectedNode?.path ?? null}
            onSelect={setSelectedNode}
            onDrillDown={handleDrillDown}
          />

          {/* Selected Node Detail Strip */}
          {selectedNode && (
            <div className="px-4 py-2 bg-[#121311] border border-[#232321] rounded-[6px] flex items-center justify-between gap-4 text-[12px]">
              <div className="min-w-0 flex items-center gap-2">
                {selectedNode.isDir ? (
                  <Folder className="w-3.5 h-3.5 text-[#f0c45a] shrink-0" />
                ) : (
                  <File className="w-3.5 h-3.5 text-[#a6a6a1] shrink-0" />
                )}
                <span className="font-mono text-[#e5e5e4] truncate">{selectedNode.path}</span>
              </div>
              <div className="shrink-0 text-[#f0c45a] tabular-nums font-medium">
                {formatBytes(selectedNode.sizeBytes)} · {formatCount(selectedNode.fileCount)} files
              </div>
            </div>
          )}

          {/* Synchronized Tabs: Current Level Folders / Top 200 Files / File Extensions */}
          <div className="space-y-3">
            <SegmentedTabs
              activeId={subTab}
              onChange={(id) => setSubTab(id as typeof subTab)}
              tabs={[
                { id: 'folders', label: 'Current Level Breakdown', count: sortedChildren.length },
                { id: 'top-files', label: 'Largest Files', count: result.topFiles.length },
                { id: 'extensions', label: 'By File Type', count: result.extensions.length }
              ]}
            />

            {subTab === 'folders' && (
              <SurfaceCard className="divide-y divide-[#1d1e1b] max-h-[380px] overflow-y-auto">
                {sortedChildren.map((child, idx) => {
                  const pct = currentNode.sizeBytes > 0 ? (child.sizeBytes / currentNode.sizeBytes) * 100 : 0
                  const isSel = selectedNode?.path === child.path
                  return (
                    <div
                      key={`${child.path}-${idx}`}
                      onClick={() => setSelectedNode(child)}
                      onDoubleClick={() => handleDrillDown(child)}
                      className={`px-4 py-2.5 flex items-center gap-3.5 cursor-pointer transition-colors ${
                        isSel ? 'bg-[#1c1a14]' : 'hover:bg-[#181916]'
                      }`}
                    >
                      {child.isDir ? (
                        <Folder className="w-4 h-4 text-[#f0c45a] shrink-0" />
                      ) : (
                        <File className="w-4 h-4 text-[#a6a6a1] shrink-0" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2 text-[13px]">
                          <span className="text-[#faf8f9] font-medium truncate">{child.name}</span>
                          <span className="tabular-nums text-[#e5e5e4] shrink-0">
                            {formatBytes(child.sizeBytes)}{' '}
                            <span className="text-[#a6a6a1] text-[11px]">({pct.toFixed(1)}%)</span>
                          </span>
                        </div>
                        <div className="mt-1.5 h-1 bg-[#1e1f1c] w-full rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${idx === 0 ? 'bg-[#f0c45a]' : 'bg-[#6b6b66]'}`}
                            style={{ width: `${Math.min(100, Math.max(1, pct))}%` }}
                          />
                        </div>
                      </div>
                      {child.isDir && child.children && child.children.length > 0 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation()
                            handleDrillDown(child)
                          }}
                        >
                          Open
                        </Button>
                      )}
                    </div>
                  )
                })}
              </SurfaceCard>
            )}

            {subTab === 'top-files' && (
              <SurfaceCard className="divide-y divide-[#1d1e1b] max-h-[380px] overflow-y-auto">
                {result.topFiles.map((file) => (
                  <div
                    key={file.path}
                    onClick={() => setSelectedNode(file)}
                    className={`px-4 py-2.5 flex items-center justify-between gap-4 cursor-pointer ${
                      selectedNode?.path === file.path ? 'bg-[#1c1a14]' : 'hover:bg-[#181916]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div className="text-[13px] font-medium text-[#faf8f9] truncate">{file.name}</div>
                      <div className="text-[11px] font-mono text-[#a6a6a1] truncate">{file.path}</div>
                    </div>
                    <div className="flex items-center gap-3 shrink-0 tabular-nums">
                      <span className="text-[13px] font-medium text-[#f0c45a]">{formatBytes(file.sizeBytes)}</span>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={(e) => {
                          e.stopPropagation()
                          window.systemCleaner.system.revealPath(file.path)
                        }}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                      </Button>
                    </div>
                  </div>
                ))}
              </SurfaceCard>
            )}

            {subTab === 'extensions' && (
              <SurfaceCard className="divide-y divide-[#1d1e1b] max-h-[380px] overflow-y-auto">
                {result.extensions.map((ext, i) => {
                  const pct = result.totalBytes > 0 ? (ext.sizeBytes / result.totalBytes) * 100 : 0
                  return (
                    <div key={ext.extension} className="px-4 py-2.5 flex items-center gap-4 text-[13px]">
                      <span className="w-24 font-mono text-[#faf8f9] font-medium truncate">{ext.extension}</span>
                      <div className="flex-1 h-1.5 bg-[#1e1f1c] rounded-full overflow-hidden">
                        <div
                          className={`h-full rounded-full ${i === 0 ? 'bg-[#f0c45a]' : 'bg-[#ece8df]'}`}
                          style={{ width: `${Math.min(100, Math.max(1, pct))}%` }}
                        />
                      </div>
                      <span className="w-24 text-right tabular-nums text-[#faf8f9]">{formatBytes(ext.sizeBytes)}</span>
                      <span className="w-24 text-right tabular-nums text-[#a6a6a1] text-[12px]">
                        {formatCount(ext.fileCount)} files
                      </span>
                    </div>
                  )
                })}
              </SurfaceCard>
            )}
          </div>
        </>
      )}
    </div>
  )
}
