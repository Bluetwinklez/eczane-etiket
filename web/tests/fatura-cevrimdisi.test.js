const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

const kaynak = readFileSync(join(__dirname, '../public/mobil/sw.js'), 'utf8');
const origin = 'https://sentetik.test';

function calisan({ indir, yaz } = {}) {
  const olaylar = {};
  const depolar = new Map();
  const istekler = [];
  const anahtar = (k) => new URL(typeof k === 'string' ? k : k.url, origin).pathname;
  const caches = {
    async keys() { return [...depolar.keys()]; },
    async delete(ad) { return depolar.delete(ad); },
    async open(ad) {
      if (!depolar.has(ad)) depolar.set(ad, new Map());
      const depo = depolar.get(ad);
      return {
        async match(k) { return depo.get(anahtar(k))?.clone(); },
        async put(k, r) {
          if (yaz) await yaz(anahtar(k));
          const veri = await r.arrayBuffer();
          depo.set(anahtar(k), new Response(veri, { status: r.status, headers: r.headers }));
        }
      };
    }
  };
  const kapsam = vm.createContext({
    self: { addEventListener: (ad, fn) => { olaylar[ad] = fn; }, clients: { claim() {} }, skipWaiting() {} },
    location: { origin }, caches, URL, Response, Headers, ReadableStream,
    fetch: async (url) => {
      istekler.push(url);
      return indir ? indir(url) : new Response(`sentetik:${url}`, { headers: { 'Content-Type': 'application/javascript' } });
    }
  });
  vm.runInContext(kaynak, kapsam);
  const deger = (kod) => vm.runInContext(kod, kapsam);
  async function mesaj(tur) {
    const mesajlar = [];
    let bekle;
    olaylar.message({ data: { tur }, ports: [{ postMessage: (d) => mesajlar.push(d) }], waitUntil: (p) => { bekle = p; } });
    await bekle;
    return mesajlar;
  }
  async function getir(yol, method = 'GET') {
    let yanit;
    olaylar.fetch({ request: { url: origin + yol, method }, respondWith: (p) => { yanit = p; }, waitUntil() {} });
    return yanit;
  }
  return { olaylar, depolar, caches, istekler, deger, mesaj, getir };
}

test('hazırlamadan önce eksik; tüm dosyalarda ölçülen boyut ve ilerleme; tekrar indirme yok', async () => {
  const c = calisan();
  assert.equal((await c.mesaj('ocr-durum')).at(-1).durum, 'eksik');
  const mesajlar = await c.mesaj('ocr-hazirla');
  const sonuc = mesajlar.at(-1);
  const yollar = Array.from(c.deger('OCR_DOSYALARI'));
  assert.equal(sonuc.durum, 'hazir');
  assert.equal(sonuc.adet, yollar.length);
  assert.equal(sonuc.bayt, yollar.reduce((n, yol) => n + Buffer.byteLength(`sentetik:${yol}`), 0));
  assert.ok(mesajlar.some((m) => m.durum === 'indiriliyor' && m.bayt > 0 && m.adet < yollar.length));
  assert.equal((await c.mesaj('ocr-durum')).at(-1).durum, 'hazir');
  await c.mesaj('ocr-hazirla');
  assert.deepEqual(c.istekler, yollar);
  assert.ok(yollar.includes('/js/fatura-ocr-isci.js'));
  for (const ad of ['ort.wasm.bundle.min.mjs', 'ort-wasm-simd-threaded.wasm', 'det.onnx', 'rec.onnx', 'rec.yml']) {
    assert.ok(yollar.includes('/ocr/paddle/' + ad));
  }
});

test('eksilen model hazır sayılmaz; yeniden hazırlama tüm dosyaları tamamlar', async () => {
  const c = calisan();
  await c.mesaj('ocr-hazirla');
  c.depolar.get(c.deger('OCR_ONBELLEK')).delete('/ocr/paddle/rec.onnx');
  assert.equal((await c.mesaj('ocr-durum')).at(-1).durum, 'eksik');
  assert.equal((await c.mesaj('ocr-hazirla')).at(-1).durum, 'hazir');
});

