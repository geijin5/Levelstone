# Packs the app for your server, from Windows PowerShell:
#   powershell -ExecutionPolicy Bypass -File deploy\scripts\package.ps1
# Makes levelstone.tgz next to the app folder (without node_modules, builds, local data or .env).
$app = Resolve-Path (Join-Path $PSScriptRoot "..\..")
$out = Join-Path (Split-Path $app -Parent) "levelstone.tgz"
$tar = Join-Path $env:SystemRoot "System32/tar.exe"   # Windows' own tar (bsdtar)
& $tar --exclude=node_modules --exclude=.next --exclude=.data --exclude=.env --exclude=deploy/.env --exclude=deploy/backups `
    --exclude=e2e/.results --exclude=e2e/.outbox --exclude=tsconfig.tsbuildinfo `
    -czf $out -C (Split-Path $app -Parent) (Split-Path $app -Leaf)
if ($LASTEXITCODE -ne 0) { Write-Error "Packing failed"; exit 1 }
Write-Output "Made $out"
Write-Output "Copy it to the server, e.g.:  scp `"$out`" root@<server-ip>:/opt/"
