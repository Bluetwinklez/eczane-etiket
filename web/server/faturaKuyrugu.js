// Fatura paketi 17 (şartname 5, 10, 34, 36 TEST 2, 4, 11): çok belgeli yükleme kuyruğu ve gruplama.
// Bir yükleme işi (kip: her dosya ayrı fatura / dosyalar aynı faturanın sayfaları / otomatik gruplama) belge
// belge gönderilir. Her belgenin durumu veritabanında ayrı tutulur; biri bozuksa diğerleri sürer. Aynı içerik
// aynı şubede ikinci kez kuyruğa girmez. Ağır PDF okuması işçide (agirIs) ve sınırlı eşzamanlılıkla yürür.
// Program yeniden başlarsa yarıda kalan belge yeniden sıraya alınır; taslak yazımı grup durumuyla aynı yazma
// işleminde yapıldığından yeniden başlatma ikinci taslak açmaz. Gruplama kullanıcı onayıyla kesinleşir;
// sinyaller zayıf ya da çelişkiliyse grup "kontrol" durumunda önizlemeye bırakılır.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { randomUUID } = require('node:crypto');
const { db } = require('./db');
const { arkaIs, bakimda } = require('./yazmaKilidi');
const FB = require('./faturaBelge');
const { metindenFaturaCoz } = require('./faturaMetinCoz');
const { qrCoz, sayiCoz } = require('./faturaOku');
const { baslikKimligi } = require('./faturaKimligi');
const { kurus } = require('./faturaMaliyet');

// Kuruş (JSON'a yazılabilsin diye sayı)
const kurusSayi = (deger) => {
  const k = kurus(deger);
  return k === null ? null : Number(k);
};

const MB = 1024 * 1024;
const KIPLER = ['ayri', 'sayfalar', 'otomatik'];
const EN_FAZLA_BELGE = 60;
const IS_KOTASI = 150 * MB;
const UZANTILAR = ['pdf', 'jpg', 'png', 'webp'];
const DEGISTIRILEBILIR = ['hata', 'yeniden_tara', 'tekrar'];
const BITMIS = ['taslak', 'tekrar', 'cikarildi'];
const ESKI_IS_GUNU = 7;
// Eşiğin altındaki birleşme "kontrol gerekli" olur; en az KATILMA_ESIGI puan yoksa belge ayrı grup açar.
const KESIN_ESIK = 60;
const KATILMA_ESIGI = 25;
const AYRI_KESIN_ESIK = -40;

function sayiAyari(ad, varsayilan, alt, ust) {
  const n = Number(process.env[ad]);
  return Number.isInteger(n) && n >= alt && n <= ust ? n : varsayilan;
}
const eszamanli = () => sayiAyari('ECZAM_FATURA_KUYRUK_ESZAMANLI', 2, 1, 4);
const kuyrukKotasi = () => sayiAyari('ECZAM_FATURA_KUYRUK_KOTA_MB', 500, 10, 100000) * MB;

class KuyrukHatasi extends Error {
  constructor(mesaj, status, kod, ek = {}) {
    super(mesaj);
    this.status = status;
    this.kod = kod;
    this.ek = ek;
  }
}

// ---- Geçici belge dosyaları ----
function kokDizin() {
  if (process.env.ECZAM_FATURA_KUYRUK_DIZINI) return path.resolve(process.env.ECZAM_FATURA_KUYRUK_DIZINI);
  const dbYolu = process.env.ECZANEM_DB_PATH;
  if (dbYolu === ':memory:') return path.join(os.tmpdir(), 'eczam-fatura-kuyruk-' + process.pid);
  return path.join(dbYolu ? path.dirname(path.resolve(dbYolu)) : path.join(__dirname, '..', 'data'), 'fatura-kuyrugu');
}

// Yol yalnız sayısal iş/belge kimliği ve sabit uzantıdan kurulur; kullanıcının verdiği ad kullanılmaz.
function dosyaYolu(isId, belgeId, uzanti) {
  if (!Number.isSafeInteger(isId) || isId < 1 || !Number.isSafeInteger(belgeId) || belgeId < 1 || !UZANTILAR.includes(uzanti)) {
    throw new KuyrukHatasi('Geçersiz kuyruk belgesi', 400, 'kuyruk_gecersiz');
  }
  return path.join(kokDizin(), `i${isId}`, `${belgeId}.${uzanti}`);
}

function dosyaYaz(yol, veri) {
  fs.mkdirSync(path.dirname(yol), { recursive: true, mode: 0o700 });
  const gecici = `${yol}.${randomUUID()}.tmp`;
  fs.writeFileSync(gecici, veri, { mode: 0o600, flag: 'wx' });
  try {
    fs.renameSync(gecici, yol);
  } catch (err) {
    fs.rmSync(gecici, { force: true });
    throw err;
  }
}

function belgeDosyasiniOku(belge) {
  try {
    const veri = fs.readFileSync(dosyaYolu(belge.is_id, belge.id, belge.uzanti));
    return veri.length === belge.boyut && FB.ozet(veri) === belge.sha256 ? veri : null;
  } catch (err) {
    if (err.code === 'ENOENT') return null;
    throw err;
  }
}

function dosyalariSil(belgeler) {
  for (const b of belgeler) {
    try {
      fs.rmSync(dosyaYolu(b.is_id, b.id, b.uzanti), { force: true });
    } catch (err) {
      console.error('Kuyruk dosyası silinemedi', b.id, err.message);
    }
  }
  const ids = belgeler.map((b) => b.id);
  for (let i = 0; i < ids.length; i += 500) {
    const parca = ids.slice(i, i + 500);
    db.prepare(`UPDATE fatura_kuyruk_belgeleri SET dosya_var = 0 WHERE id IN (${parca.map(() => '?').join(',')})`).run(...parca);
  }
}

// ---- Sinyaller: belge kimliği, sayfa numarası ve devreden tutarlar ----
const SAYFA_AYIRICI = /^-{2,}\s*SAYFA\s+\d+\s*-{2,}$/i;
const SAYFA_DESENI = /\bSAYFA\s*(?:NO\s*)?[:.]?\s*(\d{1,3})(?:\s*(?:\/|DE|OF)\s*(\d{1,3}))?(?!\d)/u;
const NAKLI_DESENI = /NAKL[İI]\s*YEK[ÜU]N|SONRAK[İI]\s*SAYFAYA/u;
const DEVREDEN_DESENI = /DEVREDEN|[ÖO]NCEK[İI]\s*SAYFADAN|\bDEV[İI]R\b/u;
const TUTAR_DESENI = /(\d{1,3}(?:\.\d{3})+,\d{2}|\d+,\d{2}|\d+\.\d{2})(?!\d)/g;

function satirTutari(satir) {
  const eslesmeler = [...satir.matchAll(TUTAR_DESENI)];
  if (!eslesmeler.length) return null;
  return kurusSayi(sayiCoz(eslesmeler.at(-1)[1]));
}

