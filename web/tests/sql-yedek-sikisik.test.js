// Sıkıştırılmış SQL Server yedeği (MSSQLBAK). Örnekler, tests/fixtures/sql-yedek/tam.bak'ın (uydurma veri)
// tests/sikisik-yedek-ornek.js ile paketlenmiş hâlidir. Microsoft'un örnek yedekleri depoda durmaz; klasörü
// ECZAM_BAK_ORNEK_MS ile verilirse her tablo SQL Server'ın kendi dökümüyle karşılaştırılır.
require('./ozelGecici');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { sikistir, saglama, blokYap, kapYap, yedegiSikistir } = require('./sikisik-yedek-ornek');
const { SqlYedek, yedekle } = require('../server/sqlYedekOkuyucu');
const { SayfaKaynagi } = require('../server/sqlYedekKap');
const K = require('../server/sqlYedekSikisik');
const D = require('../server/sqlYedekDeger');
const isler = require('../server/sqlYedekIsleri');

const klasor = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-sqlsikisik-test-')));
test.after(() => fs.rmSync(klasor, { recursive: true, force: true }));
const ac = (ad) => zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'fixtures', 'sql-yedek', `${ad}.gz`)));
const tam = ac('tam.bak');
const beklenen = JSON.parse(ac('tam-beklenen.json'));
let sayac = 0;
const yaz = (b, ad = 'x.bak') => {
  const yol = path.join(klasor, `${++sayac}-${ad}`);
  fs.writeFileSync(yol, b);
  return yol;
};
const sik1 = yedegiSikistir(tam, { surum: 1, sinir: 512 });
const sik2 = yedegiSikistir(tam);

// SQL Server'ın dökümü .NET biçimindedir: aynı değerin yazım farkları (ofset, kayan sayı, satır sonu) eşitlenir.
const ofsetli = (v) => {
  const m = /^(\d\d)\/(\d\d)\/(\d{4}) (\S+) /.exec(v || '');
  return m ? `${m[3]}-${m[1]}-${m[2]} ${m[4]}` : v && v.slice(0, 19);
};
const BICIM = {
  datetimeoffset: ofsetli,
  float: (v) => v && String(Number(v)),
  real: (v) => v && String(Math.fround(Number(v))),
  xml: (v) => v && v.replace(/\r\n/g, '\n')
};
// Beklenen dosya satırların tamamını ya da (adet > satirlar.length) bir bölümünü taşır.
function karsilastir(yollar, tumu) {
  const y = new SqlYedek(yollar);
  try {
    assert.deepEqual(y.tablolar().map((t) => `${t.sema}.${t.ad}`).sort(), Object.keys(tumu).sort());
    for (const [ad, b] of Object.entries(tumu)) {
      const nokta = ad.indexOf('.');
      const t = y.tanim(ad.slice(0, nokta), ad.slice(nokta + 1));
      const yer = t.sutunlar.map((s) => b.sutunlar.findIndex((x) => x.ad === s.ad));
      assert.ok(yer.every((i) => i >= 0), ad);
      const bicim = yer.map((i) => BICIM[b.sutunlar[i].tur]);
      const metin = (s) => JSON.stringify(s.map((v, i) => (bicim[i] ? bicim[i](v) : v) ?? null));
      const sayilar = new Map();
      let n = 0;
      for (const s of y.satirlar(t, { ikili: true })) { const m = metin(s); sayilar.set(m, (sayilar.get(m) || 0) + 1); n++; }
      assert.equal(n, b.adet ?? b.satirlar.length, ad);
      for (const s of b.satirlar) {
        const m = metin(yer.map((i) => s[i]));
        assert.ok(sayilar.get(m) > 0, `${ad}: ${m.slice(0, 300)}`);
        sayilar.set(m, sayilar.get(m) - 1);
      }
    }
    return y.uyarilar;
  } finally {
    y.kapat();
  }
}

const coz = (b, boy) => {
  const o = Buffer.alloc(boy);
  return K.blokCoz(b, 0, b.length, o, 0, boy) ? o : null;
};

