// Fatura okuma: (1) e-fatura / e-arsiv QR kodu (GIB JSON) -> baslik ve toplamlar,
// (2) fotograf sayfalari -> yapay zeka (baglanti panelden secilen Anthropic ya da OpenAI) ile
// baslik + tum kalemler (yapilandirilmis cikti / JSON semasi). Okunan veri tabloya yazilir,
// kullanici web panelinde kontrol edip duzeltebilir.
// Agir AI SDK'lari yalnizca fatura okuma gercekten cagrildiginda yuklenir (acilis hizi).
const { anahtarBilgisi } = require('./asistanAnahtar');
const { gecerliGun, yerelGun } = require('./zaman');
const { gtinGecerli } = require('../public/js/barkod');
const { satirMaliyeti, kurus: tutarKurus, adetOlcekle, bolYuvarla, paraKoduCoz, fiyatlarKdvDahilOlabilir } = require('./faturaMaliyet');
const { katla: odemeKatla, metindenOdemeSekli } = require('./odemeSekli');

// Okunan ya da elle girilen fatura alanlarinin kabul edilen araliklari
const SINIR = { TUTAR: 1e9, MIKTAR: 1e6, ORAN: 100, METIN: 300, KALEM: 500 };

const y2 = (n) => { const k = tutarKurus(n); return k === null ? null : Number(k) / 100; };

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
  // Oran bazli matrah/KDV: GIB karekodunda bazi tedarikciler ikisini ters yazar
  const oranlar = {};
  for (const [a, b] of Object.entries(k)) {
    const m = a.match(/^(kdvmatrah|hesaplanankdv)\((\d+(?:[.,]\d+)?)\)$/);
    if (m) (oranlar[m[2]] ??= {})[m[1] === 'kdvmatrah' ? 'm' : 'k'] = sayiCoz(b);
  }
  let hatali = false;
  const duzgun = {};
  const yakin = (x, y) => Math.abs(x - y) <= Math.max(0.05, Math.abs(y) * 0.01);
  for (const [r, d] of Object.entries(oranlar)) {
    if (d.m == null || d.k == null) continue;
    const oran = Number(r.replace(',', '.'));
    if (yakin(d.m * oran / 100, d.k)) continue;
    hatali = true;
    duzgun[r] = yakin(d.k * oran / 100, d.m) ? d.m : null;
  }
  let kdv = 0;
  let kdvVar = false;
  for (const [a, b] of Object.entries(k)) {
    if (a.startsWith('hesaplanankdv')) {
      const r = (a.match(/\(([^)]*)\)$/) || [])[1];
      const tutar = r !== undefined && r in duzgun ? duzgun[r] : sayiCoz(b);
      if (tutar === null) {
        kdvVar = false;
        break;
      }
      kdv += tutar;
      kdvVar = true;
    }
  }
  const tarih = String(k.tarih || '').trim();
  const tarihHam = /^\d{4}-\d{2}-\d{2}/.test(tarih) ? tarih.slice(0, 10) : /^(\d{2})[./](\d{2})[./](\d{4})/.test(tarih) ? tarih.replace(/^(\d{2})[./](\d{2})[./](\d{4}).*/, '$3-$2-$1') : null;
  // Takvimde olmayan gun (31.02 gibi) tarih sayilmaz
  const tarihIso = tarihHam && gecerliGun(tarihHam) ? tarihHam : null;
  const kdvHaric = y2(sayiCoz(k.malhizmettoplam));
  const toplam = y2(sayiCoz(k.odenecek ?? k.vergidahil));
  let kdvSon = kdvVar ? y2(kdv) : null;
  // KDV hariç + KDV, ödenecek tutarla uyuşmuyorsa karekodun KDV'sine güvenilmez
  if (kdvSon !== null && kdvHaric !== null && toplam !== null && Math.abs(kdvHaric + kdvSon - toplam) > 1 && Math.abs(kdvHaric + kdvSon - sayiCoz(k.vergidahil ?? k.odenecek)) > 1) {
    kdvSon = null;
    hatali = true;
  }
  return {
    ...(hatali ? { hatali: true } : {}),
    tedarikci_vkn: k.vkntckn ? String(k.vkntckn) : null,
    alici_vkn: k.avkntckn ? String(k.avkntckn) : null,
    fatura_no: k.no ? String(k.no) : null,
    tarih: tarihIso,
    ettn: k.ettn ? String(k.ettn) : null,
    // Eksik QR alanı belgedeki dövizi ezmesin. TRY varsayılanını normalize uygular.
    para_birimi: typeof k.parabirimi === 'string' ? k.parabirimi.trim().toUpperCase() || null : null,
    kdv_haric: kdvHaric,
    kdv: kdvSon,
    toplam
  };
}

// Anthropic bir şemada en fazla 16 birleşik tür kabul eder: metin alanları düz metindir (boş = yok, normalize eler),
// yalnız sayılar null olabilir.
const bosOlabilir = (tur, aciklama) => (tur === 'string'
  ? { type: 'string', description: `${aciklama} (belgede yoksa boş metin)` }
  : { anyOf: [{ type: tur }, { type: 'null' }], description: aciklama });
