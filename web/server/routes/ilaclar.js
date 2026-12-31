const { yerelGun, gecerliGun } = require('../zaman');
const express = require('express');
const { servisYaniti, yanitla } = require('../servis');
const { db, ayarOku } = require('../db');
const { katalogSayfasi } = require('../katalog');
const { tutarliSayfa, sayfaBilgisi, aramaMetni } = require('../sayfalama');
const { sqlTurkceKucuk, urunMetniKosulu } = require('../aramaMetni');
const { csvTamponu } = require('../export');
const { kurus } = require('../veriTurleri');
const agirIs = require('../agirIs');
const { requireRole } = require('../auth');
const { URUN_TIPLERI, RECETE_TURLERI, URUN_SINIRLARI } = require('../sabitler');
const { partiGiris, partiCikis, partiMiktariniKontrolEt, partiDokumuneDon, FEFO_SIRASI } = require('../partiler');
const GC = require('../geriCagirma');
const { karekodCoz } = require('../karekod');
const { seriDurumu } = require('../its');
const { maddeleriAyir } = require('../etkilesim');
const { satirlariCoz, SABLON, urunEsleyiciOlustur } = require('../csvIceAktar');
const { urunAnalizi } = require('../stokAnaliz');

// "Amoksisilin + Klavulanik asit" -> "amoksisilin, klavulanik asit"
function etkenMaddeNormallestir(deger) {
  const maddeler = maddeleriAyir(deger);
  return maddeler.length ? maddeler.join(', ') : null;
}

// Bos birakilirsa takip edilmez; 1-365 gun arasi tam sayi olmali
function kutuGunOku(deger) {
  if (deger === undefined || deger === null || deger === '') return null;
  const n = Number(deger);
  return Number.isInteger(n) && n >= 1 && n <= 365 ? n : NaN;
}

// Ilacin gerektirdigi ozel recete: bos/beyaz = normal
function receteTuruOku(deger) {
  if (deger === undefined || deger === null || deger === '' || deger === 'beyaz') return null;
  return Object.prototype.hasOwnProperty.call(RECETE_TURLERI, deger) ? deger : NaN;
}

function urunTipiGecerliMi(tip) {
  return tip === undefined || tip === null || tip === '' || Object.prototype.hasOwnProperty.call(URUN_TIPLERI, tip);
}

const { degisenAlanlar } = require('../kayitCakismasi');
const router = express.Router();

function resolveSubeId(req, queryValue) {
  if (req.user.rol === 'admin') {
    if (queryValue === 'all') return null;
    const secilen = typeof queryValue === 'string' ? Number(queryValue) : 0;
    if (Number.isSafeInteger(secilen) && secilen > 0) return secilen;
  }
  // Yalnızca yöneticinin açık "all" seçimi şube toplamlarını açar.
  return req.user.sube_id || -1;
}

// en_yakin_skt: elde stogu kalan partiler arasindaki en yakin son kullanma tarihi
function ilacWithStok(subeId) {
  if (subeId) {
    return db
      .prepare(
        `SELECT i.*, COALESCE(s.stok, 0) AS stok,
                (SELECT MIN(p.skt) FROM ilac_partileri p
                  WHERE p.ilac_id = i.id AND p.sube_id = ? AND p.miktar > 0) AS en_yakin_skt,
                (SELECT COUNT(*) FROM ilac_partileri p
                  WHERE p.ilac_id = i.id AND p.sube_id = ? AND p.miktar > 0) AS aktif_parti_sayisi
         FROM ilaclar i
         LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = ?
         ORDER BY i.ad`
      )
      .all(subeId, subeId, subeId);
  }
  return db
    .prepare(
      `SELECT i.*, COALESCE(SUM(s.stok), 0) AS stok,
              (SELECT MIN(p.skt) FROM ilac_partileri p WHERE p.ilac_id = i.id AND p.miktar > 0) AS en_yakin_skt,
              (SELECT COUNT(*) FROM ilac_partileri p WHERE p.ilac_id = i.id AND p.miktar > 0) AS aktif_parti_sayisi
       FROM ilaclar i
       LEFT JOIN ilac_stok s ON s.ilac_id = i.id
       GROUP BY i.id
       ORDER BY i.ad`
    )
    .all();
}

const CSV_SUTUNLAR = [
  { alan: 'ad', baslik: 'Ad' },
  { alan: 'barkod', baslik: 'Barkod' },
  { alan: 'kategori', baslik: 'Kategori' },
  { alan: 'uretici', baslik: 'Üretici' },
  { alan: 'etken_madde', baslik: 'Etken Madde' },
  { alan: 'receteli', baslik: 'Reçeteli' },
  { alan: 'raf_konumu', baslik: 'Raf' },
  { alan: 'stok', baslik: 'Stok' },
  { alan: 'kritik_stok', baslik: 'Kritik Stok' },
  { alan: 'alis_fiyati', baslik: 'Alış Fiyatı' },
  { alan: 'satis_fiyati', baslik: 'Satış Fiyatı' },
  { alan: 'en_yakin_skt', baslik: 'En Yakın SKT' }
];

function katalogGecisLinki(req, subeId, urunTipi) {
  const params = new URLSearchParams({ limit: '100', offset: '0' });
  if (typeof urunTipi === 'string' && urunTipi) params.set('urun_tipi', urunTipi);
  if (req.user.rol === 'admin' && req.query.sube_id && (subeId === null || subeId > 0)) {
    params.set('sube_id', subeId === null ? 'all' : String(subeId));
  }
  return `</api/ilaclar/ara?${params}>; rel="successor-version"`;
}

function ilacTamListe(baglanti, { subeId = null, urunTipi = '', rol = '' } = {}) {
  if (urunTipi && typeof urunTipi !== 'string') return { govde: '[]', toplam: 0 };
  const filtre = urunTipi ? ' WHERE i.urun_tipi = ?' : '';
  const rows = subeId
    ? baglanti
      .prepare(
        `WITH parti_ozet AS (
           SELECT ilac_id, MIN(skt) AS en_yakin_skt, COUNT(*) AS aktif_parti_sayisi
           FROM ilac_partileri
           WHERE sube_id = ? AND miktar > 0
           GROUP BY ilac_id
         )
         SELECT i.*, COALESCE(s.stok, 0) AS stok,
                p.en_yakin_skt AS en_yakin_skt,
                COALESCE(p.aktif_parti_sayisi, 0) AS aktif_parti_sayisi
         FROM ilaclar i
         LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = ?
         LEFT JOIN parti_ozet p ON p.ilac_id = i.id${filtre}
         ORDER BY i.ad, i.id`
      )
      .all(...(urunTipi ? [subeId, subeId, urunTipi] : [subeId, subeId]))
    : baglanti
      .prepare(
        `WITH stok_ozet AS (
           SELECT ilac_id, SUM(stok) AS stok
           FROM ilac_stok
           GROUP BY ilac_id
         ),
         parti_ozet AS (
           SELECT ilac_id, MIN(skt) AS en_yakin_skt, COUNT(*) AS aktif_parti_sayisi
           FROM ilac_partileri
           WHERE miktar > 0
           GROUP BY ilac_id
         )
         SELECT i.*, COALESCE(s.stok, 0) AS stok,
                p.en_yakin_skt AS en_yakin_skt,
                COALESCE(p.aktif_parti_sayisi, 0) AS aktif_parti_sayisi
         FROM ilaclar i
         LEFT JOIN stok_ozet s ON s.ilac_id = i.id
         LEFT JOIN parti_ozet p ON p.ilac_id = i.id${filtre}
         ORDER BY i.ad, i.id`
      )
      .all(...(urunTipi ? [urunTipi] : []));
  for (const row of rows) {
    delete row.arama_metni;
    if (rol === 'kasiyer') delete row.alis_fiyati;
  }
  return { govde: JSON.stringify(rows), toplam: rows.length };
}

