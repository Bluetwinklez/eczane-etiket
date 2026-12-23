// Bu bilgisayardaki dosyadan geri yükleme (POST /api/yedekleme/import-sunucu): ret nedenleri, verinin değişmemesi,
// üç yedek biçimi, belgeler, yarıda kesilme. Tüm veriler sentetiktir.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { createHash } = require('node:crypto');

const kok = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-buyuk-')));
const secilebilir = path.join(kok, 'secilebilir');
const disarida = path.join(kok, 'disarida');
fs.mkdirSync(secilebilir);
fs.mkdirSync(disarida);
const geciciKok = path.join(kok, 'gecici');
fs.mkdirSync(geciciKok);
for (const ad of ['TEMP', 'TMP', 'TMPDIR']) process.env[ad] = geciciKok; // kalan geçici dosya yalnızca bu testindir
process.env.ECZAM_TARAMA_KOKLERI = secilebilir;
process.env.ECZANEM_YEDEK_DIZINI = path.join(kok, 'yedekler');
process.env.ECZAM_BELGE_DIZINI = path.join(kok, 'belgeler');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(kok, 'ozgun');
delete process.env.ECZAM_YEDEK_SIFRESI;
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, SEMA_SURUMU } = require('../server/db');
const { sifrele } = require('../server/bulutYedek');
const belgeDosyalari = require('../server/belgeDosyalari');
const Y = require('../server/yedek');
const A = require('../server/yedekAkisi');
const agirIs = require('../server/agirIs');
const { sonHatalar } = require('../server/hataGunlugu');
const { detayOzetle } = require('../server/islemKaydi');

const SIFRE = 'sentetik-deneme-sifresi';
let s;
let admin;
let yedek;
const kopya = (v) => JSON.parse(JSON.stringify(v));
const yaz = (ad, veri) => fs.writeFileSync(path.join(secilebilir, ad), Buffer.isBuffer(veri) || typeof veri === 'string' ? veri : JSON.stringify(veri));
const yukle = (dosya, { sifre, klasor = secilebilir, istemci = admin } = {}) => istemci.post('/api/yedekleme/import-sunucu', { klasor, dosya }, sifre ? { 'X-Yedek-Sifre': encodeURIComponent(sifre) } : {});
const guvenlikSayisi = () => (fs.existsSync(process.env.ECZANEM_YEDEK_DIZINI) ? fs.readdirSync(process.env.ECZANEM_YEDEK_DIZINI).length : 0);
// İşlem kaydı, oturum ve ayar satırları her istekte değişebilir; işletme verisi değişmemelidir.
const parmakIzi = () => {
  const h = createHash('sha256');
  for (const t of Y.TABLO_SIRASI) h.update(t + JSON.stringify(db.prepare(`SELECT * FROM ${t}`).all()));
  return h.digest('hex');
};
// Geçici klasör yanıttan hemen sonra silinir
async function geciciBosalir() {
  const kalan = () => fs.readdirSync(geciciKok).filter((x) => x.startsWith('eczam-yedek-'));
  for (let i = 0; i < 100 && kalan().length; i++) await new Promise((resolve) => setTimeout(resolve, 50));
  assert.deepEqual(kalan(), [], 'geçici dosya kaldı');
}
async function reddedilir(ad, kalip, { kod = 400, ...secenek } = {}) {
  const once = parmakIzi();
  const yedekler = guvenlikSayisi();
  const r = await yukle(ad, secenek);
  assert.equal(r.status, kod, JSON.stringify(r.data));
  assert.match(r.data.error, kalip);
  assert.equal(parmakIzi(), once, 'mevcut veri değişti');
  assert.equal(guvenlikSayisi(), yedekler, 'reddedilen dosya için güvenlik yedeği alındı');
  await geciciBosalir();
  return r.data.error;
}

