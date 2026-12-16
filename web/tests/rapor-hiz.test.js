const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');

process.env.ECZANEM_SAAT_FARKI = '3';
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, baseDb } = require('../server/db');
const {
  yerelGun,
  yerelGunUtcBaslangic,
  yerelGunUtcBitis,
  yerelGunUtcAraligi,
  sqlSaatFarki
} = require('../server/zaman');
const { ozetOlustur } = require('../server/gunSonuOzeti');
const panelOzeti = require('../server/panelOzeti');
const { bildirimOgeleri } = require('../server/routes/bildirimMerkezi');
const { diskFiksturuOlustur, ayriSunucuBaslat, ucOlc } = require('./hiz-fiksturu');

let sunucu;
let admin;
const subeEkle = () => db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Sube')").run().lastInsertRowid;
const urunEkle = (ad, fiyat) => db.prepare('INSERT INTO ilaclar (ad, alis_fiyati) VALUES (?, ?)').run(ad, fiyat).lastInsertRowid;
const stokYaz = (urun, sube, stok) => db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, ?)').run(urun, sube, stok);
const rapor = (ad, parametreler) => admin.get(`/api/raporlar/${ad}?${parametreler}`);

test.before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
});
test.after(() => sunucu?.kapat());

test('ölü stok şubeyi, son satış gününü, aktif partileri ve bağlı sermayeyi korur', async () => {
  const sube = subeEkle();
  const digerSube = subeEkle();
  const eski = urunEkle('Deneme Urun Eski', 12.34);
  const satilmamis = urunEkle('Deneme Urun Satilmamis', 1.25);
  const yeni = urunEkle('Deneme Urun Yeni', 20);
  const stoksuz = urunEkle('Deneme Urun Stoksuz', 15);
  stokYaz(eski, sube, 3);
  stokYaz(satilmamis, sube, 2);
  stokYaz(yeni, sube, 5);
  stokYaz(stoksuz, sube, 0);

  const satis = db.prepare('INSERT INTO satislar (sube_id, tarih) VALUES (?, ?) RETURNING id');
  const kalem = db.prepare('INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam) VALUES (?, ?, ?, 1, 20, 20)');
  const simdi = db.prepare("SELECT datetime('now') AS tarih").get().tarih;
  kalem.run(satis.get(sube, '2000-01-01 22:00:00').id, eski, 'Deneme Urun Eski');
  kalem.run(satis.get(sube, '1999-12-31 17:00:00').id, eski, 'Deneme Urun Eski');
  kalem.run(satis.get(digerSube, simdi).id, eski, 'Deneme Urun Eski');
  kalem.run(satis.get(sube, simdi).id, yeni, 'Deneme Urun Yeni');

  const parti = db.prepare('INSERT INTO ilac_partileri (ilac_id, sube_id, skt, giris_miktari, miktar) VALUES (?, ?, ?, 1, ?)');
  parti.run(eski, sube, '2030-01-03', 1);
  parti.run(eski, sube, '2030-01-02', 1);
  parti.run(eski, sube, '2030-01-01', 0);
  parti.run(eski, digerSube, '2029-01-01', 1);

  const sonuc = await rapor('olu-stok', `sube_id=${sube}&gun=90`);
  assert.equal(sonuc.status, 200);
  assert.deepEqual(sonuc.data, [
    {
      id: eski, ad: 'Deneme Urun Eski', kategori: null, urun_tipi: 'ilac', stok: 3, alis_fiyati: 12.34,
      bagli_sermaye: 37.02, son_satis: '2000-01-02', en_yakin_skt: '2030-01-02'
    },
    {
      id: satilmamis, ad: 'Deneme Urun Satilmamis', kategori: null, urun_tipi: 'ilac', stok: 2, alis_fiyati: 1.25,
      bagli_sermaye: 2.5, son_satis: 'Hic satilmadi', en_yakin_skt: '-'
    }
  ]);
});

