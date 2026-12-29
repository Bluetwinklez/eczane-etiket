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

    // Ikinci kez: onay olmadan cift aktarim uyarisi doner; yine_de_aktar ile yeni kayit ve cift bakiye yok
    const cift = await admin.post('/api/veri-tasima/aktar', { token: a.data.token, islemler });
    assert.equal(cift.status, 409);
    assert.equal(cift.data.kod, 'cift_aktarim');
    const r2 = (await admin.post('/api/veri-tasima/aktar', { token: a.data.token, islemler, yine_de_aktar: true })).data.sonuclar;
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
    assert.equal((await kasiyer.get(durumYolu(hatali) + '/hatalar.csv')).status, 403);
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

test('Stoğa dokunma yeni ürün ve müşteri aktarırken stok, parti ve hareket kayıtlarını korur', async () => {
  const { randomBytes } = require('node:crypto');
  const { db } = require('../server/db');
  const { aktar } = require('../server/veriTasima');
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const mevcutBarkod = '9999900000751';
    const yeniBarkod = '9999900000752';
    const mevcutAd = 'Deneme Urun 751';
    const yeniAd = 'Deneme Urun 752';
    const musteriAd = 'Deneme Musteri 75';
    aktar('urun', { satirlar: [[mevcutAd, mevcutBarkod, 7, 'P1', 10]] },
      { 0: 'ad', 1: 'barkod', 2: 'stok', 3: 'parti_no', 4: 'satis_fiyati' },
      { subeId: 1, kullaniciId: 1, stokUzerineYaz: true });

    const stokKayitlari = () => ['ilac_stok', 'ilac_partileri', 'stok_hareketleri'].map((tablo) => db.prepare(
      `SELECT k.* FROM ${tablo} k JOIN ilaclar i ON i.id = k.ilac_id WHERE i.barkod IN (?, ?) ORDER BY k.rowid`
    ).all(mevcutBarkod, yeniBarkod));
    const oncekiStok = stokKayitlari();
    assert.deepEqual(oncekiStok.map((kayitlar) => kayitlar.length), [1, 1, 1]);
    assert.equal(oncekiStok[0][0].stok, 7);

    const yukle = async (ad, govde, token) => {
      const sorgu = new URLSearchParams({ ad });
      if (token) sorgu.set('token', token);
      const cevap = await fetch(`${s.base}/api/veri-tasima/analiz?${sorgu}`, {
        method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() }, body: govde
      });
      assert.equal(cevap.status, 200);
      return cevap.json();
    };
    const urun = await yukle('deneme-stok.csv', [
      'Ürün Adı;Barkod;Stok;Parti No;Satış Fiyatı',
      `${mevcutAd};${mevcutBarkod};30;P2;25`,
      `${yeniAd};${yeniBarkod};12;P3;15`
    ].join('\n'));
    const musteri = await yukle('deneme-musteri.csv', `Ad Soyad;Bakiye\n${musteriAd};25`, urun.token);
    const islemler = [urun.tablolar[0], musteri.tablolar[0]].map(({ id, tur, eslestirme }) => ({ id, tur, eslestirme }));
    const secenek = { token: urun.token, stoga_dokunma: true };

    const onizleme = await admin.post('/api/veri-tasima/onizle', { ...secenek, ...islemler[0] });
    assert.equal(onizleme.status, 200);
    assert.equal(onizleme.data.stok_girisi, 0);
    const kuru = await admin.post('/api/veri-tasima/kuru-calistir', { ...secenek, islemler, stok_uzerine_yaz: false });
    assert.equal(kuru.status, 200);
    assert.equal(kuru.data.karsilastirma.dosya.toplam_stok, 42);
    assert.equal(kuru.data.karsilastirma.yazilan.toplam_stok, 0);

    const isId = randomBytes(18).toString('hex');
    const baslat = await admin.post('/api/veri-tasima/aktarim', { ...secenek, islemler, is_id: isId });
    assert.equal(baslat.status, 202);
    const durum = await admin.get(`/api/veri-tasima/aktarim/${isId}`);
    assert.equal(durum.status, 200);
    assert.equal(durum.data.durum, 'tamamlandi');
    const sonuc = durum.data.sonuclar.find((tablo) => tablo.tur === 'urun');
    assert.deepEqual([sonuc.eklendi, sonuc.guncellendi, sonuc.stok_girisi], [1, 1, 0]);
    assert.equal(durum.data.sonuclar.find((tablo) => tablo.tur === 'musteri').bakiye_aktarilan, 25);
    assert.equal(db.prepare('SELECT satis_fiyati FROM ilaclar WHERE barkod = ?').get(mevcutBarkod).satis_fiyati, 25);
    assert.equal(db.prepare('SELECT ad FROM ilaclar WHERE barkod = ?').get(yeniBarkod).ad, yeniAd);
    assert.ok(db.prepare('SELECT id FROM musteriler WHERE ad_soyad = ?').get(musteriAd));
    assert.deepEqual(stokKayitlari(), oncekiStok);
  } finally {
    await s.kapat();
  }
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
    assert.match(r.hatalar.join(' '), /Satır 2: Stok adedi/);
    assert.match(r.hatalar.join(' '), /Satır 3: Satış fiyatı \(PSF\)/);
    const stoklu = db.prepare("SELECT i.skt, s.stok FROM ilaclar i LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = 1 WHERE i.ad = 'Dev Stok Urun'").get();
    assert.equal(stoklu.skt, null);
    assert.ok(!stoklu.stok, 'dev stok yazilmaz');
    assert.equal(db.prepare("SELECT satis_fiyati FROM ilaclar WHERE ad = 'Dev Fiyat Urun'").get(), undefined);
    assert.equal(r.hatali, 1);
    assert.equal(r.stok_girisi, 0);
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

