// Akilli uyarilar ve oneriler: stok bitis tahmini, SKT indirim onerisi, olu stok ve gun sonu ozeti.
// Hepsi mevcut satis/stok/parti verisinden hesaplanir; yeni tablo gerektirmez.
const { iptalsizSatis } = require('./satisIptali');
const { db } = require('./db');
const { ciroFisleri, ciroKalemleri, MALIYETI_EKSIK } = require('./netCiro');
const { sktKampanyalariniKapat } = require('./kampanyalar');
const { stokYeterlilik } = require('./stokAnaliz');
const { sqlSaatFarki, yerelSimdi } = require('./zaman');
const { ASISTAN_SATIS_KOSULU } = require('./kisiselVeriMaske');
const GC = require('./geriCagirma');

const yuvarla = (n) => Math.round((n || 0) * 100) / 100;
const SIN = { bitmek_uzere: 8, skt_indirim: 8, olu_stok: 3 };

// Stogu 5 gunden az yetecek (ya da bitmis ama satilan) urunler; en acil olan basta
function bitmekUzere(subeId, gun = 5, analiz = stokYeterlilik(subeId)) {
  return analiz
    .filter((r) => r.son_satis > 0 && r.yetecek_gun !== null && r.yetecek_gun <= gun)
    .sort((a, b) => a.yetecek_gun - b.yetecek_gun || b.gunluk_ortalama - a.gunluk_ortalama)
    .map((r) => ({
      ilac_id: r.ilac_id,
      ad: r.ad,
      stok: r.stok,
      yetecek_gun: r.yetecek_gun,
      gunluk_ortalama: r.gunluk_ortalama,
      onerilen_adet: Math.max(1, Math.ceil(r.gunluk_ortalama * 30) - r.stok),
      durum: r.stok === 0 ? 'bitti' : r.yetecek_gun <= 1 ? 'yarin_biter' : 'yakinda'
    }));
}

// Partinin SKT'sine kadar beklenen satisi miktarin altindaysa fazlasi icin indirim onerilir
function indirimYuzdesi(kalanGun) {
  if (kalanGun <= 30) return 30;
  if (kalanGun <= 60) return 20;
  return 10;
}

function sktIndirim(subeId, bugun, pencere = 90, analiz, { saltOkunur = false } = {}) {
  if (!saltOkunur) sktKampanyalariniKapat(bugun);
  const hiz = new Map((analiz ?? stokYeterlilik(subeId)).map((r) => [r.ilac_id, r.gunluk_ortalama]));
  const partiler = db
    .prepare(
      `SELECT p.id, p.ilac_id, i.ad, i.alis_fiyati, i.satis_fiyati, i.receteli, p.parti_no, p.skt, p.miktar
       FROM ilac_partileri p JOIN ilaclar i ON i.id = p.ilac_id
       WHERE p.sube_id = ? AND p.miktar > 0 AND p.skt IS NOT NULL AND p.skt <= date(?, ?)
       ORDER BY p.skt`
    )
    .all(subeId, bugun, `+${pencere} days`);
  // Geri çağrılan parti indirimle satılmaz; miadı geçmişse ayırma listesinde kalır
  const cagrilan = new Set(GC.cagrilanPartiKimlikleri(subeId));
  // Urun icin zaten gecerli (aktif, suresi dolmamis) bir kampanya varsa tekrar onerilmez
  const kampanyali = new Set(
    db
      .prepare(
        `SELECT hedef_deger FROM kampanyalar WHERE aktif = 1 AND hedef_tip = 'urun' AND (bitis IS NULL OR bitis >= ?) AND (skt_sube_id IS NULL OR skt_sube_id = ?)`
      )
      .all(bugun, subeId)
      .map((k) => String(k.hedef_deger))
  );
  const gunFarki = (skt) => Math.round((Date.parse(skt + 'T00:00:00Z') - Date.parse(bugun + 'T00:00:00Z')) / 86400000);
  const sonuc = [];
  for (const p of partiler) {
    const kalan = gunFarki(p.skt);
    if (kalan < 0) {
      sonuc.push({ ...ozet(p, kalan), tur: 'dolmus', fazla: p.miktar, onerilen_indirim: null, tahmini_zarar: yuvarla(p.miktar * p.alis_fiyati) });
      continue;
    }
    if (cagrilan.has(p.id)) continue;
    const beklenen = Math.floor((hiz.get(p.ilac_id) || 0) * kalan);
    const fazla = p.miktar - beklenen;
    if (fazla <= 0) continue;
    const yuzde = indirimYuzdesi(kalan);
    sonuc.push({
      ...ozet(p, kalan),
      tur: 'yaklasan',
      fazla,
      onerilen_indirim: yuzde,
      indirimli_fiyat: yuvarla(p.satis_fiyati * (1 - yuzde / 100)),
      tahmini_zarar: yuvarla(fazla * p.alis_fiyati)
    });
  }
  for (const x of sonuc) x.kampanya_var = kampanyali.has(String(x.ilac_id)) ? 1 : 0;
  // Suresi dolmuslar once, sonra en cok zarar riski olanlar
  return sonuc.sort((a, b) => (a.tur === 'dolmus' ? -1 : 0) - (b.tur === 'dolmus' ? -1 : 0) || b.tahmini_zarar - a.tahmini_zarar);
}

