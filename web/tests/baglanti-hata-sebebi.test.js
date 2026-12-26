const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');

const baglanKaynak = readFileSync(join(__dirname, '../../mobil-uygulama/www/baglan.js'), 'utf8');
const baglanHtml = readFileSync(join(__dirname, '../../mobil-uygulama/www/index.html'), 'utf8');
const baglanCss = readFileSync(join(__dirname, '../../mobil-uygulama/www/baglan.css'), 'utf8');
const mobilKaynak = readFileSync(join(__dirname, '../public/mobil/mobil.js'), 'utf8');
const mobilCss = readFileSync(join(__dirname, '../public/mobil/mobil.css'), 'utf8');

function sahteEleman(etiket) {
  let metin = '';
  return {
    etiket,
    hidden: true,
    className: '',
    get textContent() { return metin; },
    set textContent(v) { metin = String(v ?? ''); if (!metin) this.cocuklar = []; },
    style: {},
    cocuklar: [],
    olay: {},
    addEventListener(ad, fn) { this.olay[ad] = fn; },
    appendChild(cocuk) { this.cocuklar.push(cocuk); return cocuk; },
  };
}

function baglanKabugu({ search = '', kayitli = 'http://192.168.1.20:3000', cevrimici = true, fetchFn, ek = {} } = {}) {
  const alanlar = new Map();
  const depo = new Map(kayitli ? [['eczanem:sunucu', kayitli]] : []);
  const zamanlar = new Map();
  let sayac = 0;
  const alan = (id) => {
    if (!alanlar.has(id)) alanlar.set(id, sahteEleman(id));
    return alanlar.get(id);
  };
  const ortam = {
    document: {
      querySelector: (secici) => {
        const eleman = alan(secici);
        if (secici === '#qr-kamera') eleman.querySelector = (etiket) => alan(`#qr-kamera ${etiket}`);
        return eleman;
      },
      createElement: (etiket) => sahteEleman(etiket),
    },
    location: { search, replace() {} },
    navigator: { onLine: cevrimici },
    localStorage: {
      getItem: (k) => depo.get(k) || '',
      setItem: (k, v) => depo.set(k, v),
      removeItem: (k) => depo.delete(k),
    },
    fetch: fetchFn || (() => new Promise(() => {})),
    URL,
    URLSearchParams,
    AbortController,
    setTimeout: (fn, sure) => { zamanlar.set(++sayac, { fn, sure }); return sayac; },
    clearTimeout: (id) => zamanlar.delete(id),
    ...ek,
  };
  ortam.window = ortam;
  vm.runInNewContext(baglanKaynak, ortam);
  return { alan, ortam, zamanlar };
}

