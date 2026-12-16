// Alis faturalari: tedarikci bazinda aylik toplamlar.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.ECZAM_FATURA_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-aylik-'));
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

test('tedarikci bazinda aylik toplam: ayni VKN tek satir, okunamayan sayilmaz, baska yil ayri', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const k = await girisliIstemci(s.base, 'kasiyer');
    const fatura = async (baslik) => {
      const r = await e.post('/api/faturalar/elle', {});
      assert.equal((await e.put(`/api/faturalar/${r.data.id}`, baslik)).status, 200);
      return r.data.id;
    };
    await fatura({ tedarikci_ad: 'Selçuk Ecza', tedarikci_vkn: '7350012345', fatura_no: 'S1', tarih: '2026-01-15', toplam: 100 });
    await fatura({ tedarikci_ad: 'SELÇUK ECZA DEPOSU', tedarikci_vkn: '7350012345', fatura_no: 'S2', tarih: '2026-01-20', toplam: 50.5 });
    await fatura({ tedarikci_ad: 'Selçuk Ecza', tedarikci_vkn: '7350012345', fatura_no: 'S3', tarih: '2026-03-02', toplam: 30 });
    await fatura({ tedarikci_ad: 'Hedef İlaç', fatura_no: 'H1', tarih: '2026-03-10', toplam: 400 });
    await fatura({ tedarikci_ad: 'hedef ilaç', fatura_no: 'H2', tarih: '2026-12-01', toplam: 10 });
    await fatura({ tedarikci_ad: 'Eski Depo', fatura_no: 'E1', tarih: '2025-12-31', toplam: 999 });
    const hatali = await fatura({ tedarikci_ad: 'Hedef İlaç', fatura_no: 'H3', tarih: '2026-03-11', toplam: 5000 });
    db.prepare("UPDATE faturalar SET durum = 'hata' WHERE id = ?").run(hatali);

    assert.equal((await k.get('/api/faturalar/aylik?yil=2026')).status, 403, 'kasiyer faturalari gormez');
    const r = (await e.get('/api/faturalar/aylik?yil=2026')).data;
    assert.equal(r.yil, 2026);
    assert.deepEqual(r.tedarikciler.map((t) => t.ad), ['Hedef İlaç', 'Selçuk Ecza']);
    const [h, sel] = r.tedarikciler;
    assert.equal(h.toplam, 410, 'okunamayan fatura sayilmaz; ad buyuk/kucuk harf farki tek satir');
    assert.equal(h.aylar[2], 400);
    assert.equal(h.aylar[11], 10);
    assert.equal(sel.toplam, 180.5);
    assert.equal(sel.aylar[0], 150.5, 'ayni VKN farkli yazimla tek tedarikci');
    assert.equal(sel.adet, 3);
    assert.equal(r.ay_toplam[2], 430);
    assert.equal(r.genel, 590.5);
    assert.equal((await e.get('/api/faturalar/aylik?yil=2025')).data.genel, 999);

    for (const bozuk of ['abc', '1999', '3000', '2026.5', '2026&yil=2027']) assert.equal((await e.get('/api/faturalar/aylik?yil=' + bozuk)).status, 400, bozuk);
    assert.equal((await e.get('/api/faturalar/aylik')).status, 200, 'yil verilmezse bu yil');
  } finally {
    await s.kapat();
  }
});
