// Android telefon bildirimi: FCM HTTP v1. Hizmet hesabı JSON'u yalnız ortam değişkeninden ya da ayarda verilen
// dosyadan okunur; adresler sabittir (dosyadaki token_uri kullanılmaz). Ayar yoksa özellik sessizce kapalıdır.
const crypto = require('node:crypto');
const fs = require('node:fs');

const JETON_ADRESI = 'https://oauth2.googleapis.com/token';
const GONDERIM_ADRESI = (proje) => `https://fcm.googleapis.com/v1/projects/${proje}/messages:send`;
const KAPSAM = 'https://www.googleapis.com/auth/firebase.messaging';
const DENEME = 3;

function hesapCoz(metin) {
  try {
    const h = JSON.parse(metin);
    if (typeof h?.client_email !== 'string' || typeof h.private_key !== 'string' || !/^[a-z0-9-]{4,63}$/.test(h.project_id)) return null;
    return { proje: h.project_id, eposta: h.client_email, anahtar: h.private_key };
  } catch {
    return null;
  }
}

function fcmAyar() {
  if (process.env.ECZAM_DEMO === '1') return null;
  const { ECZAM_FCM_SERVICE_ACCOUNT: metin, ECZAM_FCM_SERVICE_ACCOUNT_FILE: dosya } = process.env;
  if (metin) return hesapCoz(metin);
  if (!dosya) return null;
  try {
    return hesapCoz(fs.readFileSync(dosya, 'utf8'));
  } catch {
    return null;
  }
}

const varsayilanIstek = (adres, secenek) => fetch(adres, { ...secenek, redirect: 'error', signal: AbortSignal.timeout(8000) });
const varsayilanBekle = (ms) => new Promise((coz) => { setTimeout(coz, ms).unref(); });

// 429 ve 5xx yanıtlarında artan beklemeyle yeniden dener. Ağ hatası/zaman aşımında yinelenmez
// (ileti ulaşmış olabilir; aynı bildirim iki kez gitmesin).
async function denemeli(istek, bekle, adres, secenek) {
  for (let n = 1; ; n++) {
    const yanit = await istek(adres, secenek);
    if (n >= DENEME || (yanit.status !== 429 && yanit.status < 500)) return yanit;
    const sunucuSn = Number(yanit.headers?.get('retry-after'));
    await bekle(sunucuSn > 0 ? Math.min(sunucuSn, 10) * 1000 : 500 * 2 ** (n - 1));
  }
}

let onbellek;
async function fcmYetki(ayar, { istek = varsayilanIstek, bekle = varsayilanBekle, saniye = Math.floor(Date.now() / 1000) } = {}) {
  const kimlik = crypto.createHash('sha256').update(`${ayar.eposta}:${ayar.anahtar}`).digest('hex');
  if (onbellek?.kimlik === kimlik && saniye < onbellek.bitis) return onbellek.jeton;
  const kodla = (veri) => Buffer.from(JSON.stringify(veri)).toString('base64url');
  const icerik = kodla({ alg: 'RS256', typ: 'JWT' }) + '.' +
    kodla({ iss: ayar.eposta, scope: KAPSAM, aud: JETON_ADRESI, iat: saniye, exp: saniye + 3600 });
  const jwt = icerik + '.' + crypto.sign('sha256', Buffer.from(icerik), ayar.anahtar).toString('base64url');
  const yanit = await denemeli(istek, bekle, JETON_ADRESI, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: jwt }).toString()
  });
  const veri = yanit.status === 200 ? await yanit.json() : null;
  if (!veri?.access_token) throw new Error('FCM erişim jetonu alınamadı');
  // Süre dolmadan 5 dakika önce yenilenir.
  onbellek = { kimlik, jeton: veri.access_token, bitis: saniye + (Number(veri.expires_in) || 3600) - 300 };
  return onbellek.jeton;
}

// icerik push.js'in ürettiği ortak bildirimdir (iPhone ile aynı başlık/metin); buraya tür ve kayıt numarası dışında alan eklenmez.
// 200: gönderildi, 410: belirteç artık kayıtlı değil (çağıran siler), diğerleri: gönderilemedi.
async function fcmGonder(cihaz, icerik, ayar, secenek = {}) {
  const { istek = varsayilanIstek, bekle = varsayilanBekle } = secenek;
  const govde = JSON.stringify({
    message: {
      token: cihaz.belirtec,
      notification: { title: icerik.aps.alert.title, body: icerik.aps.alert.body },
      // FCM veri alanları yalnız metin olabilir.
      data: { tur: icerik.tur, ...(icerik.kayit ? { kayit: String(icerik.kayit) } : {}) },
      android: { priority: 'HIGH', notification: { channel_id: 'eczam_genel' } }
    }
  });
  const gonder = async () => denemeli(istek, bekle, GONDERIM_ADRESI(ayar.proje), {
    method: 'POST',
    headers: { authorization: 'Bearer ' + await fcmYetki(ayar, { ...secenek, istek, bekle }), 'content-type': 'application/json' },
    body: govde
  });
  let yanit = await gonder();
  if (yanit.status === 401) {
    onbellek = null;
    yanit = await gonder();
  }
  if (yanit.status === 200) return 200;
  const hata = await yanit.json().catch(() => null);
  if (hata?.error?.details?.some((d) => d.errorCode === 'UNREGISTERED')) return 410;
  return yanit.status;
}

module.exports = { fcmAyar, fcmYetki, fcmGonder, hesapCoz };
