const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../public/mobil/mobil.js'), 'utf8');
const login = source.slice(source.indexOf('  function girisEkrani('), source.indexOf('  // ---------- Ekran: ozet'));
async function run({ search = '?demo=1', demo = { kullanici: 'demo', sifre: 'demo1234' }, fail = false, cikis = false } = {}) {
  const elements = new Map();
  const calls = [];
  const $ = (id) => {
    if (!elements.has(id)) elements.set(id, { value: '', hidden: false, disabled: false, addEventListener(_, fn) { this.submit = fn; }, querySelector() { return $('#submit'); }, click() { this.onclick(); } });
    return elements.get(id);
  };
  const context = { document: { documentElement: { style: { setProperty() {} } }, body: { classList: { remove() {}, toggle() {} } } }, $, uyg: {}, gezinme: {}, esc: String, hataKutusu: (e) => e.message, location: { search, hash: '#/giris' }, oturum: {}, URLSearchParams,
    sessionStorage: { v: cikis ? { 'eczam:cikis': '1' } : {}, getItem(k) { return this.v[k] ?? null; }, removeItem(k) { delete this.v[k]; } },
    fetch: async () => ({ json: async () => ({ ok: true, demo }) }),
    post: async (url, body) => { calls.push({ url, body }); if (fail) throw new Error('Giriş başarısız'); return { user: { id: 1 } }; },
  };
  vm.runInNewContext(login + '\ngirisEkrani();', context);
  await new Promise(setImmediate);
  return { context, $, calls };
}
test('explicit demo launch signs in without HTMLFormElement.requestSubmit', async () => {
  const s = await run();
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].url, '/api/auth/login');
  assert.equal(s.calls[0].body.kullanici_adi, 'demo');
  assert.equal(s.context.location.hash, '#/ozet');
  assert.equal(s.$('#giris-form').hidden, true);
});
test('manual login still submits the form', async () => {
  const s = await run({ demo: null });
  s.$('#kad').value = ' eczaci ';
  s.$('#sif').value = 'ornek-sifre';
  s.$('#giris-form').submit({ preventDefault() {} });
  await new Promise(setImmediate);
  assert.equal(s.calls.length, 1);
  assert.equal(s.calls[0].body.kullanici_adi, 'eczaci');
  assert.equal(s.context.location.hash, '#/ozet');
});
test('regular pharmacy server never auto signs in', async () => {
  const s = await run({ demo: null });
  assert.equal(s.calls.length, 0);
});
test('demo server signs in automatically even without ?demo=1', async () => {
  const s = await run({ search: '' });
  assert.equal(s.calls.length, 1);
  assert.equal(s.context.location.hash, '#/ozet');
});
test('after explicit logout the demo login form stays visible', async () => {
  const s = await run({ search: '', cikis: true });
  assert.equal(s.calls.length, 0);
  assert.equal(s.context.sessionStorage.getItem('eczam:cikis'), null);
});
test('failed automatic login exposes retry controls and error', async () => {
  const s = await run({ fail: true });
  assert.equal(s.$('#giris-form').hidden, false);
  assert.equal(s.$('#submit').disabled, false);
  assert.equal(s.$('#giris-hata').innerHTML, 'Giriş başarısız');
});
