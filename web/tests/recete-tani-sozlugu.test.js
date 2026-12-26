// Tanı yardımcısı: düzenlenebilir sözlük, aday arama, tanısı girilmeyen kâğıt reçete, yetki, yedek ve eski veritabanı.
const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');
const { sunucuBaslat, girisliIstemci, istemci } = require('./helpers');
const { bosDiskDbOlustur } = require('./hiz-fiksturu');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const { yedekVerisi, geriYukle } = require('../server/yedek');
const RK = require('../server/receteKontrol');

const YOL = '/api/recete-kontrol/tani-sozlugu';
let sunucu;
let eczaci;
let kasiyer;
test.before(async () => {
  sunucu = await sunucuBaslat();
  eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  kasiyer = await girisliIstemci(sunucu.base, 'kasiyer');
});
test.after(() => sunucu.kapat());
const ara = (q, kim = eczaci) => kim.get('/api/recete-kontrol/tani-ara?q=' + encodeURIComponent(q));
function listeYukle() {
  const g = Number(db.prepare("INSERT INTO sgk_ek4d_gruplar (kod, ana, baslik) VALUES ('9.9', 'Deneme', 'Deneme grubu')").run().lastInsertRowid);
  const ekle = db.prepare('INSERT INTO sgk_ek4d_icd (grup_id, icd, ad) VALUES (?, ?, ?)');
  for (const [icd, ad] of [['R04.0', 'Epistaksis (deneme listesi)'], ['I10', 'Esansiyel hipertansiyon'], ['I10', 'Esansiyel hipertansiyon'], ['I11', 'Hipertansif kalp hastalığı'], ['C00-C97', 'Hipertansif olmayan aralık'], ['I12', null]]) ekle.run(g, icd, ad);
}

test('hazır iki kayıt doğrulanmamış gelir; arama Türkçe harf ve büyük-küçük harf ayırmaz', async () => {
  const d = (await eczaci.get(YOL)).data.kayitlar;
  assert.deepEqual(d.map((k) => [k.kisaltma, k.icd, k.kaynak, k.dogrulandi]).sort(), [['epistaksis', 'R04.0', 'baslangic', 0], ['ÜSYE', 'J06.9', 'baslangic', 0]].sort());
  for (const q of ['ÜSYE', 'üsye', 'usye', ' Üsye ', 'üst solunum', 'J06', 'j06.9', 'j069']) {
    const r = await ara(q);
    assert.equal(r.status, 200, q);
    assert.deepEqual(r.data.adaylar.map((a) => [a.icd, a.kaynak, a.dogrulandi]), [['J06.9', 'sozluk', false]], q);
  }
  assert.equal((await ara('BURUN KANAMASI')).data.adaylar[0].icd, 'R04.0');
});

test('yüklü olmayan liste ve boş sözlük açıkça söylenir; liste yüklenince adlar da aranır', async () => {
  let r = await ara('hipertansiyon');
  assert.deepEqual(r.data.adaylar, []);
  assert.equal(r.data.uyarilar.length, 1);
  assert.match(r.data.uyarilar[0], /EK-4\/D listesi yüklü değil/);
  listeYukle();
  r = await ara('HİPERTANSİ');
  assert.deepEqual(r.data.uyarilar, []);
  assert.deepEqual(r.data.adaylar.map((a) => a.icd), ['I10', 'I11'], 'aynı kod bir kez, aralık satırı aday olmaz');
  assert.ok(r.data.adaylar.every((a) => a.kaynak === 'liste' && a.dogrulandi === null));
  // Sözlük kaydı önce gelir ve listedeki adıyla birlikte bir kez görünür
  r = await ara('epistaksis');
  assert.deepEqual(r.data.adaylar.map((a) => [a.icd, a.kaynak, a.liste_adi]), [['R04.0', 'sozluk', 'Epistaksis (deneme listesi)']]);
  const yedek = yedekVerisi();
  db.prepare('DELETE FROM recete_tani_sozlugu').run();
  r = await ara('epistaksis');
  assert.match(r.data.uyarilar[0], /Tanı sözlüğü boş/);
  assert.equal(r.data.adaylar[0].kaynak, 'liste');
  geriYukle(yedek.tablolar, yedek.ayarlar);
});

