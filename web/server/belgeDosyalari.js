const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { ayarOku, db, dbContext } = require('./db');
const { setImmediate: sonrakiTur } = require('node:timers/promises');
const { listeMi } = require('./yedekAkisi');

const TUR = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' };
const SINIR = 10 * 1024 * 1024;
const YEDEK_SINIR = 150 * 1024 * 1024;
const ISARET = 'geri-yukleme-suruyor.json';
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

function oku(b, kok = dizin()) {
  const yol = path.join(kok, dosyaAdi(b));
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

// Belgeleri teker teker verir; hepsi birden belleğe alınmaz.
function* yedekParcalari(belgeler, kok) {
  let boyut = 0;
  for (const b of belgeler) {
    boyut += b.boyut;
    if (boyut > YEDEK_SINIR) throw new Error('Belge yedeği 150 MB sınırını aşıyor');
    yield { id: b.id, veri: oku(b, kok).toString('base64') };
  }
}
const yedekle = (belgeler) => [...yedekParcalari(belgeler)];

// Yedek işçide sürerken silinen belge yedekten düşmesin: belgeler yedek başlarken sabitlenir. Dosya kopyalanmaz,
// aynı dosyaya ikinci bir ad verilir (bağlantı desteklemeyen diskte kopyalanır); içerik işçide okunur.
const SABIT_ON = '.yedek-';
async function sabitle() {
  const belgeKayitlari = db.prepare('SELECT * FROM belgeler').all();
  if (belgeKayitlari.reduce((n, b) => n + b.boyut, 0) > YEDEK_SINIR) throw new Error('Belge yedeği 150 MB sınırını aşıyor');
  if (!belgeKayitlari.length) return { belgeKayitlari, belgeDizini: null };
  const kok = dizin();
  const belgeDizini = path.join(kok, SABIT_ON + crypto.randomUUID());
  fs.mkdirSync(belgeDizini, { recursive: true, mode: 0o700 });
  const varMi = db.prepare('SELECT 1 FROM belgeler WHERE id = ?');
  const kalan = [];
  try {
    for (const [i, b] of belgeKayitlari.entries()) {
      if (i && i % 100 === 0) await sonrakiTur();
      const ad = dosyaAdi(b);
      try {
        try {
          fs.linkSync(path.join(kok, ad), path.join(belgeDizini, ad));
        } catch (err) {
          if (err.code === 'ENOENT') throw err;
          fs.copyFileSync(path.join(kok, ad), path.join(belgeDizini, ad));
        }
      } catch (err) {
        if (err.code === 'ENOENT' && !varMi.get(b.id)) continue; // sabitleme sürerken silindi
        throw err.code === 'ENOENT' ? new Error('Belge dosyası bulunamadı veya geçersiz') : err;
      }
      kalan.push(b);
    }
  } catch (err) {
    sabitiBirak(belgeDizini);
    throw err;
  }
  return { belgeKayitlari: kalan, belgeDizini };
}
function sabitiBirak(belgeDizini) {
  try {
    if (belgeDizini) fs.rmSync(belgeDizini, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
  } catch { /* sabitKalintilariSil sonra kaldırır */ }
}
// Yedek sürerken program kapandıysa kalan adlar, silinmiş bir belgeyi diskte tutmasın
function sabitKalintilariSil() {
  let adlar;
  try {
    adlar = fs.readdirSync(dizin());
  } catch {
    return;
  }
  for (const ad of adlar) {
    if (!ad.startsWith(SABIT_ON)) continue;
    const yol = path.join(dizin(), ad);
    if (Date.now() - (fs.statSync(yol, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 3 * 60 * 60 * 1000) sabitiBirak(yol);
  }
}

function yuklemeyeHazirla(tablolar, dosyalar) {
  const belgeler = tablolar.belgeler || [];
  const kaynak = new Map();
  let boyut = 0;
  if (!listeMi(dosyalar)) {
    // Harici dosyalar ayrica yedeklendiyse kimlik ve hash dogrulamasi okuma aninda yapilir.
    if (dosyalar === undefined) return null;
    throw new Error('Belge yedek listesi geçersiz');
  }
  if (dosyalar.length !== belgeler.length) throw new Error('Yedekte belge dosyası eksik');
  const kayitlar = new Map(belgeler.map((b) => [b.id, b]));
  let sira = -1;
  for (const d of dosyalar) {
    const no = ++sira;
    if (!Number.isSafeInteger(d?.id) || typeof d.veri !== 'string' || kaynak.has(d.id) || d.veri.length > Math.ceil(SINIR / 3) * 4) {
      throw new Error('Yedekte geçersiz belge dosyası');
    }
    const veri = Buffer.from(d.veri, 'base64');
    boyut += veri.length;
    if (boyut > YEDEK_SINIR) throw new Error('Belge yedeği 150 MB sınırını aşıyor');
    const kayit = kayitlar.get(d.id);
    // Dosyadan okunan büyük yedekte belge bellekte tutulmaz, yerine konurken yeniden okunur.
    kaynak.set(d.id, { dogru: Boolean(kayit) && dogruDosya(kayit, veri),
      al: Array.isArray(dosyalar) ? () => veri : () => Buffer.from(dosyalar.oku(no).veri, 'base64') });
  }
  for (const b of belgeler) {
    dosyaAdi(b);
    if (!kaynak.get(b.id)?.dogru) throw new Error('Yedekteki belge kaydı dosyayla eşleşmiyor');
  }
  return () => {
    // İşaret, bilgisayar tam bu sırada kapanırsa eski belgelerin açılışta geri konmasını sağlar (yarimKalaniOnar).
    fs.mkdirSync(dizin(), { recursive: true, mode: 0o700 });
    const isaret = path.join(dizin(), ISARET);
    const adlar = belgeler.map(dosyaAdi);
    fs.writeFileSync(isaret, JSON.stringify(adlar), { mode: 0o600 });
    let onceki;
    try {
      onceki = kaldir(belgeler);
    } catch (err) {
      fs.rmSync(isaret, { force: true });
      throw err;
    }
    const geriAl = () => {
      for (const ad of adlar) fs.rmSync(path.join(dizin(), ad), { force: true });
      onceki.geriAl();
      fs.rmSync(isaret, { force: true });
    };
    try {
      for (const b of belgeler) yaz(b, kaynak.get(b.id).al());
    } catch (err) {
      geriAl();
      throw err;
    }
    return { geriAl, tamamla: () => {
      onceki.tamamla();
      fs.rmSync(isaret, { force: true });
    } };
  };
}

// Geri yükleme elektrik kesintisi ya da kapanmayla yarıda kaldıysa veritabanı kendiliğinden eski haline döner;
// belge dosyaları da kayıtlara bakılarak aynı hale getirilir. Açılışta çalışır; işaret yoksa hiçbir şey yapmaz.
function yarimKalaniOnar() {
  const kok = dizin();
  const isaret = path.join(kok, ISARET);
  let adlar;
  try {
    adlar = JSON.parse(fs.readFileSync(isaret, 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') fs.rmSync(isaret, { force: true }); // işaret yarım yazıldı: dosyalara dokunulmamıştı
    return 0;
  }
  const girdiler = fs.readdirSync(kok);
  const uyuyor = (b, ad, dosya = ad) => {
    try {
      return Boolean(b) && dosyaAdi(b) === ad && dogruDosya(b, fs.readFileSync(path.join(kok, dosya)));
    } catch {
      return false;
    }
  };
  let onarilan = 0;
  for (const ad of adlar.filter((x) => /^\d+\.(?:jpg|png|pdf)$/.test(x))) {
    const yol = path.join(kok, ad);
    const eskiler = girdiler.filter((g) => g.startsWith(ad + '.') && g.endsWith('.sil'));
    const b = db.prepare('SELECT * FROM belgeler WHERE id = ?').get(Number.parseInt(ad, 10));
    if (uyuyor(b, ad)) {
      for (const eski of eskiler) fs.rmSync(path.join(kok, eski), { force: true });
    } else if (eskiler.length) {
      fs.rmSync(yol, { force: true });
      fs.renameSync(path.join(kok, eskiler.find((g) => uyuyor(b, ad, g)) || eskiler[0]), yol);
      onarilan++;
    } else if (!b || dosyaAdi(b) !== ad) fs.rmSync(yol, { force: true });
  }
  fs.rmSync(isaret, { force: true });
  return onarilan;
}

module.exports = { SINIR, BELGE_AYARI, mimeOku, sha, oku, yaz, kaldir, yedekle, yedekParcalari, sabitle, sabitiBirak, sabitKalintilariSil, yuklemeyeHazirla, yarimKalaniOnar,
  yedegeDahilMi: () => ayarOku(BELGE_AYARI) === '1' };
