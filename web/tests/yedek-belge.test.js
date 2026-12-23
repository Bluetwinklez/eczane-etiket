// Reçete/rapor belgeleri ve fatura asılları yedekte: boyut sınırı yok, eksik dosya sayılır, veritabanı yedeği hiçbir
// durumda belge yüzünden düşmez. Tüm veriler sentetiktir; dosyalar geçici klasörde üretilip silinir.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes } = require('node:crypto');
require('node:v8').setFlagsFromString('--expose-gc');
const copTopla = require('node:vm').runInNewContext('gc');

const kok = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-yedek-belge-'));
const yedekler = path.join(kok, 'yedekler');
const bulut = path.join(kok, 'bulut');
const belgeKoku = path.join(kok, 'belgeler');
process.env.ECZANEM_DB_PATH = path.join(kok, 'test.db');
process.env.ECZANEM_YEDEK_DIZINI = yedekler;
process.env.ECZAM_BELGE_DIZINI = belgeKoku;
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(kok, 'ozgun');
delete process.env.ECZAM_YEDEK_SIFRESI;
const { baseDb: db, ayarYaz } = require('../server/db');
const Y = require('../server/yedek');
const A = require('../server/yedekAkisi');
const B = require('../server/bulutYedek');
const BD = require('../server/belgeDosyalari');
const FB = require('../server/faturaBelge');
const agirIs = require('../server/agirIs');
const { silinecekYedekler, isaretliAd } = require('../server/yedekYazici');
const { yedekSaglik } = require('../server/kurulum');

const MB = 1024 * 1024;
const SIFRE = 'sentetik-yerel-sifresi';
const asilAlan = A.sinirlar.bosAlan;
let satis;
let fatura;

const pdf = (boy) => {
  const v = randomBytes(boy);
  v.write('%PDF-');
  return v;
};
function belgeEkle(boy = 2000) {
  const veri = pdf(boy);
  const id = Number(db.prepare("INSERT INTO belgeler (sube_id, tur, satis_id, dosya_adi, mime, boyut, sha256) VALUES (1, 'recete', ?, 'a.pdf', 'application/pdf', ?, ?)")
    .run(satis, veri.length, BD.sha(veri)).lastInsertRowid);
  BD.yaz({ id, mime: 'application/pdf' }, veri);
  return id;
}
function ozgunEkle(boy = 2000) {
  const veri = pdf(boy);
  const { sha256, yol } = FB.dosyaYaz(1, veri, 'pdf');
  db.prepare("INSERT INTO fatura_ozgun_belgeleri (fatura_id, sube_id, ad, uzanti, mime, boyut, sha256) VALUES (?, 1, 'f.pdf', 'pdf', 'application/pdf', ?, ?)")
    .run(fatura, veri.length, sha256);
  return yol;
}
const belgeYolu = (id) => path.join(belgeKoku, `${id}.pdf`);
const oku = (dosya, sifre) => JSON.parse(B.yedegiAc(fs.readFileSync(path.join(yedekler, dosya)), sifre));
const bulutAyari = (ek) => ayarYaz('bulut_yedek', JSON.stringify({ aktif: true, klasor: bulut, sifre: '', sakla: 30, ...ek }));
const kalinti = () => [...fs.readdirSync(yedekler), ...fs.readdirSync(belgeKoku)].filter((x) => x.endsWith('.tmp') || x.startsWith('.yedek-'));
async function hazirla(yol, sifre, is = () => {}) {
  const dizin = fs.mkdtempSync(path.join(kok, 'hazirla-'));
  try {
    const sonuc = await A.hazirla({ yol, sifre, dizin, tam: true });
    const asama = A.asamaAc(dizin, sonuc.ozet);
    try {
      await is(asama.veri);
    } finally {
      asama.kapat();
    }
    return sonuc;
  } finally {
    fs.rmSync(dizin, { recursive: true, force: true });
  }
}
// Belge bölümü yazılırken disk dolar: açık .tmp dosyasına toplam sınırdan çok yazılamaz
function diskDolsun(t, sinir, klasor = 'yedekler') {
  const acik = new Map();
  const { openSync, writeSync } = fs;
  t.mock.method(fs, 'openSync', (yol, ...x) => {
    const fd = openSync(yol, ...x);
    if (String(yol).includes(klasor) && String(yol).endsWith('.tmp')) acik.set(fd, 0);
    else acik.delete(fd);
    return fd;
  });
  t.mock.method(fs, 'writeSync', (fd, ...x) => {
    if (acik.has(fd)) {
      const n = acik.get(fd) + x[0].length;
      acik.set(fd, n);
      if (n > sinir) throw Object.assign(new Error('ENOSPC: write'), { code: 'ENOSPC' });
    }
    return writeSync(fd, ...x);
  });
}

