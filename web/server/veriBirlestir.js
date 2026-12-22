// Veri taşımada kaynak tabloları anahtar sütunla birleştirme (ürün + stok + barkod + fiyat gibi).
// İşçide çalışır (agirIs.js, hafif yol): veritabanına dokunmaz, yalnız verilen satırlarla iş görür.
const { hucreOkuyucu, sayiSutunuMu, sayiOku, sutunSayiStili } = require('./veriTurleri');

const EN_COK_ADAY_SUTUN = 15;
const ORNEK_SAYISI = 500;
const sade = (s) => String(s ?? '').toLocaleLowerCase('tr-TR').normalize('NFD').replace(/\p{M}/gu, '').replace(/ı/g, 'i').replace(/[^a-z0-9]/g, '');
const ANAHTAR_AD = /(?:id|kod|kodu|no|ref|key|guid|barkod|barcode|sira|index|recno)$|^(?:id|kod|kart|barkod)/;
// Kaynak adından tablo adı: "ECZANE › dbo.STOK" -> "stok"
const tabloAdi = (kaynak) => sade(String(kaynak || '').split('›').pop().trim().split('.').pop());

// Anahtar karşılaştırması: harf büyüklüğü ve kenar boşluğu fark etmez. Yanlardan biri sayı sütunuysa
// öbür yandaki "00012" de 12 sayılır; iki yan da metinse baştaki sıfır anlamlıdır.
function anahtarOkuyucu(tablo, sutun, sifirsiz) {
  const oku = hucreOkuyucu(tablo);
  return (satir) => {
    const v = oku(satir, sutun);
    if (v === null || v === undefined) return '';
    const s = String(v).trim().toLocaleUpperCase('tr-TR');
    return sifirsiz && /^0+\d+$/.test(s) ? s.replace(/^0+(?=\d)/, '') : s;
  };
}
const sayiYanli = (a, i, b, j) => [[a, i], [b, j]].some(([t, k]) => sayiSutunuMu(t, k) || t.satirlar.slice(0, 50).some((s) => typeof s[k] === 'number'));

// Olası anahtar çiftleri: ad benzerliği + ana tablodaki değerlerin ek tabloda bulunma oranı
function anahtarOner({ ana, ek }) {
  const adlar = (t) => t.basliklar.map(sade);
  const anaAd = adlar(ana);
  const ekAd = adlar(ek);
  const adaylar = (l, obur) => l.map((ad, i) => ({ ad, i })).filter((x) => x.ad && (ANAHTAR_AD.test(x.ad) || obur.includes(x.ad)))
    .sort((a, b) => ANAHTAR_AD.test(b.ad) - ANAHTAR_AD.test(a.ad)).slice(0, EN_COK_ADAY_SUTUN);
  const anaTablo = tabloAdi(ana.kaynak).replace(/(?:kart|lar|ler)$/, '');
  const adim = Math.max(1, Math.floor(ana.satirlar.length / ORNEK_SAYISI));
  const ornek = ana.satirlar.filter((_, i) => i % adim === 0).slice(0, ORNEK_SAYISI);
  const sonuc = [];
  for (const e of adaylar(ekAd, anaAd)) {
    const kumeler = new Map();
    for (const a of adaylar(anaAd, ekAd)) {
      const sifirsiz = sayiYanli(ana, a.i, ek, e.i);
      if (!kumeler.has(sifirsiz)) kumeler.set(sifirsiz, new Set(ek.satirlar.map(anahtarOkuyucu(ek, e.i, sifirsiz)).filter(Boolean)));
      const kume = kumeler.get(sifirsiz);
      const degerler = ornek.map(anahtarOkuyucu(ana, a.i, sifirsiz)).filter(Boolean);
      if (!degerler.length || !kume.size) continue;
      const eslesen = degerler.filter((d) => kume.has(d));
      const oran = eslesen.length / ornek.length;
      if (!oran) continue;
      const tekil = new Set(degerler).size / degerler.length;
      let puan = oran * 60 + tekil * 25;
      // Barkod gibi uzun değerler rastlantıyla tutmaz: ek tablo ürünlerin yalnız bir bölümünü içerse de bağdır
      if (eslesen.length >= 3 && eslesen.every((d) => d.length >= 8)) puan += 20;
      if (a.ad === e.ad) puan += a.ad === 'id' ? -50 : 40; // iki tablonun kendi sıra numarası (ID = ID) bağ değildir
      else if (/^(?:id|kod|kodu|no|sira|ref)$/.test(a.ad) && e.ad.length > a.ad.length && (e.ad.endsWith(a.ad) || /(?:id|kod|kodu|no|ref)$/.test(e.ad))) {
        puan += 20 + (anaTablo.length > 2 && e.ad.startsWith(anaTablo.slice(0, 4)) ? 20 : 0);
      } else if (e.ad === 'id') puan -= 40;
      sonuc.push({ sutun: a.i, ek_sutun: e.i, baslik: ana.basliklar[a.i], ek_baslik: ek.basliklar[e.i], oran: Math.round(oran * 100), puan });
    }
  }
  sonuc.sort((x, y) => y.puan - x.puan);
  return sonuc.filter((x) => x.puan >= 40).slice(0, 5).map((x) => ({ sutun: x.sutun, ek_sutun: x.ek_sutun, baslik: x.baslik, ek_baslik: x.ek_baslik, oran: x.oran }));
}

