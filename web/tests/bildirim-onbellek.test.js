const test = require('node:test');
const assert = require('node:assert/strict');
const { mkdtempSync, readFileSync, rmdirSync, unlinkSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { runInNewContext } = require('node:vm');
const { setImmediate: sonrakiTur } = require('node:timers/promises');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, dbContext } = require('../server/db');
const bildirimMerkezi = require('../server/routes/bildirimMerkezi');

const yol = '/api/bildirim-merkezi';
const notSayisi = (cevap) => cevap.ogeler.find((o) => o.kod === 'devir_notu')?.sayi ?? 0;
const notEkle = () => db.prepare("INSERT INTO vardiya_notlari (sube_id, metin) VALUES (1, 'Deneme devir notu')").run();

function bildirimAl(user) {
  let cevap;
  bildirimMerkezi.handle({ method: 'GET', url: '/', query: {}, user }, {
    set() {},
    json: (veri) => { cevap = veri; }
  }, (hata) => { throw hata; });
  return cevap;
}

test('bildirim önbelleği 60 saniye geçerli, taze istek önbelleği yeniler', async (t) => {
  let simdi = 0;
  t.mock.method(performance, 'now', () => simdi);
  const sunucu = await sunucuBaslat();
  t.after(() => sunucu.kapat());
  const kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
  const say = async (adres = yol) => {
    const { status, data, headers } = await kasiyer.get(adres);
    assert.equal(status, 200);
    assert.equal(headers.get('cache-control'), 'no-store');
    return notSayisi(data);
  };

  const ilk = await say();
  notEkle();
  assert.equal(await say(), ilk);
  assert.equal(await say(`${yol}?taze=1`), ilk + 1);
  notEkle();
  simdi = 59_999;
  assert.equal(await say(), ilk + 1);
  simdi = 60_000;
  assert.equal(await say(), ilk + 2);
});

test('önbellek kullanıcıya, role, şubeye ve veritabanı bağlantısına özeldir', (t) => {
  const dizin = mkdtempSync(join(tmpdir(), 'eczam-bildirim-'));
  const dosya = join(dizin, 'deneme.db');
  db.prepare('VACUUM INTO ?').run(dosya);
  const diger = new DatabaseSync(dosya);
  t.after(() => {
    diger.close();
    unlinkSync(dosya);
    rmdirSync(dizin);
  });

  const kullanici = { id: 101, rol: 'kasiyer', sube_id: 1 };
  const ilk = notSayisi(bildirimAl(kullanici));
  notEkle();
  const baskaKullanici = { ...kullanici, id: 102 };
  assert.equal(notSayisi(bildirimAl(baskaKullanici)), ilk + 1);
  assert.equal(dbContext.run(diger, () => notSayisi(bildirimAl(baskaKullanici))), ilk);

  db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum) VALUES (1, 'elle', 'hata')").run();
  const eczaci = bildirimAl({ ...kullanici, rol: 'eczaci' });
  assert.equal(notSayisi(eczaci), ilk + 1);
  assert.ok(eczaci.ogeler.some((o) => o.kod === 'fatura_okunamadi'));
  assert.ok(!bildirimAl(kullanici).ogeler.some((o) => o.kod === 'fatura_okunamadi'));

  const { lastInsertRowid: sube_id } = db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Şube')").run();
  assert.equal(notSayisi(bildirimAl({ ...kullanici, sube_id: Number(sube_id) })), 0);
});

test('bildirim geçmiş ve yaklaşan SKT sayılarını aynı sorguda alır', (t) => {
  const { baseDb } = require('../server/db');
  const prepare = baseDb.prepare.bind(baseDb);
  const partiyiSay = t.mock.method(baseDb, 'prepare', prepare);
  bildirimAl({ id: 103, rol: 'kasiyer', sube_id: 1 });
  const sorgular = partiyiSay.mock.calls.filter(({ arguments: [sql] }) => sql.includes('FROM ilac_partileri'));
  assert.equal(sorgular.length, 1);
});

test('reddedilen İTS bildirimleri şube ve gönderim tarihi dizinini kullanır', () => {
  const plan = db.prepare(`EXPLAIN QUERY PLAN SELECT COUNT(*) FROM its_bildirimleri
    WHERE sube_id = ? AND deneme_kaydi = 0 AND durum = 'reddedildi' AND gonderim >= datetime('now', '-7 days')`).all(1);
  assert.ok(plan.some(({ detail }) => /idx_bm_its_reddedilen.*sube_id=\? AND gonderim>\?/.test(detail)));
});

