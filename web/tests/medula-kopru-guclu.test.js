// Medula köprüsü ve sayfa aktarma: yeniden başlatma, süre, parçalı ve sayfalanmış liste, tanınmayan düzen, belirsiz değer, sorun raporu
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const O = require('../server/medulaSayfaOku');
const { SOZCUKLER } = require('../server/medulaSozluk');

const K = '/api/medula-kopru';
const A = '/api/sgk-alacak';
const BASLIK = ['Dönem', 'Grup', 'Döküm No', 'Ödenecek Tutar'];
const satir = (n) => ['2026/10', 'A', 'D-' + n, '1,00'];
const sayfa = (bas, bit, toplam, ek = []) => ({ baslik: 'Fatura listesi', alanlar: [], tablolar: [{ satirlar: [BASLIK, ...Array.from({ length: bit - bas + 1 }, (_, i) => satir(bas + i)), ...ek] }], ...(toplam && { sayfalama: { bas, bit, toplam } }) });
const GRUPLAR = [{ kod: 'A', ad: 'A grubu' }];

async function ortam(is) {
  db.prepare("DELETE FROM ayarlar WHERE anahtar GLOB 'medula_kopru:*'").run();
  for (const t of ['sgk_fatura_gecmisi', 'sgk_faturalari', 'sgk_sayfa_eslemeleri']) db.exec(`DELETE FROM ${t}`);
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    const { key } = (await e.post(K + '/esle')).data;
    const yolla = async (govde, anahtar = key) => {
      const r = await fetch(s.base + K + '/aktar', { method: 'POST', headers: { Origin: 'https://medeczane.sgk.gov.tr', 'X-Medula-Key': anahtar, 'Content-Type': 'application/json' }, body: JSON.stringify(govde) });
      return { status: r.status, ...(await r.json()) };
    };
    await is({ s, e, yolla, gelen: async () => (await e.get(K + '/gelen?tur=sayfa')).data });
  } finally { await s.kapat(); }
}

test('betik ile sunucu aynı sürümü ve sözlüğü kullanır', () => {
  const betik = fs.readFileSync(path.join(__dirname, '../../eczane_etiket/medula_userscript.user.js'), 'utf8');
  const { BETIK_SURUMU } = require('../server/routes/medulaKopru');
  assert.equal(/@version\s+(\S+)/.exec(betik)[1], BETIK_SURUMU);
  assert.equal(/const SURUM = "([^"]+)"/.exec(betik)[1], BETIK_SURUMU);
  assert.deepEqual(/SOZLUK = new Set\("([^"]+)"/.exec(betik)[1].split(' '), SOZCUKLER);
});

test('eşleştirme ve bekleyen sayfa yeniden başlatmadan sonra durur; süresi dolan silinir', async () => {
  await ortam(async ({ e, yolla, gelen }) => {
    assert.equal((await yolla({ sayfa: sayfa(1, 2), betik: '1.2' })).status, 201);
    // Yeniden başlatma: modül bellekten atılır, kayıtlar veritabanından okunur
    const yol = require.resolve('../server/routes/medulaKopru');
    delete require.cache[yol];
    const yeni = require('../server/routes/medulaKopru');
    const id = db.prepare("SELECT id FROM kullanicilar WHERE kullanici_adi = 'eczaci'").get().id;
    const kullanici = { id, sube_id: 1 };
    assert.equal(yeni.eslesmeDurumu(kullanici).var, true);
    const [g] = await gelen();
    assert.equal(yeni.sayfaAl(g.id, kullanici).tablolar[0].satirlar.length, 3);
    assert.equal(yeni.sayfaAl(g.id, { ...kullanici, sube_id: 2 }), null);
    assert.equal(yeni.sayfaAl(g.id, { id: id + 1, sube_id: 1 }), null);
    const d = (await e.get(K + '/durum')).data;
    assert.deepEqual([d.var, d.betik, d.betik_eski], [true, '1.2', false]);
    assert.ok(d.son);
    await yolla({ sayfa: sayfa(3, 4) });
    assert.deepEqual((({ betik, betik_eski }) => [betik, betik_eski])((await e.get(K + '/durum')).data), [null, true]);
    assert.deepEqual(await yolla({ sayfa: sayfa(1, 2) }, 'a'.repeat(64)), { status: 403, kod: 'eslesme', beklenen_betik: '1.2' });
    db.prepare("UPDATE ayarlar SET deger = json_set(deger, '$.until', 1) WHERE anahtar GLOB 'medula_kopru:*'").run();
    assert.deepEqual(await gelen(), []);
    assert.equal((await e.get(K + '/durum')).data.var, false);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ayarlar WHERE anahtar GLOB 'medula_kopru:*'").get().n, 0);
  });
});

