const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const crypto = require('node:crypto');
const src = fs.readFileSync(require('node:path').join(__dirname, '../public/mobil/mobil.js'), 'utf8');
function queue(api) {
 let records = [];
 const storage = {};
 const c = { crypto, Date, katalogSonDeneme: 0, window: { EczamKatalog: { temizle: async () => { c.katalogTemizlendi = true; } } }, oturum: { kullanici: { id: 7 } }, cevrimiciMi: true, api, toast() {}, kuyrukRozeti() {},
  yerel: () => records, localStorage: { setItem: (_, value) => { records = JSON.parse(value); }, removeItem(key) { delete storage[key]; } },
 };
 vm.createContext(c);
 vm.runInContext(src.slice(src.indexOf('  const KUYRUK ='), src.indexOf('  function kuyrukRozeti()')) + '\nglobalThis.add = kuyruklaGonder; globalThis.flush = kuyruguBosalt;', c);
 return { c, records: () => records };
}
test('server errors retain records and stable IDs across retries', async () => {
 const ids = [];
 let fail = true;
 const q = queue(async (_, __, ___, o) => { ids.push(o.istekId); if (fail) throw Object.assign(new Error('Server failure'), { durum: 500 }); });
 assert.equal((await q.c.add('POST', '/api/istekler', {}, 'Example')).kuyrukta, true);
 assert.equal(q.records().length, 1); assert.equal(q.records()[0].hata, 'Server failure');
 fail = false; await q.c.flush();
 assert.equal(q.records().length, 0); assert.equal(ids[0], ids[1]);
});
test('overlapping drains share a single request and preserve newly queued records', async () => {
 let release, calls = 0;
 const q = queue(async () => { calls++; await new Promise(r => { release = r; }); });
 const a = q.c.add('POST', '/api/istekler', {}, 'First');
 const b = q.c.add('POST', '/api/istekler', {}, 'Second');
 const c = q.c.flush();
 assert.equal(calls, 1); release(); await Promise.all([a,b,c]);
 assert.equal(q.records().length, 1); assert.equal(q.records()[0].aciklama, 'Second');
});
test('validation failures remain reviewable instead of being discarded', async () => {
 const q = queue(async () => { throw Object.assign(new Error('Invalid product'), { durum: 400 }); });
 await q.c.add('PUT', '/api/sayimlar/1/kalemler', {}, 'Count');
 assert.equal(q.records()[0].hata, 'Invalid product');
});
test('failed local persistence is reported without sending or claiming success', async () => {
 let calls = 0;
 const q = queue(async () => calls++);
 q.c.localStorage.setItem = () => { throw new Error('Storage full'); };
 await assert.rejects(q.c.add('POST', '/api/istekler', {}, 'Example'), /Storage full/);
 assert.equal(calls, 0);
});
test('another user cannot automatically submit saved records', async () => {
 let calls = 0;
 const q = queue(async () => calls++);
 q.c.cevrimiciMi = false;
 await q.c.add('POST', '/api/istekler', {}, 'Example');
 q.c.oturum.kullanici.id = 8; q.c.cevrimiciMi = true; await q.c.flush();
 assert.equal(calls, 0); assert.equal(q.records().length, 1);
});
test('logout cleanup clears cached identity and records while preserving connection and language preferences', () => {
 const q = queue(async () => {});
 Object.assign(q.c.localStorage, { 'eczanem:kullanici': 'private', 'onb:/api/ilaclar': 'cache', 'eczanem:kuyruk': 'queue', 'eczanem:dil': 'tr', 'eczanem:sunucu': 'server' });
 q.c.localStorage.removeItem = key => delete q.c.localStorage[key];
 vm.runInContext('cihazVerileriniTemizle()', q.c);
 assert.equal(q.c.katalogTemizlendi, true);
 assert.equal(q.c.localStorage['eczanem:kullanici'], undefined);
 assert.equal(q.c.localStorage['onb:/api/ilaclar'], undefined);
 assert.equal(q.c.localStorage['eczanem:kuyruk'], undefined);
 assert.equal(q.c.localStorage['eczanem:dil'], 'tr');
 assert.equal(q.c.localStorage['eczanem:sunucu'], 'server');
});

test('şube değişiminde bekleyen kayıtlar başka şube adına gönderilmez', async () => {
 let calls = 0;
 const q = queue(async () => calls++);
 q.c.oturum.kullanici = { id: 7, sube_id: 1 };
 q.c.cevrimiciMi = false;
 await q.c.add('POST', '/api/istekler', {}, 'Şube 1 kaydı');
 q.c.oturum.kullanici = { id: 7, sube_id: 2 };
 q.c.cevrimiciMi = true;
 await q.c.flush();
 assert.equal(calls, 0);
 assert.equal(q.records().length, 1);
});

