// Yerel veri bulucu: Eczam'in kuruldugu bilgisayarda yuklu eczane programlarini ve
// veri kaynaklarini bulur, okunabilenleri tabloya cevirir.
//  - Klasor taramasi: program klasorlerindeki .dbf/.db/.xls/.csv/.sql/.mdb/.bak ... dosyalari
//  - Windows "yuklu programlar" listesi (kayit defteri)
//  - Yerel SQL Server orneklerindeki veritabanlari (Windows kimlik dogrulamasiyla, salt okunur SELECT)
//  - Access (.mdb/.accdb) dosyalari (Windows'un OLE DB surucusuyle)
// SQL Server / Access okumasi Windows'ta yerlesik PowerShell ile yapilir; ek program kurulmaz.
// Hicbir kaynaga yazilmaz: yalnizca okunur.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const childProcess = require('child_process');
const { dosyadanTablolar, okumaHatasiMetni } = require('./veriOkuyucu');
const V = require('./veriTasima');

const ANAHTAR = /eczane|farma|pharma|ecza|medula|ilac|ilaç|recete|reçete/i;
const KENDIMIZ = /eczam/i; // kendi kurulumumuzu atla
const VERI_UZANTI = new Set(['dbf', 'db', 'sqlite', 's3db', 'db3', 'xls', 'xlsx', 'csv', 'txt', 'sql', 'json', 'zip', 'mdb', 'accdb', 'bak', 'fdb', 'gdb', 'mdf']);
const OKUNUR = new Set(['dbf', 'db', 'sqlite', 's3db', 'db3', 'xls', 'xlsx', 'csv', 'txt', 'sql', 'json', 'zip']);
const ATLA_KLASOR = /^(node_modules|\.git|windows|winsxs|\$recycle\.bin|system volume information|temp|tmp|cache|logs?|backup_old)$/i;
const SISTEM_KLASOR_PARCA = /^(windows|windows\.old|winsxs|system32|syswow64|\$recycle\.bin|system volume information|recovery|boot|perflogs|msocache|windowsapps|windowspowershell|config\.msi|\$winreagent|\$windows\.~bt)$/i;
const EN_FAZLA_DOSYA = 400;
const EN_BUYUK_DOSYA = 1.5 * 1024 * 1024 * 1024;

function kokIcinde(kok, yol) {
  const fark = path.relative(kok, yol);
  return !path.isAbsolute(fark) && fark.split(path.sep)[0] !== '..';
}

function sistemKlasoruMu(yol) {
  const sistemKoku = process.env.SystemRoot;
  if (sistemKoku && path.isAbsolute(yol) && kokIcinde(sistemKoku, yol)) return true;
  return String(yol || '')
    .split(/[\\/]+/)
    .filter(Boolean)
    .some((p) => SISTEM_KLASOR_PARCA.test(p));
}

function izinHatasiMi(err) {
  return Boolean(err && (err.code === 'EACCES' || err.code === 'EPERM'));
}

function sqlHataNedeni(err) {
  const metin = `${err?.code || ''} ${err?.message || ''} ${err?.stderr || ''}`.toLocaleLowerCase('tr-TR');
  if (err?.killed || err?.code === 'ETIMEDOUT' || /timeout|zaman a[sş][ıi]m/.test(metin)) {
    return { kod: 'zaman_asimi', neden: 'SQL Server yanıt vermedi (zaman aşımı). Servisin çalıştığını kontrol edin.' };
  }
  if (izinHatasiMi(err) || /login failed|access denied|permission|yetki|izin|oturum a[çc][ıi]lamad|18456|229/.test(metin)) {
    return { kod: 'izin_yok', neden: 'SQL Server bağlantı izni reddedildi (Windows kullanıcısının okuma yetkisi yok).' };
  }
  if (/connection refused|ba[ğg]lant[ıi] reddedildi|network-related|instance-specific|could not open a connection|server was not found|named pipes|tcp provider|servis/.test(metin)) {
    return { kod: 'baglanti_reddedildi', neden: 'SQL Server bağlantısı reddedildi veya servis çalışmıyor.' };
  }
  return { kod: 'baglanti_reddedildi', neden: 'SQL Server örneğine bağlanılamadı (servis çalışmıyor ya da bağlantı reddedilmiş olabilir).' };
}

function powershellHataNedeni(err) {
  const metin = `${err?.code || ''} ${err?.message || ''}`.toLocaleLowerCase('tr-TR');
  if (err?.killed || err?.code === 'ETIMEDOUT' || /timeout|zaman a[sş][ıi]m/.test(metin)) {
    return { bolum: 'sistem', kod: 'zaman_asimi', hedef: 'Yüklü programlar ve SQL Server', neden: 'Program ve SQL Server taraması zaman aşımına uğradı.' };
  }
  if (izinHatasiMi(err) || /access denied|permission|yetki|izin/.test(metin)) {
    return { bolum: 'sistem', kod: 'izin_yok', hedef: 'Yüklü programlar ve SQL Server', neden: 'Yüklü programlar ve SQL Server örnekleri için erişim izni yok.' };
  }
  return { bolum: 'sistem', kod: 'powershell_hatasi', hedef: 'Yüklü programlar ve SQL Server', neden: 'PowerShell çalıştırılamadı; yüklü programlar ve SQL Server servisleri taranamadı.' };
}