function mobilTaniCikar() {
  const bas = mobilKaynak.indexOf('  const BAGLANTI_SEBEPLERI =');
  const son = mobilKaynak.indexOf('  async function api(');
  assert.ok(bas > 0 && son > bas, 'mobil.js icinde baglantiSebebiCoz bulunamadi');
  const hataBas = mobilKaynak.indexOf('  const hataKutusu =');
  const hataSon = mobilKaynak.indexOf('  const cevrimdisiNot =');
  assert.ok(hataBas > 0 && hataSon > hataBas, 'mobil.js icinde hataKutusu bulunamadi');
  const esc = (m) => String(m ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const kod = `${mobilKaynak.slice(bas, son)}\n${mobilKaynak.slice(hataBas, hataSon)}\n({ BAGLANTI_SEBEPLERI, baglantiSebebiCoz, hataKutusu });`;
  return vm.runInNewContext(kod, { esc, navigator: { onLine: true } });
}

test('baglan.js beş bağlantı sebebini ayrı başlık ve yapılacak adımla tanır', () => {
  const { ortam } = baglanKabugu({ search: '?degistir=1' });
  const { baglantiSebebiCoz, BAGLANTI_SEBEPLERI } = ortam.EczamBaglan;
  assert.deepEqual(Object.keys(BAGLANTI_SEBEPLERI).sort(), [
    'ayni_ag_degil',
    'eczam_kapali',
    'guvenlik_duvari',
    'sertifika_guvenilmiyor',
    'yerel_ag_izni',
  ]);

  const senaryolar = [
    [{ hata: new Error('Operation not permitted: Local Network denied') }, 'yerel_ag_izni', /Yerel Ağ izni kapalı/, /Ayarlar › Eczam › Yerel Ağ/],
    [{ cevrimici: false }, 'ayni_ag_degil', /Aynı ağda değilsiniz/, /Wi-Fi ağına bağlayın/],
    [{ hata: new Error('connect ECONNREFUSED 192.168.1.20:3000') }, 'eczam_kapali', /Bilgisayarda Eczam kapalı/, /Eczam programını açın/],
    [{ hata: new Error('ERR_BLOCKED_BY_FIREWALL') }, 'guvenlik_duvari', /Güvenlik duvarı engelliyor/, /güvenlik duvarı kuralını/],
    [{ adres: 'https://192.168.1.20:3443', hata: new Error('ERR_CERT_AUTHORITY_INVALID') }, 'sertifika_guvenilmiyor', /Sertifika güvenilmiyor/, /sertifikasını/],
  ];

  for (const [girdi, beklenenKod, baslikDesen, adimDesen] of senaryolar) {
    const tani = baglantiSebebiCoz(girdi);
    assert.equal(tani.kesin, true);
    assert.equal(tani.kod, beklenenKod);
    assert.match(tani.baslik, baslikDesen);
    assert.equal(tani.nedenler.length, 1);
    assert.match(tani.nedenler[0].adim, adimDesen);
    assert.doesNotMatch(tani.baslik, /^Ulaşılamıyor$/i);
  }
});

test('sebebi kesin bilinmeyen hatalarda olası sebepler bağlama göre sıralanır', () => {
  const { ortam } = baglanKabugu({ search: '?degistir=1' });
  const { baglantiSebebiCoz } = ortam.EczamBaglan;

  const httpsBelirsiz = baglantiSebebiCoz({ adres: 'https://192.168.1.20:3443', hata: new TypeError('Load failed') });
  assert.equal(httpsBelirsiz.kesin, false);
  assert.equal(httpsBelirsiz.kod, 'belirsiz');
  assert.equal(httpsBelirsiz.nedenler.length, 5);
  assert.equal(httpsBelirsiz.nedenler[0].kod, 'sertifika_guvenilmiyor');

  const zamanAsimi = baglantiSebebiCoz({ adres: 'http://192.168.1.20:3000', zamanAsimi: true });
  assert.equal(zamanAsimi.kesin, false);
  assert.equal(zamanAsimi.nedenler[0].kod, 'guvenlik_duvari');

  const kesif = baglantiSebebiCoz({ baglam: 'kesif' });
  assert.equal(kesif.kesin, false);
  assert.equal(kesif.nedenler[0].kod, 'yerel_ag_izni');
  assert.equal(kesif.nedenler.every((n) => n.baslik && n.adim), true);
});

test('baglan.js kayıtlı sunucu hatasında sebep ve adımları hata kutusuna yazar', async () => {
  const { alan } = baglanKabugu({
    kayitli: 'https://192.168.1.20:3443',
    fetchFn: async () => { throw new Error('ERR_CERT_AUTHORITY_INVALID'); },
  });
  for (let i = 0; i < 6; i++) await new Promise(setImmediate);
  assert.equal(alan('#hata').hidden, false);
  assert.match(alan('#hata-baslik').textContent, /Sertifika güvenilmiyor/);
  assert.equal(alan('#hata-nedenler').hidden, false);
  assert.equal(alan('#hata-nedenler').cocuklar.length, 1);
  assert.match(alan('#hata-nedenler').cocuklar[0].cocuklar[1].textContent, /sertifikasını/);
});

test('baglan.js okutulan QR kodundaki bilgisayara ulaşamazsa sebep ve adımları gösterir', async () => {
  const adres = 'http://192.168.25.20:3000';
  const dene = async (fetchFn) => {
    let okundu;
    const { alan } = baglanKabugu({
      kayitli: '', fetchFn,
      ek: {
        crypto: webcrypto,
        EczamCihaz: { istek: async () => [] },
        ZXing: { BrowserQRCodeReader: class {
          async decodeFromConstraints(_kosullar, _video, geriCagir) { okundu = geriCagir; }
          reset() {}
        } },
        navigator: { onLine: true, mediaDevices: { getUserMedia() {} } },
      },
    });
    await alan('#qr-oku').olay.click();
    okundu({ getText: () => JSON.stringify(['eczam-1', adres, 'deneme-pc', 'A'.repeat(87)]) });
    for (let i = 0; i < 200 && alan('#hata').hidden; i++) await new Promise(setImmediate);
    return alan;
  };
  const kapali = await dene(async () => { throw new Error('net::ERR_CONNECTION_REFUSED'); });
  assert.equal(kapali('#hata-baslik').textContent, 'Bilgisayarda Eczam kapalı');
  assert.match(kapali('#hata-nedenler').cocuklar[0].cocuklar[1].textContent, /Eczam programını açın/);
  const belirsiz = await dene(async () => { throw new TypeError('Load failed'); });
  assert.match(belirsiz('#hata-baslik').textContent, /olası sebepler/);
  assert.equal(belirsiz('#hata-nedenler').cocuklar.length, 5);
  // Yanıt veren ama kimliği uymayan bilgisayarda bağlantı sebebi uydurulmaz
  const baska = await dene(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, uygulama: 'eczam' }) }));
  assert.match(baska('#hata-baslik').textContent, /QR kodundaki bilgisayara ulaşılamadı/);
});