test('bilimsel gosterimli barkod: kayipsizsa geri cevrilir, basamak kaybolmussa satir hatali sayilir', () => {
  const { aktar, barkodOku } = require('../server/veriTasima');
  const { db } = require('../server/db');

  assert.deepEqual(barkodOku('8,69950E+12'), { barkod: null, bozuk: true });
  assert.deepEqual(barkodOku('8.6995E+12'), { barkod: null, bozuk: true });
  assert.deepEqual(barkodOku('8.699504019999E+12'), { barkod: '8699504019999', bozuk: false });
  assert.deepEqual(barkodOku(8699500000000), { barkod: '8699500000000', bozuk: false });

  const es = { 0: 'ad', 1: 'barkod', 2: 'satis_fiyati', 3: 'stok' };
  const satirlar = [
    ['Bozuk Virgul Urun', '8,69950E+12', 50, 10],
    ['Bozuk Nokta Urun', '8.6995E+12', 60, 5],
    ['Sayisal Barkod Urun', 8699500000000, 40, 8],
    ['Kayipsiz Bilimsel Urun', '8.699504019999E+12', 75, 4]
  ];
  const r = aktar('urun', { basliklar: [], satirlar }, es, { subeId: 1, kullaniciId: 1, stokUzerineYaz: true, fiyatGuncelle: true });
  assert.equal(r.hatali, 2);
  assert.equal(r.eklendi, 2);
  assert.match(r.hatalar.join('\n'), /Satır 2:.*barkod Excel'de bozulmuş/);
  assert.match(r.hatalar.join('\n'), /Satır 3:.*barkod Excel'de bozulmuş/);
  assert.equal(
    db.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE ad IN ('Bozuk Virgul Urun', 'Bozuk Nokta Urun') OR barkod = '86995012'").get().n,
    0,
    'bozuk barkodlu satir ve uydurma barkod yazilmaz'
  );
  assert.equal(db.prepare("SELECT barkod FROM ilaclar WHERE ad = 'Sayisal Barkod Urun'").get().barkod, '8699500000000');
  assert.equal(db.prepare("SELECT barkod FROM ilaclar WHERE ad = 'Kayipsiz Bilimsel Urun'").get().barkod, '8699504019999');
});

test('bastaki sifiri dusmus barkod: 12/13 hane cift yonlu eslesir, mevcut barkod korunur, cift adayda eslesmez', () => {
  const { aktar } = require('../server/veriTasima');
  const { db } = require('../server/db');

  db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES ('Sifirli Urun 13', '0869950499001', 100)").run();
  db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES ('Sifirsiz Urun 12', '869950499002', 50)").run();
  db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES ('Cift Aday 13', '0869950499003', 10)").run();
  db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES ('Cift Aday 14', '00869950499003', 20)").run();

  const es = { 0: 'ad', 1: 'barkod', 2: 'satis_fiyati' };
  const sec = { subeId: 1, kullaniciId: 1, stokUzerineYaz: true, fiyatGuncelle: true };

  // 12 haneli gelen barkod mevcut 13 haneli "0..." urunle eslesir; mevcut barkod korunur
  const r1 = aktar('urun', { basliklar: [], satirlar: [['Sifirli Urun 13', '869950499001', 120]] }, es, sec);
  assert.equal(r1.guncellendi, 1);
  assert.equal(r1.eklendi, 0);
  const u1 = db.prepare("SELECT barkod, satis_fiyati FROM ilaclar WHERE barkod = '0869950499001'").get();
  assert.equal(u1.barkod, '0869950499001');
  assert.equal(u1.satis_fiyati, 120);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE barkod = '869950499001'").get().n, 0);

  // Tersi: 13 haneli "0..." gelen barkod mevcut 12 haneli urunle eslesir; mevcut barkod korunur
  const r2 = aktar('urun', { basliklar: [], satirlar: [['Sifirsiz Urun 12', '0869950499002', 65]] }, es, sec);
  assert.equal(r2.guncellendi, 1);
  assert.equal(r2.eklendi, 0);
  const u2 = db.prepare("SELECT barkod, satis_fiyati FROM ilaclar WHERE barkod = '869950499002'").get();
  assert.equal(u2.barkod, '869950499002');
  assert.equal(u2.satis_fiyati, 65);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE barkod = '0869950499002'").get().n, 0);

  // Birden fazla aday varsa (0869950499003 ve 00869950499003) eslestirme yapilmaz
  const r3 = aktar('urun', { basliklar: [], satirlar: [['Belirsiz Aday Urun', '869950499003', 99]] }, es, sec);
  assert.equal(r3.guncellendi, 0);
  assert.equal(r3.eklendi, 0);
  assert.equal(r3.hatali, 1);
  assert.match(r3.hatalar.join(' '), /Satır 2:.*869950499003/);
  assert.equal(db.prepare("SELECT satis_fiyati FROM ilaclar WHERE barkod = '0869950499003'").get().satis_fiyati, 10);
  assert.equal(db.prepare("SELECT satis_fiyati FROM ilaclar WHERE barkod = '00869950499003'").get().satis_fiyati, 20);
});

test('binlik ayirici: Turkce/Ingilizce bicim, stok tamsayi, fiyat sutun ipucu ve belirsizlik uyarisi', () => {
  const { aktar, sayi, sayiOku } = require('../server/veriTasima');
  const { db } = require('../server/db');

  assert.equal(sayi('1.234,50'), 1234.5);
  assert.equal(sayi('1,234.50'), 1234.5);
  assert.equal(sayi('1.234.567'), 1234567);
  assert.equal(sayi('1,234,567'), 1234567);
  assert.equal(sayi('1.234', { tamSayi: true }), 1234);
  assert.equal(sayi('1.234', { sutunStili: 'tr' }), 1234);
  assert.equal(sayi('1.234', { sutunStili: 'en' }), 1.234);
  assert.equal(sayi('-₺1.234,50'), -1234.5);
  assert.equal(sayi('-TL 1.234,50'), -1234.5);
  assert.deepEqual(sayiOku('1.234'), { deger: null, belirsiz: true, gecersiz: false });

  const es = { 0: 'ad', 1: 'barkod', 2: 'satis_fiyati', 3: 'stok' };
  const sec = { subeId: 1, kullaniciId: 1, stokUzerineYaz: true, fiyatGuncelle: true };

  // Turkce fiyat sutunu (virgullu deger var): "1.234" hem fiyatta hem stokta 1234 okunur
  const rTr = aktar('urun', {
    basliklar: [],
    satirlar: [
      ['Binlik TR 1', '8699504991001', '1.234', '1.234'],
      ['Binlik TR 2', '8699504991002', '1.234,50', '10']
    ]
  }, es, sec);
  assert.equal(rTr.hatalar.length, 0);
  const tr1 = db.prepare("SELECT i.satis_fiyati, s.stok FROM ilaclar i JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = 1 WHERE i.barkod = '8699504991001'").get();
  assert.equal(tr1.satis_fiyati, 1234);
  assert.equal(tr1.stok, 1234);
  assert.equal(db.prepare("SELECT satis_fiyati FROM ilaclar WHERE barkod = '8699504991002'").get().satis_fiyati, 1234.5);

  // Ingilizce bicim: "1,234.50" -> 1234.5, stokta "1,234" -> 1234
  const rEn = aktar('urun', {
    basliklar: [],
    satirlar: [['Binlik EN 1', '8699504991003', '1,234.50', '1,234']]
  }, es, sec);
  assert.equal(rEn.hatalar.length, 0);
  const en1 = db.prepare("SELECT i.satis_fiyati, s.stok FROM ilaclar i JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = 1 WHERE i.barkod = '8699504991003'").get();
  assert.equal(en1.satis_fiyati, 1234.5);
  assert.equal(en1.stok, 1234);

  // Sutunda karar verdirecek baska deger yok: fiyatta "1.234" sessizce 1,23 olmaz, uyari verir ve satir aktarilmaz
  const rBelirsiz = aktar('urun', {
    basliklar: [],
    satirlar: [['Belirsiz Fiyat Urun', '8699504991004', '1.234', '1.234']]
  }, es, sec);
  assert.match(rBelirsiz.hatalar.join('\n'), /Satır 2:.*Satış fiyatı \(PSF\).*1\.234.*belirsiz/);
  assert.equal(rBelirsiz.hatali, 1);
  assert.equal(db.prepare("SELECT id FROM ilaclar WHERE barkod = '8699504991004'").get(), undefined, 'belirsiz fiyatli urun aktarilmaz');
});

test('okunamayan tarih uyari uretir, bos hucre sessiz kalir ve desteklenen 5 tarih bicimi sabitlenir', () => {
  const { aktar } = require('../server/veriTasima');
  const { db } = require('../server/db');

  // Desteklenen 5 bicim: GG.AA.YYYY, GG/AA/YYYY, YYYY-AA-GG, AA/YYYY (ayin son gunu), Excel seri sayisi
  assert.equal(tarih('15.08.2026'), '2026-08-15');
  assert.equal(tarih('15/08/2026'), '2026-08-15');
  assert.equal(tarih('2026-08-15'), '2026-08-15');
  assert.equal(tarih('08/2026'), '2026-08-31');
  assert.equal(tarih('02/2028'), '2028-02-29');
  assert.equal(tarih('02/2027'), '2027-02-28');
  assert.equal(tarih(46249), '2026-08-15');
  assert.equal(tarih('46249'), '2026-08-15');
  assert.equal(tarih(46249.75), '2026-08-15');
  assert.equal(tarih('31.02.2027'), null);
  assert.equal(tarih('15.08.202699'), null);

  const es = { 0: 'ad', 1: 'barkod', 2: 'satis_fiyati', 3: 'skt' };
  const r = aktar('urun', {
    basliklar: [],
    satirlar: [
      ['Bos Skt Urun', '8699504992001', 10, ''],
      ['Bozuk Skt Urun', '8699504992002', 10, '31.02.2027'],
      ['Metin Skt Urun', '8699504992003', 10, 'gelecek ay'],
      ['Gecerli Skt Urun', '8699504992004', 10, '02/2028']
    ]
  }, es, { subeId: 1, kullaniciId: 1, stokUzerineYaz: true, fiyatGuncelle: true });

  assert.equal(r.hatalar.length, 2, 'bos ve gecerli SKT uyari uretmez; iki bozuk SKT uyari uretir');
  assert.match(r.hatalar[0], /Satır 3:.*SKT.*31\.02\.2027/);
  assert.match(r.hatalar[1], /Satır 4:.*SKT.*gelecek ay/);
  assert.equal(db.prepare("SELECT skt FROM ilaclar WHERE barkod = '8699504992001'").get().skt, null);
  assert.equal(db.prepare("SELECT skt FROM ilaclar WHERE barkod = '8699504992002'").get().skt, null);
  assert.equal(db.prepare("SELECT skt FROM ilaclar WHERE barkod = '8699504992003'").get().skt, null);
  assert.equal(db.prepare("SELECT skt FROM ilaclar WHERE barkod = '8699504992004'").get().skt, '2028-02-29');
});

test('Turkce ad eslestirmesi: I/ı/İ/i/Ş/Ğ/Ü/Ö/Ç buyuk-kucuk farki ve coklu bosluk sadelesir', () => {
  const { aktar } = require('../server/veriTasima');
  const { db } = require('../server/db');

  db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES ('Parol Şurup', NULL, 40)").run();
  db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES ('ibufen', NULL, 55)").run();
  db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES ('ıhlamur çayı ğüöçş', '8699504993001', 30)").run();

  const r = aktar('urun', {
    basliklar: [],
    satirlar: [
      ['  PAROL   ŞURUP  ', '', 48],
      ['İBUFEN', '', 62],
      ['IHLAMUR   ÇAYI  ĞÜÖÇŞ', '', 35]
    ]
  }, { 0: 'ad', 1: 'barkod', 2: 'satis_fiyati' }, { subeId: 1, kullaniciId: 1, stokUzerineYaz: true, fiyatGuncelle: true });

  assert.equal(r.guncellendi, 3);
  assert.equal(r.eklendi, 0);
  assert.equal(db.prepare("SELECT satis_fiyati FROM ilaclar WHERE ad = 'Parol Şurup'").get().satis_fiyati, 48);
  assert.equal(db.prepare("SELECT satis_fiyati FROM ilaclar WHERE ad = 'ibufen'").get().satis_fiyati, 62);
  assert.equal(db.prepare("SELECT satis_fiyati FROM ilaclar WHERE barkod = '8699504993001'").get().satis_fiyati, 35);

  // Musteri ve tedarikci ad eslestirmesi de ayni Turkce kurala uyar
  db.prepare("INSERT INTO musteriler (ad_soyad) VALUES ('İsmail Şahin')").run();
  const rm = aktar('musteri', { basliklar: [], satirlar: [['  İSMAİL   ŞAHİN ', '05551112233']] }, { 0: 'ad_soyad', 1: 'telefon' }, { subeId: 1, kullaniciId: 1 });
  assert.equal(rm.guncellendi, 1);
  assert.equal(rm.eklendi, 0);

  db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Şifa Ecza Deposu')").run();
  const rt = aktar('tedarikci', { basliklar: [], satirlar: [['ŞİFA   ECZA  DEPOSU', 'Ahmet Yılmaz']] }, { 0: 'firma_adi', 1: 'yetkili' }, { subeId: 1, kullaniciId: 1 });
  assert.equal(rt.guncellendi, 1);
  assert.equal(rt.eklendi, 0);
});

test('csvIceAktar.satirlariCoz: bilimsel barkod, binlik ayirici ve tarih bicimleri ortak kurallarla calisir', () => {
  const { satirlariCoz } = require('../server/csvIceAktar');

  const csvTr = [
    'Ad;Barkod;Satis Fiyati;Kritik Stok;SKT',
    'Bozuk Barkodlu;8,69950E+12;1.234;1.234;08/2026',
    'Kayipsiz Barkodlu;8.699504019999E+12;1.234,50;10;46249',
    'Bozuk Tarihli;8699504994001;50,00;5;31.02.2027'
  ].join('\n');
  const rTr = satirlariCoz(csvTr);
  assert.equal(rTr.satirlar.length, 3);
  assert.match(rTr.satirlar[0].hatalar.join(' '), /barkod Excel'de bozulmuş/);
  assert.equal(rTr.satirlar[0].alanlar.barkod, undefined);
  assert.equal(rTr.satirlar[0].alanlar.satis_fiyati, 1234);
  assert.equal(rTr.satirlar[0].alanlar.kritik_stok, 1234);
  assert.equal(rTr.satirlar[0].alanlar.skt, '2026-08-31');

  assert.equal(rTr.satirlar[1].hatalar.length, 0);
  assert.equal(rTr.satirlar[1].alanlar.barkod, '8699504019999');
  assert.equal(rTr.satirlar[1].alanlar.satis_fiyati, 1234.5);
  assert.equal(rTr.satirlar[1].alanlar.skt, '2026-08-15');

  assert.match(rTr.satirlar[2].hatalar.join(' '), /SKT geçersiz/);
  assert.equal(rTr.satirlar[2].alanlar.skt, undefined);

  // Sutunda karar verdirecek baska fiyat yoksa "1.234" belirsiz hata uretir
  const csvBelirsiz = 'Ad;Barkod;Satis Fiyati\nBelirsiz CSV;8699504994002;1.234\n';
  const rBel = satirlariCoz(csvBelirsiz);
  assert.match(rBel.satirlar[0].hatalar.join(' '), /satis_fiyati belirsiz/);
  assert.equal(rBel.satirlar[0].alanlar.satis_fiyati, undefined);
});

test('ayni barkodlu parti satirlari ayri parti olarak yazilir, parti no ve SKT ayniysa miktar toplanir', () => {
  const { aktar } = require('../server/veriTasima');
  const { db } = require('../server/db');

  const es = { 0: 'ad', 1: 'barkod', 2: 'satis_fiyati', 3: 'stok', 4: 'parti_no', 5: 'skt' };
  const sec = { subeId: 1, kullaniciId: 1, stokUzerineYaz: true, fiyatGuncelle: true };

  const r = aktar('urun', {
    basliklar: [],
    satirlar: [
      ['Partili Urun A', '8699504880001', 50, 10, 'P1', '2026-12-31'],
      ['Partili Urun A', '8699504880001', 50, 15, 'P2', '2027-06-30'],
      ['Partili Urun A', '8699504880001', 50, 5, 'P1', '2026-12-31'],
      ['Partisiz SKT Urun B', '8699504880002', 30, 7, '', '2027-01-31'],
      ['Partisiz SKT Urun B', '8699504880002', 30, 3, '', '2027-01-31'],
      ['Partisiz SKT Urun B', '8699504880002', 30, 8, '', '2028-03-31']
    ]
  }, es, sec);

  assert.equal(r.eklendi, 2);
  assert.equal(r.atlandi, 0);
  assert.equal(r.stok_girisi, 48);

  const uA = db.prepare("SELECT id FROM ilaclar WHERE barkod = '8699504880001'").get();
  const stokA = db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(uA.id).stok;
  const partilerA = db.prepare('SELECT parti_no, skt, miktar FROM ilac_partileri WHERE ilac_id = ? AND sube_id = 1 AND miktar > 0 ORDER BY skt').all(uA.id);
  assert.equal(stokA, 30);
  // node:sqlite satirlari null prototipli doner; strict deepEqual icin duz nesneye cevrilir
  assert.deepEqual(partilerA.map((p) => ({ ...p })), [
    { parti_no: 'P1', skt: '2026-12-31', miktar: 15 },
    { parti_no: 'P2', skt: '2027-06-30', miktar: 15 }
  ]);

  const uB = db.prepare("SELECT id FROM ilaclar WHERE barkod = '8699504880002'").get();
  const stokB = db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(uB.id).stok;
  const partilerB = db.prepare('SELECT parti_no, skt, miktar FROM ilac_partileri WHERE ilac_id = ? AND sube_id = 1 AND miktar > 0 ORDER BY skt').all(uB.id);
  assert.equal(stokB, 18);
  assert.deepEqual(partilerB.map((p) => ({ ...p })), [
    { parti_no: null, skt: '2027-01-31', miktar: 10 },
    { parti_no: null, skt: '2028-03-31', miktar: 8 }
  ]);

  // Mevcut urunde stokUzerineYaz=true ile yeni partiler gelince eski stok sifirlanir, toplam partilere esit kalir
  const r2 = aktar('urun', {
    basliklar: [],
    satirlar: [
      ['Partili Urun A', '8699504880001', 50, 4, 'P3', '2027-09-30'],
      ['Partili Urun A', '8699504880001', 50, 6, 'P4', '2028-01-31']
    ]
  }, es, sec);
  assert.equal(r2.stok_girisi, -20);
  const stokA2 = db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(uA.id).stok;
  const partiToplamA2 = db.prepare('SELECT SUM(miktar) AS n FROM ilac_partileri WHERE ilac_id = ? AND sube_id = 1').get(uA.id).n;
  assert.equal(stokA2, 10);
  assert.equal(partiToplamA2, 10);
});

test('parti aktarimi bos SKT ile urun SKTsini ayri tutar ve partisiz mukerrer stogu eklemez', () => {
  const { aktar } = require('../server/veriTasima');
  const { db } = require('../server/db');
  const es = { 0: 'ad', 1: 'barkod', 2: 'stok', 3: 'parti_no', 4: 'skt' };
  const sec = { subeId: 1, kullaniciId: 1, stokUzerineYaz: true };
  const yap = (satirlar, secenek = sec) => aktar('urun', { basliklar: [], satirlar }, es, secenek);
  const partiler = (barkod) => db.prepare(`SELECT p.parti_no, p.skt, p.miktar FROM ilac_partileri p
    JOIN ilaclar i ON i.id = p.ilac_id WHERE i.barkod = ? AND p.sube_id = 1 AND p.miktar > 0 ORDER BY p.skt`).all(barkod)
    .map((p) => [p.parti_no, p.skt, p.miktar]);

  const barkod = '8699504880003';
  const satirlar = [
    ['SKT Ayrımı', barkod, 4, 'P', '2027-12-31'],
    ['SKT Ayrımı', barkod, 3, 'P', ''],
    ['SKT Ayrımı', barkod, 2, '', '2028-01-31']
  ];
  assert.equal(yap(satirlar).stok_girisi, 9);
  assert.deepEqual(partiler(barkod), [['P', null, 3], ['P', '2027-12-31', 4], [null, '2028-01-31', 2]]);
  assert.equal(yap(satirlar, { ...sec, stokUzerineYaz: false }).stok_girisi, 9);
  assert.deepEqual(partiler(barkod), [['P', null, 6], ['P', '2027-12-31', 8], [null, '2028-01-31', 4]]);
  assert.equal(db.prepare('SELECT s.stok FROM ilac_stok s JOIN ilaclar i ON i.id = s.ilac_id WHERE i.barkod = ? AND s.sube_id = 1').get(barkod).stok, 18);

  const partisiz = Array.from({ length: 2 }, () => ['Partisiz tekrar', '8699504880004', 7, '', '']);
  const sonuc = yap(partisiz);
  assert.equal(sonuc.stok_girisi, 7);
  assert.equal(sonuc.atlandi, 1);
});

test('sutun tanima: kod/no/numara miktar veya fiyat olmaz, miktar/adet fiyat olmaz', () => {
  const tekEslesme = (baslik) => eslestir('urun', [baslik])[0] || null;
  const ornekler = [
    ['Stok Kodu', null],
    ['STOK KODU', null],
    ['Stok No', null],
    ['Stok Numarası', null],
    ['Stok Numaraları', null],
    ['Fiyat Kodu', null],
    ['Satış Fiyatı No', null],
    ['Ürün Kodu', null],
    ['Satış Miktarı', null],
    ['SATIŞ ADEDİ', null],
    ['Alış Miktarı', null],
    ['Satış Miktarları', null],
    ['Alış Adetleri', null],
    ['  Stok   Miktarı  ', 'stok'],
    ['STOK ADEDİ', 'stok'],
    ['İLAÇ ADI', 'ad'],
    ['BARKOD NO', 'barkod'],
    ['Perakende Satış Fiyatı', 'satis_fiyati'],
    ['Birim Alış Fiyatı', 'alis_fiyati'],
    ['Kritik Stok Adedi', 'kritik_stok'],
    ['Parti No', 'parti_no']
  ];
  for (const [baslik, beklenen] of ornekler) {
    assert.equal(tekEslesme(baslik), beklenen, `"${baslik}" -> ${beklenen}`);
  }

  const karisik = eslestir('urun', ['Stok Kodu', 'İLAÇ ADI', 'BARKOD NO', 'Satış Miktarı', 'Stok Miktarı', 'Satış Fiyatı', 'Fiyat No']);
  assert.deepEqual(karisik, { 1: 'ad', 2: 'barkod', 4: 'stok', 5: 'satis_fiyati' });
});

test('otomatik eşleme ID, KOD ve NO son ekli kimlik sütunları yerine gerçek alanları seçer', () => {
  const urunKimlikleri = ['Stok Miktarı ID', 'Perakende Satış Fiyatı SatırKOD', 'Birim Alış Fiyatı ReferansID', 'Ürün Adı KayıtNO'];
  const musteriKimlikleri = ['Ad Soyad MüşteriID', 'Ad KayıtNO', 'Soyad KayıtKOD'];
  assert.deepEqual(eslestir('urun', urunKimlikleri), {});
  assert.deepEqual(eslestir('musteri', musteriKimlikleri), {});
  assert.deepEqual(eslestir('urun', [
    ...urunKimlikleri, 'Depo Stok Miktarı', 'Liste Perakende Satış Fiyatı', 'Liste Birim Alış Fiyatı', 'Ticari Ürün Adı', 'Barkod No', 'Parti No'
  ]), { 4: 'stok', 5: 'satis_fiyati', 6: 'alis_fiyati', 7: 'ad', 8: 'barkod', 9: 'parti_no' });
  assert.deepEqual(eslestir('musteri', [
    ...musteriKimlikleri, 'Kayıt Ad Soyad', 'Telefon No'
  ]), { 3: 'ad_soyad', 4: 'telefon' });
});

test('100.000 satir siniri asilinca acik uyari doner ve sonuc ozetinde gorunur', async () => {
  const { tabloYap, EN_FAZLA_SATIR } = require('../server/veriOkuyucu');
  const { aktar } = require('../server/veriTasima');

  assert.equal(EN_FAZLA_SATIR, 100000, 'sinir degistirilmemis');
  const toplam = EN_FAZLA_SATIR + 5;
  const satirlar = [['Barkod', 'Ürün Adı']];
  for (let i = 0; i < toplam; i++) satirlar.push([String(8690000000000 + i), `Urun ${i}`]);
  const tablo = tabloYap('buyuk.csv', satirlar);
  assert.equal(tablo.satirlar.length, 100000);
  assert.equal(tablo.kesildi, true);
  assert.equal(tablo.toplam_satir, 100005);
  assert.match(tablo.kesme_uyarisi, /dosyada 100\.005 satır var, ilk 100\.000 işlendi/);

  // dosyadanTablolar da ayni uyariyi uyarilar dizisinde dondurur
  const csvSatir = ['Barkod;Ürün Adı'];
  for (let i = 0; i < toplam; i++) csvSatir.push(`${8690000000000 + i};U${i}`);
  const okunan = dosyadanTablolar(Buffer.from(csvSatir.join('\n')), 'buyuk.csv');
  assert.equal(okunan.tablolar[0].satirlar.length, 100000);
  assert.ok(okunan.uyarilar.some((u) => /dosyada 100\.005 satır var, ilk 100\.000 işlendi/.test(u)));

  // aktar sonuc ozetinde de kesme uyarisi gorunur
  const ozet = aktar('urun', {
    kaynak: 'buyuk.csv',
    basliklar: ['Barkod', 'Ürün Adı'],
    satirlar: [['8699504881001', 'Kesme Test Urun']],
    kesildi: true,
    toplam_satir: 100005,
    kesme_uyarisi: tablo.kesme_uyarisi
  }, { 0: 'barkod', 1: 'ad' }, { subeId: 1, kullaniciId: 1, kuru: true });
  assert.equal(ozet.kesildi, true);
  assert.equal(ozet.toplam_satir, 100005);
  assert.match(ozet.kesme_uyarisi, /dosyada 100\.005 satır var, ilk 100\.000 işlendi/);

  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const res = await fetch(s.base + '/api/veri-tasima/analiz?ad=buyuk.csv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() },
      body: Buffer.from(csvSatir.join('\n'))
    });
    assert.equal(res.status, 200);
    const { tablolar, uyarilar } = await res.json();
    assert.equal(tablolar[0].toplam_satir, toplam);
    assert.equal(tablolar[0].satir_sayisi, EN_FAZLA_SATIR);
    assert.equal(tablolar[0].kesildi, true);
    assert.equal(tablolar[0].kesme_uyarisi, uyarilar[0]);
  } finally {
    await s.kapat();
  }
});

test('DBF satir siniri silinmemis kayitlara uygulanir', () => {
  const ornek = oku('stok.dbf');
  const baslikBoyu = ornek.readUInt16LE(8);
  const kayitBoyu = ornek.readUInt16LE(10);
  const kayit = ornek.subarray(baslikBoyu, baslikBoyu + kayitBoyu);
  const toplam = 100005;
  const dosya = Buffer.alloc(baslikBoyu + kayitBoyu * toplam);
  ornek.copy(dosya, 0, 0, baslikBoyu);
  dosya.writeUInt32LE(toplam, 4);
  dosya.fill(kayit, baslikBoyu);
  for (let i = 0; i < 3; i++) dosya[baslikBoyu + i * kayitBoyu] = 0x2a;
  const [tablo] = dosyadanTablolar(dosya, 'stok.dbf').tablolar;
  assert.equal(tablo.satirlar.length, 100000);
  assert.equal(tablo.toplam_satir, 100002);
  assert.match(tablo.kesme_uyarisi, /100\.002 satır var, ilk 100\.000 işlendi/);
});

test('on izleme ilk 200 satirda sayi/tarih/barkod okuyucularini calistirir ve satir uyarilarini doner', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const satirlar = ['Barkod;Ürün Adı;Satış Fiyatı;Stok;SKT'];
    satirlar.push('8,69950E+12;Bozuk Barkod;25;10;2027-12-31'); // satir 2: barkod
    satirlar.push('8699504882002;Belirsiz Fiyat;1.234;10;2027-12-31'); // satir 3: satis_fiyati
    satirlar.push('8699504882003;Bozuk SKT;35;10;31.02.2027'); // satir 4: skt
    satirlar.push('8699504882004;Bozuk Stok;40;yoktur;2027-12-31'); // satir 5: stok
    for (let i = 5; i <= 200; i++) {
      satirlar.push(`${8699504882000 + i};Temiz Urun ${i};20;5;2027-12-31`);
    }
    // 201. veri satiri (satir 202): ilk 200 disinda, on izleme uyarisina girmez
    satirlar.push('8699504882999;Disarida Bozuk;20;5;31.02.2027');

    const analiz = await fetch(s.base + '/api/veri-tasima/analiz?ad=onizleme.csv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() },
      body: Buffer.from(satirlar.join('\n'))
    }).then((r) => r.json());

    const tablo = analiz.tablolar[0];
    const on = (await admin.post('/api/veri-tasima/onizle', {
      token: analiz.token, id: tablo.id, tur: 'urun', eslestirme: tablo.eslestirme
    })).data;

    assert.equal(on.onizleme_incelenen, 200);
    assert.equal(on.onizleme_uyarili_satir, 4);
    assert.equal(on.uyarilar.length, 4);
    assert.equal(Object.hasOwn(on, 'hata_kayitlari'), false);
    assert.deepEqual(
      on.uyarilar.map((u) => [u.satir, u.alan, u.ham]),
      [
        [2, 'barkod', '8,69950E+12'],
        [3, 'satis_fiyati', '1.234'],
        [4, 'skt', '31.02.2027'],
        [5, 'stok', 'yoktur']
      ]
    );
    assert.ok(on.uyarilar.every((u) => typeof u.neden === 'string' && u.neden.length > 0));
  } finally {
    await s.kapat();
  }
});