const EMIN_ALANLAR = ['tedarikci_ad', 'tedarikci_vkn', 'fatura_no', 'tarih', 'vade_tarihi', 'kdv_haric', 'kdv', 'toplam', 'kalemler'];
const SEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['emin_olunmayan', 'tedarikci_ad', 'tedarikci_vkn', 'fatura_no', 'tarih', 'vade_tarihi', 'vade_gunu', 'ettn', 'para_birimi', 'belge_tipi', 'mal_hizmet_toplam', 'kdv_haric', 'iskonto', 'kdv_dilimleri', 'kdv', 'toplam', 'kalemler', 'notlar', 'odeme_sekli', 'odeme_dayanak', 'odendi_notu'],
  properties: {
    tedarikci_ad: bosOlabilir('string', 'Satıcı/depo unvanı'),
    tedarikci_vkn: bosOlabilir('string', 'Satıcının VKN veya TCKN numarası'),
    fatura_no: bosOlabilir('string', 'Fatura No; yoksa E-Arşiv No / Belge No'),
    tarih: bosOlabilir('string', 'Fatura tarihi, YYYY-MM-DD'),
    vade_tarihi: bosOlabilir('string', 'Faturada yazıyorsa son ödeme / vade tarihi, YYYY-MM-DD'),
    vade_gunu: bosOlabilir('number', 'Vade gün sayısı (ör. 60); belgede yazıyorsa'),
    ettn: bosOlabilir('string', 'ETTN / UUID (e-fatura ise)'),
    para_birimi: bosOlabilir('string', 'Para birimi kodu, ör. TRY'),
    belge_tipi: bosOlabilir('string', 'Belge tipi: alis, iade veya fiyat_farki'),
    mal_hizmet_toplam: bosOlabilir('number', 'Mal/hizmet toplamı (iskonto öncesi brüt toplam)'),
    kdv_haric: bosOlabilir('number', 'KDV hariç toplam (KDV matrahı, iskonto sonrası)'),
    kdv_dilimleri: {
      type: 'array',
      description: 'KDV oranına göre ayrı yazılmış matrah ve KDV tutarları (her oran için bir satır); yoksa boş liste',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['oran', 'matrah', 'kdv'],
        properties: {
          oran: { type: 'number', description: 'KDV yüzdesi, ör. 10' },
          matrah: { type: 'number', description: 'Bu orandaki KDV matrahı' },
          kdv: { type: 'number', description: 'Bu orandaki KDV tutarı' }
        }
      }
    },
    iskonto: bosOlabilir('number', 'Toplam iskonto tutarı'),
    kdv: bosOlabilir('number', 'Toplam KDV tutarı'),
    toplam: bosOlabilir('number', 'Ödenecek / KDV dahil genel toplam'),
    notlar: bosOlabilir('string', 'Okunamayan yerler veya dikkat edilmesi gerekenler (kısa)'),
    odeme_sekli: { type: 'string', enum: ['pesin', 'vadeli', 'haftalik', 'belirsiz'], description: 'Ödeme şekli: peşin, vadeli, haftalık; belgeden anlaşılmıyorsa belirsiz' },
    odeme_dayanak: bosOlabilir('string', 'Ödeme şeklinin dayandığı kısa ifade, ör. "Ortalama vade 60 gün"'),
    emin_olunmayan: {
      type: 'array',
      description: 'Değerini yazdığın ama rakamları bulanık, silik, katlı ya da kesik olduğu için emin olamadığın alanlar; hepsi netse boş liste',
      items: { type: 'string', enum: EMIN_ALANLAR }
    },
    odendi_notu: { type: 'boolean', description: 'Faturanın üzerine elle (kalemle) "Ödendi" yazılmışsa true, yoksa false' },
    kalemler: {
      type: 'array',
      description: 'Faturadaki her ürün satırı, sırasıyla; tüm sayfalar',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['urun_adi', 'barkod', 'miktar', 'mf', 'birim', 'birim_fiyat', 'psf', 'iskonto_orani', 'kdv_orani', 'kdv_tutari', 'tutar'],
        properties: {
          urun_adi: { type: 'string', description: 'Ürün adı, faturada yazdığı gibi' },
          barkod: bosOlabilir('string', 'Barkod/GTIN (varsa)'),
          miktar: bosOlabilir('number', 'Faturalanan miktar'),
          mf: bosOlabilir('number', 'Mal fazlası / bedelsiz miktar (varsa)'),
          birim: bosOlabilir('string', 'Birim, ör. ADET, KUTU'),
          birim_fiyat: bosOlabilir('number', 'KDV hariç birim fiyat'),
          psf: bosOlabilir('number', 'PSF (perakende satış fiyatı), sütun varsa'),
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
- Tarihlerin gün ve ayını, VKN'yi ve tutarları rakam rakam iki kez kontrol et. Bir rakamı bulanık, silik ya da kesik olduğu için seçemiyorsan en olası değeri yazıp alanın adını emin_olunmayan listesine ekle; hiç seçilmiyorsa null bırak.
- Mal fazlası (MF, bedelsiz) miktarı varsa mf alanına yaz.
- Faturadaki bütün sayıları ilgili alana yaz: başlıkta mal/hizmet toplamı, toplam iskonto, KDV hariç toplam, her KDV oranı için matrah ve KDV (kdv_dilimleri), genel toplam, vade günü ve vade tarihi; satırda miktar, MF, birim fiyat, PSF, iskonto yüzdesi, KDV yüzdesi, KDV tutarı ve net tutar.
- psf yalnız başlığı PSF, perakende ya da etiket fiyatı olan sütundur. Depo fiyatı (DSF, D.Fiyatı, Depocu Fiyatı, Liste Fiyatı) PSF değildir; PSF sütunu yoksa psf null kalır.
- birim_fiyat satır iskontosundan önceki KDV hariç depo fiyatıdır (DSF, D.Fiyatı, Depocu Fiyatı); böyle bir sütun yoksa yazılı birim fiyattır. Birden çok iskonto sütunu varsa (ör. 20 ve 10) iskonto_orani bunların art arda uygulanmış hâlidir (28). miktar × birim_fiyat × (1 − iskonto) satırın net tutarını vermelidir.
- mal_hizmet_toplam "Mal Bedeli" ya da "Mal ve Hizmet Toplam Tutarı"dır; PSF üzerinden yazılmış "Brüt Tutar" değildir.
- Ödeme şeklini (peşin, vadeli, haftalık) odeme_sekli alanına, dayandığı kısa ifadeyi odeme_dayanak alanına yaz; anlaşılmıyorsa "belirsiz" ve boş metin. Kişi adı, adres, telefon yazma.
- İade faturası ise belge_tipi "iade", fiyat farkı faturası ise "fiyat_farki", normal alış faturası ise "alis" olsun.
- Tarih YYYY-MM-DD biçiminde olsun.
- Birden çok vade ya da taksit tarihi yazıyorsa vade_tarihi en erken olandır (yazılış sırası önemli değil); taksitlerin tarih ve tutarlarını notlar'a yaz.
- Fatura no, VKN, ETTN gibi kimlikleri rakam rakam, belgede yazdığı gibi kopyala; rakam ekleme, çıkarma, sıfır doldurma (e-fatura no çoğunlukla 3 karakter + yıl + 9 rakam = 16 karakter). Belgede hem kısa bir "Fatura No" (yalnız rakam) hem 16 karakterlik e-fatura no varsa fatura_no 16 karakterlik olandır; kenarı kesikse okunan kadarını yaz ve fatura_no'yu emin_olunmayan listesine ekle. "Fatura No" yoksa "E-Arşiv No"yu fatura_no'ya, "Düzenleme Tarihi"ni tarih'e yaz.
- tedarikci_vkn yalnız satıcının (depo) VKN'sidir, genellikle satıcı unvanının yanındaki 10 haneli numara. "SAYIN" / alıcı (eczane) bloğundaki VKN/TCKN'yi (ör. "VD/VKN: ilçe / 11 hane") asla tedarikci_vkn'ye yazma.
- "KDV'siz Toplam" KDV hariç toplamdır (kdv_haric); "Hesaplanan Katma Değer Vergisi" / "Hesaplanan KDV" toplam KDV'dir (kdv). İkisini karıştırma.
- Satırlarda ayrı "Vade" (gün) sütunu varsa ve başlıkta vade yoksa vade_gunu en uzun satır vadesi olsun.
- Faturanın üzerine elle (mavi kalem, el yazısı) "Ödendi" yazılmışsa odendi_notu true, yoksa false olsun.
- Satıcının VKN'si, fatura no ve fatura tarihi genellikle sağ üstte ya da satıcı başlığındadır; belgede açıkça yazıyorsa null bırakma. Fatura tarihi hiç yoksa İrsaliye (düzenleme) tarihini tarih alanına yaz ve notlar'a "fatura tarihi yok, irsaliye tarihi kullanıldı" diye ekle; vade günü yazıyor ve vade tarihi yoksa vade tarihini tarih + vade günü olarak yaz.`;

// Dış sağlayıcıya yalnız kişisel bilgisi maskelenmiş kopya gider (faturaKisiselMaske.gorselleriMaskele); qr da
// maskelenmiş karekod verisi olmalıdır. Maskelenmemiş sayfa gelirse istemci hiç çağrılmaz. Tek istisna maskesizIzin:
// şubenin ayarı fotoğrafın olduğu gibi gönderilmesidir (faturaYzIzni dogrudan) ve çağıran bunu açıkça bildirir.
async function yapayZekaIleOku({ gorseller, qr = null, client, maskesizIzin = false }) {
  if (!Array.isArray(gorseller) || !gorseller.length || !gorseller.every((g) => g && (g.maskeli === true || (maskesizIzin === true && g.veri?.length)))) {
    throw Object.assign(new Error('Belge kişisel bilgileri maskelenmeden yapay zekâya gönderilemez.'), { kullanici: true, kod: 'maskelenemedi' });
  }
  const { saglayici, model } = anahtarBilgisi();
  const istemci = client === undefined ? require('./yzIstemci').varsayilanIstemci() : client;
  const ek = qr ? `\nFaturanın QR kodundan okunan kesin veri (bununla tutarlı ol): ${JSON.stringify(qr)}` : '';
  let ham;
  let yanit;
  try {
    if (saglayici === 'openai') {
      yanit = await istemci.chat.completions.create({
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
      yanit = await istemci.beta.messages.create({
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
    return { veri: { ...normalize(v, qr), emin_olunmayan: v?.emin_olunmayan }, ham: qr ? normalize(v).baslik : null, okuyan: saglayici || 'anthropic', kullanim: require('./faturaYzKullanimi').saglayiciKullanimi(yanit, saglayici || 'anthropic') };
  } catch (err) {
    err.yzKullanimi = require('./faturaYzKullanimi').saglayiciKullanimi(yanit || err.error, saglayici || 'anthropic');
    throw err;
  }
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
function normalize(v, qr = null, secenek = {}) {
  // Yalnizca yazi ve sayi metne cevrilir: nesne ya da liste "[object Object]" olarak kaydedilmez
  const s = (x) => ((typeof x !== 'string' && typeof x !== 'number') || String(x).trim() === '' ? null : String(x).trim().slice(0, SINIR.METIN));
  // Aralik disindaki sayi (eksi miktar, 1e300 gibi) okunamamis sayilir
  const aralik = (x, alt, ust) => {
    const n = sayiCoz(x);
    return n !== null && n >= alt && n <= ust ? n : null;
  };
  const tutar = (x) => y2(aralik(x, -SINIR.TUTAR, SINIR.TUTAR));
  const miktar = (x) => aralik(x, 0, SINIR.MIKTAR);
  const oran = (x, olcek = 100) => { const n = aralik(x, 0, SINIR.ORAN); return n === null ? null : Math.round(n * olcek) / olcek; };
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
      psf: tutar(k.psf),
      iskonto_orani: oran(k.iskonto_orani, 1e4), // birleşik iskonto ("10+5+5" = 18,775) ekrandaki gibi dört ondalık tutar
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
    vade_gunu: vadeGunu(v && v.vade_gunu),
    ettn: s(v && v.ettn),
    para_birimi: s(v && v.para_birimi) ? paraKoduCoz(s(v.para_birimi)) || s(v.para_birimi).toUpperCase().slice(0, 3) : 'TRY',
    belge_tipi: belgeTipiNormalize(s(v && v.belge_tipi)),
    mal_hizmet_toplam: tutar(v && v.mal_hizmet_toplam),
    kdv_haric: tutar(v && v.kdv_haric),
    iskonto: tutar(v && v.iskonto),
    kdv_dilimleri: kdvDilimleriCoz(v && v.kdv_dilimleri),
    kdv: tutar(v && v.kdv),
    toplam: tutar(v && v.toplam),
    notlar: s(v && v.notlar),
    odeme_sekli: ['pesin', 'vadeli', 'haftalik'].includes(odemeKatla(v?.odeme_sekli).trim()) ? odemeKatla(v.odeme_sekli).trim() : null,
    odeme_dayanak: s(v && v.odeme_dayanak)?.slice(0, 120) || null,
    odendi_notu: v?.odendi_notu === true
  };
  if (!baslik.odeme_sekli) {
    const odeme = metindenOdemeSekli([baslik.odeme_dayanak, baslik.notlar].filter(Boolean).join('\n'));
    if (odeme) {
      baslik.odeme_sekli = odeme.odeme_sekli;
      baslik.odeme_dayanak = odeme.dayanak;
    }
  }
  if (!baslik.fatura_no) {
    // Etiketsiz e-arşiv/e-fatura numarası (3 harf/rakam + 13 rakam) yalnız notlardan, fatura no boşsa alınır
    const m = String(baslik.notlar || '').toUpperCase().match(/(?<![A-Z0-9])[A-Z0-9]{3}\d{13}(?![A-Z0-9])/);
    if (m && /^[A-Z]/.test(m[0])) baslik.fatura_no = m[0];
  }
  qrUygula(baslik, qr, secenek);
  vadeTamamla(baslik);
  return { baslik, kalemler };
}

// Vade gün sayısı: 0..1000 arası tam sayı; yazı gelirse sayıya çevrilir
function vadeGunu(x) {
  const n = sayiCoz(x);
  return n !== null && Number.isInteger(n) && n >= 0 && n <= 1000 ? n : null;
}

// KDV dilimleri: [{ oran, matrah, kdv }] (dizi ya da veritabanındaki JSON metni). Bozuk satır atılır, aynı oran birleşmez.
function kdvDilimleriCoz(x) {
  let liste = x;
  if (typeof liste === 'string') {
    try {
      liste = JSON.parse(liste);
    } catch {
      return null;
    }
  }
  if (!Array.isArray(liste)) return null;
  const sonuc = [];
  for (const d of liste.slice(0, 8)) {
    if (!d || typeof d !== 'object') continue;
    const oran = sayiCoz(d.oran);
    const matrah = sayiCoz(d.matrah);
    const kdv = sayiCoz(d.kdv);
    if (oran === null || oran < 0 || oran > SINIR.ORAN) continue;
    if ((matrah === null || Math.abs(matrah) > SINIR.TUTAR) && (kdv === null || Math.abs(kdv) > SINIR.TUTAR)) continue;
    sonuc.push({ oran: y2(oran), matrah: matrah !== null && Math.abs(matrah) <= SINIR.TUTAR ? y2(matrah) : null, kdv: kdv !== null && Math.abs(kdv) <= SINIR.TUTAR ? y2(kdv) : null });
  }
  return sonuc.length ? sonuc : null;
}

const gunSayisi = (iso) => Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))) / 86400000;
// Fatura ve vade tarihi varsa vade günü, vade günü ve fatura tarihi varsa vade tarihi bulunur (yazılı değer ezilmez)
function vadeTamamla(baslik) {
  if (baslik.tarih && baslik.vade_tarihi && (baslik.vade_gunu ?? null) === null) {
    const fark = Math.round(gunSayisi(baslik.vade_tarihi) - gunSayisi(baslik.tarih));
    if (fark >= 0 && fark <= 1000) baslik.vade_gunu = fark;
  } else if (baslik.tarih && !baslik.vade_tarihi && Number.isFinite(baslik.vade_gunu)) {
    const t = new Date((gunSayisi(baslik.tarih) + baslik.vade_gunu) * 86400000).toISOString().slice(0, 10);
    if (gecerliGun(t)) baslik.vade_tarihi = t;
  }
  return baslik;
}

// QR kesin veridir: bos ya da celisen basliklarda QR kazanir
function qrUygula(baslik, qr, secenek = {}) {
  let hatali = !!(qr && qr.hatali);
  if (qr) {
    for (const a of ['tedarikci_vkn', 'fatura_no', 'tarih', 'ettn', 'para_birimi', 'kdv_haric', 'kdv', 'toplam']) {
      if (qr[a] === null || qr[a] === undefined) continue;
      // Satıcı VKN'si alıcıyla (ya da şubenin kendi numarasıyla) aynıysa karekod hatalıdır
      if (a === 'tedarikci_vkn' && (qr[a] === qr.alici_vkn || (secenek.subeVkn && qr[a] === String(secenek.subeVkn)))) {
        hatali = true;
        continue;
      }
      baslik[a] = qr[a];
    }
  }
  if (hatali) Object.defineProperty(baslik, 'qrHatali', { value: true, enumerable: false, configurable: true });
  return baslik;
}

// Kullanicinin elle gonderdigi duzeltme: bozuk alan sessizce bosaltilmaz, hangi alanin yanlis oldugu soylenir
const BASLIK_METIN = { tedarikci_ad: 'Tedarikçi adı', tedarikci_vkn: 'VKN', fatura_no: 'Fatura no', ettn: 'ETTN', para_birimi: 'Para birimi', notlar: 'Not' };
const BASLIK_TUTAR = { mal_hizmet_toplam: 'Mal/hizmet toplamı', kdv_haric: 'KDV hariç toplam', iskonto: 'İskonto', kdv: 'KDV', toplam: 'Toplam' };
const KALEM_SAYI = {
  miktar: ['miktar', 0, SINIR.MIKTAR], mf: ['MF', 0, SINIR.MIKTAR], birim_fiyat: ['birim fiyat', -SINIR.TUTAR, SINIR.TUTAR], psf: ['PSF', -SINIR.TUTAR, SINIR.TUTAR],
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
  if (sayiHatasi(b.vade_gunu, 0, 1000) || (!bos(b.vade_gunu) && !Number.isInteger(sayiCoz(b.vade_gunu)))) return 'Vade günü 0-1000 arası tam sayı olmalı';
  if (!bos(b.kdv_dilimleri)) {
    let d = b.kdv_dilimleri;
    if (typeof d === 'string') {
      try {
        d = JSON.parse(d);
      } catch {
        return 'KDV dilimleri geçersiz';
      }
    }
    if (!Array.isArray(d) || d.length > 8) return 'KDV dilimleri en fazla 8 satırlık liste olmalı';
    for (const x of d) {
      if (!x || typeof x !== 'object' || sayiHatasi(x.oran, 0, SINIR.ORAN) || sayiHatasi(x.matrah, -SINIR.TUTAR, SINIR.TUTAR) || sayiHatasi(x.kdv, -SINIR.TUTAR, SINIR.TUTAR)) return 'KDV dilimi (oran, matrah ya da KDV) geçersiz';
    }
  }
  if (!bos(b.para_birimi) && !paraKoduCoz(b.para_birimi)) return 'Para birimi TL, USD ya da EUR gibi olmalı';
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
    // Adı olmayan satır kayda girmez; yazılmış miktar ve tutar sessizce atılmaz
    if ((bos(k.urun_adi) || !String(k.urun_adi).trim()) && ['barkod', 'miktar', 'birim_fiyat', 'tutar'].some((alan) => !bos(k[alan]) && String(k[alan]).trim())) return `${sira}: ürün adı boş. Adını yazın ya da satırı silin.`;
    if (!bos(k.parti_no) && (!metinMi(k.parti_no) || String(k.parti_no).length > 100)) return `${sira}: Parti numarası geçersiz`;
    if (!bos(k.skt) && !(typeof k.skt === 'string' && gecerliGun(k.skt.trim()))) return `${sira}: SKT takvimde olan bir gün olmalı`;
  }
  return null;
}

// Yeni sayi alanlarinin birbiriyle tutarliligi (kurus tamsayisiyla). Donen her kayit panelde ilgili alani isaretler:
// { alan, kalem_sira (satir ise), mesaj }
// Uyarı cümlesindeki tutar belgenin kendi parasıyla yazılır
const paraAdi = (kod) => (kod && kod !== 'TRY' ? kod : 'TL');

function tutarsizAlanlar({ baslik, kalemler = [] }) {
  const liste = [];
  if (!baslik) return liste;
  const kurus = (n) => Math.round(Number(n) * 100);
  const var_ = (n) => n !== null && n !== undefined && n !== '' && Number.isFinite(Number(n));
  const lira = (k) => (k / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const TOL = 5; // kurus: yuvarlama farki
  const birim = paraAdi(baslik.para_birimi);
  const ekle = (alan, mesaj, kalemSira = null) => liste.push({ alan, kalem_sira: kalemSira, mesaj });
  const dilimler = kdvDilimleriCoz(baslik.kdv_dilimleri) || [];
  const mal = var_(baslik.mal_hizmet_toplam) ? kurus(baslik.mal_hizmet_toplam) : null;
  const isk = var_(baslik.iskonto) ? kurus(baslik.iskonto) : 0;
  const kharic = var_(baslik.kdv_haric) ? kurus(baslik.kdv_haric) : null;
  const kdv = var_(baslik.kdv) ? kurus(baslik.kdv) : null;
  const toplam = var_(baslik.toplam) ? kurus(baslik.toplam) : null;
  if (mal !== null && kharic !== null && Math.abs(mal - isk - kharic) > TOL && Math.abs(mal - kharic) > TOL) {
    ekle('kdv_haric', `Mal/hizmet toplamı (${lira(mal)} ${birim}) iskontodan sonra KDV hariç toplamla (${lira(kharic)} ${birim}) tutmuyor.`);
  }
  if (dilimler.length) {
    const matrahlar = dilimler.filter((d) => d.matrah !== null);
    const kdvler = dilimler.filter((d) => d.kdv !== null);
    if (matrahlar.length === dilimler.length && kharic !== null) {
      const t = matrahlar.reduce((a, d) => a + kurus(d.matrah), 0);
      if (Math.abs(t - kharic) > TOL) ekle('kdv_dilimleri', `KDV matrahlarının toplamı (${lira(t)} ${birim}) KDV hariç toplamla (${lira(kharic)} ${birim}) tutmuyor.`);
    }
    if (kdvler.length === dilimler.length && kdv !== null) {
      const t = kdvler.reduce((a, d) => a + kurus(d.kdv), 0);
      if (Math.abs(t - kdv) > TOL) ekle('kdv_dilimleri', `Oran satırlarındaki KDV toplamı (${lira(t)} ${birim}) toplam KDV ile (${lira(kdv)} ${birim}) tutmuyor.`);
    }
    if (matrahlar.length === dilimler.length && kdvler.length === dilimler.length && toplam !== null) {
      const t = dilimler.reduce((a, d) => a + kurus(d.matrah) + kurus(d.kdv), 0);
      if (Math.abs(t - toplam) > TOL) ekle('toplam', `Matrah ile KDV toplamı (${lira(t)} ${birim}) genel toplamla (${lira(toplam)} ${birim}) tutmuyor.`);
    }
    for (const d of dilimler) {
      if (d.matrah === null || d.kdv === null) continue;
      const beklenen = Math.round((kurus(d.matrah) * d.oran) / 100);
      if (Math.abs(beklenen - kurus(d.kdv)) > Math.max(TOL, Math.abs(beklenen) * 0.005)) ekle('kdv_dilimleri', `%${d.oran} matrahın KDV'si (${lira(beklenen)} ${birim}) yazılı KDV ile (${lira(kurus(d.kdv))} ${birim}) tutmuyor.`);
    }
    // Satırlar orana göre toplanınca ilgili matrah çıkmalı (belge iskontosu yoksa)
    if (!isk) {
      for (const d of dilimler) {
        if (d.matrah === null) continue;
        const ilgili = kalemler.filter((k) => var_(k.kdv_orani) && Number(k.kdv_orani) === d.oran && var_(k.tutar));
        if (!ilgili.length || ilgili.length !== kalemler.filter((k) => var_(k.kdv_orani) && Number(k.kdv_orani) === d.oran).length) continue;
        const t = ilgili.reduce((a, k) => a + kurus(k.tutar), 0);
        if (Math.abs(t - kurus(d.matrah)) > TOL) ekle('kdv_dilimleri', `%${d.oran} satırlarının toplamı (${lira(t)} ${birim}) o orandaki matrahla (${lira(kurus(d.matrah))} ${birim}) tutmuyor.`);
      }
    }
  }
  // Oran satırlarında matrah yazmıyorsa ("Hesaplanan KDV (%10) 45,25") yukarıdaki toplam denetimi çalışmaz; başlık yine karşılaştırılır
  if (!dilimler.some((d) => d.matrah !== null) && kharic !== null && kdv !== null && toplam !== null && Math.abs(kharic + kdv - toplam) > TOL) {
    ekle('toplam', `KDV hariç toplam ile KDV'nin toplamı (${lira(kharic + kdv)} ${birim}) genel toplamla (${lira(toplam)} ${birim}) tutmuyor.`);
  }
  if (var_(baslik.vade_gunu) && baslik.tarih && baslik.vade_tarihi) {
    const fark = Math.round(gunSayisi(baslik.vade_tarihi) - gunSayisi(baslik.tarih));
    if (fark !== Number(baslik.vade_gunu)) ekle('vade_gunu', `Vade günü (${baslik.vade_gunu}) fatura ve vade tarihi arasındaki gün sayısıyla (${fark}) tutmuyor.`);
  }
  kalemler.forEach((k, i) => {
    if (var_(k.psf) && var_(k.birim_fiyat) && Number(k.psf) > 0 && Number(k.birim_fiyat) > Number(k.psf) * 1.001) {
      ekle('psf', `Birim fiyat (${Number(k.birim_fiyat).toFixed(2)}) PSF'den (${Number(k.psf).toFixed(2)}) yüksek.`, i + 1);
    }
  });
  return liste;
}

