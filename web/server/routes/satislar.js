const express = require('express');
const { iptalsizSatis, iptalsizIade } = require('../satisIptali');
const { grupBakiyesi } = require('../musteriGrubu');
const { createHash } = require('node:crypto');
const { db, baseDb, dbContext } = require('../db');
const { requireRole } = require('../auth');
const { sgkGruplari } = require('../sgkGruplari');

const { tutarOku, tlMetni } = require('../girdi');
const { subeErisimi } = require('../subeErisim');
const { sepetHesapla } = require('../kampanyalar');
const { musteriBakiyesi, cariHareketEkle } = require('../cari');
const { puanUygula, puanHareketi } = require('../sadakat');
const { RECETE_TURLERI, KONTROLLU_TURLER } = require('../sabitler');
const {
  sqlSaatFarki,
  yerelSimdi,
  sqlYerelGun,
  yerelGun,
  gecerliGun,
  yerelGunUtcBaslangic,
  yerelGunUtcAraligi
} = require('../zaman');
const { isletmeAyarlari } = require('./ayarlar');
const { gtinAnahtar, kodlariCoz, seriDurumu, transferKutusu, hareketYaz } = require('../its');
const satisOzeti = require('../satisOzeti');
const { ciroFisleri, iadeFisleri, ciroKalemleri, iadeKalemleri } = require('../netCiro');
const GC = require('../geriCagirma');
const { maliyetiTamamla } = require('../satisMaliyeti');

const ODEME_TIPLERI = ['nakit', 'kredi_karti', 'sgk', 'veresiye', 'karma'];

const router = express.Router();

// Panel ozeti onbellegi: yalnizca golge ozet acikken ve acik islem disinda kullanilir.
// Her yazida (bu baglanti veya baska baglanti) total_changes / PRAGMA data_version degisir ve aninda dusurulur.
const panelOnbellekler = new WeakMap();
const PANEL_ONBELLEK_TTL_MS = 60_000;

function panelOnbellekAlani(baglanti) {
  if (baglanti.isTransaction) return null;
  const degisim = baglanti.prepare('SELECT total_changes() AS n').get().n;
  const disDegisim = baglanti.prepare('PRAGMA data_version').get().data_version;
  let alan = panelOnbellekler.get(baglanti);
  if (!alan || alan.degisim !== degisim || alan.disDegisim !== disDegisim) {
    alan = { degisim, disDegisim, sonuclar: new Map() };
    panelOnbellekler.set(baglanti, alan);
  }
  return alan;
}

function resolveSubeId(req, queryValue) {
  if (req.user.rol === 'admin' && queryValue) {
    return queryValue === 'all' ? null : Number(queryValue);
  }
  return req.user.sube_id;
}

// Sepeti dogrular ve stoklari kontrol eder; hata varsa { hata, kod } doner.
// Vadesi gelen ileri tarihli fiyatlar (zam gunu) satistan once uygulanir: saatlik zamanlayiciyi beklerken
// gece 00:00'dan sonra eski fiyattan satis yapilmasin
function ileriFiyatlariGuncelle() {
  try {
    require('./fiyatListesi').ileriFiyatlariUygula();
  } catch (err) {
    console.error('Ileri fiyat uygulanamadi', err.message);
  }
}

function sepetiHazirla(kalemler, subeId, gerceklesmis = false) {
  ileriFiyatlariGuncelle();
  if (!Array.isArray(kalemler) || kalemler.length === 0) {
    return { kod: 400, hata: 'Sepet boş olamaz' };
  }

  // Ayni urun birden fazla satirda gelirse tek satirda birlestir (stok ve kampanya dogru hesaplansin)
  const birlesik = new Map();
  for (const kalem of kalemler) {
    const adet = Number(kalem && kalem.adet);
    if (!kalem || typeof kalem !== 'object' || !kalem.ilac_id || !Number.isInteger(adet) || adet <= 0) {
      return { kod: 400, hata: 'Geçersiz sepet kalemi' };
    }
    const id = Number(kalem.ilac_id);
    birlesik.set(id, (birlesik.get(id) || 0) + adet);
  }

  const hazirlanmis = [];
  const bugun = yerelGun();
  for (const [ilacId, adet] of birlesik) {
    const ilac = db.prepare('SELECT * FROM ilaclar WHERE id = ?').get(ilacId);
    if (!ilac) return { kod: 404, hata: `İlaç bulunamadı: ${ilacId}` };

    const satisFiyati = Number(ilac.satis_fiyati);
    if (!Number.isFinite(satisFiyati) || satisFiyati <= 0) {
      return { kod: 400, hata: `Satış fiyatı tanımlı değil: ${ilac.ad}. Önce ürün kartından fiyat girin.` };
    }

    const stokRow = db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?').get(ilacId, subeId);
    const mevcutStok = stokRow ? stokRow.stok : 0;
    // Çevrimdışı verilmiş kutunun partisi sonradan geri çağrılıp stoktan çekilmiş olabilir: satış kaybolmaz, eksik yazılır
    const eksikOlabilir = gerceklesmis && GC.acikLotlar(subeId, ilacId).size > 0;
    if (mevcutStok < adet && !eksikOlabilir) {
      return { kod: 400, hata: `Yetersiz stok: ${ilac.ad} (mevcut: ${mevcutStok})` };
    }
    // Miadi gecmis partiler satilamaz: satilabilir stok = stok - miadi gecmis parti miktari
    const gecmis = db
      .prepare('SELECT COALESCE(SUM(miktar), 0) AS n FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? AND miktar > 0 AND skt IS NOT NULL AND skt < ?')
      .get(ilacId, subeId, bugun).n;
    // Çevrimdışı satışta kutu verildi: miadı geçmiş partiden de olsa satış yazılır, uyarı bırakılır
    if (mevcutStok - gecmis < adet && !gerceklesmis) {
      return {
        kod: 400,
        hata: `${ilac.ad}: stoktaki ${gecmis} kutunun miadı geçmiş, satılamaz (satılabilir: ${Math.max(0, mevcutStok - gecmis)}). Miadı geçenleri Kalite sayfasından imha edin veya depoya iade edin.`
      };
    }
    hazirlanmis.push({ ilac, adet, mevcutStok, satilabilir: Math.max(0, mevcutStok - gecmis), gecmis, eksikOlabilir });
  }
  return { hazirlanmis };
}

// Boş alan indirimsizdir; 0-100 dışındaki ya da okunamayan değer NaN döner ve istek reddedilir
function indirimYuzdesiOku(deger) {
  if (deger === undefined || deger === null || deger === '') return 0;
  const n = tutarOku(deger);
  return n >= 0 && n <= 100 ? n : NaN;
}
const INDIRIM_HATASI = 'İndirim yüzdesi 0 ile 100 arasında bir sayı olmalı';

// Bekletilen sepetler: subedeki tum kasalar gorur (musteri baska kasaya gecebilir)
router.get('/bekleyen', (req, res) => {
  const rows = db
    .prepare(
      `SELECT b.*, u.ad_soyad AS kullanici_adi FROM bekleyen_sepetler b
       LEFT JOIN kullanicilar u ON u.id = b.kullanici_id
       WHERE b.sube_id = ? ORDER BY b.id`
    )
    .all(req.user.sube_id);
  res.json(rows.map((r) => ({ ...r, veri: JSON.parse(r.veri) })));
});

