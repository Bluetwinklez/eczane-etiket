// "SQL Server ile aç" ve ZIP içindeki yedekler. PowerShell sahtedir: komut metinleri, adlar ve her hata
// yolundaki temizlik denetlenir. Gerçek SQL Server denemesi tool/bak-ornek/sqlserver-dene.js'tedir.
require('./ozelGecici');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { zipKur } = require('./zip-ornek');
const { db } = require('../server/db');
const Y = require('../server/yerelKaynak');
const S = require('../server/sqlYedekSunucu');
const Z = require('../server/zipAkis');
const Kap = require('../server/sqlYedekKap');
const isler = require('../server/sqlYedekIsleri');

const API = '/api/veri-tasima';
const klasor = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-sunucuda-test-')));
test.after(() => fs.rmSync(klasor, { recursive: true, force: true }));
const tam = zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'fixtures', 'sql-yedek', 'tam.bak.gz')));
const SIKISIK = Buffer.concat([Buffer.from('MSSQLBAK'), Buffer.alloc(4000, 1)]);
const LOCAL = '(localdb)\\MSSQLLocalDB';
let sayac = 0;
const yaz = (b, ad = 'sikisik.bak') => {
  const yol = path.join(klasor, `${++sayac}-${ad}`);
  fs.writeFileSync(yol, b);
  return yol;
};
const kayitlar = () => db.prepare('SELECT anahtar, deger FROM ayarlar WHERE anahtar LIKE ?').all(`${S.KAYIT_ONEK}%`);
const klasorler = () => fs.readdirSync(os.tmpdir()).filter((a) => a.startsWith('EczamGeciciVT-')).sort();
const yuklemeler = () => fs.readdirSync(os.tmpdir()).filter((a) => a.startsWith('eczam-sqlyukleme-')).sort();
const nesne = (o) => ({ basliklar: Object.keys(o), satirlar: [Object.values(o)] });