// Fiyatlar dosyaya kuruşa yuvarlanarak yazılır: üç haneli "8.333" geri okunurken binlik mi ondalık mı anlaşılmaz
function* kurusluFiyatlar(satirlar) {
  const yuvarla = (f) => (typeof f === 'number' ? kurus(f) / 100 : f);
  for (const r of satirlar) yield { ...r, alis_fiyati: yuvarla(r.alis_fiyati), satis_fiyati: yuvarla(r.satis_fiyati) };
}

function ilacCsv(baglanti, { subeId }) {
  const satirlar = baglanti.prepare(
    `WITH parti_skt AS (
       SELECT ilac_id, MIN(skt) AS en_yakin_skt
       FROM ilac_partileri
       WHERE sube_id = ? AND miktar > 0
       GROUP BY ilac_id
     )
     SELECT i.ad, i.barkod, i.kategori, i.uretici, i.etken_madde,
            CASE WHEN i.receteli NOT IN (0, '') THEN 'Evet' ELSE 'Hayır' END AS receteli,
            i.raf_konumu, COALESCE(s.stok, 0) AS stok, i.kritik_stok,
            i.alis_fiyati, i.satis_fiyati, p.en_yakin_skt
     FROM ilaclar i
     LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = ?
     LEFT JOIN parti_skt p ON p.ilac_id = i.id
     ORDER BY i.ad, i.id`
  ).iterate(subeId, subeId);
  return csvTamponu(kurusluFiyatlar(satirlar), CSV_SUTUNLAR, { ayracKoru: true });
}

function korSayimAktifMi(req) {
  if (!req?.user || ['admin', 'eczaci'].includes(req.user.rol)) return false;
  return Boolean(db.prepare("SELECT 1 FROM sayimlar WHERE sube_id = ? AND durum = 'acik' LIMIT 1").get(req.user.sube_id));
}

function korSatirlariTemizle(satirlar) {
  for (const r of satirlar) {
    delete r.stok;
    delete r.alis_fiyati;
  }
  return satirlar;
}

router.get('/', async (req, res, next) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const kor = korSayimAktifMi(req);
  if (req.query.sayfali === '1') {
    const yanit = katalogYaniti(req, subeId);
    if (kor) korSatirlariTemizle(yanit.satirlar);
    return res.json(yanit);
  }
  if (['q', 'limit', 'offset', 'sirala', 'filtre', 'hizli'].some(alan => req.query[alan] !== undefined)) {
    const sonuc = katalogSayfasi(subeId, req.query, req.user.rol, req.query.limit !== undefined);
    if (kor) korSatirlariTemizle(sonuc.satirlar);
    if (sonuc.toplam !== null) res.set('X-Toplam', String(sonuc.toplam));
    return res.json(sonuc.satirlar);
  }
  const iptal = new AbortController();
  const baglantiKapandi = () => {
    if (!res.writableEnded) iptal.abort();
  };
  res.once('close', baglantiKapandi);
  try {
    const urunTipi = req.query.urun_tipi;
    const veri = { subeId, urunTipi, rol: req.user.rol };
    const kucuk = !db.prepare('SELECT 1 FROM ilaclar LIMIT 1 OFFSET 64').get() &&
      !db.prepare('SELECT 1 FROM ilac_partileri LIMIT 1 OFFSET 512').get() &&
      (subeId || !db.prepare('SELECT 1 FROM ilac_stok LIMIT 1 OFFSET 512').get());
    const { govde, toplam } = kucuk ? ilacTamListe(db, veri)
      : await agirIs.calistir('ilacTamListe', veri, { signal: iptal.signal });
    if (res.writableEnded || iptal.signal.aborted) return;
    res.set('Deprecation', 'true');
    res.set('Link', katalogGecisLinki(req, subeId, urunTipi));
    res.set('X-Katalog-Gecis', 'tumu=1');
    res.set('X-Toplam', String(toplam));
    if (kor) return res.json(korSatirlariTemizle(JSON.parse(govde)));
    return res.type('json').send(govde);
  } catch (err) {
    if (iptal.signal.aborted || err.code === 'ABORT_ERR') return;
    return next(err);
  } finally {
    res.off('close', baglantiKapandi);
  }
});

function katalogKimligi(subeId) {
  const { sira } = subeId
    ? db.prepare('SELECT MAX(sira) AS sira FROM katalog_degisiklikleri WHERE sube_id IS NULL OR sube_id = ?').get(subeId)
    : db.prepare('SELECT MAX(sira) AS sira FROM katalog_degisiklikleri').get();
  return [ayarOku('katalog_seri'), sira, subeId];
}

function katalogYaniti(req, subeId) {
  const sayfa = tutarliSayfa(req.query, () => {
    const alanlar = ['q', 'sirala', 'filtre', 'urun_tipi', 'hizli', 'id', 'idler', 'barkod', 'degisen_gun',
      'kategori', 'raf_konumu', 'stok_ozeti'];
    const kimlik = [katalogKimligi(subeId), alanlar.map((alan) => req.query[alan])];
    if (['skt', 'miadi_yaklasan', 'miadi_dolmus'].includes(req.query.filtre) ||
        req.query.sirala === 'skt' || req.query.sirala === 'oncelik') {
      const kaynak = 'SELECT id, ilac_id, skt FROM ilac_partileri WHERE miktar > 0';
      const partiler = subeId
        ? db.prepare(kaynak + ' AND sube_id = ? ORDER BY id').all(subeId)
        : db.prepare(kaynak + ' ORDER BY id').all();
      kimlik.push(yerelGun(), partiler);
    }
    return kimlik;
  });
  return { ...katalogSayfasi(subeId, { ...req.query, ...sayfa }, req.user.rol), ...sayfaBilgisi(sayfa) };
}

router.get('/ara', (req, res) => {
  const yanit = katalogYaniti(req, resolveSubeId(req, req.query.sube_id));
  if (korSayimAktifMi(req)) korSatirlariTemizle(yanit.satirlar);
  res.json(yanit);
});

function katalogOzeti(sube, sktOrnek = false) {
  const stok = sube
    ? 'SELECT stok FROM ilac_stok WHERE ilac_id = i.id AND sube_id = ?'
    : 'SELECT SUM(stok) FROM ilac_stok WHERE ilac_id = i.id';
  const { toplam, kritik_stok } = db.prepare(`
    SELECT COUNT(*) AS toplam, COUNT(*) FILTER (
      WHERE COALESCE((${stok}), 0) <= i.kritik_stok
    ) AS kritik_stok FROM ilaclar i`
  ).get(...(sube ? [sube] : []));
  const { kaynak, params, bugun } = sktUyariSorgusu(sube);
  const { n: skt_yaklasan } = db.prepare('SELECT COUNT(*) AS n ' + kaynak).get(...params);
  const sonuc = { toplam, kritik_stok, skt_yaklasan };
  if (sktOrnek) {
    const row = db.prepare(SKT_UYARI_ALANLARI + kaynak + SKT_UYARI_SIRASI + ' LIMIT 1').get(...params);
    sonuc.skt_ornek = row ? sktDurumu(row, bugun) : null;
    const miat = sktUyariSorgusu(sube, 90);
    sonuc.miadi_yaklasan = db.prepare('SELECT COUNT(DISTINCT i.id) AS n ' + miat.kaynak + ' AND p.skt >= ?')
      .get(...miat.params, miat.bugun).n;
    const dolmus = db.prepare(SKT_UYARI_ALANLARI + kaynak + ' AND p.skt < ?' + SKT_UYARI_SIRASI + ' LIMIT 1')
      .all(...params, bugun);
    const yaklasan = db.prepare(SKT_UYARI_ALANLARI + miat.kaynak + ' AND p.skt >= ?' + SKT_UYARI_SIRASI + ' LIMIT 2')
      .all(...miat.params, miat.bugun);
    sonuc.miat_ornekleri = [...dolmus, ...yaklasan].map((r) => sktDurumu(r, miat.bugun));
    sonuc.kritik_ornekler = kritik_stok
      ? katalogSayfasi(sube, { filtre: 'kritik', sirala: 'stok', limit: 2 }, 'kasiyer', false).satirlar
        .map(({ id, ad, stok, kritik_stok }) => ({ id, ad, stok, kritik_stok }))
      : [];
  }
  return sonuc;
}

