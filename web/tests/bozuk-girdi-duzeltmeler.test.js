const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const app = require('../server/app');

let sunucu;
let admin;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
});
beforeEach(() => app.locals.apiSinirlayici?.sifirla());
after(() => sunucu.kapat());

function gecersiz(yanit, mesaj) {
  assert.equal(yanit.status, 400, JSON.stringify(yanit.data));
  assert.match(yanit.data.error, mesaj);
}

test('ürün isteğinde açıkça gönderilen sıfır veya mantıksal değer adede dönüşmez', async () => {
  const istek = { musteri_adi: 'Deneme Müşteri', urun_adi: 'Deneme Ürün' };
  for (const adet of [0, true, [2], '', null]) {
    gecersiz(await admin.post('/api/istekler', { ...istek, adet }), /adet/i);
  }
  const olusan = await admin.post('/api/istekler', istek);
  assert.equal(olusan.status, 201);
  assert.equal(olusan.data.adet, 1);
});

test('stok sayımında yanlış türdeki veya boşluklardan oluşan adet kaydedilmez', async () => {
  const sayim = await admin.post('/api/sayimlar', {});
  assert.equal(sayim.status, 201);
  const yol = `/api/sayimlar/${sayim.data.id}/kalemler`;
  for (const sayilan of [true, [2], '   ']) {
    gecersiz(await admin.put(yol, { ilac_id: 1, sayilan }), /adet/i);
  }
  for (const ilac_id of [true, [1]]) {
    gecersiz(await admin.put(yol, { ilac_id, sayilan: 1 }), /ürün/i);
  }
  const sifir = await admin.put(yol, { ilac_id: 1, sayilan: 0 });
  assert.equal(sifir.status, 200);
  assert.equal(sifir.data.sayilan, 0);
  assert.equal((await admin.put(yol, { ilac_id: 1, sayilan: '' })).data.sayilan, null);
});

test('tedarikçi vadesi boş veya mantıksal değerle değiştirilmez', async () => {
  const tedarikci = { firma_adi: 'Deneme Deposu' };
  const yeni = await admin.post('/api/tedarikciler', tedarikci);
  assert.equal(yeni.status, 201);
  assert.equal(yeni.data.vade_gun, 30);
  const yol = `/api/tedarikciler/${yeni.data.id}`;
  for (const vade_gun of [true, [2], '', null]) {
    const girdi = { ...tedarikci, vade_gun };
    gecersiz(await admin.post('/api/tedarikciler', girdi), /vade/i);
    gecersiz(await admin.put(yol, girdi), /vade/i);
  }
  assert.equal((await admin.get(yol)).data.vade_gun, 30);
  assert.equal((await admin.put(yol, { ...tedarikci, vade_gun: 0 })).data.vade_gun, 0);

  // Dizi govde ve metin olmayan tedarikci alanlari 400 doner (500 olmaz)
  assert.equal((await admin.post('/api/tedarikciler', ['bozuk'])).status, 400);
  assert.equal((await admin.put(yol, ['bozuk'])).status, 400);
  assert.equal((await admin.post(`${yol}/hareketler`, ['bozuk'])).status, 400);
  for (const bozuk of [{ yetkili: { a: 1 } }, { telefon: ['555'] }, { email: {} }, { vergi_no: { a: 1 } }]) {
    assert.equal((await admin.post('/api/tedarikciler', { ...tedarikci, ...bozuk })).status, 400, JSON.stringify(bozuk));
    assert.equal((await admin.put(yol, { ...tedarikci, ...bozuk })).status, 400, JSON.stringify(bozuk));
  }
});

test('sadakat ayarlarında yanlış türler oran, puan veya etkinlik durumuna dönüşmez', async () => {
  const yol = '/api/musteriler/sadakat/ayarlar';
  const ayar = { kazanim_orani: 0, puan_degeri: 0.5, aktif: false };
  const kayit = await admin.put(yol, ayar);
  assert.equal(kayit.status, 200);
  for (const [alan, deger, mesaj] of [
    ['kazanim_orani', null, /oran/i], ['kazanim_orani', '', /oran/i],
    ['puan_degeri', true, /puan/i], ['puan_degeri', [2], /puan/i],
    ['aktif', 'hayır', /durum/i], ['aktif', 0, /durum/i]
  ]) {
    gecersiz(await admin.put(yol, { ...ayar, [alan]: deger }), mesaj);
  }
  assert.deepEqual((await admin.get(yol)).data, kayit.data);
});

