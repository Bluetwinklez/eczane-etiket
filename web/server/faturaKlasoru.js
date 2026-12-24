const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { setImmediate: sirayaVer } = require('node:timers/promises');
const { db, ayarOku: dbAyarOku, ayarYaz } = require('./db');
const { arkaIs, bakimda } = require('./yazmaKilidi');

const AYAR = 'gelen_fatura_klasoru';
const SON_TARAMA = 'gelen_fatura_son_tarama';
const BOYUT = 20 * 1024 * 1024;
const EN_AZ_YAS_MS = 10000;
const surenTaramalar = new Map();

class KlasorHatasi extends Error {}

function jsonAyar(anahtar, varsayilan) {
  try { return JSON.parse(dbAyarOku(anahtar) || 'null') || varsayilan; }
  catch { return varsayilan; }
}

function ayarOku(subeId) {
  return jsonAyar(`${AYAR}:${subeId}`, { yol: '', subeId, kullaniciId: null });
}

function sonTaramaOku(subeId) {
  return jsonAyar(`${SON_TARAMA}:${subeId}`, null);
}

function altKlasor(yol, ad) {
  const alt = path.join(yol, ad);
  try { fs.mkdirSync(alt, { mode: 0o700 }); }
  catch (err) { if (err.code !== 'EEXIST') throw err; }
  if (!fs.lstatSync(alt).isDirectory()) throw new KlasorHatasi('İşlenen ve hatalı klasörleri normal klasör olmalı.');
  return alt;
}

function ayarla(girdi, user) {
  if (process.env.ECZAM_DEMO === '1') throw new KlasorHatasi('Deneme sürümünde klasör izleme kapalı.');
  if (!Number.isInteger(user.sube_id)) throw new KlasorHatasi('Önce kullanıcıya bir şube atayın.');
  if (typeof girdi !== 'string' || girdi.length > 4096) throw new KlasorHatasi('Geçerli bir klasör yolu girin.');
  let yol = girdi.trim();
  if (yol) {
    if (!path.isAbsolute(yol)) throw new KlasorHatasi('Klasörün tam yolunu girin.');
    try {
      yol = fs.realpathSync(yol);
      if (!fs.statSync(yol).isDirectory()) throw new Error('klasor gerekli');
      fs.accessSync(yol, fs.constants.R_OK | fs.constants.W_OK);
      altKlasor(yol, 'islenen');
      altKlasor(yol, 'hatali');
    } catch {
      throw new KlasorHatasi('Klasör okunamıyor veya yazılamıyor. Klasörü ve sunucu izinlerini kontrol edin.');
    }
  }
  const esitYol = (x) => process.platform === 'win32' ? x.toLowerCase() : x;
  if (yol && db.prepare('SELECT id FROM subeler WHERE id != ?').all(user.sube_id)
    .some(({ id }) => esitYol(ayarOku(id).yol) === esitYol(yol))) {
    throw new KlasorHatasi('Bu klasör başka bir şubede izleniyor.');
  }
  const ayar = { yol, subeId: user.sube_id, kullaniciId: user.id };
  ayarYaz(`${AYAR}:${user.sube_id}`, JSON.stringify(ayar));
  ayarYaz(`${SON_TARAMA}:${user.sube_id}`, '');
  return ayar;
}

function tasi(dosya, hedef, ad) {
  let hedefYol = path.join(hedef, ad);
  if (fs.existsSync(hedefYol)) hedefYol = path.join(hedef, `${randomUUID()}-${ad}`);
  fs.renameSync(dosya, hedefYol);
}

function dosyaOku(yol, simdi) {
  const fd = fs.openSync(yol, fs.constants.O_RDONLY | (process.platform === 'win32' ? 0 : (fs.constants.O_NOFOLLOW || 0)));
  try {
    const once = fs.fstatSync(fd);
    if (!once.isFile() || simdi - once.mtimeMs < EN_AZ_YAS_MS) return null;
    if (once.size > BOYUT) return { fazla: true };
    const veri = Buffer.allocUnsafe(once.size);
    const okunan = fs.readSync(fd, veri, 0, veri.length, 0);
    const sonra = fs.fstatSync(fd);
    if (okunan !== once.size || once.size !== sonra.size || once.mtimeMs !== sonra.mtimeMs) return null;
    return { veri };
  } finally {
    fs.closeSync(fd);
  }
}

