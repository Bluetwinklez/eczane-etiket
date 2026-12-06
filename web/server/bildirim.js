const nodemailer = require('nodemailer');
const { db } = require('./db');

function smtpYapilandirilmisMi() {
  return Boolean(process.env.SMTP_HOST && process.env.SMTP_USER && process.env.SMTP_PASS);
}

function getTransporter() {
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
  });
}

// ---- SMS ----
// SMS_SAGLAYICI=netgsm  -> NETGSM_KULLANICI, NETGSM_SIFRE, NETGSM_BASLIK (onayli SMS basligi)
// SMS_SAGLAYICI=webhook -> SMS_WEBHOOK_URL (POST {telefon, mesaj}), istege bagli SMS_WEBHOOK_TOKEN (Bearer)
// Sifreler yalnizca ortam degiskenlerinde tutulur; veritabanina ve yedeklere girmez.
let fetchFn = (...a) => fetch(...a);
function smsAyarla(secenek = {}) {
  if (secenek.fetch) fetchFn = secenek.fetch;
}

function smsSaglayici() {
  const s = String(process.env.SMS_SAGLAYICI || '').toLowerCase();
  if (s === 'netgsm' && process.env.NETGSM_KULLANICI && process.env.NETGSM_SIFRE && process.env.NETGSM_BASLIK) return 'netgsm';
  if (s === 'webhook' && /^https:\/\//.test(process.env.SMS_WEBHOOK_URL || '')) return 'webhook';
  return null;
}

// 05xx, +905xx, 905xx -> 5xxxxxxxxx (Turkiye cep telefonu)
function telefonNormallestir(t) {
  const r = String(t || '').replace(/\D/g, '').replace(/^90(?=5\d{9}$)/, '').replace(/^0(?=5\d{9}$)/, '');
  return /^5\d{9}$/.test(r) ? r : null;
}

const NETGSM_HATA = {
  20: 'Mesaj metni hatalı veya çok uzun', 30: 'Kullanıcı adı/şifre hatalı ya da API erişim izni yok',
  40: 'SMS başlığı sistemde tanımlı değil', 50: 'Abone hesabıyla İYS kontrollü gönderim yapılamıyor',
  51: 'İYS marka bilgisi bulunamadı', 70: 'Hatalı sorgu', 80: 'Gönderim sınırı aşıldı', 85: 'Mükerrer gönderim sınırı aşıldı'
};

async function smsGonder(telefon, mesaj) {
  const saglayici = smsSaglayici();
  if (!saglayici) throw new Error('SMS sağlayıcısı ayarlı değil');
  const no = telefonNormallestir(telefon);
  if (!no) throw new Error('Geçerli bir cep telefonu numarası değil');
  const metin = String(mesaj || '').slice(0, 900);
  if (!metin.trim()) throw new Error('Mesaj boş');
  const sinyal = AbortSignal.timeout(15000);
  if (saglayici === 'netgsm' && String(process.env.NETGSM_YONTEM || '').toLowerCase() !== 'get') {
    // Netgsm REST v2 (resmi belge: netgsm.com.tr/dokuman): kullanici adi/sifre Basic baslikta gider,
    // adres satirinda (vekil sunucu ve erisim gunluklerinde) gorunmez.
    const yanit = await fetchFn('https://api.netgsm.com.tr/sms/rest/v2/send', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Basic ' + Buffer.from(`${process.env.NETGSM_KULLANICI}:${process.env.NETGSM_SIFRE}`).toString('base64')
      },
      // encoding TR: Turkce harfler korunur (verilmezse dusurulur); TR kodlamada sinir 883 karakter
      body: JSON.stringify({ msgheader: process.env.NETGSM_BASLIK, encoding: 'TR', messages: [{ msg: metin.slice(0, 880), no }] }),
      signal: sinyal,
      redirect: 'error'
    });
    const govde = String(await yanit.text()).trim();
    let veri = null;
    try {
      veri = JSON.parse(govde);
    } catch {
      veri = null;
    }
    // Yanit JSON degilse eski duz metin bicimi ("00 123") okunur
    const kod = String(veri && veri.code != null ? veri.code : govde.split(/\s+/)[0]);
    if (!['00', '01', '02'].includes(kod)) {
      throw new Error('Netgsm: ' + (NETGSM_HATA[Number(kod)] || 'gönderilemedi (' + (/^\d{1,3}$/.test(kod) ? kod : 'HTTP ' + yanit.status) + ')'));
    }
    return { saglayici, kimlik: (veri && veri.jobid != null ? String(veri.jobid) : govde.split(/\s+/)[1]) || null };
  }
  if (saglayici === 'netgsm') {
    // Eski yontem (NETGSM_YONTEM=get): yalnizca yeni yontem hesabinizda calismazsa kullanin; sifre adres satirinda gider
    const p = new URLSearchParams({
      usercode: process.env.NETGSM_KULLANICI, password: process.env.NETGSM_SIFRE,
      gsmno: no, message: metin, msgheader: process.env.NETGSM_BASLIK, dil: 'TR'
    });
    const yanit = await fetchFn('https://api.netgsm.com.tr/sms/send/get?' + p.toString(), { signal: sinyal, redirect: 'error' });
    const govde = String(await yanit.text()).trim();
    const kod = govde.split(/\s+/)[0];
    if (!yanit.ok || !['00', '01', '02'].includes(kod)) throw new Error('Netgsm: ' + (NETGSM_HATA[Number(kod)] || 'gönderilemedi (' + kod.slice(0, 10) + ')'));
    return { saglayici, kimlik: govde.split(/\s+/)[1] || null };
  }
  const basliklar = { 'Content-Type': 'application/json' };
  if (process.env.SMS_WEBHOOK_TOKEN) basliklar.Authorization = 'Bearer ' + process.env.SMS_WEBHOOK_TOKEN;
  const yanit = await fetchFn(process.env.SMS_WEBHOOK_URL, {
    method: 'POST', headers: basliklar, body: JSON.stringify({ telefon: '+90' + no, mesaj: metin }), signal: sinyal,
    // Yonlendirme izlenmez: erisim anahtari ve musteri telefonu baska adrese gitmesin
    redirect: 'error'
  });
  if (!yanit.ok) throw new Error('SMS servisi hata verdi (HTTP ' + yanit.status + ')');
  return { saglayici, kimlik: null };
}