// Birim fiyat brüt veya iskontosu uygulanmış net fiyat olabilir; KDV dahil/hariç okumalar da kabul edilir.
// Tolerans (kuruş): max(2, miktar × 0,5 + 1). Para farkları tamsayı kuruşla karşılaştırılır.
function satirTutariUyusuyor(k) {
  const miktar = adetOlcekle(k.miktar);
  const tutar = tutarKurus(k.tutar);
  if (!(miktar > 0n) || tutar === null || adetOlcekle(k.birim_fiyat) === null) return true;
  const olcek = 100_000_000n;
  const yuzde = 100n * olcek;
  const tolerans = miktar / 2n + olcek > 2n * olcek ? miktar / 2n + olcek : 2n * olcek;
  const kdv = adetOlcekle(k.kdv_orani ?? 0);
  const adaylar = [];
  for (const iskonto_orani of [0, k.iskonto_orani ?? 0]) {
    const maliyet = satirMaliyeti({ miktar: k.miktar, birim_fiyat: k.birim_fiyat, iskonto_orani, kdv_orani: k.kdv_orani });
    const net = tutarKurus(maliyet.hesaplanan_tutar);
    if (net === null) continue;
    adaylar.push(net);
    if (kdv > 0n && kdv <= yuzde) {
      adaylar.push(bolYuvarla(net * (yuzde + kdv), yuzde), bolYuvarla(net * yuzde, yuzde + kdv));
    }
  }
  return adaylar.some((aday) => {
    const fark = aday - tutar;
    return (fark < 0n ? -fark : fark) * olcek <= tolerans;
  });
}

