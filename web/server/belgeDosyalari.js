const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { ayarOku, db, dbContext } = require('./db');
const { setImmediate: sonrakiTur } = require('node:timers/promises');
const { listeMi, adimlariYurut, icerikOkuyucu, sinirlar } = require('./yedekAkisi');

const TUR = { 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' };
const SINIR = 10 * 1024 * 1024;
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

// Belgeleri teker teker verir; hepsi birden belleğe alınmaz. Silinmiş, kilitli ya da bozuk dosya yedeği düşürmez:
// belgenin numarası disarida listesine eklenir. sabit: sabitle() sonucu.
function* yedekParcalari(belgeler, disarida = [], sabit = null) {
  for (const b of belgeler) {
    let veri;
    try {
      veri = sabitiOku(b, sabit);
    } catch {
      disarida.push(b.id);
      continue;
    }
    yield { id: b.id, veri: veri.toString('base64') };
  }
}
// Sabit adı yoksa ya da okunamıyorsa belgenin kendi dosyasına bakılır
function sabitiOku(b, sabit) {
  if (sabit?.belgeDizini) {
    try {
      return oku(b, sabit.belgeDizini);
    } catch { /* asıl dosyaya bakılır */ }
  }
  return oku(b, sabit?.kok);
}
// İçeriği okumadan ayırır: [yerinde duran ve boyutu kaydıyla aynı olan belgeler, ötekilerin numaraları]
function dosyasinaGore(belgeler, sabit = null) {
  const kokler = [sabit?.belgeDizini, sabit?.kok || dizin()].filter(Boolean);
  const yerinde = (b) => kokler.some((kok) => {
    try {
      const durum = fs.lstatSync(path.join(kok, dosyaAdi(b)));
      return durum.isFile() && durum.size === b.boyut;
    } catch {
      return false;
    }
  });
  const olan = belgeler.filter(yerinde);
  const idler = new Set(olan.map((b) => b.id));
  return [olan, belgeler.filter((b) => !idler.has(b.id)).map((b) => b.id)];
}

// Yedek işçide sürerken silinen belge yedekten düşmesin: belgeler yedek başlarken sabitlenir. Dosya kopyalanmaz,
// aynı dosyaya ikinci bir ad verilir (bağlantı desteklemeyen diskte kopyalanır); içerik işçide okunur.
// Sabitlenemeyen belge yedeği durdurmaz: işçi onu kendi yerinden okur, orada da yoksa eksik diye sayar.
const SABIT_ON = '.yedek-';
async function sabitle() {
  const belgeKayitlari = db.prepare('SELECT * FROM belgeler').all();
  const kok = dizin();
  if (!belgeKayitlari.length) return { belgeKayitlari, belgeDizini: null, kok };
  const belgeDizini = path.join(kok, SABIT_ON + crypto.randomUUID());
  try {
    fs.mkdirSync(belgeDizini, { recursive: true, mode: 0o700 });
  } catch {
    return { belgeKayitlari, belgeDizini: null, kok };
  }
  const varMi = db.prepare('SELECT 1 FROM belgeler WHERE id = ?');
  const kalan = [];
  let bas = performance.now();
  for (const b of belgeKayitlari) {
    if (performance.now() - bas > 10) {
      await sonrakiTur();
      bas = performance.now();
    }
    try {
      const ad = dosyaAdi(b);
      try {
        fs.linkSync(path.join(kok, ad), path.join(belgeDizini, ad));
      } catch (err) {
        if (err.code === 'ENOENT') throw err;
        // Kopya, veritabanının da durduğu diski doldurmasın
        if (sinirlar.bosAlan(kok) > b.boyut + sinirlar.payAlan) await fs.promises.copyFile(path.join(kok, ad), path.join(belgeDizini, ad));
      }
    } catch (err) {
      if (err.code === 'ENOENT' && !varMi.get(b.id)) continue; // sabitleme sürerken silindi
    }
    kalan.push(b);
  }
  return { belgeKayitlari: kalan, belgeDizini, kok };
}
// Binlerce ad silinirken kasalar beklemesin diye eşzamansızdır. Silinemeyeni sabitKalintilariSil sonra kaldırır.
async function sabitiBirak(belgeDizini) {
  if (belgeDizini) await fs.promises.rm(belgeDizini, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 }).catch(() => {});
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
    if (Date.now() - (fs.statSync(yol, { throwIfNoEntry: false })?.mtimeMs ?? Date.now()) > 3 * 60 * 60 * 1000) void sabitiBirak(yol);
  }
}

// Geri yüklemeden önce doğrular; dönen işlev belgeleri yerine koyar ({ geriAl, tamamla }).
// disarida: yedek alınırken okunamadığı için yedekte bulunmayan belgelerin numaraları; diskteki dosyalarına dokunulmaz.
// parcali: üç adım da olay döngüsüne sıra vererek yürür ve söz (promise) döner.
const yuklemeyeHazirla = (tablolar, dosyalar, { disarida = [], parcali = false } = {}) =>
  adimlariYurut(hazirlamaAdimlari(tablolar, dosyalar, disarida, parcali), parcali);

