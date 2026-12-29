// Muhasebe ozeti: hasilat, iadeler, maliyet, gider, alis faturalari, brut/net kazanc ve kasa raporlari.
// Satis saatleri DB'de UTC tutulur; gunler yerel takvime (zaman.js) gore sayilir.
const express = require('express');
const { iptalsizSatis, iptalsizIade } = require('../satisIptali');
const { db } = require('../db');
const { gunlukTahsilat, veresiyeAlacagi } = require('../cari');
const { requireRole } = require('../auth');
const { tutarOku } = require('../girdi');
const { sendCsv, sendPdf } = require('../export');
const { yerelGun, sqlYerelGun: gunSql, sqlDizinliYerelGunAraligi, GUN_DENETIMI: TARIH } = require('../zaman');
const { cariDonemOku, cariDonemi, cariHareketleri, acikCariFaturalari, cariBakiye, cariRaporSatirlari } = require('../cariDonem');
const { alisDonemi } = require('../alisDonem');
const {
  belgeTuruOku, iadeNedeniCoz, kaynakFaturaDogrula, iadeKalemleriniDogrula, cariTersKayitOlustur, TERSLENMEMIS, ayniIadeHareketi
} = require('../faturaHareketi');
const { gerekceOku, anlikGoruntu, revizyonArtir, olayKaydet } = require('../faturaGecmisi');

const router = express.Router();
const y2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

function subeOku(req) {
  const q = Number(req.query.sube_id);
  if (req.user.rol === 'admin' && Number.isInteger(q) && q > 0) return q;
  return req.user.sube_id;
}

// ---- Hesaplamalar ----
function satisToplamlari(subeId, bas, bit) {
  const satis = db
    .prepare(
      `SELECT COUNT(*) AS adet, COALESCE(SUM(toplam_tutar), 0) AS ciro
       FROM satislar WHERE ${iptalsizSatis()} AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')}`
    )
    .get(subeId, bas, bit, bas, bit);
  const maliyet = db
    .prepare(
      `SELECT COALESCE(SUM(k.alis_fiyati * k.adet), 0) AS m
       FROM satis_kalemleri k JOIN satislar s ON s.id = k.satis_id
       WHERE ${iptalsizSatis('s')} AND s.sube_id = ? AND ${sqlDizinliYerelGunAraligi('s.tarih')}`
    )
    .get(subeId, bas, bit, bas, bit).m;
  const iade = db
    .prepare(
      `SELECT COUNT(*) AS adet, COALESCE(SUM(toplam_tutar), 0) AS tutar
       FROM iadeler WHERE ${iptalsizIade()} AND sube_id = ? AND ${gunSql('tarih')} BETWEEN ? AND ?`
    )
    .get(subeId, bas, bit);
  // Stoga geri alinan iadenin maliyeti dusulur; stoga alinmayan (fire) iadenin maliyeti zarar olarak kalir
  const iadeMaliyet = db
    .prepare(
      `SELECT COALESCE(SUM(ik.alis_fiyati * ik.adet), 0) AS m
       FROM iade_kalemleri ik JOIN iadeler i ON i.id = ik.iade_id
       WHERE ${iptalsizIade('i')} AND i.sube_id = ? AND i.stoga_alindi = 1 AND ${gunSql('i.tarih')} BETWEEN ? AND ?`
    )
    .get(subeId, bas, bit).m;
  return {
    satis_adedi: satis.adet,
    brut_hasilat: y2(satis.ciro),
    iade_adedi: iade.adet,
    iade_tutari: y2(iade.tutar),
    maliyet: y2(maliyet - iadeMaliyet)
  };
}

function giderToplamlari(subeId, bas, bit) {
  const satirlar = db
    .prepare('SELECT kategori, COALESCE(SUM(tutar), 0) AS toplam FROM giderler WHERE sube_id = ? AND tarih BETWEEN ? AND ? GROUP BY kategori')
    .all(subeId, bas, bit);
  const kategoriler = {};
  let isletme = 0;
  let tedarik = 0;
  for (const s of satirlar) {
    kategoriler[s.kategori] = y2(s.toplam);
    // Tedarik giderleri mal alimidir; maliyet (SMM) zaten satis anindaki alis fiyatindan duser, cifte sayilmasin
    if (s.kategori === 'tedarik') tedarik += s.toplam;
    else isletme += s.toplam;
  }
  return { kategoriler, isletme_giderleri: y2(isletme), tedarik_giderleri: y2(tedarik) };
}

function alisToplamlari(cariDonem) {
  const tl = cariDonem.para_birimleri.find((g) => g.para_birimi === 'TRY');
  return {
    alis_faturalari: tl?.yeni_borc ?? 0,
    alis_fatura_adedi: tl?.fatura_adedi ?? 0,
    alis_iadeleri: tl?.iade ?? 0,
    net_alis: tl ? y2(tl.yeni_borc - tl.iade) : 0,
    tedarikci_odemeleri: tl?.odeme ?? 0
  };
}

function borcDurumu(subeId, hareketler) {
  const bugun = yerelGun();
  let borc = 0;
  let gecikmis = 0;
  for (const f of acikCariFaturalari(hareketler)) {
    if (f.para_birimi !== 'TRY') continue;
    borc += f.kalan;
    const vade = f.vade_tarihi || f.hareket_gunu;
    if (vade && vade < bugun) gecikmis += f.kalan;
  }
  return { tedarikci_borcu: y2(borc), vadesi_gecmis_borc: y2(gecikmis), veresiye_alacagi: veresiyeAlacagi(subeId) };
}

