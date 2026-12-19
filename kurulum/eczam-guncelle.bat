@echo off
chcp 65001 >nul
title Eczam Güncelle
cd /d "%~dp0.."
rem "sessiz": programın içinden (Sistem > Güncelleme) arka planda çalıştırılır; tuş beklemez, tarayıcı açmaz.
set "SESSIZ="
if /i "%~1"=="sessiz" set "SESSIZ=1"
if defined SESSIZ set "TARAYICI_ACMA=0"
rem Kurulum sihirbazıyla kurulduysa (git klasörü yok) güncelleme yeni kurulum dosyasıyla yapılır.
if not exist ".git" goto sihirbaz
echo === Eczam güncelleniyor ===
echo.
echo 1/4 Sunucu durduruluyor...
call "%~dp0eczam-durdur.bat" sessiz
if errorlevel 1 goto hata
echo 2/4 Veritabanı yedekleniyor...
set "NODE=node"
if exist "%~dp0..\node\node.exe" set "NODE=%~dp0..\node\node.exe"
if not exist "web\data\eczane.db" goto veritabaniyok
:yedekle
"%NODE%" --no-warnings=ExperimentalWarning "web\server\guncelleme-yedegi.js" yedek "web\data\eczane.db" "web\data\yedekler"
if errorlevel 1 (
  echo Güncelleme durduruldu. Veritabanı yedeği alınamadı veya doğrulanamadı.
  goto hata
)
goto yedektamam
:veritabaniyok
if exist "web\data\eczane.db-wal" goto yedekle
if exist "web\data\eczane.db-shm" goto yedekle
:yedektamam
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
if not defined SESSIZ timeout /t 3 >nul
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
if not defined SESSIZ pause
exit /b 1

:sihirbaz
if defined SESSIZ exit /b 1
echo Eczam bu bilgisayara kurulum sihirbazıyla kurulmuş.
echo.
echo En kolayı: Eczam'da Sistem Durumu, Güncelleme bölümü, Şimdi güncelle düğmesi (yönetici). Program dosyayı indirip doğrular ve kurar.
echo Elle kurmak isterseniz bu kısayol sürüm sayfasını açar:
echo 1) Sayfadan Eczam-Kurulum.exe ve .sha256 dosyasını indirin.
echo 2) certutil -hashfile Eczam-Kurulum.exe SHA256 çıktısını .sha256 dosyasıyla karşılaştırın.
echo 3) Eczam-Kurulum.exe dosyasını çalıştırın.
echo Üzerine kurulur; veritabanınız, yedekleriniz ve ayarlarınız korunur.
echo.
start "" https://github.com/Bluetwinklez/eczane-etiket/releases/latest
pause
exit /b 0