router.get('/ozet', (req, res) => {
  const ozet = katalogOzeti(resolveSubeId(req, req.query.sube_id), req.query.skt_ornek === '1');
  if (korSayimAktifMi(req)) {
    ozet.kritik_stok = null;
    if (Array.isArray(ozet.kritik_ornekler)) {
      ozet.kritik_ornekler = ozet.kritik_ornekler.map(({ id, ad, kritik_stok }) => ({ id, ad, kritik_stok }));
    }
  }
  res.json(ozet);
});

router.get('/filtreler', (req, res) => {
  if (req.query.alan === 'raf_konumu') {
    return res.json(db.prepare("SELECT DISTINCT raf_konumu FROM ilaclar WHERE raf_konumu <> '' ORDER BY raf_konumu")
      .all().map(row => row.raf_konumu));
  }
  if (req.query.alan === 'etken_madde') {
    const rows = db.prepare("SELECT DISTINCT etken_madde FROM ilaclar WHERE etken_madde IS NOT NULL").all();
    return res.json([...new Set(rows.flatMap(row => row.etken_madde.split(',').map(x => x.trim()).filter(Boolean)))].sort());
  }
  res.json(db.prepare("SELECT DISTINCT kategori FROM ilaclar WHERE kategori IS NOT NULL AND kategori != '' ORDER BY kategori")
    .all().map(row => row.kategori));
});

const GEBELIK_UYARILARI = ['dikkat', 'kontrendike'];
const rafKonumuOku = (deger) => String(deger || '').trim().slice(0, 40) || null;
// Hasta guvenligi ve raf alanlari: yalnizca istekte gelen alanlar guncellenir
function ekAlanlariKaydet(id, govde) {
  const alanlar = [];
  const degerler = [];
  if ('gebelik_uyari' in govde) {
    if (govde.gebelik_uyari && !GEBELIK_UYARILARI.includes(govde.gebelik_uyari)) return 'Geçersiz gebelik uyarısı';
    alanlar.push('gebelik_uyari = ?');
    degerler.push(govde.gebelik_uyari || null);
  }
  if ('min_yas' in govde) {
    const yas = govde.min_yas === '' || govde.min_yas == null ? null : Number(govde.min_yas);
    if (yas !== null && !(Number.isInteger(yas) && yas >= 0 && yas <= 99)) return 'Minimum yaş 0-99 arasında olmalı';
    alanlar.push('min_yas = ?');
    degerler.push(yas);
  }
  if ('yasli_uyari' in govde) {
    alanlar.push('yasli_uyari = ?');
    degerler.push(govde.yasli_uyari ? 1 : 0);
  }
  if ('hizli_tus' in govde) {
    alanlar.push('hizli_tus = ?');
    degerler.push(govde.hizli_tus ? 1 : 0);
  }
  if ('raf_konumu' in govde) {
    alanlar.push('raf_konumu = ?');
    degerler.push(rafKonumuOku(govde.raf_konumu));
  }
  if (alanlar.length) db.prepare(`UPDATE ilaclar SET ${alanlar.join(', ')} WHERE id = ?`).run(...degerler, id);
  return null;
}

// Urun listesini (sube stoku ile) Excel uyumlu CSV olarak indirir
router.get('/degisenler', require('../mobilKatalog'));

router.get('/disa-aktar', requireRole('admin', 'eczaci'), async (req, res, next) => {
  const iptal = new AbortController();
  const baglantiKapandi = () => {
    if (!res.writableEnded) iptal.abort();
  };
  res.once('close', baglantiKapandi);
  try {
    const govde = await agirIs.calistir('ilacCsv', { subeId: resolveSubeId(req) }, { signal: iptal.signal });
    if (res.writableEnded || iptal.signal.aborted) return;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="ilaclar.csv"');
    res.send(govde);
  } catch (err) {
    if (iptal.signal.aborted || err.code === 'ABORT_ERR') return;
    next(err);
  } finally {
    res.off('close', baglantiKapandi);
  }
});

// Ayni etken madde(ler)e sahip, bu subede stogu olan diger urunler
router.get('/:id/muadiller', (req, res) => {
  const ilac = db.prepare('SELECT id, etken_madde FROM ilaclar WHERE id = ?').get(req.params.id);
  if (!ilac) return res.status(404).json({ error: 'İlaç bulunamadı' });
  const anahtar = (m) => String(m || '').toLocaleLowerCase('tr-TR').split(/[,+;/]/).map((x) => x.trim()).filter(Boolean).sort().join('+');
  const hedef = anahtar(ilac.etken_madde);
  if (!hedef) return res.json([]);
  const muadiller = ilacWithStok(req.user.sube_id)
    .filter((r) => r.id !== ilac.id && anahtar(r.etken_madde) === hedef)
    .sort((a, b) => (b.stok > 0) - (a.stok > 0) || a.satis_fiyati - b.satis_fiyati);
  // Satılamayan ürün eklemeye sunulmaz. Geçmiş kutular tek sorguda, geri çağırma yalnız açık kaydı olan üründe sorulur
  const bugun = yerelGun();
  const sube = req.user.sube_id;
  const gecmis = new Map(db.prepare('SELECT ilac_id, SUM(miktar) AS n FROM ilac_partileri WHERE sube_id = ? AND miktar > 0 AND skt < ? GROUP BY ilac_id')
    .all(sube, bugun).map((x) => [x.ilac_id, x.n]));
  const cagrilan = GC.cagrilanUrunler(sube);
  for (const row of muadiller) {
    const eski = gecmis.get(row.id) || 0;
    const acik = cagrilan.has(row.id);
    row.satilabilir = acik ? GC.satilabilirAdet(sube, row.id, row.stok, eski, bugun) : Math.max(0, row.stok - eski);
    row.engel = row.stok <= 0 || row.satilabilir > 0 ? null : acik && GC.oneriEngeli(sube, row, bugun) ? 'geri_cagirma' : 'skt_gecmis';
    delete row.arama_metni;
    if (req.user.rol === 'kasiyer') delete row.alis_fiyati;
  }
  res.json(muadiller);
});

const SKT_UYARI_ALANLARI = `SELECT p.id AS parti_id, p.parti_no, p.skt, p.miktar AS stok, p.sube_id,
  i.id, i.ad, i.kritik_stok `;
const SKT_UYARI_SIRASI = ' ORDER BY p.skt, i.ad, p.id';

function sktUyariSorgusu(subeId, gun = 30) {
  const bugun = yerelGun();
  const kaynak = `FROM ilac_partileri p JOIN ilaclar i ON i.id = p.ilac_id
    WHERE p.miktar > 0 AND p.skt IS NOT NULL AND p.skt <= ?${subeId ? ' AND p.sube_id = ?' : ''}`;
  return { kaynak, params: subeId ? [yerelGun(gun), subeId] : [yerelGun(gun)], bugun };
}

function sktDurumu(row, bugun) {
  return { ...row, durum: row.skt < bugun ? 'sona_ermis' : 'yaklasiyor' };
}

