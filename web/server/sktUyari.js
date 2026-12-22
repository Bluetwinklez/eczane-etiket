// Mal kabulde ve fatura onayında kısa miat uyarısı. Sınır şube başına ay olarak ayarlanır; 0 yazılırsa yalnız geçmiş SKT uyarılır.
const { ayarOku, ayarYaz } = require('./db');
const { yerelGun, gecerliGun } = require('./zaman');

const VARSAYILAN_AY = 6;
const EN_COK_AY = 60;
const anahtar = (subeId) => `mal_kabul_skt_ay:${subeId}`;
const ayGecerli = (n) => Number.isInteger(n) && n >= 0 && n <= EN_COK_AY;

function ayOku(subeId) {
  const ham = ayarOku(anahtar(subeId));
  const n = ham === null || ham === undefined || ham === '' ? NaN : Number(ham);
  return ayGecerli(n) ? n : VARSAYILAN_AY;
}

const ayYaz = (subeId, ay) => ayarYaz(anahtar(subeId), String(ay));

// Takvim ayı eklenir; ayın olmayan günü ayın son gününe çekilir (31 Ağustos + 6 ay = 28/29 Şubat)
function ayEkle(gun, ay) {
  const [y, m, g] = gun.split('-').map(Number);
  const son = new Date(Date.UTC(y, m - 1 + ay + 1, 0));
  son.setUTCDate(Math.min(g, son.getUTCDate()));
  return son.toISOString().slice(0, 10);
}

// 'gecmis' | 'yakin' | null
function sktDurumu(skt, ay, bugun = yerelGun()) {
  if (typeof skt !== 'string' || !gecerliGun(skt)) return null;
  if (skt < bugun) return 'gecmis';
  return ay > 0 && skt < ayEkle(bugun, ay) ? 'yakin' : null;
}

module.exports = { VARSAYILAN_AY, EN_COK_AY, ayGecerli, ayOku, ayYaz, ayEkle, sktDurumu };
