const crypto = require('node:crypto');
const http2 = require('node:http2');
const { db } = require('./db');
const { yerelGun } = require('./zaman');
const { fcmAyar, fcmGonder } = require('./fcm');

const TURLER = {
  gun_sonu: { baslik: 'Gün sonu özeti hazır', mesaj: 'Günün özetini Eczam’da görüntüleyin.', yonetim: true, gunluk: 'son_gun_sonu' },
  sicaklik: { baslik: 'Soğuk zincir uyarısı', mesaj: 'Sıcaklık ölçümünü Eczam’da kontrol edin.', yonetim: true },
  kritik_stok: { baslik: 'Kritik stok uyarısı', mesaj: 'Stok uyarılarını Eczam’da kontrol edin.', gunluk: 'son_kritik_stok' },
  fatura: { baslik: 'Fatura okuma tamamlandı', mesaj: 'Sonucu Eczam’da kontrol edin.', yonetim: true },
  fatura_hata: { baslik: 'Fatura okunamadı', mesaj: 'İşlem sonucunu Eczam’da kontrol edin.', yonetim: true, tercih: 'fatura' },
  urun_bilgisi: { baslik: 'Ürün bilgisi işlemi tamamlandı', mesaj: 'Sonucu Eczam’da kontrol edin.', yonetim: true },
  ilac_hatirlatma: { baslik: 'İlaç hatırlatmaları var', mesaj: 'Hatırlatmaları Eczam’da görüntüleyin.', yonetim: true, gunluk: 'son_ilac_hatirlatma' },
  // Fatura bildirimleri (faturaBildirimleri.js): içerik sabittir; tutar, tedarikçi ve belge no kilit ekranına çıkmaz.
  fatura_bildirimi: { baslik: 'Yeni fatura bildirimi', mesaj: 'Ayrıntıyı Eczam’daki bildirimlerde görüntüleyin.', yonetim: true }
};
const TERCIHLER = Object.keys(TURLER).filter((k) => !TURLER[k].tercih);

function apnsAyar() {
  const { ECZAM_APNS_KEY_ID: keyId, ECZAM_APNS_TEAM_ID: teamId, ECZAM_APNS_PRIVATE_KEY: privateKey } = process.env;
  if (process.env.ECZAM_DEMO === '1' || !keyId || !teamId || !privateKey) return null;
  return {
    keyId, teamId, privateKey: privateKey.replace(/\\n/g, '\n'),
    topic: process.env.ECZAM_APNS_TOPIC || 'com.bluetwinklez.eczam',
    origin: process.env.ECZAM_APNS_SANDBOX === '1' ? 'https://api.sandbox.push.apple.com' : 'https://api.push.apple.com'
  };
}