router.post('/bekleyen', (req, res) => {
  const veri = req.body.veri;
  if (!veri || !Array.isArray(veri.sepet) || !veri.sepet.length) return res.status(400).json({ error: 'Boş sepet bekletilemez' });
  const metin = JSON.stringify(veri);
  if (metin.length > 100000) return res.status(400).json({ error: 'Sepet çok büyük' });
  const sayi = db.prepare('SELECT COUNT(*) AS c FROM bekleyen_sepetler WHERE sube_id = ?').get(req.user.sube_id).c;
  if (sayi >= 20) return res.status(400).json({ error: 'En fazla 20 sepet bekletilebilir' });
  const info = db
    .prepare('INSERT INTO bekleyen_sepetler (sube_id, kullanici_id, etiket, veri) VALUES (?, ?, ?, ?)')
    .run(req.user.sube_id, req.user.id, req.body.etiket ? String(req.body.etiket).slice(0, 60) : null, metin);
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

// Geri alinan sepet silinir ve icerigi doner
router.post('/bekleyen/:id/geri-al', (req, res) => {
  const row = db.prepare('SELECT * FROM bekleyen_sepetler WHERE id = ? AND sube_id = ?').get(req.params.id, req.user.sube_id);
  if (!row) return res.status(404).json({ error: 'Bekleyen sepet bulunamadı' });
  db.prepare('DELETE FROM bekleyen_sepetler WHERE id = ?').run(row.id);
  res.json(JSON.parse(row.veri));
});

router.delete('/bekleyen/:id', (req, res) => {
  const info = db.prepare('DELETE FROM bekleyen_sepetler WHERE id = ? AND sube_id = ?').run(req.params.id, req.user.sube_id);
  if (!info.changes) return res.status(404).json({ error: 'Bekleyen sepet bulunamadı' });
  res.status(204).end();
});

// POS ekraninda sepet degistikce kampanyalarla birlikte tutarlari gosterir
router.post('/onizleme', (req, res) => {
  const { hazirlanmis, hata, kod } = sepetiHazirla(req.body.kalemler, req.user.sube_id);
  if (hata) return res.status(kod).json({ error: hata });
  const indirim = indirimYuzdesiOku(req.body.indirim_yuzdesi);
  if (Number.isNaN(indirim)) return res.status(400).json({ error: INDIRIM_HATASI });
  const hesap = sepetHesapla(hazirlanmis, indirim, req.user.sube_id);
  const musteri = req.body.musteri_id ? db.prepare('SELECT * FROM musteriler WHERE id = ?').get(req.body.musteri_id) : null;
  const puan = puanUygula(hesap, { musteri, puanKullan: req.body.puan_kullan, sgk: req.body.odeme_tipi === 'sgk' || req.body.sgk_recete });
  res.json({
    ...hesap,
    ...puan,
    toplam_tutar: Math.round((hesap.toplam_tutar - puan.puan_indirimi) * 100) / 100,
    kalemler: hesap.kalemler.map((k) => ({
      ilac_id: k.ilac.id,
      ilac_adi: k.ilac.ad,
      adet: k.adet,
      birim_fiyat: k.ilac.satis_fiyati,
      brut: k.brut,
      kalem_indirimi: k.kalem_indirimi,
      net: k.net,
      kampanya_id: k.kampanya_id,
      kampanya_adi: k.kampanya_adi
    }))
  });
});

// Aynı sepetin çevrimiçi denemesi ile kuyruktaki kaydı bu özetle karşılaştırılır (kişi ya da reçete bilgisi içermez).
// Karekodlar varsa özete girer: başka kutular aynı satış sayılmaz. Karekodsuz satışın özeti eski sürümle aynıdır.
function sepetOzeti({ kalemler, odeme_tipi, musteri_id, indirim_yuzdesi, karekodlar }) {
  const adetler = new Map();
  for (const k of Array.isArray(kalemler) ? kalemler : []) {
    const id = Number(k?.ilac_id);
    adetler.set(id, (adetler.get(id) || 0) + Number(k?.adet));
  }
  const sepet = [[...adetler].sort((a, b) => a[0] - b[0]), odeme_tipi || 'nakit', Number(musteri_id) || 0, indirimYuzdesiOku(indirim_yuzdesi)];
  if (Array.isArray(karekodlar) && karekodlar.length) sepet.push(karekodlar.map(String).sort());
  return createHash('sha256').update(JSON.stringify(sepet)).digest('hex');
}

router.post('/', (req, res) => {
  const { musteri_id, odeme_tipi, sgk_recete, kalemler, indirim_yuzdesi } = req.body;
  const subeId = req.user.sube_id;

  const aktarim = req.body.yerel_aktarim_id;
  const cevrimdisiTutar = req.body.cevrimdisi_tutari_kurus;
  if (cevrimdisiTutar !== undefined &&
      (!aktarim || !Number.isSafeInteger(cevrimdisiTutar) || cevrimdisiTutar < 0 || musteri_id || sgk_recete ||
       odeme_tipi !== 'nakit' || indirimYuzdesiOku(indirim_yuzdesi) !== 0)) {
    return res.status(400).json({ error: 'Çevrimdışı satış yalnızca müşteri seçilmeden ve nakit olarak kaydedilebilir.' });
  }
  if (aktarim != null) {
    if (typeof aktarim !== 'string' || !/^[0-9a-f-]{36}$/.test(aktarim)) return res.status(400).json({error:'Aktarım kimliği geçersiz.'});
    const onceki = db.prepare('SELECT id, sube_id, kullanici_id, tarih, toplam_tutar, odeme_tipi, cevrimdisi_ozet, iptal_tarihi FROM satislar WHERE yerel_aktarim_id = ?').get(aktarim);
    if (onceki) {
      const mesaj = 'Bu aktarım için satış zaten kaydedildi. Etiketi satış geçmişinden açın.';
      if (onceki.sube_id !== subeId || onceki.kullanici_id !== req.user.id) return res.status(409).json({ error: mesaj });
      // Eski sürümün kaydettiği çevrimdışı satışlarda özet bütün gövdeden alınmıştı
      const ayni = [sepetOzeti(req.body), createHash('sha256').update(JSON.stringify(req.body)).digest('hex')].includes(onceki.cevrimdisi_ozet);
      const iptal = onceki.iptal_tarihi != null;
      const kapali = require('../kasaKapanisSonrasi').kapaliBilgisi(subeId);
      if (ayni && !iptal && cevrimdisiTutar !== undefined && Math.round(onceki.toplam_tutar * 100) === cevrimdisiTutar) {
        return res.json({ id: onceki.id, toplam_tutar: onceki.toplam_tutar, tekrar: true, ...kapali });
      }
      // Sepet değiştiyse, tutar farklıysa ya da kayıt iptal edildiyse karar telefondaki eczacınındır; ikinci satış kendiliğinden yazılmaz
      return res.status(409).json({
        error: mesaj, kod: 'satis_kayitli', ayni, iptal, ...kapali,
        satis: {
          id: onceki.id, tarih: onceki.tarih, toplam_tutar: onceki.toplam_tutar, odeme_tipi: onceki.odeme_tipi,
          kalemler: db.prepare('SELECT ilac_adi AS ad, adet FROM satis_kalemleri WHERE satis_id = ? ORDER BY id').all(onceki.id)
        }
      });
    }
  }

  const indirim = indirimYuzdesiOku(indirim_yuzdesi);
  if (Number.isNaN(indirim)) return res.status(400).json({ error: INDIRIM_HATASI });
  // Ekranda müşteriye söylenen tutar (kuruş), isteğe bağlı; tanımı aşağıda, odenecek ile karşılaştırıldığı yerde
  const gosterilen = req.body.gosterilen_toplam_kurus ?? null;
  if (gosterilen !== null && (!Number.isSafeInteger(gosterilen) || gosterilen < 0)) return res.status(400).json({ error: 'Gösterilen tutar geçersiz' });
  const { hazirlanmis, hata, kod } = sepetiHazirla(kalemler, subeId, cevrimdisiTutar !== undefined);
  if (hata) return res.status(kod).json({ error: hata });

  // Kasiyer, yoneticinin belirledigi limitin ustunde sepet indirimi yapamaz
  if (req.user.rol === 'kasiyer') {
    const limit = isletmeAyarlari().kasiyer_indirim_limiti;
    if (indirim > limit) {
      return res.status(403).json({ error: `Kasiyer en fazla %${limit} indirim uygulayabilir; daha fazlası için eczacıya danışın` });
    }
  }

  const hesap = sepetHesapla(hazirlanmis, indirim, subeId);
  if (cevrimdisiTutar !== undefined) {
    if (hazirlanmis.some(({ ilac }) => ilac.receteli || ilac.recete_turu)) {
      return res.status(400).json({ error: 'Reçeteye tabi ürünler bağlantı varken satılabilir.' });
    }
    if (Math.round(hesap.toplam_tutar * 100) !== cevrimdisiTutar) {
      return res.status(409).json({
        error: 'Satış tutarı değişti. Bekleyen kaydı inceleyip kasada yeniden oluşturun.',
        kod: 'tutar_degisti', yeni_tutar_kurus: Math.round(hesap.toplam_tutar * 100)
      });
    }
  }

  const odemeTipi = odeme_tipi || 'nakit';
  if (!ODEME_TIPLERI.includes(odemeTipi)) return res.status(400).json({ error: 'Geçersiz ödeme tipi' });

  let musteri = null;
  if (musteri_id) {
    musteri = db.prepare('SELECT * FROM musteriler WHERE id = ?').get(musteri_id);
    if (!musteri) return res.status(404).json({ error: 'Müşteri bulunamadı' });
  }
  // Recete bilgisi: kirmizi/yesil receteli ilaclar recete no, dogru recete
  // turu, doktor ve hasta TC olmadan satilamaz (kontrollu ilac defteri icin)
  const recete = {
    recete_no: req.body.recete_no ? String(req.body.recete_no).trim() : null,
    recete_turu: req.body.recete_turu || null,
    recete_tarihi: typeof req.body.recete_tarihi === 'string' && req.body.recete_tarihi ? req.body.recete_tarihi : null,
    doktor_adi: req.body.doktor_adi ? String(req.body.doktor_adi).trim() : null,
    // Karttaki TC yalnizca gecerliyse kullanilir: baska programdan gelmis bozuk TC'li musteriye de satis yapilabilsin
    hasta_tc: req.body.hasta_tc ? String(req.body.hasta_tc).trim() : (musteri && /^[1-9]\d{10}$/.test(String(musteri.tc_no || '').trim()) ? String(musteri.tc_no).trim() : null)
  };
  if (recete.recete_turu && !Object.prototype.hasOwnProperty.call(RECETE_TURLERI, recete.recete_turu)) {
    return res.status(400).json({ error: 'Geçersiz reçete türü' });
  }
  if (req.body.recete_tarihi && !recete.recete_tarihi) return res.status(400).json({ error: 'Reçete tarihi geçersiz' });
  if (recete.recete_tarihi && !require('../zaman').gecerliGun(recete.recete_tarihi)) {
    return res.status(400).json({ error: 'Reçete tarihi geçersiz' });
  }
  if (recete.hasta_tc && !/^[1-9]\d{10}$/.test(recete.hasta_tc)) return res.status(400).json({ error: 'Hasta TC kimlik no 11 haneli olmalı' });
  for (const { ilac } of hazirlanmis) {
    if (!ilac.recete_turu) continue;
    const ad = RECETE_TURLERI[ilac.recete_turu];
    if (recete.recete_turu !== ilac.recete_turu) {
      return res.status(400).json({ error: `${ilac.ad} ${ad} reçeteyle satılır; reçete türünü seçin` });
    }
    if (KONTROLLU_TURLER.includes(ilac.recete_turu) && (!recete.recete_no || !recete.doktor_adi || !recete.hasta_tc)) {
      return res.status(400).json({ error: `${ilac.ad} kontrollü ilaçtır: reçete no, doktor ve hasta TC zorunlu` });
    }
  }

  // Karekodlu satis: seri no sepetteki urunle eslesmeli ve ayni kutu ikinci kez satilamaz
  // Çevrimdışı satışta kutu müşteriye çoktan verildi: sorunlu seri satışı durdurmaz, deftere yazılmaz ve uyarı bırakır
  const gerceklesmis = cevrimdisiTutar !== undefined;
  const karekod = kodlariCoz(req.body.karekodlar);
  if (karekod.hata) return res.status(400).json({ error: karekod.hata });
  const karekodIlac = [];
  const deftereYazilmaz = new Set();
  const karekodUyarilari = [];
  for (const k of karekod.kayitlar) {
    const eslesen = hazirlanmis.find((h) => gtinAnahtar(h.ilac.barkod) === gtinAnahtar(k.gtin));
    const transferde = transferKutusu(k.gtin, k.seri_no);
    const sorun = !eslesen ? { durum: 400, mesaj: `Karekod (seri ${k.seri_no}) sepetteki hiçbir ürünle eşleşmiyor` }
      : seriDurumu(k.gtin, k.seri_no) === 'satis' ? { durum: 409, mesaj: `${eslesen.ilac.ad}: seri ${k.seri_no} daha önce satılmış görünüyor` }
        : transferde ? { durum: 409, mesaj: `${eslesen.ilac.ad}: ${transferde.metin}; satılamaz` } : null;
    if (sorun && !gerceklesmis) return res.status(sorun.durum).json({ error: sorun.mesaj });
    if (sorun) {
      deftereYazilmaz.add(k);
      karekodUyarilari.push({ tur: 'karekod', ilac_id: eslesen?.ilac.id ?? null, ad: eslesen?.ilac.ad ?? `seri ${k.seri_no}`, parti_no: k.parti_no, mesaj: sorun.mesaj });
    }
    karekodIlac.push(eslesen?.ilac.id ?? null);
  }
  // Urun basina karekod sayisi satilan kutu sayisini gecemez (fazlasi ITS defterinde satilmis kalir, raftaki kutu bir daha satilamaz)
  const okutulanSayi = new Map();
  for (const id of karekodIlac) if (id) okutulanSayi.set(id, (okutulanSayi.get(id) || 0) + 1);
  for (const [id, sayi] of okutulanSayi) {
    const satilan = hazirlanmis.filter((h) => h.ilac.id === id).reduce((t, h) => t + h.adet, 0);
    if (sayi > satilan) {
      const ad = hazirlanmis.find((h) => h.ilac.id === id).ilac.ad;
      return res.status(400).json({ error: `${ad}: ${satilan} kutu satılıyor ama ${sayi} karekod okutuldu` });
    }
  }

  // Geri çağrılan ve miadı geçmiş parti: okutulan kutular ve stoktaki partiler denetlenir. Telefon okuttuğu her kutunun partisini
  // okutulan_partiler'de, seri numarası olanı ayrıca karekodlar'da gönderir; seri numarası olmayan kutunun tarihi (skt) parti satırındadır.
  // Çevrimdışı satışta kutu müşteriye çoktan verildi; satış yazılır, uyarı ve görev açılır.
  const partiBilgisi = req.body.okutulan_partiler;
  if (partiBilgisi != null && (!Array.isArray(partiBilgisi) || partiBilgisi.length > 500 ||
      partiBilgisi.some((p) => !p || typeof p !== 'object' || typeof p.parti_no !== 'string' || p.parti_no.length > 100))) {
    return res.status(400).json({ error: 'Okutulan parti bilgisi geçersiz' });
  }
  const okutulanPartiler = new Map(hazirlanmis.map((h) => [h.ilac.id, new Map()]));
  const kutuAnahtari = (ilacId, partiNo) => `${ilacId}|${GC.lotAnahtari(partiNo)}`;
  const karekodluKutu = new Map();
  karekod.kayitlar.forEach((k, i) => {
    if (!karekodIlac[i]) return;
    GC.okutulanEkle(okutulanPartiler.get(karekodIlac[i]), k.parti_no, k.skt);
    const anahtar = kutuAnahtari(karekodIlac[i], k.parti_no);
    if (k.parti_no) karekodluKutu.set(anahtar, (karekodluKutu.get(anahtar) || 0) + 1);
  });
  for (const p of partiBilgisi || []) {
    const harita = okutulanPartiler.get(Number(p.ilac_id));
    if (!harita) continue;
    // Karekoduyla da gelen kutu yukarıda sayıldı; ikinci kez sayılırsa okutulmamış kutu da onun partisinden düşerdi
    const anahtar = kutuAnahtari(Number(p.ilac_id), p.parti_no);
    const sayilan = karekodluKutu.get(anahtar) || 0;
    if (sayilan) karekodluKutu.set(anahtar, sayilan - 1);
    else GC.okutulanEkle(harita, p.parti_no, gecerliGun(p.skt) ? p.skt : undefined);
  }
  // Çevrimdışı satışta miat, telefonun satışı yazdığı güne göredir: son gününde satılıp ertesi gün gönderilen kutu uyarı bırakmaz
  const bugun = yerelGun();
  const satisGunu = gerceklesmis && gecerliGun(req.body.cevrimdisi_gunu) && req.body.cevrimdisi_gunu < bugun ? req.body.cevrimdisi_gunu : bugun;
  if (!gerceklesmis) {
    for (const { ilac, adet, satilabilir } of hazirlanmis) {
      const engel = GC.okutulanEngeli(subeId, ilac, okutulanPartiler.get(ilac.id))
        || GC.stokEngeli(subeId, ilac, adet, satilabilir, bugun, okutulanPartiler.get(ilac.id));
      if (engel) return res.status(409).json({ error: engel, kod: 'geri_cagirma' });
      const miat = GC.miatEngeli(ilac, GC.miadiGecenKutular(subeId, ilac.id, okutulanPartiler.get(ilac.id), bugun));
      if (miat) return res.status(409).json({ error: miat, kod: 'skt_gecmis' });
    }
  }

  // Sadakat puani: kullanilan puan toplamdan duser, kazanilacak puan hesaplanir
  const puan = puanUygula(hesap, { musteri, puanKullan: req.body.puan_kullan, sgk: odemeTipi === 'sgk' || sgk_recete });
  if (puan.puan_hatasi) return res.status(400).json({ error: puan.puan_hatasi });
  hesap.toplam_tutar = Math.round((hesap.toplam_tutar - puan.puan_indirimi) * 100) / 100;

  // Hediye ceki: satisin tamami ya da bir kismi cekle odenir. Satis tutari (ciro) degismez; kalan nakit/kart ile odenir.
  let cek = null;
  let cekTutari = 0;
  if (req.body.hediye_ceki_kodu != null && req.body.hediye_ceki_kodu !== '') {
    if (typeof req.body.hediye_ceki_kodu !== 'string') return res.status(400).json({ error: 'Hediye çeki kodu geçersiz' });
    if (!['nakit', 'kredi_karti', 'karma'].includes(odemeTipi) || sgk_recete) return res.status(400).json({ error: 'Hediye çeki yalnızca nakit ya da kartlı satışta kullanılır' });
    if (cevrimdisiTutar !== undefined) return res.status(400).json({ error: 'Çevrimdışı satışta hediye çeki kullanılamaz' });
    const bulunan = require('../hediyeCeki').kullanilabilirCek(subeId, req.body.hediye_ceki_kodu);
    if (bulunan.hata) return res.status(bulunan.kod).json({ error: bulunan.hata });
    cek = bulunan.cek;
    const istenen = req.body.hediye_ceki_tutari;
    cekTutari = Math.round((istenen == null || istenen === '' ? Math.min(cek.bakiye, hesap.toplam_tutar) : tutarOku(istenen)) * 100) / 100;
    if (!(cekTutari > 0) || cekTutari > cek.bakiye + 0.001 || cekTutari > hesap.toplam_tutar + 0.001) {
      return res.status(400).json({ error: `Hediye çekinden 0'dan büyük, en fazla ${tlMetni(Math.min(cek.bakiye, hesap.toplam_tutar))} kullanılabilir` });
    }
  }
  // Anlasmali ozel sigorta: kurum payi alacak olur (ciro degismez), hasta kalanini oder
  let sigorta = null;
  if (req.body.sigorta_kurum_id != null && req.body.sigorta_kurum_id !== '') {
    if (!['nakit', 'kredi_karti', 'karma'].includes(odemeTipi) || sgk_recete) return res.status(400).json({ error: 'Özel sigorta yalnızca nakit ya da kartlı satışta kullanılır' });
    if (cevrimdisiTutar !== undefined) return res.status(400).json({ error: 'Çevrimdışı satışta özel sigorta kullanılamaz' });
    const kurum = require('../ozelSigorta').kurumGetir(subeId, Number(req.body.sigorta_kurum_id));
    if (!kurum || !kurum.aktif) return res.status(400).json({ error: 'Sigorta kurumu bulunamadı ya da pasif' });
    const tutar = Math.round(tutarOku(req.body.sigorta_tutari) * 100) / 100;
    const enFazla = Math.round((hesap.toplam_tutar - cekTutari) * 100) / 100;
    if (!(tutar > 0) || tutar > enFazla + 0.001) return res.status(400).json({ error: `Kurum payı 0 ile ${tlMetni(enFazla)} arasında olmalı` });
    const provHam = req.body.sigorta_provizyon;
    if (provHam != null && typeof provHam !== 'string' && typeof provHam !== 'number') return res.status(400).json({ error: 'Provizyon no metin olmalı' });
    const provizyon = provHam == null ? '' : String(provHam).trim();
    if (provizyon.length > 50) return res.status(400).json({ error: 'Provizyon no en fazla 50 karakter' });
    sigorta = { kurum, tutar, provizyon: provizyon || null };
  }
  const sigortaTutari = sigorta ? sigorta.tutar : 0;
  const odenecek = Math.round((hesap.toplam_tutar - cekTutari - sigortaTutari) * 100) / 100;

  // Ciddi uyarı, açık onay olmadan satışı durdurur. Çevrimdışı satışta kutu çoktan verildi: reddedilmez, uyarı döner.
  const ciddi = require('../satisEtkilesimi').ciddiUyarilar(hazirlanmis.map((h) => h.ilac.id), musteri?.id ?? null);
  const ciddiOnayli = Boolean(ciddi) && req.body.ciddi_etkilesim_onayi === true;
  if (ciddi && !ciddiOnayli && !gerceklesmis) {
    return res.status(409).json({
      error: `Kayıtlı ciddi uyarı var: ${ciddi.urunMetni}. Satış için onay gerekir. Onay sorulmuyorsa uygulamayı yenileyin.`,
      kod: 'ciddi_etkilesim', ...ciddi.uyari
    });
  }

  // gosterilen_toplam_kurus, ekrandaki büyük "Toplam"dır: kampanya, yüzde indirimi ve kullanılan puan düşülmüş tutardan hediye
  // çeki ve özel sigorta payı çıkınca müşteriden alınacak TL. SGK'lı satışta kurum payı ayrılmaz (ekran da ayırmaz), veresiyede
  // borca yazılacak tutardır; karma ödemede nakit + kart toplamı, dövizde TL karşılığıdır. Ödeme dökümü eski tutara göre
  // bölünmüş olacağından döviz ve karma denetiminden önce bakılır. Çevrimdışı satışın kendi denetimi yukarıdadır.
  const odenecekKurus = Math.round(odenecek * 100);
  if (gosterilen !== null && !gerceklesmis && gosterilen !== odenecekKurus) {
    return res.status(409).json({
      error: `Tutar değişti: ${tlMetni(gosterilen / 100)} yerine ${tlMetni(odenecek)}. Yeni tutarı onaylayıp yeniden deneyin.`,
      kod: 'tutar_degisti', yeni_tutar_kurus: odenecekKurus
    });
  }

  // Dovizli nakit: musteri yabanci parayla oder, para ustu TL verilir
  let doviz = null;
  if (req.body.doviz && typeof req.body.doviz === 'object') {
    if (odemeTipi !== 'nakit') return res.status(400).json({ error: 'Döviz yalnızca nakit ödemede alınır' });
    if (cevrimdisiTutar !== undefined) return res.status(400).json({ error: 'Çevrimdışı satışta döviz alınamaz' });
    if (!(odenecek > 0)) return res.status(400).json({ error: 'Ödenecek tutar yok; döviz alınamaz' });
    doviz = require('../doviz').dovizHesapla(req.body.doviz.cins, req.body.doviz.tutar, odenecek);
    if (doviz.hata) return res.status(400).json({ error: doviz.hata });
  }

  // Karma odeme: nakit + kart kirilimi (cekten kalan) tutarla birebir tutmali
  let odemeler = null;
  if (odemeTipi === 'karma') {
    odemeler = (Array.isArray(req.body.odemeler) ? req.body.odemeler : [])
      .filter((o) => o && typeof o === 'object')
      .map((o) => ({ odeme_tipi: o.odeme_tipi, tutar: Math.round(Number(o.tutar) * 100) / 100 }))
      .filter((o) => o.tutar > 0);
    if (odemeler.some((o) => !['nakit', 'kredi_karti'].includes(o.odeme_tipi) || !Number.isFinite(o.tutar))) {
      return res.status(400).json({ error: 'Bölünmüş ödemede yalnızca nakit ve kart kullanılabilir' });
    }
    if (odemeler.length < 2) return res.status(400).json({ error: 'Bölünmüş ödeme en az iki parçadan oluşmalı' });
    const toplam = odemeler.reduce((t, o) => t + o.tutar, 0);
    if (Math.abs(toplam - odenecek) > 0.009) {
      return res.status(400).json({ error: `Ödemelerin toplamı (${toplam.toFixed(2)}) ${cekTutari || sigortaTutari ? 'hastanın ödeyeceği tutara' : 'satış tutarına'} (${odenecek.toFixed(2)}) eşit olmalı` });
    }
  }

  if (odemeTipi === 'veresiye') {
    if (!musteri) return res.status(400).json({ error: 'Veresiye satış için müşteri seçilmelidir' });
    if (musteri.grup_id) {
      const grup = db.prepare('SELECT "limit" FROM musteri_gruplari WHERE id = ? AND sube_id = ?').get(musteri.grup_id, subeId);
      if (grup?.limit != null) {
        const bakiye = grupBakiyesi(musteri.grup_id, subeId);
        if (Math.round(hesap.toplam_tutar * 100) + bakiye > Math.round(grup.limit * 100)) {
          return res.status(400).json({ error: 'Ortak veresiye limiti aşılıyor' });
        }
      }
    }
    if (musteri.veresiye_limiti != null) {
      const yeniBakiye = musteriBakiyesi(musteri.id) + hesap.toplam_tutar;
      if (yeniBakiye > musteri.veresiye_limiti + 0.001) {
        return res.status(400).json({
          error: `Veresiye limiti aşılıyor (limit: ${tlMetni(musteri.veresiye_limiti)}, mevcut borç: ${tlMetni(musteriBakiyesi(musteri.id))})`
        });
      }
    }
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    const satisInfo = db
      .prepare(
        `INSERT INTO satislar (musteri_id, sube_id, kullanici_id, ara_toplam, kampanya_indirimi, indirim_tutari, toplam_tutar, odeme_tipi, sgk_recete,
                               puan_indirimi, kullanilan_puan, kazanilan_puan, recete_no, recete_turu, recete_tarihi, doktor_adi, hasta_tc)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        musteri_id || null,
        subeId,
        req.user.id,
        hesap.ara_toplam,
        hesap.kampanya_indirimi,
        hesap.indirim_tutari,
        hesap.toplam_tutar,
        odemeTipi,
        sgk_recete ? 1 : 0,
        puan.puan_indirimi,
        puan.kullanilan_puan,
        puan.kazanilacak_puan,
        recete.recete_no,
        recete.recete_turu,
        recete.recete_tarihi,
        recete.doktor_adi,
        recete.hasta_tc
      );

    const satisId = satisInfo.lastInsertRowid;
    if (aktarim) db.prepare('UPDATE satislar SET yerel_aktarim_id = ?, cevrimdisi_ozet = ? WHERE id = ?').run(aktarim, sepetOzeti(req.body), satisId);
    if (ciddiOnayli) db.prepare("UPDATE satislar SET etkilesim_onaylayan_id = ?, etkilesim_onay_tarihi = datetime('now') WHERE id = ?").run(req.user.id, satisId);
    const insertKalem = db.prepare(
      `INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam, kalem_indirimi, kampanya_id, kampanya_adi, satista_receteli, kamu_fiyati)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT kamu_fiyati FROM ilac_bilgi WHERE ilac_id = ?))`
    );
    // Stok, okunan degere gore degil yerinde azaltilir: sepet denetlendikten sonra yazma kilidini bekleyen
    // satisin arasinda baska bir baglanti (aktarim iscisi, diger kasa) stogu degistirdiyse onun yazdigi kaybolmasin.
    const updateStok = db.prepare('UPDATE ilac_stok SET stok = stok - ? WHERE ilac_id = ? AND sube_id = ? AND stok >= ?');
    const insertHareket = db.prepare(
      `INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, ?, 'cikis', ?, ?)`
    );

    const insertKalemParti = db.prepare(
      'INSERT INTO satis_kalemi_partileri (satis_kalem_id, parti_id, adet) VALUES (?, ?, ?)'
    );

    // Kalem ara_toplam'i kampanya indirimi dusulmus net tutardir (raporlardaki ciro buna dayanir)
    // Kullanim talimati (istege bagli) urun bazinda: ayni urun iki satirdaysa dolu olani alinir
    const kullanimlar = new Map();
    for (const k of kalemler) {
      const metin = k.kullanim ? String(k.kullanim).trim().slice(0, 200) : '';
      if (metin) kullanimlar.set(Number(k.ilac_id), metin);
    }
    const kullanimYaz = db.prepare('UPDATE satis_kalemleri SET kullanim = ? WHERE id = ?');
    // Kasadaki oneriden eklenen urunler (personel performansinda "oneri satisi")
    const oneriIdleri = new Set(kalemler.filter((k) => k.oneri).map((k) => Number(k.ilac_id)));
    const oneriYaz = db.prepare('UPDATE satis_kalemleri SET oneri = 1 WHERE id = ?');

    const geriCagirmaUyarilari = [...karekodUyarilari];
    if (ciddi && !ciddiOnayli) {
      geriCagirmaUyarilari.push({ tur: 'ciddi_etkilesim', ilac_id: null, ad: ciddi.urunMetni, parti_no: null,
        mesaj: `Kayıtlı ciddi uyarı var: ${ciddi.urunMetni}. Satış bağlantı yokken onay sorulmadan yapılmış.` });
    }
    hesap.kalemler.forEach((k, idx) => {
      const { ilac, adet } = k;
      const kalemInfo = insertKalem.run(
        satisId, ilac.id, ilac.ad, adet, ilac.satis_fiyati, ilac.alis_fiyati, k.net, k.kalem_indirimi, k.kampanya_id, k.kampanya_adi, ilac.receteli ? 1 : 0, ilac.id
      );
      if (kullanimlar.has(ilac.id)) kullanimYaz.run(kullanimlar.get(ilac.id), kalemInfo.lastInsertRowid);
      if (oneriIdleri.has(ilac.id)) oneriYaz.run(kalemInfo.lastInsertRowid);
      const { satilabilir, gecmis, eksikOlabilir } = hazirlanmis[idx];
      const okutulan = okutulanPartiler.get(ilac.id);
      let dus = adet;
      if (gerceklesmis) {
        // Okutulan kutunun partisi düşünce haritadan çıkar; miat bu yüzden önce okunur. Geri çağrılan kutunun kendi uyarısı vardır.
        const lotlar = GC.acikLotlar(subeId, ilac.id);
        const gecenler = (gun) => GC.miadiGecenKutular(subeId, ilac.id, okutulan, gun).filter((x) => !lotlar.has(x.lot));
        geriCagirmaUyarilari.push(...GC.miatUyarilari(ilac, gecenler(satisGunu), true));
        dus = Math.min(adet, hazirlanmis[idx].mevcutStok, satilabilir + (eksikOlabilir ? Math.min(gecmis, gecenler(bugun).length) : gecmis));
      }
      if (dus && !updateStok.run(dus, ilac.id, subeId, dus).changes) {
        const kalan = db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?').get(ilac.id, subeId)?.stok ?? 0;
        throw Object.assign(new Error(`Yetersiz stok: ${ilac.ad} (mevcut: ${kalan})`), { status: 409 });
      }
      hazirlanmis[idx].mevcutStok = db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?').get(ilac.id, subeId).stok + dus;
      // Okutulan kutu kendi partisinden, kalani SKT'si en yakin partiden duser (geri cagrilan parti atlanir); iade icin dagilimi sakla
      const cikis = GC.satisPartileri({ subeId, ilac, adet: dus, eksik: adet - dus, okutulan, enErkenSkt: bugun, gerceklesmis, gecerliStok: satilabilir, satisGunu });
      geriCagirmaUyarilari.push(...cikis.uyarilar);
      for (const d of cikis.dagilim) {
        insertKalemParti.run(kalemInfo.lastInsertRowid, d.parti_id, d.adet);
      }
      maliyetiTamamla(kalemInfo.lastInsertRowid, ilac, adet, cikis.dagilim);
      if (dus) insertHareket.run(ilac.id, subeId, dus, `Satış #${satisId}`);
      if (dus < adet) {
        geriCagirmaUyarilari.push({ tur: 'stok_kaydi', ilac_id: ilac.id, ad: ilac.ad, parti_no: null,
          mesaj: `${ilac.ad}: satılan ${adet - dus} kutu stok kaydında yoktu. Raftaki kutuları sayın.` });
      }
    });

    GC.gorevAc(subeId, req.user.id, satisId, geriCagirmaUyarilari);
    karekod.kayitlar.forEach((k, i) => {
      if (!deftereYazilmaz.has(k)) hareketYaz({ subeId, tip: 'satis', k, ilacId: karekodIlac[i], satisId, kullaniciId: req.user.id });
    });

    if (musteri) {
      puanHareketi(musteri.id, -puan.kullanilan_puan, `Satış #${satisId} puan kullanımı`, satisId);
      puanHareketi(musteri.id, puan.kazanilacak_puan, `Satış #${satisId} kazanım`, satisId);
    }

    if (cek) {
      db.prepare('UPDATE satislar SET hediye_ceki_id = ?, hediye_ceki_tutari = ? WHERE id = ?').run(cek.id, cekTutari, satisId);
      require('../hediyeCeki').cekleOde(cek.id, satisId, cekTutari);
    }
    if (sigorta) {
      db.prepare('UPDATE satislar SET sigorta_kurum_id = ?, sigorta_tutari = ?, sigorta_provizyon = ? WHERE id = ?').run(sigorta.kurum.id, sigorta.tutar, sigorta.provizyon, satisId);
    }
    if (doviz) {
      db.prepare('UPDATE satislar SET doviz_cinsi = ?, doviz_tutari = ?, doviz_kuru = ? WHERE id = ?').run(doviz.cins, doviz.tutar, doviz.kur, satisId);
    }

    if (odemeler) {
      const odemeEkle = db.prepare('INSERT INTO satis_odemeleri (satis_id, odeme_tipi, tutar) VALUES (?, ?, ?)');
      for (const o of odemeler) odemeEkle.run(satisId, o.odeme_tipi, o.tutar);
    }

    if (odemeTipi === 'veresiye') {
      cariHareketEkle({
        musteri_id: musteri.id,
        sube_id: subeId,
        tip: 'borc',
        tutar: hesap.toplam_tutar,
        satis_id: satisId,
        aciklama: `Satış #${satisId}`,
        kullanici_id: req.user.id
      });
    }

    db.exec('COMMIT');

    const satis = db.prepare('SELECT * FROM satislar WHERE id = ?').get(satisId);
    const items = db.prepare('SELECT * FROM satis_kalemleri WHERE satis_id = ?').all(satisId);
    if (req.user.rol === 'kasiyer') {
      for (const k of items) delete k.alis_fiyati;
      // Karttaki TC satisa otomatik yazilir; kasiyer listede ve satis ekraninda goremedigi TC'yi yanittan da almaz
      delete satis.hasta_tc;
    }
    const dusukStokUyarisi = hazirlanmis
      .filter((k) => k.mevcutStok - k.adet <= k.ilac.kritik_stok)
      .map((k) => ({ ilac_id: k.ilac.id, ad: k.ilac.ad, kalan_stok: Math.max(0, k.mevcutStok - k.adet) }));

    const odemeDokumu = db.prepare('SELECT odeme_tipi, tutar FROM satis_odemeleri WHERE satis_id = ?').all(satisId);
    res.status(201).json({ ...satis, kalemler: items, odemeler: odemeDokumu, kritik_stok_uyarisi: dusukStokUyarisi, uyarilar: geriCagirmaUyarilari, ...(doviz ? { doviz_tl: doviz.tl, doviz_para_ustu: doviz.para_ustu } : {}), ...require('../kasaKapanisSonrasi').kapaliBilgisi(subeId) });
  } catch (err) {
    db.exec('ROLLBACK');
    if (err.status === 409) return res.status(409).json({ error: err.message, kod: err.kod });
    // Neden hata gunlugune yazilir; yoksa kasada yalnizca "olusturulamadi" gorunur ve sebep kaybolur
    require('../hataGunlugu').hataKaydet('satis', err.message, { yigin: String(err.stack || '').split('\n').slice(0, 6).join(' | ') });
    res.status(500).json({ error: 'Satış oluşturulamadı' });
  }
});