test('arama geçersiz girdiyi reddeder, çok sonucu sınırlar', async () => {
  for (const q of ['', ' ', 'a', 'x'.repeat(51)]) assert.equal((await ara(q)).status, 400, q);
  for (const q of ['%%', '__']) assert.deepEqual((await ara(q)).data.adaylar, [], 'joker sayılmaz');
  assert.equal((await eczaci.get('/api/recete-kontrol/tani-ara')).status, 400);
  assert.equal((await eczaci.get('/api/recete-kontrol/tani-ara?q=usye&q=x')).status, 400);
  assert.equal((await istemci(sunucu.base).get('/api/recete-kontrol/tani-ara?q=usye')).status, 401);
  const kodlar = Array.from({ length: 20 }, (_x, i) => `Z${10 + i}`).join(', ');
  const a = await eczaci.post(YOL, { kisaltma: 'çokluk bir', icd: kodlar });
  const b = await eczaci.post(YOL, { kisaltma: 'çokluk iki', icd: 'Z40, Z41' });
  const r = await ara('çokluk');
  assert.equal(r.data.adaylar.length, 20);
  assert.equal(r.data.fazla, true);
  for (const x of [a, b]) assert.equal((await eczaci.del(`${YOL}/${x.data.id}`)).status, 204);
});

test('sözlük: eczacı ekler, düzeltir, doğrular, siler; hazır kayıt silinmez; kasiyer yalnız okur', async () => {
  assert.equal((await kasiyer.get(YOL)).status, 200);
  assert.equal((await ara('üsye', kasiyer)).status, 200);
  assert.equal((await kasiyer.post(YOL, { kisaltma: 'DNM', icd: 'I10' })).status, 403);
  const r = await eczaci.post(YOL, { kisaltma: ' DNM ', aciklama: 'Deneme', icd: 'i10, e119', dayanak: 'Deneme kaynağı', dogrulandi: true });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.deepEqual([r.data.kisaltma, r.data.icd, r.data.kaynak, r.data.dogrulandi], ['DNM', 'I10, E11.9', 'eczaci', 1]);
  assert.equal((await kasiyer.put(`${YOL}/${r.data.id}`, { kisaltma: 'X', icd: 'I10' })).status, 403);
  assert.equal((await kasiyer.del(`${YOL}/${r.data.id}`)).status, 403);
  assert.deepEqual((await ara('dnm')).data.adaylar.map((a) => [a.icd, a.dogrulandi]), [['I10', true], ['E11.9', true]]);
  const hazir = (await eczaci.get(YOL)).data.kayitlar.find((k) => k.kisaltma === 'ÜSYE');
  assert.equal((await eczaci.del(`${YOL}/${hazir.id}`)).status, 409);
  const d = await eczaci.put(`${YOL}/${hazir.id}`, { kisaltma: 'ÜSYE', aciklama: 'Düzeltildi', icd: 'J06.9, J00', dogrulandi: true });
  assert.equal(d.status, 200);
  assert.ok(d.data.guncelleyen);
  require('../server/db').baslangicReceteYardim();
  assert.equal(db.prepare('SELECT aciklama FROM recete_tani_sozlugu WHERE id = ?').get(hazir.id).aciklama, 'Düzeltildi', 'güncelleme düzeltmeyi ezmez');
  assert.equal((await eczaci.del(`${YOL}/${r.data.id}`)).status, 204);
  for (const id of [r.data.id, 'abc', '0', '1.5']) {
    assert.equal((await eczaci.put(`${YOL}/${id}`, { kisaltma: 'X', icd: 'I10' })).status, 404);
    assert.equal((await eczaci.del(`${YOL}/${id}`)).status, 404);
  }
  for (const govde of [{}, { kisaltma: 'X' }, { icd: 'I10' }, { kisaltma: 'X', icd: 'grip' }, { kisaltma: 'X', icd: 'I1' }, { kisaltma: 5, icd: 'I10' }, { kisaltma: 'X', icd: 'I10', dogrulandi: 'evet' }, { kisaltma: 'X'.repeat(101), icd: 'I10' }, []]) {
    assert.equal((await eczaci.post(YOL, govde)).status, 400, JSON.stringify(govde));
  }
});

