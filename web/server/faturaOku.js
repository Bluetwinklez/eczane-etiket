// Fatura okuma: (1) e-fatura / e-arsiv QR kodu (GIB JSON) -> baslik ve toplamlar,
// (2) fotograf sayfalari -> yapay zeka (baglanti panelden secilen Anthropic ya da OpenAI) ile
// baslik + tum kalemler (yapilandirilmis cikti / JSON semasi). Okunan veri tabloya yazilir,
// kullanici web panelinde kontrol edip duzeltebilir.
// Agir AI SDK'lari yalnizca fatura okuma gercekten cagrildiginda yuklenir (acilis hizi).
const { anahtarBilgisi } = require('./asistanAnahtar');
const { gecerliGun, yerelGun } = require('./zaman');
const { gtinGecerli } = require('../public/js/barkod');

// Okunan ya da elle girilen fatura alanlarinin kabul edilen araliklari
const SINIR = { TUTAR: 1e9, MIKTAR: 1e6, ORAN: 100, METIN: 300, KALEM: 500 };

const y2 = (n) => (n === null || n === undefined || Number.isNaN(Number(n)) ? null : Math.round(Number(n) * 100) / 100);

// "1.234,56" / "1234.56" / "1,234.56" -> 1234.56
function sayiCoz(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = String(v).replace(/[^\d.,-]/g, '');
  if (!s) return null;
  const sonV = s.lastIndexOf(',');
  const sonN = s.lastIndexOf('.');
  if (sonV > sonN) s = s.replace(/\./g, '').replace(',', '.');
  else s = s.replace(/,/g, '');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

// GIB e-Fatura / e-Arsiv QR: {"vkntckn","avkntckn","tarih","no","ettn","parabirimi","malhizmettoplam",
//  "kdvmatrah(20)","hesaplanankdv(20)","vergidahil","odenecek", ...}
function qrCoz(metin) {
  if (!metin || typeof metin !== 'string') return null;
  let v;
  try {
    v = JSON.parse(metin.trim());
  } catch {
    return null;
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const k = Object.fromEntries(Object.entries(v).map(([a, b]) => [a.toLowerCase().replace(/\s/g, ''), b]));
  if (!k.no && !k.ettn && !k.vkntckn) return null;
  let kdv = 0;
  let kdvVar = false;
  for (const [a, b] of Object.entries(k)) {
    if (a.startsWith('hesaplanankdv')) {
      kdv += sayiCoz(b) || 0;
      kdvVar = true;
    }
  }
  const tarih = String(k.tarih || '').trim();
  const tarihHam = /^\d{4}-\d{2}-\d{2}/.test(tarih) ? tarih.slice(0, 10) : /^(\d{2})[./](\d{2})[./](\d{4})/.test(tarih) ? tarih.replace(/^(\d{2})[./](\d{2})[./](\d{4}).*/, '$3-$2-$1') : null;
  // Takvimde olmayan gun (31.02 gibi) tarih sayilmaz
  const tarihIso = tarihHam && gecerliGun(tarihHam) ? tarihHam : null;
  return {
    tedarikci_vkn: k.vkntckn ? String(k.vkntckn) : null,
    alici_vkn: k.avkntckn ? String(k.avkntckn) : null,
    fatura_no: k.no ? String(k.no) : null,
    tarih: tarihIso,
    ettn: k.ettn ? String(k.ettn) : null,
    para_birimi: k.parabirimi ? String(k.parabirimi).toUpperCase() : 'TRY',
    kdv_haric: y2(sayiCoz(k.malhizmettoplam)),
    kdv: kdvVar ? y2(kdv) : null,
    toplam: y2(sayiCoz(k.odenecek ?? k.vergidahil))
  };
}

const bosOlabilir = (tur, aciklama) => ({ anyOf: [{ type: tur }, { type: 'null' }], description: aciklama });
const SEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['tedarikci_ad', 'tedarikci_vkn', 'fatura_no', 'tarih', 'vade_tarihi', 'ettn', 'para_birimi', 'belge_tipi', 'kdv_haric', 'iskonto', 'kdv', 'toplam', 'kalemler', 'notlar'],
  properties: {
    tedarikci_ad: bosOlabilir('string', 'Satıcı/depo unvanı'),
    tedarikci_vkn: bosOlabilir('string', 'Satıcının VKN veya TCKN numarası'),
    fatura_no: bosOlabilir('string', 'Fatura numarası'),
    tarih: bosOlabilir('string', 'Fatura tarihi, YYYY-MM-DD'),
    vade_tarihi: bosOlabilir('string', 'Faturada yazıyorsa son ödeme / vade tarihi, YYYY-MM-DD; yazmıyorsa null'),
    ettn: bosOlabilir('string', 'ETTN / UUID (e-fatura ise)'),
    para_birimi: bosOlabilir('string', 'Para birimi kodu, ör. TRY'),
    belge_tipi: bosOlabilir('string', 'Belge tipi: alis, iade veya fiyat_farki'),
    kdv_haric: bosOlabilir('number', 'KDV hariç toplam (mal/hizmet toplamı, iskonto sonrası)'),
    iskonto: bosOlabilir('number', 'Toplam iskonto tutarı'),
    kdv: bosOlabilir('number', 'Toplam KDV tutarı'),
    toplam: bosOlabilir('number', 'Ödenecek / KDV dahil genel toplam'),
    notlar: bosOlabilir('string', 'Okunamayan yerler veya dikkat edilmesi gerekenler (kısa)'),
    kalemler: {
      type: 'array',
      description: 'Faturadaki her ürün satırı, sırasıyla; tüm sayfalar',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['urun_adi', 'barkod', 'miktar', 'mf', 'birim', 'birim_fiyat', 'iskonto_orani', 'kdv_orani', 'kdv_tutari', 'tutar'],
        properties: {
          urun_adi: { type: 'string', description: 'Ürün adı, faturada yazdığı gibi' },
          barkod: bosOlabilir('string', 'Barkod/GTIN (varsa)'),
          miktar: bosOlabilir('number', 'Faturalanan miktar'),
          mf: bosOlabilir('number', 'Mal fazlası / bedelsiz miktar (varsa)'),
          birim: bosOlabilir('string', 'Birim, ör. ADET, KUTU'),
          birim_fiyat: bosOlabilir('number', 'KDV hariç birim fiyat'),
          iskonto_orani: bosOlabilir('number', 'Satır iskonto yüzdesi, ör. 10 (yüzde 10 için)'),
          kdv_orani: bosOlabilir('number', 'KDV yüzdesi, ör. 10'),
          kdv_tutari: bosOlabilir('number', 'Satırın KDV tutarı'),
          tutar: bosOlabilir('number', 'Satırın KDV hariç net tutarı (iskonto sonrası)')
        }
      }
    }
  }
};

