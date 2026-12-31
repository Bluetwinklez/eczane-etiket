const { yerelGun, sqlYerelGun, sqlDizinliYerelGunAraligi } = require('../zaman');
const express = require('express');
const { fiyatFarklari } = require('./fiyatListesi');
const { db, baseDb, dbContext } = require('../db');
const { bitisTahminleri } = require('./hatirlatmalar');
const { acikFaturalar } = require('./tedarikciler');
const { yaklasanDogumGunleri } = require('./musteriler');
const { raporBitisSayisi } = require('./takip');
const { acikPlanlar } = require('../odemePlani');
const { alinanTahsilat, tahsilatTarihi, ilkBorcTarihi } = require('../cari');

const router = express.Router();
const onbellekler = new WeakMap();
const TTL_MS = 60_000;

// Kullanicinin rolune ve subesine gore dikkat gerektiren isleri tek listede toplar.
// Her oge: kod, baslik, aciklama, sayi, seviye (danger/warn/info/ok), link (hash)
function bildirimOgeleri(user, { yalnizUyarilar = false } = {}) {
  const sube = user.sube_id;
  const bugun = yerelGun();
  const yonetici = user.rol === 'admin' || user.rol === 'eczaci';
  const ogeler = [];
  const ekle = (oge) => {
    if (yalnizUyarilar && oge.seviye !== 'danger' && oge.seviye !== 'warn') return;
    const adet = typeof oge.sayi === 'function' ? oge.sayi() : oge.sayi;
    if (adet > 0) ogeler.push({ ...oge, sayi: adet });
  };
  const sayi = (sql, ...p) => db.prepare(sql).get(...p).c;

  // Geri çağrılan parti "önce bunları satın" sayısına girmez
  const cagrilan = JSON.stringify(require('../geriCagirma').cagrilanPartiKimlikleri(sube));
  const skt = db.prepare(`SELECT COUNT(*) FILTER (WHERE skt < ?) AS gecmis,
      COUNT(*) FILTER (WHERE skt >= ? AND id NOT IN (SELECT value FROM json_each(?))) AS yakin
    FROM ilac_partileri WHERE sube_id = ? AND miktar > 0 AND skt <= date(?, '+30 days')`)
    .get(bugun, bugun, cagrilan, sube, bugun);
  ekle({
    kod: 'skt_gecmis',
    baslik: "SKT'si geçmiş parti",
    aciklama: 'Elde stoğu olan, son kullanma tarihi geçmiş partiler; imha veya iade edin',
    sayi: skt.gecmis,
    seviye: 'danger',
    link: yonetici ? '#kalite' : '#stok'
  });
  ekle({
    kod: 'geri_cagirma_satis',
    baslik: 'Geri çağrılan kutu satılmış',
    aciklama: 'Müşteriye ulaşıp kutuyu geri alın; bitince görevi tamamlayın',
    sayi: () => require('../geriCagirma').acikGorevSayisi(sube),
    seviye: 'danger',
    link: '#gorevler'
  });
  ekle({
    kod: 'kritik_stok',
    baslik: 'Kritik stok',
    aciklama: 'Stoğu kritik sınırın altına düşen ürünler',
    sayi: sayi(
      `SELECT COUNT(*) AS c FROM ilaclar i LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = ?
       WHERE COALESCE(s.stok, 0) <= i.kritik_stok`,
      sube
    ),
    seviye: 'warn',
    link: yonetici ? '#siparisler' : '#stok'
  });
  ekle({
    kod: 'skt_yakin',
    baslik: '30 gün içinde SKT',
    aciklama: 'Son kullanma tarihi yaklaşan partiler; önce bunları satın (FEFO)',
    sayi: skt.yakin,
    seviye: 'warn',
    link: '#stok'
  });

  // Haftalik stok uyarisi (eczaci/yonetici): bu hafta yeni bitecek / tukenen ve SKT riskli urunler
  if (yonetici) {
    try {
      const h = require('../stokHaftalik').haftalikStok(sube, bugun);
      const parca = [];
      if (h.yeni_bitecek) parca.push(`${h.yeni_bitecek} ürün bitecek / tükendi`);
      if (h.yeni_skt) parca.push(`${h.yeni_skt} ürün SKT riskli`);
      ekle({
        kod: 'stok_haftalik',
        baslik: 'Bu hafta yeni stok uyarısı',
        aciklama: `${parca.join(', ')} (son 30 günün satış hızıyla)${h.ornek && h.ornek.length ? ': ' + h.ornek.join(', ') : ''}`,
        sayi: h.yeni_bitecek + h.yeni_skt,
        seviye: 'warn',
        link: '#stok-analizi'
      });
    } catch (err) {
      // Bildirim listesi stok hesabi yuzunden bozulmasin
      console.error('Haftalik stok uyarisi hesaplanamadi', err.message);
    }
  }

  ekle({
    kod: 'sicaklik_aralik_disi',
    baslik: 'Soğuk zincir aralık dışı',
    aciklama: 'Son 24 saatte 2-8 °C dışında ölçülen dolap sıcaklığı',
    sayi: sayi("SELECT COUNT(*) AS c FROM sicaklik_kayitlari WHERE sube_id = ? AND aralik_disi = 1 AND tarih >= datetime('now', '-1 day')", sube),
    seviye: 'danger',
    link: '#kalite'
  });
  ekle({
    kod: 'sicaklik_olcum_yok',
    baslik: 'Bugün sıcaklık ölçülmedi',
    aciklama: 'Soğuk zincir dolabı için bugün kayıt girilmedi',
    sayi: () =>
      db.prepare('SELECT 1 FROM sicaklik_kayitlari WHERE sube_id = ? LIMIT 1').get(sube) &&
      !db.prepare(`SELECT 1 FROM sicaklik_kayitlari WHERE sube_id = ? AND ${sqlYerelGun('tarih')} = ?`).get(sube, bugun)
        ? 1
        : 0,
    seviye: 'info',
    link: '#kalite'
  });

  ekle({
    kod: 'dogum_gunu',
    baslik: 'Bugün doğum günü olan müşteri',
    aciklama: 'Kutlama mesajı gönderebilirsiniz (ileti izni olanlara)',
    sayi: () => yaklasanDogumGunleri(0).length,
    seviye: 'ok',
    link: '#musteriler'
  });

  // Son 30 gunde yuklenen fiyat listesinde PSF'si satis fiyatindan farkli urunler
  const otuzGunOnce = yerelGun(-30);
  ekle({
    kod: 'fiyat_farki',
    baslik: 'Fiyat listesiyle uyuşmayan ürün',
    aciklama: 'Yüklenen fiyat listesindeki PSF satış fiyatından farklı; uygulayıp etiketleri yeniden basın',
    sayi: fiyatFarklari().filter((f) => f.tarih >= otuzGunOnce).length,
    seviye: 'warn',
    link: '#etiketler'
  });

  ekle({
    kod: 'rapor_bitiyor',
    baslik: 'Raporu bitmek üzere olan hasta',
    aciklama: '15 gün içinde biten ilaç raporları; hastaya yenileme için haber verin',
    sayi: raporBitisSayisi(sube),
    seviye: 'warn',
    link: '#hasta-takip'
  });

  ekle({
    kod: 'ilac_bitis',
    baslik: 'İlacı biten müşteri',
    aciklama: '3 gün içinde bitecek/bitmiş kronik ilaçlar, henüz hatırlatılmadı',
    sayi: () => bitisTahminleri(sube).filter((r) => r.kalan_gun <= 3 && r.kalan_gun >= -30 && !r.hatirlatildi).length,
    seviye: 'info',
    link: '#hatirlatmalar'
  });
  ekle({
    kod: 'istek_geldi',
    baslik: 'İstenen ürün geldi',
    aciklama: 'İstek defterindeki ürün stokta; müşteriye haber verin',
    sayi: () => sayi(
      `SELECT COUNT(*) AS c FROM istekler ist JOIN ilac_stok s ON s.ilac_id = ist.ilac_id AND s.sube_id = ist.sube_id
       WHERE ist.sube_id = ? AND ist.durum = 'bekliyor' AND s.stok >= ist.adet`,
      sube
    ),
    seviye: 'ok',
    link: '#istekler'
  });
  ekle({
    kod: 'veresiye_gecikmis',
    baslik: '30 günü geçen veresiye',
    aciklama: 'Son tahsilattan (yoksa ilk borçtan) bu yana 30 günü geçen açık hesaplar',
    sayi: sayi(
      `SELECT COUNT(*) AS c FROM (
         SELECT musteri_id, SUM(CASE WHEN tip = 'borc' THEN tutar ELSE -tutar END) AS bakiye,
                COALESCE(MAX(CASE WHEN ${alinanTahsilat()} THEN ${tahsilatTarihi()} END), ${ilkBorcTarihi()}) AS referans
         FROM cari_hareketler GROUP BY musteri_id)
       WHERE bakiye > 0.001 AND referans < datetime('now', '-30 days')`
    ),
    seviye: 'warn',
    link: '#veresiye'
  });
  ekle({
    kod: 'taksit_gecikmis',
    baslik: 'Taksiti geciken müşteri',
    aciklama: 'Ödeme planında vadesi geçmiş, ödenmemiş taksiti olan müşteriler',
    sayi: acikPlanlar().filter((p) => p.geciken_taksit > 0).length,
    seviye: 'danger',
    link: '#veresiye'
  });
  const { dun } = db.prepare("SELECT date(?, '-1 day') AS dun").get(bugun);
  ekle({
    kod: 'kasa_acik',
    baslik: 'Dünün kasası kapatılmadı',
    aciklama: 'Dün satış yapıldı ama gün sonu kasa kapanışı yapılmadı',
    sayi:
      db.prepare(`SELECT 1 FROM satislar WHERE sube_id = ? AND ${sqlDizinliYerelGunAraligi('tarih')} LIMIT 1`).get(sube, dun, dun, dun, dun) &&
      !db.prepare('SELECT id FROM kasa_kapanislari WHERE sube_id = ? AND tarih = ?').get(sube, dun) &&
      !require('./kasaKapanislari').devredildigiKapanis(sube, dun)
        ? 1
        : 0,
    seviye: 'warn',
    link: '#kasa-kapanisi'
  });
  ekle({
    kod: 'devir_notu',
    baslik: 'Açık devir notu',
    aciklama: 'Vardiya devir notlarında tamamlanmamış işler',
    sayi: sayi('SELECT COUNT(*) AS c FROM vardiya_notlari WHERE sube_id = ? AND tamamlandi = 0', sube),
    seviye: 'info',
    link: '#vardiya'
  });
  ekle({
    kod: 'nobet_bugun',
    baslik: 'Bugün nöbetçisiniz',
    aciklama: 'Nöbet takviminde bugün işaretli',
    sayi: () => sayi('SELECT COUNT(*) AS c FROM nobetler WHERE sube_id = ? AND tarih = ?', sube, bugun),
    seviye: 'info',
    link: '#nobetler'
  });

  if (yonetici) {
    const eskiGeriCagirmalar = require('../geriCagirma').gozdenGecirilecekler(sube);
    ekle({
      kod: 'geri_cagirma_eski',
      baslik: 'Açık geri çağırma satışı durduruyor',
      aciklama: `${eskiGeriCagirmalar.slice(0, 5).map((g) => `${g.ad} (parti ${g.parti_no}, ${g.stok} kutu)`).join(', ')}${eskiGeriCagirmalar.length > 5 ? ` ve ${eskiGeriCagirmalar.length - 5} kayıt daha` : ''}. Bu partiler artık satılamaz; işi biten kaydı kapatın`,
      sayi: eskiGeriCagirmalar.length,
      seviye: 'warn',
      link: '#kalite?sekme=geri'
    });
    // Alis faturalari: okunamayan, onay bekleyen ve onaylanip stoga alinmayan faturalar gozden kacmasin
    ekle({
      kod: 'fatura_okunamadi',
      baslik: 'Okunamayan alış faturası',
      aciklama: 'Fotoğraf ya da dosya okunamadı; yeniden okutun ya da elle girin',
      sayi: sayi("SELECT COUNT(*) AS c FROM faturalar WHERE sube_id = ? AND durum = 'hata'", sube),
      seviye: 'danger',
      link: '#faturalar?durum=hata'
    });
    ekle({
      kod: 'fatura_onay_bekliyor',
      baslik: 'Onay bekleyen alış faturası',
      aciklama: 'Okunan ya da girilen, henüz kontrol edilip onaylanmamış faturalar',
      sayi: sayi("SELECT COUNT(*) AS c FROM faturalar WHERE sube_id = ? AND durum IN ('okundu', 'kontrol', 'bekliyor') AND mal_kabul_id IS NULL AND iptal_tarihi IS NULL", sube),
      seviye: 'warn',
      link: '#faturalar?durum=onay_bekleyen'
    });
    ekle({
      kod: 'fatura_stoga_alinmadi',
      baslik: 'Stoğa alınmamış fatura',
      aciklama: '2 günden uzun süredir onaylı ama stoğa alınmamış alış faturaları',
      sayi: sayi(
        "SELECT COUNT(*) AS c FROM faturalar WHERE sube_id = ? AND durum = 'onaylandi' AND mal_kabul_id IS NULL AND iptal_tarihi IS NULL AND COALESCE(belge_turu, belge_tipi, 'alis') = 'alis' AND guncelleme < datetime('now', '-2 days')",
        sube
      ),
      seviye: 'warn',
      link: '#faturalar?durum=onaylandi'
    });
    ekle({
      kod: 'fatura_borcu_yazilmadi',
      baslik: 'Borcu yazılmamış alış faturası',
      aciklama: 'Ürünleri stokta ama borcu hiçbir tedarikçiye yazılmamış; Ödemeler ve Vadeler sekmesinden yazın',
      sayi: require('../malKabulBorc').borcuYazilmayanFaturaSayisi(sube),
      seviye: 'danger',
      link: '#faturalar?sekme=odemeler'
    });
    const sgkAlacak = require('../sgkAlacakRapor').bildirimSayilari(sube);
    if (sgkAlacak) {
      ekle({ kod: 'sgk_odeme_gecikti', baslik: 'Günü geçen SGK ödemesi', aciklama: 'Beklenen ödeme günü geçti, para faturaya işlenmedi', sayi: sgkAlacak.gecikmis, seviye: 'danger', link: '#sgk-mali?sekme=takvim' });
      ekle({ kod: 'sgk_yeni_kesinti', baslik: 'Yeni SGK kesintisi', aciklama: 'Son 7 günde kaydedilen, itiraz durumu işaretlenmemiş kesintiler', sayi: sgkAlacak.yeni_kesinti, seviye: 'warn', link: '#sgk-mali?sekme=kesinti' });
      ekle({ kod: 'sgk_itiraz_yakin', baslik: 'İtiraz süresi doluyor', aciklama: 'Ayarladığınız itiraz süresinin bitmesine 7 gün ya da daha az kalan kesintiler', sayi: sgkAlacak.itiraz_yakin, seviye: 'danger', link: '#sgk-mali?sekme=kesinti' });
      ekle({ kod: 'sgk_ek_fatura', baslik: 'Kesilmemiş ek fatura', aciklama: 'SGK ek fatura alacağı var, faturası henüz kesilmedi', sayi: sgkAlacak.ek_kesilmedi, seviye: 'warn', link: '#sgk-mali' });
    }
    // Vadesi gecmis veya 7 gun icinde dolacak tedarikci faturalari
    const sinir = yerelGun(7);
    let gecikmis = 0;
    let yaklasan = 0;
    for (const t of db.prepare('SELECT DISTINCT tedarikci_id AS id FROM tedarikci_hareketleri WHERE sube_id = ?').all(sube)) {
      for (const f of acikFaturalar(t.id, sube)) {
        const vade = f.vade_tarihi || f.belge_tarihi || f.kayit_gunu;
        if (vade < bugun) gecikmis += 1;
        else if (vade <= sinir) yaklasan += 1;
      }
    }
    ekle({ kod: 'vade_gecmis', baslik: 'Vadesi geçmiş fatura', aciklama: 'Tedarikçi faturası ödeme günü geçti', sayi: gecikmis, seviye: 'danger', link: '#tedarikciler' });
    ekle({ kod: 'vade_yakin', baslik: '7 gün içinde vadesi dolan fatura', aciklama: 'Yaklaşan tedarikçi ödemeleri', sayi: yaklasan, seviye: 'warn', link: '#tedarikciler' });
    ekle({
      kod: 'transfer_gelen',
      baslik: 'Teslim bekleyen transfer',
      aciklama: 'Başka şubeden gönderilen, teslim alınmamış transferler',
      sayi: sayi("SELECT COUNT(*) AS c FROM transferler WHERE hedef_sube_id = ? AND durum = 'yolda'", sube),
      seviye: 'warn',
      link: '#transferler'
    });
    ekle({
      kod: 'siparis_gecikmis',
      baslik: 'Geciken sipariş',
      aciklama: '3 gündür teslim alınmamış bekleyen/gönderilmiş siparişler',
      sayi: sayi(
        "SELECT COUNT(*) AS c FROM siparisler WHERE sube_id = ? AND durum IN ('beklemede', 'gonderildi') AND olusturma_tarihi < datetime('now', '-3 days')",
        sube
      ),
      seviye: 'warn',
      link: '#siparisler'
    });
    // ITS / Medula: gonderilemeyen bildirim ve basarisiz recete alimi gozden kacmasin
    const itsDurum = require('../kamu/its').durum(sube);
    // Koşu başına tek kalıcı kimlik: aynı farkın devamı yeni bildirim üretmez.
    const sabah = require('../itsSabah');
    const kaynakUyarisi = sabah.listeBilgisi(sabah.ayarOku(sube).liste_tarihi).liste_uyarisi;
    if (kaynakUyarisi) ekle({ kod: 'its_sabah_eski_liste', baslik: 'Kaydedilmiş İTS listesi eski',
      aciklama: kaynakUyarisi, sayi: 1, seviye: 'warn', link: '#its?sekme=sabah' });
    for (const k of db.prepare(`SELECT id, gun, yeni, liste_tarihi FROM its_sabah_kosular
      WHERE sube_id = ? AND durum = 'tamam' AND yeni > 0 ORDER BY id DESC LIMIT 30`).all(sube)) {
      const uyari = sabah.listeBilgisi(k.liste_tarihi).liste_uyarisi;
      ekle({ kod: `its_sabah_${k.id}`, baslik: 'Sabah İTS stok kontrolünde yeni fark',
        aciklama: `${k.gun}: ${k.yeni} yeni fark. Kaydedilmiş listeyle yerel karşılaştırma; canlı İTS sorgusu değildir.${uyari ? ' ' + uyari : ''}`,
        sayi: k.yeni, seviye: 'warn', link: `#its?sekme=sabah&kosu=${k.id}` });
    }
    ekle({
      kod: 'its_takilan',
      baslik: 'İTS bildirimi gönderilemedi',
      aciklama: '5 kez denendi; hatayı okuyup düzeltin ve yeniden deneyin',
      sayi: itsDurum.mod === 'canli' ? itsDurum.takilan : 0,
      seviye: 'danger',
      link: '#kamu-baglanti'
    });
    ekle({
      kod: 'its_reddedilen',
      baslik: 'İTS reddetti',
      aciklama: "Son 7 günde İTS'nin kabul etmediği kutular; karekodu ve ürünü kontrol edin",
      sayi: itsDurum.mod === 'canli'
        ? sayi("SELECT COUNT(*) AS c FROM its_bildirimleri WHERE sube_id = ? AND deneme_kaydi = 0 AND durum = 'reddedildi' AND gonderim >= datetime('now', '-7 days')", sube)
        : 0,
      seviye: 'warn',
      link: '#kamu-baglanti'
    });
    const medulaDurum = require('../kamu/medula').durum(sube);
    ekle({
      kod: 'medula_alinamadi',
      baslik: 'Medula reçeteleri alınamadı',
      aciklama: 'Kendiliğinden alma başarısız oldu; bağlantı ekranından hatayı okuyun',
      sayi: medulaDurum.mod === 'canli' && medulaDurum.otomatik && medulaDurum.son_hata ? 1 : 0,
      seviye: 'warn',
      link: '#kamu-baglanti'
    });
    ekle({
      kod: 'medula_karar',
      baslik: 'Medula reçetesi karar bekliyor',
      aciklama: 'Reçete kasadaki satışla birebir eşleşmedi; satışa bağlayın ya da yeni satış yazın',
      sayi: () => require('../kamu/medula').kararBekleyenler(sube).length,
      seviye: 'warn',
      link: '#kamu-baglanti'
    });
    ekle({
      kod: 'emanet_acik',
      baslik: 'Açık emanet',
      aciklama: 'Kapanmamış emanet ilaç kayıtları',
      sayi: () => sayi("SELECT COUNT(*) AS c FROM emanetler WHERE sube_id = ? AND durum = 'acik'", sube),
      seviye: 'info',
      link: '#emanetler'
    });
    ekle({
      kod: 'sayim_acik',
      baslik: 'Açık stok sayımı',
      aciklama: 'Başlatılmış ama tamamlanmamış sayım',
      sayi: () => sayi("SELECT COUNT(*) AS c FROM sayimlar WHERE sube_id = ? AND durum = 'acik'", sube),
      seviye: 'info',
      link: '#sayim'
    });
  }

  const SIRA = { danger: 0, warn: 1, ok: 2, info: 3 };
  ogeler.sort((a, b) => SIRA[a.seviye] - SIRA[b.seviye]);
  return { toplam: ogeler.reduce((t, o) => t + o.sayi, 0), ogeler };
}