test('vardiya notu yalnızca açık tamamlandı veya tamamlanmadı seçimiyle değişir', async () => {
  const not = await admin.post('/api/vardiyalar/notlar', { metin: 'Rafı kontrol et' });
  assert.equal(not.status, 201);
  const yol = `/api/vardiyalar/notlar/${not.data.id}`;
  for (const tamamlandi of ['hayır', {}, 1, null, undefined]) {
    gecersiz(await admin.put(yol, { tamamlandi }), /durum/i);
  }
  assert.equal((await admin.put(yol, { tamamlandi: true })).data.tamamlandi, 1);
  assert.equal((await admin.put(yol, { tamamlandi: false })).data.tamamlandi, 0);
});

test('dolap sıcaklığında mantıksal değer veya dizi ölçüm olarak kaydedilmez', async () => {
  const yol = '/api/kalite/sicaklik';
  for (const sicaklik of [true, [4], '   ']) {
    gecersiz(await admin.post(yol, { sicaklik }), /sıcaklık/i);
  }
  const olcum = await admin.post(yol, { sicaklik: '4.5' });
  assert.equal(olcum.status, 201);
  assert.equal(olcum.data.sicaklik, 4.5);
});

test('reçete okuma metin olmayan girdileri çözümlemez', async () => {
  for (const metin of [{ a: 1 }, ['PAROL 500 MG'], 8699525095328, true]) {
    gecersiz(await admin.post('/api/recete-oku', { metin }), /metni/i);
  }
  const okunan = await admin.post('/api/recete-oku', { metin: 'PAROL 500 MG 20 TABLET 3x1' });
  assert.equal(okunan.status, 200);
  assert.equal(okunan.data.kalemler.length, 1);
});

test('duyuruda yanlış türler başlığı, bitişi veya yayın kapsamını değiştirmez', async () => {
  const yol = '/api/sistem/duyurular';
  const duyuru = { baslik: 'Deneme Duyurusu', metin: 'Mesaj', bitis: '', tum_subeler: false, onemli: false };
  for (const [alan, deger, mesaj] of [
    ['baslik', { a: 1 }, /başlık/i], ['metin', ['Mesaj'], /metni/i],
    ['bitis', 0, /bitiş/i], ['tum_subeler', 'hayır', /şube/i], ['onemli', {}, /önem/i]
  ]) {
    gecersiz(await admin.post(yol, { ...duyuru, [alan]: deger }), mesaj);
  }
  const kayit = await admin.post(yol, duyuru);
  assert.equal(kayit.status, 201);
  assert.equal(kayit.data.sube_id, 1);
  assert.equal(kayit.data.bitis, null);
});

test('sipariş uçları dizi gövdeleri ve metin olmayan parti numarasını 400 ile reddeder', async () => {
  assert.equal((await admin.post('/api/siparisler', ['bozuk'])).status, 400);
  assert.equal((await admin.post('/api/siparisler/oneri', ['bozuk'])).status, 400);
  assert.equal((await admin.post('/api/siparisler/depolar/1/fiyat-stok', ['bozuk'])).status, 400);

  const sip = await admin.post('/api/siparisler', {
    tedarikci_id: 1,
    kalemler: [{ ilac_id: 1, istenen_adet: 2, tahmini_birim_fiyat: 10 }]
  });
  assert.equal(sip.status, 201);
  const sipId = sip.data.id;
  const kalemId = sip.data.kalemler[0].id;

  assert.equal((await admin.post(`/api/siparisler/${sipId}/kapat`, ['bozuk'])).status, 400);
  assert.equal((await admin.put(`/api/siparisler/${sipId}/durum`, ['bozuk'])).status, 400);
  assert.equal(
    (await admin.put(`/api/siparisler/${sipId}/durum`, {
      durum: 'teslim_alindi',
      partiler: { [kalemId]: { parti_no: { a: 1 }, skt: '2029-05-01' } }
    })).status,
    400
  );
});