test.before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
  const satis = Number(db.prepare("INSERT INTO satislar (sube_id, musteri_id, odeme_tipi, toplam_tutar) VALUES (1, 1, 'nakit', 10)").run().lastInsertRowid);
  const pdf = Buffer.from('%PDF-1.4\nyedekteki belge\n%%EOF\n');
  const id = Number(db.prepare("INSERT INTO belgeler (sube_id, tur, satis_id, dosya_adi, mime, boyut, sha256) VALUES (1, 'recete', ?, 'a.pdf', 'application/pdf', ?, ?)")
    .run(satis, pdf.length, belgeDosyalari.sha(pdf)).lastInsertRowid);
  belgeDosyalari.yaz({ id, mime: 'application/pdf' }, pdf);
  db.prepare("INSERT INTO duyurular (baslik, metin) VALUES ('Yedekteki duyuru', ?)").run('Tırnak " ters \\ satır\n Şşğİı 😀 {[}] ' + '\\'.repeat(7));
  await admin.put('/api/belgeler/yedek-ayari', { dahil: true });
  yedek = (await admin.get('/api/yedekleme/export')).data;
  assert.equal(yedek.belge_dosyalari.length, 1);
});
test.after(async () => {
  await s.kapat();
  fs.rmSync(kok, { recursive: true, force: true });
});

test('klasör dışı, ağ yolu, bağlantı ve yanlış uzantı reddedilir', async (t) => {
  fs.writeFileSync(path.join(disarida, 'a.json'), JSON.stringify(yedek));
  yaz('iyi.json', yedek);
  const secilemez = /seçilemez/;
  await reddedilir('a.json', secilemez, { klasor: disarida });
  await reddedilir('..\\disarida\\a.json', secilemez);
  await reddedilir('../disarida/a.json', secilemez);
  await reddedilir('a.json', secilemez, { klasor: secilebilir + path.sep + '..' + path.sep + 'disarida' });
  await reddedilir('a.json', secilemez, { klasor: '\\\\sunucu\\paylasim' });
  await reddedilir('a.json', secilemez, { klasor: '//sunucu/paylasim' });
  await reddedilir('a.json', secilemez, { klasor: '\\\\?\\' + disarida });
  await reddedilir('iyi.json:gizli.json', secilemez);
  await reddedilir('yok.json', secilemez);
  await reddedilir('.', secilemez);
  for (const govde of [{}, { klasor: secilebilir }, { klasor: [secilebilir], dosya: 'iyi.json' }, { klasor: secilebilir, dosya: { a: 1 } }]) {
    assert.equal((await admin.post('/api/yedekleme/import-sunucu', govde)).status, 400);
  }
  yaz('eski.bak', 'TAPE');
  await reddedilir('eski.bak', /Eczam yedeği değil/);
  fs.symlinkSync(disarida, path.join(secilebilir, 'baglanti'), 'junction');
  await reddedilir('a.json', secilemez, { klasor: path.join(secilebilir, 'baglanti') });
  try {
    fs.symlinkSync(path.join(disarida, 'a.json'), path.join(secilebilir, 'baglanti.json'), 'file');
  } catch (err) {
    if (err.code !== 'EPERM') throw err;
    t.diagnostic('dosya bağlantısı oluşturma izni yok; klasör bağlantısı sınandı');
    return;
  }
  await reddedilir('baglanti.json', secilemez);
});

test('yönetici olmayan ve girişsiz kullanıcı ile bulut sunucusu reddedilir', async () => {
  for (const rol of ['eczaci', 'kasiyer']) await reddedilir('iyi.json', /.+/, { kod: 403, istemci: await girisliIstemci(s.base, rol) });
  assert.equal((await fetch(s.base + '/api/yedekleme/import-sunucu', { method: 'POST' })).status, 401);
  process.env.ECZAM_BULUT = '1';
  try {
    await reddedilir('iyi.json', /bulutta/, { kod: 403 });
  } finally {
    delete process.env.ECZAM_BULUT;
  }
});

