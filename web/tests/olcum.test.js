const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

test('ölçüm yalnızca yöneticiye açılır ve istekleri rota kalıbında toplar', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(sunucu.kapat);
  const admin = await girisliIstemci(sunucu.base, 'admin');
  const kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  assert.equal((await kasiyer.get('/api/sistem/olcum')).status, 403);
  await admin.get('/api/ilaclar/917831?q=sorgu-ornek');
  await admin.get('/API/ILACLAR/917832?q=sorgu-ornek');
  await admin.get('/api/eslesmeyen-ornek/917833');
  await admin.post('/api/sistem/duyurular', { baslik: 'govde-ornek' });
  await admin.get('/js/hizliSatis.js');
  await admin.get('/gizlilik.html');
  const { anahtar } = (await admin.get('/api/musteri-ekrani/anahtar')).data;
  const akis = await fetch(sunucu.base + '/api/musteri-ekrani/akis?anahtar=' + anahtar);
  assert.match(akis.headers.get('content-type'), /text\/event-stream/);
  await admin.get('/api/musteri-ekrani/anahtar?yenile=1');
  await akis.text();
  const { status, data } = await admin.get('/api/sistem/olcum');
  assert.equal(status, 200);
  assert.ok(data.calismaSuresiSn >= 0 && data.bellek.rss > 0 && data.bellek.heapUsed > 0);
  assert.ok(data.veritabaniBoyutu > 0);
  const rota = data.rotalar.find((r) => r.rota === '/api/ilaclar/:id' && r.yontem === 'GET');
  assert.ok(data.rotalar.some((r) => r.rota === '/gizlilik.html'));
  assert.equal(rota.istekSayisi, 2);
  assert.ok(rota.enUzunSureMs > 0 && rota.toplamSureMs >= rota.enUzunSureMs);
  assert.equal(rota.ortalamaSureMs, rota.toplamSureMs / 2);
  assert.doesNotMatch(JSON.stringify(data), /91783[123]|sorgu-ornek|govde-ornek|eslesmeyen-ornek|hizliSatis\.js|musteri-ekrani\/akis/);
});

test('ölçüm 500 ms üstü son 50 isteği ve ortalaması en yüksek 20 rotayı verir, SSE sayılmaz', () => {
  let ms = 0;
  const olcum = require('../server/olcum').olcumOlustur(() => ms);
  function bitir(rota, sure, tur = 'application/json') {
    const res = new EventEmitter();
    res.statusCode = 201;
    res.getHeader = () => tur;
    olcum.araKatman({ method: 'POST', baseUrl: '/api', route: { path: rota } }, res, () => {});
    ms += sure;
    res.emit('finish');
  }
  for (let i = 0; i < 52; i++) bitir('/rota-' + i, 501 + i);
  bitir('/esik', 500);
  for (let i = 0; i < 10; i++) bitir('/sik', 100);
  bitir('/akis', 10000, 'text/event-stream; charset=utf-8');
  const { rotalar, yavasIstekler } = olcum.ozet();
  assert.equal(rotalar.length, 20);
  assert.equal(rotalar[0].rota, '/api/rota-51');
  assert.equal(rotalar.at(-1).rota, '/api/rota-32');
  assert.equal(yavasIstekler.length, 50);
  assert.deepEqual(yavasIstekler.map((r) => r.sureMs).sort((a, b) => a - b), Array.from({ length: 50 }, (_, i) => 503 + i));
  for (const r of yavasIstekler) {
    assert.ok(Number.isFinite(Date.parse(r.zaman)));
    assert.equal(r.yontem, 'POST');
    assert.equal(r.durumKodu, 201);
    assert.deepEqual(Object.keys(r).sort(), ['durumKodu', 'rota', 'sureMs', 'yontem', 'zaman']);
  }
});