function sinyalCikar(metin, qrMetin) {
  const ham = String(metin || '');
  const qr = qrCoz(qrMetin);
  const sinyal = { metin_var: Boolean(ham.trim()), kalem: 0 };
  if (ham.trim() || qr) {
    const c = metindenFaturaCoz(ham, qr);
    const k = baslikKimligi(c.baslik);
    Object.assign(sinyal, {
      ettn: k.ettn || null, fatura_no: c.baslik.fatura_no || null, no: k.no || null, vkn: k.vkn || null,
      tedarikci_ad: c.baslik.tedarikci_ad || null, ad: k.ad || null, tarih: k.tarih || null,
      toplam: k.toplam === null ? null : Number(k.toplam), para: k.para || null, kalem: c.kalemler.length
    });
  }
  const sayfalar = [];
  let toplamSayfa = null;
  let nakli = null;
  let devreden = null;
  for (const satir of ham.split(/\r?\n/)) {
    const s = satir.trim();
    if (!s || SAYFA_AYIRICI.test(s)) continue;
    const ust = s.toLocaleUpperCase('tr-TR');
    const m = SAYFA_DESENI.exec(ust);
    if (m) {
      const no = Number(m[1]);
      const tum = m[2] ? Number(m[2]) : null;
      if (no >= 1 && (!tum || (tum >= no && tum <= 999))) {
        sayfalar.push(no);
        if (tum) toplamSayfa = Math.max(toplamSayfa ?? 0, tum);
      }
    }
    if (NAKLI_DESENI.test(ust)) nakli = satirTutari(s) ?? nakli;
    else if (DEVREDEN_DESENI.test(ust) && devreden === null) devreden = satirTutari(s);
  }
  if (sayfalar.length) sinyal.sayfa = { ilk: Math.min(...sayfalar), son: Math.max(...sayfalar), toplam: toplamSayfa };
  if (nakli !== null) sinyal.nakli = nakli;
  if (devreden !== null) sinyal.devreden = devreden;
  return sinyal;
}

// Sayfalar arası taşınan ara toplam (nakli yekün / devreden) kalem değildir; taslak okunmadan önce atılır
function devirSatirlariniAt(metin) {
  return String(metin || '').split(/\r?\n/).filter((satir) => {
    const ust = satir.toLocaleUpperCase('tr-TR');
    return !NAKLI_DESENI.test(ust) && !DEVREDEN_DESENI.test(ust);
  }).join('\n');
}

const kimlikVar = (s) => Boolean(s.ettn || s.no);

// Grubun toplu sinyali: ilk dolu kimlik alanları, son sayfanın sayfa ve nakli bilgisi
function grupSinyali(belgeler) {
  const g = {};
  for (const alan of ['ettn', 'no', 'vkn', 'ad', 'tarih', 'toplam']) {
    const b = belgeler.find((x) => x.sinyal[alan] !== null && x.sinyal[alan] !== undefined);
    g[alan] = b ? b.sinyal[alan] : null;
  }
  const son = belgeler.at(-1).sinyal;
  g.son_sayfa = belgeler.map((b) => b.sinyal.sayfa?.son).filter(Boolean).reduce((a, b) => Math.max(a, b), 0) || null;
  g.sayfa_toplami = belgeler.map((b) => b.sinyal.sayfa?.toplam).find(Boolean) || null;
  g.sayfalar = new Set(belgeler.flatMap((b) => (b.sinyal.sayfa ? aralik(b.sinyal.sayfa.ilk, b.sinyal.sayfa.son) : [])));
  g.nakli = son.nakli ?? null;
  return g;
}
const aralik = (a, b) => Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i);

// Bir belgenin bir gruba ait olma puanı. Kesin kimlik (ETTN, fatura no) belirleyicidir; eşit tutar tek başına
// eşleşme sayılmaz (şartname 10). Pozitif puan birleşmeyi, negatif puan ayrı belgeyi destekler.
function puanla(grup, b) {
  const g = grupSinyali(grup.belgeler);
  const s = b.sinyal;
  let puan = 0;
  const gerekce = [];
  const ekle = (p, m) => { puan += p; gerekce.push(m); };
  if (g.ettn && s.ettn) {
    if (g.ettn === s.ettn) ekle(100, 'Aynı ETTN');
    else ekle(-100, 'Farklı ETTN');
  }
  if (g.no && s.no) {
    if (g.no === s.no) ekle(60, 'Aynı fatura numarası');
    else ekle(-100, 'Farklı fatura numarası');
  }
  if (g.vkn && s.vkn) {
    if (g.vkn === s.vkn) ekle(15, 'Aynı vergi numarası');
    else ekle(-100, 'Farklı vergi numarası');
  } else if (g.ad && s.ad) {
    if (g.ad === s.ad) ekle(10, 'Aynı firma adı');
    else ekle(-20, 'Farklı firma adı');
  }
  if (g.tarih && s.tarih) {
    if (g.tarih === s.tarih) ekle(10, 'Aynı fatura tarihi');
    else ekle(-60, 'Farklı fatura tarihi');
  }
  if (s.sayfa) {
    if (s.sayfa.ilk === 1) ekle(-50, 'Belge yeni bir belgenin ilk sayfası');
    else if (aralik(s.sayfa.ilk, s.sayfa.son).some((n) => g.sayfalar.has(n))) ekle(-60, 'Bu sayfa numarası grupta zaten var');
    else if (g.son_sayfa && s.sayfa.ilk === g.son_sayfa + 1
      && (!g.sayfa_toplami || !s.sayfa.toplam || g.sayfa_toplami === s.sayfa.toplam)) ekle(35, 'Sayfa numarası sırayı sürdürüyor');
  }
  if (g.nakli !== null && s.devreden !== undefined) {
    if (g.nakli === s.devreden) ekle(50, 'Devreden tutar önceki sayfanın nakli yekünüyle tutuyor');
    else ekle(-40, 'Devreden tutar önceki sayfayla tutmuyor');
  } else if (g.nakli !== null || s.devreden !== undefined) {
    ekle(15, 'Sayfalar arasında devreden tutar var');
  }
  if (g.toplam !== null && s.toplam !== null && s.toplam !== undefined) {
    if (g.toplam === s.toplam) ekle(5, 'Aynı genel toplam (tek başına yeterli değil)');
    else ekle(-30, 'Farklı genel toplam');
  }
  return { puan, gerekce };
}

// Sayfa sırası: bütün belgelerde sayfa numarası varsa ona, yoksa yükleme sırasına göre
function sirala(belgeler) {
  if (belgeler.length > 1 && belgeler.every((b) => b.sinyal.sayfa)) {
    return [...belgeler].sort((a, b) => a.sinyal.sayfa.ilk - b.sinyal.sayfa.ilk || a.sira - b.sira);
  }
  return [...belgeler].sort((a, b) => a.sira - b.sira);
}

// Sayfa bütünlüğü: "Sayfa 2/3" gibi bilgi varsa eksik ya da yinelenen sayfa açıkça bildirilir
function sayfaDenetimi(belgeler) {
  const uyarilar = [];
  const toplam = belgeler.map((b) => b.sinyal.sayfa?.toplam).find(Boolean);
  const gorulen = [];
  for (const b of belgeler) if (b.sinyal.sayfa) gorulen.push(...aralik(b.sinyal.sayfa.ilk, b.sinyal.sayfa.son));
  if (!gorulen.length) return uyarilar;
  const tekil = new Set(gorulen);
  if (tekil.size !== gorulen.length) uyarilar.push('Aynı sayfa numarası birden çok kez var');
  const enBuyuk = Math.max(toplam || 0, ...gorulen);
  const eksik = aralik(1, enBuyuk).filter((n) => !tekil.has(n));
  if (eksik.length) uyarilar.push(`Eksik sayfa: ${eksik.join(', ')} (${enBuyuk} sayfalık belge)`);
  return uyarilar;
}

