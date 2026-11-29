export type NavSection =
  | 'overview'
  | 'junk'
  | 'orphans'
  | 'deep-system'
  | 'disk-map'
  | 'hunters'
  | 'quarantine'
  | 'settings'

export type RiskTier = 'safe' | 'moderate' | 'elevated'
export type DeleteMode = 'quarantine' | 'recycle' | 'permanent'
export type ConfidenceLevel = 'high' | 'medium' | 'review'

export interface DriveInfo {
  letter: string
  root: string
  label: string
  fileSystem: string
  mediaType: 'NVMe' | 'SSD' | 'HDD' | 'Unknown'
  totalBytes: number
  usedBytes: number
  freeBytes: number
  usedPercent: number
}

export interface SystemOverview {
  hostname: string
  username: string
  osVersion: string
  osBuild: string
  totalMemoryBytes: number
  isElevated: boolean
  drives: DriveInfo[]
  lifetimeReclaimedBytes: number
  lifetimeItemsCleaned: number
  quarantineCount: number
  quarantineBytes: number
  lastScanTimestamp: string | null
}

export type JunkCategoryId =
  | 'windows-core'
  | 'gpu-gaming'
  | 'browsers'
  | 'apps-creative'
  | 'developer'

export interface JunkItemDetail {
  path: string
  sizeBytes: number
  isDir: boolean
  modifiedAt: number
}

export interface JunkTargetResult {
  id: string
  category: JunkCategoryId
  name: string
  description: string
  risk: RiskTier
  requiresElevation: boolean
  selectedByDefault: boolean
  sizeBytes: number
  fileCount: number
  paths: string[]
  sampleItems: JunkItemDetail[]
  lockedCount: number
  note?: string
  specialAction?: 'recycle-bin' | 'dns-flush' | 'windows-update-cache' | 'delivery-optimization'
}

export interface JunkScanResult {
  scannedAt: string
  durationMs: number
  totalBytes: number
  totalFiles: number
  safeBytes: number
  moderateBytes: number
  elevatedBytes: number
  targets: JunkTargetResult[]
}

export type OrphanSourceType =
  | 'appdata-local'
  | 'appdata-roaming'
  | 'appdata-locallow'
  | 'programdata'
  | 'programfiles'
  | 'windows-installer'
  | 'registry-uninstall'

export interface OrphanItem {
  id: string
  name: string
  path: string
  source: OrphanSourceType
  sizeBytes: number
  fileCount: number
  lastModifiedAt: number
  daysSinceModified: number
  confidence: ConfidenceLevel
  reason: string
  requiresElevation: boolean
  registryKey?: string
  displayName?: string
  publisher?: string
}

export interface InstalledAppEntry {
  id: string
  displayName: string
  publisher: string
  version: string
  installDate: string
  installLocation: string
  uninstallString: string
  quietUninstallString?: string
  registryKey: string
  estimatedSizeBytes: number
  appDataPaths: string[]
  appDataSizeBytes: number
  totalFootprintBytes: number
  isBroken: boolean
}

export interface OrphanScanResult {
  scannedAt: string
  durationMs: number
  orphans: OrphanItem[]
  installerOrphans: OrphanItem[]
  brokenRegistryKeys: OrphanItem[]
  installedApps: InstalledAppEntry[]
  totalOrphanBytes: number
  installerOrphanBytes: number
  installerScanSkippedReason?: string
}

export interface WinSxSStatus {
  analyzed: boolean
  actualSizeBytes: number | null
  sharedWithWindowsBytes: number | null
  backupsAndDisabledBytes: number | null
  cacheAndTempBytes: number | null
  reclaimablePackages: number | null
  cleanupRecommended: boolean | null
  rawSummary: string
  requiresElevation?: boolean
}

export interface VssVolumeInfo {
  volume: string
  usedBytes: number
  allocatedBytes: number
  maxBytes: number | null
  maxUnbounded: boolean
}

export interface VssShadowItem {
  id: string
  volume: string
  createdAt: string
  originatingMachine: string
}

export interface VssStatus {
  available: boolean
  requiresElevation: boolean
  totalUsedBytes: number
  volumes: VssVolumeInfo[]
  shadows: VssShadowItem[]
  error?: string
}

export interface DriverPackageInfo {
  publishedName: string
  originalName: string
  provider: string
  className: string
  version: string
  date: string
  folderName: string
  folderPath: string
  sizeBytes: number
  isActive: boolean
  isSuperseded: boolean
  supersededBy?: string
}

export interface UpgradeArtifact {
  id: string
  name: string
  path: string
  sizeBytes: number
  exists: boolean
  description: string
}

export interface RootSystemFilesStatus {
  hiberfilBytes: number
  hibernationEnabled: boolean
  hibernationType: 'full' | 'reduced' | 'off' | 'unknown'
  pagefileBytes: number
  swapfileBytes: number
  compactOsEnabled: boolean | null
  compactOsRaw: string
}

