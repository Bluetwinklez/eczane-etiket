const express = require('express');
const { db } = require('../db');
const { partiGiris, partiCikis, partiyeGeriEkle, partiMiktariniKontrolEt, FEFO_SIRASI } = require('../partiler');
const { gtinAnahtar, kodlariCoz, transferKutusu, hareketYaz } = require('../its');
const its = require('../kamu/its');
const GC = require('../geriCagirma');
const { yerelDamga, yerelGun } = require('../zaman');
const { subeErisimi } = require('../subeErisim');
const { sendPdf, sendCsv } = require('../export');
const { URUN_SINIRLARI: SINIRLAR } = require('../sabitler');

const router = express.Router();
const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const pozitifTamSayi = (v) => {
  if (typeof v !== 'number' && typeof v !== 'string') return null;
  if (typeof v === 'string' && !v.trim()) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
};

function stokYaz(ilacId, subeId, fark, aciklama) {
  db.prepare(
    `INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, ?)
     ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = stok + excluded.stok`
  ).run(ilacId, subeId, fark);
  db.prepare('INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, ?, ?, ?, ?)').run(
    ilacId,
    subeId,
    fark > 0 ? 'giris' : 'cikis',
    Math.abs(fark),
    aciklama
  );
}

// partiId: kutunun bilinen partisi (çıkacağı ya da geri döneceği). enErkenSkt: çıkışta miadı geçmişler sona kalır.
// Çıkışta kutuların düştüğü partileri döner.
function stokDegistir(ilacId, subeId, fark, aciklama, kutu, partiId, enErkenSkt) {
  stokYaz(ilacId, subeId, fark, aciklama);
  if (fark > 0 && partiId) {
    partiyeGeriEkle(partiId, fark);
    // Eski sürümde başka partiden düşülmüş kutu da buraya döner: kalan, giren adedi aşmasın
    db.prepare('UPDATE ilac_partileri SET giris_miktari = miktar WHERE id = ? AND giris_miktari < miktar').run(partiId);
  } else if (fark > 0) partiGiris(ilacId, subeId, fark, { kaynak: aciklama, parti_no: kutu?.parti_no, skt: kutu?.skt });
  else return partiId ? partiCikis(ilacId, subeId, -fark, partiId) : GC.saglamOnceCikis(subeId, ilacId, -fark, { enErkenSkt });
  return [];
}

const partileriOku = (ilacId, subeId) => db.prepare(`SELECT id, parti_no, skt, miktar FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? ${FEFO_SIRASI}`)
  .all(ilacId, subeId);
const stokAdedi = (ilacId, subeId) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?').get(ilacId, subeId)?.stok ?? 0;
const stokYeterliMi = (ilacId, subeId, adet) => stokAdedi(ilacId, subeId) >= adet;
// Stoga giren kutu geri cagrilmissa mal kabuldeki gibi onay istenir
const girisUyarisi = (req, ilac, kutular, subeId = req.user.sube_id) => req.body?.geri_cagirma_onay === true ? null
  : GC.girisUyarisi(subeId, [{ ilac_id: ilac.id, ad: ilac.ad, partiler: kutular.map((k) => k.parti_no) }]);
const emanetUrunu = (e) => ({ id: e.ilac_id, ad: db.prepare('SELECT ad FROM ilaclar WHERE id = ?').get(e.ilac_id).ad });

const kayitOku = (id) => db.prepare('SELECT * FROM emanetler WHERE id = ?').get(id);
const subeOku = (req) => req.user.rol === 'admin' && req.query.sube_id ? Number(req.query.sube_id) : req.user.sube_id;

function seriHareketi(e, k, giris, kullaniciId, partiId, enErkenSkt) {
  stokDegistir(e.ilac_id, e.sube_id, giris ? 1 : -1, `Emanet #${e.id}`, k, partiId, enErkenSkt);
  hareketYaz({ subeId: e.sube_id, tip: giris ? 'giris' : 'satis', k: { ...k, gtin: k.gtin.padStart(14, '0') },
    ilacId: e.ilac_id, kullaniciId, itsBildir: false });
}

