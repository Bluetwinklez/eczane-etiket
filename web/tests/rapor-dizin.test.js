const test = require('node:test');
const assert = require('node:assert/strict');

process.env.ECZANEM_SAAT_FARKI = '3';
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, baseDb } = require('../server/db');
const { sqlYerelGun, sqlDizinliYerelGunAraligi } = require('../server/zaman');

let sunucu;
let admin;
const subeEkle = () => db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Sube Dizin')").run().lastInsertRowid;
const rapor = (ad, parametreler) => admin.get(`/api/raporlar/${ad}?${parametreler}`);

test.before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
});
test.after(() => sunucu?.kapat());

test('sqlDizinliYerelGunAraligi tek ve iki uçlu aralıklarda sqlYerelGun ile aynı satırları verir', () => {
  const onceki = process.env.ECZANEM_SAAT_FARKI;
  db.exec('CREATE TEMP TABLE IF NOT EXISTS _zaman_test (id INTEGER PRIMARY KEY, tarih TEXT)');
  try {
    db.exec('DELETE FROM _zaman_test');
    const ekle = db.prepare('INSERT INTO _zaman_test (tarih) VALUES (?)');
    const ornekler = [
      '2026-05-09 20:59:59',
      '2026-05-09 21:00:00',
      '2026-05-10 04:59:59',
      '2026-05-10 05:00:00',
      '2026-05-10 20:59:59',
      '2026-05-10 21:00:00',
      '2026-05-10T23:59:59+03:00',
      '2026-05-11T00:00:00+03:00',
      '2026-05-11T20:59:59Z',
      '2026-05-11T21:00:00Z',
      '9999-12-31 23:59:59',
      null
    ];
    for (const t of ornekler) ekle.run(t);

    assert.throws(() => sqlDizinliYerelGunAraligi('tarih', { bas: false, bit: false }), RangeError);

    for (const fark of ['3', '0', '-5']) {
      process.env.ECZANEM_SAAT_FARKI = fark;
      const gunSql = sqlYerelGun('tarih');

      const bas = '2026-05-10';
      const bit = '2026-05-11';
      assert.deepEqual(
        db.prepare(`SELECT id FROM _zaman_test WHERE ${sqlDizinliYerelGunAraligi('tarih')} ORDER BY id`).all(bas, bit, bas, bit),
        db.prepare(`SELECT id FROM _zaman_test WHERE ${gunSql} BETWEEN ? AND ? ORDER BY id`).all(bas, bit)
      );
      assert.deepEqual(
        db.prepare(`SELECT id FROM _zaman_test WHERE ${sqlDizinliYerelGunAraligi('tarih', { bas: true, bit: false })} ORDER BY id`).all(bas, bas),
        db.prepare(`SELECT id FROM _zaman_test WHERE ${gunSql} >= ? ORDER BY id`).all(bas)
      );
      assert.deepEqual(
        db.prepare(`SELECT id FROM _zaman_test WHERE ${sqlDizinliYerelGunAraligi('tarih', { bas: false, bit: true })} ORDER BY id`).all(bit, bit),
        db.prepare(`SELECT id FROM _zaman_test WHERE ${gunSql} <= ? ORDER BY id`).all(bit)
      );
    }
  } finally {
    process.env.ECZANEM_SAAT_FARKI = onceki;
    db.exec('DROP TABLE IF EXISTS _zaman_test');
  }
});

