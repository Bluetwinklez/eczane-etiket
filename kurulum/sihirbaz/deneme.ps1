# Eczam-Kurulum.exe dosyasını gerçekten kurup dener (GitHub'ın Windows makinesinde çalışır).
# Sırasıyla: sessiz kurulum, dosya ve kısayol denetimi, sunucuyu başlatma, etiket programını açma,
# üzerine kurulum (veriler korunuyor mu), kaldırma (veriler duruyor mu), eski kurulumdan veri taşıma.
#   pwsh kurulum\sihirbaz\deneme.ps1 -Kurulum cikti\Eczam-Kurulum.exe
param([Parameter(Mandatory = $true)][string]$Kurulum)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

$Kurulum = (Resolve-Path $Kurulum).Path
$Gecici = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }
# Boşluklu ve Türkçe harfli klasör: betiklerdeki tırnaklama hataları burada ortaya çıkar
$Hedef = Join-Path $Gecici 'Eczam Deneme Kurulumu'
$Masaustu = [Environment]::GetFolderPath('Desktop')
$Acilis = [Environment]::GetFolderPath('Startup')
$Baslat = Join-Path ([Environment]::GetFolderPath('Programs')) 'Eczam'
$Saglik = 'http://localhost:3000/api/health'
$Yardimci = Join-Path $Gecici ("Eczam Yedek Denemesi " + [Guid]::NewGuid())
$geciciNode = Join-Path $Yardimci 'node.exe'
$geciciYedekBetigi = Join-Path $Yardimci 'guncelleme-yedegi.js'

