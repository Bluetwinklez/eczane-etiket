const DAKIKA = 60000;

function sinirYaniti(res, bekle, ek) {
  res.set('Retry-After', String(bekle));
  return res.status(429).json({ error: 'İstek sınırına ulaşıldı. Biraz sonra tekrar deneyin.', ...ek });
}

// Her kullanici ve paylasilan IP icin ayri butce kullanilir.
function sinirlayiciOlustur({ simdi = () => Date.now(), enCokAnahtar = 20000, ipSiniri = 1200, okumaSiniri = 600, yazmaSiniri = 120, yapayZekaSiniri = 10, agirSinir = 20 } = {}) {
  const sayaclar = new Map();
  let pencere;

  function kotaAl(kotalar) {
    const zaman = simdi();
    const dakika = Math.floor(zaman / DAKIKA);
    if (pencere !== dakika) {
      sayaclar.clear();
      pencere = dakika;
    }
    const yeniAnahtarlar = kotalar.filter(([anahtar]) => !sayaclar.has(anahtar)).length;
    if (sayaclar.size + yeniAnahtarlar > enCokAnahtar ||
      kotalar.some(([anahtar, sinir]) => (sayaclar.get(anahtar) || 0) >= sinir)) {
      return Math.ceil((DAKIKA - (zaman % DAKIKA)) / 1000);
    }
    for (const [anahtar] of kotalar) sayaclar.set(anahtar, (sayaclar.get(anahtar) || 0) + 1);
    return 0;
  }

  const sinirlayici = (req, res, next) => {
    const ip = req.ip || req.socket.remoteAddress || 'bilinmiyor';
    const yazma = !['GET', 'HEAD', 'OPTIONS'].includes(req.method);
    const pahali = req.method === 'POST' && /^\/(?:faturalar(?:\/[^/]+\/yeniden-oku)?\/?$|urun-rehberi\/(?:toplu|[^/]+\/olustur)\/?$)/i.test(req.path);
    const kimlik = req.session?.userId ? `kullanici:${req.session.demoSpace || 'yerel'}:${req.session.userId}` : `ip:${ip}`;
    const kotalar = [
      [`genel:${ip}`, ipSiniri],
      [`${yazma ? 'yazma' : 'okuma'}:${kimlik}`, yazma ? yazmaSiniri : okumaSiniri]
    ];
    const disKota = [`yapay-zeka:${kimlik}`, yapayZekaSiniri];
    if (pahali) kotalar.push(disKota);
    // Recete metni eslestirme tum katalogu tarar; art arda cagrilip kasalari yavaslatmasin
    if (req.method === 'POST' && /^\/recete-oku\/?$/i.test(req.path)) kotalar.push([`agir:${kimlik}`, agirSinir]);

    const bekle = kotaAl(kotalar);
    if (bekle) return sinirYaniti(res, bekle);
    if (req.method === 'POST' && /^\/asistan\/?$/i.test(req.path)) {
      // Demo alanı ve kullanıcı anahtarı genel sayaçla aynı giriş bağlamından gelir.
      res.locals.asistanDisKotasiAl = () => kotaAl([disKota]);
    }
    next();
  };
  // Ayni surecte birbirinden bagimsiz sunucular calistiran testler icin: sayaclari bosaltir (sinirlar degismez)
  sinirlayici.sifirla = () => sayaclar.clear();
  return sinirlayici;
}

module.exports = { sinirlayiciOlustur, sinirYaniti };
