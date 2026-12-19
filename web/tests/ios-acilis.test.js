const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const kaynak = readFileSync(join(__dirname, '../../mobil-uygulama/www/baglan.js'), 'utf8');
const sunucu = 'https://deneme.example';

function kabuk(search = '') {
  const alanlar = new Map();
  const zamanlar = new Map();
  const adresler = [];
  const istekler = [];
  const depo = new Map([['eczanem:sunucu', sunucu], ['eczanem:kuyruk', 'örnek kayıt']]);
  let sira = 0;
  const alan = (id) => {
    if (!alanlar.has(id)) alanlar.set(id, {
      hidden: true, style: {}, olay: {},
      addEventListener(ad, fn) { this.olay[ad] = fn; },
      appendChild() {},
      querySelector: (secici) => alan(id + " " + secici),
    });
    return alanlar.get(id);
  };
  const ortam = {
    document: { querySelector: alan, createElement: () => alan('yeni') },
    location: { search, replace: (adres) => adresler.push(adres) },
    localStorage: {
      getItem: (k) => depo.get(k), setItem: (k, v) => depo.set(k, v), removeItem: (k) => depo.delete(k)
    },
    fetch: (adres, { signal }) => new Promise((resolve) => istekler.push({ adres, signal, resolve })),
    URL, URLSearchParams, AbortController,
    setTimeout: (fn, sure) => { zamanlar.set(++sira, { fn, sure }); return sira; },
    clearTimeout: (id) => zamanlar.delete(id),
  };
  ortam.window = ortam;
  vm.runInNewContext(kaynak, ortam);
  return { alan, zamanlar, adresler, istekler, depo, ortam };
}

test('açılış bütçesi dolunca bekleyen istek iptal edilir ve geciken yanıt ekranı değiştirmez', async () => {
  const k = kabuk();
  const sinir = [...k.zamanlar.values()].find((z) => z.sure === 12_000);
  assert.ok(sinir);
  sinir.fn();
  assert.equal(k.istekler[0].signal.aborted, true);
  for (const secenek of ['#tekrar-ara', '#elle', '#kayitli-baglan', '#taslak-ac']) {
    assert.equal(k.alan(secenek).hidden, false);
  }
  k.istekler[0].resolve({ ok: true, json: async () => ({ ok: true }) });
  await new Promise(setImmediate);
  assert.deepEqual(k.adresler, []);
  assert.equal(k.depo.get('eczanem:kuyruk'), 'örnek kayıt');
  assert.equal(k.depo.get('eczanem:sunucu'), sunucu);
  k.alan('#kayitli-baglan').olay.click();
  assert.equal(k.istekler[1].adres, sunucu + '/api/health');
});

test('sunucu seçimi ve çevrimdışı taslak açma eski sunucuyu ve bekleyen kayıtları korur', () => {
  const k = kabuk('?degistir=1');
  k.alan('#elle').olay.click();
  assert.equal(k.alan('#form').hidden, false);
  assert.equal(k.alan('#adres').value, sunucu);
  assert.deepEqual(k.istekler, []);
  k.alan('#taslak-ac').olay.click();
  assert.deepEqual(k.adresler, [sunucu + '/mobil/#/profil']);
  assert.equal(k.depo.get('eczanem:kuyruk'), 'örnek kayıt');
  assert.equal(k.depo.get('eczanem:sunucu'), sunucu);
});

test('WebView zaman aşımından dönüldüğünde otomatik bağlantı döngüsü başlamaz', () => {
  const k = kabuk('?kurtarma=1');
  assert.equal(k.alan('#arama').hidden, true);
  assert.equal(k.alan('#hata').hidden, false);
  assert.equal(k.alan('#kayitli-baglan').hidden, false);
  assert.deepEqual(k.istekler, []);
});

test('açılış ölçümleri yerel ağ keşfini ve sunucu kontrolünü ayrı adlarla tutar', async () => {
  const k = kabuk();
  k.istekler[0].resolve({ ok: true, json: async () => ({ ok: true }) });
  await new Promise(setImmediate);
  assert.ok(k.ortam.EczamBaglan.olcumler.some((o) => o.asama === 'sunucu_baglantisi'));
  assert.ok(k.ortam.EczamBaglan.olcumler.every((o) => !JSON.stringify(o).includes(sunucu)));
  k.alan('#elle').olay.click();
  k.alan('#agda-ara').olay.click();
  [...k.zamanlar.values()].find((z) => z.sure === 12_000).fn();
  assert.ok(k.ortam.EczamBaglan.olcumler.some((o) => o.asama === 'yerel_ag_kesfi'));
});

test('iOS WebView betiği DNS, TLS, belge yükleme ve ilk kullanılabilir ekranı ayrı ölçer', () => {
  const ios = join(__dirname, '../../mobil-uygulama/ios/App/App');
  const native = readFileSync(join(ios, 'AppDelegate.swift'), 'utf8');
  const storyboard = readFileSync(join(ios, 'Base.lproj/Main.storyboard'), 'utf8');
  assert.match(storyboard, /customClass="EczamBridgeViewController"/);
  const betik = native.match(/let olcumKodu = """([\s\S]*?)"""/)?.[1];
  assert.ok(betik);
  const olcumler = {};
  const olaylar = {};
  const kareler = [];
  let ekranHazir = false;
  let degisti;
  vm.runInNewContext(betik, {
    window: { webkit: { messageHandlers: { eczamAcilis: { postMessage: ({ asama, ms }) => { olcumler[asama] = ms; } } } } },
    location: { pathname: '/mobil/' },
    document: { querySelector: () => ekranHazir, querySelectorAll: () => [] },
    performance: {
      now: () => 90,
      getEntriesByType: () => [{ domainLookupStart: 10, domainLookupEnd: 17, secureConnectionStart: 22, connectEnd: 33, domComplete: 54 }]
    },
    MutationObserver: class {
      constructor(fn) { degisti = fn; }
      observe() {}
      disconnect() {}
    },
    addEventListener: (ad, fn) => { olaylar[ad] = fn; },
    requestAnimationFrame: (fn) => { kareler.push(fn); },
  });
  olaylar.load();
  degisti();
  assert.equal(olcumler.mobil_ilk_kullanilabilir, undefined);
  ekranHazir = true;
  degisti();
  kareler.shift()();
  kareler.shift()();
  assert.deepEqual(olcumler, { webview_belge_baslangici: 90, webview_yukleme: 54, dns: 7, https: 11, mobil_ilk_kullanilabilir: 90 });
});