// Durum tutan sahte SQL Server: yalnız beklenen komut biçimlerini kabul eder.
function sahte(ek = {}) {
  const s = {
    vtler: new Set(['EskiProgram']), sql: [], islemler: [], girisler: [], hata: {}, sira: null, surum: '15.0.4000.1', yetki: '1', etiket: () => ({ FamilyCount: '1', FamilySequenceNumber: '1', MediaSetId: 'A' }),
    baslik: [{ BackupType: '1', Position: '1', DatabaseName: 'EczaneOrnek', BackupFinishDate: '2026-12-22 10:00:00.0000000', SoftwareVersionMajor: '15' }],
    dosyalar: [{ LogicalName: 'Eczane', PhysicalName: 'D:\\x\\e.mdf', Type: 'D', Size: '1000' }, { LogicalName: 'Eczane_log', PhysicalName: 'D:\\x\\e.ldf', Type: 'L', Size: '1000' }],
    ...ek
  };
  const cok = (l) => ({ basliklar: Object.keys(l[0]), satirlar: l.map((x) => Object.values(x)) });
  const komut = (sql) => {
    s.sql.push(sql);
    for (const [desen, numara] of Object.entries(s.hata)) if (sql.startsWith(desen)) throw Object.assign(new Error('sql'), { numara });
    let m;
    if (sql === S.T.sunucu()) return nesne({ surum: s.surum, yetki: s.yetki });
    if ((m = /^RESTORE LABELONLY FROM DISK = N'(.*)'$/s.exec(sql))) return nesne(s.etiket(m[1]));
    if (sql.startsWith('RESTORE HEADERONLY FROM DISK = ')) return cok(s.baslik);
    if (sql.startsWith('RESTORE FILELISTONLY FROM DISK = ')) return cok(s.dosyalar);
    if ((m = /^RESTORE DATABASE \[([^\]]*)\] FROM DISK = /.exec(sql))) {
      s.vtler.add(m[1]);
      if (s.yuklemeHatasi) throw Object.assign(new Error('sql'), { numara: s.yuklemeHatasi });
      return { basliklar: [], satirlar: [] };
    }
    if ((m = /^SELECT COUNT\(\*\) AS adet FROM sys\.databases WHERE name = N'([^']*)'$/.exec(sql))) return nesne({ adet: s.vtler.has(m[1]) ? '1' : '0' });
    if ((m = /^IF EXISTS \(SELECT 1 FROM sys\.databases WHERE name = N'([^']*)' AND state = 0\) ALTER DATABASE \[([^\]]*)\] SET SINGLE_USER WITH ROLLBACK IMMEDIATE$/.exec(sql))) { assert.equal(m[1], m[2]); return { basliklar: [], satirlar: [] }; }
    if ((m = /^IF DB_ID\(N'([^']*)'\) IS NOT NULL DROP DATABASE \[([^\]]*)\]$/.exec(sql))) {
      assert.equal(m[1], m[2]);
      if (!s.silinmez) s.vtler.delete(m[1]);
      return { basliklar: [], satirlar: [] };
    }
    throw new Error(`Beklenmeyen komut: ${sql}`);
  };
  Y.powershellAyarla(async (islem, p) => {
    s.islemler.push([islem, p]);
    if (islem === 'programlar') return { sql: [], localdb: ['MSSQLLocalDB'] };
    if (islem === 'sqlListele' && s.listeHatasi) return { durum: 'izin_yok' };
    if (islem === 'sqlListele') return s.vtler.has(p.veritabani) ? [{ veritabani: p.veritabani, sema: 'dbo', tablo: 'STOK', nesne_turu: 'U', satir: 2, basliklar: ['BARKOD', 'URUNADI', 'FIYAT', 'STOK'], satirlar: [['8690000000001', 'Örnek 1', '10', '1'], ['8690000000002', 'Örnek 2', '20', '2']] }] : { durum: 'izin_yok' };
    if (islem === 'sqlAktar') { assert.ok(s.vtler.has(p.veritabani)); return { satir: 2, basliklar: ['BARKOD', 'URUNADI', 'FIYAT', 'STOK'], satirlar: [['8690000000001', 'Örnek 1', '10', '1'], ['8690000000002', 'Örnek 2', '20', '2']] }; }
    assert.equal(islem, 'sqlKomutlar');
    s.girisler.push(p.sqlGiris);
    if (s.kes?.(p)) throw Object.assign(new Error('kesildi'), { killed: true });
    const sonuclar = [];
    try {
      for (const k of p.komutlar) sonuclar.push(komut(k.sql));
    } catch (err) {
      if (!err.numara) throw err;
      return { durum: 'hata', numaralar: [err.numara] };
    }
    return { durum: 'tamam', sonuclar };
  });
  return s;
}
test.beforeEach(() => S.bekleAyarla(async () => {}));
test.afterEach(async () => {
  await S.hepsiniKapat();
  db.prepare('DELETE FROM ayarlar WHERE anahtar LIKE ?').run(`${S.KAYIT_ONEK}%`);
  Y.powershellAyarla(null);
  S.bekleAyarla(null);
  S.bosYerAyarla(null);
  S.klasorIzniAyarla(null);
});
// Hiçbir komut kendi ürettiği ad dışında veritabanı adı içermez; REPLACE yoktur.
function komutlariDenetle(s) {
  for (const sql of s.sql) {
    assert.doesNotMatch(sql.replace(/N'(?:[^']|'')*'/g, "N''"), /REPLACE|EskiProgram|EczaneOrnek/);
    for (const [, ad] of sql.matchAll(/(?:RESTORE|ALTER|DROP) DATABASE \[([^\]]*)\]/g)) assert.match(ad, S.AD_DESENI);
  }
  assert.ok(s.vtler.has('EskiProgram'));
}
const temizMi = (s, once) => {
  assert.deepEqual([...s.vtler], ['EskiProgram']);
  assert.deepEqual(kayitlar(), []);
  assert.deepEqual(klasorler(), once);
};

test('açma: komutlar birebir, ad rastgele, bütün dosyalar yeni klasöre taşınır; kapatınca yalnız o ad kaldırılır', async () => {
  const once = klasorler();
  const s = sahte();
  const yol = yaz(SIKISIK);
  const v = await S.ac({ sunucu: LOCAL }, [yol]);
  assert.match(v.ad, /^EczamGecici_[0-9a-f]{24}$/);
  assert.equal(v.veritabani, 'EczaneOrnek');
  const k = path.join(fs.realpathSync.native(os.tmpdir()), `EczamGeciciVT-${v.ad.slice(-24)}`);
  assert.deepEqual(s.sql.slice(1), [
    `RESTORE LABELONLY FROM DISK = N'${yol}'`,
    `RESTORE HEADERONLY FROM DISK = N'${yol}'`,
    `RESTORE FILELISTONLY FROM DISK = N'${yol}' WITH FILE = 1`,
    `SELECT COUNT(*) AS adet FROM sys.databases WHERE name = N'${v.ad}'`,
    `RESTORE DATABASE [${v.ad}] FROM DISK = N'${yol}' WITH FILE = 1, MOVE N'Eczane' TO N'${k}\\vt0.mdf', MOVE N'Eczane_log' TO N'${k}\\vt1.ldf', RECOVERY`.replaceAll('\\vt', `${path.sep}vt`)
  ]);
  assert.equal(JSON.parse(kayitlar()[0].deger).ad, v.ad);
  s.sql.length = 0;
  assert.equal(await S.kapat(v.ad), true);
  assert.deepEqual(s.sql, [
    `IF EXISTS (SELECT 1 FROM sys.databases WHERE name = N'${v.ad}' AND state = 0) ALTER DATABASE [${v.ad}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE`,
    `IF DB_ID(N'${v.ad}') IS NOT NULL DROP DATABASE [${v.ad}]`,
    `SELECT COUNT(*) AS adet FROM sys.databases WHERE name = N'${v.ad}'`
  ]);
  komutlariDenetle(s);
  temizMi(s, once);
});

