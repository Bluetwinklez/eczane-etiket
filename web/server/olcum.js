const { performance } = require('node:perf_hooks');

function olcumOlustur(saat = () => performance.now()) {
  const rotalar = new Map();
  const yavasIstekler = [];

  function araKatman(req, res, next) {
    const baslangic = saat();
    res.once('finish', () => {
      if (/^text\/event-stream\b/i.test(res.getHeader('Content-Type') || '')) return;
      // Router kökleri app.js'te sabit ASCII yollardır. Parametre için Express'in kalıbını kullan.
      const kalip = req.route?.path;
      const kok = (req.baseUrl || '').toLowerCase();
      const rota = typeof kalip === 'string' ? (kok + kalip).replace(/\/$/, '') : '(eşleşmedi)';
      const yontem = req.method;
      const anahtar = yontem + ' ' + rota;
      const sureMs = saat() - baslangic;
      let kayit = rotalar.get(anahtar);
      if (!kayit) {
        kayit = { yontem, rota, istekSayisi: 0, toplamSureMs: 0, enUzunSureMs: 0 };
        rotalar.set(anahtar, kayit);
      }
      kayit.istekSayisi++;
      kayit.toplamSureMs += sureMs;
      kayit.enUzunSureMs = Math.max(kayit.enUzunSureMs, sureMs);
      if (sureMs > 500) {
        yavasIstekler.unshift({ zaman: new Date().toISOString(), yontem, rota, sureMs, durumKodu: res.statusCode });
        if (yavasIstekler.length > 50) yavasIstekler.pop();
      }
    });
    next();
  }

  function ozet() {
    return {
      rotalar: Array.from(rotalar.values(), (r) => ({ ...r, ortalamaSureMs: r.toplamSureMs / r.istekSayisi }))
        .sort((a, b) => b.ortalamaSureMs - a.ortalamaSureMs).slice(0, 20),
      yavasIstekler: yavasIstekler.slice()
    };
  }
  return { araKatman, ozet };
}

module.exports = { olcumOlustur };
