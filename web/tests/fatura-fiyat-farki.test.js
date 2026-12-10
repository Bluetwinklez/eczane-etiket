// Fiyat farki faturasi: depo daha once gelen mal icin fiyat farkini faturalar. Mal gelmez: stoga alinmaz
// (onizleme ve mal kabul 409), toplamlarda alisa eklenir, listede suzulur.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.ECZAM_FATURA_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-ff-'));
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

const ORNEK = fs.readFileSync(path.join(__dirname, 'ornekler', 'e-fatura-ornek.xml'), 'utf8');
async function xmlYukle(base, e, no, ettnSon) {
  const govde = ORNEK.replace('3f2b8c1e-5d6a-4e7f-9a0b-1c2d3e4f5a6b', `3f2b8c1e-5d6a-4e7f-9a0b-1c2d3e4f7${ettnSon}`).replace('DEP2026000012345', no);
  const res = await fetch(base + '/api/faturalar/xml', { method: 'POST', headers: { Cookie: e.cerez(), 'Content-Type': 'application/xml' }, body: govde });
  return { status: res.status, data: await res.json() };
}

test('fiyat farki faturasi: tip secilir, suzulur, stoga alinmaz, toplama eklenir', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const alis = await xmlYukle(s.base, e, 'FFA2026000000001', '001');
    const ff = await xmlYukle(s.base, e, 'FFF2026000000002', '002');
    assert.equal(alis.status, 201, JSON.stringify(alis.data));
    assert.equal(ff.status, 201, JSON.stringify(ff.data));

    // Elle "fiyat_farki" secilir
    assert.equal((await e.put(`/api/faturalar/${ff.data.id}`, { belge_tipi: 'fiyat_farki' })).status, 200);
    assert.equal(db.prepare('SELECT belge_tipi FROM faturalar WHERE id = ?').get(ff.data.id).belge_tipi, 'fiyat_farki');
    for (const kotu of ['FIYAT_FARKI', 'fiyat farki', ['fiyat_farki'], { a: 1 }]) {
      assert.equal((await e.put(`/api/faturalar/${alis.data.id}`, { belge_tipi: kotu })).status, 400, JSON.stringify(kotu));
    }

    // Suzgec ve ozet: fiyat farki ayrica sayilir, net toplama EKLENIR (iade gibi dusmez)
    const ffler = (await e.get('/api/faturalar?tip=fiyat_farki')).data.map((x) => x.id);
    assert.deepEqual(ffler, [ff.data.id]);
    const o = (await e.get('/api/faturalar/ozet?q=2026000000')).data;
    assert.equal(o.adet, 2);
    assert.equal(o.fiyat_farki_adet, 1);
    assert.equal(o.fiyat_farki_toplam, 521.4);
    assert.equal(o.toplam, 1042.8);

    // Stoga alinmaz: onizleme ve mal kabul 409, stok ve tedarikci borcu degismez
    const onizleme = await e.get(`/api/faturalar/${ff.data.id}/mal-kabul-onizleme`);
    assert.equal(onizleme.status, 409);
    assert.equal(onizleme.data.kod, 'fiyat_farki_faturasi');
    const ted = (await e.post('/api/tedarikciler', { firma_adi: 'Fark Deposu' })).data;
    const parol = (await e.get('/api/ilaclar')).data.find((i) => i.ad.startsWith('Parol'));
    const stokOnce = db.prepare('SELECT COALESCE(SUM(stok), 0) AS m FROM ilac_stok WHERE ilac_id = ?').get(parol.id).m;
    const mk = await e.post('/api/mal-kabul', { tedarikci_id: ted.id, fatura_no: 'F1', fatura_tarihi: '2026-10-03', fatura_id: ff.data.id, kalemler: [{ ilac_id: parol.id, adet: 5, alis_fiyati: 10 }] });
    assert.equal(mk.status, 409, JSON.stringify(mk.data));
    assert.equal(mk.data.kod, 'fiyat_farki_faturasi');
    assert.equal(db.prepare('SELECT COALESCE(SUM(stok), 0) AS m FROM ilac_stok WHERE ilac_id = ?').get(parol.id).m, stokOnce);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM tedarikci_hareketleri WHERE tedarikci_id = ?').get(ted.id).c, 0);

    // Ayrinti PDF/Excel etiketinde "Fiyat farkı" yazar
    const excel = await fetch(s.base + '/api/faturalar/excel?q=FFF2026', { headers: { Cookie: e.cerez() } });
    assert.equal(excel.status, 200);
  } finally {
    await s.kapat();
  }
});

test('fiyat farki faturasi tedarikci hesabina islenir: vergi no ile ya da secilen tedarikciye, bir kez', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const ff = await xmlYukle(s.base, e, 'FFH2026000000003', '003');
    const alis = await xmlYukle(s.base, e, 'FFH2026000000004', '004');
    assert.equal(ff.status, 201);
    const yol = `/api/faturalar/${ff.data.id}/tedarikci-hesabina-isle`;
    // Alis faturasi bu yolla islenmez
    assert.equal((await e.post(`/api/faturalar/${alis.data.id}/tedarikci-hesabina-isle`, {})).data.kod, 'fiyat_farki_degil');
    await e.put(`/api/faturalar/${ff.data.id}`, { belge_tipi: 'fiyat_farki' });
    // Vergi no ile eslesen tedarikci yok: secilmesi istenir
    const sec = await e.post(yol, {});
    assert.equal(sec.status, 409);
    assert.equal(sec.data.kod, 'tedarikci_secin');
    for (const kotu of [0, -1, 1.5, '3', [1], { a: 1 }, true]) assert.equal((await e.post(yol, { tedarikci_id: kotu })).status, 400, JSON.stringify(kotu));
    assert.equal((await e.post(yol, { tedarikci_id: 999999 })).status, 404);

    const vkn = db.prepare('SELECT tedarikci_vkn FROM faturalar WHERE id = ?').get(ff.data.id).tedarikci_vkn;
    const ted = (await e.post('/api/tedarikciler', { firma_adi: 'VKN Deposu', vergi_no: vkn })).data;
    const r = await e.post(yol, {});
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.tedarikci.id, ted.id);
    const h = db.prepare('SELECT * FROM tedarikci_hareketleri WHERE id = ?').get(r.data.hareket_id);
    assert.equal(h.tip, 'fatura');
    assert.equal(h.tutar, 521.4);
    assert.equal(h.tedarikci_id, ted.id);
    assert.equal(h.belge_no, 'FFH2026000000003');
    const f = db.prepare('SELECT durum, tedarikci_hareket_id FROM faturalar WHERE id = ?').get(ff.data.id);
    assert.equal(f.tedarikci_hareket_id, h.id);
    assert.equal(f.durum, 'onaylandi');
    // Ikinci kez islenmez; borc bir kez artar
    const tekrar = await e.post(yol, {});
    assert.equal(tekrar.status, 409);
    assert.equal(tekrar.data.kod, 'zaten_islendi');
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM tedarikci_hareketleri WHERE tedarikci_id = ?').get(ted.id).c, 1);
    assert.equal((await e.get(`/api/tedarikciler/${ted.id}/cari`)).data.bakiye, 521.4, 'tedarikci borcu fatura kadar artti');
  } finally {
    await s.kapat();
  }
});
