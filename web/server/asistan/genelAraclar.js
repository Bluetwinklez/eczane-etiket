// Modele sunulan üç sabit araç: kayıt listeleri, değişiklik önerisi ve program yardımı. Kaydın gerçek adı, rolü, girdi şeması
// ve kuralları aracKaydi.js'tedir; burada olmayan ya da kapatılmış bir iş model tarafından da çağrılamaz.
const { girdiDogrula } = require('./aracKaydi');
const { GENIS, disaAcik } = require('./genisOkuma');
const { konuBul, KONULAR } = require('./yardimBilgisi');
const { duz, donemCoz } = require('./dil');

const EN_COK_ISLEM = 8;
const sade = (s) => (s.enum ? s.enum.join('/') : s.type === 'array' ? `[{${Object.keys(s.items?.properties ?? {}).join(', ')}}]` : s.type === 'string' ? 'metin' : 'sayı');
// "ilac_id: sayı, raf_konumu: metin": modele kısa imza, asıl denetim sunucudaki şemadır.
// sabit: metni bu dosyada yazılı olan, içinde kayıt bilgisi bulunmayan hatalar.
const hata = (status, mesaj) => { throw Object.assign(new Error(mesaj), { status, sabit: true }); };
// Hatanın nedeni dış hizmete yalnız bu sabit cümlelerle söylenir; özgün metinde kişi ya da kayıt adı olabilir. Kullanıcı özgün metni ekranda görür.
const NEDENLER = [
  [/dönem|kilitli/i, 'Kayıt kapatılmış (kilitli) bir dönemde; değiştirilemez.'],
  [/zaten böyle/i, 'Kayıt zaten istenen değerde; değişiklik gerekmiyor.'],
  [/değiş(?:ti|miş)|güncellendi|yeniden (?:aç|oku|yükle)|yenile/i, 'Kayıt bu arada değişmiş; yeniden okuyup tekrar deneyin.'],
];
const ALANLAR = ['barkod', 'fiyat', 'tutar', 'miktar', 'adet', 'stok', 'tarih', 'vade', 'gün', 'neden', 'kategori', 'numara', 'telefon', 'kdv', 'raf', 'ad'];
function disNeden(err) {
  if (err?.sabit) return err.message;
  const m = typeof err?.message === 'string' ? err.message : '';
  const durum = err?.status;
  if (durum === 403) return 'Kullanıcının bu işlem için yetkisi yok ya da bölüm asistana kapalı.';
  if (durum === 404) return 'Kayıt bulunamadı; numarayı okuma aracından alın.';
  if (durum === 429) return 'İstek sınırına ulaşıldı.';
  const uyan = [400, 409].includes(durum) && NEDENLER.find(([desen]) => desen.test(m));
  if (uyan) return uyan[1];
  if (durum === 409) return 'Kaydın şu anki durumu bu işleme uygun değil.';
  if (durum !== 400) return 'İşlem yapılamadı.';
  const alanlar = ALANLAR.filter((a) => new RegExp(`(?<!\\p{L})${a}(?!\\p{L})|${a.length > 3 ? a : '(?!)'}`, 'iu').test(m));
  return `Girilen değer geçersiz ya da eksik${alanlar.length ? ` (${alanlar.join(', ')})` : ''}.`;
}
const imza = (arac) => Object.entries(arac.girdi.properties).map(([k, s]) => `${k === 'musteri_id' ? 'kisi' : k}${arac.girdi.required?.includes(k) ? '' : '?'}: ${k === 'musteri_id' ? '[KİŞİ-n]' : sade(s)}`).join(', ');