test('veresiye tahsilat ve plan uçları dizi gövde ile metin olmayan açıklamayı 400 ile reddeder', async () => {
  const musteri = (await admin.post('/api/musteriler', { ad_soyad: 'Veresiye Test', telefon: '05551112233' })).data;
  const satis = await admin.post('/api/satislar', {
    musteri_id: musteri.id,
    odeme_tipi: 'veresiye',
    kalemler: [{ ilac_id: 1, adet: 1 }]
  });
  assert.equal(satis.status, 201);
  assert.equal((await admin.post(`/api/veresiye/${musteri.id}/tahsilat`, ['bozuk'])).status, 400);
  assert.equal((await admin.post(`/api/veresiye/${musteri.id}/plan`, ['bozuk'])).status, 400);
  gecersiz(await admin.post(`/api/veresiye/${musteri.id}/tahsilat`, { tutar: 1, aciklama: { a: 1 } }), /açıklama/i);
  gecersiz(await admin.post(`/api/veresiye/${musteri.id}/tahsilat`, { tutar: 1, aciklama: 'a'.repeat(501) }), /açıklama/i);
});

test('emanet uçları dizi gövdeleri ve geçersiz ilaç kimliğini 400 ile reddeder', async () => {
  assert.equal((await admin.post('/api/emanetler', ['bozuk'])).status, 400);
  assert.equal(
    (await admin.post('/api/emanetler', { yon: 'alinan', karsi_eczane: 'Komşu Eczane', ilac_id: { a: 1 }, adet: 1 })).status,
    400
  );
  const em = await admin.post('/api/emanetler', { yon: 'alinan', karsi_eczane: 'Komşu Eczane', ilac_id: 1, adet: 1 });
  assert.equal(em.status, 201);
  assert.equal((await admin.put(`/api/emanetler/${em.data.id}/kabul`, ['bozuk'])).status, 400);
  assert.equal((await admin.post(`/api/emanetler/${em.data.id}/kismi-kapat`, ['bozuk'])).status, 400);
  assert.equal((await admin.post(`/api/emanetler/${em.data.id}/kapat`, ['bozuk'])).status, 400);
});

test('gider uçları dizi gövdeyi ve mantıksal/dizi tutarı 400 ile reddeder; tekrarlı sorguda 500 vermez', async () => {
  assert.equal((await admin.post('/api/giderler', ['bozuk'])).status, 400);
  for (const tutar of [true, [50], '', null]) {
    gecersiz(await admin.post('/api/giderler', { kategori: 'kira', tutar }), /tutar/i);
  }
  const olusan = await admin.post('/api/giderler', { kategori: 'kira', tutar: 100, aciklama: 'Deneme' });
  assert.equal(olusan.status, 201);
  assert.equal((await admin.put(`/api/giderler/${olusan.data.id}`, ['bozuk'])).status, 400);
  for (const tutar of [true, [50]]) {
    gecersiz(await admin.put(`/api/giderler/${olusan.data.id}`, { kategori: 'kira', tutar }), /tutar/i);
  }
  assert.equal((await admin.get('/api/giderler?kategori=kira&kategori=maas')).status, 200);
});

test('görev uçları dizi gövdeyi ve boşluktan oluşan başlığı 400 ile reddeder', async () => {
  assert.equal((await admin.post('/api/gorevler', ['bozuk'])).status, 400);
  const g = await admin.post('/api/gorevler', { baslik: 'Soğuk dolap kontrolü' });
  assert.equal(g.status, 201);
  assert.equal((await admin.put(`/api/gorevler/${g.data.id}`, ['bozuk'])).status, 400);
  gecersiz(await admin.put(`/api/gorevler/${g.data.id}`, { baslik: '   ' }), /başlık/i);
});

test('sayım uçları dizi gövdeyi ve metin olmayan kategoriyi 400 ile reddeder', async () => {
  const aciklar = (await admin.get('/api/sayimlar')).data.filter((s) => s.durum === 'acik');
  for (const s of aciklar) await admin.post(`/api/sayimlar/${s.id}/iptal`, {});

  assert.equal((await admin.post('/api/sayimlar', ['bozuk'])).status, 400);
  assert.equal((await admin.post('/api/sayimlar', { kategori: { a: 1 } })).status, 400);
  const yeni = await admin.post('/api/sayimlar', { tur: 'adet' });
  assert.equal(yeni.status, 201);
  assert.equal((await admin.put(`/api/sayimlar/${yeni.data.id}/kalemler`, ['bozuk'])).status, 400);
  assert.equal((await admin.put(`/api/sayimlar/${yeni.data.id}/karekod`, ['bozuk'])).status, 400);
  assert.equal((await admin.post(`/api/sayimlar/${yeni.data.id}/its-karsilastir`, ['bozuk'])).status, 400);
  await admin.post(`/api/sayimlar/${yeni.data.id}/iptal`, {});
});

