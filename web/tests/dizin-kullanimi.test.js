// Kutu okutma ve barkod eslestirme sorgulari dizin kullanir (tablo buyuyunce yavaslamasin)
const { test } = require('node:test');
const assert = require('node:assert/strict');
require('./helpers');
const { db } = require('../server/db');

const plan = (sql, ...p) => db.prepare('EXPLAIN QUERY PLAN ' + sql).all(...p).map((r) => r.detail).join(' | ');

test('seri no aramasi dizinden yapilir', () => {
  assert.match(plan('SELECT tip, gtin FROM karekod_hareketleri WHERE seri_no = ? ORDER BY id DESC', 'X'), /USING (COVERING )?INDEX idx_karekod_seri_no/);
  assert.match(plan("SELECT gtin, satis_id, ilac_id FROM karekod_hareketleri WHERE seri_no = ? AND tip = 'satis' ORDER BY id DESC", 'X'), /INDEX idx_karekod_seri_no/);
});

test('bastaki sifirlar atilarak barkod eslestirme dizinden yapilir', () => {
  assert.match(plan("SELECT * FROM ilaclar WHERE barkod IS NOT NULL AND ltrim(barkod, '0') = ?", '869'), /INDEX idx_ilaclar_barkod_sifirsiz/);
  assert.match(
    plan("SELECT b.id, (SELECT i.ad FROM ilaclar i WHERE ltrim(i.barkod, '0') = ltrim(b.gtin, '0') LIMIT 1) AS ilac_adi FROM its_bildirimleri b WHERE b.sube_id = ?", 1),
    /INDEX idx_ilaclar_barkod_sifirsiz/
  );
});