router.get('/uyarilar', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  if (req.query.limit !== undefined) {
    const { q, sirala } = req.query;
    const { kaynak, params, bugun } = sktUyariSorgusu(subeId);
    const aranan = aramaMetni(req.query);
    const adKosulu = aranan && urunMetniKosulu('i.arama_metni', aranan);
    const where = kaynak + (aranan ? ` AND (${adKosulu.sql} OR ${sqlTurkceKucuk('i.raf_konumu')} = ?)` : '');
    if (aranan) params.push(...adKosulu.degerler, aranan);
    const siralar = { ad: `${sqlTurkceKucuk('i.ad')}`, ad_ters: `${sqlTurkceKucuk('i.ad')} DESC`, stok: 'p.miktar', stok_ters: 'p.miktar DESC' };
    const order = typeof sirala === 'string' && Object.hasOwn(siralar, sirala)
      ? ' ORDER BY ' + siralar[sirala] + ', p.skt, p.id'
      : SKT_UYARI_SIRASI;
    const sayfa = tutarliSayfa(req.query, () => [katalogKimligi(subeId), aranan, order,
      db.prepare('SELECT p.id ' + where + order).all(...params).map((p) => p.id)], {
      limit: Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 100)),
      offset: Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Number.parseInt(req.query.offset, 10) || 0))
    });
    const { limit, offset } = sayfa;
    const kritik = katalogSayfasi(subeId, { limit, offset, q, sirala, filtre: 'kritik' }, req.user.rol);
    const { n } = db.prepare('SELECT COUNT(*) AS n ' + where).get(...params);
    const skt = db.prepare(SKT_UYARI_ALANLARI + where + order + ' LIMIT ? OFFSET ?')
      .all(...params, limit, offset).map((r) => sktDurumu(r, bugun));
    return res.json({ kritik_stok: kritik.satirlar, skt_yaklasan: skt, toplam: { kritik_stok: kritik.toplam, skt_yaklasan: n }, ...sayfaBilgisi(sayfa) });
  }

  const kritikStok = ilacWithStok(subeId).filter((r) => r.stok <= r.kritik_stok);
  for (const row of kritikStok) {
    delete row.arama_metni;
    if (req.user.rol === 'kasiyer') delete row.alis_fiyati;
  }

  res.json({ kritik_stok: kritikStok, skt_yaklasan: sktUyarilari(subeId, null) });
});

// Elde stoğu kalan her parti ayrı değerlendirilir.
function sktUyarilari(subeId, limit, offset = 0, yalnizYaklasan = false) {
  const { kaynak, params, bugun } = sktUyariSorgusu(subeId);
  let sql = SKT_UYARI_ALANLARI + kaynak;
  if (yalnizYaklasan) {
    sql += ' AND p.skt >= ?';
    params.push(bugun);
  }
  sql += SKT_UYARI_SIRASI;
  if (limit != null) {
    sql += ' LIMIT ? OFFSET ?';
    params.push(limit, offset);
  }
  return db
    .prepare(sql)
    .all(...params)
    .map((r) => sktDurumu(r, bugun));

}

// CSV (Excel'den "CSV olarak kaydet") ile toplu urun ekleme/guncelleme.
// Barkodu kayitli urun guncellenir (yalnizca dolu hucreler), digerleri eklenir.
router.get('/ice-aktar/sablon', (req, res) => {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="urun-sablonu.csv"');
  res.send('﻿' + SABLON);
});

// Fiyat: bos birakilabilir; yazildiysa 0 ile 10 milyon arasinda bir sayi olmali (yanlis tusla dev fiyat girilmesin)
const { EN_YUKSEK_FIYAT, EN_BUYUK_ADET, METIN: METIN_SINIRLARI } = URUN_SINIRLARI;
function fiyatGecerli(deger) {
  if (deger == null || deger === '') return true;
  if (typeof deger !== 'number' && typeof deger !== 'string') return false;
  const sayi = Number(deger);
  return Number.isFinite(sayi) && sayi >= 0 && sayi <= EN_YUKSEK_FIYAT;
}

const ICE_AKTAR_ALANLARI = ['ad', 'barkod', 'kategori', 'uretici', 'receteli', 'alis_fiyati', 'satis_fiyati', 'kritik_stok', 'urun_tipi', 'etken_madde', 'kutu_gun', 'skt'];

