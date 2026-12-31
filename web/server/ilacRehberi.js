// Bütün ilaç listesi: programla gelen barkod-ad listesi ile eczanenin yüklediği TİTCK listesinin birleşimi.
// Ad aramaları bellekte, önceden sadeleştirilmiş metinde yapılır; her aramada bütün satırlar yeniden işlenmez.
// Fiyat bu listede yoktur: yalnız eczanenin yüklediği fiyat listesinden (liste_fiyatlari) eklenir.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const { db, ayarOku } = require('./db');
const { trFold } = require('./bankaEkstre');

const DOSYA = path.join(__dirname, 'veri', 'ilac-rehberi.tsv.gz');
const sade = (b) => String(b ?? '').replace(/\D/g, '').replace(/^0(?=\d{13}$)/, '');

let hazir = null; // programla gelen liste: { tarih, satirlar }
function hazirListe() {
  if (hazir) return hazir;
  try {
    const [tarih, ...satirlar] = zlib.gunzipSync(fs.readFileSync(DOSYA)).toString('utf8').split('\n');
    hazir = {
      tarih,
      satirlar: satirlar.map((s) => {
        const i = s.indexOf('\t');
        const ad = s.slice(i + 1);
        return { barkod: s.slice(0, i), ad, atc_kodu: null, atc_adi: null, firma: null, recete_turu: null, durum: null, temel_ilac: 0, kaynak: 'rehber', katli: trFold(ad) };
      })
    };
  } catch (err) {
    console.error('İlaç rehberi okunamadı', err.code || err.message);
    hazir = { tarih: null, satirlar: [] };
  }
  return hazir;
}

let onbellek = null;
function tum() {
  const { n, s } = db.prepare('SELECT COUNT(*) AS n, MAX(rowid) AS s FROM titck_ilaclar').get();
  const surum = `${n}|${s}|${ayarOku('titck_yuklenme') || ''}`;
  if (onbellek?.surum === surum) return onbellek;
  const satirlar = db.prepare('SELECT barkod, ad, atc_kodu, atc_adi, firma, recete_turu, durum, temel_ilac FROM titck_ilaclar').all()
    .map((t) => ({ ...t, kaynak: 'titck', katli: trFold(`${t.ad} ${t.atc_adi || ''} ${t.firma || ''}`) }));
  const barkodla = new Map(satirlar.map((t) => [sade(t.barkod), t]));
  for (const t of hazirListe().satirlar) {
    if (barkodla.has(t.barkod)) continue;
    barkodla.set(t.barkod, t);
    satirlar.push(t);
  }
  onbellek = { surum, satirlar, barkodla };
  return onbellek;
}
const temizle = () => { onbellek = null; };

const bul = (barkod) => tum().barkodla.get(sade(barkod)) || null;
// Fatura satırı için aday havuzu: pasif ürün önerilmez
const adayHavuzu = (parca) => tum().satirlar.filter((t) => (t.durum === null || t.durum === 'aktif') && t.katli.includes(parca));

// Yazılan bütün sözcükler geçmeli; adı yazılanla başlayan önce gelir
function ara(q, { sadeceAktif = false, limit = 40 } = {}) {
  const uygun = (t) => !sadeceAktif || t.durum === null || t.durum === 'aktif';
  const { satirlar } = tum();
  if (/^\d{4,14}$/.test(q)) {
    const barkodlu = satirlar.filter((t) => uygun(t) && sade(t.barkod).startsWith(sade(q)));
    if (barkodlu.length || q.length >= 8) return barkodlu.slice(0, limit);
  }
  if (/^[A-Za-z]\d{2}[A-Za-z0-9]{0,4}$/.test(q)) {
    const kod = q.toUpperCase();
    const atc = satirlar.filter((t) => uygun(t) && t.atc_kodu?.startsWith(kod));
    if (atc.length) return atc.sort((a, b) => a.ad.localeCompare(b.ad, 'tr')).slice(0, limit);
  }
  const sozcukler = trFold(q).split(/\s+/).filter(Boolean);
  if (!sozcukler.length) return [];
  const bulunan = satirlar.filter((t) => uygun(t) && sozcukler.every((s) => t.katli.includes(s)));
  const sira = (t) => (t.katli.startsWith(sozcukler[0]) ? 0 : 1);
  return bulunan.sort((a, b) => sira(a) - sira(b) || (a.katli < b.katli ? -1 : a.katli > b.katli ? 1 : 0)).slice(0, limit);
}

module.exports = { ara, bul, adayHavuzu, temizle, sade, durum: () => ({ toplam: tum().satirlar.length, tarih: hazirListe().tarih }) };