function desteklenirMi() {
  if (process.env.ECZAM_DEMO === '1') return { destek: false, neden: 'Deneme sürümünde bilgisayar taraması kapalı.' };
  if (process.env.RENDER || process.env.ECZAM_BULUT === '1') return { destek: false, neden: 'Sunucu bulutta çalışıyor; eczane bilgisayarındaki programlara erişemez. Eczam\'ı eczane bilgisayarına kurup oradan çalıştırın.' };
  if (process.platform !== 'win32' && !process.env.ECZAM_TARAMA_KOKLERI) return { destek: false, neden: 'Otomatik bulma Windows bilgisayarlarda çalışır.' };
  return { destek: true };
}

function taramaKokleri() {
  if (process.env.ECZAM_TARAMA_KOKLERI) return process.env.ECZAM_TARAMA_KOKLERI.split(';').map((k) => k.trim()).filter(Boolean);
  return ['C:\\', 'C:\\Program Files', 'C:\\Program Files (x86)', 'C:\\ProgramData', path.join(os.homedir(), 'Documents'), path.join(os.homedir(), 'Desktop'), 'D:\\', 'E:\\'];
}

function gezginKokleri() {
  const etiketler = ['C:', 'Program Files', 'Program Files (x86)', 'ProgramData', 'Belgeler', 'Masaüstü', 'D:', 'E:'];
  return taramaKokleri().flatMap((yol, i) => {
    const tamYol = path.resolve(yol);
    if (!gezginYolu(tamYol, [tamYol])) return [];
    return [{ ad: process.env.ECZAM_TARAMA_KOKLERI ? path.basename(tamYol) : etiketler[i], yol: tamYol }];
  });
}

function gezginYolu(yol, kokler = taramaKokleri().map((k) => path.resolve(k)), dosya = false) {
  if (typeof yol !== 'string' || !path.isAbsolute(yol) || path.resolve(yol) !== yol || sistemKlasoruMu(yol)) return null;
  if (!kokler.some((kok) => kokIcinde(kok, yol))) return null;
  try {
    const st = fs.lstatSync(yol);
    if (dosya ? !st.isFile() : !st.isDirectory()) return null;
    // Sembolik bağlantı, junction ve kısa Windows adlarıyla kök denetiminin aşılmasını engeller.
    const gercek = fs.realpathSync.native(yol);
    if (path.relative(yol, gercek) !== '' || sistemKlasoruMu(gercek)) return null;
    return gercek;
  } catch {
    return null;
  }
}

function klasorListele(yol) {
  const dizin = gezginYolu(yol);
  if (!dizin) return null;
  try {
    const girdiler = fs.readdirSync(dizin, { withFileTypes: true })
      .filter((g) => !sistemKlasoruMu(g.name) && (g.isDirectory() || g.isFile()))
      .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name, 'tr-TR'));
    return { girdiler: girdiler.map((g) => ({ ad: g.name, klasor: g.isDirectory(), ...(g.isDirectory() ? { yol: path.join(dizin, g.name) } : {}) })) };
  } catch {
    return null;
  }
}

