// "Bağlantıyı sına": SGK'ya adım adım ulaşır ve hangi adımda durduğunu söyler. Reçete, satış ya da stok yazmaz.
const net = require('node:net');
const os = require('node:os');
const tls = require('node:tls');
const dns = require('node:dns/promises');
const X = require('./xml');
const T = require('./medulaTakip');
const medula = require('./medula');
const { anlat, hataTuru } = require('./medulaHata');
const { yerelGun } = require('../zaman');

const ADIMLAR = [['ayar', 'Ayarlar'], ['internet', 'İnternet'], ['ulasim', 'SGK sunucusuna ulaşma'], ['sertifika', 'Güvenli bağlantı (sertifika)'], ['kimlik', 'Kullanıcı adı, şifre ve eczane yetkisi'], ['yanit', 'SGK yanıtının okunması']];
const SURE = 10000;
const SAAT_SINIRI = 5; // dakika

const baglan = (ac) => new Promise((coz, reddet) => {
  const s = ac();
  const son = (is, v) => { s.destroy(); is(v); };
  s.setTimeout(SURE, () => son(reddet, Object.assign(new Error('zaman aşımı'), { code: 'ETIMEDOUT' })));
  s.once('error', (e) => son(reddet, e));
  s.once(ac.olay, () => son(coz));
});
const olayli = (olay, ac) => Object.assign(ac, { olay });
let ag = {
  agVar: () => Object.values(os.networkInterfaces()).flat().some((a) => a && !a.internal),
  coz: (ad) => dns.lookup(ad),
  tcp: (host, port) => baglan(olayli('connect', () => net.connect({ host, port }))),
  tls: (host, port) => baglan(olayli('secureConnect', () => tls.connect({ host, port, ...(net.isIP(host) ? {} : { servername: host }) })))
};
const ayarla = (yeni) => { ag = { ...ag, ...yeni }; };

async function sina(subeId) {
  return medula.kilitle(subeId, 'sinama', async () => {
    const adimlar = ADIMLAR.map(([kod, ad]) => ({ kod, ad, durum: 'bekliyor', aciklama: null }));
    const yaz = (kod, durum, aciklama = null) => Object.assign(adimlar.find((a) => a.kod === kod), { durum, aciklama });
    const uyarilar = [];
    const bitir = (tur, adim, ek = {}) => {
      const sonuc = { zaman: new Date().toISOString(), basarili: !tur, adim, tur, ...(tur && anlat(tur)), adimlar, uyarilar, ...ek };
      T.takipYaz(subeId, { son_sinama: { zaman: sonuc.zaman, basarili: sonuc.basarili, adim, tur, adimlar: adimlar.map(({ kod, durum }) => ({ kod, durum })) } });
      return sonuc;
    };
    const dur = (adim, err, ek) => {
      const tur = T.hata(subeId, err, { adim });
      yaz(adim, 'hata', anlat(tur).baslik);
      return bitir(tur, adim, ek);
    };
    const agHatasi = (err, bicim) => Object.assign(new X.KamuHatasi('Servise ulaşılamadı', null, 'baglanti'), { ag: err.code || null, ...(bicim && { bicim }) });

    const d = medula.durum(subeId);
    if (['kapali', 'deneme'].includes(d.mod) || d.takip.eksik_ayar.length) {
      const neden = d.mod === 'deneme' ? "Deneme modunda SGK'ya bağlanılmaz. Sınamak için test ya da canlı bağlantıyı seçin." : 'Eksik: ' + d.takip.eksik_ayar.join(', ');
      yaz('ayar', 'hata', neden);
      return bitir('ayar', 'ayar');
    }
    yaz('ayar', 'tamam');

    const adres = new URL(medula.ADRESLER[d.mod]);
    const port = Number(adres.port) || (adres.protocol === 'https:' ? 443 : 80);
    if (!ag.agVar()) return dur('internet', agHatasi({ code: 'ENETDOWN' }));
    try {
      await ag.coz(adres.hostname);
    } catch (err) {
      // SGK adı çözülemedi: başka bir ad da çözülemiyorsa sorun internettedir (yalnız ad sorgusu, istek gönderilmez)
      const internet = await ag.coz('github.com').then(() => true, () => false);
      if (internet) yaz('internet', 'tamam');
      return dur(internet ? 'ulasim' : 'internet', internet ? agHatasi(err) : agHatasi({ code: 'ENETDOWN' }));
    }
    yaz('internet', 'tamam');
    try {
      await ag.tcp(adres.hostname, port);
    } catch (err) {
      return dur('ulasim', agHatasi(err));
    }
    yaz('ulasim', 'tamam');
    if (adres.protocol === 'https:') {
      try {
        await ag.tls(adres.hostname, port);
      } catch (err) {
        // El sıkışma ortasında kopma da güvenli bağlantı adımının sorunudur
        return dur('sertifika', agHatasi(err));
      }
    }
    yaz('sertifika', 'tamam');

    const bilgi = {};
    const saatUyarisi = () => {
      if (Math.abs(bilgi.saat_farki || 0) >= SAAT_SINIRI) uyarilar.push(`Bu bilgisayarın saati SGK sunucusundan ${Math.abs(bilgi.saat_farki)} dakika ${bilgi.saat_farki > 0 ? 'ileri' : 'geri'}. Windows saat ayarını düzeltin.`);
    };
    try {
      const veri = await medula.gunlukReceteler(subeId, yerelGun(), { bilgi, tekrar: 0, sure: 20000 });
      saatUyarisi();
      T.basari(subeId, { yapi: veri.yapi });
      yaz('kimlik', 'tamam');
      yaz('yanit', 'tamam', `Bugün için ${veri.receteler.length} reçete okundu. Hiçbiri kaydedilmedi.`);
      return bitir(null, 'yanit', { okunan: veri.receteler.length });
    } catch (err) {
      saatUyarisi();
      const tur = hataTuru(err);
      const adim = ['kimlik', 'tesis', 'servis'].includes(tur) ? 'kimlik' : ['sertifika', 'saat'].includes(tur) ? 'sertifika' : ['dns', 'internet', 'baglanti'].includes(tur) ? 'ulasim' : 'yanit';
      if (adim === 'yanit') yaz('kimlik', 'belirsiz', 'SGK şifre hakkında bir şey söylemedi');
      return dur(adim, err, { sgk_mesaji: err.servis_mesaji || null });
    }
  });
}

module.exports = { sina, ayarla, ADIMLAR };
