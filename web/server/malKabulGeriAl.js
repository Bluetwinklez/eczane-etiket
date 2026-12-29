// Stoğa alınmış bir mal kabulü geri alır (mal kabul iptali).
// Stok ters hareketle düşülür, bağlı tedarikçi borcu ters kayıtla kapatılır, mal kabul silinmez:
// geri_alma_tarihi / nedeni / kullanıcısı ile işaretlenir. Çağıran açık bir işlem (BEGIN) içinde çağırmalıdır;
// hata dönerse çağıran ROLLBACK yapar, böylece yarım kalan değişiklik olmaz.
const { db } = require('./db');
const { yerelGun } = require('./zaman');
const { kilitliMi, kilitTarihi } = require('./donemKilidi');
const { saglamOnceCikis } = require('./geriCagirma');
const { kurus } = require('./faturaMaliyet');
const { carpanlariGeriAl } = require('./koliCarpani');
const { cariTersKayitOlustur } = require('./faturaHareketi');

const yanit = (kod, veri) => ({ kod, veri });

function aktifKabuller(faturaId, subeId) {
  return db.prepare(`SELECT id FROM mal_kabulleri WHERE fatura_id = ? AND sube_id = ? AND geri_alma_tarihi IS NULL
    ORDER BY id DESC`).all(faturaId, subeId).map((k) => k.id);
}

