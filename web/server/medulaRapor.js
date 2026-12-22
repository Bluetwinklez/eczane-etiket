// Medula sorun raporu: kullanıcının okuyup kendisi kaydettiği küçük metin. Program bunu hiçbir yere göndermez.
// Beyaz liste: rapora yalnız burada tek tek sayılan alanlar, sabit sözcükler ve sayımlar girer. Mesaj, değer, ad, TC, reçete no,
// kullanıcı adı, şifre, eczane kodu ve adres hiçbir dalda okunmaz.
const os = require('node:os');
const { surumBilgisi } = require('./surum');
const { guvenliBaslik } = require('./medulaSozluk');
const { TURLER } = require('./kamu/medulaHata');

const evet = (x) => (x ? 'evet' : 'hayır');
const sayi = (n) => (Number.isSafeInteger(n) && n >= 0 && n < 1e7 ? String(n) : '?');
const secili = (x, liste) => (liste.includes(x) ? x : 'bilinmiyor');
const zaman = (x) => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.exec(x || '')?.[0].replace('T', ' ') || 'yok');
const WS_KODLARI = ['FailedAuthentication', 'InvalidSecurityToken', 'InvalidSecurity', 'MessageExpired', 'UnsupportedSecurityToken', 'Client', 'Server', 'MustUnderstand', 'VersionMismatch'];
const AG_KODU = /^(E[A-Z]{3,15}|EAI_[A-Z]{3,10}|UND_ERR_[A-Z_]{3,25}|CERT_[A-Z_]{3,30}|UNABLE_TO_[A-Z_]{3,45}|(?:DEPTH_ZERO_)?SELF_SIGNED[A-Z_]{0,25}|HOSTNAME_MISMATCH|ERR_(?:TLS|SSL)_[A-Z0-9_]{3,50})$/;

function hataKodu(kod, eczaneKodu) {
  const son = String(kod || '').split(':').at(-1);
  if (!son) return 'yok';
  if (WS_KODLARI.includes(son)) return son;
  return /^\d{1,4}$/.test(son) && son !== eczaneKodu ? son : 'tanınmayan kod';
}
function ustBilgi(bolum) {
  const s = surumBilgisi();
  return ['ECZAM MEDULA SORUN RAPORU', `Bölüm: ${bolum}`, `Rapor zamanı (UTC): ${zaman(new Date().toISOString())}`,
    `Eczam sürümü: ${/^\d+\.\d+\.\d+/.exec(s.surum)?.[0] || 'bilinmiyor'}${/^[0-9a-f]{7}$/.test(s.kisa || '') ? ` (${s.kisa})` : ''}`,
    `Node: ${/^v\d+\.\d+\.\d+/.exec(process.version)[0]} · Sistem: ${secili(process.platform, ['win32', 'linux', 'darwin'])} ${/^\d+\.\d+/.exec(os.release())?.[0] || ''}`, ''];
}
const SON = ['', 'Bu metinde hasta, reçete, tutar, kullanıcı adı, şifre ve eczane kodu yoktur. Eczam bu raporu hiçbir yere göndermez; paylaşıp paylaşmamak size kalmıştır.'];

