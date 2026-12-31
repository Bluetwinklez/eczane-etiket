const { db } = require('./db');
const { yerelGun } = require('./zaman');

const { iBicimleri, urunMetniKosulu, sqlTurkceKucuk } = require('./aramaMetni');

const SIRALAR = {
  ad: 'i.ad COLLATE NOCASE, i.id',
  ad_ters: 'i.ad COLLATE NOCASE DESC, i.id',
  fiyat: 'i.satis_fiyati, i.id',
  fiyat_ters: 'i.satis_fiyati DESC, i.id',
  stok: 'stok, i.id',
  stok_ters: 'stok DESC, i.id',
  skt: 'en_yakin_skt IS NULL, en_yakin_skt, i.id',
  oncelik: 'miadi_dolmus DESC, (stok <= i.kritik_stok) DESC, miadi_yaklasan DESC, i.ad COLLATE NOCASE, i.id'
};

const STOK_FILTRELERI = ['kritik', 'miadi_yaklasan', 'miadi_dolmus', 'soguk_raf', 'stok_disi'];

function sayiAl(deger, varsayilan, enAz, enCok) {
  const sayi = Number(deger);
  return Number.isSafeInteger(sayi) ? Math.max(enAz, Math.min(enCok, sayi)) : varsayilan;
}

// Trigram dizini (db.js: ilac_arama_fts) seçici aramada bütün kataloğu taramaz. 1–2 karakterlik aramalar,
// dizini olmayan yan bağlantılar ve FTS_ESIK'ten çok ürüne uyan geniş aramalar instr() yolunda kalır:
// geniş aramada ad sırasıyla ilk sayfa zaten erken dolar, dizinden binlerce satır toplamak daha yavaştır.
const FTS_ESIK = 1000;
const ftsIfadesi = (aranan) => iBicimleri(aranan).map((a) => `"${a.replaceAll('"', '""')}"`).join(' OR ');
function ftsKullanilir(aranan) {
  // NUL karakteri FTS sorgu metnini keser; o arama da eski yoldan yapılır.
  if ([...aranan].length < 3 || aranan.includes('\u0000')) return false;
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'ilac_arama_fts'").get()) return false;
  return db.prepare('SELECT COUNT(*) AS n FROM (SELECT 1 FROM ilac_arama_fts WHERE ilac_arama_fts MATCH ? LIMIT ?)')
    .get(ftsIfadesi(aranan), FTS_ESIK + 1).n <= FTS_ESIK;
}