test('istek uçları dizi gövdeyi, geçersiz kimlikleri ve metin olmayan alanları 400 ile reddeder', async () => {
  assert.equal((await admin.post('/api/istekler', ['bozuk'])).status, 400);
  for (const bozuk of [
    { musteri_adi: 'Ali', urun_adi: 'Parol', ilac_id: { a: 1 } },
    { musteri_adi: 'Ali', urun_adi: 'Parol', musteri_id: { a: 1 } },
    { musteri_adi: 'Ali', urun_adi: { a: 1 } },
    { musteri_adi: { a: 1 }, urun_adi: 'Parol' },
    { musteri_adi: 'Ali', urun_adi: 'Parol', notlar: { a: 1 } },
    { musteri_adi: 'Ali', urun_adi: 'Parol', telefon: ['555'] }
  ]) {
    assert.equal((await admin.post('/api/istekler', bozuk)).status, 400, JSON.stringify(bozuk));
  }
  const musteri = (await admin.post('/api/musteriler', { ad_soyad: 'İstek Test', telefon: '05559998877' })).data;
  const ist = await admin.post('/api/istekler', { musteri_id: musteri.id, urun_adi: 'Parol' });
  assert.equal(ist.status, 201);
  assert.equal((await admin.put(`/api/istekler/${ist.data.id}/durum`, ['bozuk'])).status, 400);
  assert.equal((await admin.post(`/api/istekler/${ist.data.id}/haber-ver`, ['bozuk'])).status, 400);
});

test('kampanya ve nöbet uçları dizi gövdeyi ve mantıksal/dizi indirimi 400 ile reddeder', async () => {
  assert.equal((await admin.post('/api/kampanyalar', ['bozuk'])).status, 400);
  for (const indirim_yuzdesi of [true, [10], '', null]) {
    gecersiz(
      await admin.post('/api/kampanyalar', { ad: 'Deneme', tip: 'yuzde', hedef_tip: 'tumu', indirim_yuzdesi }),
      /[İi]ndirim/
    );
  }
  assert.equal(
    (await admin.post('/api/kampanyalar', { ad: 'Deneme', tip: 'yuzde', hedef_tip: 'kategori', hedef_deger: { a: 1 }, indirim_yuzdesi: 10 })).status,
    400
  );
  assert.equal((await admin.post('/api/nobetler', ['bozuk'])).status, 400);
});

test('vardiya uçları dizi gövdeyi, geçersiz personel kimliğini ve olmayan takvim tarihini 400 ile reddeder', async () => {
  assert.equal((await admin.put('/api/vardiyalar', ['bozuk'])).status, 400);
  assert.equal((await admin.put('/api/vardiyalar', { kullanici_id: { a: 1 }, tarih: '2026-12-10', tip: 'izin' })).status, 400);
  assert.equal((await admin.put('/api/vardiyalar', { kullanici_id: 1, tarih: '2026-02-31', tip: 'izin' })).status, 400);
  assert.equal((await admin.post('/api/vardiyalar/kopyala', ['bozuk'])).status, 400);
  assert.equal((await admin.post('/api/vardiyalar/kopyala', { kaynak_hafta: '2026-02-31', hedef_hafta: '2026-12-14' })).status, 400);
  assert.equal((await admin.post('/api/vardiyalar/notlar', ['bozuk'])).status, 400);
  assert.equal((await admin.put('/api/vardiyalar/notlar/1', ['bozuk'])).status, 400);
});