test('gecersiz barkod, fiyat, kritik stok, vade ve bakiye aktarim hata listesinde yer alir', () => {
  const { aktar } = require('../server/veriTasima');
  const { db } = require('../server/db');
  const sec = { subeId: 1, kullaniciId: 1 };
  const urun = aktar('urun', { satirlar: [['Kritik Test', 5.5, -2, '123'], ['Kritik Gecerli', 5.5, 25, '8699504889999']] },
    { 0: 'ad', 1: 'kritik_stok', 2: 'satis_fiyati', 3: 'barkod' }, sec);
  assert.deepEqual(urun.hata_kayitlari.map(({ satir, alan, ham }) => [satir, alan, ham]),
    [[2, 'barkod', '123'], [2, 'satis_fiyati', '-2'], [2, 'kritik_stok', '5.5'], [3, 'kritik_stok', '5.5']]);
  assert.equal(urun.hatali, 1);
  assert.equal(urun.eklendi, 1);
  assert.equal(db.prepare('SELECT id FROM ilaclar WHERE ad = ?').get('Kritik Test'), undefined);
  const kart = db.prepare('SELECT kritik_stok, satis_fiyati FROM ilaclar WHERE ad = ?').get('Kritik Gecerli');
  assert.equal(kart.kritik_stok, 5);
  assert.equal(kart.satis_fiyati, 25);
  const firma = aktar('tedarikci', { satirlar: [['Vade Test', 4.5, 'belirsiz'], ['Boş Bakiye Test', null, 'YOK']] },
    { 0: 'firma_adi', 1: 'vade_gun', 2: 'bakiye' }, sec);
  assert.deepEqual(firma.hata_kayitlari.map(({ satir, alan, ham }) => [satir, alan, ham]), [[2, 'vade_gun', '4.5'], [2, 'bakiye', 'belirsiz']]);
  assert.equal(db.prepare('SELECT vade_gun FROM tedarikciler WHERE firma_adi = ?').get('Vade Test').vade_gun, 30);
});

