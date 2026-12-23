// Büyük satış tablolarının SQL Server ve .bak kaynağından bütün satırlarıyla geçici dosyaya alınması.
require('./ozelGecici');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { spawnSync } = require('node:child_process');
const { sunucuBaslat } = require('./helpers');
const Y = require('../server/yerelKaynak');
const isler = require('../server/sqlYedekIsleri');
const { satirlari, yazici, oku } = require('../server/tabloDisk');

const klasor = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-gecmis-kaynak-')));
test.after(() => fs.rmSync(klasor, { recursive: true, force: true }));

test('geçici dosya satırları olduğu gibi geri verir', () => {
  const yol = path.join(klasor, 'a.ndjson');
  const satirlar = [['ğüş\n"x"', 1.5, null], [], ['\u2028', '', 0], ...Array.from({ length: 5000 }, (_, i) => [i, 'İ'.repeat(i % 50)])];
  const y = yazici(yol);
  satirlar.forEach((s) => y.yaz(s));
  assert.deepEqual(y.bitir(), { yol, satir: satirlar.length });
  assert.deepEqual([...oku(yol)], satirlar);
});

test('.bak tablosu dosyaya alınınca bellekteki okumayla aynı satırları verir; bellekte yalnız ilk satırlar kalır', () => {
  const bak = path.join(klasor, 'tam.bak');
  fs.writeFileSync(bak, zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'fixtures', 'sql-yedek', 'tam.bak.gz'))));
  const istek = { yollar: [bak], kayit: null, sema: 'dbo', tablo: 'STOK', enCokBayt: 1e9 };
  const tam = isler.tabloOku({ ...istek, enCokSatir: 1e5 });
  const disk = path.join(klasor, 'stok.ndjson');
  const r = isler.tabloOku({ ...istek, enCokSatir: 100, disk, diskSatir: 1e6 });
  assert.deepEqual([r.satirlar.length, r.satir, r.disk.satir], [100, tam.satir, tam.satir]);
  assert.deepEqual([...satirlari(r)], tam.satirlar);
  assert.deepEqual(r.uyarilar, tam.uyarilar);
  const kesik = isler.tabloOku({ ...istek, enCokSatir: 100, disk, diskSatir: 500 });
  assert.deepEqual([kesik.disk.satir, kesik.satir], [500, tam.satir]);
});

test('PowerShell yazıcısı değerleri kültürden bağımsız yazar', { skip: process.platform !== 'win32' }, () => {
  const betik = Y.BETIKLER.sqlAktar({ sunucu: '.', veritabani: 'x', sema: 'dbo', tablo: 'S', dosya: 'C:\\x' });
  const islev = betik.slice(betik.indexOf('Add-Type -AssemblyName System.Web.Extensions'), betik.lastIndexOf('$cn = Ac-Kaynak'));
  const yol = path.join(klasor, 'ps.ndjson');
  const dosya = path.join(klasor, 'dene.ps1');
  // Gerçek SQL Server yerine aynı okuyucu arayüzünü veren bellek tablosu
  fs.writeFileSync(dosya, '\ufeff' + `
$ErrorActionPreference = 'Stop'
[Threading.Thread]::CurrentThread.CurrentCulture = 'tr-TR'
[Console]::OutputEncoding = [Text.Encoding]::UTF8
${islev}
$t = New-Object System.Data.DataTable
[void]$t.Columns.Add('TARIH', [datetime]); [void]$t.Columns.Add('TUTAR', [double]); [void]$t.Columns.Add('ADET', [int]); [void]$t.Columns.Add('AD', [string]); [void]$t.Columns.Add('RESIM', [byte[]])
[void]$t.Rows.Add([datetime]'2020-03-05T14:05:06', 1234.5, 3, "Ağrı ""kesici""", [byte[]](1,2))
[void]$t.Rows.Add([DBNull]::Value, [DBNull]::Value, 0, '', [DBNull]::Value)
$k = New-Object psobject
$k | Add-Member ScriptMethod ExecuteReader { return ,$t.CreateDataReader() }
ConvertTo-Json -InputObject (Yaz-Satirlar $k '${yol.replaceAll("'", "''")}') -Compress`);
  const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', dosya], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout), { yazilan: 2, basliklar: ['TARIH', 'TUTAR', 'ADET', 'AD', 'RESIM'], turler: ['DateTime', 'Double', 'Int32', 'String', 'Byte[]'] });
  assert.deepEqual([...oku(yol)], [['2020-03-05 14:05:06.0000000', '1234.5', '3', 'Ağrı "kesici"', null], [null, null, '0', '', null]]);
});

