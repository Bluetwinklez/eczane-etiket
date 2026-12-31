// UBL-TR e-fatura / e-arsiv (XML) ayristirici: depo faturasini mal kabul satirlarina cevirir.
// Disaridan paket kullanilmaz. DOCTYPE/varlik tanimi iceren belgeler reddedilir (XXE'ye karsi).
const { zipDosyalari, dosyaOkuIkili } = require('./xlsxOku');
const { gecerliGun } = require('./zaman');
const { belgeMaliyeti, satirMaliyeti, eskiNetBirim, kurus, para, paraBirimi: paraKodu } = require('./faturaMaliyet');

const VARLIK = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const coz = (s) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, v) =>
    v[0] === '#' ? String.fromCodePoint(v[1] === 'x' || v[1] === 'X' ? parseInt(v.slice(2), 16) : Number(v.slice(1))) : VARLIK[v.toLowerCase()]
  );
const yerelAd = (ad) => ad.slice(ad.indexOf(':') + 1);

// UN/ECE birim kodlarının Türkçe karşılığı; öbür kodlar olduğu gibi kalır
const BIRIM_KODU = new Map([['NIU', 'ADET'], ['C62', 'ADET'], ['PCE', 'ADET'], ['EA', 'ADET'], ['BX', 'KUTU'], ['CT', 'KOLİ']]);

function xmlAgac(xml) {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('DOCTYPE içeren XML kabul edilmez');
  // Kapanmayan yorum/CDATA/islem komutu ayristiriciyi cok yavaslatir (sunucuyu dondurur); bastan reddet
  for (const [ac, kapa] of [['<?', '?>'], ['<!--', '-->'], ['<![CDATA[', ']]>']]) {
    if (xml.lastIndexOf(ac) > xml.lastIndexOf(kapa)) throw new Error('Bozuk XML: kapanmayan bölüm var');
  }
  const kok = { ad: '#kok', nitelik: {}, cocuk: [], metin: '' };
  const yigin = [kok];
  const re = /<!\[CDATA\[([\s\S]*?)\]\]>|<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_][\w.\-:]*)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;
  let m;
  while ((m = re.exec(xml))) {
    const ust = yigin[yigin.length - 1];
    if (m[1] !== undefined) ust.metin += m[1];
    else if (m[6] !== undefined) ust.metin += coz(m[6]);
    else if (m[3]) {
      if (m[2]) {
        if (yigin.length > 1) yigin.pop();
        continue;
      }
      const dugum = { ad: yerelAd(m[3]), nitelik: {}, cocuk: [], metin: '' };
      for (const a of (m[4] || '').matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) dugum.nitelik[yerelAd(a[1])] = coz(a[2] ?? a[3]);
      ust.cocuk.push(dugum);
      if (!m[5]) yigin.push(dugum);
    }
  }
  // Yarım inen dosyada son satırlar eksik okunup fatura tamammış gibi kaydedilmesin
  if (yigin.length > 1) throw new Error('XML dosyası eksik ya da bozuk (sonu yok). Dosyayı yeniden indirip yükleyin.');
  return kok;
}

const cocuklar = (d, ad) => (d ? d.cocuk.filter((c) => c.ad === ad) : []);
function yol(d, ...adlar) {
  let x = d;
  for (const a of adlar) {
    x = cocuklar(x, a)[0];
    if (!x) return null;
  }
  return x;
}
const metin = (d) => (d ? d.metin.trim() : '');
const sayi = (d) => {
  const deger = metin(d);
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(deger)) return null;
  const n = Number(deger);
  return Number.isFinite(n) ? n : null;
};
const ayniPara = (d, paraBirimi) => d && (!d.nitelik.currencyID || (paraBirimi !== null && paraKodu(d.nitelik.currencyID) === paraBirimi));
const paraMetni = (d, paraBirimi) => ayniPara(d, paraBirimi) && sayi(d) !== null ? metin(d) : null;
const masrafMi = (d) => {
  const isaret = metin(yol(d, 'ChargeIndicator'));
  if (isaret === 'true' || isaret === '1') return true;
  if (isaret === 'false' || isaret === '0') return false;
  return null;
};

