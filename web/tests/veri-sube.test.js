// Veri taşıma: hedef şube seçimi ve analizin işçiye taşınması.
const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { randomBytes } = require('node:crypto');
const { createServer } = require('node:http');
const { DatabaseSync } = require('node:sqlite');
const { setTimeout: bekle } = require('node:timers/promises');
const { girisliIstemci } = require('./helpers');
const app = require('../server/app');
const { db, dbContext } = require('../server/db');
const agirIs = require('../server/agirIs');
const { coz, dosyaCoz } = require('../server/veriDosyaCoz');

// Gerçek dosya veritabanı: analiz işçide, aktarım ayrı bağlantıda çalışır.
async function kur(t) {
  const dizin = mkdtempSync(path.join(tmpdir(), 'eczam-veri-sube-'));
  const dosya = path.join(dizin, 'eczane.db');
  db.prepare('VACUUM INTO ?').run(dosya);
  const baglanti = new DatabaseSync(dosya);
  baglanti.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000');
  const server = createServer((req, res) => dbContext.run(baglanti, () => app(req, res)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const oncekiYedek = process.env.ECZANEM_YEDEK_DIZINI;
  process.env.ECZANEM_YEDEK_DIZINI = path.join(dizin, 'yedekler');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    await agirIs.kapat();
    baglanti.close();
    if (oncekiYedek === undefined) delete process.env.ECZANEM_YEDEK_DIZINI;
    else process.env.ECZANEM_YEDEK_DIZINI = oncekiYedek;
    rmSync(dizin, { force: true, recursive: true });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const yukle = async (c, ad, govde) => {
    const r = await fetch(`${base}/api/veri-tasima/analiz?ad=${ad}`, {
      method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: c.cerez() }, body: govde
    });
    return { status: r.status, data: await r.json() };
  };
  return { base, baglanti, dizin, yukle };
}

const URUN = 'Barkod;Ürün Adı;Alış Fiyatı;Satış Fiyatı;Stok\n9900200000001;Şube Ürünü;10;20;7';
const MUSTERI = 'Ad Soyad;Telefon;Bakiye\nŞube Müşterisi;05550000001;125,50';

test('şube seçimi, işçide analiz ve analiz sürerken satış', async (t) => {
  const { base, baglanti, yukle } = await kur(t);
  const admin = await girisliIstemci(base, 'admin');
  const kasiyer = await girisliIstemci(base, 'kasiyer');
  const kendi = baglanti.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
  const yeni = (await admin.post('/api/subeler', { ad: 'İkinci Şube' })).data.id;
  const sayi = (sql, ...p) => baglanti.prepare(sql).get(...p).n;
  const stok = (sube) => sayi("SELECT COALESCE(SUM(s.stok), 0) AS n FROM ilac_stok s JOIN ilaclar i ON i.id = s.ilac_id WHERE i.barkod = '9900200000001' AND s.sube_id = ?", sube);
  const bakiye = (sube) => sayi("SELECT COALESCE(SUM(h.tutar), 0) AS n FROM cari_hareketler h JOIN musteriler m ON m.id = h.musteri_id WHERE m.ad_soyad = 'Şube Müşterisi' AND h.sube_id = ?", sube);

  const urun = (await yukle(admin, 'urun.csv', URUN)).data;
  const musteri = await (await fetch(`${base}/api/veri-tasima/analiz?ad=musteri.csv&token=${urun.token}`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() }, body: MUSTERI
  })).json();
  const islemler = [urun.tablolar[0], musteri.tablolar[0]].map((x) => ({ id: x.id, tur: x.tur, eslestirme: x.eslestirme }));
  const govde = (sube) => ({ token: urun.token, islemler, sube_id: sube });

  await t.test('yetkisiz ya da olmayan şube reddedilir, hiçbir şey yazılmaz', async () => {
    for (const sube of [999999, -1, 'abc', 1.5]) {
      for (const yol of ['/kuru-calistir', '/aktar']) {
        assert.equal((await admin.post('/api/veri-tasima' + yol, govde(sube))).status, 403, `${yol} ${sube}`);
      }
      assert.equal((await admin.post('/api/veri-tasima/aktarim', { ...govde(sube), is_id: randomBytes(18).toString('hex') })).status, 403);
      assert.equal((await admin.post('/api/veri-tasima/onizle', { token: urun.token, ...islemler[0], sube_id: sube })).status, 403);
      assert.equal((await admin.get('/api/veri-tasima/aktarimlar?sube_id=' + sube)).status, 403);
    }
    assert.equal((await kasiyer.post('/api/veri-tasima/aktar', govde(yeni))).status, 403);
    assert.equal(sayi('SELECT COUNT(*) AS n FROM veri_aktarimlari'), 0);
    assert.equal(stok(kendi) + stok(yeni), 0);
  });

  await t.test('stok ve bakiye yalnız seçilen şubeye yazılır; geçmiş ve geri alma o şubeye bağlıdır', async () => {
    const kuru = await admin.post('/api/veri-tasima/kuru-calistir', govde(yeni));
    assert.equal(kuru.status, 200, JSON.stringify(kuru.data));
    assert.equal(stok(yeni), 0);
    const is = { ...govde(yeni), is_id: randomBytes(18).toString('hex') };
    assert.equal((await admin.post('/api/veri-tasima/aktarim', is)).status, 202);
    let durum;
    for (let i = 0; i < 400; i++) {
      durum = (await admin.get('/api/veri-tasima/aktarim/' + is.is_id)).data;
      if (durum.durum !== 'suruyor') break;
      await bekle(25);
    }
    assert.equal(durum.durum, 'tamamlandi', JSON.stringify(durum));
    assert.deepEqual([stok(yeni), stok(kendi)], [7, 0]);
    assert.deepEqual([bakiye(yeni), bakiye(kendi)], [125.5, 0]);

    const liste = async (sube) => (await admin.get('/api/veri-tasima/aktarimlar?sube_id=' + sube)).data.aktarimlar;
    assert.equal((await liste(kendi)).length, 0);
    const [kayit] = await liste(yeni);
    assert.equal(kayit.sube_id, yeni);
    const geriAl = '/api/veri-tasima/aktarimlar/' + kayit.id + '/geri-al';
    assert.equal((await admin.post(geriAl, { sube_id: kendi })).status, 409);
    assert.equal((await admin.post(geriAl, {})).status, 409);
    assert.equal((await admin.post(geriAl, { sube_id: 999999 })).status, 403);
    assert.equal(stok(yeni), 7);
    const geri = await admin.post(geriAl, { sube_id: yeni });
    assert.equal(geri.status, 200, JSON.stringify(geri.data));
    assert.equal(stok(yeni), 0);
  });

  const buyuk = 'Barkod;Ürün Adı;Stok;Durum\n' + Array.from({ length: 100000 }, (_, i) => `98${String(i).padStart(11, '0')};Büyük dosya ürünü ${i};${i % 9};${i % 7 ? 'Aktif' : 'Pasif'}`).join('\n');

  await t.test('işçideki analiz sonucu istek iş parçacığındakiyle aynıdır', async () => {
    const veri = Buffer.from(buyuk, 'utf8');
    const burada = coz({ veri, ad: 'buyuk.csv', yukleme: true });
    const once = agirIs.durum().isciIsi;
    const isci = await dbContext.run(baglanti, () => dosyaCoz({ veri, ad: 'buyuk.csv', yukleme: true }));
    assert.equal(agirIs.durum().isciIsi, once + 1, 'analiz işçiye gitmeli');
    assert.deepEqual(isci, burada);
    assert.ok(isci.bayraklar[0].length, 'pasif satır önerisi gelmeli');
    isci.tablolar.forEach((x, i) => assert.deepEqual([x.bayraklar, x.bayt], [burada.bayraklar[i], burada.baytlar[i]]));
  });

  await t.test('büyük dosya analiz edilirken satış yanıtlanır', async () => {
    const ilac = baglanti.prepare('SELECT ilac_id AS id FROM ilac_stok WHERE sube_id = ? AND stok > 0 LIMIT 1').get(kendi);
    let bitti = false;
    const analiz = yukle(admin, 'buyuk.csv', buyuk).then((r) => { bitti = true; return r; });
    while (!agirIs.durum().calisan && !bitti) await bekle(2);
    const satis = await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: ilac.id, adet: 1 }] });
    assert.equal(satis.status, 201, JSON.stringify(satis.data));
    assert.equal(bitti, false, 'satış analiz bitmeden yanıtlanmalı');
    const r = await analiz;
    assert.equal(r.status, 200);
    assert.equal(r.data.tablolar[0].satir_sayisi, 100000);
  });
});