test('düşmanca dosya ve mantıksal adlar metin içinde kalır; ad dışarıdan verilemez', async () => {
  const s = sahte({ dosyalar: [{ LogicalName: "x'; DROP DATABASE [EskiProgram]; --", Type: 'D', Size: '1' }, { LogicalName: 'a]b$(calc)`', Type: 'L', Size: '1' }] });
  const yol = yaz(SIKISIK, "a'] $(calc) ‘ x.bak");
  const v = await S.ac({ sunucu: LOCAL }, [yol]);
  const yukle = s.sql.find((q) => q.startsWith('RESTORE DATABASE'));
  assert.ok(yukle.includes(`DISK = N'${yol.replaceAll("'", "''")}'`));
  assert.ok(yukle.includes("MOVE N'x''; DROP DATABASE [EskiProgram]; --' TO N'"));
  assert.ok(yukle.includes("MOVE N'a]b$(calc)`' TO N'"));
  // PowerShell katmanında da tek tırnaklı metin olarak kalır
  const betik = Y.BETIKLER.sqlKomutlar({ sunucu: LOCAL, komutlar: [{ sql: yukle, sure: 5, okur: false }] });
  assert.ok(betik.includes(`sql = '${yukle.replace(/['\u2018\u2019\u201a\u201b]/g, (t) => t + t)}'; sure = 5; okur = $false`));
  await S.kapat(v.ad);
  for (const ad of ['EskiProgram', 'master', 'EczamGecici_', `EczamGecici_${'0'.repeat(23)}`, `EczamGecici_${'0'.repeat(24)}] x`, `eczamgecici_${'0'.repeat(24)}`, null]) {
    for (const f of [S.T.varMi, S.T.tekKullanici, S.T.kaldir, (a) => S.T.yukle(a, ['x'], 1, [])]) assert.throws(() => f(ad), /adı geçersiz/);
  }
  assert.throws(() => S.T.etiket('a\0b'), /geçersiz/);
});