for (const hata of ['kota', 'ag', 'http', 'yonlendirme']) {
  test(`${hata}: yarım önbellek silinir, hazır olmaz ve yeniden denenebilir`, async () => {
    let bozuk = true;
    const c = calisan({
      yaz: async (yol) => {
        if (bozuk && hata === 'kota' && yol.endsWith('rec.onnx')) {
          const e = new Error('sentetik');
          e.name = 'QuotaExceededError';
          throw e;
        }
      },
      indir: async (yol) => {
        if (bozuk && yol.endsWith('rec.onnx')) {
          if (hata === 'ag') throw new TypeError('sentetik bağlantı kesintisi');
          if (hata === 'http') return new Response('sentetik', { status: 404 });
          if (hata === 'yonlendirme') {
            const r = new Response('sentetik');
            Object.defineProperty(r, 'redirected', { value: true });
            return r;
          }
        }
        return new Response('sentetik');
      }
    });
    const sonuc = (await c.mesaj('ocr-hazirla')).at(-1);
    assert.equal(sonuc.durum, 'hata');
    assert.equal(sonuc.kod, hata === 'kota' ? 'kota' : 'indirme');
    assert.equal(c.depolar.has(c.deger('OCR_ONBELLEK')), false);
    assert.equal((await c.mesaj('ocr-durum')).at(-1).durum, 'eksik');
    bozuk = false;
    assert.equal((await c.mesaj('ocr-hazirla')).at(-1).durum, 'hazir');
  });
}

test('eşzamanlı iki hazırlık tek indirmeyi paylaşır', async () => {
  const c = calisan();
  const [a, b] = await Promise.all([c.mesaj('ocr-hazirla'), c.mesaj('ocr-hazirla')]);
  assert.equal(a.at(-1).durum, 'hazir');
  assert.equal(b.at(-1).durum, 'hazir');
  assert.equal(c.istekler.length, c.deger('OCR_DOSYALARI.length'));
});

test('hazır OCR dosyaları ve mobil işçi ağ isteği olmadan aynı sürümden sunulur', async () => {
  const c = calisan();
  await c.mesaj('ocr-hazirla');
  c.istekler.length = 0;
  for (const yol of [...c.deger('OCR_DOSYALARI'), '/mobil/ocr-isci.js']) {
    const r = await c.getir(yol);
    assert.equal(r.status, 200);
    assert.equal(await r.text(), `sentetik:${yol === '/mobil/ocr-isci.js' ? '/js/fatura-ocr-isci.js' : yol}`);
  }
  assert.deepEqual(c.istekler, []);
});

test('API, belge gönderimi ve başka kaynak için SW önbellek yanıtı üretmez', async () => {
  const c = calisan();
  assert.equal(await c.getir('/api/faturalar'), undefined);
  assert.equal(await c.getir('/api/faturalar', 'POST'), undefined);
  let yakalandi = false;
  c.olaylar.fetch({ request: { method: 'GET', url: 'https://baska.test/ocr/paddle/rec.onnx' }, respondWith() { yakalandi = true; } });
  assert.equal(yakalandi, false);
  assert.deepEqual(c.istekler, []);
});

test('güncelleme eski kabuk ve OCR sürümlerini siler; güncel ve ilgisiz önbelleği korur', async () => {
  const c = calisan();
  const adlar = [c.deger('SURUM'), c.deger('OCR_ONBELLEK'), 'eczanem-mobil-eski', 'eczanem-mobil-eski-ocr-v0', 'baska-uygulama'];
  for (const ad of adlar) await c.caches.open(ad);
  let bekle;
  c.olaylar.activate({ waitUntil(p) { bekle = p; } });
  await bekle;
  assert.deepEqual(await c.caches.keys(), [adlar[0], adlar[1], adlar[4]]);
  assert.equal((await c.mesaj('ocr-durum')).at(-1).durum, 'eksik');
});
