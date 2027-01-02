// İki tarayıcı sekmesi (aynı oturum) birlikte çalışırken bulunan hataların kalıcı testleri.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');

const kaynak = (ad) => readFileSync(require.resolve('../public/js/' + ad), 'utf8');

test('eski formdan gelen ürün kaydı başka sekmenin fiyat değişikliğini sessizce geri yazmaz', async (t) => {
  const sunucu = await sunucuBaslat();
  t.after(() => sunucu.kapat());
  const eczaci = await girisliIstemci(sunucu.base, 'eczaci');
  const urun = (await eczaci.post('/api/ilaclar', { ad: 'Deneme Urun Sekme', satis_fiyati: 40, alis_fiyati: 20, kategori: 'Eski' })).data;
  const form = { ad: urun.ad, barkod: null, kategori: 'Eski', alis_fiyati: 20, satis_fiyati: 40, kritik_stok: 10, skt: null, urun_tipi: 'ilac' };
  const onceki = { ad: urun.ad, barkod: urun.barkod, kategori: urun.kategori, alis_fiyati: urun.alis_fiyati, satis_fiyati: urun.satis_fiyati,
    kritik_stok: urun.kritik_stok, skt: urun.skt, urun_tipi: urun.urun_tipi, etken_madde: urun.etken_madde, kutu_gun: urun.kutu_gun, recete_turu: urun.recete_turu };

  // Sekme A fiyatı değiştirir
  const a = await eczaci.put('/api/ilaclar/' + urun.id, { ...form, satis_fiyati: 55, onceki });
  assert.equal(a.status, 200);
  // Sekme B aynı ürünün eski formunda yalnızca kategoriyi değiştirmişti
  const b = await eczaci.put('/api/ilaclar/' + urun.id, { ...form, kategori: 'Yeni', onceki });
  assert.equal(b.status, 409);
  assert.equal(b.data.kod, 'KAYIT_DEGISTI');
  assert.deepEqual(b.data.degisen.map((d) => [d.alan, d.onceki, d.guncel]), [['satis_fiyati', 40, 55]]);
  assert.equal(b.data.guncel.satis_fiyati, 55);
  assert.deepEqual({ ...db.prepare('SELECT satis_fiyati, kategori FROM ilaclar WHERE id = ?').get(urun.id) }, { satis_fiyati: 55, kategori: 'Eski' });

  // Güncel değerlerle yeniden kaydedince geçer; "onceki" göndermeyen eski istemci eskisi gibi çalışır
  const yeniden = await eczaci.put('/api/ilaclar/' + urun.id, { ...form, satis_fiyati: 55, kategori: 'Yeni', onceki: { ...onceki, satis_fiyati: 55 } });
  assert.equal(yeniden.status, 200);
  assert.equal((await eczaci.put('/api/ilaclar/' + urun.id, { satis_fiyati: 60 })).status, 200);
  assert.deepEqual({ ...db.prepare('SELECT satis_fiyati, kategori FROM ilaclar WHERE id = ?').get(urun.id) }, { satis_fiyati: 60, kategori: 'Yeni' });
});

