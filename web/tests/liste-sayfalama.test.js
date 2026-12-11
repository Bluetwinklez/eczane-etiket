const { test } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');

const urun = (n) => 'Deneme IŞIK Ürün ' + n;
const musteri = (n) => 'Deneme IŞIK Müşteri ' + n;

test('büyük liste uçları arama, sıralama, toplam ve sonraki sayfayı sunucuda hesaplar', async (t) => {
  const satis = db.prepare('INSERT INTO satislar (sube_id, ara_toplam, toplam_tutar) VALUES (1, 41, 41)').run().lastInsertRowid;
  for (let n = 1; n <= 4; n++) {
    db.prepare('INSERT INTO musteriler (ad_soyad) VALUES (?)').run(musteri(n));
    const id = db.prepare('INSERT INTO ilaclar (ad, kritik_stok, kategori) VALUES (?, 10, ?)').run(urun(n), 'Deneme Kategori ' + n).lastInsertRowid;
    db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, ?)').run(id, n);
    db.prepare('INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, 1, ?, ?, ?, ?)')
      .run(id, 'Deneme Parti ' + n, yerelGun(10), n, n);
    db.prepare('INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam) VALUES (?, ?, ?, ?, 1, ?)')
      .run(satis, id, urun(n), n, n);
  }
  db.prepare('INSERT INTO musteriler (ad_soyad) VALUES (?)').run('Deneme Diğer Müşteri');
  const diger = db.prepare('INSERT INTO ilaclar (ad) VALUES (?)').run('Deneme Diğer Ürün').lastInsertRowid;
  db.prepare('INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam) VALUES (?, ?, ?, 1, 31, 31)')
    .run(satis, diger, 'Deneme Diğer Ürün');

  const sunucu = await sunucuBaslat();
  t.after(() => sunucu.kapat());
  const istemci = await girisliIstemci(sunucu.base, 'admin');
  const get = async (yol, sorgu) => {
    const yanit = await istemci.get('/api/' + yol + (sorgu ? '?' + new URLSearchParams(sorgu) : ''));
    assert.equal(yanit.status, 200);
    return yanit.data;
  };

  const q = 'ışık';
  const varsayilan = { q, limit: 2, sirala: 'ad_ters' };
  const uyarilar = (v) => {
    assert.deepEqual(v.toplam, { kritik_stok: 4, skt_yaklasan: 4 });
    assert.deepEqual(v.kritik_stok.map((r) => r.ad), v.skt_yaklasan.map((r) => r.ad));
    return { satirlar: v.kritik_stok, toplam: v.toplam.kritik_stok };
  };
  const uclar = [
    ['ilaclar', { sayfali: 1 }, (v) => v, urun, 'ad'],
    ['stok-analizi', {}, (v) => ({ satirlar: v.urunler, toplam: v.toplam }), urun, 'ad'],
    ['ilaclar/uyarilar', {}, uyarilar, urun, 'ad'],
    ['musteriler', { sayfali: 1, segmentler: 1 }, (v) => v, musteri, 'ad_soyad'],
    ['raporlar/abc', {}, (v) => v, urun, 'ad'],
    ['musteriler/segmentler', {}, (v) => ({ satirlar: v.musteriler, toplam: v.toplam }), musteri, 'ad_soyad']
  ];
  for (const [yol, ek, sayfa, ad, alan] of uclar) {
    await t.test(yol, async () => {
      const ilk = sayfa(await get(yol, { ...varsayilan, ...ek }));
      assert.equal(ilk.toplam, 4);
      assert.deepEqual(ilk.satirlar.map((r) => r[alan]), [ad(4), ad(3)]);
      const son = sayfa(await get(yol, { ...varsayilan, ...ek, offset: 2 }));
      assert.equal(son.toplam, 4);
      assert.deepEqual(son.satirlar.map((r) => r[alan]), [ad(2), ad(1)]);
      const bos = sayfa(await get(yol, { ...varsayilan, ...ek, offset: 4 }));
      assert.equal(bos.toplam, 4);
      assert.deepEqual(bos.satirlar, []);
    });
  }

  await t.test('özetler, eski yanıtlar ve dışa aktarma', async () => {
    for (const yol of ['ilaclar', 'musteriler', 'raporlar/abc']) assert.ok(Array.isArray(await get(yol)));
    assert.ok(Array.isArray((await get('ilaclar/uyarilar')).kritik_stok));
    assert.ok(Array.isArray((await get('stok-analizi')).urunler));
    assert.ok(Array.isArray((await get('musteriler/segmentler')).musteriler));
    assert.deepEqual(Object.keys(await get('musteriler/segmentler', { ozet: 1 })), ['ozet']);
    const abc = await get('raporlar/abc');
    const sinif = await get('raporlar/abc', { limit: 1, q: urun(1) });
    assert.deepEqual(sinif.satirlar[0], abc.find((r) => r.ad === urun(1)));
    const csv = await get('raporlar/abc', { format: 'csv', limit: 1, q: 'eşleşmez' });
    assert.ok(csv.includes(urun(1)) && csv.includes(urun(4)) && csv.includes('Deneme Diğer Ürün'));
  });

  await t.test('SKT ve grup sekmeleri ile müşteri seçicisi yalnızca gereken alanları döndürür', async () => {
    const skt = await get('stok-analizi', { sekme: 'skt', q, sirala: 'ad', limit: 1, offset: 1 });
    assert.equal(skt.toplam, 4);
    assert.equal(skt.skt[0].ad, urun(2));
    assert.equal(skt.urunler, undefined);
    const grup = await get('stok-analizi', { sekme: 'grup', q: 'deneme kategori', sirala: 'ad_ters', limit: 1 });
    assert.equal(grup.grup_toplamlari.kategoriler, 4);
    assert.equal(grup.kategoriler[0].ad, 'Deneme Kategori 4');
    assert.equal(grup.skt, undefined);
    const secici = await get('musteriler', { sayfali: 1, secici: 1, q, limit: 1 });
    assert.equal(secici.toplam, 4);
    assert.deepEqual(Object.keys(secici.satirlar[0]), ['id', 'ad_soyad', 'telefon']);
  });

  await t.test('liste değişince devam isteği güncel ilk sayfayı döndürür', async (devamTesti) => {
    const kaynaklar = [['ilaclar/ara', {}], ['ilaclar/uyarilar', {}], ['musteriler', { sayfali: 1 }],
      ['musteriler/segmentler', {}], ['raporlar/abc', {}], ['stok-analizi', {}]];
    const ilk = await Promise.all(kaynaklar.map(([yol, ek]) => get(yol, { ...ek, limit: 1, surum: '' })));
    db.prepare('INSERT INTO musteriler (ad_soyad) VALUES (?)').run('Deneme Geçici Müşteri');
    const id = db.prepare('INSERT INTO ilaclar (ad) VALUES (?)').run('Deneme Geçici Ürün').lastInsertRowid;
    db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, 1)').run(id);
    db.prepare('INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam) VALUES (?, ?, ?, 1, 1, 1)')
      .run(satis, id, 'Deneme Geçici Ürün');
    for (const [i, [yol, ek]] of kaynaklar.entries()) {
      await devamTesti.test(yol, async () => {
        const ikinci = await get(yol, { ...ek, limit: 1, offset: 1, surum: ilk[i].surum });
        assert.equal(ikinci.yenilendi, true);
        assert.notEqual(ikinci.surum, ilk[i].surum);
        db.prepare("UPDATE ayarlar SET deger = deger WHERE anahtar = 'katalog_seri'").run();
        const sabit = await get(yol, { ...ek, limit: 1, offset: 1, surum: ikinci.surum });
        assert.equal(sabit.yenilendi, false);
      });
    }
  });

  await t.test('ortak hesabın üyeleri seçici sınırı uygulanmadan elenir', async () => {
    const grup = db.prepare("INSERT INTO musteri_gruplari (ad, tur, sube_id) VALUES ('Deneme Hesap', 'aile', 1)").run().lastInsertRowid;
    db.prepare('UPDATE musteriler SET grup_id = ? WHERE ad_soyad = ?').run(grup, musteri(1));
    const sonuc = await get('musteriler', { q, limit: 1, secici: 1, sayfali: 1, haric_grup: grup });
    assert.equal(sonuc.toplam, 3);
    assert.equal(sonuc.satirlar[0].ad_soyad, musteri(2));
  });

  await t.test('eski ofsetli uyarı isteği sınır olmadan eski yanıtı alır', async () => {
    assert.deepEqual(await get('ilaclar/uyarilar', { offset: 2 }), await get('ilaclar/uyarilar'));
  });

  await t.test('stok analizi eşit değerlerde önceki sırasını korur', async () => {
    const ilk = await get('stok-analizi', { q, limit: 1, sirala: 'stok_degeri' });
    assert.equal(ilk.urunler[0].ad, urun(4));
  });

  await t.test('stok analizinin SKT sekmesi barkodu bulur', async () => {
    db.prepare('UPDATE ilaclar SET barkod = ? WHERE ad = ?').run('9900000000001', urun(1));
    const skt = await get('stok-analizi', { q: '9900000000001', limit: 1, sekme: 'skt' });
    assert.equal(skt.toplam, 1);
    assert.equal(skt.skt[0].ad, urun(1));
  });

  await t.test('ABC araması barkoddaki harfleri de Türkçe katlar', async () => {
    db.prepare('UPDATE ilaclar SET barkod = ? WHERE ad = ?').run('DEN-İŞĞ', urun(2));
    const abc = await get('raporlar/abc', { q: ' den-işğ ', limit: 1 });
    assert.equal(abc.toplam, 1);
    assert.equal(abc.satirlar[0].ad, urun(2));
  });

  const digerSube = db.prepare('INSERT INTO subeler (ad) VALUES (?)').run('Deneme İkinci Şube').lastInsertRowid;
  const ilacId = db.prepare('SELECT id FROM ilaclar WHERE ad = ?').get(urun(1)).id;

  await t.test('başka şubedeki stok ve parti hareketleri açık listeyi sıfırlamaz', async () => {
    const sorgu = { q, filtre: 'skt', limit: 1 };
    const ilk = await get('ilaclar/ara', { ...sorgu, surum: '' });
    db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, 1)').run(ilacId, digerSube);
    db.prepare('INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar) VALUES (?, ?, ?, ?, 1, 1)')
      .run(ilacId, digerSube, 'Deneme Diğer Parti', yerelGun(5));
    const devam = await get('ilaclar/ara', { ...sorgu, offset: 1, surum: ilk.surum });
    assert.equal(devam.yenilendi, false);
    assert.equal(devam.satirlar[0].ad, urun(2));
  });

  await t.test('arama ve sıralama değişince eski katalog ofseti kullanılmaz', async () => {
    const ilk = await get('ilaclar/ara', { q, limit: 1, surum: '' });
    const devam = await get('ilaclar/ara', { q, sirala: 'ad_ters', limit: 1, offset: 1, surum: ilk.surum });
    assert.equal(devam.yenilendi, true);
    assert.equal(devam.satirlar[0].ad, urun(4));
  });

  await t.test('raf araması kritik stok ve SKT uyarılarına aynı şekilde uygulanır', async () => {
    db.prepare('UPDATE ilaclar SET raf_konumu = ? WHERE id = ?').run('Deneme IŞIĞI', ilacId);
    const sonuc = await get('ilaclar/uyarilar', { q: ' deneme ışığı ', limit: 1 });
    assert.deepEqual(sonuc.toplam, { kritik_stok: 1, skt_yaklasan: 1 });
    assert.equal(sonuc.kritik_stok[0].id, ilacId);
    assert.equal(sonuc.skt_yaklasan[0].id, ilacId);
  });

  await t.test('ortak hesap elemesi grup erişim yetkisini kullanır', async () => {
    const grup = db.prepare('INSERT INTO musteri_gruplari (ad, tur, sube_id) VALUES (?, ?, ?)')
      .run('Deneme Başka Hesap', 'aile', digerSube).lastInsertRowid;
    db.prepare('UPDATE musteriler SET grup_id = ? WHERE ad_soyad = ?').run(grup, musteri(2));
    const yol = '/api/musteriler?' + new URLSearchParams({ q, limit: 1, secici: 1, haric_grup: grup });
    const eczaci = await girisliIstemci(sunucu.base, 'eczaci');
    const kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
    assert.equal((await eczaci.get(yol)).status, 404);
    assert.equal((await kasiyer.get(yol)).status, 404);
    assert.equal((await istemci.get(yol)).data[0].ad_soyad, musteri(1));
  });
});
