// Seyrek değişen seçim listeleri: kısa süre bellekten gelir, kayıt yazılınca ve hata olunca yeniden istenir (public/js/api.js)
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function istemci() {
  const durum = { istekler: [], simdi: 1000, kod: 200, veri: ['A'] };
  const c = vm.createContext({
    window: { dispatchEvent() {} }, CustomEvent: class {}, location: { pathname: '/', hash: '' }, structuredClone,
    Date: { now: () => durum.simdi }, Math,
    fetch: async (url, o) => {
      durum.istekler.push(`${o.method} ${url}`);
      const [kod, veri] = [durum.kod, durum.veri];
      return { status: kod, ok: kod < 400, headers: { get: () => 'application/json' }, json: async () => (kod < 400 ? [...veri] : { error: 'hata' }) };
    }
  });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../public/js/api.js'), 'utf8') + '\nglobalThis.Api = Api;', c);
  return { durum, Api: c.Api };
}
const okumalar = (d) => d.istekler.filter((x) => x.startsWith('GET')).length;

test('aynı liste bir dakika boyunca bir kez istenir; dönen dizi değiştirilse de bellek bozulmaz', async () => {
  const { durum, Api } = istemci();
  const [a, b] = await Promise.all([Api.kisaSureli('/l'), Api.kisaSureli('/l')]);
  a.push('X');
  assert.deepEqual([...b], ['A']);
  assert.deepEqual([...await Api.kisaSureli('/l')], ['A']);
  assert.equal(okumalar(durum), 1);
  await Api.kisaSureli('/baska');
  assert.equal(okumalar(durum), 2);
  durum.simdi += 60000;
  durum.veri = ['B'];
  assert.deepEqual([...await Api.kisaSureli('/l')], ['B']);
});

test('kayıt yazılınca (başarısız olsa da) liste yeniden istenir; açık ekran bildirimi belleği boşaltmaz', async () => {
  const { durum, Api } = istemci();
  await Api.kisaSureli('/l');
  await Api.post('/api/sistem/guncelleme/etkinlik', {});
  await Api.kisaSureli('/l');
  assert.equal(okumalar(durum), 1);
  let n = 1;
  for (const yaz of [() => Api.post('/k', {}), () => Api.put('/k', {}), () => Api.del('/k')]) {
    durum.veri = [`yeni ${n}`];
    await yaz();
    assert.deepEqual([...await Api.kisaSureli('/l')], [`yeni ${n}`]);
    assert.equal(okumalar(durum), ++n);
  }
  durum.kod = 500;
  await assert.rejects(Api.post('/k', {}));
  durum.kod = 200;
  await Api.kisaSureli('/l');
  assert.equal(okumalar(durum), n + 1);
});

test('hatalı yanıt bellekte kalmaz', async () => {
  const { durum, Api } = istemci();
  durum.kod = 500;
  await assert.rejects(Api.kisaSureli('/l'));
  durum.kod = 200;
  assert.deepEqual([...await Api.kisaSureli('/l')], ['A']);
});