// Tutarlilik kontrolleri: kullanicinin bakmasi gereken yerler
function kontrolEt({ baslik, kalemler }) {
  const uyarilar = [];
  if (!kalemler.length) uyarilar.push('Hiç ürün satırı okunamadı.');
  if (kalemler.length) {
    const birim = paraAdi(baslik.para_birimi);
    const kurus = (deger) => Number(tutarKurus(deger) ?? 0n);
    const lira = (deger) => (deger / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const net = kalemler.reduce((t, k) => t + kurus(k.tutar), 0);
    const kdv = kalemler.reduce((t, k) => t + kurus(k.kdv_tutari), 0);
    // Çok satırda satır başına bir kuruş yuvarlama payı; tek satırdaki mevcut uyarı korunur.
    const toplamPayi = kalemler.length > 1 ? Math.max(1, kalemler.length) : 0;
    const baslikKdv = baslik.kdv == null || baslik.kdv === '' ? null : kurus(Number(baslik.kdv));
    const farkiEkle = (beklenen, hesaplanan, satirEtiketi, faturaEtiketi) => {
      if (beklenen == null) return;
      const faturaKurus = kurus(beklenen);
      const fark = Math.abs(hesaplanan - faturaKurus);
      if (fark > toplamPayi) uyarilar.push(`${satirEtiketi} (${lira(hesaplanan)} ${birim}) ${faturaEtiketi} (${lira(faturaKurus)} ${birim}) farklı. Fark: ${lira(fark)} ${birim}.`);
    };
    // Belge duzeyi iskonto: satir toplamindan dusulur, KDV orantili; iskonto oncesi/sonrasi girilene en yakin olan kullanilir
    const isk = baslik.iskonto > 0 ? kurus(baslik.iskonto) : 0;
    const iskVar = isk > 0 && isk < net;
    const netS = iskVar ? net - isk : net;
    const kdvS = iskVar ? Math.round(kdv * netS / net) : kdv;
    const yakin = (a, b, beklenen) => (beklenen == null || Math.abs(b - kurus(beklenen)) < Math.abs(a - kurus(beklenen)) ? b : a);
    farkiEkle(baslik.kdv_haric, iskVar ? yakin(net, netS, baslik.kdv_haric) : net, 'Satırların KDV hariç toplamı', 'fatura toplamından');
    // Satırlarda KDV tutarı yoksa (yalnız net tutar yazan faturalar) başlıktaki KDV eklenir
    const kdvD = kdv || baslikKdv || 0;
    const kdvDS = kdv ? kdvS : kdvD;
    farkiEkle(baslik.toplam, iskVar ? yakin(net + kdvD, netS + kdvDS, baslik.toplam) : net + kdvD, 'Satırların KDV dahil toplamı', 'ödenecek tutardan');
    if (uyarilar.length && fiyatlarKdvDahilOlabilir(baslik, kalemler)) uyarilar[0] += ' Belgedeki fiyatlar KDV dahil olabilir.';
  }
  for (const [i, k] of kalemler.entries()) {
    if (!satirTutariUyusuyor(k)) uyarilar.push(`${i + 1}. satır (${k.urun_adi}): miktar × fiyat tutarla uyuşmuyor.`);
  }
  if (baslik.qrHatali) uyarilar.push('Faturanın karekodunda hatalı alan var; okunan değerler kullanıldı.');
  if (!baslik.fatura_no) uyarilar.push('Fatura numarası okunamadı.');
  if (!baslik.tarih) uyarilar.push('Fatura tarihi okunamadı.');
  if (baslik.tarih && baslik.vade_tarihi && baslik.vade_tarihi < baslik.tarih) uyarilar.push('Vade tarihi fatura tarihinden önce; tarihleri kontrol edin.');
  for (const t of tutarsizAlanlar({ baslik, kalemler })) uyarilar.push(t.mesaj);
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

  if (!satirTutariUyusuyor(k)) {
    const beklenen = miktar * fiyat * (1 - isk / 100);
    bayraklar.push({ kod: 'tutar_uyusmaz', seviye: 'dusuk', metin: `Miktar × fiyat (${beklenen.toFixed(2)}) satır tutarıyla (${tutar.toFixed(2)}) uyuşmuyor` });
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
    bayraklar.push({ kod: 'fiyat_farki', seviye: 'orta', metin: `Alış fiyatı katalogdakinden %${Math.abs(Number(k.alis_degisim)).toLocaleString('tr-TR')} farklı` });
  }

  const guven = bayraklar.some((b) => b.seviye === 'dusuk')
    ? 'dusuk'
    : bayraklar.some((b) => b.seviye === 'orta')
      ? 'orta'
      : 'yuksek';
  return { guven, uyari_bayraklari: bayraklar };
}

// ---- Alan kaynakları, dış aktarım onayı ve okuma işlem kaydı (Paket 18) ----
// Veritabanı modülü yalnız çağrıda yüklenir (db.js açılışında döngü olmasın).
const vt = () => require('./db').db;
const KAYNAK_YOLLARI = ['xml', 'pdf_metin', 'qr', 'ocr', 'yapay_zeka', 'elle'];
const ISLEM_YOLLARI = ['xml', 'pdf_metin', 'qr', 'ocr', 'yapay_zeka'];
// Okuma işlem kaydında yalnız bu sabit kodlar tutulur; hata iletisi (belge metni içerebilir) yazılmaz.
const OKUMA_HATA_KODLARI = new Set(['metin_yok', 'saglayici_hatasi', 'saglayici_reddi', 'yanit_bozuk', 'kota', 'anahtar', 'cok_uzun', 'onay_yok', 'maskelenemedi', 'kayit_hatasi', 'bilinmeyen']);
const MOTOR_DESENI = /^[a-z0-9.+_-]{1,40}$/i;
const sayiMi = (n) => typeof n === 'number' && Number.isFinite(n);

// Yapılandırılmış okumanın (yapay zekâ ya da e-Fatura XML) kaynak satırları: konum yoktur, XML'de öğe yolu vardır.
// xmlYollari: { baslik: { alan: yol }, kalem: { alan: yol } } (kalem yolunda "{n}" satır numarasıdır), kalemNo: [n]
// hamBaslik: karekod uygulanmadan önceki okuma (varsa); karekodla çelişen değer ayrı kaynak ve çelişki olarak döner.
function yapisalKaynaklar(veri, { yol, qr = null, hamBaslik = null, xmlYollari = null, kalemNo = [], ozgunBelgeId = null }) {
  const { BASLIK_KAYNAK_ALANLARI, KALEM_KAYNAK_ALANLARI, ZORUNLU_BASLIK, ALAN_ADI } = require('./faturaMetinCoz');
  const satirlar = [];
  const celiskiler = [];
  const ortak = { orijinal_metin: null, sayfa: null, x: null, y: null, genislik: null, yukseklik: null, guven: null };
  const ekle = (alan, kalemSira, deger, ek = {}) => satirlar.push({
    alan, kalem_sira: kalemSira, deger, yol, ozgun_belge_id: ozgunBelgeId, ...ortak, secili: true, kontrol: false, gerekce: null,
    xml_yolu: null, ...ek
  });
  for (const alan of BASLIK_KAYNAK_ALANLARI) {
    const deger = veri.baslik[alan] ?? null;
    const xmlYolu = xmlYollari?.baslik?.[alan] || null;
    const qrDegeri = qr && qr[alan] !== undefined && qr[alan] !== null ? qr[alan] : null;
    const hamDeger = hamBaslik ? hamBaslik[alan] ?? null : null;
    if (hamDeger !== null && qrDegeri !== null && String(hamDeger) !== String(qrDegeri)) {
      const neden = `Kaynaklar çelişiyor: okuma ${hamDeger}, karekod ${qrDegeri}; öncelik karekod`;
      celiskiler.push({ alan, kalem_sira: null, kaynaklar: [{ yol, deger: hamDeger }, { yol: 'qr', deger: qrDegeri }], secilen: deger });
      ekle(alan, null, qrDegeri, { yol: 'qr', kontrol: true, gerekce: neden });
      ekle(alan, null, hamDeger, { secili: false, kontrol: true, gerekce: neden });
    } else if (deger !== null) {
      ekle(alan, null, deger, { xml_yolu: xmlYolu, orijinal_metin: yol === 'xml' ? String(deger).slice(0, 500) : null, yol: yol === 'yapay_zeka' && qrDegeri !== null && String(qrDegeri) === String(deger) ? 'qr' : yol });
    } else if (ZORUNLU_BASLIK.includes(alan)) {
      ekle(alan, null, null, { xml_yolu: xmlYolu, kontrol: true, gerekce: `${ALAN_ADI[alan]} belgede bulunamadı; boş bırakıldı` });
    }
  }
  veri.kalemler.forEach((k, i) => {
    for (const alan of KALEM_KAYNAK_ALANLARI) {
      const deger = k[alan] ?? null;
      if (deger === null) continue;
      const sablon = xmlYollari?.kalem?.[alan];
      ekle(alan, i + 1, deger, {
        xml_yolu: sablon ? sablon.replace('{n}', String(kalemNo[i] ?? i + 1)) : null,
        orijinal_metin: yol === 'xml' ? String(deger).slice(0, 500) : null
      });
    }
  });
  return { satirlar, celiskiler };
}

// Çağıranın yazma işlemi içinde çalışır. kalem_sira faturanın o anki satırlarına (kimlikle) bağlanır.
function kaynaklariYaz({ faturaId, subeId, revizyon = null, kullaniciId = null, satirlar }) {
  if (!satirlar || !satirlar.length) return 0;
  const db = vt();
  const kalemIdleri = new Map(db.prepare('SELECT sira, id FROM fatura_kalemleri WHERE fatura_id = ?').all(faturaId).map((r) => [r.sira, r.id]));
  const ekle = db.prepare(`INSERT INTO fatura_alan_kaynaklari
    (fatura_id, sube_id, revizyon, alan, kalem_sira, kalem_id, deger, orijinal_metin, yol, ozgun_belge_id, xml_yolu,
     sayfa, x, y, genislik, yukseklik, guven, secili, kontrol, gerekce, kullanici_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const sayi = (n) => (sayiMi(n) ? Math.round(n * 100) / 100 : null);
  for (const r of satirlar) {
    if (!KAYNAK_YOLLARI.includes(r.yol)) continue;
    ekle.run(
      faturaId, subeId, revizyon, String(r.alan).slice(0, 40), r.kalem_sira ?? null, r.kalem_sira ? kalemIdleri.get(r.kalem_sira) ?? null : null,
      r.deger === null || r.deger === undefined ? null : JSON.stringify(r.deger), r.orijinal_metin ?? null, r.yol,
      r.ozgun_belge_id ?? null, r.xml_yolu ?? null, Number.isSafeInteger(r.sayfa) ? r.sayfa : null,
      sayi(r.x), sayi(r.y), sayi(r.genislik), sayi(r.yukseklik), sayiMi(r.guven) ? Math.max(0, Math.min(100, r.guven)) : null,
      r.secili === false ? 0 : 1, r.kontrol ? 1 : 0, r.gerekce ?? null, kullaniciId ?? null
    );
  }
  return satirlar.length;
}

// Kullanıcı düzeltmesi: değişen her alan eski kaynağı silmeden "elle" kaynağı olarak eklenir.
// onceki/sonraki: faturaGecmisi.anlikGoruntu çıktısı (kalemler kimlikle eşlenir).
function elleDuzeltmeKaynaklari({ onceki, sonraki, gerekce = null }) {
  const { BASLIK_KAYNAK_ALANLARI, KALEM_KAYNAK_ALANLARI } = require('./faturaMetinCoz');
  const satirlar = [];
  const not = gerekce ? `Kullanıcı düzeltmesi: ${String(gerekce).slice(0, 200)}` : 'Kullanıcı düzeltmesi';
  const satir = (alan, kalemSira, deger, eski) => ({
    alan, kalem_sira: kalemSira, deger, yol: 'elle', secili: true, kontrol: false, gerekce: not,
    orijinal_metin: eski === null || eski === undefined ? null : `Önceki değer: ${String(eski).slice(0, 200)}`
  });
  for (const alan of BASLIK_KAYNAK_ALANLARI) {
    const a = onceki?.[alan] ?? null;
    const b = sonraki?.[alan] ?? null;
    if (String(a) !== String(b)) satirlar.push(satir(alan, null, b, a));
  }
  if (Array.isArray(sonraki?.kalemler)) {
    const eskiler = new Map((onceki?.kalemler || []).filter((k) => k.id).map((k) => [k.id, k]));
    for (const k of sonraki.kalemler) {
      const e = eskiler.get(k.id) || null;
      for (const alan of KALEM_KAYNAK_ALANLARI) {
        const a = e ? e[alan] ?? null : null;
        const b = k[alan] ?? null;
        if (String(a) !== String(b) && !(e === null && b === null)) satirlar.push(satir(alan, k.sira, b, a));
      }
    }
  }
  return satirlar;
}

const kaynakCoz = (r) => ({
  id: r.id, alan: r.alan, kalem_sira: r.kalem_sira, deger: r.deger === null ? null : JSON.parse(r.deger),
  orijinal_metin: r.orijinal_metin, yol: r.yol, ozgun_belge_id: r.ozgun_belge_id, xml_yolu: r.xml_yolu, sayfa: r.sayfa,
  konum: r.x === null ? null : { x: r.x, y: r.y, genislik: r.genislik, yukseklik: r.yukseklik },
  guven: r.guven, secili: Boolean(r.secili), kontrol: Boolean(r.kontrol), gerekce: r.gerekce,
  revizyon: r.revizyon, kullanici_id: r.kullanici_id, tarih: r.olusturma
});

// Güncel kaynak görünümü: son otomatik okumanın satırları ve sonrasındaki kullanıcı düzeltmeleri.
// Kaynağı olmayan dolu başlık alanı (eski kayıt ya da kaynağı bilinmeyen değer) "kontrol gerekli" sayılır.
function guncelKaynaklar(fatura) {
  const db = vt();
  const { BASLIK_KAYNAK_ALANLARI, ALAN_ADI } = require('./faturaMetinCoz');
  const rows = db.prepare('SELECT * FROM fatura_alan_kaynaklari WHERE fatura_id = ? AND sube_id = ? ORDER BY id').all(fatura.id, fatura.sube_id);
  const sonOtomatik = rows.reduce((m, r) => (r.yol !== 'elle' ? r : m), null);
  const okumaRev = sonOtomatik ? sonOtomatik.revizyon : null;
  const okumaIlk = sonOtomatik ? rows.find((r) => r.yol !== 'elle' && r.revizyon === okumaRev).id : 0;
  const kalemler = db.prepare('SELECT id, sira FROM fatura_kalemleri WHERE fatura_id = ?').all(fatura.id);
  const siraById = new Map(kalemler.map((k) => [k.id, k.sira]));
  const gecerli = rows.filter((r) => r.id >= okumaIlk && (r.yol === 'elle' || r.revizyon === okumaRev));
  const anahtar = (r) => (r.kalem_sira === null ? `b:${r.alan}` : `k:${r.kalem_id ?? 's' + r.kalem_sira}:${r.alan}`);
  const secilen = new Map();
  const digerleri = new Map();
  for (const r of gecerli) {
    if (r.kalem_sira !== null && r.kalem_id !== null && !siraById.has(r.kalem_id)) continue;
    if (r.secili) secilen.set(anahtar(r), r);
    else if (r.yol !== 'elle') (digerleri.get(anahtar(r)) || digerleri.set(anahtar(r), []).get(anahtar(r))).push(r);
  }
  const baslik = {};
  const kalemKaynaklari = {};
  const kontrol = [];
  const celiskiler = [];
  for (const [a, r] of secilen) {
    const c = kaynakCoz(r);
    if (r.kalem_sira !== null) {
      c.kalem_sira = r.kalem_id !== null ? siraById.get(r.kalem_id) : r.kalem_sira;
      (kalemKaynaklari[c.kalem_sira] ||= {})[r.alan] = c;
    } else baslik[r.alan] = c;
    if (c.kontrol) kontrol.push({ alan: r.alan, kalem_sira: c.kalem_sira, gerekce: c.gerekce });
    const diger = r.yol === 'elle' ? [] : digerleri.get(a) || [];
    if (diger.length) celiskiler.push({ alan: r.alan, kalem_sira: c.kalem_sira, secilen: { yol: c.yol, deger: c.deger }, digerleri: diger.map((d) => ({ yol: d.yol, deger: d.deger === null ? null : JSON.parse(d.deger) })) });
  }
  for (const alan of BASLIK_KAYNAK_ALANLARI) {
    if (baslik[alan] || fatura[alan] === null || fatura[alan] === undefined || fatura[alan] === '') continue;
    const elleGirilen = fatura.kaynak === 'elle';
    baslik[alan] = { alan, deger: fatura[alan], yol: elleGirilen ? 'elle' : null, kontrol: !elleGirilen, gerekce: elleGirilen ? 'Elle girilen fatura' : 'Kaynağı belirsiz; belgeyle karşılaştırın' };
    if (!elleGirilen) kontrol.push({ alan, kalem_sira: null, gerekce: `${ALAN_ADI[alan]}: kaynağı belirsiz` });
  }
  return { baslik, kalemler: kalemKaynaklari, kontrol, celiskiler, ozet: { alan_sayisi: secilen.size, kontrol_sayisi: kontrol.length, celiski_sayisi: celiskiler.length } };
}

function kaynakGecmisi(fatura) {
  return vt().prepare('SELECT * FROM fatura_alan_kaynaklari WHERE fatura_id = ? AND sube_id = ? ORDER BY id').all(fatura.id, fatura.sube_id).map(kaynakCoz);
}

// Okuma işlem kaydı: hassas içerik yok. hataKodu sabit listeden; motor kısa ad.
function okumaKaydiYaz({ faturaId = null, subeId, kullaniciId = null, yol, motor = null, durum, hataKodu = null, sayfaSayisi = null, ozet = null, sureMs = null }) {
  if (!ISLEM_YOLLARI.includes(yol)) return;
  vt().prepare(`INSERT INTO fatura_okuma_kayitlari
    (fatura_id, sube_id, kullanici_id, yol, motor, durum, hata_kodu, sayfa_sayisi, alan_sayisi, kontrol_sayisi, celiski_sayisi, sure_ms)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    faturaId, subeId, kullaniciId, yol, typeof motor === 'string' && MOTOR_DESENI.test(motor) ? motor : null, durum,
    hataKodu === null ? null : OKUMA_HATA_KODLARI.has(hataKodu) ? hataKodu : 'bilinmeyen',
    Number.isSafeInteger(sayfaSayisi) ? sayfaSayisi : null,
    ozet ? ozet.alan : null, ozet ? ozet.kontrol : null, ozet ? ozet.celiski : null,
    Number.isSafeInteger(sureMs) && sureMs >= 0 ? sureMs : null
  );
}
const kaynakOzeti = ({ satirlar = [], celiskiler = [] } = {}) => ({
  alan: satirlar.filter((r) => r.secili !== false).length, kontrol: satirlar.filter((r) => r.kontrol).length, celiski: celiskiler.length
});
function okumaKayitlari(fatura, sinir = 50) {
  return vt().prepare(`SELECT id, yol, motor, durum, hata_kodu, sayfa_sayisi, alan_sayisi, kontrol_sayisi, celiski_sayisi, sure_ms, kullanici_id, olusturma
    FROM fatura_okuma_kayitlari WHERE fatura_id = ? AND sube_id = ? ORDER BY id DESC LIMIT ?`).all(fatura.id, fatura.sube_id, sinir);
}

// Dış hizmete gönderim hatası: sağlayıcı iletisi belge içeriği taşıyabildiğinden yalnız sabit kod çıkarılır.
function okumaHataKodu(err) {
  if (err?.kod === 'onay_yok') return 'onay_yok';
  if (err?.kod === 'maskelenemedi') return 'maskelenemedi';
  if (err?.status === 401 || err?.status === 403) return 'anahtar';
  if (err?.status === 429 || /credit|quota/i.test(String(err?.message))) return 'kota';
  if (/reddetti/.test(String(err?.message))) return 'saglayici_reddi';
  if (/çok uzun/.test(String(err?.message))) return 'cok_uzun';
  if (/yanıtı okunamadı/.test(String(err?.message))) return 'yanit_bozuk';
  return err?.status ? 'saglayici_hatasi' : 'bilinmeyen';
}

// Belge bazında dış aktarım onayı: her yapay zekâ okuması için ayrı, bir kez kullanılır.
function disAktarimOnayiEkle({ faturaId, subeId, kullaniciId, sayfaSayisi = null }) {
  return Number(vt().prepare('INSERT INTO fatura_dis_aktarim_onaylari (fatura_id, sube_id, kullanici_id, sayfa_sayisi) VALUES (?, ?, ?, ?)')
    .run(faturaId, subeId, kullaniciId ?? null, sayfaSayisi).lastInsertRowid);
}
// Kullanılmamış onayı tüketir; yoksa false (dış istemci çağrılmaz).
function disAktarimOnayiKullan(faturaId, onayId) {
  if (!Number.isSafeInteger(onayId)) return false;
  return vt().prepare('UPDATE fatura_dis_aktarim_onaylari SET kullanildi = 1 WHERE id = ? AND fatura_id = ? AND kullanildi = 0').run(onayId, faturaId).changes === 1;
}

const faturaOkuExports = {
  qrCoz, sayiCoz, normalize, qrUygula, kontrolEt, satirTutariUyusuyor, tutarsizAlanlar, kdvDilimleriCoz, vadeTamamla, duzeltmeHatasi, yapayZekaIleOku, kalemGuveni, SEMA,
  yapisalKaynaklar, kaynaklariYaz, elleDuzeltmeKaynaklari, guncelKaynaklar, kaynakGecmisi, okumaKaydiYaz, kaynakOzeti,
  okumaKayitlari, okumaHataKodu, disAktarimOnayiEkle, disAktarimOnayiKullan
};
Object.defineProperties(faturaOkuExports, {
  AnthropicHata: { enumerable: true, get: () => require('@anthropic-ai/sdk').APIError },
  OpenAIHata: { enumerable: true, get: () => require('openai').APIError }
});
module.exports = faturaOkuExports;
