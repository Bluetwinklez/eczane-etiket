const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { eskiKayitlariSil } = require('../server/islemKaydi');

test('guvenlik basliklari gonderilir, X-Powered-By gizlenir', async () => {
  const s = await sunucuBaslat();
  try {
    const r = await fetch(s.base + '/api/health');
    assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(r.headers.get('x-frame-options'), 'SAMEORIGIN');
    assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'self'/);
    assert.equal(r.headers.get('referrer-policy'), 'same-origin');
    assert.match(r.headers.get('permissions-policy'), /camera=\(self\)/);
    assert.equal(r.headers.get('x-powered-by'), null);
  } finally {
    await s.kapat();
  }
});

test('toplu SMS/e-posta: kasiyer gonderemez, eczaci onizleyebilir', async () => {
  const s = await sunucuBaslat();
  try {
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const k = await kasiyer.post('/api/bildirimler/toplu', { segment: 'tumu', kanal: 'sms', mesaj: 'Kampanya', onizleme: true });
    assert.equal(k.status, 403);
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const e = await eczaci.post('/api/bildirimler/toplu', { segment: 'tumu', kanal: 'sms', mesaj: 'Kampanya', onizleme: true });
    assert.equal(e.status, 200, JSON.stringify(e.data));
  } finally {
    await s.kapat();
  }
});

test('sik sorgular indeks kullanir (tum tablo taranmaz)', () => {
  const plan = (sql) => db.prepare('EXPLAIN QUERY PLAN ' + sql).all().map((r) => r.detail).join(' | ');
  assert.match(plan('SELECT * FROM satis_kalemleri WHERE satis_id = 1'), /USING INDEX idx_satis_kalemleri_satis/);
  assert.match(plan('SELECT SUM(adet) FROM satis_kalemleri WHERE ilac_id = 1'), /USING INDEX idx_satis_kalemleri_ilac/);
  assert.match(plan("SELECT * FROM satislar WHERE sube_id = 1 AND tarih >= '2026-01-01'"), /USING INDEX idx_satislar_sube_tarih/);
  assert.match(plan('SELECT * FROM satislar WHERE musteri_id = 1'), /USING INDEX idx_satislar_musteri/);
  assert.match(plan('SELECT * FROM stok_hareketleri WHERE ilac_id = 1 AND sube_id = 1'), /USING INDEX idx_stok_hareketleri_ilac/);
});

test('islem kaydi: saklama suresinden eski kayitlar silinir, yeniler kalir', () => {
  const ekle = db.prepare(
    "INSERT INTO islem_kayitlari (kullanici_adi, yontem, yol, durum_kodu, tarih) VALUES ('t', 'POST', '/api/x', 200, datetime('now', ?))"
  );
  ekle.run('-400 days');
  ekle.run('-10 days');
  const say = () => db.prepare("SELECT COUNT(*) AS c FROM islem_kayitlari WHERE kullanici_adi = 't'").get().c;
  assert.equal(say(), 2);
  assert.equal(eskiKayitlariSil(0), 0, '0 gun = hic silme');
  assert.equal(say(), 2);
  assert.equal(eskiKayitlariSil(365), 1);
  assert.equal(say(), 1);
});