async function klasoruTara(subeId, simdi) {
  const { yol, kullaniciId } = ayarOku(subeId);
  if (!yol || process.env.ECZAM_DEMO === '1') return { aktif: false };
  const sonuc = { aktif: true, tarih: new Date(simdi).toISOString(), alinan: 0, tekrar: 0, hatali: 0, bekleyen: 0, desteklenmeyen: 0, hata: null };
  try {
    if (!db.prepare("SELECT id FROM kullanicilar WHERE id=? AND sube_id=? AND rol='admin' AND aktif=1").get(kullaniciId, subeId)) {
      throw new KlasorHatasi('Klasör ayarını etkin bir şube yöneticisi yeniden kaydetmeli.');
    }
    const basarili = altKlasor(yol, 'islenen');
    const hatali = altKlasor(yol, 'hatali');
    const { xmlIceriAl } = require('./routes/faturalar');
    let kapasite = 20;
    for (const giris of fs.readdirSync(yol, { withFileTypes: true })) {
      if (!giris.isFile()) continue;
      // PDF ve fotograf buradan okunmaz; sessizce beklemesin, ekranda soylensin
      if (/\.(pdf|jpe?g|png|webp|heic)$/i.test(giris.name)) { sonuc.desteklenmeyen++; continue; }
      if (!/\.(xml|zip)$/i.test(giris.name)) continue;
      if (!kapasite || bakimda()) { sonuc.bekleyen++; continue; }
      await sirayaVer();
      if (bakimda()) { sonuc.bekleyen++; continue; }
      if (ayarOku(subeId).yol !== yol) return sonuc;
      const dosya = path.join(yol, giris.name);
      try {
        const icerik = dosyaOku(dosya, simdi);
        if (!icerik) { sonuc.bekleyen++; continue; }
        kapasite--;
        const r = icerik.fazla ? { gecersiz: true } : xmlIceriAl(icerik.veri, { subeId, kullaniciId, klasorden: true });
        tasi(dosya, r.gecersiz ? hatali : basarili, giris.name);
        if (r.gecersiz) sonuc.hatali++;
        else if (r.tekrar) sonuc.tekrar++;
        else sonuc.alinan++;
      } catch (err) {
        if (err.code !== 'ENOENT') {
          sonuc.bekleyen++;
          sonuc.hata = 'Bazı dosyalar işlenemedi. Sunucu izinlerini ve disk alanını kontrol edin.';
        }
      }
    }
  } catch (err) {
    sonuc.hata = err instanceof KlasorHatasi ? err.message : 'Gelen fatura klasörü açılamadı.';
  }
  ayarYaz(`${SON_TARAMA}:${subeId}`, JSON.stringify(sonuc));
  return sonuc;
}

function tara(subeId, simdi = Date.now()) {
  const suren = surenTaramalar.get(subeId);
  if (suren) return suren;
  const tarama = arkaIs(() => klasoruTara(subeId, simdi), { bekle: true }).finally(() => surenTaramalar.delete(subeId));
  surenTaramalar.set(subeId, tarama);
  return tarama;
}

function izlemeyiBaslat() {
  if (process.env.ECZAM_DEMO === '1') return null;
  const zamanlayici = setInterval(async () => {
    try {
      for (const { id } of db.prepare('SELECT id FROM subeler').all()) if (!bakimda()) await tara(id);
    }
    catch { console.error('e-Fatura klasör taraması çalıştırılamadı'); }
  }, 60000);
  zamanlayici.unref();
  return zamanlayici;
}

module.exports = { ayarOku, ayarla, sonTaramaOku, tara, izlemeyiBaslat, KlasorHatasi };
