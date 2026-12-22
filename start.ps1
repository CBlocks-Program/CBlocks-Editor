$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot
Write-Host "CBlocks IDE を起動しています..." -ForegroundColor Cyan
python tools/serve.py --port 8765 --open
