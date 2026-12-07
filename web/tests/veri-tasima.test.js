const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { dosyadanTablolar } = require('../server/veriOkuyucu');
const { turTahmin, eslestir, tarih } = require('../server/veriTasima');

const ORNEK = path.join(__dirname, 'ornekler', 'tasima');
const oku = (ad) => fs.readFileSync(path.join(ORNEK, ad));

test('okuyucu: eski xls, Turkce DOS dbf, Windows-1254 csv ve SQL dokumu', () => {
  const xls = dosyadanTablolar(oku('stok.xls'), 'stok.xls').tablolar;
  assert.equal(xls.length, 2);
  assert.deepEqual(xls[0].basliklar.slice(0, 3), ['Barkod', 'İlaç Adı', 'Firma']);
  assert.equal(xls[0].satirlar[2][1], 'ŞURUP ÇOCUK İĞDE');
  assert.equal(xls[0].satirlar[0][3], 26.5);
  const dbf = dosyadanTablolar(oku('stok.dbf'), 'stok.dbf').tablolar[0];
  assert.equal(dbf.satirlar[1][1], 'ŞURUP ÇOCUK İĞDE');
  assert.equal(dbf.satirlar[0][4], '2027-03-01');
  const csv = dosyadanTablolar(oku('stok1254.csv'), 'stok1254.csv').tablolar[0];
  assert.equal(csv.basliklar[1], 'İlaç Adı');
  const sql = dosyadanTablolar(oku('dump.sql'), 'dump.sql').tablolar[0];
  assert.equal(sql.satirlar[1][1], 'Hedef İlaç, Dağıtım');
  assert.equal(sql.satirlar[1][3], null);
  assert.match(dosyadanTablolar(Buffer.from('x'), 'yedek.bak').uyarilar[0], /Excel'e aktar/);
});

test('tur ve sutun tahmini, tarih bicimleri', () => {
  const [stok, hasta] = dosyadanTablolar(oku('stok.xls'), 'stok.xls').tablolar;
  assert.equal(turTahmin(stok.kaynak, stok.basliklar), 'urun');
  assert.equal(turTahmin(hasta.kaynak, hasta.basliklar), 'musteri');
  const e = eslestir('urun', stok.basliklar);
  assert.deepEqual(Object.values(e).sort(), ['ad', 'alis_fiyati', 'barkod', 'raf_konumu', 'recete_turu', 'satis_fiyati', 'skt', 'stok', 'uretici'].sort());
  const m = eslestir('musteri', hasta.basliklar);
  assert.deepEqual(Object.values(m).sort(), ['adres', 'ad_soyad', 'bakiye', 'tc_no', 'telefon'].sort());
  assert.equal(tarih('15.08.2026'), '2026-08-15');
  assert.equal(tarih(46249), '2026-08-15');
  assert.equal(tarih('08/2026'), '2026-08-31');
});

test('analiz, onizleme ve aktarim; tekrar aktarimda mukerrer olusmaz', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const yukle = (c, ad, govde, token) => fetch(`${s.base}/api/veri-tasima/analiz?ad=${encodeURIComponent(ad)}${token ? `&token=${token}` : ''}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: c.cerez() }, body: govde }).then(async (r) => ({ status: r.status, data: await r.json() }));
    assert.equal((await yukle(eczaci, 'stok.xls', oku('stok.xls'))).status, 403, 'yalnizca yonetici');
    const a = await yukle(admin, 'stok.xls', oku('stok.xls'));
    assert.equal(a.status, 200);
    const b = await yukle(admin, 'dump.sql', oku('dump.sql'), a.data.token);
    assert.equal(b.data.token, a.data.token);
    const [stok, hasta] = a.data.tablolar;
    const cari = b.data.tablolar[0];
    assert.equal(cari.id, 2);
    assert.equal(cari.tur, 'tedarikci');

    const on = (await admin.post('/api/veri-tasima/onizle', { token: a.data.token, id: stok.id, tur: 'urun', eslestirme: stok.eslestirme })).data;
    assert.deepEqual([on.eklendi, on.guncellendi], [2, 1], 'Parol barkodla eslesir, 2 yeni urun');
    assert.equal((await admin.post('/api/veri-tasima/onizle', { token: a.data.token, id: stok.id, tur: 'urun', eslestirme: {} })).status, 400);

    const islemler = [
      { id: stok.id, tur: 'urun', eslestirme: stok.eslestirme },
      { id: hasta.id, tur: 'musteri', eslestirme: hasta.eslestirme },
      { id: cari.id, tur: 'tedarikci', eslestirme: cari.eslestirme }
    ];
    const r = (await admin.post('/api/veri-tasima/aktar', { token: a.data.token, islemler })).data.sonuclar;
    const u = r.find((x) => x.tur === 'urun');
    assert.equal(u.eklendi, 2);
    assert.equal(u.guncellendi, 1);
    const il = (await admin.get('/api/ilaclar')).data;
    const surup = il.find((i) => i.ad === 'ŞURUP ÇOCUK İĞDE');
    assert.equal(surup.satis_fiyati, 99.99);
    assert.equal(surup.recete_turu, 'yesil');
    assert.equal(surup.receteli, 1);
    assert.equal(surup.raf_konumu, 'B3');
    const parol = il.find((i) => i.barkod === '8699504010012');
    assert.equal(parol.satis_fiyati, 26.5, 'fiyat guncellendi');
    const m = r.find((x) => x.tur === 'musteri');
    // Ilk satirin TC'si demo musteriyle ayni: yeni kayit acilmaz, mevcut musteriyle eslesir
    assert.equal(m.eklendi, 1);
    assert.equal(m.bakiye_aktarilan, 150.75);
    const musteriler = (await admin.get('/api/musteriler')).data;
    assert.ok(!musteriler.some((x) => x.ad_soyad === 'Ayşe Çağlar'));
    assert.equal(musteriler.find((x) => x.ad_soyad === 'Mehmet Öztürk').telefon, '05441234567');
    const t = r.find((x) => x.tur === 'tedarikci');
    assert.equal(t.eklendi, 2);

    // Ikinci kez: yeni kayit ve cift bakiye yok
    const r2 = (await admin.post('/api/veri-tasima/aktar', { token: a.data.token, islemler })).data.sonuclar;
    assert.equal(r2.find((x) => x.tur === 'urun').eklendi, 0);
    assert.equal(r2.find((x) => x.tur === 'musteri').eklendi, 0);
    assert.equal(r2.find((x) => x.tur === 'musteri').bakiye_aktarilan, 0);
    assert.equal(r2.find((x) => x.tur === 'tedarikci').eklendi, 0);
    assert.equal((await admin.get('/api/ilaclar')).data.filter((i) => i.ad === 'ŞURUP ÇOCUK İĞDE').length, 1);
    assert.equal((await admin.post('/api/veri-tasima/aktar', { token: 'yok', islemler })).status, 400);
  } finally {
    await s.kapat();
  }
});

test('eşleştirme profili ve arka plan aktarımı dosya veritabanında güvenle çalışır', async () => {
  const { randomBytes } = require('node:crypto');
  const { once } = require('node:events');
  const { mkdtempSync, rmSync } = require('node:fs');
  const { tmpdir } = require('node:os');
  const { DatabaseSync } = require('node:sqlite');
  const app = require('../server/app');
  const { db, dbContext } = require('../server/db');
  const { createServer } = require('node:http');
  const dizin = mkdtempSync(path.join(tmpdir(), 'eczam-veri-tasima-'));
  const dosya = path.join(dizin, 'eczane.db');
  db.prepare('VACUUM INTO ?').run(dosya);
  const baglanti = new DatabaseSync(dosya);
  baglanti.exec('PRAGMA foreign_keys = ON');
  const server = createServer((req, res) => dbContext.run(baglanti, () => app(req, res)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const base = 'http://127.0.0.1:' + server.address().port;
    const admin = await girisliIstemci(base, 'admin');
    const kasiyer = await girisliIstemci(base, 'kasiyer');
    const yukle = async (ad, satirlar) => (await fetch(base + '/api/veri-tasima/analiz?ad=' + ad, {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() }, body: satirlar
    })).json();
    const baslik = 'Katalog Kodu;Listelenen Metin;Kutu Adedi';
    const ilk = await yukle('ornek.csv', baslik + '\n999990000001;Örnek;3');
    const eslestirme = { 0: 'barkod', 1: 'ad', 2: 'stok' };
    const profil = { id: 0, tur: 'urun', eslestirme, token: ilk.token, ad: 'Eczane dışa aktarımı' };
    assert.equal((await kasiyer.post('/api/veri-tasima/profil', profil)).status, 403);
    assert.equal((await admin.post('/api/veri-tasima/profil', { ...profil, eslestirme: { 0: 'ad', 1: 'ad' } })).status, 400);
    assert.equal((await admin.post('/api/veri-tasima/profil', profil)).status, 200);
    const satirlar = Array.from({ length: 4005 }, (_, i) => `99001${String(i).padStart(8, '0')};Dosya ürünü ${i};3`);
    const veri = await yukle('yenikatalog.csv', [baslik.toLocaleUpperCase('tr-TR'), ...satirlar].join('\n'));
    assert.equal(veri.tablolar[0].profil_adi, profil.ad);
    assert.deepEqual(veri.tablolar[0].eslestirme, eslestirme);
    baglanti.exec(`CREATE TRIGGER aktarim_hata BEFORE INSERT ON ilaclar WHEN NEW.ad = 'Dosya ürünü 2050'
      BEGIN SELECT RAISE(ABORT, 'aktarim testi'); END;`);
    const isOlustur = () => ({
      is_id: randomBytes(18).toString('hex'), token: veri.token, stok_uzerine_yaz: false,
      islemler: [{ id: 0, tur: 'urun', eslestirme }]
    });
    const durumYolu = (is) => '/api/veri-tasima/aktarim/' + is.is_id;
    const bitmesiniBekle = async (is) => {
      for (let i = 0; i < 150; i++) {
        const cevap = await admin.get(durumYolu(is));
        assert.equal(cevap.status, 200, JSON.stringify(cevap.data));
        const r = cevap.data;
        if (r.durum !== 'suruyor') return r;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assert.fail('Arka plan aktarımı zamanında tamamlanmadı');
    };
    const hatali = isOlustur();
    assert.equal((await admin.post('/api/veri-tasima/aktarim', hatali)).status, 202);
    assert.equal((await kasiyer.get(durumYolu(hatali))).status, 403);
    assert.match((await bitmesiniBekle(hatali)).sonuclar[0].hata, /hiçbir kaydı değiştirilmedi/);
    assert.equal(baglanti.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE ad LIKE 'Dosya ürünü %'").get().n, 0);
    baglanti.exec('DROP TRIGGER aktarim_hata');

    const saglam = isOlustur();
    assert.equal((await admin.post('/api/veri-tasima/aktarim', saglam)).status, 202);
    assert.equal((await admin.post('/api/veri-tasima/aktarim', saglam)).status, 202);
    const tamam = await bitmesiniBekle(saglam);
    assert.equal(tamam.islenen, 4005);
    assert.equal(tamam.sonuclar[0].eklendi, 4005);
    assert.equal(baglanti.prepare("SELECT SUM(s.stok) AS toplam FROM ilac_stok s JOIN ilaclar i ON i.id = s.ilac_id WHERE i.ad LIKE 'Dosya ürünü %'").get().toplam, 12015);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    baglanti.close();
    rmSync(dizin, { force: true, recursive: true });
  }
});

test('stok uzerine yazilarak azaltilirsa partiler de azalir (parti toplami stokla ayni kalir)', async () => {
  const { aktar } = require('../server/veriTasima');
  const { db } = require('../server/db');
  const ilac = db.prepare('SELECT i.id, i.barkod, s.stok FROM ilaclar i JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = 1 WHERE i.barkod IS NOT NULL AND s.stok >= 10 LIMIT 1').get();
  const partiToplami = () => db.prepare('SELECT COALESCE(SUM(miktar), 0) AS n FROM ilac_partileri WHERE ilac_id = ? AND sube_id = 1').get(ilac.id).n;
  const stok = () => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(ilac.id).stok;
  assert.equal(partiToplami(), ilac.stok, 'baslangicta uyumlu');
  const calistir = (adet, uzerine) => aktar('urun', { satirlar: [[ilac.barkod, String(adet)]] }, { 0: 'barkod', 1: 'stok' }, { subeId: 1, kullaniciId: 1, stokUzerineYaz: uzerine, fiyatGuncelle: false });
  calistir(ilac.stok - 7, true);
  assert.equal(stok(), ilac.stok - 7);
  assert.equal(partiToplami(), ilac.stok - 7, 'azaltmada partiler de duser');
  calistir(ilac.stok + 4, true);
  assert.equal(stok(), ilac.stok + 4);
  assert.equal(partiToplami(), ilac.stok + 4, 'artirmada parti eklenir');
  calistir(ilac.stok, true);
  assert.equal(partiToplami(), ilac.stok);
});

test('ayni telefonu kullanan aile bireyi baskasinin kartina yazilmaz; bozuk tarih ve dev bakiye aktarilmaz', async () => {
  const s = await sunucuBaslat();
  try {
    const { db } = require('../server/db');
    const { aktar } = require('../server/veriTasima');
    const anne = Number(db.prepare("INSERT INTO musteriler (ad_soyad, telefon) VALUES ('Fatma Aile', '05551230001')").run().lastInsertRowid);
    const firma = Number(db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Ortak Ad Deposu', '1234567890')").run().lastInsertRowid);
    const es = { 0: 'ad_soyad', 1: 'telefon', 2: 'dogum_tarihi', 3: 'saglik_notu', 4: 'bakiye' };
    const satirlar = [
      ['Mehmet Aile', '0555 123 00 01', '31.02.1980', 'Penisilin alerjisi', 250],
      ['Fatma Aile', '05551230001', '13/2027', '', 1e300]
    ];
    const r = aktar('musteri', { basliklar: [], satirlar }, es, { subeId: 1, kullaniciId: 1 });
    assert.equal(r.eklendi, 1, 'Mehmet yeni kart olur');
    assert.match(r.hatalar.join(' '), /Satır 3: bakiye/);

    const fatma = db.prepare('SELECT * FROM musteriler WHERE id = ?').get(anne);
    assert.equal(fatma.saglik_notu, null, 'Mehmetin saglik notu Fatmaya yazilmaz');
    assert.equal(fatma.dogum_tarihi, null, '13/2027 gecersiz');
    const mehmet = db.prepare("SELECT * FROM musteriler WHERE ad_soyad = 'Mehmet Aile'").get();
    assert.equal(mehmet.telefon, '05551230001');
    assert.equal(mehmet.dogum_tarihi, null, '31.02.1980 gecersiz');
    const borclar = db
      .prepare("SELECT musteri_id, tutar FROM cari_hareketler WHERE aciklama = 'Veri taşıma: devir bakiyesi' AND musteri_id IN (?, ?)")
      .all(anne, mehmet.id);
    assert.deepEqual(borclar.map((b) => [b.musteri_id, b.tutar]), [[mehmet.id, 250]], 'veresiye Mehmete yazilir, dev bakiye aktarilmaz');

    const t = aktar('tedarikci', { basliklar: [], satirlar: [['Ortak Ad Deposu', '9876543210', 1000]] }, { 0: 'firma_adi', 1: 'vergi_no', 2: 'bakiye' }, { subeId: 1, kullaniciId: 1 });
    assert.equal(t.eklendi, 1, 'farkli vergi numarali ayni adli firma ayri kayit');
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM tedarikci_hareketleri WHERE tedarikci_id = ?').get(firma).n, 0);
  } finally {
    await s.kapat();
  }
});

test('urun aktariminda dev stok ve fiyat aktarilmaz, satir numarasiyla bildirilir; bozuk SKT bos kalir', async () => {
  const s = await sunucuBaslat();
  try {
    const { db } = require('../server/db');
    const { aktar } = require('../server/veriTasima');
    const es = { 0: 'ad', 1: 'barkod', 2: 'satis_fiyati', 3: 'stok', 4: 'skt' };
    const r = aktar('urun', { basliklar: [], satirlar: [['Dev Stok Urun', '86900000990011', 10, 1e12, '31.02.2027'], ['Dev Fiyat Urun', '86900000990028', 5e8, 5, '2027-12-31']] }, es, { subeId: 1, kullaniciId: 1 });
    assert.match(r.hatalar.join(' '), /Satır 2: stok/);
    assert.match(r.hatalar.join(' '), /Satır 3: satış fiyatı/);
    const stoklu = db.prepare("SELECT i.skt, s.stok FROM ilaclar i LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = 1 WHERE i.ad = 'Dev Stok Urun'").get();
    assert.equal(stoklu.skt, null);
    assert.ok(!stoklu.stok, 'dev stok yazilmaz');
    assert.equal(db.prepare("SELECT satis_fiyati FROM ilaclar WHERE ad = 'Dev Fiyat Urun'").get().satis_fiyati, 0);
    assert.equal(r.stok_girisi, 5);
  } finally {
    await s.kapat();
  }
});

test('aktarimda geliş fiyatı birim maliyettir; alış toplamı otomatik birim fiyat olmaz', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const aktar = async (barkod, basliklar, degerler, ozelEslesme) => {
      const belge = Buffer.from('Barkod;Ürün Adı;Stok;' + basliklar + '\n' + barkod + ';Sentetik ' + barkod + ';5;' + degerler);
      const yanit = await fetch(s.base + '/api/veri-tasima/analiz?ad=stok-ornek.csv', {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() }, body: belge
      });
      assert.equal(yanit.status, 200);
      const { token, tablolar:[tablo] } = await yanit.json();
      const islem = { id: tablo.id, tur: 'urun', eslestirme: ozelEslesme || tablo.eslestirme };
      const onizleme = await admin.post('/api/veri-tasima/onizle', { token, ...islem });
      assert.equal(onizleme.status, 200);
      assert.equal(onizleme.data.eklendi, 1);
      const aktarim = await admin.post('/api/veri-tasima/aktar', { token, islemler:[islem] });
      assert.equal(aktarim.status, 200);
      const urun = (await admin.get('/api/ilaclar')).data.find((x) => x.barkod === barkod);
      assert.equal(urun.stok, 5);
      return [urun.alis_fiyati, urun.satis_fiyati];
    };
    assert.deepEqual(await aktar('999998001001', 'Geliş Fiyatı;Satış Fiyatı;Alış Tutarı', '12;20;60'), [12,20]);
    assert.deepEqual(await aktar('999998001002', 'Geliş Fiyatı', '12'), [12,0]);
    assert.deepEqual(await aktar('999998001003', 'Alış Tutarı', '60'), [0,0]);
    assert.deepEqual(await aktar('999998001004', 'Birim Alış Fiyatı;Toplam Satış Fiyatı', '12;100'), [12,0]);
    assert.deepEqual(await aktar('999998001005', 'Alış Tutarı', '12',
      { 0:'barkod', 1:'ad', 2:'stok', 3:'alis_fiyati' }), [12,0], 'açık eşleştirme korunur');
  } finally {
    await s.kapat();
  }
});

test('veri tasima yazma kilidini en basta alir (BEGIN IMMEDIATE): kasada esanli satis aktarimi dusurmesin', async () => {
  // Ertelenmis BEGIN'de once okunup sonra yazilir; arada baska bir baglanti (kasadaki satis, oturum kaydi) yazarsa
  // WAL'da busy_timeout'a bakilmadan "database is locked" ile tablo aktarilamazdi (CI'da Bilgisayari tara testi boyle dustu).
  const { baseDb, dbContext } = require('../server/db');
  const V = require('../server/veriTasima');
  const komutlar = [];
  // db bir yonlendiricidir (dbContext'e bakar); gercek baglanti baseDb izlenir
  const izleyici = new Proxy(baseDb, { get: (h, k) => (k === 'exec' ? (sql) => { komutlar.push(sql); return h.exec(sql); } : (typeof h[k] === 'function' ? h[k].bind(h) : h[k])) });
  dbContext.run(izleyici, () => {
    V.aktar('urun', { basliklar: [], satirlar: [['Kilit Deneme', '86900000770011', 10, 1]] }, { 0: 'ad', 1: 'barkod', 2: 'satis_fiyati', 3: 'stok' }, { subeId: 1, kullaniciId: 1 });
    V.katalogDuzenle();
  });
  assert.deepEqual(komutlar.filter((k) => /^BEGIN/.test(k)), ['BEGIN IMMEDIATE', 'BEGIN IMMEDIATE']);
});