// SGK'ya kesilen faturanın geliri satış anında ciroya girmiştir: alacak, ödeme ve kesinti burada yalnız bilgidir, kâra karışmaz
function sgkDurumu(subeId, bas, bit) {
  const R = require('../sgkAlacakRapor');
  const o = R.ozet(subeId);
  const h = R.donemHareketi(subeId, bas, bit);
  return { sgk_alacagi: o.acik_net_kurus / 100, sgk_geciken_alacak: o.gecikmis_kurus / 100, sgk_gelen_odeme: h.odeme_kurus / 100, sgk_kesintisi: h.kesinti_kurus / 100 };
}

function ozetHesapla(subeId, bas, bit) {
  const s = satisToplamlari(subeId, bas, bit);
  const g = giderToplamlari(subeId, bas, bit);
  const hareketler = cariHareketleri(subeId);
  const cari_donem = cariDonemi(subeId, { bas, bit }, hareketler);
  const netHasilat = y2(s.brut_hasilat - s.iade_tutari);
  const brutKar = y2(netHasilat - s.maliyet);
  const netKar = y2(brutKar - g.isletme_giderleri);
  return {
    baslangic: bas,
    bitis: bit,
    ...s,
    net_hasilat: netHasilat,
    brut_kar: brutKar,
    brut_marj: netHasilat > 0 ? y2((brutKar / netHasilat) * 100) : 0,
    ...g,
    net_kar: netKar,
    net_marj: netHasilat > 0 ? y2((netKar / netHasilat) * 100) : 0,
    ...alisToplamlari(cari_donem),
    kesinlesmis_alis: alisDonemi(subeId, { bas, bit }),
    cari_donem,
    ...borcDurumu(subeId, hareketler),
    ...sgkDurumu(subeId, bas, bit)
  };
}

// Gunluk kazanc tablosu
function gunlukHesapla(subeId, bas, bit) {
  const gunler = {};
  const gun = (t) => (gunler[t] ||= { tarih: t, satis_adedi: 0, brut_hasilat: 0, iade_tutari: 0, maliyet: 0, gider: 0 });

  for (const r of db
    .prepare(
      `SELECT ${gunSql('tarih')} AS g, COUNT(*) AS adet, SUM(toplam_tutar) AS ciro FROM satislar
       WHERE ${iptalsizSatis()} AND sube_id = ? AND ${gunSql('tarih')} BETWEEN ? AND ? GROUP BY g`
    )
    .all(subeId, bas, bit)) {
    gun(r.g).satis_adedi = r.adet;
    gun(r.g).brut_hasilat = r.ciro;
  }
  for (const r of db
    .prepare(
      `SELECT ${gunSql('s.tarih')} AS g, SUM(k.alis_fiyati * k.adet) AS m FROM satis_kalemleri k JOIN satislar s ON s.id = k.satis_id
       WHERE ${iptalsizSatis('s')} AND s.sube_id = ? AND ${gunSql('s.tarih')} BETWEEN ? AND ? GROUP BY g`
    )
    .all(subeId, bas, bit)) {
    gun(r.g).maliyet += r.m;
  }
  for (const r of db
    .prepare(
      `SELECT ${gunSql('tarih')} AS g, SUM(toplam_tutar) AS t FROM iadeler
       WHERE ${iptalsizIade()} AND sube_id = ? AND ${gunSql('tarih')} BETWEEN ? AND ? GROUP BY g`
    )
    .all(subeId, bas, bit)) {
    gun(r.g).iade_tutari = r.t;
  }
  for (const r of db
    .prepare(
      `SELECT ${gunSql('i.tarih')} AS g, SUM(ik.alis_fiyati * ik.adet) AS m FROM iade_kalemleri ik JOIN iadeler i ON i.id = ik.iade_id
       WHERE ${iptalsizIade('i')} AND i.sube_id = ? AND i.stoga_alindi = 1 AND ${gunSql('i.tarih')} BETWEEN ? AND ? GROUP BY g`
    )
    .all(subeId, bas, bit)) {
    gun(r.g).maliyet -= r.m;
  }
  for (const r of db
    .prepare("SELECT tarih AS g, SUM(tutar) AS t FROM giderler WHERE sube_id = ? AND kategori != 'tedarik' AND tarih BETWEEN ? AND ? GROUP BY g")
    .all(subeId, bas, bit)) {
    gun(r.g).gider = r.t;
  }

  return Object.values(gunler)
    .sort((a, b) => a.tarih.localeCompare(b.tarih))
    .map((g) => {
      const net = g.brut_hasilat - g.iade_tutari;
      const brut = net - g.maliyet;
      return {
        tarih: g.tarih,
        satis_adedi: g.satis_adedi,
        brut_hasilat: y2(g.brut_hasilat),
        iade_tutari: y2(g.iade_tutari),
        net_hasilat: y2(net),
        maliyet: y2(g.maliyet),
        brut_kar: y2(brut),
        gider: y2(g.gider),
        net_kar: y2(brut - g.gider)
      };
    });
}

