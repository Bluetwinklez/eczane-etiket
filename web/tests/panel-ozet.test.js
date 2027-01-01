const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun, yerelGunUtcBaslangic } = require('../server/zaman');

let sunucu;
let kasiyer;

before(async () => {
  sunucu = await sunucuBaslat();
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
after(() => sunucu.kapat());

test('panel ozeti: 14 gunluk seri, kategori dagilimi ve son satislar', async () => {
  const bos = (await kasiyer.get('/api/satislar/panel-ozet')).data;
  assert.equal(bos.gunluk.length, 14);
  assert.ok(bos.gunluk.every((g) => g.toplam === 0 && g.adet === 0));
  assert.deepEqual(bos.son_satislar, []);

  const s1 = (await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 2 }] })).data;
  const s2 = (await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }, { ilac_id: 2, adet: 1 }] })).data;
  // Ikinci satisi 40 gun once yap: onceki_30 sutununa dusmeli; 70 gun onceki satis hic sayilmamali
  db.prepare("UPDATE satislar SET tarih = datetime('now', '-40 days') WHERE id = ?").run(s2.id);
  const s3 = (await kasiyer.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 5 }] })).data;
  db.prepare("UPDATE satislar SET tarih = datetime('now', '-70 days') WHERE id = ?").run(s3.id);

  const r = (await kasiyer.get('/api/satislar/panel-ozet')).data;
  const bugun = r.gunluk[r.gunluk.length - 1];
  assert.equal(bugun.adet, 1);
  assert.equal(bugun.toplam, s1.toplam_tutar);
  assert.equal(r.son_satislar[0].id, s1.id);
  assert.equal(r.son_satislar.length, 3);
  assert.equal(r.son_satislar[0].kalem_sayisi, 1);
  assert.ok(r.son_satislar[0].ilk_urun);

  const kategori1 = db.prepare('SELECT kategori FROM ilaclar WHERE id = 1').get().kategori;
  const k = r.kategoriler.find((x) => x.kategori === kategori1);
  const kategoriBul = db.prepare('SELECT kategori FROM ilaclar WHERE id = ?');
  const beklenenOnceki = s2.kalemler
    .filter((x) => kategoriBul.get(x.ilac_id).kategori === kategori1)
    .reduce((t, x) => t + x.ara_toplam, 0);
  assert.equal(k.son_30, s1.toplam_tutar);
  assert.equal(k.onceki_30, Math.round(beklenenOnceki * 100) / 100);
  assert.ok(r.kategoriler.length <= 6);
});

test('panel ozeti: gosterge icin saatlik, 12 aylik seri ve haftanin yildizi', async () => {
  const r = (await kasiyer.get('/api/satislar/panel-ozet')).data;
  assert.equal(r.saatlik.length, 15);
  assert.equal(r.saatlik[0].saat, 8);
  assert.equal(r.aylik.length, 12);
  const buAy = r.aylik[r.aylik.length - 1];
  const bugun = r.gunluk[r.gunluk.length - 1];
  assert.ok(buAy.toplam >= bugun.toplam);
  const saatToplami = Math.round(r.saatlik.reduce((t, s) => t + s.toplam, 0) * 100) / 100;
  assert.ok(saatToplami <= bugun.toplam + 0.01);
  assert.ok(r.yildiz && r.yildiz.adet > 0 && r.yildiz.ad);
});

test('günün özeti yerel gece satışlarını, tekil reçeteleri ve parçalı ödemeleri kapsar', async () => {
  const bugun = yerelGun();
  const ilk = (await kasiyer.get('/api/satislar/panel-ozet')).data;
  const ekle = db.prepare(`INSERT INTO satislar
    (sube_id, tarih, toplam_tutar, odeme_tipi, recete_no, hediye_ceki_tutari, sigorta_tutari)
    VALUES (1, ?, ?, ?, ?, ?, ?)`);
  const gece = yerelGunUtcBaslangic(bugun);
  const karma = ekle.run(gece, 100, 'karma', 'Deneme Reçete', 10, 15).lastInsertRowid;
  ekle.run(gece, 20, 'nakit', ' Deneme Reçete ', 0, 0);
  ekle.run(yerelGunUtcBaslangic(bugun, -1), 900, 'nakit', 'Deneme Eski Reçete', 0, 0);
  const parcaEkle = db.prepare('INSERT INTO satis_odemeleri (satis_id, odeme_tipi, tutar) VALUES (?, ?, ?)');
  parcaEkle.run(karma, 'nakit', 35);
  parcaEkle.run(karma, 'kredi_karti', 40);
  // İadenin saati sabittir: testin çalıştığı saate bırakılırsa gece 00-01 arasında ilk saatin neti değişir
  const iade = db.prepare("INSERT INTO iadeler (satis_id, sube_id, toplam_tutar, odeme_tipi, tarih) VALUES (?, 1, 5, 'nakit', ?)")
    .run(karma, gece).lastInsertRowid;

  const r = (await kasiyer.get('/api/satislar/panel-ozet')).data;
  assert.equal(r.bugun_recete, (ilk.bugun_recete ?? 0) + 1);
  assert.equal(r.saatlik_tam.length, 24);
  assert.deepEqual(r.saatlik_tam[0], {
    saat: 0, adet: ilk.saatlik_tam[0].adet + 2, toplam: Math.round((ilk.saatlik_tam[0].toplam + 115) * 100) / 100
  });
  const odemeler = { nakit: 55, kredi_karti: 40, karma: 0, hediye_ceki: 10, ozel_sigorta: 15 };
  for (const [tip, tutar] of Object.entries(odemeler)) assert.equal(r.tahsilat[tip], ilk.tahsilat[tip] + tutar, tip);
  assert.deepEqual(r.son_iadeler, []);

  const admin = await girisliIstemci(sunucu.base, 'admin');
  assert.equal((await admin.put('/api/ayarlar', { kor_kapanis: true })).status, 200);
  const yetkili = (await admin.get('/api/satislar/panel-ozet')).data;
  assert.deepEqual(yetkili.tahsilat, r.tahsilat);
  assert.equal(yetkili.son_iadeler[0].id, iade);
  assert.equal((await kasiyer.get('/api/satislar/panel-ozet')).data.tahsilat, null);
  assert.equal((await admin.put('/api/ayarlar', { kor_kapanis: false })).status, 200);
});

test('panel ozeti: bugunku iade tutari eczaci icin gelir, kasiyer icin gelmez', async () => {
  const eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  const once = (await eczaci.get('/api/satislar/panel-ozet')).data;
  const satis = (await eczaci.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 1 }] })).data;
  db.prepare(`INSERT INTO iadeler (satis_id, sube_id, toplam_tutar, odeme_tipi, stoga_alindi, neden, tarih)
    VALUES (?, 1, 61.75, 'nakit', 0, 'diger', datetime('now'))`).run(satis.id);
  const sonra = (await eczaci.get('/api/satislar/panel-ozet')).data;
  assert.equal(Math.round((sonra.bugun_iade - once.bugun_iade) * 100) / 100, 61.75);
  const bugun = sonra.gunluk[sonra.gunluk.length - 1];
  // Ana sayfa "Net" = bugünkü ciro - bugünkü iade (telefon ana sayfasıyla aynı formül)
  assert.ok(bugun.toplam >= sonra.bugun_iade);
  const kasiyerOzet = (await kasiyer.get('/api/satislar/panel-ozet')).data;
  assert.equal(kasiyerOzet.bugun_iade, null);
});
