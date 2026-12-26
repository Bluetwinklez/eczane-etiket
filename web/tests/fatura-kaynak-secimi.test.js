// İade faturasında kaynak alış, belgede yazan numarayla bulunur: aynı şube, aynı tedarikçi; bulunamayınca ve birden çok olunca açık yanıt.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

let s, a;
test.before(async () => { s = await sunucuBaslat(); a = await girisliIstemci(s.base, 'eczaci'); });
test.after(() => s.kapat());

const VKN = '7600000101';
const ekle = (no, ek = {}) => {
  const f = { sube_id: 1, tedarikci_ad: 'Sentetik Kaynak Depo', tedarikci_vkn: VKN, belge_tipi: 'alis', durum: 'onaylandi', tarih: '2026-05-10', toplam: 100, iptal_tarihi: null, ...ek };
  return Number(db.prepare(`INSERT INTO faturalar (sube_id, fatura_no, tedarikci_ad, tedarikci_vkn, belge_tipi, belge_turu, durum, tarih, toplam, iptal_tarihi, kaynak)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'elle')`).run(f.sube_id, no, f.tedarikci_ad, f.tedarikci_vkn, f.belge_tipi, f.belge_tipi, f.durum, f.tarih, f.toplam, f.iptal_tarihi).lastInsertRowid);
};
const ara = async (q) => {
  const r = await a.get('/api/faturalar/yardim/kaynak-fatura?' + new URLSearchParams(q));
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data;
};

test('numara aynı tedarikçinin alışında bulunur; boşluk ve küçük harf fark etmez', async () => {
  const id = ekle('KYN2026000000001');
  const d = await ara({ no: ' kyn2026 000000001', vkn: VKN, ad: 'Başka yazılmış unvan' });
  assert.deepEqual(d.adaylar.map((x) => [x.id, x.fatura_no, x.tarih, x.toplam]), [[id, 'KYN2026000000001', '2026-05-10', 100]]);
  assert.deepEqual((await ara({ no: 'KYN2026000000001', ad: 'SENTETİK KAYNAK DEPO' })).adaylar.map((x) => x.id), [id]);
  assert.deepEqual((await ara({ no: 'KYN2026000000001', vkn: VKN, haric: id })).adaylar, []);
});

test('başka tedarikçi, başka şube, iptal, iade ve okunamayan belge kaynak olamaz', async () => {
  ekle('KYN2026000000002', { tedarikci_vkn: '7600000102', tedarikci_ad: 'Sentetik Öteki Depo' });
  const d = await ara({ no: 'KYN2026000000002', vkn: VKN });
  assert.deepEqual([d.adaylar, d.baska_tedarikci], [[], true]);
  const sube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Kaynak Şubesi')").run().lastInsertRowid);
  ekle('KYN2026000000003', { sube_id: sube });
  ekle('KYN2026000000003', { iptal_tarihi: '2026-05-11' });
  ekle('KYN2026000000003', { belge_tipi: 'iade' });
  ekle('KYN2026000000003', { durum: 'hata' });
  const e = await ara({ no: 'KYN2026000000003', vkn: VKN });
  assert.deepEqual([e.adaylar, e.baska_tedarikci], [[], false]);
});

test('aynı numara iki alışta varsa ikisi de döner; numara yazılmadan son alışlar önerilir', async () => {
  const b = ekle('4501', { tarih: '2025-01-02' });
  const c = ekle('4501', { tarih: '2026-06-02', toplam: 250 });
  assert.deepEqual((await ara({ no: '4501', vkn: VKN })).adaylar.map((x) => x.id), [c, b]);
  const o = await ara({ vkn: VKN });
  assert.equal(o.adaylar[0].id, c);
  assert.ok(o.adaylar.every((x) => x.fatura_no && x.fatura_no !== 'KYN2026000000002'));
  assert.deepEqual((await ara({ no: '4501' })).adaylar, [], 'tedarikçi bilinmeden kaynak seçilmez');
});

test('iç kayıt numarasıyla kaydetme sürer, ayrıntıda kaynak faturanın numarası da gelir', async () => {
  const id = ekle('KYN2026000000005');
  const r = await a.post('/api/faturalar/elle', { belge_turu: 'iade', kaynak_fatura_id: id, fatura_no: 'IAD2026000000005', tedarikci_ad: 'Sentetik Kaynak Depo', tedarikci_vkn: VKN, tarih: '2026-05-20', toplam: 10 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const f = (await a.get('/api/faturalar/' + r.data.id)).data;
  assert.deepEqual([f.kaynak_fatura_id, f.kaynak_fatura_no], [id, 'KYN2026000000005']);
});
