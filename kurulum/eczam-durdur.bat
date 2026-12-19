@echo off
setlocal
chcp 65001 >nul
rem Eczam sunucusunu durdurur (yeniden baslatma dongusu de kapanir). En cok 4 sn bekler.
if not defined PORT set "PORT=3000"
cd /d "%~dp0..\web"
if not exist data mkdir data
echo dur>data\durdur.bayrak
if errorlevel 1 goto hata
rem Sunucu bayragi onaylar; ardindan baslatici kilidi birakir (guncelleme dosyalari ezerken kilitli kalmasin).
powershell -NoProfile -Command "for ($i = 0; $i -lt 16; $i++) { $durum = Get-Content -LiteralPath 'data/durdur.bayrak' -ErrorAction SilentlyContinue; $serbest = $true; if (Test-Path -LiteralPath 'data/sunucu.kilit') { try { $f = [IO.File]::Open((Resolve-Path -LiteralPath 'data/sunucu.kilit').Path, 'Open', 'ReadWrite', 'None'); $f.Close() } catch { $serbest = $false } }; if ($durum -ne 'dur' -and $serbest) { exit 0 }; Start-Sleep -Milliseconds 250 }; exit 1"
if errorlevel 1 (
  rem Eski veya yanit vermeyen sunucu icin onceki durdurma yolu (yalniz node.exe).
  for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:":%PORT% .*LISTENING"') do (
    tasklist /fi "PID eq %%p" /nh 2>nul | findstr /i /c:"node.exe" >nul && taskkill /PID %%p /F >nul 2>&1
  )
  netstat -ano | findstr /r /c:":%PORT% .*LISTENING" >nul && goto hata
)
if not "%~1"=="sessiz" echo Eczam sunucusu durduruldu.
exit /b 0

:hata
echo Eczam sunucusu durdurulamadı.
exit /b 1