test('gece yarısı öncesi ve sonrası kayıtlar başlangıç, bitiş ve aralık süzgecinde doğru güne düşer', async () => {
  const sube = subeEkle();
  const urun = db.prepare("INSERT INTO ilaclar (ad, alis_fiyati, recete_turu) VALUES ('Deneme Kontrollu Dizin', 10, 'kirmizi')").run().lastInsertRowid;
  const tedarikci = db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Deneme Depo Dizin')").run().lastInsertRowid;

  // UTC+3 yerel gece yarisi: 20:59:59 -> onceki gun 23:59:59, 21:00:00 -> yeni gun 00:00:00
  const kayitlar = [
    { tarih: '2026-05-09 20:59:59', gun: '2026-05-09', tutar: 10 },
    { tarih: '2026-05-09 21:00:00', gun: '2026-05-10', tutar: 20 },
    { tarih: '2026-05-10 20:59:59', gun: '2026-05-10', tutar: 30 },
    { tarih: '2026-05-10 21:00:00', gun: '2026-05-11', tutar: 40 },
    { tarih: '2026-05-11T20:59:59Z', gun: '2026-05-11', tutar: 50 },
    { tarih: '2026-05-11T21:00:00Z', gun: '2026-05-12', tutar: 60 }
  ];

  const satisEkle = db.prepare("INSERT INTO satislar (sube_id, tarih, ara_toplam, toplam_tutar, odeme_tipi) VALUES (?, ?, ?, ?, 'nakit')");
  const iadeEkle = db.prepare("INSERT INTO iadeler (satis_id, sube_id, toplam_tutar, odeme_tipi, tarih) VALUES (?, ?, ?, 'nakit', ?)");
  const hareketEkle = db.prepare("INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama, tarih) VALUES (?, ?, 'giris', ?, ?, ?)");
  const kabulEkle = db.prepare('INSERT INTO mal_kabulleri (sube_id, tedarikci_id, tarih) VALUES (?, ?, ?)');
  const kabulKalemEkle = db.prepare('INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet) VALUES (?, ?, 1, 0, ?, ?)');

  for (const k of kayitlar) {
    const satisId = satisEkle.run(sube, k.tarih, k.tutar, k.tutar).lastInsertRowid;
    iadeEkle.run(satisId, sube, k.tutar, k.tarih);
    hareketEkle.run(urun, sube, 1, `Giris ${k.gun}`, k.tarih);
    const kabulId = kabulEkle.run(sube, tedarikci, k.tarih).lastInsertRowid;
    kabulKalemEkle.run(kabulId, urun, k.tutar, k.tutar);
  }

  // Her satış kendi gününde tamamen iade edildi: ciro 0, satış ve iade tutarı doğru güne düşer
  const beklenenGunler = {
    baslangic: [
      { donem: '2026-05-12', satis_adedi: 1, satis_tutari: 60, iade_tutari: 60, toplam_ciro: 0 },
      { donem: '2026-05-11', satis_adedi: 2, satis_tutari: 90, iade_tutari: 90, toplam_ciro: 0 }
    ],
    bitis: [
      { donem: '2026-05-10', satis_adedi: 2, satis_tutari: 50, iade_tutari: 50, toplam_ciro: 0 },
      { donem: '2026-05-09', satis_adedi: 1, satis_tutari: 10, iade_tutari: 10, toplam_ciro: 0 }
    ],
    ikisi: [
      { donem: '2026-05-11', satis_adedi: 2, satis_tutari: 90, iade_tutari: 90, toplam_ciro: 0 },
      { donem: '2026-05-10', satis_adedi: 2, satis_tutari: 50, iade_tutari: 50, toplam_ciro: 0 }
    ],
    tekGun: [
      { donem: '2026-05-11', satis_adedi: 2, satis_tutari: 90, iade_tutari: 90, toplam_ciro: 0 }
    ]
  };

  const durumlar = [
    ['baslangic', 'baslangic=2026-05-11', ['2026-05-11', '2026-05-12'], [90, 60]],
    ['bitis', 'bitis=2026-05-10', ['2026-05-09', '2026-05-10'], [10, 50]],
    ['ikisi', 'baslangic=2026-05-10&bitis=2026-05-11', ['2026-05-10', '2026-05-11'], [50, 90]],
    ['tekGun', 'baslangic=2026-05-11&bitis=2026-05-11', ['2026-05-11'], [90]]
  ];

  for (const [ad, sorgu, gunler, gunToplamlari] of durumlar) {
    const satisRes = await rapor('satis', `sube_id=${sube}&${sorgu}`);
    assert.equal(satisRes.status, 200);
    assert.deepEqual(satisRes.data, beklenenGunler[ad], `satis (${ad})`);

    const iadeRes = await rapor('iadeler', `sube_id=${sube}&${sorgu}`);
    assert.equal(iadeRes.status, 200);
    const beklenenTarihler = kayitlar.filter((k) => gunler.includes(k.gun)).map((k) => k.tarih).reverse();
    assert.deepEqual(iadeRes.data.map((r) => r.tarih), beklenenTarihler, `iadeler (${ad})`);

    const kontrolluRes = await rapor('kontrollu-ilac', `sube_id=${sube}&${sorgu}`);
    assert.equal(kontrolluRes.status, 200);
    assert.deepEqual(
      kontrolluRes.data.map((r) => r.tarih),
      kayitlar.filter((k) => gunler.includes(k.gun)).map((k) => k.tarih),
      `kontrollu-ilac (${ad})`
    );

    const alimRes = await rapor('tedarikci-alim', `sube_id=${sube}&${sorgu}`);
    assert.equal(alimRes.status, 200);
    const beklenenTutar = gunToplamlari.reduce((a, b) => a + b, 0);
    const beklenenKutu = kayitlar.filter((k) => gunler.includes(k.gun)).length;
    assert.equal(alimRes.data.length, 1);
    assert.equal(alimRes.data[0].kutu, beklenenKutu, `tedarikci-alim kutu (${ad})`);
    assert.equal(alimRes.data[0].tutar, beklenenTutar, `tedarikci-alim tutar (${ad})`);
  }
});