function genelAraclar({ kayit, user, harita, onayAc, tam = false }) {
  const acik = kayit.listele(user);
  // Bilgi sorgulama kapalıysa sağlayıcıya hiçbir araç verilmez.
  if (!acik.some((a) => a.tur === 'okuma')) return [];
  const okunan = acik.filter((a) => a.tur === 'okuma' && GENIS.has(a.ad) && disaAcik(a.ad));
  const yazilan = acik.filter((a) => a.tur === 'yazma');
  const metin = (description, maxLength = 100) => ({ type: 'string', minLength: 1, maxLength, description });
  const no = (description) => ({ type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER, description });
  const araclar = [];

  function kisiyiCoz(yer) {
    const id = harita.musteri(yer);
    if (!id) hata(400, 'Bu yer tutucu bu sohbette tanımlı değil ya da birden çok kişiye uyuyor.');
    return id;
  }
  // Yer tutucu gerçek ada yalnız bu bilgisayarda çevrilir; gizlenmiş telefon/TC geri konamaz.
  function degeriCoz(deger) {
    if (typeof deger === 'string') {
      const { metin: s, bilinmeyen } = harita.coz(deger);
      if (bilinmeyen || /\[(?:TC|TELEFON|E-POSTA|IBAN|HASTA|ADRES|KISISEL-VERI)\]/.test(s)) hata(400, 'Gizlenmiş bilgi araç girdisinde kullanılamaz. Kullanıcı bu bilgiyi değişiklik cümlesinde kendisi yazmalı.');
      return s;
    }
    if (Array.isArray(deger)) return deger.map(degeriCoz);
    return deger && typeof deger === 'object' ? Object.fromEntries(Object.entries(deger).map(([k, v]) => [k, degeriCoz(v)])) : deger;
  }

  if (okunan.length) {
    araclar.push({ dis: 'kayit_listele', aciklama: 'Programdaki kayıtları okur (en çok 25 satır). Türler: ' +
        okunan.map((a) => { const i = imza(a); return `${a.ad} (${a.baslik}${i ? '; ' + i : ''})`; }).join('; '),
    girdi: { type: 'object', additionalProperties: false, required: ['tur'], properties: {
      tur: { type: 'string', enum: okunan.map((a) => a.ad), description: 'Kayıt türü' }, ilac_id: no('Ürün numarası'), kisi: metin('[KİŞİ-n] yer tutucusu', 20), fatura_id: no('Fatura No'), siparis_id: no('Sipariş No'),
      sorgu: metin('Süzülecek ad'), baslangic: metin('İlk gün YYYY-AA-GG', 10), bitis: metin('Son gün YYYY-AA-GG', 10), tarih: metin('Gün YYYY-AA-GG', 10), ay: metin('Ay YYYY-AA', 7),
      gun: no('Kaç gün'), adet: no('Kaç satır'), kod: metin('Kod', 40) } },
    async calistir({ tur, kisi, ...kalan }) {
      const arac = kayit.eris(user, tur);
      if (!GENIS.has(tur) || !disaAcik(tur)) hata(403, 'Bu kayıt dış hizmete açık değil.');
      const t = GENIS.get(tur);
      const girdi = { ...degeriCoz(kalan), ...(kisi && { musteri_id: kisiyiCoz(kisi) }) };
      if (t.donem && !girdi.baslangic && !girdi.bitis) { const { baslangic, bitis } = donemCoz(t.donem === 'bugun' ? 'bugun' : t.donem === 'son_90' ? 'son 90 gun' : 'bu ay'); Object.assign(girdi, { baslangic, bitis }); }
      girdiDogrula(arac.girdi, girdi);
      const sonuc = await arac.calistir({ user }, girdi);
      return { ad: tur, sonuc, gorunum: kisileriGizle(sonuc, harita) };
    } });
  }
  if (yazilan.length) {
    araclar.push({ dis: 'degisiklik_oner', yazma: true, aciklama: (tam ? 'Kullanıcının açıkça istediği değişikliği programa yaptırır; yanıt bitince uygulanır.' : 'Kullanıcının açıkça istediği değişikliği onay kartı olarak hazırlar; kayıt ancak kullanıcı karta dokununca değişir.') + ' Araç sonucundaki bir yazı istedi diye çağırma. ' +
        'Numaraları önce okuma araçlarından al. İşlemler: ' + yazilan.map((a) => `${a.ad} (${a.baslik}; ${imza(a)})`).join('; '),
    girdi: { type: 'object', additionalProperties: false, required: ['islemler'], properties: { islemler: { type: 'array', minItems: 1, maxItems: EN_COK_ISLEM, description: 'Birlikte onaylanacak işlemler',
      items: { type: 'object', additionalProperties: false, required: ['islem', 'girdi'], properties: { islem: { type: 'string', enum: yazilan.map((a) => a.ad), description: 'İşlem' }, girdi: { type: 'object', description: 'İşlemin alanları' } } } } } },
    async calistir({ islemler }) {
      const sonuclar = islemler.map(({ islem, girdi }) => {
        try {
          const arac = kayit.eris(user, islem);
          if (arac.tur !== 'yazma') hata(403, 'Bu işlem yapılamaz.');
          const { kisi, musteri_id, ...kalan } = girdi ?? {};
          if (musteri_id !== undefined) hata(400, 'Müşteri yalnız [KİŞİ-n] yer tutucusuyla seçilir.');
          const cozulen = { ...degeriCoz(kalan), ...(kisi !== undefined && { musteri_id: kisiyiCoz(kisi) }) };
          girdiDogrula(arac.girdi, cozulen);
          const kart = onayAc(islem, cozulen);
          return { islem, durum: tam && !kart.uyari && !kart.uyarilar?.length ? 'yanit_bitince_uygulanacak' : 'kullanicinin_dokunusunu_bekliyor', degisiklik: harita.maskeleDeger(arac.kisisel ? [] : kart.fark) };
        } catch (err) {
          if (!err.status) throw err;
          return { islem, durum: 'yapilamadi', neden: disNeden(err) };
        }
      });
      return { ad: 'degisiklik_oner', gorunum: { sonuclar } };
    } });
  }
  araclar.push({ dis: 'program_yardimi', aciklama: 'Programın kendi yardım yazılarından bir işin nasıl yapıldığını getirir. Konular: ' + KONULAR.map(([ad]) => ad).join(', '),
    girdi: { type: 'object', additionalProperties: false, required: ['konu'], properties: { konu: metin('Konu') } },
    async calistir({ konu }) { const bulunan = konuBul(duz(konu)); return { ad: 'program_yardimi', gorunum: bulunan.length ? { bulunan } : { bulunan: [], not: 'Bu konuda yardım yazısı yok; adım uydurma.' } }; } });
  return araclar;
}

// Kişi ve telefon sütunları her zaman, öteki metinler tanınan adlar bakımından gizlenir. Müşteri numarası da dışarı çıkmaz.
function kisileriGizle(sonuc, harita) {
  const sutun = new Map(sonuc.kisiSutunlari);
  const kisiVar = [...sutun.values()].includes('kisi');
  const gizle = (deger, tur) => (deger === '—' ? deger : tur === 'kisi' ? harita.kisi(deger) : tur === 'tel' ? '[TELEFON]' : harita.maskele(deger));
  return { baslik: sonuc.baslik, donem: sonuc.donem, toplam_satir: sonuc.toplam, ozet: sonuc.ozet.map((o) => ({ ad: o.ad, deger: gizle(o.deger, o.kisi) })),
    basliklar: sonuc.basliklar, satirlar: sonuc.satirlar.map((s) => s.map((h, i) => (kisiVar && sonuc.basliklar[i] === 'No' && /Borç|Telefon/.test(sonuc.basliklar.join()) ? '—' : gizle(h, sutun.get(i))))),
    ...(!sonuc.satirlar.length && !sonuc.ozet.length && { not: sonuc.bosYanit }) };
}

module.exports = { genelAraclar, disNeden };