// Otomatik gruplama önerisi (saf işlev). belgeler: [{ id, sira, sinyal }] yükleme sırasıyla.
function kumele(belgeler) {
  const gruplar = [];
  for (const b of [...belgeler].sort((x, y) => x.sira - y.sira)) {
    let en = null;
    for (const g of gruplar) {
      const p = puanla(g, b);
      if (!en || p.puan > en.puan) en = { g, ...p };
    }
    if (en && en.puan >= KATILMA_ESIGI) {
      en.g.belgeler.push(b);
      en.g.puan = Math.min(en.g.puan, en.puan);
      en.g.gerekceler.push(`Belge ${b.sira}: ${en.gerekce.join(', ')}`);
      if (en.puan < KESIN_ESIK) {
        en.g.kontrol = true;
        en.g.gerekceler.push(`Belge ${b.sira} zayıf sinyalle bu gruba önerildi; kontrol edin`);
      }
      continue;
    }
    const yeni = { belgeler: [b], puan: kimlikVar(b.sinyal) ? 100 : 0, gerekceler: [], kontrol: false };
    if (!kimlikVar(b.sinyal)) {
      yeni.kontrol = true;
      yeni.gerekceler.push(`Belge ${b.sira}: fatura numarası ya da ETTN okunamadı`);
    }
    if (en && en.puan > AYRI_KESIN_ESIK) {
      yeni.kontrol = true;
      yeni.gerekceler.push(`Belge ${b.sira}: önceki belgelerle ilişkisi belirsiz (${en.gerekce.join(', ') || 'ortak sinyal yok'})`);
    }
    gruplar.push(yeni);
  }
  for (const g of gruplar) {
    g.belgeler = sirala(g.belgeler);
    const uyarilar = sayfaDenetimi(g.belgeler);
    if (uyarilar.length) {
      g.kontrol = true;
      g.gerekceler.push(...uyarilar);
    }
  }
  return gruplar;
}

// ---- Kayıt erişimi ----
const isGetir = (isId, subeId) => db.prepare('SELECT * FROM fatura_kuyruk_isleri WHERE id = ? AND sube_id = ?').get(isId, subeId);
const belgeleriGetir = (isId) => db.prepare('SELECT * FROM fatura_kuyruk_belgeleri WHERE is_id = ? ORDER BY sira').all(isId);
const sinyalOku = (b) => (b.sinyaller ? JSON.parse(b.sinyaller) : {});