test('MS-XCA: elle kurulmuş akışlar', () => {
  // x (1 bit), eşleme (2 bit), son (2 bit): "x" + 299 baytlık, 1 geriden kopya; uzunluk FF + uint16
  const a = Buffer.alloc(263);
  a[0x3c] = 1; a[128] = 2; a[135] = 0x20;
  Buffer.from([0x00, 0x70, 0, 0, 0xff, 0x28, 0x01]).copy(a, 256);
  assert.equal(coz(a, 300).toString(), 'x'.repeat(300));
  // a, b, c düz; ardından 3 geriden 3 bayt
  const b = Buffer.alloc(260);
  b[48] = 0x20; b[49] = 0x22; b[128] = 3; b[136] = 3;
  Buffer.from([0xf0, 0x1b, 0, 0]).copy(b, 256);
  assert.equal(coz(b, 6).toString(), 'abcabc');
  assert.equal(coz(b.subarray(0, 259), 6), null);
  assert.equal(coz(b, 7), null, 'beklenenden kısa akış');
  b[48] = 0x30; // eksik kod
  assert.equal(coz(b, 6), null);
  a[0x3c] = 0; a[0x3d] = 1; a[256] = 0; a[257] = 0xc0; // eşleme ilk simge: geriye gidecek yer yok
  assert.equal(coz(a, 300), null);
});

test('MS-XCA: paketle-aç, 64 KB sınırını aşan blok, rastgele ve tekdüze veri', () => {
  let t = 7;
  const rast = Buffer.from(Array.from({ length: 65536 }, () => (t = Math.imul(t, 1103515245) + 12345 >>> 0) >>> 24));
  for (const v of [rast, Buffer.alloc(65536), Buffer.alloc(130560, 9), tam.subarray(3e6, 3e6 + 130560), Buffer.concat([rast, tam.subarray(20000, 20000 + 64000)])]) {
    const s = sikistir(v);
    assert.ok(coz(s, v.length).equals(v));
    const o = Buffer.alloc(v.length);
    assert.ok(K.blokCoz(s, 0, s.length, o, 0, v.length, 96) && o.subarray(0, 96).equals(v.subarray(0, 96)), 'yalnız başı açılır');
    assert.equal(K.saglama(s, 0, s.length), saglama(s));
  }
});

test('sıkıştırılmış yedek (kap sürümü 1 ve 2): her tablo SQL Server\'ın okuduğuyla aynı', () => {
  assert.ok(sik2.length < tam.length / 4);
  for (const b of [sik1, sik2]) assert.deepEqual(karsilastir([yaz(b)], beklenen), []);
});

test('rastgele erişim: blok sınırlarını aşan okuma, küçük önbellek, kayıtlı dizin', () => {
  const yol = yaz(sik2);
  const k = new SayfaKaynagi([yol]);
  const [d] = k.dosyalar;
  const duz = Buffer.concat([tam.subarray(0, 4096), tam.subarray(8192, 11636736), tam.subarray(11640832, 11653120)]);
  assert.equal(d.boy, duz.length);
  let t = 99;
  const rast = (n) => (t = Math.imul(t, 1103515245) + 12345 >>> 0) % n;
  for (let i = 0; i < 400; i++) {
    const o = rast(duz.length);
    const n = Math.min(duz.length - o, rast(200000));
    assert.ok(d.oku(o, n).equals(duz.subarray(o, o + n)));
  }
  assert.ok(d.onbellek.size <= 64);
  assert.throws(() => d.oku(duz.length - 10, 11), /yarım ya da bozuk/);
  const kayit = structuredClone(k.kayit());
  k.kapat();
  const yeni = new SayfaKaynagi([yol], kayit);
  assert.equal(yeni.dosyalar[0].dizin, kayit.bloklar[0], 'dizin yeniden kurulmaz');
  yeni.kapat();
  fs.appendFileSync(yol, 'x');
  assert.throws(() => new SayfaKaynagi([yol], kayit), /değişmiş/);
});

test('bozuk blok: sağlama yakalar, kayıp açıkça bildirilir', () => {
  const b = Buffer.from(sik2);
  b[Math.floor(b.length * 0.7)] ^= 0x10; // STOK sayfalarının olduğu yer
  const yol = yaz(b);
  const l = isler.listele({ yollar: [yol] });
  assert.match(l.uyarilar.join('\n'), /1 bozuk bölüm var/);
  const r = isler.tabloOku({ yollar: [yol], kayit: l.kayit, sema: 'dbo', tablo: 'STOK', enCokSatir: 1e5, enCokBayt: 1e9 });
  assert.ok(r.satirlar.length < 11877 && r.satirlar.length > 10000);
  assert.match(r.uyarilar.join('\n'), /bozuk ya da eksik sayfa atlandı/);
  assert.match(r.uyarilar.join('\n'), /11877 satır bildiriyor/);
});