function onbellekliBildirim(user, taze) {
  const baglanti = dbContext.getStore() || baseDb;
  if (baglanti.isTransaction) return bildirimOgeleri(user);

  let sonuclar = onbellekler.get(baglanti);
  if (!sonuclar) {
    sonuclar = new Map();
    onbellekler.set(baglanti, sonuclar);
  }
  const simdi = performance.now();
  for (const [anahtar, kayit] of sonuclar) {
    if (kayit.bitis <= simdi) sonuclar.delete(anahtar);
  }
  const anahtar = JSON.stringify([user.id, user.sube_id, user.rol]);
  const kayit = sonuclar.get(anahtar);
  if (kayit && !taze) return kayit.sonuc;

  const sonuc = bildirimOgeleri(user);
  sonuclar.set(anahtar, { sonuc, bitis: simdi + TTL_MS });
  return sonuc;
}

// Fatura bildirimleri (Paket 27) önbelleğe girmez: okundu işareti hemen yansır. Tek dizinli sorgudur.
const faturaBildirimleri = require('../faturaBildirimleri');
function faturaOzeti(user) {
  try {
    return faturaBildirimleri.kullaniciBildirimleri(user, { limit: 10 });
  } catch (err) {
    console.error('Fatura bildirimleri okunamadi', err.message);
    return { okunmamis: 0, olaylar: [] };
  }
}