router.post('/ice-aktar', requireRole('admin', 'eczaci'), (req, res) => {
  if (typeof req.body.csv !== 'string' || !req.body.csv.trim()) return res.status(400).json({ error: 'CSV içeriği boş' });
  const cozum = satirlariCoz(req.body.csv);
  if (cozum.hata) return res.status(400).json({ error: cozum.hata });
  if (cozum.satirlar.length > 5000) return res.status(400).json({ error: 'Tek seferde en fazla 5000 satır' });

  const esleyici = urunEsleyiciOlustur(db);
  const gorulenBarkod = new Set();
  const gorulenId = new Set();
  const plan = cozum.satirlar.map((s) => {
    const a = s.alanlar;
    const hatalar = [...s.hatalar];
    if (a.barkod) {
      if (gorulenBarkod.has(a.barkod)) hatalar.push('aynı barkod dosyada birden fazla');
      gorulenBarkod.add(a.barkod);
    }
    const es = esleyici.mevcutUrunBul(a.barkod, a.ad);
    if (es.belirsiz) hatalar.push(`barkod "${a.barkod}" birden fazla mevcut ürünle eşleşiyor`);
    const mevcut = es.mevcut;
    if (mevcut) {
      if (gorulenId.has(mevcut.id)) hatalar.push('aynı ürün dosyada birden fazla');
      gorulenId.add(mevcut.id);
    }
    if (!mevcut) {
      if (!a.ad) hatalar.push('yeni ürün için ad zorunlu');
      if (a.satis_fiyati == null) hatalar.push('yeni ürün için satış fiyatı zorunlu');
    }
    // Mevcut barkod korunur (bastaki sifir dusmus barkodla eslesince uzerine yazilmaz);
    // adla eslesmede mevcut urun adinin yazimi da korunur.
    const degisen = mevcut
      ? ICE_AKTAR_ALANLARI.filter((f) => {
          if (a[f] === undefined) return false;
          if (f === 'barkod' && mevcut.barkod) return false;
          if (f === 'ad' && es.kaynak === 'ad') return false;
          // Kurusa ayni yuvarlanan fiyat ayni sayilir: kayittaki daha hassas fiyatin uzerine yazilmaz
          if (f === 'alis_fiyati' || f === 'satis_fiyati') return kurus(a[f]) !== kurus(mevcut[f]);
          return a[f] !== mevcut[f];
        })
      : [];
    return {
      satir: s.satir,
      islem: hatalar.length ? 'hata' : mevcut ? (degisen.length ? 'guncelle' : 'ayni') : 'yeni',
      ilac_id: mevcut ? mevcut.id : null,
      ad: (es.kaynak === 'ad' && mevcut ? mevcut.ad : a.ad) || (mevcut && mevcut.ad) || '',
      barkod: (mevcut && mevcut.barkod) || a.barkod || null,
      degisen,
      hatalar,
      uyarilar: a.satis_fiyati === 0 && !hatalar.length && (!mevcut || degisen.includes('satis_fiyati')) ? ['Satış fiyatı 0'] : [],
      alanlar: a,
      eski_satis: mevcut ? mevcut.satis_fiyati : null
    };
  });
  const ozet = {
    yeni: plan.filter((p) => p.islem === 'yeni').length,
    guncelle: plan.filter((p) => p.islem === 'guncelle').length,
    ayni: plan.filter((p) => p.islem === 'ayni').length,
    hata: plan.filter((p) => p.islem === 'hata').length
  };
  if (req.body.onizleme) return res.json({ ozet, satirlar: plan, taninan_sutunlar: cozum.sutunlar });
  if (ozet.hata) return res.status(400).json({ error: `${ozet.hata} satırda hata var; önce düzeltin`, ozet, satirlar: plan });

  db.exec('BEGIN IMMEDIATE');
  try {
    const subeler = db.prepare('SELECT id FROM subeler').all();
    const stokEkle = db.prepare('INSERT OR IGNORE INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, 0)');
    const gecmis = db.prepare('INSERT INTO fiyat_gecmisi (ilac_id, eski_fiyat, yeni_fiyat) VALUES (?, ?, ?)');
    for (const p of plan) {
      if (p.islem === 'yeni') {
        const a = p.alanlar;
        const id = Number(
          db
            .prepare(
              `INSERT INTO ilaclar (ad, barkod, kategori, uretici, receteli, kritik_stok, alis_fiyati, satis_fiyati, skt, urun_tipi, etken_madde, kutu_gun)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(a.ad, a.barkod || null, a.kategori || null, a.uretici || null, a.receteli || 0, a.kritik_stok ?? 10, a.alis_fiyati || 0,
              a.satis_fiyati, a.skt || null, a.urun_tipi || 'ilac', a.etken_madde || null, a.kutu_gun ?? null).lastInsertRowid
        );
        for (const s of subeler) stokEkle.run(id, s.id);
        p.ilac_id = id;
      } else if (p.islem === 'guncelle') {
        const set = p.degisen.map((f) => `${f} = ?`).join(', ');
        db.prepare(`UPDATE ilaclar SET ${set} WHERE id = ?`).run(...p.degisen.map((f) => p.alanlar[f]), p.ilac_id);
        if (p.degisen.includes('satis_fiyati')) gecmis.run(p.ilac_id, p.eski_satis, p.alanlar.satis_fiyati);
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    return res.status(500).json({ error: 'İçe aktarma başarısız: ' + err.message });
  }
  res.json({ ozet, satirlar: plan });
});

// Son `gun` gun icinde satis fiyati degisen urunler (yeni raf etiketi basmak icin)
router.get('/fiyat-degisenler', (req, res) => {
  const gun = Math.min(365, Math.max(1, Number(req.query.gun) || 7));
  const rows = db
    .prepare(
      `SELECT ilac_id, MAX(tarih) AS son_degisim FROM fiyat_gecmisi
       WHERE tarih >= datetime('now', ?) GROUP BY ilac_id`
    )
    .all(`-${gun} days`);
  res.json(rows);
});

// Toplu fiyat guncelleme (orn. ilac fiyat kararnamesi, dermokozmetik zam donemi)
const YUVARLAMALAR = {
  kurus: (f) => Math.round(f * 100) / 100,
  yarim: (f) => Math.round(f * 2) / 2,
  lira: (f) => Math.round(f),
  // Psikolojik fiyat: 123,40 -> 122,90 / 123,90 (en yakin ,90)
  // 0 TL'lik urun (numune, hizmet) yuzdeyle 0,90 TL'ye cikmasin
  doksan: (f) => (f > 0 ? Math.max(0.9, Math.round(f + 0.1) - 0.1) : 0)
};

function topluFiyatHedefleri(hedef) {
  let sql = 'SELECT id, ad, kategori, urun_tipi, receteli, alis_fiyati, satis_fiyati FROM ilaclar WHERE 1=1';
  const params = [];
  const tip = hedef && hedef.tip;
  if (tip === 'kategori') {
    sql += ' AND kategori = ?';
    params.push(String(hedef.deger || ''));
  } else if (tip === 'urun_tipi') {
    sql += ' AND urun_tipi = ?';
    params.push(String(hedef.deger || ''));
  } else if (tip === 'receteli') {
    sql += ' AND receteli = 1';
  } else if (tip === 'recetesiz') {
    sql += ' AND receteli = 0';
  } else if (tip !== 'tumu') {
    return null;
  }
  return db.prepare(sql + ' ORDER BY ad').all(...params);
}

function topluFiyat(govde) {
  const { hedef, onizleme } = govde;
  const yuzde = Number(govde.yuzde);
  const alan = govde.alan || 'satis';
  // Object.hasOwn: "toString" gibi bir ad tum fiyatlari "[object Undefined]" metnine cevirmesin
  const yuvarlamaAdi = govde.yuvarlama || 'kurus';
  const yuvarla = typeof yuvarlamaAdi === 'string' && Object.hasOwn(YUVARLAMALAR, yuvarlamaAdi) ? YUVARLAMALAR[yuvarlamaAdi] : null;
  if (!Number.isFinite(yuzde) || yuzde === 0 || yuzde < -90 || yuzde > 500) {
    return servisYaniti(400, { error: 'Yüzde -90 ile 500 arasında ve sıfırdan farklı olmalı' });
  }
  if (!['satis', 'alis', 'ikisi'].includes(alan)) return servisYaniti(400, { error: 'Geçersiz fiyat alanı' });
  if (!yuvarla) return servisYaniti(400, { error: 'Geçersiz yuvarlama' });

  const urunler = topluFiyatHedefleri(hedef);
  if (!urunler) return servisYaniti(400, { error: 'Geçersiz hedef' });

  const carpan = 1 + yuzde / 100;
  const degisiklikler = urunler.map((u) => {
    const yeniSatis = alan === 'alis' ? u.satis_fiyati : yuvarla(u.satis_fiyati * carpan);
    // Alis fiyati faturadan gelir; psikolojik yuvarlama uygulanmaz
    const yeniAlis = alan === 'satis' ? u.alis_fiyati : Math.round(u.alis_fiyati * carpan * 100) / 100;
    return {
      id: u.id,
      ad: u.ad,
      eski_satis: u.satis_fiyati,
      yeni_satis: yeniSatis,
      eski_alis: u.alis_fiyati,
      yeni_alis: yeniAlis,
      // Satis fiyati alisin altina duserse uyar
      zararina: yeniSatis < yeniAlis
    };
  });

  if (onizleme) return servisYaniti(200, { urun_sayisi: degisiklikler.length, degisiklikler });
  if (!degisiklikler.length) return servisYaniti(400, { error: 'Hedefte ürün yok' });
  const asan = degisiklikler.find((d) => d.yeni_satis > EN_YUKSEK_FIYAT || d.yeni_alis > EN_YUKSEK_FIYAT);
  if (asan) return servisYaniti(400, { error: `"${asan.ad}" için yeni fiyat 10 milyon TL sınırını aşıyor` });

  const kayitlar = []; // "Geri al" icin fiyat_gecmisi satirlari (/api/fiyat-listesi/geri-al)
  db.exec('BEGIN IMMEDIATE');
  try {
    const guncelle = db.prepare('UPDATE ilaclar SET satis_fiyati = ?, alis_fiyati = ? WHERE id = ?');
    const gecmis = db.prepare('INSERT INTO fiyat_gecmisi (ilac_id, eski_fiyat, yeni_fiyat) VALUES (?, ?, ?)');
    for (const d of degisiklikler) {
      guncelle.run(d.yeni_satis, d.yeni_alis, d.id);
      if (d.yeni_satis !== d.eski_satis) kayitlar.push(Number(gecmis.run(d.id, d.eski_satis, d.yeni_satis).lastInsertRowid));
    }
    db.exec('COMMIT');
  } catch {
    db.exec('ROLLBACK');
    return servisYaniti(500, { error: 'Fiyatlar güncellenemedi' });
  }
  return servisYaniti(200, { urun_sayisi: degisiklikler.length, degisiklikler, kayitlar });
}
router.post('/toplu-fiyat', requireRole('admin', 'eczaci'), (req, res) => yanitla(res, topluFiyat(req.body)));

// Karekod (GS1 DataMatrix) okutuldugunda urunu, parti ve SKT bilgisini doner
router.get('/karekod', (req, res) => {
  const karekod = karekodCoz(req.query.kod);
  if (!karekod) return res.status(400).json({ error: 'Karekod okunamadı' });

  const subeId = resolveSubeId(req, req.query.sube_id);
  const getir = barkod => katalogSayfasi(subeId, { barkod, limit: 1 }, req.user.rol, false).satirlar[0];
  const ilac = getir(karekod.barkod) || (karekod.gtin !== karekod.barkod && getir(karekod.gtin)) || null;

  let parti = null;
  if (ilac && karekod.parti_no) {
    parti =
      db
        .prepare('SELECT * FROM ilac_partileri WHERE ilac_id = ? AND parti_no = ? AND (? IS NULL OR sube_id = ?) ORDER BY id DESC')
        .get(ilac.id, karekod.parti_no, subeId, subeId) || null;
  }
  const bugun = yerelGun();
  res.json({
    karekod,
    ilac,
    parti,
    skt_gecmis: Boolean(karekod.skt && karekod.skt < bugun),
    // Kutunun partisi bu şubede geri çağrılmışsa true: kasa ek istek yapmadan sepete almaz
    geri_cagirma: Boolean(ilac && karekod.parti_no && GC.acikLotlar(req.user.sube_id, ilac.id).has(GC.lotAnahtari(karekod.parti_no))),
    // 'giris' | 'satis' | 'iade' | null: bu seri no daha once defterde var mi?
    seri_durum: karekod.seri_no ? seriDurumu(karekod.gtin, karekod.seri_no) : null
  });
});

// ---- Urun fotografi (eczanenin kendi cektigi) ----
const urunGorsel = require('../urunGorsel');
router.get('/:id/gorsel', (req, res) => {
  const g = urunGorsel.bul(req.params.id);
  if (!g) return res.status(404).json({ error: 'Fotoğraf yok' });
  // Adreste ?v=<gorsel_surum> oldugu icin uzun sure onbellekte kalabilir; giris gerektirdigi icin private
  res.set('Cache-Control', 'private, max-age=2592000');
  res.type(g.tur).sendFile(g.yol);
});
router.put('/:id/gorsel', requireRole('admin', 'eczaci'), express.raw({ type: () => true, limit: urunGorsel.EN_BUYUK }), (req, res) => {
  const ilac = db.prepare('SELECT id FROM ilaclar WHERE id = ?').get(req.params.id);
  if (!ilac) return res.status(404).json({ error: 'İlaç bulunamadı' });
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Fotoğraf gönderilmedi' });
  try {
    urunGorsel.kaydet(ilac.id, req.body);
  } catch (err) {
    return res.status(err.kod || 500).json({ error: err.kod ? err.message : 'Fotoğraf kaydedilemedi' });
  }
  const surum = Date.now();
  db.prepare('UPDATE ilaclar SET gorsel_surum = ? WHERE id = ?').run(surum, ilac.id);
  res.json({ gorsel_surum: surum });
});
router.delete('/:id/gorsel', requireRole('admin', 'eczaci'), (req, res) => {
  urunGorsel.sil(req.params.id);
  db.prepare('UPDATE ilaclar SET gorsel_surum = 0 WHERE id = ?').run(req.params.id);
  res.status(204).end();
});

router.get('/:id', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const [row] = katalogSayfasi(subeId, { id: req.params.id, limit: 1 }, req.user.rol, false).satirlar;
  if (!row) return res.status(404).json({ error: 'İlaç bulunamadı' });
  if (korSayimAktifMi(req)) {
    delete row.stok;
    delete row.alis_fiyati;
  }
  res.json(row);
});

router.get('/:id/partiler', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const tumu = req.query.tumu === '1';
  let sql = `SELECT p.*, s.ad AS sube_adi FROM ilac_partileri p
             JOIN subeler s ON s.id = p.sube_id
             WHERE p.ilac_id = ?`;
  const params = [Number(req.params.id)];
  if (subeId) {
    sql += ' AND p.sube_id = ?';
    params.push(subeId);
  }
  if (!tumu) sql += ' AND p.miktar > 0';
  sql += ` ${FEFO_SIRASI.replace(/\b(skt|id)\b/g, 'p.$1')}`;
  const satirlar = db.prepare(sql).all(...params);
  if (korSayimAktifMi(req)) {
    for (const s of satirlar) delete s.miktar;
  }
  res.json(satirlar);
});

// Urunun satis hizi: son 30 gun, haftalik kirilim, stogun kac gun yetecegi
router.get('/:id/analiz', (req, res) => {
  if (korSayimAktifMi(req)) return res.status(403).json({ error: 'Kör sayım sırasında stok analizi görüntülenemez', kod: 'KOR_SAYIM' });
  const ilac = db.prepare('SELECT id FROM ilaclar WHERE id = ?').get(req.params.id);
  if (!ilac) return res.status(404).json({ error: 'İlaç bulunamadı' });
  res.json(urunAnalizi(ilac.id, req.user.sube_id));
});

// Eski programdan alınan satışların aylık adedi (yalnız görüntüleme; hiçbir hesaba girmez)
router.get('/:id/gecmis-satis', (req, res) => {
  const sonuc = require('../gecmisSatis').urunAylari(Number(req.params.id) || 0, resolveSubeId(req, req.query.sube_id));
  if (!sonuc) return res.status(404).json({ error: 'İlaç bulunamadı' });
  res.json(sonuc);
});

router.get('/:id/fiyat-gecmisi', (req, res) => {
  const rows = db
    .prepare('SELECT * FROM fiyat_gecmisi WHERE ilac_id = ? ORDER BY tarih DESC')
    .all(req.params.id);
  res.json(rows);
});

// Urun kartindaki serbest metinler: tur ve uzunluk denetimi (nesne gelince 500, dev metin gelince sismis kayit olmasin)
const ALAN_ADLARI = { ad: 'İlaç adı', barkod: 'Barkod', kategori: 'Kategori', uretici: 'Üretici', etken_madde: 'Etken madde', parti_no: 'Parti no' };
const bosMu = (v) => v === undefined || v === null || v === '';
// Gorunmez denetim karakterleri (okuyucunun ekledigi GS, yapistirmadan gelen dikey sekme) bosluga cevrilir:
// barkodda kalirsa okutulan barkod urunu bulamaz, adda kalirsa fatura/XML bozulur
// eslint-disable-next-line no-control-regex -- denetim karakterleri temizlenir
const DENETIM = /[\u0000-\u001F\u007F]+/g;
const temizMetin = (v) => String(v).replace(DENETIM, ' ').replace(/\s+/g, ' ').trim();
const metinVeyaNull = (v) => (bosMu(v) ? null : temizMetin(v) || null);
const govdeAl = (req) => (req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {});

// Yalnizca gonderilen alanlari denetler; hata metni ya da null doner
function urunAlanHatasi(govde) {
  for (const [alan, sinir] of Object.entries(METIN_SINIRLARI)) {
    const v = govde[alan];
    if (bosMu(v)) continue;
    const sayiOlabilir = alan === 'barkod' || alan === 'parti_no';
    if (typeof v !== 'string' && !(sayiOlabilir && Number.isFinite(v))) return `${ALAN_ADLARI[alan]} metin olmalı`;
    if (String(v).length > sinir) return `${ALAN_ADLARI[alan]} en fazla ${sinir} karakter olabilir`;
  }
  if (Object.hasOwn(govde, 'ad') && (typeof govde.ad !== 'string' || !temizMetin(govde.ad))) return 'İlaç adı zorunludur';
  // Bicim yetmez: 2026-02-30 gibi takvimde olmayan gun SKT siralamasini ve uyarilarini bozar
  if (!bosMu(govde.skt) && !gecerliGun(govde.skt)) return 'SKT YYYY-AA-GG formatında olmalı';
  for (const [alan, ad] of [['kritik_stok', 'Kritik stok'], ['stok', 'Başlangıç stoku']]) {
    const v = govde[alan];
    if (bosMu(v)) continue;
    const n = typeof v === 'number' || typeof v === 'string' ? Number(v) : NaN;
    if (!Number.isInteger(n) || n < 0 || n > EN_BUYUK_ADET) return `${ad} 0 ile ${EN_BUYUK_ADET} arasında tam sayı olmalı`;
  }
  if (!fiyatGecerli(govde.alis_fiyati)) return 'Geçerli bir alış fiyatı girin';
  if (!fiyatGecerli(govde.satis_fiyati)) return 'Geçerli bir satış fiyatı girin';
  return null;
}

router.post('/', requireRole('admin', 'eczaci'), (req, res) => {
  const govde = govdeAl(req);
  const { ad, receteli, kritik_stok, alis_fiyati, satis_fiyati, skt, stok, urun_tipi, etken_madde } = govde;
  if (typeof ad !== 'string' || !temizMetin(ad)) return res.status(400).json({ error: 'İlaç adı zorunludur' });
  const alanHatasi = urunAlanHatasi(govde);
  if (alanHatasi) return res.status(400).json({ error: alanHatasi });
  const kutuGun = kutuGunOku(govde.kutu_gun);
  if (Number.isNaN(kutuGun)) return res.status(400).json({ error: 'Kutu süresi 1-365 gün arasında olmalı' });
  const receteTuru = receteTuruOku(govde.recete_turu);
  if (Number.isNaN(receteTuru)) return res.status(400).json({ error: 'Geçersiz reçete türü' });
  if (!urunTipiGecerliMi(urun_tipi)) return res.status(400).json({ error: 'Geçersiz ürün tipi' });
  if (bosMu(satis_fiyati)) return res.status(400).json({ error: 'Geçerli bir satış fiyatı girin' });

  db.exec('BEGIN IMMEDIATE');
  try {
    const info = db
      .prepare(
        `INSERT INTO ilaclar (ad, barkod, kategori, uretici, receteli, kritik_stok, alis_fiyati, satis_fiyati, skt, urun_tipi, etken_madde, kutu_gun, recete_turu)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        temizMetin(ad),
        metinVeyaNull(govde.barkod),
        metinVeyaNull(govde.kategori),
        metinVeyaNull(govde.uretici),
        receteli || receteTuru ? 1 : 0,
        bosMu(kritik_stok) ? 10 : Number(kritik_stok),
        Number(alis_fiyati) || 0,
        Number(satis_fiyati),
        skt || null,
        urun_tipi || 'ilac',
        etkenMaddeNormallestir(etken_madde),
        kutuGun,
        receteTuru
      );
    const yeniId = Number(info.lastInsertRowid);

    const subeler = db.prepare('SELECT id FROM subeler').all();
    const baslangicStok = bosMu(stok) ? 0 : Number(stok);
    const insertStok = db.prepare('INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, ?)');
    for (const sube of subeler) {
      insertStok.run(yeniId, sube.id, sube.id === req.user.sube_id ? baslangicStok : 0);
    }
    if (baslangicStok > 0) {
      partiGiris(yeniId, req.user.sube_id, baslangicStok, {
        parti_no: govde.parti_no,
        skt: skt || null,
        kaynak: 'acilis'
      });
      // Acilis stoku da hareket defterine girer: kontrollu ilac defteri ve tarihli envanter bakiyeyi bundan kurar
      db.prepare("INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, ?, 'giris', ?, 'Açılış stoku')").run(
        yeniId,
        req.user.sube_id,
        baslangicStok
      );
    }
    const ekHata = ekAlanlariKaydet(yeniId, govde);
    if (ekHata) {
      db.exec('ROLLBACK');
      return res.status(400).json({ error: ekHata });
    }
    db.exec('COMMIT');

    const created = katalogSayfasi(req.user.sube_id, { id: yeniId, limit: 1 }, req.user.rol, false).satirlar[0];
    res.status(201).json(created);
  } catch (err) {
    db.exec('ROLLBACK');
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'Bu barkod zaten kayıtlı' });
    }
    res.status(500).json({ error: 'İlaç eklenemedi' });
  }
});

