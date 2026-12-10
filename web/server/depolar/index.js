const { ayarOku, ayarYaz } = require('../db');
const { sifrele, yedegiAc } = require('../bulutYedek');
const { AYARLAR } = require('../ayarDenetimi');
const eposta = require('./eposta');
const csv = require('./csv');

const anahtar = (id) => 'depo-adaptoru:' + id;
const yerlesik = { eposta, csv };
class DepoHatasi extends Error {}

function ayarOkuDepo(id) {
  try { return JSON.parse(ayarOku(anahtar(id)) || 'null') || { tur: 'eposta' }; }
  catch { return { tur: 'eposta' }; }
}

function ayarla(id, { tur, kimlik = {} }, fabrikalar = {}) {
  if (process.env.ECZAM_DEMO === '1') throw new DepoHatasi('Deneme sürümünde depo ayarı değiştirilemez.');
  if (typeof tur !== 'string' || !/^[a-z][a-z0-9_-]{0,30}$/.test(tur) ||
    !(tur === 'api' || Object.hasOwn(yerlesik, tur) || (Object.hasOwn(fabrikalar, tur) && typeof fabrikalar[tur] === 'function'))) {
    throw new DepoHatasi('Bilinmeyen depo adaptörü');
  }
  if (!kimlik || typeof kimlik !== 'object' || Array.isArray(kimlik) || Object.keys(kimlik).length > 8 ||
    Object.entries(kimlik).some(([k, v]) => !/^[a-z][a-zA-Z0-9_]{0,30}$/.test(k) || typeof v !== 'string' || !/^ECZAM_DEPO_KIMLIK_[A-Z0-9_]{1,60}$/.test(v))) {
    throw new DepoHatasi('Kimlik alanlarına sunucu ortam değişkeninin adını girin.');
  }
  const anaSifre = process.env.ECZAM_DEPO_AYAR_ANAHTARI;
  let sifreli = null;
  if (Object.keys(kimlik).length) {
    if (!AYARLAR.ECZAM_DEPO_AYAR_ANAHTARI.denet((anaSifre || '').trim())) {
      throw new DepoHatasi('Sunucuda depo ayarı şifreleme anahtarı yapılandırılmalı.');
    }
    sifreli = sifrele(JSON.stringify(kimlik), anaSifre).toString('base64');
  }
  ayarYaz(anahtar(id), JSON.stringify({ tur, sifreli }));
}

function adaptor(id, fabrikalar = {}) {
  const ayar = ayarOkuDepo(id);
  if (Object.hasOwn(yerlesik, ayar.tur)) return yerlesik[ayar.tur];
  if (process.env.ECZAM_DEMO === '1' || !Object.hasOwn(fabrikalar, ayar.tur) || typeof fabrikalar[ayar.tur] !== 'function') return null;
  const kimlik = {};
  try {
    if (ayar.sifreli) {
      const adlar = JSON.parse(yedegiAc(Buffer.from(ayar.sifreli, 'base64'), process.env.ECZAM_DEPO_AYAR_ANAHTARI));
      for (const [alan, ad] of Object.entries(adlar)) {
        if (!process.env[ad]) return null;
        kimlik[alan] = process.env[ad];
      }
    }
    return fabrikalar[ayar.tur]({ tedarikciId: id, kimlik });
  } catch {
    return null;
  }
}

function yetenekler(id, fabrikalar) {
  const a = adaptor(id, fabrikalar);
  const ayar = ayarOkuDepo(id);
  return { tur: ayar.tur, kimlik_var: Boolean(ayar.sifreli), fiyat_stok: Boolean(a?.fiyatStokSorgula), durum: Boolean(a?.durumSorgula), gonderim: Boolean(a?.siparisGonder) };
}

module.exports = { eposta, csv, adaptor, ayarla, yetenekler, DepoHatasi };
