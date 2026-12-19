@echo off
setlocal EnableExtensions
title Eczane İlaç Etiketi
chcp 65001 >nul
cd /d "%~dp0"

rem ---------------------------------------------------------------------------
rem Eczane İlaç Etiketi başlatıcısı.
rem Python (3.11 ve üstü) yoksa kendisi kurar, ilk açılışta kütüphaneleri yükler
rem ve programı başlatır. Yönetici yetkisi gerekmez: Python yalnızca bu
rem kullanıcıya kurulur.
rem ---------------------------------------------------------------------------

set "PY_SURUM=3.13.11"
set "PY_SHA_AMD64=30d4654b3eac7ddfdf2682db4c8dcb490f3055f4f33c6906d6b828f680152101"
set "PY_SHA_ARM64=7052eaa658b3cba0cd39afdb05a30e89ca84824ff37a4e4a78d4731ae62564aa"

rem Sanal ortam hazırsa ve çalışıyorsa doğrudan başlat
if exist ".venv\Scripts\python.exe" (
    ".venv\Scripts\python.exe" -c "import sys, tkinter; sys.exit(0 if sys.version_info >= (3, 11) else 1)" >nul 2>&1
    if not errorlevel 1 goto baslat
    echo [BİLGİ] Eski ya da bozuk sanal ortam yenileniyor...
    rmdir /s /q ".venv" >nul 2>&1
)

call :python_bul
if not defined PY (
    echo [BİLGİ] Bu bilgisayarda Python 3.11 veya üstü bulunamadı. Otomatik kuruluyor...
    echo         Bu işlem internet hızına göre birkaç dakika sürebilir; pencereyi kapatmayın.
    call :python_kur
    call :python_bul
)
if not defined PY (
    echo.
    echo [HATA] Python otomatik kurulamadı.
    echo        Lütfen https://www.python.org/downloads/ adresinden Python'u indirip kurun
    echo        ^(kurulumda "Add python.exe to PATH" kutusunu işaretleyin^), sonra bu dosyayı yeniden çalıştırın.
    echo.
    pause
    exit /b 1
)

echo [BİLGİ] İlk kurulum yapılıyor, sanal ortam oluşturuluyor...
%PY% -m venv .venv
if errorlevel 1 (
    echo [HATA] Sanal ortam oluşturulamadı.
    pause
    exit /b 1
)
echo [BİLGİ] Gerekli kütüphaneler yükleniyor...
".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -r requirements.txt
if errorlevel 1 (
    echo.
    echo [HATA] Kütüphaneler yüklenemedi. İnternet bağlantınızı kontrol edip yeniden deneyin.
    rmdir /s /q ".venv" >nul 2>&1
    pause
    exit /b 1
)

:baslat
echo [BİLGİ] Program başlatılıyor...
".venv\Scripts\python.exe" run_app.py
if errorlevel 1 (
    echo.
    echo [HATA] Program beklenmedik biçimde kapandı. Yukarıdaki iletiyi not alın.
    pause
)
endlocal
exit /b 0

rem ---------------------------------------------------------------------------
rem Uygun bir Python arar: 3.11 ve üstü olmalı, Tkinter (pencere kütüphanesi) içermeli.
rem Bulursa PY değişkenine komutu yazar. Kurulumdan hemen sonra PATH yenilenmediği
rem için bilinen kurulum klasörlerine de bakar.
rem ---------------------------------------------------------------------------
:python_bul
set "PY="
for %%C in ("py -3.13" "py -3.12" "py -3.11" "py -3" "python") do (
    if not defined PY call :python_dene %%~C
)
if defined PY exit /b 0
for %%D in (313 312 311 314) do (
    if not defined PY if exist "%LocalAppData%\Programs\Python\Python%%D\python.exe" call :python_dene "%LocalAppData%\Programs\Python\Python%%D\python.exe"
    if not defined PY if exist "%ProgramFiles%\Python%%D\python.exe" call :python_dene "%ProgramFiles%\Python%%D\python.exe"
)
exit /b 0

:python_dene
%* -c "import sys, tkinter; sys.exit(0 if sys.version_info >= (3, 11) else 1)" >nul 2>&1
if not errorlevel 1 set "PY=%*"
exit /b 0

rem ---------------------------------------------------------------------------
rem Python'u kurar: önce Windows'un kendi paket yöneticisi (winget), o yoksa
rem python.org'daki resmi kurucu. İndirilen dosyanın SHA-256 özeti ve dijital
rem imzası doğrulanmadan çalıştırılmaz.
rem ---------------------------------------------------------------------------
:python_kur
where winget >nul 2>&1
if not errorlevel 1 (
    echo [BİLGİ] winget ile Python kuruluyor...
    winget install -e --id Python.Python.3.13 --scope user --silent --accept-package-agreements --accept-source-agreements
    call :python_bul
    if defined PY exit /b 0
    echo [BİLGİ] winget ile kurulamadı; resmi kurucu indiriliyor...
)

set "PY_MIMARI=amd64"
set "PY_SHA=%PY_SHA_AMD64%"
if /i "%PROCESSOR_ARCHITECTURE%"=="ARM64" (
    set "PY_MIMARI=arm64"
    set "PY_SHA=%PY_SHA_ARM64%"
)
if /i "%PROCESSOR_ARCHITECTURE%"=="x86" if not defined PROCESSOR_ARCHITEW6432 (
    echo [HATA] 32 bit Windows için otomatik kurulum yok.
    exit /b 1
)
set "PY_KURUCU=%TEMP%\python-%PY_SURUM%-%PY_MIMARI%.exe"
set "PY_ADRES=https://www.python.org/ftp/python/%PY_SURUM%/python-%PY_SURUM%-%PY_MIMARI%.exe"

echo [BİLGİ] İndiriliyor: %PY_ADRES%
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; [Net.ServicePointManager]::SecurityProtocol=[Net.SecurityProtocolType]::Tls12; $ProgressPreference='SilentlyContinue'; Invoke-WebRequest -UseBasicParsing -Uri $env:PY_ADRES -OutFile $env:PY_KURUCU; if ((Get-FileHash -Algorithm SHA256 -LiteralPath $env:PY_KURUCU).Hash -ne $env:PY_SHA) { Remove-Item -LiteralPath $env:PY_KURUCU -Force; Write-Host '[HATA] İndirilen dosya doğrulanamadı (özet uyuşmuyor).'; exit 1 }; $imza = Get-AuthenticodeSignature -LiteralPath $env:PY_KURUCU; if ($imza.Status -ne 'Valid' -or $imza.SignerCertificate.Subject -notmatch 'Python Software Foundation') { Remove-Item -LiteralPath $env:PY_KURUCU -Force; Write-Host '[HATA] İndirilen dosyanın dijital imzası geçersiz.'; exit 1 }"
if errorlevel 1 exit /b 1

echo [BİLGİ] Python kuruluyor (yalnızca bu kullanıcı için)...
"%PY_KURUCU%" /quiet InstallAllUsers=0 PrependPath=1 Include_launcher=1 Include_tcltk=1 Include_pip=1 Include_test=0
set "PY_SONUC=%ERRORLEVEL%"
del /q "%PY_KURUCU%" >nul 2>&1
if not "%PY_SONUC%"=="0" (
    echo [HATA] Python kurucusu hata verdi ^(kod %PY_SONUC%^).
    exit /b 1
)
exit /b 0