const TALIMAT = `Sen bir Türk eczanesinin alış faturası okuyucususun. Görsellerde bir faturanın sayfaları var (genellikle ilaç deposu faturası).
- Tüm sayfalardaki her ürün satırını sırasıyla kalemler listesine yaz; satır atlama, birleştirme, uydurma.
- Sayıları Türkçe biçimden çevir: "1.234,56" → 1234.56. Yüzdeleri sayı olarak yaz (%10 → 10).
- Okunamayan veya faturada olmayan alanı null bırak; tahmin etme. Okuyamadığın yerleri notlar'a kısaca yaz.
- Mal fazlası (MF, bedelsiz) miktarı varsa mf alanına yaz.
- İade faturası ise belge_tipi "iade", fiyat farkı faturası ise "fiyat_farki", normal alış faturası ise "alis" olsun.
- Tarih YYYY-MM-DD biçiminde olsun.`;

async function yapayZekaIleOku({ gorseller, qr = null, client }) {
  const { saglayici, model } = anahtarBilgisi();
  const istemci = client === undefined ? require('./asistan').varsayilanIstemci() : client;
  const ek = qr ? `\nFaturanın QR kodundan okunan kesin veri (bununla tutarlı ol): ${JSON.stringify(qr)}` : '';
  let ham;
  if (saglayici === 'openai') {
    const yanit = await istemci.chat.completions.create({
      model: model || process.env.ECZAM_OPENAI_MODEL || 'gpt-5.5',
      max_completion_tokens: 16000,
      response_format: { type: 'json_schema', json_schema: { name: 'fatura', schema: SEMA, strict: true } },
      messages: [
        { role: 'system', content: TALIMAT },
        {
          role: 'user',
          content: [
            ...gorseller.map((g) => ({ type: 'image_url', image_url: { url: `data:${g.tur};base64,${g.veri.toString('base64')}`, detail: 'high' } })),
            { type: 'text', text: `Bu faturayı oku.${ek}` }
          ]
        }
      ]
    });
    const mesaj = yanit.choices && yanit.choices[0] && yanit.choices[0].message;
    if (!mesaj || mesaj.refusal) throw Object.assign(new Error('Yapay zeka bu faturayı okumayı reddetti.'), { kullanici: true });
    if (yanit.choices[0].finish_reason === 'length') throw Object.assign(new Error('Fatura çok uzun; sayfaları ayrı ayrı yükleyin.'), { kullanici: true });
    ham = mesaj.content;
  } else {
    const yanit = await istemci.beta.messages.create({
      model: require('./asistan').MODEL(),
      max_tokens: 16000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'medium', format: { type: 'json_schema', schema: SEMA } },
      system: TALIMAT,
      messages: [
        {
          role: 'user',
          content: [
            ...gorseller.map((g) => ({ type: 'image', source: { type: 'base64', media_type: g.tur, data: g.veri.toString('base64') } })),
            { type: 'text', text: `Bu faturayı oku.${ek}` }
          ]
        }
      ]
    });
    if (yanit.stop_reason === 'refusal') throw Object.assign(new Error('Yapay zeka bu faturayı okumayı reddetti.'), { kullanici: true });
    if (yanit.stop_reason === 'max_tokens') throw Object.assign(new Error('Fatura çok uzun; sayfaları ayrı ayrı yükleyin.'), { kullanici: true });
    ham = yanit.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
  }
  let v;
  try {
    v = JSON.parse(ham);
  } catch {
    throw Object.assign(new Error('Yapay zeka yanıtı okunamadı; yeniden okumayı deneyin.'), { kullanici: true });
  }
  return { veri: normalize(v, qr), okuyan: saglayici || 'anthropic' };
}