test('saklanan sayfada ve anahtar kaydında ad, TC ve anahtarın kendisi yoktur; reçete metni saklanmaz', async () => {
  await ortam(async ({ yolla }) => {
    await yolla({ metin: 'Hasta AYSE SENTETIK ilaç 1x1' });
    await yolla({ sayfa: { baslik: 'x', elle: true, tablolar: [{ satirlar: [['Ayse Bedeli', 'Hasta Adı', 'Kod', 'Not'], ['5,00', 'AYSE SENTETIK', 'AB12', 'AYSE'], ['6,00', 'AYSE', '12345678901', 'x']] }] } });
    const ham = JSON.stringify(db.prepare("SELECT * FROM ayarlar WHERE anahtar GLOB 'medula_kopru:*'").all());
    assert.match(ham, /5,00/);
    assert.match(ham, /AB12/);
    assert.doesNotMatch(ham, /ayse|sentetik|12345678901/i);
  });
});

test('uzun liste parçalar hâlinde gelir ve birleşir; eksik parça listeye çıkmaz', async () => {
  await ortam(async ({ yolla, gelen }) => {
    const kimlik = 'ab'.repeat(16);
    const parca = (no, a, b, devam) => ({ sayfa: { baslik: no === 1 ? 'Fatura listesi' : '', alanlar: [], tablolar: [{ satirlar: [BASLIK, ...Array.from({ length: b - a + 1 }, (_, i) => satir(a + i))], devam }] }, parca: { kimlik, no, adet: 3 } });
    assert.deepEqual((({ status, alinan }) => [status, alinan])(await yolla(parca(1, 1, 3))), [202, 1]);
    assert.equal((await yolla(parca(3, 7, 9, true))).status, 202);
    assert.deepEqual(await gelen(), []);
    assert.equal((await yolla(parca(2, 4, 6, true))).status, 201);
    const [g] = await gelen();
    assert.equal(g.satir, 9);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM ayarlar WHERE anahtar GLOB 'medula_kopru:parca*'").get().n, 0);
    for (const kotu of [{ kimlik: 'x', no: 1, adet: 2 }, { kimlik, no: 3, adet: 2 }, { kimlik, no: 1, adet: 4000 }, null]) assert.equal((await yolla({ sayfa: sayfa(1, 1), parca: kotu })).status, 400);
  });
});

test('sayfalanmış liste: yedi sayfa tek liste sayılır, birlikte aktarılır, çoğalmaz ve sonra silinir', async () => {
  await ortam(async ({ e, yolla, gelen }) => {
    for (let i = 0; i < 7; i++) assert.equal((await yolla({ sayfa: sayfa(i * 10 + 1, Math.min(i * 10 + 10, 65), 65) })).status, 201);
    let liste = await gelen();
    assert.deepEqual([liste.length, new Set(liste.map((g) => g.liste)).size], [7, 1]);
    // Tek sayfa: eksik satır uyarısı ve onaysız kayıt yok
    const tek = (await e.post(A + '/oku', { kopru_id: liste[0].id })).data;
    assert.deepEqual(tek.kontroller.find((k) => k.ad === 'Satır sayısı'), { ad: 'Satır sayısı', adet: true, beklenen: 65, hesaplanan: 10, tutuyor: false });
    assert.ok(tek.uyarilar.some((u) => u.includes('1-10 / 65')));
    assert.equal((await e.post(A + '/aktar', { kopru_id: liste[0].id, secilen: [0], ozet: tek.ozet })).status, 400);
    const kopru_idler = liste.map((g) => g.id).reverse();
    const on = (await e.post(A + '/oku', { kopru_idler })).data;
    assert.deepEqual([on.satirlar.length, on.uyumsuz, on.satirlar[0].alanlar.dokum_no.deger], [65, false, 'D-1'], JSON.stringify(on.uyarilar));
    assert.equal((await e.post(A + '/aktar', { kopru_idler, secilen: on.satirlar.map((x) => x.no), ozet: on.ozet })).data.yeni, 65);
    assert.deepEqual(await gelen(), []);
    await yolla({ sayfa: sayfa(1, 10, 65) });
    liste = await gelen();
    assert.ok((await e.post(A + '/oku', { kopru_id: liste[0].id })).data.satirlar.every((x) => x.eylem === 'ayni'));
    assert.equal((await e.post(A + '/oku', { kopru_idler: [liste[0].id, 'yok'] })).status, 404);
    assert.equal((await e.post(A + '/oku', { kopru_idler: [] })).status, 400);
  });
});