test('telefon hata metinleri bilgisayardaki ekranı gerçek adıyla söyler', () => {
  for (const kaynak of [baglanKaynak, mobilKaynak]) {
    assert.match(kaynak, /Eczam › Telefonu Bağla ekranından/);
    assert.doesNotMatch(kaynak, /Telefon Bağla ekran/);
  }
});

test('baglan.js kurtarma ekranında olası sebepleri listeler ve index.html yapısını kullanır', () => {
  assert.match(baglanHtml, /id="hata-baslik"/);
  assert.match(baglanHtml, /id="hata-ozet"/);
  assert.match(baglanHtml, /id="hata-nedenler"/);

  const { alan } = baglanKabugu({ search: '?kurtarma=1' });
  assert.equal(alan('#hata').hidden, false);
  assert.match(alan('#hata-baslik').textContent, /olası sebepler/);
  assert.equal(alan('#hata-nedenler').cocuklar.length, 5);
});

test('mobil.js bağlantı tanısı ve hataKutusu beş sebebi ve olası sebepler listesini üretir', () => {
  const { baglantiSebebiCoz, hataKutusu } = mobilTaniCikar();

  const kesin = baglantiSebebiCoz({ hata: new Error('Connection refused') });
  assert.equal(kesin.kesin, true);
  assert.equal(kesin.kod, 'eczam_kapali');
  const kesinHtml = hataKutusu({ message: kesin.kisaMesaj, baglantiTani: kesin });
  assert.match(kesinHtml, /hata-kutu-tani/);
  assert.match(kesinHtml, /Bilgisayarda Eczam kapalı/);
  assert.match(kesinHtml, /Eczam programını açın/);

  const belirsiz = baglantiSebebiCoz({ adres: 'https://192.168.1.20:3443', hata: new TypeError('Failed to fetch') });
  assert.equal(belirsiz.kesin, false);
  assert.equal(belirsiz.nedenler.length, 5);
  const belirsizHtml = hataKutusu(belirsiz);
  assert.match(belirsizHtml, /Sertifika güvenilmiyor/);
  assert.match(belirsizHtml, /Yerel Ağ izni kapalı/);
  assert.match(belirsizHtml, /Aynı ağda değilsiniz/);
  assert.match(belirsizHtml, /Bilgisayarda Eczam kapalı/);
  assert.match(belirsizHtml, /Güvenlik duvarı engelliyor/);

  assert.doesNotMatch(mobilKaynak, /new Error\('Sunucuya ulaşılamıyor'\)/);
  assert.doesNotMatch(mobilKaynak, /girisEkrani\('Sunucuya ulaşılamıyor'\)/);
});

test('390px telefon görünümünde hata kutusu yatay taşma önlemlerine sahiptir', () => {
  assert.match(baglanCss, /\.hata\s*\{[^}]*max-width:\s*100%[^}]*overflow-wrap:\s*anywhere/);
  assert.match(baglanCss, /\.hata-neden\s*\{[^}]*min-width:\s*0/);
  assert.match(mobilCss, /\.hata-kutu\s*\{[^}]*max-width:\s*100%[^}]*overflow-wrap:\s*anywhere/);
  assert.match(mobilCss, /\.hata-kutu \.hata-neden\s*\{[^}]*min-width:\s*0/);
});
