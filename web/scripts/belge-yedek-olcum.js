'use strict';

// Belgeli yedeğin süresini, en yüksek belleğini ve ana iş parçacığının en uzun durmasını ölçer. Elle çalıştırılır:
//   node --expose-gc scripts/belge-yedek-olcum.js [MB=400] [belge KB=100]
// Yalnız sentetik veri kullanır; her şeyi geçici klasörde üretir ve sonunda siler. Belgelerin yarısı reçete/rapor
// belgesi, yarısı fatura aslıdır. MB'ın yaklaşık 8 katı boş disk ister.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomBytes, randomUUID } = require('node:crypto');
const { monitorEventLoopDelay } = require('node:perf_hooks');

const MB = 1024 * 1024;
const TOPLAM = Number(process.argv[2] || 400) * MB;
const BOY = Number(process.argv[3] || 100) * 1024;
const kok = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-olcum-')));
const gecici = path.join(kok, 'gecici');
const secilen = path.join(kok, 'secilen');
for (const d of [gecici, secilen]) fs.mkdirSync(d);
for (const ad of ['TEMP', 'TMP', 'TMPDIR']) process.env[ad] = gecici;
Object.assign(process.env, {
  ECZANEM_DB_PATH: path.join(kok, 'olcum.db'),
  ECZANEM_YEDEK_DIZINI: path.join(kok, 'yedekler'),
  ECZAM_BELGE_DIZINI: path.join(kok, 'belgeler'),
  ECZAM_FATURA_OZGUN_DIZINI: path.join(kok, 'ozgun'),
  ECZAM_TARAMA_KOKLERI: secilen,
  ECZAM_YEDEK_SIFRESI: ''
});
const app = require('../server/app');
const { baseDb: db, ayarYaz } = require('../server/db');
const Y = require('../server/yedek');
const BD = require('../server/belgeDosyalari');
const FB = require('../server/faturaBelge');
const agirIs = require('../server/agirIs');

const mb = (n) => (n / MB).toFixed(0).padStart(6) + ' MB';
async function olc(ad, is) {
  global.gc?.();
  const taban = process.memoryUsage().rss;
  let tepe = taban;
  const sayac = setInterval(() => { tepe = Math.max(tepe, process.memoryUsage.rss()); }, 20);
  const gecikme = monitorEventLoopDelay({ resolution: 5 });
  gecikme.enable();
  const bas = performance.now();
  const sonuc = await is();
  const sure = performance.now() - bas;
  gecikme.disable();
  clearInterval(sayac);
  console.log(`${ad.padEnd(34)} ${(sure / 1000).toFixed(1).padStart(6)} sn  bellek ${mb(taban)} -> ${mb(tepe)} (+${((tepe - taban) / MB).toFixed(0)})  en uzun durma ${(gecikme.max / 1e6).toFixed(0).padStart(5)} ms`);
  return sonuc;
}
const denetle = (kosul, metin) => { if (!kosul) throw new Error(metin); };

function veriUret() {
  const satis = db.prepare('INSERT INTO satislar (sube_id, toplam_tutar) VALUES (1, 0)').run().lastInsertRowid;
  const fatura = db.prepare("INSERT INTO faturalar (sube_id, fatura_no, tarih, kaynak) VALUES (1, 'OLCUM', '2026-12-01', 'elle')").run().lastInsertRowid;
  const belge = db.prepare("INSERT INTO belgeler (sube_id, tur, satis_id, dosya_adi, mime, boyut, sha256) VALUES (1, 'recete', ?, 'a.pdf', 'application/pdf', ?, ?)");
  const ozgun = db.prepare("INSERT INTO fatura_ozgun_belgeleri (fatura_id, sube_id, ad, uzanti, mime, boyut, sha256) VALUES (?, 1, 'f.pdf', 'pdf', 'application/pdf', ?, ?)");
  const adet = Math.ceil(TOPLAM / BOY);
  db.exec('BEGIN');
  for (let i = 0; i < adet; i++) {
    const veri = randomBytes(BOY);
    veri.write('%PDF-');
    if (i % 2) ozgun.run(fatura, BOY, FB.dosyaYaz(1, veri, 'pdf').sha256);
    else BD.yaz({ id: Number(belge.run(satis, BOY, BD.sha(veri)).lastInsertRowid), mime: 'application/pdf' }, veri);
  }
  db.exec('COMMIT');
  return adet;
}
const eksikDosya = () => BD.dosyasinaGore(db.prepare('SELECT * FROM belgeler').all())[1].length +
  FB.dosyasinaGore(db.prepare('SELECT * FROM fatura_ozgun_belgeleri').all())[1].length;

