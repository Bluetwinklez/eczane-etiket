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
const { execFile } = require('child_process');
const { dosyadanTablolar, okumaHatasiMetni } = require('./veriOkuyucu');
const V = require('./veriTasima');

const ANAHTAR = /eczanem|eczane|farmakom|farma|pharma|ecza|medula|ilac|ilaç|recete|reçete/i;
const KENDIMIZ = /eczam/i; // kendi kurulumumuzu atla
const VERI_UZANTI = new Set(['dbf', 'db', 'sqlite', 's3db', 'db3', 'xls', 'xlsx', 'csv', 'txt', 'sql', 'json', 'zip', 'mdb', 'accdb', 'bak', 'fdb', 'gdb', 'mdf']);
const OKUNUR = new Set(['dbf', 'db', 'sqlite', 's3db', 'db3', 'xls', 'xlsx', 'csv', 'txt', 'sql', 'json', 'zip']);
const ATLA_KLASOR = /^(node_modules|\.git|windows|winsxs|\$recycle\.bin|system volume information|temp|tmp|cache|logs?|backup_old)$/i;
const SISTEM_KLASOR_PARCA = /^(windows|winsxs|system32|syswow64|\$recycle\.bin|system volume information|recovery|boot|perflogs|msocache)$/i;
const EN_FAZLA_DOSYA = 400;
const EN_BUYUK_DOSYA = 1.5 * 1024 * 1024 * 1024;