const adimlariOku = (emanetId) => db.prepare(`SELECT a.tarih, COALESCE(u.ad_soyad, u.kullanici_adi) AS kullanici, a.sekil, a.adet, a.karekodsuz_adet
  FROM emanet_adimlari a LEFT JOIN kullanicilar u ON u.id = a.kullanici_id WHERE a.emanet_id = ? ORDER BY a.id`).all(emanetId);

function sayilar(e) {
  const seri = db.prepare(`SELECT COUNT(*) AS toplam, COUNT(CASE WHEN durum = 'gitti' THEN 1 END) AS gitti,
    COUNT(CASE WHEN durum = 'geri_geldi' THEN 1 END) AS geri, COUNT(CASE WHEN durum = 'mahsup' THEN 1 END) AS mahsup
    FROM emanet_karekodlari WHERE emanet_id = ?`).get(e.id);
  const adimlar = adimlariOku(e.id);
  const adetle = (sekil) => adimlar.filter((a) => a.sekil === sekil).reduce((t, a) => t + a.karekodsuz_adet, 0);
  const iade_adedi = seri.geri + adetle('urun_iade');
  const mahsup_adedi = seri.mahsup + adetle('mahsup');
  const acik_adet = e.durum === 'acik' ? e.adet - iade_adedi - mahsup_adedi : 0;
  const acik_karekodlu = e.durum === 'acik' ? seri.gitti : 0;
  return { karekod_sayisi: seri.toplam, iade_adedi, mahsup_adedi, acik_adet, acik_karekodlu, acik_karekodsuz: acik_adet - acik_karekodlu, adimlar };
}

function adimYaz(e, user, sekil, adet, karekodsuzAdet) {
  db.prepare('INSERT INTO emanet_adimlari (emanet_id, kullanici_id, sekil, adet, karekodsuz_adet) VALUES (?, ?, ?, ?, ?)')
    .run(e.id, user.id, sekil, adet, karekodsuzAdet);
}

function cikisDagilimiYaz(emanetId, dagilim) {
  const ekle = db.prepare(`INSERT INTO emanet_cikis_partileri (emanet_id, parti_id, parti_no, skt, kalan)
    SELECT ?, id, parti_no, skt, ? FROM ilac_partileri WHERE id = ?`);
  for (const d of dagilim) ekle.run(emanetId, d.adet, d.parti_id);
}

// Verilen karekodsuz kutular geri gelince hangi çıkış partisine kaçar kutu döner
function donusPlani(e, adet) {
  const plan = [];
  let kalan = adet;
  for (const d of db.prepare('SELECT * FROM emanet_cikis_partileri WHERE emanet_id = ? AND kalan > 0 ORDER BY id').all(e.id)) {
    const n = Math.min(kalan, d.kalan);
    if (!n) break;
    plan.push({ ...d, n });
    kalan -= n;
  }
  return plan;
}

// Karekodsuz kutuların ürün iadesi: verilen kutu çıktığı partiye döner (kaydı yoksa ürünün varsayılan SKT'siyle girer)
function adetleIade(e, adet, aciklama) {
  if (e.yon === 'alinan') return void stokDegistir(e.ilac_id, e.sube_id, -adet, aciklama);
  stokYaz(e.ilac_id, e.sube_id, adet, aciklama);
  const dus = db.prepare('UPDATE emanet_cikis_partileri SET kalan = kalan - ? WHERE id = ?');
  let kalan = adet;
  for (const { n, ...d } of donusPlani(e, adet)) {
    const parti = d.parti_id && partiMiktariniKontrolEt(d.parti_id, e.ilac_id, e.sube_id);
    if (parti && parti.parti_no === d.parti_no && parti.skt === d.skt) partiyeGeriEkle(parti.id, n);
    else partiGiris(e.ilac_id, e.sube_id, n, { parti_no: d.parti_no, skt: d.skt, kaynak: aciklama });
    dus.run(n, d.id);
    kalan -= n;
  }
  if (kalan) partiGiris(e.ilac_id, e.sube_id, kalan, { kaynak: aciklama });
}

function kodGirdisi(girdi) {
  if (girdi != null && (!Array.isArray(girdi) || girdi.length > 500 || girdi.some((k) => typeof k !== 'string' || k.length > 240))) {
    return { hata: 'En fazla 500 karekod içeren bir liste gönderin' };
  }
  return kodlariCoz(girdi);
}

