const assert = require('node:assert/strict');
const test = require('node:test');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

// Eski sürüm gövdeyi açık yazıyordu: kaynağın son satırlarına sırayla o gövdeler konur
function eskiSurumGibiYaz(kaynak, govdeler) {
  const idler = db.prepare('SELECT id FROM islem_kayitlari WHERE kaynak = ? ORDER BY id DESC LIMIT ?').all(kaynak, govdeler.length).reverse();
  assert.equal(idler.length, govdeler.length);
  idler.forEach(({ id }, i) => db.prepare('UPDATE islem_kayitlari SET detay = ? WHERE id = ?').run(JSON.stringify(govdeler[i]), id));
}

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

test('KVKK anonimleştirme: hasta raporları ve rapor belgeleri silinir; satış, reçete ve satış TC kayıtları kalır', () => {
  const kvkk = require('../server/kvkk');
  const ekle = (ad, tc) => Number(db.prepare(
    "INSERT INTO musteriler (ad_soyad, tc_no, telefon, olusturma_tarihi) VALUES (?, ?, '05000000001', '2020-01-01')"
  ).run(ad, tc).lastInsertRowid);
  const rapor = (musteri, tani) => Number(db.prepare(
    "INSERT INTO hasta_raporlari (musteri_id, sube_id, rapor_no, tani, ilac, doktor, bitis) VALUES (?, 1, 'RPR-1', ?, 'Örnek ilaç', 'Dr. Örnek Hekim', '2027-01-01')"
  ).run(musteri, tani).lastInsertRowid);
  const belge = (raporId, ad) => db.prepare(
    "INSERT INTO belgeler (sube_id, tur, hasta_rapor_id, dosya_adi, mime, boyut, sha256) VALUES (1, 'rapor', ?, ?, 'application/pdf', 10, 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')"
  ).run(raporId, ad).lastInsertRowid;
  const satisKaydet = (musteri, tc, recete) => Number(db.prepare(
    'INSERT INTO satislar (musteri_id, sube_id, toplam_tutar, hasta_tc, recete_no) VALUES (?, 1, 77.25, ?, ?)'
  ).run(musteri, tc, recete).lastInsertRowid);
  const sayi = (sql, ...deger) => db.prepare(sql).get(...deger).n;

  const a = ekle('Örnek Rapor Hastası A', '10000000146');
  const b = ekle('Örnek Rapor Hastası B', '10000000245');
  const raporA = rapor(a, 'Örnek tanı A');
  const raporB = rapor(b, 'Örnek tanı B');
  const belgeA = belge(raporA, 'a-rapor.pdf');
  const belgeB = belge(raporB, 'b-rapor.pdf');
  const satisA = satisKaydet(a, '10000000146', 'RC-A-1');
  const satisB = satisKaydet(b, '10000000245', 'RC-B-1');
  const toplamOnce = sayi('SELECT SUM(toplam_tutar) AS n FROM satislar');

  assert.equal(kvkk.anonimlestir([a]), 1);

  assert.equal(sayi('SELECT COUNT(*) AS n FROM hasta_raporlari WHERE musteri_id = ?', a), 0, 'hastanın raporları silinmeli');
  assert.equal(sayi('SELECT COUNT(*) AS n FROM belgeler WHERE id = ?', belgeA), 0, 'rapor belgesi silinmeli');
  assert.equal(sayi('SELECT COUNT(*) AS n FROM hasta_raporlari WHERE id = ?', raporB), 1, 'başka müşterinin raporu kalmalı');
  assert.equal(sayi('SELECT COUNT(*) AS n FROM belgeler WHERE id = ?', belgeB), 1, 'başka müşterinin belgesi kalmalı');
  assert.equal(sayi('SELECT SUM(toplam_tutar) AS n FROM satislar'), toplamOnce, 'satış toplamı değişmemeli');
  const satis = db.prepare('SELECT hasta_tc, recete_no, musteri_id FROM satislar WHERE id = ?').get(satisA);
  assert.equal(satis.hasta_tc, '10000000146', 'satıştaki TC kalmalı');
  assert.equal(satis.recete_no, 'RC-A-1', 'reçete numarası kalmalı');
  assert.equal(satis.musteri_id, a, 'satış bağlantısı kalmalı');
  assert.equal(db.prepare('SELECT hasta_tc FROM satislar WHERE id = ?').get(satisB).hasta_tc, '10000000245');
});