function vergiBilgisi(dugum, paraBirimi) {
  const vergiler = cocuklar(dugum, 'TaxTotal').filter((v) => ayniPara(yol(v, 'TaxAmount'), paraBirimi) || !yol(v, 'TaxAmount'));
  const tutar = vergiler.map((v) => paraMetni(yol(v, 'TaxAmount'), paraBirimi)).find((n) => n !== null) ?? null;
  const oranlar = [...new Set(vergiler.flatMap((v) => cocuklar(v, 'TaxSubtotal')).map((v) => sayi(yol(v, 'Percent') || yol(v, 'TaxCategory', 'Percent'))))];
  return { kdv_tutari: tutar, kdv_orani: oranlar.length === 1 ? oranlar[0] : null };
}

function belgePayi(kalemler, paraBirimi, masraf) {
  const ilgili = kalemler.filter((a) => masrafMi(a) === masraf);
  const tutarlar = ilgili.map((a) => kurus(paraMetni(yol(a, 'Amount'), paraBirimi)));
  return tutarlar.some((t) => t === null || t < 0n) ? null : para(tutarlar.reduce((t, a) => t + a, 0n));
}

function belgePaylari(f, toplam, paraBirimi, satirlar) {
  const kalemler = cocuklar(f, 'AllowanceCharge');
  if (kalemler.length) {
    if (kalemler.some((a) => masrafMi(a) === null)) return { belge_iskontosu: null, navlun: null };
    return { belge_iskontosu: belgePayi(kalemler, paraBirimi, false), navlun: belgePayi(kalemler, paraBirimi, true) };
  }
  const oku = (alan) => kurus(paraMetni(yol(toplam, alan), paraBirimi));
  const satirToplami = oku('LineExtensionAmount');
  const okunanSatirToplami = satirlar.every((s) => s.tutar !== null)
    ? satirlar.reduce((t, s) => t + kurus(s.tutar), 0n) : null;
  const matrah = oku('TaxExclusiveAmount');
  const indirim = yol(toplam, 'AllowanceTotalAmount') ? oku('AllowanceTotalAmount') : 0n;
  const masraf = yol(toplam, 'ChargeTotalAmount') ? oku('ChargeTotalAmount') : 0n;
  // Özet alanı satır iskontolarını da içerebilir. Belge payını ancak matrah farkı doğruluyorsa uygula.
  if (satirToplami !== null && matrah !== null && indirim !== null && masraf !== null
      && satirToplami === okunanSatirToplami && satirToplami !== matrah && matrah - satirToplami === masraf - indirim) {
    return { belge_iskontosu: para(indirim), navlun: para(masraf) };
  }
  return { belge_iskontosu: 0, navlun: 0 };
}
function ilkBul(d, ad) {
  if (!d) return null;
  if (d.ad === ad) return d;
  for (const c of d.cocuk) {
    const b = ilkBul(c, ad);
    if (b) return b;
  }
  return null;
}

function barkodBul(item, ad) {
  const kimlikler = ['StandardItemIdentification', 'ManufacturersItemIdentification', 'SellersItemIdentification', 'BuyersItemIdentification']
    .map((k) => metin(yol(item, k, 'ID')).replace(/\s/g, ''))
    .filter(Boolean);
  const gtin = kimlikler.find((k) => /^\d{8,14}$/.test(k));
  if (gtin) return gtin;
  const adda = String(ad).match(/\b(86\d{11}|\d{13})\b/);
  return adda ? adda[1] : null;
}