function belgeTipiNormalize(x) {
  if (typeof x !== 'string') return null;
  const k = x.trim().toLocaleLowerCase('tr-TR');
  if (k === 'iade') return 'iade';
  if (k === 'fiyat_farki' || k === 'fiyat farkı' || k === 'fiyat farki') return 'fiyat_farki';
  if (k === 'alis' || k === 'alış') return 'alis';
  return null;
}

// Model ciktisini veritabanina uygun hale getir (sayilar, bos alanlar, QR ile tamamlama)
function normalize(v, qr = null) {
  // Yalnizca yazi ve sayi metne cevrilir: nesne ya da liste "[object Object]" olarak kaydedilmez
  const s = (x) => ((typeof x !== 'string' && typeof x !== 'number') || String(x).trim() === '' ? null : String(x).trim().slice(0, SINIR.METIN));
  // Aralik disindaki sayi (eksi miktar, 1e300 gibi) okunamamis sayilir
  const aralik = (x, alt, ust) => {
    const n = sayiCoz(x);
    return n !== null && n >= alt && n <= ust ? n : null;
  };
  const tutar = (x) => y2(aralik(x, -SINIR.TUTAR, SINIR.TUTAR));
  const miktar = (x) => aralik(x, 0, SINIR.MIKTAR);
  const oran = (x) => y2(aralik(x, 0, SINIR.ORAN));
  const kalemler = (Array.isArray(v && v.kalemler) ? v.kalemler : [])
    .filter((k) => k && s(k.urun_adi))
    .slice(0, SINIR.KALEM)
    .map((k) => ({
      urun_adi: s(k.urun_adi),
      barkod: s(k.barkod) && String(k.barkod).replace(/\D/g, '').slice(0, 20) || null,
      miktar: miktar(k.miktar),
      mf: miktar(k.mf),
      birim: s(k.birim),
      birim_fiyat: tutar(k.birim_fiyat),
      iskonto_orani: oran(k.iskonto_orani),
      kdv_orani: oran(k.kdv_orani),
      kdv_tutari: tutar(k.kdv_tutari),
      tutar: tutar(k.tutar),
      parti_no: s(k.parti_no)?.length <= 100 ? s(k.parti_no) : null,
      skt: typeof k.skt === 'string' && gecerliGun(k.skt.trim()) ? k.skt.trim() : null
    }));
  const baslik = {
    tedarikci_ad: s(v && v.tedarikci_ad),
    tedarikci_vkn: s(v && v.tedarikci_vkn),
    fatura_no: s(v && v.fatura_no),
    tarih: s(v && v.tarih) && gecerliGun(s(v.tarih)) ? s(v.tarih) : null,
    vade_tarihi: s(v && v.vade_tarihi) && gecerliGun(s(v.vade_tarihi)) ? s(v.vade_tarihi) : null,
    ettn: s(v && v.ettn),
    para_birimi: (s(v && v.para_birimi) || 'TRY').toUpperCase().slice(0, 3),
    belge_tipi: belgeTipiNormalize(s(v && v.belge_tipi)),
    kdv_haric: tutar(v && v.kdv_haric),
    iskonto: tutar(v && v.iskonto),
    kdv: tutar(v && v.kdv),
    toplam: tutar(v && v.toplam),
    notlar: s(v && v.notlar)
  };
  // QR kesin veridir: bos ya da celisen basliklarda QR kazanir
  if (qr) for (const a of ['tedarikci_vkn', 'fatura_no', 'tarih', 'ettn', 'para_birimi', 'kdv_haric', 'kdv', 'toplam']) if (qr[a] !== null && qr[a] !== undefined) baslik[a] = qr[a];
  return { baslik, kalemler };
}