test('hata listesi CSV: tum hatali satirlar BOM ve noktali virgulle iner, formul enjeksiyonu korunur', async () => {
  const { randomBytes } = require('node:crypto');
  const { hatalarCsv } = require('../server/veriTasima');

  const csvBirim = hatalarCsv([
    { satir: 2, alan: 'skt', ham: '=SUM(A1:A2)', neden: 'okunamadı' },
    { satir: 3, alan: 'ad', ham: '+1+1', neden: 'geçersiz' },
    { satir: 4, alan: 'ad', ham: '-2+3', neden: 'geçersiz' },
    { satir: 5, alan: 'ad', ham: '@CMD', neden: 'geçersiz' },
    { satir: 6, alan: 'ad', ham: '  =1;"metin"\r\ndevam', neden: 'geçersiz' },
    { satir: 7, alan: 'ad', ham: '＝1', neden: 'geçersiz' },
    { satir: 8, alan: 'ad', ham: '\tmetin', neden: 'geçersiz' }
  ]);
  assert.equal(csvBirim.charCodeAt(0), 0xfeff, 'UTF-8 BOM');
  assert.match(csvBirim, /^[\uFEFF]Satır No;Alan;Ham Değer;Neden\r\n/);
  assert.ok(csvBirim.includes("2;SKT;'=SUM(A1:A2);okunamadı"));
  assert.ok(csvBirim.includes("3;Ürün adı;'+1+1;geçersiz"));
  assert.ok(csvBirim.includes("4;Ürün adı;'-2+3;geçersiz"));
  assert.ok(csvBirim.includes("5;Ürün adı;'@CMD;geçersiz"));
  assert.ok(csvBirim.includes(`6;Ürün adı;"'  =1;""metin""\r\ndevam";geçersiz`));
  assert.ok(csvBirim.includes("7;Ürün adı;'＝1;geçersiz"));
  assert.ok(csvBirim.includes("8;Ürün adı;\"'\tmetin\";geçersiz"));

  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const satirlar = ['Barkod;Ürün Adı;Satış Fiyatı;SKT'];
    // 60 hatali satir (5 ve 50 sinirinin ustunde) + formul enjeksiyonlu ham deger
    satirlar.push('8699504883000;Formul Urun;10;=CMD|calc');
    for (let i = 1; i < 60; i++) {
      satirlar.push(`${8699504883000 + i};Hatali SKT ${i};10;31.02.2027`);
    }
    const analiz = await fetch(s.base + '/api/veri-tasima/analiz?ad=hatalar.csv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() },
      body: Buffer.from(satirlar.join('\n'))
    }).then((r) => r.json());
    const tablo = analiz.tablolar[0];
    const isId = randomBytes(18).toString('hex');
    const baslat = await admin.post('/api/veri-tasima/aktarim', {
      is_id: isId,
      token: analiz.token,
      islemler: [{ id: tablo.id, tur: 'urun', eslestirme: tablo.eslestirme }]
    });
    assert.equal(baslat.status, 202);

    const eczaciRes = await fetch(`${s.base}/api/veri-tasima/aktarim/${isId}/hatalar.csv`, { headers: { Cookie: eczaci.cerez() } });
    assert.equal(eczaciRes.status, 403);

    const res = await fetch(`${s.base}/api/veri-tasima/aktarim/${isId}/hatalar.csv?tablo=0`, { headers: { Cookie: admin.cerez() } });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type') || '', /text\/csv/i);
    const baytlar = Buffer.from(await res.arrayBuffer());
    assert.deepEqual([...baytlar.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
    const govde = baytlar.toString('utf8');
    assert.equal(govde.charCodeAt(0), 0xfeff);
    assert.match(govde, /^\uFEFFSatır No;Alan;Ham Değer;Neden\r\n/);
    const csvSatirlari = govde.slice(1).split(/\r?\n/).filter(Boolean);
    assert.equal(csvSatirlari.length, 61, 'baslik + 60 hata satiri eksiksiz iner');
    assert.ok(csvSatirlari[1].includes("'=CMD|calc"), 'Excel formul enjeksiyonu korunur');
  } finally {
    await s.kapat();
  }
});

