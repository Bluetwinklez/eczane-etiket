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
  const belgeDinleyicileri = new Set();
  const window = { KullanimEtiketi, matchMedia: () => ({ matches: false }), KullanimEtiketleriAc: (id) => acilanEtiketler.push(id) };
  runInNewContext(kaynak, {
    window,
    CURRENT_USER: { rol },
    document: {
      getElementById: () => null,
      addEventListener: (_tur, dinleyici) => belgeDinleyicileri.add(dinleyici),
      removeEventListener: (_tur, dinleyici) => belgeDinleyicileri.delete(dinleyici)
    },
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
  return { kart, panel, etiket, acilanEtiketler, sepet, alinan, ustu, arama, sutunlar, onizleme, kalemSec, dozlar, container, istekler, window, belgeDinleyicileri };
}

test('gosterge: ayni kutuda yeniden cizim Escape ve / dinleyicilerini biriktirmez, kopan panel dinleyiciyi hemen birakir', async () => {
  const { window, container, panel, belgeDinleyicileri } = await gostergeyiAc();
  // 1 genel kisayol (F3/F4/F6/F10, bir kez baglanir) + Escape + /
  const genel = [...belgeDinleyicileri][0];
  assert.equal(belgeDinleyicileri.size, 3);
  await window.EczamGosterge.render(container);
  await window.EczamGosterge.render(container);
  assert.equal(belgeDinleyicileri.size, 3);
  // Panel belgeden koptuysa ilk tus olayi sayfanin iki dinleyicisini de kaldirir
  panel.isConnected = false;
  [...belgeDinleyicileri][1]({ key: 'a', target: {} });
  assert.deepEqual([...belgeDinleyicileri], [genel]);
});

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
  assert.match(container.innerHTML, /Stok uyarıları<\/span><b class="value v15-kpi-deger">8<\/b>/);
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

test('günün özeti API verilerini, gerçek kısayolları ve yetkili fatura panelini gösterir', async () => {
  const yanitlar = {
    '/api/satislar/panel-ozet': {
      gunluk: [{ toplam: 180, adet: 2 }], bugun_recete: 1,
      saatlik_tam: [{ saat: 2, toplam: 180, adet: 2 }],
      tahsilat: { nakit: 60, kredi_karti: 120 },
      son_iadeler: [{ id: 2, satis_id: 1, toplam_tutar: 10, odeme_tipi: 'nakit' }]
    },
    '/api/ilaclar/ozet?skt_ornek=1': {
      kritik_stok: 2, miadi_yaklasan: 3,
      kritik_ornekler: [{ ad: 'Deneme Urun 1', stok: 1, kritik_stok: 2 }],
      miat_ornekleri: [{ ad: 'Deneme Urun 2', skt: '2026-12-20', durum: 'yaklasiyor' }]
    },
    '/api/faturalar?durum=onay_bekleyen&sirala=tarih&yon=artan': [
      { id: 3, tedarikci_ad: 'Deneme Depo', fatura_no: 'Deneme Fatura', toplam: 210 }
    ],
    '/api/faturalar?durum=hata&sirala=tarih&yon=artan': []
  };
  const { container } = await gostergeyiAc([], { rol: 'admin', yanitlar });
  const html = container.innerHTML;
  assert.match(html, /Bugünkü Satış<\/h3><strong class="value">180<\/strong>/);
  assert.match(html, /Reçete Sayısı<\/h3><strong class="value">1<\/strong>/);
  assert.match(html, /Miadı Yaklaşan<\/h3><strong class="value">3<\/strong>/);
  assert.match(html, /Son İşlemler[\s\S]*?data-ozet-kart="satis-1"[^>]*>Işık/);
  assert.match(html, /href="#iadeler">Fiş #1<\/a>[\s\S]*?<strong>-10<\/strong>[\s\S]*?İade alındı/);
  assert.match(html, /Acil Stok ve Miat Uyarıları[\s\S]*?Deneme Urun 1[\s\S]*?Deneme Urun 2/);
  assert.match(html, /Onay Bekleyen Faturalar[\s\S]*?Deneme Fatura/);
  assert.match(html, /02:00 · 180 · 2 satış/);
  assert.match(html, /Tahsilat Kırılımı[\s\S]*?Kart<\/span><strong>120<\/strong>/);
  assert.match(html, /href="#satis"><span>Satış <span class="tk">F2<\/span>/);
  const kasiyer = await gostergeyiAc();
  assert.doesNotMatch(kasiyer.container.innerHTML, /Onay Bekleyen Faturalar/);
  assert.match(kasiyer.container.innerHTML, /Bugünkü Satış<\/h3><strong class="value">—<\/strong>/);
});

function ertelenmis() {
  let coz;
  const soz = new Promise((resolve) => { coz = resolve; });
  return { soz, coz };
}

test('gosterge: ilk KPI destek kartlari beklerken hemen cizilir, geciken kartlar bagimsiz dolar', async () => {
  const hedefS = ertelenmis();
  const faturaS = ertelenmis();
  const emanetS = ertelenmis();
  const stokS = ertelenmis();
  const sgkS = ertelenmis();

  const slotlar = {
    '[data-kpi="hedef"]': { innerHTML: '' },
    '[data-slot="yapilacak"]': { innerHTML: '' },
    '[data-ribbon="faturalar"]': { href: '', innerHTML: '', setAttribute(k, v) { this[k] = v; } },
    '[data-ribbon="emanetler"]': { innerHTML: '' },
    '[data-footer="emanet"]': { innerHTML: '' },
    '[data-slot="sgk"]': { innerHTML: '' },
    '.v15-fpill[data-filtre="tumu"]': { textContent: '' },
    '#v15-cols': { innerHTML: '' },
    '#v15-ins': { innerHTML: '', querySelector: () => oge(), querySelectorAll: () => [] },
    '#v15-hizli': null,
    '#v16-board-ara': oge()
  };
  const container = {
    isConnected: true,
    innerHTML: '',
    querySelector: (s) => slotlar[s] || null,
    querySelectorAll: () => []
  };
  const window = { KullanimEtiketi, matchMedia: () => ({ matches: false }) };
  runInNewContext(kaynak, {
    window,
    CURRENT_USER: { rol: 'admin' },
    Ikon: { svg: () => '' },
    document: { getElementById: () => null, addEventListener() {} },
    UI: { esc: String, tarih: (v) => String(v || ''), tl: (n) => `${n} TL` },
    Api: {
      get: (yol) => {
        if (yol === '/api/satislar/panel-ozet') return Promise.resolve({ gunluk: [{ toplam: 100, adet: 2 }, { toplam: 250, adet: 5 }] });
        if (yol === '/api/ilaclar/ozet?skt_ornek=1') return Promise.resolve({ kritik_stok: 4, skt_yaklasan: 1 });
        if (yol === '/api/hedefler/aktif') return hedefS.soz;
        if (yol.startsWith('/api/faturalar?durum=onay_bekleyen')) return faturaS.soz;
        if (yol.startsWith('/api/faturalar?durum=hata')) return Promise.resolve([]);
        if (yol === '/api/emanetler') return emanetS.soz;
        if (yol === '/api/stok-analizi/ozet') return stokS.soz;
        if (yol === '/api/satislar/sgk-gruplari') return sgkS.soz;
        return Promise.resolve([]);
      }
    },
    sessionStorage: { getItem: () => '[]' }
  });

  // Destek kartlari henuz donmeden render tamamlanir ve ilk KPI cizilir.
  await window.EczamGosterge.render(container);
  assert.match(container.innerHTML, /250 TL/);
  assert.match(container.innerHTML, /Stok uyarıları<\/span><b class="value v15-kpi-deger">5<\/b>/);
  assert.doesNotMatch(container.innerHTML, /Geciken Depo/);

  // Destek kartlari sonradan bagimsiz olarak gelir.
  hedefS.coz({ hedef: 1000, gerceklesen: 400 });
  faturaS.coz([{ id: 99, fatura_no: 'F-99', tedarikci_ad: 'Geciken Depo', kalem_sayisi: 3 }]);
  emanetS.coz([{ id: 5, durum: 'acik', karsi_eczane: 'Deneme Eczanesi', ilac_adi: 'Deneme Urun 1', adet: 2 }]);
  stokS.coz({ bitecek: 7, skt_riskli: 2, skt_risk_deger: 50, satmayan: 1 });
  sgkS.coz({ bugun: { A: { adet: 1, tutar: 50 } }, ay: { A: { adet: 2, tutar: 100 } } });
  await new Promise(setImmediate);

  assert.match(slotlar['[data-kpi="hedef"]'].innerHTML, /%40/);
  assert.match(slotlar['#v15-cols'].innerHTML, /Geciken Depo/);
  assert.equal(slotlar['[data-ribbon="faturalar"]'].href, '#faturalar?durum=onay_bekleyen');
  assert.match(slotlar['[data-ribbon="faturalar"]'].innerHTML, /v15-cnt">1/);
  assert.match(slotlar['[data-slot="yapilacak"]'].innerHTML, /Bitecek \/ tükenen: 7/);
  assert.match(slotlar['[data-slot="sgk"]'].innerHTML, /SGK reçete grupları/);
});

test('gosterge: yeni rotaya gecildiginde eski destek karti yaniti DOM uzerine yazmaz', async () => {
  const hedefS = ertelenmis();
  const faturaS = ertelenmis();
  const slotlar = {
    '[data-kpi="hedef"]': { innerHTML: 'BASLANGIC' },
    '[data-ribbon="faturalar"]': { href: '#faturalar', innerHTML: 'BASLANGIC', setAttribute(k, v) { this[k] = v; } },
    '#v15-cols': { innerHTML: 'BASLANGIC' },
    '#v15-ins': { innerHTML: '', querySelector: () => oge(), querySelectorAll: () => [] },
    '#v15-hizli': null,
    '#v16-board-ara': oge()
  };
  const container = {
    isConnected: true,
    innerHTML: '',
    querySelector: (s) => slotlar[s] || null,
    querySelectorAll: () => []
  };
  const window = { KullanimEtiketi, matchMedia: () => ({ matches: false }) };
  runInNewContext(kaynak, {
    window,
    CURRENT_USER: { rol: 'admin' },
    Ikon: { svg: () => '' },
    document: { getElementById: () => null, addEventListener() {} },
    UI: { esc: String, tarih: (v) => String(v || ''), tl: (n) => `${n} TL` },
    Api: {
      get: (yol) => {
        if (yol === '/api/satislar/panel-ozet') return Promise.resolve({ gunluk: [{ toplam: 10, adet: 1 }] });
        if (yol === '/api/ilaclar/ozet?skt_ornek=1') return Promise.resolve({ kritik_stok: 0, skt_yaklasan: 0 });
        if (yol === '/api/hedefler/aktif') return hedefS.soz;
        if (yol.startsWith('/api/faturalar?durum=onay_bekleyen')) return faturaS.soz;
        return Promise.resolve([]);
      }
    },
    sessionStorage: { getItem: () => '[]' }
  });

  await window.EczamGosterge.render(container);
  // Kullanici baska rotaya gecti -> eski container artik bagli degil.
  container.isConnected = false;
  hedefS.coz({ hedef: 500, gerceklesen: 250 });
  faturaS.coz([{ id: 77, fatura_no: 'ESKI-77', tedarikci_ad: 'Eski Yanit' }]);
  await new Promise(setImmediate);

  assert.equal(slotlar['[data-kpi="hedef"]'].innerHTML, 'BASLANGIC');
  assert.equal(slotlar['#v15-cols'].innerHTML, 'BASLANGIC');
  assert.equal(slotlar['[data-ribbon="faturalar"]'].href, '#faturalar');
});

test('anasayfa klasik: ilk KPI destek kartlari beklerken cizilir ve rota degisince eski yanit yoksayilir', async () => {
  const anasayfaKaynak = readFileSync(require.resolve('../public/js/views/anasayfa.js'), 'utf8');
  const oneriS = ertelenmis();
  const hedefS = ertelenmis();
  const slotlar = {
    '[data-slot="oneri"]': { innerHTML: 'BOS' },
    '[data-slot="promo"]': { innerHTML: 'BOS' },
    '[data-slot="bekleyen"]': { innerHTML: '' },
    '[data-slot="ekip"]': { innerHTML: '' },
    '[data-slot="duyuru"]': { innerHTML: '' },
    '#hizli-ara': oge(),
    '#hizli-ara-input': { value: '' }
  };
  const container = {
    isConnected: true,
    innerHTML: '',
    appendChild() {},
    prepend() {},
    querySelector: (s) => slotlar[s] || null,
    querySelectorAll: () => []
  };
  const baglam = {
    window: {},
    CURRENT_USER: { rol: 'eczaci' },
    localStorage: { getItem: () => 'klasik', setItem() {} },
    document: {
      createElement: () => ({ className: '', innerHTML: '', querySelectorAll: () => [] })
    },
    Ikon: { svg: () => '' },
    UI: { esc: String, kilitli: (f) => f, bugun: () => '2026-12-16', tarih: (v) => String(v || ''), tl: (n) => `${n} TL` },
    Api: {
      get: (yol) => {
        if (yol === '/api/satislar/panel-ozet') {
          const gunluk = Array.from({ length: 14 }, (_, i) => ({ gun: `2026-12-${String(i + 1).padStart(2, '0')}`, toplam: i === 13 ? 333 : 10, adet: i === 13 ? 4 : 1 }));
          return Promise.resolve({ gunluk, son_satislar: [], kategoriler: [] });
        }
        if (yol === '/api/ilaclar/ozet') return Promise.resolve({ kritik_stok: 2, skt_yaklasan: 1 });
        if (yol === '/api/oneriler') return oneriS.soz;
        if (yol === '/api/hedefler/aktif') return hedefS.soz;
        return Promise.resolve([]);
      }
    }
  };
  runInNewContext(`${anasayfaKaynak}\nwindow.AnaSayfaView = AnaSayfaView;`, baglam);

  await baglam.window.AnaSayfaView.render(container);
  assert.match(container.innerHTML, /333 TL/);
  assert.match(container.innerHTML, /Kritik Stok/);

  container.isConnected = false;
  oneriS.coz({ bitmek_uzere: [], skt_indirim: [], mesajlar: [], gun_sonu: { ciro: 1, dun_ciro: 1, satis_adedi: 1 }, olu_stok: { adet: 0, gun: 30 } });
  hedefS.coz({ hedef: 1000, gerceklesen: 500, yuzde: 50 });
  await new Promise(setImmediate);

  assert.equal(slotlar['[data-slot="oneri"]'].innerHTML, 'BOS');
  assert.equal(slotlar['[data-slot="promo"]'].innerHTML, 'BOS');
});
