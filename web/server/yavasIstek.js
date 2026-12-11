const { monitorEventLoopDelay } = require('node:perf_hooks');

const ESIK_MS = 200;
const TAMPON_BOYUTU = 200;
const GECIKME_PENCERESI_NS = 300_000_000_000n;

function yavasIstekOlustur({ saat = process.hrtime.bigint } = {}) {
  const tampon = new Array(TAMPON_BOYUTU);
  const yollar = new Map();
  let sira = 0;
  let adet = 0;
  let nesil = 0;

  const gecikme = monitorEventLoopDelay({ resolution: 20 });
  const gecikmeler = [];
  gecikme.enable();

  function eskiGecikmeleriSil(simdi) {
    while (gecikmeler.length && simdi - gecikmeler[0].zaman >= GECIKME_PENCERESI_NS) {
      gecikmeler.shift();
    }
  }

  // Birer saniyelik maksimumları sakla. Özet, içinde bulunulan saniyenin maksimumunu da içerir.
  setInterval(() => {
    const zaman = saat();
    eskiGecikmeleriSil(zaman);
    gecikmeler.push({ zaman, enUzun: gecikme.max });
    gecikme.reset();
  }, 1000).unref();

  function araKatman(req, res, next) {
    const baslangic = saat();
    const istekNesli = nesil;
    res.once('finish', () => {
      const sure_ms = Number(saat() - baslangic) / 1e6;
      if (sure_ms <= ESIK_MS || istekNesli !== nesil) return;

      // API router'ları sabit adreslere bağlıdır. Express kalıbı gerçek parametreleri içermez.
      // Rotaya ulaşmayan isteklerde istemcinin gönderdiği adrese dönme.
      const kalip = req.route?.path;
      const adres = typeof kalip === 'string' ? (req.baseUrl || '').toLowerCase() + kalip : '';
      const yol = /^\/api(?:\/|$)/.test(adres) ? adres.replace(/\/$/, '') : '/api/:yol';
      const yontem = req.method;
      tampon[sira] = { zaman: new Date().toISOString(), yontem, yol, sure_ms, durum: res.statusCode };
      sira = (sira + 1) % TAMPON_BOYUTU;
      adet = Math.min(adet + 1, TAMPON_BOYUTU);

      const anahtar = `${yontem} ${yol}`;
      let toplam = yollar.get(anahtar);
      if (!toplam) {
        toplam = { yol, yontem, adet: 0, en_uzun_ms: 0, toplam_ms: 0 };
        yollar.set(anahtar, toplam);
      }
      toplam.adet++;
      toplam.en_uzun_ms = Math.max(toplam.en_uzun_ms, sure_ms);
      toplam.toplam_ms += sure_ms;
    });
    next();
  }

  function ozet() {
    eskiGecikmeleriSil(saat());
    return {
      esik_ms: ESIK_MS,
      en_uzun_gecikme_ms: Math.max(gecikme.max, ...gecikmeler.map(({ enUzun }) => enUzun)) / 1e6,
      yollar: [...yollar.values()].sort((a, b) => b.en_uzun_ms - a.en_uzun_ms).slice(0, 30)
        .map(({ toplam_ms, ...yol }) => ({ ...yol, ortalama_ms: toplam_ms / yol.adet })),
      son: Array.from({ length: adet }, (_, i) => tampon[(sira - 1 - i + TAMPON_BOYUTU) % TAMPON_BOYUTU])
    };
  }

  function sifirla() {
    nesil++;
    tampon.fill(undefined);
    yollar.clear();
    sira = adet = 0;
    gecikmeler.length = 0;
    gecikme.reset();
  }

  return { araKatman, ozet, sifirla };
}

module.exports = { yavasIstekOlustur };