function katalogSayfasi(sube, sorgu, rol, toplamIste = true) {
  const q = typeof sorgu.q === 'string' ? sorgu.q.trim().slice(0, 120) : '';
  const limit = sayiAl(sorgu.limit, 100, 1, 100);
  const offset = sayiAl(sorgu.offset, 0, 0, Number.MAX_SAFE_INTEGER);
  const stok = sube
    ? 'COALESCE((SELECT s.stok FROM ilac_stok s WHERE s.ilac_id=i.id AND s.sube_id=?),0)'
    : 'COALESCE((SELECT SUM(s.stok) FROM ilac_stok s WHERE s.ilac_id=i.id),0)';
  const parti = `p.ilac_id=i.id AND p.miktar>0${sube ? ' AND p.sube_id=?' : ''}`;
  const subeParametre = sube ? [sube] : [];
  const kosullar = [];
  const params = [];
  if (typeof sorgu.idler === 'string') {
    const idler = sorgu.idler.split(',').slice(0, 100).map(Number).filter(id => Number.isSafeInteger(id) && id > 0);
    kosullar.push(idler.length ? `i.id IN (${idler.map(() => '?').join(',')})` : '0');
    params.push(...idler);
  }
  if (sorgu.id != null) {
    kosullar.push('i.id=?');
    params.push(sayiAl(sorgu.id, 0, 0, Number.MAX_SAFE_INTEGER));
  }
  if (typeof sorgu.barkod === 'string') {
    if (sorgu.barkod.length <= 100) {
      kosullar.push('i.barkod=?');
      params.push(sorgu.barkod);
    } else {
      kosullar.push('0');
    }
  }
  if (q) {
    const aranan = q.toLocaleLowerCase('tr-TR');
    const raf = `${sqlTurkceKucuk('i.raf_konumu')}=?`;
    if (ftsKullanilir(aranan)) {
      // 3+ karakterde trigram eşleşmesi instr() ile aynı alt dize kümesidir; sıra ORDER BY ile aynı kalır.
      kosullar.push(`(i.id IN (SELECT rowid FROM ilac_arama_fts WHERE ilac_arama_fts MATCH ?) OR ${raf})`);
      params.push(ftsIfadesi(aranan), aranan);
    } else {
      const ad = urunMetniKosulu('i.arama_metni', aranan);
      kosullar.push(`(${ad.sql} OR ${raf})`);
      params.push(...ad.degerler, aranan);
    }
  }
  if (typeof sorgu.urun_tipi === 'string' && sorgu.urun_tipi) {
    kosullar.push('i.urun_tipi=?');
    params.push(sorgu.urun_tipi);
  }
  for (const alan of ['kategori', 'raf_konumu']) {
    if (typeof sorgu[alan] === 'string' && sorgu[alan]) {
      kosullar.push(`i.${alan}=?`);
      params.push(sorgu[alan]);
    }
  }
  if (sorgu.hizli === '1') kosullar.push('i.hizli_tus=1');
  if (sorgu.filtre === 'recetesiz') kosullar.push('i.receteli=0');
  if (sorgu.filtre === 'skt') {
    kosullar.push(`EXISTS(SELECT 1 FROM ilac_partileri p WHERE ${parti} AND p.skt<=?)`);
    params.push(...subeParametre, yerelGun(30));
  }
  if (sorgu.degisen_gun !== undefined) {
    kosullar.push("EXISTS(SELECT 1 FROM fiyat_gecmisi f WHERE f.ilac_id=i.id AND f.tarih>=datetime('now', ?))");
    params.push(`-${sayiAl(sorgu.degisen_gun, 7, 1, 365)} days`);
  }
  const stokOzeti = sorgu.stok_ozeti === '1';
  const bugun = yerelGun();
  const durumlar = {
    kritik: [`${stok}<=i.kritik_stok`, subeParametre],
    stokta: [`${stok}>0`, subeParametre],
    stok_disi: [`${stok}<=0`, subeParametre],
    miadi_yaklasan: [`EXISTS(SELECT 1 FROM ilac_partileri p WHERE ${parti} AND p.skt BETWEEN ? AND ?)`,
      [...subeParametre, bugun, yerelGun(90)]],
    miadi_dolmus: [`EXISTS(SELECT 1 FROM ilac_partileri p WHERE ${parti} AND p.skt < ?)`,
      [...subeParametre, bugun]],
    soguk_raf: [`(${sqlTurkceKucuk('i.kategori')} = 'soğuk zincir' OR instr(${sqlTurkceKucuk('i.raf_konumu')}, 'buzdolabı') > 0)`, []]
  };
  let ozet;
  if (stokOzeti) {
    const sayaclar = STOK_FILTRELERI.map((alan) => `COUNT(*) FILTER (WHERE ${durumlar[alan][0]}) AS ${alan}`);
    const deger = rol === 'kasiyer' ? '' : `, ROUND(COALESCE(SUM(${stok} * i.alis_fiyati), 0), 2) AS stok_degeri`;
    ozet = db.prepare(`SELECT COUNT(*) AS toplam, ${sayaclar.join(', ')}, COALESCE(SUM(${stok}), 0) AS kutu${deger}
      FROM ilaclar i ${kosullar.length ? 'WHERE ' + kosullar.join(' AND ') : ''}`)
      .get(...STOK_FILTRELERI.flatMap((alan) => durumlar[alan][1]), ...subeParametre, ...(deger ? subeParametre : []), ...params);
  }
  if (typeof sorgu.filtre === 'string' && Object.hasOwn(durumlar, sorgu.filtre)) {
    const [kosul, degerler] = durumlar[sorgu.filtre];
    kosullar.push(kosul);
    params.push(...degerler);
  }
  const where = kosullar.length ? 'WHERE ' + kosullar.join(' AND ') : '';
  const sirala = typeof sorgu.sirala === 'string' && Object.hasOwn(SIRALAR, sorgu.sirala) &&
    (sorgu.sirala !== 'oncelik' || stokOzeti) ? SIRALAR[sorgu.sirala] : SIRALAR.ad;
  const fiyatGunu = sayiAl(sorgu.fiyat_gun, 0, 0, 365);
  const fiyatAlan = fiyatGunu ? ", EXISTS(SELECT 1 FROM fiyat_gecmisi f WHERE f.ilac_id=i.id AND f.tarih>=datetime('now', ?)) AS fiyat_degisti" : '';
  const durumAlanlari = stokOzeti ? ['miadi_dolmus', 'miadi_yaklasan', 'soguk_raf'] : [];
  const satirlar = db.prepare(
    `SELECT i.*, ${stok} AS stok,
            (SELECT MIN(p.skt) FROM ilac_partileri p WHERE ${parti}) AS en_yakin_skt,
            (SELECT COUNT(*) FROM ilac_partileri p WHERE ${parti}) AS aktif_parti_sayisi${fiyatAlan}
            ${durumAlanlari.map((alan) => `, CASE WHEN ${durumlar[alan][0]} THEN 1 ELSE 0 END AS ${alan}`).join('')}
     FROM ilaclar i ${where} ORDER BY ${sirala} LIMIT ? OFFSET ?`
  ).all(...subeParametre, ...subeParametre, ...subeParametre, ...(fiyatGunu ? [`-${fiyatGunu} days`] : []),
    ...durumAlanlari.flatMap((alan) => durumlar[alan][1]), ...params, limit, offset);
  for (const satir of satirlar) {
    delete satir.arama_metni;
    if (rol === 'kasiyer') delete satir.alis_fiyati;
  }
  const toplam = toplamIste ? db.prepare(`SELECT COUNT(*) AS n FROM ilaclar i ${where}`).get(...params).n : null;
  return { satirlar, toplam, ...(stokOzeti ? { stok_ozeti: ozet } : {}) };
}

module.exports = { katalogSayfasi };
