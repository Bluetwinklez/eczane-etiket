// Medula bağlantısının durumu: son hata, artan bekleme, durdurma, gün gün alınma kaydı, eksik gün işi ve şube kilidi.
// Kayıtlar ayarlar tablosunda işletim durumu olarak durur; JSON yedeğine girmez, yedekten dönünce silinir (o günler yeniden alınabilir).
const { db, ayarOku, ayarYaz } = require('../db');
const { yerelGun, yerelSimdi, gecerliGun } = require('../zaman');
const { DURDURAN, hataTuru } = require('./medulaHata');

const DAKIKA = 60000;
const ARALIK_DK = 30;
const EN_COK_BEKLEME_DK = 8 * 60;
const SERVIS_SINIRI = 3; // Anlamı bilinmeyen SGK reddi art arda bu kadar gelirse de durulur (yanlış şifre olabilir)
const GORUNEN_GUN = 60;
const BAS_SAAT = 8;
const BIT_SAAT = 23;

const oku = (anahtar, bos) => {
  try {
    const v = JSON.parse(ayarOku(anahtar) || 'null');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : bos();
  } catch {
    return bos();
  }
};
const takipOku = (sube) => oku('kamu:medula-takip:' + sube, () => ({}));
const takipYaz = (sube, degisim) => ayarYaz('kamu:medula-takip:' + sube, JSON.stringify({ ...takipOku(sube), ...degisim }));
const gunleriOku = (sube) => oku('kamu:medula-gunler:' + sube, () => ({}));
const isOku = (sube) => oku('kamu:medula-is:' + sube, () => null);
const isYaz = (sube, is) => ayarYaz('kamu:medula-is:' + sube, JSON.stringify(is));

// ---- Kilit: bir şubede aynı anda tek alma (çift tıklama, zamanlayıcı, ikinci sekme) ----
const kilitler = new Map();
const kilitli = (sube) => kilitler.get(sube) || null;
function kilitAl(sube, ne) {
  if (kilitler.has(sube)) return null;
  kilitler.set(sube, ne);
  return () => kilitler.delete(sube);
}

// ---- Canlıya ilk geçişte başlangıç günü: önceki Medula kaydı varsa son kayıt günü, yoksa bugün ----
function baslangicKur(sube) {
  if (takipOku(sube).baslangic) return;
  const bugun = yerelGun();
  const son = db.prepare('SELECT MAX(alim_tarihi) AS g FROM medula_receteler WHERE sube_id = ? AND alim_tarihi <= ?').get(sube, bugun).g;
  const dun = ayarOku('kamu:medula-dun:' + sube);
  const g = [gecerliGun(dun) && dun <= bugun ? dun : son || bugun, yerelGun(-GORUNEN_GUN)].sort().at(-1);
  takipYaz(sube, { baslangic: g });
}

// Gün ancak bittikten sonra ve eksiksiz alındıysa "tamam" olur
function gunYaz(sube, gun, sonuc) {
  const gunler = gunleriOku(sube);
  const eski = yerelGun(-400);
  for (const g of Object.keys(gunler)) if (g < eski) delete gunler[g];
  const hatali = sonuc.hatali.slice(0, 50);
  const durum = hatali.length || sonuc.numarasiz ? 'hatali' : sonuc.kapali_donem.length ? 'kapali' : gun >= yerelGun() ? 'suruyor' : 'tamam';
  gunler[gun] = { durum, zaman: new Date().toISOString(), okunan: sonuc.okunan, ...(hatali.length && { hatali }), ...(sonuc.numarasiz && { numarasiz: sonuc.numarasiz }) };
  ayarYaz('kamu:medula-gunler:' + sube, JSON.stringify(gunler));
  return durum;
}
const NEDEN = { hatali: 'Okunamayan ya da yazılamayan reçete var', kapali: 'SGK dönemi kapalı', suruyor: 'Gün bitmeden alındı; sonradan girilen reçete olabilir' };
function eksikGunler(sube) {
  const { baslangic } = takipOku(sube);
  if (!gecerliGun(baslangic)) return [];
  const gunler = gunleriOku(sube);
  const liste = [];
  for (let i = GORUNEN_GUN; i >= 1; i--) {
    const gun = yerelGun(-i);
    const k = gunler[gun];
    if (gun < baslangic || k?.durum === 'tamam') continue;
    liste.push({ gun, durum: k?.durum || 'alinmadi', neden: NEDEN[k?.durum] || 'Hiç alınmadı', zaman: k?.zaman || null });
  }
  return liste;
}
// Yazılamayan reçeteler gün yeniden ve eksiksiz alınana kadar listede kalır
const hataliReceteler = (sube) => Object.entries(gunleriOku(sube)).sort(([a], [b]) => b.localeCompare(a)).flatMap(([gun, k]) => (k.hatali || []).map((h) => ({ gun, ...h })));

