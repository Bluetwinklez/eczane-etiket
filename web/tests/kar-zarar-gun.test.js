// Kâr-zarar raporu günün bütün satışlarını ve iadelerini toplar; asistanın kâr özeti indirimi düşer
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun, yerelGunUtcBaslangic } = require('../server/zaman');

let sunucu;
let admin;
before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
});
after(() => sunucu.kapat());

const gun = yerelGun();
const yakin = (a, b, mesaj) => assert.ok(Math.abs(a - b) < 0.011, `${mesaj}: ${a} != ${b}`);
const topla = (liste, f) => liste.reduce((t, x) => t + f(x), 0);

test('aynı günün farklı saniyelerindeki satış ve iadeler kâr-zararda toplanır', async () => {
  const satislar = [];
  for (const [i, indirim] of [0, 10, 0].entries()) {
    const r = await admin.post('/api/satislar', { kalemler: [{ ilac_id: i + 1, adet: 2 }], odeme_tipi: 'nakit', indirim_yuzdesi: indirim });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    satislar.push(r.data);
  }
  const iadeler = [];
  for (const s of satislar.slice(0, 2)) {
    const r = await admin.post('/api/iadeler', { satis_id: s.id, kalemler: [{ satis_kalem_id: s.kalemler[0].id, adet: 1 }] });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    iadeler.push(r.data);
  }
  // Kayıtların saniyesi kesin farklı, günü kesin aynı olsun
  const taban = Date.parse(yerelGunUtcBaslangic(gun).replace(' ', 'T') + 'Z');
  const damga = (n) => new Date(taban + n * 1000).toISOString().slice(0, 19).replace('T', ' ');
  satislar.forEach((s, i) => db.prepare('UPDATE satislar SET tarih = ? WHERE id = ?').run(damga(i + 1), s.id));
  iadeler.forEach((x, i) => db.prepare('UPDATE iadeler SET tarih = ? WHERE id = ?').run(damga(i + 4), x.id));

  const satirlar = (await admin.get(`/api/raporlar/kar-zarar?baslangic=${gun}&bitis=${gun}`)).data;
  assert.equal(satirlar.length, 1, 'gün tek satırdır');
  const ciro = topla(satislar, (s) => s.toplam_tutar);
  const maliyet = topla(satislar, (s) => topla(s.kalemler, (k) => k.alis_fiyati * k.adet));
  const iade = db.prepare('SELECT SUM(tutar) AS t, SUM(alis_fiyati * adet) AS m FROM iade_kalemleri').get();
  yakin(satirlar[0].toplam_satis, ciro, 'günün cirosu');
  yakin(satirlar[0].toplam_iade, iade.t, 'günün iadesi');
  yakin(satirlar[0].kar, ciro - maliyet - (iade.t - iade.m), 'günün kârı');

  const ozet = require('../server/asistan').satisOzeti(satislar[0].sube_id ?? 1, 1);
  yakin(ozet.ciro, ciro - iade.t, 'asistan cirosu iadeler düşülmüş tutardır');
  assert.deepEqual([ozet.satis_tutari, ozet.iade_tutari].map((n) => n.toFixed(2)), [ciro, iade.t].map((n) => n.toFixed(2)));
  yakin(ozet.tahmini_kar, satirlar[0].kar, 'asistan kârı kâr-zarar raporuyla aynıdır');
  yakin(topla(ozet.en_cok_satanlar, (u) => u.tutar), ciro - iade.t, 'asistanın ürün tutarları tahsil edilen tutardır');
});

test('mal alımı (tedarik) gideri kâr-zararda ikinci kez düşülmez; net kâr muhasebe özetiyle aynıdır', async () => {
  for (const [kategori, tutar] of [['kira', 12.34], ['tedarik', 500]]) {
    assert.equal((await admin.post('/api/giderler', { kategori, tutar, tarih: gun })).status, 201);
  }
  const [satir] = (await admin.get(`/api/raporlar/kar-zarar?baslangic=${gun}&bitis=${gun}`)).data;
  const ozet = (await admin.get(`/api/muhasebe/ozet?baslangic=${gun}&bitis=${gun}`)).data;
  assert.equal(satir.toplam_gider, 12.34, 'işletme gideri yalnız kiradır');
  assert.equal(ozet.tedarik_giderleri, 500);
  yakin(satir.net_kar, ozet.net_kar, 'net kâr');
});

test('depo bazında kâr iadeleri düşer; toplamı ürün bazında kârla aynıdır', async () => {
  const depo = Number(db.prepare("INSERT INTO tedarikciler (firma_adi) VALUES ('Deneme İade Deposu')").run().lastInsertRowid);
  const mk = Number(db.prepare("INSERT INTO mal_kabulleri (sube_id, tedarikci_id, kullanici_id, tarih) VALUES (1, ?, 1, '2026-01-02 10:00:00')").run(depo).lastInsertRowid);
  db.prepare('INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet) VALUES (?, 1, 10, 0, 40, 40)').run(mk);
  const satis = (tarih) => {
    const s = Number(db.prepare("INSERT INTO satislar (sube_id, kullanici_id, tarih, ara_toplam, toplam_tutar, odeme_tipi) VALUES (1, 1, ?, 300, 300, 'nakit')").run(tarih).lastInsertRowid);
    const k = Number(db.prepare("INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, 1, 'Deneme', 3, 100, 40, 300)").run(s).lastInsertRowid);
    return { s, k };
  };
  const iade = ({ s, k }, tarih, stoga) => {
    const i = Number(db.prepare("INSERT INTO iadeler (satis_id, sube_id, kullanici_id, tarih, toplam_tutar, odeme_tipi, stoga_alindi) VALUES (?, 1, 1, ?, 100, 'nakit', ?)").run(s, tarih, stoga).lastInsertRowid);
    db.prepare("INSERT INTO iade_kalemleri (iade_id, satis_kalem_id, ilac_id, ilac_adi, adet, tutar, alis_fiyati) VALUES (?, ?, 1, 'Deneme', 1, 100, 40)").run(i, k);
  };
  const ocak = satis('2026-01-10 10:00:00');
  iade(ocak, '2026-01-31 20:59:59', 1); // 31 Ocak 23.59 İstanbul
  iade(ocak, '2026-01-31 21:00:00', 0); // 1 Şubat 00.00 İstanbul, stoğa alınmadı
  const oku = async (rapor, bas, bit) => (await admin.get(`/api/raporlar/${rapor}?baslangic=${bas}&bitis=${bit}`)).data;
  for (const [bas, bit, beklenen] of [
    ['2026-01-01', '2026-01-31', { satilan_adet: 3, ciro: 200, maliyet: 80, kar: 120 }],
    ['2026-02-01', '2026-02-28', { satilan_adet: 0, ciro: -100, maliyet: 0, kar: -100 }]
  ]) {
    const depolar = await oku('depo-kar', bas, bit);
    const { satilan_adet, ciro, maliyet, kar } = depolar.find((d) => d.depo === 'Deneme İade Deposu') || {};
    assert.deepEqual({ satilan_adet, ciro, maliyet, kar }, beklenen, bas);
    yakin(topla(depolar, (d) => d.kar), topla(await oku('urun-kar', bas, bit), (u) => u.kar), bas);
  }
});