// Kullanicinin elle gonderdigi duzeltme: bozuk alan sessizce bosaltilmaz, hangi alanin yanlis oldugu soylenir
const BASLIK_METIN = { tedarikci_ad: 'Tedarikçi adı', tedarikci_vkn: 'VKN', fatura_no: 'Fatura no', ettn: 'ETTN', para_birimi: 'Para birimi', notlar: 'Not' };
const BASLIK_TUTAR = { kdv_haric: 'KDV hariç toplam', iskonto: 'İskonto', kdv: 'KDV', toplam: 'Toplam' };
const KALEM_SAYI = {
  miktar: ['miktar', 0, SINIR.MIKTAR], mf: ['MF', 0, SINIR.MIKTAR], birim_fiyat: ['birim fiyat', -SINIR.TUTAR, SINIR.TUTAR],
  iskonto_orani: ['iskonto yüzdesi', 0, SINIR.ORAN], kdv_orani: ['KDV yüzdesi', 0, SINIR.ORAN],
  kdv_tutari: ['KDV tutarı', -SINIR.TUTAR, SINIR.TUTAR], tutar: ['tutar', -SINIR.TUTAR, SINIR.TUTAR]
};
const bos = (x) => x === null || x === undefined || x === '';
const metinMi = (x) => typeof x === 'string' || typeof x === 'number';
function sayiHatasi(x, alt, ust) {
  if (bos(x)) return false;
  if (!metinMi(x)) return true;
  const n = sayiCoz(x);
  return n === null || n < alt || n > ust;
}
function duzeltmeHatasi(b) {
  for (const [alan, ad] of Object.entries(BASLIK_METIN)) {
    if (bos(b[alan])) continue;
    if (!metinMi(b[alan])) return `${ad} yazı olmalı`;
    if (String(b[alan]).length > SINIR.METIN) return `${ad} en fazla ${SINIR.METIN} karakter olabilir`;
  }
  for (const [alan, ad] of Object.entries(BASLIK_TUTAR)) if (sayiHatasi(b[alan], -SINIR.TUTAR, SINIR.TUTAR)) return `${ad} geçerli bir tutar olmalı`;
  if (!bos(b.tarih) && !(typeof b.tarih === 'string' && gecerliGun(b.tarih.trim()))) return 'Tarih YYYY-AA-GG biçiminde, takvimde olan bir gün olmalı';
  if (!bos(b.vade_tarihi) && !(typeof b.vade_tarihi === 'string' && gecerliGun(b.vade_tarihi.trim()))) return 'Vade tarihi YYYY-AA-GG biçiminde, takvimde olan bir gün olmalı';
  if (b.kalemler === undefined) return null;
  if (!Array.isArray(b.kalemler)) return 'Kalemler liste olmalı';
  if (b.kalemler.length > SINIR.KALEM) return `Bir faturada en fazla ${SINIR.KALEM} satır olabilir`;
  for (const [i, k] of b.kalemler.entries()) {
    const sira = `${i + 1}. satır`;
    if (!k || typeof k !== 'object' || Array.isArray(k)) return `${sira} geçersiz`;
    for (const alan of ['urun_adi', 'barkod', 'birim']) {
      if (bos(k[alan])) continue;
      if (!metinMi(k[alan])) return `${sira}: ${alan === 'urun_adi' ? 'ürün adı' : alan} yazı olmalı`;
      if (String(k[alan]).length > SINIR.METIN) return `${sira}: ${alan === 'urun_adi' ? 'ürün adı' : alan} çok uzun`;
    }
    for (const [alan, [ad, alt, ust]] of Object.entries(KALEM_SAYI)) if (sayiHatasi(k[alan], alt, ust)) return `${sira}: ${ad} geçersiz`;
    if (!bos(k.parti_no) && (!metinMi(k.parti_no) || String(k.parti_no).length > 100)) return `${sira}: Parti numarası geçersiz`;
    if (!bos(k.skt) && !(typeof k.skt === 'string' && gecerliGun(k.skt.trim()))) return `${sira}: SKT takvimde olan bir gün olmalı`;
  }
  return null;
}

