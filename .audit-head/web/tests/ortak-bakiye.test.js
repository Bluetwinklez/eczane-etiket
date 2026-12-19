const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

test('ortak limit kasada uygulanir, tahsilat en eski acik borca dagitilir ve grup birlestirmede korunur', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const musteri = async (ad) => (await eczaci.post('/api/musteriler', { ad_soyad: ad, adres: 'Örnek Sokak 2, Ankara' })).data.id;
    const a = await musteri('Örnek A');
    const b = await musteri('Örnek B');
    const hedef = await musteri('Örnek Hedef');
    const grup = (await eczaci.post('/api/musteri-gruplari', { ad: 'Örnek aile', tur: 'aile', limit: 75 })).data;
    const url = '/api/musteri-gruplari/' + grup.id;
    assert.equal((await kasiyer.get(url)).status, 403);
    assert.equal((await eczaci.put(url + '/uyeler/' + a, {})).status, 200);
    assert.equal((await eczaci.put(url + '/uyeler/' + b, {})).status, 200);
    const yaz = db.prepare("INSERT INTO cari_hareketler(musteri_id, sube_id, tip, tutar, tarih) VALUES (?, 1, ?, ?, ?)");
    yaz.run(a, 'borc', 10, '2026-10-01 12:00:00');
    yaz.run(b, 'borc', 30, '2026-10-02 12:00:00');
    yaz.run(a, 'borc', 30, '2026-10-03 12:00:00');
    yaz.run(a, 'tahsilat', 10, '2026-10-04 12:00:00');
    assert.equal((await admin.get(url)).data.bakiye, 60);
    const red = await kasiyer.post('/api/satislar', { odeme_tipi: 'veresiye', musteri_id: b, kalemler: [{ ilac_id: 1, adet: 2 }] });
    assert.equal(red.status, 400);
    assert.match(red.data.error, /Ortak veresiye/);
    const tahsilat = await eczaci.post(url + '/tahsilat', { tutar: 35 });
    assert.equal(tahsilat.status, 201, JSON.stringify(tahsilat.data));
    assert.deepEqual(tahsilat.data.dagitim.map((x) => [x.musteri_id, x.tutar]), [[b, 30], [a, 5]]);
    assert.equal(tahsilat.data.bakiye, 25);
    assert.equal((await eczaci.post(url + '/tahsilat', { tutar: 30 })).status, 400);
    const birlesme = await admin.post('/api/musteriler/' + hedef + '/birlestir', { kaynak_id: a });
    assert.equal(birlesme.data.musteri.grup_id, grup.id);
    assert.equal((await eczaci.get(url)).data.bakiye, 25);
    const etiket = '/api/musteriler/' + hedef + '/adres-etiketi';
    assert.equal((await kasiyer.get(etiket)).status, 403);
    for (const format of ['a4', 'termal']) {
      const pdf = await fetch(s.base + etiket + '?format=' + format, { headers: { Cookie: eczaci.cerez() } });
      assert.equal(pdf.headers.get('content-type'), 'application/pdf');
      assert.match((await pdf.text()).slice(0, 8), /^%PDF/);
    }
    const sube = Number(db.prepare("INSERT INTO subeler(ad) VALUES ('Başka şube')").run().lastInsertRowid);
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'eczaci'").run(sube);
    assert.equal((await eczaci.get(url)).status, 404);
    assert.equal((await eczaci.post(url + '/tahsilat', { tutar: 1 })).status, 404);
  } finally {
    await s.kapat();
  }
});
