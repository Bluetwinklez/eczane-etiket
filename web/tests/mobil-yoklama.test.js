const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const mobil = fs.readFileSync(path.join(__dirname, '../public/mobil/mobil.js'), 'utf8');
const islemler = fs.readFileSync(path.join(__dirname, '../public/mobil/mobil-islemler.js'), 'utf8');

function yoklayiciKur() {
  const bas = mobil.indexOf('function gorunurYoklama(');
  const son = mobil.indexOf('// ---------- Cevrimdisi kuyruk');
  assert.ok(bas > 0 && son > bas, 'gorunurYoklama bulunamadi');
  const olaylar = [];
  const zamanlar = new Map();
  let sayac = 0;
  let simdi = 0;
  const belge = {
    hidden: false,
    addEventListener: (ad, f) => olaylar.push([ad, f]),
    removeEventListener: (ad, f) => { const i = olaylar.findIndex((o) => o[0] === ad && o[1] === f); if (i >= 0) olaylar.splice(i, 1); }
  };
  const ortam = {
    document: belge,
    setTimeout: (f, ms) => { zamanlar.set(++sayac, { f, an: simdi + ms }); return sayac; },
    clearTimeout: (id) => zamanlar.delete(id)
  };
  const gorunurYoklama = vm.runInNewContext(`(${mobil.slice(bas, son).trim().replace(/\}\s*$/, '}')})`, ortam);
  return {
    gorunurYoklama,
    belge,
    olaylar,
    bekleyen: () => zamanlar.size,
    ilerle: async (ms) => {
      simdi += ms;
      for (const [id, z] of [...zamanlar]) if (z.an <= simdi) { zamanlar.delete(id); await z.f(); }
    },
    gorunurlukDegistir: async (gizli) => { belge.hidden = gizli; for (const [ad, f] of [...olaylar]) if (ad === 'visibilitychange') await f(); }
  };
}

test('gizli sekmede zamanlayici kurulmaz, gorununce bekleme sifirlanip hemen calisir', async () => {
  const o = yoklayiciKur();
  let tur = 0;
  const y = o.gorunurYoklama({ bekle: (n) => 1000 * (n + 1), calis: async () => { tur++; y.planla(); } });
  y.planla();
  assert.equal(o.bekleyen(), 1);
  await o.gorunurlukDegistir(true);
  assert.equal(o.bekleyen(), 0);
  await o.ilerle(3_600_000);
  assert.equal(tur, 0);
  y.planla();
  assert.equal(o.bekleyen(), 0, 'gizliyken planla zamanlayici kurmamali');
  await o.gorunurlukDegistir(false);
  assert.equal(tur, 1);
  assert.equal(o.bekleyen(), 1);
});

test('etkin olmayan yoklayici zamanlayici kurmaz, canli false olunca kalici kapanir ve dinleyiciyi kaldirir', async () => {
  const o = yoklayiciKur();
  let etkin = false;
  let canli = true;
  let tur = 0;
  const y = o.gorunurYoklama({ bekle: () => 10, etkin: () => etkin, canli: () => canli, calis: async () => { tur++; } });
  y.planla();
  assert.equal(o.bekleyen(), 0);
  etkin = true;
  y.planla();
  assert.equal(o.bekleyen(), 1);
  canli = false;
  await o.ilerle(20);
  assert.equal(tur, 0);
  assert.equal(o.olaylar.length, 0);
});

test('mobil yoklamalari sabit aralikli degil: gorunurluge bagli ve artan aralikli', () => {
  assert.doesNotMatch(mobil, /setInterval\(/, 'mobil.js sabit setInterval kullanmamali');
  assert.doesNotMatch(islemler, /setTimeout\(sonCiz, 4000\)/);
  assert.match(islemler, /gorunurYoklama\(\{[\s\S]*?bekle:/);
  assert.match(mobil, /const ROZET_ARALIK = 15_000/);
  assert.equal((mobil.match(/get\('\/api\/bildirim-merkezi'/g) || []).length, 2, 'rozet icin tek tazeleme yolu + bildirim ekrani');
});
