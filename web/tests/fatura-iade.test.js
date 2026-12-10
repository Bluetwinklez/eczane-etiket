// Iade faturasi: e-Fatura InvoiceTypeCode IADE ya da elle secilen "iade" tipi.
// Stoga alinmaz (stok ve tedarikci borcu yanlis artmasin), toplamlarda alistan duser, listede suzulur.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.ECZAM_FATURA_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-iade-'));
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

const ORNEK = fs.readFileSync(path.join(__dirname, 'ornekler', 'e-fatura-ornek.xml'), 'utf8');
let sayac = 0;
function xml(tip) {
  sayac += 1;
  return ORNEK.replace('<cbc:InvoiceTypeCode>SATIS</cbc:InvoiceTypeCode>', `<cbc:InvoiceTypeCode>${tip}</cbc:InvoiceTypeCode>`)
    .replace('3f2b8c1e-5d6a-4e7f-9a0b-1c2d3e4f5a6b', `3f2b8c1e-5d6a-4e7f-9a0b-1c2d3e4f6${String(sayac).padStart(3, '0')}`)
    .replace('DEP2026000012345', `IAD20260000${String(sayac).padStart(5, '0')}`);
}
async function xmlYukle(base, e, govde) {
  const res = await fetch(base + '/api/faturalar/xml', { method: 'POST', headers: { Cookie: e.cerez(), 'Content-Type': 'application/xml' }, body: govde });
  return { status: res.status, data: await res.json() };
}