// Kok klasorlerde adi eczane programina benzeyen klasorleri bul, iclerinde veri dosyalarini topla
function klasorTara(kokler = taramaKokleri(), secim) {
  const programlar = new Map();
  const dosyalar = [];
  const sebepler = [];
  let sinirAsildi = false;
  let okunanKokSayisi = 0;
  let gezilenKlasorSayisi = 0;
  const klasorSiniri = 10000;
  const ekleProgram = (ad, yol) => {
    const k = yol.toLocaleLowerCase('tr-TR');
    if (!programlar.has(k)) programlar.set(k, { ad, yol, kaynak: 'klasor' });
  };
  const gez = (dizin, derinlik, program, durum) => {
    if (dosyalar.length >= EN_FAZLA_DOSYA) {
      sinirAsildi = true;
      return;
    }
    if (derinlik > (secim?.derinlik ?? 5)) return;
    if (secim && gezilenKlasorSayisi++ >= klasorSiniri) return;
    let girdiler;
    try {
      girdiler = fs.readdirSync(dizin, { withFileTypes: true });
    } catch (err) {
      if (izinHatasiMi(err)) durum.izinHatasi++;
      return;
    }
    for (const g of girdiler) {
      const yol = path.join(dizin, g.name);
      if (g.isDirectory()) {
        if (sistemKlasoruMu(yol) || (secim ? secim.haric.has(yol) : ATLA_KLASOR.test(g.name))) continue;
        gez(yol, derinlik + 1, program, durum);
      } else if (g.isFile()) {
        const uz = path.extname(g.name).slice(1).toLowerCase();
        if (!VERI_UZANTI.has(uz)) continue;
        let st;
        try {
          st = fs.statSync(yol);
        } catch (err) {
          if (izinHatasiMi(err)) durum.izinHatasi++;
          continue;
        }
        if (!st.size) continue;
        if (st.size > EN_BUYUK_DOSYA || ((uz === 'txt' || uz === 'json') && st.size > 50 * 1024 * 1024)) {
          durum.atlananBuyuk++;
          continue;
        }
        if (secim?.gorulen.has(yol)) continue;
        secim?.gorulen.add(yol);
        dosyalar.push({ yol, ad: g.name, uzanti: uz, boyut: st.size, degisme: st.mtime.toISOString(), program });
        if (dosyalar.length >= EN_FAZLA_DOSYA) {
          sinirAsildi = true;
          return;
        }
      }
    }
  };
  for (const kok of kokler) {
    if (sistemKlasoruMu(kok)) continue;
    if (secim) {
      if ([...secim.haric].some((yol) => kokIcinde(yol, kok))) continue;
      const ad = path.basename(kok) || kok;
      const durum = { izinHatasi: 0, atlananBuyuk: 0 };
      const onceki = dosyalar.length;
      gez(kok, 0, ad, durum);
      if (durum.izinHatasi) sebepler.push({ bolum: 'klasor', kod: 'izin_yok', hedef: ad, neden: 'Bazı klasörlere veya dosyalara erişilemedi.' });
      if (durum.atlananBuyuk) sebepler.push({ bolum: 'klasor', kod: 'dosya_cok_buyuk', hedef: ad, neden: `${durum.atlananBuyuk} dosya boyut sınırını aştı.` });
      if (dosyalar.length === onceki && !durum.izinHatasi && !durum.atlananBuyuk) sebepler.push({ bolum: 'klasor', kod: 'dosya_yok', hedef: ad, neden: 'Klasörde desteklenen veri dosyası bulunamadı.' });
      continue;
    }
    let st;
    try {
      st = fs.statSync(kok);
    } catch (err) {
      if (izinHatasiMi(err)) sebepler.push({ bolum: 'klasor', kod: 'izin_yok', hedef: kok, neden: 'Klasöre erişim izni yok.' });
      else sebepler.push({ bolum: 'klasor', kod: 'klasor_yok', hedef: kok, neden: 'Klasör bulunamadı.' });
      continue;
    }
    if (!st.isDirectory()) {
      sebepler.push({ bolum: 'klasor', kod: 'klasor_yok', hedef: kok, neden: 'Klasör bulunamadı.' });
      continue;
    }
    let girdiler;
    try {
      girdiler = fs.readdirSync(kok, { withFileTypes: true });
    } catch (err) {
      if (izinHatasiMi(err)) sebepler.push({ bolum: 'klasor', kod: 'izin_yok', hedef: kok, neden: 'Klasör içeriğini okuma izni yok.' });
      else sebepler.push({ bolum: 'klasor', kod: 'klasor_okunamadi', hedef: kok, neden: 'Klasör okunamadı.' });
      continue;
    }
    okunanKokSayisi++;
    for (const g of girdiler) {
      if (!g.isDirectory() || !ANAHTAR.test(g.name) || KENDIMIZ.test(g.name)) continue;
      const yol = path.join(kok, g.name);
      if (sistemKlasoruMu(yol)) continue;
      ekleProgram(g.name, yol);
      const onceki = dosyalar.length;
      const durum = { izinHatasi: 0, atlananBuyuk: 0 };
      gez(yol, 1, g.name, durum);
      if (durum.izinHatasi > 0) {
        sebepler.push({ bolum: 'klasor', kod: 'izin_yok', hedef: g.name, neden: 'Klasör veya alt klasörlerinden birine erişim izni yok.' });
      }
      if (durum.atlananBuyuk > 0) {
        sebepler.push({ bolum: 'klasor', kod: 'dosya_cok_buyuk', hedef: g.name, neden: `${durum.atlananBuyuk} dosya boyut sınırını aştığı için atlandı.` });
      }
      if (dosyalar.length === onceki && !durum.izinHatasi && !durum.atlananBuyuk) {
        sebepler.push({ bolum: 'klasor', kod: 'dosya_yok', hedef: g.name, neden: 'Klasörde desteklenen veri dosyası bulunamadı.' });
      }
    }
  }
  if (sinirAsildi) {
    sebepler.push({ bolum: 'klasor', kod: 'dosya_siniri', hedef: 'Klasör taraması', neden: `Çok fazla dosya bulundu; ilk ${EN_FAZLA_DOSYA} dosya listelendi.` });
  }
  if (gezilenKlasorSayisi > klasorSiniri) {
    sebepler.push({ bolum: 'klasor', kod: 'klasor_siniri', hedef: 'Klasör taraması', neden: `İlk ${klasorSiniri.toLocaleString('tr-TR')} klasör tarandı. Daha az klasör veya daha küçük bir derinlik seçin.` });
  }
  if (!programlar.size && okunanKokSayisi > 0) {
    sebepler.push({ bolum: 'klasor', kod: 'program_klasoru_yok', hedef: 'Klasör taraması', neden: 'Taranan klasörlerde bilinen bir eczane programı klasörü bulunamadı.' });
  }
  return { programlar: [...programlar.values()], dosyalar, sebepler };
}

