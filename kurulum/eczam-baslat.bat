@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
title Eczam
rem Oncelik: ortam, web\.env, varsayilan. Komut satirina yalnizca port adi ve sayi aktarilir.
set "ENV_DOSYA=%~dp0..\web\.env"
if defined PORT if defined HTTPS_PORT goto portVarsayilan
if not exist "%ENV_DOSYA%" goto portVarsayilan
for /f "tokens=1,2" %%A in ('powershell -NoProfile -Command "foreach ($line in [IO.File]::ReadAllLines($env:ENV_DOSYA)) { if ($line -cmatch '^\s*(PORT|HTTPS_PORT)\s*=\s*([\x22\x27]?)\s*([0-9]{1,5})\s*\2\s*(#.*)?$') { $Matches[1] + ' ' + $Matches[3] } }"') do (
  if not defined %%A set "%%A=%%B"
)
:portVarsayilan
rem Yerel degisken node ortamina sizmasin.
set "ENV_DOSYA="
if not defined PORT set "PORT=3000"
if not defined HTTPS_PORT set "HTTPS_PORT=3443"
set URL=http://localhost:%PORT%
curl -sf -o nul -m 2 %URL%/api/health && goto ac
echo Eczam sunucusu başlatılıyor...
wscript "%~dp0eczam-gizli-baslat.vbs"
set /a deneme=0
:bekle
ping -n 2 127.0.0.1 >nul
curl -sf -o nul -m 2 %URL%/api/health && goto ac
set /a deneme+=1
if %deneme% GEQ 40 goto hata
goto bekle
:ac
rem TARAYICI_ACMA=0: tarayici acilmaz (deneme betigi icin)
if "%TARAYICI_ACMA%"=="0" exit /b 0
rem HTTPS: eczanenin yerel sertifikasi bu bilgisayarda bir kez guvenilenlere eklenir (Windows onay sorar)
set CA=%~dp0..\web\data\tls\ca.crt
if exist "%CA%" if not exist "%~dp0..\web\data\tls\ca-kuruldu" (
  certutil -user -addstore Root "%CA%" >nul 2>&1 && echo.>"%~dp0..\web\data\tls\ca-kuruldu"
)
if exist "%~dp0..\web\data\tls\ca-kuruldu" (start "" https://localhost:%HTTPS_PORT%) else (start "" %URL%)
exit /b 0
:hata
echo.
echo Sunucu başlatılamadı. Ayrıntı: %~dp0..\web\data\sunucu.log
echo Bu dosyanın son satırlarını destek sohbetine gönderebilirsiniz.
pause
exit /b 1