test('zil sayfa değişiminde istek atmaz ve sekme görünürlüğünü izler', async () => {
  const ortam = tarayiciBaslat();
  const { document, panel, pencereOlaylari, zamanliYenile, istekler } = ortam;
  await sonrakiTur();
  assert.deepEqual(istekler, [yol]);
  panel.hidden = false;
  ortam.saatiAyarla(30_000);
  pencereOlaylari.hashchange();
  await sonrakiTur();
  assert.equal(panel.hidden, true);
  assert.deepEqual(istekler, [yol]);

  document.hidden = true;
  ortam.belgeOlaylari.visibilitychange?.();
  zamanliYenile();
  assert.deepEqual(istekler, [yol]);

  document.hidden = false;
  ortam.belgeOlaylari.visibilitychange?.();
  await sonrakiTur();
  assert.deepEqual(istekler, [yol, yol]);
  zamanliYenile();
  assert.deepEqual(istekler, [yol, yol, yol]);
});

test('zil açılınca devam eden normal istekten sonra taze veri gelir', async () => {
  const ilkIstek = Promise.withResolvers();
  const { dugmeOlaylari, panel, istekler } = tarayiciBaslat(false, () => ilkIstek.promise);
  const tikla = () => dugmeOlaylari.click({ stopPropagation() {} });
  tikla();
  assert.equal(panel.hidden, false);
  assert.deepEqual(istekler, [yol]);
  ilkIstek.resolve({ ogeler: [] });
  await sonrakiTur();
  assert.deepEqual(istekler, [yol, `${yol}?taze=1`]);
  tikla();
  assert.equal(panel.hidden, true);
  assert.equal(istekler.length, 2);
});

test('sekme bir istek sürerken yeniden görünürse bir kez daha yenilenir', async () => {
  const ilkIstek = Promise.withResolvers();
  const { document, belgeOlaylari, istekler } = tarayiciBaslat(false, () => ilkIstek.promise);
  document.hidden = true;
  belgeOlaylari.visibilitychange?.();
  document.hidden = false;
  belgeOlaylari.visibilitychange?.();
  assert.deepEqual(istekler, [yol]);
  ilkIstek.resolve({ ogeler: [] });
  await sonrakiTur();
  assert.deepEqual(istekler, [yol, yol]);
});

test('zil başlangıçta gizli sekmede istek atmaz', () => {
  const { istekler } = tarayiciBaslat(true);
  assert.deepEqual(istekler, []);
});

function tarayiciBaslat(hidden = false, ilkCevap) {
  const istekler = [];
  const belgeOlaylari = {};
  const pencereOlaylari = {};
  const dugmeOlaylari = {};
  const panel = { hidden: true, addEventListener() {} };
  const dugme = { addEventListener: (olay, fn) => { dugmeOlaylari[olay] = fn; }, setAttribute() {} };
  const rozet = { classList: { toggle() {} } };
  const elemanlar = { 'zil-panel': panel, 'zil-btn': dugme, 'zil-sayi': rozet };
  const document = {
    hidden,
    getElementById: (id) => elemanlar[id],
    addEventListener: (olay, fn) => { belgeOlaylari[olay] = fn; }
  };
  let zamanliYenile;
  let simdi = 0;
  const kaynak = readFileSync(require.resolve('../public/js/bildirimMerkezi.js'), 'utf8');
  runInNewContext(kaynak + '\nBildirimMerkezi.baslat();', {
    document,
    Date: { now: () => simdi },
    window: { addEventListener: (olay, fn) => { pencereOlaylari[olay] = fn; } },
    WebDil: { t: (metin) => metin },
    Api: { get: async (adres) => {
      istekler.push(adres);
      return istekler.length === 1 && ilkCevap ? ilkCevap() : { ogeler: [] };
    } },
    setTimeout: (fn) => fn(),
    setInterval: (fn, ms) => {
      assert.equal(ms, 60_000);
      zamanliYenile = fn;
    }
  });
  return { document, panel, belgeOlaylari, pencereOlaylari, dugmeOlaylari, zamanliYenile, istekler,
    saatiAyarla: (zaman) => { simdi = zaman; } };
}