// Kasa raporu: gunluk odeme kirilimi (nakit/kart/SGK/veresiye), tahsilat, iade, kasa giris-cikis
function kasaHesapla(subeId, bas, bit) {
  const gunler = {};
  const bos = (t) => ({ tarih: t, nakit: 0, kart: 0, sgk: 0, veresiye: 0, hediye_ceki: 0, ozel_sigorta: 0, doviz: 0, veresiye_nakit_iade: 0, hediye_ceki_nakit_iade: 0, tahsilat: 0, tahsilat_havale: 0, tahsilat_cek: 0, iade: 0, kasa_giris: 0, kasa_cikis: 0, cek_satis: 0 });
  const gun = (t) => (gunler[t] ||= bos(t));
  const alanOf = (tip) => (tip === 'nakit' ? 'nakit' : tip === 'sgk' ? 'sgk' : tip === 'veresiye' ? 'veresiye' : 'kart');

  for (const r of db
    .prepare(
      `SELECT ${gunSql('tarih')} AS g, odeme_tipi, SUM(toplam_tutar - COALESCE(hediye_ceki_tutari, 0) - COALESCE(sigorta_tutari, 0)) AS t FROM satislar
       WHERE ${iptalsizSatis()} AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')} AND odeme_tipi != 'karma' GROUP BY g, odeme_tipi`
    )
    .all(subeId, bas, bit, bas, bit)) {
    gun(r.g)[alanOf(r.odeme_tipi)] += r.t;
  }
  // Hediye cekiyle odenen kisim: ciro ama kasaya girmez
  for (const r of db
    .prepare(
      `SELECT ${gunSql('tarih')} AS g, SUM(hediye_ceki_tutari) AS t FROM satislar
       WHERE ${iptalsizSatis()} AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')} AND hediye_ceki_tutari > 0 GROUP BY g`
    )
    .all(subeId, bas, bit, bas, bit)) {
    gun(r.g).hediye_ceki += r.t;
  }
  // Ozel sigorta kurum payi: ciro ama kurumdan alacak; dovizli nakit: TL kasasi yerine doviz kasasina girer
  for (const r of db
    .prepare(
      `SELECT ${gunSql('tarih')} AS g, SUM(COALESCE(sigorta_tutari, 0)) AS sig, SUM(CASE WHEN doviz_cinsi IS NOT NULL THEN ROUND(doviz_tutari * doviz_kuru, 2) ELSE 0 END) AS dvz
       FROM satislar WHERE ${iptalsizSatis()} AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')} AND (sigorta_tutari > 0 OR doviz_cinsi IS NOT NULL) GROUP BY g`
    )
    .all(subeId, bas, bit, bas, bit)) {
    const d = gun(r.g);
    d.ozel_sigorta += r.sig;
    d.doviz += r.dvz;
    d.nakit -= r.dvz;
  }
  for (const r of db
    .prepare(
      `SELECT ${gunSql('sa.tarih')} AS g, so.odeme_tipi, SUM(so.tutar) AS t FROM satis_odemeleri so JOIN satislar sa ON sa.id = so.satis_id
       WHERE ${iptalsizSatis('sa')} AND sa.sube_id = ? AND ${sqlDizinliYerelGunAraligi('sa.tarih')} GROUP BY g, so.odeme_tipi`
    )
    .all(subeId, bas, bit, bas, bit)) {
    gun(r.g)[alanOf(r.odeme_tipi)] += r.t;
  }
  const gt = gunlukTahsilat();
  for (const r of db
    .prepare(
      `SELECT ${gunSql('tarih')} AS g, odeme_tipi, SUM(${gt.tutar}) AS t FROM cari_hareketler
       WHERE ${gt.kosul} AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')} GROUP BY g, odeme_tipi`
    )
    .all(subeId, bas, bit, bas, bit)) {
    const d = gun(r.g);
    d.tahsilat += r.t;
    // Havale/EFT bankaya gelir, çek/senet kasada para değildir: nakit ve karta girmez
    d[r.odeme_tipi === 'kredi_karti' ? 'kart' : r.odeme_tipi === 'havale' ? 'tahsilat_havale' : r.odeme_tipi === 'cek_senet' ? 'tahsilat_cek' : 'nakit'] += r.t;
  }
  for (const r of db
    .prepare(
      `SELECT ${gunSql('tarih')} AS g, odeme_tipi, SUM(toplam_tutar) AS t, SUM(COALESCE(hediye_ceki_tutari, 0)) AS cek, SUM(COALESCE(sigorta_tutari, 0)) AS sig FROM iadeler
       WHERE ${iptalsizIade()} AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')} AND odeme_tipi != 'karma' GROUP BY g, odeme_tipi`
    )
    .all(subeId, bas, bit, bas, bit)) {
    const d = gun(r.g);
    d.iade += r.t;
    d.hediye_ceki -= r.cek;
    d.ozel_sigorta -= r.sig;
    d[alanOf(r.odeme_tipi)] -= r.t - r.cek - r.sig;
  }
  for (const r of db
    .prepare(
      `SELECT ${gunSql('i.tarih')} AS g, i.toplam_tutar - COALESCE(i.hediye_ceki_tutari, 0) - COALESCE(i.sigorta_tutari, 0) AS t, COALESCE(i.hediye_ceki_tutari, 0) AS cek,
              COALESCE(i.sigorta_tutari, 0) AS sig,
              (SELECT COALESCE(SUM(toplam_tutar - COALESCE(hediye_ceki_tutari, 0) - COALESCE(sigorta_tutari, 0)), 0) FROM iadeler
               WHERE satis_id = i.satis_id AND odeme_tipi = 'karma' AND id < i.id) AS onceki_iade,
              (SELECT COALESCE(SUM(tutar), 0) FROM satis_odemeleri WHERE satis_id = i.satis_id AND odeme_tipi = 'nakit') AS nakit,
              (SELECT COALESCE(SUM(tutar), 0) FROM satis_odemeleri WHERE satis_id = i.satis_id) AS toplam
       FROM iadeler i WHERE ${iptalsizIade('i')} AND i.sube_id = ? AND ${sqlDizinliYerelGunAraligi('i.tarih')} AND i.odeme_tipi = 'karma'`
    )
    .all(subeId, bas, bit, bas, bit)) {
    // Nakit payı kasa kapanışındaki gibi birikimli yuvarlanır (routes/kasaKapanislari.js gununOzeti): parça iadelerin toplamı satışın nakdini aşmaz
    const oran = r.toplam ? r.nakit / r.toplam : 0;
    const nakitPay = y2((r.onceki_iade + r.t) * oran) - y2(r.onceki_iade * oran);
    const d = gun(r.g);
    d.iade += r.t + r.cek + r.sig;
    d.hediye_ceki -= r.cek;
    d.ozel_sigorta -= r.sig;
    d.nakit -= nakitPay;
    d.kart -= r.t - nakitPay;
  }
  // Veresiye iadesinde nakit geri verilen kisim (iptaller dahil): kasa kapanisi ile ayni kural
  for (const r of db
    .prepare(
      `SELECT ${gunSql('tarih')} AS g, SUM(nakit_iade) AS t FROM iadeler
       WHERE nakit_iade > 0 AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')} GROUP BY g`
    )
    .all(subeId, bas, bit, bas, bit)) {
    const d = gun(r.g);
    d.nakit -= r.t;
    d.veresiye += r.t;
    d.veresiye_nakit_iade += r.t;
  }
  // Hediye ceki payi nakit verilen iadeler (iptaller dahil): kasa kapanisi ile ayni kural
  for (const r of db
    .prepare(
      `SELECT ${gunSql('i.tarih')} AS g, SUM(${require('../hediyeCeki').CEK_NAKDI('i')}) AS t FROM iadeler i
       WHERE i.hediye_ceki_tutari > 0 AND i.sube_id = ? AND ${sqlDizinliYerelGunAraligi('i.tarih')} GROUP BY g`
    )
    .all(subeId, bas, bit, bas, bit)) {
    const d = gun(r.g);
    d.nakit -= r.t;
    d.hediye_ceki += r.t;
    d.hediye_ceki_nakit_iade += r.t;
  }
  // Hediye ceki satisi/iptali: para kasaya (nakit) ya da POS'a (kart) girer/cikar; ciro degil
  for (const [g, c] of Object.entries(require('../hediyeCeki').cekSatislariGunluk(subeId, gunSql, bas, bit))) {
    const d = gun(g);
    d.nakit += c.satis_nakit - c.iptal_nakit;
    d.kart += c.satis_kart - c.iptal_kart;
    d.cek_satis += c.satis_nakit + c.satis_kart - c.iptal_nakit - c.iptal_kart;
  }
  for (const r of db
    .prepare(
      `SELECT ${gunSql('tarih')} AS g, tip, SUM(tutar) AS t FROM kasa_hareketleri
       WHERE sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')} GROUP BY g, tip`
    )
    .all(subeId, bas, bit, bas, bit)) {
    gun(r.g)[r.tip === 'giris' ? 'kasa_giris' : 'kasa_cikis'] += r.t;
  }

  const kapanislar = Object.fromEntries(
    db.prepare('SELECT tarih, fark FROM kasa_kapanislari WHERE sube_id = ? AND tarih BETWEEN ? AND ?').all(subeId, bas, bit).map((k) => [k.tarih, k.fark])
  );

  return Object.values(gunler)
    .sort((a, b) => a.tarih.localeCompare(b.tarih))
    .map((d) => {
      const satirlar = {};
      for (const [k, v] of Object.entries(d)) satirlar[k] = k === 'tarih' ? v : y2(v);
      satirlar.ciro = y2(d.nakit + d.kart + d.sgk + d.veresiye + d.hediye_ceki + d.ozel_sigorta + d.doviz - (d.tahsilat - d.tahsilat_havale - d.tahsilat_cek) - d.cek_satis);
      satirlar.beklenen_nakit = y2(d.nakit + d.kasa_giris - d.kasa_cikis);
      satirlar.kasa_farki = d.tarih in kapanislar ? y2(kapanislar[d.tarih]) : null;
      return satirlar;
    });
}

