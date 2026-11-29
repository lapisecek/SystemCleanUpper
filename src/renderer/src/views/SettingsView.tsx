import React, { useEffect, useState } from 'react'
import {
  ExternalLink,
  FolderPlus,
  Power,
  RefreshCw,
  Shield,
  ShieldCheck,
  Trash2
} from 'lucide-react'
import type { AppSettings, StartupEntry } from '@shared/types'
import { Button, ModeSelector, SectionHeader, SurfaceCard } from '../components/UiPrimitives'

interface SettingsViewProps {
  settings: AppSettings
  isElevated: boolean
  onUpdateSettings: (patch: Partial<AppSettings>) => void
  onAddExclusion: (path: string) => void
  onRemoveExclusion: (path: string) => void
  onRelaunchAdmin: () => void
  onNotify: (tone: 'success' | 'warning' | 'error' | 'info', title: string, detail?: string) => void
}

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  isElevated,
  onUpdateSettings,
  onAddExclusion,
  onRemoveExclusion,
  onRelaunchAdmin,
  onNotify
}) => {
  const [manualExclusion, setManualExclusion] = useState('')
  const [startupItems, setStartupItems] = useState<StartupEntry[]>([])
  const [loadingStartup, setLoadingStartup] = useState(false)
  const [togglingStartupId, setTogglingStartupId] = useState<string | null>(null)

  const loadStartup = async (): Promise<void> => {
    setLoadingStartup(true)
    try {
      const list = await window.systemCleaner.startup.list()
      setStartupItems(list)
    } finally {
      setLoadingStartup(false)
    }
  }

  useEffect(() => {
    loadStartup()
  }, [])

  const handleToggleStartup = async (entry: StartupEntry): Promise<void> => {
    setTogglingStartupId(entry.id)
    try {
      const res = await window.systemCleaner.startup.toggle(entry, !entry.enabled)
      if (res.success) {
        onNotify('success', 'Startup Entry Updated', res.message)
        await loadStartup()
      } else {
        onNotify('warning', 'Startup Update Failed', res.message)
      }
    } finally {
      setTogglingStartupId(null)
    }
  }

  const handlePickExclusion = async (): Promise<void> => {
    const folder = await window.systemCleaner.system.pickFolder()
    if (folder) onAddExclusion(folder)
  }

  return (
    <div className="space-y-6">
      <SectionHeader
        title="Settings, Exclusions & Startup"
        subtitle="Configure safety defaults, Dry-Run simulation, protected exclusions, elevation privileges, and Windows startup entries."
      />

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Safety & Deletion Policies */}
        <SurfaceCard className="p-5 space-y-4">
          <div className="flex items-center gap-2 text-[14px] font-medium text-[#faf8f9]">
            <ShieldCheck className="w-4 h-4 text-[#8ec79b]" />
            <span>Safety & Reclamation Policy</span>
          </div>

          <div className="space-y-3.5 text-[13px]">
            <label className="flex items-start justify-between gap-4 pb-3 border-b border-[#1e1f1c] cursor-pointer">
              <div>
                <div className="text-[#faf8f9] font-medium">Dry-Run Simulation Mode</div>
                <div className="text-[12px] text-[#a6a6a1]">
                  Preview exact cleanup reports and byte counts without modifying or deleting a single file.
                </div>
              </div>
              <input
                type="checkbox"
                className="scu-check mt-1"
                checked={settings.dryRun}
                onChange={(e) => onUpdateSettings({ dryRun: e.target.checked })}
              />
            </label>

            <div className="flex items-center justify-between gap-4 pb-3 border-b border-[#1e1f1c]">
              <div>
                <div className="text-[#faf8f9] font-medium">Default Mode — Safe Caches</div>
                <div className="text-[12px] text-[#a6a6a1]">Applied to regenerable temp & browser caches.</div>
              </div>
              <ModeSelector
                value={settings.defaultModeSafe}
                onChange={(m) => onUpdateSettings({ defaultModeSafe: m })}
              />
            </div>

            <div className="flex items-center justify-between gap-4 pb-3 border-b border-[#1e1f1c]">
              <div>
                <div className="text-[#faf8f9] font-medium">Default Mode — Orphans & Review Items</div>
                <div className="text-[12px] text-[#a6a6a1]">Quarantine recommended for 1-click Scream-Test restore.</div>
              </div>
              <ModeSelector
                value={settings.defaultModeModerate}
                onChange={(m) => onUpdateSettings({ defaultModeModerate: m })}
              />
            </div>

            <label className="flex items-start justify-between gap-4 pb-3 border-b border-[#1e1f1c] cursor-pointer">
              <div>
                <div className="text-[#faf8f9] font-medium">Include Browser Cookies in Browser Scans</div>
                <div className="text-[12px] text-[#a6a6a1]">
                  Off by default to keep you signed into websites. Enable only if you want cookies cleared.
                </div>
              </div>
              <input
                type="checkbox"
                className="scu-check mt-1"
                checked={settings.includeBrowserCookies}
                onChange={(e) => onUpdateSettings({ includeBrowserCookies: e.target.checked })}
              />
            </label>

            <div className="flex items-center justify-between gap-4">
              <div>
                <div className="text-[#faf8f9] font-medium">Quarantine Retention Threshold</div>
                <div className="text-[12px] text-[#a6a6a1]">Used by the &quot;Purge Expired&quot; vault button.</div>
              </div>
              <select
                value={settings.autoExpireQuarantineDays}
                onChange={(e) => onUpdateSettings({ autoExpireQuarantineDays: Number(e.target.value) })}
                className="h-8 bg-[#0a0a09] border border-[#32322f] rounded-[6px] px-2.5 text-[12px] text-[#faf8f9]"
              >
                <option value={7}>7 days</option>
                <option value={14}>14 days</option>
                <option value={30}>30 days</option>
                <option value={60}>60 days</option>
              </select>
            </div>
          </div>
        </SurfaceCard>

        {/* Elevation & Application Info */}
        <SurfaceCard className="p-5 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-[14px] font-medium text-[#faf8f9]">
              <Shield className="w-4 h-4 text-[#f0c45a]" />
              <span>Privilege Mode & Architecture</span>
            </div>

            <div className="bg-[#0d0e0c] border border-[#232321] rounded-[6px] p-4 space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] text-[#a6a6a1]">Current Process Privilege</span>
                <span
                  className={`px-2 py-0.5 text-[11px] uppercase tracking-wider rounded-[4px] border ${
                    isElevated
                      ? 'bg-[#121c15] text-[#8ec79b] border-[#26382b]'
                      : 'bg-[#1e1a10] text-[#f0c45a] border-[#453a1d]'
                  }`}
                >
                  {isElevated ? 'Administrator' : 'Standard User (On-Demand UAC)'}
                </span>
              </div>
              <p className="text-[12px] text-[#a6a6a1] leading-relaxed">
                SystemCleanUpper launches safely as a standard user and invokes a verified elevated helper only when
                required (WinSxS DISM, VSS, DriverStore, Windows Installer COM audit). For deep maintenance sessions
                without repeated UAC prompts, you may relaunch the session elevated.
              </p>
              {!isElevated && (
                <div className="pt-2">
                  <Button variant="amber" size="sm" onClick={onRelaunchAdmin}>
                    <Shield className="w-3.5 h-3.5" />
                    Relaunch as Administrator
                  </Button>
                </div>
              )}
            </div>
          </div>

          <div className="pt-4 border-t border-[#232321] flex items-center justify-between text-[12px] text-[#a6a6a1]">
            <div>
              <div className="text-[#faf8f9] font-medium">SystemCleanUpper v1.1.2</div>
              <div>100% Offline · Open Source (MIT) · Built by lapisecek</div>
            </div>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => window.systemCleaner.system.openExternal('https://github.com/lapisecek/SystemCleanUpper')}
            >
              GitHub
              <ExternalLink className="w-3.5 h-3.5" />
            </Button>
          </div>
        </SurfaceCard>
      </div>

      {/* Path Exclusion Whitelist */}
      <SurfaceCard className="p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-[14px] font-medium text-[#faf8f9]">Protected Exclusions (Whitelist)</h2>
            <p className="text-[12px] text-[#a6a6a1] mt-0.5">
              Paths added here are unconditionally ignored by every scanner, orphan detector, duplicate hunter, and
              cleaner.
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={handlePickExclusion}>
            <FolderPlus className="w-3.5 h-3.5" />
            Browse Folder to Exclude
          </Button>
        </div>

        <div className="flex items-center gap-2">
          <input
            type="text"
            value={manualExclusion}
            onChange={(e) => setManualExclusion(e.target.value)}
            placeholder="e.g. C:\Users\adamk\Projects\ImportantApp"
            className="flex-1 h-9 bg-[#0a0a09] border border-[#2a2a27] rounded-[6px] px-3 text-[13px] font-mono text-[#faf8f9] placeholder:text-[#757570]"
          />
          <Button
            variant="primary"
            onClick={() => {
              if (manualExclusion.trim()) {
                onAddExclusion(manualExclusion.trim())
                setManualExclusion('')
              }
            }}
          >
            Add Path
          </Button>
        </div>

        {settings.exclusions.length === 0 ? (
          <div className="text-[12px] text-[#a6a6a1] bg-[#0d0e0c] border border-[#232321] rounded-[6px] px-4 py-3">
            No custom exclusions configured. Core Windows OS directories are always automatically protected.
          </div>
        ) : (
          <div className="divide-y divide-[#1d1e1b] border border-[#232321] rounded-[6px] overflow-hidden bg-[#0d0e0c]">
            {settings.exclusions.map((p) => (
              <div key={p} className="px-3.5 py-2 flex items-center justify-between gap-3 text-[12px]">
                <span className="font-mono text-[#e5e5e4] truncate">{p}</span>
                <Button variant="ghost" size="sm" onClick={() => onRemoveExclusion(p)}>
                  <Trash2 className="w-3.5 h-3.5 text-[#e26d5c]" />
                </Button>
              </div>
            ))}
          </div>
        )}
      </SurfaceCard>

      {/* Windows Startup Items Manager */}
      <SurfaceCard className="p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <div className="flex items-center gap-2 text-[14px] font-medium text-[#faf8f9]">
              <Power className="w-4 h-4 text-[#d6d6d5]" />
              <span>Windows Startup Programs ({startupItems.length})</span>
            </div>
            <p className="text-[12px] text-[#a6a6a1] mt-0.5">
              Inspect and safely disable unnecessary login auto-launchers (disabled entries are preserved and fully
              reversible).
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={loadStartup} loading={loadingStartup}>
            <RefreshCw className="w-3.5 h-3.5" />
            Refresh
          </Button>
        </div>

        <div className="border border-[#232321] rounded-[6px] overflow-hidden divide-y divide-[#1d1e1b] max-h-[300px] overflow-y-auto bg-[#0d0e0c]">
          {loadingStartup && startupItems.length === 0 ? (
            <div className="p-4 space-y-3">
              <div className="scu-skeleton h-4 w-1/3" />
              <div className="scu-skeleton h-4 w-1/2" />
              <div className="scu-skeleton h-4 w-2/5" />
            </div>
          ) : startupItems.length === 0 ? (
            <div className="p-6 text-center text-[12px] text-[#a6a6a1]">No startup entries detected.</div>
          ) : (
            startupItems.map((item) => (
              <div key={item.id} className="px-3.5 py-2.5 flex items-center justify-between gap-4 text-[12px]">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className={item.enabled ? 'text-[#faf8f9] font-medium' : 'text-[#8a8a85] line-through'}>
                      {item.name}
                    </span>
                    <span className="text-[10px] uppercase px-1.5 py-0.25 border border-[#2a2a27] text-[#a6a6a1]">
                      {item.location}
                    </span>
                  </div>
                  <div className="font-mono text-[11px] text-[#8a8a85] truncate mt-0.5">{item.command}</div>
                </div>
                <Button
                  variant={item.enabled ? 'secondary' : 'amber'}
                  size="sm"
                  loading={togglingStartupId === item.id}
                  disabled={togglingStartupId !== null}
                  onClick={() => handleToggleStartup(item)}
                >
                  {item.enabled ? 'Disable' : 'Re-enable'}
                </Button>
              </div>
            ))
          )}
        </div>
      </SurfaceCard>
    </div>
  )
}
