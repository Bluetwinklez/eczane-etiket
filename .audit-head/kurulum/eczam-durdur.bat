@echo off
setlocal
chcp 65001 >nul
rem Eczam sunucusunu durdurur (yeniden başlatma döngüsü de kapanır)
cd /d "%~dp0..\web"
if not exist data mkdir data
echo dur>data\durdur.bayrak
if errorlevel 1 goto hata
rem Sunucu bağlantıyı kapatınca bayrağı onaylar; başlatıcı temizleyebilir.
powershell -NoProfile -Command "for ($i = 0; $i -lt 40; $i++) { $durum = Get-Content -LiteralPath 'data/durdur.bayrak' -ErrorAction SilentlyContinue; if ($durum -ne 'dur') { exit 0 }; Start-Sleep -Milliseconds 250 }; exit 1"
if errorlevel 1 (
  rem Eski veya yanıt vermeyen sunucu için önceki durdurma yolu.
  for /f "tokens=5" %%p in ('netstat -ano ^| findstr /r /c:":3000 .*LISTENING"') do taskkill /PID %%p /F >nul 2>&1
  netstat -ano | findstr /r /c:":3000 .*LISTENING" >nul && goto hata
)
if not "%~1"=="sessiz" echo Eczam sunucusu durduruldu.
exit /b 0

:hata
echo Eczam sunucusu durdurulamadı.
exit /b 1
