// Fatura kendi eksiğini tamamlar (sahip kararı 2027-01-02: "benim onaylamamı beklemesin"): tedarikçi kartı, boş birim ve
// katalogda olmayan ürün. Yalnız kanıtı olan bilgi yazılır: sağlaması tutan vergi numarası, resmî listedeki tek kesin ürün
// ya da internette gösterilebilen barkod. Kanıt yoksa satıra dokunulmaz ve fatura nedeniyle bekler.
const { db } = require('./db');
const { gtinGecerli } = require('../public/js/barkod');
const { katla } = require('./odemeSekli');
const { vknGecerli } = require('./faturaMetinCoz');
const { tcGecerli } = require('./faturaKisiselMaske');
const { faturaSatirMaliyetleri } = require('./faturaMaliyet');
const { adCeliskisi, barkodlaBul, hafizayaYaz, resmiListedeBul, sadeBarkod, satirAdaylari, tedarikciAnahtari, tekUyan } = require('./faturaEslesme');
const { koliTuru } = require('./koliCarpani');
const LF = require('./listeFiyati');
const Rehber = require('./ilacRehberi');
const FT = require('./faturaTedarikcisi');
const { URUN_SINIRLARI } = require('./sabitler');

const sadeAd = (ad) => katla(ad).replace(/[^a-z0-9]+/g, ' ').trim();
const satirlariOku = (id) => db.prepare('SELECT * FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira').all(id);

// Kart bulunamazsa açılır. Aynı adlı kart başka vergi numarasıyla kayıtlıysa karar kullanıcınındır: null döner.
function tedarikciHazirla(f, notlar) {
  const vkn = FT.vknOku(f.tedarikci_vkn);
  const tek = FT.tekEslesen(f);
  if (tek) return tek.id;
  const ad = String(f.tedarikci_ad || '').trim().replace(/\s+/g, ' ').slice(0, 200);
  if (!ad || FT.cokEslesen(f)) return null;
  const adaslar = db.prepare('SELECT id, firma_adi, vergi_no FROM tedarikciler').all().filter((t) => sadeAd(t.firma_adi) === sadeAd(ad));
  const gecerli = vkn && (vkn.length === 10 ? vknGecerli(vkn) : tcGecerli(vkn));
  if (!gecerli) return !vkn && adaslar.length === 1 ? adaslar[0].id : null;
  if (adaslar.length === 1 && !FT.vknOku(adaslar[0].vergi_no)) {
    db.prepare('UPDATE tedarikciler SET vergi_no = ? WHERE id = ?').run(vkn, adaslar[0].id);
    notlar.push(`Tedarikçi kartına faturadaki vergi numarası yazıldı: ${adaslar[0].firma_adi}.`);
    return adaslar[0].id;
  }
  if (adaslar.length) return null;
  const id = Number(db.prepare('INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES (?, ?)').run(ad, vkn).lastInsertRowid);
  notlar.push(`Tedarikçi kartı açıldı: ${ad}.`);
  return id;
}

const listeFiyati = (barkod) => LF.oku(barkod)?.psf ?? null;

// Birim fiyatı bilinen en yüksek kutu fiyatını aşan satır koli olabilir; adında koli/paket geçen de kutu sayılmaz
function birimHazirla(satirlar, notlar) {
  const yazilan = [];
  for (const k of satirlar) {
    if (k.birim?.trim() || /\b(koli|paket|display)\b/i.test(k.urun_adi || '')) continue;
    const kart = k.ilac_id ? db.prepare('SELECT satis_fiyati FROM ilaclar WHERE id = ?').get(k.ilac_id)?.satis_fiyati : null;
    const sinir = Math.max(k.psf || 0, kart || 0, (k.barkod && listeFiyati(k.barkod)) || 0);
    if (sinir > 0 && k.birim_fiyat > sinir * 1.001) continue;
    db.prepare("UPDATE fatura_kalemleri SET birim = 'KUTU' WHERE id = ?").run(k.id);
    yazilan.push(k.sira);
  }
  if (yazilan.length) notlar.push(`Faturada birim yazmıyordu, kutu sayıldı: ${yazilan.join(', ')}. satır.`);
}

