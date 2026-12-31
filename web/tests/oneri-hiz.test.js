const assert = require('node:assert/strict');
const test = require('node:test');

process.env.ECZANEM_SAAT_FARKI = '3';
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, baseDb } = require('../server/db');
const { yerelGun } = require('../server/zaman');

const adresler = [
  '/api/oneriler',
  '/api/siparisler/stok-yeterlilik',
  '/api/siparisler/oneriler',
  '/api/siparisler/oneri',
  '/api/transferler/oneri',
  '/api/siparisler/mevsimsel',
  '/api/stok-analizi',
  '/api/stok-analizi/ozet',
  '/api/hedefler'
];

let sunucu;
let admin;
test.before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
  db.exec('DELETE FROM ilaclar');
  db.prepare("UPDATE subeler SET ad = 'Deneme Merkez' WHERE id = 1").run();
});
test.after(() => sunucu?.kapat());

function satisYazicilari() {
  return {
    satis: db.prepare('INSERT INTO satislar (sube_id, tarih, toplam_tutar) VALUES (?, ?, ?)'),
    kalem: db.prepare(`INSERT INTO satis_kalemleri
      (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam)
      VALUES (?, ?, ?, ?, 10, 4, ?)`)
  };
}

test('öneri ve analiz adresleri küçük veride önceki sonuçlarını korur', async () => {
  const { satis, kalem } = satisYazicilari();
  const sube = db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Sube')").run().lastInsertRowid;
  const urun = db.prepare('INSERT INTO ilaclar (ad, kategori, kritik_stok, alis_fiyati, satis_fiyati) VALUES (?, ?, 3, 4, 10)');
  const a = urun.run('Deneme Urun A', 'Deneme Kategori').lastInsertRowid;
  const b = urun.run('Deneme Urun B', null).lastInsertRowid;
  const c = urun.run('Deneme Urun C', null).lastInsertRowid;
  const stok = db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, ?)');
  stok.run(a, 1, 1);
  stok.run(a, sube, 30);
  stok.run(b, 1, 8);
  stok.run(c, 1, 0);
  const parti = db.prepare('INSERT INTO ilac_partileri (ilac_id, sube_id, skt, giris_miktari, miktar) VALUES (?, ?, ?, ?, ?)');
  const partiId = parti.run(b, 1, yerelGun(10), 8, 8).lastInsertRowid;
  parti.run(a, sube, yerelGun(100), 30, 30);

  function satisEkle(subeId, gun, ilacId, ad, adet) {
    const satisId = satis.run(subeId, yerelGun(gun) + ' 12:00:00', adet * 10).lastInsertRowid;
    return [satisId, kalem.run(satisId, ilacId, ad, adet, adet * 10).lastInsertRowid];
  }
  const [satisId, kalemId] = satisEkle(1, -2, a, 'Deneme Urun A', 32);
  satisEkle(1, -45, a, 'Deneme Urun A', 12);
  satisEkle(1, -374, a, 'Deneme Urun A', 6);
  satisEkle(1, -360, a, 'Deneme Urun A', 13);
  satisEkle(sube, -1, a, 'Deneme Urun A', 1);
  const [cSatis, cKalem] = satisEkle(1, -3, c, 'Deneme Urun C', 1);
  const iade = db.prepare("INSERT INTO iadeler (satis_id, sube_id, toplam_tutar, odeme_tipi, stoga_alindi, tarih) VALUES (?, ?, ?, 'nakit', ?, ?)");
  const iadeKalemi = db.prepare('INSERT INTO iade_kalemleri (iade_id, satis_kalem_id, ilac_id, ilac_adi, adet, tutar, alis_fiyati) VALUES (?, ?, ?, ?, ?, ?, 4)');
  const iadeTarihi = yerelGun(-1) + ' 12:00:00';
  iadeKalemi.run(iade.run(satisId, 1, 20, 1, iadeTarihi).lastInsertRowid, kalemId, a, 'Deneme Urun A', 2, 20);
  iadeKalemi.run(iade.run(satisId, 1, 40, 0, iadeTarihi).lastInsertRowid, kalemId, a, 'Deneme Urun A', 4, 40);
  iadeKalemi.run(iade.run(cSatis, 1, 20, 1, iadeTarihi).lastInsertRowid, cKalem, c, 'Deneme Urun C', 2, 20);

  const depo = db.prepare('INSERT INTO tedarikciler (firma_adi) VALUES (?)');
  const depoA = depo.run('Deneme Depo A').lastInsertRowid;
  const depoB = depo.run('Deneme Depo B').lastInsertRowid;
  const kabul = db.prepare('INSERT INTO mal_kabulleri (sube_id, tedarikci_id, tarih) VALUES (?, ?, ?)');
  const kabulKalemi = db.prepare(`INSERT INTO mal_kabul_kalemleri
    (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet) VALUES (?, ?, 10, ?, ?, ?)`);
  kabulKalemi.run(kabul.run(1, depoA, iadeTarihi).lastInsertRowid, a, 10, 6, 3);
  kabulKalemi.run(kabul.run(1, depoB, iadeTarihi).lastInsertRowid, a, 0, 4, 4);
  kabulKalemi.run(kabul.run(sube, depoB, iadeTarihi).lastInsertRowid, a, 0, 1, 1);
  db.prepare('INSERT INTO satis_hedefleri (sube_id, ay, hedef_tutar) VALUES (1, ?, 1000)').run(yerelGun().slice(0, 7));

  // Beklenen yanıtlar sunucu sorguları değiştirilmeden önce alındı; stok analizinin tutarları iadeler düşülerek elle hesaplandı.
  // A: 32 satış − 6 iade = 26 adet; 320 − 60 = 260 ciro; maliyet 128 − stoğa dönen 2 × 4 = 120; kâr 140.
  // C: 10 − 20 = −10 ciro; maliyet 4 − 8 = −4; kâr −6.
  const tarih = yerelGun();
  const satisDahaOnce = (ilac_id, ad, stok) => ({
    ilac_id, ad, barkod: null, kritik_stok: 3, alis_fiyati: 4, stok, son_satis: 0, gunluk_ortalama: 0, yetecek_gun: null
  });
  const yeterlilikA = { ...satisDahaOnce(a, 'Deneme Urun A', 1), son_satis: 30, gunluk_ortalama: 1, yetecek_gun: 1 };
  const yeterlilikC = satisDahaOnce(c, 'Deneme Urun C', 0);
  const ay = Number(yerelGun(16).slice(5, 7));
  const sezonlar = [
    ['Soğuk algınlığı ve grip', [11, 12, 1, 2]],
    ['Bahar alerjisi', [3, 4, 5]],
    ['Güneş ve sinek mevsimi', [5, 6, 7, 8]],
    ['Yaz ishali ve sıvı kaybı', [6, 7, 8]],
    ['Okul dönemi ve bağışıklık', [9, 10]]
  ];
  const analizOzet = { gun: 30, bitecek: 1, skt_riskli: 1, skt_risk_deger: 32, satmayan: 1, satmayan_deger: 32 };
  const skt = yerelGun(10);
  const analizGrupA = { ad: 'Deneme Kategori', urun: 1, adet: 26, ciro: 260, kar: 140, maliyeti_eksik: 0, stok_degeri: 4, satmayan: 0, satmayan_deger: 0, bitecek: 1, skt_risk_deger: 0 };
  const analizGrupB = { ad: 'Kategorisiz', urun: 2, adet: 0, ciro: -10, kar: -6, maliyeti_eksik: 0, stok_degeri: 32, satmayan: 1, satmayan_deger: 32, bitecek: 0, skt_risk_deger: 32 };
  const [yil, ayNo, gunNo] = tarih.split('-').map(Number);
  const aydakiGun = new Date(Date.UTC(yil, ayNo, 0)).getUTCDate();
  const kalan_gun = aydakiGun - gunNo + 1;
  const hedefAyCirosu = new Map();
  // Geçen yılın satışları da ay sonuna doğru 12 aylık listeye girer
  for (const [gun, tutar] of [[-2, 320], [-45, 120], [-374, 60], [-360, 130], [-3, 10], [-1, -80]]) {
    const ayAnahtari = yerelGun(gun).slice(0, 7);
    hedefAyCirosu.set(ayAnahtari, (hedefAyCirosu.get(ayAnahtari) || 0) + tutar);
  }
  const gerceklesen = hedefAyCirosu.get(tarih.slice(0, 7)) || 0;
  const beklenen = [
    {
      tarih,
      mesajlar: [
        { tur: 'stok', onem: 'yuksek', metin: '1 ürünün stoğu 5 günden az yetecek', hedef: 'siparis' },
        { tur: 'skt', onem: 'orta', metin: '1 partide SKT öncesi satılamayacak stok var (olası zarar 32 ₺)', hedef: 'skt' },
        { tur: 'olu_stok', onem: 'dusuk', metin: '1 ürün 90 gündür satılmadı (bağlı sermaye 32 ₺)', hedef: 'olu_stok' }
      ],
      bitmek_uzere: [{ ilac_id: a, ad: 'Deneme Urun A', stok: 1, yetecek_gun: 1, gunluk_ortalama: 1, onerilen_adet: 29, durum: 'yarin_biter' }],
      bitmek_uzere_toplam: 1,
      skt_indirim: [{ parti_id: partiId, ilac_id: b, ad: 'Deneme Urun B', parti_no: null, skt, kalan_gun: 10, miktar: 8,
        satis_fiyati: 10, receteli: 0, tur: 'yaklasan', fazla: 8, onerilen_indirim: 30, indirimli_fiyat: 7, tahmini_zarar: 32, kampanya_var: 0 }],
      skt_indirim_toplam: 1,
      olu_stok: { gun: 90, adet: 1, bagli_sermaye: 32, ilk: [{ ilac_id: b, ad: 'Deneme Urun B', stok: 8, bagli_sermaye: 32 }] },
      gun_sonu: { tarih, satis_adedi: 0, ciro: 0, kar: 0, maliyeti_eksik: 0, dun_ciro: -80, en_cok_satan: null } // dün yalnız iade: 20 + 40 + 20
    },
    [yeterlilikA, satisDahaOnce(b, 'Deneme Urun B', 8), yeterlilikC],
    [{ ...yeterlilikA, neden: 'kritik_stok', onerilen_adet: 29 }, { ...yeterlilikC, neden: 'kritik_stok', onerilen_adet: 6 }],
    { gun: 7, gruplar: [{ tedarikci_id: depoA, tedarikci: 'Deneme Depo A', tutar: 174, kalemler: [
      { ilac_id: a, ad: 'Deneme Urun A', stok: 1, yetecek_gun: 1, gunluk_ortalama: 1, yolda: 0, istenen_adet: 29,
        tahmini_birim_fiyat: 6, alternatifler: [{ tedarikci: 'Deneme Depo B', maliyet: 4, fark_yuzde: 33.3 }] }
    ] }] },
    [{ kaynak_sube_id: sube, kaynak_sube: 'Deneme Sube', hedef_sube_id: 1, hedef_sube: 'Deneme Merkez', kalemler: [
      { ilac_id: a, ad: 'Deneme Urun A', adet: 13, hedef_gun: 1, kaynak_gun: 900, en_yakin_skt: yerelGun(100) }
    ] }],
    { gun: 30, ay, pencereler: { son: [yerelGun(-29), yerelGun(1)], gy_onceki: [yerelGun(-394), yerelGun(-364)],
      gy_sonraki: [yerelGun(-364), yerelGun(-334)] }, sezonlar: sezonlar.filter(([, aylar]) => aylar.includes(ay)).map(([ad]) => ad),
    kategoriler: [{ kategori: 'Deneme Kategori', once: 6, sonra: 13, degisim: 116.7 }],
    urunler: [
      { id: a, ad: 'Deneme Urun A', kategori: 'Deneme Kategori', stok: 1, son_satis: 32, gecen_yil_onceki: 6, gecen_yil_sonraki: 13,
        carpan: 2, tahmin: 64, oneri: 63, kaynak: 'gecen_yil', sezon: null },
      { id: c, ad: 'Deneme Urun C', kategori: null, stok: 0, son_satis: 1, gecen_yil_onceki: 0, gecen_yil_sonraki: 0,
        carpan: 1, tahmin: 1, oneri: 1, kaynak: null, sezon: null }
    ] },
    {
      ozet: { ...analizOzet, urun: 3, stok_degeri: 36, ciro: 250, kar: 134, maliyeti_eksik: 0, satilan_adet: 26, gecen_yil_satilan: 6,
        gecen_yil_yuksek: 0, cok_satan: 1, yavas: 0, miadi_gecmis: 0, ilk10_pay: 100 },
      urunler: [
        { id: a, ad: 'Deneme Urun A', barkod: null, kategori: 'Deneme Kategori', stok: 1, alis_fiyati: 4, stok_degeri: 4,
          adet: 26, onceki_adet: 12, degisim: 117, gecen_yil_adet: 6, gecen_yil_degisim: 333, ciro: 260, kar: 140,
          gunluk: 0.87, yetecek_gun: 1, son_satis: yerelGun(-2), satilmayan_gun: 2, en_yakin_skt: null, skt_risk_adet: 0,
          skt_risk_deger: 0, miadi_gecmis: 0, abc: 'A', sira: 1, etiketler: ['bitecek', 'cok_satan', 'yukselen'], tedarikci: 'Deneme Depo B' },
        { id: b, ad: 'Deneme Urun B', barkod: null, kategori: null, stok: 8, alis_fiyati: 4, stok_degeri: 32,
          adet: 0, onceki_adet: 0, degisim: null, gecen_yil_adet: 0, gecen_yil_degisim: null, ciro: 0, kar: 0, gunluk: 0,
          yetecek_gun: null, son_satis: null, satilmayan_gun: null, en_yakin_skt: skt, skt_risk_adet: 8, skt_risk_deger: 32,
          miadi_gecmis: 0, abc: '-', etiketler: ['skt_riskli', 'satmayan'], tedarikci: null },
        { id: c, ad: 'Deneme Urun C', barkod: null, kategori: null, stok: 0, alis_fiyati: 4, stok_degeri: 0,
          adet: 0, onceki_adet: 0, degisim: null, gecen_yil_adet: 0, gecen_yil_degisim: null, ciro: -10, kar: -6, gunluk: 0,
          yetecek_gun: null, son_satis: yerelGun(-3), satilmayan_gun: 3, en_yakin_skt: null, skt_risk_adet: 0, skt_risk_deger: 0,
          miadi_gecmis: 0, abc: '-', etiketler: [], tedarikci: null }
      ],
      skt: [{ ilac_id: b, ad: 'Deneme Urun B', parti_no: null, skt, kalan_gun: 10, miktar: 8, satilabilir: 0, risk: 8,
        risk_deger: 32, oneri: 'Satış hızıyla yetişmez: depoya iade, şube transferi ya da indirim' }],
      kategoriler: [analizGrupA, analizGrupB],
      tedarikciler: [{ ...analizGrupA, ad: 'Deneme Depo B' }, { ...analizGrupB, ad: 'Alım kaydı yok' }],
      esikler: { bitecek: 7, yavas: 180, skt_ufuk: 180 },
      donemler: [30, 60, 90, 180, 365],
      etiket_adlari: { cok_satan: 'Çok satan', satmayan: 'Satmayan', bitecek: 'Bitecek', tukendi: 'Tükendi', yavas: 'Yavaş gidiyor',
        skt_riskli: 'SKT riski', miadi_gecmis: 'Miadı geçmiş', yukselen: 'Satışı artıyor', dusen: 'Satışı düşüyor', gecen_yil_yuksek: 'Geçen yıl daha çok' }
    },
    { ...analizOzet, skt_ufuk: 180 },
    Array.from({ length: 12 }, (_, i) => {
      const ay = new Date(Date.UTC(yil, ayNo - 1 - i, 1)).toISOString().slice(0, 7);
      if (i) return { ay, hedef: null, gerceklesen: hedefAyCirosu.get(ay) || 0, kalan_gun: 0 };
      return { ay, hedef: 1000, gerceklesen, kalan_gun, yuzde: gerceklesen / 10, kalan_tutar: 1000 - gerceklesen,
        gunluk_gereken: Math.round((1000 - gerceklesen) / kalan_gun * 100) / 100,
        ay_sonu_tahmini: Math.round(gerceklesen / gunNo * aydakiGun * 100) / 100 };
    })
  ];
  for (const [i, adres] of adresler.entries()) {
    const sonuc = await admin.get(adres);
    assert.equal(sonuc.status, 200, adres);
    assert.deepEqual(sonuc.data, beklenen[i], adres);
  }
});