test.before(() => {
  satis = db.prepare('INSERT INTO satislar (sube_id, toplam_tutar) VALUES (1, 0)').run().lastInsertRowid;
  fatura = db.prepare("INSERT INTO faturalar (sube_id, fatura_no, tarih, kaynak) VALUES (1, 'DNM1', '2026-12-01', 'elle')").run().lastInsertRowid;
  ayarYaz('yedek_belgeler_dahil', '1');
});
test.beforeEach(() => {
  A.sinirlar.bosAlan = asilAlan;
  delete process.env.ECZAM_YEDEK_SIFRESI;
  ayarYaz('bulut_yedek', '');
  db.exec('DELETE FROM belgeler; DELETE FROM fatura_ozgun_belgeleri');
  for (const d of [yedekler, bulut, belgeKoku, process.env.ECZAM_FATURA_OZGUN_DIZINI]) fs.rmSync(d, { recursive: true, force: true });
  for (const d of [yedekler, belgeKoku]) fs.mkdirSync(d);
});
test.after(async () => {
  await agirIs.kapat();
  db.close();
  fs.rmSync(kok, { recursive: true, force: true });
});

// İki türün birlikte 400 MB'lık ölçümü: scripts/belge-yedek-olcum.js
test('150 MB üstü belge yedeğe tam girer, sınanır, belleğe toplanmadan hepsi yerine döner', { timeout: 180000 }, async () => {
  const idler = Array.from({ length: 16 }, () => belgeEkle(10 * MB));
  const ozgun = [ozgunEkle(MB)];
  const ozetler = new Map([...idler.map(belgeYolu), ...ozgun].map((y) => [y, BD.sha(fs.readFileSync(y))]));
  const s = await Y.gunlukYedekAl({ zorla: true });
  assert.equal(s.eksik, null);
  assert.deepEqual(kalinti(), []);
  const yol = path.join(yedekler, s.dosya);
  // Eski sürüm bu biçimi yarım yüklemesin: "daha yeni bir Eczam sürümü" der
  const bas = Buffer.alloc(18);
  const fd = fs.openSync(yol);
  fs.readSync(fd, bas);
  fs.closeSync(fd);
  assert.equal(bas.toString(), '{"yedek_surumu":3,');
  for (const y of ozetler.keys()) fs.rmSync(y);
  await hazirla(yol, '', async (veri) => {
    for (const [M, dosyalar] of [[BD, veri.belge_dosyalari], [FB, veri.fatura_ozgun_dosyalari]]) {
      copTopla();
      const once = process.memoryUsage().arrayBuffers;
      const yerlestir = await M.yuklemeyeHazirla(veri.tablolar, dosyalar, { parcali: true });
      copTopla();
      const tutulan = (process.memoryUsage().arrayBuffers - once) / MB;
      assert.ok(tutulan < 40, `doğrulanan belgeler bellekte tutuluyor: ${tutulan.toFixed(0)} MB`);
      await (await yerlestir()).tamamla();
    }
  });
  for (const [y, ozet] of ozetler) assert.equal(BD.sha(fs.readFileSync(y)), ozet, y);
  assert.deepEqual(fs.readdirSync(belgeKoku).sort(), idler.map((id) => `${id}.pdf`).sort());
});