test('her hata yolunda temizlik yapılır ve nedeni Türkçe açıklanır', async (t) => {
  const durumlar = [
    ['yetki yok', { yetki: '0' }, 'yetki', /dbcreator ya da sysadmin/],
    ['kimlik', { hata: { SELECT: 18456 } }, 'kimlik', /şifre yanlış/],
    ['sunucu kapalı', { hata: { SELECT: 2 } }, 'sunucu_yok', /bağlanılamadı/],
    ['daha yeni sürüm', { surum: '13.0.1', baslik: [{ BackupType: '1', Position: '1', SoftwareVersionMajor: '16' }] }, 'surum', /SQL Server 2022 ile alınmış.*SQL Server 2016/],
    ['sürüm hatası', { hata: { 'RESTORE FILELISTONLY': 3169 } }, 'surum', /açamıyor/],
    ['klasör okunamıyor', { hata: { 'RESTORE LABELONLY': 3201 } }, 'klasor', /İzin verirseniz/],
    ['sertifika (yedek)', { hata: { 'RESTORE HEADERONLY': 33111 } }, 'sertifika', /Sertifika olmadan bu yedeği kimse açamaz.*eski programın SQL Server/],
    ['sertifika (TDE)', { yuklemeHatasi: 33111 }, 'sertifika', /TDE/],
    ['tam yedek yok', { baslik: [{ BackupType: '5', Position: '1' }] }, 'tam_yok', /TAM yedeğini/],
    ['eksik parça', { etiket: () => ({ FamilyCount: '2', FamilySequenceNumber: '1', MediaSetId: 'A' }) }, 'parca', /Bütün parçaları/],
    ['10 GB sınırı', { yuklemeHatasi: 1827 }, 'sinir', /10 GB/],
    ['yükleme sırasında bilinmeyen hata', { yuklemeHatasi: 3013 }, 'diger', /hata 3013/],
    ['zaman aşımı', { kes: (p) => p.komutlar[0].sql.startsWith('RESTORE DATABASE') }, 'zaman', /süresi içinde/]
  ];
  for (const [ad, ek, kod, metin] of durumlar) {
    await t.test(ad, async () => {
      const once = klasorler();
      const s = sahte(ek);
      await assert.rejects(S.ac({ sunucu: LOCAL }, [yaz(SIKISIK)]), (err) => err.kod === kod && metin.test(err.message));
      komutlariDenetle(s);
      temizMi(s, once);
    });
  }
  await t.test('disk dolu: FILELISTONLY boyutu yüklemeden önce denetlenir', async () => {
    const once = klasorler();
    const s = sahte({ dosyalar: [{ LogicalName: 'a', Type: 'D', Size: String(50 * 1024 ** 3) }] });
    S.bosYerAyarla(() => 20 * 1024 ** 3);
    await assert.rejects(S.ac({ sunucu: LOCAL }, [yaz(SIKISIK)]), (e) => e.kod === 'disk' && /50,5 GB gerekiyor, 20,0 GB boş/.test(e.message));
    assert.ok(!s.sql.some((q) => q.startsWith('RESTORE DATABASE')));
    temizMi(s, once);
  });
  await t.test('iptal: yarım kalan geri yükleme kaldırılır ve yokluğu iki kez doğrulanır', async () => {
    const once = klasorler();
    const iptal = new AbortController();
    const s = sahte();
    s.kes = (p) => {
      const m = /^RESTORE DATABASE \[(.+?)\]/.exec(p.komutlar[0].sql);
      if (m) { s.vtler.add(m[1]); iptal.abort(); }
      return Boolean(m);
    };
    await assert.rejects(S.ac({ sunucu: LOCAL }, [yaz(SIKISIK)], { signal: iptal.signal }), { kod: 'iptal' });
    assert.equal(s.sql.filter((q) => q.includes('DROP DATABASE')).length, 2);
    temizMi(s, once);
  });
});

test('izin verilince yedek geçici klasöre kopyalanır; servis hesabına yalnız o klasörde izin verilir', async () => {
  const s = sahte();
  const yol = yaz(SIKISIK);
  s.etiket = (disk) => {
    if (disk === yol) throw Object.assign(new Error('sql'), { numara: 3201 });
    assert.ok(fs.readFileSync(disk).equals(SIKISIK));
    return { FamilyCount: '1', FamilySequenceNumber: '1', MediaSetId: 'A' };
  };
  await assert.rejects(S.ac({ sunucu: LOCAL }, [yol]), { kod: 'klasor' });
  const v = await S.ac({ sunucu: LOCAL }, [yol], { kopyala: true });
  assert.match(s.sql.at(-1), /DISK = N'[^']*EczamGeciciVT-[0-9a-f]{24}[\\/]yedek1\.bak'/);
  await S.kapat(v.ad);
  assert.ok(fs.existsSync(yol), 'asıl yedek silinmez');
  temizMi(s, []);
  assert.equal(S.servisHesabi('localhost'), 'NT SERVICE\\MSSQLSERVER');
  assert.equal(S.servisHesabi('.\\SQLEXPRESS'), 'NT SERVICE\\MSSQL$SQLEXPRESS');
});

test('kurulu SQL Server servisinde klasör izni verilemezse geri yükleme başlamadan durur', { skip: process.platform !== 'win32' }, async (t) => {
  const eski = process.env.ProgramData;
  process.env.ProgramData = path.join(klasor, 'pd');
  fs.mkdirSync(process.env.ProgramData);
  t.after(() => { process.env.ProgramData = eski; });
  const s = sahte();
  const izinler = [];
  S.klasorIzniAyarla(async (k, sunucu) => { izinler.push([k, sunucu]); });
  const v = await S.ac({ sunucu: 'localhost\\SQLEXPRESS' }, [yaz(SIKISIK)]);
  assert.equal(path.dirname(izinler[0][0]), process.env.ProgramData);
  await S.kapat(v.ad);
  S.klasorIzniAyarla(async () => { throw new Error('icacls'); });
  await assert.rejects(S.ac({ sunucu: 'localhost\\SQLEXPRESS' }, [yaz(SIKISIK)]), { kod: 'hedef' });
  assert.deepEqual(fs.readdirSync(process.env.ProgramData), []);
  temizMi(s, []);
});