test('5.000 ürün, 20.000 satış ve 60.000 kalemle tüm adresler iki saniyenin altında yanıt verir', async (t) => {
  db.exec('BEGIN');
  try {
    const { satis, kalem } = satisYazicilari();
    const urun = db.prepare('INSERT INTO ilaclar (ad, alis_fiyati) VALUES (?, 4)');
    const stok = db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, ?)');
    const urunler = Array.from({ length: 5000 }, (_, i) => {
      const ad = `Deneme Urun ${i + 1}`;
      const id = urun.run(ad).lastInsertRowid;
      stok.run(id, i % 3);
      return { id, ad };
    });
    const { eski, yeni } = db.prepare("SELECT datetime('now', '-120 days') AS eski, datetime('now', '-2 days') AS yeni").get();
    for (let i = 0; i < 20000; i++) {
      const satisId = satis.run(1, i % 4 === 0 ? eski : yeni, 90).lastInsertRowid;
      for (let k = 0; k < 3; k++) {
        const { id, ad } = urunler[(i * 3 + k) % 4500];
        kalem.run(satisId, id, ad, 3, 30);
      }
    }
    db.exec('COMMIT');
  } catch (hata) {
    db.exec('ROLLBACK');
    throw hata;
  }

  const hazirla = baseDb.prepare;
  let sorgular;
  t.mock.method(baseDb, 'prepare', function (sql) {
    const ifade = hazirla.call(this, sql);
    if (!/\b(?:FROM|JOIN)\s+(?:satislar|satis_kalemleri|iade_kalemleri|mal_kabul_kalemleri)\b/i.test(sql)) return ifade;
    for (const yontem of ['all', 'get']) {
      const calistir = ifade[yontem].bind(ifade);
      ifade[yontem] = (...parametreler) => {
        if (!sorgular.has(sql)) {
          const plan = hazirla.call(this, 'EXPLAIN QUERY PLAN ' + sql).all(...parametreler);
          sorgular.set(sql, { plan: plan.map((r) => r.detail).join('\n'), adet: 0 });
        }
        sorgular.get(sql).adet++;
        return calistir(...parametreler);
      };
    }
    return ifade;
  });

  const subeSayisi = db.prepare('SELECT COUNT(*) AS n FROM subeler').get().n;
  // Önerilerde stok, ölü stok ve dört gün sonu sorgusu.
  const topluSorguSinirlari = [6, 1, 1, 2, subeSayisi, 1, 8, 8, 1];
  for (const [i, adres] of adresler.entries()) {
    await t.test(adres, async (alt) => {
      sorgular = new Map();
      const baslangic = performance.now();
      const sonuc = await admin.get(adres);
      const sure = performance.now() - baslangic;
      alt.diagnostic(`${sure.toFixed(0)} ms`);
      assert.equal(sonuc.status, 200);
      assert.ok(sorgular.size, 'Satış veya alım sorgusu izlenmeli');
      for (const { plan } of sorgular.values()) {
        assert.doesNotMatch(plan, /CORRELATED/i);
      }
      const sorguSayisi = [...sorgular.values()].reduce((adet, sorgu) => adet + sorgu.adet, 0);
      assert.ok(sorguSayisi <= topluSorguSinirlari[i], `${adres} için ${sorguSayisi} sorgu çalıştı`);
      assert.ok(sure < 2000, `${adres} yanıtı ${sure.toFixed(0)} ms sürdü`);
    });
  }
});
