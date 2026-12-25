// Bilgisayarin saati geri gittiyse (ornegin biten BIOS pili) satis ve kasa kayitlari yanlis tarihle yazilir.
// Internete sorulmaz: saat, kayitli en yeni satis ve kasa kaydiyla karsilastirilir. Yalnizca uyarir, hicbir seyi engellemez.
const { db } = require('./db');

// Kayit damgalari ve Date.now() UTC'dir: yaz saati gecisi onlari oynatmaz. 2 saatlik pay, saatin elle bir saat
// oynatilmasini ve internetten yapilan kucuk duzeltmeleri uyari saymaz; biten pil saati aylar, yillar geri atar.
const PAY_MS = 2 * 3600000;

// Ucu de dizinle ya da sondan sinirli okur; satis kaydetme yolunda calismaz, ekran acilirken sorulur
const SORGULAR = {
  satis: 'SELECT MAX(tarih) AS t FROM satislar WHERE sube_id = ?',
  kapanis: 'SELECT olusturma_tarihi AS t FROM kasa_kapanislari WHERE sube_id = ? ORDER BY tarih DESC LIMIT 1',
  hareket: 'SELECT MAX(tarih) AS t FROM (SELECT tarih FROM kasa_hareketleri ORDER BY id DESC LIMIT 50)'
};

const damgaMs = (t) => Date.parse(String(t).replace(' ', 'T') + (/(Z|[+-]\d{2}:?\d{2})$/.test(t) ? '' : 'Z'));

// Saat gerideyse { saat_geride: { simdi, son_kayit } }, degilse bos nesne: ekran yanitina eklenir
function saatBilgisi(subeId, simdi = Date.now()) {
  const sonMs = Math.max(0, ...[
    db.prepare(SORGULAR.satis).get(subeId),
    db.prepare(SORGULAR.kapanis).get(subeId),
    db.prepare(SORGULAR.hareket).get()
  ].map((r) => damgaMs(r?.t || '') || 0));
  if (sonMs - simdi <= PAY_MS) return {};
  return { saat_geride: { simdi: new Date(simdi).toISOString(), son_kayit: new Date(sonMs).toISOString() } };
}

module.exports = { saatBilgisi, SORGULAR, PAY_MS };
