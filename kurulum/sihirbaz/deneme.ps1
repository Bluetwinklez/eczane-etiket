# Eczam-Kurulum.exe dosyasını gerçekten kurup dener (GitHub'ın Windows makinesinde çalışır).
# Sırasıyla: sessiz kurulum, dosya ve kısayol denetimi, sunucuyu başlatma, etiket programını açma,
# üzerine kurulum (veriler korunuyor mu), kaldırma (veriler duruyor mu), eski kurulumdan veri taşıma.
#   pwsh kurulum\sihirbaz\deneme.ps1 -Kurulum cikti\Eczam-Kurulum.exe
# Kurulum dosyası olmadan yalnızca başlatma betiklerinin hız ve tek örnek denemesi (geçici port ve klasör):
#   powershell -File kurulum\sihirbaz\deneme.ps1 -Hiz [-Tekrar 20] [-Port 3917] [-KurulumKlasoru <betik klasörü>] [-Cikti sonuc.json]
param([string]$Kurulum, [switch]$Hiz, [int]$Tekrar = 20, [int]$Port = 3917, [string]$KurulumKlasoru, [switch]$HttpsAcik, [switch]$SadeceOlcum, [string]$Cikti)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'

function Adim([string]$m) { Write-Host "`n=== $m ===" -ForegroundColor Cyan }
function Dogrula([bool]$kosul, [string]$m) {
  if (-not $kosul) { throw "BAŞARISIZ: $m" }
  Write-Host "  tamam: $m"
}

