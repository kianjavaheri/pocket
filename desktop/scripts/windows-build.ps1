# Pull the latest code, build the Windows installer and install it.
#   cd desktop; npm run update:windows
$ErrorActionPreference = 'Stop'

# npm.cmd/npx.cmd, not npm/npx: the .ps1 shims break when called from a script with arguments.
# rustup adds this folder to PATH, but terminals opened before the install don't see it.
$env:Path = "$env:USERPROFILE\.cargo\bin;$env:Path"

function Run($what) {
  & $args[0] $args[1..($args.Count - 1)]
  if ($LASTEXITCODE -ne 0) { throw "$what failed (exit $LASTEXITCODE)" }
}

if (-not (Get-Command cargo -ErrorAction SilentlyContinue)) {
  throw "Rust isn't installed. Run: winget install Rustlang.Rustup  (then open a new terminal)"
}

$root = Resolve-Path "$PSScriptRoot\..\.."
Set-Location $root

Write-Host "> Pulling latest" -ForegroundColor Cyan
Run 'git pull' git pull --ff-only

# Reinstall packages only when the lockfile changed since the last install.
foreach ($dir in 'app', 'desktop') {
  $lock = Join-Path $root "$dir\package-lock.json"
  $stamp = Join-Path $root "$dir\node_modules\.package-lock.json"
  if (-not (Test-Path $stamp) -or (Get-Item $lock).LastWriteTime -gt (Get-Item $stamp).LastWriteTime) {
    Write-Host "> Installing packages in $dir" -ForegroundColor Cyan
    Push-Location (Join-Path $root $dir)
    Run "npm ci ($dir)" npm.cmd ci
    Pop-Location
  }
}

Write-Host "> Building installer" -ForegroundColor Cyan
Set-Location (Join-Path $root 'desktop')
Run 'tauri build' npx.cmd tauri build --bundles nsis

$installer = Get-ChildItem 'src-tauri\target\release\bundle\nsis\*-setup.exe' |
  Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $installer) { throw "No installer found in src-tauri\target\release\bundle\nsis" }
Write-Host "> Installing $($installer.Name)" -ForegroundColor Cyan
Get-Process Pocket, Orbit, pocket-desktop -ErrorAction SilentlyContinue | Stop-Process
Start-Process $installer.FullName -ArgumentList '/S' -Wait
# The app was called Orbit for a while: take that copy off. Settings and songs are shared and stay.
$old = "$env:LOCALAPPDATA\Orbit\uninstall.exe"
if (Test-Path $old) { Start-Process $old -ArgumentList '/S' -Wait }
$exe = "$env:LOCALAPPDATA\Pocket\Pocket.exe"
if (Test-Path $exe) { Start-Process $exe }
Write-Host "Done." -ForegroundColor Green