function faturalarHesapla(subeId, bas, bit) {
  const hareketler = cariHareketleri(subeId);
  const kalanlar = new Map(acikCariFaturalari(hareketler).map((f) => [f.id, f.kalan]));
  const bugun = yerelGun();
  const turler = { yeni_borc: 'Fatura', iade: 'Alış iadesi', duzeltme: 'Düzeltme', odeme: 'Ödeme' };
  return hareketler
    .filter((h) => h.hareket_gunu >= bas && h.hareket_gunu <= bit)
    .sort((a, b) => b.hareket_gunu.localeCompare(a.hareket_gunu) || b.id - a.id)
    .map((h) => {
      const borc = h.tip === 'fatura' && h.tutar > 0 && h.para_birimi;
      const kalan = borc ? kalanlar.get(h.id) ?? 0 : null;
      const vade = h.vade_tarihi || null;
      let durum = '';
      if (borc) durum = kalan <= 0.005 ? 'Ödendi' : vade && vade < bugun ? 'Vadesi geçti' : 'Açık';
      return {
        id: h.id,
        tarih: h.hareket_gunu,
        tur: turler[h.hareket_turu],
        firma_adi: h.firma_adi,
        belge_no: h.belge_no || '',
        vade_tarihi: vade || '',
        tutar: y2(h.tutar),
        para_birimi: h.para_birimi,
        kalan,
        durum,
        aciklama: h.aciklama || '',
        fatura_id: h.fatura_id ?? null,
        kaynak_fatura_id: h.kaynak_fatura_id ?? null,
        iade_nedeni: h.iade_nedeni ?? null,
        ters_hareket_id: h.ters_hareket_id ?? null,
        kdv_haric: h.kdv_haric ?? null,
        kdv: h.kdv ?? null
      };
    });
}

