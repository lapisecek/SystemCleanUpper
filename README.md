<p align="left">
  <img src="build/icon.svg" width="48" height="48" alt="SystemCleanUpper Mark" />
</p>

# SystemCleanUpper

**Precision Windows 10/11 system cleanup, forensic orphan reclamation, deep OS storage maintenance, and interactive disk space analyzer — built with Electron, React, TypeScript, and Worker Threads.**

SystemCleanUpper solves the classic multi-year Windows problem: gigabytes silently disappearing into hidden OS component stores, orphaned uninstalled app folders in `AppData`/`ProgramData`, unreferenced `C:\Windows\Installer` `.msi`/`.msp` patches, legacy `DriverStore` driver versions, unbounded Volume Shadow Copies, non-shrinking WSL2/Docker `.vhdx` virtual disks, GPU shader caches, developer stores, and forgotten duplicates — all surfaced inside a calm, zero-clutter Swiss-minimalist dark workspace.

---

## Key Capabilities

### 1. Junk & Application Caches (45+ Targets across 5 Categories)
- **Windows Core & System Temp**: User `%TEMP%`, `C:\Windows\Temp`, All-drive Recycle Bin, Windows Update Download Cache (`SoftwareDistribution\Download` with safe `wuauserv`/`bits` service restart), Delivery Optimization cache, Crash Dumps & BSOD Minidumps, WER error reports, CBS/DISM/Panther/Setup logs, Thumbnail & Icon caches, DirectX `D3DSCache`, UWP/MSIX `TempState`, Defender scan history, Font cache, Prefetch, extracted root setups (`C:\NVIDIA`, `C:\AMD`, `C:\Intel`, `C:\Config.Msi`), DNS flush.
- **GPU & Gaming**: NVIDIA (`DXCache`, `GLCache`, `NV_Cache`, OTA downloader), AMD (`DxCache`, `DxcCache`, `GLCache`, `VkCache`), Intel `ShaderCache`, Steam (`downloading`, `shadercache`, `httpcache`, `htmlcache`, `dumps`, `logs`), Epic Games, Battle.net, Riot, Ubisoft, EA, GOG, Minecraft.
- **Web Browsers (Auto Multi-Profile Discovery)**: Chrome, Edge, Brave, Opera, Opera GX, Vivaldi, Firefox, Zen, Waterfox, LibreWolf — cleans HTTP/Code/GPU/Service Worker caches while leaving passwords, bookmarks, and cookies untouched by default.
- **Communication, Media & Creative**: Discord (Stable/PTB/Canary), Slack, Microsoft Teams, Spotify, Telegram, Notion, Obsidian, Figma, Zoom, Adobe Media Cache & Peak Files, Unity/Unreal/Blender/OBS caches, and Apple iOS MobileSync device backups (Review tier).
- **Developer & Package Managers**: `npm`, `pnpm`, `yarn`, `bun`, `pip`, `uv`, `poetry`, `conda`, `NuGet`, `Cargo`, `Gradle`, `Maven`, `Go`, `Flutter`, `WinGet`, `Chocolatey`, `Scoop`, VS Code / Cursor / Antigravity / JetBrains caches, Playwright / Electron / Cypress caches.

### 2. 5-Layer Forensic Orphaned App Engine
- **Cross-Referenced Inventory**: Aggregates 64-bit `HKLM`, `WOW6432Node`, and `HKCU` Uninstall keys, Microsoft Store `Get-AppxPackage`, active Windows Services, running processes, and `Program Files` directories.
- **Orphaned AppData & ProgramData**: Scans `%LOCALAPPDATA%`, `%APPDATA%`, `LocalLow`, and `ProgramData` against the active inventory and a strict Core OS/Vendor whitelist — surfacing abandoned folders with size, file count, untouched age, and confidence ratings (`High` / `Medium` / `Review`).
- **`C:\Windows\Installer` COM API Orphan Audit**: Uses Microsoft's official `WindowsInstaller.Installer` COM API + `Installer\UserData` `LocalPackage` registry whitelist to isolate unreferenced `.msi`/`.msp` patch files with Quarantine-first recovery.
- **Installed Apps & Deep Uninstaller**: Ranks installed software by **combined footprint (Install size + matched AppData)** and launches native uninstallers cleanly.
- **Broken Uninstall Registry Keys**: Detects dead Uninstall entries pointing to missing binaries and automatically exports `.reg` backups before removal.

