// Haftalik stok uyarisi: bu hafta yeni bitecek ve SKT riskli urunler; ayni hafta tekrar hesaplanmaz.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, ayarYaz } = require('../server/db');
const { haftalikStok, haftaBasi } = require('../server/stokHaftalik');
const { yerelGun } = require('../server/zaman');

const urun = (ad, stok) => {
  const id = Number(db.prepare('INSERT INTO ilaclar (ad, alis_fiyati, satis_fiyati) VALUES (?, 5, 8)').run(ad).lastInsertRowid);
  db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, 1, ?)').run(id, stok);
  return id;
};
const sat = (id, adet) => {
  const sid = Number(db.prepare("INSERT INTO satislar (sube_id, ara_toplam, indirim_tutari, toplam_tutar, tarih) VALUES (1, 10, 0, 10, datetime('now', '-2 days'))").run().lastInsertRowid);
  db.prepare('INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam) VALUES (?, ?, ?, ?, 1, 1, 1)').run(sid, id, 'x', adet);
};

test('hafta basi pazartesi', () => {
  assert.equal(haftaBasi('2026-12-08'), '2026-12-07');
  assert.equal(haftaBasi('2026-12-07'), '2026-12-07');
  assert.equal(haftaBasi('2026-12-13'), '2026-12-07');
  assert.equal(haftaBasi('2026-12-14'), '2026-12-14');
});

test('ilk hafta mevcut bitecekler yeni sayilir; ayni hafta degismez; sonraki hafta yalnizca yeni girenler', async () => {
  const s = await sunucuBaslat();
  try {
    // Örnek verinin satışları bugüne göredir; takvim ilerledikçe listeye örnek ürün girmesin
    db.exec('DELETE FROM satis_kalemleri; UPDATE ilac_stok SET stok = 0');
    // Günler de bugüne göre kurulur: deneme satışları (2 gün önce) her zaman son 30 gündedir
    const pazartesi = haftaBasi(yerelGun());
    const gun = (n) => new Date(Date.parse(pazartesi + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
    ayarYaz('stok_haftalik:1', '');
    const a = urun('HAFTA BİTECEK A', 2);
    sat(a, 30);
    let h = haftalikStok(1, gun(6));
    assert.equal(h.hafta, pazartesi);
    assert.ok(h.bitecek.includes(a));
    const ilk = h.yeni_bitecek;
    assert.ok(ilk >= 1);
    // Ayni hafta: yeni urun bitecek olsa da kayit degismez
    const b = urun('HAFTA BİTECEK B', 1);
    sat(b, 30);
    h = haftalikStok(1, gun(6));
    assert.equal(h.yeni_bitecek, ilk);
    assert.ok(!h.bitecek.includes(b));
    // Sonraki hafta: yalnizca B yeni
    h = haftalikStok(1, gun(8));
    assert.equal(h.hafta, gun(7));
    assert.equal(h.yeni_bitecek, 1);
    assert.deepEqual(h.ornek, ['HAFTA BİTECEK B']);
    // Bozuk kayit hesaplamayi durdurmaz
    ayarYaz('stok_haftalik:1', '{bozuk');
    assert.ok(haftalikStok(1, gun(8)).bitecek.includes(b));

    // Bildirim merkezi: eczaci gorur, kasiyer gormez
    const e = await girisliIstemci(s.base, 'eczaci');
    const k = await girisliIstemci(s.base, 'kasiyer');
    ayarYaz('stok_haftalik:1', '');
    const yol = '/api/bildirim-merkezi';
    const eo = (await e.get(yol)).data;
    const liste = Array.isArray(eo) ? eo : eo.ogeler || [];
    const oge = liste.find((x) => x.kod === 'stok_haftalik');
    assert.ok(oge, JSON.stringify(eo).slice(0, 300));
    assert.equal(oge.link, '#stok-analizi');
    assert.match(oge.aciklama, /bitecek \/ tükendi/);
    const ko = (await k.get(yol)).data;
    assert.ok(!(Array.isArray(ko) ? ko : ko.ogeler || []).some((x) => x.kod === 'stok_haftalik'));
  } finally {
    await s.kapat();
  }
});