test('bölünmüş sıkıştırılmış yedeğin öbür parçası aynı analizdeki dosyalardan bulunur; en yeni tam yedek seçilir', async () => {
  const [a, b, c] = [yaz(SIKISIK), yaz(SIKISIK), yaz(SIKISIK)];
  const s = sahte({
    etiket: (d) => ({ FamilyCount: d === c ? '1' : '2', FamilySequenceNumber: d === b ? '1' : '2', MediaSetId: d === c ? 'B' : 'A' }),
    baslik: [
      { BackupType: '1', Position: '1', DatabaseName: 'E', BackupFinishDate: '2026-12-20 10:00:00', SoftwareVersionMajor: '15' },
      { BackupType: '1', Position: '2', DatabaseName: 'E', BackupFinishDate: '2026-12-21 10:00:00', SoftwareVersionMajor: '15' },
      { BackupType: '5', Position: '3', DatabaseName: 'E', BackupFinishDate: '2026-12-22 10:00:00', SoftwareVersionMajor: '15' }
    ]
  });
  const v = await S.ac({ sunucu: LOCAL }, [a], { digerleri: [c, b] });
  assert.match(s.sql.at(-1), / WITH FILE = 2, /);
  assert.ok(s.sql.at(-1).includes(`FROM DISK = N'${b}', DISK = N'${a}' WITH`));
  await S.kapat(v.ad);
});

test('kaldırılamayan veritabanı kayıtlı kalır ve sonraki açılışta silinir; kayıtsız ya da desene uymayan ada dokunulmaz', async () => {
  const s = sahte({ silinmez: true });
  const v = await S.ac({ sunucu: LOCAL }, [yaz(SIKISIK)]);
  assert.equal(await S.kapat(v.ad), false);
  assert.equal(kayitlar().length, 1);
  s.silinmez = false;
  const kayitsiz = `EczamGecici_${'a'.repeat(24)}`;
  s.vtler.add(kayitsiz);
  const yazKayit = (ad, o) => db.prepare('INSERT INTO ayarlar (anahtar, deger) VALUES (?, ?)').run(S.KAYIT_ONEK + ad, JSON.stringify(o));
  yazKayit('EskiProgram', { ad: 'EskiProgram', sunucu: LOCAL, giris: 'windows' });
  yazKayit(`EczamGecici_${'b'.repeat(24)}`, { ad: 'EskiProgram', sunucu: LOCAL, giris: 'windows' });
  yazKayit(`EczamGecici_${'c'.repeat(24)}`, { ad: `EczamGecici_${'c'.repeat(24)}`, sunucu: 'uzak-sunucu', giris: 'windows' });
  // Kayıttaki klasör başka yeri gösterse de yalnız adı uyan klasör silinir
  const korunan = path.join(klasor, 'korunan');
  fs.mkdirSync(korunan);
  const d = `EczamGecici_${'d'.repeat(24)}`;
  s.vtler.add(d);
  yazKayit(d, { ad: d, sunucu: LOCAL, giris: 'windows', klasor: korunan });
  s.sql.length = 0;
  assert.equal(await S.kalanlariSil(), 2);
  assert.deepEqual([...s.vtler].sort(), ['EskiProgram', kayitsiz].sort());
  assert.ok(fs.existsSync(korunan));
  assert.ok(s.sql.every((q) => q.includes(v.ad) || q.includes(d)));
  assert.equal(await S.vtKaldir(kayitsiz, { sunucu: LOCAL }), false);
  assert.ok(s.vtler.has(kayitsiz));
});