// ---- Cikti yardimcilari ----
// Kuruşlu tutar dosyada virgülle yazılır: Türkçe Excel "12.5" yazısını 12 Mayıs yapar. Ekran verisi değişmez.
const kurusluSayi = (v) => (typeof v === 'number' && !Number.isInteger(v) ? v.toFixed(2).replace('.', ',') : v);
function cikti(req, res, ad, baslik, satirlar, kolonlar) {
  const format = req.query.format || 'json';
  if (format !== 'json') satirlar = satirlar.map((r) => Object.fromEntries(kolonlar.map((k) => [k.alan, kurusluSayi(r[k.alan])])));
  if (format === 'csv') sendCsv(res, ad + '.csv', satirlar, kolonlar);
  else if (format === 'pdf') sendPdf(res, ad + '.pdf', baslik, satirlar, kolonlar);
  else return false;
  return true;
}

const GUNLUK_KOLON = [
  { baslik: 'Tarih', alan: 'tarih' },
  { baslik: 'Satış', alan: 'satis_adedi' },
  { baslik: 'Brüt hasılat', alan: 'brut_hasilat' },
  { baslik: 'İade', alan: 'iade_tutari' },
  { baslik: 'Net hasılat', alan: 'net_hasilat' },
  { baslik: 'Maliyet', alan: 'maliyet' },
  { baslik: 'Brüt kâr', alan: 'brut_kar' },
  { baslik: 'Gider', alan: 'gider' },
  { baslik: 'Net kâr', alan: 'net_kar' }
];
const KASA_KOLON = [
  { baslik: 'Tarih', alan: 'tarih' },
  { baslik: 'Nakit', alan: 'nakit' },
  { baslik: 'Kart', alan: 'kart' },
  { baslik: 'SGK', alan: 'sgk' },
  { baslik: 'Veresiye', alan: 'veresiye' },
  { baslik: 'Hediye çeki ile ödenen', alan: 'hediye_ceki' },
  { baslik: 'Özel sigorta payı', alan: 'ozel_sigorta' },
  { baslik: 'Döviz (TL karşılığı)', alan: 'doviz' },
  { baslik: 'Tahsilat', alan: 'tahsilat' },
  { baslik: 'Tahsilatın havale/EFT kısmı', alan: 'tahsilat_havale' },
  { baslik: 'Tahsilatın çek/senet kısmı', alan: 'tahsilat_cek' },
  { baslik: 'Hediye çeki satışı', alan: 'cek_satis' },
  { baslik: 'İade', alan: 'iade' },
  { baslik: 'Kasa giriş', alan: 'kasa_giris' },
  { baslik: 'Kasa çıkış', alan: 'kasa_cikis' },
  { baslik: 'Beklenen nakit', alan: 'beklenen_nakit' },
  { baslik: 'Kasa farkı', alan: 'kasa_farki' }
];
const FATURA_KOLON = [
  { baslik: 'Tarih', alan: 'tarih' },
  { baslik: 'Tür', alan: 'tur' },
  { baslik: 'Firma', alan: 'firma_adi' },
  { baslik: 'Belge no', alan: 'belge_no' },
  { baslik: 'Vade', alan: 'vade_tarihi' },
  { baslik: 'Tutar', alan: 'tutar' },
  { baslik: 'Para birimi', alan: 'para_birimi' },
  { baslik: 'Kalan', alan: 'kalan' },
  { baslik: 'Durum', alan: 'durum' }
];
const OZET_ETIKETLERI = [
  ['brut_hasilat', 'Brüt hasılat (satışlar)'],
  ['iade_tutari', 'Müşteri iadeleri'],
  ['net_hasilat', 'Net hasılat'],
  ['maliyet', 'Satılan malın maliyeti'],
  ['brut_kar', 'Brüt kâr'],
  ['isletme_giderleri', 'İşletme giderleri'],
  ['net_kar', 'Net kâr'],
  ['alis_faturalari', 'Alış faturaları'],
  ['alis_iadeleri', 'Alış iadeleri'],
  ['net_alis', 'Net alış'],
  ['tedarikci_odemeleri', 'Tedarikçi ödemeleri'],
  ['tedarikci_borcu', 'Tedarikçi borcu (güncel)'],
  ['vadesi_gecmis_borc', 'Vadesi geçmiş borç'],
  ['veresiye_alacagi', 'Veresiye alacağı (güncel)'],
  ['sgk_alacagi', 'SGK alacağı (güncel, ciroya eklenmez)'],
  ['sgk_geciken_alacak', 'SGK alacağından geciken'],
  ['sgk_gelen_odeme', 'Dönemde gelen SGK ödemesi (ciroya eklenmez)'],
  ['sgk_kesintisi', 'Dönemde yazılan SGK kesintisi (bilgi)']
];

