const express = require('express');
const { iptalsizSatis, iptalsizIade } = require('../satisIptali');
const { tutarOku } = require('../girdi');
const { db } = require('../db');
const { gecerliGun, sqlSaatFarki, yerelGun, sqlYerelGun, sqlDizinliYerelGunAraligi } = require('../zaman');
const { yuvarla, gunlukTahsilat } = require('../cari');
const { kasaKapaliMi, sonraKosulu, sonrakiIslemler, sonrakiAdetler } = require('../kasaKapanisSonrasi');

const router = express.Router();
// Kor kapanis acikken kasiyer, sayimdan once beklenen tutarlari ve kapanistan sonra farki gormez
const korMu = (req) => req.user.rol === 'kasiyer' && require('./ayarlar').isletmeAyarlari().kor_kapanis;
const EN_YUKSEK_KASA_TUTARI = 1e9;
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function resolveSubeId(req, queryValue) {
  if (req.user.rol === 'admin' && queryValue) {
    return queryValue === 'all' ? null : Number(queryValue);
  }
  return req.user.sube_id;
}

// sonra: kapanış satırı verilirse yalnız o kapanıştan sonraki işlemler toplanır
function gununOzeti(subeId, tarih, sonra) {
  const [satisEk, satisDeger] = sonraKosulu(sonra, 'son_satis_id');
  const [saEk, saDeger] = sonraKosulu(sonra, 'son_satis_id', 'sa.');
  const [iadeEk, iadeDeger] = sonraKosulu(sonra, 'son_iade_id');
  const [iEk, iDeger] = sonraKosulu(sonra, 'son_iade_id', 'i.');
  const [cariEk, cariDeger] = sonraKosulu(sonra, 'son_cari_id');
  const rows = db
    .prepare(
      `SELECT odeme_tipi, SUM(toplam_tutar - COALESCE(hediye_ceki_tutari, 0) - COALESCE(sigorta_tutari, 0)) AS toplam, SUM(COALESCE(hediye_ceki_tutari, 0)) AS cek,
              SUM(COALESCE(sigorta_tutari, 0)) AS sig
       FROM satislar
       WHERE ${iptalsizSatis()} AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')}${satisEk}
       GROUP BY odeme_tipi`
    )
    .all(subeId, tarih, tarih, tarih, tarih, ...satisDeger);

  const ozet = { nakit: 0, kart: 0, sgk: 0, veresiye: 0, hediye_ceki: 0, ozel_sigorta: 0 };
  for (const r of rows) {
    // Hediye cekiyle odenen kisim kasaya girmez ama satisin cirosudur
    ozet.hediye_ceki += r.cek || 0;
    // Ozel sigorta kurum payi: ciro, ama kurumdan alacak (kasaya girmez)
    ozet.ozel_sigorta += r.sig || 0;
    if (r.odeme_tipi === 'nakit') ozet.nakit = r.toplam;
    else if (r.odeme_tipi === 'kredi_karti') ozet.kart = r.toplam;
    else if (r.odeme_tipi === 'sgk') ozet.sgk = r.toplam;
    else if (r.odeme_tipi === 'veresiye') ozet.veresiye = r.toplam;
  }
  // Bolunmus odemeler kirilimina gore nakit ve karta dagitilir
  const karma = db
    .prepare(
      `SELECT so.odeme_tipi, SUM(so.tutar) AS toplam FROM satis_odemeleri so
       JOIN satislar sa ON sa.id = so.satis_id
       WHERE ${iptalsizSatis('sa')} AND sa.sube_id = ? AND ${sqlDizinliYerelGunAraligi('sa.tarih')}${saEk} GROUP BY so.odeme_tipi`
    )
    .all(subeId, tarih, tarih, tarih, tarih, ...saDeger);
  for (const k of karma) {
    if (k.odeme_tipi === 'nakit') ozet.nakit += k.toplam;
    else ozet.kart += k.toplam;
  }
  // toplam: gunun satis cirosu (veresiye ve hediye cekiyle odenen dahil)
  ozet.toplam = ozet.nakit + ozet.kart + ozet.sgk + ozet.veresiye + ozet.hediye_ceki + ozet.ozel_sigorta;

  // Veresiye tahsilatlari kasaya/POS'a girer: beklenen nakit ve karta eklenir. Havale/EFT bankaya gelir,
  // cek/senet kasada para degildir: ikisi yalniz tahsilat toplamina girer
  const gt = gunlukTahsilat();
  const tahsilatlar = db
    .prepare(
      `SELECT odeme_tipi, SUM(${gt.tutar}) AS toplam FROM cari_hareketler
       WHERE ${gt.kosul} AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')}${cariEk}
       GROUP BY odeme_tipi`
    )
    .all(subeId, tarih, tarih, tarih, tarih, ...cariDeger);
  ozet.tahsilat_nakit = 0;
  ozet.tahsilat_kart = 0;
  ozet.tahsilat_havale = 0;
  ozet.tahsilat_cek = 0;
  for (const t of tahsilatlar) {
    if (t.odeme_tipi === 'kredi_karti') ozet.tahsilat_kart = t.toplam;
    else if (t.odeme_tipi === 'havale') ozet.tahsilat_havale = t.toplam;
    else if (t.odeme_tipi === 'cek_senet') ozet.tahsilat_cek = t.toplam;
    else ozet.tahsilat_nakit += t.toplam;
  }
  ozet.tahsilat = ozet.tahsilat_nakit + ozet.tahsilat_kart + ozet.tahsilat_havale + ozet.tahsilat_cek;
  ozet.nakit += ozet.tahsilat_nakit;
  ozet.kart += ozet.tahsilat_kart;

  // Gun icindeki iadeler: nakit/kart iadesi kasadan/POS'tan cikar, ciro da azalir
  const iadeler = db
    .prepare(
      `SELECT odeme_tipi, SUM(toplam_tutar) AS toplam, SUM(COALESCE(hediye_ceki_tutari, 0)) AS cek, SUM(COALESCE(sigorta_tutari, 0)) AS sig FROM iadeler
       WHERE ${iptalsizIade()} AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')} AND odeme_tipi != 'karma'${iadeEk} GROUP BY odeme_tipi`
    )
    .all(subeId, tarih, tarih, tarih, tarih, ...iadeDeger);
  ozet.iade = 0;
  // Bolunmus odemeli satisin iadesi, satistaki nakit/kart oraniyla dagitilir
  const karmaIadeler = db
    .prepare(
      `SELECT i.toplam_tutar - COALESCE(i.hediye_ceki_tutari, 0) - COALESCE(i.sigorta_tutari, 0) AS toplam_tutar, COALESCE(i.hediye_ceki_tutari, 0) AS cek,
              COALESCE(i.sigorta_tutari, 0) AS sig,
              (SELECT COALESCE(SUM(toplam_tutar - COALESCE(hediye_ceki_tutari, 0) - COALESCE(sigorta_tutari, 0)), 0) FROM iadeler
               WHERE satis_id = i.satis_id AND odeme_tipi = 'karma' AND id < i.id) AS onceki_iade,
              (SELECT COALESCE(SUM(tutar), 0) FROM satis_odemeleri WHERE satis_id = i.satis_id AND odeme_tipi = 'nakit') AS nakit,
              (SELECT COALESCE(SUM(tutar), 0) FROM satis_odemeleri WHERE satis_id = i.satis_id) AS toplam
       FROM iadeler i WHERE ${iptalsizIade('i')} AND i.sube_id = ? AND ${sqlDizinliYerelGunAraligi('i.tarih')} AND i.odeme_tipi = 'karma'${iEk}`
    )
    .all(subeId, tarih, tarih, tarih, tarih, ...iDeger);
  for (const k of karmaIadeler) {
    const oran = k.toplam ? k.nakit / k.toplam : 0;
    const nakitPay = yuvarla((k.onceki_iade + k.toplam_tutar) * oran) - yuvarla(k.onceki_iade * oran);
    ozet.iade += k.toplam_tutar + k.cek + k.sig;
    ozet.hediye_ceki -= k.cek;
    ozet.ozel_sigorta -= k.sig;
    ozet.nakit -= nakitPay;
    ozet.kart -= k.toplam_tutar - nakitPay;
  }
  for (const i of iadeler) {
    ozet.iade += i.toplam;
    ozet.hediye_ceki -= i.cek || 0;
    ozet.ozel_sigorta -= i.sig || 0;
    const kasadan = i.toplam - (i.cek || 0) - (i.sig || 0);
    if (i.odeme_tipi === 'nakit') ozet.nakit -= kasadan;
    else if (i.odeme_tipi === 'kredi_karti') ozet.kart -= kasadan;
    else if (i.odeme_tipi === 'sgk') ozet.sgk -= i.toplam;
    else if (i.odeme_tipi === 'veresiye') ozet.veresiye -= i.toplam;
  }
  ozet.toplam -= ozet.iade;

  // Gun ici kasa giris/cikislari (bozuk para, avans, fatura odemesi) beklenen nakdi degistirir, ciroyu degil
  // Kasa hareketi ve hediye çeki kapanıştan sonra reddedilir: "sonrası" toplamında yoktur
  const hareket = sonra ? { giris: 0, cikis: 0 } : db
    .prepare(
      `SELECT COALESCE(SUM(CASE WHEN tip = 'giris' THEN tutar END), 0) AS giris,
              COALESCE(SUM(CASE WHEN tip = 'cikis' THEN tutar END), 0) AS cikis
       FROM kasa_hareketleri WHERE sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')}`
    )
    .get(subeId, tarih, tarih, tarih, tarih);
  ozet.kasa_giris = Math.round(hareket.giris * 100) / 100;
  ozet.kasa_cikis = Math.round(hareket.cikis * 100) / 100;
  ozet.nakit += ozet.kasa_giris - ozet.kasa_cikis;
  const cs = (!sonra && require('../hediyeCeki').cekSatislariGunluk(subeId, sqlYerelGun, tarih, tarih)[tarih]) || { satis_nakit: 0, satis_kart: 0, iptal_nakit: 0, iptal_kart: 0 };
  ozet.cek_satis_nakit = Math.round((cs.satis_nakit - cs.iptal_nakit) * 100) / 100;
  ozet.cek_satis_kart = Math.round((cs.satis_kart - cs.iptal_kart) * 100) / 100;
  ozet.nakit += ozet.cek_satis_nakit;
  ozet.kart += ozet.cek_satis_kart;
  // Dovizli nakit: dovizin TL karsiligi TL kasasindan dusulur (para ustu TL verildi), doviz ayri beklenir
  ozet.doviz = db
    .prepare(
      `SELECT doviz_cinsi AS cins, ROUND(SUM(doviz_tutari), 2) AS tutar, ROUND(SUM(ROUND(doviz_tutari * doviz_kuru, 2)), 2) AS tl FROM satislar
       WHERE ${iptalsizSatis()} AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')} AND doviz_cinsi IS NOT NULL${satisEk} GROUP BY doviz_cinsi ORDER BY doviz_cinsi`
    )
    .all(subeId, tarih, tarih, tarih, tarih, ...satisDeger);
  ozet.doviz_tl = ozet.doviz.reduce((t, d) => t + d.tl, 0);
  ozet.nakit -= ozet.doviz_tl;
  for (const alan of ['nakit', 'kart', 'sgk', 'veresiye', 'toplam', 'iade', 'hediye_ceki', 'ozel_sigorta', 'doviz_tl', 'tahsilat', 'tahsilat_nakit', 'tahsilat_kart', 'tahsilat_havale', 'tahsilat_cek']) {
    ozet[alan] = Math.round(ozet[alan] * 100) / 100;
  }
  const satisAdedi = db
    .prepare(`SELECT COUNT(*) AS c FROM satislar WHERE ${iptalsizSatis()} AND sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')}`)
    .get(subeId, tarih, tarih, tarih, tarih).c;
  ozet.satis_adedi = satisAdedi;
  // Iptal edilen satislar yukaridaki hicbir tutara girmez; yalnizca bilgi olarak gosterilir
  const iptal = db
    .prepare(`SELECT COUNT(*) AS adet, COALESCE(SUM(toplam_tutar), 0) AS tutar FROM satislar
       WHERE sube_id = ? AND iptal_tarihi IS NOT NULL AND ${sqlDizinliYerelGunAraligi('tarih')}`)
    .get(subeId, tarih, tarih, tarih, tarih);
  ozet.iptal_adedi = iptal.adet;
  ozet.iptal_tutari = yuvarla(iptal.tutar);
  return ozet;
}