// ---- PowerShell kopru: islem adlari + parametreler (testte sahte calistirici enjekte edilir) ----
// Degerler PowerShell'e tek tirnakli metin olarak gecer: icindeki $(...), $degisken ve ` genisletilmez.
// (Dosya/tablo/sunucu adlari eski programdan gelir; "$(...)" iceren bir ad komut calistirmamali.)
const psMetin = (s) => `'${String(s).replace(/['\u2018\u2019\u201a\u201b]/g, (t) => t + t)}'`;
// Baglanti dizesinde ayirac olan ; ve " karakterleri ve satir sonlari atilir
const baglantiDegeri = (s) => String(s ?? '').replace(/[";\r\n]/g, '');
const SQL_BAGLANTI = `
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
function Ac-Kaynak([string]$d) {
  $b = New-Object System.Data.SqlClient.SqlConnectionStringBuilder
  $b.DataSource = $sunucu
  $b.InitialCatalog = $d
  $b.IntegratedSecurity = ($null -eq $kimlik)
  $b.ApplicationIntent = [System.Data.SqlClient.ApplicationIntent]::ReadOnly
  $b.Encrypt = $true
  $b.TrustServerCertificate = $true
  $b.ConnectTimeout = 5
  $b.Pooling = $false
  $cn = New-Object System.Data.SqlClient.SqlConnection
  $cn.ConnectionString = $b.ConnectionString
  if ($null -ne $kimlik) { $cn.Credential = $kimlik }
  try { $cn.Open(); return $cn } catch { $cn.Dispose(); throw }
}`;

function sqlBaslat(sunucu, sqlGiris) {
  return `${SQL_BAGLANTI}
$sunucu = ${psMetin(sunucu)}
$kimlik = $null
${sqlGiris ? `[Console]::InputEncoding = [System.Text.Encoding]::UTF8
$giris = [Console]::In.ReadToEnd() | ConvertFrom-Json
$s = ConvertTo-SecureString -String $giris.sifre -AsPlainText -Force
$s.MakeReadOnly()
$kimlik = New-Object System.Data.SqlClient.SqlCredential -ArgumentList $giris.kullanici, $s
Remove-Variable giris` : ''}`;
}

const SQL_HATA_KODU = `
function Hata-Kodu($e) {
  while ($null -ne $e -and $e -isnot [System.Data.SqlClient.SqlException]) { $e = $e.InnerException }
  if ($null -ne $e) {
    $numaralar = @($e.Errors | ForEach-Object { $_.Number })
    if (4060 -in $numaralar -or 916 -in $numaralar -or 229 -in $numaralar -or 4064 -in $numaralar) { return 'izin_yok' }
    if (18456 -in $numaralar -or 18452 -in $numaralar -or 18486 -in $numaralar -or 18487 -in $numaralar -or 18488 -in $numaralar) { return 'kimlik_gecersiz' }
  }
  return 'sunucu_yok'
}`;

const BETIKLER = {
  // Kayit defterindeki yuklu programlar ve yerel SQL Server ornekleri (64/32 bit kayit, calisan servisler, LocalDB)
  programlar: () => `
$ErrorActionPreference='SilentlyContinue'
$k = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
$p = Get-ItemProperty $k | Where-Object { $_.DisplayName } | Select-Object DisplayName, InstallLocation, Publisher, DisplayVersion
$s = @()
foreach ($yol in 'HKLM:\\SOFTWARE\\Microsoft\\Microsoft SQL Server\\Instance Names\\SQL','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Microsoft SQL Server\\Instance Names\\SQL') {
  $n = Get-ItemProperty $yol
  if ($n) { $s += $n.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' } | ForEach-Object { $_.Name } }
}
foreach ($yol in 'HKLM:\\SOFTWARE\\Microsoft\\Microsoft SQL Server','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Microsoft SQL Server') {
  $n = Get-ItemProperty $yol
  if ($n -and $n.InstalledInstances) { $s += @($n.InstalledInstances) }
}
$servisler = Get-Service *SQL* | Where-Object { $_.Status -eq 'Running' -and ($_.Name -eq 'MSSQLSERVER' -or $_.Name -like 'MSSQL$*') } | ForEach-Object { if ($_.Name -eq 'MSSQLSERVER') { 'MSSQLSERVER' } else { $_.Name -replace '^MSSQL\\$', '' } }
$l = @()
$ldir = Join-Path $env:LOCALAPPDATA 'Microsoft\\Microsoft SQL Server Local DB\\Instances'
if (Test-Path -LiteralPath $ldir) { $l += Get-ChildItem -LiteralPath $ldir -Directory | ForEach-Object { $_.Name } }
if (Get-Command sqllocaldb -ErrorAction SilentlyContinue) {
  $l += (& sqllocaldb info) | Where-Object { $_ } | ForEach-Object { $_.Trim() } | Where-Object { $_ -match '^[\\w$.-]+$' }
}
@{ programlar = @($p); sql = @((@($s) + @($servisler)) | Where-Object { $_ } | Sort-Object -Unique); localdb = @($l | Where-Object { $_ } | Sort-Object -Unique) } | ConvertTo-Json -Depth 4 -Compress`,
  sqlDene: ({ sunucu, sqlGiris }) => `
${sqlBaslat(sunucu, sqlGiris)}
${SQL_HATA_KODU}
try {
  $cn = Ac-Kaynak 'master'
  try {
    $c = $cn.CreateCommand()
    $c.CommandText = 'SELECT name, HAS_DBACCESS(name) FROM sys.databases ORDER BY name'
    $r = $c.ExecuteReader()
    $dbs = @(while ($r.Read()) { @{ ad = $r.GetString(0); satir = $null; durum = 'izin_yok'; erisim = (!$r.IsDBNull(1) -and $r.GetInt32(1) -eq 1) } })
  } finally { $cn.Dispose() }
  foreach ($d in $dbs) {
    if (!$d.erisim) { continue }
    try {
      $cn = Ac-Kaynak $d.ad
      try {
        $c = $cn.CreateCommand(); $c.CommandTimeout = 5
        $c.CommandText = 'SELECT COALESCE(SUM(p.rows), 0) FROM sys.tables t JOIN sys.partitions p ON p.object_id = t.object_id WHERE p.index_id IN (0,1)'
        $d.satir = [int64]$c.ExecuteScalar()
        $d.durum = 'baglandi'
      } finally { $cn.Dispose() }
    } catch { $d.durum = Hata-Kodu $_.Exception }
  }
  @{ durum = 'baglandi'; veritabanlari = $dbs } | ConvertTo-Json -Depth 4 -Compress
} catch { @{ durum = (Hata-Kodu $_.Exception) } | ConvertTo-Json -Compress }`,
  // Bir SQL Server orneginde kullanici veritabanlari, tablolari, satir sayilari ve sutunlari
  sqlListele: ({ sunucu, veritabani, sqlGiris }) => `
${sqlBaslat(sunucu, sqlGiris)}
${SQL_HATA_KODU}
$sonuc = @()
${veritabani ? `$dbs = @(${psMetin(veritabani)})` : `
$cn = Ac-Kaynak 'master'
try {
  $c = $cn.CreateCommand(); $c.CommandText = "SELECT name FROM sys.databases WHERE database_id > 4 AND state = 0"
  $r = $c.ExecuteReader(); $dbs = @(while ($r.Read()) { $r.GetString(0) })
} finally { $cn.Dispose() }
`}
foreach ($d in $dbs) {
  try {
    $cn = Ac-Kaynak $d
    try {
      $c = $cn.CreateCommand()
      $c.CommandText = "SELECT s.name, t.name, SUM(p.rows), STUFF((SELECT '|' + c.name FROM sys.columns c WHERE c.object_id = t.object_id ORDER BY c.column_id FOR XML PATH(''), TYPE).value('.', 'nvarchar(max)'), 1, 1, '') FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0,1) GROUP BY s.name, t.name, t.object_id"
      $r = $c.ExecuteReader()
      while ($r.Read()) { $sonuc += @{ veritabani = $d; sema = $r.GetString(0); tablo = $r.GetString(1); satir = [int64]$r.GetValue(2); sutunlar = [string]$r.GetValue(3) } }
    } finally { $cn.Dispose() }
  } catch {
    ${veritabani ? "@{ durum = (Hata-Kodu $_.Exception) } | ConvertTo-Json -Compress; return" : "[Console]::Error.WriteLine('ECZAM_YEREL_SQL')"}
  }
}
@($sonuc) | ConvertTo-Json -Depth 3 -Compress`,
  // Secilen tabloyu CSV'ye (UTF-8) disa aktar
  sqlAktar: ({ sunucu, veritabani, sema, tablo, cikti, ust, sqlGiris }) => `
${sqlBaslat(sunucu, sqlGiris)}
$cn = Ac-Kaynak ${psMetin(veritabani)}
try {
  $c = $cn.CreateCommand(); $c.CommandTimeout = 120
  $c.CommandText = ${psMetin(`SELECT TOP ${Math.min(100000, Math.max(1, Number.parseInt(ust, 10) || 100000))} * FROM [${String(sema).replace(/]/g, ']]')}].[${String(tablo).replace(/]/g, ']]')}]`)}
  $da = New-Object System.Data.SqlClient.SqlDataAdapter $c; $dt = New-Object System.Data.DataTable; [void]$da.Fill($dt)
} finally { $cn.Dispose() }
$dt | Select-Object * -ExcludeProperty RowError, RowState, Table, ItemArray, HasErrors | Export-Csv -Path ${psMetin(cikti)} -NoTypeInformation -Encoding UTF8
'{"ok":true}'`,
  // Access dosyasindaki tablolar ve sutunlar
  accessListele: ({ dosya }) => `
$ErrorActionPreference='Stop'
$sonuc = @()
foreach ($pr in 'Microsoft.ACE.OLEDB.16.0','Microsoft.ACE.OLEDB.12.0','Microsoft.Jet.OLEDB.4.0') {
  try {
    $cn = New-Object System.Data.OleDb.OleDbConnection ("Provider=$pr;Data Source=" + ${psMetin(baglantiDegeri(dosya))} + ';Mode=Read')
    $cn.Open()
    $t = $cn.GetSchema('Tables') | Where-Object { $_.TABLE_TYPE -eq 'TABLE' }
    foreach ($x in $t) {
      $ad = $x.TABLE_NAME
      $sut = ($cn.GetSchema('Columns', @($null, $null, $ad)) | Sort-Object ORDINAL_POSITION | ForEach-Object { $_.COLUMN_NAME }) -join '|'
      $guvenliAd = $ad.Replace(']', ']]')
      $c = $cn.CreateCommand(); $c.CommandText = "SELECT COUNT(*) FROM [$guvenliAd]"; $say = $c.ExecuteScalar()
      $sonuc += @{ tablo = $ad; satir = [int64]$say; sutunlar = $sut; surucu = $pr }
    }
    $cn.Close(); break
  } catch {
    [Console]::Error.WriteLine('ECZAM_YEREL_ACCESS')
  }
}
@($sonuc) | ConvertTo-Json -Depth 3 -Compress`,
  accessAktar: ({ dosya, tablo, surucu, cikti }) => `
$ErrorActionPreference='Stop'
$cn = New-Object System.Data.OleDb.OleDbConnection ${psMetin(`Provider=${baglantiDegeri(surucu)};Data Source=${baglantiDegeri(dosya)};Mode=Read`)}; $cn.Open()
$c = $cn.CreateCommand(); $c.CommandText = ${psMetin(`SELECT * FROM [${String(tablo).replace(/]/g, ']]')}]`)}
$da = New-Object System.Data.OleDb.OleDbDataAdapter $c; $dt = New-Object System.Data.DataTable; [void]$da.Fill($dt); $cn.Close()
$dt | Select-Object * -ExcludeProperty RowError, RowState, Table, ItemArray, HasErrors | Export-Csv -Path ${psMetin(cikti)} -NoTypeInformation -Encoding UTF8
'{"ok":true}'`
};