router.get('/', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  const { baslangic, bitis, musteri_id } = req.query;

  let sql = `
    SELECT sa.*, m.ad_soyad AS musteri_adi, k.ad_soyad AS satan_kullanici, s.ad AS sube_adi,
      (SELECT ad_soyad FROM kullanicilar WHERE id = sa.iptal_eden_id) AS iptal_eden,
      (SELECT COUNT(*) FROM satis_kalemleri sk WHERE sk.satis_id = sa.id) AS kalem_sayisi
    FROM satislar sa
    LEFT JOIN musteriler m ON m.id = sa.musteri_id
    LEFT JOIN kullanicilar k ON k.id = sa.kullanici_id
    LEFT JOIN subeler s ON s.id = sa.sube_id
    WHERE 1=1
  `;
  const params = [];
  if (subeId) {
    sql += ' AND sa.sube_id = ?';
    params.push(subeId);
  }
  if (baslangic) {
    sql += ` AND ${sqlYerelGun('sa.tarih')} >= ?`;
    params.push(baslangic);
  }
  if (bitis) {
    sql += ` AND ${sqlYerelGun('sa.tarih')} <= ?`;
    params.push(bitis);
  }
  if (musteri_id) {
    sql += ' AND sa.musteri_id = ?';
    params.push(Number(musteri_id));
  }
  // ?limit=6 gibi kucuk listeler (ana sayfa) icin; gecersiz ya da tekrarlanan deger 500 sayilir
  const limitHam = typeof req.query.limit === 'string' ? Number.parseInt(req.query.limit, 10) : NaN;
  const limit = Number.isInteger(limitHam) && limitHam >= 1 && limitHam <= 500 ? limitHam : 500;
  sql += ' ORDER BY sa.tarih DESC, sa.id DESC LIMIT ?';
  params.push(limit);

  const rows = db.prepare(sql).all(...params);
  // Kasiyer hastanin TC kimlik numarasini listede de gormez (tek satis ekranindaki kuralla ayni)
  if (req.user.rol === 'kasiyer') for (const r of rows) delete r.hasta_tc;
  res.json(rows);
});