function ozet(p, kalan) {
  return { parti_id: p.id, ilac_id: p.ilac_id, ad: p.ad, parti_no: p.parti_no, skt: p.skt, kalan_gun: kalan, miktar: p.miktar, satis_fiyati: p.satis_fiyati, receteli: p.receteli ? 1 : 0 };
}

function oluStok(subeId, gun = 90, kosul = '') {
  const satirlar = db
    .prepare(
      `WITH satilanlar AS (
         SELECT sk.ilac_id
         FROM satislar sa JOIN satis_kalemleri sk ON sk.satis_id = sa.id
         WHERE ${iptalsizSatis('sa')} AND sa.sube_id = ?1 AND sa.tarih >= datetime('now', ?2) ${kosul}
         GROUP BY sk.ilac_id
       )
       SELECT i.id AS ilac_id, i.ad, s.stok, ROUND(s.stok * i.alis_fiyati, 2) AS bagli_sermaye
       FROM ilac_stok s JOIN ilaclar i ON i.id = s.ilac_id
       LEFT JOIN satilanlar sa ON sa.ilac_id = i.id
       WHERE s.sube_id = ?1 AND s.stok > 0 AND sa.ilac_id IS NULL
       ORDER BY bagli_sermaye DESC, i.id`
    )
    .all(subeId, `-${gun} days`);
  return {
    gun,
    adet: satirlar.length,
    bagli_sermaye: yuvarla(satirlar.reduce((t, r) => t + r.bagli_sermaye, 0)),
    ilk: satirlar.slice(0, SIN.olu_stok)
  };
}

function gunSonu(subeId, bugun, { asistan = false } = {}) {
  const fark = sqlSaatFarki();
  const kosul = asistan ? ASISTAN_SATIS_KOSULU : '';
  // Asistan suzgeci satisa bakar; iade, satisi suzgecten gecmisse duser
  const gunde = (t, onceki = '') => `${t}.sube_id = ? AND date(${t}.tarih, ?) = date(?${onceki}) ${kosul}`;
  const donem = [subeId, fark, bugun, subeId, fark, bugun];
  const s = db
    .prepare(`SELECT COALESCE(SUM(satis), 0) AS adet, COALESCE(SUM(ciro), 0) AS ciro FROM (${ciroFisleri(gunde('sa'), gunde('i'))})`)
    .get(...donem);
  const kalemler = ciroKalemleri(gunde('sa'), gunde('i'));
  const k = db.prepare(`SELECT SUM(kar) AS kar, ${MALIYETI_EKSIK} AS maliyeti_eksik FROM (${kalemler})`).get(...donem);
  const dun = db
    .prepare(`SELECT COALESCE(SUM(ciro), 0) AS ciro FROM (${ciroFisleri(gunde('sa', ", '-1 day'"), gunde('i', ", '-1 day'"))})`)
    .get(...donem).ciro;
  const eniyi = db
    .prepare(
      `SELECT MAX(ilac_adi) AS ad, SUM(adet) AS adet FROM (${kalemler}) GROUP BY ilac_id HAVING SUM(adet) > 0 ORDER BY adet DESC LIMIT 1`
    )
    .get(...donem);
  return {
    tarih: bugun,
    satis_adedi: s.adet,
    ciro: yuvarla(s.ciro),
    // Satis varken hicbirinin maliyeti bilinmiyorsa kar bos kalir
    kar: k.kar === null && k.maliyeti_eksik ? null : yuvarla(k.kar),
    maliyeti_eksik: k.maliyeti_eksik,
    dun_ciro: yuvarla(dun),
    en_cok_satan: eniyi || null
  };
}