test('bozuk, yarım, yanlış türde ve yeni sürüm yedeği ayrı ayrı açıklanır', async () => {
  const metin = JSON.stringify(yedek);
  yaz('yarim.json', metin.slice(0, metin.length - 40));
  await reddedilir('yarim.json', /bozuk ya da yarım/);
  yaz('fazla.json', metin + '{}');
  await reddedilir('fazla.json', /bozuk ya da yarım/);
  yaz('virgul.json', metin.replace('"tablolar":{', '"tablolar":{,'));
  await reddedilir('virgul.json', /bozuk ya da yarım/);
  yaz('bos.json', '');
  await reddedilir('bos.json', /Eczam yedeği değil/);
  yaz('resim.json', Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
  await reddedilir('resim.json', /Eczam yedeği değil/);
  yaz('paket.json', { name: 'baska', version: '1' });
  await reddedilir('paket.json', /Eczam yedeği değil/);
  const gz = zlib.gzipSync(metin);
  yaz('yarim.json.gz', gz.subarray(0, gz.length - 100));
  await reddedilir('yarim.json.gz', /bozuk ya da yarım/);
  for (const [ad, ek] of [['yeni-sema.json', { sema_surumu: SEMA_SURUMU + 1 }], ['yeni-bicim.json', { yedek_surumu: Y.YEDEK_SURUMU + 1 }]]) {
    yaz(ad, { ...yedek, ...ek });
    await reddedilir(ad, /daha yeni bir Eczam sürümü/);
  }
  yaz('yeni.eczam', sifrele(JSON.stringify({ ...yedek, sema_surumu: SEMA_SURUMU + 1 }), SIFRE));
  await reddedilir('yeni.eczam', /daha yeni bir Eczam sürümü/, { sifre: SIFRE });
  assert.equal((await admin.post('/api/yedekleme/import', { ...yedek, sema_surumu: SEMA_SURUMU + 1 })).status, 400);
});

test('içeriği uymayan yedek güvenlik yedeği bile alınmadan reddedilir', async () => {
  const dene = async (ad, degistir, kalip) => {
    const k = kopya(yedek);
    degistir(k);
    yaz(ad, k);
    await reddedilir(ad, kalip);
  };
  await dene('eksik.json', (k) => { delete k.tablolar.ilaclar; }, /"ilaclar" tablosu eksik/);
  await dene('kolon.json', (k) => { k.tablolar.ilaclar[0]['ad) VALUES (1); --'] = 'x'; }, /bilinmeyen kolon/);
  await dene('yonetici.json', (k) => { k.tablolar.kullanicilar = k.tablolar.kullanicilar.filter((x) => x.rol !== 'admin'); }, /yönetici/);
  await dene('liste.json', (k) => { k.tablolar.ilaclar = 'x'; }, /liste değil/);
  await dene('satir.json', (k) => { k.tablolar.ilaclar[0] = null; }, /bozuk satır/);
  await dene('kirik.json', (k) => { k.tablolar.ilac_stok[0].ilac_id = 999999; }, /kırık kayıt/);
  await dene('belge.json', (k) => { k.belge_dosyalari[0].veri = Buffer.from('%PDF-baska').toString('base64'); }, /belge/i);
  await dene('deger.json', (k) => { k.tablolar.ilaclar[0].ad = null; }, /uyuşmuyor/);
});

test('şifreli yedek: şifresiz, yanlış şifre ve oynanmış dosya reddedilir; doğru şifreyle yüklenir', async () => {
  const sifreli = sifrele(JSON.stringify(yedek), SIFRE);
  yaz('sifreli.eczam', sifreli);
  await reddedilir('sifreli.eczam', /şifreyi girin/);
  await reddedilir('sifreli.eczam', /Şifre yanlış ya da dosya bozuk/, { sifre: 'baska-bir-sifre' });
  for (const yer of [30, 40, Math.floor(sifreli.length / 2), sifreli.length - 1]) {
    const oynanmis = Buffer.from(sifreli);
    oynanmis[yer] ^= 1;
    yaz('oynanmis.eczam', oynanmis);
    await reddedilir('oynanmis.eczam', /Şifre yanlış ya da dosya bozuk/, { sifre: SIFRE });
  }
  yaz('kisa.eczam', sifreli.subarray(0, 20));
  await reddedilir('kisa.eczam', /Şifre yanlış ya da dosya bozuk/, { sifre: SIFRE });
  const r = await yukle('sifreli.eczam', { sifre: SIFRE });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.doesNotMatch(JSON.stringify(db.prepare('SELECT * FROM islem_kayitlari').all()), new RegExp(SIFRE));
});

test('disk dolu: denetimden önce ve denetim bitince reddedilir', async (t) => {
  const asil = A.sinirlar.bosAlan;
  t.after(() => { A.sinirlar.bosAlan = asil; });
  A.sinirlar.bosAlan = () => 1024;
  await reddedilir('iyi.json', /yeterli boş yer yok/, { kod: 507 });
  A.sinirlar.bosAlan = (dizin) => (dizin === process.env.ECZANEM_YEDEK_DIZINI ? 1024 : 1e12);
  await reddedilir('iyi.json', /yeterli boş yer yok/, { kod: 507 });
});

test('son adımda disk dolarsa işlem ve belgeler geri alınır', async (t) => {
  const once = parmakIzi();
  const [belge] = fs.readdirSync(process.env.ECZAM_BELGE_DIZINI);
  const icerik = fs.readFileSync(path.join(process.env.ECZAM_BELGE_DIZINI, belge));
  const asil = belgeDosyalari.yuklemeyeHazirla;
  t.after(() => { belgeDosyalari.yuklemeyeHazirla = asil; db.exec('DROP TRIGGER IF EXISTS deneme_dolu'); });
  // Yalnız asıl veritabanındaki son adım düşer: tetikleyici denetim bittikten sonra kurulur
  belgeDosyalari.yuklemeyeHazirla = (...x) => {
    if (Y.sonYedekDogrulama()?.dosya !== sonDogrulama) db.exec("CREATE TRIGGER IF NOT EXISTS deneme_dolu BEFORE INSERT ON duyurular BEGIN SELECT RAISE(ABORT, 'database or disk is full'); END");
    return asil(...x);
  };
  const sonDogrulama = Y.sonYedekDogrulama()?.dosya;
  const r = await yukle('iyi.json');
  assert.equal(r.status, 507, JSON.stringify(r.data));
  assert.match(r.data.error, /boş yer yok.*Mevcut veri değiştirilmedi/);
  assert.ok(r.data.guvenlik_yedegi);
  assert.equal(parmakIzi(), once);
  assert.deepEqual(fs.readdirSync(process.env.ECZAM_BELGE_DIZINI), [belge]);
  assert.deepEqual(fs.readFileSync(path.join(process.env.ECZAM_BELGE_DIZINI, belge)), icerik);
});

test('tek kayıt sınırı aşılınca program çökmez, sınır söylenir', async (t) => {
  const asil = A.sinirlar.eleman;
  t.after(() => { A.sinirlar.eleman = asil; });
  A.sinirlar.eleman = 1024 * 1024;
  const k = kopya(yedek);
  k.tablolar.duyurular[0].metin = 'x'.repeat(1200000);
  yaz('iri.json', k);
  await reddedilir('iri.json', /1 MB sınırını aşıyor/);
});

test('güvenlik yedeği alınamaz ya da doğrulanamazsa geri yükleme başlamaz', async (t) => {
  const once = parmakIzi();
  const calistir = agirIs.calistir;
  t.after(() => { agirIs.calistir = calistir; });
  agirIs.calistir = (ad, ...x) => (ad === 'yedekTesti' ? Promise.resolve({ dosya: x[0].dosya, basarili: false, hata: 'Deneme hatası.' }) : calistir(ad, ...x));
  db.prepare("DELETE FROM ayarlar WHERE anahtar = 'son_yedek_dogrulama'").run();
  db.prepare("INSERT INTO ayarlar (anahtar, deger) VALUES ('son_yedek_dogrulama', ?)").run(JSON.stringify({ dosya: 'x', zaman: new Date().toISOString(), basarili: true }));
  const r = await yukle('iyi.json');
  assert.equal(r.status, 500);
  assert.match(r.data.error, /güvenlik yedeği doğrulanamadı.*Mevcut veri değiştirilmedi/);
  agirIs.calistir = calistir;
  const klasor = process.env.ECZANEM_YEDEK_DIZINI;
  process.env.ECZANEM_YEDEK_DIZINI = path.join(secilebilir, 'iyi.json');
  try {
    const y = await yukle('iyi.json');
    assert.equal(y.status, 500, JSON.stringify(y.data));
    assert.match(y.data.error, /Mevcut veri değiştirilmedi/);
  } finally {
    process.env.ECZANEM_YEDEK_DIZINI = klasor;
  }
  assert.equal(parmakIzi(), once);
  // Bakım kapısı hatadan sonra açılır: kayıt yine yapılabilir
  assert.notEqual((await admin.post('/api/gorevler', { baslik: 'x' })).status, 503);
});

for (const [ad, uret] of [
  ['tam.json', (v) => JSON.stringify(v)],
  ['bosluklu.json', (v) => JSON.stringify(v, null, 2)],
  ['tam.json.gz', (v) => zlib.gzipSync(JSON.stringify(v))]
]) {
  test(`${ad}: güvenlik yedeği sınanır, veri ve belge aynen geri gelir`, async () => {
    yaz(ad, uret(yedek));
    db.prepare("INSERT INTO duyurular (baslik) VALUES ('Yedekten sonraki duyuru')").run();
    const [belge] = yedek.tablolar.belgeler;
    // Belge yedekten sonra başka bir belgeyle değişmiş: geri yükleme eskisini yerine koyar
    const yeni = Buffer.from('%PDF-1.4 sonradan eklenen');
    fs.writeFileSync(path.join(process.env.ECZAM_BELGE_DIZINI, belge.id + '.pdf'), yeni);
    db.prepare('UPDATE belgeler SET boyut = ?, sha256 = ? WHERE id = ?').run(yeni.length, belgeDosyalari.sha(yeni), belge.id);
    const r = await yukle(ad);
    assert.equal(r.status, 200, JSON.stringify([r.data, sonHatalar(1)]));
    await geciciBosalir();
    assert.ok(r.data.satir_sayisi > 0);
    assert.equal(r.data.olusturma_tarihi, yedek.olusturma_tarihi);
    assert.deepEqual(r.data.eksik_tablolar, []);
    const sinama = Y.sonYedekDogrulama();
    assert.equal(sinama.dosya, r.data.guvenlik_yedegi);
    assert.equal(sinama.basarili, true);
    const guvenlik = JSON.parse(fs.readFileSync(path.join(process.env.ECZANEM_YEDEK_DIZINI, r.data.guvenlik_yedegi)));
    assert.ok(guvenlik.tablolar.duyurular.some((d) => d.baslik === 'Yedekten sonraki duyuru'));
    assert.deepEqual(db.prepare('SELECT * FROM duyurular ORDER BY id').all().map((x) => ({ ...x })), yedek.tablolar.duyurular);
    assert.deepEqual(db.prepare('SELECT * FROM ilaclar ORDER BY id').all().map((x) => ({ ...x })), yedek.tablolar.ilaclar);
    assert.equal(belgeDosyalari.oku(belge).toString('base64'), yedek.belge_dosyalari[0].veri);
    assert.deepEqual(fs.readdirSync(process.env.ECZAM_BELGE_DIZINI), [belge.id + '.pdf']);
    assert.equal((await admin.get('/api/ilaclar')).status, 200, 'yöneticinin oturumu açık kalmalı');
  });
}

test('eski sürümün yedeği (eksik tablo, sema_surumu yok) yüklenen dosyadaki gibi kabul edilir', async () => {
  const eski = kopya(yedek);
  delete eski.sema_surumu;
  delete eski.tablolar.e_arsiv_faturalari;
  eski.tablolar.recete_kurallari = [];
  eski.tablolar.bilinmeyen_tablo = [];
  yaz('eski.json', eski);
  const r = await yukle('eski.json');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.eksik_tablolar.includes('e_arsiv_faturalari'));
  assert.deepEqual(r.data.yok_sayilan_tablolar, ['bilinmeyen_tablo']);
});

