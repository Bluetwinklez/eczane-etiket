// Gun sonu ozeti: gunun cirosu, kar, kasa kirilimi, en cok satanlar ve dikkat gerektiren isler.
// Ayarlanan saatte e-postayla gonderilir (SMTP ayarli degilse "simule" olarak kaydedilir).
const { ciroFisleri, ciroKalemleri } = require('./netCiro');
const { db, ayarOku, ayarYaz } = require('./db');
const { arkaIs } = require('./yazmaKilidi');
const { yerelSimdi, yerelGunUtcBaslangic, yerelGunUtcAraligi, sqlSaatFarki } = require('./zaman');
const { smtpYapilandirilmisMi } = require('./bildirim');

const AYAR = 'gun_sonu_eposta';
const VARSAYILAN = { aktif: false, adres: '', saat: '21:00', son_gonderim: null, son_durum: null };
const y2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const tl = (n) => `${(y2(n) || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL`;
const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function ayarlariOku() {
  const { nesneOku, tipliBirlestir } = require('./ayarJson');
  return tipliBirlestir(VARSAYILAN, nesneOku(ayarOku(AYAR)), { saat: (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v) });
}
function ayarlariYaz(yeni) {
  const a = { ...ayarlariOku(), ...yeni };
  ayarYaz(AYAR, JSON.stringify(a));
  return a;
}

function ozetOlustur(subeId, tarih) {
  // Dongusel bagimliligi onlemek icin route modulleri burada yuklenir
  const { ozetHesapla, kasaHesapla } = require('./routes/muhasebe');
  const { bildirimOgeleri } = require('./routes/bildirimMerkezi');
  const sube = db.prepare('SELECT id, ad FROM subeler WHERE id = ?').get(subeId) || { id: subeId, ad: '' };
  const m = ozetHesapla(subeId, tarih, tarih);
  const kasa = kasaHesapla(subeId, tarih, tarih).find((r) => r.tarih === tarih) || {};
  // Kasa kapanış ekranındaki beklenen nakit (giriş-çıkış ve devir dahil). Kör kapanış yalnız kasiyerden saklar; bu özeti yönetici alır
  const beklenenNakit = require('./routes/kasaKapanislari').devirliNakit(subeId, tarih, kasa.beklenen_nakit);
  const dunBas = yerelGunUtcBaslangic(tarih, -1);
  const { bas: gunBas, bit: gunBit } = yerelGunUtcAraligi(tarih);
  // İşaretli ISO yılları SQLite'ın dört haneli zaman damgalarıyla sıralanamaz.
  const dizinli = !dunBas.startsWith('-') && !gunBit.startsWith('+');
  const dunde = (t) => `${t}.sube_id = ? AND ${dizinli ? `${t}.tarih >= ? AND ${t}.tarih < ?` : `date(${t}.tarih, ?) = date(?, '-1 day')`}`;
  const gunde = (t) => `${t}.sube_id = ? AND ${dizinli ? `${t}.tarih >= ? AND ${t}.tarih < ?` : `date(${t}.tarih, ?) = ?`}`;
  const dunParametreleri = [subeId, ...(dizinli ? [dunBas, gunBas] : [sqlSaatFarki(), tarih])];
  const gunParametreleri = [subeId, ...(dizinli ? [gunBas, gunBit] : [sqlSaatFarki(), tarih])];
  const dun = db
    .prepare(`SELECT COALESCE(SUM(ciro), 0) AS ciro FROM (${ciroFisleri(dunde('sa'), dunde('i'))})`)
    .get(...dunParametreleri, ...dunParametreleri).ciro;
  const enCok = db
    .prepare(
      `SELECT MAX(ilac_adi) AS ad, SUM(adet) AS adet, ROUND(SUM(ciro), 2) AS tutar FROM (${ciroKalemleri(gunde('sa'), gunde('i'))})
       GROUP BY ilac_id HAVING SUM(adet) > 0 ORDER BY adet DESC, tutar DESC LIMIT 5`
    )
    .all(...gunParametreleri, ...gunParametreleri);
  const { ogeler: dikkat } = bildirimOgeleri({ sube_id: subeId, rol: 'admin' }, { yalnizUyarilar: true });
  return {
    tarih,
    sube: sube.ad,
    satis_adedi: m.satis_adedi,
    brut_hasilat: m.brut_hasilat,
    iade_tutari: m.iade_tutari,
    net_hasilat: m.net_hasilat,
    brut_kar: m.brut_kar,
    brut_marj: m.brut_marj,
    giderler: m.isletme_giderleri,
    net_kar: m.net_kar,
    maliyeti_eksik: m.maliyeti_eksik,
    dun_ciro: y2(dun),
    kasa: { nakit: y2(kasa.nakit), kart: y2(kasa.kart), sgk: y2(kasa.sgk), veresiye: y2(kasa.veresiye), veresiye_nakit_iade: y2(kasa.veresiye_nakit_iade), tahsilat: y2(kasa.tahsilat), tahsilat_havale: y2(kasa.tahsilat_havale), tahsilat_cek: y2(kasa.tahsilat_cek), beklenen_nakit: beklenenNakit },
    en_cok_satanlar: enCok,
    dikkat: dikkat.map(({ baslik, sayi, seviye }) => ({ baslik, sayi, seviye }))
  };
}

