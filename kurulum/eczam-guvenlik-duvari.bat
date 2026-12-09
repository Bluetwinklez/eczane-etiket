@echo off
chcp 65001 >nul
rem Telefonun Eczam'a baglanabilmesi icin Windows Guvenlik Duvari'nda Eczam portlarini acar.
rem Yalnizca ayni yerel agdaki cihazlara (LocalSubnet) izin verilir; internete acilmaz.
rem Kullanim: eczam-guvenlik-duvari.bat [sessiz]   |   kaldirmak icin: eczam-guvenlik-duvari.bat kaldir
setlocal
set "PORT=3000"
set "HTTPS_PORT=3443"
if exist "%~dp0..\web\.env" (
  for /f "usebackq tokens=1,* delims==" %%a in ("%~dp0..\web\.env") do (
    if /i "%%a"=="PORT" set "PORT=%%b"
    if /i "%%a"=="HTTPS_PORT" set "HTTPS_PORT=%%b"
  )
)

set "ARG=%~1"
if not defined ARG set "ARG=ac"
rem Kaldirmada kural hic eklenmemisse yonetici onayi istenmez
if /i "%ARG%"=="kaldir" (
  netsh advfirewall firewall show rule name="Eczam (telefon baglantisi)" >nul 2>&1
  if errorlevel 1 goto :eof
)
net session >nul 2>&1
if errorlevel 1 (
  rem Yonetici izni gerekir: Windows onay penceresi acilir
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -ArgumentList '%ARG%' -Verb RunAs" >nul 2>&1
  if errorlevel 1 echo Yonetici izni verilmedi; telefon baglantisi icin izin acilamadi.
  goto :eof
)

netsh advfirewall firewall delete rule name="Eczam (telefon baglantisi)" >nul 2>&1
if /i "%~1"=="kaldir" (
  echo Eczam guvenlik duvari izni kaldirildi.
  goto :son
)
netsh advfirewall firewall add rule name="Eczam (telefon baglantisi)" dir=in action=allow protocol=TCP localport=%PORT%,%HTTPS_PORT% remoteip=localsubnet profile=any >nul
if errorlevel 1 (
  echo Izin eklenemedi. Windows Guvenlik Duvari ayarlarini kontrol edin.
) else (
  echo Telefon baglantisi icin izin verildi: TCP %PORT% ve %HTTPS_PORT%, yalnizca yerel ag.
)
:son
if /i not "%~1"=="sessiz" if /i not "%~1"=="kaldir" pause
endlocal
