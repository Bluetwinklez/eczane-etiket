// Fatura paketi 16 (şartname 5, 6, 13, 19, 30, 36, 40): özgün belge saklama ve PDF metin katmanı.
// Özgün dosya (PDF, fotoğraf, e-Fatura XML/ZIP) baytı değiştirilmeden, işlenmiş sayfa görsellerinden ayrı
// "fatura-ozgun/s<şube>/<sha256>.<uzantı>" altında saklanır. Dosya adı yalnız içerik özetinden ve sabit
// uzantı listesinden kurulur; kullanıcının verdiği ad yalnız görünen addır, yol olarak kullanılmaz.
// Okurken boyut ve SHA-256 yeniden denetlenir; tutmayan dosya sessizce verilmez.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash, randomUUID } = require('node:crypto');
const { db, dbContext } = require('./db');
const { listeMi, adimlariYurut, icerikOkuyucu } = require('./yedekAkisi');

const MB = 1024 * 1024;
const TURLER = {
  pdf: { mime: 'application/pdf', sinir: 10 * MB },
  jpg: { mime: 'image/jpeg', sinir: 10 * MB },
  png: { mime: 'image/png', sinir: 10 * MB },
  webp: { mime: 'image/webp', sinir: 10 * MB },
  xml: { mime: 'application/xml', sinir: 20 * MB },
  zip: { mime: 'application/zip', sinir: 20 * MB }
};
// Fotoğraf/PDF yüklemesiyle gelen özgün dosyalar: en çok 3 dosya, toplam 10 MB
const YUKLEME_ADET = 3;
const YUKLEME_TOPLAM = 10 * MB;
const PDF_SAYFA_SINIRI = 300;
const PDF_OGE_SINIRI = 200000;
const METIN_KATMANI_SINIRI = 3 * MB;
// Bir sayfada en az bu kadar görünür karakter varsa sayfanın metin katmanı kullanılabilir sayılır
const SAYFA_METIN_ESIGI = 16;
const PAKET_TOPLAM_SINIRI = 200 * MB;
const PAKET_ADET_SINIRI = 5000;
// Rol yetkileri sunucuda uygulanır. Kasiyer fatura ve maliyet göremez.
const OZGUN_YETKILERI = { indir: ['admin', 'eczaci'], pakete_ekle: ['admin'] };

class BelgeHatasi extends Error {
  constructor(mesaj, status, kod) {
    super(mesaj);
    this.status = status;
    this.kod = kod;
  }
}

const ozet = (veri) => createHash('sha256').update(veri).digest('hex');

function ozgunYetkiliMi(user, islem) {
  const { rolUygunMu } = require('./auth');
  return rolUygunMu(user, OZGUN_YETKILERI[islem] || []);
}

