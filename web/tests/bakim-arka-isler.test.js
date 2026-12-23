// Geri yükleme sürerken arka plan işleri yazmaz: süren iş bitmeden bakım başlamaz, yenisi bekler ya da atlanır.
// Aksi hâlde güvenlik yedeğinden sonra yazılan fatura/reçete geri yüklemede kaybolurdu. Veriler sentetiktir.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: bekle } = require('node:timers/promises');

const kok = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-bakim-'));
process.env.ECZANEM_YEDEK_DIZINI = path.join(kok, 'yedekler');
process.env.ECZAM_FATURA_OZGUN_DIZINI = path.join(kok, 'ozgun');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db, ayarYaz, ayarOku } = require('../server/db');
const K = require('../server/yazmaKilidi');
const Y = require('../server/yedek');

let s;
let admin;
test.before(async () => {
  s = await sunucuBaslat();
  admin = await girisliIstemci(s.base, 'admin');
});
test.after(async () => {
  await s.kapat();
  fs.rmSync(kok, { recursive: true, force: true });
});
const duyuru = (ad) => db.prepare('INSERT INTO duyurular (baslik) VALUES (?)').run(ad);

test('bakım süren işin bitmesini bekler; yeni iş atlanır ya da bakımdan sonra çalışır', async () => {
  const sira = [];
  let bitir;
  const suren = K.arkaIs(() => new Promise((resolve) => { bitir = resolve; })).then(() => sira.push('iş bitti'));
  const bakim = K.bakimBasladi().then((b) => { sira.push('bakım'); return b; });
  await bekle(20);
  assert.equal(K.bakimda(), true, 'bekleme sırasında da yeni iş başlamaz');
  let calisti = false;
  assert.equal(await K.arkaIs(() => { calisti = true; return 1; }), undefined);
  assert.equal(calisti, false);
  const bekleyen = K.arkaIs(() => { sira.push('bekleyen'); return 2; }, { bekle: true });
  assert.deepEqual(sira, []);
  bitir();
  const bakimBitti = await bakim;
  await suren;
  await bekle(20);
  assert.deepEqual([...sira].sort(), ['bakım', 'iş bitti']);
  bakimBitti();
  assert.equal(await bekleyen, 2);
  assert.equal(await K.arkaIs(() => 3), 3);
});

test('iş süresinde bitmezse bakım başlamaz ve kilit kalmaz; hata veren iş sayacı bırakır', async () => {
  let bitir;
  const suren = K.arkaIs(() => new Promise((resolve) => { bitir = resolve; }));
  await assert.rejects(K.bakimBasladi({ enCokMs: 30 }), { code: 'BAKIM_MESGUL' });
  assert.equal(K.bakimda(), false);
  assert.equal((await admin.post('/api/duyurular', { baslik: 'Bakım yok' })).status < 500, true);
  bitir();
  await suren;
  await assert.rejects(K.arkaIs(async () => { throw new Error('iş hatası'); }), /iş hatası/);
  (await K.bakimBasladi({ enCokMs: 30 }))();
});

test('geri yükleme, süren arka plan işinin yazdığı kaydı güvenlik yedeğine alır', async () => {
  const eski = (await admin.get('/api/yedekleme/export')).data;
  const is = K.arkaIs(async () => {
    await bekle(300);
    duyuru('Arka planda gelen');
  });
  const r = await admin.post('/api/yedekleme/import', eski);
  await is;
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const guvenlik = Y.yerelYedekOku(Y.yedekDosyaYolu(r.data.guvenlik_yedegi));
  assert.ok(guvenlik.tablolar.duyurular.some((x) => x.baslik === 'Arka planda gelen'));
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM duyurular WHERE baslik = 'Arka planda gelen'").get().n, 0);
  assert.equal(K.bakimda(), false);
});

test('klasör, e-posta, Medula ve kuyruk işleri bakımda yazmaz, sonra kendiliğinden sürer', async () => {
  const klasor = path.join(kok, 'gelen');
  fs.mkdirSync(klasor);
  assert.equal((await admin.put('/api/faturalar/klasor', { yol: klasor })).status, 200);
  const dosya = path.join(klasor, 'gecerli.xml');
  fs.copyFileSync(path.join(__dirname, 'ornekler', 'e-fatura-ornek.xml'), dosya);
  fs.utimesSync(dosya, new Date(Date.now() - 60000), new Date(Date.now() - 60000));
  const medula = require('../server/kamu/medula');
  const T = require('../server/kamu/medulaTakip');
  ayarYaz('medula_is:1', '');
  const once = db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n;
  const bakimBitti = await K.bakimBasladi();
  let bitti = false;
  const tarama = require('../server/faturaKlasoru').tara(1).then((r) => { bitti = true; return r; });
  let medulaBasladi = false;
  const kilit = medula.kilitle(1, 'alma', async () => { medulaBasladi = true; });
  await require('../server/faturaEposta').zamaniGelenleriTara();
  await medula.zamanlayiciTuru(1);
  await bekle(100);
  assert.equal(bitti, false);
  assert.equal(medulaBasladi, false);
  assert.ok(fs.existsSync(dosya), 'dosya bakımda taşınmaz');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n, once);
  bakimBitti();
  assert.equal((await tarama).alinan, 1);
  await kilit;
  assert.equal(medulaBasladi, true);
  assert.equal(T.kilitli(1), null, 'Medula kilidi bırakılmış olmalı');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM faturalar').get().n, once + 1);
});

test('bakım tarama ortasında başlarsa kalan dosyalar yerinde kalır', async () => {
  const klasor = path.join(kok, 'gelen');
  const eskit = (ad, veri) => {
    fs.writeFileSync(path.join(klasor, ad), veri);
    fs.utimesSync(path.join(klasor, ad), new Date(Date.now() - 60000), new Date(Date.now() - 60000));
  };
  for (let i = 0; i < 5; i++) eskit(`bozuk-${i}.xml`, '<fatura-degil/>');
  const tarama = require('../server/faturaKlasoru').tara(1);
  const bakimBitti = await K.bakimBasladi();
  const r = await tarama;
  const kalan = fs.readdirSync(klasor).filter((x) => x.endsWith('.xml')).length;
  assert.equal(r.hatali + kalan, 5);
  assert.ok(kalan > 0, 'bakım isteği taramayı yarıda durdurmalı');
  assert.equal(r.bekleyen, kalan);
  bakimBitti();
  assert.equal((await require('../server/faturaKlasoru').tara(1)).hatali, kalan);
  assert.equal(ayarOku('son_yedek_hatasi') || '', '');
});
