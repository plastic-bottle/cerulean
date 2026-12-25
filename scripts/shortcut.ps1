# Puts a "Cerulean" shortcut on the desktop: npm run shortcut
$root = Split-Path -Parent $PSScriptRoot
$electron = Join-Path $root "node_modules\electron\dist\electron.exe"
if (-not (Test-Path $electron)) { Write-Error "Electron isn't installed here yet: run npm install first."; exit 1 }
$desktop = [Environment]::GetFolderPath("Desktop")
$path = Join-Path $desktop "Cerulean.lnk"
$shell = New-Object -ComObject WScript.Shell
$link = $shell.CreateShortcut($path)
$link.TargetPath = $electron
$link.Arguments = '"' + $root + '"'
$link.WorkingDirectory = $root
$link.IconLocation = (Join-Path $root "assets\hub.ico") + ",0"
$link.Description = "Opens Cherry, Iris, Pearl and Flame"
$link.Save()
Write-Output "Made $path"