function oneriler(subeId, { asistan = false } = {}) {
  const bugun = yerelSimdi().toISOString().slice(0, 10);
  const analiz = stokYeterlilik(subeId, { asistan });
  const bitiyor = bitmekUzere(subeId, 5, analiz);
  const skt = sktIndirim(subeId, bugun, 90, analiz, { saltOkunur: asistan });
  const olu = oluStok(subeId, 90, asistan ? ASISTAN_SATIS_KOSULU : '');
  const gs = gunSonu(subeId, bugun, { asistan });
  // Ozet cumleleri: web ve mobilde ayni metin gosterilir
  const mesajlar = [];
  if (bitiyor.length) {
    mesajlar.push({ tur: 'stok', onem: bitiyor.some((b) => b.durum !== 'yakinda') ? 'yuksek' : 'orta', metin: `${bitiyor.length} ürünün stoğu 5 günden az yetecek`, hedef: 'siparis' });
  }
  const dolmus = skt.filter((s) => s.tur === 'dolmus');
  if (dolmus.length) mesajlar.push({ tur: 'skt', onem: 'yuksek', metin: `${dolmus.length} partinin son kullanma tarihi geçmiş`, hedef: 'skt' });
  const yaklasan = skt.filter((s) => s.tur === 'yaklasan');
  if (yaklasan.length) {
    const zarar = yuvarla(yaklasan.reduce((t, s) => t + s.tahmini_zarar, 0));
    mesajlar.push({ tur: 'skt', onem: 'orta', metin: `${yaklasan.length} partide SKT öncesi satılamayacak stok var (olası zarar ${zarar} ₺)`, hedef: 'skt' });
  }
  if (olu.adet) mesajlar.push({ tur: 'olu_stok', onem: 'dusuk', metin: `${olu.adet} ürün ${olu.gun} gündür satılmadı (bağlı sermaye ${olu.bagli_sermaye} ₺)`, hedef: 'olu_stok' });
  return {
    tarih: bugun,
    mesajlar,
    bitmek_uzere: bitiyor.slice(0, SIN.bitmek_uzere),
    bitmek_uzere_toplam: bitiyor.length,
    skt_indirim: skt.slice(0, SIN.skt_indirim),
    skt_indirim_toplam: skt.length,
    olu_stok: olu,
    gun_sonu: gs
  };
}

// Kasiyer kâr, maliyet ve zarar rakamlarini gormez (muhasebe/rapor ekranlariyla ayni kural).
// Hem /api/oneriler hem yapay zeka asistani bu suzgecten gecirir.
const maliyetGorebilirMi = (rol) => rol === 'admin' || rol === 'eczaci';
function alanCikar(kayit, alan) {
  const sonuc = { ...kayit };
  delete sonuc[alan];
  return sonuc;
}

function rolIcinSuz(o, rol) {
  if (maliyetGorebilirMi(rol)) return o;
  const gunSonu = alanCikar(alanCikar(o.gun_sonu, 'kar'), 'maliyeti_eksik');
  return {
    ...o,
    mesajlar: o.mesajlar.map((m) => ({ ...m, metin: m.metin.replace(/ \((olası zarar|bağlı sermaye) [^)]*\)/, '') })),
    skt_indirim: o.skt_indirim.map((x) => alanCikar(x, 'tahmini_zarar')),
    olu_stok: { gun: o.olu_stok.gun, adet: o.olu_stok.adet, ilk: o.olu_stok.ilk.map((x) => alanCikar(x, 'bagli_sermaye')) },
    gun_sonu: gunSonu
  };
}

module.exports = { oneriler, bitmekUzere, sktIndirim, oluStok, gunSonu, indirimYuzdesi, rolIcinSuz, maliyetGorebilirMi };