// ---- Rotalar ----
router.get('/aylik-paket/kolonlar', (req, res) => {
  res.json(require('../muhasebePaketi').PAKET_KOLONLARI);
});

router.post('/aylik-paket', async (req, res) => {
  const { ay, esleme = {} } = req.body;
  if (typeof ay !== 'string' || !/^\d{4}-(0[1-9]|1[0-2])$/.test(ay) || ay.startsWith('0000')) {
    return res.status(400).json({ error: 'Geçerli bir ay seçin.' });
  }
  const sube = subeOku(req);
  if (!db.prepare('SELECT id FROM subeler WHERE id = ?').get(sube ?? null)) {
    return res.status(404).json({ error: 'Şube bulunamadı' });
  }
  const { kolonlariDogrula, paketOlustur } = require('../muhasebePaketi');
  const kolonlar = kolonlariDogrula(esleme);
  if (!kolonlar) return res.status(400).json({ error: 'Sütun eşlemesi geçersiz.' });
  const zip = await paketOlustur(sube, ay, kolonlar);
  res.set('Cache-Control', 'no-store');
  res.attachment(`eczam-muhasebe-${ay}.zip`).send(zip);
});

router.get('/ozet', (req, res) => {
  const d = cariDonemOku(req.query);
  if (d.hata) return res.status(400).json({ error: d.hata });
  const ozet = ozetHesapla(subeOku(req), d.bas, d.bit);
  const satirlar = OZET_ETIKETLERI.map(([alan, etiket]) => ({ kalem: etiket, tutar: ozet[alan], para_birimi: 'TRY' }));
  satirlar.push(...cariRaporSatirlari(ozet.cari_donem));
  if (ozet.cari_donem.kontrol_bekliyor) satirlar.push({ kalem: 'Cari dönem hesabı', tutar: 'Kontrol bekliyor' });
  const c = cikti(req, res, `muhasebe-ozet-${d.bas}_${d.bit}`, `Muhasebe özeti ${d.bas} – ${d.bit}`, satirlar, [
    { baslik: 'Kalem', alan: 'kalem' },
    { baslik: 'Tutar', alan: 'tutar' },
    { baslik: 'Para birimi', alan: 'para_birimi' }
  ]);
  if (!c) res.json(ozet);
});

router.get('/gunluk', (req, res) => {
  const d = cariDonemOku(req.query);
  if (d.hata) return res.status(400).json({ error: d.hata });
  const satirlar = gunlukHesapla(subeOku(req), d.bas, d.bit);
  if (!cikti(req, res, `gunluk-kazanc-${d.bas}_${d.bit}`, `Günlük kazanç ${d.bas} – ${d.bit}`, satirlar, GUNLUK_KOLON)) res.json(satirlar);
});

router.get('/kasa', (req, res) => {
  const d = cariDonemOku(req.query);
  if (d.hata) return res.status(400).json({ error: d.hata });
  const subeId = subeOku(req);
  const satirlar = kasaHesapla(subeId, d.bas, d.bit);
  const { kapanisSonrasiNakit } = require('./kasaKapanislari');
  for (const s of satirlar) if (s.kasa_farki !== null) s.kapanis_sonrasi_nakit = kapanisSonrasiNakit(subeId, s.tarih);
  if (!cikti(req, res, `kasa-raporu-${d.bas}_${d.bit}`, `Kasa raporu ${d.bas} – ${d.bit}`, satirlar, KASA_KOLON)) res.json(satirlar);
});

router.get('/faturalar', (req, res) => {
  const d = cariDonemOku(req.query);
  if (d.hata) return res.status(400).json({ error: d.hata });
  const satirlar = faturalarHesapla(subeOku(req), d.bas, d.bit);
  if (!cikti(req, res, `alis-faturalari-${d.bas}_${d.bit}`, `Alış faturaları ${d.bas} – ${d.bit}`, satirlar, FATURA_KOLON)) res.json(satirlar);
});