const dolu = (v) => v !== null && v !== undefined && String(v).trim() !== '';
const hucreBayti = (h) => 16 + (typeof h === 'string' ? 2 * h.length : 8);

// Ana tablonun her satırı korunur (sol birleştirme). ekler: [{ tablo, sutun, ek_sutun, topla: [sütun], reddet: [sütun] }]
// Birden çok ek satır eşleşirse: topla sütunları toplanır, reddet sütunları okunamaz bırakılır, kalanlarda ilk dolu değer alınır.
function birlestir({ ana, ekler, enCokBayt }) {
  let satirlar = ana.satirlar.map((s) => ana.basliklar.map((_, i) => s[i] ?? null));
  const basliklar = [...ana.basliklar];
  const turler = ana.basliklar.map((_, i) => ana.turler?.[i] || '');
  const ekSutunlar = [];
  let bayt = 0;
  for (const s of satirlar) {
    bayt += 16;
    for (const h of s) bayt += hucreBayti(h);
  }
  const bilgi = [];
  for (const { tablo: ek, sutun, ek_sutun: ekSutun, topla = [], reddet = [] } of ekler) {
    const sifirsiz = sayiYanli(ana, sutun, ek, ekSutun);
    const ekAnahtar = anahtarOkuyucu(ek, ekSutun, sifirsiz);
    const oku = hucreOkuyucu(ek);
    const dizin = new Map();
    let anahtarsiz = 0;
    for (const s of ek.satirlar) {
      const k = ekAnahtar(s);
      if (!k) { anahtarsiz++; continue; }
      const l = dizin.get(k);
      if (l) l.push(s);
      else dizin.set(k, [s]);
    }
    const sutunlar = ek.basliklar.map((_, i) => i).filter((i) => i !== ekSutun);
    const stil = new Map(topla.map((i) => [i, sayiSutunuMu(ek, i) ? null : sutunSayiStili(ek.satirlar, i)]));
    const birlesik = (l, i) => {
      if (l.length === 1) return oku(l[0], i) ?? null;
      const degerler = l.map((s) => oku(s, i)).filter(dolu);
      if (!degerler.length) return null;
      if (reddet.includes(i)) return `${degerler.length} ayrı değer`;
      if (!topla.includes(i)) return degerler[0];
      let toplam = 0;
      for (const v of degerler) {
        const n = sayiOku(v, { sutunStili: stil.get(i) }).deger;
        if (n === null) return String(v); // okunamayan parça toplamı bozar; aktarıcı satırı bildirir
        toplam += Math.round(n * 10000);
      }
      return toplam / 10000;
    };
    const kullanilan = new Set();
    const gorulen = new Set();
    const b = { eslesen: 0, eslesmeyen: 0, cok: 0, ana_tekrar: 0, kullanilmayan: 0, ek_satir: ek.satirlar.length, topla: topla.filter((i) => i !== ekSutun).map((i) => ek.basliklar[i]) };
    const anaAnahtar = anahtarOkuyucu(ana, sutun, sifirsiz);
    const onbellek = new Map(); // aynı anahtarlı ana satırlar için toplam bir kez hesaplanır
    satirlar = satirlar.map((s) => {
      const k = anaAnahtar(s);
      const l = k ? dizin.get(k) : null;
      if (!l) b.eslesmeyen++;
      else {
        b.eslesen++;
        if (l.length > 1) b.cok++;
        if (gorulen.has(k)) b.ana_tekrar++;
        gorulen.add(k);
        kullanilan.add(k);
        if (!onbellek.has(k)) onbellek.set(k, sutunlar.map((i) => birlesik(l, i)));
      }
      const eklenen = l ? onbellek.get(k) : sutunlar.map(() => null);
      for (const h of eklenen) bayt += hucreBayti(h);
      if (bayt > enCokBayt) throw new Error('Birleşen tablo bellek sınırını aşıyor. Daha az tablo ekleyin ya da listeleri eski programdan tek dosya olarak alın.');
      return s.concat(eklenen);
    });
    b.kullanilmayan = anahtarsiz;
    for (const [k, l] of dizin) if (!kullanilan.has(k)) b.kullanilmayan += l.length;
    const ad = String(ek.kaynak || 'ek tablo').split('›').pop().trim();
    for (const i of sutunlar) {
      const cakisan = basliklar.includes(ek.basliklar[i]);
      ekSutunlar.push({ ek: bilgi.length, sutun: i, cakisan });
      basliklar.push(cakisan ? `${ek.basliklar[i]} (${ad})` : ek.basliklar[i]);
      turler.push(ek.turler?.[i] || '');
    }
    bilgi.push(b);
  }
  return { basliklar, turler, satirlar, ek_sutunlar: ekSutunlar, bilgi };
}

module.exports = { anahtarOner, birlestir };
