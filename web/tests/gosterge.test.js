const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

const kaynak = readFileSync(require.resolve('../public/js/views/gosterge.js'), 'utf8');

function oge(dataset = {}) {
  const olaylar = {};
  return {
    dataset,
    classList: { toggle() {} },
    setAttribute() {},
    addEventListener(ad, dinleyici) { olaylar[ad] = dinleyici; },
    yaz(metin) {
      this.value = metin;
      olaylar.input();
    },
    tikla() { olaylar.click(); }
  };
}

async function gostergeyiAc() {
  const kart = oge({ kid: 'satis-1' });
  const kapat = oge();
  const etiket = oge({ satis: '1' });
  const panel = {
    querySelector(secici) {
      if (secici === '.v15-ins-kapat') return kapat;
      if (secici === '.v15-etiket-ac' && this.innerHTML.includes('v15-etiket-ac')) return etiket;
      return null;
    },
    querySelectorAll: () => []
  };
  const alinan = oge();
  const ustu = oge();
  const sepet = {
    querySelector: (secici) => ({ '#v15-hizli-alinan': alinan, '#v15-hizli-ustu': ustu })[secici],
    querySelectorAll(secici) {
      if (secici !== '.v16-bill') return [];
      this.banknotlar = Array.from(this.innerHTML.matchAll(/<button[^>]+data-banknot="([^"]+)"[^>]*>([^<]+)<\/button>/g),
        ([, banknot, metin]) => Object.assign(oge({ banknot }), { metin }));
      return this.banknotlar;
    }
  };
  const formOgeleri = { '#v15-urun-ara': oge(), '#v15-urun-sonuc': oge(), '#v15-hizli-sepet': sepet };
  const form = { ...oge(), querySelector: (secici) => formOgeleri[secici] };
  const arama = oge();
  const sutunlar = oge();
  const anaOgeler = { '#v15-ins': panel, '#v15-hizli': form, '#v16-board-ara': arama, '#v15-cols': sutunlar };
  const container = {
    querySelector: (secici) => anaOgeler[secici],
    querySelectorAll: (secici) => secici === '.v15-card[data-kid]' ? [kart] : []
  };
  const acilanEtiketler = [];
  const window = { matchMedia: () => ({ matches: false }), KullanimEtiketleriAc: (id) => acilanEtiketler.push(id) };
  runInNewContext(kaynak, {
    window,
    CURRENT_USER: { rol: 'kasiyer' },
    document: { getElementById: () => null, addEventListener() {} },
    UI: { esc: String, tarih: () => '', tl: String },
    Api: { get: async (yol) => yol === '/api/satislar?limit=6' ? [{ id: 1, musteri_adi: 'Işık', toplam_tutar: 127.45 }] : null },
    sessionStorage: { getItem: () => JSON.stringify([{ id: 1, ad: 'Test ürünü', satis_fiyati: 127.45, adet: 1 }]) }
  });
  await window.EczamGosterge.render(container);
  return { kart, panel, etiket, acilanEtiketler, sepet, alinan, ustu, arama, sutunlar };
}

test('gosterge: satis karti varsayilan doz veya aclik talimati gostermez', async () => {
  const { kart, panel, etiket, acilanEtiketler } = await gostergeyiAc();
  kart.tikla();
  assert.doesNotMatch(panel.innerHTML, /(?:AÇ|TOK) KARNINA|data-slot=|<strong>1<\/strong>/);
  assert.match(panel.innerHTML, /class="v15-th-slots" role="group" aria-label="4 vakit doz çizelgesi"/);
  etiket.tikla();
  assert.deepEqual(acilanEtiketler, [1]);
});

test('gosterge: hizli odemede Tam kuruslu toplami oldugu gibi alir', async () => {
  const { sepet, alinan, ustu } = await gostergeyiAc();
  sepet.banknotlar.find((b) => b.metin === 'Tam').tikla();
  assert.equal(alinan.value, '127.45');
  assert.match(ustu.innerHTML, /Para üstü: <b class="mono">0<\/b>/);
});

test('gosterge: hizli banknot grubu tedavuldeki kupurleri gosterir', async () => {
  const { sepet } = await gostergeyiAc();
  assert.deepEqual(sepet.banknotlar.filter((b) => b.metin !== 'Tam').map((b) => b.dataset.banknot), ['50', '100', '200']);
  assert.match(sepet.innerHTML, /class="v16-bills" role="group" aria-label="Hızlı banknot seçimi"/);
});

test('gosterge: tahta aramasi Turkce eslestirir ve bos sonucu kayit yokmus gibi gostermez', async () => {
  const { arama, sutunlar } = await gostergeyiAc();
  arama.yaz('ışık');
  assert.match(sutunlar.innerHTML, /data-kid="satis-1"/);
  arama.yaz('eşleşmez');
  assert.doesNotMatch(sutunlar.innerHTML, /data-kid="satis-1"|Henüz satış yok/);
  assert.match(sutunlar.innerHTML, /Aramayla eşleşen kayıt yok/);
  arama.yaz('');
  assert.match(sutunlar.innerHTML, /data-kid="satis-1"/);
});