### 3. Deep System & Hidden OS Sinks
- **WinSxS Component Store**: Official `DISM /AnalyzeComponentStore`, safe `StartComponentCleanup`, and deep `/ResetBase` cleanup.
- **Volume Shadow Copies (VSS)**: Inspects hidden `System Volume Information` storage, creates System Restore checkpoints, purges snapshots, and caps max shadow storage (`5 GB` / `10 GB` / `20 GB` / `5%`).
- **DriverStore Legacy Driver Cleaner**: Cross-references `pnputil /enum-drivers` + `DriverStore\FileRepository` sizes against active `Win32_PnPSignedDriver` instances — locking active drivers and purging only superseded legacy packages.
- **Hibernation, Pagefile & CompactOS**: Real-time `hiberfil.sys` & `pagefile.sys` telemetry, `powercfg /h` controls (`Off` / `Reduced` / `Full`), and 1-click Windows **CompactOS** OS binary compression.
- **WSL2 & Docker `.vhdx` Compactor**: Automatically discovers `ext4.vhdx` and `docker_data.vhdx` disks and shrinks sparse host bloat via `wsl --shutdown` + `Optimize-VHD` / `diskpart compact vdisk`.
- **`Windows.old` / Upgrade Leftovers, Search Index (`Windows.edb`) & Event Logs**: Safe ownership removal of `$Windows.~BT` / `$Windows.~WS` / `Windows.old`, Search Index reset/rebuild, and non-critical Event Log clearing.

### 4. Parallel Disk Map & File Hunters
- **Interactive Squarified Treemap**: Multi-threaded Worker Thread filesystem walker streaming live progress into a crisp `<canvas>` treemap with breadcrumb drill-down, Top 200 Largest Files, Extension Breakdown, Explorer reveal, and **NTFS Folder Compression** (`compact /c /s`).
- **3-Stage SHA-256 Duplicate Finder**: Stage 1 exact byte size → Stage 2 partial 4 KB head+tail SHA-256 → Stage 3 full streaming SHA-256 in a dedicated Worker Thread, with Smart Auto-Select (`Keep Oldest`, `Keep Newest`, `Keep Shortest Path`).
- **Large & Old Files, Stale Dev Artifacts & Hygiene**: Hunts oversized videos/archives/ISOs, untouched `node_modules` / Rust `target` / `.next` / `.venv` / `.exe` installers, empty folder chains, and broken `.lnk` shortcuts.

### 5. Safety Guardrails, Quarantine Vault & Startup Manager
- **Quarantine Vault**: Instant same-volume move with full JSON manifest, 1-click Restore (with conflict check), and Retention Purge.
- **Dry-Run Simulation Mode**: Test any cleanup workflow without touching a single file on disk.
- **Audit Trail & Exclusions**: Full persistent log exportable to CSV/JSON + path whitelist + reversible Windows Startup Manager.

---

## Architecture

```mermaid
flowchart LR
    UI["React 19 + Tailwind v4 UI\n(Sandboxed Renderer)"] <--> PRE["Typed Preload IPC"] <--> MAIN["Electron Main Process"]
    MAIN --> GUARD["SafetyGuard\nOS Deny-List + Junction Guard"]
    MAIN --> QUAR["Quarantine Vault\nInstant Move + 1-Click Restore"]
    MAIN --> ELEV["On-Demand UAC Worker\nJSON Job Files -> PowerShell"]
    MAIN --> ENG["Engines & Worker Threads\nJunk · Orphans · Deep OS · Disk Map · SHA-256"]
```

---

## Installation

Download the latest signed/built release from the **[Releases](https://github.com/lapisecek/SystemCleanUpper/releases)** page:
- **`SystemCleanUpper-Setup-1.0.0-x64.exe`** — Standard Windows NSIS Installer (per-user by default with optional machine-wide elevation)
- **`SystemCleanUpper-Portable-1.0.0-x64.exe`** — Single-file portable executable (no installation required)

---

## Development & Building from Source

### Prerequisites
- Windows 10 or Windows 11 (x64)
- Node.js 22+ and npm 10+

### Commands
```powershell
# Install dependencies
npm install

# Generate geometric brand icons (.ico, .png, .svg)
npm run icons

# Run in development mode with HMR
npm run dev

# Strict TypeScript check
npm run typecheck

# Run full Vitest automated test suite
npm test

# Build production bundle
npm run build

# Package Windows NSIS Installer + Portable executable into dist/
npm run dist:win
```

---

## License

MIT © 2026 [lapisecek](https://github.com/lapisecek)
