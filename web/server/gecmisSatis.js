// Eski programdan alınan satış geçmişi (veri taşımanın 'gecmis_satis' türü). Yalnız görüntülenir: kendi tablolarında
// durur; stok, kasa, cari, KDV, SGK, rapor ve bildirim kodu bu tabloları okumaz.
//
// Tekrar kuralı: satırın parmak izi = gün + ürün (barkod, yoksa ad) + adet + tutar + ödeme türü + fiş no. Aynı dosyada
// parmak izi aynı olan n'inci satır "sıra n" ile yazılır; (şube, parmak izi, sıra) tektir. Böylece aynı dosya ikinci kez
// hiçbir satır eklemez, bir günde gerçekten iki kez yapılan aynı satışın ikisi de kalır.
const { createHash } = require('node:crypto');
const { db } = require('./db');
const V = require('./veriTasima');
const { URUN_SINIRLARI } = require('./sabitler');
const { yerelGun } = require('./zaman');
const { normallestir } = require('./etkilesim');
const { barkodOku, urunEsleyiciOlustur, sayiOku, tarih, tarihBosMu } = require('./csvIceAktar');
const { hucreOkuyucu, kurus } = require('./veriTurleri');
const { satirlari, satirSayisi } = require('./tabloDisk');
const { tcGecerli } = require('./faturaKisiselMaske');