test('satış raporu tarih filtresi EXPLAIN QUERY PLAN çıktısında tarih dizinini kullanır', async (t) => {
  const sube = subeEkle();
  db.prepare("INSERT INTO satislar (sube_id, tarih, ara_toplam, toplam_tutar, odeme_tipi) VALUES (?, '2026-05-10 12:00:00', 25, 25, 'nakit')").run(sube);

  const sorgular = [];
  const hazirla = baseDb.prepare;
  t.mock.method(baseDb, 'prepare', function (sql) {
    const ifade = hazirla.call(this, sql);
    if (!/\bFROM\s+satislar\b/i.test(sql)) return ifade;
    for (const yontem of ['all', 'get']) {
      const calistir = ifade[yontem].bind(ifade);
      ifade[yontem] = (...parametreler) => {
        sorgular.push({ sql, parametreler });
        return calistir(...parametreler);
      };
    }
    return ifade;
  });

  const planAl = async (parametreler) => {
    sorgular.length = 0;
    const res = await rapor('satis', parametreler);
    assert.equal(res.status, 200);
    assert.equal(sorgular.length, 1);
    const [{ sql, parametreler: params }] = sorgular;
    return hazirla.call(baseDb, 'EXPLAIN QUERY PLAN ' + sql).all(...params).map((r) => r.detail).join('\n');
  };

  for (const filtre of ['baslangic=2026-05-10', 'bitis=2026-05-10', 'baslangic=2026-05-09&bitis=2026-05-11']) {
    const plan = await planAl(`sube_id=${sube}&${filtre}`);
    assert.match(plan, /idx_satislar_sube_tarih\s*\(sube_id=\?\s+AND\s+tarih[<>]/i, `${filtre}\n${plan}`);
    assert.doesNotMatch(plan, /\bSCAN\s+sa\b/i, `${filtre}\n${plan}`);
  }

  baseDb.exec('CREATE INDEX IF NOT EXISTS idx_deneme_satislar_tarih ON satislar (tarih)');
  try {
    for (const filtre of ['baslangic=2026-05-10', 'bitis=2026-05-10', 'baslangic=2026-05-09&bitis=2026-05-11']) {
      const plan = await planAl(`sube_id=all&${filtre}`);
      assert.match(plan, /idx_deneme_satislar_tarih\s*\(tarih[<>]/i, `${filtre}\n${plan}`);
      assert.doesNotMatch(plan, /\bSCAN\s+sa\b/i, `${filtre}\n${plan}`);
    }
  } finally {
    baseDb.exec('DROP INDEX IF EXISTS idx_deneme_satislar_tarih');
  }
});