test('birleştirme: çakışan sayfada ortak satır bir kez, ayrı aralıkta aynı satır iki kez alınır; sayfa toplamları ayrı denetlenir', () => {
  const kes = (satirlar, sayfalama) => ({ baslik: 'Kesinti listesi', alanlar: [], sayfalama, tablolar: [{ satirlar: [['Döküm No', 'Kesinti Tutarı', 'Kesinti Tarihi'], ...satirlar] }] });
  const x = ['D-1', '5,00', '05.03.2026'];
  const y = ['D-2', '7,00', '05.03.2026'];
  const oku = (...s) => O.sayfaOku(O.sayfalariBirlestir(s), { gruplar: GRUPLAR });
  let r = oku(kes([x, x, y]), kes([y, x]));
  assert.equal(r.satirlar.length, 3);
  assert.ok(r.uyarilar.some((u) => /2 satır birden çok sayfada/.test(u)));
  r = oku(kes([y], { bas: 3, bit: 3, toplam: 3 }), kes([x, y], { bas: 1, bit: 2, toplam: 3 }));
  assert.deepEqual([r.satirlar.map((s) => s.alanlar.dokum_no.deger), r.kontroller[0].tutuyor], [['D-1', 'D-2', 'D-2'], true]);
  r = oku(kes([x, ['Toplam', '5,00', '']]), kes([y, ['Toplam', '7,00', '']]));
  assert.deepEqual(r.kontroller.map((k) => [k.ad, k.tutuyor]), [['Kesinti tutarı toplamı (1. sayfa)', true], ['Kesinti tutarı toplamı (2. sayfa)', true]]);
  r = oku(kes([x, ['Toplam', '12,00', '']]), kes([y, ['Toplam', '12,00', '']]));
  assert.deepEqual(r.kontroller.map((k) => k.tutuyor), [true]);
  r = oku(kes([x]), { baslik: '', alanlar: [], tablolar: [{ satirlar: [['Reçete No', 'Başka'], ['2A1', 'x']] }] });
  assert.equal(r.kontroller.find((k) => k.ad === 'Birleştirilen sayfa').tutuyor, false);
});

test('sayfalama metinleri tanınır; tarih ve tutar sayfalama sanılmaz', () => {
  for (const [m, b] of [['1-50 / 312', [1, 50, 312]], ['1 - 50 / 1.312', [1, 50, 1312]], ['312 kayıttan 51 - 100 arası gösteriliyor', [51, 100, 312]], ['Toplam 312 kayıt', [null, null, 312]], ['Toplam Kayıt: 312', [null, null, 312]]]) {
    assert.deepEqual(O.sayfalamaBul([m]).map((s) => [s.bas, s.bit, s.toplam]), [b], m);
  }
  for (const m of ['05.03.2026', '1.234,56', '50-1 / 312', '2026/10', 'D-1']) assert.deepEqual(O.sayfalamaBul([m]), [], m);
});

