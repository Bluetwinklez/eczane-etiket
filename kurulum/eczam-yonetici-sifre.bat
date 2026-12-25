@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
rem Sifresini unutan yoneticiye tek kullanimlik sifre verir. Yalniz bu bilgisayarda calisir; sunucu acik kalabilir.
rem Kullanici adini program sorar. Ayrinti: README.tr.md, "Yonetici sifresini unuttuysa".
set "NODE=node"
if exist "%~dp0..\node\node.exe" set "NODE=%~dp0..\node\node.exe"
cd /d "%~dp0..\web"
"%NODE%" --no-warnings=ExperimentalWarning "server\yoneticiSifreSifirla.js"
set "SONUC=%errorlevel%"
echo.
pause
exit /b %SONUC%
