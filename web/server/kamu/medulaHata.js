// SGK bağlantı hatasının türünü ayırır ve eczacının ne yapacağını söyler. SGK'nın kendi mesajı değiştirilmeden ayrıca gösterilir;
// SGK'ya ait hata kodlarının anlamı burada uydurulmaz: yalnız HTTP, işletim sistemi, TLS ve WS-Security (OASIS) kodları tanınır.
const { trFold } = require('../bankaEkstre');

const TURLER = {
  ayar: ['Ayar eksik', 'Eksik ayarı tamamlayıp yeniden deneyin.'],
  internet: ['İnternet bağlantısı yok', 'Bilgisayarın internetini ve ağ kablosunu kontrol edin, sonra yeniden deneyin.'],
  dns: ['SGK sunucusunun adresi bulunamadı', 'İnternet varsa bir süre sonra yeniden deneyin. Sürerse modemi yeniden başlatın.'],
  baglanti: ['SGK sunucusu bağlantıyı kabul etmedi', 'SGK sunucusu kapalı olabilir ya da güvenlik duvarı izin vermiyor. Bir süre sonra yeniden deneyin.'],
  zaman_asimi: ['SGK zamanında yanıt vermedi', 'SGK yoğun ya da bağlantı yavaş olabilir. Bir süre sonra yeniden deneyin.'],
  bakim: ['SGK servisi şu an çalışmıyor ya da bakımda', 'Medula ekranı da açılmıyorsa SGK düzelene kadar bekleyin. Açılıyorsa sorun raporunu kaydedin.'],
  sertifika: ['Güvenli bağlantı kurulamadı (sertifika)', 'Bilgisayarın tarih ve saatini kontrol edin. Doğruysa antivirüs ya da güvenlik duvarı bağlantının arasına giriyor olabilir. Sertifika denetimi kapatılmaz.'],
  saat: ['Bilgisayarın tarihi ya da saati yanlış görünüyor', 'Windows tarih ve saat ayarında "Saati otomatik ayarla" seçeneğini açın, sonra yeniden deneyin.'],
  kimlik: ['SGK kullanıcı adını ya da şifreyi kabul etmedi', 'Hesap kilitlenmesin diye kendiliğinden deneme durduruldu. web klasöründeki .env dosyasında kullanıcı adı ve şifreyi düzeltin, Eczam\'ı yeniden başlatın ve "Bağlantıyı sına" düğmesine basın.'],
  tesis: ['Bu hesap ya da eczane kodu için SGK izin vermedi', 'Eczane kodunu kontrol edin. Doğruysa web servis yetkinizi SGK\'ya sorun. Kendiliğinden deneme durduruldu; düzeltince "Bağlantıyı sına" düğmesine basın.'],
  servis: ['SGK isteği kabul etmedi', 'SGK\'nın aşağıdaki mesajını okuyun. Anlaşılmıyorsa sorun raporunu kaydedin.'],
  yanit: ['SGK yanıt verdi ama yanıtın biçimi tanınmadı', 'Hiçbir reçete yazılmadı. Sorun raporunu kaydedip destekle paylaşın.'],
  yarim: ['SGK yanıtı yarım geldi', 'Hiçbir reçete yazılmadı. Yeniden deneyin.'],
  yonlendirme: ['SGK başka bir adrese yönlendirdi', 'Şifreniz başka adrese gönderilmedi. Servis adresi değişmiş olabilir; sorun raporunu kaydedin.'],
  beklenmeyen: ['Beklenmeyen bir hata oluştu', 'Yeniden deneyin. Sürerse sorun raporunu kaydedin.']
};
// Yanlış şifreyle tekrar denemek hesabı kilitleyebilir: bu türlerde kendiliğinden deneme hemen durur
const DURDURAN = new Set(['kimlik', 'tesis']);

const AG = {
  dns: /^(ENOTFOUND|EAI_AGAIN|EAI_NODATA|EAI_FAIL)$/, internet: /^(ENETUNREACH|ENETDOWN|EHOSTUNREACH|EADDRNOTAVAIL)$/,
  zaman_asimi: /^(ETIMEDOUT|ESOCKETTIMEDOUT|UND_ERR_(CONNECT|HEADERS|BODY)_TIMEOUT)$/, saat: /^CERT_NOT_YET_VALID$/,
  sertifika: /^(CERT_|UNABLE_TO_|SELF_SIGNED|DEPTH_ZERO|HOSTNAME_MISMATCH|INVALID_CA|ERR_TLS|ERR_SSL|EPROTO)/, baglanti: /^(ECONN|EPIPE|UND_ERR_)/
};
const agTuru = (kod) => Object.entries(AG).find(([, d]) => d.test(kod || ''))?.[0] || null;

function hataTuru(err) {
  if (err?.name !== 'Error' || err.tur === undefined) return 'beklenmeyen';
  if (err.tur === 'ayar') return 'ayar';
  if (err.bicim) return err.bicim;
  const ag = agTuru(err.ag);
  if (ag) return ag;
  if (err.http === 401) return 'kimlik';
  if (err.http === 403 && !err.servis_mesaji) return 'tesis';
  if (err.http >= 300 && err.http < 400) return 'yonlendirme';
  if (err.servis_mesaji) {
    if (/(?:^|:)(FailedAuthentication|InvalidSecurityToken|InvalidSecurity)$/.test(err.kod || '')) return 'kimlik';
    const m = trFold(err.servis_mesaji);
    if (/sifre|parola|kullanici (ad|kod)|password|username|authenticat|kimlik dogrula/.test(m)) return 'kimlik';
    if (/yetki|izin|sozlesme|eczane kod|tesis kod|authoriz|forbidden/.test(m)) return 'tesis';
    return 'servis';
  }
  if (err.http >= 429) return 'bakim';
  if (err.http) return 'yanit';
  return err.tur === 'yetki' ? 'kimlik' : err.tur === 'baglanti' ? 'baglanti' : 'beklenmeyen';
}
const anlat = (tur) => {
  const [baslik, ne_yapmali] = TURLER[tur] || TURLER.beklenmeyen;
  return { baslik, ne_yapmali };
};

module.exports = { TURLER, DURDURAN, hataTuru, agTuru, anlat };