// Alis iadesi (tedarikciye mal iadesi / iade faturasi): cari borcu azaltir, nakit odeme sayilmaz
router.post('/alis-iadesi', requireRole('admin', 'eczaci'), (req, res) => {
  const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const tedarikciId = Number(b.tedarikci_id);
  if (!Number.isSafeInteger(tedarikciId) || tedarikciId <= 0) return res.status(400).json({ error: 'Tedarikçi geçersiz' });
  const t = db.prepare('SELECT * FROM tedarikciler WHERE id = ?').get(tedarikciId);
  if (!t) return res.status(404).json({ error: 'Tedarikçi bulunamadı' });
  const hamTutar = tutarOku(b.tutar);
  const tutar = Number.isFinite(hamTutar) ? y2(hamTutar) : NaN;
  if (!(tutar > 0) || tutar > 1e9) return res.status(400).json({ error: 'Geçerli bir tutar girin' });
  const belgeTarihi = b.belge_tarihi || yerelGun();
  if (typeof belgeTarihi !== 'string' || !TARIH.test(belgeTarihi)) return res.status(400).json({ error: 'Belge tarihi geçersiz' });
  if (require('../donemKilidi').kilitliyseReddet(res, belgeTarihi)) return;
  if (b.belge_no !== undefined && b.belge_no !== null && typeof b.belge_no !== 'string') {
    return res.status(400).json({ error: 'Belge numarası geçersiz' });
  }
  if (b.aciklama !== undefined && b.aciklama !== null && typeof b.aciklama !== 'string') {
    return res.status(400).json({ error: 'Açıklama geçersiz' });
  }
  const nedenSonuc = iadeNedeniCoz(b.iade_nedeni);
  if (nedenSonuc.hata) return res.status(400).json({ error: nedenSonuc.hata });
  const kdvHaricVar = b.kdv_haric !== undefined && b.kdv_haric !== null && b.kdv_haric !== '';
  const kdvVar = b.kdv !== undefined && b.kdv !== null && b.kdv !== '';
  const hamKdvHaric = kdvHaricVar ? tutarOku(b.kdv_haric) : null;
  const hamKdv = kdvVar ? tutarOku(b.kdv) : null;
  const kdvHaric = kdvHaricVar ? (Number.isFinite(hamKdvHaric) ? y2(hamKdvHaric) : NaN) : null;
  const kdv = kdvVar ? (Number.isFinite(hamKdv) ? y2(hamKdv) : NaN) : null;
  if ((kdvHaric !== null && (!(kdvHaric >= 0) || kdvHaric > 1e9)) || (kdv !== null && (!(kdv >= 0) || kdv > 1e9))) {
    return res.status(400).json({ error: 'Matrah veya KDV tutarı geçersiz' });
  }
  const faturaId = b.fatura_id === undefined || b.fatura_id === null || b.fatura_id === '' ? null : Number(b.fatura_id);
  if (faturaId !== null && (!Number.isSafeInteger(faturaId) || faturaId <= 0)) {
    return res.status(400).json({ error: 'Fatura kimliği geçersiz' });
  }
  const kaynakSonuc = kaynakFaturaDogrula(req.user.sube_id, faturaId, b.kaynak_fatura_id, 'iade');
  if (kaynakSonuc.hata) {
    return res.status(kaynakSonuc.durum || 400).json({ error: kaynakSonuc.hata, ...(kaynakSonuc.kod ? { kod: kaynakSonuc.kod } : {}) });
  }

  let hareketId;
  let nihaiKaynakId = kaynakSonuc.kaynak_fatura_id;
  let nihaiNeden = nedenSonuc.neden;
  db.exec('BEGIN IMMEDIATE');
  try {
    let bagliFatura = null;
    if (faturaId !== null) {
      bagliFatura = db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(faturaId, req.user.sube_id);
      if (!bagliFatura) {
        db.exec('ROLLBACK');
        return res.status(404).json({ error: 'İade faturası bulunamadı' });
      }
      if (bagliFatura.iptal_tarihi) {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: 'İptal edilmiş fatura iade hareketine bağlanamaz.', kod: 'fatura_iptal' });
      }
      if (belgeTuruOku(bagliFatura) !== 'iade') {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: 'Seçilen belge iade faturası değil.', kod: 'iade_faturasi_degil' });
      }
      if (bagliFatura.tedarikci_hareket_id && db.prepare(`SELECT 1 FROM tedarikci_hareketleri h WHERE h.id = ? AND ${TERSLENMEMIS}`).get(bagliFatura.tedarikci_hareket_id)) {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: 'Bu iade faturası tedarikçi hesabına zaten işlendi.', kod: 'zaten_islendi', hareket_id: bagliFatura.tedarikci_hareket_id });
      }
      nihaiKaynakId = nihaiKaynakId ?? bagliFatura.kaynak_fatura_id ?? null;
      nihaiNeden = nihaiNeden ?? bagliFatura.iade_nedeni ?? null;
      const kalemler = db.prepare('SELECT * FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira').all(bagliFatura.id);
      const iadeKontrol = iadeKalemleriniDogrula(req.user.sube_id, bagliFatura.id, 'iade', nihaiKaynakId, kalemler);
      if (iadeKontrol.hata) {
        db.exec('ROLLBACK');
        return res.status(iadeKontrol.durum || 409).json({
          error: iadeKontrol.hata,
          ...(iadeKontrol.kod ? { kod: iadeKontrol.kod } : {}),
          ...(iadeKontrol.detay ? { detay: iadeKontrol.detay } : {})
        });
      }
    }
    const iadeHareketi = ayniIadeHareketi(req.user.sube_id, t.id, b.belge_no || bagliFatura?.fatura_no);
    if (iadeHareketi) {
      db.exec('ROLLBACK');
      return res.status(409).json({
        error: `${iadeHareketi.belge_no} numaralı iade bu deponun hesabından zaten düşülmüş. İkinci kez düşülmedi.`,
        kod: 'iade_zaten_dusuldu', hareket_id: iadeHareketi.id
      });
    }
    const info = db
      .prepare(
        `INSERT INTO tedarikci_hareketleri (
           tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, odeme_sekli, aciklama,
           kullanici_id, fatura_id, kaynak_fatura_id, iade_nedeni, kdv_haric, kdv
         ) VALUES (?, ?, 'odeme', ?, ?, ?, 'iade', ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        t.id, req.user.sube_id, tutar, (b.belge_no ? b.belge_no.trim().slice(0, 60) : null) || bagliFatura?.fatura_no || null, belgeTarihi,
        (b.aciklama ? b.aciklama.trim().slice(0, 300) : null) || 'Alış iadesi', req.user.id, faturaId, nihaiKaynakId, nihaiNeden,
        kdvHaric ?? bagliFatura?.kdv_haric ?? null, kdv ?? bagliFatura?.kdv ?? null
      );
    hareketId = Number(info.lastInsertRowid);
    if (bagliFatura) {
      const onceki = anlikGoruntu(bagliFatura);
      const art = revizyonArtir(bagliFatura.id, req.user.sube_id, bagliFatura.revizyon);
      if (art.ok) {
        db.prepare("UPDATE faturalar SET tedarikci_hareket_id = ?, ters_islem_hareket_id = NULL, durum = 'onaylandi', guncelleme = datetime('now') WHERE id = ?").run(hareketId, bagliFatura.id);
        const sonraki = anlikGoruntu(db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(bagliFatura.id, req.user.sube_id));
        olayKaydet({
          faturaId: bagliFatura.id, subeId: req.user.sube_id, revizyon: art.revizyon,
          islemTuru: 'cari_isle', kullanici: req.user, faturaNo: sonraki.fatura_no,
          gerekce: b.aciklama || 'Alış iadesi', onceki, sonraki
        });
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  res.status(201).json({
    id: hareketId,
    bakiye: cariBakiye(t.id, req.user.sube_id),
    hareket_turu: 'iade',
    gercek_odeme: false,
    fatura_id: faturaId,
    kaynak_fatura_id: nihaiKaynakId,
    iade_nedeni: nihaiNeden
  });
});

// Cari hareketi ters kayitla duzeltme (donem kilidi, aktif odeme tahsisi ve cift ters islem korumali)
router.post('/hareket/:id/ters-islem', requireRole('admin', 'eczaci'), (req, res) => {
  const b = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
  const ger = gerekceOku(b, { zorunlu: true });
  if (ger.hata) return res.status(400).json({ error: ger.hata });
  const hareketId = Number(req.params.id);
  if (!Number.isSafeInteger(hareketId) || hareketId <= 0) return res.status(400).json({ error: 'Hareket kimliği geçersiz' });

  let tersHareketId;
  let tedarikciId;
  db.exec('BEGIN IMMEDIATE');
  try {
    const hareket = db.prepare('SELECT * FROM tedarikci_hareketleri WHERE id = ? AND sube_id = ?').get(hareketId, req.user.sube_id);
    if (!hareket) {
      db.exec('ROLLBACK');
      return res.status(404).json({ error: 'Tedarikçi hareketi bulunamadı' });
    }
    tedarikciId = hareket.tedarikci_id;
    const bagliFatura = db.prepare('SELECT * FROM faturalar WHERE sube_id = ? AND tedarikci_hareket_id = ? LIMIT 1').get(req.user.sube_id, hareket.id);
    const tersSonuc = cariTersKayitOlustur({
      hareket,
      subeId: req.user.sube_id,
      kullanici: req.user,
      gerekce: ger.gerekce,
      faturaId: bagliFatura?.id ?? hareket.fatura_id ?? null,
      tersAnahtar: bagliFatura ? `ters:fatura:${bagliFatura.id}:${hareket.id}` : `ters:hareket:${hareket.id}`,
      kaynakTarihFallback: bagliFatura?.tarih ?? null
    });
    if (!tersSonuc.ok) {
      db.exec('ROLLBACK');
      return res.status(tersSonuc.durum || 409).json({
        error: tersSonuc.hata,
        ...(tersSonuc.kod ? { kod: tersSonuc.kod } : {}),
        ...(tersSonuc.donem_kilidi ? { donem_kilidi: tersSonuc.donem_kilidi } : {}),
        ...(tersSonuc.odeme_id ? { odeme_id: tersSonuc.odeme_id } : {}),
        ...(tersSonuc.ters_hareket_id ? { ters_hareket_id: tersSonuc.ters_hareket_id } : {})
      });
    }
    tersHareketId = tersSonuc.tersHareketId;
    if (bagliFatura) {
      const onceki = anlikGoruntu(bagliFatura);
      const art = revizyonArtir(bagliFatura.id, req.user.sube_id, bagliFatura.revizyon);
      if (art.ok) {
        db.prepare('UPDATE faturalar SET ters_islem_hareket_id = ? WHERE id = ? AND sube_id = ?').run(tersHareketId, bagliFatura.id, req.user.sube_id);
        const sonraki = anlikGoruntu(db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(bagliFatura.id, req.user.sube_id));
        olayKaydet({
          faturaId: bagliFatura.id, subeId: req.user.sube_id, revizyon: art.revizyon,
          islemTuru: 'ters_islem', kullanici: req.user, faturaNo: bagliFatura.fatura_no,
          gerekce: ger.gerekce, onceki, sonraki, tersIslemAnahtari: `cari:${hareket.id}`
        });
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    if (/UNIQUE constraint failed.*(ters_hareket_id|belge_anahtari|ters_islem)/i.test(String(err.message))) {
      return res.status(409).json({ error: 'Bu hareket için ters kayıt daha önce oluşturuldu; ikinci kez uygulanamaz.', kod: 'ters_islem_zaten_uygulandi' });
    }
    throw err;
  }
  res.status(201).json({ ok: true, ters_hareket_id: tersHareketId, bakiye: cariBakiye(tedarikciId, req.user.sube_id) });
});

module.exports = router;
module.exports.ozetHesapla = ozetHesapla;
module.exports.gunlukHesapla = gunlukHesapla;
module.exports.kasaHesapla = kasaHesapla;