test('5.000 ürün, 20.000 satış ve 60.000 kalemle ölü stok yanıtı iki saniyenin altında gelir', async (t) => {
  db.exec('BEGIN');
  let sube;
  try {
    sube = subeEkle();
    const urun = db.prepare('INSERT INTO ilaclar (ad, alis_fiyati) VALUES (?, 10)');
    const stok = db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, 3)');
    const satis = db.prepare('INSERT INTO satislar (sube_id, tarih) VALUES (?, ?)');
    const kalem = db.prepare('INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam) VALUES (?, ?, ?, 1, 20, 20)');
    const urunler = Array.from({ length: 5000 }, (_, i) => {
      const ad = `Deneme Urun ${i + 1}`;
      const id = urun.run(ad).lastInsertRowid;
      stok.run(id, sube);
      return { id, ad };
    });
    const { eski, yeni } = db.prepare("SELECT datetime('now', '-180 days') AS eski, datetime('now') AS yeni").get();
    for (let i = 0; i < 20000; i++) {
      const satisId = satis.run(sube, i < 10000 ? eski : yeni).lastInsertRowid;
      for (let k = 0; k < 3; k++) {
        const { id, ad } = urunler[(i * 3 + k) % 2000 + (i < 10000 ? 0 : 1000)];
        kalem.run(satisId, id, ad);
      }
    }
    db.exec('COMMIT');
  } catch (hata) {
    db.exec('ROLLBACK');
    throw hata;
  }

  const baslangic = performance.now();
  const sonuc = await rapor('olu-stok', `sube_id=${sube}`);
  const sure = performance.now() - baslangic;
  t.diagnostic(`Ölü stok HTTP yanıtı: ${sure.toFixed(0)} ms`);
  assert.equal(sonuc.status, 200);
  assert.equal(sonuc.data.length, 3000);
  assert.equal(sonuc.data.filter((r) => r.son_satis === 'Hic satilmadi').length, 2000);
  assert.ok(sure < 2000, `Ölü stok yanıtı ${sure.toFixed(0)} ms sürdü`);
});