// İçerikten tür (uzantı veya ad değil): bilinmeyen içerik kabul edilmez
function turBul(veri) {
  if (!Buffer.isBuffer(veri) || veri.length < 4) return null;
  if (veri.subarray(0, 5).equals(Buffer.from('%PDF-'))) return 'pdf';
  if (veri[0] === 0xff && veri[1] === 0xd8 && veri[2] === 0xff) return 'jpg';
  if (veri.length >= 8 && veri.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'png';
  if (veri.length >= 12 && veri.subarray(0, 4).toString('latin1') === 'RIFF' && veri.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (veri.subarray(0, 4).equals(Buffer.from([0x50, 0x4b, 0x03, 0x04]))) return 'zip';
  // trimStart UTF-8 BOM'u da atar
  const bas = veri.subarray(0, 512).toString('utf8').trimStart();
  if (bas.startsWith('<') && /^<(\?xml|[A-Za-z_][\w.-]*:?[\w.-]*[\s>/])/.test(bas)) return 'xml';
  return null;
}

// Görünen ad: yalnız son parça, denetim ve yol karakterleri olmadan. Dosya sistemi yolu olarak kullanılmaz.
function guvenliAd(ad, uzanti) {
  let temiz = typeof ad === 'string' ? ad.normalize('NFC') : '';
  temiz = [...temiz.split(/[\\/]/).pop()].filter((h) => h.charCodeAt(0) >= 32 && h.charCodeAt(0) !== 127).join('');
  temiz = temiz.replace(/[<>:"|?*]/g, '').replace(/^\.+/, '').trim().slice(0, 120);
  if (!temiz) temiz = `belge.${uzanti}`;
  return temiz;
}

function kokDizin() {
  if (process.env.ECZAM_DEMO === '1' && dbContext.getStore()) {
    const { file } = dbContext.getStore().prepare("SELECT file FROM pragma_database_list WHERE name = 'main'").get();
    return path.join(path.dirname(file), 'fatura-ozgun', path.basename(file));
  }
  if (process.env.ECZAM_FATURA_OZGUN_DIZINI) return path.resolve(process.env.ECZAM_FATURA_OZGUN_DIZINI);
  const dbYolu = process.env.ECZANEM_DB_PATH;
  if (dbYolu === ':memory:') return path.join(os.tmpdir(), 'eczam-fatura-ozgun-' + process.pid);
  return path.join(dbYolu ? path.dirname(path.resolve(dbYolu)) : path.join(__dirname, '..', 'data'), 'fatura-ozgun');
}

// Yol yalnız doğrulanmış şube numarası, 64 haneli onaltılık özet ve sabit uzantıdan kurulur.
function dosyaYolu(subeId, sha256, uzanti) {
  if (!Number.isSafeInteger(subeId) || subeId < 1 || !/^[0-9a-f]{64}$/.test(String(sha256)) || !Object.hasOwn(TURLER, uzanti)) {
    throw new BelgeHatasi('Geçersiz özgün belge bilgisi', 400, 'ozgun_gecersiz');
  }
  const kok = kokDizin();
  const yol = path.join(kok, `s${subeId}`, `${sha256}.${uzanti}`);
  const goreli = path.relative(kok, yol);
  if (!goreli || goreli.startsWith('..') || path.isAbsolute(goreli)) throw new BelgeHatasi('Geçersiz özgün belge yolu', 400, 'ozgun_gecersiz');
  return yol;
}

function dosyaGecerliMi(yol, boyut, sha256) {
  try {
    const durum = fs.lstatSync(yol);
    if (!durum.isFile() || durum.size !== boyut) return false;
    return ozet(fs.readFileSync(yol)) === sha256;
  } catch (err) {
    if (err.code === 'ENOENT') return false;
    throw err;
  }
}

// İçerik adresli yazma: aynı içerik zaten doğru biçimde varsa yeniden yazılmaz; varsa üzerine yazılmaz.
function dosyaYaz(subeId, veri, uzanti) {
  const sha256 = ozet(veri);
  const yol = dosyaYolu(subeId, sha256, uzanti);
  if (dosyaGecerliMi(yol, veri.length, sha256)) return { sha256, yol, yeni: false };
  fs.mkdirSync(path.dirname(yol), { recursive: true, mode: 0o700 });
  const gecici = `${yol}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(gecici, veri, { mode: 0o600, flag: 'wx' });
    fs.renameSync(gecici, yol);
  } catch (err) {
    fs.rmSync(gecici, { force: true });
    throw err;
  }
  return { sha256, yol, yeni: true };
}

function dosyaOku(kayit) {
  const yol = dosyaYolu(kayit.sube_id, kayit.sha256, kayit.uzanti);
  let durum;
  try {
    durum = fs.lstatSync(yol);
  } catch (err) {
    if (err.code === 'ENOENT') throw new BelgeHatasi('Özgün belge dosyası bulunamadı.', 404, 'ozgun_yok');
    throw err;
  }
  if (!durum.isFile() || durum.size !== kayit.boyut) throw new BelgeHatasi('Özgün belge dosyası kayıttaki boyutla eşleşmiyor.', 409, 'ozgun_bozuk');
  const veri = fs.readFileSync(yol);
  if (ozet(veri) !== kayit.sha256) throw new BelgeHatasi('Özgün belge dosyası kayıttaki özetle eşleşmiyor.', 409, 'ozgun_bozuk');
  return veri;
}

// ---- PDF metin katmanı (ağır okuma işçisinde: agirIs 'pdfMetin') ----
let pdfjs;
const y1 = (n) => Math.round(n * 10) / 10;
async function pdfMetniCikar(girdi) {
  pdfjs ??= await import('pdfjs-dist/legacy/build/pdf.mjs');
  // Kopya: PDF.js veriyi kendi tamponuna aktarır, çağıranın tamponu bozulmasın
  const yukleme = pdfjs.getDocument({
    data: new Uint8Array(girdi), isEvalSupported: false, useSystemFonts: false, disableFontFace: true,
    stopAtErrors: true, verbosity: 0
  });
  try {
    let belge;
    try {
      belge = await yukleme.promise;
    } catch (err) {
      return { durum: err?.name === 'PasswordException' ? 'parolali' : 'bozuk' };
    }
    const sayfaSayisi = belge.numPages;
    if (!Number.isInteger(sayfaSayisi) || sayfaSayisi < 1) return { durum: 'bozuk' };
    if (sayfaSayisi > PDF_SAYFA_SINIRI) return { durum: 'sinir', sayfa_sayisi: sayfaSayisi };
    const sayfalar = [];
    let oge = 0;
    for (let n = 1; n <= sayfaSayisi; n++) {
      let sayfa;
      let icerik;
      try {
        sayfa = await belge.getPage(n);
        icerik = await sayfa.getTextContent();
      } catch {
        return { durum: 'bozuk', sayfa: n, sayfa_sayisi: sayfaSayisi };
      }
      const [, , genislik, yukseklik] = sayfa.view;
      const ogeler = [];
      let karakter = 0;
      for (const o of icerik.items) {
        const m = typeof o.str === 'string' ? o.str : '';
        if (!m.trim()) continue;
        const [, , c, d, e, f] = o.transform;
        const h = o.height || Math.hypot(c, d) || 1;
        ogeler.push({ m, x: y1(e), y: y1(yukseklik - f - h), g: y1(o.width || 0), h: y1(h) });
        karakter += m.replace(/\s/g, '').length;
      }
      oge += ogeler.length;
      if (oge > PDF_OGE_SINIRI) return { durum: 'sinir', sayfa_sayisi: sayfaSayisi };
      sayfalar.push({ n, genislik: y1(genislik), yukseklik: y1(yukseklik), karakter, metinli: karakter >= SAYFA_METIN_ESIGI, ogeler });
      sayfa.cleanup();
    }
    const metinli = sayfalar.filter((s) => s.metinli).length;
    const metinDurumu = metinli === sayfalar.length ? 'metinli' : metinli === 0 ? 'metinsiz' : 'karma';
    return {
      durum: 'tamam', sayfa_sayisi: sayfaSayisi, metin_durumu: metinDurumu,
      // Metin katmanı yalnız bütün sayfalarda varsa okunur; taranmış ya da karma belge OCR yoluna gider.
      okuma_yolu: metinDurumu === 'metinli' ? 'pdf_metin' : 'ocr',
      metinsiz_sayfalar: sayfalar.filter((s) => !s.metinli).map((s) => s.n),
      sayfalar
    };
  } finally {
    await yukleme.destroy().catch(() => {});
  }
}

const PDF_HATALARI = {
  parolali: [422, 'pdf_parolali', 'PDF parola korumalı. Parolasız bir kopya yükleyin; belge kaydedilmedi.'],
  bozuk: [422, 'pdf_bozuk', 'PDF bozuk ya da okunamıyor; belge kaydedilmedi. Dosyayı yeniden indirip deneyin.'],
  sinir: [413, 'pdf_sinir', `PDF çok büyük (en çok ${PDF_SAYFA_SINIRI} sayfa ve ${PDF_OGE_SINIRI.toLocaleString('tr-TR')} metin parçası); belge kaydedilmedi.`]
};
function pdfHatasi(sonuc) {
  const h = PDF_HATALARI[sonuc?.durum];
  return h ? { status: h[0], kod: h[1], error: h[2] + (sonuc.sayfa ? ` (sayfa ${sonuc.sayfa})` : '') } : null;
}

// Ağır PDF okuması işçide yürür; hatalı ya da parolalı belge açık sonuçla döner.
async function pdfOku(veri) {
  return require('./agirIs').calistir('pdfMetin', { veri });
}

// Sayfa öğelerinden satırlar (yukarıdan aşağı, soldan sağa)
function satirlar(sayfa) {
  const ogeler = [...sayfa.ogeler].sort((a, b) => a.y - b.y || a.x - b.x);
  const sonuc = [];
  for (const o of ogeler) {
    const son = sonuc.at(-1);
    if (son && Math.abs(son.y - o.y) <= Math.max(2, Math.min(son.h, o.h) * 0.5)) son.ogeler.push(o);
    else sonuc.push({ y: o.y, h: o.h, ogeler: [o] });
  }
  for (const s of sonuc) s.ogeler.sort((a, b) => a.x - b.x);
  return sonuc;
}

// Yakın öğeler tek hücre olur; sütun boşlukları hücreleri ayırır
function hucreler(satir) {
  const liste = [];
  for (const o of satir.ogeler) {
    const son = liste.at(-1);
    if (son && o.x - son.x1 <= Math.max(1.5, o.h * 0.8)) {
      son.m += (o.x - son.x1 > o.h * 0.1 ? ' ' : '') + o.m;
      son.x1 = Math.max(son.x1, o.x + o.g);
    } else liste.push({ m: o.m, x0: o.x, x1: o.x + o.g });
  }
  for (const h of liste) h.m = h.m.replace(/\s+/g, ' ').trim();
  return liste.filter((h) => h.m);
}

// Fatura metin çözücüsüne giden metin: sayfa başlıklı, satır satır
function metinOlustur(sayfalar) {
  return sayfalar.map((s) => [`--- SAYFA ${s.n} ---`, ...satirlar(s).map((st) => hucreler(st).map((h) => h.m).join('  '))].join('\n')).join('\n');
}

// Saklanan metin katmanı: sayfa, konum ve metin. Çok büyükse yalnız sayfa özetleri kalır.
function metinKatmani(sonuc) {
  const tam = JSON.stringify({ sayfalar: sonuc.sayfalar.map(({ n, genislik, yukseklik, karakter, metinli, ogeler }) => ({ n, genislik, yukseklik, karakter, metinli, ogeler })) });
  if (tam.length <= METIN_KATMANI_SINIRI) return tam;
  return JSON.stringify({ kesildi: true, sayfalar: sonuc.sayfalar.map(({ n, genislik, yukseklik, karakter, metinli }) => ({ n, genislik, yukseklik, karakter, metinli })) });
}

// ---- Depo ekstresi PDF: yalnız doğrulanabilen tablo ----
const katla = (metinler) => metinler.map((m) => String(m).toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim()).join('|');

function bakiyeCoz(hucre) {
  const { sayiCoz } = require('./bankaEkstre');
  const m = /^(.*?)\s*\(?\s*([BA])\s*\)?$/i.exec(String(hucre ?? '').trim());
  const sayi = sayiCoz(m ? m[1] : hucre);
  if (sayi === null || !Number.isFinite(sayi)) return null;
  const k = Math.round(sayi * 100);
  return m && m[2].toLocaleUpperCase('tr-TR') === 'A' ? -Math.abs(k) : k;
}

// Satırları başlık hücrelerinin sütun aralıklarına yerleştirir. Aynı sütuna iki hücre düşen satır doğrulanamaz.
function ekstreTablosu(sayfalar) {
  const { sutunBul, SUTUN_YETERLI } = require('./depoEkstre');
  let baslik = null;
  let sinirlar = null;
  let onemli = null;
  const sonuc = { basliklar: null, satirlar: [], sayfalar: [], tekrar_baslik: 0, dogrulanamayan: 0, bakiye: -1 };
  for (const sayfa of sayfalar) {
    for (const satir of satirlar(sayfa)) {
      const h = hucreler(satir);
      const metinler = h.map((x) => x.m);
      if (!baslik) {
        const s = metinler.length >= 2 ? sutunBul(metinler) : null;
        if (s && SUTUN_YETERLI(s)) {
          baslik = { anahtar: katla(metinler), hucreler: h };
          sinirlar = h.map((x, i) => [i ? (h[i - 1].x1 + x.x0) / 2 : -Infinity, i < h.length - 1 ? (x.x1 + h[i + 1].x0) / 2 : Infinity]);
          onemli = new Set([s.tarih, s.borc, s.alacak, s.tutar, s.belge].filter((i) => i >= 0));
          sonuc.basliklar = metinler;
          sonuc.bakiye = metinler.findIndex((m) => /\b(bakiye|balance)\b/i.test(require('./bankaEkstre').trFold(m)));
        }
        continue;
      }
      if (katla(metinler) === baslik.anahtar) {
        sonuc.tekrar_baslik++;
        continue;
      }
      const hucre = baslik.hucreler.map(() => null);
      let cakisma = false;
      for (const x of h) {
        const orta = (x.x0 + x.x1) / 2;
        const j = sinirlar.findIndex(([a, b]) => orta >= a && orta < b);
        if (hucre[j] !== null) {
          if (onemli.has(j) || j === sonuc.bakiye) cakisma = true;
          hucre[j] += ' ' + x.m;
        } else hucre[j] = x.m;
      }
      if (cakisma) {
        sonuc.dogrulanamayan++;
        continue;
      }
      sonuc.satirlar.push(hucre.map((x) => x ?? ''));
      sonuc.sayfalar.push(sayfa.n);
    }
  }
  return baslik ? sonuc : null;
}

// Bakiye sütunu varsa ardışık satırlarda bakiye farkı borç − alacak (ya da tersi) olmalı.
function bakiyeDogrula(satirlarEkstre, bakiyeSutunu) {
  if (bakiyeSutunu < 0) return { durum: 'yok' };
  let yon = 0;
  let onceki = null;
  let kontrol = 0;
  for (const s of satirlarEkstre) {
    const b = bakiyeCoz(s.kaynak?.hucreler?.[bakiyeSutunu]);
    if (b === null) return { durum: 'tutarsiz', satir: s };
    if (onceki !== null) {
      const fark = b - onceki;
      const hareket = Math.round(s.borc * 100) - Math.round(s.alacak * 100);
      const bu = fark === hareket ? 1 : fark === -hareket ? -1 : 0;
      if (!bu || (yon && hareket !== 0 && bu !== yon)) return { durum: 'tutarsiz', satir: s };
      if (hareket !== 0) yon = bu;
      kontrol++;
    }
    onceki = b;
  }
  return { durum: 'tutarli', kontrol };
}

// -> { tablolar, bilgi } ya da { hata, status }
function ekstrePdfTablosu(pdf) {
  const h = pdfHatasi(pdf);
  if (h) return { hata: h.error.replace('belge kaydedilmedi', 'ekstre okunmadı'), status: h.status };
  if (pdf.metin_durumu !== 'metinli') {
    return { hata: 'PDF ekstrede metin katmanı yok (taranmış belge). Taranmış ekstre tablosu doğrulanamaz; depodan Excel, CSV ya da metinli PDF isteyin.', status: 422 };
  }
  const t = ekstreTablosu(pdf.sayfalar);
  if (!t) return { hata: 'PDF ekstrede "Tarih" ile "Borç/Alacak" ya da "Tutar" başlıklı bir tablo bulunamadı; doğrulanabilir tablo yok.', status: 422 };
  return {
    tablolar: [{ kaynak: 'pdf', basliklar: t.basliklar, satirlar: t.satirlar }],
    bilgi: { sayfa_sayisi: pdf.sayfa_sayisi, tekrar_baslik: t.tekrar_baslik, dogrulanamayan: t.dogrulanamayan, bakiye_sutunu: t.bakiye, satir_sayfalari: t.sayfalar }
  };
}

// ---- Kayıt ----
function ozgunListesi(faturaId, subeId) {
  return db.prepare(`SELECT id, ad, uzanti, mime, boyut, sha256, sayfa_sayisi, metin_durumu, okuma_yolu, olusturma,
      CASE WHEN metin_katmani IS NULL THEN 0 ELSE 1 END AS metin_katmani_var
    FROM fatura_ozgun_belgeleri WHERE fatura_id = ? AND sube_id = ? ORDER BY id`).all(faturaId, subeId);
}

function ozgunGetir(faturaId, belgeId, subeId) {
  return db.prepare('SELECT * FROM fatura_ozgun_belgeleri WHERE id = ? AND fatura_id = ? AND sube_id = ?').get(belgeId, faturaId, subeId);
}

function ayniOzgun(subeId, sha256) {
  return db.prepare(`SELECT b.id, b.fatura_id FROM fatura_ozgun_belgeleri b JOIN faturalar f ON f.id = b.fatura_id
    WHERE b.sube_id = ? AND b.sha256 = ? AND f.iptal_tarihi IS NULL ORDER BY b.id LIMIT 1`).get(subeId, sha256);
}

// Çağıranın yazma işlemi içinde çalışır. Yeni yazılan dosyalar geri almada silinsin diye döndürülür.
// belge: { veri, uzanti, ad, pdf? (pdfMetniCikar sonucu), okumaYolu? }
function ozgunKaydet({ faturaId, subeId, kullaniciId, belge, yazilanlar }) {
  const dosya = dosyaYaz(subeId, belge.veri, belge.uzanti);
  if (dosya.yeni) yazilanlar.push(dosya.yol);
  const pdf = belge.pdf && belge.pdf.durum === 'tamam' ? belge.pdf : null;
  const okumaYolu = belge.okumaYolu ?? (pdf ? pdf.okuma_yolu : ['xml', 'zip'].includes(belge.uzanti) ? 'xml' : 'ocr');
  const r = db.prepare(`INSERT INTO fatura_ozgun_belgeleri
      (fatura_id, sube_id, kullanici_id, ad, uzanti, mime, boyut, sha256, sayfa_sayisi, metin_durumu, okuma_yolu, metin_katmani)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (fatura_id, sha256) DO NOTHING`).run(
    faturaId, subeId, kullaniciId ?? null, guvenliAd(belge.ad, belge.uzanti), belge.uzanti, TURLER[belge.uzanti].mime,
    belge.veri.length, dosya.sha256, pdf ? pdf.sayfa_sayisi : null, pdf ? pdf.metin_durumu : 'yok', okumaYolu,
    pdf ? metinKatmani(pdf) : null);
  const kayit = db.prepare('SELECT id, ad, uzanti, boyut, sha256, sayfa_sayisi, metin_durumu, okuma_yolu FROM fatura_ozgun_belgeleri WHERE fatura_id = ? AND sha256 = ?')
    .get(faturaId, dosya.sha256);
  return { ...kayit, yeni_kayit: r.changes === 1 };
}

// Yazma işlemi geri alınınca bu işlemin oluşturduğu dosyalar kaldırılır (önceden var olanlara dokunulmaz).
function yazilanlariGeriAl(yazilanlar) {
  for (const yol of yazilanlar.splice(0)) fs.rmSync(yol, { force: true });
}

// Fatura silinince artık hiçbir kaydın göstermediği dosyalar kaldırılır.
function sahipsizleriKaldir(kayitlar) {
  for (const k of kayitlar) {
    if (db.prepare('SELECT 1 FROM fatura_ozgun_belgeleri WHERE sube_id = ? AND sha256 = ? AND uzanti = ?').get(k.sube_id, k.sha256, k.uzanti)) continue;
    fs.rmSync(dosyaYolu(k.sube_id, k.sha256, k.uzanti), { force: true });
  }
}

// İstek gövdesindeki özgün dosyalar: [{ ad, veri: base64 }] -> [{ ad, veri, uzanti }] ya da { hata, status }
function govdedenOzgunler(deger) {
  if (deger === undefined || deger === null) return [];
  if (!Array.isArray(deger) || deger.length > YUKLEME_ADET) return { hata: `En çok ${YUKLEME_ADET} özgün belge gönderilebilir`, status: 400 };
  const liste = [];
  let toplam = 0;
  for (const d of deger) {
    if (!d || typeof d !== 'object' || typeof d.veri !== 'string' || (d.ad !== undefined && typeof d.ad !== 'string')) {
      return { hata: 'Özgün belge bilgisi geçersiz', status: 400 };
    }
    if (d.veri.length > Math.ceil(YUKLEME_TOPLAM / 3) * 4 + 4) return { hata: 'Özgün belge 10 MB sınırını aşıyor; belge kaydedilmedi', status: 413 };
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(d.veri)) return { hata: 'Özgün belge verisi geçersiz', status: 400 };
    const veri = Buffer.from(d.veri, 'base64');
    const uzanti = turBul(veri);
    if (!['pdf', 'jpg', 'png', 'webp'].includes(uzanti)) return { hata: 'Özgün belge PDF, JPEG, PNG ya da WebP olmalı', status: 415 };
    toplam += veri.length;
    if (veri.length > TURLER[uzanti].sinir || toplam > YUKLEME_TOPLAM) return { hata: 'Özgün belgeler toplam 10 MB sınırını aşıyor; belge kaydedilmedi', status: 413 };
    liste.push({ ad: d.ad, veri, uzanti });
  }
  return liste;
}

// ---- Muhasebe paketi: izinli ve açıkça seçilmişse yalnız aynı şubenin özgün belgeleri ----
const zipParcasi = (m) => String(m ?? '').normalize('NFC').replace(/[^\p{L}\p{N}._-]+/gu, '_').replace(/^[._]+/, '').slice(0, 60);
function paketOzgunBelgeleri(subeId, faturaIdleri) {
  const dosyalar = [];
  const disarida = [];
  const idler = [...new Set(faturaIdleri.filter((id) => Number.isSafeInteger(id) && id > 0))];
  let toplam = 0;
  for (let i = 0; i < idler.length; i += 500) {
    const parca = idler.slice(i, i + 500);
    const kayitlar = db.prepare(`SELECT o.*, f.fatura_no, f.tarih FROM fatura_ozgun_belgeleri o
      JOIN faturalar f ON f.id = o.fatura_id AND f.sube_id = o.sube_id
      WHERE o.sube_id = ? AND o.fatura_id IN (${parca.map(() => '?').join(',')}) ORDER BY o.fatura_id, o.id`).all(subeId, ...parca);
    for (const k of kayitlar) {
      const tanim = { fatura_id: k.fatura_id, belge_id: k.id, ad: k.ad };
      if (dosyalar.length >= PAKET_ADET_SINIRI || toplam + k.boyut > PAKET_TOPLAM_SINIRI) {
        disarida.push({ ...tanim, neden: 'Paket boyut sınırı (200 MB / 5.000 dosya) aşıldı' });
        continue;
      }
      let veri;
      try {
        veri = dosyaOku(k);
      } catch (err) {
        disarida.push({ ...tanim, neden: err instanceof BelgeHatasi ? err.message : 'Dosya okunamadı' });
        continue;
      }
      toplam += veri.length;
      const ad = `08-Ozgun-Belgeler/${zipParcasi(k.tarih || 'tarihsiz')}_${zipParcasi(k.fatura_no) || 'numarasiz'}_F${k.fatura_id}-B${k.id}.${k.uzanti}`;
      dosyalar.push({ ad, veri, fatura_id: k.fatura_id, belge_id: k.id, sha256: k.sha256 });
    }
  }
  return { dosyalar, disarida };
}

// ---- Yedek ----
// Aynı dosyayı gösteren kayıtlardan yalnız ilki: yedeğe her dosya bir kez girer
function* tekDosyalar(kayitlar) {
  const gorulen = new Set();
  for (const k of kayitlar) {
    const anahtar = `${k.sube_id}:${k.sha256}:${k.uzanti}`;
    if (gorulen.has(anahtar)) continue;
    gorulen.add(anahtar);
    yield k;
  }
}
// İçeriği okumadan ayırır: [yerinde duran ve boyutu kaydıyla aynı olan dosyalar, ötekilerin kayıt numaraları]
function dosyasinaGore(kayitlar) {
  const olan = [];
  const olmayan = [];
  for (const k of tekDosyalar(kayitlar)) {
    let durum;
    try {
      durum = fs.lstatSync(dosyaYolu(k.sube_id, k.sha256, k.uzanti));
    } catch { /* yok ya da açılamıyor */ }
    if (durum?.isFile() && durum.size === k.boyut) olan.push(k);
    else olmayan.push(k.id);
  }
  return [olan, olmayan];
}
// Dosyaları teker teker verir; okunamayan belgenin numarası disarida listesine eklenir.
function* yedekParcalari(kayitlar, disarida = []) {
  for (const k of tekDosyalar(kayitlar)) {
    let veri;
    try {
      veri = dosyaOku(k);
    } catch {
      disarida.push(k.id);
      continue;
    }
    yield { sube_id: k.sube_id, sha256: k.sha256, uzanti: k.uzanti, veri: veri.toString('base64') };
  }
}

// Geri yüklemeden önce doğrular; dönen işlev dosyaları yazar ({ geriAl, tamamla }).
// Yedekte dosyası olmayan kayıt geri yüklenir; dosya yoksa indirmede açıkça "bulunamadı" denir.
// parcali: adımlar olay döngüsüne sıra vererek yürür ve söz (promise) döner.
const yuklemeyeHazirla = (tablolar, paket, { parcali = false } = {}) => adimlariYurut(hazirlamaAdimlari(tablolar, paket, parcali), parcali);

function* hazirlamaAdimlari(tablolar, paket, parcali) {
  const kayitlar = Array.isArray(tablolar?.fatura_ozgun_belgeleri) ? tablolar.fatura_ozgun_belgeleri : [];
  if (paket === undefined || paket === null) return null;
  if (typeof paket !== 'object' || !listeMi(paket.dosyalar)) throw Object.assign(new Error('Özgün fatura belgesi yedeği geçersiz'), { kullanici: true });
  const beklenen = new Map(kayitlar.map((k) => [`${k.sube_id}:${k.sha256}:${k.uzanti}`, k]));
  const yazilacak = [];
  let sira = -1;
  for (const d of paket.dosyalar) {
    const no = ++sira;
    const anahtar = `${d?.sube_id}:${d?.sha256}:${d?.uzanti}`;
    const kayit = beklenen.get(anahtar);
    if (!kayit || typeof d.veri !== 'string') throw Object.assign(new Error('Yedekteki özgün fatura belgesi kayıtla eşleşmiyor'), { kullanici: true });
    const veri = Buffer.from(d.veri, 'base64');
    if (veri.length !== kayit.boyut || ozet(veri) !== d.sha256) {
      throw Object.assign(new Error('Yedekteki özgün fatura belgesi bozuk'), { kullanici: true });
    }
    dosyaYolu(Number(d.sube_id), d.sha256, d.uzanti);
    // Belge bellekte tutulmaz, yazılırken yeniden okunur
    yazilacak.push({ subeId: Number(d.sube_id), uzanti: d.uzanti, al: icerikOkuyucu(paket.dosyalar, no) });
    yield;
  }
  function* yazmaAdimlari() {
    const yazilanlar = [];
    try {
      for (const y of yazilacak) {
        const sonuc = dosyaYaz(y.subeId, y.al(), y.uzanti);
        if (sonuc.yeni) yazilanlar.push(sonuc.yol);
        yield;
      }
    } catch (err) {
      yazilanlariGeriAl(yazilanlar);
      throw err;
    }
    return { geriAl: () => yazilanlariGeriAl(yazilanlar), tamamla: () => {} };
  }
  return () => adimlariYurut(yazmaAdimlari(), parcali);
}

module.exports = {
  TURLER, PDF_SAYFA_SINIRI, SAYFA_METIN_ESIGI, OZGUN_YETKILERI, BelgeHatasi,
  ozet, turBul, guvenliAd, kokDizin, dosyaYolu, dosyaYaz, dosyaOku, ozgunYetkiliMi,
  pdfMetniCikar, pdfOku, pdfHatasi, satirlar, hucreler, metinOlustur, metinKatmani,
  ekstreTablosu, ekstrePdfTablosu, bakiyeDogrula, bakiyeCoz,
  ozgunListesi, ozgunGetir, ayniOzgun, ozgunKaydet, yazilanlariGeriAl, sahipsizleriKaldir, govdedenOzgunler,
  paketOzgunBelgeleri, yedekParcalari, dosyasinaGore, yuklemeyeHazirla
};
