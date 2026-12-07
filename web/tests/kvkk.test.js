const assert = require('node:assert/strict');
const test = require('node:test');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

test('KVKK rızası, dışa aktarım, kayıt temizliği ve saklama süresi', async () => {
  const s = await sunucuBaslat();
  const yol = '/api/musteriler/kvkk';
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kart = { ad_soyad: 'Örnek Hasta', telefon: '05000000000', saglik_notu: 'Örnek sağlık notu' };
    assert.equal((await admin.post('/api/musteriler', kart)).status, 400);
    assert.equal((await admin.post('/api/musteriler', { ...kart, acik_riza_kapsami: ['saglik'] })).status, 400);
    const r = await admin.post('/api/musteriler', { ...kart, acik_riza_kapsami: ['saglik'], riza_kaynagi: 'yazili' });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const id = r.data.id;
    assert.ok(r.data.acik_riza_tarihi);
    assert.equal(r.data.riza_kaynagi, 'yazili');
    const satis = db.prepare('INSERT INTO satislar (musteri_id, sube_id, toplam_tutar, sgk_recete) VALUES (?, 1, 42.50, 1)').run(id);
    const urun = db.prepare('SELECT id, ad FROM ilaclar ORDER BY id LIMIT 1').get();
    db.prepare(
      'INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, ?, ?, 1, 42.50, 30, 42.50)'
    ).run(satis.lastInsertRowid, urun.id, urun.ad);
    db.prepare("INSERT INTO bildirimler (musteri_id, kanal, mesaj) VALUES (?, 'sms', 'Örnek bildirim')").run(id);
    const ciro = db.prepare('SELECT SUM(toplam_tutar) AS toplam FROM satislar').get().toplam;
    assert.equal((await eczaci.post(`${yol}/${id}/disa-aktar/json`)).status, 403);
    assert.equal((await eczaci.post(`${yol}/${id}/anonimlestir`)).status, 403);
    const json = await admin.post(`${yol}/${id}/disa-aktar/json`);
    assert.equal(json.status, 200, JSON.stringify(json.data));
    assert.equal(json.headers.get('cache-control'), 'no-store');
    assert.equal(json.data.musteri.saglik_notu, kart.saglik_notu);
    assert.equal(json.data.satislar[0].toplam_tutar, 42.50);
    assert.equal(json.data.satis_kalemleri[0].alis_fiyati, undefined);
    assert.equal(json.data.bildirimler.length, 1);
    const pdf = await admin.post(`${yol}/${id}/disa-aktar/pdf`);
    assert.match(pdf.headers.get('content-type'), /application\/pdf/);
    assert.match(pdf.data, /^%PDF/);
    assert.equal((await admin.del(`/api/musteriler/${id}`)).status, 409);
    assert.equal((await admin.post(`${yol}/${id}/anonimlestir`)).data.anonimlestirilen, 1);
    assert.equal((await admin.post(`${yol}/${id}/anonimlestir`)).data.anonimlestirilen, 0);
    const anonim = db.prepare('SELECT * FROM musteriler WHERE id = ?').get(id);
    assert.equal(anonim.ad_soyad, `Silinmiş müşteri #${id}`);
    assert.equal(anonim.telefon, null);
    assert.equal(anonim.saglik_notu, null);
    assert.equal(anonim.acik_riza_tarihi, null);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM bildirimler WHERE musteri_id = ?').get(id).n, 0);
    assert.equal(db.prepare('SELECT SUM(toplam_tutar) AS toplam FROM satislar').get().toplam, ciro);
    assert.equal(db.prepare('SELECT sgk_recete FROM satislar WHERE id = ?').get(satis.lastInsertRowid).sgk_recete, 1);
    const kayit = db.prepare("SELECT detay FROM islem_kayitlari WHERE yol = '/api/musteriler' ORDER BY id DESC LIMIT 1").get();
    assert.equal(kayit.detay, null);

    const eski = db.prepare("INSERT INTO musteriler (ad_soyad, olusturma_tarihi) VALUES ('Örnek eski kart', '2001-01-01')").run();
    const aktif = db.prepare("INSERT INTO musteriler (ad_soyad, olusturma_tarihi) VALUES ('Örnek aktif kart', '2001-01-01')").run();
    db.prepare('INSERT INTO satislar (musteri_id, sube_id) VALUES (?, 1)').run(aktif.lastInsertRowid);
    assert.deepEqual((await admin.get(yol + '/saklama')).data.satirlar, []);
    assert.equal((await admin.put(yol + '/saklama', { yil: 10 })).status, 200);
    const adaylar = (await admin.get(yol + '/saklama')).data.satirlar;
    assert.ok(adaylar.some((m) => m.id === eski.lastInsertRowid));
    assert.ok(!adaylar.some((m) => m.id === aktif.lastInsertRowid));
    assert.equal((await admin.post(yol + '/saklama/anonimlestir', { idler: [aktif.lastInsertRowid] })).status, 409);
    assert.equal((await admin.post(yol + '/saklama/anonimlestir', { idler: [eski.lastInsertRowid] })).data.anonimlestirilen, 1);
    const aydinlatma = await fetch(s.base + '/kvkk-aydinlatma.html');
    assert.equal(aydinlatma.status, 200);
    assert.match(await aydinlatma.text(), /Veri sorumlusu/);
  } finally {
    await s.kapat();
  }
});

test('KVKK: müşteriye bağlı çek/senet kişisel veri kopyasına girer; vadesi gelmemiş çeki olan müşteri saklama listesine düşmez', async () => {
  const s = await sunucuBaslat();
  const yol = '/api/musteriler/kvkk';
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const cekli = Number(db.prepare("INSERT INTO musteriler (ad_soyad, olusturma_tarihi) VALUES ('Çekli eski kart', '2001-01-01')").run().lastInsertRowid);
    db.prepare(`INSERT INTO cek_senetler (sube_id, tur, yon, taraf, musteri_id, belge_no, banka, tutar, vade_tarihi, olusturma)
      VALUES (1, 'cek', 'alinan', 'Çekli eski kart', ?, 'CK-778899', 'Örnek Bankası', 2500, date('now', '+30 days'), '2001-01-01 10:00:00')`).run(cekli);

    const kopya = (await admin.post(`${yol}/${cekli}/disa-aktar/json`)).data;
    assert.equal(kopya.cek_senetler.length, 1);
    assert.equal(kopya.cek_senetler[0].belge_no, 'CK-778899');

    assert.equal((await admin.put(yol + '/saklama', { yil: 10 })).status, 200);
    const adaylar = (await admin.get(yol + '/saklama')).data.satirlar;
    assert.ok(!adaylar.some((m) => m.id === cekli), 'vadesi gelecek çeki olan müşteri anonimleştirme adayı değil');
    assert.equal((await admin.post(yol + '/saklama/anonimlestir', { idler: [cekli] })).status, 409);
  } finally {
    await s.kapat();
  }
});
