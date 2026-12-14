const test = require('node:test');
const assert = require('node:assert/strict');

process.env.ECZANEM_SAAT_FARKI = '3';
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, baseDb } = require('../server/db');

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
