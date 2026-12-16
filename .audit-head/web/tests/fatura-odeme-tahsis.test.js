const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

async function kur(t, rol = 'admin') {
  const sunucu = await sunucuBaslat();
  t.after(sunucu.kapat);
  const e = await girisliIstemci(sunucu.base, rol);
  const { data: { id } } = await e.post('/api/tedarikciler', { firma_adi: 'Deneme Tedarikçi' });
  const url = '/api/tedarikciler/' + id;
  const fatura = async (tutar, vade_tarihi = '2026-12-01') => {
    const cevap = await e.post(url + '/hareketler', { tip: 'fatura', tutar, vade_tarihi });
    assert.equal(cevap.status, 201);
    return cevap.data.hareket.id;
  };
  const odeme = (tutar, tahsisler, istek_anahtari) => e.post(url + '/hareketler', {
    tip: 'odeme', tutar, tahsisler, istek_anahtari, odeme_sekli: 'nakit'
  });
  const cari = async () => (await e.get(url + '/cari')).data;
  return { e, fatura, odeme, cari, id, url, sunucu };
}

const tahsis = (fatura_hareket_id, tutar) => ({ fatura_hareket_id, tutar });
const geriAl = (e, id) => e.del('/api/tedarikciler/hareketler/' + id);
const kalanlar = (c) => c.acik_faturalar.map((f) => [f.id, f.kalan]);

test('tek ödeme iki belgeyi kapatır ve dağıtılmayan tutar avans kalır', async (t) => {
  const { fatura, odeme, cari } = await kur(t);
  const erken = await fatura(50, '2026-11-01');
  const a = await fatura(100);
  const b = await fatura(150);
  assert.equal((await odeme(260, [tahsis(a, 100), tahsis(b, 150)], 'deneme-coklu')).status, 201);
  const c = await cari();
  assert.deepEqual(kalanlar(c), [[erken, 50]]);
  assert.deepEqual(c.tahsis_bakiyeleri, [{ para_birimi: 'TRY', acik_borc: 50, avans: 10, alacak: 0 }]);
  assert.equal(c.bakiye, 40);
  assert.equal(c.hareketler[0].tahsisler.length, 2);
});

test('iki kısmi ödeme faturayı kapatır ve geri alma faturayı yeniden açar', async (t) => {
  const { e, fatura, odeme, cari, sunucu } = await kur(t);
  const a = await fatura(100);
  const ilk = await odeme(40, [tahsis(a, 40)], 'deneme-kismi-1');
  assert.deepEqual(kalanlar(await cari()), [[a, 60]]);
  const ikinci = await odeme(60, [tahsis(a, 60)], 'deneme-kismi-2');
  assert.deepEqual(kalanlar(await cari()), []);
  const eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  assert.equal((await geriAl(eczaci, ikinci.data.hareket.id)).status, 403);
  const yanitlar = await Promise.all([geriAl(e, ikinci.data.hareket.id), geriAl(e, ikinci.data.hareket.id)]);
  assert.deepEqual(yanitlar.map((r) => r.status), [204, 204]);
  const c = await cari();
  assert.deepEqual(kalanlar(c), [[a, 60]]);
  assert.equal(c.bakiye, 60);
  assert.equal(c.hareketler.filter((h) => h.ters_odeme_id === ikinci.data.hareket.id).length, 1);
  assert.equal(c.hareketler.find((h) => h.id === ikinci.data.hareket.id).geri_alindi, true);
  assert.equal(c.hareketler.find((h) => h.id === ilk.data.hareket.id).geri_alindi, false);
});

test('aynı anahtarla yinelenen ödeme tek hareket yaratır ve değişen içerik reddedilir', async (t) => {
  const { fatura, odeme, cari } = await kur(t);
  const a = await fatura(100);
  const gonder = () => odeme(100, [tahsis(a, 100)], 'deneme-tekrar');
  const [ilk, tekrar] = await Promise.all([gonder(), gonder()]);
  assert.deepEqual([ilk.status, tekrar.status].sort(), [200, 201]);
  assert.equal(ilk.data.hareket.id, tekrar.data.hareket.id);
  assert.equal((await odeme(10, [tahsis(a, 10)], 'deneme-tekrar')).status, 409);
  assert.equal((await cari()).hareketler.filter((h) => h.tip === 'odeme').length, 1);
});