test('büyük hata CSVsi tüm kayıtları ve tablo süzgecini destekler', async () => {
  const { randomBytes } = require('node:crypto');
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const adet = 70000;
    const satir = '8699504883000;Çok hatalı ürün;belirsiz;yoktur;31.02.2027\n';
    const analiz = await fetch(s.base + '/api/veri-tasima/analiz?ad=stok.csv', {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() },
      body: Buffer.from('Barkod;Ürün Adı;Satış Fiyatı;Stok;SKT\n' + satir.repeat(adet))
    }).then((r) => r.json());
    const tablo = analiz.tablolar[0];
    const id = randomBytes(18).toString('hex');
    assert.equal((await admin.post('/api/veri-tasima/aktarim', {
      is_id: id, token: analiz.token, islemler: [{ id: tablo.id, tur: 'urun', eslestirme: tablo.eslestirme }]
    })).status, 202);
    const durum = (await admin.get(`/api/veri-tasima/aktarim/${id}`)).data;
    assert.equal(durum.sonuclar[0].hata_sayisi, adet * 3);
    assert.equal(Object.hasOwn(durum.sonuclar[0], 'hata_kayitlari'), false);
    const url = `${s.base}/api/veri-tasima/aktarim/${id}/hatalar.csv`;
    const indir = (sorgu = '') => fetch(url + sorgu, { headers: { Cookie: admin.cerez() } });
    const tumu = await indir();
    assert.equal(tumu.status, 200);
    const csv = await tumu.text();
    assert.equal(csv.split('\r\n').length, adet * 3 + 1);
    assert.ok(csv.includes(`${adet + 1};Satış fiyatı (PSF);belirsiz;`));
    assert.equal(await (await indir('?tablo=0')).text(), csv);
    assert.equal((await indir('?tablo=1')).status, 404);
  } finally {
    await s.kapat();
  }
});

