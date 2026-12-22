@echo off
setlocal EnableExtensions DisableDelayedExpansion
rem Eczam sunucusu: kapanirsa artan beklemeyle (1, 2, 4, 8, 16, 30 sn) yeniden baslar, 10 hizli cokusten sonra birakir.
rem Tek ornek: ikinci cift tiklama bu betigi acsa da kilit dosyasi yuzunden hemen cikar.
rem eczam-durdur.bat ile durdurulur. PORT ortam degiskeni (varsayilan 3000) saglik denetimi icindir.
cd /d "%~dp0..\web"
rem Kurulum sihirbaziyla kurulduysa programla gelen Node.js kullanilir; yoksa bilgisayardaki.
set "NODE=node"
if exist "%~dp0..\node\node.exe" set "NODE=%~dp0..\node\node.exe"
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
rem Gercek kurulum: yeni veritabani ornek verisiz acilir (var olan veritabanini etkilemez).
if not defined ECZAM_ORNEK_VERI set "ECZAM_ORNEK_VERI=0"
if not exist data mkdir data
set "CALISTI="
rem Kilit: 9 numarali yonlendirme dosyayi yazmaya kapali acik tutar; ikinci surec acamaz, surec olunce kilit kendiliginden kalkar.
( call :ana ) 9>>"data\sunucu.kilit" 2>nul
exit /b 0

:ana
set "CALISTI=1"
del data\durdur.bayrak 2>nul
set /a ardisik=0
set /a bekle=1
:dongu
for %%A in (data\sunucu.log) do if %%~zA GTR 5000000 move /y data\sunucu.log data\sunucu.log.1 >nul
echo [%date% %time%] sunucu baslatiliyor >> data\sunucu.log
call :saniye basla
"%NODE%" server\index.js >> data\sunucu.log 2>&1
call :saniye bitis
if exist data\durdur.bayrak goto son
rem Baska bir Eczam ayni portta saglikli calisiyorsa (ornegin eski surumden kalan) ikinci surec acilmaz.
curl -sf -o nul -m 2 http://localhost:%PORT%/api/health && goto zaten
set /a sure=bitis-basla
if %sure% LSS 0 set /a sure+=86400
if %sure% GEQ 60 (set /a ardisik=0) else set /a ardisik+=1
if %sure% GEQ 60 set /a bekle=1
if %ardisik% GEQ 10 goto vazgec
echo [%date% %time%] sunucu kapandi (%sure% sn calisti, art arda %ardisik%), %bekle% sn sonra yeniden baslatiliyor >> data\sunucu.log
set /a kalan=bekle
:uyku
if exist data\durdur.bayrak goto son
if %kalan% LEQ 0 goto uyandi
ping -n 2 127.0.0.1 >nul
set /a kalan-=1
goto uyku
:uyandi
set /a bekle*=2
if %bekle% GTR 30 set /a bekle=30
goto dongu
:zaten
echo [%date% %time%] sunucu zaten calisiyor (port %PORT%), ikinci surec acilmadi >> data\sunucu.log
exit /b 0
:vazgec
echo [%date% %time%] sunucu 10 kez art arda hemen kapandi; yeniden deneme birakildi. Port %PORT% baska bir programda olabilir. >> data\sunucu.log
exit /b 1
:son
del data\durdur.bayrak 2>nul
exit /b 0
:saniye
set "_t=%time: =0%"
set /a "%~1=(1%_t:~0,2%-100)*3600+(1%_t:~3,2%-100)*60+(1%_t:~6,2%-100)"
exit /b 0