// Tutarlilik kontrolleri: kullanicinin bakmasi gereken yerler
function kontrolEt({ baslik, kalemler }) {
  const uyarilar = [];
  if (!kalemler.length) uyarilar.push('Hiç ürün satırı okunamadı.');
  if (kalemler.length) {
    const kurus = (deger) => Math.round(deger * 100);
    const lira = (deger) => (deger / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const net = kurus(kalemler.reduce((t, k) => t + (k.tutar || 0), 0));
    const kdv = kurus(kalemler.reduce((t, k) => t + (k.kdv_tutari || 0), 0));
    const farkiEkle = (beklenen, hesaplanan, satirEtiketi, faturaEtiketi) => {
      if (beklenen == null) return;
      const faturaKurus = kurus(beklenen);
      const fark = Math.abs(hesaplanan - faturaKurus);
      if (fark) uyarilar.push(`${satirEtiketi} (${lira(hesaplanan)} TL) ${faturaEtiketi} (${lira(faturaKurus)} TL) farklı. Fark: ${lira(fark)} TL.`);
    };
    farkiEkle(baslik.kdv_haric, net, 'Satırların KDV hariç toplamı', 'fatura toplamından');
    farkiEkle(baslik.toplam, net + kdv, 'Satırların KDV dahil toplamı', 'ödenecek tutardan');
  }
  for (const [i, k] of kalemler.entries()) {
    if (k.miktar && k.birim_fiyat && k.tutar !== null) {
      const beklenen = k.miktar * k.birim_fiyat * (1 - (k.iskonto_orani || 0) / 100);
      if (Math.abs(beklenen - k.tutar) > Math.max(1, k.tutar * 0.02)) uyarilar.push(`${i + 1}. satır (${k.urun_adi}): miktar × fiyat tutarla uyuşmuyor.`);
    }
  }
  if (!baslik.fatura_no) uyarilar.push('Fatura numarası okunamadı.');
  if (!baslik.tarih) uyarilar.push('Fatura tarihi okunamadı.');
  if (baslik.tarih && baslik.vade_tarihi && baslik.vade_tarihi < baslik.tarih) uyarilar.push('Vade tarihi fatura tarihinden önce; tarihleri kontrol edin.');
  return uyarilar.slice(0, 20);
}

const GECERLI_KDV = new Set([0, 1, 10, 20]);

// Okunan kalem satirinin guven seviyesini ve uyari bayraklarini hesaplar
function kalemGuveni(k) {
  const bayraklar = [];
  const miktar = k.miktar === null || k.miktar === undefined ? null : Number(k.miktar);
  const fiyat = k.birim_fiyat === null || k.birim_fiyat === undefined ? null : Number(k.birim_fiyat);
  const isk = Number(k.iskonto_orani) || 0;
  const tutar = k.tutar === null || k.tutar === undefined ? null : Number(k.tutar);
  const kdvOrani = k.kdv_orani === null || k.kdv_orani === undefined ? null : Number(k.kdv_orani);
  const kdvTutari = k.kdv_tutari === null || k.kdv_tutari === undefined ? null : Number(k.kdv_tutari);

  if (miktar > 0 && fiyat !== null && tutar !== null) {
    const beklenen = miktar * fiyat * (1 - isk / 100);
    if (Math.abs(beklenen - tutar) > Math.max(1, Math.abs(tutar) * 0.02)) {
      bayraklar.push({ kod: 'tutar_uyusmaz', seviye: 'dusuk', metin: `Miktar × fiyat (${beklenen.toFixed(2)}) satır tutarıyla (${tutar.toFixed(2)}) uyuşmuyor` });
    }
  }
  if (kdvOrani === null || !GECERLI_KDV.has(kdvOrani)) {
    bayraklar.push({ kod: 'kdv_supheli', seviye: 'dusuk', metin: kdvOrani === null ? 'KDV oranı okunamadı' : `KDV oranı (%${kdvOrani}) olağan değil` });
  } else if (tutar !== null && kdvTutari !== null) {
    const beklenenKdv = (tutar * kdvOrani) / 100;
    if (Math.abs(beklenenKdv - kdvTutari) > Math.max(0.5, Math.abs(beklenenKdv) * 0.02)) {
      bayraklar.push({ kod: 'kdv_supheli', seviye: 'dusuk', metin: `KDV tutarı (${kdvTutari.toFixed(2)}) %${kdvOrani} ile (${beklenenKdv.toFixed(2)}) uyuşmuyor` });
    }
  }
  if (!(miktar > 0)) {
    bayraklar.push({ kod: 'miktar_eksik', seviye: 'dusuk', metin: 'Miktar okunamadı veya sıfır' });
  }
  if (fiyat === null && tutar === null) {
    bayraklar.push({ kod: 'fiyat_eksik', seviye: 'dusuk', metin: 'Birim fiyat ve satır tutarı boş' });
  }
  if (typeof k.skt === 'string' && gecerliGun(k.skt) && k.skt < yerelGun()) {
    bayraklar.push({ kod: 'skt_gecmis', seviye: 'dusuk', metin: `SKT (${k.skt}) geçmiş görünüyor; tarihi ve kutuyu kontrol edin` });
  }
  const barkod = k.barkod === null || k.barkod === undefined ? '' : String(k.barkod);
  if (!barkod || !/^\d{8,14}$/.test(barkod)) {
    bayraklar.push({ kod: 'barkod_eksik', seviye: 'orta', metin: 'Barkod eksik veya geçersiz uzunlukta' });
  } else if ((barkod.length === 13 || barkod.length === 14) && !gtinGecerli(barkod)) {
    bayraklar.push({ kod: 'barkod_kontrol_hatali', seviye: 'orta', metin: 'Barkod kontrol hanesi geçersiz; OCR okumasını kontrol edin' });
  }
  if (!k.ilac_id) {
    bayraklar.push({ kod: 'katalog_yok', seviye: 'orta', metin: 'Katalogdaki bir ürünle eşleşmedi' });
  }
  const sonAlis = Math.round(k.son_alis_maliyeti * 100);
  const buFatura = Math.round(k.birim_maliyet * 100);
  if (sonAlis > 0 && buFatura * 100 > sonAlis * 115) {
    const lira = (kurus) => (kurus / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    bayraklar.push({
      kod: 'son_alis_fiyat_artisi', seviye: 'orta',
      metin: `Son alış ${lira(sonAlis)} TL; bu faturada ${lira(buFatura)} TL (KDV ve mal fazlası dahil). Artış %15’in üzerinde.`
    });
  } else if (k.alis_degisim !== null && k.alis_degisim !== undefined && Math.abs(Number(k.alis_degisim)) >= 10) {
    bayraklar.push({ kod: 'fiyat_farki', seviye: 'orta', metin: `Alış fiyatı katalogdakinden %${Math.abs(Number(k.alis_degisim))} farklı` });
  }

  const guven = bayraklar.some((b) => b.seviye === 'dusuk')
    ? 'dusuk'
    : bayraklar.some((b) => b.seviye === 'orta')
      ? 'orta'
      : 'yuksek';
  return { guven, uyari_bayraklari: bayraklar };
}

const faturaOkuExports = { qrCoz, sayiCoz, normalize, kontrolEt, duzeltmeHatasi, yapayZekaIleOku, kalemGuveni, SEMA };
Object.defineProperties(faturaOkuExports, {
  AnthropicHata: { enumerable: true, get: () => require('@anthropic-ai/sdk').APIError },
  OpenAIHata: { enumerable: true, get: () => require('openai').APIError }
});
module.exports = faturaOkuExports;