test('eski hareketler vade ve kimlik sırasıyla açık tahsislerden kalan tutarı kapatır', async (t) => {
  const { id, fatura, odeme, cari } = await kur(t);
  const gec = await fatura(50, '2026-12-10');
  const a = await fatura(50);
  const b = await fatura(50);
  const ekle = db.prepare("INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, odeme_sekli) VALUES (?, 1, 'odeme', ?, ?)");
  ekle.run(id, 40, 'havale');
  ekle.run(id, 10, 'iade');
  const [c] = (await cari()).tahsis_bakiyeleri;
  assert.equal(c.avans, 0);
  assert.deepEqual(kalanlar(await cari()), [[b, 50], [gec, 50]]);
  assert.equal((await odeme(30, [tahsis(gec, 30)], 'deneme-eski')).status, 201);
  assert.deepEqual(kalanlar(await cari()), [[b, 50], [gec, 20]]);
  ekle.run(id, 120, 'iade');
  assert.deepEqual((await cari()).tahsis_bakiyeleri, [{ para_birimi: 'TRY', acik_borc: 0, avans: 40, alacak: 10 }]);
  assert.ok(a < b);
});

test('eşzamanlı tahsisler kalan borcu aşamaz ve başka şubedeki belgelere yazamaz', async (t) => {
  const { e, id, fatura, odeme, cari } = await kur(t);
  const a = await fatura(100);
  const sube = db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Şube')").run().lastInsertRowid;
  const dis = Number(db.prepare("INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar) VALUES (?, ?, 'fatura', 50)")
    .run(id, sube).lastInsertRowid);
  assert.equal((await odeme(60, [tahsis(a, 50), tahsis(dis, 10)], 'deneme-sube')).status, 409);
  const yanitlar = await Promise.all(['deneme-yaris-1', 'deneme-yaris-2'].map((k) => odeme(80, [tahsis(a, 80)], k)));
  assert.deepEqual(yanitlar.map((r) => r.status).sort(), [201, 409]);
  assert.deepEqual(kalanlar(await cari()), [[a, 20]]);
  assert.equal((await cari()).hareketler.filter((h) => h.tip === 'odeme').length, 1);
  assert.equal((await geriAl(e, a)).status, 409);
});

test('vade hesabı UTC gece yarısından önce yerel takvim gününe geçer', (t) => {
  const { vadeListesi } = require('../server/odemeTahsis');
  t.mock.timers.enable({ apis: ['Date'], now: Date.parse('2026-12-14T21:30:00Z') });
  const eskiFark = process.env.ECZANEM_SAAT_FARKI;
  process.env.ECZANEM_SAAT_FARKI = '3';
  t.after(() => {
    if (eskiFark === undefined) delete process.env.ECZANEM_SAAT_FARKI;
    else process.env.ECZANEM_SAAT_FARKI = eskiFark;
  });
  const faturalar = ['2026-12-14', '2026-12-15', '2026-12-16'].map((vade) => ({ vade, kalan: 10, para_birimi: 'TRY' }));
  const { bugun, liste } = vadeListesi(faturalar, 'bugun', 0);
  assert.equal(bugun, '2026-12-15');
  assert.deepEqual(liste.map((f) => f.vade), ['2026-12-15']);
});

test('vade uç noktası bugün, yarın, 7/15/30 gün ve gecikmiş vadeleri ayırır', async (t) => {
  const { e, id, fatura } = await kur(t);
  const tarihler = [-1, 0, 1, 7, 8, 15, 30, 31].map((n) => yerelGun(n));
  for (const tarih of tarihler) await fatura(10, tarih);
  for (const [aralik, beklenen] of Object.entries({
    gecikmis: [0], bugun: [1], yarin: [2], 7: [1, 2, 3], 15: [1, 2, 3, 4, 5], 30: [1, 2, 3, 4, 5, 6]
  })) {
    const { data } = await e.get('/api/tedarikciler/vadeler/liste?aralik=' + aralik);
    assert.equal(data.bugun, tarihler[1]);
    assert.deepEqual(data.liste.filter((f) => f.tedarikci_id === id).map((f) => f.vade), beklenen.map((i) => tarihler[i]));
  }
});

test('mevcut JSON yedek geri yüklendiğinde tahsisler ve avans korunur', async (t) => {
  const { yedekVerisi, geriYukle } = require('../server/yedek');
  const { fatura, odeme, cari } = await kur(t);
  const a = await fatura(100);
  const cevap = await odeme(120, [tahsis(a, 100)], 'deneme-yedek');
  assert.equal(cevap.status, 201);
  const yedek = JSON.parse(JSON.stringify(yedekVerisi()));
  geriYukle(yedek.tablolar, yedek.ayarlar);
  const c = await cari();
  assert.deepEqual(kalanlar(c), []);
  assert.equal(c.tahsis_bakiyeleri[0].avans, 20);
  assert.equal(c.hareketler.find((h) => h.id === cevap.data.hareket.id).tahsisler.length, 1);
});
