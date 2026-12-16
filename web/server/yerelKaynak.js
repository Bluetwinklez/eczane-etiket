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
const EN_FAZLA_DOSYA = 400;
const EN_BUYUK_DOSYA = 1.5 * 1024 * 1024 * 1024;

function desteklenirMi() {
  if (process.env.ECZAM_DEMO === '1') return { destek: false, neden: 'Deneme sürümünde bilgisayar taraması kapalı.' };
  if (process.env.RENDER || process.env.ECZAM_BULUT === '1') return { destek: false, neden: 'Sunucu bulutta çalışıyor; eczane bilgisayarındaki programlara erişemez. Eczam\'ı eczane bilgisayarına kurup oradan çalıştırın.' };
  if (process.platform !== 'win32' && !process.env.ECZAM_TARAMA_KOKLERI) return { destek: false, neden: 'Otomatik bulma Windows bilgisayarlarda çalışır.' };
  return { destek: true };
}

function taramaKokleri() {
  if (process.env.ECZAM_TARAMA_KOKLERI) return process.env.ECZAM_TARAMA_KOKLERI.split(';').map((k) => k.trim()).filter(Boolean);
  const kokler = ['C:\\', 'C:\\Program Files', 'C:\\Program Files (x86)', 'C:\\ProgramData', path.join(os.homedir(), 'Documents'), path.join(os.homedir(), 'Desktop'), 'D:\\', 'E:\\'];
  return kokler.filter((k) => {
    try {
      return fs.statSync(k).isDirectory();
    } catch {
      return false;
    }
  });
}

// Kok klasorlerde adi eczane programina benzeyen klasorleri bul, iclerinde veri dosyalarini topla
function klasorTara(kokler = taramaKokleri()) {
  const programlar = new Map();
  const dosyalar = [];
  const ekleProgram = (ad, yol) => {
    const k = yol.toLowerCase();
    if (!programlar.has(k)) programlar.set(k, { ad, yol, kaynak: 'klasor' });
  };
  const gez = (dizin, derinlik, program) => {
    if (dosyalar.length >= EN_FAZLA_DOSYA || derinlik > 5) return;
    let girdiler;
    try {
      girdiler = fs.readdirSync(dizin, { withFileTypes: true });
    } catch {
      return;
    }
    for (const g of girdiler) {
      const yol = path.join(dizin, g.name);
      if (g.isDirectory()) {
        if (!ATLA_KLASOR.test(g.name)) gez(yol, derinlik + 1, program);
      } else if (g.isFile()) {
        const uz = path.extname(g.name).slice(1).toLowerCase();
        if (!VERI_UZANTI.has(uz)) continue;
        let st;
        try {
          st = fs.statSync(yol);
        } catch {
          continue;
        }
        if (!st.size || st.size > EN_BUYUK_DOSYA) continue;
        // Metin dosyalari ancak kucukse ve eczane klasorundeyse alinir (log vb. disarida)
        if ((uz === 'txt' || uz === 'json') && st.size > 50 * 1024 * 1024) continue;
        dosyalar.push({ yol, ad: g.name, uzanti: uz, boyut: st.size, degisme: st.mtime.toISOString(), program });
        if (dosyalar.length >= EN_FAZLA_DOSYA) return;
      }
    }
  };
  for (const kok of kokler) {
    let girdiler;
    try {
      girdiler = fs.readdirSync(kok, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const g of girdiler) {
      if (!g.isDirectory() || !ANAHTAR.test(g.name) || KENDIMIZ.test(g.name)) continue;
      const yol = path.join(kok, g.name);
      ekleProgram(g.name, yol);
      gez(yol, 1, g.name);
    }
  }
  return { programlar: [...programlar.values()], dosyalar };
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
  if (!d.destek) return { ...d, programlar: [], kaynaklar: [] };
  const { programlar, dosyalar } = klasorTara();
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
    } catch {
      /* PowerShell yok / izin yok */
    }
  }
  for (const sunucu of sqlOrnekleri) {
    let tablolar;
    try {
      tablolar = dizi(await powershell('sqlListele', { sunucu }));
    } catch {
      continue;
    }
    // Veritabani bazinda grupla; eczane programina ait gibi duran veritabanlari once
    const gruplar = new Map();
    for (const t of tablolar) {
      if (!gruplar.has(t.veritabani)) gruplar.set(t.veritabani, []);
      gruplar.get(t.veritabani).push(t);
    }
    for (const [vt, ts] of gruplar) {
      const adaylar = ts
        .filter((t) => t.satir > 0)
        .map((t) => ({ ...t, ...tabloPuani(t.sutunlar, t.tablo) }))
        .filter((t) => t.puan >= 3)
        .sort((a, b) => b.puan - a.puan || b.satir - a.satir);
      if (!adaylar.length) continue;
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
  return { destek: true, programlar, kaynaklar };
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
