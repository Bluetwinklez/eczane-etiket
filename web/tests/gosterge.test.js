const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const KullanimEtiketi = require('../public/js/kullanimEtiketi');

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
    tikla() { olaylar.click(); },
    degistir() { olaylar.change(); }
  };
}

async function gostergeyiAc(kalemler = [], { rol = 'kasiyer', yanitlar = {} } = {}) {
  const kart = oge({ kid: 'satis-1' });
  const kapat = oge();
  const etiket = oge({ satis: '1' });
  const onizleme = { innerHTML: '' };
  const dozlar = { innerHTML: '' };
  const kalemSec = oge();
  const panel = {
    querySelector(secici) {
      if (secici === '.v15-ins-kapat') return kapat;
      if (secici === '.v15-etiket-ac' && this.innerHTML.includes('v15-etiket-ac')) return etiket;
      if (secici === '.v15-thermal' && this.innerHTML.includes('v15-thermal')) return onizleme;
      return null;
    },
    querySelectorAll: () => []
  };
  onizleme.querySelector = (secici) => {
    if (secici === '.v15-th-veri') return dozlar;
    if (secici === '.v15-th-kalem' && onizleme.innerHTML.includes('v15-th-kalem')) return kalemSec;
    return null;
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
  const istekler = [];
  const window = { KullanimEtiketi, matchMedia: () => ({ matches: false }), KullanimEtiketleriAc: (id) => acilanEtiketler.push(id) };
  runInNewContext(kaynak, {
    window,
    CURRENT_USER: { rol },
    document: { getElementById: () => null, addEventListener() {} },
    UI: { esc: String, tarih: () => '', tl: String },
    Api: { get: async (yol) => {
      istekler.push(yol);
      return {
        '/api/satislar?limit=6': [{ id: 1, musteri_adi: 'Işık', toplam_tutar: 127.45 }],
        '/api/satislar/1/kullanim-etiketleri': { kalemler },
        ...yanitlar
      }[yol];
    } },
    sessionStorage: { getItem: () => JSON.stringify([{ id: 1, ad: 'Test ürünü', satis_fiyati: 127.45, adet: 1 }]) }
  });
  await window.EczamGosterge.render(container);
  return { kart, panel, etiket, acilanEtiketler, sepet, alinan, ustu, arama, sutunlar, onizleme, kalemSec, dozlar, container, istekler };
}

test('gosterge: onizleme secili satis kaleminin kayitli dozunu ve ac/tok bilgisini gosterir', async () => {
  const { kart, onizleme, kalemSec, dozlar } = await gostergeyiAc([
    { ilac_adi: 'Deneme A', kullanim: 'Günde 2 kez 1,5 tablet, ÖĞLE - GECE, yemekle birlikte.' },
    { ilac_adi: 'Deneme B', kullanim: '2x3 tok' },
    { ilac_adi: 'Deneme C', kullanim: 'Aç karnına kullanmayın.' },
    { ilac_adi: 'Deneme D', kullanim: null },
    { ilac_adi: 'Deneme E', kullanim: 'Sabah 1 tablet, akşam 2 tablet, yemekten önce.' },
    { ilac_adi: 'Deneme F', kullanim: '2x1 sabah akşam. Sabah aç karnına, akşam tok karnına.' },
    { ilac_adi: 'Deneme G', kullanim: '2x1 aç tok' },
    { ilac_adi: 'Deneme H', kullanim: '2x1 sabah tok kullanılmamalı.' },
    { ilac_adi: 'Etiket dışı ürün', urun_tipi: 'kozmetik', kullanim: '1x4 gece tok' }
  ]);
  kart.tikla();
  await new Promise(setImmediate);
  assert.match(onizleme.innerHTML, /SABAH<\/small><strong>—<\/strong>/);
  assert.match(onizleme.innerHTML, /ÖĞLE<\/small><strong>1,5<\/strong>/);
  assert.match(onizleme.innerHTML, /GECE<\/small><strong>1,5<\/strong>/);
  assert.match(onizleme.innerHTML, /TOK KARNINA/);
  assert.doesNotMatch(onizleme.innerHTML, /Etiket dışı ürün|data-slot=/);
  const sec = (i) => { kalemSec.value = i; kalemSec.degistir(); };
  sec('1');
  assert.match(dozlar.innerHTML, /TOK KARNINA/);
  assert.equal((dozlar.innerHTML.match(/<strong>—<\/strong>/g) || []).length, 4);
  for (const i of ['2', '3']) {
    sec(i);
    assert.doesNotMatch(dozlar.innerHTML, /(?:AÇ|TOK) KARNINA/);
    assert.equal((dozlar.innerHTML.match(/<strong>—<\/strong>/g) || []).length, 4);
  }
  sec('4');
  assert.match(dozlar.innerHTML, /SABAH<\/small><strong>1<\/strong>/);
  assert.match(dozlar.innerHTML, /AKŞAM<\/small><strong>2<\/strong>/);
  assert.match(dozlar.innerHTML, /AÇ KARNINA/);
  sec('5');
  assert.doesNotMatch(dozlar.innerHTML, /(?:AÇ|TOK) KARNINA/);
  for (const i of ['6', '7']) {
    sec(i);
    assert.doesNotMatch(dozlar.innerHTML, /(?:AÇ|TOK) KARNINA/);
    assert.equal((dozlar.innerHTML.match(/<strong>—<\/strong>/g) || []).length, 4);
  }
});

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

test('gosterge: stok özetini KPI ve Fatura & SKT sütununda kullanır, arama boş durumunu korur', async () => {
  const { arama, sutunlar, container, istekler } = await gostergeyiAc([], {
    rol: 'admin',
    yanitlar: {
      '/api/ilaclar/ozet?skt_ornek=1': {
        kritik_stok: 3,
        skt_yaklasan: 5,
        skt_ornek: { parti_id: 42, ad: 'İnce Ürün', stok: 2, skt: '2026-12-20', parti_no: 'P1' }
      },
      '/api/faturalar?durum=onay_bekleyen&sirala=tarih&yon=artan': [{ id: 7, fatura_no: 'F1' }],
      '/api/faturalar?durum=hata&sirala=tarih&yon=artan': []
    }
  });

  assert.deepEqual(istekler.filter((yol) => yol.startsWith('/api/ilaclar')), ['/api/ilaclar/ozet?skt_ornek=1']);
  assert.match(container.innerHTML, /Stok uyarıları<\/span><b class="v15-kpi-deger">8<\/b>/);
  assert.match(container.innerHTML, /Kritik stok: <b>3<\/b>/);
  assert.match(container.innerHTML, /SKT \(&lt;30 gün\): <b class="v15-kritik">5<\/b>/);
  assert.match(container.innerHTML, /Açık emanet kaydı yok\./);

  arama.yaz('ince ürün');
  assert.match(sutunlar.innerHTML, /Fatura &amp; SKT<\/span><span class="mono">6<\/span>/);
  assert.match(sutunlar.innerHTML, /data-kid="skt-42"/);
  assert.doesNotMatch(sutunlar.innerHTML, /data-kid="fatura-7"/);

  arama.yaz('eşleşmez');
  const hazirSutunu = sutunlar.innerHTML.split('data-sutun="hazir"')[1];
  assert.equal((hazirSutunu.match(/Aramayla eşleşen kayıt yok\./g) || []).length, 2);
  assert.doesNotMatch(hazirSutunu, /data-kid=|Açık emanet kaydı yok|Onay bekleyen fatura veya yaklaşan SKT yok/);

  arama.yaz('');
  assert.match(sutunlar.innerHTML, /data-kid="skt-42"/);
  assert.match(sutunlar.innerHTML, /data-kid="fatura-7"/);
});