test('açılamayan sıkıştırılmış ya da şifreli yedek SQL Server yolunu önerir', () => {
  const red = (b, desen) => assert.throws(() => new SqlYedek([yaz(b)]), (e) => e.constructor === Error && e.sunucuIle === true && desen.test(e.message) || assert.fail(e.stack));
  const TANINMADI = /sıkıştırılmış ya da şifrelenmiş; doğrudan okunamaz/;
  const tape = tam.subarray(0, 4096);
  const govde = tam.subarray(8192, 16384);
  red(Buffer.concat([Buffer.from('MSSQLBAK'), Buffer.alloc(5000)]), TANINMADI);
  red(kapYap([[{ veri: tape, isaret: 0x23 }], [govde]]), TANINMADI); // bilinmeyen işaret
  red(kapYap([[tape], [{ veri: govde, isaret: 0x23 }]]), TANINMADI);
  red(kapYap([[{ veri: tape, sagla: false }], [govde]]), TANINMADI);
  red(kapYap([[Buffer.alloc(4096, 5)], [govde]]), TANINMADI); // TAPE değil
  const v3 = Buffer.from(sik2);
  v3.writeUInt32LE(3, 8);
  red(v3, TANINMADI);
  // Sağlaması doğru ama açılmayan blok (şifreli içerik)
  const s = Buffer.from(sik2);
  const o = s.indexOf(blokYap(tam.subarray(16384, 81920), 2).subarray(28));
  s.fill(0x5a, o, o + 256);
  s.writeUInt32LE(saglama(s.subarray(o, o + s.readUInt16LE(o - 26))), o - 4);
  red(s, TANINMADI);
  red(sik2.subarray(0, 700000), /yarım ya da bozuk/);
});

test('dosya kimliği: açılabilen sıkıştırılmış yedek düz yedek gibi tanınır', () => {
  const k = isler.dosyaKimligi(yaz(sik1));
  assert.deepEqual({ ...k, takim: typeof k.takim }, { tur: 'bak', takim: 'string', parca: 1, sikisik: true });
  assert.equal(isler.kimlik(tam.subarray(0, 512)).takim, k.takim);
  // Bölünmüş yedeğin parçası da sıkıştırılmışken tanınır
  const parca = Buffer.from(tam);
  parca.writeUInt16LE(2, tam.indexOf('RAID', 0, 'latin1') + 42);
  const yol = yaz(yedegiSikistir(parca));
  assert.equal(isler.dosyaKimligi(yol).parca, 2);
  assert.throws(() => new SqlYedek([yol]), /2 dosyaya bölünmüş, 1 dosya seçildi/);
  assert.deepEqual(isler.dosyaKimligi(yaz(Buffer.concat([Buffer.from('MSSQLBAK'), Buffer.alloc(5000)]))), { tur: 'sikisik' });
});

test('bozma ve kesme: çökme, sonsuz döngü ve dev bellek yok', { timeout: 240000 }, () => {
  let t = 20261222;
  const rast = (n) => { t = (Math.imul(t, 1103515245) + 12345) >>> 0; return Math.floor((t / 2 ** 32) * n); };
  // Çözücü tek başına: sağlama olmadan her bozulma içeri ulaşır; hedef dışına yazılmaz
  const s = sikistir(tam.subarray(16384, 16384 + 65536));
  for (let i = 0; i < 1500; i++) {
    const b = Buffer.from(i % 5 ? s : s.subarray(0, rast(s.length)));
    for (let k = 0; b.length && k < 1 + rast(5); k++) b[rast(3) ? rast(b.length) : rast(Math.min(b.length, 300))] = rast(256);
    const o = Buffer.alloc(65536 + 64, 0xaa);
    assert.equal(typeof K.blokCoz(b, 0, b.length, o, 32, 65536), 'boolean');
    assert.ok(o.subarray(0, 32).every((x) => x === 0xaa) && o.subarray(65536 + 32).every((x) => x === 0xaa));
  }
  let hatali = 0;
  const dene = (b) => {
    const yol = path.join(klasor, 'bozuk.dat');
    fs.writeFileSync(yol, b);
    const bas = Date.now();
    try {
      yedekle([yol], {}, (y) => { for (const x of y.tablolar().slice(0, 12)) if (x.ad !== 'STOK') for (const r of y.satirlar(y.tanim(x.sema, x.ad))) assert.ok(r); });
    } catch (e) {
      hatali++;
      assert.equal(e.constructor, Error, e.stack);
      assert.equal(e.code, undefined);
      assert.match(e.message, /[ığşçöü]/);
    }
    assert.ok(Date.now() - bas < 15000);
  };
  for (let i = 0; i < 60; i++) {
    const b = Buffer.from(i % 2 ? sik1 : sik2);
    for (let k = 0; k < 1 + rast(6); k++) b[rast(2) ? rast(6000) : rast(b.length)] = rast(256);
    dene(b);
  }
  for (let i = 0; i < 25; i++) dene((i % 2 ? sik1 : sik2).subarray(0, 9 + rast(i < 12 ? 9000 : sik2.length)));
  // Boyu yalan söyleyen başlıklar ve yalnız sıfırdan oluşan kuyruk
  dene(Buffer.concat([sik2.subarray(0, 8192), Buffer.alloc(3e7)]));
  assert.ok(hatali > 20);
});

