const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { ayarOku, dbContext } = require('./db');

const TUR = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' };
const SINIR = 10 * 1024 * 1024;
const YEDEK_SINIR = 150 * 1024 * 1024;
const BELGE_AYARI = 'yedek_belgeler_dahil';

function dizin() {
  if (process.env.ECZAM_DEMO === '1' && dbContext.getStore()) {
    const { file } = dbContext.getStore().prepare("SELECT file FROM pragma_database_list WHERE name = 'main'").get();
    return path.join(path.dirname(file), 'belgeler', path.basename(file));
  }
  if (process.env.ECZAM_BELGE_DIZINI) return path.resolve(process.env.ECZAM_BELGE_DIZINI);
  const dbYolu = process.env.ECZANEM_DB_PATH;
  if (dbYolu === ':memory:') return path.join(os.tmpdir(), 'eczam-belgeler-' + process.pid);
  return path.join(dbYolu ? path.dirname(path.resolve(dbYolu)) : path.join(__dirname, '..', 'data'), 'belgeler');
}

function dosyaAdi(b) {
  if (!Number.isSafeInteger(b.id) || b.id < 1 || !Object.hasOwn(TUR, b.mime)) throw new Error('Geçersiz belge bilgisi');
  return b.id + '.' + TUR[b.mime];
}

function mimeOku(girdi) {
  if (!Buffer.isBuffer(girdi) || girdi.length < 5 || girdi.length > SINIR) return null;
  if (girdi.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (girdi.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (girdi.subarray(0, 5).equals(Buffer.from('%PDF-'))) return 'application/pdf';
  return null;
}

const sha = (veri) => crypto.createHash('sha256').update(veri).digest('hex');
const dogruDosya = (b, veri) => veri.length === b.boyut && mimeOku(veri) === b.mime && sha(veri) === b.sha256;

function oku(b) {
  const yol = path.join(dizin(), dosyaAdi(b));
  const durum = fs.lstatSync(yol);
  if (!durum.isFile() || durum.size > SINIR) throw new Error('Belge dosyası bulunamadı veya geçersiz');
  const veri = fs.readFileSync(yol);
  if (!dogruDosya(b, veri)) throw new Error('Belge dosyası kaydıyla eşleşmiyor');
  return veri;
}
function yaz(b, veri) {
  fs.mkdirSync(dizin(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(path.join(dizin(), dosyaAdi(b)), veri, { mode: 0o600, flag: 'wx' });
}
function kaldir(belgeler) {
  const gecici = [];
  function geriAl() {
    for (const [yol, hedef] of gecici.reverse()) fs.renameSync(hedef, yol);
  }
  try {
    for (const b of belgeler) {
      const yol = path.join(dizin(), dosyaAdi(b));
      if (!fs.existsSync(yol)) continue;
      const hedef = yol + '.' + crypto.randomUUID() + '.sil';
      fs.renameSync(yol, hedef);
      gecici.push([yol, hedef]);
    }
  } catch (err) {
    geriAl();
    throw err;
  }
  return { geriAl, tamamla: () => {
    for (const [, hedef] of gecici) fs.rmSync(hedef, { force: true });
  } };
}

function yedekle(belgeler) {
  let boyut = 0;
  return belgeler.map((b) => {
    boyut += b.boyut;
    if (boyut > YEDEK_SINIR) throw new Error('Belge yedeği 150 MB sınırını aşıyor');
    return { id: b.id, veri: oku(b).toString('base64') };
  });
}

function yuklemeyeHazirla(tablolar, dosyalar) {
  const belgeler = tablolar.belgeler || [];
  const kaynak = new Map();
  let boyut = 0;
  if (!Array.isArray(dosyalar)) {
    // Harici dosyalar ayrica yedeklendiyse kimlik ve hash dogrulamasi okuma aninda yapilir.
    if (dosyalar === undefined) return null;
    throw new Error('Belge yedek listesi geçersiz');
  }
  if (dosyalar.length !== belgeler.length) throw new Error('Yedekte belge dosyası eksik');
  for (const d of dosyalar) {
    if (!Number.isSafeInteger(d?.id) || typeof d.veri !== 'string' || kaynak.has(d.id) || d.veri.length > Math.ceil(SINIR / 3) * 4) {
      throw new Error('Yedekte geçersiz belge dosyası');
    }
    const veri = Buffer.from(d.veri, 'base64');
    boyut += veri.length;
    if (boyut > YEDEK_SINIR) throw new Error('Belge yedeği 150 MB sınırını aşıyor');
    kaynak.set(d.id, veri);
  }
  for (const b of belgeler) {
    const veri = kaynak.get(b.id);
    dosyaAdi(b);
    if (!veri || !dogruDosya(b, veri)) throw new Error('Yedekteki belge kaydı dosyayla eşleşmiyor');
  }
  return () => {
    const onceki = kaldir(belgeler);
    const yazilan = [];
    const geriAl = () => {
      for (const b of yazilan) fs.rmSync(path.join(dizin(), dosyaAdi(b)), { force: true });
      onceki.geriAl();
    };
    try {
      for (const b of belgeler) {
        yaz(b, kaynak.get(b.id));
        yazilan.push(b);
      }
    } catch (err) {
      geriAl();
      throw err;
    }
    return { geriAl, tamamla: onceki.tamamla };
  };
}

module.exports = { SINIR, BELGE_AYARI, mimeOku, sha, oku, yaz, kaldir, yedekle, yuklemeyeHazirla,
  yedegeDahilMi: () => ayarOku(BELGE_AYARI) === '1' };
