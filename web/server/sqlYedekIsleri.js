// SQL Server yedeğini veri taşıma akışına bağlar: işçide çalışan okuma işleri (agirIs.js) ve
// tarayıcıdan yüklenen yedeklerin geçici dosyaları. Okuyucunun kendisi sqlYedekOkuyucu.js'tedir.
const fs = require('fs');
const os = require('os');
const path = require('path');

const UZANTILAR = new Set(['bak', 'mdf', 'ndf', 'trn']);
const ONIZLEME_SATIR = 5;
const EN_COK_METIN = 65534; // hücre başına bayt; daha uzunu aktarılan alanlara zaten sığmaz
const ONEK = 'eczam-sqlyukleme-';
const GECICI_OMUR = 2 * 60 * 60 * 1000;

const uzantisi = (ad) => path.extname(String(ad || '')).slice(1).toLowerCase();
const yedekUzantisiMi = (ad) => UZANTILAR.has(uzantisi(ad));

// Dosyanın başına bakar: { tur: 'bak' | 'mdf' | 'sikisik', takim, parca, dosyaNo } ya da null.
// 'sikisik': MSSQLBAK kabı ama ilk bloğu açılamadı (şifreli, bilinmeyen yöntem ya da başı bozuk).
function kimlik(b) {
  if (b.length < 160) return null;
  const imza = b.toString('latin1', 0, 8);
  if (imza === 'MSSQLBAK') {
    const acik = require('./sqlYedekSikisik').ilkBlok(b);
    return acik ? { ...kimlik(acik), sikisik: true } : { tur: 'sikisik' };
  }
  if (imza.startsWith('TAPE')) {
    const s = b.readUInt16LE(8);
    if (s + 50 <= b.length && b.toString('latin1', s, s + 4) === 'RAID') return { tur: 'bak', takim: b.toString('hex', s + 22, s + 38), parca: b.readUInt16LE(s + 42) };
    return { tur: 'bak', takim: null, parca: 1 };
  }
  if (b[0] === 1 && b[1] === 15 && b.readUInt32LE(32) === 0 && b.readUInt16LE(36)) return { tur: 'mdf', dosyaNo: b.readUInt16LE(36) };
  return null;
}
function dosyaKimligi(yol) {
  let fd;
  try {
    fd = fs.openSync(yol, 'r');
    const b = Buffer.alloc(4096); // sıkıştırılmış yedeğin ilk bloğu 512 baytı aşar
    return kimlik(b.subarray(0, fs.readSync(fd, b, 0, 4096, 0)));
  } catch {
    return null;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

// ---- İşçide çalışan işler ----
// Kodlu hata işçiden ana sürece kodla geçer (agirIs.js); yerelKaynak.yedekHatasi onu yeniden açar.
function listele({ yollar }) {
  try {
    return listeleIc(yollar);
  } catch (err) {
    if (err.sunucuIle) err.code = 'SUNUCU_ILE';
    throw err;
  }
}
function listeleIc(yollar) {
  const { yedekle } = require('./sqlYedekOkuyucu');
  const { TUR_ADI } = require('./sqlYedekDeger');
  return yedekle(yollar, {}, (y) => {
    const uyarilar = [];
    let sunucuIle = false;
    let okunamayan = 0;
    const tablolar = y.tablolar().map((t) => {
      const s = { sema: t.sema, tablo: t.ad, satir: t.satir, basliklar: t.sutunlar, satirlar: [], onizleme_hatasi: false };
      try {
        const tanim = y.tanim(t.sema, t.ad);
        s.turler = tanim.sutunlar.map((c) => TUR_ADI.get(c.tur) || '');
        s.satirlar = [...y.satirlar(tanim, { sinir: ONIZLEME_SATIR, enCokMetin: 400 })];
      } catch (err) {
        s.onizleme_hatasi = true;
        if (err.sunucuIle) sunucuIle = true;
        if (++okunamayan <= 5) uyarilar.push(`${t.sema}.${t.ad}: ${err.constructor === Error ? err.message : 'okunamadı'}`);
      }
      return s;
    });
    if (okunamayan > 5) uyarilar.push(`${okunamayan - 5} tablo daha okunamadı.`);
    return { veritabani: y.veritabani, tarih: y.tarih, kayit: y.kayit(), tablolar, sunucuIle, uyarilar: [...y.uyarilar, ...uyarilar] };
  });
}

// disk: bütün satırlar bu dosyaya yazılır (en çok diskSatir), bellekte ilk enCokSatir satır kalır.
function tabloOku({ yollar, kayit, sema, tablo, enCokSatir, enCokBayt, disk = null, diskSatir = 0 }) {
  const { yedekle } = require('./sqlYedekOkuyucu');
  const { TUR_ADI } = require('./sqlYedekDeger');
  return yedekle(yollar, { kayitli: kayit }, (y) => {
    const t = y.tanim(sema, tablo);
    const satirlar = [];
    let bayt = 0;
    let fazla = false;
    let okunan = 0;
    const yazici = disk ? require('./tabloDisk').yazici(disk) : null;
    let dosya;
    try {
      for (const s of y.satirlar(t, { enCokMetin: EN_COK_METIN })) {
        if (okunan >= (yazici ? diskSatir : enCokSatir)) { fazla = true; break; }
        okunan++;
        if (yazici) yazici.yaz(s);
        if (satirlar.length >= enCokSatir) continue;
        for (const h of s) bayt += 16 + (h === null ? 8 : 2 * h.length);
        if (bayt > enCokBayt) throw new Error('Tablo bellek sınırını aşıyor; bu tabloyu eski programdan Excel\'e aktarıp parçalar hâlinde yükleyin.');
        satirlar.push(s);
      }
    } finally {
      dosya = yazici?.bitir() || null;
    }
    const bildirilen = t.kumeler.reduce((n, k) => n + Math.max(0, k.satir || 0), 0);
    return {
      basliklar: t.sutunlar.map((s) => s.ad), turler: t.sutunlar.map((s) => TUR_ADI.get(s.tur) || ''), satirlar,
      satir: fazla ? Math.max(bildirilen, okunan + 1) : okunan,
      ...(dosya && { disk: dosya }),
      uyarilar: y.okumaUyarilari(t, fazla ? null : okunan)
    };
  });
}

// ---- Yüklenen yedeklerin geçici dosyaları ----
const canli = new Set();
process.once('exit', () => { for (const k of canli) fs.rmSync(k, { recursive: true, force: true }); });

// Program aniden kapandıysa kalan eski klasörler (içinde müşteri bilgisi olabilir) ilk yüklemede silinir.
let supuruldu = false;
function eskileriSil() {
  if (supuruldu) return;
  supuruldu = true;
  try {
    for (const ad of fs.readdirSync(os.tmpdir())) {
      if (!ad.startsWith(ONEK)) continue;
      const yol = path.join(os.tmpdir(), ad);
      if (!canli.has(yol) && Date.now() - fs.statSync(yol).mtimeMs > GECICI_OMUR) fs.rmSync(yol, { recursive: true, force: true });
    }
  } catch { /* silinemeyen klasör sonraki açılışta yeniden denenir */ }
}
function geciciAc() {
  eskileriSil();
  const klasor = fs.mkdtempSync(path.join(os.tmpdir(), ONEK));
  canli.add(klasor);
  return path.join(klasor, 'yedek.dat');
}
function geciciSil(yol) {
  const klasor = path.dirname(yol);
  if (!canli.has(klasor)) return;
  try {
    fs.rmSync(klasor, { recursive: true, force: true, maxRetries: 3 });
    canli.delete(klasor);
  } catch { /* işçi dosyayı bırakınca ya da program kapanırken silinir */ }
}

// İstek gövdesini belleğe almadan geçici dosyaya yazar; sınır aşılırsa null
async function govdeyiYaz(req, sinir) {
  if (Number(req.headers['content-length'] || 0) > sinir) return null;
  const yol = geciciAc();
  let boy = 0;
  try {
    const f = await fs.promises.open(yol, 'wx', 0o600);
    try {
      for await (const parca of req) {
        boy += parca.length;
        if (boy > sinir) break;
        await f.writeFile(parca);
      }
    } finally {
      await f.close();
    }
  } catch (err) {
    geciciSil(yol);
    throw err;
  }
  if (boy > sinir) {
    geciciSil(yol);
    return null;
  }
  return { yol, boy };
}

module.exports = { yedekUzantisiMi, uzantisi, kimlik, dosyaKimligi, listele, tabloOku, geciciAc, geciciSil, govdeyiYaz };
