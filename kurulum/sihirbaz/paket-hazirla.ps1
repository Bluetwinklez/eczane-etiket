# Eczam kurulum paketini hazırlar: depo kökünde "paket" klasörü oluşur, ardından Inno Setup ile
# kurulum\sihirbaz\eczam.iss derlenir. Windows'ta çalışır; Node.js (npm) ve Python (PyInstaller) gerekir.
#   powershell -ExecutionPolicy Bypass -File kurulum\sihirbaz\paket-hazirla.ps1
param(
  [string]$Cikti = '',
  [switch]$EtiketsizHazirla
)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

# Kuruluma gömülen Node.js: yalnızca nodejs.org'dan indirilir ve SHA-256 özeti doğrulanmadan kullanılmaz.
# Sürümü değiştirirken özeti https://nodejs.org/dist/v<sürüm>/SHASUMS256.txt dosyasından alın.
$NodeSurum = '24.23.0'
$NodeSha256 = '7f8cb5585b380e593928948c25f94dedea987f5f5a8d51fbbf3b2a1511cc8772'

$Kok = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $Cikti) { $Cikti = Join-Path $Kok 'paket' }
function Yaz([string]$m) { Write-Host "[paket] $m" -ForegroundColor Cyan }
function Dur([string]$m) { throw "[paket] HATA: $m" }
function Kopyala([string]$Kaynak, [string]$Hedef, [string[]]$Haric = @()) {
  $arg = @($Kaynak, $Hedef, '/E', '/NFL', '/NDL', '/NJH', '/NJS', '/NP')
  if ($Haric.Count) { $arg += '/XD'; $arg += $Haric }
  & robocopy @arg | Out-Null
  if ($LASTEXITCODE -ge 8) { Dur "kopyalanamadı: $Kaynak" }
  $global:LASTEXITCODE = 0
}

if (Test-Path $Cikti) { Remove-Item $Cikti -Recurse -Force }
New-Item -ItemType Directory -Path $Cikti | Out-Null

# 1) Node.js
Yaz "Node.js $NodeSurum indiriliyor..."
$zip = Join-Path $env:TEMP "node-v$NodeSurum-win-x64.zip"
Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/v$NodeSurum/node-v$NodeSurum-win-x64.zip" -OutFile $zip
$ozet = (Get-FileHash -Algorithm SHA256 $zip).Hash.ToLower()
if ($ozet -ne $NodeSha256) { Remove-Item $zip -Force; Dur "Node.js dosyasının özeti beklenenle uyuşmuyor ($ozet)" }
$acik = Join-Path $env:TEMP "eczam-node-$NodeSurum"
if (Test-Path $acik) { Remove-Item $acik -Recurse -Force }
Expand-Archive -Path $zip -DestinationPath $acik
$nodeKlasor = Join-Path $acik "node-v$NodeSurum-win-x64"
New-Item -ItemType Directory -Path (Join-Path $Cikti 'node') | Out-Null
# Çalışma zamanında yalnızca node.exe gerekir (npm kuruluma girmez; paketler aşağıda hazır kurulur).
Copy-Item (Join-Path $nodeKlasor 'node.exe') (Join-Path $Cikti 'node\node.exe')
Copy-Item (Join-Path $nodeKlasor 'LICENSE') (Join-Path $Cikti 'node\LICENSE.txt')

# 2) Web paneli: yalnızca çalışmak için gerekenler (testler, geliştirme paketleri ve veri klasörü girmez)
Yaz 'Web paneli hazırlanıyor...'
$web = Join-Path $Cikti 'web'
New-Item -ItemType Directory -Path $web | Out-Null
Kopyala (Join-Path $Kok 'web\server') (Join-Path $web 'server')
Kopyala (Join-Path $Kok 'web\public') (Join-Path $web 'public')
# Sürüm notları: sunucu CHANGELOG.md'yi web klasörünün bir üstünden okur
Copy-Item (Join-Path $Kok 'CHANGELOG.md') $Cikti
foreach ($d in 'package.json', 'package-lock.json', '.env.example') { Copy-Item (Join-Path $Kok "web\$d") $web }
Push-Location $web
try {
  & npm.cmd ci --omit=dev --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { Dur 'npm ci başarısız' }
} finally { Pop-Location }
# Gömülen Node.js çalışıyor mu, paketler yüklenebiliyor mu? (eksik paket varsa burada anlaşılır)
Push-Location $web
try {
  & (Join-Path $Cikti 'node\node.exe') -e "require('node:sqlite'); require('express'); require('pdfkit'); require('tesseract.js'); console.log('paketler tamam', process.version)"
  if ($LASTEXITCODE -ne 0) { Dur 'gömülen Node.js paketleri yükleyemedi' }
  # Yerel fatura OCR (PP-OCRv5): onnxruntime-web'den yalnız tarayıcının istediği WASM çekirdeği ve modülü kalır (~145 MB yerine ~15 MB)
  & (Join-Path $Cikti 'node\node.exe') (Join-Path $PSScriptRoot 'ocr-paket-kucult.js') $web
  if ($LASTEXITCODE -ne 0) { Dur 'onnxruntime-web küçültülemedi' }
  & (Join-Path $Cikti 'node\node.exe') 'server\statik.js'
  if ($LASTEXITCODE -ne 0) { Dur 'statik manifest oluşturulamadı' }
} finally { Pop-Location }

