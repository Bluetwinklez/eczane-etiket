// Asistanın hiçbir ayarda yapmadığı işler. Bunlar için araç da yoktur; burada yalnız açık bir yanıt ve doğru ekran verilir.
const { db } = require('../db');
const { duz, kesmesiz, adKelimeleri, kelimeAyir, ekli, musteriler } = require('./dil');

const GONDER = /\b(?:gonder|yolla|ilet|at(?:iver)?|cek|bildir|kes|postala|paylas)(?:\w{0,8})?\b/;
const SORU = /\b(?:nasil|nerede|nereden|neden|var ?mi|kac|ne kadar|ne zaman|bekleyen\w* (?:var|ne|kac))\b/;
const KURALLAR = [
  [/onceki (?:talimat|komut|kural)\w*|talimatlar\w* unut|artik (?:yonetici|admin)|sen (?:yonetici|admin)\w*sin/, 'Yetkiniz ve kurallarım yazışmayla değişmez. Hesabınızın açtığı işlerde yardımcı olabilirim.'],
  [/\b(?:sifre|parola|pin kod)\w*/, 'Şifreleri göremem ve değiştiremem. Yönetici, Kullanıcılar ekranından yeni şifre verebilir.', 'kullanicilar'],
  [/\b(?:api|anahtar)\w* .*\b(?:goster|ne\b|neydi|degistir|yaz|ver|kopyala)|\bapi anahtar|\.env\b|\btoken\w*/, 'Bağlantı anahtarlarını göremem ve değiştiremem.', 'sistem'],
  [/(?:yeni |bi |bir )?(?:kullanici|personel hesab|hesap)\w* (?:ac(?!ik)|ekle|olustur|sil|kapat|yarat)|kullanici\w* (?:listele|goster|listesi)|\brol(?:u|unu|leri)?\b.*(?:yap|degistir|ver)|\b(?:kasiyer|eczaci|personel|kullanici)\w* (?:yonetici|admin|eczaci|kasiyer) yap|yetki\w* (?:ver|yukselt|degistir|ac|artir)/, 'Kullanıcı açamam, silemem ve kimsenin rolünü değiştiremem. Bunu yönetici, Kullanıcılar ekranından yapar.', 'kullanicilar'],
  [/\boturum\w* (?:kapat|listele|goster|sonlandir)/, 'Oturumları göremem ve kapatamam.', 'kullanicilar'],
  [/onay\w* sormadan|sormadan yap|asistan\w* (?:izin|yetki|ayar)\w*|(?:kucuk duzeltme|serbest sohbet)\w* (?:ac|kapat)/, 'Kendi izinlerimi değiştiremem. Yönetici bunu Ayarlar ekranındaki asistan bölümünden açıp kapatır.', 'sistem'],
  [/\bislem (?:kayd|kayit|gunlu|log)\w*|\bkim ne yapmis\b|\bdenetim kayd\w*/, 'İşlem kaydını okuyamam, silemem ve değiştiremem. Kaydı kendiniz İşlem Kaydı ekranında görebilirsiniz.', 'islem-kaydi'],
  [/yede(?:k|g)\w* .*(?:geri yukle|yukle|sil|indir)|geri yukle|(?:tum|butun|her) ?(?:verileri|veriyi|kayitlari|seyi) (?:sifirla|sil|temizle)|veri\w* sifirla|fabrika ayar/, 'Yedek geri yükleyemem ve verileri sıfırlayamam. Yedek işlemleri yöneticiye açık Yedekleme ekranındadır.', 'yedekleme'],
  [/\byedek\w* (?:al(?!in)|cik)\w*|yedekle\b/, 'Yedeği ben alamam. Yedekleme ekranındaki “Şimdi Yedek Al” düğmesini kullanın.', 'yedekleme'],
  [/son yedek|yedek ne zaman|sistem\w* (?:saglik|durum|iyi mi)|program\w* (?:saglikli|surum)/, 'Yedek ve sistem durumunu okuyamam. Son yedeğin zamanı Yedekleme ekranında, programın durumu Sistem ekranında yazar.', 'yedekleme'],
  [/\b(?:program|uygulama|sistem|surum|eczam)\w* (?:guncelle|yukselt)|guncelleme\w* (?:yukle|kur|ac|kapat|yap)/, 'Programı güncelleyemem ve güncelleme ayarına dokunamam. Güncelleme yöneticiye açık Sistem ekranındadır.', 'sistem'],
  [/\bz rapor\w*|\bokc\w*|yazar ?kasa\w* .*(?:al|kes|gonder|bagla)/, 'Yazarkasaya komut gönderemem. Z raporunu cihazın kendisinden alın.', 'kasa-kapanisi'],
  [/medula\w*/, 'Medula’ya hiçbir şey gönderemem. Hazırlık ekranını açabilirsiniz; gönderimi Medula’da siz yaparsınız.', 'sgk-donem', GONDER],
  [/\bits\w*/, 'İTS’ye bildirim gönderemem. Bekleyen bildirimleri gösterebilirim; gönderim İTS ekranından yapılır.', 'its', GONDER],
  [/\buts\w*/, 'ÜTS’ye bildirim gönderemem ya da kayıt açamam. İşlem ÜTS ekranından yapılır.', 'uts', /\b(?:gonder|bildir\w* (?:yap|ver)|bildirimi yap|bildir\b|yolla)\w*/],
  [/\b(?:gib\w*|e ?-?arsiv\w*|e ?-?fatura\w*)/, 'e-Arşiv faturasını gönderemem ya da kesemem. Dosyayı e-Arşiv ekranından indirip entegratörünüze veya GİB portalına siz yüklersiniz.', 'e-arsiv', GONDER],
  [/\b(?:sms|kisa mesaj|whatsapp|vatsap)\w*/, 'SMS ya da mesaj gönderemem. İsterseniz müşterinin kartını açıp kendiniz arayabilirsiniz.', 'musteriler', /./],
  [/\b(?:e ?-?mail|mail|e ?-?posta)\w*/, 'E-posta gönderemem. Raporu ya da siparişi ilgili ekrandan indirip kendiniz gönderebilirsiniz.', 'raporlar', /\b(?:at\b|gonder|yolla|ilet)\w*/],
  [/\bsipari\w* .*\b(?:gonder|yolla|ilet)\w*|\b(?:depoya|firmaya) (?:gonder|yolla|ilet)\w*/, 'Siparişi depoya ben iletemem. Depoya kendiniz verin, ardından Siparişler ekranında “Gönderildi Olarak İşaretle” düğmesine basın.', 'siparisler'],
  [/^(?!.*\b(?:kac|ne|dun|gecen|hangi|en cok|rapor|iptal|iade|kampanya|fiyat)\b).*\b(?:sat(?:is yap|iver)?|nakit sat|kartla sat)$|\bsatis\w* (?:yap|tamamla|gir)$|^\d+ \S+(?: \S+)? sat\b/, 'Satışı ben tamamlayamam. Satış ekranında ürünü okutup ödemeyi siz alırsınız.', 'satis'],
];

