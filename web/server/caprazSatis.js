// Capraz satis: tani, etken madde, sikayet ve kronik hastaliga gore eczanenin KATALOGUNDAKI urunlerden oneri.
// Karar destegidir; hazir kurallar genel bilgiden yazildi ve DOGRULANMAMISTIR (eczaci duzeltir, kapatir).
// - Yalnizca katalogda olan ve RECETESIZ urunler onerilir; uydurma urun yoktur.
// - Kacinma kurallari ve etkilesim listesi (etkilesimler) bir urunu "kacinilacak" listesine alir.
const { db } = require('./db');
const { iBicimleri } = require('./aramaMetni');
const { etkilesimleriBul } = require('./etkilesim');
const { etkenSesi } = require('./etkenMadde');
const { oneriEngeli } = require('./geriCagirma');
const { yerelGun } = require('./zaman');

const { SIKAYETLER, KRONIKLER, YAS_GRUPLARI, TETIK_TURLERI, BASLANGIC } = require('./caprazSatisVeri');

const kucuk = (m) => String(m || '').toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim();
const liste = (m) =>
  String(m || '')
    .split(/[,;\n]/)
    .map((x) => x.trim())
    .filter(Boolean);

const URUN_SINIRI = 5;

// Anahtar kelimeyle eslesen katalog urunleri (stokta olan once)
function urunBul(subeId, anahtarlar, { receteliOlsun = false } = {}) {
  const sonuc = new Map();
  const sorgu = db.prepare(
    `SELECT i.id, i.ad, i.etken_madde, i.satis_fiyati, i.receteli, COALESCE(s.stok, 0) AS stok
     FROM ilaclar i LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = ?
     WHERE instr(i.arama_metni, ?) > 0 ${receteliOlsun ? '' : 'AND i.receteli = 0'}
     ORDER BY (COALESCE(s.stok, 0) > 0) DESC, i.ad LIMIT 20`
  );
  for (const a of anahtarlar) {
    const k = kucuk(a);
    if (k.length < 3) continue;
    for (const bicim of iBicimleri(k)) for (const u of sorgu.all(subeId, bicim)) if (!sonuc.has(u.id)) sonuc.set(u.id, u);
  }
  return [...sonuc.values()];
}

function kuralUyar(k, g) {
  if (!k.aktif) return false;
  const yaslar = liste(k.yas_gruplari);
  if (yaslar.length && g.yas_grubu && !yaslar.includes(g.yas_grubu)) return false;
  if (k.cinsiyet && g.cinsiyet && k.cinsiyet !== g.cinsiyet) return false;
  const tetik = liste(k.tetik);
  if (k.tetik_tur === 'tani') return g.tanilar.some((t) => tetik.some((p) => t.startsWith(p.toUpperCase())));
  if (k.tetik_tur === 'etken') return g.etkenler.some((e) => tetik.some((p) => kucuk(p).length >= 3 && (kucuk(e).includes(kucuk(p)) || (etkenSesi(p).length >= 4 && etkenSesi(e).includes(etkenSesi(p))))));
  if (k.tetik_tur === 'sikayet') return g.sikayetler.some((s) => tetik.includes(s));
  if (k.tetik_tur === 'kronik') return g.kronikler.some((s) => tetik.includes(s));
  return false;
}

// g: { tanilar[], etkenler[], ilac_idler[], sikayetler[], kronikler[], yas_grubu, cinsiyet }
function oneriler(subeId, g) {
  const kurallar = db.prepare('SELECT * FROM capraz_satis_kurallari ORDER BY id').all().filter((k) => kuralUyar(k, g));
  const kacinilacak = new Map();
  for (const k of kurallar.filter((x) => x.tur === 'kacinma')) {
    for (const u of urunBul(subeId, liste(k.urun_anahtar), { receteliOlsun: true }).slice(0, 10)) {
      if (!kacinilacak.has(u.id)) kacinilacak.set(u.id, { urun: urunDisari(u), gerekce: k.gerekce, kural_id: k.id, dogrulandi: !!k.dogrulandi });
    }
  }
  const recetede = new Set(g.ilac_idler);
  // Recetedeki etken maddeler etkilesim kontrolu icin sozde urun olarak verilir
  const receteUrunleri = g.etkenler.map((e, i) => ({ id: 'r' + i, ad: e, etken_madde: e, kaynak: 'sepet' }));
  const oneriListesi = [];
  const gorulen = new Set();
  for (const k of kurallar.filter((x) => x.tur === 'oneri')) {
    let n = 0;
    for (const u of urunBul(subeId, liste(k.urun_anahtar))) {
      if (n >= URUN_SINIRI) break;
      if (recetede.has(u.id) || gorulen.has(u.id) || kacinilacak.has(u.id) || oneriEngeli(subeId, u, yerelGun())) continue;
      if (u.etken_madde && receteUrunleri.length) {
        const e = etkilesimleriBul([...receteUrunleri, { id: u.id, ad: u.ad, etken_madde: u.etken_madde, kaynak: 'sepet' }]).etkilesimler.find((x) => x.urun_a === u.ad || x.urun_b === u.ad);
        if (e) {
          kacinilacak.set(u.id, { urun: urunDisari(u), gerekce: `Etkileşim (${e.seviye}): ${e.aciklama}`, kural_id: null, dogrulandi: false });
          continue;
        }
      }
      gorulen.add(u.id);
      oneriListesi.push({ urun: urunDisari(u), gerekce: k.gerekce, kural_id: k.id, dogrulandi: !!k.dogrulandi });
      n++;
    }
  }
  // Recetede ya da sepette zaten olan urun kacinilacak listesinde gosterilmez
  for (const id of recetede) kacinilacak.delete(id);
  return { oneriler: oneriListesi, kacinilacak: [...kacinilacak.values()], uygulanan_kural: kurallar.length };
}

const urunDisari = (u) => ({ id: u.id, ad: u.ad, stok: u.stok, satis_fiyati: u.satis_fiyati, receteli: !!u.receteli });

module.exports = { oneriler, BASLANGIC, SIKAYETLER, KRONIKLER, YAS_GRUPLARI, TETIK_TURLERI, liste };
