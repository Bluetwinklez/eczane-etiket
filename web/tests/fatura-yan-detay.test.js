const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

const ortam = {
  module: { exports: {} },
  UI: {
    esc: (deger) => String(deger ?? '').replaceAll('<', '&lt;').replaceAll('>', '&gt;'),
    tarih: (deger) => deger,
    tl: (deger) => `${Number(deger).toFixed(2)} TL`
  }
};
runInNewContext(readFileSync(require.resolve('../public/js/views/faturalar.js'), 'utf8'), ortam);
const { faturaOnizlemeHtml } = ortam.module.exports;

test('yan detay faturanın kalemlerini, MF, miat ve belge para birimindeki toplamları gösterir', () => {
  const html = faturaOnizlemeHtml({
    fatura_no: 'DENEME-FATURA',
    tedarikci_ad: 'Deneme Depo',
    durum: 'onaylandi',
    kaynak: 'xml',
    para_birimi: 'EUR',
    tarih: '2026-12-01',
    vade_tarihi: '2026-12-31',
    iskonto: 5,
    kdv: 9.5,
    toplam: 104.5,
    kalemler: [{
      urun_adi: 'Deneme Urun <1>', barkod: '12345678', miktar: 5, mf: 1,
      skt: '2028-04-01', birim_fiyat: 20, iskonto_orani: 5, tutar: 95, maliyet: { brut_tutar: 100 }
    }]
  });
  assert.match(html, /DENEME-FATURA/);
  assert.match(html, /Deneme Urun &lt;1&gt;/);
  assert.match(html, /12345678/);
  assert.match(html, /2028-04-01/);
  assert.match(html, /5 \+ 1 MF/);
  assert.match(html, /Brüt tutar<\/dt><dd>100,00 EUR/);
  assert.match(html, /İskonto<\/dt><dd>5,00 EUR/);
  assert.match(html, /KDV<\/dt><dd>9,50 EUR/);
  assert.match(html, /Genel toplam<\/dt><dd>104,50 EUR/);
  assert.match(html, /id="fa-onizleme-stok"/);
});

test('belge karekodu İTS onayı sayılmaz ve sonuçsuz tutarlar sıfır olarak gösterilmez', () => {
  const fatura = { qr: true, durum: 'kontrol', kalemler: [{ urun_adi: 'Deneme Urun 2', miktar: null }] };
  const html = faturaOnizlemeHtml(fatura);
  assert.match(html, /Belge karekodu kayıtlı/);
  assert.doesNotMatch(html, /İTS|id="fa-onizleme-stok"/);
  assert.match(html, /Toplam adet<\/dt><dd>—/);
  assert.match(html, /Brüt tutar<\/dt><dd>—/);
  assert.match(html, /Genel toplam<\/dt><dd>—/);
  assert.doesNotMatch(faturaOnizlemeHtml({ ...fatura, durum: 'onaylandi', belge_turu: 'iade' }), /id="fa-onizleme-stok"/);
});

test('mükerrer belge önizlemesi ayrı ad, rozet ve mevcut fatura bağlantısı gösterir', () => {
  for (const alanlar of [{ mukerrer_fatura_id: 42 }, { hata: 'Bu belge #42 numaralı faturayla eşleşiyor.' }]) {
    const html = faturaOnizlemeHtml({ durum: 'hata', kalemler: [], ...alanlar });
    assert.match(html, /Mükerrer belge/);
    assert.match(html, /class="badge warn">Mükerrer<\/span>/);
    assert.match(html, /href="#faturalar\?fatura=42">Mevcut faturayı aç \(#42\)/);
    assert.doesNotMatch(html, /Numarasız fatura|Okunamadı/);
  }
  for (const hata of ['Okuma başarısız', 'Bu belge #0 numaralı faturayla eşleşiyor.', 'Bu belge #42 numaralı faturayla eşleşiyor.<script>']) {
    const html = faturaOnizlemeHtml({ durum: 'hata', hata, kalemler: [] });
    assert.match(html, /Numarasız fatura/);
    assert.match(html, /Okunamadı/);
    assert.doesNotMatch(html, /Mevcut faturayı aç|<script>/);
  }
});
