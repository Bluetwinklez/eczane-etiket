// Her iki sohbet yolu ortak dis saglayici sinirini asistan/pencere.js icinde uygular.
// Burada yalniz yerel sorgu, mesaj dogrulama ve sunucu model ayarlari bulunur.
const { db } = require('./db');
const { ciroFisleri, ciroKalemleri, MALIYETI_EKSIK } = require('./netCiro');
const { sqlSaatFarki, yerelGun } = require('./zaman');
const { ASISTAN_SATIS_KOSULU } = require('./kisiselVeriMaske');
const { anahtarBilgisi } = require('./asistanAnahtar');

const MODEL = () => process.env.ECZAM_AI_MODEL || 'claude-opus-5-5';
// OpenAI anahtari ortam degiskeniyle verildiyse kullanilacak model (panelden baglanirken hesaptaki modellerden secilir)
const OPENAI_VARSAYILAN_MODEL = () => process.env.ECZAM_OPENAI_MODEL || 'gpt-5.5';
const asistanEtkinMi = () => Boolean(anahtarBilgisi().anahtar || process.env.ANTHROPIC_AUTH_TOKEN);
function pencereEtkinMi() {
  const { saglayici, anahtar } = anahtarBilgisi();
  return Boolean((saglayici === 'anthropic' && anahtar) || process.env.ANTHROPIC_AUTH_TOKEN);
}

const yuvarla = (n) => Math.round((Number(n) || 0) * 100) / 100 || 0; // -0 yazılmaz

// geri: dönemin son günü bugünden kaç gün önce (dün, geçen hafta, geçen ay)
// Seçeneksiz çağrı dış hizmete de giden özettir: müşteri, reçete ve veresiye satışlarını hiç okumaz. tumSatislar yalnız bu
// bilgisayarda gösterilen yanıt içindir: ciro ve adet satış raporuyla, kâr kâr-zarar raporuyla aynıdır.
// Ciro iki durumda da iadeler düşülmüş tutardır; süzgeç satışa bakar, iade yalnız satışı süzgeçten geçmişse düşer.
function satisOzeti(subeId, gun, geri = 0, { tumSatislar = false, kar: karGoster = true } = {}) {
  const fark = sqlSaatFarki();
  const bugun = yerelGun(-geri);
  const aralik = `-${Math.max(0, gun - 1)} days`;
  const donemde = (t) => `${t}.sube_id = ? AND date(${t}.tarih, ?) BETWEEN date(?, ?) AND ? ${tumSatislar ? '' : ASISTAN_SATIS_KOSULU}`;
  const donem = [subeId, fark, bugun, aralik, bugun];
  const fisler = `(${ciroFisleri(donemde('sa'), donemde('i'), 'sa.odeme_tipi')})`;
  const kalemler = `(${ciroKalemleri(donemde('sa'), donemde('i'))})`;
  const oku = (sorgu) => db.prepare(sorgu).all(...donem, ...donem);
  const [toplam] = oku(`SELECT COALESCE(SUM(satis), 0) AS satis_adedi, COALESCE(SUM(satis_tutari), 0) AS satis_tutari, COALESCE(SUM(iade_tutari), 0) AS iade_tutari, COALESCE(SUM(ciro), 0) AS ciro FROM ${fisler}`);
  // Stoğa dönmeyen iadenin maliyeti zarar olarak kalır; maliyeti bilinmeyen satış kâra katılmaz (netCiro.js)
  const [k] = karGoster ? oku(`SELECT SUM(kar) AS kar, ${MALIYETI_EKSIK} AS maliyeti_eksik FROM ${kalemler}`) : [];
  const enCok = oku(`SELECT MAX(ilac_adi) AS ad, SUM(adet) AS adet, ROUND(SUM(ciro), 2) AS tutar FROM ${kalemler}
    GROUP BY ilac_id HAVING SUM(adet) > 0 ORDER BY adet DESC LIMIT 5`);
  const odeme = oku(`SELECT odeme_tipi, SUM(satis) AS adet, ROUND(SUM(ciro), 2) AS tutar FROM ${fisler} GROUP BY odeme_tipi`);
  return { donem_gun: gun, bitis: bugun, satis_adedi: toplam.satis_adedi, satis_tutari: yuvarla(toplam.satis_tutari), iade_tutari: yuvarla(toplam.iade_tutari), ciro: yuvarla(toplam.ciro), ...(k && { tahmini_kar: k.kar === null && k.maliyeti_eksik ? null : yuvarla(k.kar) }), ...(k?.maliyeti_eksik && { maliyeti_eksik: k.maliyeti_eksik }), en_cok_satanlar: enCok, odeme_dagilimi: odeme };
}

// ---- Sohbet gecmisi dogrulama ----
const EN_FAZLA_MESAJ = 20;
const EN_UZUN_METIN = 2000;
function mesajlariHazirla(girdi) {
  if (!Array.isArray(girdi)) return null;
  const temiz = girdi
    .filter((m) => m && (m.rol === 'kullanici' || m.rol === 'asistan') && typeof m.metin === 'string' && m.metin.trim())
    .slice(-EN_FAZLA_MESAJ)
    .map((m) => ({ role: m.rol === 'kullanici' ? 'user' : 'assistant', content: m.metin.trim().slice(0, EN_UZUN_METIN),
      // Serbest sohbet açıkken yazılmış ileti; işareti olmayan geçmiş dış hizmete hiç verilmez.
      ...(m.serbest === true && { serbest: true }) }));
  while (temiz.length && temiz[0].role !== 'user') temiz.shift();
  if (!temiz.length || temiz[temiz.length - 1].role !== 'user') return null;
  return temiz;
}

const REDDEDILDI = 'Bu isteğe yanıt veremiyorum. Sorunuzu farklı şekilde sorabilir veya eczacınıza danışabilirsiniz.';

module.exports = { asistanEtkinMi, pencereEtkinMi, mesajlariHazirla, EN_UZUN_METIN, satisOzeti, MODEL, OPENAI_VARSAYILAN_MODEL, REDDEDILDI };
