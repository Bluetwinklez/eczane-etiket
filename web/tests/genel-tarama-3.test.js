// Genel tarama 3: parça telefonla müşteri araması, Türkçe ada göre sıralama, "bu yıl en çok satan", etiketler.
const { test, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { okumaAnla } = require('../server/asistan/okumaAnla');
const gunSonu = require('../server/gunSonuOzeti');

let s, admin;
const tamam = (r, kod = 200) => (assert.equal(r.status, kod, JSON.stringify(r.data)), r.data);
before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
});
after(() => s.kapat());

test('ad ile numaranın parçası, numara nasıl yazılmış olursa olsun bulur', async () => {
  db.exec('DELETE FROM musteriler');
  const ekle = async (ad_soyad, telefon) => tamam(await admin.post('/api/musteriler', { ad_soyad, telefon }), 201).id;
  const ahmet = await ekle('Ahmet Parça', '05551112233');
  const irem = await ekle('İrem Parça', '+90 (533) 222 33 44');
  const zeynep = await ekle('Zeynep Parça', '0544 555 66 77');
  const depo = await ekle('Depo 100 Müşterisi', '0212 000 00 00');
  const bul = async (q) => tamam(await admin.get(`/api/musteriler?q=${encodeURIComponent(q)}`)).map((m) => m.id);
  for (const [q, id] of [['ahmet 0555 111', ahmet], ['irem 0533', irem], ['irem +90533', irem], ['zeynep 0544555', zeynep], ['555-111 ahmet', ahmet]]) {
    assert.deepEqual(await bul(q), [id], q);
  }
  assert.deepEqual(await bul('depo 100'), [depo]);
  assert.deepEqual(await bul('ahmet 0533'), []);
});

test('müşteri listeleri ada göre Türk alfabesiyle sıralanır', async () => {
  db.exec('DELETE FROM musteriler');
  for (const ad_soyad of ['Zeynep', 'Şule', 'Ömer', 'İrem', 'Ilgın', 'Çiğdem', 'Ayşe', 'ahmet', 'Sevgi', 'Cem']) {
    tamam(await admin.post('/api/musteriler', { ad_soyad }), 201);
  }
  const beklenen = ['ahmet', 'Ayşe', 'Cem', 'Çiğdem', 'Ilgın', 'İrem', 'Ömer', 'Sevgi', 'Şule', 'Zeynep'];
  const adlar = async (ek) => {
    const r = tamam(await admin.get(`/api/musteriler?${ek}`));
    return (r.satirlar ?? r).map((m) => m.ad_soyad);
  };
  assert.deepEqual(await adlar(''), beklenen);
  assert.deepEqual(await adlar('sirala=ad_ters'), [...beklenen].reverse());
  assert.deepEqual(await adlar('sirala=puan'), beklenen);
  assert.deepEqual(await adlar('secici=1&limit=20'), beklenen);
  const ilk = tamam(await admin.get('/api/musteriler?sayfali=1&limit=4&surum='));
  const sonraki = await adlar(`sayfali=1&limit=6&offset=4&surum=${ilk.surum}`);
  assert.deepEqual([...ilk.satirlar.map((m) => m.ad_soyad), ...sonraki], beklenen);
  const grup = tamam(await admin.post('/api/musteri-gruplari', { ad: 'Sıra Grubu', tur: 'aile' }), 201).id;
  db.prepare('UPDATE musteriler SET grup_id = ?').run(grup);
  assert.deepEqual(tamam(await admin.get(`/api/musteri-gruplari/${grup}`)).uyeler.map((m) => m.ad_soyad), beklenen);
});

test('"bu yıl en çok satan ürün" sorusu ürün listesiyle yanıtlanır', async () => {
  const ilac = tamam(await admin.post('/api/ilaclar', { ad: 'Sıralama Deneme', satis_fiyati: 10 }), 201).id;
  tamam(await admin.post(`/api/ilaclar/${ilac}/stok`, { tip: 'giris', adet: 5 }));
  tamam(await admin.post('/api/satislar', { kalemler: [{ ilac_id: ilac, adet: 2 }], odeme_tipi: 'nakit' }), 201);
  for (const q of ['bu yıl en çok satan ürün', 'bu sene en çok ne sattık', 'bu yılın en çok satan ürünü', 'bu ay en çok satan ürün', 'bu hafta en çok satan ürün', 'bugün en çok satan ürün']) {
    for (const ek of [{ pencere: true }, { mobilYerel: true }]) {
      const r = tamam(await admin.post('/api/asistan', { ...ek, mesajlar: [{ rol: 'kullanici', metin: q }] }));
      assert.match(JSON.stringify([r.yanit, r.tablo]), /Sıralama Deneme/, q);
    }
  }
  const user = { id: 1, rol: 'admin', sube_id: 1 };
  mock.timers.enable({ apis: ['Date'], now: Date.parse('2027-02-15T09:00:00Z') });
  try {
    const o = okumaAnla(user, 'bu yıl en çok satan 3 ürün');
    assert.equal(o.ad, 'satis.en-cok');
    assert.deepEqual(o.girdi, { baslangic: '2027-01-01', bitis: '2027-02-15', adet: 3 });
    for (const q of ['bu yıl ciro', 'bu yıl en çok satan personel', 'bu yıl en az satan ürün']) assert.notEqual(okumaAnla(user, q)?.ad, 'satis.en-cok', q);
  } finally {
    mock.timers.reset();
  }
});

test('gün sonu metni nakdin kasa giriş-çıkışını içermediğini söyler', () => {
  const { yerelGun } = require('../server/zaman');
  const e = gunSonu.epostaIcerigi(gunSonu.ozetOlustur(1, yerelGun()));
  assert.match(e.metin, /Kasa: nakit \(giriş-çıkış hariç\)/);
  assert.match(e.html, /Nakit \(giriş-çıkış hariç\)/);
});