let sonYetki;
function apnsYetki(a, saniye = Math.floor(Date.now() / 1000)) {
  const imzaGirdileri = `${a.keyId}:${a.teamId}:${a.privateKey}`;
  const kimlik = crypto.createHash('sha256').update(imzaGirdileri).digest('hex');
  if (sonYetki?.kimlik === kimlik && saniye >= sonYetki.saniye && saniye < sonYetki.saniye + 50 * 60) return sonYetki.jwt;
  const kodla = (veri) => Buffer.from(JSON.stringify(veri)).toString('base64url');
  const icerik = kodla({ alg: 'ES256', kid: a.keyId }) + '.' + kodla({ iss: a.teamId, iat: saniye });
  const imza = crypto.sign('sha256', Buffer.from(icerik), { key: a.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
  const jwt = icerik + '.' + imza;
  sonYetki = { kimlik, saniye, jwt };
  return jwt;
}

function apnsGonder(cihaz, icerik, a) {
  const yetki = apnsYetki(a);
  return new Promise((resolve, reject) => {
    const istemci = http2.connect(a.origin);
    istemci.on('error', reject);
    const istek = istemci.request({
      ':method': 'POST',
      ':path': '/3/device/' + cihaz.belirtec,
      authorization: 'bearer ' + yetki,
      'apns-topic': a.topic,
      'apns-push-type': 'alert',
      'apns-priority': '10',
      'content-type': 'application/json'
    });
    let durum;
    const sure = setTimeout(() => istemci.destroy(new Error('APNs zaman aşımı')), 8000);
    sure.unref();
    istemci.once('close', () => clearTimeout(sure));
    istek.on('response', (headers) => { durum = headers[':status']; });
    istek.on('error', (err) => { istemci.close(); reject(err); });
    istek.on('end', () => { istemci.close(); resolve(durum); });
    istek.resume();
    istek.end(JSON.stringify(icerik));
  });
}

function tercihOku(ham, rol) {
  let deger = {};
  try { deger = JSON.parse(ham || '{}') || {}; } catch { /* Bozuk kayit varsayilanlari kullanir. */ }
  return Object.fromEntries(TERCIHLER.map((tur) => [
    tur, (deger[tur] !== false) && (!TURLER[tur].yonetim || ['admin', 'eczaci'].includes(rol))
  ]));
}

// kayit: dokunuşta açılacak kaydın numarası. İçeriğe yalnız tür ve pozitif tam sayı numara eklenir; ad, tutar, belge no
// ya da adres hiçbir zaman eklenmez.
async function pushGonder(tur, { sube, kullanici, kayit, gun = yerelGun(), gonderici, istek, bekle } = {}) {
  const ayarlar = { ios: apnsAyar(), android: fcmAyar() };
  const tip = TURLER[tur];
  if ((!gonderici && !ayarlar.ios && !ayarlar.android) || !tip || process.env.ECZAM_DEMO === '1') return { gonderilen: 0 };
  const platformGonderici = { ios: apnsGonder, android: (c, i, a) => fcmGonder(c, i, a, { istek, bekle }) };
  const cihazlar = db.prepare(
    `SELECT b.*, u.rol, u.push_tercihleri FROM bildirim_cihazlari b
     JOIN kullanicilar u ON u.id = b.kullanici_id
     WHERE u.aktif = 1 AND (? IS NULL OR u.sube_id = ?) AND (? IS NULL OR u.id = ?)`
  ).all(sube ?? null, sube ?? null, kullanici ?? null, kullanici ?? null);
  const icerik = { aps: { alert: { title: tip.baslik, body: tip.mesaj }, sound: 'default' }, tur };
  if (Number.isSafeInteger(kayit) && kayit > 0) icerik.kayit = kayit;
  let gonderilen = 0;
  for (const cihaz of cihazlar) {
    const ayar = ayarlar[cihaz.platform];
    if ((!gonderici && !ayar) || !tercihOku(cihaz.push_tercihleri, cihaz.rol)[tip.tercih || tur]) continue;
    if (tip.gunluk) {
      const { changes } = db.prepare(
        `UPDATE bildirim_cihazlari SET ${tip.gunluk} = ?
         WHERE id = ? AND guncelleme = ? AND ${tip.gunluk} IS NOT ?`
      ).run(gun, cihaz.id, cihaz.guncelleme, gun);
      if (!changes) continue;
    }
    let durum;
    try {
      durum = await (gonderici || platformGonderici[cihaz.platform])(cihaz, icerik, ayar);
    } catch {
      // Provider hatalari ana islemi kesmez; belirtec ve anahtar gunluge yazilmaz.
    }
    if (durum === 200) gonderilen++;
    else if (durum === 410) {
      db.prepare('DELETE FROM bildirim_cihazlari WHERE id = ? AND guncelleme = ?').run(cihaz.id, cihaz.guncelleme);
    } else if (tip.gunluk) {
      db.prepare(`UPDATE bildirim_cihazlari SET ${tip.gunluk} = NULL WHERE id = ? AND guncelleme = ? AND ${tip.gunluk} = ?`)
        .run(cihaz.id, cihaz.guncelleme, gun);
    }
  }
  return { gonderilen };
}

async function zamanliPush(simdi, saat) {
  if (!apnsAyar() && !fcmAyar()) return;
  const [gun, tamSaat] = simdi.toISOString().split('T');
  const yerelSaat = tamSaat.slice(0, 5);
  const { bitisTahminleri } = require('./routes/hatirlatmalar');
  for (const { id: sube } of db.prepare('SELECT id FROM subeler').all()) {
    if (!db.prepare('SELECT 1 FROM bildirim_cihazlari b JOIN kullanicilar u ON u.id=b.kullanici_id WHERE u.sube_id=? AND u.aktif=1 LIMIT 1').get(sube)) continue;
    const dusuk = db.prepare(
      'SELECT i.id FROM ilaclar i LEFT JOIN ilac_stok s ON s.ilac_id=i.id AND s.sube_id=? WHERE COALESCE(s.stok, 0) <= i.kritik_stok LIMIT 2'
    ).all(sube);
    // Tek ürün kritikse dokunuş onu açar; birden çoksa biri seçilmez, bildirim listesi açılır.
    if (dusuk.length) await pushGonder('kritik_stok', { sube, gun, kayit: dusuk.length === 1 ? dusuk[0].id : undefined });
    if (yerelSaat >= saat) await pushGonder('gun_sonu', { sube, gun });
    if (yerelSaat < '09:00') continue;
    const hatirlatma = bitisTahminleri(sube).some((r) => r.kalan_gun <= 3 && r.kalan_gun >= -30 && !r.hatirlatildi);
    if (hatirlatma) await pushGonder('ilac_hatirlatma', { sube, gun });
  }
}

module.exports = { apnsAyar, apnsYetki, TERCIHLER, tercihOku, pushGonder, zamanliPush };
