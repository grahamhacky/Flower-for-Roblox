# Installs the real setup file, checks what it does to roblox links, then uninstalls it.
$ErrorActionPreference = 'Stop'
function Check($what, $ok) { if (-not $ok) { throw "FAILED: $what" }; Write-Host "OK $what" }
function Handler($s) { (Get-ItemProperty "HKCU:\Software\Classes\$s\shell\open\command" -EA SilentlyContinue).'(default)' }
$setup = (Get-ChildItem dist\Flower-Roblox-Setup-*.exe)[0].FullName

# pretend Roblox was installed first and handles its own links
$old = '"C:\Windows\System32\notepad.exe" %1'
foreach ($s in 'roblox', 'roblox-player') {
  New-Item "HKCU:\Software\Classes\$s\shell\open\command" -Force | Out-Null
  Set-ItemProperty "HKCU:\Software\Classes\$s" 'URL Protocol' ''
  Set-ItemProperty "HKCU:\Software\Classes\$s\shell\open\command" '(default)' $old
}
Start-Process $setup '/S' -Wait
$exe = "$env:LOCALAPPDATA\Programs\Flower Roblox\Flower Roblox.exe"
if (-not (Test-Path $exe)) { $exe = "$env:LOCALAPPDATA\Programs\flower-roblox\Flower Roblox.exe" }
Check 'setup installs the app' (Test-Path $exe)
$want = (Get-Content package.json | ConvertFrom-Json).version
Check "app is version $want" ((Get-Item $exe).VersionInfo.ProductVersion -like "$want*")
Check 'desktop shortcut' (Test-Path "$([Environment]::GetFolderPath('Desktop'))\Flower Roblox.lnk")
Check 'updater knows where to look' (Select-String -Path "$(Split-Path $exe)\resources\app-update.yml" -Pattern 'Flower-for-Roblox' -Quiet)

$p = Start-Process $exe -PassThru
$log = "$env:LOCALAPPDATA\Flower Roblox\flower.log"
for ($i = 0; $i -lt 40 -and -not ((Handler 'roblox-player') -like '*Flower Roblox.exe*'); $i++) { Start-Sleep 1 }
Start-Sleep 6
Check 'app stays open' (-not $p.HasExited)
Check 'app shows a window' ((Get-Process 'Flower Roblox' | Where-Object { $_.MainWindowHandle -ne 0 }).Count -ge 1)
Check 'takes over roblox-player links' ((Handler 'roblox-player') -like '*Flower Roblox.exe*%1*')
Check 'takes over roblox links' ((Handler 'roblox') -like '*Flower Roblox.exe*%1*')
Get-Content $log
Check 'no errors in the log' (-not (Select-String -Path $log -Pattern '\[error\]' -Quiet))
Get-Process 'Flower Roblox' | Stop-Process -Force; Start-Sleep 2

# running the setup again is what an update does: links must stay with Flower
Start-Process $setup '/S --updated' -Wait; Start-Sleep 2
Check 'links survive an update' ((Handler 'roblox-player') -like '*Flower Roblox.exe*')
Get-Process 'Flower Roblox' -EA SilentlyContinue | Stop-Process -Force; Start-Sleep 1

$un = Get-ChildItem (Split-Path $exe) -Filter 'Uninstall*.exe' | Select-Object -First 1
Start-Process $un.FullName '/S' -Wait
for ($i = 0; $i -lt 30 -and (Test-Path $exe); $i++) { Start-Sleep 1 }; Start-Sleep 2
Check 'uninstall removes the app' (-not (Test-Path $exe))
Check 'roblox-player links go back to the old program' ((Handler 'roblox-player') -eq $old)
Check 'roblox links go back to the old program' ((Handler 'roblox') -eq $old)
Write-Host 'installer checks passed'
