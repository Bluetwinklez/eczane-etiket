// Recete kontrol kural motoru (karar destegi; resmi SGK karari degildir).
// Her ilac icin eczacinin duzenleyebildigi kurallara gore rapor, tani, gunluk doz ve yas/cinsiyet bakilir.
// Sonuc: 'hata_yok' | 'incele' | 'hatali'; recetenin sonucu ilaclarinin en kotusudur.
const { sadelestir } = require('./ilacBilgi');
const { etkenSesi } = require('./etkenMadde');

const SONUCLAR = ['hata_yok', 'incele', 'hatali'];
const SONUC_ADLARI = { hata_yok: 'Hata bulunamadı', incele: 'İncele', hatali: 'Hatalı' };
const AGIRLIK = { hata_yok: 0, incele: 1, hatali: 2 };

// Genel kontroller: her biri kapatilabilir; kapatilinca ne olacagi ekranda gosterilir
const EK_KONTROLLER = {
  rapor: {
    ad: 'Rapor',
    aciklama: 'Rapor gerektiren ilaçta rapor var mı, süresi geçmiş mi, raporu yazan branş uygun mu.',
    kapatilinca: 'Rapor eksikliği ya da süresi geçmiş rapor uyarılmaz; reçete SGK’dan geri dönebilir.'
  },
  tani: {
    ad: 'Tanı (ICD-10)',
    aciklama: 'Reçete ya da rapordaki tanı, kuralda yazan ICD-10 gruplarından biriyle başlıyor mu.',
    kapatilinca: 'Tanı uyumsuzluğu aranmaz; endikasyon dışı yazılan ilaçlar gözden kaçabilir.'
  },
  doz: {
    ad: 'Günlük doz',
    aciklama: 'Girilen ya da kullanım şeklinden hesaplanan günlük doz, kuraldaki en yüksek dozu aşıyor mu.',
    kapatilinca: 'Yüksek doz uyarısı verilmez.'
  },
  yas_cinsiyet: {
    ad: 'Yaş ve cinsiyet',
    aciklama: 'Hastanın yaşı ve cinsiyeti kuraldaki sınırlara uyuyor mu.',
    kapatilinca: 'Yaş ve cinsiyet sınırları kontrol edilmez.'
  },
  recete_suresi: {
    ad: 'Reçete tarihi',
    aciklama: 'Reçete yazıldıktan sonra ayarlardaki iş günü sayısından fazla geçmiş mi (hafta sonları sayılmaz, resmi tatiller bilinmez).',
    kapatilinca: 'Eski tarihli reçete uyarılmaz.'
  },
  kagit: {
    ad: 'Kâğıt reçete',
    aciklama: 'Kâğıt reçete bölümünü doldurduysanız kaşe, imza, protokol numarası, hekim bilgileri, tarihler ve yaş için işaretlediklerinizi uyarıya çevirir. Bakmadıklarınızı "bakılmadı" diye yazar. Program kâğıttaki el yazısını okumaz.',
    kapatilinca: 'Kâğıt reçete bölümüne işaretledikleriniz kaydedilir, ama sonuçta gösterilmez.'
  },
  dikkat: {
    ad: 'Dikkat soruları',
    aciklama: '"Dikkat kuralları" bölümündeki bir kuralın koşulları (tanı, ilaç ya da profilaksi süresi) uyuyorsa hekime ya da hastaya sorulacak soruyu gösterir. Karar vermez; hazır gelen kurallar doğrulanmamıştır.',
    kapatilinca: 'Dikkat soruları gösterilmez; kurallarınız kayıtlı kalır.'
  },
  medula_otomatik: {
    ad: 'Medula reçetelerini otomatik kontrol et',
    aciklama: `Canlı Medula bağlantısıyla alınan her yeni reçete bu listeye eklenir ve hemen kontrol edilir (ilaçlar, adet, tarih ve raporlu bilgisi; tanı ve hasta bilgisi Medula'dan gelmez). Yalnızca Medula modu "canlı" iken çalışır; varsayılan kapalıdır.`,
    kapatilinca: `Medula reçeteleri yalnızca elle (numara yapıştırıp "Medula'dan doldur") kontrol edilir.`
  },
  taninmayan: {
    ad: 'Tanınmayan ilaç',
    aciklama: 'Etken maddesi bilinmeyen ilaçlar "İncele" olarak işaretlenir.',
    kapatilinca: 'Etken maddesi bilinmeyen ilaçlar kural bulunmadığı için "Hata bulunamadı" görünür.'
  },
  sut_listeleri: {
    ad: 'Resmi SUT listeleri',
    aciklama: 'SUT / ICD-10 sayfasından yüklenen SGK listelerine bakar: EK-4/F\'te ilaca ait özel kural varsa "İncele" der ve kural metnini gösterir; EK-4/D\'de reçete ya da rapor tanısının ilacı katılım payından muaf tutan gruba girip girmediğini yazar.',
    kapatilinca: 'EK-4/F kuralları ve EK-4/D muafiyet bilgisi gösterilmez; yalnızca eczanenin kendi kuralları uygulanır.'
  }
};