test('KVKK anonimleştirme: bir hata olursa rapor silme ve diğer müşteriler dahil hiçbir değişiklik kalmaz', () => {
  const kvkk = require('../server/kvkk');
  const ekle = (ad) => Number(db.prepare(
    "INSERT INTO musteriler (ad_soyad, olusturma_tarihi) VALUES (?, '2020-01-01')"
  ).run(ad).lastInsertRowid);
  const rapor = (musteri, tani) => Number(db.prepare(
    "INSERT INTO hasta_raporlari (musteri_id, sube_id, tani, ilac, doktor, bitis) VALUES (?, 1, ?, 'Örnek ilaç', 'Dr. Örnek Hekim', '2027-01-01')"
  ).run(musteri, tani).lastInsertRowid);
  const sayi = (sql, ...deger) => db.prepare(sql).get(...deger).n;

  const a = ekle('Örnek Geri Alma A');
  const b = ekle('Örnek Geri Alma B');
  const raporA = rapor(a, 'Örnek tanı A');
  const raporB = rapor(b, 'Örnek tanı B');
  db.prepare(
    "INSERT INTO belgeler (sube_id, tur, hasta_rapor_id, dosya_adi, mime, boyut, sha256) VALUES (1, 'rapor', ?, 'a.pdf', 'application/pdf', 10, 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')"
  ).run(raporA);
  // Ikinci musterinin raporu silinirken hata: ilk musterinin islemi de geri alinmali
  db.exec(`CREATE TEMP TRIGGER geri_alma_test BEFORE DELETE ON hasta_raporlari
    WHEN OLD.musteri_id = ${b} BEGIN SELECT RAISE(ABORT, 'Örnek hata'); END`);
  try {
    assert.throws(() => kvkk.anonimlestir([a, b]), /Örnek hata/);
  } finally {
    db.exec('DROP TRIGGER geri_alma_test');
  }

  assert.equal(db.prepare('SELECT ad_soyad FROM musteriler WHERE id = ?').get(a).ad_soyad, 'Örnek Geri Alma A');
  assert.equal(sayi('SELECT COUNT(*) AS n FROM hasta_raporlari WHERE id = ?', raporA), 1, 'hata olunca A raporu kalmalı');
  assert.equal(sayi('SELECT COUNT(*) AS n FROM belgeler WHERE hasta_rapor_id = ?', raporA), 1, 'hata olunca A belgesi kalmalı');
  assert.equal(sayi('SELECT COUNT(*) AS n FROM hasta_raporlari WHERE id = ?', raporB), 1, 'hata olunca B raporu kalmalı');
  assert.equal(db.prepare('SELECT ad_soyad FROM musteriler WHERE id = ?').get(b).ad_soyad, 'Örnek Geri Alma B');
});