// Başka sekme ya da kullanıcı bu arada kaydettiyse eski form onun değişikliğini geri yazmaz (kayitCakismasi.js)
const CAKISMA_ALANLARI = {
  ad: { baslik: 'Ad' }, barkod: { baslik: 'Barkod' }, kategori: { baslik: 'Kategori' }, uretici: { baslik: 'Üretici' },
  alis_fiyati: { baslik: 'Alış fiyatı', tur: 'sayi' }, satis_fiyati: { baslik: 'Satış fiyatı', tur: 'sayi' },
  kritik_stok: { baslik: 'Kritik stok', tur: 'sayi' }, skt: { baslik: 'Varsayılan SKT' }, urun_tipi: { baslik: 'Ürün tipi', bos: 'ilac' },
  etken_madde: { baslik: 'Etken madde' }, kutu_gun: { baslik: 'Kutu süresi', tur: 'sayi' }, recete_turu: { baslik: 'Reçete türü' },
  receteli: { baslik: 'Reçeteli', tur: 'evet_hayir' }, raf_konumu: { baslik: 'Raf konumu' }, gebelik_uyari: { baslik: 'Gebelik uyarısı' },
  min_yas: { baslik: 'En küçük kullanım yaşı', tur: 'sayi' }, yasli_uyari: { baslik: '65 yaş uyarısı', tur: 'evet_hayir' },
  hizli_tus: { baslik: 'Hızlı tuş', tur: 'evet_hayir' }
};