function mfBul(satir, miktar) {
  const adaylar = new Set();
  let belirsiz = false;
  const birimVar = (sonra) => /^\s*(?:(?:MG|ML|G|MCG|IU|İU|UG|µG)\b|%)/u.test(sonra);
  for (const not of cocuklar(satir, 'Note').map(metin)) {
    const yazi = not.toLocaleUpperCase('tr-TR');
    const mfVar = /\bMF\b|\bMAL\s+FAZLAS[Iİ]\b/u.test(yazi);
    const ekle = (deger, uygun) => {
      if (uygun && Number.isSafeInteger(deger)) adaylar.add(deger);
      else belirsiz = true;
    };
    // Notlar ayrı değerlendirilir; başka bir nottaki MF işareti doz bilgisini onaylamaz.
    const cift = /(?<![\d.,+-])\b(\d+)\s*\+\s*(\d+)\b(?![.,]\d|\s*\+)/g;
    const kalan = yazi.replace(cift, (eslesme, n, m, konum) => {
      // "5+1 MG" gibi doz bilgisi MF değildir; belirsizlik uyarısı da gerektirmez.
      if (birimVar(yazi.slice(konum + eslesme.length))) return ' ';
      ekle(Number(m), Number.isSafeInteger(Number(n)) && Number(n) > 0 && (mfVar || Number(n) === miktar));
      return ' ';
    });
    let acik = false;
    for (const m of kalan.matchAll(/(?:\bMF\b|\bMAL\s+FAZLAS[Iİ]\b)\s*[:=]?\s*(\d+)\b(?![.,]\d)/g)) {
      acik = true;
      const sonra = kalan.slice(m.index + m[0].length);
      ekle(Number(m[1]), !birimVar(sonra) && !/^\s*\+/.test(sonra));
    }
    if (mfVar && kalan === yazi && !acik) belirsiz = true;
  }
  return { mf: !belirsiz && adaylar.size === 1 ? [...adaylar][0] : 0, belirsiz: belirsiz || adaylar.size > 1 };
}

// XML metninden fatura ozeti + satirlar
function faturaCoz(xml) {
  const f = ilkBul(xmlAgac(xml), 'Invoice');
  if (!f) throw new Error('Dosyada UBL e-fatura (Invoice) bulunamadı');
  return faturaDugumuCoz(f);
}