router.get('/', (req, res) => {
  const rows = db
    .prepare(
      `SELECT e.*, i.ad AS ilac_adi, i.alis_fiyati, u.ad_soyad AS kaydeden
       FROM emanetler e JOIN ilaclar i ON i.id = e.ilac_id
       LEFT JOIN kullanicilar u ON u.id = e.kullanici_id
       WHERE e.sube_id = ? ORDER BY e.durum = 'kapandi', e.id DESC LIMIT 500`
    )
    .all(subeOku(req))
    .map((e) => ({ ...e, ...sayilar(e) }));
  // Eczane bazinda acik bakiye: + bizim borcumuz (alinan), - alacagimiz (verilen)
  const ozet = Object.create(null);
  for (const e of rows.filter((x) => x.durum === 'acik')) {
    const o = (ozet[e.karsi_eczane] ||= { karsi_eczane: e.karsi_eczane, alinan_adet: 0, verilen_adet: 0, borc_degeri: 0, alacak_degeri: 0 });
    const acik = e.acik_adet;
    const deger = Math.round(acik * e.alis_fiyati * 100) / 100;
    if (e.yon === 'alinan') {
      o.alinan_adet += acik;
      o.borc_degeri += deger;
    } else {
      o.verilen_adet += acik;
      o.alacak_degeri += deger;
    }
  }
  res.json({ emanetler: rows, eczaneler: Object.values(ozet) });
});

