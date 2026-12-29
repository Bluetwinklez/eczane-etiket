// Fatura sayfalarının sunucudaki yerel OCR'ı (metin okuma ve maskeleme) ayrı süreçte çalışır (faturaSayfaSureci):
// ana iş parçacığı (kasa, satış) beklemez, bellek yetmeyip OCR çökerse sunucu ayakta kalır. Süreç ilk okumada açılır, tek
// fatura okur, bir süre iş gelmezse kapanır. Sayfalar bilgisayardan çıkmaz.
'use strict';
const os = require('node:os');
const path = require('node:path');
const { fork } = require('node:child_process');
const M = require('./faturaKisiselMaske');

const MB = 1024 * 1024;
const ayar = {
  zamanAsimiMs: 15 * 60 * 1000, // 6 sayfa yavaş bilgisayarda birkaç dakika sürebilir
  yenidenDenemeMs: 10 * 1000,
  // Bellek darlığı dakikalarca sürebilir: iki denemede de okunamayan fotoğraf bu aralarla yeniden sıraya girer
  yenidenOkumaMs: [60 * 1000, 3 * 60 * 1000, 10 * 60 * 1000],
  bostaMs: 2 * 60 * 1000,
  // Ölçüm: süreç 1600x900 fotoğrafta en çok 390 MB, 3000x4000'de 723 MB fiziksel bellek kullanır. Açık süreçte modeller
  // zaten bellektedir. Sınırın üstünde yine yetmezse yalnız bu süreç kapanır ve okuma bir kez daha denenir.
  gerekenBellek: 500 * MB,
  gerekenBellekAcik: 250 * MB,
  bellekYoklamaMs: 15 * 1000,
  bellekEnCokMs: 30 * 60 * 1000,
  // macOS önbelleği boş saymaz: os.freemem() orada hep düşük çıkar ve okuma hiç başlamazdı; Mac'te beklenmez
  bosBellek: () => (process.platform === 'darwin' ? os.totalmem() : os.freemem()),
  surecDosyasi: path.join(__dirname, 'faturaSayfaSureci.js')
};
const hata = (code, ileti) => Object.assign(new Error(ileti), { code });
const tampon = (v) => (Buffer.isBuffer(v) ? v : Buffer.from(v.buffer, v.byteOffset, v.byteLength));

// ---- Süreç tarafı ----
// OCR çözülebilen bir görüntüde hata verdiyse (çoğunlukla bellek) sonuç "yenidenDene" ile döner. Maskeleme hatası iş hatası
// değildir: nedeni sonuçla döner.
async function iscide({ is, gorseller, adlar, eczaneAdi }) {
  const sayfalar = gorseller.map((g) => ({ ...g, veri: tampon(g.veri) }));
  const cozulur = (g) => {
    try {
      return Boolean(M.goruntuCoz(g.veri));
    } catch {
      return false;
    }
  };
  if (is === 'metin') {
    const sonuc = await M.sayfaMetniOku(sayfalar);
    return sonuc.hatali.some((n) => cozulur(sayfalar[n - 1])) ? { ...sonuc, yenidenDene: true } : sonuc;
  }
  try {
    return await M.gorselleriMaskele(sayfalar, { adlar, eczaneAdi });
  } catch (err) {
    if (err instanceof M.MaskeHatasi) return { maskeNedeni: err.neden, ...(err.neden === 'ocr_calismadi' && sayfalar.every(cozulur) ? { yenidenDene: true } : {}) };
    throw err;
  }
}

// ---- Ana süreç tarafı ----
let surec = null;
let kapandi = false;
let bellekBekliyor = false;
let bostaZamanlayici = null;
let sonId = 0;

function surecAc() {
  if (surec && surec.connected) return surec;
  const s = fork(ayar.surecDosyasi, [], {
    // Süreç gerçek veritabanını hiç açmaz
    env: { ...process.env, ECZANEM_DB_PATH: ':memory:' },
    execArgv: ['--no-warnings', '--max-old-space-size=512'],
    serialization: 'advanced', stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true
  });
  s.on('error', () => {});
  s.once('exit', () => { if (surec === s) surec = null; });
  surec = s;
  return s;
}
function surecKapat() {
  clearTimeout(bostaZamanlayici);
  const s = surec;
  surec = null;
  if (!s || s.exitCode !== null || s.signalCode !== null) return Promise.resolve();
  // Boştaki süreç unref edilmiştir: ref edilmezse ana süreç çıkış olayını beklemeden biter ve OCR süreci arkada kalabilir
  s.ref();
  return new Promise((tamam) => {
    s.once('exit', tamam);
    s.kill('SIGKILL');
  });
}
// Süreçte tek iş; süreç yanıt vermeden kapanırsa OCR_SURECI_KAPANDI
function surecte(veri) {
  clearTimeout(bostaZamanlayici);
  const s = surecAc();
  s.ref();
  s.channel?.ref();
  const id = ++sonId;
  return new Promise((tamam, reddet) => {
    const bitir = (islev, deger) => {
      clearTimeout(sure);
      s.off('message', gelen);
      s.off('exit', cikti);
      s.off('error', cikti);
      if (surec === s) {
        s.unref();
        s.channel?.unref();
        bostaZamanlayici = setTimeout(() => void surecKapat(), ayar.bostaMs);
        bostaZamanlayici.unref();
      }
      islev(deger);
    };
    const gelen = (m) => {
      if (m.id !== id) return;
      if (m.hata) bitir(reddet, hata('OCR_HATASI', m.hata));
      else bitir(tamam, m.sonuc);
    };
    const cikti = () => bitir(reddet, kapandi ? hata('AGIR_IS_KAPANDI', 'Sunucu kapanıyor; okuma yapılmadı') : hata('OCR_SURECI_KAPANDI', 'OCR süreci beklenmedik biçimde kapandı'));
    const sure = setTimeout(() => {
      bitir(reddet, hata('OCR_ZAMAN_ASIMI', 'Okuma zamanında bitmedi'));
      void surecKapat();
    }, ayar.zamanAsimiMs);
    s.on('message', gelen);
    s.once('exit', cikti);
    s.once('error', cikti);
    s.send({ id, veri }, (err) => { if (err) cikti(); });
  });
}