function faturaDugumuCoz(f) {
  const hamParaBirimi = metin(yol(f, 'DocumentCurrencyCode'));
  const paraBirimi = paraKodu(hamParaBirimi);
  const tedarikciParti = yol(f, 'AccountingSupplierParty', 'Party');
  const kimlikler = cocuklar(tedarikciParti, 'PartyIdentification').map((p) => yol(p, 'ID')).filter(Boolean);
  const vknDugum = kimlikler.find((k) => /^(VKN|TCKN)$/i.test(k.nitelik.schemeID || '')) || kimlikler[0];
  const kisi = yol(tedarikciParti, 'Person');
  const tedarikciAd = metin(yol(tedarikciParti, 'PartyName', 'Name')) || [metin(yol(kisi, 'FirstName')), metin(yol(kisi, 'FamilyName'))].filter(Boolean).join(' ');

  const uyarilar = [];
  // Uyarılar ekrandaki satır numarasını kullanır; bedelsiz satır birleşince XML numarası (s.satir) kayar.
  const mfUyar = (s, i) => uyarilar.push(`${i + 1}. satır (${s.ad}): MF belirsiz; mal fazlasını elle girin.`);
  const hamSatirlar = cocuklar(f, 'InvoiceLine').map((s, i) => {
    const item = yol(s, 'Item');
    const ad = metin(yol(item, 'Name')) || metin(yol(item, 'Description')) || `Satır ${i + 1}`;
    const miktarDugumu = yol(s, 'InvoicedQuantity');
    const miktar = sayi(miktarDugumu);
    const tutar = paraMetni(yol(s, 'LineExtensionAmount'), paraBirimi);
    const fiyat = paraMetni(yol(s, 'Price', 'PriceAmount'), paraBirimi);
    const baz = yol(s, 'Price', 'BaseQuantity');
    const vergi = vergiBilgisi(s, paraBirimi);
    const iskontolar = cocuklar(s, 'AllowanceCharge').map((a) => {
      const masraf = masrafMi(a);
      if (masraf === null) return {};
      const faktor = yol(a, 'MultiplierFactorNumeric');
      return { masraf, tutar: paraMetni(yol(a, 'Amount'), paraBirimi), oran: sayi(faktor) === null ? null : `${metin(faktor)}e2` };
    });
    const lot = yol(item, 'ItemInstance', 'LotIdentification');
    const skt = metin(yol(lot, 'ExpiryDate')).slice(0, 10);
    const mf = mfBul(s, miktar);
    return {
      satir: i + 1,
      ad,
      barkod: barkodBul(item, ad),
      adet: miktar,
      birim: BIRIM_KODU.get(miktarDugumu?.nitelik.unitCode) || miktarDugumu?.nitelik.unitCode || null,
      girdi: { miktar: miktar === null ? null : metin(miktarDugumu), birim_fiyat: fiyat, fiyat_baz_adet: baz ? metin(baz) : undefined, tutar, ...vergi, iskontolar },
      mf: mf.mf,
      mf_belirsiz: mf.belirsiz,
      bedelsiz: /\bBEDELS[İI]Z\b/u.test([ad, ...cocuklar(s, 'Note').map(metin)].join(' ').toLocaleUpperCase('tr-TR')),
      parti_no: metin(yol(lot, 'LotNumberID')) || null,
      skt: gecerliGun(skt) ? skt : null
    };
  });

  // Bedelsiz satır, ayrı bir parti veya SKT belirtmediyse aynı ürüne eklenir.
  for (const s of hamSatirlar) s.tutar = satirMaliyeti(s.girdi).tutar;
  const urunAdi = (s) => s.ad.toLocaleUpperCase('tr-TR').replace(/\bBEDELS[İI]Z\b/gu, '').replace(/[\s()-]+/g, ' ').trim();
  const satirlar = hamSatirlar.filter((s) => {
    const tamIskonto = s.girdi.iskontolar.some((a) => a.masraf === false && Number(a.oran) === 100);
    const sifirFiyat = s.girdi.birim_fiyat !== null && Number(s.girdi.birim_fiyat) === 0;
    if (s.tutar !== 0 || !(s.adet > 0) || !(sifirFiyat || tamIskonto || (s.bedelsiz && s.girdi.tutar !== null))
      || (s.girdi.tutar !== null && Number(s.girdi.tutar) !== 0)
      || (s.girdi.kdv_tutari !== null && Number(s.girdi.kdv_tutari) !== 0)) return true;
    const ucretli = hamSatirlar.find((x) => (s.barkod && x.barkod ? x.barkod === s.barkod
      : !s.barkod && !x.barkod && urunAdi(s) && urunAdi(x) === urunAdi(s)) && x.tutar > 0 && x.adet > 0
      && x.birim === s.birim && (!s.parti_no || x.parti_no === s.parti_no) && (!s.skt || x.skt === s.skt));
    if (ucretli) {
      // Ayrı satırdaki adet zaten bedelsiz miktardır; aynı miktarı nottan yeniden ekleme.
      ucretli.bedelsiz_adet = (ucretli.bedelsiz_adet || 0) + s.adet;
      ucretli.birlesen_bedelsiz = (ucretli.birlesen_bedelsiz || 0) + 1;
    }
    return !ucretli;
  });
  for (const [i, s] of satirlar.entries()) {
    if (s.mf_belirsiz) mfUyar(s, i);
    if (s.bedelsiz_adet) {
      if (s.mf && s.mf !== s.bedelsiz_adet) {
        mfUyar(s, i);
        s.mf = 0;
      } else s.mf = s.bedelsiz_adet;
    }
    delete s.bedelsiz_adet;
    delete s.mf_belirsiz;
    delete s.bedelsiz;
  }

  const toplam = yol(f, 'LegalMonetaryTotal');
  const odenecek = para(kurus(paraMetni(yol(toplam, 'PayableAmount'), paraBirimi)));
  if (!paraBirimi) uyarilar.push(hamParaBirimi ? 'Faturanın para birimi geçersiz.' : 'Faturanın para birimi eksik.');
  const paylar = belgePaylari(f, toplam, paraBirimi, satirlar);
  const maliyet = belgeMaliyeti(satirlar.map((s) => ({ ...s.girdi, mf: s.mf })), {
    para_birimi: paraBirimi, ...paylar
  });
  satirlar.forEach((s, i) => {
    const m = maliyet.satirlar[i];
    const net = m.bildirilen_tutar ?? m.hesaplanan_tutar;
    Object.assign(s, {
      tutar: m.tutar ?? net,
      liste_fiyati: m.liste_birim_fiyati,
      iskonto: m.iskonto_tutari,
      kdv_orani: s.girdi.kdv_orani,
      kdv_tutari: m.tutar === null ? para(kurus(s.girdi.kdv_tutari)) : m.kdv_tutari,
      birim_fiyat_kdv_haric: m.net_birim_haric,
      birim_fiyat_kdv_dahil: m.net_birim_dahil,
      maliyet: m
    });
    if (m.bildirilen_tutar !== null && m.hesaplanan_tutar !== null && kurus(m.bildirilen_tutar) !== kurus(m.hesaplanan_tutar)) {
      uyarilar.push(`${i + 1}. satır (${s.ad}): belgede ${m.bildirilen_tutar.toFixed(2)}, hesaplanan ${m.hesaplanan_tutar.toFixed(2)} (fark ${para(kurus(m.hesaplanan_tutar) - kurus(m.bildirilen_tutar)).toFixed(2)}).`);
    }
    if (m.tutar !== null && m.kdv_tutari === null && (m.belge_iskontosu || m.navlun)) {
      uyarilar.push(`${i + 1}. satır (${s.ad}): belge payı sonrası KDV hesaplanamadı.`);
    }
    delete s.girdi;
  });
  if ((paylar.belge_iskontosu !== 0 || paylar.navlun !== 0) && (!paraBirimi || !satirlar.length || satirlar.some((s) => s.maliyet.belge_iskontosu === null || s.maliyet.navlun === null))) {
    uyarilar.push('Belge indirimi veya ek gider satırlara dağıtılamadı.');
  }
  const tip = metin(yol(f, 'InvoiceTypeCode')).toUpperCase();
  if (tip === 'IADE') uyarilar.push('Bu bir iade faturası; mal kabul yerine alış iadesi olarak işlenmeli.');
  // Son odeme gunu: once odeme sekli (PaymentMeans), yoksa odeme kosulu (PaymentTerms). Takvimde olmayan gun alinmaz.
  const vadeler = odemeGunleri(f);
  const vade = vadeler[0] || null;
  if (vadeler.length > 1) {
    uyarilar.push(`Faturada ${vadeler.length} ödeme günü var (${vadeler.map((d) => d.split('-').reverse().join('.')).join(', ')}). Vade olarak en erkeni yazıldı; öbür taksitleri ayrıca takip edin.`);
  }
  if (paraBirimi && paraBirimi !== 'TRY') uyarilar.push(`Fatura para birimi ${paraBirimi}. Tutarlar ${paraBirimi} cinsindedir.`);
  const matrah = kurus(paraMetni(yol(toplam, 'TaxExclusiveAmount'), paraBirimi));
  const kdv = kurus(vergiBilgisi(f, paraBirimi).kdv_tutari);
  const satirToplami = kurus(maliyet.toplamlar[0]?.kdv_dahil);
  const karsilastirma = satirToplami ?? (matrah !== null && kdv !== null ? matrah + kdv : null);
  if (karsilastirma !== null && odenecek !== null && Math.abs(para(karsilastirma - kurus(odenecek))) > 1) {
    const kaynak = satirToplami === null ? 'Belgedeki KDV hariç toplam ve KDV' : 'Satırların toplamı';
    uyarilar.push(`${kaynak} (${para(karsilastirma).toFixed(2)}) ödenecek tutardan (${odenecek.toFixed(2)}) farklı.`);
  }
  if (!satirlar.length) uyarilar.push('Faturada kalem satırı yok.');

  return {
    fatura: {
      no: metin(yol(f, 'ID')),
      ettn: metin(yol(f, 'UUID')) || null,
      tarih: metin(yol(f, 'IssueDate')).slice(0, 10) || null,
      vade,
      tip: tip || null,
      senaryo: metin(yol(f, 'ProfileID')) || null,
      para: paraBirimi,
      tedarikci: { ad: tedarikciAd || null, vkn: metin(vknDugum) || null },
      kdv_haric: para(matrah),
      kdv: para(kdv),
      odenecek,
      odeme: odemeBilgisi(f)
    },
    satirlar,
    uyarilar
  };
}