const VARSAYILAN_AYAR = {
  rapor: true,
  tani: true,
  doz: true,
  yas_cinsiyet: true,
  recete_suresi: true,
  kagit: true,
  dikkat: true,
  taninmayan: true,
  medula_otomatik: false,
  sut_listeleri: true,
  recete_gecerlilik_is_gunu: 3
};

// Arama icin sade metin (Turkce harfler katlanir)
const katla = (m) => sadelestir(String(m || '')).replace(/\s+/g, ' ').trim();
const liste = (m) =>
  String(m || '')
    .split(/[,;\n]/)
    .map((x) => x.trim())
    .filter(Boolean);

// Kural ilacla eslesir mi: anahtar kelimelerden biri etken maddede ya da ilac adinda geciyorsa
function kuralEslesir(kural, ilac) {
  const metin = ` ${katla(`${ilac.etken_madde || ''} ${ilac.ad || ''}`)} `;
  const etken = etkenSesi(ilac.etken_madde);
  return liste(kural.anahtar).some((a) => {
    const k = katla(a);
    if (k.length < 3) return false;
    const ses = etkenSesi(a);
    return metin.includes(k) || (ses.length >= 4 && etken.includes(ses));
  });
}

// Harf ve rakam disindaki her sey sozcuk siniridir; basa ve sona bosluk konur ki yalniz tam sozcukler eslessin
const sozcukler = (m) => ` ${String(m).replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
// Agiz ici, deri, eklem ustu, burun ici, bogaz, vajinal ve goz-kulak ilaclarinin ATC gruplari: yerel kullanim
const YEREL_ATC = /^(?:A01A|D|G02CC|M02|R01A|R02A|S)/;

// Dikkat kurali ilacla eslesir mi: ATC baslangici ya da etken madde / ad icindeki tam sozcuk yeter. Bilesik ilaclarin
// ATC'si baska grupta olabildigi icin ATC tutmasa da etken maddeye bakilir. Taniya bagli ve ATC'li kuralda yerel
// kullanilan ilac (jel, goz damlasi) yalniz ATC ile eslesir. Uzun etken adi birlesik adin sonunda da taninir.
function dikkatEslesir(kural, ilac) {
  const atc = liste(kural.atc).map((x) => x.toUpperCase());
  const kod = String(ilac.atc_kodu || '').trim().toUpperCase();
  if (kod && atc.some((p) => kod.startsWith(p))) return true;
  if (atc.length && kural.icd && YEREL_ATC.test(kod)) return false;
  const metin = sozcukler(katla(`${ilac.etken_madde || ''} ${ilac.ad || ''}`));
  const madde = sozcukler(katla(ilac.etken_madde || ''));
  const etken = sozcukler(etkenSesi(ilac.etken_madde));
  return liste(kural.anahtar).some((a) => {
    const k = sozcukler(katla(a));
    if (k.length < 5) return false;
    const ses = etkenSesi(a);
    return metin.includes(k) || (k.length >= 10 && madde.includes(k.slice(1))) || (ses.length >= 4 && etken.includes(sozcukler(ses)));
  });
}

// "PAROL 500 MG" + "3x1" → 1500 (mg); hesaplanamazsa null
function gunlukDozTahmin(ad, kullanim) {
  const guc = String(ad || '').replace(',', '.').match(/(\d+(?:\.\d+)?)\s*mg\b/i);
  const k = String(kullanim || '').replace(',', '.').match(/(\d+)\s*[x×*]\s*(\d+(?:\.\d+)?)/i);
  if (!guc || !k) return null;
  const sonuc = Number(guc[1]) * Number(k[1]) * Number(k[2]);
  return Number.isFinite(sonuc) && sonuc > 0 ? Math.round(sonuc * 100) / 100 : null;
}

// Iki tarih arasindaki is gunu (hafta sonu haric); a ve b 'YYYY-MM-DD'
function isGunuFarki(a, b) {
  const bas = Date.parse(a + 'T00:00:00Z');
  const son = Date.parse(b + 'T00:00:00Z');
  if (!Number.isFinite(bas) || !Number.isFinite(son) || son <= bas) return 0;
  let n = 0;
  for (let t = bas + 86400000; t <= son && n < 400; t += 86400000) {
    const g = new Date(t).getUTCDay();
    if (g !== 0 && g !== 6) n++;
  }
  return n;
}

const enKotu = (sonuclar) => sonuclar.reduce((a, b) => (AGIRLIK[b] > AGIRLIK[a] ? b : a), 'hata_yok');

function nedenEkle(dizi, seviye, metin, kural) {
  dizi.push({ seviye, metin, kural_id: kural ? kural.id : null, kural_ad: kural ? kural.ad : null });
}

// ---- Kagit recete kontrol listesi ----
// Eczaci kagida kendisi bakar ve isaretler; program el yazisini okumaz. null = bakilmadi.
// Bulgular en fazla "incele" olur; duzeltmeyi hekim ya da hastane yapar.
const DUZELTME = 'Düzeltmeyi hekim ya da hastane yapar.';
const KAGIT_VAR = [
  ['kase', 'kaşe', `Reçetede hekim kaşesi yok. ${DUZELTME}`],
  ['imza', 'imza', `Reçetede hekim imzası yok. ${DUZELTME}`],
  ['erecete_notu', '“e-reçete çalışmıyor” notu', 'Reçetede “e-reçete çalışmıyor” notu yok. Reçetenin neden kâğıda yazıldığını hekime ya da hastaneye sorun.'],
  ['tarih_kutusu', 'tarih kutusu', `Reçetedeki tarih kutusu boş. ${DUZELTME}`],
  ['protokol', 'protokol numarası', `Reçetede protokol numarası yok. ${DUZELTME}`]
];
const KAGIT_AYNI = [
  ['brans', 'branş', 'Hekimin branşı'],
  ['diploma', 'diploma numarası', 'Hekimin diploma numarası'],
  ['tescil', 'tescil numarası', 'Hekimin tescil numarası'],
  ['kase_medula', 'kaşedeki bilgiler', 'Kaşedeki bilgiler']
];
const KAGIT_ALANLARI = { var_yok: KAGIT_VAR.map((x) => x[0]), ayni_farkli: KAGIT_AYNI.map((x) => x[0]) };
const gunYaz = (g) => String(g).split('-').reverse().join('.');

// Tam dogum tarihine gore verilen gundeki yas; tarihler 'YYYY-MM-DD'. Yil farki tek basina bir yil sasabilir.
function tarihtekiYas(dogum, gun) {
  const yas = Number(gun.slice(0, 4)) - Number(dogum.slice(0, 4));
  return gun.slice(5) < dogum.slice(5) ? yas - 1 : yas;
}

// kagit: { kullanildi, kase, imza, ..., etiket_tarihi, randevu_tarihi, protokol_hasta_no, yas_uyumsuz }
function kagitKontrol({ kagit, tarih, hasta_yas }) {
  const nedenler = [];
  if (!kagit || !kagit.kullanildi) return nedenler;
  const incele = (metin) => nedenEkle(nedenler, 'incele', metin, null);
  const bakilmadi = [];
  for (const [alan, ad, metin] of KAGIT_VAR) {
    if (kagit[alan] === 'yok') incele(metin);
    else if (kagit[alan] !== 'var') bakilmadi.push(ad);
  }
  if (kagit.protokol_hasta_no === true) incele(`Protokol numarası, hastanenin hasta numarasıyla aynı. Protokol numarasının doğru yazılıp yazılmadığını hastaneye sorun. ${DUZELTME}`);
  else if (kagit.protokol_hasta_no !== false) bakilmadi.push('protokol numarasının hasta numarasıyla aynı olup olmadığı');
  for (const [alan, ad, uzun] of KAGIT_AYNI) {
    if (kagit[alan] === 'farkli') incele(`${uzun} Medula’daki bilgiden farklı. Hangisinin doğru olduğunu hekime ya da hastaneye sorun.`);
    else if (kagit[alan] !== 'ayni') bakilmadi.push(`${ad} (Medula ile karşılaştırma)`);
  }
  for (const [alan, ad] of [['etiket_tarihi', 'Hastane etiketindeki tarih'], ['randevu_tarihi', 'Randevu tarihi']]) {
    const g = kagit[alan];
    if (g && tarih && g !== tarih) incele(`${ad} (${gunYaz(g)}), reçete tarihinden (${gunYaz(tarih)}) ${g < tarih ? 'önce' : 'sonra'}. Hangi tarihin doğru olduğunu hastaneye sorun.`);
    else if (g && !tarih) bakilmadi.push(`${ad.toLocaleLowerCase('tr-TR')} (reçete tarihi girilmedi)`);
  }
  if (!kagit.etiket_tarihi) bakilmadi.push('hastane etiketindeki tarih');
  if (kagit.yas_uyumsuz === true) incele(`Reçetede yazan yaş${hasta_yas == null ? '' : ` (${hasta_yas})`}, doğum tarihinden hesaplanan yaşla uyuşmuyor. ${DUZELTME}`);
  else if (kagit.yas_uyumsuz !== false) bakilmadi.push('yaşın doğum tarihine uyup uymadığı');
  if (kagit.profilaksi_notu == null) bakilmadi.push('profilaksi notu');
  if (kagit.profilaksi_notu && kagit.kullanim_gun == null) bakilmadi.push('ilacın kaç gün kullanılacağı (profilaksi notu var)');
  // Bos birakilan liste "sorun yok" gibi gorunmesin
  if (bakilmadi.length) nedenEkle(nedenler, 'bilgi', `Kâğıt reçetede bakılmadı: ${bakilmadi.join(', ')}.`, null);
  return nedenler;
}

// ---- Dikkat kurallari: hekime ya da hastaya sorulacak sorular ----
// Kuralin dolu olan butun kosullari uymalidir: tani (ICD-10 baslangici), ilac (anahtar kelime ya da ATC baslangici),
// profilaksi notu. Seviye yalniz "bilgi" ya da "incele" olur. Doz siniri yoktur; gun siniri bos ise "bir gunden uzun" sorulur.
const VARSAYILAN_GUN = 1;
function dikkatKontrol({ kurallar, tanilar, kagit, kalemler }) {
  const sonuc = { recete: [], kalemler: kalemler.map(() => []) };
  for (const k of kurallar || []) {
    if (!k.aktif) continue;
    const icd = liste(k.icd).map((x) => x.toUpperCase());
    if (icd.length && !tanilar.some((t) => icd.some((p) => t.startsWith(p)))) continue;
    let sure = '';
    if (k.profilaksi) {
      const gun = kagit && kagit.kullanildi && kagit.profilaksi_notu ? kagit.kullanim_gun : null;
      if (gun == null || gun <= (k.gun_esigi ?? VARSAYILAN_GUN)) continue;
      sure = ` Yazılan süre: ${gun} gün.`;
    }
    const neden = [k.seviye === 'incele' ? 'incele' : 'bilgi', `${k.soru}${sure} (Dikkat kuralı${k.dogrulandi ? '' : ', doğrulanmadı'})`, { id: null, ad: k.ad }];
    if (!k.anahtar && !liste(k.atc).length) nedenEkle(sonuc.recete, ...neden);
    else {
      kalemler.forEach((kalem, i) => {
        if (dikkatEslesir(k, kalem)) nedenEkle(sonuc.kalemler[i], ...neden);
      });
    }
  }
  return sonuc;
}

// Atlanan dikkat kurallari sessiz kalmasin. Yalniz kagit bolumu kullanildiysa yazilir: eski ve Medula'dan
// doldurulan recetelerin sonucu degismez. Seviye her zaman "bilgi"dir.
function atlananDikkat({ kurallar, tanilar, kagit, kagitAcik }) {
  if (!kagit || !kagit.kullanildi) return null;
  const aktif = (kurallar || []).filter((k) => k.aktif);
  const metinler = [];
  if (!tanilar.length && aktif.some((k) => liste(k.icd).length && (!k.profilaksi || kagit.profilaksi_notu))) metinler.push('Tanıya bağlı dikkat soruları bakılmadı (tanı girilmedi).');
  if (!kagitAcik && kagit.profilaksi_notu && aktif.some((k) => k.profilaksi)) metinler.push('Profilaksi dikkat soruları bakılmadı (“Kâğıt reçete” kontrolü kapalı).');
  return metinler.join(' ') || null;
}

// recete: { tarih, tanilar[], hasta_yas, hasta_cinsiyet ('K'|'E'|null), rapor: { var, bitis, brans, tanilar[] }, kagit }
// kalemler: [{ ad, etken_madde, gunluk_doz, kullanim, atc_kodu }]
function kontrolEt({ recete, kalemler, kurallar, dikkatKurallari, ayar, bugun }) {
  const a = { ...VARSAYILAN_AYAR, ...(ayar || {}) };
  const rapor = recete.rapor || {};
  const tumTanilar = [...new Set([...(recete.tanilar || []), ...(rapor.tanilar || [])].map((t) => String(t).toUpperCase()))];
  const aktif = (kurallar || []).filter((k) => k.aktif);

  const receteNedenleri = [];
  if (a.recete_suresi && recete.tarih && bugun) {
    const gecen = isGunuFarki(recete.tarih, bugun);
    if (recete.tarih > bugun) nedenEkle(receteNedenleri, 'incele', 'Reçete tarihi bugünden sonra görünüyor', null);
    else if (gecen > a.recete_gecerlilik_is_gunu) nedenEkle(receteNedenleri, 'incele', `Reçete ${gecen} iş günü önce yazılmış (ayar: en fazla ${a.recete_gecerlilik_is_gunu}); resmi tatilleri ve SUT’taki istisnaları kontrol edin`, null);
  }
  if (a.kagit) receteNedenleri.push(...kagitKontrol({ kagit: recete.kagit, tarih: recete.tarih, hasta_yas: recete.hasta_yas }));
  // Yalnız elle doldurulan kâğıt reçetede: Medula'dan gelen kayıtlarda tanı zaten yoktur, eski kayıtlar da değişmez
  if (a.kagit && a.tani && recete.kagit && recete.kagit.kullanildi && !tumTanilar.length) {
    nedenEkle(receteNedenleri, 'incele', 'Tanı girilmedi. Kâğıtta tanı yazıyorsa "Tanı ara" ile kodunu bulup seçin; yazmıyorsa hekime sorun.', null);
  }

  const dikkat = dikkatKontrol({ kurallar: a.dikkat ? dikkatKurallari : [], tanilar: tumTanilar, kagit: a.kagit ? recete.kagit : null, kalemler });
  receteNedenleri.push(...dikkat.recete);
  const atlanan = a.dikkat ? atlananDikkat({ kurallar: dikkatKurallari, tanilar: tumTanilar, kagit: recete.kagit, kagitAcik: a.kagit }) : null;
  if (atlanan) nedenEkle(receteNedenleri, 'bilgi', atlanan, null);

  const sonucKalemler = kalemler.map((kalem, sira) => {
    const nedenler = [];
    const eslesen = aktif.filter((k) => kuralEslesir(k, kalem));
    const tahmin = kalem.gunluk_doz == null ? gunlukDozTahmin(kalem.ad, kalem.kullanim) : null;
    const doz = kalem.gunluk_doz != null ? Number(kalem.gunluk_doz) : tahmin;

    if (!kalem.etken_madde && !eslesen.length && a.taninmayan) nedenEkle(nedenler, 'incele', 'Etken maddesi bilinmiyor; kurallar uygulanamadı', null);

    for (const k of eslesen) {
      if (a.rapor && k.rapor_gerekli) {
        if (!rapor.var) nedenEkle(nedenler, 'hatali', 'Bu ilaç için rapor gerekiyor; reçetede rapor yok', k);
        else {
          if (rapor.bitis && recete.tarih && rapor.bitis < recete.tarih) nedenEkle(nedenler, 'hatali', `Raporun süresi ${rapor.bitis} tarihinde bitmiş`, k);
          else if (!rapor.bitis) nedenEkle(nedenler, 'incele', 'Rapor bitiş tarihi girilmedi', k);
          const branslar = liste(k.branslar);
          if (branslar.length) {
            if (!rapor.brans) nedenEkle(nedenler, 'incele', 'Raporu yazan branş girilmedi', k);
            else if (!branslar.some((b) => katla(rapor.brans).includes(katla(b)) || katla(b).includes(katla(rapor.brans)))) {
              nedenEkle(nedenler, 'hatali', `Raporu yazan branş (${rapor.brans}) kuraldakilerden biri değil: ${branslar.join(', ')}`, k);
            }
          }
        }
      }
      const icd = liste(k.icd).map((x) => x.toUpperCase());
      if (a.tani && icd.length) {
        if (!tumTanilar.length) nedenEkle(nedenler, 'incele', 'Tanı (ICD-10) girilmedi', k);
        else if (!tumTanilar.some((t) => icd.some((p) => t.startsWith(p)))) nedenEkle(nedenler, 'hatali', `Tanı uyumsuz; beklenen: ${icd.join(', ')}`, k);
      }
      if (a.doz && k.max_gunluk_doz != null) {
        const birim = k.doz_birimi || 'mg';
        if (doz == null) nedenEkle(nedenler, 'incele', `Günlük doz girilmedi (en fazla ${k.max_gunluk_doz} ${birim})`, k);
        else if (doz > k.max_gunluk_doz) nedenEkle(nedenler, 'hatali', `Günlük doz ${doz} ${birim}${tahmin != null ? ' (kullanımdan hesaplandı)' : ''}; en fazla ${k.max_gunluk_doz} ${birim}`, k);
      }
      if (a.yas_cinsiyet) {
        if (k.min_yas != null || k.max_yas != null) {
          if (recete.hasta_yas == null) nedenEkle(nedenler, 'incele', 'Hastanın yaşı girilmedi', k);
          else if (k.min_yas != null && recete.hasta_yas < k.min_yas) nedenEkle(nedenler, 'hatali', `Hasta ${recete.hasta_yas} yaşında; en az ${k.min_yas} yaş`, k);
          else if (k.max_yas != null && recete.hasta_yas > k.max_yas) nedenEkle(nedenler, 'hatali', `Hasta ${recete.hasta_yas} yaşında; en fazla ${k.max_yas} yaş`, k);
        }
        if (k.cinsiyet) {
          if (!recete.hasta_cinsiyet) nedenEkle(nedenler, 'incele', 'Hastanın cinsiyeti girilmedi', k);
          else if (recete.hasta_cinsiyet !== k.cinsiyet) nedenEkle(nedenler, 'hatali', `Bu kural yalnızca ${k.cinsiyet === 'K' ? 'kadın' : 'erkek'} hastalar için`, k);
        }
      }
    }
    nedenler.push(...dikkat.kalemler[sira]);
    const sonuc = enKotu(nedenler.map((n) => n.seviye));
    if (sonuc === 'hata_yok') {
      nedenler.push({
        seviye: 'hata_yok',
        metin: eslesen.length ? `Uygulanan kurallar: ${eslesen.map((k) => k.ad).join(', ')}` : 'Bu ilaç için kayıtlı kural yok; yalnızca genel kontroller yapıldı',
        kural_id: null,
        kural_ad: null
      });
    }
    return { sonuc, nedenler, kurallar: eslesen.map((k) => k.id), hesaplanan_doz: tahmin };
  });

  const sonuc = enKotu([...sonucKalemler.map((k) => k.sonuc), ...receteNedenleri.map((n) => n.seviye)]);
  return { sonuc, recete_nedenleri: receteNedenleri, kalemler: sonucKalemler };
}

// Baslangic kurallari: genel bilgiden yazildi, DOGRULANMAMISTIR. Eczaci resmi SUT metniyle karsilastirip duzeltmelidir.
// kod sabittir: guncellemede yalnizca eksik olanlar eklenir, eczacinin duzeltmeleri korunur.
const BASLANGIC_KURALLARI = [
  { kod: 'parasetamol-doz', ad: 'Parasetamol günlük doz', anahtar: 'parasetamol, paracetamol', max_gunluk_doz: 4000, doz_birimi: 'mg', aciklama: 'Yetişkinde genel kabul gören en yüksek günlük doz. Çocuk, karaciğer hastası ve alkol kullananlarda daha düşüktür.' },
  { kod: 'ibuprofen-doz', ad: 'İbuprofen günlük doz', anahtar: 'ibuprofen', max_gunluk_doz: 2400, doz_birimi: 'mg', aciklama: 'Yetişkin için sık kullanılan üst sınır; kısa ürün bilgisine (KÜB) göre düzeltin.' },
  { kod: 'metformin-doz', ad: 'Metformin günlük doz', anahtar: 'metformin', max_gunluk_doz: 3000, doz_birimi: 'mg', aciklama: 'KÜB’deki en yüksek günlük dozla karşılaştırın.' },
  { kod: 'klopidogrel-rapor', ad: 'Klopidogrel raporu', anahtar: 'klopidogrel, clopidogrel', rapor_gerekli: 1, branslar: 'kardiyoloji, iç hastalıkları, nöroloji, kalp ve damar cerrahisi', aciklama: 'SUT’ta klopidogrel için uzman hekim raporu koşulu bulunur; geçerli maddeyi ve branşları SUT metninden kontrol edin.' },
  { kod: 'montelukast-rapor', ad: 'Montelukast raporu', anahtar: 'montelukast', rapor_gerekli: 1, icd: 'J45, J30', branslar: 'göğüs hastalıkları, alerji, çocuk sağlığı, iç hastalıkları, kulak burun boğaz', aciklama: 'Astım ve alerjik rinitte uzman raporu koşulu; tanı ve branşları SUT metninden kontrol edin.' },
  { kod: 'dpp4-rapor', ad: 'DPP-4 inhibitörleri raporu', anahtar: 'sitagliptin, vildagliptin, saksagliptin, saxagliptin, linagliptin, alogliptin', rapor_gerekli: 1, icd: 'E11', branslar: 'endokrinoloji, iç hastalıkları', aciklama: 'Tip 2 diyabette, diğer ilaçlarla yeterli kontrol sağlanamadığında uzman raporuyla; ayrıntıyı SUT metninden kontrol edin.' },
  { kod: 'alendronat-rapor', ad: 'Bifosfonat (osteoporoz) raporu', anahtar: 'alendronat, alendronik, risedronat, risedronik, ibandronat, ibandronik', rapor_gerekli: 1, icd: 'M80, M81', branslar: 'fiziksel tıp ve rehabilitasyon, endokrinoloji, romatoloji, iç hastalıkları, kadın hastalıkları ve doğum, ortopedi', aciklama: 'Kemik mineral yoğunluğu ölçümüne dayalı rapor koşulu; T skoru ve branşları SUT metninden kontrol edin.' },
  { kod: 'izotretinoin-rapor', ad: 'İzotretinoin raporu', anahtar: 'izotretinoin, isotretinoin', rapor_gerekli: 1, icd: 'L70', branslar: 'dermatoloji, deri ve zührevi hastalıkları', aciklama: 'Dermatoloji uzmanı raporu; kadın hastada gebelik önleme koşulları için KÜB’e bakın.' }
];

module.exports = { SONUC_ADLARI, kontrolEt, kagitKontrol, dikkatKontrol, tarihtekiYas, KAGIT_ALANLARI, gunlukDozTahmin, isGunuFarki, kuralEslesir, dikkatEslesir, enKotu, SONUCLAR, EK_KONTROLLER, VARSAYILAN_AYAR, BASLANGIC_KURALLARI, katla, liste };
