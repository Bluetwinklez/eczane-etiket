// Bellek bütçeleri: veri taşıma analiz tokenları, oturum deposu, stok analizi önbelleği ve
// isteğe bağlı 15 dk iş yükü (ECZAM_HIZ_BELLEK_DK=15). Uzun koşu dosya fikstüründe ayrı süreçte yapılır.
function bellekSunucusu() {
  const { once } = require('node:events');
  (async () => {
    const app = require('../server/app');
    const { baseDb, walBayti } = require('../server/db');
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const base = `http://127.0.0.1:${server.address().port}`;
    const g = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kullanici_adi: 'admin', sifre: 'admin123' }) });
    const cerez = (g.headers.get('set-cookie') || '').split(';')[0];
    if ((await g.json()).user?.sifre_degistirilmeli) {
      await fetch(`${base}/api/auth/sifre-degistir`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cerez }, body: JSON.stringify({ mevcut_sifre: 'admin123', yeni_sifre: require('node:crypto').randomUUID() }) });
    }
    process.on('message', (m) => {
      if (m.tip === 'olc') process.send({ tip: 'olcum', ...process.memoryUsage(), wal: walBayti() });
      else if (m.tip === 'sinir') { app.locals.apiSinirlayici?.sifirla?.(); process.send({ tip: 'sinir-tamam' }); }
      else if (m.tip === 'kapat') {
        server.closeAllConnections();
        server.close(() => { baseDb.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get(); baseDb.close(); process.exit(0); });
      }
    });
    process.once('disconnect', () => process.exit(0));
    process.send({ tip: 'hazir', base, cerez });
  })().catch((e) => { console.error(e); process.exit(1); });
}

if (process.argv[2] === '--bellek-sunucu') bellekSunucusu();
else testler();