test('diğer raporlar sonuçlarını tek sorguda ve ilişkili alt sorgusuz üretir', async (t) => {
  const sube = subeEkle();
  const digerSube = subeEkle();
  const urun = urunEkle('Deneme Urun Rapor', 5);
  stokYaz(urun, sube, 4);
  stokYaz(urun, digerSube, 12);
  db.prepare("UPDATE ilaclar SET recete_turu = 'kirmizi' WHERE id = ?").run(urun);
  const parti = db.prepare('INSERT INTO ilac_partileri (ilac_id, sube_id, skt, giris_miktari, miktar) VALUES (?, ?, ?, 1, ?)');
  parti.run(urun, sube, '2000-01-03', 1);
  parti.run(urun, sube, '2000-01-02', 0);
  parti.run(urun, digerSube, '2000-01-01', 1);

  const kullanici = db.prepare("SELECT id, ad_soyad FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
  const satisEkle = db.prepare(`INSERT INTO satislar
    (sube_id, kullanici_id, tarih, recete_no, doktor_adi, ara_toplam, indirim_tutari, toplam_tutar)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
  const ilk = satisEkle.run(sube, kullanici.id, '2000-01-03 10:00:00', 'D1', 'Deneme  Işık', 50, 10, 40).lastInsertRowid;
  satisEkle.run(sube, kullanici.id, '2000-01-04 10:00:00', 'D2', 'DENEME IŞIK', 20, 0, 20);
  satisEkle.run(digerSube, kullanici.id, '2000-01-05 10:00:00', 'D3', 'Deneme Işık', 100, 0, 100);
  const kalem = db.prepare(`INSERT INTO satis_kalemleri
    (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam, oneri)
    VALUES (?, ?, ?, ?, 10, 5, ?, ?)`);
  const ilkKalem = kalem.run(ilk, urun, 'Deneme Urun B', 3, 30, 1).lastInsertRowid;
  const ikinciKalem = kalem.run(ilk, urun, 'Deneme Urun A', 2, 20, 0).lastInsertRowid;

  const hareket = db.prepare('INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, ?, ?, ?, ?)');
  hareket.run(urun, sube, 'giris', 4, `Satış #${ilk}`);
  hareket.run(urun, sube, 'cikis', 1, `Satis #${ilk}x`);
  hareket.run(urun, sube, 'cikis', 1, `Satış #${ilk}`);
  hareket.run(urun, sube, 'cikis', 1, `Satis #${ilk}`);
  hareket.run(urun, sube, 'cikis', 1, 'Satis #0');

  const iade = db.prepare("INSERT INTO iadeler (satis_id, sube_id, toplam_tutar, odeme_tipi) VALUES (?, ?, ?, 'nakit')");
  const iadeId = iade.run(ilk, sube, 24).lastInsertRowid;
  const bosIadeId = iade.run(ilk, sube, 0).lastInsertRowid;
  const iadeKalemi = db.prepare('INSERT INTO iade_kalemleri (iade_id, satis_kalem_id, ilac_id, ilac_adi, adet, tutar) VALUES (?, ?, ?, ?, ?, ?)');
  iadeKalemi.run(iadeId, ikinciKalem, urun, 'Deneme Urun A', 2, 16);
  iadeKalemi.run(iadeId, ilkKalem, urun, 'Deneme Urun B', 1, 8);

  const kabul = db.prepare("INSERT INTO mal_kabulleri (sube_id, tarih) VALUES (?, '2000-01-03')").run(sube).lastInsertRowid;
  const digerKabul = db.prepare("INSERT INTO mal_kabulleri (sube_id, tarih) VALUES (?, '2000-01-04')").run(digerSube).lastInsertRowid;
  const kabulKalemi = db.prepare('INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet) VALUES (?, ?, 2, 1, ?, ?)');
  kabulKalemi.run(kabul, urun, 4, 4);
  kabulKalemi.run(kabul, urun, 6, 6);
  kabulKalemi.run(digerKabul, urun, 10, 10);

  const sorgular = [];
  const hazirla = baseDb.prepare;
  t.mock.method(baseDb, 'prepare', function (sql) {
    const ifade = hazirla.call(this, sql);
    if (!/\b(?:FROM|JOIN)\s+(?:ilaclar|ilac_partileri|ilac_stok|stok_hareketleri|satislar|satis_kalemleri|mal_kabulleri|mal_kabul_kalemleri|iadeler|iade_kalemleri)\b/i.test(sql)) return ifade;
    for (const yontem of ['all', 'get', 'iterate']) {
      const calistir = ifade[yontem].bind(ifade);
      ifade[yontem] = (...parametreler) => {
        sorgular.push({ sql, parametreler });
        return calistir(...parametreler);
      };
    }
    return ifade;
  });

  async function dogrula(ad, kontrol, secilenSube = sube) {
    await t.test(ad + ' / ' + secilenSube, async () => {
      sorgular.length = 0;
      const sonuc = await rapor(ad, `sube_id=${secilenSube}`);
      assert.equal(sonuc.status, 200);
      kontrol(sonuc.data);
      assert.equal(sorgular.length, 1, 'Rapor tek SQL ifadesi çalıştırmalı');
      const [{ sql, parametreler }] = sorgular;
      const plan = hazirla.call(baseDb, 'EXPLAIN QUERY PLAN ' + sql).all(...parametreler).map((r) => r.detail).join('\n');
      assert.doesNotMatch(plan, /CORRELATED/i);
    });
  }

  await dogrula('kritik-stok-skt', (rows) => {
    assert.deepEqual(rows.find((r) => r.id === urun), {
      id: urun, ad: 'Deneme Urun Rapor', kritik_stok: 10, stok: 4, skt: '2000-01-03'
    });
  });
  await dogrula('kritik-stok-skt', (rows) => {
    const satir = rows.find((r) => r.id === urun);
    assert.equal(satir.stok, 16);
    assert.equal(satir.skt, '2000-01-01');
  }, 'all');
  await dogrula('kontrollu-ilac', (rows) => {
    assert.deepEqual(rows.map(({ bakiye, recete_no }) => [bakiye, recete_no]), [
      [8, ''], [7, ''], [6, 'D1'], [5, 'D1'], [4, '']
    ]);
  });
  await dogrula('recete-defteri', (rows) => {
    assert.deepEqual(rows.map(({ sira, recete_no, ilaclar }) => [sira, recete_no, ilaclar]), [
      [1, 'D1', 'Deneme Urun B x3, Deneme Urun A x2'], [2, 'D2', '']
    ]);
  });
  await dogrula('doktor-bazinda', (rows) => {
    assert.deepEqual(rows, [{
      doktor: 'Deneme Işık', recete_sayisi: 2, ciro: 60,
      son_recete: '2000-01-04 10:00:00', en_cok_yazilan: 'Deneme Urun B (3), Deneme Urun A (2)'
    }]);
  });
  await dogrula('personel-performans', (rows) => {
    assert.deepEqual(rows, [{
      personel: kullanici.ad_soyad, rol: 'admin', satis_adedi: 2, toplam_ciro: 60, ortalama_sepet: 30,
      brut_kar: 15, oneri_adedi: 1, oneri_cirosu: 24, sepet_kalem: 1
    }]);
  });
  await dogrula('tedarikci-fiyat', (rows) => {
    assert.deepEqual(rows, [{
      ilac_id: urun, ilac_adi: 'Deneme Urun Rapor', tedarikci_id: null, tedarikci: 'Belirtilmemis',
      alim_sayisi: 2, toplam_adet: 6, ortalama_maliyet: 5, son_alim: '2000-01-03',
      son_maliyet: 6, en_ucuz: 'Evet', fark_yuzde: 0
    }]);
  });
  await dogrula('iadeler', (rows) => {
    assert.equal(rows.length, 2);
    assert.equal(rows.find((r) => r.id === iadeId).urunler, 'Deneme Urun A x2, Deneme Urun B x1');
    assert.equal(rows.find((r) => r.id === bosIadeId).urunler, null);
  });
});

test('yerelGunUtc yardımcıları saat farkı, artık yıl ve yıl geçişinde yarı açık UTC sınırı üretir', () => {
  const onceki = process.env.ECZANEM_SAAT_FARKI;
  try {
    process.env.ECZANEM_SAAT_FARKI = '3';
    assert.deepEqual(yerelGunUtcAraligi('2026-05-10'), {
      bas: '2026-05-09 21:00:00',
      bit: '2026-05-10 21:00:00'
    });
    assert.equal(yerelGunUtcBaslangic('2026-01-01'), '2025-12-31 21:00:00');
    assert.equal(yerelGunUtcBaslangic('2024-03-01', -1), '2024-02-28 21:00:00');
    assert.equal(yerelGunUtcBitis('2024-02-29'), '2024-02-29 21:00:00');
    assert.deepEqual(yerelGunUtcAraligi('2026-05-01', '2026-05-03'), {
      bas: '2026-04-30 21:00:00',
      bit: '2026-05-03 21:00:00'
    });

    process.env.ECZANEM_SAAT_FARKI = '-5';
    assert.deepEqual(yerelGunUtcAraligi('2026-05-10'), {
      bas: '2026-05-10 05:00:00',
      bit: '2026-05-11 05:00:00'
    });

    process.env.ECZANEM_SAAT_FARKI = '0';
    assert.deepEqual(yerelGunUtcAraligi('2026-05-10'), {
      bas: '2026-05-10 00:00:00',
      bit: '2026-05-11 00:00:00'
    });
    assert.equal(yerelGunUtcBitis('9999-12-31'), '+010000-01-01 00:00:00');

    assert.throws(() => yerelGunUtcBaslangic('2026-02-30'), RangeError);
    assert.throws(() => yerelGunUtcBitis('gecersiz'), RangeError);
  } finally {
    process.env.ECZANEM_SAAT_FARKI = onceki;
  }
});

test('panel ve gün sonu özeti gece yarısı, iade, şube ve tarih dizini planını korur', async (t) => {
  const sube = subeEkle();
  const digerSube = subeEkle();
  const urunA = db.prepare("INSERT INTO ilaclar (ad, kategori, alis_fiyati) VALUES ('Deneme Urun Gece A', 'Vitamin', 10)").run().lastInsertRowid;
  const urunB = db.prepare("INSERT INTO ilaclar (ad, kategori, alis_fiyati) VALUES ('Deneme Urun Gece B', 'Ağrı Kesici', 5)").run().lastInsertRowid;

  const bugun = yerelGun(0);
  const dun = yerelGun(-1);
  const gun13 = yerelGun(-13);
  const gun14 = yerelGun(-14);
  const gun30 = yerelGun(-30);
  const gun60 = yerelGun(-60);
  const fark = sqlSaatFarki();

  const satisEkle = db.prepare(
    "INSERT INTO satislar (sube_id, tarih, ara_toplam, toplam_tutar, odeme_tipi) VALUES (?, ?, ?, ?, 'nakit')"
  );
  const kalemEkle = db.prepare(
    'INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const iadeEkle = db.prepare(
    "INSERT INTO iadeler (satis_id, sube_id, tarih, toplam_tutar, odeme_tipi, stoga_alindi) VALUES (?, ?, ?, ?, 'nakit', 1)"
  );
  const iadeKalemEkle = db.prepare(
    'INSERT INTO iade_kalemleri (iade_id, satis_kalem_id, ilac_id, ilac_adi, adet, alis_fiyati, tutar) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );

  // UTC+3 gece yarisi siniri: 20:59:59 -> dun 23:59:59, 21:00:00 -> bugun 00:00:00
  const dunSonSaniye = yerelGunUtcBaslangic(bugun).replace('21:00:00', '20:59:59');
  const bugunIlkSaniye = yerelGunUtcBaslangic(bugun);
  const bugunOglen = bugun + ' 09:30:00'; // 12:30 yerel saat (saatlik = 12)
  const yarinIlkSaniye = yerelGunUtcBitis(bugun);

  const sDun = satisEkle.run(sube, dunSonSaniye, 80, 80).lastInsertRowid;
  kalemEkle.run(sDun, urunB, 'Deneme Urun Gece B', 2, 40, 5, 80);

  const sBugunGece = satisEkle.run(sube, bugunIlkSaniye, 100, 100).lastInsertRowid;
  const kBugunGece = kalemEkle.run(sBugunGece, urunA, 'Deneme Urun Gece A', 4, 25, 10, 100).lastInsertRowid;

  const sBugunOglen = satisEkle.run(sube, bugunOglen, 50, 50).lastInsertRowid;
  kalemEkle.run(sBugunOglen, urunB, 'Deneme Urun Gece B', 1, 50, 5, 50);

  // Yarin ilk saniyesi bugune girmemeli
  const sYarin = satisEkle.run(sube, yarinIlkSaniye, 500, 500).lastInsertRowid;
  kalemEkle.run(sYarin, urunA, 'Deneme Urun Gece A', 10, 50, 10, 500);

  // 13 gun once (dahil), 14 gun once (gunluk disinda), 30 gun once (onceki_30), 60 gun once (kategori disinda)
  const s13 = satisEkle.run(sube, yerelGunUtcBaslangic(gun13), 30, 30).lastInsertRowid;
  kalemEkle.run(s13, urunA, 'Deneme Urun Gece A', 1, 30, 10, 30);
  const s14 = satisEkle.run(sube, yerelGunUtcBaslangic(gun14), 40, 40).lastInsertRowid;
  kalemEkle.run(s14, urunA, 'Deneme Urun Gece A', 1, 40, 10, 40);
  const s30 = satisEkle.run(sube, yerelGunUtcBaslangic(gun30), 60, 60).lastInsertRowid;
  kalemEkle.run(s30, urunB, 'Deneme Urun Gece B', 2, 30, 5, 60);
  const s60 = satisEkle.run(sube, yerelGunUtcBaslangic(gun60), 999, 999).lastInsertRowid;
  kalemEkle.run(s60, urunB, 'Deneme Urun Gece B', 9, 111, 5, 999);

  // Diger sube satisi karismamali
  const sDiger = satisEkle.run(digerSube, bugunIlkSaniye, 777, 777).lastInsertRowid;
  kalemEkle.run(sDiger, urunA, 'Deneme Urun Gece A', 20, 38.85, 10, 777);

  // Gece yarisi iade siniri: bugun 00:00:00 yerel iade bugune yazilir, dun 23:59:59 yerel iade dunde kalir
  const iBugun = iadeEkle.run(sBugunGece, sube, bugunIlkSaniye, 25).lastInsertRowid;
  iadeKalemEkle.run(iBugun, kBugunGece, urunA, 'Deneme Urun Gece A', 1, 10, 25);
  iadeEkle.run(sDun, sube, dunSonSaniye, 40);
  iadeEkle.run(sDiger, digerSube, bugunIlkSaniye, 100);

  const sorgular = [];
  const hazirla = baseDb.prepare;
  t.mock.method(baseDb, 'prepare', function (sql) {
    const ifade = hazirla.call(this, sql);
    if (!/\b(?:FROM|JOIN)\s+satislar\b/i.test(sql)) return ifade;
    for (const yontem of ['all', 'get']) {
      const calistir = ifade[yontem].bind(ifade);
      ifade[yontem] = (...parametreler) => {
        sorgular.push({ sql, parametreler });
        return calistir(...parametreler);
      };
    }
    return ifade;
  });

  const oncekiSube = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get().sube_id;
  db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'admin'").run(sube);
  try {
    sorgular.length = 0;
    const panelRes = await admin.get('/api/satislar/panel-ozet');
    assert.equal(panelRes.status, 200);
    const panel = panelRes.data;

    // Referans date(tarih, '+3 hours') sorgulariyla birebir karsilastirma
    const refGunluk = hazirla.call(
      baseDb,
      'SELECT date(tarih, ?) AS gun, SUM(toplam_tutar) AS toplam, COUNT(*) AS adet FROM satislar WHERE sube_id = ? AND date(tarih, ?) >= ? GROUP BY gun'
    ).all(fark, sube, fark, gun13);
    const refGunMap = Object.fromEntries(refGunluk.map((r) => [r.gun, r]));
    for (const g of panel.gunluk) {
      const r = refGunMap[g.gun];
      assert.equal(g.toplam, r ? Math.round(r.toplam * 100) / 100 : 0, `gunluk ${g.gun} toplam`);
      assert.equal(g.adet, r ? r.adet : 0, `gunluk ${g.gun} adet`);
    }
    assert.equal(panel.gunluk.find((g) => g.gun === bugun).toplam, 150);
    assert.equal(panel.gunluk.find((g) => g.gun === dun).toplam, 80);
    assert.equal(panel.gunluk.find((g) => g.gun === gun13).toplam, 30);

    const refKat = hazirla.call(
      baseDb,
      `SELECT COALESCE(NULLIF(TRIM(i.kategori), ''), 'Diğer') AS kategori,
              ROUND(SUM(CASE WHEN date(sa.tarih, ?) >= ? THEN sk.ara_toplam ELSE 0 END), 2) AS son_30,
              ROUND(SUM(CASE WHEN date(sa.tarih, ?) < ? THEN sk.ara_toplam ELSE 0 END), 2) AS onceki_30
       FROM satis_kalemleri sk JOIN satislar sa ON sa.id = sk.satis_id JOIN ilaclar i ON i.id = sk.ilac_id
       WHERE sa.sube_id = ? AND date(sa.tarih, ?) >= ? GROUP BY 1 ORDER BY son_30 DESC, onceki_30 DESC`
    ).all(fark, yerelGun(-29), fark, yerelGun(-29), sube, fark, yerelGun(-59));
    assert.deepEqual(panel.kategoriler, refKat.map((r) => ({ ...r })));

    assert.equal(panel.saatlik.find((s) => s.saat === 12).toplam, 50);
    assert.equal(panel.saatlik.find((s) => s.saat === 12).adet, 1);

    const refAy = hazirla.call(
      baseDb,
      `SELECT strftime('%Y-%m', tarih, ?) AS ay, ROUND(SUM(toplam_tutar), 2) AS toplam, COUNT(*) AS adet
       FROM satislar WHERE sube_id = ? AND date(tarih, ?) BETWEEN ? AND date(?, 'start of month', '+1 month', '-1 day')
       GROUP BY ay ORDER BY ay`
    ).all(fark, sube, fark, panel.aylik[0].ay + '-01', bugun);
    assert.equal(panel.aylik.length, 12);
    assert.equal(panel.aylik.at(-1).ay, bugun.slice(0, 7));
    assert.deepEqual(panel.aylik.filter(({ adet }) => adet > 0), refAy.map((r) => ({ ...r })));
    const refYildiz = hazirla.call(
      baseDb,
      `SELECT sk.ilac_id, MAX(sk.ilac_adi) AS ad, i.kategori, SUM(sk.adet) AS adet, ROUND(SUM(sk.ara_toplam), 2) AS ciro
       FROM satis_kalemleri sk JOIN satislar sa ON sa.id = sk.satis_id LEFT JOIN ilaclar i ON i.id = sk.ilac_id
       WHERE sa.sube_id = ? AND date(sa.tarih, ?) >= ? GROUP BY sk.ilac_id ORDER BY adet DESC, ciro DESC LIMIT 1`
    ).get(sube, fark, yerelGun(-6));
    assert.deepEqual(panel.yildiz, { ...refYildiz });

    // panel-ozet tarih filtreli tum satislar sorgulari idx_satislar_sube_tarih dizininde tarih araligi kullanmali
    const tarihliPanelSorgulari = sorgular.filter(({ sql }) => /tarih\s*[<>]=?/i.test(sql));
    assert.ok(tarihliPanelSorgulari.length >= 16, `Tarih aralıklı sorgu sayısı beklenenden az: ${tarihliPanelSorgulari.length}`);
    for (const { sql, parametreler } of tarihliPanelSorgulari) {
      const plan = hazirla.call(baseDb, 'EXPLAIN QUERY PLAN ' + sql).all(...parametreler).map((r) => r.detail).join('\n');
      assert.match(plan, /idx_satislar_sube_tarih\s*\(sube_id=\?\s+AND\s+tarih[<>]/i, `Tarih dizini kullanılmadı:\n${sql}\n${plan}`);
    }

    // Gun sonu ozeti: gece yarisi, dun cirosu, en cok satanlar, iade muhasebesi ve dizin plani
    sorgular.length = 0;
    const gunSonu = ozetOlustur(sube, bugun);
    assert.equal(gunSonu.satis_adedi, 2);
    assert.equal(gunSonu.brut_hasilat, 150);
    assert.equal(gunSonu.iade_tutari, 25);
    assert.equal(gunSonu.net_hasilat, 125);
    assert.equal(gunSonu.dun_ciro, 80);
    assert.deepEqual(gunSonu.en_cok_satanlar.map((r) => ({ ...r })), [
      { ad: 'Deneme Urun Gece A', adet: 4, tutar: 100 },
      { ad: 'Deneme Urun Gece B', adet: 1, tutar: 50 }
    ]);
    const gunSonuTarihli = sorgular.filter(({ sql }) => /tarih\s*>=\s*\?\s+AND\s+(?:sa\.)?tarih\s*<\s*\?/i.test(sql));
    assert.equal(gunSonuTarihli.length, 2, 'gunSonuOzeti dun ve enCok sorgulari yari acik UTC siniri kullanmali');
    for (const { sql, parametreler } of gunSonuTarihli) {
      const plan = hazirla.call(baseDb, 'EXPLAIN QUERY PLAN ' + sql).all(...parametreler).map((r) => r.detail).join('\n');
      assert.match(plan, /idx_satislar_sube_tarih\s*\(sube_id=\?\s+AND\s+tarih>\?\s+AND\s+tarih<\?\)/i);
    }
    const muhasebeSorgulari = sorgular.filter(({ sql }) => /\b(?:SUM\(k\.alis_fiyati|SUM\(so\.tutar|SUM\(toplam_tutar\s*-|SUM\(hediye_ceki_tutari\)|SUM\(COALESCE\(sigorta_tutari|AS ciro)/i.test(sql)
      && /BETWEEN/i.test(sql));
    assert.equal(muhasebeSorgulari.length, 6);
    for (const { sql, parametreler } of muhasebeSorgulari) {
      const plan = hazirla.call(baseDb, 'EXPLAIN QUERY PLAN ' + sql).all(...parametreler).map((r) => r.detail).join('\n');
      assert.match(plan, /idx_satislar_sube_tarih \(sube_id=\? AND tarih[<>]/i, `Muhasebe tarih aralığını kullanmadı:\n${plan}`);
    }
  } finally {
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE kullanici_adi = 'admin'").run(oncekiSube);
  }
});

test('gün sonu uyarıları tam bildirim listesindeki uyarılarla eşleşir ve ilaç bitişi sorgusunu çalıştırmaz', (t) => {
  const sube = subeEkle();
  urunEkle('Deneme Urun Uyari', 10);
  const hazirla = baseDb.prepare;
  let bitisSorgulari = 0;
  t.mock.method(baseDb, 'prepare', function (sql) {
    if (sql.includes('i.kutu_gun > 0')) bitisSorgulari++;
    return hazirla.call(this, sql);
  });

  const { ogeler } = bildirimOgeleri({ sube_id: sube, rol: 'admin' });
  assert.equal(bitisSorgulari, 1);
  const beklenen = ogeler.filter(({ seviye }) => seviye === 'danger' || seviye === 'warn')
    .map(({ baslik, sayi, seviye }) => ({ baslik, sayi, seviye }));
  assert.ok(beklenen.some(({ baslik }) => baslik === 'Kritik stok'));
  bitisSorgulari = 0;

  const { dikkat } = ozetOlustur(sube, yerelGun());
  assert.deepEqual(dikkat, beklenen);
  assert.equal(bitisSorgulari, 0);
});

test('gün sonu muhasebesi UTC ISO kayıtlarını ve gece yarısındaki kasa ayrımını korur', () => {
  const sube = subeEkle();
  const satisEkle = db.prepare("INSERT INTO satislar (sube_id, tarih, toplam_tutar, odeme_tipi) VALUES (?, ?, ?, 'nakit')");
  satisEkle.run(sube, '2026-05-09T21:00:00Z', 20);
  satisEkle.run(sube, '2026-05-10T20:59:59Z', 30);
  satisEkle.run(sube, '2026-05-10T21:00:00Z', 40);
  satisEkle.run(sube, '2026-05-09T20:59:59Z', 50);
  const { satis_adedi, brut_hasilat, kasa } = ozetOlustur(sube, '2026-05-10');
  assert.equal(satis_adedi, 2);
  assert.equal(brut_hasilat, 50);
  assert.equal(kasa.nakit, 50);
});

test('satış listesi yerel günün son saniyesindeki ISO zaman damgasını döndürür', async () => {
  const tarih = '2026-05-10';
  const { sube_id: sube } = db.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
  const { lastInsertRowid: satisId } = db.prepare(
    "INSERT INTO satislar (sube_id, tarih) VALUES (?, '2026-05-10T20:59:59Z')"
  ).run(sube);
  const yanit = await admin.get(`/api/satislar?baslangic=${tarih}&bitis=${tarih}`);
  assert.equal(yanit.status, 200);
  assert.ok(yanit.data.some(({ id }) => id === satisId));
});

test('gün sonu özeti SQLite takviminin son gününde en çok satanları döndürür', () => {
  const onceki = process.env.ECZANEM_SAAT_FARKI;
  process.env.ECZANEM_SAAT_FARKI = '0';
  try {
    const sube = subeEkle();
    const urun = urunEkle('Deneme Urun Takvim', 10);
    const satis = db.prepare("INSERT INTO satislar (sube_id, tarih, toplam_tutar) VALUES (?, '9999-12-31 23:59:59', 20)").run(sube);
    db.prepare(
      'INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, ara_toplam) VALUES (?, ?, ?, 1, 20, 20)'
    ).run(satis.lastInsertRowid, urun, 'Deneme Urun Takvim');
    const ozet = ozetOlustur(sube, '9999-12-31');
    assert.equal(ozet.brut_hasilat, 20);
    assert.deepEqual(ozet.en_cok_satanlar.map((r) => ({ ...r })), [{ ad: 'Deneme Urun Takvim', adet: 1, tutar: 20 }]);
  } finally {
    process.env.ECZANEM_SAAT_FARKI = onceki;
  }
});

test('disk fikstüründe panel ve gün sonu gecikmesini eşzamanlı kasa yoklamasıyla ölçer', { timeout: 240000 }, async (t) => {
  const fikstur = await diskFiksturuOlustur();
  let olcumSunucusu;
  t.after(async () => {
    try {
      await olcumSunucusu?.kapat();
    } finally {
      fikstur.temizle();
    }
  });
  olcumSunucusu = await ayriSunucuBaslat({ dbYolu: fikstur.dbYolu });
  const panelYolu = '/api/satislar/panel-ozet';
  const ozet = ({ ortanca, p95 }) => `${ortanca.toFixed(1)} / ${p95.toFixed(1)} ms`;
  const olcumler = new Map();
  for (const yol of [panelYolu, '/api/gun-sonu/onizleme']) {
    const olcum = await ucOlc({
      base: olcumSunucusu.base,
      cerez: olcumSunucusu.cerez,
      kotaSifirla: olcumSunucusu.kotaSifirla,
      yol,
      tekrar: 20,
      isinma: 1
    });
    assert.equal(olcum.basari, 20, JSON.stringify(olcum.hatalar));
    assert.ok(olcum.probe.n >= 20 && !olcum.probe.olculmedi, 'Kasa yoklaması için 20 geçerli ölçüm gerekli');
    t.diagnostic(`${yol} (n=20), HTTP ${ozet(olcum.http)}, yoklama ${ozet(olcum.probe)}`);
    olcumler.set(yol, olcum);
  }

  // HTTP ölçümü işçiyi kullanır. Aynı sorguları fikstürde gerçek parametreleriyle EXPLAIN et.
  const baglanti = new DatabaseSync(fikstur.dbYolu, { readOnly: true });
  try {
    const { sube_id: subeId } = baglanti.prepare("SELECT sube_id FROM kullanicilar WHERE kullanici_adi = 'admin'").get();
    const plan = new Set();
    panelOzeti({
      prepare(sql) {
        const ifade = baglanti.prepare(sql);
        const aciklama = baglanti.prepare(`EXPLAIN QUERY PLAN ${sql}`);
        const calistir = (yontem, parametreler) => {
          for (const { detail } of aciklama.all(...parametreler)) plan.add(detail);
          return ifade[yontem](...parametreler);
        };
        return { get: (...p) => calistir('get', p), all: (...p) => calistir('all', p) };
      }
    }, { subeId });
    const ayrintilar = [...plan].join('\n');
    assert.match(ayrintilar, /idx_satislar_sube_tarih \(sube_id=\? AND tarih>\? AND tarih<\?\)/);
    assert.match(ayrintilar, /SEARCH sk USING COVERING INDEX idx_satis_kalemleri_satis_ilac_tutar \(satis_id=\?\)/);
  } finally {
    baglanti.close();
  }
  // Paket 01 gibi mutlak bütçeyi fiziksel performans koşusunda uygula.
  if (process.env.ECZAM_HIZ_MUTLAK === '1') {
    for (const [yol, butce] of [[panelYolu, 180], ['/api/gun-sonu/onizleme', 350]]) {
      const { http, probe } = olcumler.get(yol);
      assert.ok(http.p95 <= butce, `${yol} HTTP ${ozet(http)}`);
      assert.ok(probe.p95 <= 100, `${yol} kasa yoklaması ${ozet(probe)}`);
    }
  }
});