router.post('/', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const { yon, karsi_eczane, telefon, notlar } = req.body;
  const ilacId = pozitifTamSayi(req.body.ilac_id);
  const adet = typeof req.body.adet === 'string' ? Number(req.body.adet) : req.body.adet;
  if (!['alinan', 'verilen'].includes(yon)) return res.status(400).json({ error: 'Yön alınan veya verilen olmalı' });
  if (typeof karsi_eczane !== 'string' || !karsi_eczane.trim() || karsi_eczane.length > 120) return res.status(400).json({ error: 'Karşı eczane adı zorunlu (en fazla 120 karakter)' });
  if ((telefon != null && !((typeof telefon === 'string' || typeof telefon === 'number') && String(telefon).length <= 40)) ||
      (notlar != null && (typeof notlar !== 'string' || notlar.length > 500))) {
    return res.status(400).json({ error: 'Telefon ya da not geçersiz' });
  }
  if (!Number.isInteger(adet) || adet < 1 || adet > SINIRLAR.EN_BUYUK_ADET) return res.status(400).json({ error: 'Adet geçersiz' });
  if (!ilacId) return res.status(400).json({ error: 'Ürün geçersiz' });
  const ilac = db.prepare('SELECT id, ad, barkod FROM ilaclar WHERE id = ?').get(ilacId);
  if (!ilac) return res.status(404).json({ error: 'Ürün bulunamadı' });
  const { kayitlar, hata } = kodGirdisi(req.body.karekodlar);
  if (hata) return res.status(400).json({ error: hata });
  const gln = String(req.body.karsi_gln || '').trim();
  if ((kayitlar.length || gln) && !/^\d{13}$/.test(gln)) return res.status(400).json({ error: 'Karşı eczanenin 13 haneli GLN numarası gerekli' });
  // Okutulmayan kutular ancak açıkça istenirse adetle izlenir; eksik okutma yanlışlıkla geçmesin
  if (kayitlar.length && kayitlar.length !== adet && !(kayitlar.length < adet && req.body.karekodsuz_kalan === true)) return res.status(400).json({ error: 'Karekod sayısı adetle eşleşmiyor' });
  const subeId = req.user.sube_id;
  if (kayitlar.some((k) => gtinAnahtar(k.gtin) !== gtinAnahtar(ilac.barkod))) return res.status(400).json({ error: 'Karekod seçilen ürüne ait değil' });
  const mod = its.ayarlar(subeId).mod;
  db.exec('BEGIN IMMEDIATE');
  try {
    if (yon === 'verilen' && !stokYeterliMi(ilac.id, subeId, adet)) {
      db.exec('ROLLBACK');
      return res.status(400).json({ error: `Yetersiz stok: ${ilac.ad}` });
    }
    const geriCagirma = yon === 'verilen' ? GC.emanetEngeli(subeId, ilac, adet, stokAdedi(ilac.id, subeId), kayitlar) : girisUyarisi(req, ilac, kayitlar);
    if (geriCagirma) {
      db.exec('ROLLBACK');
      return res.status(409).json(geriCagirma);
    }
    const acik = db.prepare("SELECT 1 FROM emanet_karekodlari WHERE gtin = ? AND seri_no = ? AND durum = 'gitti'");
    const son = db.prepare("SELECT sube_id, tip FROM karekod_hareketleri WHERE ltrim(gtin, '0') = ? AND seri_no = ? ORDER BY id DESC LIMIT 1");
    for (const k of kayitlar) {
      const gtin = gtinAnahtar(k.gtin);
      const hareket = son.get(gtin, k.seri_no);
      const transferde = transferKutusu(k.gtin, k.seri_no)?.durum;
      const stokta = hareket && transferde !== 'kayip' && ['giris', 'iade'].includes(hareket.tip);
      if (acik.get(gtin, k.seri_no) || (transferde && (yon === 'verilen' || transferde !== 'kayip')) || (yon === 'verilen' && hareket && (!stokta || hareket.sube_id !== subeId)) || (yon === 'alinan' && stokta)) {
        db.exec('ROLLBACK');
        return res.status(409).json({ error: 'Kutu açık bir emanette veya son karekod hareketi bu takasa uygun değil' });
      }
    }
    const bugun = yerelGun();
    const miadiGecmis = yon === 'verilen' && req.body.miadi_gecmis_dahil !== true && GC.emanetMiadiGecmis(subeId, ilac, adet, kayitlar, bugun);
    if (miadiGecmis) {
      db.exec('ROLLBACK');
      return res.status(409).json(miadiGecmis);
    }
    if (kayitlar.length && mod === 'deneme') {
      db.exec('ROLLBACK');
      return res.json({ onizleme: true, mod, adet });
    }
    const id = Number(db.prepare(`INSERT INTO emanetler (sube_id, yon, karsi_eczane, telefon, ilac_id, adet, notlar, kullanici_id, karsi_gln)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(subeId, yon, String(karsi_eczane).trim(), telefon || null, ilac.id, adet, notlar || null, req.user.id, gln || null).lastInsertRowid);
    const e = kayitOku(id);
    if (kayitlar.length) {
      const ekle = db.prepare('INSERT INTO emanet_karekodlari (emanet_id, gtin, seri_no, parti_no, skt) VALUES (?, ?, ?, ?, ?)');
      // Okutulan kutu kendi partisinden düşer. Partisi bulunamayanlar en sona kalır: diğer kutuların partisini tüketmesin.
      const partiler = yon === 'verilen' ? GC.kutuPartileri(partileriOku(ilac.id, subeId), kayitlar) : new Map();
      for (const k of [...partiler.keys(), ...kayitlar.filter((x) => !partiler.has(x))]) {
        ekle.run(id, gtinAnahtar(k.gtin), k.seri_no, k.parti_no, k.skt);
        seriHareketi(e, k, yon === 'alinan', req.user.id, partiler.get(k)?.id, bugun);
        if (yon === 'verilen' && mod === 'canli') its.kuyrugaEkle({ subeId, tip: 'devir', k, togln: gln });
      }
    }
    const karekodsuz = adet - kayitlar.length;
    if (karekodsuz) {
      const dagilim = stokDegistir(ilac.id, subeId, yon === 'alinan' ? karekodsuz : -karekodsuz, `Emanet #${id} · ${e.karsi_eczane}`, null, null, bugun);
      if (yon === 'verilen') cikisDagilimiYaz(id, dagilim);
    }
    db.exec('COMMIT');
    res.status(201).json({ ...kayitOku(id), uyarilar: GC.partisizUyari(subeId, ilac, karekodsuz ? [] : kayitlar) });
  } catch {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'Emanet kaydedilemedi' });
  }
});

