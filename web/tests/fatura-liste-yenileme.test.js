const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const test = require('node:test');
const { runInNewContext } = require('node:vm');

const betik = readFileSync(require.resolve('../public/js/views/faturalar.js'), 'utf8');

function ortam() {
  let zaman = 10000;
  let tamCizim = 0;
  let tabloCizimi = 0;
  let veri = { kayitlar: [], sonraki_imlec: null };
  let ozet = { adet: 0, mukerrer: 0, tedarikciler: [] };
  const istekler = [];
  const zamanlayicilar = new Map();
  const dugumler = new Map();
  const kok = { activeElement: null };
  const cipler = [];

  function dugum() {
    const dinleyiciler = new Map();
    return {
      value: '', dataset: {}, isConnected: true, dinleyiciler,
      addEventListener(olay, fn) {
        const liste = dinleyiciler.get(olay) || [];
        liste.push(fn);
        dinleyiciler.set(olay, liste);
      },
      yayinla(olay) {
        for (const fn of dinleyiciler.get(olay) || []) fn({ target: this });
      },
      setAttribute(ad, deger) { this[ad] = deger; },
      focus() { kok.activeElement = this; },
      replaceWith(yeni) {
        assert.equal(dugumler.get('#fa-liste-kart'), this, 'Yalnız sonuç kartı değiştirilmeli');
        assert.equal(yeni.id, 'fa-liste-kart');
        this.isConnected = false;
        dugumler.set('#fa-liste-kart', yeni);
        tabloCizimi++;
      }
    };
  }

  const container = {
    isConnected: true,
    ownerDocument: { createElement: () => dugum() },
    getRootNode: () => kok,
    querySelector: (secici) => dugumler.get(secici) || null,
    querySelectorAll: (secici) => secici === '[data-fa-durum]' ? cipler : [],
    set innerHTML(html) {
      tamCizim++;
      kok.activeElement = null;
      dugumler.clear();
      for (const [, id] of html.matchAll(/\bid="([^"]+)"/g)) dugumler.set('#' + id, dugum());
      dugumler.get('#fa-liste-kart').innerHTML = html;
      for (const durum of ['', 'mukerrer']) {
        const sayac = {};
        const cip = dugum();
        cip.dataset.faDurum = durum;
        cip.querySelector = () => sayac;
        cipler.push(cip);
      }
    }
  };
  const view = { kok: container, filtre: { q: '' } };
  const baglam = {
    view, container, URLSearchParams,
    Date: class extends Date { static now() { return zaman; } },
    setTimeout(fn, ms) {
      const id = {};
      zamanlayicilar.set(id, { fn, ms });
      return id;
    },
    clearTimeout: (id) => zamanlayicilar.delete(id),
    Api: {
      kisaSureli(adres) { return this.get(adres); },
      get(adres) {
        istekler.push(adres);
        if (adres.startsWith('/api/faturalar?')) return veri;
        if (adres.startsWith('/api/faturalar/ozet?')) return ozet;
        return {};
      }
    },
    UI: { kilitli: (f) => f, tl: String, esc: String, tarih: String, toast: (mesaj) => assert.fail(mesaj) },
    WebDil: { t: String }, SayfaIsleri: { istek: (_kok, fn) => fn() },
    ONAY_ROLLERI: ['admin', 'eczaci'], silinebilirMi: () => false, ustOge: (kok, secici) => kok.querySelector(secici),
    DURUM_SECENEK: [], SIRALAR: [], DURUM_CIPLERI: [['', 'Tümü', 'adet', ''], ['mukerrer', 'Mükerrer', 'mukerrer', 'warn']],
    ODEME_HIZLI: [], ODEME_SEKLI: {}, TIP_SECENEK: [], KAYNAK: {},
    yzUyarisi: () => '', faturaSayisi: String, fotoYuklemeDurumunuYansit() {},
    faturaAdi: (f) => f.fatura_no, mukerrerBaglantisi: () => '', belgeRozeti: () => '',
    odemeSekliRozeti: () => '', vadeYazisi: () => '', belgeParasi: String, durumRozeti: (f) => f.durum
  };
  runInNewContext(
    betik.slice(betik.indexOf('  let yoklama ='), betik.indexOf('  async function ocrSonucunuBekle(')) +
    '\nconst listeIstekleri = new WeakMap(); let aktifFotoYukleme = null;\n' +
    betik.slice(betik.indexOf('  async function listeCiz('), betik.indexOf('  const KOLON =')),
    baglam
  );

  return {
    view, container, kok, dugumler, cipler, istekler,
    ciz: (imlecler) => baglam.listeCiz(container, view, imlecler),
    yenile: () => view.listeGorunumu.yenile(),
    yenilemeIste: () => baglam.listeYenilemesiniIste(container, view),
    zaman: (deger) => { zaman = deger; },
    veri: (deger, yeniOzet = ozet) => { veri = deger; ozet = yeniOzet; },
    sayilar: () => ({ tamCizim, tabloCizimi }),
    async zamanlayiciyiCalistir(ms) {
      const [id, { fn }] = [...zamanlayicilar].find(([, is]) => is.ms === ms) || [];
      assert.ok(id, `${ms} ms zamanlayıcısı bulunmalı`);
      zamanlayicilar.delete(id);
      await fn();
    }
  };
}

