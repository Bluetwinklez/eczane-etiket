const { createHash } = require('node:crypto');
const { db } = require('./db');
const { cariHareketleri, tersKayitNetleri, netIsaretliTutar } = require('./cariDonem');
const { kurus, para } = require('./faturaMaliyet');
const { tutarOku: metinTutari } = require('./girdi');
const { gecerliGun, yerelGun } = require('./zaman');

const enAz = (a, b) => a < b ? a : b;
const pozitif = (n) => n > 0n ? n : 0n;
const vadeGunu = (h) => gecerliGun(h.vade_tarihi) ? h.vade_tarihi : h.hareket_gunu;

function hareketIslemi(islem) {
  // Kontrol ve yazım aynı kilit altında yapılır. İkinci yazar güncel kalanı okur.
  db.exec('BEGIN IMMEDIATE');
  try {
    const sonuc = islem();
    db.exec('COMMIT');
    return sonuc;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function tahsisleriOku(ham, toplam) {
  if (ham === undefined) return null;
  if (!Array.isArray(ham) || ham.length > 500) return false;
  const gorulen = new Set();
  const satirlar = [];
  let kalan = toplam;
  for (const satir of ham) {
    const id = satir?.fatura_hareket_id;
    const tutar = Number.isNaN(metinTutari(satir?.tutar)) ? null : kurus(satir?.tutar);
    if (!Number.isSafeInteger(id) || id <= 0 || gorulen.has(id) || tutar === null || tutar <= 0n || tutar > kalan) return false;
    gorulen.add(id);
    kalan -= tutar;
    satirlar.push({ fatura_hareket_id: id, tutar: para(tutar) });
  }
  return satirlar.sort((a, b) => a.fatura_hareket_id - b.fatura_hareket_id);
}

function istekOzeti(alanlar) {
  return createHash('sha256').update(JSON.stringify(alanlar)).digest('hex');
}

function hareketAlanlari(h) {
  const alanlar = { ...h };
  delete alanlar.istek_ozeti;
  delete alanlar.istek_anahtari;
  delete alanlar.tahsis_verisi;
  return alanlar;
}

function tahsisSatirlari(sube, tedarikciId) {
  const sorgu = `SELECT s.odeme_id, s.fatura_hareket_id, s.tutar_kurus, f.belge_no FROM tedarikci_odeme_tahsisleri s
    JOIN tedarikci_hareketleri f ON f.id = s.fatura_hareket_id
    WHERE s.sube_id = ? AND f.sube_id = s.sube_id AND f.tedarikci_id = s.tedarikci_id`;
  return tedarikciId == null
    ? db.prepare(sorgu).all(sube)
    : db.prepare(sorgu + ' AND s.tedarikci_id = ?').all(sube, tedarikciId);
}

function tahsisGorunumu(sube, tedarikciId, hareketler = cariHareketleri(sube, tedarikciId)) {
  const terslenen = new Set(hareketler.map((h) => h.ters_odeme_id).filter(Boolean));
  // Ters kayıt yalnızca kendi asıl hareketini kapatır (kısmi ise kalanı bırakır); kendisi tahsise girmez.
  const { net, atla } = tersKayitNetleri(hareketler);
  const etkinTutar = new Map();
  const tersleKapanan = new Set();
  for (const h of hareketler) {
    if (!net.has(h.id) || atla.has(h.id)) continue;
    const e = netIsaretliTutar(h, net);
    if (e === null) continue;
    if (e === 0n) tersleKapanan.add(h.id);
    // İşaretli etki satırın kendi tutar biçimine çevrilir: borç +, ödeme ve iade +|tutar|.
    else etkinTutar.set(h.id, h.tip === 'fatura' && h.hareket_turu !== 'iade' ? e : -e);
  }
  const satirlar = tahsisSatirlari(sube, tedarikciId);
  const odemeTahsisleri = Map.groupBy(satirlar, (s) => s.odeme_id);
  const faturayaTahsis = new Map();
  for (const s of satirlar) {
    if (!terslenen.has(s.odeme_id) && !tersleKapanan.has(s.odeme_id)) {
      faturayaTahsis.set(s.fatura_hareket_id, (faturayaTahsis.get(s.fatura_hareket_id) || 0n) + BigInt(s.tutar_kurus));
    }
  }

  const gruplar = new Map();
  const sirala = (a, b) => (vadeGunu(a) || '').localeCompare(vadeGunu(b) || '') || a.id - b.id;
  const tutarOku = (h) => etkinTutar.get(h.id) ?? kurus(h.tutar);
  for (const h of hareketler) {
    const tutar = tutarOku(h);
    if (!h.para_birimi || tutar === null || terslenen.has(h.id) || h.ters_odeme_id || atla.has(h.id) || tersleKapanan.has(h.id)) continue;
    const anahtar = `${h.tedarikci_id}:${h.para_birimi}`;
    if (!gruplar.has(anahtar)) {
      gruplar.set(anahtar, { para_birimi: h.para_birimi, faturalar: [], eskiOdeme: 0n, belgeMahsubu: 0n, avans: 0n });
    }
    const g = gruplar.get(anahtar);
    if (h.hareket_turu === 'iade') g.belgeMahsubu += tutar < 0n ? -tutar : tutar;
    else if (h.tip === 'fatura' && tutar > 0n) g.faturalar.push(h);
    else if (h.tahsis_verisi !== null) {
      const dagitilan = (odemeTahsisleri.get(h.id) || []).reduce((s, t) => s + BigInt(t.tutar_kurus), 0n);
      g.avans += pozitif(tutar - dagitilan);
    } else if (h.hareket_turu === 'odeme') g.eskiOdeme += tutar;
    else g.belgeMahsubu += h.tip === 'fatura' ? -tutar : tutar;
  }

  const faturalar = [];
  const bakiyeler = [];
  for (const g of gruplar.values()) {
    let mahsup = pozitif(g.belgeMahsubu + g.eskiOdeme);
    let acikBorc = 0n;
    let eskiMahsup = 0n;
    // Açık tahsis önce uygulanır. Eski havuz, kalanları vade ve sonra kimlik sırasıyla kapatır.
    for (const h of g.faturalar.sort(sirala)) {
      const tutar = tutarOku(h);
      const acikTahsis = enAz(tutar, faturayaTahsis.get(h.id) || 0n);
      const kullanilan = enAz(tutar - acikTahsis, mahsup);
      const kalan = tutar - acikTahsis - kullanilan;
      mahsup -= kullanilan;
      eskiMahsup += kullanilan;
      acikBorc += kalan;
      faturalar.push({ ...hareketAlanlari(h), kalan: para(kalan), vade: vadeGunu(h),
        odeme_durumu: kalan === 0n ? 'odendi' : kalan === tutar ? 'odenmedi' : 'kismi' });
    }
    const eskiAvans = pozitif(enAz(g.eskiOdeme, g.eskiOdeme + g.belgeMahsubu - eskiMahsup));
    bakiyeler.push({ para_birimi: g.para_birimi, acik_borc: para(acikBorc), avans: para(g.avans + eskiAvans),
      alacak: para(pozitif(mahsup - eskiAvans)) });
  }
  return {
    faturalar: faturalar.sort(sirala),
    bakiyeler,
    hareketler: hareketler.map((h) => ({
      ...hareketAlanlari(h),
      geri_alindi: terslenen.has(h.id) || (h.hareket_turu === 'odeme' && tersleKapanan.has(h.id)),
      tahsisler: (odemeTahsisleri.get(h.id) || []).map(({ fatura_hareket_id, belge_no, tutar_kurus }) =>
        ({ fatura_hareket_id, belge_no, tutar: para(BigInt(tutar_kurus)) }))
    }))
  };
}

function vadeListesi(faturalar, aralik, gun, bugun = yerelGun()) {
  const sinir = new Date(Date.parse(bugun + 'T00:00:00Z') + gun * 86400000).toISOString().slice(0, 10);
  const liste = faturalar.filter((f) => {
    if (f.kalan <= 0) return false;
    if (aralik === 'tumu') return true;
    if (!f.vade) return false;
    if (aralik === 'gecikmis') return f.vade < bugun;
    if (aralik === 'bugun') return f.vade === bugun;
    if (aralik === 'yarin') return f.vade === sinir;
    return f.vade <= sinir && (!aralik || f.vade >= bugun);
  }).map((f) => ({ ...f, gecikmis: Boolean(f.vade && f.vade < bugun) }));
  const toplamlar = new Map();
  for (const f of liste) {
    toplamlar.set(f.para_birimi, (toplamlar.get(f.para_birimi) || 0n) + kurus(f.kalan));
  }
  return { bugun, liste, toplam: para(toplamlar.get('TRY') || 0n),
    toplamlar: [...toplamlar].map(([para_birimi, tutar]) => ({ para_birimi, tutar: para(tutar) })) };
}

module.exports = { hareketIslemi, tahsisleriOku, istekOzeti, hareketAlanlari, tahsisGorunumu, vadeListesi };
