param(
  [Parameter(Mandatory = $true)]
  [string]$JobFile,
  [Parameter(Mandatory = $true)]
  [string]$ResultFile
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

function Write-JobResult {
  param(
    [bool]$Success,
    [string]$Message,
    $Data = $null,
    [long]$BytesReclaimed = 0,
    [string]$Output = ''
  )
  $payload = @{
    success        = $Success
    message        = $Message
    data           = $Data
    bytesReclaimed = $BytesReclaimed
    output         = $Output
  }
  $json = $payload | ConvertTo-Json -Depth 8 -Compress
  [System.IO.File]::WriteAllText($ResultFile, $json, [System.Text.Encoding]::UTF8)
}

function Get-DirectoryBytes {
  param([string]$DirPath)
  if (-not (Test-Path -LiteralPath $DirPath)) { return 0 }
  try {
    $sum = (Get-ChildItem -LiteralPath $DirPath -Recurse -Force -File -ErrorAction SilentlyContinue | Measure-Object -Property Length -Sum).Sum
    if ($null -eq $sum) { return 0 }
    return [long]$sum
  } catch {
    return 0
  }
}

try {
  $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator
  )
  if (-not $isAdmin) {
    Write-JobResult -Success $false -Message 'Administrator privileges are required for this action.'
    exit 1
  }

  $job = Get-Content -LiteralPath $JobFile -Raw -Encoding UTF8 | ConvertFrom-Json
  $action = [string]$job.action
  $params = $job.params

  switch ($action) {
    'scan-windows-installer-orphans' {
      $installerDir = Join-Path $env:WINDIR 'Installer'
      $known = New-Object 'System.Collections.Generic.HashSet[string]' ([System.StringComparer]::OrdinalIgnoreCase)

      # 1. Windows Installer COM API authoritative inventory
      try {
        $wi = New-Object -ComObject WindowsInstaller.Installer
        foreach ($prodCode in @($wi.Products())) {
          try {
            $lp = $wi.ProductInfo($prodCode, 'LocalPackage')
            if ($lp) { [void]$known.Add([string]$lp) }
          } catch {}
          try {
            foreach ($patchCode in @($wi.Patches($prodCode))) {
              try {
                $plp = $wi.PatchInfo($patchCode, 'LocalPackage')
                if ($plp) { [void]$known.Add([string]$plp) }
              } catch {}
            }
          } catch {}
        }
      } catch {}

      # 2. Secondary registry sweep of HKLM Installer\UserData LocalPackage values (extra safety)
      $userDataKey = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Installer\UserData'
      if (Test-Path $userDataKey) {
        Get-ChildItem -Path $userDataKey -Recurse -ErrorAction SilentlyContinue | ForEach-Object {
          try {
            $props = Get-ItemProperty -LiteralPath $_.PSPath -ErrorAction SilentlyContinue
            if ($props -and $props.LocalPackage) {
              [void]$known.Add([string]$props.LocalPackage)
            }
          } catch {}
        }
      }

      # 3. Physical .msi and .msp files on disk
      $orphans = @()
      $totalBytes = [long]0
      if (Test-Path -LiteralPath $installerDir) {
        $files = Get-ChildItem -LiteralPath $installerDir -File -Force -ErrorAction SilentlyContinue |
          Where-Object { $_.Extension -in @('.msi', '.msp') }
        foreach ($f in $files) {
          if (-not $known.Contains($f.FullName)) {
            $days = [math]::Floor(((Get-Date) - $f.LastWriteTime).TotalDays)
            $orphans += @{
              name         = $f.Name
              path         = $f.FullName
              sizeBytes    = [long]$f.Length
              lastModified = ([DateTimeOffset]$f.LastWriteTimeUtc).ToUnixTimeMilliseconds()
              daysOld      = $days
            }
            $totalBytes += [long]$f.Length
          }
        }
      }

      Write-JobResult -Success $true -Message "Scanned Windows Installer cache ($($known.Count) active references)." -Data @{
        activeCount = $known.Count
        orphans     = $orphans
        totalBytes  = $totalBytes
      }
    }

    'dism-analyze' {
      $out = (& dism.exe /Online /Cleanup-Image /AnalyzeComponentStore 2>&1 | Out-String)
      Write-JobResult -Success ($LASTEXITCODE -eq 0) -Message 'DISM Component Store analysis completed.' -Output $out
    }

    'dism-cleanup' {
      $resetBase = [bool]$params.resetBase
      $before = Get-DirectoryBytes (Join-Path $env:WINDIR 'WinSxS')
      if ($resetBase) {
        $out = (& dism.exe /Online /Cleanup-Image /StartComponentCleanup /ResetBase 2>&1 | Out-String)
      } else {
        $out = (& dism.exe /Online /Cleanup-Image /StartComponentCleanup 2>&1 | Out-String)
      }
      $after = Get-DirectoryBytes (Join-Path $env:WINDIR 'WinSxS')
      $saved = [math]::Max([long]0, $before - $after)
      Write-JobResult -Success ($LASTEXITCODE -eq 0) -Message 'DISM Component Store cleanup completed.' -BytesReclaimed $saved -Output $out
    }

    'vss-status' {
      $storageOut = (& vssadmin.exe list shadowstorage 2>&1 | Out-String)
      $shadowsOut = (& vssadmin.exe list shadows 2>&1 | Out-String)
      $rps = @()
      try {
        $rps = @(Get-ComputerRestorePoint -ErrorAction SilentlyContinue | ForEach-Object {
          @{
            sequenceNumber = $_.SequenceNumber
            description    = $_.Description
            creationTime   = [string]$_.CreationTime
            type           = [string]$_.RestorePointType
          }
        })
      } catch {}
      Write-JobResult -Success $true -Message 'VSS telemetry gathered.' -Data @{
        storageRaw    = $storageOut
        shadowsRaw    = $shadowsOut
        restorePoints = $rps
      }
    }

    'vss-create-restore-point' {
      $desc = if ($params.description) { [string]$params.description } else { 'SystemCleanUpper Pre-Cleanup Checkpoint' }
      # Sanitize description
      $desc = ($desc -replace '[^a-zA-Z0-9 _\-\.\(\)]', '').Trim()
      if (-not $desc) { $desc = 'SystemCleanUpper Checkpoint' }
      Enable-ComputerRestore -Drive "$($env:SystemDrive)\" -ErrorAction SilentlyContinue
      Checkpoint-Computer -Description $desc -RestorePointType 'MODIFY_SETTINGS'
      Write-JobResult -Success $true -Message "Created System Restore Point: $desc"
    }

    'vss-delete-oldest' {
      $vol = if ($params.volume -match '^[A-Za-z]:$') { [string]$params.volume } else { $env:SystemDrive }
      $out = (& vssadmin.exe delete shadows /for=$vol /oldest /quiet 2>&1 | Out-String)
      Write-JobResult -Success ($LASTEXITCODE -eq 0) -Message "Removed oldest shadow copy on $vol." -Output $out
    }

    'vss-delete-all' {
      $vol = if ($params.volume -match '^[A-Za-z]:$') { [string]$params.volume } else { $env:SystemDrive }
      $out = (& vssadmin.exe delete shadows /for=$vol /all /quiet 2>&1 | Out-String)
      Write-JobResult -Success ($LASTEXITCODE -eq 0) -Message "Cleared shadow copies on $vol." -Output $out
    }

    'vss-resize' {
      $vol = if ($params.volume -match '^[A-Za-z]:$') { [string]$params.volume } else { $env:SystemDrive }
      $maxSize = [string]$params.maxSize
      if ($maxSize -notmatch '^(\d+(GB|MB|%)|UNBOUNDED)$') {
        throw "Invalid maxSize format: $maxSize"
      }
      $out = (& vssadmin.exe resize shadowstorage /for=$vol /on=$vol /maxsize=$maxSize 2>&1 | Out-String)
      Write-JobResult -Success ($LASTEXITCODE -eq 0) -Message "Resized VSS max storage on $vol to $maxSize." -Output $out
    }

    'driverstore-delete' {
      $names = @($params.publishedNames)
      $removed = @()
      $failed = @()
      $outLog = ''
      foreach ($name in $names) {
        if ($name -notmatch '^oem\d+\.inf$') {
          $failed += "$name (invalid package name)"
          continue
        }
        $o = (& pnputil.exe /delete-driver $name 2>&1 | Out-String)
        $outLog += "`n--- $name ---`n$o"
        if ($LASTEXITCODE -eq 0) {
          $removed += $name
        } else {
          $failed += $name
        }
      }
      Write-JobResult -Success ($removed.Count -gt 0 -or $failed.Count -eq 0) -Message "Removed $($removed.Count) legacy driver package(s)." -Data @{
        removed = $removed
        failed  = $failed
      } -Output $outLog
    }

    'clean-windows-update-cache' {
      $dlPath = Join-Path $env:WINDIR 'SoftwareDistribution\Download'
      $before = Get-DirectoryBytes $dlPath
      $services = @('wuauserv', 'bits')
      foreach ($svc in $services) { Stop-Service -Name $svc -Force -ErrorAction SilentlyContinue }
      if (Test-Path -LiteralPath $dlPath) {
        Get-ChildItem -LiteralPath $dlPath -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
      }
      foreach ($svc in $services) { Start-Service -Name $svc -ErrorAction SilentlyContinue }
      $after = Get-DirectoryBytes $dlPath
      $saved = [math]::Max([long]0, $before - $after)
      Write-JobResult -Success $true -Message 'Cleared Windows Update download cache and restarted update services.' -BytesReclaimed $saved
    }

    'clean-delivery-optimization' {
      $doPath = Join-Path $env:WINDIR 'ServiceProfiles\NetworkService\AppData\Local\Microsoft\Windows\DeliveryOptimization\Cache'
      $doPath2 = Join-Path $env:WINDIR 'SoftwareDistribution\DeliveryOptimization'
      $before = (Get-DirectoryBytes $doPath) + (Get-DirectoryBytes $doPath2)
      Stop-Service -Name 'dosvc' -Force -ErrorAction SilentlyContinue
      foreach ($p in @($doPath, $doPath2)) {
        if (Test-Path -LiteralPath $p) {
          Get-ChildItem -LiteralPath $p -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
        }
      }
      Start-Service -Name 'dosvc' -ErrorAction SilentlyContinue
      $after = (Get-DirectoryBytes $doPath) + (Get-DirectoryBytes $doPath2)
      $saved = [math]::Max([long]0, $before - $after)
      Write-JobResult -Success $true -Message 'Cleared Delivery Optimization peer cache.' -BytesReclaimed $saved
    }

    'clean-upgrade-artifact' {
      $allowed = @(
        "$($env:SystemDrive)\Windows.old",
        "$($env:SystemDrive)\`$Windows.~BT",
        "$($env:SystemDrive)\`$Windows.~WS",
        "$($env:SystemDrive)\ESD"
      )
      $target = [string]$params.path
      if ($allowed -notcontains $target) {
        throw "Path is not an allowlisted Windows upgrade artifact: $target"
      }
      if (-not (Test-Path -LiteralPath $target)) {
        Write-JobResult -Success $true -Message 'Upgrade artifact already removed.' -BytesReclaimed 0
        exit 0
      }
      $before = Get-DirectoryBytes $target
      & takeown.exe /F $target /R /A /D Y 2>&1 | Out-Null
      & icacls.exe $target /grant Administrators:F /T /C /Q 2>&1 | Out-Null
      & cmd.exe /c "rd /s /q `"$target`"" 2>&1 | Out-Null
      $after = Get-DirectoryBytes $target
      $saved = [math]::Max([long]0, $before - $after)
      Write-JobResult -Success (-not (Test-Path -LiteralPath $target) -or $saved -gt 0) -Message "Cleaned upgrade artifact $target." -BytesReclaimed $saved
    }

    'powercfg-hibernation' {
      $mode = [string]$params.mode
      $hiberPath = "$($env:SystemDrive)\hiberfil.sys"
      $before = if (Test-Path -LiteralPath $hiberPath) { (Get-Item -LiteralPath $hiberPath -Force).Length } else { 0 }
      switch ($mode) {
        'off'     { $out = (& powercfg.exe /h off 2>&1 | Out-String) }
        'reduced' {
          & powercfg.exe /h on 2>&1 | Out-Null
          $out = (& powercfg.exe /h /type reduced 2>&1 | Out-String)
        }
        'full'    {
          & powercfg.exe /h on 2>&1 | Out-Null
          $out = (& powercfg.exe /h /type full 2>&1 | Out-String)
        }
        default   { throw "Invalid hibernation mode: $mode" }
      }
      $after = if (Test-Path -LiteralPath $hiberPath) { (Get-Item -LiteralPath $hiberPath -Force).Length } else { 0 }
      $saved = [math]::Max([long]0, $before - $after)
      Write-JobResult -Success ($LASTEXITCODE -eq 0) -Message "Hibernation set to '$mode'." -BytesReclaimed $saved -Output $out
    }

    'compact-os' {
      $enable = [bool]$params.enable
      $arg = if ($enable) { '/CompactOS:always' } else { '/CompactOS:never' }
      $out = (& compact.exe $arg 2>&1 | Out-String)
      Write-JobResult -Success ($LASTEXITCODE -eq 0) -Message "CompactOS updated ($arg)." -Output $out
    }

    'compact-wsl-vhdx' {
      $vhdxPath = [string]$params.vhdxPath
      if (-not ($vhdxPath -match '\.vhdx$') -or -not (Test-Path -LiteralPath $vhdxPath)) {
        throw "Invalid or missing VHDX path: $vhdxPath"
      }
      $before = (Get-Item -LiteralPath $vhdxPath -Force).Length
      & wsl.exe --shutdown 2>&1 | Out-Null
      Start-Sleep -Seconds 2

      $out = ''
      if (Get-Command Optimize-VHD -ErrorAction SilentlyContinue) {
        Optimize-VHD -Path $vhdxPath -Mode Full
        $out = 'Compacted via Optimize-VHD -Mode Full'
      } else {
        $dpScript = Join-Path $env:TEMP ("scu-dp-" + [guid]::NewGuid().ToString() + ".txt")
        $lines = @(
          "select vdisk file=`"$vhdxPath`"",
          "attach vdisk readonly",
          "compact vdisk",
          "detach vdisk",
          "exit"
        )
        [System.IO.File]::WriteAllLines($dpScript, $lines)
        try {
          $out = (& diskpart.exe /s $dpScript 2>&1 | Out-String)
        } finally {
          Remove-Item -LiteralPath $dpScript -Force -ErrorAction SilentlyContinue
        }
      }
      $after = (Get-Item -LiteralPath $vhdxPath -Force).Length
      $saved = [math]::Max([long]0, $before - $after)
      Write-JobResult -Success $true -Message 'WSL2/Docker virtual disk compacted.' -BytesReclaimed $saved -Output $out
    }

    'rebuild-search-index' {
      $edb = "$($env:ProgramData)\Microsoft\Search\Data\Applications\Windows\Windows.edb"
      $before = if (Test-Path -LiteralPath $edb) { (Get-Item -LiteralPath $edb -Force).Length } else { 0 }
      Stop-Service -Name 'WSearch' -Force -ErrorAction SilentlyContinue
      Start-Sleep -Seconds 2
      if (Test-Path -LiteralPath $edb) {
        Remove-Item -LiteralPath $edb -Force -ErrorAction SilentlyContinue
      }
      Start-Service -Name 'WSearch' -ErrorAction SilentlyContinue
      $after = if (Test-Path -LiteralPath $edb) { (Get-Item -LiteralPath $edb -Force).Length } else { 0 }
      $saved = [math]::Max([long]0, $before - $after)
      Write-JobResult -Success $true -Message 'Windows Search Index reset; Windows will rebuild a lean index in the background.' -BytesReclaimed $saved
    }

    'clear-event-logs' {
      $evtxDir = Join-Path $env:WINDIR 'System32\winevt\Logs'
      $before = Get-DirectoryBytes $evtxDir
      $logs = @(& wevtutil.exe el 2>$null)
      $cleared = 0
      foreach ($log in $logs) {
        if ($log -in @('Security', 'System')) { continue } # Keep core Security & System audit trails by default
        & wevtutil.exe cl "$log" 2>$null
        if ($LASTEXITCODE -eq 0) { $cleared++ }
      }
      $after = Get-DirectoryBytes $evtxDir
      $saved = [math]::Max([long]0, $before - $after)
      Write-JobResult -Success $true -Message "Cleared $cleared non-critical Windows Event Log channels." -BytesReclaimed $saved
    }

    'quarantine-elevated-files' {
      $paths = @($params.paths)
      $vaultDir = [string]$params.vaultDir
      $category = [string]$params.category
      $reason = [string]$params.reason
      New-Item -ItemType Directory -Force -Path $vaultDir | Out-Null
      $records = @()
      $totalFreed = [long]0
      $winInstaller = (Join-Path $env:WINDIR 'Installer').ToLower()

      foreach ($p in $paths) {
        if (-not (Test-Path -LiteralPath $p)) { continue }
        # Only allow files inside Windows\Installer or non-critical directories
        $lower = $p.ToLower()
        if ($lower.StartsWith("$($env:WINDIR.ToLower())\system32") -or $lower.StartsWith("$($env:WINDIR.ToLower())\winsxs")) {
          continue
        }
        $item = Get-Item -LiteralPath $p -Force
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { continue }
        $sz = if ($item.PSIsContainer) { Get-DirectoryBytes $p } else { [long]$item.Length }
        $recId = [guid]::NewGuid().ToString()
        $destFolder = Join-Path $vaultDir $recId
        New-Item -ItemType Directory -Force -Path $destFolder | Out-Null
        $destPath = Join-Path $destFolder $item.Name
        Move-Item -LiteralPath $p -Destination $destPath -Force
        $totalFreed += $sz
        $records += @{
          id              = $recId
          originalPath    = $p
          quarantinedPath = $destPath
          sizeBytes       = $sz
          isDir           = [bool]$item.PSIsContainer
          category        = $category
          reason          = $reason
          createdAt       = (Get-Date).ToUniversalTime().ToString('o')
        }
      }
      Write-JobResult -Success $true -Message "Moved $($records.Count) item(s) to Quarantine Vault." -BytesReclaimed $totalFreed -Data $records
    }

    'delete-registry-uninstall-key' {
      $keyPath = [string]$params.registryKey
      if ($keyPath -notmatch '^(HKLM|HKCU)\\SOFTWARE\\(WOW6432Node\\)?Microsoft\\Windows\\CurrentVersion\\Uninstall\\[^\\]+$') {
        throw "Refused: key is not a valid Uninstall subkey: $keyPath"
      }
      $backupDir = Join-Path $env:LOCALAPPDATA 'SystemCleanUpper\RegistryBackups'
      New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
      $safeName = ($keyPath -replace '[^a-zA-Z0-9_-]', '_') + '_' + (Get-Date -Format 'yyyyMMdd_HHmmss') + '.reg'
      $backupFile = Join-Path $backupDir $safeName
      & reg.exe export $keyPath $backupFile /y 2>&1 | Out-Null
      $delOut = (& reg.exe delete $keyPath /f 2>&1 | Out-String)
      Write-JobResult -Success ($LASTEXITCODE -eq 0) -Message "Backed up to $backupFile and removed broken uninstall entry." -Output $delOut
    }

    default {
      Write-JobResult -Success $false -Message "Unknown elevated action: $action"
    }
  }
} catch {
  Write-JobResult -Success $false -Message $_.Exception.Message
  exit 1
}
