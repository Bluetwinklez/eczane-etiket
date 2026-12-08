// Alis faturalari: elle fatura acma ve PDF fatura icin tarayiciya verilen pdf.js dosyalari.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
process.env.ECZAM_FATURA_KLASORU = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-fatura-elle-'));
const { sunucuBaslat, girisliIstemci } = require('./helpers');

let sunucu;
let eczaci;
let kasiyer;
test.before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
test.after(() => sunucu.kapat());

test('elle fatura: bos acilir, satirlar girilip onaylanir; kasiyer acamaz', async () => {
  assert.equal((await kasiyer.post('/api/faturalar/elle', {})).status, 403);
  const r = await eczaci.post('/api/faturalar/elle', {});
  assert.equal(r.status, 201);
  let f = (await eczaci.get(`/api/faturalar/${r.data.id}`)).data;
  assert.equal(f.kaynak, 'elle');
  assert.equal(f.durum, 'bekliyor');
  assert.equal(f.sayfa_sayisi, 0);
  assert.equal((await eczaci.post(`/api/faturalar/${r.data.id}/yeniden-oku`)).status, 400, 'fotografi olmayan fatura okunamaz');
  const govde = {
    tedarikci_ad: 'Elle Deposu', fatura_no: 'EL-9', tarih: '2026-12-08', kdv_haric: 100, kdv: 10, toplam: 110,
    kalemler: [{ urun_adi: 'PAROL 500 MG', miktar: 2, birim_fiyat: 50, kdv_orani: 10, kdv_tutari: 10, tutar: 100 }], onayla: true
  };
  // Barkodsuz satir kataloga bagli degil: kontrol listesi isaretlenmeden onaylanmaz
  const ret = await eczaci.put(`/api/faturalar/${r.data.id}`, govde);
  assert.equal(ret.status, 409);
  assert.deepEqual(ret.data.eksik, ['katalog']);
  const d = await eczaci.put(`/api/faturalar/${r.data.id}`, { ...govde, kontrol_onay: ret.data.eksik });
  assert.equal(d.status, 200, JSON.stringify(d.data));
  f = (await eczaci.get(`/api/faturalar/${r.data.id}`)).data;
  assert.equal(f.durum, 'onaylandi');
  assert.equal(f.kalemler.length, 1);
  const liste = (await eczaci.get('/api/faturalar?q=EL-9')).data;
  assert.deepEqual(liste.map((x) => x.id), [r.data.id]);
});

test('pdf.js dosyalari JavaScript modulu olarak sunulur', async () => {
  for (const yol of ['/pdf/pdf.min.mjs', '/pdf/pdf.worker.min.mjs']) {
    const r = await fetch(sunucu.base + yol);
    assert.equal(r.status, 200, yol);
    assert.match(r.headers.get('content-type'), /^text\/javascript/, yol);
    assert.ok((await r.text()).length > 100000, yol);
  }
  assert.equal((await fetch(sunucu.base + '/pdf/pdf.sandbox.min.mjs')).status, 404, 'yalnizca gerekli dosyalar');
});
