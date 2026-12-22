@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo CBlocks IDE を起動しています...
python tools\serve.py --port 8765 --open
if errorlevel 1 (
  echo Python 3 が見つからないか起動に失敗しました。
  pause
)