// Takas/emanet mutabakati: karsi eczaneyle acik kalemler ve bakiye
// Karsi eczaneye imzalatmak icin PDF; ?format=csv ile tablo
router.get('/mutabakat', (req, res) => {
  const eczane = String(req.query.eczane || '').trim();
  if (!eczane) return res.status(400).json({ error: 'Eczane seçin' });
  const subeId = subeOku(req);
  const sube = db.prepare('SELECT ad FROM subeler WHERE id = ?').get(subeId);
  const kalemler = db
    .prepare(
      `SELECT e.id, e.tarih, e.yon, e.adet, e.durum, i.ad AS ilac_adi, i.barkod, i.alis_fiyati
       FROM emanetler e JOIN ilaclar i ON i.id = e.ilac_id
       WHERE e.sube_id = ? AND e.durum = 'acik' AND e.karsi_eczane = ? ORDER BY e.tarih, e.id`
    )
    .all(subeId, eczane);
  let net = 0;
  const rows = kalemler.map((k) => {
    const barkodlar = db.prepare('SELECT seri_no, durum FROM emanet_karekodlari WHERE emanet_id = ? ORDER BY id').all(k.id);
    const acik = sayilar(k).acik_adet;
    const deger = Math.round(acik * k.alis_fiyati * 100) / 100;
    net += k.yon === 'verilen' ? deger : -deger;
    return {
      tarih: String(yerelDamga(k.tarih)).slice(0, 10),
      yon: k.yon === 'verilen' ? `Biz verdik -> ${eczane}` : `${eczane} verdi -> biz`,
      ilac: k.ilac_adi,
      barkod: k.barkod || '',
      adet: acik,
      seriler: barkodlar.map((b) => b.seri_no + (b.durum === 'geri_geldi' ? ' (iade)' : '')).join(', '),
      deger: deger.toFixed(2)
    };
  });
  net = Math.round(net * 100) / 100;
  rows.push({
    tarih: '', yon: 'NET BAKİYE', ilac: net > 0 ? `${eczane} bize ${net.toFixed(2)} TL borçlu` : net < 0 ? `Biz ${eczane} eczanesine ${(-net).toFixed(2)} TL borçluyuz` : 'Hesap kapalı',
    barkod: '', adet: '', deger: net.toFixed(2)
  });
  const kolonlar = [
    { alan: 'tarih', baslik: 'Tarih' },
    { alan: 'yon', baslik: 'Yön' },
    { alan: 'ilac', baslik: 'Ürün' },
    { alan: 'barkod', baslik: 'Barkod' },
    { alan: 'adet', baslik: 'Adet' },
    { alan: 'seriler', baslik: 'Seri numaraları' },
    { alan: 'deger', baslik: 'Değer (alış, TL)' }
  ];
  // Dosya adi basliga ASCII olarak yazilir
  const dosya = 'mutabakat-' + (eczane.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'eczane');
  if (req.query.format === 'csv') return sendCsv(res, dosya + '.csv', rows, kolonlar);
  sendPdf(res, dosya + '.pdf', `Emanet / Takas Mutabakatı · ${sube ? sube.ad : ''} ↔ ${eczane} · ${new Date().toLocaleDateString('tr-TR')}`, rows, kolonlar);
});

router.put('/:id/kabul', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const e = kayitOku(req.params.id);
  if (!subeErisimi(req, e)) return res.status(404).json({ error: 'Emanet bulunamadı' });
  const durum = req.body.durum;
  if (!['kabul', 'ret'].includes(durum)) return res.status(400).json({ error: 'Kabul veya ret seçin' });
  if (!e.karsi_gln || e.durum !== 'acik') return res.status(409).json({ error: 'Bu kayıt için karşı taraf yanıtı kaydedilemez' });
  const sonuc = db.prepare(`UPDATE emanetler SET kabul_durumu = ?, kabul_zamani = datetime('now'), kabul_kullanici_id = ?
    WHERE id = ? AND durum = 'acik' AND kabul_durumu <> ?`).run(durum, req.user.id, e.id, durum);
  const guncel = kayitOku(e.id);
  if (!sonuc.changes && guncel?.durum !== 'acik') return res.status(409).json({ error: 'Bu kayıt için karşı taraf yanıtı kaydedilemez' });
  res.json(guncel);
});

