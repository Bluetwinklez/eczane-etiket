const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

let sunucu;
let admin;
let kasiyer;

before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());

test('gider duzenlenirken tarih gonderilmezse eski tarih korunur', async () => {
  const gider = (await admin.post('/api/giderler', { kategori: 'kira', tutar: 100, tarih: '2026-11-15' })).data;
  // Eskiden bos tarih kaydediliyor, gider tarih suzgecli listelerden dusuyordu
  const bos = await admin.put(`/api/giderler/${gider.id}`, { kategori: 'kira', tutar: 150, tarih: '' });
  assert.equal(bos.status, 200);
  assert.equal(bos.data.tarih, '2026-11-15');
  assert.equal(bos.data.tutar, 150);
  const yok = await admin.put(`/api/giderler/${gider.id}`, { kategori: 'fatura', tutar: 160 });
  assert.equal(yok.status, 200, 'tarihsiz duzenleme eskiden 400 donuyordu');
  assert.equal(yok.data.tarih, '2026-11-15');
  const yeni = await admin.put(`/api/giderler/${gider.id}`, { kategori: 'fatura', tutar: 160, tarih: '2026-11-20' });
  assert.equal(yeni.data.tarih, '2026-11-20');
  assert.equal((await admin.put(`/api/giderler/${gider.id}`, { kategori: 'fatura', tutar: 160, tarih: '2026-02-31' })).status, 400);
  const suzgec = (await admin.get('/api/giderler?baslangic=2026-11-01&bitis=2026-11-30')).data;
  assert.ok(suzgec.some((g) => g.id === gider.id));
});

test('kullanici: sube dogrulanir, gonderilmezse korunur', async () => {
  const taban = { sifre: 'Guclu-Sifre-91!', ad_soyad: 'Yeni Kisi', rol: 'kasiyer' };
  // Eskiden 500 "Kullanıcı oluşturulamadı" donuyordu
  for (const sube_id of [9999, { a: 1 }, [1], 'abc', -1, 1.5]) {
    const r = await admin.post('/api/kullanicilar', { ...taban, kullanici_adi: 'subesiz' + JSON.stringify(sube_id).length, sube_id });
    assert.equal(r.status, 400, JSON.stringify(sube_id));
    assert.match(r.data.error, /şube/i);
  }
  // Sube secilmezse ekleyen yoneticinin subesi verilir (subesiz kullanici kalmaz)
  const yeni = (await admin.post('/api/kullanicilar', { ...taban, kullanici_adi: 'yenikisi' })).data;
  assert.equal(yeni.sube_id, 1);
  // Ad degistirilirken sube gonderilmezse eskiden sube siliniyordu
  const duzenle = await admin.put(`/api/kullanicilar/${yeni.id}`, { ad_soyad: 'Yeni Ad', rol: 'kasiyer' });
  assert.equal(duzenle.status, 200);
  assert.equal(duzenle.data.sube_id, 1);
  assert.equal(duzenle.data.ad_soyad, 'Yeni Ad');
  assert.equal((await admin.put(`/api/kullanicilar/${yeni.id}`, { ad_soyad: 'Yeni Ad', rol: 'kasiyer', sube_id: 9999 })).status, 400);
  // "aktif" yalnizca evet/hayir olabilir (eskiden 'hayir' metni aktif sayiliyordu)
  assert.equal((await admin.put(`/api/kullanicilar/${yeni.id}`, { ad_soyad: 'Yeni Ad', rol: 'kasiyer', aktif: 'hayir' })).status, 400);
  const pasif = await admin.put(`/api/kullanicilar/${yeni.id}`, { ad_soyad: 'Yeni Ad', rol: 'kasiyer', aktif: false });
  assert.equal(pasif.data.aktif, 0);
  // Satisi olmayan kullanici silinebilir
  assert.equal((await admin.del(`/api/kullanicilar/${yeni.id}`)).status, 204);
});

test('kullanici: satis yapmis kullanici silinmez, pasif yapilir', async () => {
  const ilaclar = (await admin.get('/api/ilaclar')).data;
  const ilac = (ilaclar.ilaclar || ilaclar)[0];
  const satis = await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: ilac.id, adet: 1 }], odeme_tipi: 'nakit' });
  assert.equal(satis.status, 201);
  const kas = (await admin.get('/api/kullanicilar')).data.find((u) => u.kullanici_adi === 'kasiyer');
  const sil = await admin.del(`/api/kullanicilar/${kas.id}`);
  assert.equal(sil.status, 409);
  assert.match(sil.data.error, /pasif/);
  // Satisin kimin yaptigi bilgisi yerinde
  const kayit = (await admin.get('/api/satislar')).data.find((s) => s.id === satis.data.id);
  assert.equal(kayit.kullanici_id, kas.id);
  const pasif = await admin.put(`/api/kullanicilar/${kas.id}`, { ad_soyad: kas.ad_soyad, rol: 'kasiyer', aktif: false });
  assert.equal(pasif.data.aktif, 0);
});

test('erisilebilirlik: rol verilmemis div/span uzerinde aria-label kalmaz', () => {
  // Rol olmayan bir kutuya aria-label yazmak ekran okuyucuda yok sayilir ve tarayici denetiminde hata verir.
  // Ana sayfadaki "Yukleniyor" halkasi yuzunden tarayici testi ara sira kirmizi oluyordu (yuklenme anina denk gelince).
  const fs = require('node:fs');
  const path = require('node:path');
  const kok = path.join(__dirname, '..', 'public');
  const dosyalar = fs.readdirSync(kok, { recursive: true }).filter((d) => /\.(js|html)$/.test(d) && !String(d).includes('vendor'));
  const hatali = [];
  for (const d of dosyalar) {
    const metin = fs.readFileSync(path.join(kok, String(d)), 'utf8');
    for (const m of metin.matchAll(/<(div|span)\b[^>]*\baria-label=[^>]*>/g)) {
      if (!/\brole=/.test(m[0])) hatali.push(`${d}: ${m[0].slice(0, 90)}`);
    }
  }
  assert.deepEqual(hatali, []);
});