function epostaIcerigi(o) {
  const tarihTr = o.tarih.split('-').reverse().join('.');
  const degisim = o.dun_ciro > 0 ? Math.round(((o.net_hasilat - o.dun_ciro) / o.dun_ciro) * 1000) / 10 : null;
  const konu = `Eczam gün sonu ${tarihTr}${o.sube ? ' · ' + o.sube : ''}: ${tl(o.net_hasilat)} hasılat, ${o.satis_adedi} satış`;
  const eksik = o.maliyeti_eksik ? `Maliyeti eksik ${o.maliyeti_eksik} satış kâra katılmadı` : '';
  const satirlar = [
    `${o.sube || 'Eczane'} — ${tarihTr} gün sonu özeti`,
    '',
    `Satış: ${o.satis_adedi} adet`,
    `Satış tutarı: ${tl(o.brut_hasilat)}  ·  İade: ${tl(o.iade_tutari)}`,
    `Net hasılat (ciro): ${tl(o.net_hasilat)}${degisim != null ? ` (düne göre ${degisim > 0 ? '+' : ''}${degisim.toLocaleString('tr-TR')}%)` : ''}`,
    `Brüt kâr: ${tl(o.brut_kar)} (%${o.brut_marj.toLocaleString('tr-TR')})  ·  Gider: ${tl(o.giderler)}  ·  Net kâr: ${tl(o.net_kar)}`,
    ...(eksik ? [eksik] : []),
    `Kasa: nakit (giriş-çıkış hariç) ${tl(o.kasa.nakit)}, kart ${tl(o.kasa.kart)}, SGK ${tl(o.kasa.sgk)}, veresiye ${tl(o.kasa.veresiye)}${o.kasa.veresiye_nakit_iade ? ' (iadede verilen nakit dahil)' : ''}, tahsilat ${tl(o.kasa.tahsilat)}${o.kasa.tahsilat_havale ? ` (havale/EFT ${tl(o.kasa.tahsilat_havale)}, kasaya girmez)` : ''}${o.kasa.tahsilat_cek ? ` (çek/senet ${tl(o.kasa.tahsilat_cek)}, kasaya girmez)` : ''}`,
    `Çekmecede beklenen nakit: ${tl(o.kasa.beklenen_nakit)}`,
    '',
    'En çok satanlar:',
    ...(o.en_cok_satanlar.length ? o.en_cok_satanlar.map((u, i) => `  ${i + 1}. ${u.ad} — ${u.adet} adet`) : ['  (satış yok)']),
    '',
    'Dikkat gerektirenler:',
    ...(o.dikkat.length ? o.dikkat.map((d) => `  • ${d.baslik}: ${d.sayi}`) : ['  Her şey yolunda.'])
  ];
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#111">
    <h2 style="margin:0 0 4px">${esc(o.sube || 'Eczane')} — ${esc(tarihTr)}</h2>
    <p style="margin:0 0 12px;color:#555">Gün sonu özeti</p>
    <table cellpadding="6" style="border-collapse:collapse">
      <tr><td>Satış</td><td><b>${o.satis_adedi}</b></td></tr>
      <tr><td>Satış tutarı</td><td>${esc(tl(o.brut_hasilat))}</td></tr>
      <tr><td>İade</td><td>${esc(tl(o.iade_tutari))}</td></tr>
      <tr><td>Net hasılat (ciro)</td><td><b>${esc(tl(o.net_hasilat))}</b>${degisim != null ? ` <span style="color:${degisim >= 0 ? '#187a34' : '#b42318'}">(düne göre ${degisim > 0 ? '+' : ''}${esc(degisim.toLocaleString('tr-TR'))}%)</span>` : ''}</td></tr>
      <tr><td>Brüt kâr</td><td>${esc(tl(o.brut_kar))} (%${esc(o.brut_marj.toLocaleString('tr-TR'))})</td></tr>
      <tr><td>Gider / Net kâr</td><td>${esc(tl(o.giderler))} / <b>${esc(tl(o.net_kar))}</b>${eksik ? `<br>${esc(eksik)}` : ''}</td></tr>
      <tr><td>Kasa</td><td>Nakit (giriş-çıkış hariç) ${esc(tl(o.kasa.nakit))} · Kart ${esc(tl(o.kasa.kart))} · SGK ${esc(tl(o.kasa.sgk))} · Veresiye ${esc(tl(o.kasa.veresiye))}${o.kasa.veresiye_nakit_iade ? ' (iadede verilen nakit dahil)' : ''}${o.kasa.tahsilat_havale ? ` · Havale/EFT tahsilat ${esc(tl(o.kasa.tahsilat_havale))}` : ''}${o.kasa.tahsilat_cek ? ` · Çek/senet tahsilat ${esc(tl(o.kasa.tahsilat_cek))}` : ''}</td></tr>
      <tr><td>Çekmecede beklenen nakit</td><td><b>${esc(tl(o.kasa.beklenen_nakit))}</b></td></tr>
    </table>
    <h3>En çok satanlar</h3>
    <ol>${o.en_cok_satanlar.map((u) => `<li>${esc(u.ad)} — ${u.adet} adet</li>`).join('') || '<li>Satış yok</li>'}</ol>
    <h3>Dikkat gerektirenler</h3>
    <ul>${o.dikkat.map((d) => `<li style="color:${d.seviye === 'danger' ? '#b42318' : '#8a5a00'}">${esc(d.baslik)}: <b>${d.sayi}</b></li>`).join('') || '<li>Her şey yolunda.</li>'}</ul>
  </div>`;
  return { konu, metin: satirlar.join('\n'), html };
}

async function gonder(adres, icerik, transporter) {
  if (!adres) return { durum: 'hata', mesaj: 'E-posta adresi girilmemiş' };
  if (!transporter && !smtpYapilandirilmisMi()) return { durum: 'simule', mesaj: 'SMTP ayarlı değil; e-posta gönderilmedi (önizleme sistemde görülebilir)' };
  try {
    const t =
      transporter ||
      require('nodemailer').createTransport({
        host: process.env.SMTP_HOST,
        port: Number(process.env.SMTP_PORT) || 587,
        secure: process.env.SMTP_SECURE === 'true',
        auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
      });
    await t.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER || 'eczam@localhost', to: adres, subject: icerik.konu, text: icerik.metin, html: icerik.html, attachments: icerik.ekler });
    return { durum: 'gonderildi' };
  } catch (err) {
    return { durum: 'hata', mesaj: String(err.message).slice(0, 300) };
  }
}

// Ayarlanan saat geldiyse ve bugun gonderilmediyse her sube icin gonderir
async function zamaniGeldiyseGonder(simdi = yerelSimdi(), transporter) {
  const a = ayarlariOku();
  if (!a.aktif || !a.adres) return null;
  const bugun = simdi.toISOString().slice(0, 10);
  const saat = simdi.toISOString().slice(11, 16);
  if (a.son_gonderim === bugun || saat < a.saat) return null;
  const sonuclar = [];
  for (const s of db.prepare('SELECT id FROM subeler ORDER BY id').all()) {
    sonuclar.push(await gonder(a.adres, epostaIcerigi(ozetOlustur(s.id, bugun)), transporter));
  }
  const durum = sonuclar.every((r) => r.durum === 'gonderildi') ? 'gonderildi' : sonuclar.find((r) => r.durum !== 'gonderildi').durum;
  ayarlariYaz({ son_gonderim: bugun, son_durum: durum });
  return sonuclar;
}

function gunSonuZamanlayiciBaslat() {
  const epostaAcik = process.env.ECZANEM_GUN_SONU !== '0';
  const push = require('./push');
  if (!epostaAcik && !push.apnsAyar() && !require('./fcm').fcmAyar()) return null;
  const z = setInterval(() => {
    const simdi = yerelSimdi();
    if (epostaAcik) arkaIs(() => zamaniGeldiyseGonder(simdi)).catch((err) => console.error('Gün sonu özeti gönderilemedi:', err.message));
    arkaIs(() => push.zamanliPush(simdi, ayarlariOku().saat)).catch(() => console.error('Zamanlı telefon bildirimi gönderilemedi'));
  }, 5 * 60 * 1000);
  z.unref();
  return z;
}

module.exports = { ayarlariOku, ayarlariYaz, ozetOlustur, epostaIcerigi, gonder, zamaniGeldiyseGonder, gunSonuZamanlayiciBaslat };
