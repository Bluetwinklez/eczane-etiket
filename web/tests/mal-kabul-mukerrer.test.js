// Mal kabul: ayni fatura numarasi (siparissiz) ikinci kez stoga girmez, eczaci onaylarsa girer;
// ayni faturadan ayni anda gelen birden cok "stoga al" istegi stogu bir kez artirir (regresyon).
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

const stok = (ilacId) => db.prepare('SELECT COALESCE(SUM(stok), 0) AS s FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(ilacId).s;

test('ayni fatura numarasi ikinci kez stoga girmez; onayla girer; baska tedarikcide serbest', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const ilac = db.prepare('SELECT id FROM ilaclar ORDER BY id LIMIT 1').get().id;
    const [t1, t2] = db.prepare('SELECT id FROM tedarikciler ORDER BY id LIMIT 2').all().map((t) => t.id);
    const govde = (ek = {}) => ({ tedarikci_id: t1, fatura_no: 'MKR-1', kalemler: [{ ilac_id: ilac, adet: 3, mf: 0, alis_fiyati: 10 }], ...ek });
    const once = stok(ilac);
    assert.equal((await e.post('/api/mal-kabul', govde())).status, 201);
    assert.equal(stok(ilac), once + 3);

    const ikinci = await e.post('/api/mal-kabul', govde());
    assert.equal(ikinci.status, 409);
    assert.ok(ikinci.data.mukerrer > 0);
    assert.match(ikinci.data.error, /MKR-1/);
    assert.equal(stok(ilac), once + 3, 'ikinci kez stoga girmedi');

    // Tedarikci secilmemisse de ayni numara yakalanir
    assert.equal((await e.post('/api/mal-kabul', govde({ tedarikci_id: null }))).status, 409);
    // Eczaci bilerek onaylarsa kaydedilir
    assert.equal((await e.post('/api/mal-kabul', govde({ mukerrer_onay: true }))).status, 201);
    assert.equal(stok(ilac), once + 6);
    // Baska tedarikcinin ayni numarali faturasi ayri belgedir
    if (t2) assert.equal((await e.post('/api/mal-kabul', govde({ tedarikci_id: t2 }))).status, 201);
    // Fatura numarasiz kabul her zaman serbest
    assert.equal((await e.post('/api/mal-kabul', govde({ fatura_no: null }))).status, 201);
    assert.equal((await e.post('/api/mal-kabul', govde({ fatura_no: null }))).status, 201);
  } finally {
    await s.kapat();
  }
});

test('ayni faturadan ayni anda iki "stoga al" istegi stogu bir kez artirir', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const ilac = db.prepare('SELECT id FROM ilaclar ORDER BY id LIMIT 1').get().id;
    const { id } = (await e.post('/api/faturalar/elle')).data;
    db.prepare("UPDATE faturalar SET fatura_no = 'ESZ-1', durum = 'onaylandi' WHERE id = ?").run(id);
    const once = stok(ilac);
    const tedarikci_id = db.prepare('SELECT id FROM tedarikciler ORDER BY id LIMIT 1').get().id;
    const govde = { fatura_id: id, tedarikci_id, kalemler: [{ ilac_id: ilac, adet: 4, mf: 0, alis_fiyati: 10 }] };
    const sonuc = await Promise.all([e.post('/api/mal-kabul', govde), e.post('/api/mal-kabul', govde), e.post('/api/mal-kabul', govde)]);
    const durumlar = sonuc.map((r) => r.status).sort();
    assert.deepEqual(durumlar, [201, 409, 409]);
    assert.equal(stok(ilac), once + 4);
    assert.equal(db.prepare('SELECT COUNT(*) AS c FROM mal_kabulleri WHERE fatura_id = ?').get(id).c, 1);
  } finally {
    await s.kapat();
  }
});