function gercekPowershell(islem, parametreler = {}) {
  const betik = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n${BETIKLER[islem](parametreler)}`;
  // Jet (eski .mdb) surucusu yalnizca 32 bit; ilk deneme 64 bit PowerShell
  const exe = parametreler.x86 ? path.join(process.env.SystemRoot || 'C:\\Windows', 'SysWOW64', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : 'powershell.exe';
  return new Promise((coz, reddet) => {
    const surec = childProcess.execFile(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', betik], { timeout: 180000, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      // Hata ayrıntısında dosya yolu ve bağlantı bilgisi olabilir.
      const kodlar = String(stderr || '').split(/\r?\n/);
      if (kodlar.includes('ECZAM_YEREL_SQL')) console.error('Yerel kaynak: bir SQL veritabanı taranamadı.');
      if (kodlar.includes('ECZAM_YEREL_ACCESS')) console.error('Yerel kaynak: bir Access sürücüsüyle dosya taranamadı.');
      if (err) {
        const teshis = sqlHataNedeni(err);
        return reddet(Object.assign(new Error('PowerShell işlemi tamamlanamadı'), { code: err.code, killed: err.killed, teshis }));
      }
      const metin = String(stdout || '').trim();
      try {
        coz(metin ? JSON.parse(metin) : null);
      } catch {
        reddet(new Error('PowerShell çıktısı okunamadı'));
      }
    });
    if (parametreler.sqlGiris) {
      surec.stdin.on('error', () => {});
      surec.stdin.end(JSON.stringify(parametreler.sqlGiris), 'utf8');
    }
  });
}

let powershell = gercekPowershell;
const powershellAyarla = (fn) => (powershell = fn || gercekPowershell);
const dizi = (x) => (Array.isArray(x) ? x : x ? [x] : []);

// Sutun adlarindan tablonun ise yarayip yaramadigini puanla (urun/musteri/tedarikci)
function tabloPuani(sutunlar, ad = '') {
  const basliklar = sutunlar.split('|').filter(Boolean);
  const tur = V.turTahmin(ad, basliklar);
  const es = V.eslestir(tur, basliklar);
  const alanlar = new Set(Object.values(es));
  const eksik = V.eksikAlan(tur, es);
  let puan = alanlar.size;
  if (tur === 'urun' && alanlar.has('barkod') && (alanlar.has('satis_fiyati') || alanlar.has('stok'))) puan += 4;
  if (tur === 'musteri' && alanlar.has('ad_soyad') && (alanlar.has('telefon') || alanlar.has('tc_no'))) puan += 3;
  if (tur === 'tedarikci' && alanlar.has('firma_adi') && alanlar.has('vergi_no')) puan += 3;
  return { tur, puan: eksik ? 0 : puan, alanlar: [...alanlar] };
}

function sqlOrnekAdi(ad) {
  const temiz = String(ad || '').trim();
  if (!temiz) return null;
  if (/^\(localdb\)\\/i.test(temiz)) return `(localdb)\\${temiz.slice('(localdb)\\'.length)}`;
  if (/^(?:\.|localhost|127\.0\.0\.1|\(local\))(?:\\.+)?$/i.test(temiz)) return temiz;
  const ornek = temiz.replace(/^MSSQL\$/i, '');
  return /^MSSQLSERVER$/i.test(ornek) ? 'localhost' : `localhost\\${ornek}`;
}

function localdbOrnekAdi(ad) {
  const temiz = String(ad || '').trim();
  if (!temiz) return null;
  return /^\(localdb\)\\/i.test(temiz) ? `(localdb)\\${temiz.slice('(localdb)\\'.length)}` : `(localdb)\\${temiz}`;
}

function sqlOrnekleriTopla(r) {
  const gorulen = new Map();
  const ekle = (sunucu) => {
    if (!sunucu) return;
    const anahtar = sunucu.toLocaleLowerCase('tr-TR');
    if (!gorulen.has(anahtar)) gorulen.set(anahtar, sunucu);
  };
  for (const ad of [...dizi(r?.sql), ...dizi(r?.sql32), ...dizi(r?.servisler)]) ekle(sqlOrnekAdi(ad));
  for (const ad of dizi(r?.localdb)) ekle(localdbOrnekAdi(ad));
  return [...gorulen.values()];
}

const sqlAdaylari = (tablolar) => tablolar.filter((t) => t.puan >= 3).sort((a, b) => b.puan - a.puan || b.satir - a.satir);
const SQL_DURUM = {
  baglandi: 'Bağlandı.',
  sunucu_yok: 'Sunucu bulunamadı veya yanıt vermedi.',
  kimlik_gecersiz: 'Kullanıcı adı ya da şifre yanlış.',
  izin_yok: 'Bu kullanıcının veritabanına erişim izni yok.'
};

async function sqlSunuculari() {
  if (process.platform !== 'win32' && powershell === gercekPowershell) return [];
  return sqlOrnekleriTopla(await powershell('programlar'));
}

function sqlAyarlari({ sunucu, giris, kullanici, sifre }) {
  if (typeof sunucu !== 'string' || sunucu.length > 256) return null;
  const ad = sunucu.trim();
  const [makine, ornek] = ad.split('\\');
  const yerel = ['.', 'localhost', '127.0.0.1', '(local)', '(localdb)', os.hostname().toLocaleLowerCase('tr-TR')];
  if (!yerel.includes(makine.toLocaleLowerCase('tr-TR')) || (ad.includes('\\') && !/^[\p{L}\p{N}_$-][\p{L}\p{N}_$.-]*$/u.test(ornek || '')) || ad.split('\\').length > 2) return null;
  if (giris === 'windows') return { sunucu: ad };
  if (giris !== 'sql' || typeof kullanici !== 'string' || !kullanici.trim() || kullanici.length > 128 || typeof sifre !== 'string' || !sifre || sifre.length > 128) return null;
  return { sunucu: ad, sqlGiris: { kullanici, sifre } };
}

function sqlDurumu(kod) {
  const durum = Object.hasOwn(SQL_DURUM, kod) ? kod : 'sunucu_yok';
  return { durum, mesaj: SQL_DURUM[durum] };
}

async function sqlDene(ayar) {
  try {
    const sonuc = await powershell('sqlDene', ayar);
    return {
      ...sqlDurumu(sonuc?.durum),
      veritabanlari: dizi(sonuc?.veritabanlari).map((d) => ({ ad: d.ad, satir: d.satir, ...sqlDurumu(d.durum) }))
    };
  } catch {
    return { ...sqlDurumu('sunucu_yok'), veritabanlari: [] };
  }
}

async function sqlSecileniOku(ayar, veritabani) {
  const k = { tur: 'sqlserver', ad: veritabani, veritabani, sunucu: ayar.sunucu };
  const uyari = (metin) => ({ tablolar: [], uyarilar: [`${veritabani}: ${metin}`] });
  let sonuc;
  try {
    sonuc = await powershell('sqlListele', { ...ayar, veritabani });
  } catch {
    return uyari(SQL_DURUM.sunucu_yok);
  }
  if (sonuc?.durum) return uyari(sqlDurumu(sonuc.durum).mesaj);
  k.adaylar = sqlAdaylari(dizi(sonuc).filter((t) => t.satir > 0).map((t) => ({ ...t, ...tabloPuani(t.sutunlar, t.tablo) })));
  if (!k.adaylar.length) return uyari('Eşleştirilebilen dolu tablo bulunamadı.');
  return kaynakOku(k, ayar.sqlGiris);
}

// ---- Tarama: programlar + kaynaklar ----
async function tara(secim) {
  const d = desteklenirMi();
  if (!d.destek) return { ...d, programlar: [], kaynaklar: [], sebepler: [] };
  const { programlar, dosyalar, sebepler } = secim ? klasorTara(secim.klasorler, { ...secim, gorulen: new Set() }) : klasorTara();
  const kaynaklar = [];
  const id = (s) => crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
  for (const f of dosyalar) {
    const okunur = OKUNUR.has(f.uzanti) || ((f.uzanti === 'mdb' || f.uzanti === 'accdb') && process.platform === 'win32');
    kaynaklar.push({
      id: id('d:' + f.yol),
      tur: f.uzanti === 'mdb' || f.uzanti === 'accdb' ? 'access' : 'dosya',
      program: f.program,
      ad: f.ad,
      yol: f.yol,
      boyut: f.boyut,
      degisme: f.degisme,
      okunur,
      neden: okunur ? null : { bak: 'SQL Server yedeği; program açıkken veritabanından okunur (aşağıda SQL Server kaynağı varsa onu seçin).', fdb: 'Firebird veritabanı doğrudan okunamıyor; programdan Excel\'e aktarın.', gdb: 'Firebird veritabanı doğrudan okunamıyor; programdan Excel\'e aktarın.', mdf: 'SQL Server veri dosyası; veritabanı kaynağından okunur.' }[f.uzanti] || 'Bu bilgisayarda okunamıyor'
    });
  }
  let sqlOrnekleri = [];
  if (secim) return { destek: true, programlar, kaynaklar, sebepler };
  if (process.platform === 'win32' || powershell !== gercekPowershell) {
    try {
      const r = (await powershell('programlar')) || {};
      for (const p of dizi(r.programlar)) {
        if (ANAHTAR.test(`${p.DisplayName} ${p.Publisher || ''}`) && !KENDIMIZ.test(p.DisplayName) && !sistemKlasoruMu(p.InstallLocation)) programlar.push({ ad: p.DisplayName, yol: p.InstallLocation || null, surum: p.DisplayVersion || null, kaynak: 'kayit' });
      }
      sqlOrnekleri = sqlOrnekleriTopla(r);
      if (!sqlOrnekleri.length) {
        sebepler.push({ bolum: 'sqlserver', kod: 'sql_servisi_yok', hedef: 'SQL Server', neden: 'Bu bilgisayarda kurulu bir SQL Server servisi bulunamadı.' });
      }
    } catch (err) {
      sebepler.push(powershellHataNedeni(err));
    }
  } else {
    sebepler.push({ bolum: 'sqlserver', kod: 'sql_servisi_yok', hedef: 'SQL Server', neden: 'SQL Server taraması yalnızca Windows bilgisayarlarda çalışır.' });
  }
  for (const sunucu of sqlOrnekleri) {
    let tablolar;
    try {
      tablolar = dizi(await powershell('sqlListele', { sunucu }));
    } catch (err) {
      const { kod, neden } = err.teshis || sqlHataNedeni(err);
      sebepler.push({ bolum: 'sqlserver', kod, hedef: `SQL Server (${sunucu})`, neden });
      continue;
    }
    if (!tablolar.length) {
      sebepler.push({ bolum: 'sqlserver', kod: 'veritabani_yok', hedef: `SQL Server (${sunucu})`, neden: 'SQL Server örneğine bağlanıldı ancak okunabilecek kullanıcı veritabanı veya tablo bulunamadı.' });
      continue;
    }
    // Veritabani bazinda grupla; eczane programina ait gibi duran veritabanlari once
    const gruplar = new Map();
    for (const t of tablolar) {
      if (!gruplar.has(t.veritabani)) gruplar.set(t.veritabani, []);
      gruplar.get(t.veritabani).push(t);
    }
    for (const [vt, ts] of gruplar) {
      const dolu = ts.filter((t) => t.satir > 0);
      if (!dolu.length) {
        sebepler.push({ bolum: 'sqlserver', kod: 'bos_veritabani', hedef: `${vt} (SQL Server ${sunucu})`, neden: `${ts.length} tablo incelendi ancak hepsi boş (0 satır).` });
        continue;
      }
      const puanli = dolu.map((t) => ({ ...t, ...tabloPuani(t.sutunlar, t.tablo) }));
      const adaylar = sqlAdaylari(puanli);
      if (!adaylar.length) {
        const enYuksek = Math.max(...puanli.map((t) => t.puan));
        sebepler.push({ bolum: 'sqlserver', kod: 'tablo_esigi_altinda', hedef: `${vt} (SQL Server ${sunucu})`, neden: `${dolu.length} dolu tablo incelendi ancak hiçbiri ürün, müşteri veya tedarikçi tablosu eşiğine (en az 3 puan) ulaşamadı (en yüksek puan: ${enYuksek}).` });
        continue;
      }
      kaynaklar.push({
        id: id(`s:${sunucu}:${vt}`),
        tur: 'sqlserver',
        program: ANAHTAR.test(vt) ? vt : null,
        ad: `${vt} (SQL Server ${sunucu})`,
        sunucu,
        veritabani: vt,
        okunur: true,
        tablo_sayisi: ts.length,
        adaylar: adaylar.slice(0, 12).map((t) => ({ sema: t.sema, tablo: t.tablo, satir: t.satir, tur: t.tur, puan: t.puan, alanlar: t.alanlar }))
      });
    }
  }
  // Onerilen kaynaklar ustte: SQL Server > Access > veri dosyalari (yeni ve buyuk olan once)
  const sira = { sqlserver: 0, access: 1, dosya: 2 };
  kaynaklar.sort((a, b) => sira[a.tur] - sira[b.tur] || (b.okunur ? 1 : 0) - (a.okunur ? 1 : 0) || String(b.degisme || '').localeCompare(String(a.degisme || '')));
  return { destek: true, programlar, kaynaklar, sebepler };
}

// ---- Secilen kaynagi tablolara cevir ----
async function kaynakOku(k, sqlGiris) {
  if (k.tur === 'dosya') return dosyadanTablolar(fs.readFileSync(k.yol), k.ad);
  const gecici = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-yerel-'));
  const tablolar = [];
  const uyarilar = [];
  try {
    if (k.tur === 'sqlserver') {
      // Yalnizca isimize yarayan aday tablolar disa aktarilir (yuzlerce tablo okunmaz)
      for (const [i, t] of (k.adaylar || []).slice(0, 8).entries()) {
        const cikti = path.join(gecici, `t${i}.csv`);
        try {
          await powershell('sqlAktar', { sunucu: k.sunucu, veritabani: k.veritabani, sema: t.sema, tablo: t.tablo, cikti, ust: 100000, sqlGiris });
          const r = dosyadanTablolar(fs.readFileSync(cikti), `${k.veritabani}.${t.tablo}.csv`);
          tablolar.push(...r.tablolar.map((x) => ({ ...x, kaynak: `${k.veritabani} › ${t.sema}.${t.tablo}` })));
        } catch (err) {
          uyarilar.push(`${t.tablo}: okunamadı (${okumaHatasiMetni(err)})`);
        }
      }
    } else if (k.tur === 'access') {
      let liste = [];
      for (const x86 of [false, true]) {
        try {
          liste = dizi(await powershell('accessListele', { dosya: k.yol, x86 }));
          if (liste.length) {
            liste = liste.map((t) => ({ ...t, x86 }));
            break;
          }
        } catch {
          /* diger mimariyi dene */
        }
      }
      if (!liste.length) uyarilar.push(`${k.ad}: Access sürücüsü bulunamadı ya da dosya kilitli. Eski programı kapatıp tekrar deneyin veya listeleri Excel'e aktarın.`);
      const adaylar = liste
        .filter((t) => t.satir > 0)
        .map((t) => ({ ...t, ...tabloPuani(t.sutunlar, t.tablo) }))
        .filter((t) => t.puan >= 3)
        .sort((a, b) => b.puan - a.puan)
        .slice(0, 8);
      for (const [i, t] of adaylar.entries()) {
        const cikti = path.join(gecici, `a${i}.csv`);
        try {
          await powershell('accessAktar', { dosya: k.yol, tablo: t.tablo, surucu: t.surucu, cikti, x86: t.x86 });
          const r = dosyadanTablolar(fs.readFileSync(cikti), `${t.tablo}.csv`);
          tablolar.push(...r.tablolar.map((x) => ({ ...x, kaynak: `${k.ad} › ${t.tablo}` })));
        } catch (err) {
          uyarilar.push(`${t.tablo}: okunamadı (${okumaHatasiMetni(err)})`);
        }
      }
    }
  } finally {
    fs.rmSync(gecici, { recursive: true, force: true });
  }
  return { tablolar, uyarilar };
}

module.exports = { desteklenirMi, tara, kaynakOku, klasorTara, gezginKokleri, gezginYolu, klasorListele, sqlSunuculari, sqlAyarlari, sqlDene, sqlSecileniOku, tabloPuani, powershellAyarla, BETIKLER };
