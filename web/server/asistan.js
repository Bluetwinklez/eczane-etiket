// Her iki sohbet yolu ortak dis saglayici sinirini asistan/pencere.js icinde uygular.
// Burada yalniz yerel sorgu, mesaj dogrulama ve sunucu model ayarlari bulunur.
const { iptalsizSatis, iptalsizIade } = require('./satisIptali');
const { db } = require('./db');
const { netCiro } = require('./netCiro');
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

const yuvarla = (n) => Math.round((Number(n) || 0) * 100) / 100;

// geri: dönemin son günü bugünden kaç gün önce (dün, geçen hafta, geçen ay)
// Seçeneksiz çağrı dış hizmete de giden özettir: müşteri, reçete ve veresiye satışlarını hiç okumaz. tumSatislar yalnız bu
// bilgisayarda gösterilen yanıt içindir: ciro ve adet satış raporuyla, kâr (iadeler düşülmüş) kâr-zarar raporuyla aynıdır.
function satisOzeti(subeId, gun, geri = 0, { tumSatislar = false, kar: karGoster = true } = {}) {
  const fark = sqlSaatFarki();
  const bugun = yerelGun(-geri);
  const aralik = `-${Math.max(0, gun - 1)} days`;
  const odemeSuzgeci = (tumSatislar ? '' : ASISTAN_SATIS_KOSULU) + ` AND ${iptalsizSatis('sa')}`;
  const toplam = db
    .prepare(
      `SELECT COUNT(*) AS satis_adedi, COALESCE(SUM(toplam_tutar), 0) AS ciro FROM satislar sa
       WHERE sube_id = ? AND date(tarih, ?) BETWEEN date(?, ?) AND ?${odemeSuzgeci}`
    )
    .get(subeId, fark, bugun, aralik, bugun);
  const kar = db
    .prepare(
      `SELECT COALESCE(SUM(${netCiro()} - sk.adet * COALESCE(sk.alis_fiyati, 0)), 0) AS kar FROM satis_kalemleri sk
       JOIN satislar sa ON sa.id = sk.satis_id WHERE sa.sube_id = ? AND date(sa.tarih, ?) BETWEEN date(?, ?) AND ?${odemeSuzgeci}`
    )
    .get(subeId, fark, bugun, aralik, bugun).kar;
  // Stoğa dönmeyen iadenin maliyeti zarar olarak kalır (routes/raporlar.js kâr-zarar ile aynı kural).
  const iadeKari = !tumSatislar || !karGoster ? 0 : db
    .prepare(
      `SELECT COALESCE(SUM(ik.tutar - CASE WHEN i.stoga_alindi = 1 THEN ik.alis_fiyati * ik.adet ELSE 0 END), 0) AS kar FROM iade_kalemleri ik
       JOIN iadeler i ON i.id = ik.iade_id WHERE i.sube_id = ? AND date(i.tarih, ?) BETWEEN date(?, ?) AND ? AND ${iptalsizIade('i')}`
    )
    .get(subeId, fark, bugun, aralik, bugun).kar;
  const enCok = db
    .prepare(
      `SELECT sk.ilac_adi AS ad, SUM(sk.adet) AS adet, ROUND(SUM(${netCiro()}), 2) AS tutar FROM satis_kalemleri sk
       JOIN satislar sa ON sa.id = sk.satis_id WHERE sa.sube_id = ? AND date(sa.tarih, ?) BETWEEN date(?, ?) AND ?${odemeSuzgeci}
       GROUP BY sk.ilac_id ORDER BY adet DESC LIMIT 5`
    )
    .all(subeId, fark, bugun, aralik, bugun);
  const odeme = db
    .prepare(
      `SELECT odeme_tipi, COUNT(*) AS adet, ROUND(SUM(toplam_tutar), 2) AS tutar FROM satislar sa
       WHERE sube_id = ? AND date(tarih, ?) BETWEEN date(?, ?) AND ?${odemeSuzgeci} GROUP BY odeme_tipi`
    )
    .all(subeId, fark, bugun, aralik, bugun);
  return { donem_gun: gun, bitis: bugun, satis_adedi: toplam.satis_adedi, ciro: yuvarla(toplam.ciro), ...(karGoster && { tahmini_kar: yuvarla(kar - iadeKari) }), en_cok_satanlar: enCok, odeme_dagilimi: odeme };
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