function sistemKlasoruMu(yol) {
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

// Kok klasorlerde adi eczane programina benzeyen klasorleri bul, iclerinde veri dosyalarini topla
function klasorTara(kokler = taramaKokleri()) {
  const programlar = new Map();
  const dosyalar = [];
  const sebepler = [];
  let sinirAsildi = false;
  let okunanKokSayisi = 0;
  const ekleProgram = (ad, yol) => {
    const k = yol.toLocaleLowerCase('tr-TR');
    if (!programlar.has(k)) programlar.set(k, { ad, yol, kaynak: 'klasor' });
  };
  const gez = (dizin, derinlik, program, durum) => {
    if (dosyalar.length >= EN_FAZLA_DOSYA) {
      sinirAsildi = true;
      return;
    }
    if (derinlik > 5) return;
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
        if (!ATLA_KLASOR.test(g.name) && !sistemKlasoruMu(yol)) gez(yol, derinlik + 1, program, durum);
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
const BETIKLER = {
  // Kayit defterindeki yuklu programlar
  programlar: () => `
$ErrorActionPreference='SilentlyContinue'
$k = 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKLM:\\SOFTWARE\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*','HKCU:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'
$p = Get-ItemProperty $k | Where-Object { $_.DisplayName } | Select-Object DisplayName, InstallLocation, Publisher, DisplayVersion
$s = @()
$n = Get-ItemProperty 'HKLM:\\SOFTWARE\\Microsoft\\Microsoft SQL Server\\Instance Names\\SQL'
if ($n) { $s = $n.PSObject.Properties | Where-Object { $_.Name -notlike 'PS*' } | ForEach-Object { $_.Name } }
@{ programlar = @($p); sql = @($s) } | ConvertTo-Json -Depth 4 -Compress`,
  // Bir SQL Server orneginde kullanici veritabanlari, tablolari, satir sayilari ve sutunlari
  sqlListele: ({ sunucu }) => `
$ErrorActionPreference='Stop'
$sonuc = @()
$cs = ${psMetin(`Server=${baglantiDegeri(sunucu)};Database=master;Integrated Security=True;TrustServerCertificate=True;Connect Timeout=5`)}
$cn = New-Object System.Data.SqlClient.SqlConnection $cs; $cn.Open()
$c = $cn.CreateCommand(); $c.CommandText = "SELECT name FROM sys.databases WHERE database_id > 4 AND state = 0"
$r = $c.ExecuteReader(); $dbs = @(); while ($r.Read()) { $dbs += $r.GetString(0) }; $r.Close(); $cn.Close()
foreach ($d in $dbs) {
  try {
    $cn = New-Object System.Data.SqlClient.SqlConnection ($cs -replace 'Database=master', "Database=$d"); $cn.Open()
    $c = $cn.CreateCommand()
    $c.CommandText = "SELECT s.name, t.name, SUM(p.rows), STUFF((SELECT '|' + c.name FROM sys.columns c WHERE c.object_id = t.object_id ORDER BY c.column_id FOR XML PATH('')), 1, 1, '') FROM sys.tables t JOIN sys.schemas s ON s.schema_id = t.schema_id JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0,1) GROUP BY s.name, t.name, t.object_id"
    $r = $c.ExecuteReader()
    while ($r.Read()) { $sonuc += @{ veritabani = $d; sema = $r.GetString(0); tablo = $r.GetString(1); satir = [int64]$r.GetValue(2); sutunlar = [string]$r.GetValue(3) } }
    $r.Close(); $cn.Close()
  } catch {
    [Console]::Error.WriteLine('ECZAM_YEREL_SQL')
  }
}
@($sonuc) | ConvertTo-Json -Depth 3 -Compress`,
  // Secilen tabloyu CSV'ye (UTF-8) disa aktar
  sqlAktar: ({ sunucu, veritabani, sema, tablo, cikti, ust }) => `
$ErrorActionPreference='Stop'
$cs = ${psMetin(`Server=${baglantiDegeri(sunucu)};Database=${baglantiDegeri(veritabani)};Integrated Security=True;TrustServerCertificate=True;Connect Timeout=5`)}
$cn = New-Object System.Data.SqlClient.SqlConnection $cs; $cn.Open()
$c = $cn.CreateCommand(); $c.CommandTimeout = 120
$c.CommandText = ${psMetin(`SELECT TOP ${Math.min(100000, Math.max(1, Number.parseInt(ust, 10) || 100000))} * FROM [${String(sema).replace(/]/g, ']]')}].[${String(tablo).replace(/]/g, ']]')}]`)}
$da = New-Object System.Data.SqlClient.SqlDataAdapter $c; $dt = New-Object System.Data.DataTable; [void]$da.Fill($dt); $cn.Close()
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
      $c = $cn.CreateCommand(); $c.CommandText = "SELECT COUNT(*) FROM [$ad]"; $say = $c.ExecuteScalar()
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
    execFile(exe, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', betik], { timeout: 180000, maxBuffer: 64 * 1024 * 1024, windowsHide: true }, (err, stdout, stderr) => {
      // Hata ayrıntısında dosya yolu ve bağlantı bilgisi olabilir.
      const kodlar = String(stderr || '').split(/\r?\n/);
      if (kodlar.includes('ECZAM_YEREL_SQL')) console.error('Yerel kaynak: bir SQL veritabanı taranamadı.');
      if (kodlar.includes('ECZAM_YEREL_ACCESS')) console.error('Yerel kaynak: bir Access sürücüsüyle dosya taranamadı.');
      if (err) return reddet(err);
      const metin = String(stdout || '').trim();
      try {
        coz(metin ? JSON.parse(metin) : null);
      } catch {
        reddet(new Error('PowerShell çıktısı okunamadı'));
      }
    });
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

// ---- Tarama: programlar + kaynaklar ----
async function tara() {
  const d = desteklenirMi();
  if (!d.destek) return { ...d, programlar: [], kaynaklar: [], sebepler: [] };
  const { programlar, dosyalar, sebepler } = klasorTara();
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
  if (process.platform === 'win32' || powershell !== gercekPowershell) {
    try {
      const r = (await powershell('programlar')) || {};
      for (const p of dizi(r.programlar)) {
        if (ANAHTAR.test(`${p.DisplayName} ${p.Publisher || ''}`) && !KENDIMIZ.test(p.DisplayName)) programlar.push({ ad: p.DisplayName, yol: p.InstallLocation || null, surum: p.DisplayVersion || null, kaynak: 'kayit' });
      }
      sqlOrnekleri = dizi(r.sql).map((n) => (n === 'MSSQLSERVER' ? 'localhost' : `localhost\\${n}`));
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
      const { kod, neden } = sqlHataNedeni(err);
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
      const adaylar = puanli
        .filter((t) => t.puan >= 3)
        .sort((a, b) => b.puan - a.puan || b.satir - a.satir);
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
async function kaynakOku(k) {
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
          await powershell('sqlAktar', { sunucu: k.sunucu, veritabani: k.veritabani, sema: t.sema, tablo: t.tablo, cikti, ust: 100000 });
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

module.exports = { desteklenirMi, tara, kaynakOku, klasorTara, tabloPuani, powershellAyarla, BETIKLER };