test('silinmiş, bozuk ve açılamayan dosya hiçbir yedek yolunu düşürmez; sayısı bildirilir, sonra kalkar', async () => {
  const [silinen, bozuk, kisa, klasor, saglam] = Array.from({ length: 5 }, () => belgeEkle());
  const asil = fs.readFileSync(belgeYolu(bozuk));
  fs.rmSync(belgeYolu(silinen));
  fs.writeFileSync(belgeYolu(bozuk), pdf(asil.length));
  fs.writeFileSync(belgeYolu(kisa), 'x');
  fs.rmSync(belgeYolu(klasor));
  fs.mkdirSync(belgeYolu(klasor));
  fs.rmSync(ozgunEkle());
  ozgunEkle();
  const eksik = { belge: 4, fatura: 1, neden: 'dosya' };
  for (const [ad, al] of [['işçi', () => Y.gunlukYedekAl({ zorla: true })], ['aktarma öncesi', () => Y.aktarimOncesiYedekAl()], ['eşzamanlı', () => Y.otomatikYedekAl({ zorla: true })]]) {
    const s = await al();
    assert.deepEqual(s.eksik, eksik, ad);
    const veri = oku(s.dosya);
    assert.equal(veri.yedek_surumu, 3);
    assert.equal(veri.tablolar.belgeler.length, 5);
    assert.deepEqual(veri.belge_dosyalari.map((d) => d.id), [saglam]);
    assert.deepEqual(veri.belge_disarida.sort(), [silinen, bozuk, kisa, klasor].sort());
    assert.equal(veri.fatura_ozgun_dosyalari.dosyalar.length, 1);
    await hazirla(path.join(yedekler, s.dosya), '');
    // Eşzamanlı sınama yolu da aynı yedeği sağlam bulur
    assert.ok(Y.yedegiDogrula(s.dosya) > 0);
  }
  const indirilen = await Y.disaAktar(path.join(kok, 'indirilen.json'));
  assert.deepEqual(indirilen.eksik, eksik);
  const s = await yedekSaglik();
  assert.equal(s.eksik_dosya.belge, 4);
  assert.notEqual(s.durum, 'iyi');

  db.prepare('DELETE FROM belgeler WHERE id != ?').run(saglam);
  db.exec('DELETE FROM fatura_ozgun_belgeleri');
  const tam = await Y.gunlukYedekAl({ zorla: true });
  assert.equal(tam.eksik, null);
  assert.equal(oku(tam.dosya).yedek_surumu, 2, 'küçük ve tam yedeği eski sürüm de açabilmeli');
  assert.equal((await yedekSaglik()).eksik_dosya, null);
});

test('boş yer belgelere yetmiyorsa veritabanı yedeklenir, eksik sayısı ve nedeni yazılır', async () => {
  for (let i = 0; i < 3; i++) belgeEkle(MB);
  ozgunEkle();
  const once = A.sinirlar.payAlan + 2 * db.prepare('PRAGMA page_count').get().page_count * db.prepare('PRAGMA page_size').get().page_size;
  A.sinirlar.bosAlan = () => once + 2 * MB; // fatura aslı sığar, belgeler sığmaz
  const s = await Y.aktarimOncesiYedekAl();
  assert.deepEqual(s.eksik, { belge: 3, fatura: 0, neden: 'yer' });
  const veri = oku(s.dosya);
  assert.deepEqual([veri.belge_dosyalari.length, veri.belge_disarida.length, veri.fatura_ozgun_dosyalari.dosyalar.length], [0, 3, 1]);
  A.sinirlar.bosAlan = () => 1024;
  assert.deepEqual((await Y.aktarimOncesiYedekAl()).eksik, { belge: 3, fatura: 1, neden: 'yer' });
});