test('KVKK anonimleştirme: yalnız rapor yüzünden A olan reçetenin SGK grubu değişmez; elle seçim korunur, hata olursa iz kalmaz', () => {
  const kvkk = require('../server/kvkk');
  const { sgkGruplari } = require('../server/sgkGruplari');
  const gun = '2026-03-10';
  const sube2 = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Örnek ikinci şube')").run().lastInsertRowid);
  const ekle = (ad) => {
    const id = Number(db.prepare("INSERT INTO musteriler (ad_soyad, olusturma_tarihi) VALUES (?, '2020-01-01')").run(ad).lastInsertRowid);
    db.prepare("INSERT INTO hasta_raporlari (musteri_id, sube_id, tani, ilac, bitis) VALUES (?, 1, 'Örnek tanı', 'Raporluilac 5 mg', '2027-01-01')").run(id);
    return id;
  };
  const sat = (musteri, recete, { sube = 1, ilac = 'RAPORLUILAC 5 MG', tutar = 100, iptal = null } = {}) => {
    const satis = Number(db.prepare(
      'INSERT INTO satislar (musteri_id, sube_id, toplam_tutar, recete_no, tarih, iptal_tarihi) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(musteri, sube, tutar, recete, `${gun} 09:00:00`, iptal).lastInsertRowid);
    db.prepare('INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, 1, ?, 1, ?, 1, ?)')
      .run(satis, ilac, tutar, tutar);
  };
  const a = ekle('Örnek Grup Hastası');
  const b = ekle('Örnek Diğer Hasta');
  sat(a, 'GRP-RAPOR');
  sat(a, 'GRP-SUBE2', { sube: sube2, tutar: 40 });
  sat(a, 'GRP-ELLE', { tutar: 30 });
  sat(a, 'GRP-KONTROL', { tutar: 20 });
  sat(a, 'GRP-B', { ilac: 'Başka ürün', tutar: 10 });
  sat(a, 'GRP-IPTAL', { iptal: `${gun} 10:00:00` });
  sat(b, 'GRP-BASKA', { tutar: 50 });
  db.prepare("INSERT INTO sgk_recete_gruplari (sube_id, recete_no, grup, kullanici_id) VALUES (1, 'GRP-ELLE', 'C', 1)").run();
  db.prepare("INSERT INTO recete_kontrolleri (sube_id, recete_no, rapor) VALUES (1, 'GRP-KONTROL', '{\"var\":true}')").run();
  const toplamlar = () => [sgkGruplari(1, gun, gun), sgkGruplari(sube2, gun, gun)];
  const secimler = () => db.prepare("SELECT sube_id, recete_no, grup, kullanici_id FROM sgk_recete_gruplari WHERE recete_no LIKE 'GRP-%' ORDER BY recete_no")
    .all().map((r) => ({ ...r }));
  const once = toplamlar();
  const elle = secimler();
  assert.deepEqual([once[0].A, once[0].B, once[0].C, once[1].A], [{ adet: 3, tutar: 170 }, { adet: 1, tutar: 10 }, { adet: 1, tutar: 30 }, { adet: 1, tutar: 40 }]);

  db.exec(`CREATE TEMP TRIGGER grup_geri_alma BEFORE DELETE ON hasta_raporlari
    WHEN OLD.musteri_id = ${a} BEGIN SELECT RAISE(ABORT, 'Örnek hata'); END`);
  try {
    assert.throws(() => kvkk.anonimlestir([a]), /Örnek hata/);
  } finally {
    db.exec('DROP TRIGGER grup_geri_alma');
  }
  assert.deepEqual(secimler(), elle, 'hata olunca saklanan grup kalmaz');

  assert.equal(kvkk.anonimlestir([a]), 1);
  assert.deepEqual(toplamlar(), once, 'grup toplamları değişmemeli');
  assert.deepEqual(secimler(), [
    { sube_id: 1, recete_no: 'GRP-ELLE', grup: 'C', kullanici_id: 1 },
    { sube_id: 1, recete_no: 'GRP-RAPOR', grup: 'A', kullanici_id: null },
    { sube_id: sube2, recete_no: 'GRP-SUBE2', grup: 'A', kullanici_id: null }
  ]);
});

test('KVKK anonimleştirme: müşteriye bağlı çek/senette taraf adı ve açıklamadaki ad silinir; bağlı olmayan kayıtlar ve tutarlar aynı kalır', () => {
  const kvkk = require('../server/kvkk');
  const ad = 'Işıl İnceoğlu';
  const musteri = Number(db.prepare("INSERT INTO musteriler (ad_soyad, olusturma_tarihi) VALUES (?, '2020-01-01')").run(ad).lastInsertRowid);
  const belge = (musteriId, taraf, aciklama) => Number(db.prepare(`INSERT INTO cek_senetler (sube_id, tur, yon, taraf, musteri_id, belge_no, tutar, vade_tarihi, aciklama)
    VALUES (1, 'senet', 'alinan', ?, ?, 'SN-1', 320.50, '2027-01-15', ?)`).run(taraf, musteriId, aciklama).lastInsertRowid);
  const kartli = belge(musteri, ad, 'IŞIL İNCEOĞLU elden getirdi');
  const hesapli = belge(null, 'I. İnceoğlu', 'I. İnceoğlu imzaladı; ışıl inceoğlu teslim etti');
  db.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar, odeme_tipi, cek_senet_id) VALUES (?, 1, 'tahsilat', 320.50, 'cek_senet', ?)").run(musteri, hesapli);
  const bagsiz = belge(null, ad, `${ad} adına yazıldı`);
  const oku = (id) => db.prepare('SELECT * FROM cek_senetler WHERE id = ?').get(id);
  const bagsizOnce = oku(bagsiz);
  const toplam = () => db.prepare('SELECT SUM(tutar) AS n FROM cek_senetler').get().n;
  const toplamOnce = toplam();

  assert.equal(kvkk.anonimlestir([musteri]), 1);

  const notr = `Silinmiş müşteri #${musteri}`;
  assert.equal(oku(kartli).taraf, notr);
  assert.equal(oku(kartli).aciklama, `${notr} elden getirdi`);
  assert.equal(oku(hesapli).taraf, notr);
  assert.equal(oku(hesapli).aciklama, `${notr} imzaladı; ${notr} teslim etti`);
  assert.equal(oku(kartli).belge_no, 'SN-1');
  assert.equal(oku(kartli).vade_tarihi, '2027-01-15');
  assert.deepEqual(oku(bagsiz), bagsizOnce, 'bağlı olmayan kayda dokunulmaz');
  assert.equal(toplam(), toplamOnce);
});

test('KVKK anonimleştirme: işlem kaydında müşteriye bağlı çek/senet isteklerinin ayrıntısı silinir; başka belgeninki kalır', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const ad = 'Günlük Deneme Kişisi';
    const musteri = (await admin.post('/api/musteriler', { ad_soyad: ad })).data.id;
    db.prepare("INSERT INTO cari_hareketler (musteri_id, sube_id, tip, tutar) VALUES (?, 1, 'borc', 500)").run(musteri);
    const yaz = async (ek) => {
      const r = await admin.post('/api/cek-senet', { tur: 'senet', yon: 'alinan', tutar: 15, vade_tarihi: '2027-02-01', ...ek });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      return r.data.id;
    };
    await yaz({ taraf: 'GÜNLÜK DENEME KİŞİSİ', musteri_id: musteri });
    const takma = await yaz({ taraf: 'G. Kişisi', musteri_id: musteri });
    await yaz({ taraf: 'Başka Taraf' });
    assert.equal((await admin.put(`/api/cek-senet/${takma}/durum`, { durum: 'iade', aciklama: `${ad} geri aldı` })).status, 200);
    const kayitlar = () => db.prepare("SELECT kayit_id, detay FROM islem_kayitlari WHERE kaynak = 'cek-senet' ORDER BY id").all();
    const bekle = async () => { for (let i = 0; i < 100 && kayitlar().length < 4; i++) await new Promise((r) => setTimeout(r, 20)); };
    await bekle();
    // Yeni kayıtlar adı hiç tutmaz (islem-maske.test.js); temizlenen, eski sürümün açık yazdığı satırlardır
    eskiSurumGibiYaz('cek-senet', [{ taraf: 'GÜNLÜK DENEME KİŞİSİ', musteri_id: musteri }, { taraf: 'G. Kişisi', musteri_id: musteri },
      { taraf: 'Başka Taraf' }, { durum: 'iade', aciklama: `${ad} geri aldı` }]);
    assert.equal(kayitlar().filter((k) => k.detay).length, 4, 'anonimleştirmeden önce ayrıntılar durur');

    assert.equal((await admin.post(`/api/musteriler/kvkk/${musteri}/anonimlestir`)).data.anonimlestirilen, 1);

    const kalan = kayitlar().filter((k) => k.detay).map((k) => JSON.parse(k.detay).taraf);
    assert.deepEqual(kalan, ['Başka Taraf']);
  } finally {
    await s.kapat();
  }
});