// Adı eksik yazılan satır: markası tutan, hiçbir özelliği çelişmeyen adaylardan liste fiyatı faturadaki PSF ile kuruşu kuruşuna
// aynı olan tek ürün alınır. Adaylardan birinin fiyatı bilinmiyorsa o da olabilir; karar kullanıcınındır.
function fiyatiTutan(k, adaylar) {
  if (!(k.psf > 0) || !adaylar.length) return null;
  const fiyatlar = adaylar.map((t) => listeFiyati(t.barkod));
  if (fiyatlar.some((f) => !(f > 0))) return null;
  const tutan = adaylar.filter((t, i) => Math.round(fiyatlar[i] * 100) === Math.round(k.psf * 100));
  return tutan.length === 1 ? tutan[0] : null;
}

// Ürün kartı açılır ve satır ona bağlanır. bulunan: { barkod, ad, internet }. Çağıran barkodun katalogda olmadığını denetlemiştir.
function urunAc(f, k, bulunan, maliyet, notlar) {
  const t = Rehber.bul(bulunan.barkod);
  const barkod = sadeBarkod(bulunan.barkod);
  const ad = String(t?.ad || k.urun_adi).trim().replace(/\s+/g, ' ').slice(0, URUN_SINIRLARI.METIN.ad);
  const satis = [k.psf, listeFiyati(barkod)].find((n) => Number.isFinite(n) && n > 0 && n <= URUN_SINIRLARI.EN_YUKSEK_FIYAT) ?? 0;
  const alis = !koliTuru(k.birim) && Number.isFinite(maliyet) && maliyet >= 0 ? maliyet : 0;
  const id = Number(db.prepare(`INSERT INTO ilaclar (ad, barkod, uretici, receteli, kritik_stok, alis_fiyati, satis_fiyati, urun_tipi, recete_turu)
    VALUES (?, ?, ?, ?, 10, ?, ?, ?, ?)`).run(ad, barkod, t?.firma ?? null, t ? 1 : 0, alis, satis, t ? 'ilac' : 'diger', t?.recete_turu ?? null).lastInsertRowid);
  const stok = db.prepare('INSERT OR IGNORE INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, 0)');
  for (const s of db.prepare('SELECT id FROM subeler').all()) stok.run(id, s.id);
  if (t?.atc_kodu) db.prepare('INSERT INTO ilac_bilgi (ilac_id, atc_kodu) VALUES (?, ?)').run(id, t.atc_kodu);
  const ekler = [bulunan.internet ? 'barkodu internetten bulundu, kutudan okutup doğrulayın' : '', satis ? '' : 'satış fiyatı bulunamadı, yazın'].filter(Boolean);
  notlar.push(`Kataloga eklendi: ${ad} (${barkod})${ekler.length ? `; ${ekler.join('; ')}` : ''}.`);
  return id;
}

function satiriBagla(f, k, ilacId, barkod, kullaniciId) {
  db.prepare("UPDATE fatura_kalemleri SET ilac_id = ?, ilac_kaynak = 'barkod', barkod = ? WHERE id = ?").run(ilacId, k.barkod || barkod, k.id);
  // Aynı depo bu adı yine yazarsa liste ve internet aranmadan bağlanır
  hafizayaYaz({ subeId: f.sube_id, ted: tedarikciAnahtari(f), kalem: { ...k, barkod: null }, ilacId, kullaniciId, faturaId: f.id, gerekce: 'Kendiliğinden eşleşti' });
}