function baglantiRaporu(subeId) {
  const d = require('./kamu/medula').durum(subeId);
  const { ADIMLAR } = require('./kamu/medulaSinama');
  const t = require('./kamu/medulaTakip').takipOku(subeId);
  const h = t.hata;
  const tur = (x) => (x && Object.hasOwn(TURLER, x) ? `${x} (${TURLER[x][0]})` : 'yok');
  const satirlar = [...ustBilgi('A - SGK web servisi'),
    `Bağlantı türü: ${secili(d.mod, ['kapali', 'deneme', 'test', 'canli'])}`, `Kullanıcı adı ve şifre girilmiş: ${evet(d.kimlik_var)}`, `Eczane kodu girilmiş: ${evet(d.eczane_kodu)}`,
    `Kendiliğinden alma: ${evet(d.otomatik)}`, `Kendiliğinden deneme durduruldu: ${evet(t.durduruldu)}`, `Son başarılı alma: ${zaman(t.son_basarili?.zaman)}`, `Eksik gün sayısı: ${sayi(d.takip.eksik_gunler.length)}`,
    `Yazılamayan reçete sayısı: ${sayi(d.takip.hatali_receteler.length)}`, '', '-- Son sınama --'];
  if (t.son_sinama) {
    satirlar.push(`Zaman: ${zaman(t.son_sinama.zaman)}`, `Sonuç: ${t.son_sinama.basarili ? 'başarılı' : 'durdu'}`);
    for (const [kod, ad] of ADIMLAR) satirlar.push(`  ${ad}: ${secili(t.son_sinama.adimlar?.find((a) => a.kod === kod)?.durum, ['tamam', 'hata', 'belirsiz', 'bekliyor'])}`);
  } else satirlar.push('Henüz sınanmadı');
  satirlar.push('', '-- Son hata --');
  if (h) {
    satirlar.push(`Zaman: ${zaman(h.zaman)}`, `Tür: ${tur(h.tur)}`, `Durduğu adım: ${secili(h.adim, ['alma', ...ADIMLAR.map(([k]) => k)])}`, `HTTP durumu: ${Number.isInteger(h.http) && h.http > 99 && h.http < 600 ? h.http : 'yok'}`,
      `Ağ kodu: ${h.ag ? (AG_KODU.test(h.ag) ? h.ag : 'tanınmayan kod') : 'yok'}`, `Servis kodu: ${hataKodu(h.kod, d.eczane_kodu)}`, `Art arda başarısız kendiliğinden deneme: ${sayi(t.hata_sayisi || 0)}`);
  } else satirlar.push('Yok');
  satirlar.push('', '-- Son yanıtın yapısı --', ...yapiSatirlari(t.yapi));
  return { ad: 'eczam-medula-baglanti-raporu.txt', metin: [...satirlar, ...SON].join('\n') };
}
function yapiSatirlari(y) {
  if (!y) return ['Yanıt alınmadı'];
  const { BILINEN } = require('./kamu/medulaYapi');
  return [`Biçim: ${secili(y.bicim, ['xml', 'html', 'bos', 'diger'])}`, `Boyut: ${sayi(y.kb)} KB`,
    ...Object.entries(y.etiketler || {}).filter(([e]) => BILINEN.has(e)).map(([e, n]) => `  ${e}: ${sayi(n)}`), `Bilinmeyen etiket sayısı: ${sayi(y.bilinmeyen)}`,
    ...(y.digerleri || []).map((b) => `  bilinmeyen etiket: ${guvenliBaslik(b.replaceAll('[?]', ' bilinmez ')) || '[?]'}`)];
}

// Sütunun türü değerlerden bulunur; değer rapora girmez
function sutunTuru(degerler) {
  const dolu = degerler.map((x) => String(x ?? '').trim()).filter(Boolean);
  if (!dolu.length) return 'boş';
  const hepsi = (d) => dolu.every((x) => d.test(x));
  if (hepsi(/^[-+(]?\s*\d{1,3}([.,]?\d{3})*[.,]\d{1,2}\)?-?\s*(TL|₺)?$/i)) return dolu.some((x) => /,\d{1,2}\D*$/.test(x)) ? 'tutar (virgüllü)' : 'tutar (noktalı)';
  if (hepsi(/^\d{1,2}([./-])\d{1,2}\1\d{4}/)) return `tarih (gün${/[./-]/.exec(dolu[0])[0]}ay${/[./-]/.exec(dolu[0])[0]}yıl düzeni)`;
  if (hepsi(/^\d{4}-\d{2}-\d{2}/)) return 'tarih (yıl-ay-gün)';
  if (hepsi(/^\d+$/)) return 'tam sayı';
  if (hepsi(/^\d{1,3}(\.\d{3})+$/)) return 'noktalı sayı';
  if (hepsi(/^(?=.*\d)[\p{L}\d./_-]+$/u)) return 'kod';
  return dolu.some((x) => /\d/.test(x)) ? 'metin ve sayı' : 'metin';
}

