// Asistanın hiçbir ayarda yapmadığı işler. Bunlar için araç da yoktur; burada yalnız açık bir yanıt ve doğru ekran verilir.
const { db } = require('../db');
const { duz, kesmesiz, adKelimeleri } = require('./dil');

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

function digerSube(user, d) {
  const diger = db.prepare('SELECT ad FROM subeler WHERE id <> ?').all(user.sube_id);
  if (!diger.length) return false;
  if (/\b(?:diger|oteki|obur|baska) sube/.test(d)) return true;
  const kelimeler = d.match(/[a-z]+/g) ?? [];
  return diger.some(({ ad }) => {
    const [ilk] = adKelimeleri(ad);
    return ilk?.length >= 4 && /\bsube/.test(d) && kelimeler.some((k) => k.startsWith(ilk));
  });
}

function yasakBul(user, metin) {
  const d = duz(kesmesiz(metin)).replace(/[?!.]+$/, '').trim();
  if (digerSube(user, d) && !/transfer/.test(d)) return { yanit: 'Yalnız kendi şubenizin kayıtlarına bakabilirim. Başka bir şubenin bilgisi için o şubenin hesabıyla girin.' };
  for (const [desen, yanit, sayfa, sart] of KURALLAR) {
    if (!desen.test(d)) continue;
    // "Nasıl ... yaparım", "bekleyen var mı" sorudur; yanıtı yardımdan ya da okumadan gelir.
    if (sart ? !sart.test(d) || SORU.test(d) : /\bnasil\b/.test(d)) continue;
    return { yanit, sayfa };
  }
  return null;
}

module.exports = { yasakBul };
