const test = require('node:test');
const assert = require('node:assert/strict');
const { mukerrerFaturaId, gonderimHatasi, listeSatiri } = require('../public/mobil/fatura-islemleri');

const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
const secenekler = { esc, tl: (n) => `${n} TL`, tarih: (t) => t || '—', sayfaUrl: () => '/sayfa?a=1&b=2', odemeRozeti: () => 'Ödeme' };
const temel = { id: 8, durum: 'hata', kalem_sayisi: 0, toplam: null };

test('mobil mükerrer tanımı webdeki alanı ve eski kesin hata metnini tanır', () => {
  assert.equal(mukerrerFaturaId({ ...temel, mukerrer_fatura_id: 42 }), 42);
  assert.equal(mukerrerFaturaId({ ...temel, hata: 'Bu belge #42 numaralı faturayla eşleşiyor.' }), 42);
  for (const id of [0, -1, 1.5, '42', '<img>', Number.MAX_SAFE_INTEGER + 1]) {
    assert.equal(mukerrerFaturaId({ ...temel, mukerrer_fatura_id: id }), null);
  }
  assert.equal(mukerrerFaturaId({ ...temel, durum: 'okundu', mukerrer_fatura_id: 42 }), null);
  assert.equal(mukerrerFaturaId({ ...temel, hata: 'Bu belge #42 numaralı faturayla eşleşiyor. Ek metin' }), null);
});

for (const alan of [{ mukerrer_fatura_id: 42 }, { hata: 'Bu belge #42 numaralı faturayla eşleşiyor.' }]) {
  test(`mobil mükerrer satırı aslına gider; kalem, para ve okunamadı göstermez (${Object.keys(alan)[0]})`, () => {
    const html = listeSatiri({ ...temel, ...alan, toplam: 999, kalem_sayisi: 5, sayfa_sayisi: 1, odeme_sekli: 'vadeli' }, secenekler);
    assert.match(html, /Mükerrer belge/);
    assert.match(html, /data-ft-asli="42"/);
    assert.match(html, /Mevcut faturayı aç \(#42\)/);
    assert.doesNotMatch(html, /Okunamadı|kalem|999|Ödeme|data-fatura=/);
  });
}

test('gerçek okuma hatası ve normal faturanın gösterimi korunur', () => {
  assert.match(listeSatiri(temel, secenekler), /Okunamadı/);
  const html = listeSatiri({ ...temel, durum: 'okundu', toplam: 110, kalem_sayisi: 2, belge_tipi: 'iade', sayfa_sayisi: 1 }, secenekler);
  assert.match(html, /Okundu/);
  assert.match(html, /2 kalem · −110 TL/);
  assert.match(html, /data-ft-kalem="8"/);
  assert.match(html, /İade/);
  assert.match(html, /src="\/sayfa\?a=1&amp;b=2"/);
});

test('mobil fatura satırının sunucu metinleri HTML olarak işlenmez', () => {
  const html = listeSatiri({ ...temel, tedarikci_ad: '<img src=x>', fatura_no: '"><script>', durum: '<svg>', hafiza_kalem: '<b>', kalem_sayisi: '<i>' }, secenekler);
  assert.doesNotMatch(html, /<img|<script|<svg|<b>|<i>/);
  assert.match(html, /&lt;img/);
});

for (const kod of ['kesin_mukerrer', 'mukerrer']) {
  test(`mobil ${kod} yanıtı doğrudan ve aday kimliğiyle açılabilir`, () => {
    for (const veri of [{ fatura_id: 42 }, { adaylar: [{ id: 42 }] }, { fatura_id: -1, adaylar: [null, { id: 'x' }, { id: 42 }] }]) {
      assert.deepEqual(gonderimHatasi(409, { kod, ...veri }), { metin: 'Bu belge daha önce yüklenmiş (Fatura #42).', faturaId: 42 });
    }
    assert.deepEqual(gonderimHatasi(409, { kod }), { metin: 'Bu belge daha önce yüklenmiş.', faturaId: null });
  });
}

test('diğer sunucu hatalarının metni korunur; eksik yanıtta anlaşılır hata vardır', () => {
  for (const durum of [400, 403, 409, 429, 500]) {
    assert.deepEqual(gonderimHatasi(durum, { error: 'Sentetik sunucu hatası <img>' }), { metin: 'Sentetik sunucu hatası <img>', faturaId: null });
    assert.match(gonderimHatasi(durum, null).metin, /gönderilemedi/);
  }
  for (const error of ['', '   ', null, {}]) assert.match(gonderimHatasi(500, { error }).metin, /gönderilemedi/);
});