function* hazirlamaAdimlari(tablolar, dosyalar, disarida, parcali) {
  const belgeler = tablolar.belgeler || [];
  const kaynak = new Map();
  if (!listeMi(dosyalar)) {
    // Harici dosyalar ayrica yedeklendiyse kimlik ve hash dogrulamasi okuma aninda yapilir.
    if (dosyalar === undefined) return null;
    throw new Error('Belge yedek listesi geçersiz');
  }
  const eksik = new Set(Array.isArray(disarida) ? disarida : [null]);
  const kayitlar = new Map(belgeler.map((b) => [b.id, b]));
  if ([...eksik].some((id) => !kayitlar.has(id))) throw new Error('Belge yedek listesi geçersiz');
  if (dosyalar.length + eksik.size !== belgeler.length) throw new Error('Yedekte belge dosyası eksik');
  let sira = -1;
  for (const d of dosyalar) {
    const no = ++sira;
    if (!Number.isSafeInteger(d?.id) || typeof d.veri !== 'string' || kaynak.has(d.id) || eksik.has(d.id) || d.veri.length > Math.ceil(SINIR / 3) * 4) {
      throw new Error('Yedekte geçersiz belge dosyası');
    }
    const veri = Buffer.from(d.veri, 'base64');
    const kayit = kayitlar.get(d.id);
    // Belge bellekte tutulmaz, yerine konurken yeniden okunur.
    kaynak.set(d.id, { dogru: Boolean(kayit) && dogruDosya(kayit, veri), al: icerikOkuyucu(dosyalar, no) });
    yield;
  }
  const yazilacak = belgeler.filter((b) => !eksik.has(b.id));
  for (const b of yazilacak) {
    dosyaAdi(b);
    if (!kaynak.get(b.id)?.dogru) throw new Error('Yedekteki belge kaydı dosyayla eşleşmiyor');
  }
  return () => adimlariYurut(yerlestirmeAdimlari(yazilacak, (b) => kaynak.get(b.id).al(), parcali), parcali);
}

// Önce bütün belgeler ayrı bir klasöre yazılır, sonra ad değiştirilerek yerlerine konur: yer yetmezse ya da bir belge
// okunamazsa mevcut dosyalara hiç dokunulmamış olur.
function* yerlestirmeAdimlari(belgeler, al, parcali) {
  const kok = dizin();
  const hazirlik = path.join(kok, SABIT_ON + 'geri-' + crypto.randomUUID());
  const isaret = path.join(kok, ISARET);
  const degisen = []; // [yeni dosya, kenara alınan eskisi ya da null]
  const geriAl = () => {
    for (const [yol, eski] of degisen.splice(0).reverse()) {
      fs.rmSync(yol, { force: true });
      if (eski) fs.renameSync(eski, yol);
    }
    fs.rmSync(isaret, { force: true });
    void sabitiBirak(hazirlik);
  };
  fs.mkdirSync(hazirlik, { recursive: true, mode: 0o700 });
  try {
    for (const b of belgeler) {
      fs.writeFileSync(path.join(hazirlik, dosyaAdi(b)), al(b), { mode: 0o600, flag: 'wx' });
      yield;
    }
    // İşaret, bilgisayar tam bu sırada kapanırsa eski belgelerin açılışta geri konmasını sağlar (yarimKalaniOnar).
    fs.writeFileSync(isaret, JSON.stringify(belgeler.map(dosyaAdi)), { mode: 0o600 });
    for (const b of belgeler) {
      const yol = path.join(kok, dosyaAdi(b));
      let eski = yol + '.' + crypto.randomUUID() + '.sil';
      try {
        fs.renameSync(yol, eski);
      } catch (err) {
        if (err.code !== 'ENOENT') throw err;
        eski = null;
      }
      degisen.push([yol, eski]);
      fs.renameSync(path.join(hazirlik, dosyaAdi(b)), yol);
      yield;
    }
  } catch (err) {
    geriAl();
    throw err;
  }
  try {
    fs.rmdirSync(hazirlik);
  } catch { /* sabitKalintilariSil sonra kaldırır */ }
  function* tamamlamaAdimlari() {
    for (const [, eski] of degisen) {
      if (eski) fs.rmSync(eski, { force: true });
      yield;
    }
    fs.rmSync(isaret, { force: true });
  }
  return { geriAl, tamamla: () => adimlariYurut(tamamlamaAdimlari(), parcali) };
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

module.exports = { SINIR, BELGE_AYARI, mimeOku, sha, oku, yaz, kaldir, yedekParcalari, dosyasinaGore, sabitle, sabitiBirak, sabitKalintilariSil, yuklemeyeHazirla, yarimKalaniOnar,
  yedegeDahilMi: () => ayarOku(BELGE_AYARI) === '1' };