# --- Hız denemesi (-Hiz): kurulum dosyası gerekmez. Başlatma betiklerini geçici bir klasörde, geçici port ve
# geçici veriyle dener: 20 başlat/durdur, çift tıklama, port meşgul ve yükseltme. Yalnızca kendi başlattığı
# (geçici klasördeki node.exe ve eczam-sunucu.bat) süreçleri durdurur. Gerçek kuruluma ve 3000 portuna dokunmaz.
function Yuzdelik([double[]]$deger, [double]$oran) {
  if (-not $deger -or $deger.Count -eq 0) { return 0 }
  $s = @($deger | Sort-Object)
  return $s[[Math]::Max(0, [Math]::Ceiling($oran * $s.Count) - 1)]
}
function HizDenemesi {
  $kok = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
  $bat = if ($KurulumKlasoru) { (Resolve-Path $KurulumKlasoru).Path } else { Join-Path $kok 'kurulum' }
  $gecici = Join-Path $env:TEMP ('eczam-baslatma-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
  $kurulumDizini = Join-Path $gecici 'kurulum'
  $web = Join-Path $gecici 'web'
  $veri = Join-Path $web 'data'
  $nodeYolu = Join-Path $gecici 'node\node.exe'
  $vbs = Join-Path $kurulumDizini 'eczam-gizli-baslat.vbs'
  $sunucuBat = Join-Path $kurulumDizini 'eczam-sunucu.bat'
  $durdurBat = Join-Path $kurulumDizini 'eczam-durdur.bat'
  $baslatBat = Join-Path $kurulumDizini 'eczam-baslat.bat'
  $adres = "http://127.0.0.1:$Port/api/health"
  $sonuc = [ordered]@{}
  $hatalar = New-Object System.Collections.ArrayList

  function Kontrol([bool]$kosul, [string]$m) {
    if ($kosul) { Write-Host "  tamam: $m" } else { Write-Host "  BAŞARISIZ: $m" -ForegroundColor Red; [void]$hatalar.Add($m) }
  }
  function Saglik {
    try {
      $i = [Net.HttpWebRequest]::Create($adres); $i.Timeout = 1500; $i.Proxy = $null
      $y = $i.GetResponse(); $k = [int]$y.StatusCode; $y.Close(); return $k -eq 200
    } catch { return $false }
  }
  function Surecler {
    $dugumler = @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -eq $nodeYolu })
    $yoneticiler = @(Get-CimInstance Win32_Process -Filter "Name='cmd.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($sunucuBat) })
    return [pscustomobject]@{ Node = $dugumler.Count; Yonetici = $yoneticiler.Count }
  }
  function Temizle {
    Get-CimInstance Win32_Process -Filter "Name='cmd.exe'" | Where-Object { $_.CommandLine -and ($_.CommandLine.Contains($sunucuBat) -or $_.CommandLine.Contains($baslatBat)) } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -eq $nodeYolu } |
      ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
  }
  function Baslat([int]$zamanAsimiMs = 60000) {
    $sw = [Diagnostics.Stopwatch]::StartNew()
    Start-Process -FilePath 'wscript.exe' -ArgumentList "`"$vbs`"" | Out-Null
    while ($sw.ElapsedMilliseconds -lt $zamanAsimiMs) { if (Saglik) { return $sw.ElapsedMilliseconds }; Start-Sleep -Milliseconds 40 }
    return -1
  }
  function Bekle([scriptblock]$kosul, [int]$zamanAsimiMs = 10000) {
    $sw = [Diagnostics.Stopwatch]::StartNew()
    while ($sw.ElapsedMilliseconds -lt $zamanAsimiMs) { if (& $kosul) { return $sw.ElapsedMilliseconds }; Start-Sleep -Milliseconds 40 }
    return -1
  }
  # Durdurma süresi: eczam-durdur.bat başlar -> süreçlerin tamamı gider, port kapanır
  function Durdur {
    $sw = [Diagnostics.Stopwatch]::StartNew()
    & cmd.exe /d /c "`"$durdurBat`" sessiz" | Out-Null
    $kod = $LASTEXITCODE
    [void](Bekle { $s = Surecler; ($s.Node -eq 0) -and ($s.Yonetici -eq 0) -and -not (Saglik) } 8000)
    return [pscustomobject]@{ Ms = $sw.ElapsedMilliseconds; Kod = $kod }
  }
  function Gunluk([int]$son = 15) {
    $g = Join-Path $veri 'sunucu.log'
    if (Test-Path -LiteralPath $g) { return @(Get-Content -LiteralPath $g -Tail $son) }
    return @()
  }

  $eskiEnv = @{}
  foreach ($a in 'PORT', 'HTTPS_PORT', 'ECZAM_HTTPS', 'ECZAM_DEMO', 'TARAYICI_ACMA', 'ECZANEM_DB_PATH') { $eskiEnv[$a] = [Environment]::GetEnvironmentVariable($a) }
  $dinleyici = $null
  try {
    Adim "Hız denemesi hazırlığı ($gecici, port $Port, betikler: $bat)"
    New-Item -ItemType Directory -Force -Path $kurulumDizini, $veri, (Split-Path $nodeYolu) | Out-Null
    Copy-Item -Path (Join-Path $bat '*') -Include '*.bat', '*.vbs' -Destination $kurulumDizini
    Copy-Item -LiteralPath (Get-Command node).Source -Destination $nodeYolu
    foreach ($d in 'server', 'public') { & robocopy (Join-Path $kok "web\$d") (Join-Path $web $d) /E /NFL /NDL /NJH /NJS /NP | Out-Null }
    Copy-Item -LiteralPath (Join-Path $kok 'web\package.json') -Destination $web
    # Paketler başka klasördeki kopyaya bağlanır (yeni paket kurulmaz)
    & cmd.exe /c "mklink /J `"$(Join-Path $web 'node_modules')`" `"$(Join-Path $kok 'web\node_modules')`"" | Out-Null
    Dogrula (Test-Path -LiteralPath (Join-Path $web 'node_modules\express\package.json')) 'geçici kurulum hazır'
    $env:PORT = "$Port"; $env:HTTPS_PORT = "$($Port + 1)"; $env:ECZAM_DEMO = '0'; $env:TARAYICI_ACMA = '0'
    $env:ECZAM_HTTPS = if ($HttpsAcik) { '1' } else { '0' }
    $env:ECZANEM_DB_PATH = Join-Path $veri 'eczane.db'
    Dogrula (-not (Saglik)) "deneme portu ($Port) boş"

    Adim "1) $Tekrar kez başlat / durdur"
    $baslatma = @(); $durma = @(); $bozuk = 0
    for ($i = 1; $i -le $Tekrar; $i++) {
      $b = Baslat
      if ($b -lt 0) { Gunluk | Write-Host; $bozuk++; Temizle; continue }
      $s = Surecler
      if ($s.Node -ne 1 -or $s.Yonetici -ne 1) { $bozuk++; Write-Host "  tur ${i}: node=$($s.Node) yönetici=$($s.Yonetici)" -ForegroundColor Yellow }
      $d = Durdur
      if ($d.Kod -ne 0) { $bozuk++; Write-Host "  tur ${i}: durdur kodu $($d.Kod)" -ForegroundColor Yellow }
      $baslatma += $b; $durma += $d.Ms
      Temizle
    }
    $sonuc.baslatmaOrtanca = Yuzdelik $baslatma 0.5; $sonuc.baslatmaP95 = Yuzdelik $baslatma 0.95
    $sonuc.durmaOrtanca = Yuzdelik $durma 0.5; $sonuc.durmaP95 = Yuzdelik $durma 0.95
    Write-Host ("  başlatma→sağlık ms: ortanca {0}, p95 {1} ({2} tur)" -f $sonuc.baslatmaOrtanca, $sonuc.baslatmaP95, $baslatma.Count)
    Write-Host ("  durdurma ms:        ortanca {0}, p95 {1}" -f $sonuc.durmaOrtanca, $sonuc.durmaP95)
    Kontrol ($bozuk -eq 0 -and $baslatma.Count -eq $Tekrar) "$Tekrar turun hepsinde sağlık geldi, 1 node + 1 yönetici, durdur 0 koduyla bitti (bozuk: $bozuk)"
    Kontrol ($sonuc.baslatmaP95 -le 4000) 'başlatma→sağlık p95 ≤ 4 sn'
    Kontrol ($sonuc.durmaP95 -le 4000) 'durdurma p95 ≤ 4 sn'

    $sonuc.baslatmaOrnekleri = $baslatma; $sonuc.durmaOrnekleri = $durma
    if ($SadeceOlcum) { if ($Cikti) { ($sonuc | ConvertTo-Json) | Set-Content -LiteralPath $Cikti -Encoding UTF8 }; return }
    Adim '2) Çift tıklama: aynı anda birkaç başlatma'
    Start-Process -FilePath 'wscript.exe' -ArgumentList "`"$vbs`"" | Out-Null
    Start-Process -FilePath 'wscript.exe' -ArgumentList "`"$vbs`"" | Out-Null
    Start-Process -FilePath 'cmd.exe' -ArgumentList '/d', '/c', "`"$baslatBat`"" -WindowStyle Hidden | Out-Null
    Start-Process -FilePath 'cmd.exe' -ArgumentList '/d', '/c', "`"$baslatBat`"" -WindowStyle Hidden | Out-Null
    Kontrol ((Bekle { Saglik } 60000) -ge 0) 'çift tıklamadan sonra sunucu sağlıklı'
    Start-Sleep 4
    $s = Surecler
    $sonuc.ciftTiklamaNode = $s.Node; $sonuc.ciftTiklamaYonetici = $s.Yonetici
    Kontrol ($s.Node -eq 1 -and $s.Yonetici -eq 1) "çift tıklamada tek sunucu süreci (node=$($s.Node), yönetici=$($s.Yonetici))"
    Start-Process -FilePath 'wscript.exe' -ArgumentList "`"$vbs`"" | Out-Null
    Start-Sleep 3
    $s = Surecler
    Kontrol ($s.Node -eq 1 -and $s.Yonetici -eq 1) "çalışırken yeniden tıklama süreç eklemedi (node=$($s.Node), yönetici=$($s.Yonetici))"
    $d = Durdur
    Kontrol ($d.Kod -eq 0 -and $d.Ms -le 4000) "çift tıklama sonrası durdurma $($d.Ms) ms"
    Temizle

    Adim '3) Port meşgul: artan, sınırlı yeniden deneme'
    $dinleyici = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::IPv6Any, $Port); $dinleyici.Server.DualMode = $true
    $dinleyici.Start()
    Remove-Item -LiteralPath (Join-Path $veri 'sunucu.log') -Force -ErrorAction SilentlyContinue
    Start-Process -FilePath 'wscript.exe' -ArgumentList "`"$vbs`"" | Out-Null
    [void](Bekle { @(Gunluk 40 | Select-String -Pattern 'sn sonra yeniden').Count -ge 3 } 30000)
    $s = Surecler
    $log = Gunluk 40
    Kontrol (-not (Saglik)) 'meşgul portta sunucu açılmadı'
    Kontrol ($s.Yonetici -eq 1 -and $s.Node -le 1) "yeniden deneme tek yönetici ve en çok bir node ile sürüyor (node=$($s.Node), yönetici=$($s.Yonetici))"
    $beklemeler = @($log | Select-String -Pattern '(\d+) sn sonra yeniden' | ForEach-Object { [int]$_.Matches[0].Groups[1].Value })
    $sonuc.portMesgulBeklemeler = ($beklemeler -join ',')
    Write-Host "  gözlenen bekleme dizisi (sn): $($sonuc.portMesgulBeklemeler)"
    $artan = $beklemeler.Count -ge 2
    for ($k = 1; $k -lt $beklemeler.Count; $k++) { if ($beklemeler[$k] -lt $beklemeler[$k - 1]) { $artan = $false } }
    Kontrol ($artan -and $beklemeler[0] -le 2) 'bekleme süreleri 1 sn''den başlayıp artıyor (sabit 5 sn değil)'
    $dinleyici.Stop(); $dinleyici = $null
    $sonuc.portBosalinca = Bekle { Saglik } 40000
    Kontrol ($sonuc.portBosalinca -ge 0) "port boşalınca sunucu kendi açıldı ($($sonuc.portBosalinca) ms)"
    $d = Durdur
    Kontrol ($d.Kod -eq 0 -and $d.Ms -le 4000) "durdurma $($d.Ms) ms"
    Temizle
    # Yeniden denemenin ortasında durdurma: bekleme döngüsü bayrağı görmeli
    $dinleyici = New-Object Net.Sockets.TcpListener ([Net.IPAddress]::IPv6Any, $Port); $dinleyici.Server.DualMode = $true
    $dinleyici.Start()
    Start-Process -FilePath 'wscript.exe' -ArgumentList "`"$vbs`"" | Out-Null
    Start-Sleep 6
    $d = Durdur
    $s = Surecler
    Kontrol ($d.Kod -eq 0 -and $d.Ms -le 5000 -and $s.Yonetici -eq 0) "bekleme sırasında (en çok 5 sn) durdurma $($d.Ms) ms, yönetici kalmadı"
    $dinleyici.Stop(); $dinleyici = $null
    Temizle

    Adim '4) Yükseltme: durdurulunca dosyalar ezilebilir, sonra yeniden açılır'
    [void](Baslat)
    $d = Durdur
    Kontrol ($d.Kod -eq 0) 'durdurma tamam'
    $ezildi = $true
    try {
      [IO.File]::AppendAllText($sunucuBat, "`r`nrem yukseltme`r`n")
      [IO.File]::AppendAllText((Join-Path $veri 'sunucu.kilit'), '')
      Copy-Item -LiteralPath (Join-Path $kok 'web\server\index.js') -Destination (Join-Path $web 'server\index.js') -Force
    } catch { $ezildi = $false; Write-Host "  $($_.Exception.Message)" }
    Kontrol $ezildi 'durdurma döndüğünde betik, kilit ve sunucu dosyaları kilitsiz (güncelleme ezebilir)'
    Kontrol ((Baslat) -ge 0) 'yükseltmeden sonra sunucu yeniden açıldı'
    $s = Surecler
    Kontrol ($s.Node -eq 1 -and $s.Yonetici -eq 1) "yükseltmeden sonra tek süreç (node=$($s.Node), yönetici=$($s.Yonetici))"
    [void](Durdur)
  }
  finally {
    if ($dinleyici) { $dinleyici.Stop() }
    foreach ($a in $eskiEnv.Keys) { [Environment]::SetEnvironmentVariable($a, $eskiEnv[$a]) }
    if (Test-Path -LiteralPath $kurulumDizini) {
      & cmd.exe /d /c "`"$durdurBat`" sessiz" 2>$null | Out-Null
      Temizle
      Start-Sleep 1
      # Bağlantı (junction) önce kaldırılır; asıl node_modules'a dokunulmaz
      $bag = Join-Path $web 'node_modules'
      if (Test-Path -LiteralPath $bag) { & cmd.exe /c "rmdir `"$bag`"" | Out-Null }
      Remove-Item -LiteralPath $gecici -Recurse -Force -ErrorAction SilentlyContinue
    }
  }
  if ($Cikti) { ($sonuc | ConvertTo-Json) | Set-Content -LiteralPath $Cikti -Encoding UTF8 }
  if ($hatalar.Count) { throw "Hız denemesi başarısız: $($hatalar -join '; ')" }
  Write-Host "`nHız denemesi baştan sona geçti." -ForegroundColor Green
}

if ($Hiz) { HizDenemesi; exit 0 }
if ($env:GITHUB_ACTIONS -eq 'true') {
  Adim 'Yalıtılmış SQL okuma denemesi'
  & node --test (Join-Path $PSScriptRoot '..\..\web\tests\sql-okuma.test.js')
  if ($LASTEXITCODE -ne 0) { throw 'SQL okuma denemesi başarısız' }
}
if (-not $Kurulum) { throw 'Kurulum dosyası (-Kurulum) ya da -Hiz verilmeli' }
$Kurulum = (Resolve-Path $Kurulum).Path
$Gecici = if ($env:RUNNER_TEMP) { $env:RUNNER_TEMP } else { $env:TEMP }
# Boşluklu ve Türkçe harfli klasör: betiklerdeki tırnaklama hataları burada ortaya çıkar
$Hedef = Join-Path $Gecici 'Eczam Deneme Kurulumu'
$Masaustu = [Environment]::GetFolderPath('Desktop')
$Acilis = [Environment]::GetFolderPath('Startup')
$EskiAcilisKisayolu = Join-Path $Acilis 'Eczam Sunucu.lnk'
$AcilisGoreviAdi = 'Eczam Sunucu - ' + [Security.Principal.WindowsIdentity]::GetCurrent().User.Value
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
function Kur([string]$klasor, [string]$gunluk, [switch]$AcilisiKapat) {
  $argumanlar = @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-',
    "/DIR=`"$klasor`"", "/LOG=`"$gunluk`"")
  if ($AcilisiKapat) { $argumanlar += '/TASKS=masaustu' }
  $p = Start-Process -FilePath $Kurulum -Wait -PassThru -ArgumentList $argumanlar
  if ($p.ExitCode -ne 0) {
    if (Test-Path $gunluk) { Get-Content $gunluk -Tail 60 }
    throw "Kurulum $($p.ExitCode) koduyla bitti"
  }
}
function GunlukGoster([string]$klasor) {
  $g = Join-Path $klasor 'web\data\sunucu.log'
  if (Test-Path -LiteralPath $g) { Write-Host '--- sunucu.log ---'; Get-Content -LiteralPath $g -Tail 60 }
}

$AcilisDenemesiBasladi = $false
try {
  Adim '1) Sessiz kurulum'
  Dogrula (-not (Get-ScheduledTask -TaskPath '\' -TaskName $AcilisGoreviAdi -ErrorAction SilentlyContinue)) 'deneme öncesinde Eczam açılış görevi yok'
  DosyaYok $EskiAcilisKisayolu
  $AcilisDenemesiBasladi = $true
  New-Item -ItemType File -Path $EskiAcilisKisayolu | Out-Null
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
  DosyaYok $EskiAcilisKisayolu
  $acilisGorevi = Get-ScheduledTask -TaskPath '\' -TaskName $AcilisGoreviAdi
  Dogrula ($acilisGorevi.Triggers.CimClass.CimClassName -eq 'MSFT_TaskBootTrigger') 'varsayılan görev Windows açılışında tetiklenir'
  Dogrula ($acilisGorevi.Principal.LogonType -eq 'S4U' -and $acilisGorevi.Principal.RunLevel -eq 'Limited') 'görev oturumdan bağımsız ve sınırlı yetkiyle çalışır'
  Dogrula ($acilisGorevi.Actions.WorkingDirectory -eq (Join-Path $Hedef 'kurulum')) 'görevin çalışma dizini kurulan sunucuya ait'
  DosyaVar (Join-Path $Baslat 'Eczam.lnk')
  DosyaVar (Join-Path $Baslat 'Eczam Güncelle.lnk')
  $surum = Get-Content -LiteralPath (Join-Path $Hedef 'surum.json') -Raw | ConvertFrom-Json
  Dogrula ($surum.commit -match '^[0-9a-f]{40}$') "surum.json commit: $($surum.commit)"
  Dogrula ($surum.kurulum -eq 'sihirbaz') 'surum.json kurulum türü'
  $yayinEtiketi = if ($env:ECZAM_YAYIN_ETIKETI) { $env:ECZAM_YAYIN_ETIKETI } elseif ($env:GITHUB_REF_TYPE -eq 'tag') { $env:GITHUB_REF_NAME } else { '' }
  if ($yayinEtiketi -cmatch '^v(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})\.(0|[1-9][0-9]{0,8})$') {
    Dogrula ($surum.yayinEtiketi -ceq $yayinEtiketi) 'surum.json kararlı yayın etiketi'
  } else {
    Dogrula ($null -eq $surum.yayinEtiketi) 'deneme paketinin kararlı yayın etiketi yok'
  }
  $kayit = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\{1A8B31AA-6576-4F25-9BAA-F4C2EDEE943A}_is1'
  Dogrula ($kayit.DisplayName -eq 'Eczam') '"Program ekle/kaldır" kaydı'

  Adim '2) Sunucu, kurulan Node.js ile açılıyor mu'
  Dogrula (-not (SunucuAcik)) 'kurulumdan önce 3000 portu boş'
  Start-ScheduledTask -InputObject $acilisGorevi
  if (-not (SunucuBekle)) { GunlukGoster $Hedef; throw 'Sunucu 90 saniyede açılmadı' }
  Dogrula $true 'sağlık denetimi 200 döndü'
  DosyaVar (Join-Path $Hedef 'web\data\eczane.db')
  $sayfa = Invoke-WebRequest -UseBasicParsing -TimeoutSec 10 'http://localhost:3000/'
  Dogrula ($sayfa.StatusCode -eq 200 -and $sayfa.Content.Length -gt 500) 'ana sayfa geliyor'
  $node = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -eq (Join-Path $Hedef 'node\node.exe') }
  Dogrula (@($node).Count -eq 1) 'görev kurulumla gelen node.exe ile bir sunucu başlattı'
  Start-Process -FilePath 'wscript.exe' -ArgumentList "`"$(Join-Path $Hedef 'kurulum\eczam-gizli-baslat.vbs')`"" -Wait
  $sonrakiNode = Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.ExecutablePath -eq (Join-Path $Hedef 'node\node.exe') }
  Dogrula (@($sonrakiNode).Count -eq 1 -and $sonrakiNode.ProcessId -eq $node.ProcessId) 'oturumdaki başlatıcı ikinci sunucu açmadı'

  Adim '3) Eczane Etiket açılıyor mu'
  $etiket = Start-Process -FilePath (Join-Path $Hedef 'etiket\EczaneEtiket.exe') -PassThru
  Start-Sleep 12
  Dogrula (-not $etiket.HasExited) 'EczaneEtiket.exe 12 saniye sonra hâlâ çalışıyor'

  Adim '3b) Programın node.exe dosyası kullanımdayken güncelleme: hiçbir dosya silinmez, eski sürüm açılır'
  $tutan = Start-Process -FilePath (Join-Path $Hedef 'node\node.exe') -ArgumentList '-e', '"setTimeout(() => {}, 600000)"' -PassThru -WindowStyle Hidden
  try {
    # -Wait alt süreçleri de bekler: vazgeçen kurulumun yeniden açtığı sunucu kapanmadığı için hiç dönmezdi.
    $kilitli = Start-Process -FilePath $Kurulum -PassThru -ArgumentList @('/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART', '/SP-',
      "/DIR=`"$Hedef`"", "/LOG=`"$(Join-Path $Gecici 'kurulum-kilitli.log')`"")
    $null = $kilitli.Handle
    Dogrula ($kilitli.WaitForExit(180000)) 'kilitli dosyada kurulum 3 dakika içinde kapandı'
    Dogrula ($kilitli.ExitCode -ne 0) "kilitli dosyada kurulum vazgeçti (kod $($kilitli.ExitCode))"
    foreach ($d in 'node\node.exe', 'web\server\index.js', 'web\public\index.html', 'web\node_modules\express\package.json') { DosyaVar (Join-Path $Hedef $d) }
    if (-not (SunucuBekle)) { GunlukGoster $Hedef; throw 'Vazgeçilen güncellemeden sonra eski sürüm açılmadı' }
    Dogrula $true 'eski sürüm çalışmaya devam ediyor'
  } finally {
    Stop-Process -Id $tutan.Id -Force -ErrorAction SilentlyContinue
  }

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
  DosyaYok $EskiAcilisKisayolu
  Dogrula (-not (Get-ScheduledTask -TaskPath '\' -TaskName $AcilisGoreviAdi -ErrorAction SilentlyContinue)) 'kaldırma açılış görevini sildi'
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

  Adim '7) Açılış seçeneğini kapat'
  Dogrula ([bool](Get-ScheduledTask -TaskPath '\' -TaskName $AcilisGoreviAdi)) 'seçenek kapatılmadan önce görev kayıtlı'
  Kur $Yeni (Join-Path $Gecici 'kurulum-4.log') -AcilisiKapat
  Dogrula (-not (Get-ScheduledTask -TaskPath '\' -TaskName $AcilisGoreviAdi -ErrorAction SilentlyContinue)) 'seçeneği kapatmak kayıtlı görevi sildi'
  DosyaYok $EskiAcilisKisayolu

  Write-Host "`nKurulum denemesi baştan sona geçti." -ForegroundColor Green
}
finally {
  # Arkada sunucu ya da pencere bırakma
  foreach ($k in $Hedef, (Join-Path $Gecici 'Eczam Taşıma Denemesi')) {
    $dur = Join-Path $k 'kurulum\eczam-durdur.bat'
    if (Test-Path -LiteralPath $dur) { & cmd.exe /c "`"$dur`" sessiz" | Out-Null }
  }
  if ($AcilisDenemesiBasladi) {
    Unregister-ScheduledTask -TaskPath '\' -TaskName $AcilisGoreviAdi -Confirm:$false -ErrorAction SilentlyContinue
    Remove-Item -LiteralPath $EskiAcilisKisayolu -Force -ErrorAction SilentlyContinue
  }
  Get-Process EczaneEtiket -ErrorAction SilentlyContinue | Stop-Process -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $geciciNode, $geciciYedekBetigi, $Yardimci -Force -ErrorAction SilentlyContinue
}