test('belirsiz tutar ve tarih sorunlu sayılır; düzen bellisiyse sayılmaz', () => {
  const oku = (...satirlar) => O.sayfaOku({ baslik: 'Kesinti listesi', tablolar: [{ satirlar: [['Döküm No', 'Kesinti Tutarı', 'Kesinti Tarihi'], ...satirlar] }] }, { gruplar: GRUPLAR }).satirlar.map((s) => s.sorunlar.length);
  assert.deepEqual(oku(['D-1', '1.234', '05.03.2026']), [1]);
  assert.deepEqual(oku(['D-1', '1.234', '05.03.2026'], ['D-2', '5,00', '05.03.2026']), [0, 0]);
  assert.deepEqual(oku(['D-1', '1.234', '05.03.2026'], ['D-2', '5.00', '05.03.2026']), [1, 0]);
  assert.deepEqual(oku(['D-1', '5,00', '03/04/2026']), [1]);
  assert.deepEqual(oku(['D-1', '5,00', '03/04/2026'], ['D-2', '5,00', '25/04/2026']), [0, 0]);
  assert.deepEqual(oku(['D-1', '5,00', '03/04/2026'], ['D-2', '5,00', '04/25/2026']), [1, 1]);
  assert.deepEqual(oku(['D-1', '5,00', '04/04/2026']), [0]);
});

test('başlık ve satırlar ayrı tablodaysa birleşir', () => {
  const r = O.sayfaOku({ baslik: 'Fatura listesi', tablolar: [{ satirlar: [BASLIK] }, { satirlar: [satir(1), satir(2)] }] }, { gruplar: GRUPLAR });
  assert.deepEqual([r.tur, r.satirlar.length, r.satirlar[1].alanlar.odenecek.deger], ['fatura', 2, 100]);
});

test('tanınmayan düzen elle eşlenir, hatırlanır, sıfırlanır; aynı başlıklı iki sütun ayrılır', async () => {
  await ortam(async ({ e, yolla, gelen }) => {
    const bilinmeyen = (no) => ({ sayfa: { baslik: '', elle: true, tablolar: [{ satirlar: [['Zaman', 'Kod', 'Bedel', 'Bedel'], ['2026/10', no, '100,00', '40,00'], ['2026/11', no + '1', '200,00', '50,00']] }] } });
    assert.equal((await yolla(bilinmeyen('X-10'))).status, 201);
    let [g] = await gelen();
    assert.equal(g.elle, true);
    let on = (await e.post(A + '/oku', { kopru_id: g.id })).data;
    assert.equal(on.tur, null);
    on = (await e.post(A + '/oku', { kopru_id: g.id, tur: 'fatura' })).data;
    assert.deepEqual(on.sutunlar[2].ornekler, ['100,00', '200,00']);
    assert.equal(new Set(on.sutunlar.map((c) => c.anahtar)).size, 4);
    const k = on.sutunlar.map((c) => c.anahtar);
    const istek = { kopru_id: g.id, tur: 'fatura', esleme: { [k[0]]: 'donem', [k[1]]: 'dokum_no', [k[2]]: 'odenecek', [k[3]]: '' }, duzeltme: { 0: { grup: 'A' }, 1: { grup: 'A' } } };
    on = (await e.post(A + '/oku', istek)).data;
    assert.deepEqual(on.satirlar.map((x) => [x.eylem, x.alanlar.odenecek.deger]), [['yeni', 10000], ['yeni', 20000]], JSON.stringify(on.satirlar));
    assert.equal((await e.post(A + '/aktar', { ...istek, secilen: [0, 1], ozet: on.ozet, uyumsuzluk_onayi: true })).status, 201);
    await yolla(bilinmeyen('X-20'));
    [g] = await gelen();
    on = (await e.post(A + '/oku', { kopru_id: g.id })).data;
    assert.deepEqual([on.hatirlandi, on.tur, on.sutunlar[2].alan], [true, 'fatura', 'odenecek']);
    assert.equal((await e.del(`${A}/esleme/${on.imza}`)).data.silinen, 1);
    assert.equal((await e.post(A + '/oku', { kopru_id: g.id })).data.tur, null);
    assert.equal((await e.del(A + '/esleme/bozuk')).status, 400);
  });
});