// Ödeme günleri, erkenden geçe: ödeme şeklindekiler (PaymentMeans), orada yoksa ödeme koşulundakiler (PaymentTerms).
// Taksitli belgede sıra karışık olabilir. Fatura gününden önceki gün eski borçtur; tek gün o ise belgede yazdığı gibi kalır.
function odemeGunleri(f) {
  const tarih = metin(yol(f, 'IssueDate')).slice(0, 10);
  for (const ad of ['PaymentMeans', 'PaymentTerms']) {
    const gunler = [...new Set(cocuklar(f, ad).map((d) => metin(yol(d, 'PaymentDueDate')).slice(0, 10)).filter((d) => gecerliGun(d)))].sort();
    const sonraki = gunler.filter((d) => !gecerliGun(tarih) || d >= tarih);
    if (gunler.length) return sonraki.length ? sonraki : gunler.slice(-1);
  }
  return [];
}

// Ödeme şekli için ham UBL bilgisi: PaymentMeansCode, son ödeme günü, ödeme koşulu ve fatura notları, gecikme faizi.
function odemeBilgisi(f) {
  const araclar = cocuklar(f, 'PaymentMeans');
  const kosullar = cocuklar(f, 'PaymentTerms');
  const vade = odemeGunleri(f)[0] || null;
  const notlar = [
    ...kosullar.flatMap((k) => cocuklar(k, 'Note')).map((n) => ({ metin: metin(n).slice(0, 500), yer: 'odeme_kosulu' })),
    ...araclar.flatMap((a) => cocuklar(a, 'InstructionNote')).map((n) => ({ metin: metin(n).slice(0, 500), yer: 'odeme_kosulu' })),
    ...cocuklar(f, 'Note').map((n) => ({ metin: metin(n).slice(0, 500), yer: 'fatura_notu' }))
  ].filter((n) => n.metin).slice(0, 20);
  const ceza = kosullar.map((k) => sayi(yol(k, 'PenaltySurchargePercent'))).find((n) => n !== null) ?? null;
  return { kodlar: araclar.map((a) => metin(yol(a, 'PaymentMeansCode'))).filter(Boolean).slice(0, 10), vade, notlar, ceza };
}