function Adim([string]$m) { Write-Host "`n=== $m ===" -ForegroundColor Cyan }
function Dogrula([bool]$kosul, [string]$m) {
  if (-not $kosul) { throw "BAŞARISIZ: $m" }
  Write-Host "  tamam: $m"
}
function DosyaVar([string]$yol) { Dogrula (Test-Path -LiteralPath $yol) "var: $yol" }
function DosyaYok([string]$yol) { Dogrula (-not (Test-Path -LiteralPath $yol)) "yok: $yol" }
function VeritabaniDogrula([string]$kurulu, [string]$kaynak, [string]$kopya) {
  & (Join-Path $kurulu 'node\node.exe') --no-warnings=ExperimentalWarning (Join-Path $kurulu 'web\server\guncelleme-yedegi.js') denetle $kaynak $kopya
  Dogrula ($LASTEXITCODE -eq 0) 'veritabanı bütünlüğü ve satır sayıları doğrulandı'
}
function SunucuAcik {
  try { return (Invoke-WebRequest -UseBasicParsing -TimeoutSec 3 $Saglik).StatusCode -eq 200 } catch { return $false }
}
function SunucuBekle([int]$saniye = 90) {
  for ($i = 0; $i -lt $saniye; $i++) { if (SunucuAcik) { return $true }; Start-Sleep 1 }
  return $false
}
function Kur([string]$klasor, [string]$gunluk) {
  $p = Start-Process -FilePath $Kurulum -Wait -PassThru -ArgumentList @(
    '/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-', "/DIR=`"$klasor`"", "/LOG=`"$gunluk`"")
  if ($p.ExitCode -ne 0) {
    if (Test-Path $gunluk) { Get-Content $gunluk -Tail 60 }
    throw "Kurulum $($p.ExitCode) koduyla bitti"
  }
}
function GunlukGoster([string]$klasor) {
  $g = Join-Path $klasor 'web\data\sunucu.log'
  if (Test-Path -LiteralPath $g) { Write-Host '--- sunucu.log ---'; Get-Content -LiteralPath $g -Tail 60 }
}

try {
  Adim '1) Sessiz kurulum'
  Kur $Hedef (Join-Path $Gecici 'kurulum-1.log')
  foreach ($d in 'surum.json', 'unins000.exe', 'node\node.exe', 'web\server\index.js', 'web\public\index.html',
      'web\package.json', 'web\node_modules\express\package.json', 'etiket\EczaneEtiket.exe',
      'kurulum\eczam-baslat.bat', 'kurulum\eczam-sunucu.bat', 'kurulum\eczam-durdur.bat',
      'kurulum\eczam-guncelle.bat', 'kurulum\eczam-gizli-baslat.vbs', 'kurulum\eczam.ico', 'web\server\guncelleme-yedegi.js') {
    DosyaVar (Join-Path $Hedef $d)
  }
  # Kuruluma girmemesi gerekenler: testler, geliştirme paketleri, ayar ve veri dosyaları
  foreach ($d in 'web\tests', 'web\e2e', 'web\.env', 'web\data\eczane.db', 'web\node_modules\eslint', 'web\node_modules\playwright', '.git') {
    DosyaYok (Join-Path $Hedef $d)
  }
  DosyaVar (Join-Path $Masaustu 'Eczam.lnk')
  DosyaVar (Join-Path $Masaustu 'Eczane Etiket.lnk')
  DosyaVar (Join-Path $Acilis 'Eczam Sunucu.lnk')
  DosyaVar (Join-Path $Baslat 'Eczam.lnk')
  DosyaVar (Join-Path $Baslat 'Eczam Güncelle.lnk')
  $surum = Get-Content -LiteralPath (Join-Path $Hedef 'surum.json') -Raw | ConvertFrom-Json
  Dogrula ($surum.commit -match '^[0-9a-f]{40}$') "surum.json commit: $($surum.commit)"
  Dogrula ($surum.kurulum -eq 'sihirbaz') 'surum.json kurulum türü'
  if ($env:GITHUB_REF_TYPE -eq 'tag' -and $env:GITHUB_REF_NAME -cmatch '^v(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$') {
    Dogrula ($surum.yayinEtiketi -ceq $env:GITHUB_REF_NAME) 'surum.json kararlı yayın etiketi'
  } else {
    Dogrula ($null -eq $surum.yayinEtiketi) 'deneme paketinin kararlı yayın etiketi yok'
  }
  $kayit = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{1A8B31AA-6576-4F25-9BAA-F4C2EDEE943A}_is1'
  Dogrula ($kayit.DisplayName -eq 'Eczam') '"Program ekle/kaldır" kaydı'

  Adim '2) Sunucu, kurulan Node.js ile açılıyor mu'
  Dogrula (-not (SunucuAcik)) 'kurulumdan önce 3000 portu boş'
  Start-Process -FilePath 'wscript.exe' -ArgumentList "`"$(Join-Path $Hedef 'kurulum\eczam-gizli-baslat.vbs')`""
  if (-not (SunucuBekle)) { GunlukGoster $Hedef; throw 'Sunucu 90 saniyede açılmadı' }
  Dogrula $true 'sağlık denetimi 200 döndü'
  DosyaVar (Join-Path $Hedef 'web\data\eczane.db')
  $sayfa = Invoke-WebRequest -UseBasicParsing -TimeoutSec 10 'http://localhost:3000/'
  Dogrula ($sayfa.StatusCode -eq 200 -and $sayfa.Content.Length -gt 500) 'ana sayfa geliyor'
  $node = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -eq (Join-Path $Hedef 'node\node.exe') }
  Dogrula ([bool]$node) 'çalışan sunucu kurulumla gelen node.exe'

  Adim '3) Eczane Etiket açılıyor mu'
  $etiket = Start-Process -FilePath (Join-Path $Hedef 'etiket\EczaneEtiket.exe') -PassThru
  Start-Sleep 12
  Dogrula (-not $etiket.HasExited) 'EczaneEtiket.exe 12 saniye sonra hâlâ çalışıyor'

  Adim '4) Üzerine kurulum: program çalışırken, veriler korunarak'
  Set-Content -LiteralPath (Join-Path $Hedef 'web\.env') -Value 'DENEME_AYARI=korunmali'
  Set-Content -LiteralPath (Join-Path $Hedef 'web\data\isaret.txt') -Value 'korunmali'
  Set-Content -LiteralPath (Join-Path $Hedef 'web\server\eski-surumden-kalan.js') -Value '// silinmeli'
  $db = Join-Path $Hedef 'web\data\eczane.db'
  $yedekDizini = Join-Path $Hedef 'web\data\yedekler'
  $eskiYedekler = @(Get-ChildItem -LiteralPath $yedekDizini -Filter 'guncelleme-oncesi-*.db' -Name -ErrorAction SilentlyContinue)
  Kur $Hedef (Join-Path $Gecici 'kurulum-2.log')
  Dogrula ($etiket.HasExited) 'kurulum, açık etiket programını kapattı'
  Dogrula ((Get-Content -LiteralPath (Join-Path $Hedef 'web\.env') -Raw).Trim() -eq 'DENEME_AYARI=korunmali') 'web\.env korundu'
  DosyaVar (Join-Path $Hedef 'web\data\isaret.txt')
  $yeniYedekler = @(Get-ChildItem -LiteralPath $yedekDizini -Filter 'guncelleme-oncesi-*.db' |
    Where-Object { $_.Name -notin $eskiYedekler })
  Dogrula ($yeniYedekler.Count -eq 1) 'üzerine kurulumdan önce tek yeni yedek alındı'
  VeritabaniDogrula $Hedef $db $yeniYedekler[0].FullName
  DosyaYok (Join-Path $Hedef 'web\server\eski-surumden-kalan.js')
  DosyaVar (Join-Path $Hedef 'web\node_modules\express\package.json')
  Start-Process -FilePath 'wscript.exe' -ArgumentList "`"$(Join-Path $Hedef 'kurulum\eczam-gizli-baslat.vbs')`""
  if (-not (SunucuBekle)) { GunlukGoster $Hedef; throw 'Üzerine kurulumdan sonra sunucu açılmadı' }
  Dogrula $true 'üzerine kurulumdan sonra sunucu açıldı'

  Adim '5) Kaldırma: program gider, veriler kalır'
  New-Item -ItemType Directory -Path $Yardimci | Out-Null
  Copy-Item -LiteralPath (Join-Path $Hedef 'node\node.exe') -Destination $geciciNode
  Copy-Item -LiteralPath (Join-Path $Hedef 'web\server\guncelleme-yedegi.js') -Destination $geciciYedekBetigi
  $kaldir = Start-Process -FilePath (Join-Path $Hedef 'unins000.exe') -Wait -PassThru -ArgumentList @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART')
  for ($i = 0; $i -lt 60 -and (Test-Path -LiteralPath (Join-Path $Hedef 'unins000.exe')); $i++) { Start-Sleep 1 }
  Dogrula ($kaldir.ExitCode -eq 0) 'kaldırma 0 koduyla bitti'
  foreach ($d in 'unins000.exe', 'node\node.exe', 'web\server', 'web\node_modules', 'etiket', 'kurulum\eczam-baslat.bat') { DosyaYok (Join-Path $Hedef $d) }
  DosyaVar (Join-Path $Hedef 'web\data\eczane.db')
  DosyaVar (Join-Path $Hedef 'web\data\isaret.txt')
  DosyaVar (Join-Path $Hedef 'web\.env')
  DosyaYok (Join-Path $Masaustu 'Eczam.lnk')
  DosyaYok (Join-Path $Acilis 'Eczam Sunucu.lnk')
  DosyaYok $Baslat
  Start-Sleep 3
  Dogrula (-not (SunucuAcik)) 'kaldırma sunucuyu durdurdu'

  Adim '6) Eski (PowerShell betiğiyle yapılmış) kurulumdan veri taşıma'
  $Eski = Join-Path $env:USERPROFILE 'Eczam'
  Dogrula (-not (Test-Path $Eski)) 'deneme makinesinde eski kurulum yok'
  New-Item -ItemType Directory -Force -Path (Join-Path $Eski 'web\data\yedekler') | Out-Null
  $eskiDb = Join-Path $Eski 'web\data\eczane.db'
  Set-Content -LiteralPath (Join-Path $Eski 'web\data\yedekler\eski-yedek.db') -Value 'yedek'
  Set-Content -LiteralPath (Join-Path $Eski 'web\.env') -Value 'ESKI_AYAR=tasinmali'
  # Kurulu veritabanının doğrulanmış kopyasını geçici eski kurulumda hazırla.
  & $geciciNode --no-warnings=ExperimentalWarning $geciciYedekBetigi tasi $db $eskiDb
  Dogrula ($LASTEXITCODE -eq 0) 'eski kurulum için doğrulanmış kopya hazırlandı'
  $walDeneme = @'
const { DatabaseSync } = require('node:sqlite');
const db = new DatabaseSync(process.argv[1]);
db.exec('PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0; CREATE TABLE k1b_tasima_deneme (n)');
db.exec('PRAGMA wal_checkpoint(TRUNCATE); INSERT INTO k1b_tasima_deneme VALUES (17)');
process.exit(0);
'@
  & $geciciNode --no-warnings=ExperimentalWarning -e $walDeneme $eskiDb
  Dogrula ($LASTEXITCODE -eq 0) 'taşınacak son kayıt WAL dosyasına yazıldı'
  Dogrula ((Get-Item -LiteralPath "$eskiDb-wal").Length -gt 0) 'eski kurulumda bekleyen WAL var'
  $Yeni = Join-Path $Gecici 'Eczam Taşıma Denemesi'
  Kur $Yeni (Join-Path $Gecici 'kurulum-3.log')
  $yeniDb = Join-Path $Yeni 'web\data\eczane.db'
  DosyaYok "$yeniDb-wal"
  DosyaYok "$yeniDb-shm"
  VeritabaniDogrula $Yeni $eskiDb $yeniDb
  DosyaVar (Join-Path $Yeni 'web\data\yedekler\eski-yedek.db')
  Dogrula ((Get-Content -LiteralPath (Join-Path $Yeni 'web\.env') -Raw).Trim() -eq 'ESKI_AYAR=tasinmali') 'web\.env taşındı'
  DosyaVar (Join-Path $Eski 'web\data\eczane.db')
  Start-Process -FilePath 'wscript.exe' -ArgumentList "`"$(Join-Path $Yeni 'kurulum\eczam-gizli-baslat.vbs')`""
  if (-not (SunucuBekle)) { GunlukGoster $Yeni; throw 'Taşınan veriyle sunucu açılmadı' }
  Dogrula $true 'taşınan veritabanıyla sunucu açıldı'

  Write-Host "`nKurulum denemesi baştan sona geçti." -ForegroundColor Green
}
finally {
  # Arkada sunucu ya da pencere bırakma
  foreach ($k in $Hedef, (Join-Path $Gecici 'Eczam Taşıma Denemesi')) {
    $dur = Join-Path $k 'kurulum\eczam-durdur.bat'
    if (Test-Path -LiteralPath $dur) { & cmd.exe /c "`"$dur`" sessiz" | Out-Null }
  }
  Get-Process EczaneEtiket -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $geciciNode, $geciciYedekBetigi, $Yardimci -Force -ErrorAction SilentlyContinue
}
