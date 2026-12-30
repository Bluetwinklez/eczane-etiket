const { createHash } = require('node:crypto');
const { db } = require('./db');
const { kurus } = require('./faturaMaliyet');
const { gtinAnahtar } = require('./its');
const { tarihCoz } = require('./bankaEkstre');

const sha256 = (veri) => createHash('sha256').update(veri).digest('hex');
const ozetle = (veri) => sha256(JSON.stringify(veri));
const metin = (deger) => String(deger ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('tr-TR');
const ettnMetni = (deger) => String(deger ?? '').trim().toLocaleLowerCase('tr-TR');
// OCR'nin karıştırdığı karakterler yalnız karşılaştırmada katlanır; kayıtlı kimlik değişmez.
const ocrKimligi = (deger) => deger.toLocaleUpperCase('tr-TR')
  .replace(/[OQ]/g, '0').replace(/[IİL]/g, '1').replace(/S/g, '5')
  .replace(/B/g, '8').replace(/Z/g, '2').replace(/F/g, 'E');
// UUID'deki hex karakterleri kimliğin parçasıdır; OCR katlaması farklı UUID'leri birleştirebilir.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ettnEsit = (a, b) => (UUID.test(a) || UUID.test(b)) ? a === b : ocrKimligi(a) === ocrKimligi(b);
// Fatura numaraları mükerrer kontrolünde hep bu biçimde karşılaştırılır
const faturaNoAnahtari = (deger) => ocrKimligi(metin(deger));
function vknMetni(deger) {
  const vkn = String(deger ?? '').trim().replace(/\s+/g, '');
  return /^\d{10,11}$/.test(vkn) ? vkn : '';
}

function baslikKimligi(b) {
  const tarih = String(b.tarih ?? '');
  return {
    ettn: ettnMetni(b.ettn), no: metin(b.fatura_no), vkn: vknMetni(b.tedarikci_vkn),
    ad: metin(b.tedarikci_ad), tarih: tarihCoz(tarih) === tarih ? tarih : '',
    toplam: kurus(b.toplam), para: metin(b.para_birimi)
  };
}

function dosyaOzeti(kaynak, kimlikKaynagi, { sayfalar, dosya }) {
  // PDF için istemcinin gönderdiği raster sayfalar, XML için yüklenen XML veya ZIP baytları.
  const sayfaOzetleri = sayfalar?.map(({ veri }) => sha256(veri));
  return {
    kaynak, kimlik_kaynagi: kimlikKaynagi,
    ozet: sayfaOzetleri ? ozetle(sayfaOzetleri) : sha256(dosya),
    ...(sayfaOzetleri ? { sayfalar: sayfaOzetleri } : {})
  };
}

function ozetleriOku(fatura) {
  return JSON.parse(fatura.belge_ozetleri || '[]');
}

function ozetBagla(fatura, ozet, ettn = null) {
  const ozetler = ozetleriOku(fatura);
  if (ozet && !ozetler.some((x) => x.kaynak === ozet.kaynak && x.kimlik_kaynagi === ozet.kimlik_kaynagi && x.ozet === ozet.ozet)) {
    ozetler.push(ozet);
  }
  db.prepare("UPDATE faturalar SET belge_ozetleri = ?, ettn = COALESCE(NULLIF(trim(ettn), ''), ?) WHERE id = ? AND sube_id = ?")
    .run(JSON.stringify(ozetler), ettn, fatura.id, fatura.sube_id);
}

function gorselEslesme(ozet, kayit) {
  const ozetler = ozetleriOku(kayit);
  const ayni = ozetler.some((x) => Boolean(x.sayfalar) === Boolean(ozet.sayfalar) && x.ozet === ozet.ozet);
  const ortakSayfa = Boolean(ozet.sayfalar && ozetler.some((x) => x.sayfalar?.some((s) => ozet.sayfalar.includes(s))));
  return { ayni, ortakSayfa };
}

// Çok sayfalı bir paketin sayfalarından biri daha önceki bir faturada da kayıtlıysa uyarılır; sayfa atılmaz (iki sayfalı
// gerçek fatura kaydedilmelidir), kararı kullanıcı verir.
function ortakSayfaUyarilari(subeId, id) {
  const kendi = db.prepare('SELECT belge_ozetleri FROM faturalar WHERE id = ? AND sube_id = ?').get(id, subeId);
  const sayfalar = kendi && ozetleriOku(kendi).find((x) => x.sayfalar)?.sayfalar;
  if (!sayfalar || sayfalar.length < 2) return [];
  const kayitlar = db.prepare(`SELECT id, belge_ozetleri FROM faturalar
    WHERE sube_id = ? AND id < ? AND iptal_tarihi IS NULL AND belge_ozetleri <> '[]' ORDER BY id`).iterate(subeId, id);
  for (const kayit of kayitlar) {
    if (ozetleriOku(kayit).some((x) => x.sayfalar?.some((s) => sayfalar.includes(s)))) {
      return [`Bu faturanın bir sayfası #${kayit.id} numaralı faturada da kayıtlı; mükerrer olabilir. Belgeleri karşılaştırın.`];
    }
  }
  return [];
}

function satirKimlikleri(kalemler) {
  return new Set(kalemler.map((k) => {
    const urun = gtinAnahtar(k.barkod) || metin(k.urun_adi);
    return urun && k.miktar != null ? JSON.stringify([urun, Number(k.miktar), Number(k.mf ?? 0)]) : null;
  }).filter(Boolean));
}

function benzerSatirlar(yeni, id) {
  if (!yeni.size) return false;
  const eski = satirKimlikleri(db.prepare('SELECT urun_adi, barkod, miktar, mf FROM fatura_kalemleri WHERE fatura_id = ?').all(id));
  const ortak = [...yeni].filter((k) => eski.has(k)).length;
  return ortak > 0 && ortak / new Set([...yeni, ...eski]).size >= 0.8;
}

// yalniz: yalnız bu kimlikler incelenir (tekrarOnElemesi). ayniTutar: yalnız tutarı aynı olanlar (numara + tutar arayan kontrol).
// İkisi de kayıtları veritabanında süzer: her fatura için bütün faturaları çözümlemek büyük listede saniyeler sürer.
function belgeAdaylari(subeId, baslik, { haricId = 0, ozet, kalemler = [], yalniz = null, ayniTutar = false } = {}) {
  const yeni = baslikKimligi(baslik);
  const farkliNumara = []; // aynı depo, gün ve tutar, numarası başka; ayrı bir alış da olabilir, onayda sorulur
  const satirlar = satirKimlikleri(kalemler);
  const kesin = [];
  const olasi = [];
  const uyarilar = [];
  const baskaNumara = []; // aynı depo, gün ve tutar; biri e-Fatura numarasıyla, öbürü fişteki numarayla kayıtlı
  const eNo = (no) => /^[A-Z0-9]{3}\d{13}$/.test(ocrKimligi(no));
  const kayitlar = db.prepare(`SELECT id, sube_id, ettn, fatura_no, tedarikci_ad, tedarikci_vkn, tarih, toplam,
    para_birimi, kaynak, belge_tipi, CASE WHEN ? THEN belge_ozetleri END AS belge_ozetleri
    FROM faturalar WHERE sube_id = ? AND id <> ? AND iptal_tarihi IS NULL
    ${yalniz ? 'AND id IN (SELECT value FROM json_each(?))' : ''} ${ayniTutar ? 'AND abs(toplam - ?) < 0.02' : ''} ORDER BY id`)
    .iterate(Number(Boolean(ozet)), subeId, haricId, ...(yalniz ? [JSON.stringify(yalniz)] : []), ...(ayniTutar ? [Number(baslik.toplam)] : []));
  for (const kayit of kayitlar) {
    const eski = baslikKimligi(kayit);
    if (yeni.ettn && ettnEsit(yeni.ettn, eski.ettn)) {
      kesin.push({ kayit, neden: 'ettn' });
      continue;
    }
    if (['vkn', 'tarih'].some((alan) => yeni[alan] && eski[alan] && yeni[alan] !== eski[alan])) continue;
    const ayniNo = yeni.no && faturaNoAnahtari(yeni.no) === faturaNoAnahtari(eski.no);
    const ayniVkn = yeni.vkn && yeni.vkn === eski.vkn;
    // Tek tarafta eksik VKN çelişki değildir; yalnız tam e-fatura kimliğinde kabul edilir.
    const eksikVknliEBelge = (!yeni.vkn || !eski.vkn) && /^[A-Z0-9]{16}$/.test(ocrKimligi(yeni.no));
    const ayniTarih = yeni.tarih && yeni.tarih === eski.tarih;
    const ayniToplam = yeni.toplam !== null && yeni.toplam === eski.toplam && yeni.para && yeni.para === eski.para;
    // Kesin başlık eşleşmesini farklı okunmuş bir ETTN geçersiz kılamaz.
    if (ayniNo && (ayniVkn || (!yeni.vkn && !eski.vkn) || eksikVknliEBelge) && ayniTarih && ayniToplam) {
      kesin.push({ kayit, neden: 'belge_bilgileri' });
      continue;
    }
    if (yeni.no && eski.no && !ayniNo) {
      if (ayniTarih && ayniToplam && (ayniVkn || (yeni.ad && yeni.ad === eski.ad))) {
        if ((baslik.belge_tipi || 'alis') === (kayit.belge_tipi || 'alis')) farkliNumara.push({ kayit });
        // İrsaliye/belge numarası okunmuş olabilir: yüklemeyi engellemeden bildir.
        uyarilar.push(`Aynı depo, tarih ve tutarda başka bir fatura var (#${kayit.id}); mükerrer olabilir.`);
        if (ayniVkn && ((eNo(yeni.no) && /^\d+$/.test(eski.no)) || (eNo(eski.no) && /^\d+$/.test(yeni.no)))) baskaNumara.push({ kayit });
      }
      continue;
    }
    if (yeni.ettn && eski.ettn) continue; // Eşleşen ETTN yukarıda ele alındı.
    const { ayni, ortakSayfa } = ozet ? gorselEslesme(ozet, kayit) : {};
    // Bir tarafın vergi numarası, tarihi ya da adı okunamamış: resmi numara ve kuruşu kuruşuna aynı tutar güçlü ama tek
    // başına kesin değildir (tarih eşleşmesi doğrulanamadı); stok otomatik girmez, kararı kullanıcı verir.
    const eksikBilgiliAyniBelge = ayniNo && ayniToplam && (!yeni.vkn || !eski.vkn) && /^[A-Z0-9]{3}\d{13}$/.test(ocrKimligi(yeni.no));
    if (ayni) kesin.push({ kayit, neden: 'dosya' });
    else if (ayniNo && (ayniVkn || (yeni.ad && yeni.ad === eski.ad))) olasi.push({ kayit, neden: 'belge_bilgileri' });
    else if (eksikBilgiliAyniBelge) {
      olasi.push({ kayit, neden: 'belge_bilgileri', eksikKimlik: true });
      uyarilar.push(`Aynı fatura numarası ve tutarda başka bir fatura var (#${kayit.id}); mükerrer olabilir.`);
    } else if (ortakSayfa) olasi.push({ kayit, neden: 'ortak_sayfa' });
    else if (ayniTarih && ayniToplam && (ayniVkn || (yeni.ad && yeni.ad === eski.ad)) && benzerSatirlar(satirlar, kayit.id)) {
      olasi.push({ kayit, neden: 'urun_satirlari' });
    }
  }
  // baskaNumara'daki fatura kendi maddesinde sorulur, ikinci kez yazılmaz
  return { kesin, olasi, uyarilar, baskaNumara, farkliNumara: farkliNumara.filter((a) => !baskaNumara.some((b) => b.kayit === a.kayit)) };
}

function adayBilgileri(adaylar) {
  return adaylar.slice(0, 20).map(({ kayit: { id, kaynak, tedarikci_ad, tedarikci_vkn, fatura_no, ettn, tarih, toplam, para_birimi }, neden }) =>
    ({ id, kaynak, tedarikci_ad, tedarikci_vkn, fatura_no, ettn, tarih, toplam, para_birimi, neden }));
}

// Çağıran, kararla birlikte özet bağlama/yeni fatura yazımını aynı yazma işleminde yürütür.
function yuklemeKarari(subeId, baslik, { ozet, kalemler, iliski, ayriBelge, otomatik }) {
  if (iliski && !db.prepare('SELECT 1 FROM faturalar WHERE sube_id = ? AND id = ?').get(subeId, iliski)) {
    return { durumKodu: 404, error: 'Fatura bulunamadı' };
  }
  const { kesin, olasi } = belgeAdaylari(subeId, baslik, { ozet, kalemler });
  const ettnEslesen = kesin.filter(({ neden }) => neden === 'ettn');
  const dogrulanan = ettnEslesen.length ? ettnEslesen : kesin;
  const adaylar = dogrulanan.length ? dogrulanan : olasi;
  const tekKesin = dogrulanan.length === 1 ? dogrulanan[0] : null;
  const secilen = dogrulanan.length
    ? ((!iliski || tekKesin?.kayit.id === iliski) ? tekKesin : null)
    : olasi.find(({ kayit }) => kayit.id === iliski);
  if (secilen) {
    ozetBagla(secilen.kayit, ozet, ettnMetni(baslik.ettn) || null);
    return {
      tekrar: true, baglandi: true, durumKodu: 409, kod: 'kesin_mukerrer', mukerrer: true, fatura_id: secilen.kayit.id,
      error: 'Belge daha önce alınmış. Gönderilen biçim mevcut faturaya bağlandı.'
    };
  }
  if (kesin.length || iliski || (!ayriBelge && olasi.some((a) => a.neden !== 'ortak_sayfa' || ozet.kaynak === 'pdf'))) {
    return {
      tekrar: kesin.length > 0, gecersiz: otomatik && !kesin.length, durumKodu: 409,
      kod: kesin.length ? 'kesin_mukerrer' : 'olasi_mukerrer', mukerrer: Boolean(kesin.length),
      adaylar: adayBilgileri(adaylar), error: iliski ? 'Seçilen fatura gönderilen belgeyle eşleşmiyor.'
        : 'Benzer fatura kayıtları var. Belge bilgilerini karşılaştırın.'
    };
  }
  return { adaylar: adayBilgileri(olasi) };
}

function belgeAnahtari(subeId, fatura, baslik) {
  if (fatura) return `fatura:${fatura.id}`;
  const { vkn, no, tarih } = baslikKimligi(baslik);
  return vkn && no && tarih ? `belge:${ozetle([subeId, vkn, no, tarih])}` : null;
}

// Liste için ön eleme: bir geçişte numara, ETTN ve tarih+tutar gruplanır. Fatura için bunlardan biri ortak olan öbür
// faturaların kimliklerini döndürür; belgeAdaylari yalnız bunların arasından aday bulabilir. Ortak yoksa false.
// Her parçadan sonra sıra başka isteklere verilir: binlerce fatura taranırken kasa beklemez.
const ELEME_PARCASI = 250;
async function tekrarOnElemesi(subeId) {
  const gruplar = new Map();
  // ocrKimligi ile aynı katlama, yerel ayarlı harf çevirimi olmadan: binlerce faturada onlarca kat hızlıdır
  const katla = (v) => String(v ?? '').normalize('NFC').trim().replace(/\s+/g, ' ').toUpperCase().replace(/[OQ]/g, '0').replace(/[IİL]/g, '1')
    .replace(/S/g, '5').replace(/B/g, '8').replace(/Z/g, '2').replace(/F/g, 'E');
  const anahtarlar = (f) => {
    const no = katla(f.fatura_no);
    const ettn = katla(f.ettn);
    return [no && `n:${no}`, ettn && `e:${ettn}`, f.tarih && f.toplam != null && `t:${f.tarih}|${f.toplam}`].filter(Boolean);
  };
  // +sube_id: kayıt numarası sırasıyla yürünür, parça başına yeniden sıralanmaz
  const sorgu = db.prepare('SELECT id, fatura_no, ettn, tarih, toplam FROM faturalar WHERE +sube_id = ? AND id > ? AND iptal_tarihi IS NULL ORDER BY id LIMIT ?');
  for (let son = 0, parca; (parca = sorgu.all(subeId, son, ELEME_PARCASI)).length; son = parca.at(-1).id) {
    if (son) await new Promise((devam) => { setImmediate(devam); });
    for (const f of parca) for (const a of anahtarlar(f)) {
      const grup = gruplar.get(a);
      if (grup) grup.push(f.id);
      else gruplar.set(a, [f.id]);
    }
  }
  return (f) => {
    const ortak = [...new Set(anahtarlar(f).flatMap((a) => gruplar.get(a) || []))].filter((id) => id !== f.id);
    return ortak.length ? ortak : false;
  };
}

module.exports = { ortakSayfaUyarilari, tekrarOnElemesi, dosyaOzeti, ozetleriOku, ozetBagla, belgeAdaylari, adayBilgileri, yuklemeKarari, belgeAnahtari, baslikKimligi, faturaNoAnahtari, ozetle };
