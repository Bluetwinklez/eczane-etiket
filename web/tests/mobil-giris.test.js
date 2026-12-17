// Telefon giris ekrani: demo hesabiyla otomatik giris yok (demo kaldirildi); eczane sunucusunda telefon
// sifresiz eslesme ister ve kodu gosterir; cikis yapildiysa kendiliginden girmez; elle giris calisir.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const source = fs.readFileSync(require('node:path').join(__dirname, '../public/mobil/mobil.js'), 'utf8');
const login = source.slice(source.indexOf('  function girisEkrani('), source.indexOf('  // ---------- Ekran: ozet'));

async function run({ demo = null, cikis = false, uygulama = false, eslesme = 201, kayitliAnahtar = '', healthBekle = null } = {}) {
  const elements = new Map();
  const calls = [];
  const istekler = [];
  const yer = { search: '', hash: '#/giris', replace(u) { this.gidilen = u; } };
  const $ = (id) => {
    if (!elements.has(id)) elements.set(id, { value: '', hidden: ['#giris-form', '#eslesme', '#sifre-ile', '#kod-alan'].includes(id), disabled: false, innerHTML: '', addEventListener(_, fn) { this.submit = fn; }, querySelector() { return $('#submit'); }, focus() {}, click() { this.onclick(); } });
    return elements.get(id);
  };
  const depo = new Map(kayitliAnahtar ? [['eczam:cihaz-anahtar', kayitliAnahtar]] : []);
  const context = {
    document: { body: { classList: { remove() {} }, contains: () => true } }, $, uyg: {}, gezinme: {}, esc: String, hataKutusu: (e) => e.message,
    location: yer, oturum: {}, URLSearchParams, crypto: webcrypto, btoa, navigator: { userAgent: 'iPhone EczamApp/1.0' }, window: {},
    gorunurYoklama: () => ({ planla() {}, durdur() {}, sifirla() {} }),
    setTimeout: () => 1, clearTimeout() {}, CIHAZ_ANAHTARI: 'eczam:cihaz-anahtar', uygulamaIcinde: () => uygulama, yonlendir() {},
    cihazGirisKaydi: null, cihazGirisKaydet: async () => {},
    localStorage: { getItem: (k) => depo.get(k) ?? null, setItem: (k, v) => depo.set(k, v), removeItem: (k) => depo.delete(k) },
    sessionStorage: { v: cikis ? { 'eczam:cikis': '1' } : {}, getItem(k) { return this.v[k] ?? null; }, removeItem(k) { delete this.v[k]; } },
    fetch: async (url, ayar) => {
      istekler.push({ url, govde: ayar?.body ? JSON.parse(ayar.body) : null });
      if (url === '/api/health') {
        if (healthBekle) await healthBekle;
        return { json: async () => ({ ok: true, demo }) };
      }
      if (url === '/api/mobil-eslesme/istek') return { status: eslesme, json: async () => (eslesme === 201 ? { kod: '123456' } : { error: 'yok' }) };
      return { status: 401, json: async () => ({ kod: 'CIHAZ_YOK' }) };
    },
    post: async (url, body) => { calls.push({ url, body }); return { user: { id: 1 } }; },
  };
  vm.runInNewContext(login + '\ngirisEkrani();', context);
  for (let i = 0; i < 5; i++) await new Promise(setImmediate);
  return { context, $, calls, istekler, depo, yer };
}

test('sunucu kontrolü gecikse de elle giriş hemen açılır ve sonradan eşleşme başlamaz', async () => {
  let yanitla;
  const healthBekle = new Promise((resolve) => { yanitla = resolve; });
  const s = await run({ healthBekle });
  assert.equal(s.$('#sifre-ile').hidden, false);
  s.$('#sifre-ile').click();
  assert.equal(s.$('#giris-form').hidden, false);
  yanitla();
  await new Promise(setImmediate);
  assert.deepEqual(s.istekler.map((i) => i.url), ['/api/health']);
});

test('demo sunucusunda otomatik giris yok; uygulamadaysa eczane aramasina doner', async () => {
  const tarayici = await run({ demo: { kullanici: 'demo', sifre: 'demo1234' } });
  assert.equal(tarayici.calls.length, 0, 'demo hesabiyla giris yapilmaz');
  assert.equal(tarayici.$('#giris-form').hidden, false);
  const uygulama = await run({ demo: { kullanici: 'demo', sifre: 'demo1234' }, uygulama: true });
  assert.equal(uygulama.calls.length, 0);
  assert.match(uygulama.yer.gidilen, /index\.html\?degistir=1$/);
});

test('eczane sunucusunda telefon eslesme ister ve kodu gosterir; anahtar saklanir', async () => {
  const s = await run();
  const istek = s.istekler.find((x) => x.url === '/api/mobil-eslesme/istek');
  assert.ok(istek);
  assert.match(istek.govde.anahtar, /^[A-Za-z0-9_-]{43}$/);
  assert.equal(istek.govde.ad, 'iPhone');
  assert.equal(s.depo.get('eczam:cihaz-anahtar'), istek.govde.anahtar);
  assert.match(s.$('#eslesme').innerHTML, /123 456/);
  assert.equal(s.$('#giris-form').hidden, true);
  assert.equal(s.calls.length, 0);
});

test('kayitli anahtar once denenir; eslesme kaldirildiysa yeni istek acilir', async () => {
  const s = await run({ kayitliAnahtar: 'x'.repeat(43) });
  assert.equal(s.istekler[1].url, '/api/auth/cihaz-giris');
  assert.equal(s.istekler[1].govde.anahtar, 'x'.repeat(43));
  assert.equal(s.istekler[2].url, '/api/mobil-eslesme/istek');
  assert.notEqual(s.depo.get('eczam:cihaz-anahtar'), 'x'.repeat(43));
});

test('eslestirme kapaliysa (internetteki sunucu) sifre formu gorunur', async () => {
  const s = await run({ eslesme: 403 });
  assert.equal(s.$('#giris-form').hidden, false);
  assert.equal(s.depo.has('eczam:cihaz-anahtar'), false);
});

test('cikis yapildiysa telefon kendiliginden girmez; elle giris calisir', async () => {
  const s = await run({ cikis: true });
  assert.equal(s.istekler.some((x) => x.url !== '/api/health'), false);
  assert.equal(s.context.sessionStorage.getItem('eczam:cikis'), null);
  assert.equal(s.$('#giris-form').hidden, false);
  s.$('#kad').value = ' eczaci ';
  s.$('#sif').value = 'ornek-sifre';
  s.$('#giris-form').submit({ preventDefault() {} });
  await new Promise(setImmediate);
  assert.equal(s.calls[0].body.kullanici_adi, 'eczaci');
  assert.equal(s.context.location.hash, '#/ozet');
});