// Yuklenen dosya: XML ya da icinde XML olan ZIP (bazi portallar zip olarak indirir)
function dosyadanFatura(tampon) {
  if (tampon.length >= 4 && tampon.readUInt32LE(0) === 0x04034b50) {
    const dosyalar = zipDosyalari(tampon);
    const xmlAdlari = [...dosyalar.keys()].filter((ad) => /\.xml$/i.test(ad));
    const boyutSiniri = 40 * 1024 * 1024;
    let toplamBoyut = 0;
    let fatura;
    for (const ad of xmlAdlari) {
      if (toplamBoyut + dosyalar.get(ad).boyut > boyutSiniri) throw new Error('ZIP içindeki XML belgeleri toplamda çok büyük');
      const xml = dosyaOkuIkili(tampon, dosyalar, ad);
      toplamBoyut += xml.length;
      if (toplamBoyut > boyutSiniri) throw new Error('ZIP içindeki XML belgeleri toplamda çok büyük');
      const aday = ilkBul(xmlAgac(xml.toString('utf8')), 'Invoice');
      if (!aday) continue;
      if (fatura) throw new Error('ZIP içinde en az iki fatura bulundu. Her faturayı ayrı yükleyin.');
      fatura = aday;
    }
    if (!fatura) throw new Error('ZIP içinde XML fatura bulunamadı');
    return faturaDugumuCoz(fatura);
  }
  return faturaCoz(tampon.toString('utf8').replace(/^\uFEFF/, ''));
}