test('çıkışta bekleyenleri koru seçeneği oturumu temizlerken kuyruk ve raf taslaklarını saklar', () => {
 const q = queue(async () => {});
 let rafTemizlendi = false;
 q.c.window.EczamRafSayimCekirdek = { depoTemizle: () => { rafTemizlendi = true; } };
 Object.assign(q.c.localStorage, {
  'eczanem:kullanici': 'gizli',
  'onb:/api/ilaclar': 'onbellek',
  'eczanem:kuyruk': '[{"id":"1"}]',
  'eczanem:raf-taslak:7:1:1:r1': '{"okumalar":[]}',
  'eczanem:dil': 'tr',
  'eczanem:sunucu': 'server'
 });
 q.c.localStorage.removeItem = (key) => delete q.c.localStorage[key];
 vm.runInContext('cihazVerileriniTemizle({ bekleyenleriKoru: true })', q.c);
 assert.equal(rafTemizlendi, false);
 assert.equal(q.c.localStorage['eczanem:kullanici'], undefined);
 assert.equal(q.c.localStorage['onb:/api/ilaclar'], undefined);
 assert.equal(q.c.localStorage['eczanem:kuyruk'], '[{"id":"1"}]');
 assert.equal(q.c.localStorage['eczanem:raf-taslak:7:1:1:r1'], '{"okumalar":[]}');
 assert.equal(q.c.localStorage['eczanem:dil'], 'tr');
 assert.equal(q.c.localStorage['eczanem:sunucu'], 'server');
});

test('mobil satış indirimi bağlıyken kasa API’sine gider, çevrimdışı kuyruğa girmez', async () => {
 const gonderildi = [];
 const c = {
  cevrimiciMi: true, navigator: { onLine: true }, crypto,
  post: async (url, govde) => gonderildi.push({ url, govde }),
  kuyruklaGonder: () => assert.fail('İndirimli satış çevrimdışı kuyruğa girdi')
 };
 const kod = src.slice(src.indexOf('  async function mobilSatis('), src.indexOf('  // ---------- Cevrimdisi kuyruk'));
 const satis = vm.runInNewContext(kod + '\nmobilSatis;', c);
 const govde = { indirim_yuzdesi: 5, odeme_tipi: 'nakit' };
 await satis(govde, []);
 assert.deepEqual(gonderildi, [{ url: '/api/satislar', govde }]);
 c.cevrimiciMi = false;
 await assert.rejects(satis(govde, []), { message: /^İndirimli satış için/ });
});

test('telefon teması açık tercihi ve cihaz temasını izleyen seçimi ayırır', () => {
 const depo = new Map();
 const kok = new Map();
 const m = { matches: true };
 const ctx = {
  window: { matchMedia: () => m },
  localStorage: { getItem: (k) => depo.get(k) },
  document: {
   documentElement: { setAttribute: (k, v) => kok.set(k, v) },
   querySelectorAll: () => [], body: { classList: { contains: () => false } }
  }
 };
 const kod = src.slice(src.indexOf('  const sistemTemasi ='), src.indexOf('  const IKON ='));
 const uygula = vm.runInNewContext(kod + '\nmobilTemaUygula;', ctx);
 assert.equal(kok.get('data-theme'), 'dark');
 depo.set('eczanem-tema', 'light');
 uygula();
 assert.equal(kok.get('data-theme'), 'light');
 m.matches = false;
 depo.set('eczanem-tema', 'sistem');
 uygula();
 assert.equal(kok.get('data-theme'), 'light');
});

test('telefonda kör kasa özeti sıfır tutarlar yerine web kapanışına bağlantı gösterir', async () => {
 const ekranlar = [];
 const kaynak = fs.readFileSync(require.resolve('../public/mobil/mobil-islemler.js'), 'utf8');
 const kod = kaynak.slice(kaynak.indexOf('  async function kasaEkrani('), kaynak.indexOf('  // ---------- Muhasebe ozeti'));
 const kasa = vm.runInNewContext(kod + '\nkasaEkrani;', {
  get: async () => ({ kor: true, zaten_kapatildi: false }),
  ekranGuncelligi: () => () => true, $: () => null, uyg: {},
  cerceve: (_baslik, _sekme, html) => ekranlar.push(html), cevrimdisiNot: () => '', tl: () => '0 ₺'
 });
 await kasa();
 assert.match(ekranlar.at(-1), /href="\/#kasa-kapanisi"/);
 assert.match(ekranlar.at(-1), /Kör kasa kapanışı/);
 assert.doesNotMatch(ekranlar.at(-1), /0 ₺/);
});

test('mobilde Enter devam eden veya tamamlanan barkod aramasını yinelemez', async () => {
 const kaynak = fs.readFileSync(require.resolve('../public/mobil/mobil-islemler.js'), 'utf8');
 const kod = kaynak.slice(kaynak.indexOf('  function urunAraKutusu('), kaynak.indexOf('  // ---------- Akilli oneriler'));
 const olaylar = new Map();
 const urun = { barkod: '9900100000005' };
 const girdi = { isConnected: true, value: urun.barkod, addEventListener: (ad, dinleyici) => olaylar.set(ad, dinleyici) };
 const sonuc = { isConnected: true, innerHTML: '' };
 const secilen = [];
 const yanit = Promise.withResolvers();
 let aramaSayisi = 0;
 let zamanlanan;
 const kutuyuBagla = vm.runInNewContext(kod + '\n urunAraKutusu;', {
  $: (secici) => ({ '#ua-ara': girdi, '#ua-sonuc': sonuc })[secici],
  window: { addEventListener() {} }, setTimeout: (is) => { zamanlanan = is; }, clearTimeout() {},
  katalogdaAra: () => { aramaSayisi++; return yanit.promise; }
 });
 kutuyuBagla({ isConnected: true }, (ilac) => secilen.push(ilac), { kamera: false });
 olaylar.get('input')();
 const arama = zamanlanan();
 olaylar.get('keydown')({ key: 'Enter' });
 assert.equal(aramaSayisi, 1);
 yanit.resolve({ satirlar: [urun] });
 await arama;
 olaylar.get('keydown')({ key: 'Enter' });
 await new Promise(setImmediate);
 assert.deepEqual(secilen, [urun]);
});