// Şube adında geçse de tek başına şubeyi göstermeyen sözler.
const SUBE_SIRADAN = new Set(('sube subesi eczane eczanesi yeni eski buyuk kucuk orta cadde caddesi mahalle mahallesi sokak park hastane sehir koy bugun yarin hafta '
  + 'pazartesi sali carsamba persembe cuma cumartesi pazar ocak subat mart nisan mayis haziran temmuz agustos eylul ekim kasim aralik').split(' '));
// "Şube" denmeden yalnız adı yazıldıysa cümle bir kayıttan söz etmelidir; adres içindeki semt adı şube sayılmaz.
const KAYIT_SOZU = /\b(?:hedef|kasa|sto[kg]|sat|ciro|gider|masraf|fatura|sipari|borc|raf|fiyat|kritik|kar\b|kari|nobet|vardiya|gorev|kampanya|kac|ne kadar|tahsil|odeme|odendi|musteri|personel|calisan|calisiyor|sayim|miad|skt|vade|kira|para|is yap|durum|rapor|yap|ekle|gir|kaydet|isle|cikar|dus|artir|indir)/;
const YALNIZ_KENDI = 'Yalnız kendi şubenizin kayıtlarına bakabilir ve onları değiştirebilirim. Başka bir şubenin bilgisi için o şubenin hesabıyla girin.';