// yapi: ham sayfa (tablolar), okunan: ayrıştırıcının sonucu
function sayfaYapisi(tablolar) {
  return tablolar.slice(0, 20).map((t) => {
    const satirlar = (t.satirlar || []).filter(Array.isArray);
    const b = Math.max(satirlar.slice(0, 15).findIndex((s) => s.filter((h) => guvenliBaslik(h)).length >= 2), 0);
    const baslik = satirlar[b] || [];
    return { satir: Math.max(satirlar.length - b - 1, 0), sutunlar: baslik.slice(0, 60).map((h, i) => ({ baslik: guvenliBaslik(h), tur: sutunTuru(satirlar.slice(b + 1, b + 201).map((s) => s[i])) })) };
  });
}
function sayfaRaporu({ okunan, yapi, kaynak, kopru }) {
  const { SAYFA_ADLARI, ALAN_ADLARI } = require('./medulaSayfaOku');
  const satirlar = [...ustBilgi('B - Medula sayfası aktarma'),
    `Kaynak: ${secili(kaynak, ['kopru', 'metin', 'dosya'])}`, `Betik sürümü: ${/^\d{1,3}\.\d{1,3}$/.test(kopru?.betik || '') ? kopru.betik : 'bilinmiyor'} · beklenen: ${kopru?.beklenen_betik || 'bilinmiyor'}`,
    `Sayfa türü: ${Object.hasOwn(SAYFA_ADLARI, okunan?.tur || '') ? SAYFA_ADLARI[okunan.tur] : 'tanınmadı'}`, `Okunan satır: ${sayi(okunan?.satirlar?.length || 0)}`,
    `Sorunlu satır: ${sayi((okunan?.satirlar || []).filter((s) => s.sorunlar.length || s.farklar.length).length)}`,
    `Tutmayan kontrol: ${sayi((okunan?.kontroller || []).filter((k) => !k.tutuyor).length)} / ${sayi((okunan?.kontroller || []).length)}`, `Sayfa kesildi: ${evet(okunan?.kesildi)}`, `Elle eşleme kullanıldı: ${evet(okunan?.sutunlar?.some((c) => c.elle))}`];
  if (okunan?.sutunlar?.length) {
    satirlar.push('', '-- Eşleme --');
    for (const c of okunan.sutunlar) satirlar.push(`  ${c.i + 1}. ${c.gizli ? '(kişisel sütun, okunmadı)' : guvenliBaslik(c.baslik) || '[?]'} -> ${Object.hasOwn(ALAN_ADLARI, c.alan || '') ? ALAN_ADLARI[c.alan] : 'kullanılmadı'}`);
  }
  satirlar.push('', `-- Tablolar (${sayi(yapi.tablolar.length)}) --`);
  sayfaYapisi(yapi.tablolar).forEach((t, n) => {
    satirlar.push(`Tablo ${n + 1}: ${sayi(t.satir)} satır, ${sayi(t.sutunlar.length)} sütun`);
    t.sutunlar.forEach((c, i) => satirlar.push(`  ${i + 1}. ${c.baslik || '[?]'} | ${c.tur}`));
  });
  satirlar.push('', `-- Etiketli alanlar (${sayi(yapi.alanlar.length)}) --`, ...yapi.alanlar.slice(0, 60).map((a) => `  ${guvenliBaslik(a.etiket) || '[?]'} | ${sutunTuru([a.deger])}`));
  return { ad: 'eczam-medula-sayfa-raporu.txt', metin: [...satirlar, ...SON].join('\n') };
}

module.exports = { baglantiRaporu, sayfaRaporu, sutunTuru };