// ---- Sonuç kaydı ----
const sgkMetni = (m) => String(m || '').replace(/\d{11}/g, '***********').slice(0, 300) || null;
function basari(sube, { gun, mod, otomatik, yapi }) {
  takipYaz(sube, { hata: null, hata_sayisi: 0, servis_sayisi: 0, durduruldu: null, yapi: yapi || null,
    ...(gun && { son_basarili: { zaman: new Date().toISOString(), gun, mod } }),
    ...(otomatik && { sonraki: new Date(Date.now() + ARALIK_DK * DAKIKA).toISOString() }) });
}
function hata(sube, err, { otomatik = false, adim = null } = {}) {
  const tur = hataTuru(err);
  const once = takipOku(sube);
  const zaman = new Date().toISOString();
  const hata_sayisi = (once.hata_sayisi || 0) + (otomatik ? 1 : 0);
  const servis_sayisi = tur === 'servis' ? (once.servis_sayisi || 0) + 1 : 0;
  const dur = DURDURAN.has(tur) || servis_sayisi >= SERVIS_SINIRI;
  takipYaz(sube, {
    hata: { zaman, tur, adim, otomatik, http: err.http || null, ag: err.ag || null, kod: err.kod ? String(err.kod).slice(0, 80) : null, sgk_mesaji: sgkMetni(err.servis_mesaji) },
    hata_sayisi, servis_sayisi, yapi: err.yapi || null, durduruldu: dur ? { zaman, tur } : once.durduruldu || null,
    ...(otomatik && { sonraki: new Date(Date.now() + Math.min(ARALIK_DK * 2 ** (hata_sayisi - 1), EN_COK_BEKLEME_DK) * DAKIKA).toISOString() })
  });
  return tur;
}
// Ayar değişince eski ret geçersizdir
const sifirla = (sube) => { if (takipOku(sube).durduruldu || takipOku(sube).hata_sayisi) takipYaz(sube, { durduruldu: null, hata_sayisi: 0, servis_sayisi: 0, sonraki: null }); };

// Sıradaki kendiliğinden deneme: 08.00-23.00 dışına düşerse sabaha kayar
function sonrakiDeneme(sube) {
  const t = takipOku(sube);
  if (t.durduruldu) return null;
  const an = Math.max(Date.parse(t.sonraki || '') || 0, Date.now());
  const yerel = new Date(an + (yerelSimdi().getTime() - Date.now()));
  const saat = yerel.getUTCHours();
  if (saat >= BAS_SAAT && saat < BIT_SAAT) return new Date(an).toISOString();
  const sabah = new Date(yerel);
  sabah.setUTCHours(BAS_SAAT, 0, 0, 0);
  if (saat >= BIT_SAAT) sabah.setUTCDate(sabah.getUTCDate() + 1);
  return new Date(an + (sabah.getTime() - yerel.getTime())).toISOString();
}
function zamaniGeldi(sube) {
  const saat = yerelSimdi().getUTCHours();
  const t = takipOku(sube);
  return saat >= BAS_SAAT && saat < BIT_SAAT && !t.durduruldu && !((Date.parse(t.sonraki || '') || 0) > Date.now());
}

module.exports = { takipOku, takipYaz, gunleriOku, isOku, isYaz, kilitli, kilitAl, baslangicKur, gunYaz, eksikGunler, hataliReceteler, basari, hata, sifirla, sonrakiDeneme, zamaniGeldi, ARALIK_DK, EN_COK_BEKLEME_DK };