test('çek/senet uçları dizi gövdeyi, olmayan takvim tarihini ve metin dışı alanları 400 ile reddeder', async () => {
  assert.equal((await admin.post('/api/cek-senet', ['bozuk'])).status, 400);
  const taban = { tur: 'cek', yon: 'alinan', taraf: 'Deneme Taraf', tutar: 100, vade_tarihi: '2026-12-20' };
  assert.equal((await admin.post('/api/cek-senet', { ...taban, taraf: [1] })).status, 400);
  assert.equal((await admin.post('/api/cek-senet', { ...taban, vade_tarihi: '2026-02-31' })).status, 400);
  assert.equal((await admin.post('/api/cek-senet', { ...taban, duzenleme_tarihi: '2026-02-31' })).status, 400);
  assert.equal((await admin.post('/api/cek-senet', { ...taban, tedarikci_id: true })).status, 400);
  assert.equal((await admin.post('/api/cek-senet', { ...taban, aciklama: { a: 1 } })).status, 400);
  const cs = await admin.post('/api/cek-senet', taban);
  assert.equal(cs.status, 201);
  assert.equal((await admin.put(`/api/cek-senet/${cs.data.id}/durum`, ['bozuk'])).status, 400);
  assert.equal((await admin.put(`/api/cek-senet/${cs.data.id}/durum`, { durum: 'tahsil_edildi', aciklama: [1] })).status, 400);
});

test('kasa kapanış ve hareket uçları dizi gövdeyi, metin dışı notu ve geçersiz tarih sorgusunu 400 ile reddeder', async () => {
  assert.equal((await admin.post('/api/kasa-kapanislari/hareketler', ['bozuk'])).status, 400);
  assert.equal((await admin.post('/api/kasa-kapanislari', ['bozuk'])).status, 400);
  for (const not_metni of [{ a: 1 }, 123, true]) {
    gecersiz(await admin.post('/api/kasa-kapanislari', { tarih: '2026-12-01', nakit_sayilan: 100, not_metni }), /Not/i);
  }
  assert.equal((await admin.get('/api/kasa-kapanislari/hareketler?tarih=2026-02-31')).status, 400);
  assert.equal((await admin.get('/api/kasa-kapanislari/hareketler?tarih=2026-12-01&tarih=2026-12-02')).status, 400);
  assert.equal((await admin.get('/api/kasa-kapanislari/ozet?tarih=2026-02-31')).status, 400);
  assert.equal((await admin.get('/api/kasa-kapanislari/ozet?tarih=2026-12-01&tarih=2026-12-02')).status, 400);
});

test('hedef ve hatırlatma uçları dizi gövdeyi ve mantıksal/metin dışı alanları 400 ile reddeder', async () => {
  assert.equal((await admin.put('/api/hedefler', ['bozuk'])).status, 400);
  assert.equal((await admin.put('/api/hedefler', { ay: ['2026-12'], hedef_tutar: 1000 })).status, 400);
  for (const hedef_tutar of [true, [500], '   ']) {
    assert.equal((await admin.put('/api/hedefler', { ay: '2026-12', hedef_tutar })).status, 400);
  }
  assert.equal((await admin.post('/api/hatirlatmalar/ilac-bitis/gonder', ['bozuk'])).status, 400);
  assert.equal((await admin.post('/api/hatirlatmalar/ilac-bitis/gonder', { musteri_id: true, ilac_id: 1, kanal: 'sms' })).status, 400);
  assert.equal((await admin.post('/api/hatirlatmalar/ilac-bitis/gonder', { musteri_id: 1, ilac_id: [1], kanal: 'sms' })).status, 400);
  assert.equal((await admin.post('/api/hatirlatmalar/ilac-bitis/gonder', { musteri_id: 1, ilac_id: 1, kanal: 'sms', mesaj: { a: 1 } })).status, 400);
});

test('müşteri grubu uçları dizi gövdeyi ve mantıksal/dizi limit ile tutarı 400 ile reddeder', async () => {
  assert.equal((await admin.post('/api/musteri-gruplari', ['bozuk'])).status, 400);
  for (const limit of [true, false, [500], '   ']) {
    assert.equal((await admin.post('/api/musteri-gruplari', { ad: `Grup-${String(limit)}`, tur: 'aile', limit })).status, 400);
  }
  const g = await admin.post('/api/musteri-gruplari', { ad: 'Grup Test', tur: 'aile', limit: 1000 });
  assert.equal(g.status, 201);
  assert.equal((await admin.post(`/api/musteri-gruplari/${g.data.id}/tahsilat`, ['bozuk'])).status, 400);
  assert.equal((await admin.post(`/api/musteri-gruplari/${g.data.id}/tahsilat`, { tutar: true })).status, 400);
  assert.equal((await admin.post(`/api/musteri-gruplari/${g.data.id}/tahsilat`, { tutar: [50] })).status, 400);
});