// Bildirimi kaydeder ve mumkunse gonderir; kaydedilen bildirim satirini doner.
async function bildirimGonder(musteri, kanal, mesaj) {
  const info = db
    .prepare(`INSERT INTO bildirimler (musteri_id, kanal, mesaj, durum) VALUES (?, ?, ?, 'bekliyor')`)
    .run(musteri.id, kanal, mesaj);
  const bildirimId = info.lastInsertRowid;

  if (kanal === 'email' && smtpYapilandirilmisMi() && musteri.email) {
    try {
      await getTransporter().sendMail({
        from: process.env.SMTP_FROM || process.env.SMTP_USER,
        to: musteri.email,
        subject: 'Eczam Programı - Hatırlatma',
        text: mesaj
      });
      db.prepare(`UPDATE bildirimler SET durum='gonderildi' WHERE id=?`).run(bildirimId);
    } catch (err) {
      db.prepare(`UPDATE bildirimler SET durum='hata', hata_mesaji=? WHERE id=?`).run(
        String(err.message).slice(0, 500),
        bildirimId
      );
    }
  } else if (kanal === 'sms' && smsSaglayici() && musteri.telefon) {
    try {
      await smsGonder(musteri.telefon, mesaj);
      db.prepare(`UPDATE bildirimler SET durum='gonderildi' WHERE id=?`).run(bildirimId);
    } catch (err) {
      db.prepare(`UPDATE bildirimler SET durum='hata', hata_mesaji=? WHERE id=?`).run(String(err.message).slice(0, 500), bildirimId);
    }
  } else {
    // SMS saglayicisi ayarlanmamissa (SMS_SAGLAYICI) simule edilir; e-posta icin
    // SMTP ayari yoksa veya musterinin e-posta adresi yoksa da ayni sekilde simule edilir.
    db.prepare(`UPDATE bildirimler SET durum='simule' WHERE id=?`).run(bildirimId);
  }

  return db.prepare('SELECT * FROM bildirimler WHERE id = ?').get(bildirimId);
}

module.exports = { bildirimGonder, smtpYapilandirilmisMi, getTransporter, smsGonder, smsSaglayici, smsAyarla, telefonNormallestir };