test('SQL Server satış tablosu 100.000 satırı aşsa da bütünüyle alınır; ürün tablosunun okunması değişmez', async (t) => {
  const s = await sunucuBaslat();
  const { db } = require('../server/db');
  const cagrilar = [];
  const N = 100200;
  const sutunlar = { SATIS: ['TARIH', 'BARKOD', 'URUNADI', 'ADET', 'TUTAR', 'FISNO', 'HASTATC'], STOK: ['BARKOD', 'URUNADI', 'STOK'] };
  Y.powershellAyarla(async (ad, p) => {
    cagrilar.push([ad, p.tablo, Boolean(p.dosya)]);
    if (ad === 'sqlListele') {
      return ['SATIS', 'STOK'].map((tablo) => ({
        vt: 'Deneme', sema: 'dbo', tablo, nesne_turu: 'U', satir: N, basliklar: sutunlar[tablo], turler: sutunlar[tablo].map(() => 'varchar'),
        satirlar: tablo === 'SATIS' ? [['2020-03-05 10:00:00.0000000', '8699504010012', 'Parol', '1', '10.50', '1', '10000000146']] : [['8690000888001', 'Yeni', '1']]
      }));
    }
    if (p.dosya) {
      const y = yazici(p.dosya);
      for (let i = 0; i < N; i++) y.yaz(['2020-03-05 10:00:00.0000000', '8699504010012', 'Parol', '1', '10.50', String(i), '10000000146']);
      const { satir } = y.bitir();
      return { basliklar: sutunlar.SATIS, turler: sutunlar.SATIS.map(() => 'varchar'), yazilan: satir, satir: N };
    }
    return { basliklar: sutunlar.STOK, turler: sutunlar.STOK.map(() => 'varchar'), satirlar: [['8690000888001', 'Yeni', '1']], satir: 1 };
  });
  t.after(async () => {
    Y.powershellAyarla(null);
    await s.kapat();
  });
  const tablolar = (await Y.sqlSecileniOku({ sunucu: '.' }, 'Deneme')).tablolar;
  const satis = tablolar.find((x) => x.basliklar.includes('FISNO'));
  const hazir = await Y.sqlTabloHazirla(satis, { sunucu: '.' });
  t.after(() => isler.geciciSil(hazir.disk.yol));
  assert.deepEqual([hazir.satirlar.length, hazir.disk.satir, hazir.toplam_satir], [100000, N, N]);
  const urun = await Y.sqlTabloHazirla(tablolar.find((x) => x !== satis), { sunucu: '.' });
  assert.equal(urun.disk, undefined);
  assert.deepEqual(cagrilar.slice(-2), [['sqlAktar', 'SATIS', true], ['sqlAktar', 'STOK', false]]);

  const V = require('../server/veriTasima');
  const G = require('../server/gecmisSatis');
  assert.deepEqual(G.yasakSutunlar(hazir), [6]);
  const eslestirme = V.eslestir('gecmis_satis', hazir.basliklar);
  const deneme = G.kuru(G.isTablosu(hazir), eslestirme, { subeId: 1 });
  assert.deepEqual([deneme.eklendi, deneme.hatali, deneme.gecmis.tutar_kurus], [N, 0, N * 1050]);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM gecmis_satislar').get().n, 0);
});