test('belgeler yalnız bulut klasörüne sığmıyorsa yerel yedek tamdır, bulut kopyası belgesiz alınır', async (t) => {
  belgeEkle(3 * MB);
  bulutAyari();
  A.sinirlar.bosAlan = (d) => (d === bulut ? 1024 : 1e12);
  const { statSync } = fs;
  t.mock.method(fs, 'statSync', (y, ...x) => (y === bulut ? { dev: -1 } : statSync(y, ...x))); // ayrı disk
  let s = await Y.aktarimOncesiYedekAl();
  t.mock.restoreAll();
  assert.equal(s.eksik, null);
  assert.equal(s.bulut.durum, 'tamam');
  assert.deepEqual(s.bulut.eksik, { belge: 1, fatura: 0, neden: 'yer' });
  assert.equal((await yedekSaglik()).bulut_eksik_dosya.belge, 1);
  await hazirla(path.join(bulut, s.bulut.dosya), '');
  // Tahmin tutmaz, kopya yazılırken disk dolarsa da aynısı olur
  A.sinirlar.bosAlan = asilAlan;
  diskDolsun(t, 2 * MB, 'bulut');
  s = await Y.aktarimOncesiYedekAl();
  t.mock.restoreAll();
  assert.equal(s.eksik, null);
  assert.deepEqual([s.bulut.durum, s.bulut.eksik.neden], ['tamam', 'yer']);
  assert.deepEqual(fs.readdirSync(bulut).filter((x) => x.endsWith('.tmp')), []);
});

for (const sifre of ['', SIFRE]) {
  test(`belgeler yazılırken disk dolarsa veritabanı yedeği yine alınır (${sifre ? 'şifreli' : 'düz'})`, async (t) => {
    for (let i = 0; i < 2; i++) belgeEkle(3 * MB);
    process.env.ECZAM_YEDEK_SIFRESI = sifre;
    diskDolsun(t, 2 * MB);
    // İlk geçici dosya silinemese de ikinci deneme düşmez
    const { rmSync } = fs;
    t.mock.method(fs, 'rmSync', (y, ...x) => {
      if (String(y).endsWith('.tmp')) throw Object.assign(new Error('EPERM'), { code: 'EPERM' });
      return rmSync(y, ...x);
    });
    const s = await Y.aktarimOncesiYedekAl();
    const e = Y.otomatikYedekAl({ zorla: true });
    t.mock.restoreAll();
    for (const x of [s, e]) {
      assert.deepEqual(x.eksik, { belge: 2, fatura: 0, neden: 'yer' });
      await hazirla(path.join(yedekler, x.dosya), sifre);
      await assert.rejects(hazirla(path.join(yedekler, x.dosya), 'yanlis-sifre').then(() => { if (!sifre) throw new Error('şifresiz'); }));
    }
  });
}

test('işçi süreyi aşarsa yedek belgesiz yeniden istenir; program kapanıyorsa istenmez', async (t) => {
  belgeEkle();
  const { calistir } = agirIs;
  const istekler = [];
  let kod = 'AGIR_IS_ZAMAN_ASIMI';
  t.mock.method(agirIs, 'calistir', (ad, veri, ...x) => {
    if (ad === 'gunlukYedek') istekler.push(veri.belgesiz);
    if (ad === 'gunlukYedek' && !veri.belgesiz) return Promise.reject(Object.assign(new Error('x'), { code: kod }));
    return calistir(ad, veri, ...x);
  });
  assert.deepEqual((await Y.gunlukYedekAl({ zorla: true })).eksik, { belge: 1, fatura: 0, neden: 'yazilamadi' });
  kod = 'AGIR_IS_KAPANDI';
  await assert.rejects(Y.gunlukYedekAl({ zorla: true }), { code: kod });
  assert.deepEqual(istekler, [undefined, 'yazilamadi', undefined]);
  assert.deepEqual(kalinti(), []);
});