test('KVKK anonimleştirme: işlem kaydında müşteriye bağlı ürün isteklerinin ayrıntısı silinir; başkasınınki kalır', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const ad = 'İstek Deneme Kişisi';
    const musteri = (await admin.post('/api/musteriler', { ad_soyad: ad })).data.id;
    const baska = (await admin.post('/api/musteriler', { ad_soyad: `${ad}oğlu` })).data.id;
    const yaz = async (govde) => {
      const r = await admin.post('/api/istekler', { urun_adi: 'Deneme ürün', ...govde });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      return r.data.id;
    };
    const kayitli = await yaz({ musteri_id: musteri });
    await yaz({ musteri_adi: 'İSTEK DENEME KİŞİSİ', telefon: '05000000000' });
    await yaz({ musteri_adi: 'Takma Ad', notlar: `${ad} için` });
    await yaz({ musteri_id: baska });
    await yaz({ musteri_adi: `${ad}oğlu` });
    assert.equal((await admin.put(`/api/istekler/${kayitli}/durum`, { durum: 'iptal', not: 'gövdede ad yok' })).status, 200);
    const kayitlar = () => db.prepare("SELECT kayit_id, detay FROM islem_kayitlari WHERE kaynak = 'istekler' ORDER BY id").all();
    for (let i = 0; i < 100 && kayitlar().length < 6; i++) await new Promise((r) => setTimeout(r, 20));
    eskiSurumGibiYaz('istekler', [{ musteri_id: musteri }, { musteri_adi: 'İSTEK DENEME KİŞİSİ', telefon: '05000000000' },
      { musteri_adi: 'Takma Ad', notlar: `${ad} için` }, { musteri_id: baska }, { musteri_adi: `${ad}oğlu` }, { durum: 'iptal' }]);
    assert.equal(kayitlar().filter((k) => k.detay).length, 6, 'anonimleştirmeden önce ayrıntılar durur');

    assert.equal((await admin.post(`/api/musteriler/kvkk/${musteri}/anonimlestir`)).data.anonimlestirilen, 1);

    assert.deepEqual(kayitlar().filter((k) => k.detay).map((k) => JSON.parse(k.detay)).map((d) => d.musteri_id ?? d.musteri_adi), [baska, `${ad}oğlu`]);
  } finally {
    await s.kapat();
  }
});