// ---- Gun ici kasa giris/cikis hareketleri ----
function bugun() {
  return yerelGun();
}
// Kapanıştan sonraki işlemlerin adedi, nakit/kart etkisi ve listesi; saklanan kapanış değişmez
function sonrasi(kapanis) {
  const islemler = sonrakiIslemler(kapanis);
  if (!islemler.length) return null;
  const { nakit, kart } = gununOzeti(kapanis.sube_id, kapanis.tarih, kapanis);
  return { adet: islemler.length, nakit, kart, islemler };
}
// Bir önceki kapanıştan sonra kasaya giren (ya da çıkan) nakit, sıradaki kapanışın beklenen nakdine eklenir.
// Daha ileri tarihli kapanış varsa devir ona yazılmıştır.
function devir(subeId, tarih) {
  const yok = { devir_nakit: 0, devir_tarih: null };
  if (db.prepare('SELECT 1 FROM kasa_kapanislari WHERE sube_id = ? AND tarih > ?').get(subeId, tarih)) return yok;
  const onceki = db.prepare('SELECT * FROM kasa_kapanislari WHERE sube_id = ? AND tarih < ? ORDER BY tarih DESC LIMIT 1').get(subeId, tarih);
  const nakit = (onceki && sonrasi(onceki)?.nakit) || 0;
  return nakit ? { devir_nakit: nakit, devir_tarih: onceki.tarih } : yok;
}

