const { sifrele, yedegiAc, sifreliYedekMi } = require('./bulutYedek');

function yedekTotpAyir(tablolar) {
  const anahtar = process.env.ECZAM_TOTP_YEDEK_ANAHTARI;
  if (!anahtar) return undefined;
  const kayitlar = [];
  for (const k of tablolar.kullanicilar) {
    if (!k.totp_sirri) continue;
    // Kurtarma kodlarinin ozetleri de kasaya girer (yedegi ele geciren deneyerek bulamasin)
    kayitlar.push({ id: k.id, sir: k.totp_sirri, yedek: k.totp_yedek ?? null });
    k.totp_sirri = null;
    k.totp_yedek = null;
  }
  return kayitlar.length ? sifrele(JSON.stringify(kayitlar), anahtar).toString('base64') : undefined;
}

function yedekTotpAc(tablolar, veri) {
  if (veri === undefined) return tablolar;
  const anahtar = process.env.ECZAM_TOTP_YEDEK_ANAHTARI;
  if (!anahtar) throw new Error('Bu yedekteki iki adımlı giriş kayıtları için ECZAM_TOTP_YEDEK_ANAHTARI gerekli');
  if (!Array.isArray(tablolar?.kullanicilar) || typeof veri !== 'string' || veri.length > 5 * 1024 * 1024) {
    throw new Error('İki adımlı giriş yedek biçimi geçersiz');
  }
  const kasa = Buffer.from(veri, 'base64');
  if (!sifreliYedekMi(kasa)) throw new Error('İki adımlı giriş yedeği şifreli biçimde değil');
  let kayitlar;
  try { kayitlar = JSON.parse(yedegiAc(kasa, anahtar)); }
  catch { throw new Error('İki adımlı giriş yedeği doğrulanamadı'); }
  if (!Array.isArray(kayitlar)) throw new Error('İki adımlı giriş yedek biçimi geçersiz');
  const kullanicilar = tablolar.kullanicilar.map((k) => ({ ...k }));
  const kimlikler = new Map(kullanicilar.map((k) => [k.id, k]));
  for (const satir of kayitlar) {
    const k = kimlikler.get(satir?.id);
    if (!k || typeof satir.sir !== 'string' || !satir.sir || k.totp_sirri != null) throw new Error('İki adımlı giriş yedeği kullanıcı kaydıyla eşleşmiyor');
    k.totp_sirri = satir.sir;
    if (typeof satir.yedek === 'string') k.totp_yedek = satir.yedek;
  }
  if (kullanicilar.some((k) => k.totp_aktif && !k.totp_sirri)) throw new Error('İki adımlı giriş kaydı eksik');
  return { ...tablolar, kullanicilar };
}

module.exports = { yedekTotpAyir, yedekTotpAc };