# 3) Başlatma betikleri ve simge
Yaz 'Başlatma betikleri kopyalanıyor...'
$kur = Join-Path $Cikti 'kurulum'
New-Item -ItemType Directory -Path $kur | Out-Null
foreach ($d in 'eczam-baslat.bat', 'eczam-sunucu.bat', 'eczam-durdur.bat', 'eczam-guncelle.bat', 'eczam-gizli-baslat.vbs', 'eczam-guvenlik-duvari.bat', 'eczam-yonetici-sifre.bat', 'eczam.ico') {
  Copy-Item (Join-Path $Kok "kurulum\$d") $kur
}

# 4) Eczane Etiket (PyInstaller, klasör biçiminde: tek dosyalı sürümden hızlı açılır)
if (-not $EtiketsizHazirla) {
  Yaz 'Eczane Etiket derleniyor...'
  Push-Location $Kok
  try {
    $env:ECZANE_ETIKET_KLASOR = '1'
    & python -m PyInstaller --noconfirm --distpath (Join-Path $Kok 'dist') --workpath (Join-Path $Kok 'build') eczane_etiket.spec
    if ($LASTEXITCODE -ne 0) { Dur 'PyInstaller başarısız' }
  } finally { Remove-Item Env:ECZANE_ETIKET_KLASOR -ErrorAction SilentlyContinue; Pop-Location }
  Kopyala (Join-Path $Kok 'dist\EczaneEtiket') (Join-Path $Cikti 'etiket')
  if (-not (Test-Path (Join-Path $Cikti 'etiket\EczaneEtiket.exe'))) { Dur 'EczaneEtiket.exe oluşmadı' }
}

# 5) Sürüm bilgisi: kurulu programda "güncelleme var mı" denetimi yalnızca paketin doğrulanmış yayın etiketi ile yapılır
$commit = (& git -C $Kok rev-parse HEAD).Trim()
$webSurum = (Get-Content (Join-Path $Kok 'web\package.json') -Raw | ConvertFrom-Json).version
$etiketSurum = ''
if ((Get-Content (Join-Path $Kok 'eczane_etiket\__init__.py') -Raw) -match '__version__\s*=\s*"([^"]+)"') { $etiketSurum = $Matches[1] }
$etiket = $null
# ECZAM_YAYIN_ETIKETI: kurulum-sihirbazi.yml verir (workflow_call yolunda GITHUB_REF_* main dalını gösterir)
$yayinEtiketi = if ($env:ECZAM_YAYIN_ETIKETI) { $env:ECZAM_YAYIN_ETIKETI } elseif ($env:GITHUB_REF_TYPE -eq 'tag') { $env:GITHUB_REF_NAME } else { '' }
if ($yayinEtiketi -cmatch '^v(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$') {
  $ref = 'refs/tags/' + $yayinEtiketi + '^{commit}'
  $etiketCommit = & git -C $Kok rev-parse --verify $ref
  if ($LASTEXITCODE -ne 0 -or $etiketCommit -ne $commit) { Dur 'Yayın etiketi derlenen commit ile eşleşmiyor' }
  $etiket = $yayinEtiketi
}
$bilgi = [ordered]@{ surum = $webSurum; etiket = $etiketSurum; commit = $commit; tarih = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ'); kurulum = 'sihirbaz'; yayinEtiketi = $etiket }
[IO.File]::WriteAllText((Join-Path $Cikti 'surum.json'), ($bilgi | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))

Yaz "Paket hazır: $Cikti"