test('POST /api/ilaclar/ice-aktar bastaki sifiri dusmus barkod ve Turkce ad ile mevcut urunu eslestirir', async () => {
  const s = await sunucuBaslat();
  try {
    const { db } = require('../server/db');
    const admin = await girisliIstemci(s.base, 'admin');
    db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES ('Sifirli CSV Urun', '0869950477001', 100)").run();
    db.prepare("INSERT INTO ilaclar (ad, barkod, satis_fiyati) VALUES ('Parol Şurup CSV', NULL, 40)").run();

    const csv = [
      'Ad;Barkod;Satis Fiyati',
      'Sifirli CSV Urun;869950477001;125,50',
      '  PAROL   ŞURUP  CSV ;;52,00'
    ].join('\n');

    const onizle = await admin.post('/api/ilaclar/ice-aktar', { csv, onizleme: true });
    assert.equal(onizle.status, 200);
    assert.deepEqual(onizle.data.ozet, { yeni: 0, guncelle: 2, ayni: 0, hata: 0 });

    const aktarRes = await admin.post('/api/ilaclar/ice-aktar', { csv });
    assert.equal(aktarRes.status, 200);
    assert.deepEqual(aktarRes.data.ozet, { yeni: 0, guncelle: 2, ayni: 0, hata: 0 });

    const u1 = db.prepare("SELECT ad, barkod, satis_fiyati FROM ilaclar WHERE barkod = '0869950477001'").get();
    assert.equal(u1.satis_fiyati, 125.5);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE barkod = '869950477001'").get().n, 0, 'mevcut sifirli barkod korunur');

    const u2 = db.prepare("SELECT ad, satis_fiyati FROM ilaclar WHERE ad = 'Parol Şurup CSV'").get();
    assert.equal(u2.satis_fiyati, 52);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ilaclar WHERE ad LIKE '%PAROL%CSV%'").get().n, 1, 'yeni kopya urun acilmaz');
  } finally {
    await s.kapat();
  }
});