router.get('/durum', (req, res) => res.json({ kapali: kasaKapaliMi(req.user.sube_id, bugun()) }));

router.get('/hareketler', (req, res) => {
  const tarih = req.query.tarih === undefined || req.query.tarih === '' ? bugun() : req.query.tarih;
  if (typeof tarih !== 'string' || !gecerliGun(tarih)) return res.status(400).json({ error: 'Tarih geçersiz' });
  res.json(
    db
      .prepare(
        `SELECT h.*, k.ad_soyad AS kullanici_adi FROM kasa_hareketleri h LEFT JOIN kullanicilar k ON k.id = h.kullanici_id
         WHERE h.sube_id = ? AND ${sqlYerelGun('h.tarih')} = ? ORDER BY h.tarih DESC, h.id DESC`
      )
      .all(req.user.sube_id, tarih)
  );
});

router.post('/hareketler', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const { tip } = req.body;
  const tutar = Math.round(tutarOku(req.body.tutar) * 100) / 100;
  const aciklama = typeof req.body.aciklama === 'string' ? req.body.aciklama.trim() : '';
  if (!['giris', 'cikis'].includes(tip)) return res.status(400).json({ error: 'Hareket tipi giriş veya çıkış olmalı' });
  // Ust sinir: tutar kutusuna yanlislikla barkod ya da telefon yazilirsa kasa raporu bozulmasin
  if (!(tutar > 0) || tutar > EN_YUKSEK_KASA_TUTARI) return res.status(400).json({ error: 'Geçerli bir tutar girin' });
  if (!aciklama) return res.status(400).json({ error: 'Açıklama zorunludur' });
  if (kasaKapaliMi(req.user.sube_id, bugun())) return res.status(409).json({ error: 'Bugünün kasası kapatıldı; hareket eklenemez' });
  const info = db
    .prepare('INSERT INTO kasa_hareketleri (sube_id, tip, tutar, aciklama, kullanici_id) VALUES (?, ?, ?, ?, ?)')
    .run(req.user.sube_id, tip, tutar, aciklama.slice(0, 200), req.user.id);
  res.status(201).json(db.prepare('SELECT * FROM kasa_hareketleri WHERE id = ?').get(info.lastInsertRowid));
});

