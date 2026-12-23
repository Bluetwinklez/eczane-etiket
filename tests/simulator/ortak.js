// Sürücülerin ortak parçaları: komut çalıştırma, bekleme, sayfada kod çalıştırma ve boş ekran denetimi.
'use strict';
const { execFile } = require('node:child_process');
const os = require('node:os');
const zlib = require('node:zlib');

const bekle = (ms) => new Promise((coz) => setTimeout(coz, ms));

function komut(dosya, argumanlar, { sure = 60000, ham = false, girdi } = {}) {
  return new Promise((coz, reddet) => {
    const surec = execFile(dosya, argumanlar, { timeout: sure, maxBuffer: 256 * 1024 * 1024, encoding: ham ? 'buffer' : 'utf8' }, (hata, cikti, hataCikti) => {
      if (hata) reddet(Object.assign(new Error(`${dosya} ${argumanlar.slice(0, 6).join(' ')}: ${String(hataCikti || hata.message).slice(-1500)}`), { cikti: String(cikti) }));
      else coz(cikti);
    });
    if (girdi !== undefined) surec.stdin.end(girdi);
  });
}

async function kosulBekle(ad, dene, { sure = 20000, aralik = 300 } = {}) {
  const son = Date.now() + sure;
  let hata;
  while (Date.now() < son) {
    try {
      const deger = await dene();
      if (deger) return deger;
      hata = null;
    } catch (e) {
      if (e.kesin) throw e; // sonuç belli: beklemeye gerek yok
      hata = e;
    }
    await bekle(aralik);
  }
  throw new Error(`Beklenen olmadı (${Math.round(sure / 1000)} sn): ${ad}${hata ? ' · ' + hata.message : ''}`);
}

// Söz (Promise) dönen kod: sonuç sayfada saklanır ve yoklanır; iki platformun hata ayıklayıcısında da aynı çalışır.
let sira = 0;
async function esZamansiz(surucu, govde, sure = 20000) {
  const no = `s${++sira}`;
  await surucu.degerlendir(`(() => { const k = globalThis.__simSonuc ||= {}; (async () => { ${govde} })().then((v) => { k.${no} = { v: v ?? null }; }, (e) => { k.${no} = { hata: String(e && e.message || e) }; }); return true; })()`);
  const sonuc = await kosulBekle('sayfadaki iş', () => surucu.degerlendir(`globalThis.__simSonuc?.${no} || null`), { sure });
  if (sonuc.hata) throw new Error(sonuc.hata);
  return sonuc.v;
}

// Telefon gibi: sunucuya 127.0.0.1 (güvenli bağlam sayılır) değil, bilgisayarın yerel ağ adresiyle bağlanılır.
const agAdresi = () => Object.values(os.networkInterfaces()).flat().find((a) => a.family === 'IPv4' && !a.internal && /^(10|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(a.address))?.address;

// PNG'nin en sık renginin payı (0-1). Durum çubuğu ve alt gezinme dışarıda kalsın diye orta %70 ölçülür.
function tekRenkPayi(png) {
  let konum = 8;
  let genislik; let yukseklik; let bit; let tur;
  const parcalar = [];
  while (konum < png.length) {
    const boy = png.readUInt32BE(konum);
    const ad = png.toString('latin1', konum + 4, konum + 8);
    const veri = png.subarray(konum + 8, konum + 8 + boy);
    if (ad === 'IHDR') { genislik = veri.readUInt32BE(0); yukseklik = veri.readUInt32BE(4); bit = veri[8]; tur = veri[9]; if (veri[12]) return null; }
    if (ad === 'IDAT') parcalar.push(veri);
    konum += boy + 12;
  }
  const kanal = { 0: 1, 2: 3, 4: 2, 6: 4 }[tur];
  if (!kanal || ![8, 16].includes(bit)) return null;
  const piksel = kanal * bit / 8;
  const satirBoyu = genislik * piksel;
  const ham = zlib.inflateSync(Buffer.concat(parcalar));
  const onceki = Buffer.alloc(satirBoyu);
  const sayac = new Map();
  let toplam = 0;
  for (let y = 0; y < yukseklik; y++) {
    const bas = y * (satirBoyu + 1);
    const suzgec = ham[bas];
    const satir = ham.subarray(bas + 1, bas + 1 + satirBoyu);
    for (let x = 0; x < satirBoyu; x++) {
      const sol = x >= piksel ? satir[x - piksel] : 0;
      const ust = onceki[x];
      const solUst = x >= piksel ? onceki[x - piksel] : 0;
      let ek = 0;
      if (suzgec === 1) ek = sol;
      else if (suzgec === 2) ek = ust;
      else if (suzgec === 3) ek = (sol + ust) >> 1;
      else if (suzgec === 4) {
        const p = sol + ust - solUst;
        const a = Math.abs(p - sol); const b = Math.abs(p - ust); const c = Math.abs(p - solUst);
        ek = a <= b && a <= c ? sol : b <= c ? ust : solUst;
      }
      satir[x] = (satir[x] + ek) & 255;
    }
    satir.copy(onceki);
    if (y < yukseklik * 0.12 || y > yukseklik * 0.82 || y % 4) continue;
    for (let x = 0; x < genislik; x += 4) {
      const i = x * piksel;
      const renk = kanal < 3 ? satir[i] : (satir[i] << 16) | (satir[i + bit / 8] << 8) | satir[i + bit / 4];
      sayac.set(renk, (sayac.get(renk) || 0) + 1);
      toplam++;
    }
  }
  return toplam ? Math.max(...sayac.values()) / toplam : null;
}

module.exports = { agAdresi, bekle, komut, kosulBekle, esZamansiz, tekRenkPayi };
