const test = require('node:test');
const assert = require('node:assert/strict');
const { qrCoz, normalize, kontrolEt, SEMA } = require('../server/faturaOku');

const TC = '10000000146';
const QR = {
  vkntckn: TC, avkntckn: TC, tarih: '2026-12-19', no: 'TST2026000000001',
  malhizmettoplam: '4.803,31', 'kdvmatrah(10)': '480,33', 'hesaplanankdv(10)': '4.803,31', vergidahil: '5.283,64', odenecek: '5.283,64'
};
const ai = { tedarikci_vkn: '1234567890', fatura_no: 'TST2026000000001', kdv_haric: 4803.31, kdv: 480.33, toplam: 5283.64, kalemler: [] };

test('karekodda ters yazılmış matrah/KDV düzeltilir', () => {
  const qr = qrCoz(JSON.stringify(QR));
  assert.equal(qr.kdv, 480.33);
  assert.equal(qr.hatali, true);
});

test('satıcı VKN alıcıyla aynıysa karekod VKN yok sayılır ve uyarı verilir', () => {
  const { baslik, kalemler } = normalize(ai, qrCoz(JSON.stringify(QR)));
  assert.equal(baslik.tedarikci_vkn, '1234567890');
  assert.equal(baslik.kdv, 480.33);
  assert.ok(kontrolEt({ baslik, kalemler }).includes('Faturanın karekodunda hatalı alan var; okunan değerler kullanıldı.'));
});

test('şubenin kendi VKN\'siyle aynı karekod VKN yok sayılır', () => {
  const q = qrCoz(JSON.stringify({ ...QR, avkntckn: '99999999999' }));
  const { baslik } = normalize(ai, q, { subeVkn: TC });
  assert.equal(baslik.tedarikci_vkn, '1234567890');
});

test('doğru karekod uyarısız ve karekod kazanır', () => {
  const q = qrCoz(JSON.stringify({ vkntckn: '1234567890', avkntckn: TC, no: 'TST2026000000001', malhizmettoplam: '100,00', 'kdvmatrah(10)': '100,00', 'hesaplanankdv(10)': '10,00', odenecek: '110,00' }));
  assert.equal(q.hatali, undefined);
  const { baslik, kalemler } = normalize({ ...ai, tedarikci_vkn: null }, q);
  assert.equal(baslik.tedarikci_vkn, '1234567890');
  assert.ok(!kontrolEt({ baslik, kalemler }).some((u) => u.includes('karekod')));
});

test('hiçbiri tutmayan KDV karekoddan alınmaz, yapay zeka değeri kalır', () => {
  const q = qrCoz(JSON.stringify({ ...QR, vkntckn: '1234567890', 'kdvmatrah(10)': '1,00', 'hesaplanankdv(10)': '777,00' }));
  assert.equal(q.kdv, null);
  assert.equal(normalize(ai, q).baslik.kdv, 480.33);
});

test('etiketsiz e-arşiv numarası yalnız fatura no boşsa notlardan alınır', () => {
  assert.equal(normalize({ fatura_no: '', notlar: 'E-Arşiv No : T5K2026000488983' }).baslik.fatura_no, 'T5K2026000488983');
  assert.equal(normalize({ fatura_no: 'ABC2026000000001', notlar: 'T5K2026000488983' }).baslik.fatura_no, 'ABC2026000000001');
  assert.match(SEMA.properties.fatura_no.description, /E-Arşiv No/);
});