test('aynı başlıklı iki sütun sayfada farklı anahtar taşır', () => {
  const r = O.sayfaOku({ baslik: 'Fatura listesi', tablolar: [{ satirlar: [['Dönem', 'Grup', 'Bedel', 'Bedel'], ['2026/10', 'A', '1,00', '2,00']] }] }, { gruplar: GRUPLAR, tur: 'fatura', esleme: { 'bedel#2': 'odenecek' } });
  assert.deepEqual([r.sutunlar.map((c) => c.anahtar), r.satirlar[0].alanlar.odenecek.deger], [['donem', 'grup', 'bedel', 'bedel#2'], 200]);
});

test('sayfa sorun raporu yalnız yapıyı verir', async () => {
  await ortam(async ({ s, e }) => {
    const metin = [['Kesinti listesi AYSE'], ['Döküm No', 'Hasta Adı', 'Kesinti Tutarı', 'Ayse Bedeli', 'Kesinti Tarihi', 'Açıklama'], ['D-777', 'AYSE SENTETIK', '45,67', '12345678901', '05.03.2026', 'gizliSifre99 87654321'], ['D-778', 'AYSE', '1,00', '5', '06.03.2026', 'RCT55']]
      .map((s) => s.join('\t')).join('\n') + '\nKullanıcı: AYSE SENTETIK\nEczane Kodu: 87654321\nAdres: Sentetik Sokak 5';
    const r = await e.post(A + '/rapor', { metin });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.doesNotMatch(r.data.metin, /ayse|sentetik|777|778|45,67|12345678901|05\.03|gizliSifre|87654321|RCT55|sokak/i);
    assert.match(r.data.metin, /Sayfa türü: Kesinti listesi/);
    assert.match(r.data.metin, /kesinti tutari \| tutar \(virgüllü\)/);
    assert.match(r.data.metin, /kesinti tarihi \| tarih/);
    assert.match(r.data.metin, /\[\?\] bedeli/);
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    assert.equal((await kasiyer.post(A + '/rapor', { metin })).status, 403);
  });
});

test('sınırı aşan sayfanın kesildiği bilgisi saklanırken kaybolmaz ve kaydı durdurur', () => {
  const uzun = { baslik: 'Kesinti listesi', tablolar: [{ satirlar: [['Döküm No', 'Kesinti Tutarı', 'Kesinti Tarihi'], ...Array.from({ length: 5001 }, (_, i) => ['D-' + i, '1,00', '05.03.2026'])] }] };
  const saklanan = O.saklanacakSayfa(uzun);
  assert.equal(O.sayfaOku(saklanan, { gruplar: GRUPLAR }).kesildi, true);
  assert.equal(O.sayfaOku(O.sayfalariBirlestir([saklanan]), { gruplar: GRUPLAR }).kesildi, true);
  assert.equal(O.parcalariBirlestir([O.saklanacakSayfa(sayfa(1, 1)), saklanan]).kesildi, true);
});

test('temizlik zamanlayıcısı ilk isteğin veritabanına bağlı kalmaz ve süresi dolanı asıl veritabanından siler', (t) => {
  const { DatabaseSync } = require('node:sqlite');
  const { AsyncResource } = require('node:async_hooks');
  const { dbContext, ayarYaz, ayarOku } = require('../server/db');
  // Gerçek zamanlayıcı gibi, kurulduğu andaki bağlamı taşır
  let calis;
  t.mock.method(globalThis, 'setInterval', (is) => { calis = AsyncResource.bind(is); return { unref() {} }; });
  const yol = require.resolve('../server/routes/medulaKopru');
  const eski = require.cache[yol];
  delete require.cache[yol];
  try {
    const kapali = new DatabaseSync(':memory:');
    dbContext.run(kapali, () => require('../server/routes/medulaKopru'));
    kapali.close();
    ayarYaz('medula_kopru:sayfa:eski', JSON.stringify({ until: 1 }));
    calis();
    assert.equal(ayarOku('medula_kopru:sayfa:eski'), null);
  } finally { require.cache[yol] = eski; }
});
