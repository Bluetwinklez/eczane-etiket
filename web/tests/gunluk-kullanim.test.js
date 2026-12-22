// Günlük kullanım düzeltmeleri: çift gönderim, işlem kaydı, tarih/yüzde biçimi, geçmiş satış fişi.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

let server;
let eczaci;
before(async () => {
  server = await sunucuBaslat();
  eczaci = await girisliIstemci(server.base, 'eczaci');
});
after(() => server.kapat());

const gonder = (yol, govde, anahtar) => eczaci.post(yol, govde, { 'Idempotency-Key': anahtar });
const say = (tablo) => db.prepare(`SELECT COUNT(*) AS n FROM ${tablo}`).get().n;
const bugun = () => new Date().toLocaleDateString('sv-SE');

for (const [yol, tablo, govde] of [
  ['/api/kasa-kapanislari/hareketler', 'kasa_hareketleri', { tip: 'giris', tutar: 500, aciklama: 'Bozuk para' }],
  ['/api/giderler', 'giderler', { tarih: bugun(), kategori: 'diger', tutar: 750, aciklama: 'Deneme gideri' }],
  ['/api/cek-senet', 'cek_senetler', { tur: 'cek', yon: 'alinan', taraf: 'Deneme', tutar: 1000, vade_tarihi: bugun() }],
  ['/api/gorevler', 'gorevler', { baslik: 'Deneme görevi' }],
  ['/api/vardiyalar/notlar', 'vardiya_notlari', { metin: 'Deneme notu' }],
  ['/api/musteriler', 'musteriler', { ad_soyad: 'Deneme Kişi' }],
  ['/api/tedarikciler', 'tedarikciler', { firma_adi: 'Deneme Firma' }],
  ['/api/istekler', 'istekler', { urun_adi: 'Deneme ürünü', musteri_adi: 'Deneme' }],
  ['/api/kalite/sicaklik', 'sicaklik_kayitlari', { sicaklik: 4 }]
]) {
  test(`aynı işlem kimliğiyle tekrar eden ${yol} ikinci kayıt açmaz`, async () => {
    const once = say(tablo);
    const anahtar = `deneme-${tablo}`;
    const ilk = await gonder(yol, govde, anahtar);
    assert.equal(ilk.status, 201, JSON.stringify(ilk.data));
    const tekrar = await gonder(yol, govde, anahtar);
    assert.equal(tekrar.status, 201);
    assert.equal(tekrar.headers.get('idempotency-replayed'), 'true');
    assert.equal(say(tablo), once + 1);
    // Başka içerik aynı kimlikle yazılamaz; yeni kimlik bilinçli ikinci kayıttır
    assert.equal((await gonder(yol, { ...govde, ek: 1 }, anahtar)).status, 409);
  });
}

test('sonradan bilerek girilen aynı gider (yeni işlem kimliği) ikinci kayıt olarak saklanır', async () => {
  const once = say('giderler');
  const govde = { tarih: bugun(), kategori: 'diger', tutar: 120, aciklama: 'Aynı gider' };
  assert.equal((await gonder('/api/giderler', govde, 'ilk-kimlik')).status, 201);
  assert.equal((await gonder('/api/giderler', govde, 'sonraki-kimlik')).status, 201);
  assert.equal(say('giderler'), once + 2);
});

test('özel sigorta tahsilatı aynı işlem kimliğiyle bir kez yazılır', async () => {
  const kurum = await eczaci.post('/api/ozel-sigorta/kurumlar', { ad: 'Deneme Sigorta' });
  assert.equal(kurum.status, 201, JSON.stringify(kurum.data));
  const yol = `/api/ozel-sigorta/kurumlar/${kurum.data.id}/tahsilat`;
  const once = say('sigorta_tahsilatlari');
  for (let i = 0; i < 2; i++) assert.equal((await gonder(yol, { tutar: 50 }, 'tahsilat-kimligi')).status, 201);
  assert.equal(say('sigorta_tahsilatlari'), once + 1);
});

test('"ekran açık" sinyali işlem kaydına girmez, başka yazmalar girer', async () => {
  const once = say('islem_kayitlari');
  await eczaci.post('/api/sistem/guncelleme/etkinlik', { istemci: 'a'.repeat(32), acik: true });
  await new Promise((r) => { setTimeout(r, 50); });
  assert.equal(say('islem_kayitlari'), once);
  await eczaci.post('/api/gorevler', { baslik: 'Kayda giren' });
  await new Promise((r) => { setTimeout(r, 50); });
  assert.equal(say('islem_kayitlari'), once + 1);
});

test('geçmiş satış ayrıntısı bölünmüş ödeme dökümünü de verir', async () => {
  const ilac = db.prepare("INSERT INTO ilaclar (ad, satis_fiyati) VALUES ('Fiş ürünü', 40)").run().lastInsertRowid;
  const sube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'eczaci'").get().sube_id;
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, 5)').run(ilac, sube);
  const s = await eczaci.post('/api/satislar', { kalemler: [{ ilac_id: Number(ilac), adet: 1 }], odeme_tipi: 'karma',
    odemeler: [{ odeme_tipi: 'nakit', tutar: 10 }, { odeme_tipi: 'kredi_karti', tutar: 30 }] });
  assert.equal(s.status, 201, JSON.stringify(s.data));
  const g = await eczaci.get('/api/satislar/' + s.data.id);
  assert.deepEqual(g.data.odemeler.map((o) => o.tutar).sort(), [10, 30]);
});

function arayuz(dil) {
  const kod = (ad) => fs.readFileSync(path.join(__dirname, '..', 'public', 'js', ad), 'utf8');
  return vm.runInNewContext(kod('web-dil.js') + kod('ui.js') + '\nUI', {
    document: { documentElement: {} }, window: {}, location: {}, localStorage: { getItem: () => dil }
  });
}

test('yüzde ve tarih Türkçe biçimde yazılır', () => {
  const tr = arayuz('tr');
  assert.equal(tr.yuzde(-1087.83), '%-1.087,83');
  assert.equal(tr.yuzde(34.55), '%34,55');
  assert.equal(tr.tarih('2026-12-21'), '21.12.2026');
  assert.equal(arayuz('en').yuzde(34.55), '34.55%');
});

test('gönderim sürerken ikinci gönderim yok sayılır, bitince yeniden kabul edilir', async () => {
  const UI = arayuz('tr');
  let cagri = 0;
  let bitir;
  const isleyici = UI.kilitli(() => { cagri++; return new Promise((r) => { bitir = r; }); });
  const form = { dataset: {} };
  let engellenen = 0;
  const olay = { type: 'submit', target: form, preventDefault: () => { engellenen++; } };
  const ilk = isleyici(olay);
  isleyici(olay); // yok sayılan çağrı beklenmez: kilit yoksa hiç çözülmez, test takılmasın
  assert.equal(cagri, 1);
  assert.equal(engellenen, 2, 'yok sayılan gönderim de sayfayı yenilemez');
  bitir();
  await ilk;
  isleyici(olay);
  assert.equal(cagri, 2);
});