router.get('/', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json({ ...onbellekliBildirim(req.user, req.query.taze === '1'), fatura: faturaOzeti(req.user) });
});

const kimlikOku = (v) => (/^\d{1,15}$/.test(String(v)) ? Number(v) : null);
router.get('/fatura', (req, res) => {
  res.set('Cache-Control', 'no-store');
  const limit = Math.min(Math.max(kimlikOku(req.query.limit) ?? 30, 1), 100);
  res.json(faturaBildirimleri.kullaniciBildirimleri(req.user, { limit }));
});

router.get('/fatura/tercihler', (req, res) => {
  res.set('Cache-Control', 'no-store');
  res.json(faturaBildirimleri.tercihCevabi(req.user));
});

router.put('/fatura/tercihler', (req, res) => {
  if (!faturaBildirimleri.tercihKaydet(req.user, req.body)) return res.status(400).json({ error: 'Geçersiz bildirim tercihi' });
  res.json(faturaBildirimleri.tercihCevabi(req.user));
});

router.post('/fatura/okundu', (req, res) => {
  res.json({ isaretlenen: faturaBildirimleri.tumunuOkunduIsaretle(req.user) });
});

router.post('/fatura/:id/okundu', (req, res) => {
  // Başka şubenin ya da kullanıcının göremediği bildirim 404 döner (varlığı sızdırılmaz).
  if (!faturaBildirimleri.okunduIsaretle(req.user, kimlikOku(req.params.id))) return res.status(404).json({ error: 'Bildirim bulunamadı' });
  res.json({ ok: true });
});

module.exports = router;
module.exports.bildirimOgeleri = bildirimOgeleri;