test('belge klasöründe ikinci ad verilemezse belge kopyalanır, o da olmazsa kendi yerinden okunur', async (t) => {
  const id = belgeEkle();
  t.mock.method(fs, 'linkSync', () => { throw Object.assign(new Error('EPERM'), { code: 'EPERM' }); });
  for (const bos of [asilAlan, () => 0]) {
    A.sinirlar.bosAlan = bos;
    const s = await Y.gunlukYedekAl({ zorla: true });
    assert.equal(s.eksik, null);
    assert.equal(oku(s.dosya).belge_dosyalari[0].id, id);
  }
});

test('sabitlemeden sonra eklenip açılan belge yedeği geri yüklenemez yapmaz', async (t) => {
  belgeEkle();
  const { sabitle } = BD;
  t.mock.method(BD, 'sabitle', async () => {
    const sabit = await sabitle();
    db.prepare('INSERT INTO belge_erisimleri (belge_id, kullanici_id) VALUES (?, 1)').run(belgeEkle());
    return sabit;
  });
  const s = await Y.gunlukYedekAl({ zorla: true });
  t.mock.restoreAll();
  await hazirla(path.join(yedekler, s.dosya), '');
});

test('geri yükleme: eksik listesi kayıtlarla tutmalıdır; yarıda kalırsa mevcut belgeler aynen durur', () => {
  const idler = [belgeEkle(), belgeEkle()];
  const tablolar = { belgeler: db.prepare('SELECT * FROM belgeler ORDER BY id').all() };
  const dosyalar = [...BD.yedekParcalari(tablolar.belgeler)];
  const once = idler.map((id) => fs.readFileSync(belgeYolu(id)));
  const dene = (d, disarida) => BD.yuklemeyeHazirla(tablolar, d, { disarida });
  assert.throws(() => dene(dosyalar.slice(1)), /belge dosyası eksik/);
  assert.throws(() => dene(dosyalar.slice(1), [999]), /geçersiz/);
  assert.throws(() => dene(dosyalar.slice(1), 'x'), /geçersiz/);
  assert.throws(() => dene(dosyalar, [idler[0]]), /eksik/);
  assert.throws(() => dene([dosyalar[1], dosyalar[1]], []), /geçersiz/);
  // Yedekte olmayan belgenin diskteki dosyasına dokunulmaz
  dene(dosyalar.slice(1), [idler[0]])().tamamla();
  // İkinci belge yerine konurken hata: ilki de eski haline döner
  const ilkYol = belgeYolu(idler[0]);
  fs.rmSync(belgeYolu(idler[1]));
  fs.mkdirSync(belgeYolu(idler[1]));
  const { renameSync } = fs;
  fs.renameSync = (a, b) => {
    if (a === belgeYolu(idler[1])) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    return renameSync(a, b);
  };
  fs.writeFileSync(ilkYol, 'mevcut');
  try {
    assert.throws(dene(dosyalar), /EBUSY/);
  } finally {
    fs.renameSync = renameSync;
  }
  assert.equal(fs.readFileSync(ilkYol, 'utf8'), 'mevcut');
  assert.ok(!fs.existsSync(path.join(belgeKoku, 'geri-yukleme-suruyor.json')));
  fs.writeFileSync(ilkYol, once[0]);
});