function malKabulGeriAl({ kabulId, subeId, kullanici, neden }) {
  if (!db.isTransaction) throw new Error('Mal kabul geri alma için açık işlem gerekli');
  const k = db.prepare('SELECT * FROM mal_kabulleri WHERE id = ? AND sube_id = ?').get(kabulId, subeId);
  if (!k) return yanit(404, { error: 'Mal kabul bulunamadı' });
  if (k.geri_alma_tarihi) {
    return yanit(409, { error: `Mal kabul #${k.id} zaten geri alınmış.`, kod: 'zaten_geri_alindi', mal_kabul_id: k.id });
  }
  // Sonradan faturaya bağlanan giriş: önce bağlantı kalkar, mal bağlamadan önceki faturasız giriş olarak stokta kalır.
  if (k.baglama_verisi) return require('./malKabulBaglama').baglantiyiKaldir({ kabul: k, subeId, kullanici, neden });
  // Karekodlu kutuların İTS'ye alım bildirimi gitmiş olabilir; burada sessizce geri alınmaz.
  if (db.prepare('SELECT 1 FROM karekod_hareketleri WHERE mal_kabul_id = ? LIMIT 1').get(k.id)) {
    return yanit(409, {
      error: 'Bu teslimde karekodla okutulmuş kutular var; stok girişi buradan geri alınamaz. Ürünleri "Depoya İade" ekranından iade edin.',
      kod: 'karekodlu_kabul', mal_kabul_id: k.id
    });
  }
  for (const tarih of [k.fatura_tarihi, String(k.tarih || '').slice(0, 10), yerelGun()]) {
    if (tarih && kilitliMi(tarih)) {
      const kilit = kilitTarihi();
      return yanit(409, {
        error: `${kilit.split('-').reverse().join('.')} tarihine kadarki dönem kilitli — stok girişi geri alınamaz.`,
        kod: 'donem_kilitli', donem_kilidi: kilit
      });
    }
  }

  const kalemler = db.prepare(`SELECT k.*, i.ad AS ilac_adi FROM mal_kabul_kalemleri k JOIN ilaclar i ON i.id = k.ilac_id
    WHERE k.mal_kabul_id = ? ORDER BY k.id`).all(k.id);
  // Stok yetmiyorsa (ürün satılmış ya da başka yere çıkmışsa) hiçbir şey değiştirilmez
  const gereken = new Map();
  for (const s of kalemler) {
    const g = gereken.get(s.ilac_id) || { ilac_id: s.ilac_id, ad: s.ilac_adi, gereken: 0 };
    g.gereken += s.adet + s.mf;
    gereken.set(s.ilac_id, g);
  }
  const stokOku = db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?');
  const eksikler = [];
  for (const g of gereken.values()) {
    const stok = stokOku.get(g.ilac_id, subeId)?.stok ?? 0;
    if (stok < g.gereken) eksikler.push({ ...g, stok });
  }
  if (eksikler.length) {
    const liste = eksikler.map((e) => `${e.ad} (stokta ${e.stok}, geri alınacak ${e.gereken})`).join(', ');
    return yanit(409, {
      error: `Stok yetersiz, geri alınamaz: ${liste}. Satılan ürünler için "Depoya İade" ekranını kullanın.`,
      kod: 'stok_yetersiz', eksikler
    });
  }

  // Bağlı tedarikçi borcu ters kayıtla kapatılır (daha önce terslenmiş olan atlanır)
  const hareketler = db.prepare(`SELECT * FROM tedarikci_hareketleri
    WHERE sube_id = ? AND mal_kabul_id = ? AND tip = 'fatura' AND ters_hareket_id IS NULL ORDER BY id`).all(subeId, k.id);
  const tersler = [];
  const kapananlar = [];
  for (const h of hareketler) {
    kapananlar.push(h.id);
    const onceki = db.prepare('SELECT id FROM tedarikci_hareketleri WHERE sube_id = ? AND ters_hareket_id = ?').get(subeId, h.id);
    if (onceki) {
      tersler.push(onceki.id);
      continue;
    }
    const sonuc = cariTersKayitOlustur({
      hareket: h, subeId, kullanici, gerekce: `Stok girişi geri alındı: ${neden}`,
      faturaId: k.fatura_id ?? null, tersAnahtar: `ters:mal-kabul:${k.id}:${h.id}`, kaynakTarihFallback: k.fatura_tarihi
    });
    if (!sonuc.ok) {
      return yanit(sonuc.durum || 409, {
        error: sonuc.hata,
        ...(sonuc.kod ? { kod: sonuc.kod } : {}),
        ...(sonuc.donem_kilidi ? { donem_kilidi: sonuc.donem_kilidi } : {}),
        ...(sonuc.odeme_id ? { odeme_id: sonuc.odeme_id } : {})
      });
    }
    tersler.push(sonuc.tersHareketId);
  }

  // Stok, parti ve stok hareketi: önce bu teslimin partisinden, yetmezse aynı ürünün diğer partilerinden düşülür
  const stokDus = db.prepare('UPDATE ilac_stok SET stok = stok - ? WHERE ilac_id = ? AND sube_id = ?');
  const partiOku = db.prepare('SELECT id, miktar, giris_miktari FROM ilac_partileri WHERE id = ? AND ilac_id = ? AND sube_id = ?');
  const partiDus = db.prepare('UPDATE ilac_partileri SET miktar = miktar - ?, giris_miktari = MAX(0, giris_miktari - ?) WHERE id = ?');
  const hareketYaz = db.prepare('INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama, belge_anahtari) VALUES (?, ?, ?, ?, ?, ?)');
  const aciklama = `Mal kabul #${k.id} geri alındı${k.fatura_no ? ` (fatura ${k.fatura_no})` : ''}: ${neden}`.slice(0, 300);
  let toplamAdet = 0;
  for (const s of kalemler) {
    const giren = s.adet + s.mf;
    if (!giren) continue;
    stokDus.run(giren, s.ilac_id, subeId);
    let kalan = giren;
    const parti = s.parti_id ? partiOku.get(s.parti_id, s.ilac_id, subeId) : null;
    if (parti && parti.miktar > 0) {
      const dus = Math.min(parti.miktar, kalan);
      partiDus.run(dus, dus, parti.id);
      kalan -= dus;
    }
    if (kalan > 0) saglamOnceCikis(subeId, s.ilac_id, kalan);
    hareketYaz.run(s.ilac_id, subeId, 'cikis', giren, aciklama, k.belge_anahtari ?? null);
    toplamAdet += giren;
  }

  // Alış fiyatı: katalogdaki değer hâlâ bu kabulün yazdığı değerse eskisine döner. Katalog bütün şubelerde ortaktır;
  // sonraki bir giriş fiyatı yazdıysa fiyat ona aittir, o girişin "önceki fiyatı" düzeltilir (o da geri alınırsa doğru değere iner).
  const uyarilar = [];
  const fiyatOku = db.prepare('SELECT alis_fiyati FROM ilaclar WHERE id = ?');
  const sonrakiYazan = db.prepare(`SELECT s.mal_kabul_id, s.onceki_alis_fiyati FROM mal_kabul_kalemleri s JOIN mal_kabulleri mk ON mk.id = s.mal_kabul_id
    WHERE s.ilac_id = ? AND s.mal_kabul_id > ? AND s.yazilan_alis_fiyati IS NOT NULL AND mk.geri_alma_tarihi IS NULL ORDER BY s.mal_kabul_id LIMIT 1`);
  for (const s of new Map(kalemler.map((x) => [x.ilac_id, x])).values()) {
    if (s.yazilan_alis_fiyati === null || s.onceki_alis_fiyati === null || kurus(s.yazilan_alis_fiyati) === kurus(s.onceki_alis_fiyati)) continue;
    const sonraki = sonrakiYazan.get(s.ilac_id, k.id);
    if (!sonraki && kurus(fiyatOku.get(s.ilac_id).alis_fiyati) === kurus(s.yazilan_alis_fiyati)) {
      db.prepare('UPDATE ilaclar SET alis_fiyati = ? WHERE id = ?').run(s.onceki_alis_fiyati, s.ilac_id);
      continue;
    }
    if (sonraki && kurus(sonraki.onceki_alis_fiyati) === kurus(s.yazilan_alis_fiyati)) {
      db.prepare('UPDATE mal_kabul_kalemleri SET onceki_alis_fiyati = ? WHERE mal_kabul_id = ? AND ilac_id = ?').run(s.onceki_alis_fiyati, sonraki.mal_kabul_id, s.ilac_id);
    }
    uyarilar.push(`${s.ilac_adi}: alış fiyatı bu girişten sonra yeniden yazılmış; değiştirilmedi, kontrol edin.`);
  }

  carpanlariGeriAl(k.id);

  // Siparişe bağlıysa teslim alınan adetler geri düşülür, sipariş yeniden teslim bekler hâle gelir
  if (k.siparis_id) {
    const sipKalemleri = db.prepare('SELECT id, ilac_id, teslim_alinan FROM siparis_kalemleri WHERE siparis_id = ? ORDER BY id DESC').all(k.siparis_id);
    const teslimYaz = db.prepare('UPDATE siparis_kalemleri SET teslim_alinan = ? WHERE id = ?');
    for (const s of kalemler) {
      let kalan = s.adet;
      for (const sk of sipKalemleri) {
        if (!kalan || sk.ilac_id !== s.ilac_id || sk.teslim_alinan <= 0) continue;
        const pay = Math.min(kalan, sk.teslim_alinan);
        sk.teslim_alinan -= pay;
        teslimYaz.run(sk.teslim_alinan, sk.id);
        kalan -= pay;
      }
    }
    const teslimVar = sipKalemleri.some((sk) => sk.teslim_alinan > 0);
    db.prepare(`UPDATE siparisler SET durum = ?, teslim_tarihi = NULL
      WHERE id = ? AND sube_id = ? AND durum IN ('kismi_teslim', 'teslim_alindi')`)
      .run(teslimVar ? 'kismi_teslim' : 'gonderildi', k.siparis_id, subeId);
  }

  db.prepare(`UPDATE mal_kabulleri SET geri_alma_tarihi = datetime('now'), geri_alma_nedeni = ?, geri_alan_kullanici_id = ?
    WHERE id = ? AND sube_id = ? AND geri_alma_tarihi IS NULL`).run(neden, kullanici?.id ?? null, k.id, subeId);

  // Fatura yeniden "stoğa alınmamış" olur: onaylı kalır, düzenlenebilir ve tekrar stoğa alınabilir
  if (k.fatura_id) {
    const yerTutucu = (dizi) => dizi.map(() => '?').join(',') || 'NULL';
    db.prepare(`UPDATE faturalar SET mal_kabul_id = NULL,
        tedarikci_hareket_id = CASE WHEN tedarikci_hareket_id IN (${yerTutucu(kapananlar)}) THEN NULL ELSE tedarikci_hareket_id END,
        ters_islem_hareket_id = CASE WHEN ters_islem_hareket_id IN (${yerTutucu(tersler)}) THEN NULL ELSE ters_islem_hareket_id END
      WHERE id = ? AND sube_id = ?`).run(...kapananlar, ...tersler, k.fatura_id, subeId);
  }
  return yanit(200, {
    ok: true, mal_kabul_id: k.id, fatura_id: k.fatura_id ?? null, geri_alinan_adet: toplamAdet,
    kalem_sayisi: kalemler.length, ters_hareket_ids: tersler, uyarilar
  });
}

module.exports = { malKabulGeriAl, aktifKabuller };
