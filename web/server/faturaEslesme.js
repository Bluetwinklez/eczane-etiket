// Fatura satırını katalogdaki ürüne bağlama kuralları (şartname 11, fatura paketi 19).
// Sıra: 1) doğrulanmış barkod/GTIN, 2) tedarikçinin ürün kodu (öğrenilmiş), 3) önceki kullanıcı eşleşmesi
// (öğrenilmiş ad ya da katalogda olmayan barkod), 4) ad + form + doz + ambalaj karşılaştırması, 5) benzer ad önerisi.
// Yalnızca 1-3 kendiliğinden bağlar. 4 ve 5 öneridir: kullanıcı seçmeden satır bağlanmaz. Öğrenilen eşleşme
// şube ve tedarikçi kapsamlıdır. Şubesi bilinmeyen eski eşleşme yalnız öneri olur. Öğrenilen satırın
// dozu, formu ya da ambalajı yeni satırla çelişirse bağlanmaz, "kontrol gerekli" olur. Her değişiklik
// fatura_eslesme_gecmisi tablosuna eklenir ve geri alınabilir.
// Tedarikçi şablonu: yerel okumada belge tablosunun sütun dizilimi ve fatura no / genel toplam konumu imza olarak
// saklanır. Onaylanan belgenin dizilimi o tedarikçinin (şube kapsamlı) şablon sürümü olur. Yeni belgenin dizilimi
// etkin şablondan farklıysa eski dizilim uygulanmaz ve kontrol listesinde uyarı çıkar.
const { db } = require('./db');
const { gtinGecerli } = require('../public/js/barkod');
const { trFold } = require('./bankaEkstre');

const EN_FAZLA_ONERI = 3;
const ADAY_SINIRI = 300;

// Hafıza anahtarı eski kayıtlarla aynı kalır: Türkçe küçük harf, boşluklar tek
const katla = (s) => String(s ?? '').toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim();
const rakam = (s) => String(s ?? '').replace(/\D/g, '');

function tedarikciAnahtari(t) {
  const vkn = rakam(t && t.tedarikci_vkn);
  if (vkn.length >= 10) return 'v:' + vkn;
  const ad = katla(t && t.tedarikci_ad);
  return ad ? 'a:' + ad.slice(0, 200) : null;
}
const urunKodu = (k) => {
  const kod = String((k && k.urun_kodu) ?? '').trim().replace(/\s+/g, ' ');
  return kod && kod.length <= 60 ? kod.toLocaleUpperCase('tr-TR') : null;
};
const adAnahtari = (k) => (k.barkod ? 'b:' + String(k.barkod).trim() : katla(k.urun_adi) ? 'a:' + katla(k.urun_adi).slice(0, 300) : null);
// Satırın hafıza anahtarları (öncelik sırasıyla): tedarikçi ürün kodu, sonra barkod ya da ad
function urunAnahtarlari(k) {
  const liste = [];
  const kod = urunKodu(k);
  if (kod) liste.push({ tur: 'kod', anahtar: 'k:' + kod });
  const ad = adAnahtari(k);
  if (ad) liste.push({ tur: ad.startsWith('b:') ? 'barkod' : 'ad', anahtar: ad });
  return liste;
}

// ---- Ad, form, doz ve ambalaj ----
const FORMLAR = [
  ['efervesan', 'efervesan|eff'],
  ['tablet', 'film\\s*tablet|film\\s*kapli\\s*tablet|tablet|tabl|tbl|tab|ftb|tb'],
  ['kapsul', 'kapsul|kaps|kap|caps'],
  ['surup', 'surup|syr'],
  ['suspansiyon', 'suspansiyon|susp'],
  ['ampul', 'ampul|amp'],
  ['flakon', 'flakon|flk'],
  ['krem', 'krem|krm'],
  ['pomad', 'pomad|merhem'],
  ['jel', 'jel'],
  ['damla', 'damla|dml'],
  ['sprey', 'sprey|spray'],
  ['sase', 'sase'],
  ['fitil', 'fitil|supozituvar'],
  ['solusyon', 'solusyon'],
  ['toz', 'toz']
];
const FORM_DESENI = FORMLAR.map(([, d]) => d).join('|');
const HACIMLI = new Set(['krem', 'pomad', 'jel', 'toz', 'surup', 'suspansiyon', 'damla', 'sprey', 'solusyon']);
const sayi = (s) => Number(String(s).replace(',', '.'));
const yaz = (n) => String(Math.round(n * 1000) / 1000);