test('SQL girişiyle açılan: şifre kayda yazılmaz, kalan aynı girişle yeniden bağlanınca silinir', async () => {
  const s = sahte({ silinmez: true });
  const giris = { kullanici: 'eczane', sifre: 'cok-gizli-42' };
  const v = await S.ac({ sunucu: LOCAL, sqlGiris: giris }, [yaz(SIKISIK)]);
  await S.kapat(v.ad);
  assert.doesNotMatch(JSON.stringify(kayitlar()), /cok-gizli|eczane"/);
  s.silinmez = false;
  assert.equal(await S.kalanlariSil(), 0, 'açılışta şifre yok');
  assert.equal(await S.kalanlariSil({ sunucu: LOCAL, sqlGiris: giris }), 1);
  assert.ok(s.girisler.every((g) => g === giris));
});

test('okunur yedek komutu ve blok kaynağı eklentisi', () => {
  assert.equal(S.okunurYedekTsql('A]B'), "BACKUP DATABASE [A]]B]\nTO DISK = N'C:\\Users\\Public\\Documents\\eczam-okunur.bak'\nWITH COPY_ONLY, INIT, NO_COMPRESSION;");
  assert.throws(() => new Kap.SayfaKaynagi([yaz(SIKISIK)]), (e) => e.sunucuIle === true && /sıkıştırılmış ya da şifrelenmiş/.test(e.message));
  // Çözücü eklendiğinde okuyucunun geri kalanı değişmeden çalışır (burada yalnız başa imza eklenmiş kap)
  const asil = Kap.KAP_ACICILAR.get('MSSQLBAK');
  Kap.KAP_ACICILAR.set('MSSQLBAK', (d) => ({ boy: d.boy - 8, degisme: d.degisme, oku: (k, n, h) => d.oku(k + 8, n, h), kapat: () => d.kapat() }));
  try {
    assert.equal(isler.listele({ yollar: [yaz(Buffer.concat([Buffer.from('MSSQLBAK'), tam]))] }).tablolar.length, 10);
  } finally {
    Kap.KAP_ACICILAR.set('MSSQLBAK', asil);
  }
});

const yukle = async (s, c, ad, govde, token) => {
  const r = await fetch(`${s.base}${API}/analiz?ad=${encodeURIComponent(ad)}${token ? `&token=${token}` : ''}`, { method: 'POST', headers: { Cookie: c.cerez(), 'Content-Type': 'application/octet-stream' }, body: govde });
  return { status: r.status, data: await r.json() };
};
async function ortam(t) {
  const eski = process.env.ECZAM_TARAMA_KOKLERI;
  process.env.ECZAM_TARAMA_KOKLERI = klasor;
  const s = await sunucuBaslat();
  t.after(async () => {
    if (eski === undefined) delete process.env.ECZAM_TARAMA_KOKLERI;
    else process.env.ECZAM_TARAMA_KOKLERI = eski;
    await s.kapat();
  });
  const c = await girisliIstemci(s.base, 'admin');
  return { s, c, bosalt: async () => { for (let i = 0; i < 3; i++) await yukle(s, c, 'l.csv', 'Ad;Barkod\nX;1\n'); } };
}

test('uçtan uca: öneri, onay, önizleme, satır okuma, kaldırma', async (t) => {
  const { s, c, bosalt } = await ortam(t);
  const once = yuklemeler();
  const f = sahte();
  const y = await yukle(s, c, 'eski.bak', SIKISIK);
  assert.equal(y.data.tablolar.length, 0);
  const [oneri] = y.data.sunucu_onerileri;
  assert.match(oneri.neden, /sıkıştırılmış ya da şifrelenmiş/);
  assert.match(oneri.tsql, /NO_COMPRESSION/);
  const istek = { token: y.data.token, aday: oneri.id, sunucu: LOCAL, giris: 'windows' };
  const ac = (ek) => c.post(`${API}/yerel/sunucuda/ac`, { ...istek, ...ek });
  assert.equal((await ac({})).status, 400, 'onaysız açılmaz');
  assert.equal((await ac({ onay: true, sunucu: 'baska-pc' })).status, 400);
  assert.equal((await ac({ onay: true, aday: 'yok' })).status, 400);
  assert.equal(f.sql.length, 0);
  const kasiyer = await girisliIstemci(s.base, 'kasiyer');
  assert.equal((await kasiyer.post(`${API}/yerel/sunucuda/ac`, { ...istek, onay: true })).status, 403);
  f.hata = { 'RESTORE HEADERONLY': 33111 };
  const red = await ac({ onay: true });
  assert.equal(red.status, 422);
  assert.equal(red.data.kod, 'sertifika');
  f.hata = {};
  const a = await ac({ onay: true });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  const [tablo] = a.data.tablolar;
  assert.equal(tablo.kaynak, 'EczaneOrnek › dbo.STOK');
  assert.equal(tablo.gecici, true);
  const h = await c.post(`${API}/yerel/sql/hazirla`, { token: istek.token, id: tablo.id });
  assert.equal(h.data.tablo.satir_sayisi, 2);
  assert.equal(f.islemler.findLast(([i]) => i === 'sqlAktar')[1].veritabani.match(S.AD_DESENI)?.length, 1);
  const k = await c.post(`${API}/yerel/sunucuda/kapat`, { token: istek.token });
  assert.deepEqual(k.data, { kaldirildi: true, adlar: [] });
  temizMi(f, []);
  // Analiz düşünce açık kalan geçici veritabanı da kaldırılır
  const y2 = await yukle(s, c, 'eski.bak', SIKISIK);
  const a2 = await c.post(`${API}/yerel/sunucuda/ac`, { token: y2.data.token, aday: y2.data.sunucu_onerileri[0].id, sunucu: LOCAL, giris: 'windows', onay: true });
  assert.equal(a2.status, 200);
  await bosalt();
  await S.hepsiniKapat();
  temizMi(f, []);
  assert.equal((await c.post(`${API}/yerel/sql/hazirla`, { token: y2.data.token, id: a2.data.tablolar[0].id })).status, 400);
  assert.deepEqual(yuklemeler(), once);
  komutlariDenetle(f);
});

test('bilgisayardaki sıkıştırılmış yedek işaretlenebilir ve öneri verir; tablo okunamazsa veritabanı kaldırılır', async (t) => {
  const { c } = await ortam(t);
  const f = sahte({ listeHatasi: true });
  const yol = yaz(SIKISIK, 'yerel.bak');
  const r = await c.post(`${API}/yerel/tara`, { klasorler: [klasor], haric: [], derinlik: 0 });
  const k = r.data.kaynaklar.find((x) => x.ad === path.basename(yol));
  assert.equal(k.sunucu_ile, true);
  const o = await c.post(`${API}/yerel/oku`, { kaynaklar: [k.id] });
  assert.equal(o.data.sunucu_onerileri.length, 1);
  assert.ok(!JSON.stringify(o.data).includes('sunucuda-test-'), 'yol istemciye gitmez');
  const a = await c.post(`${API}/yerel/sunucuda/ac`, { token: o.data.token, aday: o.data.sunucu_onerileri[0].id, sunucu: LOCAL, giris: 'windows', onay: true });
  assert.equal(a.status, 422);
  assert.match(a.data.error, /tablolar okunamadı/);
  temizMi(f, []);
});

// ---- ZIP ----
const CSV = Buffer.from('Barkod;Ürün Adı;Fiyat;Stok\n8690000000001;Deneme;12;3\n');
test('ZIP içindeki .bak yüklenir; yanındaki liste de okunur; geçici dosyalar analizle silinir', async (t) => {
  const { s, c, bosalt } = await ortam(t);
  const once = yuklemeler();
  const y = await yukle(s, c, 'yedek.zip', zipKur([{ ad: 'Yedek/../../eski.bak', veri: tam }, { ad: 'liste.csv', veri: CSV }]));
  assert.equal(y.status, 200);
  assert.equal(y.data.tablolar.length, 11);
  assert.match(y.data.uyarilar.join('\n'), /eski\.bak: "EczaneOrnek" veritabanı/);
  const stok = y.data.tablolar.find((x) => x.kaynak.endsWith('› dbo.STOK'));
  const h = await c.post(`${API}/yedek/hazirla`, { token: y.data.token, id: stok.id });
  assert.equal(h.data.tablo.satir_sayisi, 11877);
  assert.equal(yuklemeler().length, once.length + 1, 'ZIP hemen silinir, yalnız açılan yedek kalır');
  await bosalt();
  assert.deepEqual(yuklemeler(), once);
});

test('şifreli ZIP: şifre sorulur, yanlışı açıkça söylenir, doğrusu bir kez kullanılır; hiçbir yerde görünmez', async (t) => {
  const { s, c, bosalt } = await ortam(t);
  const once = yuklemeler();
  const gunluk = [];
  for (const ad of ['log', 'error', 'warn']) t.mock.method(console, ad, (...a) => gunluk.push(a.join(' ')));
  for (const [i, aes] of [undefined, 1, 2, 3].entries()) {
    const sifre = `Şifre-ğı-${i}`;
    const y = await yukle(s, c, 'sifreli.zip', zipKur([{ ad: 'eski.bak', veri: tam, sifre, aes }, { ad: 'liste.csv', veri: CSV, sifre, aes, duz: true }]));
    assert.equal(y.data.tablolar.length, 0);
    const [z] = y.data.sifreli_zipler;
    assert.equal(z.ad, 'sifreli.zip');
    const ac = (p) => c.post(`${API}/zip/ac`, { token: y.data.token, id: z.id, sifre: p });
    assert.equal((await ac('')).status, 400);
    const yanlis = await ac('yanlis');
    assert.equal(yanlis.status, 422);
    assert.equal(yanlis.data.kod, 'sifre_yanlis');
    assert.match(yanlis.data.error, /ZIP şifresi yanlış/);
    const dogru = await ac(sifre);
    assert.equal(dogru.status, 200, JSON.stringify(dogru.data));
    assert.equal(dogru.data.tablolar.length, 11);
    assert.equal((await ac(sifre)).status, 400, 'ZIP açıldıktan sonra silinir');
    assert.equal(yuklemeler().length, once.length + 1);
    await bosalt();
  }
  assert.deepEqual(yuklemeler(), once);
  const iz = JSON.stringify(db.prepare('SELECT detay FROM islem_kayitlari').all()) + gunluk.join('\n');
  assert.doesNotMatch(iz, /Şifre-ğı/);
});

test('ZIP: eski kod sayfalı şifre, bozuk içerik, boy yalanı, oran sınırı ve ZIP içinde sıkıştırılmış yedek', async (t) => {
  const acilan = [];
  const secenek = { geciciAc: () => { const y = path.join(klasor, `cik${++sayac}`); acilan.push(y); return y; }, geciciSil: (y) => fs.rmSync(y, { force: true }) };
  const ac = (b, ek) => Z.icindekileriAc(yaz(b, 'z.zip'), { ...secenek, ...ek });
  const w1254 = Buffer.from([0xfe, 0x69, 0x66, 0x72, 0x65]); // "şifre", Windows-1254
  assert.ok((await ac(zipKur([{ ad: 'a.csv', veri: CSV, sifre: w1254 }]), { sifre: 'şifre' }))[0].veri.equals(CSV));
  const kirik = zipKur([{ ad: 'a.bak', veri: tam, duz: true }]);
  kirik[5000] ^= 1;
  assert.match((await ac(kirik))[0].hata, /bozuk/);
  const aes = zipKur([{ ad: 'a.csv', veri: CSV, sifre: 'x', aes: 3 }]);
  aes[60] ^= 1;
  await assert.rejects(ac(aes, { sifre: 'x' }).then((r) => { throw new Error(r[0].hata); }), /bozuk|yanlış/);
  assert.match((await ac(zipKur([{ ad: 'a.bak', veri: tam, acikBoy: 100 }])))[0].hata, /büyük/);
  assert.match((await ac(zipKur([{ ad: 'a.bak', veri: Buffer.alloc(80 * 1024 * 1024) }])))[0].hata, /oranı olağan dışı/);
  assert.match((await ac(zipKur([{ ad: 'a.bak', veri: tam }]), { enCokAcik: 1000 }))[0].hata, /boyut sınırını/);
  await assert.rejects(ac(zipKur([{ ad: 'a.csv', veri: CSV, sifre: 'x' }])), (e) => e.zipKodu === 'sifre_gerekli');
  assert.ok(acilan.every((y) => !fs.existsSync(y)), 'başarısız açılışta dosya kalmaz');
  assert.equal(Z.incele(zipKur([{ ad: 'a.csv', veri: CSV }])), null, 'olağan ZIP eski yoldan okunur');
  assert.equal(Z.incele(Buffer.from('PK\x03\x04 bozuk ama ZIP gibi başlayan dosya')), null);

  const { s, c } = await ortam(t);
  const y = await yukle(s, c, 'x.zip', zipKur([{ ad: 'sikisik.bak', veri: SIKISIK }]));
  assert.equal(y.data.sunucu_onerileri[0].ad, 'x.zip › sikisik.bak');
  // Bilgisayarda bulunan ZIP de aynı yoldan açılır ve yerinde kalır
  const yerel = yaz(zipKur([{ ad: 'eski.bak', veri: tam, sifre: 'abc', aes: 3 }]), 'yerel.zip');
  Y.powershellAyarla(async () => null);
  const r = await c.post(`${API}/yerel/tara`, { klasorler: [klasor], haric: [], derinlik: 0 });
  const o = await c.post(`${API}/yerel/oku`, { kaynaklar: [r.data.kaynaklar.find((k) => k.ad === path.basename(yerel)).id] });
  const z = await c.post(`${API}/zip/ac`, { token: o.data.token, id: o.data.sifreli_zipler[0].id, sifre: 'abc' });
  assert.equal(z.data.tablolar.length, 10);
  assert.ok(fs.existsSync(yerel));
});