export interface WslDiskInfo {
  id: string
  name: string
  path: string
  physicalBytes: number
  isDocker: boolean
}

export interface DeepSystemStatus {
  scannedAt: string
  isElevated: boolean
  winSxS: WinSxSStatus
  vss: VssStatus
  drivers: DriverPackageInfo[]
  supersededDriverBytes: number
  upgradeArtifacts: UpgradeArtifact[]
  rootFiles: RootSystemFilesStatus
  wslDisks: WslDiskInfo[]
  searchIndexPath: string
  searchIndexBytes: number
  eventLogsBytes: number
  eventLogChannelCount: number
  restorePoints: RestorePointInfo[]
}

export interface RestorePointInfo {
  sequenceNumber: number
  description: string
  creationTime: string
  type: string
}

export interface DiskMapNode {
  name: string
  path: string
  sizeBytes: number
  fileCount: number
  dirCount: number
  isDir: boolean
  extension?: string
  modifiedAt?: number
  children?: DiskMapNode[]
}

export interface ExtensionStat {
  extension: string
  sizeBytes: number
  fileCount: number
}

export interface DiskScanResult {
  rootPath: string
  scannedAt: string
  durationMs: number
  totalBytes: number
  totalFiles: number
  totalDirs: number
  skippedCount: number
  root: DiskMapNode
  topFiles: DiskMapNode[]
  extensions: ExtensionStat[]
}

export interface LargeFileEntry {
  path: string
  name: string
  extension: string
  category: 'video' | 'archive' | 'disk-image' | 'installer' | 'backup' | 'log' | 'other'
  sizeBytes: number
  modifiedAt: number
  daysOld: number
}

export interface DuplicateFileEntry {
  path: string
  name: string
  sizeBytes: number
  modifiedAt: number
}

export interface DuplicateGroup {
  hash: string
  sizeBytes: number
  wastedBytes: number
  files: DuplicateFileEntry[]
}

export interface DevArtifactEntry {
  id: string
  kind:
    | 'node_modules'
    | 'rust-target'
    | 'nextjs'
    | 'build-output'
    | 'dotnet-obj-bin'
    | 'python-cache'
    | 'python-venv'
    | 'old-installer'
  path: string
  projectName: string
  sizeBytes: number
  fileCount: number
  modifiedAt: number
  daysOld: number
}

export interface EmptyFolderEntry {
  path: string
  modifiedAt: number
}

export interface BrokenShortcutEntry {
  shortcutPath: string
  targetPath: string
  name: string
}

export interface QuarantineRecord {
  id: string
  originalPath: string
  quarantinedPath: string
  sizeBytes: number
  isDir: boolean
  category: string
  reason: string
  createdAt: string
}

export interface CleanOperationDetail {
  path: string
  status: 'cleaned' | 'quarantined' | 'recycled' | 'skipped' | 'failed' | 'dry-run' | 'scheduled-reboot'
  bytesFreed: number
  message?: string
}

export interface CleanOperationResult {
  id: string
  timestamp: string
  action: string
  mode: DeleteMode
  dryRun: boolean
  bytesReclaimed: number
  itemsProcessed: number
  itemsSkipped: number
  itemsFailed: number
  durationMs: number
  details: CleanOperationDetail[]
}

export interface AuditLogEntry {
  id: string
  timestamp: string
  action: string
  mode: DeleteMode | 'system'
  dryRun: boolean
  bytesReclaimed: number
  itemsProcessed: number
  itemsFailed: number
  durationMs: number
  summary: string
}

export interface StartupEntry {
  id: string
  name: string
  command: string
  location: 'HKCU-Run' | 'HKLM-Run' | 'HKLM-Run32' | 'Startup-User' | 'Startup-Common'
  registryPath?: string
  filePath?: string
  enabled: boolean
}

export interface AppSettings {
  exclusions: string[]
  defaultModeSafe: DeleteMode
  defaultModeModerate: DeleteMode
  dryRun: boolean
  lowSpaceAlertGb: number
  autoExpireQuarantineDays: number
  includeBrowserCookies: boolean
  minLargeFileMb: number
  staleDevArtifactDays: number
  scheduleDeleteOnReboot: boolean
}

export interface ProgressEvent {
  channel: 'junk' | 'orphans' | 'disk' | 'hunters' | 'deep' | 'clean' | 'quarantine' | 'system'
  operation?: 'scan' | 'delete' | 'quarantine' | 'recycle' | 'restore' | 'system' | 'loading'
  phase: string
  currentPath?: string
  bytesFound?: number
  bytesTotal?: number
  filesScanned?: number
  itemsTotal?: number
  percent?: number
  cancellable?: boolean
}

export interface DeepActionResult {
  success: boolean
  action: string
  message: string
  bytesReclaimed?: number
  output?: string
  requiresElevation?: boolean
  vssData?: {
    vss: VssStatus
    restorePoints: RestorePointInfo[]
  }
}