// Ürün adından doz, form ve ambalaj çıkarır. Bulunamayan özellik boş kalır (bilinmiyor; eşit sayılmaz).
function urunOzellikleri(ad) {
  let m = trFold(ad).replace(/[^a-z0-9%.,/'+ ]+/g, ' ').replace(/\s+/g, ' ').trim();
  const doz = new Set();
  const ambalaj = new Set();
  const cikar = (desen, fn) => {
    m = m.replace(desen, (...a) => {
      fn(a);
      return ' ';
    });
  };
  // Oran: 250 mg/5 ml, 0,5 mg/ml
  cikar(/(\d+(?:[.,]\d+)?)\s*(mg|mcg|ug|g|iu|ui)\s*\/\s*(\d+(?:[.,]\d+)?)?\s*(ml|g|doz)\b/g, (a) => {
    const deger = a[2] === 'g' ? sayi(a[1]) * 1000 : a[2] === 'mcg' || a[2] === 'ug' ? sayi(a[1]) / 1000 : sayi(a[1]);
    doz.add(`${yaz(deger)}${a[2] === 'iu' || a[2] === 'ui' ? 'iu' : 'mg'}/${a[3] ? yaz(sayi(a[3])) : '1'}${a[4]}`);
  });
  // Yüzde: %0,1 ya da 0,1%
  cikar(/%\s*(\d+(?:[.,]\d+)?)|(\d+(?:[.,]\d+)?)\s*%/g, (a) => doz.add(`%${yaz(sayi(a[1] ?? a[2]))}`));
  cikar(/(\d+(?:[.,]\d+)?)\s*(mg|mcg|ug|iu|ui)\b/g, (a) => {
    const deger = a[2] === 'mcg' || a[2] === 'ug' ? sayi(a[1]) / 1000 : sayi(a[1]);
    doz.add(`${yaz(deger)}${a[2] === 'iu' || a[2] === 'ui' ? 'iu' : 'mg'}`);
  });
  let form = null;
  for (const [ad_, desen] of FORMLAR) {
    if (new RegExp(`(?:^|[\\s\\d])(?:${desen})\\b`).test(m)) {
      form = ad_;
      break;
    }
  }
  // Hacim/ağırlık: kremde, şurupta ambalajdır; diğerlerinde "1 g" dozdur
  cikar(/(\d+(?:[.,]\d+)?)\s*(ml|gr|g)\b/g, (a) => {
    const deger = a[2] === 'ml' ? `${yaz(sayi(a[1]))}ml` : `${yaz(sayi(a[1]))}g`;
    if (a[2] === 'ml' || HACIMLI.has(form)) ambalaj.add(deger);
    else doz.add(`${yaz(sayi(a[1]) * 1000)}mg`);
  });
  // Adet: "20 tablet", "x20", "20'li", "20 adet"
  cikar(new RegExp(`\\b(\\d{1,4})\\s*(?:${FORM_DESENI})\\b`, 'g'), (a) => ambalaj.add(`${Number(a[1])}`));
  cikar(/\bx\s*(\d{1,4})\b|\b(\d{1,4})\s*x\b/g, (a) => ambalaj.add(`${Number(a[1] ?? a[2])}`));
  cikar(/\b(\d{1,4})\s*'?\s*(?:li|lu)\b/g, (a) => ambalaj.add(`${Number(a[1])}`));
  cikar(/\b(\d{1,4})\s*(?:adet|ad)\b/g, (a) => ambalaj.add(`${Number(a[1])}`));
  const formKelimesi = new RegExp(`^(?:${FORM_DESENI})$`);
  const sozcukler = m.split(/[\s/.,'+%]+/)
    .filter((s) => s.length >= 2 && !/\d/.test(s) && !formKelimesi.test(s) && !['film', 'kapli', 'kutu', 'adet', 'li', 'lu', 'mg', 'ml'].includes(s));
  return { doz: [...doz].sort(), form, ambalaj: [...ambalaj].sort(), sozcukler: [...new Set(sozcukler)] };
}

const ESIT = (a, b) => a.length === b.length && a.every((x, i) => x === b[i]);
const OZELLIK_ADI = { doz: 'doz', form: 'form', ambalaj: 'ambalaj' };
// İki adın özellik uyumu: her özellik "ayni", "farkli" ya da "bilinmiyor" (biri ya da ikisi boş)
function uyum(a, b) {
  const sonuc = {};
  const farklar = [];
  for (const alan of ['doz', 'form', 'ambalaj']) {
    const x = a[alan];
    const y = b[alan];
    const bos = (v) => v === null || (Array.isArray(v) && !v.length);
    if (bos(x) || bos(y)) sonuc[alan] = 'bilinmiyor';
    else if (Array.isArray(x) ? ESIT(x, y) : x === y) sonuc[alan] = 'ayni';
    else {
      sonuc[alan] = 'farkli';
      const goster = (v) => (Array.isArray(v) ? v.join(' + ') : v);
      farklar.push(`${OZELLIK_ADI[alan]} ${goster(x)} ≠ ${goster(y)}`);
    }
  }
  return { ...sonuc, farklar };
}
function benzerlik(a, b) {
  const x = new Set(a.sozcukler);
  const y = new Set(b.sozcukler);
  let ortak = 0;
  for (const s of x) if (y.has(s)) ortak++;
  return ortak / Math.max(x.size, y.size, 1);
}

// Elle seçilen ürünün adı satırdaki ada benziyor mu? Öneri listesiyle aynı ölçü: ortak sözcük var; doz, form ve ambalaj çelişmiyor.
// Benzemiyorsa ekran bağlamadan önce bir kez sorar. Adı boş satırda karşılaştıracak bir şey yoktur.
function adBenziyor(satirAdi, urunAdi) {
  if (!katla(satirAdi) || katla(satirAdi) === katla(urunAdi)) return true;
  const [a, b] = [urunOzellikleri(satirAdi), urunOzellikleri(urunAdi)];
  return benzerlik(a, b) > 0 && !uyum(a, b).farklar.length;
}

// ---- 1) Barkod ----
// Katalogdaki barkodla birebir eşleşme. 14 haneli GTIN'in başındaki 0 atılarak 13 haneli barkod da aranır.
function barkodlaBul(barkod) {
  const b = String(barkod ?? '').trim();
  if (!b) return null;
  const adaylar = [b];
  if (/^0\d{13}$/.test(b)) adaylar.push(b.slice(1));
  for (const aday of adaylar) {
    const u = db.prepare('SELECT id, ad FROM ilaclar WHERE barkod = ?').get(aday);
    if (u) return { ilac: u, dogrulandi: gtinGecerli(aday) };
  }
  return null;
}

// ---- 2-3) Öğrenilmiş eşleşme ----
const hafizaSatiri = (id) => db.prepare('SELECT * FROM fatura_urun_hafizasi WHERE id = ?').get(id);
function gecmiseYaz({ subeId, kayit, islem, oncekiIlac = null, yeniIlac = null, kullaniciId = null, faturaId = null, gerekce = null, kaynakGecmisId = null }) {
  return Number(db.prepare(
    `INSERT INTO fatura_eslesme_gecmisi (sube_id, hafiza_id, tedarikci_anahtar, urun_anahtar, ornek_ad, islem, onceki_ilac_id, yeni_ilac_id,
       fatura_id, kullanici_id, gerekce, kaynak_gecmis_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(subeId, kayit.id ?? null, kayit.tedarikci_anahtar, kayit.urun_anahtar, kayit.ornek_ad ?? null, islem, oncekiIlac, yeniIlac,
    faturaId, kullaniciId, gerekce, kaynakGecmisId).lastInsertRowid);
}

// Satırın şube hafızasındaki eşleşmesi. { ilac, kural_kodu, gerekce } bağlar; { kontrol, ... } bağlamaz.
function hafizadanEslestir(subeId, ted, k) {
  if (!ted) return null;
  const ozellik = urunOzellikleri(k.urun_adi);
  for (const { tur, anahtar } of urunAnahtarlari(k)) {
    const h = db.prepare(
      `SELECT h.id, h.ilac_id, h.ornek_ad, i.ad AS ilac_ad FROM fatura_urun_hafizasi h JOIN ilaclar i ON i.id = h.ilac_id
       WHERE h.sube_id = ? AND h.tedarikci_anahtar = ? AND h.urun_anahtar = ?`
    ).get(subeId, ted, anahtar);
    if (!h) continue;
    // Kod ya da barkod aynı ama ürün adı öğrenilen satırla çelişiyorsa (doz, form, ambalaj) eski bağlantı uygulanmaz
    if (tur !== 'ad' && h.ornek_ad) {
      const u = uyum(ozellik, urunOzellikleri(h.ornek_ad));
      if (u.farklar.length) {
        return {
          kontrol: true, aday: { id: h.ilac_id, ad: h.ilac_ad }, kural_kodu: 'ESL_HAFIZA_CELISKI',
          gerekce: `Öğrenilen eşleşme (${h.ilac_ad}) bu satırla uyuşmuyor: ${u.farklar.join(', ')}. Kendiliğinden bağlanmadı.`
        };
      }
    }
    return {
      ilac: { id: h.ilac_id }, hafiza_id: h.id, kural_kodu: tur === 'kod' ? 'ESL_TEDARIKCI_KODU' : 'ESL_HAFIZA',
      gerekce: tur === 'kod' ? 'Tedarikçinin ürün kodu bu şubede daha önce bu ürüne bağlandı.' : 'Bu tedarikçinin önceki faturasında bu şubede elle bağlandı.'
    };
  }
  // Şubesi bilinmeyen eski eşleşme: yalnız öneri
  for (const { anahtar } of urunAnahtarlari(k)) {
    const eski = db.prepare(
      `SELECT h.ilac_id, i.ad AS ilac_ad FROM fatura_urun_hafizasi h JOIN ilaclar i ON i.id = h.ilac_id
       WHERE h.sube_id IS NULL AND h.tedarikci_anahtar = ? AND h.urun_anahtar = ?`
    ).get(ted, anahtar);
    if (eski) {
      return {
        kontrol: true, aday: { id: eski.ilac_id, ad: eski.ilac_ad }, kural_kodu: 'ESL_HAFIZA_BELIRSIZ',
        gerekce: `Eski bir eşleşme (${eski.ilac_ad}) var ama hangi şubede öğrenildiği bilinmiyor; kendiliğinden bağlanmadı.`
      };
    }
  }
  return null;
}

// Elle kurulan bağlantıyı öğrenir (ilacId null: unutur). Aynı ürün yeniden öğrenilirse yalnız kullanım sayısı artar.
function hafizayaYaz({ subeId, ted, kalem, ilacId, kullaniciId = null, faturaId = null, gerekce = null }) {
  if (!ted || !subeId) return;
  for (const { anahtar } of urunAnahtarlari(kalem)) {
    const mevcut = db.prepare('SELECT * FROM fatura_urun_hafizasi WHERE sube_id = ? AND tedarikci_anahtar = ? AND urun_anahtar = ?').get(subeId, ted, anahtar);
    if (ilacId === null) {
      if (!mevcut) continue;
      db.prepare('DELETE FROM fatura_urun_hafizasi WHERE id = ?').run(mevcut.id);
      gecmiseYaz({ subeId, kayit: mevcut, islem: 'unut', oncekiIlac: mevcut.ilac_id, kullaniciId, faturaId, gerekce });
      continue;
    }
    if (mevcut && mevcut.ilac_id === ilacId) {
      db.prepare("UPDATE fatura_urun_hafizasi SET kullanim = kullanim + 1, guncelleme = datetime('now') WHERE id = ?").run(mevcut.id);
      continue;
    }
    const ornekAd = String(kalem.urun_adi ?? '').slice(0, 300) || null;
    if (mevcut) {
      db.prepare("UPDATE fatura_urun_hafizasi SET ilac_id = ?, kullanim = 1, ornek_ad = ?, kullanici_id = ?, guncelleme = datetime('now') WHERE id = ?")
        .run(ilacId, ornekAd, kullaniciId, mevcut.id);
      gecmiseYaz({ subeId, kayit: { ...mevcut, ornek_ad: ornekAd }, islem: 'duzelt', oncekiIlac: mevcut.ilac_id, yeniIlac: ilacId, kullaniciId, faturaId, gerekce });
    } else {
      const id = Number(db.prepare(
        `INSERT INTO fatura_urun_hafizasi (sube_id, tedarikci_anahtar, urun_anahtar, ilac_id, ornek_ad, kullanici_id) VALUES (?, ?, ?, ?, ?, ?)`
      ).run(subeId, ted, anahtar, ilacId, ornekAd, kullaniciId).lastInsertRowid);
      gecmiseYaz({ subeId, kayit: hafizaSatiri(id), islem: 'ogren', yeniIlac: ilacId, kullaniciId, faturaId, gerekce });
    }
  }
}

// ---- Hafıza yönetimi (listele, düzelt, sil, geri al) ----
const anahtarGoster = (a) => ({ tur: a.startsWith('k:') ? 'kod' : a.startsWith('b:') ? 'barkod' : 'ad', deger: a.slice(2) });
// Arama Türkçe harf ve OCR farkından bağımsızdır (I/ı, İ/i, şapkalar): şubenin kayıtları katlanıp süzülür.
function hafizaListele(subeId, { q = '', tedarikci = '', limit = 100, offset = 0 } = {}) {
  const satirlar = db.prepare(
    `SELECT h.id, h.tedarikci_anahtar, h.urun_anahtar, h.ornek_ad, h.ilac_id, i.ad AS ilac_ad, i.barkod AS ilac_barkod,
       h.kullanim, h.olusturma, h.guncelleme
     FROM fatura_urun_hafizasi h JOIN ilaclar i ON i.id = h.ilac_id
     WHERE h.sube_id = ? AND (? = '' OR h.tedarikci_anahtar = ?) ORDER BY h.guncelleme DESC, h.id DESC`
  ).all(subeId, tedarikci, tedarikci);
  const aranan = trFold(q).trim();
  const uyan = aranan ? satirlar.filter((s) => trFold(`${s.urun_anahtar} ${s.ornek_ad || ''} ${s.ilac_ad}`).includes(aranan)) : satirlar;
  const belirsiz = db.prepare('SELECT COUNT(*) AS n FROM fatura_urun_hafizasi WHERE sube_id IS NULL').get().n;
  return {
    toplam: uyan.length,
    kayitlar: uyan.slice(offset, offset + limit).map((s) => ({ ...s, anahtar: anahtarGoster(s.urun_anahtar) })),
    aidiyeti_belirsiz: belirsiz
  };
}
function hafizaGecmisi(subeId, { hafizaId = null, limit = 100 } = {}) {
  return db.prepare(
    `SELECT g.*, o.ad AS onceki_ilac_ad, y.ad AS yeni_ilac_ad FROM fatura_eslesme_gecmisi g
     LEFT JOIN ilaclar o ON o.id = g.onceki_ilac_id LEFT JOIN ilaclar y ON y.id = g.yeni_ilac_id
     WHERE g.sube_id = ? AND (? IS NULL OR g.hafiza_id = ?) ORDER BY g.id DESC LIMIT ?`
  ).all(subeId, hafizaId, hafizaId, limit).map((g) => ({ ...g, anahtar: anahtarGoster(g.urun_anahtar) }));
}
function hafizaDuzelt(subeId, id, ilacId, { kullaniciId = null, gerekce = null } = {}) {
  const h = db.prepare('SELECT * FROM fatura_urun_hafizasi WHERE id = ? AND sube_id = ?').get(id, subeId);
  if (!h) return { durum: 404, hata: 'Eşleşme kaydı bulunamadı' };
  if (!db.prepare('SELECT 1 FROM ilaclar WHERE id = ?').get(ilacId)) return { durum: 404, hata: 'Ürün katalogda bulunamadı' };
  if (h.ilac_id === ilacId) return { kayit: h };
  db.prepare("UPDATE fatura_urun_hafizasi SET ilac_id = ?, kullanim = 1, kullanici_id = ?, guncelleme = datetime('now') WHERE id = ?").run(ilacId, kullaniciId, id);
  gecmiseYaz({ subeId, kayit: h, islem: 'duzelt', oncekiIlac: h.ilac_id, yeniIlac: ilacId, kullaniciId, gerekce });
  return { kayit: hafizaSatiri(id) };
}
function hafizaSil(subeId, id, { kullaniciId = null, gerekce = null } = {}) {
  const h = db.prepare('SELECT * FROM fatura_urun_hafizasi WHERE id = ? AND sube_id = ?').get(id, subeId);
  if (!h) return { durum: 404, hata: 'Eşleşme kaydı bulunamadı' };
  db.prepare('DELETE FROM fatura_urun_hafizasi WHERE id = ?').run(id);
  return { gecmis_id: gecmiseYaz({ subeId, kayit: h, islem: 'unut', oncekiIlac: h.ilac_id, kullaniciId, gerekce }) };
}
// Geçmişteki bir işlemi geri alır: hafıza kaydını o işlemden önceki ürüne döndürür (önceki yoksa siler).
function gecmisiGeriAl(subeId, gecmisId, { kullaniciId = null, gerekce = null } = {}) {
  const g = db.prepare('SELECT * FROM fatura_eslesme_gecmisi WHERE id = ? AND sube_id = ?').get(gecmisId, subeId);
  if (!g) return { durum: 404, hata: 'Geçmiş kaydı bulunamadı' };
  if (g.islem === 'geri_al') return { durum: 409, hata: 'Geri alma işlemi yeniden geri alınamaz; ilgili işlemi seçin.' };
  if (db.prepare('SELECT 1 FROM fatura_eslesme_gecmisi WHERE kaynak_gecmis_id = ?').get(g.id)) {
    return { durum: 409, hata: 'Bu işlem zaten geri alındı.' };
  }
  const mevcut = db.prepare('SELECT * FROM fatura_urun_hafizasi WHERE sube_id = ? AND tedarikci_anahtar = ? AND urun_anahtar = ?')
    .get(subeId, g.tedarikci_anahtar, g.urun_anahtar);
  const suanki = mevcut ? mevcut.ilac_id : null;
  if (suanki !== g.yeni_ilac_id) return { durum: 409, hata: 'Eşleşme bu işlemden sonra yeniden değişti; önce son işlemi geri alın.' };
  const hedef = g.onceki_ilac_id;
  if (hedef !== null && !db.prepare('SELECT 1 FROM ilaclar WHERE id = ?').get(hedef)) return { durum: 409, hata: 'Önceki ürün artık katalogda yok.' };
  let kayit = mevcut;
  if (hedef === null) db.prepare('DELETE FROM fatura_urun_hafizasi WHERE id = ?').run(mevcut.id);
  else if (mevcut) db.prepare("UPDATE fatura_urun_hafizasi SET ilac_id = ?, kullanim = 1, kullanici_id = ?, guncelleme = datetime('now') WHERE id = ?").run(hedef, kullaniciId, mevcut.id);
  else {
    const id = Number(db.prepare(
      'INSERT INTO fatura_urun_hafizasi (sube_id, tedarikci_anahtar, urun_anahtar, ilac_id, ornek_ad, kullanici_id) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(subeId, g.tedarikci_anahtar, g.urun_anahtar, hedef, g.ornek_ad, kullaniciId).lastInsertRowid);
    kayit = hafizaSatiri(id);
  }
  const yeniGecmis = gecmiseYaz({
    subeId, kayit: { ...(kayit || g), id: kayit ? kayit.id : g.hafiza_id, tedarikci_anahtar: g.tedarikci_anahtar, urun_anahtar: g.urun_anahtar, ornek_ad: g.ornek_ad },
    islem: 'geri_al', oncekiIlac: suanki, yeniIlac: hedef, kullaniciId, gerekce, kaynakGecmisId: g.id
  });
  return { gecmis_id: yeniGecmis, ilac_id: hedef };
}

// ---- 4-5) Ad, doz ve ambalaj önerileri ----
// Bağlanmamış satır için öneriler. Dozu, formu ya da ambalajı farklı ürünler tek tıkla bağlama önerisine girmez,
// "farkli_adaylar" listesinde gerekçesiyle döner.
function satirAdaylari(kalem, { subeId = null, ted = null } = {}) {
  const ozellik = urunOzellikleri(kalem.urun_adi);
  const sonuc = { oneriler: [], farkli_adaylar: [], kural_kodu: null, gerekce: null };
  const h = subeId && ted ? hafizadanEslestir(subeId, ted, kalem) : null;
  if (h && h.kontrol) {
    sonuc.kural_kodu = h.kural_kodu;
    sonuc.gerekce = h.gerekce;
    if (h.kural_kodu === 'ESL_HAFIZA_BELIRSIZ') sonuc.oneriler.push({ id: h.aday.id, ad: h.aday.ad, barkod: null, kural_kodu: h.kural_kodu, gerekce: h.gerekce });
  }
  const yerel = String(kalem.urun_adi ?? '').toLocaleLowerCase('tr-TR').split(/[^0-9a-zçğıöşüâîû]+/)
    .filter((s) => s.length >= 3 && !/\d/.test(s));
  const anahtar = yerel.sort((a, b) => b.length - a.length)[0];
  if (anahtar) {
    const adaylar = db.prepare('SELECT id, ad, barkod FROM ilaclar WHERE instr(arama_metni, ?) > 0 LIMIT ?').all(anahtar, ADAY_SINIRI);
    const puanli = adaylar.map((u) => {
      const o = urunOzellikleri(u.ad);
      const uy = uyum(ozellik, o);
      return { ...u, puan: benzerlik(ozellik, o), uyum: uy };
    }).filter((u) => u.puan > 0);
    const ayniSayisi = (u) => ['doz', 'form', 'ambalaj'].filter((a) => u.uyum[a] === 'ayni').length;
    puanli.sort((a, b) => b.puan - a.puan || ayniSayisi(b) - ayniSayisi(a) || a.ad.localeCompare(b.ad, 'tr'));
    for (const u of puanli) {
      const kart = { id: u.id, ad: u.ad, barkod: u.barkod, uyum: { doz: u.uyum.doz, form: u.uyum.form, ambalaj: u.uyum.ambalaj } };
      if (u.uyum.farklar.length) {
        if (sonuc.farkli_adaylar.length < EN_FAZLA_ONERI) {
          const kod = u.uyum.doz === 'farkli' ? 'ESL_FARKLI_DOZ' : u.uyum.form === 'farkli' ? 'ESL_FARKLI_FORM' : 'ESL_FARKLI_AMBALAJ';
          sonuc.farkli_adaylar.push({ ...kart, kural_kodu: kod, gerekce: `Ad benziyor ama ${u.uyum.farklar.join(', ')}; aynı ürün sayılmadı.` });
        }
        continue;
      }
      if (sonuc.oneriler.length >= EN_FAZLA_ONERI || sonuc.oneriler.some((o) => o.id === u.id)) continue;
      const tam = ayniSayisi(u) === 3 || (ayniSayisi(u) === 2 && u.uyum.form === 'bilinmiyor');
      sonuc.oneriler.push({
        ...kart, kural_kodu: tam ? 'ESL_AD_DOZ_AMBALAJ' : 'ESL_BENZER_AD',
        gerekce: tam ? 'Ad, doz ve ambalaj uyuşuyor; seçiminiz bekleniyor.' : 'Benzer ad; doz ya da ambalaj karşılaştırılamadı, seçmeden önce kontrol edin.'
      });
    }
  }
  if (!sonuc.kural_kodu) {
    sonuc.kural_kodu = sonuc.oneriler.length ? sonuc.oneriler[0].kural_kodu : sonuc.farkli_adaylar.length ? sonuc.farkli_adaylar[0].kural_kodu : 'ESL_YOK';
    sonuc.gerekce = sonuc.oneriler.length ? 'Kendiliğinden bağlanmadı; öneriler arasından seçin.'
      : sonuc.farkli_adaylar.length ? sonuc.farkli_adaylar[0].gerekce : 'Katalogda uygun ürün bulunamadı.';
  }
  return sonuc;
}

// ---- Tedarikçi şablonu ----
const SUTUNLAR = [
  ['barkod', /\b(barkod|gtin|ean)\b/],
  ['kod', /\b(urun kodu|stok kodu|mal kodu|kod)\b/],
  ['ad', /\b(urun adi|ilac adi|malzeme|mal hizmet|mal\/hizmet|urun|aciklama|cinsi)\b/],
  ['miktar', /\b(miktar|mik|adet)\b/],
  ['mf', /\b(mf|mal fazlasi|bedelsiz)\b/],
  ['fiyat', /\b(birim fiyat|b\.? ?fiyat|fiyat|fiyati)\b/],
  ['iskonto', /\b(iskonto|isk|indirim)\b/],
  ['kdv', /\b(kdv|kdv %|kdv orani)\b/],
  ['tutar', /\b(tutar|tutari|toplam tutar|satir toplami)\b/]
];
const konumDilimi = (i, n) => (n <= 1 ? 'ust' : i / (n - 1) < 1 / 3 ? 'ust' : i / (n - 1) < 2 / 3 ? 'orta' : 'alt');
// Okunan belge metninden sütun dizilimi imzası. Tablo başlığı bulunamazsa null (şablon karşılaştırılmaz).
function sablonImzasi(metin) {
  if (typeof metin !== 'string' || !metin.trim()) return null;
  const satirlar = metin.split(/\r?\n/).map((s) => trFold(s).replace(/\s+/g, ' ').trim()).filter((s) => s && !/^--- sayfa \d+ ---$/.test(s));
  let sutunlar = null;
  for (const s of satirlar) {
    const bulunan = [];
    for (const [ad, desen] of SUTUNLAR) {
      const m = desen.exec(s);
      if (m && !bulunan.some((b) => m.index >= b.bas && m.index < b.son)) bulunan.push({ ad, bas: m.index, son: m.index + m[0].length });
    }
    if (bulunan.length >= 4 && bulunan.some((b) => b.ad === 'ad' || b.ad === 'barkod')) {
      sutunlar = bulunan.sort((a, b) => a.bas - b.bas).map((b) => b.ad);
      break;
    }
  }
  if (!sutunlar) return null;
  const noSatiri = satirlar.findIndex((s) => /\bfatura (no|numarasi|nr)\b/.test(s));
  let toplamSatiri = -1;
  satirlar.forEach((s, i) => {
    if (/\b(genel toplam|odenecek tutar|odenecek)\b/.test(s)) toplamSatiri = i;
  });
  const n = satirlar.length;
  const noKonum = noSatiri >= 0 ? konumDilimi(noSatiri, n) : null;
  const toplamKonum = toplamSatiri >= 0 ? konumDilimi(toplamSatiri, n) : null;
  return { imza: `${sutunlar.join('|')}#no:${noKonum || '-'}#toplam:${toplamKonum || '-'}`, sutunlar, no_konum: noKonum, toplam_konum: toplamKonum };
}
const imzaOku = (deger) => {
  if (!deger) return null;
  try {
    const v = JSON.parse(deger);
    return v && typeof v.imza === 'string' ? v : null;
  } catch {
    return null;
  }
};
const etkinSablon = (subeId, ted) => (ted
  ? db.prepare("SELECT * FROM fatura_tedarikci_sablonlari WHERE sube_id = ? AND tedarikci_anahtar = ? AND durum = 'aktif'").get(subeId, ted)
  : null);
// Faturanın dizilimi etkin şablonla karşılaştırılır. Şablon yoksa ya da imza yoksa null.
function sablonKarsilastir(fatura) {
  const imza = imzaOku(fatura.sablon_imzasi);
  const ted = tedarikciAnahtari(fatura);
  if (!imza || !ted) return null;
  const s = etkinSablon(fatura.sube_id, ted);
  if (!s) return { durum: 'yeni', imza };
  if (s.imza === imza.imza) return { durum: 'ayni', imza, sablon: s };
  const eski = JSON.parse(s.sutunlar || '{}');
  const farklar = [];
  if ((eski.sutunlar || []).join('|') !== imza.sutunlar.join('|')) {
    farklar.push(`Sütun dizilimi şablon sürüm ${s.surum}: ${(eski.sutunlar || []).join(', ')} → bu belge: ${imza.sutunlar.join(', ')}`);
  }
  if ((eski.no_konum ?? null) !== imza.no_konum) farklar.push(`Fatura numarası konumu: ${eski.no_konum || 'bilinmiyor'} → ${imza.no_konum || 'bulunamadı'}`);
  if ((eski.toplam_konum ?? null) !== imza.toplam_konum) farklar.push(`Genel toplam konumu: ${eski.toplam_konum || 'bilinmiyor'} → ${imza.toplam_konum || 'bulunamadı'}`);
  return { durum: 'farkli', imza, sablon: s, farklar };
}
// Onaylanan belgenin dizilimini tedarikçinin şablonu olarak kaydeder (farklıysa yeni sürüm açılır).
function sablonuDogrula(fatura, kullaniciId = null) {
  const k = sablonKarsilastir(fatura);
  if (!k || k.durum === 'ayni') return k;
  const ted = tedarikciAnahtari(fatura);
  const son = db.prepare('SELECT MAX(surum) AS s FROM fatura_tedarikci_sablonlari WHERE sube_id = ? AND tedarikci_anahtar = ?').get(fatura.sube_id, ted).s || 0;
  if (k.sablon) db.prepare("UPDATE fatura_tedarikci_sablonlari SET durum = 'eski', guncelleme = datetime('now') WHERE id = ?").run(k.sablon.id);
  db.prepare(
    `INSERT INTO fatura_tedarikci_sablonlari (sube_id, tedarikci_anahtar, surum, imza, sutunlar, fatura_id, kullanici_id)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(fatura.sube_id, ted, son + 1, k.imza.imza,
    JSON.stringify({ sutunlar: k.imza.sutunlar, no_konum: k.imza.no_konum, toplam_konum: k.imza.toplam_konum }), fatura.id, kullaniciId);
  return { ...k, yeni_surum: son + 1 };
}
function sablonListele(subeId) {
  return db.prepare('SELECT * FROM fatura_tedarikci_sablonlari WHERE sube_id = ? ORDER BY tedarikci_anahtar, surum DESC').all(subeId)
    .map((s) => ({ ...s, sutunlar: JSON.parse(s.sutunlar || '{}') }));
}
// Etkin şablonu kaldırır: sonraki belgelerde karşılaştırma yapılmaz, bir sonraki onay yeni sürüm açar.
function sablonKaldir(subeId, id) {
  const s = db.prepare('SELECT * FROM fatura_tedarikci_sablonlari WHERE id = ? AND sube_id = ?').get(id, subeId);
  if (!s) return { durum: 404, hata: 'Şablon bulunamadı' };
  db.prepare("UPDATE fatura_tedarikci_sablonlari SET durum = 'kaldirildi', guncelleme = datetime('now') WHERE id = ?").run(id);
  return { ok: true };
}

module.exports = {
  katla, tedarikciAnahtari, urunAnahtarlari, urunOzellikleri, uyum, adBenziyor, barkodlaBul,
  hafizadanEslestir, hafizayaYaz, hafizaListele, hafizaGecmisi, hafizaDuzelt, hafizaSil, gecmisiGeriAl,
  satirAdaylari, sablonImzasi, sablonKarsilastir, sablonuDogrula, sablonListele, sablonKaldir
};