test('tanı eksikliği yalnız elle doldurulan kâğıt reçetede "incele" olur', async () => {
  const calis = (recete, ayar) => RK.kontrolEt({ recete, kalemler: [{ ad: 'DENEME', etken_madde: 'deneme maddesi' }], kurallar: [], ayar });
  const eksik = (s) => s.recete_nedenleri.filter((n) => /^Tanı girilmedi/.test(n.metin));
  const kagit = { kullanildi: true };
  assert.deepEqual(eksik(calis({ tanilar: [], kagit })).map((n) => n.seviye), ['incele']);
  assert.equal(calis({ tanilar: [], kagit }).sonuc, 'incele');
  assert.deepEqual(eksik(calis({ tanilar: ['J06.9'], kagit })), []);
  assert.deepEqual(eksik(calis({ tanilar: [], rapor: { var: true, tanilar: ['E11'] }, kagit })), [], 'rapor tanısı yeter');
  for (const k of [undefined, {}, { kullanildi: false }]) assert.equal(calis({ tanilar: [], kagit: k }).sonuc, 'hata_yok');
  assert.deepEqual(eksik(calis({ tanilar: [], kagit }, { tani: false })), []);
  assert.deepEqual(eksik(calis({ tanilar: [], kagit }, { kagit: false })), []);
  const r = await eczaci.post('/api/recete-kontrol', { recete_tarihi: yerelGun(), kalemler: [{ ad: 'DENEME', etken_madde: 'deneme maddesi' }], kagit: { kase: 'var' } });
  assert.equal(eksik(r.data).length, 1);
  assert.deepEqual(r.data.tanilar, [], 'hiçbir tanı kendiliğinden yazılmaz');
});

test('yedekle, geri yükle: eczacının sözlüğü kalır; tablosu olmayan eski yedekte hazır kayıtlar gelir', async () => {
  await eczaci.post(YOL, { kisaltma: 'yedekli', icd: 'I10', dogrulandi: true });
  const satirlar = () => db.prepare('SELECT kisaltma, icd, dogrulandi, kaynak FROM recete_tani_sozlugu ORDER BY id').all().map((r) => ({ ...r }));
  const once = satirlar();
  const yedek = yedekVerisi();
  assert.ok(yedek.tablolar.recete_tani_sozlugu.length >= 3);
  db.prepare('DELETE FROM recete_tani_sozlugu').run();
  geriYukle(yedek.tablolar, yedek.ayarlar);
  assert.deepEqual(satirlar(), once);
  const eski = structuredClone(yedek);
  delete eski.tablolar.recete_tani_sozlugu;
  geriYukle(eski.tablolar, eski.ayarlar);
  assert.deepEqual(satirlar().map((k) => k.kisaltma).sort(), ['ÜSYE', 'epistaksis'].sort());
});

test('yardım tabloları olmayan eski veritabanında tablolar açılışta hazır kayıtlarla kurulur', () => {
  const TABLOLAR = ['recete_tani_sozlugu', 'recete_dikkat_kurallari'];
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-yardim-sema-');
  const ac = () => {
    const c = spawnSync(process.execPath, ['--no-warnings', '-e', "require('./server/db').db.close();"], { cwd: join(__dirname, '..'), env: { ...process.env, ECZANEM_DB_PATH: dbYolu }, encoding: 'utf8' });
    assert.equal(c.status, 0, c.stderr);
  };
  const vtIle = (f) => {
    const vt = new DatabaseSync(dbYolu);
    try {
      return f(vt);
    } finally {
      vt.close();
    }
  };
  const say = () => vtIle((vt) => TABLOLAR.map((t) => vt.prepare(`SELECT COUNT(*) AS n FROM ${t}`).get().n));
  try {
    ac();
    const ilk = say();
    assert.ok(ilk.every((n) => n > 0));
    vtIle((vt) => vt.exec(TABLOLAR.map((t) => `DROP TABLE ${t};`).join('') + 'PRAGMA user_version = 41'));
    for (let i = 0; i < 2; i++) {
      ac();
      assert.deepEqual(say(), ilk);
    }
  } finally {
    temizle();
  }
});