const PARTI = 1000; // bir yazma işlemindeki satır; kasalar iki parti arasında yazar
const SILME_PARTISI = 500;
const EN_COK_HATA_KAYDI = 20000;
const EN_COK_LISTE = 100;
const gorunen = "a.durum = 'tamam'";
const bekle = (ms) => { if (ms) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const doluMu = (v) => v !== null && v !== undefined && String(v).trim() !== '';
const bicim = (n) => String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.');

class IptalHatasi extends Error {}
const iptalMi = (iptal) => Boolean(iptal && Atomics.load(new Int32Array(iptal), 0));

// ---- Kimlik numarası sütunları ----
const TC_RE = /(?<!\d)[1-9]\d{10}(?!\d)/g;
const tcVarMi = (v) => (String(v).match(TC_RE) || []).some(tcGecerli);
const tcMaskele = (v) => String(v).replace(TC_RE, (m) => (tcGecerli(m) ? '***' : m));

// Bu türde seçtirilmeyen sütunlar: başlığı kimlik/tanı/reçete olanlar ve değerlerinin çoğu geçerli TC numarası olanlar.
function yasakSutunlar(tablo) {
  const oku = hucreOkuyucu(tablo);
  const ornek = tablo.satirlar.slice(0, 500);
  return tablo.basliklar.map((b, i) => i).filter((i) => {
    if (V.gecmisYasakBaslik(tablo.basliklar[i])) return true;
    let dolu = 0;
    let tc = 0;
    for (const s of ornek) {
      const v = oku(s, i);
      if (!doluMu(v)) continue;
      dolu++;
      if (tcGecerli(String(v).trim())) tc++;
    }
    return tc > 0 && tc * 2 > dolu;
  });
}

// ---- Satır okuma ----
const metin = (v, sinir) => (doluMu(v) ? String(v).replace(/\s+/g, ' ').trim().slice(0, sinir) : null);

// { kayit } ya da { hata: [alan, ham, neden] }
function satirCoz(r, stiller, bugun, sayac) {
  if (!doluMu(r.tarih) || tarihBosMu(r.tarih, 1990)) return { hata: ['tarih', r.tarih, 'satış tarihi boş, satır aktarılmadı'] };
  const gun = tarih(r.tarih);
  if (!gun) return { hata: ['tarih', r.tarih, 'okunamadı, satır aktarılmadı'] };
  if (gun > bugun) return { hata: ['tarih', r.tarih, 'gelecek bir gün, satır aktarılmadı'] };

  const b = barkodOku(r.barkod);
  let ad = metin(r.ad, 200);
  if (ad && tcVarMi(ad)) ad = tcMaskele(ad);
  if (!ad && b.bozuk) return { hata: ['barkod', r.barkod, "barkod Excel'de bozulmuş ve ürün adı yok, satır aktarılmadı"] };
  if (!ad && !b.barkod) return { hata: ['barkod', r.barkod, 'ürün adı ve geçerli barkod yok, satır aktarılmadı'] };
  const barkod = b.bozuk ? null : b.barkod || null;
  if (!barkod && doluMu(r.barkod)) sayac.barkodsuz++;

  const a = sayiOku(r.adet, { tamSayi: true, sutunStili: stiller.adet || null });
  if (a.deger === null) return { hata: ['adet', r.adet, doluMu(r.adet) ? 'okunamadı, satır aktarılmadı' : 'boş, satır aktarılmadı'] };
  const adet = Math.abs(a.deger - Math.round(a.deger)) < 1e-6 ? Math.round(a.deger) : a.deger;
  if (!Number.isInteger(adet)) return { hata: ['adet', r.adet, 'tam sayı değil; yuvarlanmadı, satır aktarılmadı'] };
  if (!adet) return { hata: ['adet', r.adet, 'sıfır, satır aktarılmadı'] };
  if (Math.abs(adet) > URUN_SINIRLARI.EN_BUYUK_ADET) return { hata: ['adet', r.adet, 'çok büyük, satır aktarılmadı'] };

  let tutar = null;
  const alan = doluMu(r.tutar) ? 'tutar' : doluMu(r.birim_fiyat) ? 'birim_fiyat' : null;
  if (alan) {
    const p = sayiOku(r[alan], { sutunStili: stiller[alan] || null });
    if (p.belirsiz) return { hata: [alan, r[alan], 'belirsiz (binlik mi ondalık mı anlaşılamadı), satır aktarılmadı'] };
    if (p.deger === null) return { hata: [alan, r[alan], 'okunamadı, satır aktarılmadı'] };
    if (alan === 'birim_fiyat' && p.deger < 0) return { hata: [alan, r[alan], 'fiyat negatif olamaz, satır aktarılmadı'] };
    tutar = alan === 'tutar' ? kurus(p.deger) : kurus(p.deger) * adet;
    if (Math.abs(tutar) > 1e11) return { hata: [alan, r[alan], 'çok büyük, satır aktarılmadı'] };
    if (tutar && Math.sign(tutar) !== Math.sign(adet)) return { hata: [alan, r[alan], 'adet ile tutarın işareti farklı (biri iade, biri satış), satır aktarılmadı'] };
  } else sayac.tutarsiz++;

  const temiz = (v) => {
    const m = metin(v, 60);
    if (!m || !tcVarMi(m)) return m;
    sayac.kimlikli++;
    return null;
  };
  return { kayit: { gun, barkod, ad, adet, tutar, odeme: temiz(r.odeme_tipi), fis: temiz(r.fis_no) } };
}

function parmakIzi(k) {
  return createHash('sha256')
    .update([k.gun, k.barkod || 'ad:' + normallestir(k.ad), k.adet, k.tutar ?? '', k.odeme ? V.kucuk(k.odeme) : '', k.fis || ''].join('\u001f'))
    .digest('base64url').slice(0, 22);
}

// Müşteri yalnız telefonu ve adı aynı olan tek karta bağlanır; bağlanamazsa ad ve telefon hiçbir yere yazılmaz.
function musteriEsleyici(eslestirme) {
  const alanlar = Object.values(eslestirme);
  if (!alanlar.includes('ad_soyad') || !alanlar.includes('telefon')) return () => null;
  const harita = new Map();
  for (const m of db.prepare('SELECT id, ad_soyad, telefon FROM musteriler WHERE anonimlestirme_tarihi IS NULL AND telefon IS NOT NULL').iterate()) {
    const tel = V.telefonTemiz(m.telefon);
    if (!tel) continue;
    const k = tel + '|' + normallestir(m.ad_soyad);
    harita.set(k, harita.has(k) ? null : m.id);
  }
  return (ad, telefon) => {
    const tel = V.telefonTemiz(telefon);
    return (tel && doluMu(ad) && harita.get(tel + '|' + normallestir(String(ad)))) || null;
  };
}

function urunEsleyici() {
  const { barkodlaMevcutBul } = urunEsleyiciOlustur(db);
  const onbellek = new Map();
  return (barkod) => {
    if (!barkod) return null;
    if (!onbellek.has(barkod)) onbellek.set(barkod, barkodlaMevcutBul(barkod).mevcut?.id ?? null);
    return onbellek.get(barkod);
  };
}

const eslestirmeOzeti = (eslestirme) => createHash('sha256')
  .update(JSON.stringify(Object.entries(eslestirme).map(([i, a]) => [Number(i), a]).sort((x, y) => x[0] - y[0]))).digest('hex');
// Dosyanın kendisi değil içindeki tablo: çalışma kitabının iki sayfası ayrı tablodur, dosya adı değişse de aynı kalır.
const gecmisTabloOzeti = (t) => createHash('sha256')
  .update([V.tabloOzeti(t), String(t.kaynak || '').split(' › ').slice(1).join(' › '), JSON.stringify(t.basliklar)].join('\0')).digest('hex');

// Aynı tablo başka sütun eşleştirmesiyle alınmışsa satırların parmak izi değişir ve kopya oluşurdu.
function farkliEslestirmeVarMi(hazir, subeId) {
  const sorgu = db.prepare("SELECT v.dosya_adi, v.zaman FROM gecmis_satis_aktarimlari a JOIN veri_aktarimlari v ON v.id = a.aktarim_id WHERE a.durum = 'tamam' AND a.sube_id = ? AND a.tablo_ozeti = ? AND a.eslestirme_ozeti <> ? LIMIT 1");
  for (const h of hazir) {
    if (h.tur !== 'gecmis_satis') continue;
    const r = sorgu.get(subeId, gecmisTabloOzeti(h.t), eslestirmeOzeti(h.eslestirme));
    if (r) return r;
  }
  return null;
}

// Satırları okur ve eşleştirir; geçerli satırları partiler hâlinde yaz(parti) işlevine verir (satır başına true: yeni satır).
function isle(t, eslestirme, { haric, ilerleme = () => {} }, yaz) {
  const sonuc = { eklendi: 0, guncellendi: 0, atlandi: 0, hatali: 0, hatalar: [], hata_kayitlari: [], dikkat: [] };
  const tablo = { ...t, satirlar: satirlari(t) };
  const stiller = V.sutunStilleriniHesapla(tablo, eslestirme);
  const oku = hucreOkuyucu(t);
  const haricMi = V.haricDenetimi(t, haric);
  const alanlar = Object.entries(eslestirme).map(([i, a]) => [Number(i), a]);
  const urunBul = urunEsleyici();
  const musteriBul = musteriEsleyici(eslestirme);
  const bugun = yerelGun();
  const sayac = { tutarsiz: 0, barkodsuz: 0, kimlikli: 0 };
  const siralar = new Map();
  const eslesmeyen = new Map();
  const g = { satir: 0, ilk_tarih: null, son_tarih: null, adet: 0, tutar_kurus: 0, eslesen: 0, eslesmeyen: 0, musterili: 0 };
  let haricSatir = 0;
  let no = 1;
  let parti = [];
  const partiyiYaz = () => {
    const yeniler = parti.length ? yaz(parti) : [];
    for (const [i, { kayit, ilacId, musteriId }] of parti.entries()) {
      if (!yeniler[i]) { sonuc.atlandi++; continue; }
      sonuc.eklendi++;
      g.adet += kayit.adet;
      g.tutar_kurus += kayit.tutar || 0;
      if (!g.ilk_tarih || kayit.gun < g.ilk_tarih) g.ilk_tarih = kayit.gun;
      if (!g.son_tarih || kayit.gun > g.son_tarih) g.son_tarih = kayit.gun;
      if (musteriId) g.musterili++;
      if (ilacId) { g.eslesen++; continue; }
      g.eslesmeyen++;
      const k = (kayit.barkod || '') + '|' + (kayit.ad || '');
      const u = eslesmeyen.get(k);
      if (u) { u.satir++; u.adet += kayit.adet; }
      else eslesmeyen.set(k, { barkod: kayit.barkod, urun_adi: kayit.ad, satir: 1, adet: kayit.adet });
    }
    parti = [];
  };
  for (const satir of tablo.satirlar) {
    no++;
    if ((no - 1) % PARTI === 0) ilerleme(no - 1);
    if (haricMi(satir)) { haricSatir++; continue; }
    const r = {};
    for (const [i, alan] of alanlar) r[alan] = oku(satir, i);
    const { kayit, hata } = satirCoz(r, stiller, bugun, sayac);
    if (hata) {
      sonuc.hatali++;
      if (sonuc.hata_kayitlari.length < EN_COK_HATA_KAYDI) V.hataEkle(sonuc, no, ...hata);
      continue;
    }
    const ozet = parmakIzi(kayit);
    const sira = (siralar.get(ozet) || 0) + 1;
    siralar.set(ozet, sira);
    parti.push({ kayit, ozet, sira, ilacId: urunBul(kayit.barkod), musteriId: musteriBul(r.ad_soyad, r.telefon) });
    if (parti.length >= PARTI) partiyiYaz();
  }
  partiyiYaz();
  ilerleme(no - 1);
  g.satir = sonuc.eklendi;
  g.eslesmeyen_urun_sayisi = eslesmeyen.size;
  g.eslesmeyen_urunler = [...eslesmeyen.values()].sort((a, b) => b.satir - a.satir).slice(0, EN_COK_LISTE);
  sonuc.gecmis = g;
  if (haricSatir) {
    sonuc.haric_satir = haricSatir;
    sonuc.dikkat.push(`${bicim(haricSatir)} satır silinmiş ya da pasif işaretli olduğu için dışarıda bırakıldı.`);
  }
  if (sonuc.atlandi) sonuc.dikkat.push(`${bicim(sonuc.atlandi)} satır daha önce alındığı için yeniden yazılmaz.`);
  if (g.eslesmeyen) sonuc.dikkat.push(`${bicim(g.eslesmeyen_urun_sayisi)} ürün (${bicim(g.eslesmeyen)} satır) barkodla eşleşmedi; satırlar kendi adıyla saklanır, ada bakarak ürün tahmin edilmez.`);
  if (sayac.tutarsiz) sonuc.dikkat.push(`${bicim(sayac.tutarsiz)} satırda tutar boş; adetleri alınır, tutarları boş görünür.`);
  if (sayac.barkodsuz) sonuc.dikkat.push(`${bicim(sayac.barkodsuz)} satırın barkodu geçersiz ya da Excel'de bozulmuş; satır yalnız ürün adıyla saklanır.`);
  if (sayac.kimlikli) sonuc.dikkat.push(`${bicim(sayac.kimlikli)} hücrede TC kimlik numarası bulundu; o bilgi alınmaz.`);
  sonuc.dikkat.push(...V.sutunUyarilari(tablo, eslestirme, stiller));
  const toplam = t.toplam_satir || satirSayisi(t);
  if (toplam > satirSayisi(t)) {
    Object.assign(sonuc, { kesildi: true, toplam_satir: toplam, kesme_uyarisi: `${t.kaynak || 'Dosya'}: ${bicim(toplam)} satır var, ilk ${bicim(satirSayisi(t))} satır alınır. Kalanı için dosyayı dönemlere bölün.` });
  }
  return sonuc;
}

// Deneme: veritabanına yazmaz, yazma kilidi almaz. onceki: aynı denemede daha önce bakılan tabloların satırları.
function kuru(t, eslestirme, { subeId, haric, onceki = new Set() }) {
  const varMi = db.prepare('SELECT 1 FROM gecmis_satislar g JOIN gecmis_satis_aktarimlari a ON a.id = g.gecmis_aktarim_id WHERE g.sube_id = ? AND g.ozet = ? AND g.sira = ? AND ' + gorunen);
  const sonuc = isle(t, eslestirme, { haric }, (parti) => parti.map(({ ozet, sira }) => {
    const anahtar = ozet + sira;
    if (onceki.has(anahtar) || varMi.get(subeId, ozet, sira)) return false;
    onceki.add(anahtar);
    return true;
  }));
  sonuc.hatali_satirlar = sonuc.hata_kayitlari.slice(0, EN_COK_LISTE);
  delete sonuc.hata_kayitlari;
  // Önizlemede satırlar kuru çalıştırmanın kendi hatalarıyla işaretlenir
  Object.assign(sonuc, { onizleme_incelenen: satirSayisi(t), onizleme_uyarili_satir: sonuc.hatali, uyarilar: sonuc.hatali_satirlar });
  return sonuc;
}

// Yazma: satırlar küçük işlemlerle yazılır, aktarım bitene (yayinla) kadar hiçbiri görünmez.
function aktar(t, eslestirme, { subeId, aktarimId, haric, ilerleme, iptal, mola = 0 }) {
  if (!Number.isInteger(aktarimId)) throw new Error('Geçmiş satış aktarımının kaydı yok');
  const aktarim = Number(db.prepare('INSERT INTO gecmis_satis_aktarimlari (aktarim_id, sube_id, kaynak, tablo_ozeti, eslestirme_ozeti) VALUES (?, ?, ?, ?, ?)')
    .run(aktarimId, subeId, String(t.kaynak || '').slice(0, 200), gecmisTabloOzeti(t), eslestirmeOzeti(eslestirme)).lastInsertRowid);
  const ekle = db.prepare(`INSERT INTO gecmis_satislar (gecmis_aktarim_id, sube_id, tarih, ilac_id, barkod, urun_adi, adet, tutar_kurus, musteri_id, odeme_tipi, fis_no, ozet, sira)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (sube_id, ozet, sira) DO NOTHING`);
  const varMi = db.prepare('SELECT 1 FROM gecmis_satislar WHERE sube_id = ? AND ozet = ? AND sira = ?');
  try {
    // Okuma, eşleştirme ve "zaten var mı" bakışı kilitsiz yapılır; yazma kilidi yalnız ekleme süresince tutulur
    const sonuc = isle(t, eslestirme, { haric, ilerleme }, (parti) => {
      if (iptalMi(iptal)) throw new IptalHatasi();
      const yeniler = parti.map(({ ozet, sira }) => !varMi.get(subeId, ozet, sira));
      if (!yeniler.includes(true)) return yeniler;
      db.exec('BEGIN IMMEDIATE');
      parti.forEach(({ kayit: k, ozet, sira, ilacId, musteriId }, i) => {
        if (yeniler[i]) yeniler[i] = Boolean(ekle.run(aktarim, subeId, k.gun, ilacId, k.barkod, k.ad, k.adet, k.tutar, musteriId, k.odeme, k.fis, ozet, sira).changes);
      });
      db.exec('COMMIT');
      bekle(mola);
      return yeniler;
    });
    if (iptalMi(iptal)) throw new IptalHatasi();
    db.prepare('UPDATE gecmis_satis_aktarimlari SET satir_sayisi = ?, atlanan_satir = ?, ilk_tarih = ?, son_tarih = ? WHERE id = ?')
      .run(sonuc.eklendi, sonuc.atlandi, sonuc.gecmis.ilk_tarih, sonuc.gecmis.son_tarih, aktarim);
    return sonuc;
  } catch (err) {
    if (db.isTransaction) db.exec('ROLLBACK');
    sil([aktarim], mola);
    throw err;
  }
}

// Bir içe aktarımın bütün geçmiş satış tabloları aynı anda görünür olur.
function yayinla(aktarimId) {
  db.prepare("UPDATE gecmis_satis_aktarimlari SET durum = 'tamam' WHERE aktarim_id = ? AND durum = 'yaziliyor'").run(aktarimId);
}

// ---- Silme: görünmeyen aktarımlar parça parça kalkar ----
const surenler = new Set(); // bu süreçte yazılan aktarımların kimliği; temizlik onlara dokunmaz
const silinecekler = () => db.prepare("SELECT id, aktarim_id FROM gecmis_satis_aktarimlari WHERE durum <> 'tamam' ORDER BY id").all()
  .filter((a) => !surenler.has(a.aktarim_id)).map((a) => a.id);
// Bir parça siler; aktarımın satırı kalmadıysa kendisini de siler. true: aktarım bitti.
function parcaSil(id) {
  const { changes } = db.prepare('DELETE FROM gecmis_satislar WHERE id IN (SELECT id FROM gecmis_satislar WHERE gecmis_aktarim_id = ? LIMIT ?)').run(id, SILME_PARTISI);
  if (changes === SILME_PARTISI) return false;
  db.prepare("DELETE FROM gecmis_satis_aktarimlari WHERE id = ? AND durum <> 'tamam'").run(id);
  return true;
}
function sil(idler, mola = 0) {
  for (const id of idler) while (!parcaSil(id)) bekle(mola);
}
const yarimlariSil = (aktarimId = null, mola = 0) => sil(db.prepare("SELECT id FROM gecmis_satis_aktarimlari WHERE durum <> 'tamam' AND (? IS NULL OR aktarim_id = ?)").all(aktarimId, aktarimId).map((a) => a.id), mola);

// Ana iş parçacığında: her turda en çok SILME_PARTISI satır silinir, kasalar arada çalışır.
const temizlenen = new WeakSet();
function arkadaTemizle() {
  const { dbContext, baseDb } = require('./db');
  const baglanti = dbContext.getStore() || baseDb;
  if (temizlenen.has(baglanti)) return;
  temizlenen.add(baglanti);
  const tur = () => {
    try {
      if (require('./yazmaKilidi').bakimda()) return void setTimeout(tur, 5000).unref();
      const [id] = silinecekler();
      if (id !== undefined) {
        parcaSil(id);
        return void setTimeout(tur, 15).unref();
      }
    } catch (err) {
      if (/locked|busy/i.test(String(err?.message))) return void setTimeout(tur, 1000).unref();
      // Veritabanı kapandı ya da okunamıyor: kalan satırlar görünmez, sonraki açılışta silinir
    }
    temizlenen.delete(baglanti);
    return undefined;
  };
  setTimeout(tur, 0).unref();
}

// ---- Geri alma ----
const gecmisVarMi = (aktarimId) => Boolean(db.prepare("SELECT 1 FROM gecmis_satis_aktarimlari WHERE aktarim_id = ? AND durum = 'tamam' LIMIT 1").get(aktarimId));
// Geri alma işleminin içinde: satırlar anında gizlenir, silme arkada sürer. Gizlenen satır sayısını verir.
function gizle(aktarimId) {
  const { n } = db.prepare("SELECT COALESCE(SUM(satir_sayisi), 0) AS n FROM gecmis_satis_aktarimlari WHERE aktarim_id = ? AND durum = 'tamam'").get(aktarimId);
  db.prepare("UPDATE gecmis_satis_aktarimlari SET durum = 'siliniyor' WHERE aktarim_id = ?").run(aktarimId);
  return n;
}
function aktarimOzeti(aktarimId) {
  const o = db.prepare(`SELECT COUNT(*) AS satir, MIN(g.tarih) AS ilk_tarih, MAX(g.tarih) AS son_tarih, COALESCE(SUM(g.adet), 0) AS adet,
      COALESCE(SUM(g.tutar_kurus), 0) AS tutar_kurus, COUNT(DISTINCT COALESCE(g.barkod, g.urun_adi)) AS urun, COUNT(DISTINCT g.musteri_id) AS musteri
    FROM gecmis_satis_aktarimlari a JOIN gecmis_satislar g ON g.gecmis_aktarim_id = a.id WHERE a.aktarim_id = ? AND ${gorunen}`).get(aktarimId);
  if (!o.satir && !gecmisVarMi(aktarimId)) return null;
  // Sonraki aktarımlarda "zaten var" diye yazılmayan satırlar bu aktarımla birlikte listeden kalkar
  const s = db.prepare(`SELECT COALESCE(SUM(a.atlanan_satir), 0) AS n FROM gecmis_satis_aktarimlari a WHERE ${gorunen} AND a.aktarim_id > ?
    AND a.sube_id IN (SELECT sube_id FROM gecmis_satis_aktarimlari WHERE aktarim_id = ?)`).get(aktarimId, aktarimId);
  return { ...o, sonraki_atlanan: s.n };
}

// ---- Görüntüleme ----
// Ürün: barkodla bağlanan satırlar + sonradan eklenen ürünün barkodunu taşıyan bağsız satırlar. Yalnız adet verilir.
function urunAylari(ilacId, subeId, aySayisi = 24) {
  const urun = db.prepare('SELECT barkod FROM ilaclar WHERE id = ?').get(ilacId);
  if (!urun) return null;
  const kosul = `${gorunen} AND (? IS NULL OR g.sube_id = ?)`;
  const kaynak = 'FROM gecmis_satislar g JOIN gecmis_satis_aktarimlari a ON a.id = g.gecmis_aktarim_id WHERE';
  const aylar = db.prepare(`SELECT ay, SUM(adet) AS adet FROM (
      SELECT substr(g.tarih, 1, 7) AS ay, g.adet ${kaynak} g.ilac_id = ? AND ${kosul}
      UNION ALL SELECT substr(g.tarih, 1, 7), g.adet ${kaynak} g.ilac_id IS NULL AND g.barkod = ? AND ${kosul}
    ) GROUP BY ay ORDER BY ay DESC`).all(ilacId, subeId, subeId, urun.barkod, subeId, subeId);
  return {
    aylar: aylar.slice(0, aySayisi), toplam_ay: aylar.length, toplam_adet: aylar.reduce((n, a) => n + a.adet, 0),
    ilk_ay: aylar.at(-1)?.ay || null, son_ay: aylar[0]?.ay || null
  };
}

const SAYFA_BOYU = 50;
function musteriSatislari(musteriId, subeId, sayfa = 1) {
  const kaynak = `FROM gecmis_satislar g JOIN gecmis_satis_aktarimlari a ON a.id = g.gecmis_aktarim_id WHERE g.musteri_id = ? AND ${gorunen} AND (? IS NULL OR g.sube_id = ?)`;
  const { n } = db.prepare(`SELECT COUNT(*) AS n ${kaynak}`).get(musteriId, subeId, subeId);
  const sayfaSayisi = Math.max(1, Math.ceil(n / SAYFA_BOYU));
  const s = Math.min(Math.max(1, Math.trunc(Number(sayfa)) || 1), sayfaSayisi);
  const satirlar = db.prepare(`SELECT g.id, g.tarih, g.urun_adi, g.barkod, i.ad AS ilac_adi, g.adet, g.tutar_kurus, g.odeme_tipi, g.fis_no
    ${kaynak.replace(' WHERE', ' LEFT JOIN ilaclar i ON i.id = g.ilac_id WHERE')} ORDER BY g.tarih DESC, g.id DESC LIMIT ? OFFSET ?`)
    .all(musteriId, subeId, subeId, SAYFA_BOYU, (s - 1) * SAYFA_BOYU);
  return { satirlar, toplam: n, sayfa: s, sayfa_sayisi: sayfaSayisi };
}

// Barkodu hiçbir üründe olmayan ya da barkodsuz satırlar; ürün başına toplanır.
function eslesmeyenler(subeId, sayfa = 1) {
  const kaynak = `FROM gecmis_satislar g JOIN gecmis_satis_aktarimlari a ON a.id = g.gecmis_aktarim_id
    WHERE g.ilac_id IS NULL AND ${gorunen} AND (? IS NULL OR g.sube_id = ?)
      AND (g.barkod IS NULL OR NOT EXISTS (SELECT 1 FROM ilaclar i WHERE i.barkod = g.barkod))
    GROUP BY g.barkod, g.urun_adi`;
  const { n } = db.prepare(`SELECT COUNT(*) AS n FROM (SELECT 1 ${kaynak})`).get(subeId, subeId);
  const sayfaSayisi = Math.max(1, Math.ceil(n / SAYFA_BOYU));
  const s = Math.min(Math.max(1, Math.trunc(Number(sayfa)) || 1), sayfaSayisi);
  const urunler = db.prepare(`SELECT g.barkod, g.urun_adi, COUNT(*) AS satir, SUM(g.adet) AS adet, MAX(g.tarih) AS son_tarih ${kaynak}
    ORDER BY satir DESC, g.urun_adi, g.barkod LIMIT ? OFFSET ?`).all(subeId, subeId, SAYFA_BOYU, (s - 1) * SAYFA_BOYU);
  return { urunler, toplam: n, sayfa: s, sayfa_sayisi: sayfaSayisi };
}

// KVKK: kişiyle bağ ve fiş numarası kalkar; parmak izi (kişi bilgisi taşımaz) durur, aynı dosya yeniden alınsa da bağ geri gelmez.
const musteriBaginiSil = (musteriId) => db.prepare('UPDATE gecmis_satislar SET musteri_id = NULL, fis_no = NULL WHERE musteri_id = ?').run(musteriId).changes;
const musteriKayitlari = (musteriId) => db.prepare(`SELECT g.id, g.sube_id, g.tarih, g.barkod, g.urun_adi, g.adet, g.tutar_kurus, g.odeme_tipi, g.fis_no
  FROM gecmis_satislar g JOIN gecmis_satis_aktarimlari a ON a.id = g.gecmis_aktarim_id WHERE g.musteri_id = ? AND ${gorunen} ORDER BY g.id`).all(musteriId);

const agirIsler = {
  kuru: (_baglanti, { hazir, subeId }) => {
    const onceki = new Set();
    return hazir.map(({ t, eslestirme, haric }) => ({ kaynak: t.kaynak, tur: 'gecmis_satis', ...kuru(t, eslestirme, { subeId, haric, onceki }) }));
  },
  eslesmeyen: (_baglanti, { subeId, sayfa }) => eslesmeyenler(subeId, sayfa),
  ozet: (_baglanti, { aktarimId }) => aktarimOzeti(aktarimId)
};
// İşe giden tablo: dosyadaki satırlar bir de bellekten kopyalanmaz.
const isTablosu = (t) => ({
  kaynak: t.kaynak, basliklar: t.basliklar, turler: t.turler, toplam_satir: t.toplam_satir, dosya_ozeti: V.tabloOzeti(t),
  satirlar: t.disk ? [] : t.satirlar, ...(t.disk && { disk: t.disk })
});

module.exports = {
  IptalHatasi, iptalMi, yasakSutunlar, aktar, kuru, yayinla, yarimlariSil, arkadaTemizle, surenler, gecmisVarMi, gizle, aktarimOzeti,
  farkliEslestirmeVarMi, urunAylari, musteriSatislari, eslesmeyenler, musteriBaginiSil, musteriKayitlari, isTablosu, agirIsler
};