// Ana sayfa paneli: son 14 gunun gunluk cirosu, son 30 / onceki 30 gun kategori dagilimi
// ve son satislar. Gunler yerel saate gore gruplanir.
// SGK recete gruplari (A/B/C), bugun ve bu ay: kayitlara gore (Medula fatura dokumu degil). Yalnizca yonetici.
router.get('/sgk-gruplari', requireRole('admin', 'eczaci'), (req, res) => {
  const bugun = yerelGun();
  const subeId = req.user.sube_id;
  res.json({
    bugun: sgkGruplari(subeId, bugun, bugun),
    ay: sgkGruplari(subeId, bugun.slice(0, 8) + '01', bugun),
    kaynak: 'kayitlar',
    c_ayirt_edilemiyor: true
  });
});

router.get('/panel-ozet', (req, res) => {
  const kurus = (n) => Math.round(n * 100) / 100;
  const fark = sqlSaatFarki();
  const subeId = req.user.sube_id;
  const simdi = yerelSimdi();
  const gunOnce = (n) => {
    const d = new Date(simdi.getTime());
    d.setUTCDate(d.getUTCDate() - n);
    return d.toISOString().slice(0, 10);
  };
  const bugun = gunOnce(0);
  const iadeGoster = req.user.rol === 'admin' || req.user.rol === 'eczaci';
  const tahsilatGoster = req.user.rol !== 'kasiyer' || !isletmeAyarlari().kor_kapanis;
  const baglanti = dbContext.getStore() || baseDb;
  const onbellekKullan = satisOzeti.bayrakAcik();
  const alan = onbellekKullan ? panelOnbellekAlani(baglanti) : null;
  const onbellekAnahtar = alan ? `${subeId}|${bugun}|${fark}|${tahsilatGoster}|${iadeGoster}` : null;
  if (alan) {
    const t = performance.now();
    for (const [k, v] of alan.sonuclar) {
      if (v.bitis <= t) alan.sonuclar.delete(k);
    }
    const kayit = alan.sonuclar.get(onbellekAnahtar);
    if (kayit) return res.json(kayit.sonuc);
  }

  // Gölge özet (server/satisOzeti.js) okunabilirse gün/ay/kategori/ürün toplamları oradan gelir.
  // Bayrak kapalıysa ya da özet hazır değilse aynı sonuçlar ham defterden hesaplanır.
  const golge = satisOzeti.okunabilir(db, subeId);
  const ayBasi = (i) => new Date(Date.UTC(simdi.getUTCFullYear(), simdi.getUTCMonth() - i, 1)).toISOString().slice(0, 10);

  // Ciro iadeler düşülmüş tutardır (netCiro.js). İadeler özet tablosunda yoktur; iki yolda da defterden, iade gününden okunur.
  const ilkGun = [ayBasi(11), gunOnce(13)].sort()[0];
  const iadeGunleri = new Map(db.prepare(
    `SELECT date(tarih, ?) AS gun, SUM(iade_tutari) AS tutar FROM (${iadeFisleri('i.sube_id = ? AND i.tarih >= ?')}) GROUP BY gun`
  ).all(fark, subeId, yerelGunUtcBaslangic(ilkGun)).map((r) => [r.gun, r.tutar]));
  const aydakiIade = (ay) => [...iadeGunleri].reduce((t, [gun, tutar]) => (gun.startsWith(ay) ? t + tutar : t), 0);

  let gunHaritasi;
  let golgeAylar = null;
  if (golge) {
    // 14 gunluk ve 12 aylik veriyi tek satis_ozet_gun okumasinda topla (en cok ~366 satir).
    const gun13 = gunOnce(13);
    const ilkAy = ayBasi(11);
    const sonAySinir = ayBasi(-1);
    const baslangicGun = ilkAy < gun13 ? ilkAy : gun13;
    const tumGunler = db
      .prepare(
        `SELECT gun, toplam_tutar AS toplam, satis_adedi AS adet
         FROM satis_ozet_gun WHERE sube_id = ? AND gun >= ? AND gun < ? AND satis_adedi <> 0`
      )
      .all(subeId, baslangicGun, sonAySinir);
    gunHaritasi = {};
    golgeAylar = {};
    for (const r of tumGunler) {
      if (r.gun >= gun13) gunHaritasi[r.gun] = r;
      if (r.gun >= ilkAy) {
        const ay = r.gun.slice(0, 7);
        const mevcut = golgeAylar[ay];
        if (mevcut) {
          mevcut.toplam += r.toplam;
          mevcut.adet += r.adet;
        } else {
          golgeAylar[ay] = { toplam: r.toplam, adet: r.adet };
        }
      }
    }
  } else {
    const gunlukSatirlar = db
      .prepare(
        `SELECT date(tarih, ?) AS gun, SUM(toplam_tutar) AS toplam, COUNT(*) AS adet
         FROM satislar WHERE ${iptalsizSatis()} AND sube_id = ? AND tarih >= ? GROUP BY gun`
      )
      .all(fark, subeId, yerelGunUtcBaslangic(gunOnce(13)));
    gunHaritasi = Object.fromEntries(gunlukSatirlar.map((r) => [r.gun, r]));
  }
  const gunluk = [];
  for (let i = 13; i >= 0; i--) {
    const gun = gunOnce(i);
    const r = gunHaritasi[gun];
    gunluk.push({ gun, toplam: kurus((r ? r.toplam : 0) - (iadeGunleri.get(gun) || 0)), adet: r ? r.adet : 0 });
  }

  // Kategori karsilastirmasi: son 30 gun / onceki 30 gun (yarim ay ile tam ayi kiyaslamamak icin)
  // Eşit toplamlarda sıra kategori adıyla sabitlenir (iki yol aynı sırayı verir).
  const kategoriSatirlari = golge
    ? db
      .prepare(
        `SELECT kategori, SUM(CASE WHEN gun >= ? THEN ciro ELSE 0 END) AS son_30, SUM(CASE WHEN gun < ? THEN ciro ELSE 0 END) AS onceki_30
         FROM (SELECT gun, kategori, ciro FROM satis_ozet_kategori WHERE sube_id = ? AND gun >= ? AND kalem_sayisi <> 0
           UNION ALL
           SELECT date(x.tarih, ?), COALESCE(NULLIF(TRIM(il.kategori), ''), 'Diğer'), x.ciro
           FROM (${iadeKalemleri('i.sube_id = ? AND i.tarih >= ?')}) x JOIN ilaclar il ON il.id = x.ilac_id)
         GROUP BY 1 ORDER BY son_30 DESC, onceki_30 DESC, 1`
      )
      .all(gunOnce(29), gunOnce(29), subeId, gunOnce(59), fark, subeId, yerelGunUtcBaslangic(gunOnce(59)))
    : db
      .prepare(
        `SELECT COALESCE(NULLIF(TRIM(il.kategori), ''), 'Diğer') AS kategori,
                SUM(CASE WHEN x.tarih >= ? THEN x.ciro ELSE 0 END) AS son_30,
                SUM(CASE WHEN x.tarih < ? THEN x.ciro ELSE 0 END) AS onceki_30
         FROM (${ciroKalemleri('sa.sube_id = ? AND sa.tarih >= ?', 'i.sube_id = ? AND i.tarih >= ?')}) x
         JOIN ilaclar il ON il.id = x.ilac_id
         GROUP BY 1 ORDER BY son_30 DESC, onceki_30 DESC, 1`
      )
      .all(...Array(2).fill(yerelGunUtcBaslangic(gunOnce(29))), ...Array(2).fill([subeId, yerelGunUtcBaslangic(gunOnce(59))]).flat());
  // Radar okunakli kalsin diye en fazla 6 eksen: ilk 5 kategori + "Diğer"
  let kategoriler = kategoriSatirlari;
  if (kategoriSatirlari.length > 6) {
    const kalan = kategoriSatirlari.slice(5);
    kategoriler = kategoriSatirlari.slice(0, 5).concat({
      kategori: 'Diğer',
      son_30: kalan.reduce((t, r) => t + r.son_30, 0),
      onceki_30: kalan.reduce((t, r) => t + r.onceki_30, 0)
    });
  }
  kategoriler = kategoriler.map((k) => ({
    kategori: k.kategori,
    son_30: Math.round(k.son_30 * 100) / 100,
    onceki_30: Math.round(k.onceki_30 * 100) / 100
  }));

  const sonSatislar = db
    .prepare(
      `SELECT sa.id, sa.tarih, sa.toplam_tutar, sa.odeme_tipi, sa.iptal_tarihi, m.ad_soyad AS musteri_adi,
              (SELECT COUNT(*) FROM satis_kalemleri WHERE satis_id = sa.id) AS kalem_sayisi,
              (SELECT ilac_adi FROM satis_kalemleri WHERE satis_id = sa.id ORDER BY id LIMIT 1) AS ilk_urun
       FROM satislar sa LEFT JOIN musteriler m ON m.id = sa.musteri_id
       WHERE sa.sube_id = ? ORDER BY sa.tarih DESC, sa.id DESC LIMIT 6`
    )
    .all(subeId);
  const sonIadeler = iadeGoster ? db.prepare(
    `SELECT i.id, i.satis_id, i.tarih, i.odeme_tipi, i.toplam_tutar, u.ad_soyad AS kullanici_adi
     FROM iadeler i LEFT JOIN kullanicilar u ON u.id = i.kullanici_id
     WHERE ${iptalsizIade('i')} AND i.sube_id = ? ORDER BY i.tarih DESC, i.id DESC LIMIT 6`
  ).all(subeId) : [];

  // Gosterge paneli: bugunun saatlik cirosu (yerel saat), son 12 ay ve son 7 gunun en cok satani
  const { bas: bugunBas, bit: bugunBit } = yerelGunUtcAraligi(gunOnce(0));
  const saatHaritasi = Object.fromEntries(
    db
      .prepare(
        `SELECT CAST(strftime('%H', tarih, ?) AS INTEGER) AS saat, SUM(ciro) AS toplam, SUM(satis) AS adet
         FROM (${ciroFisleri('sa.sube_id = ? AND sa.tarih >= ? AND sa.tarih < ?', 'i.sube_id = ? AND i.tarih >= ? AND i.tarih < ?')}) GROUP BY saat`
      )
      .all(fark, subeId, bugunBas, bugunBit, subeId, bugunBas, bugunBit)
      .map((r) => [r.saat, r])
  );
  const saatlikTam = [];
  for (let saat = 0; saat < 24; saat++) {
    const r = saatHaritasi[saat];
    saatlikTam.push({ saat, toplam: r ? Math.round(r.toplam * 100) / 100 : 0, adet: r ? r.adet : 0 });
  }
  const { adet: bugunRecete } = db.prepare(
    `SELECT COUNT(DISTINCT NULLIF(TRIM(recete_no), '')) AS adet
     FROM satislar WHERE ${iptalsizSatis()} AND sube_id = ? AND tarih >= ? AND tarih < ?`
  ).get(subeId, bugunBas, bugunBit);

  // Satışların ödeme dağılımı (iadeler düşülmez: hangi ödemenin geri verildiği kasa raporundadır). Karma ödemeler kendi kayıtlı nakit/kart parçalarına ayrılır.
  let tahsilat = null;
  if (tahsilatGoster) {
    const satirlar = db.prepare(
      `SELECT sa.odeme_tipi,
              SUM(sa.toplam_tutar - COALESCE(sa.hediye_ceki_tutari, 0) - COALESCE(sa.sigorta_tutari, 0)) AS toplam,
              SUM(sa.hediye_ceki_tutari) AS hediye_ceki, SUM(sa.sigorta_tutari) AS ozel_sigorta
       FROM satislar sa WHERE ${iptalsizSatis('sa')} AND sa.sube_id = ? AND sa.tarih >= ? AND sa.tarih < ? GROUP BY sa.odeme_tipi`
    ).all(subeId, bugunBas, bugunBit);
    tahsilat = { nakit: 0, kredi_karti: 0, sgk: 0, veresiye: 0, karma: 0, hediye_ceki: 0, ozel_sigorta: 0 };
    for (const satir of satirlar) {
      if (ODEME_TIPLERI.includes(satir.odeme_tipi)) tahsilat[satir.odeme_tipi] = satir.toplam;
      tahsilat.hediye_ceki += satir.hediye_ceki || 0;
      tahsilat.ozel_sigorta += satir.ozel_sigorta || 0;
    }
    if (satirlar.some((satir) => satir.odeme_tipi === 'karma')) {
      const parcalar = db.prepare(
        `SELECT so.odeme_tipi, SUM(so.tutar) AS tutar FROM satislar sa
         CROSS JOIN satis_odemeleri so ON so.satis_id = sa.id
         WHERE ${iptalsizSatis('sa')} AND sa.sube_id = ? AND sa.tarih >= ? AND sa.tarih < ? AND sa.odeme_tipi = 'karma'
         GROUP BY so.odeme_tipi`
      ).all(subeId, bugunBas, bugunBit);
      for (const parca of parcalar) {
        if (!['nakit', 'kredi_karti'].includes(parca.odeme_tipi)) continue;
        tahsilat[parca.odeme_tipi] += parca.tutar;
        tahsilat.karma -= parca.tutar;
      }
    }
    for (const tip of Object.keys(tahsilat)) tahsilat[tip] = Math.round(tahsilat[tip] * 100) / 100;
  }

  const aySorgu = golge
    ? null
    : db.prepare(
      `SELECT COALESCE(SUM(toplam_tutar), 0) AS toplam, COUNT(*) AS adet FROM satislar WHERE ${iptalsizSatis()} AND sube_id = ? AND tarih >= ? AND tarih < ?`
    );
  const aylik = [];
  for (let i = 11; i >= 0; i--) {
    const basGun = ayBasi(i);
    const r = golge
      ? golgeAylar[basGun.slice(0, 7)] || { toplam: 0, adet: 0 }
      : aySorgu.get(subeId, yerelGunUtcBaslangic(basGun), yerelGunUtcBaslangic(ayBasi(i - 1)));
    aylik.push({ ay: basGun.slice(0, 7), toplam: kurus(r.toplam - aydakiIade(basGun.slice(0, 7))), adet: r.adet });
  }

  const yildizBas = yerelGunUtcBaslangic(gunOnce(6));
  let yildiz;
  if (golge) {
    const enCok = db
      .prepare(
        `SELECT ilac_id, SUM(adet) AS adet, ROUND(SUM(ciro), 2) AS ciro
         FROM (SELECT ilac_id, adet, ciro FROM satis_ozet_urun WHERE sube_id = ? AND gun >= ? AND kalem_sayisi <> 0
           UNION ALL SELECT ilac_id, adet, ciro FROM (${iadeKalemleri('i.sube_id = ? AND i.tarih >= ?')}))
         GROUP BY ilac_id HAVING SUM(adet) > 0 ORDER BY adet DESC, ciro DESC, ilac_id LIMIT 1`
      )
      .get(subeId, gunOnce(6), subeId, yildizBas);
    // Ürün adı satıştaki ad olarak kalır (MAX, ham sorguyla aynı); yalnızca son 7 günün satışları taranır.
    yildiz = enCok
      ? {
        ilac_id: enCok.ilac_id,
        ad: db
          .prepare(
            `SELECT MAX(sk.ilac_adi) AS ad FROM satislar sa CROSS JOIN satis_kalemleri sk
             WHERE ${iptalsizSatis('sa')} AND sa.sube_id = ? AND sa.tarih >= ? AND sk.satis_id = sa.id AND sk.ilac_id = ?`
          )
          .get(subeId, yildizBas, enCok.ilac_id).ad,
        kategori: db.prepare('SELECT kategori FROM ilaclar WHERE id = ?').get(enCok.ilac_id)?.kategori ?? null,
        adet: enCok.adet,
        ciro: enCok.ciro
      }
      : null;
  } else {
    yildiz =
      db
        .prepare(
          `SELECT x.ilac_id, MAX(CASE WHEN x.satilan_adet THEN x.ilac_adi END) AS ad, il.kategori, SUM(x.adet) AS adet, ROUND(SUM(x.ciro), 2) AS ciro
           FROM (${ciroKalemleri('sa.sube_id = ? AND sa.tarih >= ?', 'i.sube_id = ? AND i.tarih >= ?')}) x LEFT JOIN ilaclar il ON il.id = x.ilac_id
           GROUP BY x.ilac_id HAVING SUM(x.adet) > 0 ORDER BY adet DESC, ciro DESC, x.ilac_id LIMIT 1`
        )
        .get(subeId, yildizBas, subeId, yildizBas) || null;
  }

  // Bugünkü iadeler: gunluk'taki net cironun yanında "Satış … · İade …" satırı için
  const bugunIade = iadeGoster ? kurus(iadeGunleri.get(bugun) || 0) : null;

  const sonuc = {
    gunluk, kategoriler, son_satislar: sonSatislar, saatlik: saatlikTam.slice(8, 23), aylik, yildiz,
    saatlik_tam: saatlikTam, bugun_recete: bugunRecete, tahsilat, son_iadeler: sonIadeler,
    bugun_iade: bugunIade
  };
  if (alan && golge) {
    if (alan.sonuclar.size >= 8) alan.sonuclar.delete(alan.sonuclar.keys().next().value);
    alan.sonuclar.set(onbellekAnahtar, { sonuc, bitis: performance.now() + PANEL_ONBELLEK_TTL_MS });
  }
  res.json(sonuc);
});