test('ikili XML: işleme yönergesi, uzantı, ad alanı, boş öğe ve ondalık', () => {
  const u = (m) => Buffer.concat([Buffer.from([m.length]), Buffer.from(m, 'utf16le')]);
  const x = Buffer.concat([
    Buffer.from([0xdf, 0xff, 2, 0xb0, 4, 0xf0]), u('bak'), Buffer.from([0xf4, 1]), u('a="1"'), Buffer.from([0xea, 2, 0, 0]),
    Buffer.from([0xf0]), u('p:e'), Buffer.from([0xef, 0, 0, 2, 0xf8, 1]), Buffer.from([0xf0]), u('xmlns:p'), Buffer.from([0xef, 0, 3, 0, 0xf6, 2, 0x11]), u('urn:x'), Buffer.from([0xf5]),
    Buffer.from([0xf8, 1, 0xf6, 2, 0x11]), u('y'), Buffer.from([0xf5, 0xf7]),
    Buffer.from([0x87, 7, 38, 2, 1, 0xfc, 0x21, 0, 0]), Buffer.from([0xf7])
  ]);
  assert.equal(D.xmlOku(x), '<?bak a="1"?><p:e xmlns:p="urn:x"><p:e xmlns:p="y" />87</p:e>');
});

const API = '/api/veri-tasima';
test('yükleme akışı: sıkıştırılmış yedek SQL Server önermeden okunur', async (t) => {
  const s = await sunucuBaslat();
  t.after(s.kapat);
  const c = await girisliIstemci(s.base, 'admin');
  const r = await fetch(`${s.base}${API}/analiz?ad=sikisik.bak`, { method: 'POST', headers: { Cookie: c.cerez(), 'Content-Type': 'application/octet-stream' }, body: sik2 });
  const y = await r.json();
  assert.equal(r.status, 200);
  assert.equal(y.tablolar.length, 10);
  assert.deepEqual(y.sunucu_onerileri, []);
  const stok = y.tablolar.find((x) => x.kaynak.endsWith('› dbo.STOK'));
  const h = await c.post(`${API}/yedek/hazirla`, { token: y.token, id: stok.id });
  assert.equal(h.data.tablo.satir_sayisi, 11877);
  for (let i = 0; i < 3; i++) await fetch(`${s.base}${API}/analiz?ad=l.csv`, { method: 'POST', headers: { Cookie: c.cerez(), 'Content-Type': 'application/octet-stream' }, body: 'Ad;Barkod\nX;1\n' });
});

const MS = process.env.ECZAM_BAK_ORNEK_MS || path.join(klasor, 'yok');
for (const ad of ['LT2025', 'DW2012', 'DW2014', 'DW2017']) {
  const yol = path.join(MS, 'sikisik', `AdventureWorks${ad}.bak`);
  test(`Microsoft örneği ${ad} (varsa): bütün tablolar SQL Server dökümüyle aynı`, { skip: !fs.existsSync(yol), timeout: 300000 }, () => {
    assert.deepEqual(karsilastir([yol], JSON.parse(fs.readFileSync(path.join(MS, 'beklenen', `${ad}-beklenen.json`), 'utf8'))), []);
  });
}