function islemde(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const sonuc = fn();
    db.exec('COMMIT');
    return sonuc;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function isAc({ kullanici, kip, belgeSayisi, anahtar, otomatikStok = false }) {
  if (!KIPLER.includes(kip)) throw new KuyrukHatasi('Yükleme biçimi geçersiz (ayri, sayfalar ya da otomatik)', 400, 'kip_gecersiz');
  if (!Number.isInteger(belgeSayisi) || belgeSayisi < 1 || belgeSayisi > EN_FAZLA_BELGE) {
    throw new KuyrukHatasi(`Belge sayısı 1 ile ${EN_FAZLA_BELGE} arasında olmalı`, 400, 'belge_sayisi_gecersiz');
  }
  return islemde(() => {
    if (anahtar) {
      const onceki = db.prepare('SELECT * FROM fatura_kuyruk_isleri WHERE kullanici_id = ? AND istek_anahtari = ?').get(kullanici.id, anahtar);
      if (onceki) {
        if (onceki.sube_id !== kullanici.sube_id || onceki.kip !== kip || onceki.belge_sayisi !== belgeSayisi) {
          throw new KuyrukHatasi('İşlem kimliği farklı bir kayıt için kullanılmış', 409, 'anahtar_cakisiyor');
        }
        return { is: onceki, tekrar: true };
      }
    }
    const id = Number(db.prepare(`INSERT INTO fatura_kuyruk_isleri (sube_id, kullanici_id, kip, belge_sayisi, istek_anahtari, otomatik_stok)
      VALUES (?, ?, ?, ?, ?, ?)`).run(kullanici.sube_id, kullanici.id, kip, belgeSayisi, anahtar || null, otomatikStok ? 1 : 0).lastInsertRowid);
    return { is: db.prepare('SELECT * FROM fatura_kuyruk_isleri WHERE id = ?').get(id) };
  });
}

function acikIs(isId, subeId) {
  const is = isGetir(isId, subeId);
  if (!is) throw new KuyrukHatasi('Yükleme işi bulunamadı', 404, 'is_yok');
  if (is.durum !== 'acik') throw new KuyrukHatasi('Yükleme işi kapalı', 409, 'is_kapali');
  return is;
}

// Belgeyi kuyruğa alır. Aynı sıraya aynı içerik yeniden gelirse (bağlantı kesildi) mevcut kayıt döner.
function belgeEkle({ kullanici, isId, sira, ad, veri, ocrMetin = null, qr = null }) {
  const is = acikIs(isId, kullanici.sube_id);
  if (!Number.isInteger(sira) || sira < 1 || sira > is.belge_sayisi) {
    throw new KuyrukHatasi(`Belge sırası 1 ile ${is.belge_sayisi} arasında olmalı`, 400, 'sira_gecersiz');
  }
  if (!Buffer.isBuffer(veri) || !veri.length) throw new KuyrukHatasi('Belge boş', 400, 'belge_bos');
  const uzanti = FB.turBul(veri);
  if (!UZANTILAR.includes(uzanti)) throw new KuyrukHatasi('Belge PDF, JPEG, PNG ya da WebP olmalı', 415, 'belge_turu');
  if (veri.length > FB.TURLER[uzanti].sinir) throw new KuyrukHatasi('Belge 10 MB sınırını aşıyor; kuyruğa alınmadı', 413, 'belge_buyuk');
  if (ocrMetin !== null && (typeof ocrMetin !== 'string' || ocrMetin.length > 200000)) throw new KuyrukHatasi('OCR metni geçersiz', 400, 'ocr_gecersiz');
  if (qr !== null && typeof qr !== 'string') throw new KuyrukHatasi('Karekod verisi geçersiz', 400, 'qr_gecersiz');
  const sha256 = FB.ozet(veri);
  let yazilan = null;
  let eski = null;
  try {
    const sonuc = islemde(() => {
      const mevcut = db.prepare('SELECT * FROM fatura_kuyruk_belgeleri WHERE is_id = ? AND sira = ?').get(is.id, sira);
      if (mevcut) {
        if (mevcut.sha256 === sha256) return { belge: mevcut, yeniden_gonderim: true };
        if (!DEGISTIRILEBILIR.includes(mevcut.durum)) {
          throw new KuyrukHatasi(`${sira}. sıraya başka bir belge alınmış`, 409, 'sira_dolu', { belge_id: mevcut.id });
        }
        // Başarısız ya da yinelenen belgenin yerine yeni tarama. Belge bir gruptaysa grup çözülür ve yeniden
        // önerilir; böylece diğer sayfalar yeni taramasız taslağa dönüşmez.
        if (mevcut.grup_id) {
          db.prepare('UPDATE fatura_kuyruk_belgeleri SET grup_id = NULL, grup_sira = NULL WHERE grup_id = ?').run(mevcut.grup_id);
          db.prepare("DELETE FROM fatura_kuyruk_gruplari WHERE id = ? AND fatura_id IS NULL AND durum NOT IN ('taslak', 'tekrar')").run(mevcut.grup_id);
        }
        db.prepare('DELETE FROM fatura_kuyruk_belgeleri WHERE id = ?').run(mevcut.id);
        eski = mevcut;
      }
      const isToplami = db.prepare('SELECT COALESCE(SUM(boyut), 0) AS n FROM fatura_kuyruk_belgeleri WHERE is_id = ? AND dosya_var = 1').get(is.id).n;
      if (isToplami + veri.length > IS_KOTASI) throw new KuyrukHatasi('Bu yükleme işi 150 MB sınırını aşıyor', 413, 'is_kotasi');
      const genel = db.prepare('SELECT COALESCE(SUM(boyut), 0) AS n FROM fatura_kuyruk_belgeleri WHERE dosya_var = 1').get().n;
      if (genel + veri.length > kuyrukKotasi()) {
        throw new KuyrukHatasi('Belge kuyruğu dolu; bekleyen işler bitince yeniden deneyin', 507, 'kuyruk_dolu');
      }
      const ayniIs = db.prepare(`SELECT id, sira FROM fatura_kuyruk_belgeleri WHERE is_id = ? AND sha256 = ?
        AND tekrar_belge_id IS NULL AND durum NOT IN ('tekrar', 'cikarildi') ORDER BY id LIMIT 1`).get(is.id, sha256);
      const digerIs = ayniIs ? null : db.prepare(`SELECT b.id, b.is_id FROM fatura_kuyruk_belgeleri b
        JOIN fatura_kuyruk_isleri i ON i.id = b.is_id
        WHERE b.sube_id = ? AND b.sha256 = ? AND b.is_id <> ? AND i.durum = 'acik'
          AND b.durum NOT IN ('tekrar', 'cikarildi', 'taslak') ORDER BY b.id LIMIT 1`).get(is.sube_id, sha256, is.id);
      const fatura = FB.ayniOzgun(is.sube_id, sha256);
      const guvenliAd = FB.guvenliAd(ad, uzanti);
      if (ayniIs || digerIs || fatura) {
        const hata = fatura ? `Bu belge daha önce #${fatura.fatura_id} numaralı faturaya yüklenmiş`
          : ayniIs ? `Bu belge bu yüklemede ${ayniIs.sira}. sırada zaten var` : `Bu belge #${digerIs.is_id} numaralı yüklemede zaten kuyrukta`;
        const id = Number(db.prepare(`INSERT INTO fatura_kuyruk_belgeleri
            (is_id, sube_id, sira, ad, uzanti, boyut, sha256, dosya_var, durum, hata, tekrar_belge_id, tekrar_fatura_id)
          VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'tekrar', ?, ?, ?)`).run(is.id, is.sube_id, sira, guvenliAd, uzanti, veri.length, sha256, hata,
          (ayniIs || digerIs)?.id ?? null, fatura?.fatura_id ?? null).lastInsertRowid);
        return { belge: db.prepare('SELECT * FROM fatura_kuyruk_belgeleri WHERE id = ?').get(id), tekrar: true };
      }
      const id = Number(db.prepare(`INSERT INTO fatura_kuyruk_belgeleri (is_id, sube_id, sira, ad, uzanti, boyut, sha256, ocr_metin, qr)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(is.id, is.sube_id, sira, guvenliAd, uzanti, veri.length, sha256,
        ocrMetin && ocrMetin.trim() ? ocrMetin : null, qr ? qr.slice(0, 4000) : null).lastInsertRowid);
      yazilan = dosyaYolu(is.id, id, uzanti);
      dosyaYaz(yazilan, veri);
      db.prepare("UPDATE fatura_kuyruk_isleri SET guncelleme = datetime('now') WHERE id = ?").run(is.id);
      return { belge: db.prepare('SELECT * FROM fatura_kuyruk_belgeleri WHERE id = ?').get(id) };
    });
    if (eski) {
      fs.rmSync(dosyaYolu(eski.is_id, eski.id, eski.uzanti), { force: true });
      gruplariYenile(is.id);
    }
    isIlerlet(is.id);
    tetikle();
    return sonuc;
  } catch (err) {
    if (yazilan) fs.rmSync(yazilan, { force: true });
    throw err;
  }
}

// ---- Gruplar ----
function grupEkle(isId, subeId, sira, { durum, puan = null, gerekceler = [], secim = null }, belgeler) {
  const id = Number(db.prepare(`INSERT INTO fatura_kuyruk_gruplari (is_id, sube_id, sira, durum, puan, gerekceler, secim)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(isId, subeId, sira, durum, puan, JSON.stringify(gerekceler), secim ? JSON.stringify(secim) : null).lastInsertRowid);
  const yaz = db.prepare('UPDATE fatura_kuyruk_belgeleri SET grup_id = ?, grup_sira = ? WHERE id = ?');
  belgeler.forEach((b, i) => yaz.run(id, i + 1, b.id));
  return id;
}

function oneriGruplariniSil(isId) {
  const eskiler = db.prepare("SELECT id FROM fatura_kuyruk_gruplari WHERE is_id = ? AND durum IN ('oneri', 'kontrol')").all(isId).map((g) => g.id);
  for (const id of eskiler) {
    db.prepare('UPDATE fatura_kuyruk_belgeleri SET grup_id = NULL, grup_sira = NULL WHERE grup_id = ?').run(id);
    db.prepare('DELETE FROM fatura_kuyruk_gruplari WHERE id = ?').run(id);
  }
}

// Okunan ve henüz onaylanmış bir gruba girmemiş belgelerden grup önerisi kurar (kipe göre).
function gruplariYenile(isId) {
  islemde(() => {
    const is = db.prepare('SELECT * FROM fatura_kuyruk_isleri WHERE id = ?').get(isId);
    if (!is || is.durum !== 'acik') return;
    oneriGruplariniSil(isId);
    const tum = db.prepare(`SELECT id, sira, durum, grup_id, sinyaller, tekrar_fatura_id, hata
      FROM fatura_kuyruk_belgeleri WHERE is_id = ? ORDER BY sira`).all(isId);
    const adaylar = tum.filter((b) => b.durum === 'okundu' && !b.grup_id).map((b) => ({ ...b, sinyal: sinyalOku(b) }));
    if (!adaylar.length) return;
    const bekleyen = tum.length < is.belge_sayisi || tum.some((b) => ['bekliyor', 'isleniyor'].includes(b.durum));
    let sira = (db.prepare('SELECT MAX(sira) AS n FROM fatura_kuyruk_gruplari WHERE is_id = ?').get(isId).n || 0);
    if (is.kip === 'ayri') {
      // Kullanıcı yüklerken "her dosya ayrı faturadır" dedi: her okunan belge kendi taslağını açar
      for (const b of adaylar) grupEkle(isId, is.sube_id, ++sira, { durum: 'onaylandi', puan: 100, gerekceler: ['Kullanıcı seçimi: her dosya ayrı fatura'] }, [b]);
      return;
    }
    if (bekleyen) return;
    if (is.kip === 'sayfalar') {
      const gerekceler = ['Kullanıcı seçimi: dosyalar aynı faturanın sayfaları'];
      const sorunlu = tum.filter((b) => ['hata', 'yeniden_tara'].includes(b.durum) || (b.durum === 'tekrar' && b.tekrar_fatura_id));
      for (const b of sorunlu) {
        gerekceler.push(b.durum === 'tekrar' ? `Belge ${b.sira}: ${b.hata}` : `Belge ${b.sira} işlenemedi; eksik sayfayla taslak açılmadı`);
      }
      const sirali = sirala(adaylar);
      if (sirali.some((b, i) => b.id !== [...adaylar].sort((x, y) => x.sira - y.sira)[i].id)) gerekceler.push('Sayfalar sayfa numarasına göre sıralandı');
      const uyarilar = sayfaDenetimi(sirali);
      gerekceler.push(...uyarilar);
      grupEkle(isId, is.sube_id, sira + 1, { durum: sorunlu.length || uyarilar.length ? 'kontrol' : 'onaylandi', puan: 100, gerekceler }, sirali);
      return;
    }
    for (const g of kumele(adaylar)) {
      grupEkle(isId, is.sube_id, ++sira, { durum: g.kontrol ? 'kontrol' : 'oneri', puan: g.puan, gerekceler: g.gerekceler }, g.belgeler);
    }
  });
}

// Kullanıcının son düzeni: sayfaları sıralar, ayırır, birleştirir ya da başka faturaya taşır.
// Önizlemedeki her belge ya bir gruba ya da açıkça "dışarıda" listesine girmelidir; hiçbir sayfa sessizce atlanmaz.
function grupla({ kullanici, isId, gruplar, disarida = [], oneriyiOnayla = false }) {
  const is = acikIs(isId, kullanici.sube_id);
  const sonuc = islemde(() => {
    const tum = belgeleriGetir(isId);
    if (tum.length < is.belge_sayisi || tum.some((b) => ['bekliyor', 'isleniyor'].includes(b.durum))) {
      throw new KuyrukHatasi('Belgeler hâlâ yükleniyor ya da işleniyor; bitince gruplayın', 409, 'isleniyor');
    }
    const acikGruplar = new Map(db.prepare("SELECT * FROM fatura_kuyruk_gruplari WHERE is_id = ? AND durum IN ('oneri', 'kontrol')").all(isId).map((g) => [g.id, g]));
    const uygun = tum.filter((b) => b.durum === 'okundu' && (!b.grup_id || acikGruplar.has(b.grup_id)));
    if (!uygun.length) throw new KuyrukHatasi('Onaylanacak belge yok', 409, 'belge_yok');
    if (gruplar === undefined || gruplar === null) {
      if (!oneriyiOnayla) throw new KuyrukHatasi('Grup düzeni eksik', 400, 'grup_gecersiz');
      const kontrol = [...acikGruplar.values()].filter((g) => g.durum === 'kontrol');
      if (kontrol.length || uygun.some((b) => !b.grup_id)) {
        throw new KuyrukHatasi('Bazı gruplar kontrol gerektiriyor; sayfaları önizlemede düzenleyip onaylayın', 409, 'kontrol_gerekli',
          { gruplar: kontrol.map((g) => g.id) });
      }
      db.prepare("UPDATE fatura_kuyruk_gruplari SET durum = 'onaylandi', guncelleme = datetime('now') WHERE is_id = ? AND durum = 'oneri'").run(isId);
      return { onaylanan: acikGruplar.size };
    }
    if (!Array.isArray(gruplar) || !gruplar.length || !Array.isArray(disarida)) throw new KuyrukHatasi('Grup düzeni geçersiz', 400, 'grup_gecersiz');
    const uygunMap = new Map(uygun.map((b) => [b.id, b]));
    const gorulen = new Set();
    const duzen = gruplar.map((g) => {
      const tanim = Array.isArray(g) ? { belgeler: g } : g;
      if (!tanim || typeof tanim !== 'object' || !Array.isArray(tanim.belgeler) || !tanim.belgeler.length) throw new KuyrukHatasi('Grup düzeni geçersiz', 400, 'grup_gecersiz');
      const iliski = tanim.iliskili_fatura_id ?? null;
      if (iliski !== null && (!Number.isSafeInteger(iliski) || iliski < 1)) throw new KuyrukHatasi('İlişkili fatura geçersiz', 400, 'grup_gecersiz');
      if (tanim.ayri_belge !== undefined && typeof tanim.ayri_belge !== 'boolean') throw new KuyrukHatasi('Ayrı belge seçimi geçersiz', 400, 'grup_gecersiz');
      if (iliski && tanim.ayri_belge) throw new KuyrukHatasi('Bir grup hem ilişkili hem ayrı belge olamaz', 400, 'grup_gecersiz');
      return { belgeler: tanim.belgeler, secim: { iliski, ayriBelge: Boolean(tanim.ayri_belge) } };
    });
    for (const id of [...duzen.flatMap((g) => g.belgeler), ...disarida]) {
      if (!uygunMap.has(id)) throw new KuyrukHatasi(`Belge #${id} bu önizlemede yok`, 400, 'belge_gecersiz', { belge_id: id });
      if (gorulen.has(id)) throw new KuyrukHatasi(`Belge #${id} birden çok yerde`, 400, 'belge_yinelendi', { belge_id: id });
      gorulen.add(id);
    }
    const eksik = uygun.filter((b) => !gorulen.has(b.id)).map((b) => b.id);
    if (eksik.length) throw new KuyrukHatasi('Bazı belgeler hiçbir gruba konmadı; sayfa sessizce atlanmaz', 400, 'eksik_belge', { belgeler: eksik });
    oneriGruplariniSil(isId);
    let sira = (db.prepare('SELECT MAX(sira) AS n FROM fatura_kuyruk_gruplari WHERE is_id = ?').get(isId).n || 0);
    for (const g of duzen) {
      grupEkle(isId, is.sube_id, ++sira, { durum: 'onaylandi', gerekceler: ['Kullanıcı onayladı'], secim: g.secim }, g.belgeler.map((id) => uygunMap.get(id)));
    }
    const cikan = disarida.map((id) => uygunMap.get(id));
    for (const b of cikan) {
      db.prepare("UPDATE fatura_kuyruk_belgeleri SET durum = 'cikarildi', hata = 'Kullanıcı yüklemeden çıkardı', guncelleme = datetime('now') WHERE id = ?").run(b.id);
    }
    return { onaylanan: duzen.length, cikan };
  });
  if (sonuc.cikan?.length) dosyalariSil(sonuc.cikan);
  isIlerlet(isId);
  tetikle();
  return { onaylanan: sonuc.onaylanan };
}

// Yalnız başarısız belgeler ve taslağı yazılamayan gruplar yeniden sıraya alınır.
function yenidenIsle({ kullanici, isId, belgeIdleri = null }) {
  acikIs(isId, kullanici.sube_id);
  if (belgeIdleri !== null && (!Array.isArray(belgeIdleri) || !belgeIdleri.length || !belgeIdleri.every((id) => Number.isSafeInteger(id) && id > 0))) {
    throw new KuyrukHatasi('Belge listesi geçersiz', 400, 'belge_gecersiz');
  }
  const sonuc = islemde(() => {
    const secili = (b) => belgeIdleri === null || belgeIdleri.includes(b.id);
    const belgeler = belgeleriGetir(isId).filter((b) => ['hata', 'yeniden_tara'].includes(b.durum) && b.dosya_var && secili(b));
    for (const b of belgeler) {
      db.prepare("UPDATE fatura_kuyruk_belgeleri SET durum = 'bekliyor', hata = NULL, guncelleme = datetime('now') WHERE id = ?").run(b.id);
    }
    const gruplar = db.prepare("SELECT id FROM fatura_kuyruk_gruplari WHERE is_id = ? AND durum = 'hata'").all(isId)
      .filter((g) => belgeIdleri === null || db.prepare('SELECT 1 FROM fatura_kuyruk_belgeleri WHERE grup_id = ? AND id IN (' + belgeIdleri.map(() => '?').join(',') + ')').get(g.id, ...belgeIdleri));
    for (const g of gruplar) {
      db.prepare("UPDATE fatura_kuyruk_gruplari SET durum = 'onaylandi', hata = NULL, guncelleme = datetime('now') WHERE id = ?").run(g.id);
    }
    return { belgeler: belgeler.map((b) => b.id), gruplar: gruplar.map((g) => g.id) };
  });
  if (sonuc.belgeler.length) gruplariYenile(isId);
  tetikle();
  return sonuc;
}

function isIptal({ kullanici, isId }) {
  const is = isGetir(isId, kullanici.sube_id);
  if (!is) throw new KuyrukHatasi('Yükleme işi bulunamadı', 404, 'is_yok');
  if (is.durum !== 'acik') return { durum: is.durum };
  const silinecek = islemde(() => {
    db.prepare("UPDATE fatura_kuyruk_isleri SET durum = 'iptal', guncelleme = datetime('now') WHERE id = ?").run(isId);
    oneriGruplariniSil(isId);
    db.prepare(`UPDATE fatura_kuyruk_belgeleri SET durum = 'cikarildi', hata = 'Yükleme iptal edildi', guncelleme = datetime('now')
      WHERE is_id = ? AND durum NOT IN ('taslak', 'tekrar')`).run(isId);
    return db.prepare('SELECT * FROM fatura_kuyruk_belgeleri WHERE is_id = ? AND dosya_var = 1').all(isId);
  });
  dosyalariSil(silinecek);
  return { durum: 'iptal' };
}

// İş bütün belgeleri sonuçlandığında kapanır; başarısız belge varsa açık kalır (yeniden işlenebilir).
function isIlerlet(isId) {
  db.prepare(`
    UPDATE fatura_kuyruk_isleri SET durum = 'tamamlandi', guncelleme = datetime('now')
    WHERE id = ? AND durum = 'acik'
      AND belge_sayisi = (SELECT COUNT(*) FROM fatura_kuyruk_belgeleri WHERE is_id = fatura_kuyruk_isleri.id)
      AND NOT EXISTS (SELECT 1 FROM fatura_kuyruk_belgeleri WHERE is_id = fatura_kuyruk_isleri.id
        AND durum NOT IN (${BITMIS.map(() => '?').join(',')}))
  `).run(isId, ...BITMIS);
}

// ---- İşleyici ----
const kancalar = { analizdenOnce: null, taslaktanOnce: null, taslakYazarken: null };
const calisma = { bagimlilar: null, aktif: new Map(), taslakta: null, zamanlandi: false, bekleyenler: [] };

function siradakiBelge(atlanacakSubeler = []) {
  const subeKosulu = atlanacakSubeler.length ? `AND b.sube_id NOT IN (${atlanacakSubeler.map(() => '?').join(',')})` : '';
  return db.prepare(`UPDATE fatura_kuyruk_belgeleri SET durum = 'isleniyor', deneme = deneme + 1, guncelleme = datetime('now')
    WHERE id = (SELECT b.id FROM fatura_kuyruk_belgeleri b JOIN fatura_kuyruk_isleri i ON i.id = b.is_id
      WHERE b.durum = 'bekliyor' AND i.durum = 'acik' ${subeKosulu} ORDER BY b.id LIMIT 1)
    RETURNING *`).get(...atlanacakSubeler);
}

function sonucYaz(belge, alanlar) {
  const r = db.prepare(`UPDATE fatura_kuyruk_belgeleri SET durum = ?, hata = ?, sayfa_sayisi = ?, okuma_yolu = ?, sinyaller = ?,
      guncelleme = datetime('now') WHERE id = ? AND durum = 'isleniyor'`)
    .run(alanlar.durum, alanlar.hata ?? null, alanlar.sayfa_sayisi ?? null, alanlar.okuma_yolu ?? null,
      alanlar.sinyaller ? JSON.stringify(alanlar.sinyaller) : null, belge.id);
  return r.changes === 1;
}

async function belgeIsle(belge) {
  try {
    if (kancalar.analizdenOnce) await kancalar.analizdenOnce(belge);
    const veri = belgeDosyasiniOku(belge);
    if (!veri) {
      if (sonucYaz(belge, { durum: 'yeniden_tara', hata: 'Belge dosyası bulunamadı ya da değişmiş; belgeyi yeniden yükleyin.' })) {
        db.prepare('UPDATE fatura_kuyruk_belgeleri SET dosya_var = 0 WHERE id = ?').run(belge.id);
      }
      return;
    }
    let metin = belge.ocr_metin || '';
    let sayfaSayisi = 1;
    let okumaYolu = 'ocr';
    if (belge.uzanti === 'pdf') {
      const pdf = await FB.pdfOku(veri);
      const hata = FB.pdfHatasi(pdf);
      if (hata) {
        sonucYaz(belge, { durum: 'yeniden_tara', hata: hata.error });
        return;
      }
      sayfaSayisi = pdf.sayfa_sayisi;
      if (pdf.okuma_yolu === 'pdf_metin') {
        metin = FB.metinOlustur(pdf.sayfalar);
        okumaYolu = 'pdf_metin';
      }
    }
    sonucYaz(belge, { durum: 'okundu', sayfa_sayisi: sayfaSayisi, okuma_yolu: okumaYolu, sinyaller: sinyalCikar(metin, belge.qr) });
  } catch (err) {
    console.error('Kuyruk belgesi işlenemedi', belge.id, err.message);
    sonucYaz(belge, { durum: 'hata', hata: 'Belge işlenemedi; "Yeniden işle" ile tekrar deneyin.' });
  } finally {
    gruplariYenile(belge.is_id);
    isIlerlet(belge.is_id);
  }
}

function siradakiGrup() {
  return db.prepare(`SELECT g.*, i.kullanici_id, i.kip FROM fatura_kuyruk_gruplari g JOIN fatura_kuyruk_isleri i ON i.id = g.is_id
    WHERE g.durum = 'onaylandi' AND g.fatura_id IS NULL AND i.durum = 'acik' ORDER BY g.id LIMIT 1`).get();
}

function grupDurumu(grupId, durum, ek = {}) {
  db.prepare(`UPDATE fatura_kuyruk_gruplari SET durum = ?, hata = ?, fatura_id = COALESCE(?, fatura_id), guncelleme = datetime('now')
    WHERE id = ?`).run(durum, ek.hata ?? null, ek.fatura_id ?? null, grupId);
  if (ek.gerekce) {
    const g = db.prepare('SELECT gerekceler FROM fatura_kuyruk_gruplari WHERE id = ?').get(grupId);
    const liste = JSON.parse(g.gerekceler || '[]');
    liste.push(ek.gerekce);
    db.prepare('UPDATE fatura_kuyruk_gruplari SET gerekceler = ? WHERE id = ?').run(JSON.stringify(liste), grupId);
  }
}

// Taslak hazırlanırken yükleme iptal edilmiş olabilir: iptal edilen işin fatura, grup ve belgelerine dokunulmaz
const isAcikMi = (isId) => db.prepare('SELECT durum FROM fatura_kuyruk_isleri WHERE id = ?').get(isId)?.durum === 'acik';

// Onaylanan grubun taslağı. Fatura, özgün belgeler ve grup/belge durumu tek yazma işleminde yazılır;
// işlem yarıda kalırsa hiçbiri kalmaz ve grup yeniden denenir.
async function grupTaslagi(grup) {
  const belgeler = db.prepare('SELECT * FROM fatura_kuyruk_belgeleri WHERE grup_id = ? ORDER BY grup_sira').all(grup.id);
  try {
    if (kancalar.taslaktanOnce) await kancalar.taslaktanOnce(grup);
    const hazir = [];
    for (const b of belgeler) {
      const veri = belgeDosyasiniOku(b);
      if (!isAcikMi(grup.is_id)) return;
      if (!veri) {
        // Sayfa gruptan atılmaz: belge yeniden yüklenince grup çözülür ve yeniden önerilir
        islemde(() => {
          db.prepare("UPDATE fatura_kuyruk_belgeleri SET durum = 'yeniden_tara', dosya_var = 0, hata = 'Belge dosyası bulunamadı; yeniden yükleyin.' WHERE id = ?").run(b.id);
          grupDurumu(grup.id, 'hata', { hata: `Belge ${b.sira} dosyası bulunamadı; o sırayı yeniden yükleyin.` });
        });
        return;
      }
      let metin = b.ocr_metin || '';
      let pdf = null;
      if (b.uzanti === 'pdf') {
        pdf = await FB.pdfOku(veri);
        if (FB.pdfHatasi(pdf)) throw new Error('PDF okunamadı');
        if (pdf.okuma_yolu === 'pdf_metin') metin = FB.metinOlustur(pdf.sayfalar);
      }
      hazir.push({ ...b, veri, pdf, metin });
    }
    const guncel = db.prepare('SELECT durum, fatura_id FROM fatura_kuyruk_gruplari WHERE id = ?').get(grup.id);
    if (!isAcikMi(grup.is_id) || !guncel || guncel.durum !== 'onaylandi' || guncel.fatura_id) return;
    const icerde = (faturaId) => {
      const r = db.prepare(`UPDATE fatura_kuyruk_gruplari SET durum = 'taslak', fatura_id = ?, hata = NULL, guncelleme = datetime('now')
        WHERE id = ? AND durum = 'onaylandi' AND fatura_id IS NULL`).run(faturaId, grup.id);
      if (r.changes !== 1) throw new Error('Grup başka bir işlemle değişti');
      db.prepare("UPDATE fatura_kuyruk_belgeleri SET durum = 'taslak', hata = NULL, guncelleme = datetime('now') WHERE grup_id = ?").run(grup.id);
      if (kancalar.taslakYazarken) kancalar.taslakYazarken(grup, faturaId);
    };
    const secim = grup.secim ? JSON.parse(grup.secim) : { iliski: null, ayriBelge: false };
    const is = db.prepare('SELECT * FROM fatura_kuyruk_isleri WHERE id = ?').get(grup.is_id);
    const sonuc = calisma.bagimlilar.taslakYaz({ is, grup, belgeler: hazir, secim, icerde });
    if (sonuc.fatura) {
      dosyalariSil(belgeler);
      if (sonuc.okut) calisma.bagimlilar.okut(sonuc.fatura.id, { otomatikStok: is.otomatik_stok === 1, kullaniciId: is.kullanici_id });
    } else if (sonuc.fatura_id && (sonuc.tekrar || sonuc.mukerrer)) {
      islemde(() => {
        grupDurumu(grup.id, 'tekrar', { fatura_id: sonuc.fatura_id, hata: sonuc.error });
        db.prepare(`UPDATE fatura_kuyruk_belgeleri SET durum = 'tekrar', hata = ?, tekrar_fatura_id = ?, guncelleme = datetime('now')
          WHERE grup_id = ?`).run(sonuc.error, sonuc.fatura_id, grup.id);
      });
      dosyalariSil(belgeler);
    } else {
      // Olası tekrar ya da geçersiz ilişki: kullanıcı karşılaştırıp ayrı belge ya da ilişkili fatura seçer
      grupDurumu(grup.id, 'kontrol', {
        hata: sonuc.error || 'Taslak açılamadı',
        gerekce: sonuc.adaylar?.length ? `Benzer fatura: ${sonuc.adaylar.map((a) => '#' + a.id).join(', ')}` : null
      });
    }
  } catch (err) {
    console.error('Kuyruk taslağı yazılamadı', grup.id, err.message);
    if (isAcikMi(grup.is_id)) grupDurumu(grup.id, 'hata', { hata: 'Taslak yazılamadı; "Yeniden işle" ile tekrar deneyin.' });
  } finally {
    isIlerlet(grup.is_id);
  }
}

function pompala() {
  if (!calisma.bagimlilar) return;
  // Yedek geri yüklenirken yeni belge başlamaz; bakım bitince kuyruk kendiliğinden sürer
  if (bakimda()) {
    void arkaIs(() => {}, { bekle: true }).then(tetikle);
    return;
  }
  const sinir = eszamanli();
  // Taslak hazırlığı da dosya okur ve PDF işler. Aynı bütçeden bir yer kullanır.
  if (!calisma.taslakta && calisma.aktif.size < sinir) {
    const grup = siradakiGrup();
    if (grup) {
      calisma.taslakta = grup;
      arkaIs(() => grupTaslagi(grup)).finally(() => {
        calisma.taslakta = null;
        tetikle();
      });
    }
  }
  while (calisma.aktif.size + Number(Boolean(calisma.taslakta)) < sinir) {
    const calisanSubeler = new Set(calisma.aktif.values());
    if (calisma.taslakta) calisanSubeler.add(calisma.taslakta.sube_id);
    const belge = siradakiBelge([...calisanSubeler]) || (calisanSubeler.size ? siradakiBelge() : null);
    if (!belge) break;
    calisma.aktif.set(belge.id, belge.sube_id);
    arkaIs(() => belgeIsle(belge)).finally(() => {
      calisma.aktif.delete(belge.id);
      tetikle();
    });
  }
  if (!calisma.aktif.size && !calisma.taslakta) {
    for (const coz of calisma.bekleyenler.splice(0)) coz();
  }
}

function tetikle() {
  if (!calisma.bagimlilar || calisma.zamanlandi) return;
  calisma.zamanlandi = true;
  setImmediate(() => {
    calisma.zamanlandi = false;
    try {
      pompala();
    } catch (err) {
      console.error('Fatura kuyruğu durdu', err.message);
    }
  });
}

// Kuyruk boşalınca (işlenen ya da yazılan bir şey kalmayınca) çözülür
function bosalinca() {
  return new Promise((coz) => {
    calisma.bekleyenler.push(coz);
    tetikle();
  });
}

// Yarıda kalanları toparlar: işlenirken kalan belge sıraya döner, süresi geçen iş kapanır, sahipsiz dosya silinir.
// yenidenBaslatma: bellekteki çalışan iş bilgisi yok sayılır (açılış; testte yeniden başlatma benzetimi)
function kurtar({ yenidenBaslatma = false } = {}) {
  const aktif = yenidenBaslatma ? [] : [...calisma.aktif.keys()];
  db.prepare(`UPDATE fatura_kuyruk_belgeleri SET durum = 'bekliyor', guncelleme = datetime('now')
    WHERE durum = 'isleniyor'${aktif.length ? ` AND id NOT IN (${aktif.map(() => '?').join(',')})` : ''}`).run(...aktif);
  const eskiler = db.prepare(`SELECT id FROM fatura_kuyruk_isleri WHERE durum = 'acik' AND guncelleme < datetime('now', ?)`).all(`-${ESKI_IS_GUNU} days`);
  for (const { id } of eskiler) {
    islemde(() => {
      db.prepare("UPDATE fatura_kuyruk_isleri SET durum = 'iptal', guncelleme = datetime('now') WHERE id = ?").run(id);
      oneriGruplariniSil(id);
      db.prepare(`UPDATE fatura_kuyruk_belgeleri SET durum = 'cikarildi', hata = 'Yükleme ${ESKI_IS_GUNU} gün tamamlanmadığı için kapandı'
        WHERE is_id = ? AND durum NOT IN ('taslak', 'tekrar')`).run(id);
    });
  }
  // Bitmiş ya da iptal edilmiş belgelerin dosyaları, ve hiçbir kaydın göstermediği dosyalar
  dosyalariSil(db.prepare(`SELECT b.* FROM fatura_kuyruk_belgeleri b JOIN fatura_kuyruk_isleri i ON i.id = b.is_id
    WHERE b.dosya_var = 1 AND (b.durum IN ('taslak', 'tekrar', 'cikarildi') OR i.durum <> 'acik')`).all());
  const kok = kokDizin();
  let dizinler = [];
  try {
    dizinler = fs.readdirSync(kok, { withFileTypes: true });
  } catch (err) {
    if (err.code !== 'ENOENT') console.error('Kuyruk dizini okunamadı', err.message);
  }
  const kayitli = db.prepare('SELECT 1 FROM fatura_kuyruk_belgeleri WHERE id = ? AND is_id = ? AND uzanti = ? AND dosya_var = 1');
  for (const d of dizinler) {
    const m = /^i(\d+)$/.exec(d.name);
    if (!d.isDirectory() || !m) continue;
    const dizin = path.join(kok, d.name);
    for (const dosya of fs.readdirSync(dizin)) {
      const f = /^(\d+)\.(pdf|jpg|png|webp)$/.exec(dosya);
      if (!f || !kayitli.get(Number(f[1]), Number(m[1]), f[2])) fs.rmSync(path.join(dizin, dosya), { force: true });
    }
    if (!fs.readdirSync(dizin).length) fs.rmSync(dizin, { recursive: true, force: true });
  }
  // Okunmuş ama gruplanmamış belgeler (gruplama sırasında kapanmış olabilir)
  for (const { is_id: isId } of db.prepare(`SELECT DISTINCT b.is_id FROM fatura_kuyruk_belgeleri b JOIN fatura_kuyruk_isleri i ON i.id = b.is_id
      WHERE i.durum = 'acik' AND b.durum = 'okundu' AND b.grup_id IS NULL`).all()) {
    gruplariYenile(isId);
  }
  tetikle();
}

// bagimlilar: { taslakYaz({ is, grup, belgeler, secim, icerde }) -> fotoFaturaKaydet sonucu, okut(faturaId) }
function baslat(bagimlilar) {
  calisma.bagimlilar = bagimlilar;
  kurtar({ yenidenBaslatma: true });
}

// ---- Görünüm ----
function kumeAnahtari(s) {
  return { tedarikci: s.tedarikci_ad || null, vkn: s.vkn || null, donem: s.tarih ? s.tarih.slice(0, 7) : null };
}

function isDurumu(isId, subeId) {
  const is = isGetir(isId, subeId);
  if (!is) return null;
  const belgeler = db.prepare(`SELECT ${BELGE_GORUNUM_ALANLARI} FROM fatura_kuyruk_belgeleri WHERE is_id = ? ORDER BY sira`).all(isId);
  const gruplar = db.prepare('SELECT * FROM fatura_kuyruk_gruplari WHERE is_id = ? ORDER BY sira').all(isId);
  return isGorunumu(is, belgeler, gruplar);
}

const BELGE_GORUNUM_ALANLARI = `is_id, id, sira, ad, uzanti, boyut, sha256, durum, hata, deneme, sayfa_sayisi, okuma_yolu, sinyaller,
  grup_id, grup_sira, tekrar_belge_id, tekrar_fatura_id`;

function belgeGorunumu(b) {
  return {
    id: b.id, sira: b.sira, ad: b.ad, uzanti: b.uzanti, boyut: b.boyut, sha256: b.sha256, durum: b.durum, hata: b.hata,
    deneme: b.deneme, sayfa_sayisi: b.sayfa_sayisi, okuma_yolu: b.okuma_yolu, sinyaller: b.sinyaller ? sinyalOku(b) : null,
    grup_id: b.grup_id, grup_sira: b.grup_sira, tekrar_belge_id: b.tekrar_belge_id, tekrar_fatura_id: b.tekrar_fatura_id
  };
}

function isGorunumu(is, belgeler, gruplar) {
  const grupBelgeleri = new Map(gruplar.map((g) => [g.id, []]));
  for (const b of [...belgeler].sort((x, y) => (x.grup_sira ?? 0) - (y.grup_sira ?? 0))) {
    if (b.grup_id && grupBelgeleri.has(b.grup_id)) grupBelgeleri.get(b.grup_id).push(b);
  }
  const say = (f) => belgeler.filter(f).length;
  const kontrolGrubu = new Set(gruplar.filter((g) => ['oneri', 'kontrol'].includes(g.durum)).map((g) => g.id));
  const alinan = new Set(belgeler.map((b) => b.sira));
  const grupGorunumu = gruplar.map((g) => {
    const uyeler = grupBelgeleri.get(g.id);
    const s = uyeler.map((b) => sinyalOku(b));
    const ilk = (alan) => s.map((x) => x[alan]).find((v) => v !== null && v !== undefined) ?? null;
    return {
      id: g.id, sira: g.sira, durum: g.durum, puan: g.puan, kontrol_gerekli: g.durum === 'kontrol',
      gerekceler: JSON.parse(g.gerekceler || '[]'), fatura_id: g.fatura_id, hata: g.hata,
      belgeler: uyeler.map((b) => b.id), sayfa_sayisi: uyeler.reduce((t, b) => t + (b.sayfa_sayisi || 1), 0),
      fatura_no: ilk('fatura_no'), ettn: ilk('ettn'), tarih: ilk('tarih'),
      ...kumeAnahtari({ tedarikci_ad: ilk('tedarikci_ad'), vkn: ilk('vkn'), tarih: ilk('tarih') })
    };
  });
  const kumeler = new Map();
  for (const g of grupGorunumu) {
    if (!g.tedarikci && !g.vkn) continue;
    const anahtar = JSON.stringify([g.vkn || (g.tedarikci || '').toLocaleLowerCase('tr-TR'), g.donem]);
    if (!kumeler.has(anahtar)) kumeler.set(anahtar, { tedarikci: g.tedarikci, vkn: g.vkn, donem: g.donem, gruplar: [] });
    kumeler.get(anahtar).gruplar.push(g.id);
  }
  return {
    is: { id: is.id, kip: is.kip, belge_sayisi: is.belge_sayisi, durum: is.durum, olusturma: is.olusturma, guncelleme: is.guncelleme },
    ozet: {
      secilen: is.belge_sayisi,
      alinan: belgeler.length,
      isleniyor: say((b) => ['bekliyor', 'isleniyor'].includes(b.durum)),
      okundu: say((b) => ['okundu', 'taslak'].includes(b.durum)),
      kontrol_bekliyor: say((b) => b.durum === 'okundu' && (!b.grup_id || kontrolGrubu.has(b.grup_id))),
      yeniden_taranmali: say((b) => b.durum === 'yeniden_tara'),
      hata: say((b) => b.durum === 'hata'),
      tekrar: say((b) => b.durum === 'tekrar'),
      cikarildi: say((b) => b.durum === 'cikarildi'),
      taslak: gruplar.filter((g) => g.durum === 'taslak').length
    },
    eksik_siralar: aralik(1, is.belge_sayisi).filter((n) => !alinan.has(n)),
    belgeler: belgeler.map(belgeGorunumu),
    gruplar: grupGorunumu,
    kumeler: [...kumeler.values()]
  };
}

function isListesi(subeId, { hepsi = false } = {}) {
  const isler = db.prepare(`SELECT * FROM fatura_kuyruk_isleri WHERE sube_id = ? ${hepsi ? '' : "AND durum = 'acik'"} ORDER BY id DESC LIMIT 20`).all(subeId);
  if (!isler.length) return [];
  const bileşenler = new Map(isler.map((is) => [is.id, { belgeler: [], gruplar: [] }]));
  const idler = isler.map((is) => is.id);
  const yerler = idler.map(() => '?').join(',');
  const belgeler = db.prepare(`SELECT ${BELGE_GORUNUM_ALANLARI} FROM fatura_kuyruk_belgeleri WHERE is_id IN (${yerler}) ORDER BY is_id, sira`).all(...idler);
  const gruplar = db.prepare(`SELECT * FROM fatura_kuyruk_gruplari WHERE is_id IN (${yerler}) ORDER BY is_id, sira`).all(...idler);
  for (const b of belgeler) bileşenler.get(b.is_id).belgeler.push(b);
  for (const g of gruplar) bileşenler.get(g.is_id).gruplar.push(g);
  return isler.map((is) => {
    const { belgeler: isBelgeleri, gruplar: isGruplari } = bileşenler.get(is.id);
    return isGorunumu(is, isBelgeleri, isGruplari);
  });
}

module.exports = {
  KIPLER, EN_FAZLA_BELGE, KuyrukHatasi, kancalar,
  kokDizin, dosyaYolu, sinyalCikar, devirSatirlariniAt, puanla, kumele, sayfaDenetimi,
  isAc, belgeEkle, belgeGorunumu, grupla, yenidenIsle, isIptal, isDurumu, isListesi,
  baslat, kurtar, tetikle, bosalinca
};
