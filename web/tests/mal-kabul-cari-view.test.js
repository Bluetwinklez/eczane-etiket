const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function eleman() {
  return { value: '', checked: true, innerHTML: '', textContent: '', listeners: {}, isConnected: true,
    focus() { this.odak = true; },
    addEventListener(tur, fn) { this.listeners[tur] = fn; },
    querySelectorAll() { return []; }, closest() { return this; } };
}

function hazirla() {
  const elemanlar = new Map();
  const al = (id) => {
    if (!elemanlar.has(id)) elemanlar.set(id, eleman());
    return elemanlar.get(id);
  };
  const container = eleman();
  Object.defineProperty(container, 'innerHTML', {
    get() { return this.html; },
    set(html) {
      this.html = html;
      for (const id of elemanlar.keys()) {
        if (id.startsWith('mk-') && id !== 'mk-panel') elemanlar.delete(id);
      }
    }
  });
  container.querySelector = (s) => al(s.slice(1));
  const panel = al('mk-panel');
  panel.hidden = true;
  let taslakVar;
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
    SayfaIsleri: { taslak(kok, fn) { assert.equal(kok, container); taslakVar = fn; } },
    window: { FormPanel: {
      ac(hedef) { assert.equal(hedef, panel); panel.hidden = false; },
      kapat() { panel.hidden = true; }
    }, UrunSecici: { html: () => '', kur() {}, bagla() {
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
        if (yol === '/api/siparisler') return [{ id: 3, durum: 'beklemede', kalem_sayisi: 1 }];
        if (yol === '/api/faturalar/5/mal-kabul-onizleme') return onizleme;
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
  return { Views, ortam, container, al, panel, bildirimler, istekler, taslakVar: () => taslakVar() };
}

for (const [secim, fiyat] of [['haric', 100], ['dahil', 110]]) {
  test(`XML önizlemede KDV ${secim} seçimi maliyete uygulanır; ödenecek 110 TL ayrıca gönderilir`, async () => {
    const { Views, ortam, container, al, panel, bildirimler, istekler, taslakVar } = hazirla();
    await Views.malKabul.render(container);
    assert.match(container.innerHTML, /Geçmiş Mal Kabuller[\s\S]*class="form-panel genis" id="mk-panel"[^>]* hidden>/);
    assert.equal(panel.hidden, true);
    ortam.window.FormPanel.ac(al('mk-panel'));
    await al('mk-efatura').listeners.change({ target: { files: [{ arrayBuffer: async () => new ArrayBuffer(0) }] } });
    al('#ef-fiyat').listeners.change({ target: { value: secim } });
    await al('#ef-aktar').listeners.click();
    assert.equal(bildirimler.some((b) => b.tur === 'error'), false, JSON.stringify(bildirimler));
    assert.match(al('mk-toplam').textContent, new RegExp(`Maliyet toplamı ${fiyat} TL`));
    assert.equal(taslakVar(), true);
    ortam.window.FormPanel.kapat();
    container.listeners['eczam:sayfa-gosterildi']();
    assert.equal(panel.hidden, false);
    assert.match(al('mk-toplam').textContent, /Fatura ödenecek 110 TL/);
    await al('mk-kaydet').listeners.click();
    assert.equal(panel.hidden, true);
    assert.equal(taslakVar(), false);
    assert.equal(istekler.length, 1);
    assert.equal(istekler[0].veri.kalemler[0].alis_fiyati, fiyat);
    assert.equal(istekler[0].veri.fatura_odenecek, 110);
    assert.equal(istekler[0].veri.fatura_id, null);
    assert.doesNotMatch(al('mk-toplam').textContent, /Fatura ödenecek/, 'yeni formda önceki tutar taşınmaz');

    ortam.window.FormPanel.ac(al('mk-panel'));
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

test('Sipariş bağlantısı paneli açar ve bekleyen kalemi getirir', async () => {
  const { Views, container, al, panel, taslakVar } = hazirla();
  await Views.malKabul.render(container, { sorgu: new URLSearchParams('siparis=3') });
  assert.equal(panel.hidden, false);
  assert.equal(al('mk-siparis').value, '3');
  assert.match(al('mk-satirlar').innerHTML, /Sentetik Ürün/);
  assert.equal(taslakVar(), true);
});

test('Okutma bağlantısı kodu giriş alanına getirir ve odağı okuyucuya verir', async () => {
  const { Views, container, al, panel, taslakVar } = hazirla();
  await Views.malKabul.render(container, { sorgu: new URLSearchParams('barkod=9900000000001') });
  assert.equal(panel.hidden, false);
  assert.equal(al('mk-okut').odak, true);
  assert.equal(al('mk-okut').value, '9900000000001');
  assert.equal(taslakVar(), true);
});

test('Fatura bağlantısı paneli ve önizlemeyi birlikte açar', async () => {
  const { Views, container, al, panel } = hazirla();
  await Views.malKabul.render(container, { sorgu: new URLSearchParams('psf=5') });
  assert.equal(panel.hidden, false);
  assert.equal(typeof al('#ef-aktar').listeners.click, 'function');
});