// bulunanlar: internette ya da adaylar arasında bulunan barkodlar (satır kimliği → { barkod, ad, internet })
function urunleriHazirla(f, satirlar, kullaniciId, notlar, bulunanlar = new Map()) {
  const maliyetler = faturaSatirMaliyetleri(f, satirlar);
  const tahmini = [];
  let fiyatlaSecilirdi = false;
  for (const [i, k] of satirlar.entries()) {
    if (k.ilac_id || !String(k.urun_adi || '').trim()) continue;
    // Öğrenilmiş eşleşme çelişiyorsa ürünü kullanıcı seçer
    if (/^ESL_HAFIZA/.test(satirAdaylari(k, { subeId: f.sube_id, ted: tedarikciAnahtari(f) }).kural_kodu || '')) continue;
    let bulunan = bulunanlar.get(k.id) || null;
    // İnternette bulunan barkod ilaç listesinde başka bir ürünse kullanılmaz
    const listedeki = bulunan && Rehber.bul(bulunan.barkod);
    if (listedeki && adCeliskisi(k.urun_adi, listedeki.ad).length) bulunan = null;
    if (!bulunan && k.barkod) {
      const t = Rehber.bul(k.barkod);
      // Belgedeki barkod listede başka bir ürününse okuma yanlıştır; listede yoksa yalnız sağlaması tutan barkod alınır
      if (t ? adCeliskisi(k.urun_adi, t.ad).length : !gtinGecerli(k.barkod)) continue;
      bulunan = { barkod: k.barkod };
    }
    if (!bulunan) {
      const { kesin, esit, hepsi } = resmiListedeBul(k.urun_adi, Rehber.adayHavuzu);
      // Aynı ürünün birden çok barkodu varsa güncel fiyat listesinde olan tek barkod satıştadır
      const satistaki = esit.filter((t) => listeFiyati(t.barkod) > 0);
      bulunan = kesin || (satistaki.length === 1 ? satistaki[0] : null) || fiyatiTutan(k, hepsi);
      if (!bulunan) {
        bulunan = tekUyan(k.urun_adi, hepsi, Rehber.adayHavuzu, { psf: k.psf, fiyat: listeFiyati });
        if (bulunan) tahmini.push(`${k.sira}. satır: ${bulunan.ad}`);
      }
      if (!bulunan && hepsi.length && k.psf > 0) fiyatlaSecilirdi = true;
    }
    if (!bulunan || !gtinGecerli(bulunan.barkod)) continue;
    const varolan = barkodlaBul(bulunan.barkod)?.ilac;
    if (varolan && adCeliskisi(k.urun_adi, varolan.ad).length) continue;
    satiriBagla(f, k, varolan?.id ?? urunAc(f, k, bulunan, maliyetler[i].net_birim_dahil, notlar), sadeBarkod(bulunan.barkod), kullaniciId);
  }
  if (tahmini.length) notlar.push(`Ürün adı faturada eksikti, ilaç listesinde uyan tek ürün seçildi; kutuyla karşılaştırın. ${tahmini.join('; ')}.`);
  if (fiyatlaSecilirdi && !LF.listeYuklu()) notlar.push('Fiyat listesi yüklü değil. Yüklenince program adı eksik ürünleri fiyatından da tanır: Stok → Zam günü hazırlığı → Fiyat listesi yükle.');
}

// Açık işlem içinde çağrılır. Dönüş: { tedarikciId, notlar }
// yalnizUrun: okuması şüpheli faturada yalnız kanıtlı ürün bağlanır, kart ve birim kararı kullanıcıya kalır. birimElle: birimi kendi yazacak
function tamamla(f, { kullaniciId = null, bulunanlar, yalnizUrun = false, birimElle = false } = {}) {
  if (!db.isTransaction) throw new Error('Fatura tamamlama için açık işlem gerekli');
  const notlar = [];
  const tedarikciId = yalnizUrun ? null : tedarikciHazirla(f, notlar);
  urunleriHazirla(f, satirlariOku(f.id), kullaniciId, notlar, bulunanlar);
  if (!yalnizUrun && !birimElle && f.kaynak !== 'elle') birimHazirla(satirlariOku(f.id), notlar);
  if (notlar.length) {
    const eski = JSON.parse(db.prepare('SELECT uyarilar FROM faturalar WHERE id = ?').get(f.id)?.uyarilar || '[]');
    db.prepare('UPDATE faturalar SET uyarilar = ? WHERE id = ?').run(JSON.stringify([...new Set([...eski, ...notlar])].slice(0, 30)), f.id);
  }
  return { tedarikciId, notlar };
}

// Yapay zekâya sorulacak satırlar: katalogda ve kesin listede bulunamayan, barkodu yazmayan
function aranacaklar(f) {
  return satirlariOku(f.id).filter((k) => !k.ilac_id && !k.barkod && String(k.urun_adi || '').trim()
    && !/^ESL_HAFIZA/.test(satirAdaylari(k, { subeId: f.sube_id, ted: tedarikciAnahtari(f) }).kural_kodu || ''))
    .map((k) => ({ anahtar: k.id, ad: k.urun_adi, adaylar: resmiListedeBul(k.urun_adi, Rehber.adayHavuzu).adaylar.map((t) => ({ barkod: t.barkod, ad: t.ad })) }));
}

module.exports = { tamamla, aranacaklar };