function ilacGuncelle(req, res, onizle) {
  const existing = db.prepare('SELECT * FROM ilaclar WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'İlaç bulunamadı' });

  const govde = govdeAl(req);
  const degisen = degisenAlanlar(CAKISMA_ALANLARI, existing, govde.onceki);
  if (degisen.length) {
    return res.status(409).json({
      error: 'Bu ürün siz düzenlerken başka bir sekmede ya da kullanıcı tarafından değiştirildi.',
      kod: 'KAYIT_DEGISTI',
      degisen,
      guncel: katalogSayfasi(req.user.sube_id, { id: existing.id, limit: 1 }, req.user.rol, false).satirlar[0]
    });
  }
  const alanHatasi = urunAlanHatasi(govde);
  if (alanHatasi) return res.status(400).json({ error: alanHatasi });
  // Gonderilmeyen alan eski degerini korur: eksik govdeli bir istek fiyati 0'a, barkodu bosa cekmesin
  const gelen = (alan) => Object.hasOwn(govde, alan);
  if (gelen('satis_fiyati') && bosMu(govde.satis_fiyati)) return res.status(400).json({ error: 'Geçerli bir satış fiyatı girin' });
  const kutuGun = gelen('kutu_gun') ? kutuGunOku(govde.kutu_gun) : existing.kutu_gun;
  if (Number.isNaN(kutuGun)) return res.status(400).json({ error: 'Kutu süresi 1-365 gün arasında olmalı' });
  const receteTuru = gelen('recete_turu') ? receteTuruOku(govde.recete_turu) : existing.recete_turu;
  if (Number.isNaN(receteTuru)) return res.status(400).json({ error: 'Geçersiz reçete türü' });
  if (!urunTipiGecerliMi(govde.urun_tipi)) return res.status(400).json({ error: 'Geçersiz ürün tipi' });

  const receteli = gelen('receteli') ? govde.receteli : existing.receteli;
  const yeni = {
    ad: gelen('ad') ? temizMetin(govde.ad) : existing.ad,
    barkod: gelen('barkod') ? metinVeyaNull(govde.barkod) : existing.barkod,
    kategori: gelen('kategori') ? metinVeyaNull(govde.kategori) : existing.kategori,
    uretici: gelen('uretici') ? metinVeyaNull(govde.uretici) : existing.uretici,
    receteli: receteli || receteTuru ? 1 : 0,
    kritik_stok: gelen('kritik_stok') ? (bosMu(govde.kritik_stok) ? 10 : Number(govde.kritik_stok)) : existing.kritik_stok,
    alis_fiyati: gelen('alis_fiyati') ? Number(govde.alis_fiyati) || 0 : existing.alis_fiyati,
    satis_fiyati: gelen('satis_fiyati') ? Number(govde.satis_fiyati) : existing.satis_fiyati,
    skt: gelen('skt') ? govde.skt || null : existing.skt,
    urun_tipi: govde.urun_tipi || existing.urun_tipi,
    etken_madde: gelen('etken_madde') ? etkenMaddeNormallestir(govde.etken_madde) : existing.etken_madde
  };

  if (onizle) {
    return onizle(existing, { ...yeni, raf_konumu: gelen('raf_konumu') ? rafKonumuOku(govde.raf_konumu) : existing.raf_konumu });
  }
  const kendiIslemi = !db.isTransaction;
  if (kendiIslemi) db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `UPDATE ilaclar SET ad=?, barkod=?, kategori=?, uretici=?, receteli=?, kritik_stok=?, alis_fiyati=?, satis_fiyati=?, skt=?, urun_tipi=?,
       etken_madde=?, kutu_gun=?, recete_turu=? WHERE id=?`
    ).run(
      yeni.ad,
      yeni.barkod,
      yeni.kategori,
      yeni.uretici,
      yeni.receteli,
      yeni.kritik_stok,
      yeni.alis_fiyati,
      yeni.satis_fiyati,
      yeni.skt,
      yeni.urun_tipi,
      yeni.etken_madde,
      kutuGun,
      receteTuru,
      existing.id
    );

    if (yeni.satis_fiyati !== existing.satis_fiyati) {
      db.prepare('INSERT INTO fiyat_gecmisi (ilac_id, eski_fiyat, yeni_fiyat) VALUES (?, ?, ?)').run(
        existing.id,
        existing.satis_fiyati,
        yeni.satis_fiyati
      );
    }
    const ekHata = ekAlanlariKaydet(existing.id, govde);
    if (ekHata) {
      if (kendiIslemi) db.exec('ROLLBACK');
      return res.status(400).json({ error: ekHata });
    }
    if (kendiIslemi) db.exec('COMMIT');

    const updated = katalogSayfasi(req.user.sube_id, { id: existing.id, limit: 1 }, req.user.rol, false).satirlar[0];
    res.json(updated);
  } catch (err) {
    if (kendiIslemi && db.isTransaction) db.exec('ROLLBACK');
    if (String(err.message).includes('UNIQUE')) {
      return res.status(409).json({ error: 'Bu barkod zaten kayıtlı' });
    }
    res.status(500).json({ error: 'İlaç güncellenemedi' });
  }
}