test('iade faturasi: tipi okunur, suzulur, toplamdan duser, stoga alinmaz; tip elle degisir', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const alis = await xmlYukle(s.base, e, xml('SATIS'));
    const iade = await xmlYukle(s.base, e, xml('IADE'));
    assert.equal(alis.status, 201, JSON.stringify(alis.data));
    assert.equal(iade.status, 201, JSON.stringify(iade.data));

    const fi = (await e.get(`/api/faturalar/${iade.data.id}`)).data;
    assert.equal(fi.belge_tipi, 'iade');
    assert.ok(fi.uyarilar.some((u) => /iade faturası/.test(u)));
    assert.equal((await e.get(`/api/faturalar/${alis.data.id}`)).data.belge_tipi, 'alis');

    // Liste ve suzgec (tarih suzgeci yok: ornek fatura 2026-10-03 tarihli)
    const hepsi = (await e.get('/api/faturalar')).data;
    assert.equal(hepsi.find((x) => x.id === iade.data.id).belge_tipi, 'iade');
    const iadeler = (await e.get('/api/faturalar?tip=iade')).data.map((x) => x.id);
    assert.ok(iadeler.includes(iade.data.id) && !iadeler.includes(alis.data.id));
    const alislar = (await e.get('/api/faturalar?tip=alis')).data.map((x) => x.id);
    assert.ok(alislar.includes(alis.data.id) && !alislar.includes(iade.data.id));
    // Bilinmeyen ya da tekrarlanan tip parametresi suzmez (varsayilan: hepsi)
    assert.equal((await e.get('/api/faturalar?tip=xyz')).data.length, hepsi.length);
    assert.equal((await e.get('/api/faturalar?tip=iade&tip=alis')).data.length, hepsi.length);

    // Ozet: net toplam (alis - iade), iade ayrica sayilir
    const o = (await e.get('/api/faturalar/ozet')).data;
    const beklenen = db.prepare("SELECT ROUND(SUM(CASE WHEN belge_tipi = 'iade' THEN -toplam ELSE toplam END), 2) AS t FROM faturalar WHERE sube_id = (SELECT sube_id FROM faturalar WHERE id = ?)").get(iade.data.id).t;
    assert.equal(o.toplam, beklenen);
    assert.ok(o.iade_adet >= 1);
    assert.equal(o.iade_toplam, 521.4 * o.iade_adet);
    const sadeceBunlar = (await e.get('/api/faturalar/ozet?q=IAD2026')).data;
    assert.equal(sadeceBunlar.adet, 2);
    assert.equal(sadeceBunlar.toplam, 0, '521,40 alis - 521,40 iade = 0');
    assert.equal(sadeceBunlar.iade_adet, 1);

    // Aylik: iade alistan duser
    const ay = (await e.get('/api/faturalar/aylik?yil=2026')).data;
    const once = ay.ay_toplam[9];
    const ucuncu = await xmlYukle(s.base, e, xml('IADE'));
    assert.equal(ucuncu.status, 201);
    assert.equal((await e.get('/api/faturalar/aylik?yil=2026')).data.ay_toplam[9], Math.round((once - 521.4) * 100) / 100);

    // Stoga alma engellenir: onizleme ve mal kabul 409, stok degismez
    const onizleme = await e.get(`/api/faturalar/${iade.data.id}/mal-kabul-onizleme`);
    assert.equal(onizleme.status, 409);
    assert.equal(onizleme.data.kod, 'iade_faturasi');
    const ted = (await e.post('/api/tedarikciler', { firma_adi: 'İade Deposu' })).data;
    const parol = (await e.get('/api/ilaclar')).data.find((i) => i.ad.startsWith('Parol'));
    const stokOnce = db.prepare('SELECT COALESCE(SUM(stok), 0) AS m FROM ilac_stok WHERE ilac_id = ?').get(parol.id).m;
    const mk = await e.post('/api/mal-kabul', { tedarikci_id: ted.id, fatura_no: 'I1', fatura_tarihi: '2026-10-03', fatura_id: iade.data.id, kalemler: [{ ilac_id: parol.id, adet: 5, alis_fiyati: 10 }] });
    assert.equal(mk.status, 409, JSON.stringify(mk.data));
    assert.equal(mk.data.kod, 'iade_faturasi');
    assert.equal(db.prepare('SELECT COALESCE(SUM(stok), 0) AS m FROM ilac_stok WHERE ilac_id = ?').get(parol.id).m, stokOnce);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM tedarikci_hareketleri WHERE tedarikci_id = ?').get(ted.id).c, 0);
    assert.equal(db.prepare('SELECT mal_kabul_id FROM faturalar WHERE id = ?').get(iade.data.id).mal_kabul_id, null);

    // Tip elle duzeltilir; bozuk tip 400 ve kayit degismez; gonderilmezse korunur
    for (const kotu of ['IADE', '', null, 1, ['iade'], { a: 1 }, true, '__proto__']) {
      assert.equal((await e.put(`/api/faturalar/${alis.data.id}`, { belge_tipi: kotu })).status, 400, JSON.stringify(kotu));
    }
    assert.equal(db.prepare('SELECT belge_tipi FROM faturalar WHERE id = ?').get(alis.data.id).belge_tipi, 'alis');
    assert.equal((await e.put(`/api/faturalar/${iade.data.id}`, { notlar: 'tip korunur' })).status, 200);
    assert.equal(db.prepare('SELECT belge_tipi FROM faturalar WHERE id = ?').get(iade.data.id).belge_tipi, 'iade');
    assert.equal((await e.put(`/api/faturalar/${iade.data.id}`, { belge_tipi: 'alis' })).status, 200);
    assert.equal((await e.get(`/api/faturalar/${iade.data.id}/mal-kabul-onizleme`)).status, 200, 'alis yapilinca stoga alinabilir');
    assert.equal((await e.put(`/api/faturalar/${alis.data.id}`, { belge_tipi: 'iade' })).status, 200);
    assert.equal((await e.get(`/api/faturalar/${alis.data.id}`)).data.belge_tipi, 'iade');

    // Elle girilen fatura alis olarak baslar
    const elle = (await e.post('/api/faturalar/elle', {})).data;
    assert.equal((await e.get(`/api/faturalar/${elle.id}`)).data.belge_tipi, 'alis');

    // Kasiyer giremez
    const k = await girisliIstemci(s.base, 'kasiyer');
    assert.equal((await k.get('/api/faturalar?tip=iade')).status, 403);
  } finally {
    await s.kapat();
  }
});
