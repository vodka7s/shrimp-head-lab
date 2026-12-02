@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

where node >nul 2>nul
if not errorlevel 1 (
  node serve.mjs 8000 --open
  goto :eof
)

where py >nul 2>nul
if not errorlevel 1 (
  echo 未找到 Node.js，改用 Python 3。请手动打开 http://127.0.0.1:8000/
  py -3 -m http.server 8000 --bind 127.0.0.1
  goto :eof
)

where python >nul 2>nul
if not errorlevel 1 (
  echo 未找到 Node.js，改用 Python 3。请手动打开 http://127.0.0.1:8000/
  python -m http.server 8000 --bind 127.0.0.1
  goto :eof
)

echo 未找到 Node.js 或 Python 3。
echo 直接双击 index.html 只能看界面，浏览器会阻止读取图片像素，测量不可用。
pause