router.put('/:id', requireRole('admin', 'eczaci'), (req, res) => ilacGuncelle(req, res));

router.delete('/:id', requireRole('admin'), (req, res) => {
  const existing = db.prepare('SELECT id FROM ilaclar WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'İlaç bulunamadı' });
  // Raftaki mal kayitsiz kaybolmasin: once stok cikisi yapilir (hareket defterine yazilir), sonra silinir
  const { stokta } = db
    .prepare('SELECT COALESCE(SUM(CASE WHEN stok > 0 THEN stok ELSE 0 END), 0) AS stokta FROM ilac_stok WHERE ilac_id = ?')
    .get(existing.id);
  if (stokta > 0) {
    return res.status(409).json({ error: `Bu üründen stokta ${stokta} adet var. Silmeden önce stok çıkışı yapın.` });
  }
  db.prepare('DELETE FROM ilaclar WHERE id = ?').run(existing.id);
  urunGorsel.sil(existing.id);
  res.status(204).end();
});

function stokHareketi(user, id, govde) {
  const ilac = db.prepare('SELECT * FROM ilaclar WHERE id = ?').get(id);
  if (!ilac) return servisYaniti(404, { error: 'İlaç bulunamadı' });

  const subeId = user.rol === 'admin' && govde.sube_id ? Number(govde.sube_id) : user.sube_id;
  const { tip, adet, aciklama, parti_no, skt, parti_id } = govde;
  const miktar = Number(adet);
  if (!['giris', 'cikis'].includes(tip) || !Number.isInteger(miktar) || miktar <= 0 || miktar > 1000000) {
    return servisYaniti(400, { error: 'Geçersiz stok hareketi' });
  }
  if (!Number.isSafeInteger(subeId) || !db.prepare('SELECT 1 FROM subeler WHERE id = ?').get(subeId)) {
    return servisYaniti(404, { error: 'Şube bulunamadı' });
  }
  if ((aciklama != null && (typeof aciklama !== 'string' || aciklama.length > 300)) ||
      (parti_no != null && !((typeof parti_no === 'string' || typeof parti_no === 'number') && String(parti_no).length <= 100)) ||
      (skt != null && typeof skt !== 'string')) {
    return servisYaniti(400, { error: 'Açıklama, parti no ya da SKT geçersiz' });
  }
  if (skt && !gecerliGun(skt)) {
    return servisYaniti(400, { error: 'SKT YYYY-AA-GG formatında olmalı' });
  }

  const mevcut = db
    .prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?')
    .get(id, subeId);
  const mevcutStok = mevcut ? mevcut.stok : 0;
  const yeniStok = tip === 'giris' ? mevcutStok + miktar : mevcutStok - miktar;
  if (yeniStok < 0) {
    return servisYaniti(400, { error: 'Stok yetersiz' });
  }

  if (tip === 'giris' && govde.geri_cagirma_onay !== true) {
    const uyari = GC.girisUyarisi(subeId, [{ ilac_id: ilac.id, ad: ilac.ad, partiler: [parti_no] }]);
    if (uyari) return servisYaniti(409, uyari);
  }

  // Belirli bir partiden cikis (orn. SKT'si gecen lotun imhasi)
  if (tip === 'cikis' && parti_id) {
    const parti = partiMiktariniKontrolEt(Number(parti_id), ilac.id, subeId);
    if (!parti) return servisYaniti(404, { error: 'Parti bulunamadı' });
    if (parti.miktar < miktar) return servisYaniti(400, { error: `Partide yeterli miktar yok (kalan: ${parti.miktar})` });
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(
      `INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, ?)
       ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = excluded.stok`
    ).run(id, subeId, yeniStok);

    if (tip === 'giris') {
      partiGiris(ilac.id, subeId, miktar, { parti_no, skt, kaynak: 'stok_girisi' });
    } else if (parti_id) {
      partiCikis(ilac.id, subeId, miktar, Number(parti_id));
    } else {
      GC.saglamOnceCikis(subeId, ilac.id, miktar);
    }

    db.prepare(
      'INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, ?, ?, ?, ?)'
    ).run(id, subeId, tip, miktar, aciklama || null);
    db.exec('COMMIT');
  } catch {
    db.exec('ROLLBACK');
    return servisYaniti(500, { error: 'Stok hareketi kaydedilemedi' });
  }

  const updated = katalogSayfasi(subeId, { id, limit: 1 }, user.rol, false).satirlar[0];
  return servisYaniti(200, updated);
}

// Asistanın stok düzeltmesinin tersi: partiler düzeltmeden önceki hâline döner, ters hareket yazılır.
function stokHareketiGeriAl(user, id, { once, sonra }) {
  const topla = (d) => Object.values(d.partiler).reduce((t, m) => t + m, 0);
  const fark = topla(once) - topla(sonra);
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!partiDokumuneDon(id, user.sube_id, once, sonra)) {
      db.exec('ROLLBACK');
      return servisYaniti(409, { error: 'Bu düzeltmeden sonra üründe satış, giriş ya da başka bir stok hareketi olmuş. Partiler karışmasın diye geri alınmadı; stoğu Stok ekranından düzeltin.' });
    }
    db.prepare('UPDATE ilac_stok SET stok = stok + ? WHERE ilac_id = ? AND sube_id = ?').run(fark, id, user.sube_id);
    db.prepare('INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, ?, ?, ?, ?)')
      .run(id, user.sube_id, fark > 0 ? 'giris' : 'cikis', Math.abs(fark), 'Düzeltme: Asistan işlemi geri alındı');
    db.exec('COMMIT');
  } catch {
    db.exec('ROLLBACK');
    return servisYaniti(500, { error: 'Stok hareketi kaydedilemedi' });
  }
  return servisYaniti(200, katalogSayfasi(user.sube_id, { id, limit: 1 }, user.rol, false).satirlar[0]);
}

router.post('/:id/stok', requireRole('admin', 'eczaci'), (req, res) => yanitla(res, stokHareketi(req.user, req.params.id, req.body)));

router.get('/:id/hareketler', (req, res) => {
  if (korSayimAktifMi(req)) return res.status(403).json({ error: 'Kör sayım sırasında stok hareketleri görüntülenemez', kod: 'KOR_SAYIM' });
  const subeId = resolveSubeId(req, req.query.sube_id);
  const rows = subeId
    ? db
        .prepare('SELECT * FROM stok_hareketleri WHERE ilac_id = ? AND sube_id = ? ORDER BY tarih DESC')
        .all(req.params.id, subeId)
    : db.prepare('SELECT * FROM stok_hareketleri WHERE ilac_id = ? ORDER BY tarih DESC').all(req.params.id);
  res.json(rows);
});

module.exports = router;
module.exports.katalogOzeti = katalogOzeti;
module.exports.sktUyarilari = sktUyarilari;
module.exports.korSayimAktifMi = korSayimAktifMi;
module.exports.ilacGuncelle = ilacGuncelle;
module.exports.agirIsler = { csv: ilacCsv, tamListe: ilacTamListe };
module.exports.servis = { stokHareketi, stokHareketiGeriAl, topluFiyat };
