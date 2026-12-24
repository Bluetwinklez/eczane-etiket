@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
rem Eczam sunucusunu durdurur (yeniden baslatma dongusu de kapanir). En cok 4 sn bekler.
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
cd /d "%~dp0..\web"
if not exist data mkdir data
echo dur>data\durdur.bayrak
if errorlevel 1 goto hata
rem Sunucu bayragi onaylar; ardindan baslatici kilidi birakir (guncelleme dosyalari ezerken kilitli kalmasin).
rem Onaylamazsa yalniz BU kurulumun sunucusu zorla kapatilir: kendi node\node.exe dosyasi ya da bu kurulumun
rem eczam-sunucu.bat betiginin actigi node. Portu kullanan baska programa dokunulmaz.
rem Yollar kisa ada cevrilip karsilastirilir (TEMP gibi 8.3 yazimli yollar da eslesir).
rem Calisan Eczam yoksa ve portta node yoksa beklenmez. Yollar komut satirina degil ortama aktarilir.
set "KURULUM=%~dp0"
powershell -NoProfile -Command "$ErrorActionPreference = 'SilentlyContinue'; $fso = New-Object -ComObject Scripting.FileSystemObject; function Kisa($y) { if ($y -and $fso.FileExists($y)) { $fso.GetFile($y).ShortPath } }; $dugum = Kisa ($env:KURULUM + '..\node\node.exe'); $bat = Kisa ($env:KURULUM + 'eczam-sunucu.bat'); function Bizim { $s = @{}; foreach ($p in @(Get-CimInstance Win32_Process -Filter 'Name=''node.exe'' OR Name=''cmd.exe''')) { $s[$p.ProcessId] = $p }; foreach ($p in $s.Values) { if ($p.Name -ne 'node.exe' -or $p.CommandLine -notmatch 'server[\\/]index\.js') { continue }; $u = $s[$p.ParentProcessId]; $yol = if ($u.Name -eq 'cmd.exe' -and $u.CreationDate -le $p.CreationDate -and $u.CommandLine -match '[A-Za-z]:\\[^\x22:]*eczam-sunucu\.bat') { $Matches[0] }; if (($dugum -and (Kisa $p.ExecutablePath) -eq $dugum) -or ($yol -and (Kisa $yol) -eq $bat)) { $p } } }; function Serbest { if (-not (Test-Path -LiteralPath 'data/sunucu.kilit')) { return $true }; try { $f = [IO.File]::Open((Resolve-Path -LiteralPath 'data/sunucu.kilit').Path, 'Open', 'ReadWrite', 'None'); $f.Close(); return $true } catch { return $false } }; if ((Serbest) -and -not @(Bizim)) { $dinleyen = @(netstat -ano) | ForEach-Object { if ($_ -match (':' + $env:PORT + ' .*LISTENING\s+(\d+)')) { Get-Process -Id $Matches[1] } }; if (-not ($dinleyen | Where-Object { $_.ProcessName -eq 'node' })) { exit 0 } }; for ($i = 0; $i -lt 16; $i++) { $durum = Get-Content -LiteralPath 'data/durdur.bayrak'; if ($durum -ne 'dur' -and (Serbest)) { exit 0 }; Start-Sleep -Milliseconds 250 }; foreach ($p in @(Bizim)) { Stop-Process -Id $p.ProcessId -Force }; for ($i = 0; $i -lt 12; $i++) { if ((Serbest) -and -not @(Bizim)) { exit 0 }; Start-Sleep -Milliseconds 250 }; exit 1"
if errorlevel 1 goto hata
if not "%~1"=="sessiz" echo Eczam sunucusu durduruldu.
exit /b 0

:hata
echo Eczam sunucusu durdurulamadı.
exit /b 1