// Kısmi kapatma: okutulan kutular (karekodlar) ve/veya karekodsuz kutular (adet)
router.post('/:id/kismi-kapat', (req, res) => {
  if (!duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const e = kayitOku(req.params.id);
  if (!subeErisimi(req, e)) return res.status(404).json({ error: 'Emanet bulunamadı' });
  const { kayitlar = [], hata } = kodGirdisi(req.body.karekodlar);
  if (hata) return res.status(400).json({ error: hata });
  const adetVar = req.body.adet !== undefined && req.body.adet !== null && req.body.adet !== '';
  const adet = adetVar ? pozitifTamSayi(req.body.adet) : 0;
  if (adet === null) return res.status(400).json({ error: 'Adet geçersiz' });
  if (!kayitlar.length && !adet) return res.status(400).json({ error: 'İade edilen kutuları okutun ya da adedini yazın' });
  const sekil = req.body.sekil || 'urun_iade';
  if (!['urun_iade', 'mahsup'].includes(sekil) || (sekil === 'mahsup' && kayitlar.length)) return res.status(400).json({ error: 'Geçersiz kapanış şekli' });
  db.exec('BEGIN IMMEDIATE');
  try {
    const reddet = (durum, error) => {
      db.exec('ROLLBACK');
      return res.status(durum).json({ error });
    };
    const guncelKayit = kayitOku(e.id);
    const bul = db.prepare('SELECT * FROM emanet_karekodlari WHERE emanet_id = ? AND gtin = ? AND seri_no = ?');
    const kutular = kayitlar.map((k) => bul.get(e.id, gtinAnahtar(k.gtin), k.seri_no));
    if (kutular.some((k) => !k || k.durum === 'mahsup')) return reddet(400, 'İade karekodu bu emanete ait değil veya mahsup edilmiş');
    const yeni = kutular.filter((k) => k.durum === 'gitti');
    const toplam = yeni.length + adet;
    if (toplam && (guncelKayit.durum !== 'acik' || (sekil === 'urun_iade' && e.yon === 'alinan' && !stokYeterliMi(e.ilac_id, e.sube_id, toplam)))) {
      return reddet(409, 'Emanet kapalı veya iade için stok yetersiz');
    }
    const { acik_karekodsuz } = sayilar(guncelKayit);
    if (adet > acik_karekodsuz) return reddet(400, `Adetle kapatılabilecek açık kutu sayısı ${acik_karekodsuz}. Karekodlu kutuları okutun.`);
    const son = db.prepare("SELECT sube_id, tip FROM karekod_hareketleri WHERE ltrim(gtin, '0') = ? AND seri_no = ? ORDER BY id DESC LIMIT 1");
    if (yeni.some((k) => {
      const h = son.get(k.gtin, k.seri_no);
      return !h || h.sube_id !== e.sube_id || (e.yon === 'alinan' ? h.tip === 'satis' : h.tip !== 'satis');
    })) return reddet(409, 'Kutunun son karekod hareketi iadeye uygun değil');
    const geriCagirma = sekil === 'urun_iade' && e.yon === 'verilen' && girisUyarisi(req, emanetUrunu(e), [...yeni, ...donusPlani(e, adet)], e.sube_id);
    if (geriCagirma) {
      db.exec('ROLLBACK');
      return res.status(409).json(geriCagirma);
    }
    const guncelle = db.prepare("UPDATE emanet_karekodlari SET durum = 'geri_geldi' WHERE id = ?");
    const partiBul = db.prepare(`SELECT p.id FROM ilac_partileri p JOIN ilaclar i ON i.id = p.ilac_id
      WHERE p.ilac_id = ? AND p.sube_id = ? AND p.parti_no IS ? AND p.skt IS COALESCE(?, i.skt) AND p.miktar >= 1
      ORDER BY p.id LIMIT 1`);
    // Verilen kutu partisine döner; parti bu arada bitmiş olabilir. Bulunamazsa kutunun parti numarasıyla yeniden açılır.
    const donus = e.yon === 'verilen'
      ? GC.kutuPartileri(partileriOku(e.ilac_id, e.sube_id).map((p) => ({ ...p, miktar: Infinity })), yeni) : new Map();
    for (const k of yeni) {
      let partiId = donus.get(k)?.id;
      if (e.yon === 'alinan' && (k.parti_no || k.skt)) {
        partiId = partiBul.get(e.ilac_id, e.sube_id, k.parti_no, k.skt)?.id;
        if (!partiId) return reddet(409, 'İade edilen kutunun parti stoku yetersiz');
      }
      seriHareketi(e, k, e.yon === 'verilen', req.user.id, partiId);
      guncelle.run(k.id);
    }
    if (adet && sekil === 'urun_iade') adetleIade(e, adet, `Emanet #${e.id} kısmi iade (${e.karsi_eczane})`);
    if (toplam) adimYaz(e, req.user, sekil, toplam, adet);
    const sonDurum = sayilar(kayitOku(e.id));
    if (toplam && !sonDurum.acik_adet) db.prepare("UPDATE emanetler SET durum = 'kapandi', kapanis_sekli = ?, kapanis_tarihi = datetime('now') WHERE id = ?").run(sekil, e.id);
    db.exec('COMMIT');
    const uyarilar = toplam && sekil === 'urun_iade' ? GC.partisizUyari(e.sube_id, emanetUrunu(e), adet ? [] : yeni) : [];
    res.json({ ...kayitOku(e.id), iade_adedi: sonDurum.iade_adedi, kalan: sonDurum.acik_adet, uyarilar });
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
});

// Kapanis: 'urun_iade' ile emanet urun olarak geri doner (stok ters islenir);
// 'mahsup' ile para/baska urunle kapatilir (stoga dokunulmaz). Yalnizca acik kalan kutular kapanir.
router.post('/:id/kapat', (req, res) => {
  if (req.body !== undefined && !duzNesneMi(req.body)) return res.status(400).json({ error: 'Geçersiz istek gövdesi' });
  const e = kayitOku(req.params.id);
  if (!subeErisimi(req, e)) return res.status(404).json({ error: 'Emanet bulunamadı' });
  if (e.durum !== 'acik') return res.status(400).json({ error: 'Emanet zaten kapanmış' });
  const sekil = (req.body || {}).sekil || 'urun_iade';
  if (!['urun_iade', 'mahsup'].includes(sekil)) return res.status(400).json({ error: 'Geçersiz kapanış şekli' });
  if (sekil === 'urun_iade' && sayilar(e).acik_karekodlu) {
    return res.status(409).json({ error: 'Seri numaralı emaneti okutulan kutularla kapatın' });
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const { acik_adet, acik_karekodsuz } = sayilar(kayitOku(e.id));
    const sonuc = db.prepare(`UPDATE emanetler SET durum = 'kapandi', kapanis_sekli = ?, kapanis_tarihi = datetime('now')
      WHERE id = ? AND durum = 'acik'`).run(sekil, e.id);
    if (!sonuc.changes) {
      db.exec('ROLLBACK');
      return res.status(400).json({ error: 'Emanet zaten kapanmış' });
    }
    if (sekil === 'urun_iade' && acik_karekodsuz) {
      if (e.yon === 'alinan' && !stokYeterliMi(e.ilac_id, e.sube_id, acik_karekodsuz)) {
        db.exec('ROLLBACK');
        return res.status(400).json({ error: 'Geri vermek için stok yetersiz' });
      }
      const geriCagirma = e.yon === 'verilen' && girisUyarisi(req, emanetUrunu(e), donusPlani(e, acik_karekodsuz), e.sube_id);
      if (geriCagirma) {
        db.exec('ROLLBACK');
        return res.status(409).json(geriCagirma);
      }
      adetleIade(e, acik_karekodsuz, `Emanet #${e.id} kapanış (${e.karsi_eczane})`);
    }
    if (sekil === 'mahsup') db.prepare("UPDATE emanet_karekodlari SET durum = 'mahsup' WHERE emanet_id = ? AND durum = 'gitti'").run(e.id);
    adimYaz(e, req.user, sekil, acik_adet, acik_karekodsuz);
    db.exec('COMMIT');
  } catch {
    db.exec('ROLLBACK');
    return res.status(500).json({ error: 'Emanet kapatılamadı' });
  }
  res.json({ ...kayitOku(e.id), uyarilar: sekil === 'urun_iade' ? GC.partisizUyari(e.sube_id, emanetUrunu(e)) : [] });
});

module.exports = router;
