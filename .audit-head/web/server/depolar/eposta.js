const bildirim = require('../bildirim');
const csv = require('./csv');

function epostaMetni(f) {
  const { siparis, kalemler } = f;
  return [
    `Merhaba${siparis.firma_adi ? ' ' + siparis.firma_adi : ''},`,
    '',
    `${siparis.sube_adi} için sipariş #${siparis.id}:`,
    '',
    ...kalemler.map((k) => `${k.barkod || '-'}  ${k.ilac_adi}  x ${k.istenen_adet}`),
    '',
    `Toplam ${kalemler.reduce((t, k) => t + k.istenen_adet, 0)} kutu, ${kalemler.length} kalem.${siparis.notlar ? '\nNot: ' + siparis.notlar : ''}`,
    'Barkod/adet listesi ektedir (CSV).',
    '',
    `İyi çalışmalar${siparis.sube_tel ? ' — ' + siparis.sube_tel : ''}`
  ].join('\n');
}

async function siparisGonder(f, { adres: girdi } = {}) {
  const adres = String(girdi || f.siparis.tedarikci_email || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(adres)) {
    return { durum: 'gecersiz', hata: 'Tedarikçinin geçerli bir e-posta adresi yok' };
  }
  const konu = `Sipariş #${f.siparis.id} — ${f.siparis.sube_adi}`;
  const metin = epostaMetni(f);
  const sonuc = { adres, konu, metin, mailto: `mailto:${encodeURIComponent(adres)}?subject=${encodeURIComponent(konu)}&body=${encodeURIComponent(metin)}` };
  if (!bildirim.smtpYapilandirilmisMi()) return { ...sonuc, durum: 'simule' };
  const dosya = csv.siparisGonder(f);
  await bildirim.getTransporter().sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to: adres,
    subject: konu,
    text: metin,
    attachments: [{ filename: dosya.ad, content: dosya.icerik, contentType: 'text/csv; charset=utf-8' }]
  });
  return { ...sonuc, durum: 'gonderildi' };
}

module.exports = { siparisGonder };
