const DAKIKA = 60000;

// Her kullanici ve paylasilan IP icin ayri butce kullanilir.
function sinirlayiciOlustur({ simdi = Date.now, enCokAnahtar = 20000, ipSiniri = 1200, okumaSiniri = 600, yazmaSiniri = 120, yapayZekaSiniri = 10, agirSinir = 20 } = {}) {
  const sayaclar = new Map();
  let pencere;

  const sinirlayici = (req, res, next) => {
    const zaman = simdi();
    const dakika = Math.floor(zaman / DAKIKA);
    if (pencere !== dakika) {
      sayaclar.clear();
      pencere = dakika;
    }
    const ip = req.ip || req.socket.remoteAddress || 'bilinmiyor';
    const yazma = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    const pahali = req.method === 'POST' && /^\/(?:asistan\/?$|faturalar(?:\/[^/]+\/yeniden-oku)?\/?$|urun-rehberi\/(?:toplu|[^/]+\/olustur)\/?$)/i.test(req.path);
    const kimlik = req.session?.userId ? `kullanici:${req.session.demoSpace || 'yerel'}:${req.session.userId}` : `ip:${ip}`;
    const kotalar = [
      [`genel:${ip}`, ipSiniri],
      [`${yazma ? 'yazma' : 'okuma'}:${kimlik}`, yazma ? yazmaSiniri : okumaSiniri]
    ];
    if (pahali) kotalar.push([`yapay-zeka:${kimlik}`, yapayZekaSiniri]);
    // Recete metni eslestirme tum katalogu tarar; art arda cagrilip kasalari yavaslatmasin
    if (req.method === 'POST' && /^\/recete-oku\/?$/i.test(req.path)) kotalar.push([`agir:${kimlik}`, agirSinir]);

    const yeniAnahtarlar = kotalar.filter(([anahtar]) => !sayaclar.has(anahtar)).length;
    if (sayaclar.size + yeniAnahtarlar > enCokAnahtar ||
      kotalar.some(([anahtar, sinir]) => (sayaclar.get(anahtar) || 0) >= sinir)) {
      res.set('Retry-After', String(Math.ceil((DAKIKA - (zaman % DAKIKA)) / 1000)));
      return res.status(429).json({ error: 'İstek sınırına ulaşıldı. Biraz sonra tekrar deneyin.' });
    }
    for (const [anahtar] of kotalar) sayaclar.set(anahtar, (sayaclar.get(anahtar) || 0) + 1);
    next();
  };
  // Ayni surecte birbirinden bagimsiz sunucular calistiran testler icin: sayaclari bosaltir (sinirlar degismez)
  sinirlayici.sifirla = () => sayaclar.clear();
  return sinirlayici;
}

module.exports = { sinirlayiciOlustur };