test('parça sınırı nereye denk gelirse gelsin aynı içerik okunur', () => {
  const kaynak = Buffer.from(JSON.stringify({
    yedek_surumu: 2,
    tablolar: { a: [{ x: 'ş"\\\\"' }, { y: [1, { z: ']}' }] }], b: [] },
    ayarlar: { k: '{"i":1}' },
    belge_dosyalari: [{ id: 1, veri: 'QUJD' }],
    fatura_ozgun_dosyalari: { dosyalar: [{ sube_id: 1 }], disarida: [3] }
  }));
  const oku = (boy) => {
    const cikti = [];
    const a = new A.YedekAyirici({ liste: (y) => cikti.push(['liste', y]), eleman: (y, d) => cikti.push([y, d]), deger: (y, d) => cikti.push([y, d]) });
    for (let i = 0; i < kaynak.length; i += boy) a.yaz(kaynak.subarray(i, i + boy));
    a.bitir();
    return cikti;
  };
  const butun = oku(kaynak.length);
  assert.equal(butun.length, 11);
  for (let boy = 1; boy < 40; boy++) assert.deepEqual(oku(boy), butun);
});

test('belgeler değişirken kesilen geri yükleme açılışta eski dosyalara döner', () => {
  const dizin = process.env.ECZAM_BELGE_DIZINI;
  const b = db.prepare('SELECT * FROM belgeler').get();
  const eski = fs.readFileSync(path.join(dizin, b.id + '.pdf'));
  const pdf = Buffer.from('%PDF-1.4\nbaşka eczanenin belgesi\n%%EOF');
  const kayit = (id) => ({ ...b, id, boyut: pdf.length, sha256: belgeDosyalari.sha(pdf) });
  const yerlestir = belgeDosyalari.yuklemeyeHazirla({ belgeler: [kayit(b.id), kayit(b.id + 50)] },
    [b.id, b.id + 50].map((id) => ({ id, veri: pdf.toString('base64') })));
  yerlestir(); // tamamla/geriAl çağrılmadan süreç ölür; veritabanı işlemi de kaydedilmemiştir
  assert.ok(fs.readdirSync(dizin).length > 2);
  assert.equal(belgeDosyalari.yarimKalaniOnar(), 1);
  assert.deepEqual(fs.readdirSync(dizin), [b.id + '.pdf']);
  assert.deepEqual(fs.readFileSync(path.join(dizin, b.id + '.pdf')), eski);
  assert.equal(belgeDosyalari.yarimKalaniOnar(), 0);
});

test('şifre bilgisi yalnızca var/yok olarak verilir; istek gövdesi kayda girmez', async () => {
  assert.equal((await admin.get('/api/yedekleme/otomatik/ayar')).data.sifreli, false);
  process.env.ECZAM_YEDEK_SIFRESI = SIFRE;
  try {
    const { data } = await admin.get('/api/yedekleme/otomatik/ayar');
    assert.equal(data.sifreli, true);
    assert.ok(!JSON.stringify(data).includes(SIFRE));
  } finally {
    delete process.env.ECZAM_YEDEK_SIFRESI;
  }
  assert.ok(!detayOzetle('/api/yedekleme/import-sunucu', { klasor: 'C:\\Gizli', dosya: 'a.json' }).includes('Gizli'));
});
