@echo off
chcp 65001 >nul
title Eczam Güncelle
cd /d "%~dp0.."
rem Kurulum sihirbazıyla kurulduysa (git klasörü yok) güncelleme yeni kurulum dosyasıyla yapılır.
if not exist ".git" goto sihirbaz
echo === Eczam güncelleniyor ===
echo.
echo 1/4 Sunucu durduruluyor...
call "%~dp0eczam-durdur.bat" sessiz
timeout /t 2 /nobreak >nul
echo 2/4 Veritabanı yedekleniyor...
for /f %%t in ('powershell -NoProfile -Command "Get-Date -Format yyyyMMdd-HHmmss"') do set ZAMAN=%%t
if exist web\data\eczane.db (
  if not exist web\data\yedekler mkdir web\data\yedekler
  copy /y web\data\eczane.db "web\data\yedekler\guncelleme-oncesi-%ZAMAN%.db" >nul
)
echo 3/4 Yeni sürüm alınıyor...
rem Güncelleme yalnızca resmi depodan alınır (adres değiştirilmişse durur)
set KAYNAK=
for /f "delims=" %%u in ('git remote get-url origin') do set KAYNAK=%%u
if /i "%KAYNAK%"=="https://github.com/Bluetwinklez/eczane-etiket.git" goto kaynaktamam
if /i "%KAYNAK%"=="https://github.com/Bluetwinklez/eczane-etiket" goto kaynaktamam
if /i "%KAYNAK%"=="git@github.com:Bluetwinklez/eczane-etiket.git" goto kaynaktamam
echo Güncelleme kaynağı beklenen adres değil: %KAYNAK%
goto hata
:kaynaktamam
rem Güncelleme yarıda kalırsa bu sürüme geri dönülür
set ESKI=
for /f %%c in ('git rev-parse HEAD') do set ESKI=%%c
git pull --ff-only
if errorlevel 1 goto hata
cd web
call npm ci --omit=dev --no-audit --no-fund
if errorlevel 1 (
  cd ..
  goto gerial
)
cd ..
echo 4/4 Program yeniden başlatılıyor...
call "%~dp0eczam-baslat.bat"
echo.
echo Güncelleme tamamlandı.
timeout /t 3 >nul
exit /b 0
:gerial
echo.
echo Yeni sürüm kurulamadı; önceki sürüme dönülüyor...
if not "%ESKI%"=="" (
  git reset --hard %ESKI%
  cd web
  call npm ci --omit=dev --no-audit --no-fund
  cd ..
)
:hata
echo.
echo GÜNCELLEME BAŞARISIZ. Yukarıdaki mesajı destek sohbetine gönderin.
echo Veritabanınız korunuyor; program eski sürümle açılıyor.
call "%~dp0eczam-baslat.bat"
pause
exit /b 1

:sihirbaz
echo Eczam bu bilgisayara kurulum sihirbazıyla kurulmuş.
echo.
echo Yalnızca kurulu sürümünüzden daha yeni bir kararlı sürümde Eczam-Kurulum.exe ve .sha256 dosyası birlikte varsa güncelleyin.
echo Üzerine kurulur; veritabanınız, yedekleriniz ve ayarlarınız korunur.
echo.
start "" https://github.com/Bluetwinklez/eczane-etiket/releases/latest
pause
exit /b 0