function testler() {
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const veriTasima = require('../server/routes/veriTasima');
const stokAnalizi = require('../server/routes/stokAnalizi');
const SqliteOturumDeposu = require('../server/oturumDeposu');
const { db } = require('../server/db');

let sunucu;
let admin;
before(async () => {
  sunucu = await sunucuBaslat();
  admin = await girisliIstemci(sunucu.base, 'admin');
});
after(() => sunucu.kapat());

const csv = (satir, dolgu = '') => {
  const s = ['Barkod;Urun Adi;Stok'];
  for (let i = 0; i < satir; i++) s.push(`86900000${String(i).padStart(5, '0')};Deneme Urun ${i}${dolgu};${i % 9}`);
  return s.join('\n');
};
const yukle = async (ad, govde, token) => {
  const r = await fetch(`${sunucu.base}/api/veri-tasima/analiz?ad=${ad}${token ? `&token=${token}` : ''}`, {
    method: 'POST', headers: { 'Content-Type': 'application/octet-stream', Cookie: admin.cerez() }, body: govde
  });
  return { status: r.status, data: await r.json() };
};
const tokenGecerli = async (token) =>
  (await admin.post('/api/veri-tasima/profil', { token, id: 0, tur: 'urun', eslestirme: {}, ad: '' })).data?.error !== 'Yüklenen dosyaların süresi doldu; yeniden yükleyin';

test('veri taşıma: kullanıcı başına en çok 3 analiz tokenı tutulur, en eskisi bırakılır', async () => {
  const tokenlar = [];
  for (let i = 0; i < 5; i++) {
    const r = await yukle(`dosya-${i}.csv`, csv(20));
    assert.equal(r.status, 200);
    tokenlar.push(r.data.token);
  }
  assert.equal(veriTasima.analizOlcumu().token, 3);
  assert.equal(await tokenGecerli(tokenlar[0]), false);
  assert.equal(await tokenGecerli(tokenlar[1]), false);
  assert.equal(await tokenGecerli(tokenlar[4]), true);
  // Aynı tokena eklemek yeni token açmaz.
  assert.equal((await yukle('ek.csv', csv(5), tokenlar[4])).data.token, tokenlar[4]);
  assert.equal(veriTasima.analizOlcumu().token, 3);
});

test('veri taşıma: token bayt sınırını aşan yükleme reddedilir ve bellekte tutulmaz', async (t) => {
  const butce = veriTasima.bellekButcesi;
  const eski = { ...butce };
  t.after(() => Object.assign(butce, eski));
  const once = veriTasima.analizOlcumu();
  butce.token = 64 * 1024;
  const buyuk = await yukle('buyuk.csv', csv(2000, ' uzun aciklama'));
  assert.equal(buyuk.status, 413);
  assert.match(buyuk.data.error, /bellek sınırını/);
  const sonra = veriTasima.analizOlcumu();
  assert.ok(sonra.token <= once.token && sonra.bayt <= once.bayt, JSON.stringify({ once, sonra }));

  // Var olan tokena sınırı aşan ek: eski tablolar korunur, yeni dosya eklenmez.
  const kucuk = await yukle('kucuk.csv', csv(10));
  assert.equal(kucuk.status, 200);
  const baytKucuk = veriTasima.analizOlcumu().bayt;
  assert.equal((await yukle('ek-buyuk.csv', csv(2000, ' uzun aciklama'), kucuk.data.token)).status, 413);
  assert.equal(veriTasima.analizOlcumu().bayt, baytKucuk);
  assert.equal(await tokenGecerli(kucuk.data.token), true);
});

test('veri taşıma: toplam bayt sınırı aşılınca en uzun süredir kullanılmayan analiz bırakılır', async (t) => {
  const butce = veriTasima.bellekButcesi;
  const eski = { ...butce };
  t.after(() => Object.assign(butce, eski));
  butce.kullanici = 10;
  const a = await yukle('a.csv', csv(300));
  const b = await yukle('b.csv', csv(300));
  const { bayt } = veriTasima.analizOlcumu();
  butce.toplam = bayt - 1;
  const c = await yukle('c.csv', csv(300));
  assert.equal(c.status, 200);
  assert.ok(veriTasima.analizOlcumu().bayt <= butce.toplam);
  assert.equal(await tokenGecerli(c.data.token), true);
  assert.equal(await tokenGecerli(b.data.token), true);
  assert.equal(await tokenGecerli(a.data.token), false, 'en eski analiz bırakılmalı');
});

test('oturum deposu: son yazma haritası 15 dk temizliğinde boşalır, 8 saatlik oturum korunur', () => {
  let simdi = 1_700_000_000_000;
  const depo = new SqliteOturumDeposu(db, () => simdi);
  clearInterval(depo.temizlikZamanlayici);
  const bitis = simdi + 8 * 60 * 60 * 1000;
  for (let i = 0; i < 2000; i++) depo.set(`bellek-${i}`, { cookie: { expires: new Date(bitis) }, userId: 1 });
  assert.equal(depo.sonYazmalar.size, 2000);
  simdi += 61_000;
  for (let i = 0; i < 2000; i += 2) depo.touch(`bellek-${i}`, { cookie: { expires: new Date(bitis) } }, () => {});
  depo.suresiDolanlariSil();
  assert.ok(depo.sonYazmalar.size <= 1000, `harita: ${depo.sonYazmalar.size}`);
  simdi += 61_000;
  depo.suresiDolanlariSil();
  assert.equal(depo.sonYazmalar.size, 0);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM oturumlar WHERE sid LIKE 'bellek-%'").get().n, 2000);
  db.prepare("DELETE FROM oturumlar WHERE sid LIKE 'bellek-%'").run();
});

test('stok analizi özet önbelleği isabet ve bayt ölçer, bütçe içinde kalır', async () => {
  const once = stokAnalizi.onbellekOlcumu();
  assert.equal((await admin.get('/api/stok-analizi/ozet')).status, 200);
  assert.equal((await admin.get('/api/stok-analizi/ozet')).status, 200);
  const sonra = stokAnalizi.onbellekOlcumu();
  assert.equal(sonra.iska - once.iska, 1);
  assert.equal(sonra.isabet - once.isabet, 1);
  assert.ok(sonra.bayt > 0 && sonra.bayt <= sonra.bayt_siniri, JSON.stringify(sonra));
  assert.ok(sonra.kayit >= 1 && sonra.kayit <= sonra.kayit_siniri);
  assert.ok(sonra.isabet_orani > 0 && sonra.isabet_orani <= 1);
  // Yazma önbelleği geçersiz kılar; eski kayıtlar bayt sayacından düşülür.
  db.prepare("INSERT INTO subeler (ad) VALUES ('Onbellek deneme')").run();
  assert.equal((await admin.get('/api/stok-analizi/ozet')).status, 200);
  const son = stokAnalizi.onbellekOlcumu();
  assert.ok(son.gecersiz > sonra.gecersiz);
  assert.equal(son.kayit, 1);
  assert.equal(son.iska - sonra.iska, 1);
});

// 15 dk iş yükü: ~2 sn'de bir okuma, her 5 okumada satış. WAL bütçesi kesin: tipik ≤ 16 MiB, en çok ≤ 64 MiB.
// Bellek hedefi RSS < 250 MiB ve heap ≤ 100 MiB; bayraksız 15 dk ölçümü (bitiş RSS 344–449 MiB, tepe 562 MiB) henüz hedefte değil,
// bu yüzden RSS/heap için ölçülen düzeyin gerilemesi engellenir (ECZAM_RSS_BUTCE / ECZAM_HEAP_BUTCE ile sıkılaştırılır).
// Sunucu başlatıcıdaki Node bayraklarıyla açılır.
const UZUN_DK = Number(process.env.ECZAM_HIZ_BELLEK_DK || 0);
test('15 dk iş yükünde RSS, heap ve WAL bütçede kalır', { skip: !UZUN_DK && 'ECZAM_HIZ_BELLEK_DK=15 ile çalışır', timeout: (UZUN_DK + 5) * 60_000 }, async (t) => {
  const { fork } = require('node:child_process');
  const { once } = require('node:events');
  const { bosDiskDbOlustur, testCocuguBaslat, istatistik } = require('./hiz-fiksturu');
  const bat = fs.readFileSync(path.join(__dirname, '..', '..', 'kurulum', 'eczam-sunucu.bat'), 'utf8');
  const bayraklar = (bat.match(/"%NODE%" (.*?) ?server\\index\.js/)?.[1] || '').split(' ').filter(Boolean);
  const fikstur = bosDiskDbOlustur('eczam-p11-bellek-');
  const olusturucu = testCocuguBaslat('--olustur', fikstur.dbYolu, '{}');
  await olusturucu.mesajBekle('olusturuldu', null, 180_000);
  await olusturucu.cikis;
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => /^(PATH|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|SYSTEMDRIVE|USERPROFILE)$/i.test(k)));
  const cocuk = fork(__filename, ['--bellek-sunucu'], {
    cwd: fikstur.dizin, execArgv: ['--no-warnings=ExperimentalWarning', ...bayraklar],
    env: { ...env, PORT: '0', ECZAM_HTTPS: '0', ECZANEM_DB_PATH: fikstur.dbYolu, ECZANEM_YEDEK_DIZINI: path.join(fikstur.dizin, 'yedekler'), ECZANEM_SAAT_FARKI: '3' },
    stdio: ['ignore', 'ignore', 'inherit', 'ipc']
  });
  const kapandi = once(cocuk, 'close');
  // Süreç kapanmadan klasör silinmez (Windows dosya kilidi).
  t.after(async () => {
    if (cocuk.exitCode === null && cocuk.signalCode === null) cocuk.kill();
    await kapandi;
    fikstur.temizle();
  });
  const bekle = (tip) => new Promise((r) => { const f = (m) => { if (m.tip === tip) { cocuk.off('message', f); r(m); } }; cocuk.on('message', f); });
  const { base, cerez } = await bekle('hazir');
  const olc = () => { const p = bekle('olcum'); cocuk.send({ tip: 'olc' }); return p; };
  const okumalar = ['/api/ilaclar/ara?limit=100&offset=0', '/api/hatirlatmalar/ilac-bitis', '/api/ilaclar/uyarilar', '/api/stok-analizi/ozet',
    '/api/stok-analizi?gun=30', '/api/raporlar/olu-stok', '/api/bildirim-merkezi', '/api/gun-sonu/onizleme', '/api/satislar?limit=50', '/api/faturalar/depo-karsilastirma'];
  const ornekler = [];
  const hatalar = [];
  const bitis = Date.now() + UZUN_DK * 60_000;
  let i = 0;
  let sonOrnek = 0;
  while (Date.now() < bitis) {
    const tur = Date.now();
    if (i % 20 === 0) { cocuk.send({ tip: 'sinir' }); await bekle('sinir-tamam'); }
    const istek = async (yol, govde) => {
      const r = await fetch(base + yol, { method: govde ? 'POST' : 'GET', headers: { Cookie: cerez, 'Content-Type': 'application/json' }, body: govde && JSON.stringify(govde), signal: AbortSignal.timeout(30_000) });
      await r.arrayBuffer();
      if (r.status >= 300) hatalar.push(`${yol} ${r.status}`);
    };
    await istek(okumalar[i % okumalar.length]);
    i++;
    if (i % 5 === 0) await istek('/api/satislar', { kalemler: [{ ilac_id: 1 + (i % 500), adet: 1 }], odeme_tipi: 'nakit' });
    if (Date.now() - sonOrnek >= 10_000) { sonOrnek = Date.now(); ornekler.push(await olc()); }
    await new Promise((r) => setTimeout(r, Math.max(0, 2000 - (Date.now() - tur))));
  }
  const son = [];
  for (let k = 0; k < 20; k++) { son.push(await olc()); await new Promise((r) => setTimeout(r, 100)); }
  const MiB = (x) => x / 1048576;
  const rss = istatistik(son.map((o) => MiB(o.rss)));
  const heap = istatistik(son.map((o) => MiB(o.heapUsed)));
  const kullanimRss = istatistik(ornekler.map((o) => MiB(o.rss)), { minTekrar: 1 });
  const wal = ornekler.map((o) => MiB(o.wal));
  t.diagnostic(`${UZUN_DK} dk, ${i} okuma, bayrak ${bayraklar.join(' ') || 'yok'} | kullanım RSS ${kullanimRss.ortanca.toFixed(1)} / ${kullanimRss.p95.toFixed(1)} MiB | son RSS ${rss.ortanca.toFixed(1)} / ${rss.p95.toFixed(1)} MiB, heap ${heap.ortanca.toFixed(1)} / ${heap.p95.toFixed(1)} MiB | WAL en çok ${Math.max(...wal).toFixed(1)} MiB`);
  assert.ok(hatalar.length <= Math.ceil(i / 100), hatalar.slice(0, 5).join(', '));
  assert.ok(rss.p95 < Number(process.env.ECZAM_RSS_BUTCE || 600), `RSS p95 ${rss.p95}`);
  assert.ok(heap.p95 <= Number(process.env.ECZAM_HEAP_BUTCE || 200), `heap p95 ${heap.p95}`);
  assert.ok(Math.max(...wal) <= 64, 'WAL yoğun bütçe');
  assert.ok(MiB(son[0].wal) <= 16, 'WAL tipik bütçe');
  cocuk.send({ tip: 'kapat' });
  await kapandi;
});
}