test('müşteri aktarımında atılan geçersiz TC satır uyarısı verir; TC değeri uyarıya yazılmaz', async () => {
  const s = await sunucuBaslat();
  try {
    const { db } = require('../server/db');
    const admin = await girisliIstemci(s.base, 'admin');
    const csv = 'Ad Soyad;TC Kimlik No;Telefon\nBozuk Tc Deneme;98765;05550007788\nTcsiz Deneme;;05550007799';
    const a = await fetch(`${s.base}/api/veri-tasima/analiz?ad=tc-deneme.csv`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() }, body: Buffer.from(csv) }).then((r) => r.json());
    const tablo = a.tablolar[0];
    const on = (await admin.post('/api/veri-tasima/onizle', { token: a.token, id: tablo.id, tur: 'musteri', eslestirme: tablo.eslestirme })).data;
    assert.deepEqual(on.uyarilar.filter((u) => u.alan === 'tc_no').map((u) => u.satir), [2]);
    assert.ok(on.hatalar.some((h) => /^Satır 2: TC kimlik no geçersiz/.test(h)), JSON.stringify(on.hatalar));
    assert.ok(!JSON.stringify([on.uyarilar, on.hatalar, on.dikkat]).includes('98765'), 'TC değeri uyarıya yazılmaz');

    const { aktar } = require('../server/veriTasima');
    const r = aktar('musteri', { basliklar: [], satirlar: [['Harfli Tc Deneme', 'abc'], ['Sıfırlı Tc Deneme', '01234567890']] }, { 0: 'ad_soyad', 1: 'tc_no' }, { subeId: 1, kullaniciId: 1 });
    assert.equal(r.eklendi, 2);
    assert.deepEqual(r.hata_kayitlari.map((h) => [h.satir, h.alan, h.ham]), [[2, 'tc_no', ''], [3, 'tc_no', '']]);
    assert.equal(db.prepare("SELECT tc_no FROM musteriler WHERE ad_soyad = 'Sıfırlı Tc Deneme'").get().tc_no, null);
  } finally {
    await s.kapat();
  }
});