test('KVKK anonimleştirme: eski işlem kayıtlarında müşterinin adı ve TC numarası bütün kaynaklardan silinir', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const ad = 'Kaynak Deneme Kişisi';
    const tc = '10000000146';
    const musteri = (await admin.post('/api/musteriler', { ad_soyad: ad })).data.id;
    db.prepare('UPDATE musteriler SET tc_no = ? WHERE id = ?').run(tc, musteri);
    const satis = db.prepare('INSERT INTO satislar (musteri_id, sube_id) VALUES (?, 1)').run(musteri).lastInsertRowid;
    const ekle = db.prepare("INSERT INTO islem_kayitlari (yontem, yol, kaynak, kayit_id, durum_kodu, detay) VALUES ('POST', ?, ?, ?, 201, ?)");
    const yaz = (yol, kaynak, govde, kayitId = null) => Number(ekle.run(yol, kaynak, kayitId, JSON.stringify(govde)).lastInsertRowid);
    const silinecek = [
      yaz('/api/satislar', 'satislar', { hasta_tc: tc, doktor_adi: 'Deneme Doktor' }),
      yaz('/api/satislar/bekleyen', 'satislar', { etiket: ad.toLocaleUpperCase('tr'), veri: { sepet: [] } }),
      yaz(`/api/e-arsiv/satis/${satis}`, 'e-arsiv', { alici: { ad_soyad: 'Başka Ünvan' } }),
      yaz('/api/hediye-cekleri', 'hediye-cekleri', { tutar: 5, alici_adi: ad }),
      yaz('/api/bildirimler', 'bildirimler', { musteri_id: musteri, mesaj: 'Hazır' }),
      yaz(`/api/veresiye/${musteri}/tahsilat`, 'veresiye', { tutar: 5, aciklama: 'elden' }, String(musteri))
    ];
    const kalacak = [
      yaz('/api/satislar', 'satislar', { hasta_tc: `${tc}9`, doktor_adi: 'Deneme Doktor' }),
      yaz('/api/hediye-cekleri', 'hediye-cekleri', { alici_adi: `${ad}oğlu` }),
      yaz('/api/bildirimler', 'bildirimler', { musteri_id: Number(`${musteri}9`), mesaj: 'Hazır' })
    ];
    assert.equal((await admin.post(`/api/musteriler/kvkk/${musteri}/anonimlestir`)).data.anonimlestirilen, 1);
    const detay = (id) => db.prepare('SELECT detay FROM islem_kayitlari WHERE id = ?').get(id).detay;
    assert.deepEqual(silinecek.map(detay), silinecek.map(() => null));
    assert.ok(kalacak.every((id) => detay(id)));
  } finally {
    await s.kapat();
  }
});