test('art arda 16 eksik yedek son tam yedeği silmez; tam yedek alınınca olağan silme sürer (yerel ve bulut)', async (t) => {
  belgeEkle();
  bulutAyari({ sakla: 14 });
  const bas = Date.parse('2026-12-01T10:00:00Z');
  t.mock.timers.enable({ apis: ['Date'], now: bas });
  let gun = 0;
  const al = async () => {
    t.mock.timers.setTime(bas + gun++ * 24 * 3600 * 1000);
    const s = await Y.aktarimOncesiYedekAl();
    // Yerel liste değişiklik zamanına göre sıralanır; gerçek saat sahte günle aynı yapılır
    fs.utimesSync(path.join(yedekler, s.dosya), new Date(), new Date());
    return s;
  };
  const adlar = () => [yedekler, bulut].map((d) => fs.readdirSync(d).sort());
  const onceki = await al();
  const tam = await al();
  assert.doesNotMatch(tam.dosya + tam.bulut.dosya, /eksik|kayip/);
  A.sinirlar.bosAlan = () => 1024;
  for (let i = 0; i < 16; i++) {
    const s = await al();
    assert.match(s.dosya, /-eksik\.json$/);
    assert.match(s.bulut.dosya, /-eksik\.json\.gz$/);
  }
  for (const [liste, ad, eski] of [[adlar()[0], tam.dosya, onceki.dosya], [adlar()[1], tam.bulut.dosya, onceki.bulut.dosya]]) {
    assert.equal(liste.length, 15, 'en çok bir yedek fazladan saklanır');
    assert.ok(liste.includes(ad));
    assert.ok(!liste.includes(eski));
  }
  // Belgeler korunan dosyada gerçekten var; eksik adlı yedek de listelenir ve indirilebilir
  assert.equal(oku(tam.dosya).belge_dosyalari.length, 1);
  assert.equal(Y.otomatikYedekleriListele().length, 15);
  assert.ok(Y.yedekDosyaYolu(adlar()[0].at(-1)));

  A.sinirlar.bosAlan = asilAlan;
  const yeni = await al();
  for (const [liste, ad, eski] of [[adlar()[0], yeni.dosya, tam.dosya], [adlar()[1], yeni.bulut.dosya, tam.bulut.dosya]]) {
    assert.equal(liste.length, 14);
    assert.ok(liste.includes(ad));
    assert.ok(!liste.includes(eski));
  }
});

test('hangi eski yedek korunur: kayıp belge 90 günü geçince eski dosyayı tutmaz, hiçbir durumda birden çok fazlalık olmaz', () => {
  const GUN = 24 * 3600 * 1000;
  const simdi = Date.parse('2026-12-22T10:00:00Z');
  // Yeniden eskiye: t tam, e eksik (yer), k kayıp (dosya)
  const kur = (dizi) => [...dizi].map((x, i) => {
    const d = new Date(simdi - i * GUN).toISOString().replace(/[-:]/g, '').replace('T', '-');
    return isaretliAd(`eczanem-otomatik-${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}-${d.slice(9, 15)}.eczam`, { t: '', e: 'yer', k: 'dosya' }[x]);
  });
  const korunan = (dizi, sakla = 14) => {
    const adlar = kur(dizi);
    const silinen = new Set(silinecekYedekler(adlar, sakla, simdi));
    return adlar.map((ad, i) => (i >= sakla && !silinen.has(ad) ? i : -1)).filter((i) => i >= 0);
  };
  assert.deepEqual(korunan('t'.repeat(20)), []);
  assert.deepEqual(korunan('e'.repeat(14) + 'tt'), [14]);
  assert.deepEqual(korunan('e'.repeat(200) + 'tt'), [200], 'yer yokken süre sınırı yoktur');
  assert.deepEqual(korunan('e'.repeat(14) + 'ektt'), [16], 'kaybolan belge yalnız tam yedekte olabilir');
  assert.deepEqual(korunan('e'.repeat(14) + 'ekk'), [15], 'tam yedek hiç yoksa okunabilen belgeleri içeren en yeni yedek');
  assert.deepEqual(korunan('k'.repeat(14) + 'kktt'), [16]);
  assert.deepEqual(korunan('k'.repeat(89) + 't'), [89]);
  assert.deepEqual(korunan('k'.repeat(90) + 't'), []);
  assert.deepEqual(korunan('ek'.repeat(10) + 'tt'), [20]);
  assert.deepEqual(korunan('et', 1), [1]);
  assert.deepEqual(korunan('e'.repeat(20)), []);
});