// Boş bellek yetmiyorsa beklenir (fatura "okunuyor" kalır, ekran nedenini yazar); süre dolarsa OCR_BELLEK_AZ
async function bellekBekle(enCokMs = ayar.bellekEnCokMs) {
  const yeter = () => ayar.bosBellek() >= (surec?.connected ? ayar.gerekenBellekAcik : ayar.gerekenBellek);
  const son = Date.now() + enCokMs;
  try {
    while (!yeter()) {
      if (kapandi) throw hata('AGIR_IS_KAPANDI', 'Sunucu kapanıyor; okuma yapılmadı');
      if (Date.now() >= son) throw hata('OCR_BELLEK_AZ', 'Bilgisayarda boş bellek yetmedi');
      bellekBekliyor = true;
      await new Promise((r) => setTimeout(r, ayar.bellekYoklamaMs));
    }
  } finally {
    bellekBekliyor = false;
  }
}

// Çöken ya da çalışamayan okuma temiz bir süreçte bir kez daha denenir
async function dene(veri) {
  for (let deneme = 1; ; deneme++) {
    if (kapandi) throw hata('AGIR_IS_KAPANDI', 'Sunucu kapanıyor; okuma yapılmadı');
    // Uzun bekleme çağıranda, bakım kilidi dışında yapılır (bellekBekle); burada bellek o arada azaldıysa kısa beklenir
    await bellekBekle(Math.min(ayar.bellekEnCokMs, 60 * 1000));
    try {
      const sonuc = await surecte(veri);
      if (!sonuc.yenidenDene) return sonuc;
      if (deneme > 1) {
        await surecKapat(); // sonraki okuma temiz süreçte başlasın, tuttuğu bellek boşalsın
        return sonuc;
      }
    } catch (err) {
      if (deneme > 1 || err.code !== 'OCR_SURECI_KAPANDI') throw err;
      console.warn('[ocr] OCR süreci kapandı; okuma bir kez daha deneniyor');
    }
    await surecKapat();
    // Bellek darlığı çoğunlukla geçicidir
    await new Promise((r) => setTimeout(r, ayar.yenidenDenemeMs));
  }
}
let sira = Promise.resolve();
function sirayla(veri) {
  const is = sira.then(() => dene(veri));
  sira = is.catch(() => {});
  return is;
}

// ocr: test için yerine geçen OCR işlevi; sürece taşınamadığından burada çalışır
async function metinOku(gorseller, { ocr = null } = {}) {
  return ocr ? M.sayfaMetniOku(gorseller, { ocr }) : sirayla({ is: 'metin', gorseller });
}
async function maskele(gorseller, { ocr = null, adlar = null, eczaneAdi = null } = {}) {
  if (ocr) return M.gorselleriMaskele(gorseller, { ocr, adlar, eczaneAdi });
  const sonuc = await sirayla({ is: 'maske', gorseller, adlar, eczaneAdi }).catch((err) => {
    console.error('Fatura OCR süreci sonuç vermedi', err.code || '');
    return { maskeNedeni: 'ocr_calismadi' };
  });
  if (sonuc.maskeNedeni) throw new M.MaskeHatasi(sonuc.maskeNedeni, M.NEDEN_METNI[sonuc.maskeNedeni]);
  return { ...sonuc, gorseller: sonuc.gorseller.map((g) => ({ ...g, veri: tampon(g.veri) })) };
}

// Sunucu durunca süreç hemen kapatılır; süren okuma AGIR_IS_KAPANDI ile döner ve sonraki açılışta sürer
function kapat() {
  kapandi = true;
  return surecKapat();
}
process.once('exit', () => { surec?.kill('SIGKILL'); });

// Kaçıncı ertelemede ne kadar beklenir; deneme hakkı bittiyse undefined
const yenidenOkumaBeklemesi = (deneme) => ayar.yenidenOkumaMs[deneme];

module.exports = { iscide, metinOku, maskele, bellekBekle, yenidenOkumaBeklemesi, kapat, durum: () => ({ bellekBekliyor, pid: surec?.pid ?? null }), _ayar: ayar };