async function giris(base) {
  const istek = (yol, veri, cerez = '') => fetch(base + yol, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: cerez }, body: JSON.stringify(veri) });
  const r = await istek('/api/auth/login', { kullanici_adi: 'admin', sifre: 'admin123' });
  const cerez = r.headers.get('set-cookie').split(';')[0];
  await istek('/api/auth/sifre-degistir', { mevcut_sifre: 'admin123', yeni_sifre: randomUUID() }, cerez);
  return cerez;
}

async function calistir() {
  const adet = veriUret();
  console.log(`${adet} dosya, toplam ${mb(adet * BOY).trim()}; Node ${process.version}`);
  ayarYaz('yedek_belgeler_dahil', '1');
  ayarYaz('son_yedek_dogrulama', JSON.stringify({ dosya: 'x', zaman: new Date().toISOString(), basarili: true })); // sınama ayrı ölçülür
  const bulutKlasoru = path.join(kok, 'bulut');
  const sunucu = app.listen(0, '127.0.0.1');
  await new Promise((resolve) => sunucu.once('listening', resolve));
  const base = `http://127.0.0.1:${sunucu.address().port}`;
  try {
    const cerez = await giris(base);
    const yedekler = [];
    for (const [ad, sifre, bulut] of [['düz', '', false], ['düz + bulut (gzip)', '', true], ['şifreli', 'sentetik-olcum-sifresi', false]]) {
      process.env.ECZAM_YEDEK_SIFRESI = sifre;
      ayarYaz('bulut_yedek', JSON.stringify({ aktif: bulut, klasor: bulutKlasoru, sifre: '', sakla: 1 }));
      const s = await olc(`Yedek al: ${ad}`, () => Y.gunlukYedekAl({ zorla: true }));
      denetle(!s.eksik && (!bulut || (s.bulut.durum === 'tamam' && !s.bulut.eksik)), 'yedekte eksik dosya var');
      if (!bulut) yedekler.push([ad, s.dosya, sifre]);
      fs.rmSync(bulutKlasoru, { recursive: true, force: true });
    }
    ayarYaz('bulut_yedek', '');
    for (const [ad, dosya, sifre] of yedekler) {
      process.env.ECZAM_YEDEK_SIFRESI = sifre;
      const s = await olc(`Yedeği sına: ${ad}`, () => Y.yedekTestiIscide(dosya));
      denetle(s.basarili, s.hata);
    }
    process.env.ECZAM_YEDEK_SIFRESI = '';
    await olc('Ekrandan indir: düz', async () => {
      const r = await fetch(base + '/api/yedekleme/export', { headers: { Cookie: cerez } });
      denetle(r.status === 200, `HTTP ${r.status}`);
      let boy = 0;
      for await (const p of r.body) boy += p.length;
      denetle(boy > TOPLAM, 'indirilen yedek kısa');
    });
    for (const [ad, dosya, sifre] of yedekler) {
      fs.renameSync(path.join(process.env.ECZANEM_YEDEK_DIZINI, dosya), path.join(secilen, dosya));
      const [ilk] = fs.readdirSync(process.env.ECZAM_BELGE_DIZINI);
      fs.rmSync(path.join(process.env.ECZAM_BELGE_DIZINI, ilk));
      fs.rmSync(process.env.ECZAM_FATURA_OZGUN_DIZINI, { recursive: true });
      const r = await olc(`Geri yükle: ${ad}`, async () => {
        const y = await fetch(base + '/api/yedekleme/import-sunucu', { method: 'POST', body: JSON.stringify({ klasor: secilen, dosya }),
          headers: { 'Content-Type': 'application/json', Cookie: cerez, 'X-Yedek-Sifre': encodeURIComponent(sifre) } });
        return { durum: y.status, ...(await y.json()) };
      });
      denetle(r.durum === 200, r.error);
      denetle(eksikDosya() === 0, 'geri yüklemeden sonra eksik dosya var');
      fs.rmSync(path.join(secilen, dosya));
    }
  } finally {
    sunucu.closeAllConnections();
    await new Promise((resolve) => sunucu.close(resolve));
  }
}

calistir().catch((err) => {
  console.error(err);
  process.exitCode = 1;
}).finally(async () => {
  await agirIs.kapat();
  db.close();
  fs.rmSync(kok, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});
