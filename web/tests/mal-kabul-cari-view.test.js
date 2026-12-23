const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function eleman() {
  return { value: '', checked: true, innerHTML: '', textContent: '', listeners: {}, isConnected: true,
    addEventListener(tur, fn) { this.listeners[tur] = fn; },
    querySelectorAll() { return []; }, closest() { return this; } };
}

for (const [secim, fiyat] of [['haric', 100], ['dahil', 110]]) {
  test(`XML önizlemede KDV ${secim} seçimi maliyete uygulanır; ödenecek 110 TL ayrıca gönderilir`, async () => {
    const elemanlar = new Map();
    const al = (id) => {
      if (!elemanlar.has(id)) elemanlar.set(id, eleman());
      return elemanlar.get(id);
    };
    const container = eleman();
    const modal = eleman();
    modal.querySelector = (secici) => secici === '#ef-ted-ekle' ? null : al(secici);
    al('#ef-ted').value = '7';
    const bildirimler = [], istekler = [];
    const onizleme = { fatura: { no: 'SENTETIK-XML', tarih: '2026-01-10', odenecek: 110, kdv: 10,
      tedarikci: { ad: 'Sentetik Depo', vkn: '7000000001', eslesen: { id: 7 } } }, uyarilar: [],
    satirlar: [{ ilac_id: 9, ilac_adi: 'Sentetik Ürün', ad: 'Sentetik Ürün', adet: 1, mf: 0,
      birim_fiyat_kdv_dahil: 110, birim_fiyat_kdv_haric: 100 }] };
    const Views = {};
    const ortam = {
      Views, document: { getElementById: al },
      window: { UrunSecici: { html: () => '', kur() {}, bagla() {
        let urun;
        return { sec(u) { urun = u; }, urun: () => urun };
      } } },
      UI: { kilitli: (f) => f, esc: String, tl: (n) => `${n} TL`, tarih: String, bugun: () => '2026-01-10',
        openModal(html) { modal.innerHTML = html; return modal; }, closeModal() {},
        toast(metin, tur) { bildirimler.push({ metin, tur }); } },
      WebDil: { t: (s) => s }, SayiAlani: { engel: () => false },
      Api: {
        async get(yol) {
          if (yol === '/api/tedarikciler') return [{ id: 7, firma_adi: 'Sentetik Depo' }];
          if (yol === '/api/siparisler/3') return { tedarikci_id: 7,
            kalemler: [{ ilac_id: 9, ilac_adi: 'Sentetik Ürün', istenen_adet: 1, teslim_alinan: 0, tahmini_birim_fiyat: 80 }] };
          if (yol.startsWith('/api/mal-kabul/uclu?')) return { siparis_id: 3, kalemler: [] };
          return [];
        },
        async post(yol, veri) { istekler.push({ yol, veri }); return { id: 4 }; }
      },
      URLSearchParams,
      location: { hash: '' },
      fetch: async () => ({ ok: true, json: async () => onizleme })
    };
    vm.runInNewContext(fs.readFileSync(require.resolve('../public/js/views/malKabul.js'), 'utf8'), ortam);
    await Views.malKabul.render(container);
    await al('mk-efatura').listeners.change({ target: { files: [{ arrayBuffer: async () => new ArrayBuffer(0) }] } });
    al('#ef-fiyat').listeners.change({ target: { value: secim } });
    await al('#ef-aktar').listeners.click();
    assert.equal(bildirimler.some((b) => b.tur === 'error'), false, JSON.stringify(bildirimler));
    assert.match(al('mk-toplam').textContent, new RegExp(`Maliyet toplamı ${fiyat} TL`));
    assert.match(al('mk-toplam').textContent, /Fatura ödenecek 110 TL/);
    await al('mk-kaydet').listeners.click();
    assert.equal(istekler.length, 1);
    assert.equal(istekler[0].veri.kalemler[0].alis_fiyati, fiyat);
    assert.equal(istekler[0].veri.fatura_odenecek, 110);
    assert.equal(istekler[0].veri.fatura_id, null);
    assert.doesNotMatch(al('mk-toplam').textContent, /Fatura ödenecek/, 'yeni formda önceki tutar taşınmaz');

    // XML'den sonra sipariş seçilirse eski belgenin ödenecek tutarı siparişe taşınmaz.
    await al('mk-efatura').listeners.change({ target: { files: [{ arrayBuffer: async () => new ArrayBuffer(0) }] } });
    await al('#ef-aktar').listeners.click();
    al('mk-siparis').value = '3';
    await al('mk-siparis').listeners.change();
    await al('mk-kaydet').listeners.click();
    assert.equal(istekler[1].veri.fatura_odenecek, null);
    assert.equal(istekler[1].veri.kalemler[0].alis_fiyati, 80);
  });
}
