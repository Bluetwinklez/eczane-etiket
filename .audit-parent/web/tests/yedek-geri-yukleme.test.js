const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.ECZANEM_YEDEK_DIZINI = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-geri-'));
const { sunucuBaslat, girisliIstemci } = require('./helpers');

async function hazirla() {
  const s = await sunucuBaslat();
  const admin = await girisliIstemci(s.base, 'admin');
  const yedek = (await admin.get('/api/yedekleme/export')).data;
  const sayi = async () => (await admin.get('/api/ilaclar')).data.length;
  return { s, admin, yedek, sayi };
}
const kopya = (v) => JSON.parse(JSON.stringify(v));

test('geri yukleme: bos veya cekirdek tablosu eksik yedek reddedilir, veri aynen kalir', async () => {
  const { s, admin, yedek, sayi } = await hazirla();
  try {
    const once = await sayi();
    assert.ok(once > 0);
    const bos = await admin.post('/api/yedekleme/import', { tablolar: {} });
    assert.equal(bos.status, 400);
    assert.match(bos.data.error, /subeler/);
    const eksik = kopya(yedek);
    delete eksik.tablolar.ilaclar;
    assert.equal((await admin.post('/api/yedekleme/import', eksik)).status, 400);
    assert.equal(await sayi(), once);
  } finally {
    await s.kapat();
  }
});

test('geri yukleme: bilinmeyen kolon (SQL enjeksiyonu denemesi) ve yoneticisiz yedek reddedilir', async () => {
  const { s, admin, yedek, sayi } = await hazirla();
  try {
    const once = await sayi();
    const kotu = kopya(yedek);
    kotu.tablolar.ilaclar[0]['ad) VALUES (1); DROP TABLE ilaclar; --'] = 'x';
    const r = await admin.post('/api/yedekleme/import', kotu);
    assert.equal(r.status, 400);
    assert.match(r.data.error, /bilinmeyen kolon/);
    const yoneticisiz = kopya(yedek);
    yoneticisiz.tablolar.kullanicilar = yoneticisiz.tablolar.kullanicilar.filter((k) => k.rol !== 'admin');
    const y = await admin.post('/api/yedekleme/import', yoneticisiz);
    assert.equal(y.status, 400);
    assert.match(y.data.error, /yönetici/);
    assert.equal(await sayi(), once);
  } finally {
    await s.kapat();
  }
});

test('geri yukleme: kirik iliskili yedek geri alinir, mevcut veri degismez', async () => {
  const { s, admin, yedek, sayi } = await hazirla();
  try {
    const once = await sayi();
    const kirik = kopya(yedek);
    const ilac = kirik.tablolar.ilaclar[0];
    kirik.tablolar.satislar = [];
    kirik.tablolar.satis_kalemleri = [{ id: 1, satis_id: 999999, ilac_id: ilac.id, ilac_adi: ilac.ad, adet: 1, birim_fiyat: 1, alis_fiyati: 0, ara_toplam: 1 }];
    const r = await admin.post('/api/yedekleme/import', kirik);
    assert.equal(r.status, 400, JSON.stringify(r.data));
    assert.match(r.data.error, /kırık kayıt/);
    assert.ok(r.data.guvenlik_yedegi);
    assert.equal(await sayi(), once);
  } finally {
    await s.kapat();
  }
});

test('geri yukleme: tam yedek geri doner, once guvenlik yedegi alinir; eski surumdeki eksik tablo raporlanir', async () => {
  const { s, admin, yedek, sayi } = await hazirla();
  try {
    const once = await sayi();
    assert.equal(yedek.yedek_surumu, 2);
    const r = await admin.post('/api/yedekleme/import', yedek);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.match(r.data.guvenlik_yedegi, /^eczanem-otomatik-.*\.json$/);
    assert.ok(fs.existsSync(path.join(process.env.ECZANEM_YEDEK_DIZINI, r.data.guvenlik_yedegi)));
    assert.deepEqual(r.data.eksik_tablolar, []);
    assert.equal(await sayi(), once);
    const eski = kopya(yedek);
    delete eski.tablolar.e_arsiv_faturalari;
    eski.tablolar.bilinmeyen_tablo = [];
    const e = await admin.post('/api/yedekleme/import', eski);
    assert.equal(e.status, 200, JSON.stringify(e.data));
    assert.ok(e.data.eksik_tablolar.includes('e_arsiv_faturalari'));
    assert.deepEqual(e.data.yok_sayilan_tablolar, ['bilinmeyen_tablo']);
  } finally {
    await s.kapat();
  }
});
