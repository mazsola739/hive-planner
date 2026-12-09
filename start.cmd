@echo off
cd /d "%~dp0"
start "" http://localhost:5620
node server.js