router.delete('/hareketler/:id', (req, res) => {
  const h = db.prepare(`SELECT *, ${sqlYerelGun('tarih')} AS yerel_gun FROM kasa_hareketleri WHERE id = ? AND sube_id = ?`).get(req.params.id, req.user.sube_id);
  if (!h) return res.status(404).json({ error: 'Kasa hareketi bulunamadı' });
  const yonetici = req.user.rol === 'admin' || req.user.rol === 'eczaci';
  if (!yonetici && h.kullanici_id !== req.user.id) return res.status(403).json({ error: 'Yalnızca kendi kaydınızı silebilirsiniz' });
  if (kasaKapaliMi(h.sube_id, h.yerel_gun)) return res.status(409).json({ error: 'Kasası kapatılmış günün hareketi silinemez' });
  db.prepare('DELETE FROM kasa_hareketleri WHERE id = ?').run(h.id);
  res.status(204).end();
});

// X raporu: kasayi kapatmadan gun icindeki ara durum (saatlik ve kasiyer kirilimi)
router.get('/x-raporu', (req, res) => {
  if (korMu(req)) return res.status(403).json({ error: 'Kör kasa kapanışı açık: ara rapor yalnızca eczacı ve yöneticiye açık.' });
  const subeId = req.user.sube_id;
  const tarih = bugun();
  const saatlik = db
    .prepare(
      `SELECT CAST(strftime('%H', tarih, ?) AS INTEGER) AS saat, COUNT(*) AS adet, SUM(toplam_tutar) AS ciro
       FROM satislar WHERE ${iptalsizSatis()} AND sube_id = ? AND ${sqlYerelGun('tarih')} = ? GROUP BY saat ORDER BY saat`
    )
    .all(sqlSaatFarki(), subeId, tarih);
  const personel = db
    .prepare(
      `SELECT k.ad_soyad AS personel, COUNT(*) AS adet, SUM(sa.toplam_tutar) AS ciro
       FROM satislar sa LEFT JOIN kullanicilar k ON k.id = sa.kullanici_id
       WHERE ${iptalsizSatis('sa')} AND sa.sube_id = ? AND ${sqlYerelGun('sa.tarih')} = ? GROUP BY sa.kullanici_id ORDER BY ciro DESC`
    )
    .all(subeId, tarih);
  const yuvarla = (r) => ({ ...r, ciro: Math.round((r.ciro || 0) * 100) / 100 });
  res.json({
    ...gununOzeti(subeId, tarih),
    ...devir(subeId, tarih),
    tarih,
    olusturma: new Date().toISOString(),
    zaten_kapatildi: kasaKapaliMi(subeId, tarih),
    saatlik: saatlik.map(yuvarla),
    personel: personel.map(yuvarla),
    hareketler: db.prepare(`SELECT tip, tutar, aciklama, tarih FROM kasa_hareketleri WHERE sube_id = ? AND ${sqlYerelGun('tarih')} = ? ORDER BY tarih`).all(subeId, tarih)
  });
});