test('liste yenilemesi filtre düğümlerini, yazılan değeri, odağı ve imleç seçimini korur', async () => {
  const o = ortam();
  await o.ciz();
  const filtreler = [...o.dugumler].filter(([id]) => /^#fa-(q|bas|bit|durum|tip|tedarikci|odeme-sekli)$/.test(id));
  const arama = o.dugumler.get('#fa-q');
  arama.value = 'Sentetik ürün 1 ';
  arama.selectionStart = 3;
  arama.selectionEnd = 8;
  arama.selectionDirection = 'backward';
  arama.focus();
  arama.yayinla('input');
  o.veri({ kayitlar: [{ id: 42, fatura_no: 'SENTETIK-42', tarih: '2026-12-01', durum: 'hata' }], sonraki_imlec: null },
    { adet: 2, mukerrer: 1, toplam: 10, kdv: 1, tedarikciler: [] });
  await o.zamanlayiciyiCalistir(350);
  assert.equal(o.kok.activeElement, arama);
  assert.equal(arama.value, 'Sentetik ürün 1 ');
  assert.deepEqual([arama.selectionStart, arama.selectionEnd, arama.selectionDirection], [3, 8, 'backward']);
  for (const [id, dugum] of filtreler) assert.equal(o.dugumler.get(id), dugum, id);
  assert.deepEqual(o.sayilar(), { tamCizim: 1, tabloCizimi: 1 });
  assert.match(o.dugumler.get('#fa-liste-kart').innerHTML, /SENTETIK-42/);
  assert.equal(o.cipler[0].querySelector().textContent, '2');
  assert.equal(o.cipler[1].querySelector().textContent, '1');
  await o.ciz();
  assert.equal(arama.dinleyiciler.get('input').length, 1);
  assert.equal(o.dugumler.get('#fa-foto').dinleyiciler.get('change').length, 1);
  assert.equal(o.dugumler.get('#fa-liste-kart').dinleyiciler.get('drop').length, 1);
});

test('yazarken otomatik yenileme istek göndermeden ertelenir, durunca tablo ve sayaçlar yenilenir', async () => {
  const o = ortam();
  await o.ciz();
  const arama = o.dugumler.get('#fa-q');
  arama.focus();
  arama.value = 'Sentetik';
  arama.yayinla('input');
  o.zaman(10999);
  const istekSayisi = o.istekler.length;
  await o.yenile();
  assert.equal(o.istekler.length, istekSayisi);
  assert.equal(o.sayilar().tabloCizimi, 0);
  o.zaman(11000);
  await o.zamanlayiciyiCalistir(3000);
  assert.equal(o.sayilar().tabloCizimi, 1);
  assert.equal(o.kok.activeElement, arama);
});

test('otomatik istek sürerken yazmaya başlanırsa geç gelen yanıt çizilmez', async () => {
  const o = ortam();
  await o.ciz();
  let yanitla;
  o.veri(new Promise((resolve) => { yanitla = resolve; }));
  const yenileme = o.yenile();
  o.zaman(10500);
  const arama = o.dugumler.get('#fa-q');
  arama.focus();
  arama.value = 'Sentetik arama';
  arama.yayinla('input');
  yanitla({ kayitlar: [], sonraki_imlec: null });
  await yenileme;
  assert.equal(o.sayilar().tabloCizimi, 0);
  o.zaman(11500);
  o.veri({ kayitlar: [], sonraki_imlec: null });
  await o.zamanlayiciyiCalistir(3000);
  assert.equal(o.sayilar().tabloCizimi, 1);
  assert.equal(o.kok.activeElement, arama);
});

test('geç arama yanıtı yalnız sonuç kartını değiştirir; güncel metin, odak ve yükleme girdileri korunur', async () => {
  const o = ortam();
  await o.ciz();
  const arama = o.dugumler.get('#fa-q');
  const ilkListe = o.dugumler.get('#fa-liste-kart');
  const dosya = o.dugumler.get('#fa-foto');
  const ilerleme = o.dugumler.get('#fa-yukleme');
  dosya.disabled = true;
  ilerleme.hidden = false;
  arama.focus();
  arama.value = 'Deneme';
  arama.yayinla('input');
  let yanitla;
  o.veri(new Promise((resolve) => { yanitla = resolve; }));
  const aramaIstegi = o.ciz([null]);
  arama.value = 'Deneme Urun 1 ';
  arama.yayinla('input');
  yanitla({ kayitlar: [], sonraki_imlec: null });
  await aramaIstegi;
  assert.equal(ilkListe.isConnected, false);
  assert.notEqual(o.dugumler.get('#fa-liste-kart'), ilkListe);
  assert.equal(o.dugumler.get('#fa-liste-kart')['aria-labelledby'], 'fa-liste-baslik');
  assert.equal(o.dugumler.get('#fa-liste-kart').dinleyiciler.get('drop').length, 1);
  assert.equal(o.dugumler.get('#fa-q'), arama);
  assert.equal(arama.value, 'Deneme Urun 1 ');
  assert.equal(o.kok.activeElement, arama);
  assert.equal(o.dugumler.get('#fa-foto'), dosya);
  assert.equal(dosya.disabled, true);
  assert.equal(o.dugumler.get('#fa-yukleme'), ilerleme);
  assert.equal(ilerleme.hidden, false);
});

test('arama odağı bırakılınca son değişiklik yeni olsa da otomatik yenileme sürer ve sayfa korunur', async () => {
  const o = ortam();
  await o.ciz();
  const arama = o.dugumler.get('#fa-q');
  arama.value = 'Sentetik';
  arama.yayinla('input');
  await o.ciz([null, 'sentetik-imlec']);
  const baskaAlan = o.dugumler.get('#fa-bas');
  baskaAlan.value = '2026-12';
  baskaAlan.focus();
  await o.yenile();
  assert.match(o.istekler.at(-3), /imlec=sentetik-imlec/);
  assert.equal(o.kok.activeElement, baskaAlan);
  assert.equal(baskaAlan.value, '2026-12');
  assert.equal(o.sayilar().tabloCizimi, 2);
});

test('yükleme sonrası birleştirilen yenileme açık listenin güncel yenileyicisini kullanır', async () => {
  const o = ortam();
  await o.ciz();
  o.yenilemeIste();
  await o.zamanlayiciyiCalistir(3000);
  assert.equal(o.sayilar().tabloCizimi, 1);
  const istekSayisi = o.istekler.length;
  o.yenilemeIste();
  o.view.acik = 42;
  await o.zamanlayiciyiCalistir(3000);
  assert.equal(o.istekler.length, istekSayisi);
  assert.equal(o.sayilar().tamCizim, 1);
});

test('otomatik yenileme seçili ayrıntıyı ve araç çubuğundaki girişleri yeniden çizmez', async () => {
  const o = ortam();
  await o.ciz();
  const detay = o.dugumler.get('#fa-secili-detay');
  detay.innerHTML = '<p>Sentetik ayrıntı</p>';
  o.view.seciliFaturaId = 42;
  const yukleme = o.dugumler.get('#fa-foto');
  const izin = o.dugumler.get('#fa-otomatik-stok');
  izin.checked = false;
  await o.yenile();
  assert.equal(detay.innerHTML, '<p>Sentetik ayrıntı</p>');
  assert.equal(o.dugumler.get('#fa-foto'), yukleme);
  assert.equal(o.dugumler.get('#fa-otomatik-stok'), izin);
  assert.equal(izin.checked, false);
});
