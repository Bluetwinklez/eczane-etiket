// İndirilen CSV ve PDF'te kuruşlu tutarlar Türkçe Excel'in sayı okuyacağı biçimde (virgülle) ve kuruşa yuvarlanmış yazılır.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { yerelGun } = require('../server/zaman');

let s, admin;
const gun = yerelGun();
const tamam = (r, kod = 200) => (assert.equal(r.status, kod, JSON.stringify(r.data)), r.data);
before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
  for (const [ad, fiyat, urun_tipi] of [['Kuruş A', 0.1, 'takviye'], ['Kuruş B', 0.2, 'takviye'], ['Kuruş C', 12.2, 'medikal']]) {
    const { id } = tamam(await admin.post('/api/ilaclar', { ad, satis_fiyati: fiyat, urun_tipi }), 201);
    tamam(await admin.post(`/api/ilaclar/${id}/stok`, { tip: 'giris', adet: 1 }));
    tamam(await admin.post('/api/satislar', { kalemler: [{ ilac_id: id, adet: 1 }] }), 201);
  }
});
after(() => s.kapat());

async function pdfMetni(yol) {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const res = await fetch(s.base + yol, { headers: { Cookie: admin.cerez() } });
  const belge = await pdfjs.getDocument({ data: new Uint8Array(await res.arrayBuffer()), useSystemFonts: false, disableFontFace: true, verbosity: 0 }).promise;
  const metin = (await (await belge.getPage(1)).getTextContent()).items.map((x) => x.str).join(' ');
  await belge.destroy();
  return metin;
}

test('muhasebe CSV: 12,50 TL tarih sanılacak "12.5" olarak yazılmaz', async () => {
  for (const [rapor, desen] of [['ozet', /Brüt hasılat \(satışlar\);12,50;/], ['gunluk', new RegExp(`${gun};3;12,50;0;12,50;`)], ['kasa', new RegExp(`${gun};12,50;`)]]) {
    const csv = tamam(await admin.get(`/api/muhasebe/${rapor}?baslangic=${gun}&bitis=${gun}&format=csv`));
    assert.match(csv, desen, rapor);
    assert.doesNotMatch(csv, /\d\.\d/, rapor);
  }
});

test('rapor ve muhasebe PDF tutarları kuruşa yuvarlanır ve virgüllüdür', async () => {
  const q = `baslangic=${gun}&bitis=${gun}&format=pdf`;
  const tip = await pdfMetni(`/api/raporlar/urun-tipi?${q}`);
  assert.match(tip, /0,30/);
  assert.doesNotMatch(tip, /0\.3/);
  assert.match(await pdfMetni(`/api/muhasebe/ozet?${q}`), /12,50/);
});