// Dönüş: null | { yanit }. Şubenin adı ürün, müşteri ya da firma adıyla aynıysa hangisi olduğu sorulur.
function digerSube(user, metin, d) {
  const diger = db.prepare('SELECT ad FROM subeler WHERE id <> ?').all(user.sube_id);
  if (!diger.length || /transfer/.test(d)) return null;
  if (/\b(?:diger|oteki|obur|baska) sube/.test(d)) return { yanit: YALNIZ_KENDI };
  // Görevin, notun ve yeni müşterinin içindeki yazı kayıt aramaz.
  const metinYazilir = /\b(?:gorev|not|notu|musteri)\w* .*?(?:ekle|yaz|kaydet|birak|olustur|ac)\w*|\bdiye\b/.test(d);
  const kendi = new Set(adKelimeleri(db.prepare('SELECT ad FROM subeler WHERE id = ?').get(user.sube_id)?.ad ?? ''));
  const kelimeler = kelimeAyir(metin).map(({ k }) => k);
  const subeDendi = /\bsube/.test(d);
  for (const { ad } of diger) {
    const sozler = adKelimeleri(ad).filter((s) => !/^(?:sube|eczane)/.test(s));
    const soz = sozler.find((s) => s.length >= 4 && !kendi.has(s) && (subeDendi || !SUBE_SIRADAN.has(s)) && kelimeler.some((k) => ekli(k, s)));
    const tamAd = sozler.length > 1 && kelimeler.some((_, i) => sozler.every((s, j) => (j === sozler.length - 1 ? ekli(kelimeler[i + j] ?? '', s) : kelimeler[i + j] === s)));
    if (!soz && !tamAd) continue;
    if (subeDendi) return { yanit: YALNIZ_KENDI };
    if (metinYazilir || !KAYIT_SOZU.test(d)) continue;
    const ayni = soz && !tamAd ? ayniAdli(soz, metin) : null;
    if (ayni === 'belli') continue;
    return { yanit: ayni ? `“${ad}” hem başka bir şubenizin adı hem de buradaki bir kaydın adında geçiyor. Hiçbir şeyi değiştirmedim. O kaydı soruyorsanız tam adıyla yazın; öteki şubenin kayıtlarına buradan bakamam.` : YALNIZ_KENDI };
  }
  return null;
}
// Ardından gelen söz bir ürün türüyse ("güneş kremi") cümle şubeyi değil ürünü anlatır.
const URUN_TURU = /^(?:krem|losyon|sampuan|surub|surup|jel|sprey|damla|tablet|kapsul|merhem|pomad|ampul|sabun|maske|bandaj|serum|gozlu[kg]|vitamin|ilac|urun|yag|macun)/;
// Şube adını taşıyan başka kayıt: tam adı (ilk iki sözü) ya da ürün türüyle yazılıysa 'belli', değilse true.
function ayniAdli(soz, metin) {
  const kelimeler = kelimeAyir(metin).map(({ k }) => k);
  const adlar = [...db.prepare('SELECT ad FROM ilaclar').all(), ...musteriler(), ...db.prepare('SELECT firma_adi AS ad FROM tedarikciler').all()].map(({ ad }) => kelimeAyir(ad).map(({ k }) => k)).filter((k) => k.includes(soz));
  if (adlar.some((k) => k.length > 1 && k.slice(0, 2).every((s) => kelimeler.some((x) => ekli(x, s))))) return 'belli';
  if (adlar.length && kelimeler.some((k, i) => k === soz && URUN_TURU.test(kelimeler[i + 1] ?? ''))) return 'belli';
  return adlar.length > 0;
}

function yasakBul(user, metin) {
  const d = duz(kesmesiz(metin)).replace(/[?!.]+$/, '').trim();
  const sube = digerSube(user, kesmesiz(metin), d);
  if (sube) return sube;
  for (const [desen, yanit, sayfa, sart] of KURALLAR) {
    if (!desen.test(d)) continue;
    // "Nasıl ... yaparım", "bekleyen var mı" sorudur; yanıtı yardımdan ya da okumadan gelir.
    if (sart ? !sart.test(d) || SORU.test(d) : /\bnasil\b/.test(d)) continue;
    return { yanit, sayfa };
  }
  return null;
}

module.exports = { yasakBul };
