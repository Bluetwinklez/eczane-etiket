const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');

test('hız kartı rotaları sırayla üçer kez ölçer, eşikleri gösterir ve kişisel verisiz JSON indirir', async () => {
  const kaynak = readFileSync(require.resolve('../public/js/views/sistem.js'), 'utf8');
  const kod = kaynak.slice(kaynak.indexOf('  function boyutYaz'), kaynak.indexOf('  // Yapay zeka'));
  const dugmeler = new Map();
  const kart = {
    isConnected: true,
    set innerHTML(html) {
      this.html = html;
      dugmeler.clear();
    },
    querySelector(secici) {
      if (!dugmeler.has(secici)) dugmeler.set(secici, { addEventListener(tur, fn) { this[tur] = fn; } });
      return dugmeler.get(secici);
    }
  };
  const rotalar = [];
  let zaman = 0;
  let json;
  let dosya;
  let dolu = false;
  const siraliSureler = [1500, 80, 400, 2200, 80, 1800, 400, 80, 300, 1600, 300, 1000];
  const ozel = '12345678901 Ozel-Kullanici Ozel-Hasta Ozel-Sorgu';
  const sunucu = {
    calismaSuresiSn: 120,
    bellek: { rss: 19000000, heapUsed: 9200000, sahte: ozel },
    veritabaniBoyutu: 4096,
    rotalar: [{ rota: '/api/ilaclar/:id', yontem: 'GET', ortalamaSureMs: 600, enUzunSureMs: 700, sorgu: ozel }],
    yavasIstekler: [{ rota: '/api/ilaclar/:id', yontem: 'GET', sureMs: 700, durumKodu: 200, zaman: '2026-12-11T08:00:00Z', kimlik: ozel }],
    sonBasariliYedekMs: 1796980800000,
    sonYedekHatasi: { zamanMs: 1796984400000, mesaj: `<b>${ozel}</b>` },
    bosDiskBayt: null,
    veritabaniKipi: 'wal',
    surum: '1.2.3',
    kullanici: ozel
  };
  const baslat = runInNewContext(kod + '\nhizSaglikKarti', {
    Api: { get: async (rota) => { assert.equal(rota, '/api/sistem/olcum'); return sunucu; } },
    UI: { esc: (s) => String(s).replace(/</g, '&lt;'), tarih: String, bugun: () => '2026-12-11' },
    performance: { now: () => zaman },
    document: {
      querySelectorAll: () => [1, 2],
      createElement: () => ({ click() { dosya = this.download; } })
    },
    fetch: async (adres, { cache }) => {
      assert.equal(cache, 'no-store');
      assert.equal(dolu, false, 'Bir önceki yanıt tamamlanmadan sonraki istek gönderilmemeli');
      dolu = true;
      const i = rotalar.push(adres.split('?')[0]) - 1;
      return {
        ok: i !== 12,
        arrayBuffer: async () => {
          zaman += siraliSureler[i] ?? 77;
          dolu = false;
        }
      };
    },
    Blob,
    URL: { createObjectURL: (blob) => { json = blob.text(); return 'blob:olcum'; }, revokeObjectURL() {} },
    setTimeout: (fn) => fn()
  });
  await baslat(kart);
  assert.match(kart.html, /bu tarayıcı vermiyor/);
  assert.match(kart.html, /bilinmiyor/);
  assert.match(kart.html, /&lt;b>12345678901/);
  assert.doesNotMatch(kart.html, /hafif kipi deneyin/);
  await dugmeler.get('[data-hiz-baslat]').click();
  assert.match(kart.html, /hafif kipi deneyin/);
  assert.match(kart.html, /class="badge warn">400 ms/);
  assert.match(kart.html, /class="badge danger">1\.800 ms/);
  assert.match(kart.html, /class="badge ok">300 ms/);
  assert.match(kart.html, /class="badge warn">1\.000 ms/);
  assert.match(kart.html, /Başarılı istek: 2\/3/);
  dugmeler.get('[data-hiz-kaydet]').click();
  const metin = await json;
  const rapor = JSON.parse(metin);
  assert.equal(dosya, 'eczam-hiz-testi-2026-12-11.json');
  assert.equal(rapor.hizTesti.length, 9);
  assert.equal(new Set(rotalar).size, 9);
  assert.deepEqual(rotalar, rapor.hizTesti.flatMap(({ rota }) => [rota, rota, rota]));
  assert.deepEqual(rapor.hizTesti.slice(0, 5).map((r) => r.ortancaMs), [400, 1800, 300, 1000, null]);
  assert.deepEqual(rapor.saglik.sonYedekHatasi, { zamanMs: 1796984400000 });
  assert.equal(rapor.tarayici.heapBayt, null);
  assert.doesNotMatch(metin, /Ozel-|12345678901|"sorgu"|"kimlik"|"kullanici"|"mesaj"/);
});