// Dosya veritabanı + kilidi tutan ayrı iş parçacığı (veri taşıma işçisinin yerine)
async function dosyaSunucusu(t) {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { createServer } = require('node:http');
  const { once } = require('node:events');
  const { DatabaseSync } = require('node:sqlite');
  const app = require('../server/app');
  const { dbContext } = require('../server/db');
  const bellek = await sunucuBaslat();
  for (const rol of ['admin', 'eczaci']) await girisliIstemci(bellek.base, rol);
  await bellek.kapat();
  const dizin = fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-s03-'));
  const dosya = path.join(dizin, 'eczane.db');
  db.prepare('VACUUM INTO ?').run(dosya);
  const baglanti = new DatabaseSync(dosya);
  baglanti.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL;');
  const server = createServer((req, res) => dbContext.run(baglanti, () => app(req, res)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
    baglanti.close();
    fs.rmSync(dizin, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  const base = 'http://127.0.0.1:' + server.address().port;
  const eczaci = await girisliIstemci(base, 'eczaci');
  const urun = (await eczaci.post('/api/ilaclar', { ad: 'Deneme Urun Kilit', satis_fiyati: 10, alis_fiyati: 5 })).data;
  assert.equal((await eczaci.post('/api/mal-kabul', { kalemler: [{ ilac_id: urun.id, adet: 100, alis_fiyati: 5, parti_no: 'S03', skt: '2099-01-01' }] })).status, 201);
  return { baglanti, eczaci, urun, dosyaYolu: baglanti.prepare('PRAGMA database_list').get().file };
}

// İş parçacığı yazma kilidini alır, stoğu değiştirir ve "ms" boyunca bırakmaz (tek tablo aktarımı gibi)
function kilitTut(dosya, ilacId, stok, ms) {
  const { Worker } = require('node:worker_threads');
  const isci = new Worker(`
    const { parentPort, workerData: w } = require('node:worker_threads');
    const { DatabaseSync } = require('node:sqlite');
    const vt = new DatabaseSync(w.dosya);
    vt.exec('PRAGMA busy_timeout = 5000; BEGIN IMMEDIATE');
    vt.prepare('UPDATE ilac_stok SET stok = ? WHERE ilac_id = ? AND sube_id = 1').run(w.stok, w.ilacId);
    parentPort.postMessage('kilitli');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, w.ms);
    vt.exec('COMMIT');
    vt.close();
  `, { eval: true, workerData: { dosya, ilacId, stok, ms } });
  const kilitli = new Promise((resolve, reject) => {
    isci.once('message', resolve);
    isci.once('error', reject);
  });
  const bitti = new Promise((resolve) => isci.once('exit', resolve));
  return { kilitli, bitti };
}

const stokOku = (baglanti, id) => baglanti.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = 1').get(id).stok;

test('arka plan yazıcısı kilidi tutarken satış bekler ama olay döngüsü durmaz', async (t) => {
  const { baglanti, eczaci, urun, dosyaYolu } = await dosyaSunucusu(t);
  const yaziciBitti = require('../server/yazmaKilidi').arkaYaziciBasladi(dosyaYolu);
  t.after(yaziciBitti);
  const kilit = kilitTut(dosyaYolu, urun.id, 50, 2500);
  await kilit.kilitli;
  const bas = performance.now();
  const satis = eczaci.post('/api/satislar', { kalemler: [{ ilac_id: urun.id, adet: 1 }] });
  // Diğer sekmenin okuması satışın kilit beklemesine takılmaz. İstemci de bu süreçte: olay döngüsü
  // kilitte durursa zamanlayıcı ve okuma ancak kilit bırakılınca (2,5 sn) tamamlanır.
  await new Promise((resolve) => setTimeout(resolve, 100));
  assert.equal((await eczaci.get('/api/auth/me')).status, 200);
  const okumaMs = performance.now() - bas;
  t.diagnostic(`kilit beklerken okuma ${okumaMs.toFixed(0)} ms içinde döndü`);
  assert.ok(okumaMs < 1500, `okuma ${okumaMs.toFixed(0)} ms bekledi (olay döngüsü kilitte durmuş)`);
  const r = await satis;
  await kilit.bitti;
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.ok(performance.now() - bas >= 2000, 'satış kilit bırakılmadan yazmamalı');
  assert.equal(stokOku(baglanti, urun.id), 49);
});

test('satış, okuduğu stok ile yazdığı an arasında başka bağlantının yazdığı stoğu ezmez', async (t) => {
  const { baglanti, eczaci, urun, dosyaYolu } = await dosyaSunucusu(t);
  assert.equal(stokOku(baglanti, urun.id), 100);
  // Arka plan yazıcısı kayıtlı değil: satış eski görüntüden stoğu okur, sonra kilidi SQLite içinde bekler
  const kilit = kilitTut(dosyaYolu, urun.id, 50, 800);
  await kilit.kilitli;
  const r = await eczaci.post('/api/satislar', { kalemler: [{ ilac_id: urun.id, adet: 1 }] });
  await kilit.bitti;
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(stokOku(baglanti, urun.id), 49);
  // Stok bu arada sıfırlandıysa satış yazılmaz, eksiye düşmez
  const kilit2 = kilitTut(dosyaYolu, urun.id, 0, 800);
  await kilit2.kilitli;
  const r2 = await eczaci.post('/api/satislar', { kalemler: [{ ilac_id: urun.id, adet: 1 }] });
  await kilit2.bitti;
  assert.equal(r2.status, 409, JSON.stringify(r2.data));
  assert.match(r2.data.error, /Yetersiz stok/);
  assert.equal(stokOku(baglanti, urun.id), 0);
});

function apiOrtami({ hash = '#ilaclar', oturumKapandi } = {}) {
  const depo = new Map();
  const location = { pathname: '/index.html', hash, href: '' };
  const window = { location, dispatchEvent() {} };
  const ortam = {
    window, location, CustomEvent: class {},
    sessionStorage: { getItem: (k) => depo.get(k) ?? null, setItem: (k, v) => depo.set(k, String(v)) },
    fetch: async () => ({ status: 401, headers: { get: () => 'application/json' }, json: async () => ({ error: 'Oturum açmanız gerekiyor' }) })
  };
  const Api = runInNewContext(kaynak('api.js') + '\nApi', ortam);
  if (oturumKapandi) Api.oturumKapandi = oturumKapandi;
  return { Api, location, depo };
}

test('oturum kapanınca (401) giriş sayfası nedenini gösterir ve dönülecek sayfa saklanır', async () => {
  const { Api, location, depo } = apiOrtami();
  await assert.rejects(Api.get('/api/ilaclar'), /Oturum açmanız gerekiyor/);
  assert.equal(location.href, 'login.html?oturum=kapandi');
  assert.equal(depo.get('eczam:donus'), '#ilaclar');
  // Kabuk kendi işleyicisini atadıysa (yarım iş sorusu) doğrudan yönlenmez
  let soruldu = 0;
  const ikinci = apiOrtami({ oturumKapandi: () => { soruldu += 1; } });
  await assert.rejects(ikinci.Api.post('/api/ilaclar', {}));
  assert.equal(soruldu, 1);
  assert.equal(ikinci.location.href, '');
});

const appKaynak = kaynak('app.js');
const appParcasi = (bas, son) => appKaynak.slice(appKaynak.indexOf(bas), appKaynak.indexOf(son));

function kabukOrtami(ek = {}) {
  const dinleyiciler = new Map();
  const document = {
    visibilityState: 'visible',
    addEventListener: (tur, f) => dinleyiciler.set(tur, [...(dinleyiciler.get(tur) || []), f]),
    removeEventListener: (tur, f) => dinleyiciler.set(tur, (dinleyiciler.get(tur) || []).filter((x) => x !== f)),
    dispatchEvent() {}
  };
  const zamanlayicilar = [];
  const ortam = {
    document, UI: {}, SayiAlani: { hatali: () => false }, TITLES: {}, WebDil: { t: (m) => m },
    setTimeout: (f, ms) => zamanlayicilar.push({ f, ms }) && zamanlayicilar.length,
    clearTimeout: (n) => { if (zamanlayicilar[n - 1]) zamanlayicilar[n - 1].f = null; },
    ...ek
  };
  const tetikle = (tur) => (dinleyiciler.get(tur) || []).forEach((f) => f());
  return { ortam, document, zamanlayicilar, tetikle, dinleyiciler };
}

test('arka plandaki sekmede yoklama seyrelir, sekme öne gelince beklemeden sorulur', async () => {
  const { ortam, document, zamanlayicilar, tetikle, dinleyiciler } = kabukOrtami();
  const SayfaIsleri = runInNewContext(appParcasi('const SAKLI_SAYFALAR', 'async function rotayiRenderEt') + '\nSayfaIsleri', ortam);
  let bitti = false;
  SayfaIsleri.yoklamaBekle(1000).then(() => { bitti = true; });
  assert.equal(zamanlayicilar.at(-1).ms, 1000);
  document.visibilityState = 'hidden';
  zamanlayicilar.at(-1).f();
  await Promise.resolve();
  assert.equal(bitti, true);
  bitti = false;
  SayfaIsleri.yoklamaBekle(1000).then(() => { bitti = true; });
  assert.equal(zamanlayicilar.at(-1).ms, 5000, 'arkadaki sekme 5 sn arayla sorar');
  document.visibilityState = 'visible';
  tetikle('visibilitychange');
  await Promise.resolve();
  assert.equal(bitti, true, 'öne gelince beklemeden çözülür');
  assert.equal(zamanlayicilar.at(-1).f, null, 'uzun zamanlayıcı iptal edilir');
  assert.equal((dinleyiciler.get('visibilitychange') || []).length, 0, 'dinleyici bırakılır');
});

test('ekran kilidi: arkadaki sekmenin boşta sayacı diğer sekmede çalışılırken oturumu kilitlemez', () => {
  let simdi = 1_000_000;
  const depo = new Map();
  const zamanlayicilar = [];
  const pencereDinleyicileri = new Map();
  const istekler = [];
  let katman = null;
  const eleman = () => ({
    setAttribute() {}, addEventListener() {}, focus() {}, remove() { if (katman === this) katman = null; },
    querySelector() { return eleman(); }, sifre: { focus() {} }
  });
  const document = {
    documentElement: { setAttribute() {}, removeAttribute() {} },
    getElementById: (id) => (id === 'ekran-kilidi' ? katman : null),
    querySelectorAll: () => [],
    addEventListener() {},
    createElement: () => eleman(),
    body: { appendChild: (el) => { if (el.id === 'ekran-kilidi') katman = el; } }
  };
  const ortam = {
    document,
    window: { addEventListener: (tur, f) => pencereDinleyicileri.set(tur, [...(pencereDinleyicileri.get(tur) || []), f]), dispatchEvent() {} },
    localStorage: { getItem: (k) => depo.get(k) ?? null, setItem: (k, v) => depo.set(k, String(v)) },
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    Date: { now: () => simdi },
    setTimeout: (f, ms) => zamanlayicilar.push({ f, zaman: simdi + ms }),
    clearTimeout: (n) => { if (zamanlayicilar[n - 1]) zamanlayicilar[n - 1].f = null; },
    Api: { post: (url) => { istekler.push(url); return Promise.resolve(); } },
    Ikon: { logo: () => '' }, UI: { esc: String, kilitli: (f) => f }, AnaSayfaView: { basHarfler: () => 'DU' }
  };
  const S = runInNewContext(kaynak('sistemAraclari.js') + '\nSistemAraclari', ortam);
  const ilerle = (ms) => {
    simdi += ms;
    for (let i = 0; i < zamanlayicilar.length; i++) {
      const z = zamanlayicilar[i];
      if (z.f && z.zaman <= simdi) {
        const f = z.f;
        z.f = null;
        f();
      }
    }
  };
  const depolamaOlayi = (key, newValue) => {
    depo.set(key, newValue);
    (pencereDinleyicileri.get('storage') || []).forEach((f) => f({ key, newValue }));
  };
  // Süre seçilmediyse ekran hiç kilitlenmez; eski sürümün kendiliğinden yazdığı 15 dakika da sayılmaz
  depo.set('eczanem-kilit-dk', '15');
  S.baslat({ ad_soyad: 'Deneme Kullanici', kilitli: false });
  ilerle(7 * 60 * 60000);
  assert.equal(katman, null);
  assert.deepEqual(istekler, [], 'süre seçilmeden kilitlenmemeli');
  // Kullanıcı 15 dakikayı seçtiyse
  depo.set('eczanem-bosta-kilit-dk', '15');
  S.baslat({ ad_soyad: 'Deneme Kullanici', kilitli: false });
  ilerle(10 * 60000);
  // Diğer sekmede çalışılıyor: etkinlik paylaşılır
  depolamaOlayi('eczam:son-etkinlik', String(simdi));
  ilerle(10 * 60000);
  assert.equal(katman, null);
  assert.deepEqual(istekler, [], 'arkadaki sekme sunucu oturumunu kilitlememeli');
  // Olay kaçsa da süre dolunca ortak son etkinliğe bakılır
  depo.set('eczam:son-etkinlik', String(simdi - 60000));
  ilerle(10 * 60000);
  assert.deepEqual(istekler, []);
  // Hiçbir sekmede etkinlik yoksa kilitlenir ve diğer sekmelere duyurulur
  ilerle(20 * 60000);
  assert.ok(katman, 'süre dolunca kilitlenir');
  assert.deepEqual(istekler, ['/api/auth/kilitle']);
  assert.match(depo.get('eczam:kilit-durumu'), /^kilitli:/);
  // Başka sekmede kilit açılınca bu sekme de açılır
  depolamaOlayi('eczam:kilit-durumu', 'acik:' + simdi);
  assert.equal(katman, null);
});

test('oturum kapanınca yarım iş yoksa giriş sayfasına gidilir, varsa bir kez yerinde giriş istenir', async () => {
  let gidildi = 0;
  let istenen = 0;
  let yenilendi = 0;
  let silindi = 0;
  let yanit;
  const bildirimler = [];
  const { ortam } = kabukOrtami({
    Api: { girisSayfasinaGit: () => { gidildi += 1; } },
    UI: { toast: (m) => bildirimler.push(m) },
    WebDil: { t: (m) => m },
    SistemAraclari: { yenidenGiris: () => { istenen += 1; return new Promise((coz) => { yanit = coz; }); } }
  });
  ortam.window = { location: { reload: () => { yenilendi += 1; } }, addEventListener() {} };
  ortam.document.body = { replaceChildren: () => { silindi += 1; } };
  const k = runInNewContext(appParcasi('const SAKLI_SAYFALAR', 'async function rotayiRenderEt') +
    appParcasi('let oturumUyarisiAcik', 'async function init()') + '\n({ oturumKapandi, ayarla: (s) => { aktifSayfa = s; } })', ortam);
  await k.oturumKapandi();
  assert.equal(gidildi, 1);
  assert.equal(istenen, 0);
  const alan = { isConnected: true, type: 'text', value: 'Deneme Urun yarım' };
  const kapat = async (sonuc) => {
    k.ayarla({ key: 'ilaclar', alanlar: new Map([[alan, '']]), pencereler: [] });
    const ilk = k.oturumKapandi();
    k.oturumKapandi();
    yanit(sonuc);
    await ilk;
  };
  await kapat('devam');
  assert.equal(istenen, 1, 'aynı anda gelen 401 yanıtları tek giriş açar');
  assert.deepEqual([gidildi, yenilendi, silindi], [1, 0, 0], 'aynı kullanıcı girince sayfa yerinde kalır');
  assert.match(bildirimler[0], /yazdıklarınız duruyor/);
  await kapat('baska');
  assert.deepEqual([gidildi, yenilendi, silindi], [1, 1, 1], 'başka kullanıcıda taslak silinir, sayfa yenilenir');
  await kapat('git');
  assert.deepEqual([gidildi, yenilendi, silindi], [2, 1, 2]);
});
