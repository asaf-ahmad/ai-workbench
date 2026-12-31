<#
.SYNOPSIS
  Audits this machine for the Local AI Workbench and writes runtime/preflight.json.
  Read-only: it installs and changes nothing. The JSON holds no secrets or personal paths beyond the project root.
#>
[CmdletBinding()] param()
$ErrorActionPreference = 'Continue'
$root = Split-Path -Parent $PSScriptRoot
New-Item -ItemType Directory -Force (Join-Path $root 'runtime') | Out-Null

function Get-ToolVersion([string]$cmd, [string[]]$argList) {
  $c = Get-Command $cmd -ErrorAction SilentlyContinue
  if (-not $c -or $c.Source -like '*\WindowsApps\python*.exe') { return $null }
  try { (& $cmd @argList 2>&1 | Select-Object -First 1 | Out-String).Trim() } catch { 'present, version unreadable' }
}

$os = Get-CimInstance Win32_OperatingSystem; $cs = Get-CimInstance Win32_ComputerSystem; $cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$gpu = $null
if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
  $g = (nvidia-smi --query-gpu=name,memory.total,memory.free,driver_version --format=csv,noheader,nounits | Select-Object -First 1) -split ',\s*'
  $gpu = [ordered]@{ name = $g[0]; vramTotalMiB = [int]$g[1]; vramFreeMiB = [int]$g[2]; driver = $g[3] }
}
$ports = [ordered]@{}
foreach ($p in 4200, 8080, 11434, 5432) {
  $l = Get-NetTCPConnection -LocalPort $p -State Listen -ErrorAction SilentlyContinue | Select-Object -First 1
  $ports["$p"] = if ($l) { "in use: " + (Get-Process -Id $l.OwningProcess -ErrorAction SilentlyContinue).ProcessName } else { 'free' }
}
$tools = [ordered]@{
  git = Get-ToolVersion git '--version'; java = Get-ToolVersion java '-version'; node = Get-ToolVersion node '--version'
  npm = Get-ToolVersion npm.cmd '--version'; docker = Get-ToolVersion docker '--version'
  dockerCompose = Get-ToolVersion docker @('compose', 'version'); ollama = Get-ToolVersion ollama '--version'
  python = Get-ToolVersion python '--version'
}
$drive = Get-PSDrive ((Resolve-Path $root).Drive.Name)
$report = [ordered]@{
  generatedAt = (Get-Date).ToString('o')
  os = "$($os.Caption) $($os.Version) $($os.OSArchitecture)"
  cpu = "$($cpu.Name.Trim()), $($cpu.NumberOfCores) cores"
  ramGB = [math]::Round($cs.TotalPhysicalMemory / 1GB, 1)
  ramFreeGB = [math]::Round($os.FreePhysicalMemory / 1MB, 1)
  gpu = $gpu
  diskFreeGB = [math]::Round($drive.Free / 1GB)
  projectInOneDrive = [bool]($env:OneDrive -and $root -like "$env:OneDrive*")
  ports = $ports
  tools = $tools
}
$blockers = @()
if (-not $gpu) { $blockers += 'No NVIDIA GPU detected by nvidia-smi.' }
foreach ($t in 'java', 'node', 'docker', 'ollama') { if (-not $tools[$t]) { $blockers += "$t is not installed or not on PATH (open a new terminal after installing)." } }
if ($report.diskFreeGB -lt 60) { $blockers += "Only $($report.diskFreeGB) GB free; about 40-60 GB is suggested." }
$warnings = @()
# The owner chose to keep the whole project, data included, in the OneDrive-synced Desktop (decision of 22 Dec 2026).
if ($report.projectInOneDrive) { $warnings += 'Project is inside OneDrive: uploads, backups and logs under runtime/ sync to the cloud (owner accepted this).' }
if ((Get-ItemProperty HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem).LongPathsEnabled -ne 1 -and $root.Length -gt 60) { $warnings += "Windows long paths are off and the project path is $($root.Length) characters; deep dependency paths may fail." }
foreach ($k in $ports.Keys) { if ($ports[$k] -ne 'free' -and $ports[$k] -notmatch 'ollama|com.docker|wslrelay|java|node') { $blockers += "Port $k is $($ports[$k])." } }
$report.blockers = $blockers
$report.warnings = $warnings

$out = Join-Path $root 'runtime\preflight.json'
$report | ConvertTo-Json -Depth 5 | Set-Content -Encoding UTF8 $out
$report | ConvertTo-Json -Depth 5
if ($warnings.Count) { Write-Host "`nWarnings:" -ForegroundColor Cyan; $warnings | ForEach-Object { Write-Host " - $_" -ForegroundColor Cyan } }
if ($blockers.Count) { Write-Host "`nBlockers:" -ForegroundColor Yellow; $blockers | ForEach-Object { Write-Host " - $_" -ForegroundColor Yellow } } else { Write-Host "`nNo blockers." -ForegroundColor Green }
Write-Host "Saved $out"