router.get('/ozet', (req, res) => {
  const subeId = req.user.sube_id;
  const tarih = req.query.tarih === undefined || req.query.tarih === '' ? yerelGun() : req.query.tarih;
  if (typeof tarih !== 'string' || !gecerliGun(tarih)) return res.status(400).json({ error: 'Tarih geçersiz' });
  const mevcutKapanis = db
    .prepare('SELECT * FROM kasa_kapanislari WHERE sube_id = ? AND tarih = ?')
    .get(subeId, tarih);
  if (korMu(req)) return res.json({ tarih, kor: true, zaten_kapatildi: Boolean(mevcutKapanis) });
  const ozet = gununOzeti(subeId, tarih);
  const alanlar = ['nakit', 'kart', 'sgk', 'veresiye', 'tahsilat', 'iade', 'toplam'];
  const fark = mevcutKapanis && Object.fromEntries(alanlar.map((alan) => [
    alan, yuvarla(ozet[alan] - mevcutKapanis[alan + '_sistem'])
  ]));
  res.json({
    ...ozet, ...devir(subeId, tarih), tarih, zaten_kapatildi: Boolean(mevcutKapanis), kapanis_farki: fark || null,
    sonrasi: mevcutKapanis ? sonrasi(mevcutKapanis) : null
  });
});

router.get('/', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  let sql = `
    SELECT k.*, s.ad AS sube_adi, u.ad_soyad AS kapatan
    FROM kasa_kapanislari k
    LEFT JOIN subeler s ON s.id = k.sube_id
    LEFT JOIN kullanicilar u ON u.id = k.kullanici_id
    WHERE 1=1
  `;
  const params = [];
  if (subeId) {
    sql += ' AND k.sube_id = ?';
    params.push(subeId);
  }
  sql += ' ORDER BY k.tarih DESC LIMIT 90';
  const satirlar = db.prepare(sql).all(...params);
  // Kor kapanista kasiyer gecmiste de sistem tutarlarini ve farki gormez
  if (korMu(req)) {
    return res.json(satirlar.map((k) => Object.fromEntries(Object.entries(k).filter(([a]) => !a.endsWith('_sistem') && !a.startsWith('son_') && a !== 'fark'))));
  }
  // Listede yalnız adet; tutarlar ve liste satır açılınca istenir
  const adetler = sonrakiAdetler(satirlar.map((k) => k.id));
  res.json(satirlar.map((k) => ({ ...k, sonrasi: adetler.get(k.id) ? { adet: adetler.get(k.id) } : null })));
});

