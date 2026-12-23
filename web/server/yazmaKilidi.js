// Arka planda ayri baglantiyla yazan bir is (veri tasima iscisi) bir tabloyu tek islemde yazarken
// yazma kilidi ondadir. Ana iplikteki yazma istegi kilidi SQLite'in busy_timeout beklemesinde
// alirsa olay dongusu durur: diger sekmelerin okumalari, sayfa acilislari ve yoklamalar da bekler,
// bekleme 5 sn'yi asarsa satis "database is locked" ile duser. Bu ara katman, arka plan yazicisi
// varken yazma istegini kilit bosalana kadar olay dongusunu tutmadan bekletir.
const { db } = require('./db');

const YAZMA_YONTEMLERI = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const ARALIK_MS = 25;
const EN_COK_BEKLEME_MS = 60000;
const BUSY_TIMEOUT_MS = 5000;
const yazicilar = new Map();

const bakimlar = new Set();

const dosyaAdi = () => db.prepare('PRAGMA database_list').get()?.file || '';

// Arka plan yazicisi basladi; donen islev bittiginde cagrilir.
function arkaYaziciBasladi(dosya) {
  if (!dosya) return () => {};
  yazicilar.set(dosya, (yazicilar.get(dosya) || 0) + 1);
  let bitti = false;
  return () => {
    if (bitti) return;
    bitti = true;
    const kalan = (yazicilar.get(dosya) || 1) - 1;
    if (kalan) yazicilar.set(dosya, kalan);
    else yazicilar.delete(dosya);
    degisti();
  };
}

// ---- Bakim: yedek geri yuklenirken yeni kayit alinmaz ----
// Guvenlik yedeginden sonra yazilan kayit geri yuklemede kaybolurdu. Istekler 503 alir (araKatman), arka plan isleri
// (e-posta/klasor faturalari, Medula, ITS, gunluk isler) arkaIs ile calisir: bakim basladiginda sureni bitirilir,
// yenisi baslamaz. Okumalar surer.
const EN_COK_IS_BEKLEME_MS = 2 * 60 * 1000;
const arkaIsler = new Map(); // dosya -> calisan is sayisi
const degisimBekleyenler = new Set();
const degisti = () => {
  for (const coz of [...degisimBekleyenler]) coz();
};
// Kosul saglanana kadar bekler (isler bitince ya da bakim kalkinca yeniden bakilir); sure dolarsa false.
function kosulBekle(kosul, enCokMs = 0) {
  if (kosul()) return Promise.resolve(true);
  return new Promise((resolve) => {
    let sayac = null;
    const bitir = (sonuc) => {
      clearTimeout(sayac);
      degisimBekleyenler.delete(bak);
      resolve(sonuc);
    };
    const bak = () => { if (kosul()) bitir(true); };
    degisimBekleyenler.add(bak);
    if (enCokMs) sayac = setTimeout(() => bitir(false), enCokMs);
  });
}

const bakimda = () => bakimlar.size > 0 && bakimlar.has(dosyaAdi());

// Arka plan isini calistirir. Bakim surerken is atlanir (undefined doner); bekle: bakim bitince calisir.
// Ic ice kullanilmaz: icteki bekleme bakimi, bakim da distaki isi beklerdi.
// Uzun isler donguleri arasinda bakimda() sorup erken biter, kalanini sonraki tura birakir.
async function arkaIs(is, { bekle = false } = {}) {
  const dosya = dosyaAdi();
  while (bakimlar.has(dosya)) {
    if (!bekle) return undefined;
    await kosulBekle(() => !bakimlar.has(dosya));
  }
  arkaIsler.set(dosya, (arkaIsler.get(dosya) || 0) + 1);
  try {
    return await is();
  } finally {
    const kalan = arkaIsler.get(dosya) - 1;
    if (kalan) arkaIsler.set(dosya, kalan);
    else arkaIsler.delete(dosya);
    degisti();
  }
}

// Bakimi baslatir ve suren arka plan islerinin bitmesini bekler. Donen islev bakimi bitirir.
// Isler surede bitmezse bakim baslamaz: BAKIM_MESGUL hatasi doner, veri degismez.
async function bakimBasladi({ enCokMs = EN_COK_IS_BEKLEME_MS } = {}) {
  const dosya = dosyaAdi();
  const mesgul = (metin) => Object.assign(new Error(metin), { code: 'BAKIM_MESGUL' });
  if (bakimlar.has(dosya)) throw mesgul('Bir geri yükleme zaten sürüyor, bitmesini bekleyin.');
  bakimlar.add(dosya);
  const bitir = () => {
    if (bakimlar.delete(dosya)) degisti();
  };
  if (await kosulBekle(() => !arkaIsler.has(dosya) && !yazicilar.has(dosya), enCokMs)) return bitir;
  bitir();
  throw mesgul('Arka planda süren bir iş (veri aktarma, fatura alma ya da Medula) bitmedi. Birkaç dakika sonra yeniden deneyin.');
}

// Kilit su an alinabiliyor mu? Beklemeden dener (busy_timeout 0), alirsa hemen birakir.
function kilitBos() {
  if (db.isTransaction) return true;
  db.exec('PRAGMA busy_timeout = 0');
  try {
    db.exec('BEGIN IMMEDIATE');
    db.exec('ROLLBACK');
    return true;
  } catch (err) {
    if (/locked|busy/i.test(String(err.message))) return false;
    throw err;
  } finally {
    db.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}`);
  }
}

function araKatman(req, res, next) {
  if (!YAZMA_YONTEMLERI.has(req.method) || !(yazicilar.size || bakimlar.size)) return next();
  const dosya = dosyaAdi();
  if (bakimlar.has(dosya)) return res.status(503).set('Retry-After', '30').json({ error: 'Yedek geri yükleniyor; şu anda kayıt yapılamaz. Birkaç dakika sonra yeniden deneyin.' });
  if (!yazicilar.has(dosya)) return next();
  const bas = Date.now();
  const dene = () => {
    let bos;
    try {
      bos = kilitBos();
    } catch (err) {
      return next(err);
    }
    // Sure dolarsa eski davranis: istek SQLite'in kendi beklemesiyle devam eder
    if (bos || Date.now() - bas >= EN_COK_BEKLEME_MS || res.destroyed) return next();
    setTimeout(dene, ARALIK_MS);
  };
  dene();
}

module.exports = { bakimBasladi, bakimda, arkaIs, araKatman, arkaYaziciBasladi, kilitBos };
