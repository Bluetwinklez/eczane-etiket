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
  yakin(ozet.ciro, ciro, 'asistan cirosu');
  yakin(ozet.tahmini_kar, ciro - maliyet, 'asistan kârı satış geneli indirimi düşer');
  yakin(topla(ozet.en_cok_satanlar, (u) => u.tutar), ciro, 'asistanın ürün tutarları tahsil edilen tutardır');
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
