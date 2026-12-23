const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { readFileSync } = require('node:fs');
const { setTimeout: bekle } = require('node:timers/promises');
const { runInNewContext } = require('node:vm');
const { yavasIstekOlustur } = require('../server/yavasIstek');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { baseDb } = require('../server/db');

function denemeOlcumu() {
  let zaman = 0n;
  const olcum = yavasIstekOlustur({ saat: () => zaman });
  function istek(sure, { yontem = 'GET', kok = '/api/musteriler', kalip = '/:id' } = {}) {
    const yanit = new EventEmitter();
    yanit.statusCode = 404;
    const req = { method: yontem, originalUrl: '/api/musteriler/15?arama=Deneme-Sorgu' };
    olcum.araKatman(req, yanit, () => {
      req.baseUrl = kok;
      req.route = kalip && { path: kalip };
      zaman += BigInt(sure) * 1_000_000n;
    });
    yanit.emit('finish');
  }
  return { olcum, istek };
}

test('200 ms ve altı yok sayılır, adres Express kalıbından alınır', () => {
  const { olcum, istek } = denemeOlcumu();
  istek(199);
  istek(200);
  assert.deepEqual(olcum.ozet().son, []);
  assert.deepEqual(olcum.ozet().yollar, []);

  istek(201);
  const { esik_ms, son: [kayit] } = olcum.ozet();
  assert.equal(esik_ms, 200);
  assert.ok(Number.isFinite(Date.parse(kayit.zaman)));
  assert.deepEqual(kayit, {
    zaman: kayit.zaman, yontem: 'GET', yol: '/api/musteriler/:id', sure_ms: 201, durum: 404
  });

  istek(202, { kalip: null, kok: '/api/Deneme-Sorgu' });
  assert.doesNotMatch(JSON.stringify(olcum.ozet()), /Deneme-Sorgu|musteriler\/15|arama=/);
});

test('son 200 istek tutulur, yol ve yöntem toplamları korunur ve ilk 30 döner', () => {
  const { olcum, istek } = denemeOlcumu();
  for (let i = 0; i < 205; i++) istek(201 + i);
  istek(800, { yontem: 'POST' });
  for (let i = 0; i < 31; i++) istek(210 + i, { kalip: `/deneme-${i}` });
  const { yollar, son } = olcum.ozet();
  assert.equal(son.length, 200);
  assert.equal(son[0].sure_ms, 240);
  assert.equal(son.at(-1).sure_ms, 238);
  assert.equal(yollar.length, 30);
  assert.equal(yollar[0].yontem, 'POST');
  assert.deepEqual(yollar[1], {
    yol: '/api/musteriler/:id', yontem: 'GET', adet: 205, en_uzun_ms: 405, ortalama_ms: 303
  });
  assert.deepEqual(yollar.slice(2).map((yol) => yol.en_uzun_ms), Array.from({ length: 28 }, (_, i) => 240 - i));
});

test('yönetici API üzerinden yavaş isteği ve gecikmeyi görür ve kayıtları sıfırlar', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(() => sunucu.kapat());
  const admin = await girisliIstemci(sunucu.base, 'admin');
  const kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  const adres = '/api/sistem/yavas-istekler';
  assert.equal((await kasiyer.get(adres)).status, 403);
  assert.equal((await admin.del(adres)).status, 204);

  const hazirla = baseDb.prepare;
  const yavasSorgu = t.mock.method(baseDb, 'prepare', function (sql) {
    if (/^SELECT \* FROM musteriler WHERE id =/.test(sql)) {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 230);
    }
    return hazirla.call(this, sql);
  });
  try {
    await bekle(45); // Gecikme gözlemcisinin 20 ms'lik örnekleme döngüsü başlasın.
    assert.equal((await admin.get('/api/musteriler/15?arama=Deneme-Sorgu')).status, 404);
  } finally {
    yavasSorgu.mock.restore();
  }
  assert.equal((await kasiyer.del(adres)).status, 403);
  let sonuc;
  for (let deneme = 0; deneme < 20; deneme++) {
    sonuc = await admin.get(adres);
    if (sonuc.status !== 200 || sonuc.data.en_uzun_gecikme_ms >= 200) break;
    // Gecikme gözlemcisinin dolan zamanlayıcısı yanıtla aynı turda çalışmayabilir.
    await bekle(50);
  }
  const { status, data, headers } = sonuc;
  assert.equal(status, 200);
  assert.equal(headers.get('cache-control'), 'no-store');
  assert.ok(data.en_uzun_gecikme_ms >= 200);
  const kayit = data.son.find((r) => r.yol === '/api/musteriler/:id');
  assert.equal(kayit?.durum, 404);
  assert.ok(kayit.sure_ms >= 230);
  assert.doesNotMatch(JSON.stringify(data), /Deneme-Sorgu|musteriler\/15|arama=/);

  assert.equal((await admin.del(adres)).status, 204);
  const sifir = await admin.get(adres);
  assert.deepEqual(sifir.data.yollar, []);
  assert.deepEqual(sifir.data.son, []);
});

test('yavaş istek kartı adresi, ölçümleri ve sıfırlama sonrası boş durumu gösterir', async () => {
  const kaynak = readFileSync(require.resolve('../public/js/views/sistem.js'), 'utf8');
  const kod = kaynak.slice(kaynak.indexOf('  async function yavasIstekKarti'), kaynak.indexOf('  // Yapay zeka'));
  const dilKodu = readFileSync(require.resolve('../public/js/web-dil.js'), 'utf8');
  const adres = '/api/sistem/yavas-istekler';
  let silindi = false;
  const dugme = { addEventListener(_tur, fn) { this.tikla = fn; } };
  const kart = { isConnected: true, querySelector: () => dugme };
  const ciz = (dil) => runInNewContext(dilKodu + '\n' + kod + '\nyavasIstekKarti', {
    localStorage: { getItem: () => dil },
    document: { documentElement: {} },
    Api: {
      get: async (url) => {
        assert.equal(url, adres);
        return {
          en_uzun_gecikme_ms: 250,
          yollar: silindi ? [] : [{ yontem: 'GET', yol: '/api/musteriler/:id', adet: 3, en_uzun_ms: 420, ortalama_ms: 310 }]
        };
      },
      del: async (url) => { assert.equal(url, adres); silindi = true; }
    },
    UI: { esc: String, kilitli: (f) => f }
  });
  await ciz('tr')(kart);
  for (const metin of ['Yavaş istekler', 'GET /api/musteriler/:id', '<td class="num">3</td>', '420 ms', '310 ms', '250 ms', 'Sıfırla']) {
    assert.ok(kart.innerHTML.includes(metin), metin);
  }
  await dugme.tikla();
  assert.match(kart.innerHTML, /200 ms'den uzun süren istek olmadı/);
  await ciz('en')(kart);
  assert.match(kart.innerHTML, /No requests took longer than 200 ms/);
  assert.match(kart.innerHTML, /Longest event loop delay \(last 5 minutes\)/);
});