router.get('/:id/sonrasi', (req, res) => {
  if (korMu(req)) return res.status(403).json({ error: 'Kör kapanışta tutarlar gösterilmez' });
  const k = db.prepare('SELECT * FROM kasa_kapanislari WHERE id = ?').get(Number(req.params.id) || 0);
  if (!k || (req.user.rol !== 'admin' && k.sube_id !== req.user.sube_id)) return res.status(404).json({ error: 'Kapanış bulunamadı' });
  res.json(sonrasi(k));
});

router.post('/', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const subeId = req.user.sube_id;
  const tarih = req.body.tarih === undefined || req.body.tarih === '' ? yerelGun() : req.body.tarih;
  // Gecersiz ya da ileri tarihli kapanis o gunun kasasini sonradan kapatilamaz hale getirir
  if (typeof tarih !== 'string' || !gecerliGun(tarih)) {
    return res.status(400).json({ error: 'Kapanış tarihi geçersiz' });
  }
  if (tarih > yerelGun()) return res.status(400).json({ error: 'İleri tarihli kasa kapanışı yapılamaz' });
  if (req.body.not_metni !== undefined && req.body.not_metni !== null && typeof req.body.not_metni !== 'string') {
    return res.status(400).json({ error: 'Not metni geçersiz' });
  }
  const notMetni = typeof req.body.not_metni === 'string' ? req.body.not_metni.trim().slice(0, 500) || null : null;
  // Bos birakilan kutu 0 sayilmaz: kapanis yanlislikla 0 TL nakitle kaydedilirdi
  const nakitSayilan = tutarOku(req.body.nakit_sayilan);
  if (!Number.isFinite(nakitSayilan) || nakitSayilan < 0 || nakitSayilan > EN_YUKSEK_KASA_TUTARI) {
    return res.status(400).json({ error: 'Geçerli bir sayılan nakit tutarı girin' });
  }

  const mevcut = db.prepare('SELECT id FROM kasa_kapanislari WHERE sube_id = ? AND tarih = ?').get(subeId, tarih);
  if (mevcut) {
    return res.status(409).json({ error: `${tarih} tarihi için kasa zaten kapatılmış` });
  }

  const ozet = gununOzeti(subeId, tarih);
  const { devir_nakit: devirNakit } = devir(subeId, tarih);
  const fark = (Math.round(nakitSayilan * 100) - Math.round(ozet.nakit * 100) - Math.round(devirNakit * 100)) / 100;

  const info = db
    .prepare(
      `INSERT INTO kasa_kapanislari
       (sube_id, kullanici_id, tarih, nakit_sistem, kart_sistem, sgk_sistem, veresiye_sistem, tahsilat_sistem, iade_sistem, toplam_sistem, nakit_sayilan, fark, not_metni,
        kasa_giris_sistem, kasa_cikis_sistem, devir_nakit_sistem, son_satis_id, son_iade_id, son_cari_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
         (SELECT COALESCE(MAX(id), 0) FROM satislar), (SELECT COALESCE(MAX(id), 0) FROM iadeler), (SELECT COALESCE(MAX(id), 0) FROM cari_hareketler))`
    )
    .run(
      subeId,
      req.user.id,
      tarih,
      ozet.nakit,
      ozet.kart,
      ozet.sgk,
      ozet.veresiye,
      ozet.tahsilat,
      ozet.iade,
      ozet.toplam,
      nakitSayilan,
      fark,
      notMetni,
      ozet.kasa_giris,
      ozet.kasa_cikis,
      devirNakit
    );

  const kapanis = db.prepare('SELECT * FROM kasa_kapanislari WHERE id = ?').get(info.lastInsertRowid);
  if (korMu(req)) return res.status(201).json({ id: kapanis.id, tarih: kapanis.tarih, nakit_sayilan: kapanis.nakit_sayilan, kor: true });
  res.status(201).json(kapanis);
});

module.exports = router;
