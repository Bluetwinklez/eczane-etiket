// Bütün ilaç listesi: programla gelen liste, yüklenen TİTCK listesiyle birleşir; aramada hızlıdır, fiyat uydurmaz
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { xlsxYap } = require('./xlsxYap');
const { db, ayarYaz } = require('../server/db');
const Rehber = require('../server/ilacRehberi');

let s;
let admin;
before(async () => { s = await sunucuBaslat(); admin = await girisliIstemci(s.base, 'admin'); });
after(() => s.kapat());
const ara = async (q, ek = '') => (await admin.get(`/api/titck/ara?aktif=1${ek}&q=${encodeURIComponent(q)}`)).data;

test('liste yüklenmeden ad, birden çok sözcük ve barkodla bulunur', async () => {
  assert.ok(Rehber.durum().toplam > 25000);
  const r = await ara('coraspın 100');
  assert.ok(r.length && r.every((x) => /CORASP.N/i.test(x.ad) && x.ad.includes('100')));
  assert.deepEqual([r[0].katalogda, r[0].satis_fiyati, r[0].durum], [false, null, null]);
  assert.equal((await ara(r[0].barkod))[0].ad, r[0].ad);
  assert.equal((await admin.get('/api/titck/barkod/0' + r[0].barkod)).data.ad, r[0].ad, '14 haneli kod da bulunur');
  assert.equal((await ara('100 coraspin')).length, r.length, 'sözcük sırası önemsiz');
  assert.deepEqual(await ara('zzqqxxww'), []);
});

test('arama ve fatura eşleştirmesi bütün listeyi yeniden işlemeden biter', () => {
  Rehber.ara('parol');
  const t = process.hrtime.bigint();
  for (let i = 0; i < 20; i++) Rehber.ara('parol 500');
  const ms = Number(process.hrtime.bigint() - t) / 20e6;
  assert.ok(ms < 100, `arama ${ms.toFixed(1)} ms`);
});

test('yüklenen resmî liste öne geçer: pasif ürün önerilmez, fiyat yalnız yüklenen listeden gelir', async () => {
  const [ilk] = await ara('coraspin 100');
  const yukle = (yol, govde) => fetch(s.base + yol, { method: 'POST', headers: { Cookie: admin.cerez(), 'Content-Type': 'application/octet-stream' }, body: govde });
  assert.equal((await yukle('/api/fiyat-listesi/yukle', Buffer.from(`Barkod;PSF\n${ilk.barkod};45,50\n`))).status, 200);
  assert.equal((await ara(ilk.barkod))[0].satis_fiyati, 45.5);
  assert.equal((await yukle('/api/titck/yukle', xlsxYap([
    { ad: 'AKTİF ÜRÜNLER LİSTESİ', satirlar: [['İlaç Adı', 'Barkod', 'Firma Adı'], ['ORNEKOL 5 MG 10 TABLET', '8690000000011', 'DENEME']] },
    { ad: 'PASİF ÜRÜNLER LİSTESİ', satirlar: [['İlaç Adı', 'Barkod'], [ilk.ad, ilk.barkod]] }
  ]))).status, 200);
  assert.deepEqual(await ara(ilk.barkod), []);
  assert.equal((await ara('ornekol deneme'))[0].firma, 'DENEME');
  assert.ok(!Rehber.adayHavuzu('coraspin').some((t) => t.barkod === ilk.barkod));
});

test('listeden eklenen ürün katalogda bir kez açılır', async () => {
  const [t] = await ara('parol 500');
  const r = await admin.post('/api/titck/urune-ekle', { barkod: t.barkod, satis_fiyati: 30 });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(db.prepare('SELECT barkod FROM ilaclar WHERE id = ?').get(r.data.id).barkod, t.barkod);
  assert.equal((await admin.post('/api/titck/urune-ekle', { barkod: '0' + t.barkod, satis_fiyati: 30 })).status, 409);
  assert.equal((await ara(t.barkod))[0].katalogda, true);
});

test('büyük harfle "CORASPIN" yazan katalog ürünü, noktalı ya da noktasız i ile aranınca bulunur', async () => {
  const id = Number(db.prepare("INSERT INTO ilaclar (ad, barkod, kategori, satis_fiyati) VALUES ('DENIPRIN KAPLI 81 MG 30 TABLET', '8690000000103', 'Deneme', 50)").run().lastInsertRowid);
  for (const q of ['deniprin', 'DENIPRIN', 'denıprın', 'Deniprin kaplı 81', 'deniprin kapli']) {
    const r = (await admin.get('/api/ilaclar/ara?q=' + encodeURIComponent(q))).data;
    assert.ok(r.satirlar.some((u) => u.id === id), q);
    assert.ok((await admin.get('/api/faturalar/yardim/urun-ara?q=' + encodeURIComponent(q))).data.some((u) => u.id === id), q);
  }
  const { satirAdaylari } = require('../server/faturaEslesme');
  assert.equal(satirAdaylari({ urun_adi: 'Deniprin Kaplı 81 mg 30 tablet' }).oneriler[0]?.id, id);
  assert.equal((await admin.get('/api/ilaclar/ara?q=denuprin')).data.toplam, 0);
});

test('resmî liste haftada bir arkada yenilenir; hata eski listeyi bozmaz', async () => {
  const G = require('../server/titckGuncelle');
  assert.equal(await G.dene({ indir: () => assert.fail('taze liste yeniden indirilmez') }), false);
  ayarYaz('titck_yuklenme', '2026-01-01 10:00');
  const once = db.prepare('SELECT COUNT(*) AS n FROM titck_ilaclar').get().n;
  await assert.rejects(G.dene({ indir: async () => Buffer.from('bozuk') }));
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM titck_ilaclar').get().n, once);
  assert.equal(await G.dene({ indir: async () => xlsxYap([{ ad: 'AKTİF ÜRÜNLER LİSTESİ', satirlar: [['İlaç Adı', 'Barkod'], ['YENIOL 5 MG 10 TABLET', '8690000000097']] }]) }), true);
  assert.equal((await ara('yeniol'))[0].barkod, '8690000000097');
  assert.equal(G.gerekli(), false);
});
