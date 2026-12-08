@echo off
chcp 65001 >nul
title Topic & Copy Studio
cd /d "%~dp0"
echo 正在启动本地选题与文案工作台 (http://127.0.0.1:3888)...
start "" "http://127.0.0.1:3888"
node server.mjs
pause