// Kutuya yapistirilacak kullanim etiketleri icin satis bilgisi (eczane, hasta, kalem kullanimlari)
router.get('/:id/kullanim-etiketleri', (req, res) => {
  const satis = db
    .prepare(
      `SELECT sa.id, sa.sube_id, sa.tarih, sa.yerel_aktarim_id, m.ad_soyad AS musteri_adi, s.ad AS sube_adi, s.telefon AS sube_telefon
       FROM satislar sa LEFT JOIN musteriler m ON m.id = sa.musteri_id LEFT JOIN subeler s ON s.id = sa.sube_id WHERE sa.id = ?`
    )
    .get(req.params.id);
  if (!subeErisimi(req, satis)) return res.status(404).json({ error: 'Satış bulunamadı' });
  const kalemler = db
    .prepare(
      `SELECT k.ilac_id, k.ilac_adi, k.adet, k.kullanim, i.urun_tipi FROM satis_kalemleri k LEFT JOIN ilaclar i ON i.id = k.ilac_id
       WHERE k.satis_id = ? ORDER BY k.id`
    )
    .all(req.params.id);
  res.json({ ...satis, kalemler });
});

router.get('/:id', (req, res) => {
  const satis = db.prepare('SELECT * FROM satislar WHERE id = ?').get(req.params.id);
  if (!subeErisimi(req, satis)) return res.status(404).json({ error: 'Satış bulunamadı' });
  const kalemler = db.prepare('SELECT * FROM satis_kalemleri WHERE satis_id = ?').all(req.params.id);
  // Kasiyer alis maliyetini ve hastanin TC kimlik numarasini gormez (fis/etiket icin gerekmez)
  if (req.user.rol === 'kasiyer') {
    for (const k of kalemler) delete k.alis_fiyati;
    delete satis.hasta_tc;
  }
  const odemeler = db.prepare('SELECT odeme_tipi, tutar FROM satis_odemeleri WHERE satis_id = ?').all(satis.id);
  res.json({ ...satis, kalemler, odemeler });
});

module.exports = router;