// Alan kaynağı (Paket 18): her alanın UBL belgesindeki öğe yolu. "{n}" fatura satırının belgedeki sırasıdır.
const XML_ALAN_YOLLARI = {
  baslik: {
    fatura_no: 'Invoice/cbc:ID', ettn: 'Invoice/cbc:UUID', tarih: 'Invoice/cbc:IssueDate',
    vade_tarihi: 'Invoice/cac:PaymentMeans/cbc:PaymentDueDate',
    tedarikci_ad: 'Invoice/cac:AccountingSupplierParty/cac:Party/cac:PartyName/cbc:Name',
    tedarikci_vkn: 'Invoice/cac:AccountingSupplierParty/cac:Party/cac:PartyIdentification/cbc:ID',
    kdv_haric: 'Invoice/cac:LegalMonetaryTotal/cbc:TaxExclusiveAmount', kdv: 'Invoice/cac:TaxTotal/cbc:TaxAmount',
    toplam: 'Invoice/cac:LegalMonetaryTotal/cbc:PayableAmount'
  },
  kalem: {
    urun_adi: 'Invoice/cac:InvoiceLine[{n}]/cac:Item/cbc:Name', barkod: 'Invoice/cac:InvoiceLine[{n}]/cac:Item',
    miktar: 'Invoice/cac:InvoiceLine[{n}]/cbc:InvoicedQuantity', birim: 'Invoice/cac:InvoiceLine[{n}]/cbc:InvoicedQuantity/@unitCode',
    birim_fiyat: 'Invoice/cac:InvoiceLine[{n}]/cac:Price/cbc:PriceAmount', tutar: 'Invoice/cac:InvoiceLine[{n}]/cbc:LineExtensionAmount',
    iskonto_orani: 'Invoice/cac:InvoiceLine[{n}]/cac:AllowanceCharge', kdv_orani: 'Invoice/cac:InvoiceLine[{n}]/cac:TaxTotal/cac:TaxSubtotal/cbc:Percent',
    kdv_tutari: 'Invoice/cac:InvoiceLine[{n}]/cac:TaxTotal/cbc:TaxAmount', mf: 'Invoice/cac:InvoiceLine[{n}]',
    parti_no: 'Invoice/cac:InvoiceLine[{n}]/cac:Item/cac:ItemInstance/cac:LotIdentification/cbc:LotNumberID',
    skt: 'Invoice/cac:InvoiceLine[{n}]/cac:Item/cac:ItemInstance/cac:LotIdentification/cbc:ExpiryDate'
  }
};

// Satirin iskonto dusulmus birim fiyati (KDV haric ve dahil)
module.exports = { xmlAgac, faturaCoz, dosyadanFatura, netBirim: eskiNetBirim, XML_ALAN_YOLLARI };
