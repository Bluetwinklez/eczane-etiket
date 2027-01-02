// Daha önce faturasız girilmiş malı sonradan gelen faturaya bağlar: stok bir daha artmaz, birim maliyet ve alış fiyatı
// faturadan alınır, eski borç ters kayıtla kapatılıp faturanın borcu yazılır. Yalnız eczacının açık seçimiyle çalışır.
// Bağlamadan önceki durum mal_kabulleri.baglama_verisi içinde durur; "stok girişini geri al" önce bu bağlantıyı kaldırır.
const { db } = require('./db');
const { yerelGun, sqlYerelGun, gecerliGun } = require('./zaman');
const { kilitliMi, kilitTarihi } = require('./donemKilidi');
const { kurus, para, bolYuvarla, faturaSatirMaliyetleri } = require('./faturaMaliyet');
const { alisFiyatiKarari } = require('./alisFiyati');
const { faturadanOgren } = require('./listeFiyati');
const { stogaAlinabilirMi, cariTersKayitOlustur, TERSLENMEMIS } = require('./faturaHareketi');
const { belgeAdaylari, belgeAnahtari } = require('./faturaKimligi');
const { eksikMetni, carpanlariKesinlestir, carpanlariGeriAl } = require('./koliCarpani');
const FT = require('./faturaTedarikcisi');
const OSS = require('./odemeSekliServis');

const GUN_SINIRI = 60;
const yanit = (kod, veri) => ({ kod, veri });
const hata = (error, kod, ek = {}, durum = 409) => yanit(durum, { error, kod, ...ek });
const mk = () => require('./routes/malKabul'); // döngüsel bağımlılık: yalnız çağrı anında okunur
const rakam = (v) => String(v ?? '').replace(/\D/g, '');
const KALEM_ALANLARI = ['adet', 'mf', 'alis_fiyati', 'birim_maliyet', 'fatura_kalem_id', 'onceki_alis_fiyati', 'yazilan_alis_fiyati'];

const faturaOku = (id, subeId) => db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(id, subeId);
const kabulKalemleri = (id) => db.prepare(`SELECT k.*, i.ad AS ilac_adi FROM mal_kabul_kalemleri k JOIN ilaclar i ON i.id = k.ilac_id
  WHERE k.mal_kabul_id = ? ORDER BY k.id`).all(id);
const acikBorclar = (kabulId, subeId) => db.prepare(`SELECT h.* FROM tedarikci_hareketleri h
  WHERE h.sube_id = ? AND h.mal_kabul_id = ? AND h.tip = 'fatura' AND ${TERSLENMEMIS} ORDER BY h.id`).all(subeId, kabulId);

function faturaHatasi(f) {
  if (f.mal_kabul_id) return hata(`Bu fatura zaten mal kabul #${f.mal_kabul_id} ile stoğa alındı.`, 'zaten_stokta', { mal_kabul_id: f.mal_kabul_id });
  if (f.iptal_tarihi) return hata('İptal edilmiş fatura bağlanamaz.', 'fatura_iptal');
  const izin = stogaAlinabilirMi(f);
  if (!izin.izinli) return hata(izin.hata, izin.kod);
  if (f.durum !== 'onaylandi') return hata('Bağlamadan önce faturayı onaylayın.', 'fatura_onaysiz');
  if (f.para_birimi !== 'TRY') return hata('Dövizli veya para birimi belirsiz fatura bağlanamaz.', 'fatura_doviz');
  const [matrah, kdv, genel] = [f.kdv_haric, f.kdv, f.toplam].map(kurus);
  if (genel === null || genel < 0n) return hata('Faturanın ödenecek tutarı yazılı değil.', 'fatura_toplam_yok');
  if (matrah !== null && kdv !== null && (matrah + kdv - genel > 1n || matrah + kdv - genel < -1n)) {
    return hata('Faturanın KDV hariç toplamı ve KDV tutarı genel toplamla uyuşmuyor.', 'fatura_toplam_uyusmazligi');
  }
  return null;
}

function donemHatasi(gunler, eylem) {
  if (!gunler.some((g) => g && kilitliMi(g))) return null;
  const kilit = kilitTarihi();
  return hata(`${kilit.split('-').reverse().join('.')} tarihine kadarki dönem kilitli — ${eylem}.`, 'donem_kilitli', { donem_kilidi: kilit });
}

// Faturanın satıcısı: önceki teslim, sonra vergi numarası ya da birebir ad. Bulunamazsa ya da numara birden çok kartta varsa null.
function faturaSaticisi(f) {
  const onceki = db.prepare(`SELECT tedarikci_id FROM mal_kabulleri WHERE sube_id = ? AND fatura_id = ? AND tedarikci_id IS NOT NULL
    AND geri_alma_tarihi IS NULL ORDER BY id LIMIT 1`).get(f.sube_id, f.id)?.tedarikci_id;
  const bulunan = onceki ? db.prepare('SELECT * FROM tedarikciler WHERE id = ?').get(onceki) : FT.cokEslesen(f) ? null : OSS.faturaTedarikcisi(f);
  return bulunan && !vknFarkli(f, bulunan) ? bulunan : null;
}
const vknFarkli = (f, ted) => Boolean(rakam(f.tedarikci_vkn) && rakam(ted?.vergi_no) && rakam(f.tedarikci_vkn) !== rakam(ted.vergi_no));

// Girilen kutuları faturanın kalan satırlarına dağıtır. Önce aynı parti, önce ücretli->ücretli ve MF->MF; kalan kutu boş yere gider
// (10+2 faturası için 12 ücretli girilmişse 10 ücretli + 2 MF sayılır). Faturaya sığmayan kutu bağlanmaz, "fazla" kalır.
function dagit(fatura, kalemler) {
  const M = mk();
  const satirlar = M.faturaSatirlari(fatura.id);
  const teslimler = M.faturaTeslimleri(fatura.id, satirlar).satir;
  const onceki = new Map([...teslimler].map(([id, t]) => [id, { ...t }]));
  const bos = (f, alan) => Math.max(0, f[alan] - teslimler.get(f.id)[alan]);
  const urunSatirlari = Map.groupBy(satirlar, (f) => f.eslesen_id);
  const girisler = kalemler.map((k) => ({ k, kalan: { adet: k.adet, mf: k.mf }, parcalar: new Map() }));
  for (const [kaynaklar, partiyle] of [[[['adet', 'adet'], ['mf', 'mf']], true], [[['adet', 'adet'], ['mf', 'mf']], false],
    [[['adet', 'mf'], ['mf', 'adet']], true], [[['adet', 'mf'], ['mf', 'adet']], false]]) {
    for (const g of girisler) {
      for (const f of urunSatirlari.get(g.k.ilac_id) || []) {
        if (partiyle && !M.partiEslesiyor(f, g.k.parti_no, g.k.skt)) continue;
        for (const [nereden, nereye] of kaynaklar) {
          const pay = Math.min(g.kalan[nereden], bos(f, nereye));
          if (!pay) continue;
          g.kalan[nereden] -= pay;
          teslimler.get(f.id)[nereye] += pay;
          const p = g.parcalar.get(f.id) || { f, adet: 0, mf: 0 };
          p[nereye] += pay;
          g.parcalar.set(f.id, p);
        }
      }
    }
  }
  return { satirlar, onceki, teslimler, girisler };
}

// Ürün başına girilen / faturada kalan karşılaştırması (ekranda gösterilir)
function karsilastir({ satirlar, onceki, girisler }) {
  const urunler = new Map();
  const al = (anahtar, ilacId, ad) => {
    if (!urunler.has(anahtar)) urunler.set(anahtar, { ilac_id: ilacId, ad, girilen: 0, girilen_mf: 0, faturada: 0, faturada_mf: 0, baglanan: 0, eksik: 0, fazla: 0 });
    return urunler.get(anahtar);
  };
  for (const g of girisler) {
    const u = al(g.k.ilac_id, g.k.ilac_id, g.k.ilac_adi);
    u.girilen += g.k.adet;
    u.girilen_mf += g.k.mf;
    u.fazla += g.kalan.adet + g.kalan.mf;
    for (const p of g.parcalar.values()) u.baglanan += p.adet + p.mf;
  }
  for (const f of satirlar) {
    const u = al(f.eslesen_id ?? `satir:${f.id}`, f.eslesen_id, f.urun_adi);
    u.faturada += Math.max(0, f.adet - onceki.get(f.id).adet);
    u.faturada_mf += Math.max(0, f.mf - onceki.get(f.id).mf);
    if (f.koli && !f.koli.carpan) u.koli_gerekli = eksikMetni(f);
  }
  for (const u of urunler.values()) u.eksik = Math.max(0, u.faturada + u.faturada_mf - u.baglanan);
  return [...urunler.values()].filter((u) => u.girilen + u.girilen_mf + u.faturada + u.faturada_mf > 0);
}

// Son 60 günde faturasız girilmiş, faturayla en az bir ortak ürünü olan girişler. Adedi farklı olanlar da gelir.
function adaylariBul(faturaId, subeId) {
  const f = faturaOku(faturaId, subeId);
  if (!f) return hata('Fatura bulunamadı', undefined, {}, 404);
  const engel = faturaHatasi(f);
  if (engel) return engel;
  const satici = faturaSaticisi(f);
  const kabuller = db.prepare(`SELECT m.id, m.tedarikci_id, m.siparis_id, m.fatura_no, m.fatura_tarihi, m.toplam_tutar, ${sqlYerelGun('m.tarih')} AS gun,
      t.firma_adi AS tedarikci_adi, t.vergi_no
    FROM mal_kabulleri m LEFT JOIN tedarikciler t ON t.id = m.tedarikci_id
    WHERE m.sube_id = ? AND m.fatura_id IS NULL AND m.geri_alma_tarihi IS NULL AND ${sqlYerelGun('m.tarih')} >= ?
      AND (? IS NULL OR m.tedarikci_id IS NULL OR m.tedarikci_id = ?)
      AND EXISTS (SELECT 1 FROM mal_kabul_kalemleri k WHERE k.mal_kabul_id = m.id AND k.adet + k.mf > 0)
    ORDER BY m.id DESC`).all(subeId, yerelGun(-GUN_SINIRI), satici?.id ?? null, satici?.id ?? null);
  const adaylar = [];
  for (const m of kabuller) {
    if (vknFarkli(f, m) || (f.siparis_id && f.siparis_id !== m.siparis_id)) continue;
    const urunler = karsilastir(dagit(f, kabulKalemleri(m.id)));
    if (!urunler.some((u) => u.baglanan > 0 || (u.koli_gerekli && u.girilen + u.girilen_mf > 0))) continue;
    const borc = acikBorclar(m.id, subeId).reduce((t, h) => t + kurus(h.tutar), 0n);
    adaylar.push({
      id: m.id, tarih: m.gun, tedarikci_id: m.tedarikci_id, tedarikci_adi: m.tedarikci_adi, fatura_no: m.fatura_no,
      yazili_borc: para(borc), urunler, tam: urunler.every((u) => !u.eksik && !u.fazla && !u.koli_gerekli),
      koli_gerekli: urunler.find((u) => u.koli_gerekli && u.girilen + u.girilen_mf > 0)?.koli_gerekli ?? null
    });
  }
  const eslesme = (a) => a.urunler.reduce((t, u) => t + u.baglanan - u.eksik - u.fazla, 0);
  adaylar.sort((a, b) => Number(b.tam) - Number(a.tam) || eslesme(b) - eslesme(a) || b.id - a.id);
  return yanit(200, { fatura_id: f.id, fatura_no: f.fatura_no, revizyon: f.revizyon, toplam: f.toplam, gun: GUN_SINIRI,
    tedarikci: satici ? { id: satici.id, firma_adi: satici.firma_adi } : null, adaylar: adaylar.slice(0, 20) });
}

// Kabulden sonra aynı ürünün katalog fiyatını yazmış ilk geçerli giriş (malKabulGeriAl ile aynı zincir)
const sonrakiFiyat = (ilacId, kabulId) => db.prepare(`SELECT s.mal_kabul_id, s.onceki_alis_fiyati FROM mal_kabul_kalemleri s
  JOIN mal_kabulleri m ON m.id = s.mal_kabul_id
  WHERE s.ilac_id = ? AND s.mal_kabul_id > ? AND s.yazilan_alis_fiyati IS NOT NULL AND m.geri_alma_tarihi IS NULL
  ORDER BY s.mal_kabul_id LIMIT 1`).get(ilacId, kabulId);
const katalogFiyati = (ilacId) => db.prepare('SELECT alis_fiyati FROM ilaclar WHERE id = ?').get(ilacId).alis_fiyati;
const ayniFiyat = (a, b) => a !== null && b !== null && kurus(a) === kurus(b);
const fiyatAlanYaz = (alan, deger, kabulId, ilacId) =>
  db.prepare(`UPDATE mal_kabul_kalemleri SET ${alan} = ? WHERE mal_kabul_id = ? AND ilac_id = ?`).run(deger, kabulId, ilacId);

function fiyatlariYaz(kabul, kalemler, bagliIlaclar, satirlar, maliyetler, dususOnay) {
  const fiyatlar = [];
  const uyarilar = [];
  const adaylar = [];
  for (const ilacId of bagliIlaclar) {
    let tutar = 0n;
    let kutu = 0;
    let ucretli = 0;
    let eksik = false;
    satirlar.forEach((f, i) => {
      if (f.eslesen_id !== ilacId || !(f.adet + f.mf)) return;
      const dahil = kurus(maliyetler[i].kdv_dahil);
      eksik ||= dahil === null;
      tutar += dahil ?? 0n;
      kutu += f.adet + f.mf;
      ucretli += f.adet;
    });
    if (!ucretli || eksik || tutar <= 0n) continue;
    const yeni = para(bolYuvarla(tutar, BigInt(kutu)));
    const satir = kalemler.find((k) => k.ilac_id === ilacId);
    const eskiYazilan = satir.yazilan_alis_fiyati;
    const sonraki = sonrakiFiyat(ilacId, kabul.id);
    if (!sonraki) {
      const urun = db.prepare('SELECT ad, alis_fiyati, satis_fiyati FROM ilaclar WHERE id = ?').get(ilacId);
      adaylar.push({ ilac_id: ilacId, ad: urun.ad, eski: Number(urun.alis_fiyati) || 0, yeni, satis: Number(urun.satis_fiyati) || 0, katalog: urun.alis_fiyati, eskiYazilan });
      continue;
    }
    uyarilar.push(`${satir.ilac_adi}: bu girişten sonra daha yeni bir alış fiyatı yazılmış; katalogdaki alış fiyatı değiştirilmedi.`);
    if (ayniFiyat(sonraki.onceki_alis_fiyati, eskiYazilan)) {
      fiyatAlanYaz('onceki_alis_fiyati', yeni, sonraki.mal_kabul_id, ilacId);
      fiyatAlanYaz('yazilan_alis_fiyati', yeni, kabul.id, ilacId);
      fiyatlar.push({ ilac_id: ilacId, yeni, hedef: eskiYazilan, eski_yazilan: eskiYazilan });
    }
  }
  const karar = alisFiyatiKarari(adaylar, dususOnay);
  if (karar.soru) return karar;
  for (const a of karar.yaz) {
    db.prepare('UPDATE ilaclar SET alis_fiyati = ? WHERE id = ?').run(a.yeni, a.ilac_id);
    if (a.eskiYazilan === null) fiyatAlanYaz('onceki_alis_fiyati', a.katalog, kabul.id, a.ilac_id);
    fiyatAlanYaz('yazilan_alis_fiyati', a.yeni, kabul.id, a.ilac_id);
    fiyatlar.push({ ilac_id: a.ilac_id, yeni: a.yeni, hedef: a.katalog, eski_yazilan: a.eskiYazilan });
  }
  return { fiyatlar, uyarilar, degisen: karar.degisen };
}

function fiyatlariGeriAl(kabulId, fiyatlar, adlar) {
  const uyarilar = [];
  for (const p of fiyatlar) {
    const sira = db.prepare('SELECT onceki_alis_fiyati FROM mal_kabul_kalemleri WHERE mal_kabul_id = ? AND ilac_id = ? ORDER BY id LIMIT 1').get(kabulId, p.ilac_id);
    // Bağlıyken önceki bir giriş geri alındıysa "önceki fiyat" düzeltilmiştir; o değer esas alınır
    const hedef = p.eski_yazilan === null ? sira?.onceki_alis_fiyati ?? p.hedef : p.hedef;
    if (p.eski_yazilan === null) fiyatAlanYaz('onceki_alis_fiyati', null, kabulId, p.ilac_id);
    fiyatAlanYaz('yazilan_alis_fiyati', p.eski_yazilan, kabulId, p.ilac_id);
    if (ayniFiyat(p.yeni, hedef)) continue;
    const sonraki = sonrakiFiyat(p.ilac_id, kabulId);
    if (sonraki && ayniFiyat(sonraki.onceki_alis_fiyati, p.yeni)) fiyatAlanYaz('onceki_alis_fiyati', hedef, sonraki.mal_kabul_id, p.ilac_id);
    else if (!sonraki && ayniFiyat(katalogFiyati(p.ilac_id), p.yeni)) db.prepare('UPDATE ilaclar SET alis_fiyati = ? WHERE id = ?').run(hedef, p.ilac_id);
    else uyarilar.push(`${adlar.get(p.ilac_id)}: alış fiyatı bağlantıdan sonra yeniden yazılmış; değiştirilmedi, kontrol edin.`);
  }
  return uyarilar;
}

// Açık işlem (BEGIN) içinde çağrılır; 200 dışında dönen her yanıtta çağıran ROLLBACK yapar.
function faturayaBagla({ kabulId, faturaId, subeId, kullanici, revizyon = null, tedarikciId = null, alisGuncelle = true, dususOnay, fazlaOnay = false, mukerrerOnay = false }) {
  if (!db.isTransaction) throw new Error('Faturaya bağlama için açık işlem gerekli');
  const f = faturaOku(faturaId, subeId);
  if (!f) return hata('Fatura bulunamadı', undefined, {}, 404);
  const kabul = db.prepare(`SELECT *, ${sqlYerelGun('tarih')} AS gun FROM mal_kabulleri WHERE id = ? AND sube_id = ?`).get(kabulId, subeId);
  if (!kabul) return hata('Mal kabul bulunamadı', undefined, {}, 404);
  if (kabul.geri_alma_tarihi) return hata(`Mal kabul #${kabul.id} geri alınmış; bağlanamaz.`, 'geri_alinmis');
  if (kabul.fatura_id) {
    // Çift tıklama ya da ikinci sekme: aynı bağlantı ikinci kez yazılmaz
    if (kabul.fatura_id === f.id && kabul.baglama_verisi) return yanit(200, { ok: true, tekrar: true, mal_kabul_id: kabul.id, fatura_id: f.id, revizyon: f.revizyon, uyarilar: [] });
    return hata(`Mal kabul #${kabul.id} zaten bir faturaya bağlı.`, 'zaten_bagli', { fatura_id: kabul.fatura_id });
  }
  const engel = faturaHatasi(f);
  if (engel) return engel;
  if (revizyon !== null && revizyon !== f.revizyon) {
    return hata('Fatura başka bir kullanıcı veya cihaz tarafından değiştirildi. Güncel veriyi yükleyip tekrar deneyin.', 'revizyon_cakismasi', { guncel_revizyon: f.revizyon });
  }
  if (kabul.gun < yerelGun(-GUN_SINIRI)) return hata(`Yalnız son ${GUN_SINIRI} gündeki girişler faturaya bağlanabilir.`, 'cok_eski');
  const donem = donemHatasi([f.tarih, kabul.fatura_tarihi, kabul.gun, yerelGun()], 'giriş faturaya bağlanamaz');
  if (donem) return donem;

  const saticiId = faturaSaticisi(f)?.id ?? kabul.tedarikci_id ?? tedarikciId;
  const satici = saticiId ? db.prepare('SELECT id, firma_adi, vergi_no, vade_gun, varsayilan_odeme_sekli, haftalik_odeme_gunu FROM tedarikciler WHERE id = ?').get(saticiId) : null;
  if (!satici) return yanit(409, FT.secimIste(f));
  if ((kabul.tedarikci_id && kabul.tedarikci_id !== satici.id) || (tedarikciId && tedarikciId !== satici.id) || vknFarkli(f, satici)) {
    return hata('Bu giriş başka bir tedarikçiden yapılmış; faturaya bağlanamaz.', 'farkli_tedarikci');
  }
  if (f.siparis_id && f.siparis_id !== kabul.siparis_id) return hata(`Fatura sipariş #${f.siparis_id} ile bağlı; bu giriş o siparişten değil.`, 'farkli_siparis');

  const anahtar = belgeAnahtari(subeId, f, null);
  if (belgeAdaylari(subeId, f, { haricId: f.id }).kesin.length
    || db.prepare(`SELECT 1 FROM tedarikci_hareketleri h WHERE h.sube_id = ? AND h.mal_kabul_id IS NULL
      AND (h.id = ? OR (h.belge_anahtari = ? AND h.tip = 'fatura')) AND ${TERSLENMEMIS} LIMIT 1`).get(subeId, f.tedarikci_hareket_id ?? -1, anahtar)) {
    return hata('Bu belge daha önce stok veya cari hesaba işlendi.', 'kesin_mukerrer');
  }
  // Aynı belge numarasıyla girilmiş başka bir faturasız giriş varsa hangisinin bu fatura olduğu belirsizdir
  const eskiAnahtar = belgeAnahtari(subeId, null, { tedarikci_vkn: f.tedarikci_vkn || satici.vergi_no, fatura_no: f.fatura_no, tarih: f.tarih });
  const digerGiris = eskiAnahtar && db.prepare(`SELECT id FROM mal_kabulleri WHERE sube_id = ? AND id <> ? AND fatura_id IS NULL
    AND geri_alma_tarihi IS NULL AND belge_anahtari = ? LIMIT 1`).get(subeId, kabul.id, eskiAnahtar);
  if (digerGiris) return hata(`Bu fatura numarasıyla mal kabul #${digerGiris.id} de girilmiş. O girişi seçin ya da önce geri alın.`, 'kesin_mukerrer', { mal_kabul_id: digerGiris.id });

  const M = mk();
  const kalemler = kabulKalemleri(kabul.id);
  const { satirlar, onceki, teslimler, girisler } = dagit(f, kalemler);
  const koliEksik = satirlar.find((x) => x.koli && !x.koli.carpan && kalemler.some((k) => k.ilac_id === x.eslesen_id));
  if (koliEksik) return hata(eksikMetni(koliEksik), 'koli_carpani_gerekli', { fatura_kalem_id: koliEksik.id });
  if (!girisler.some((g) => g.parcalar.size)) return hata('Bu girişle faturanın ortak ürünü yok.', 'ortak_urun_yok');
  const fazla = karsilastir({ satirlar, onceki, girisler }).filter((u) => u.fazla);
  if (fazla.length && !fazlaOnay) {
    return hata(`Girişte faturada olmayan kutular var: ${fazla.map((u) => `${u.ad} (${u.fazla})`).join(', ')}. Bunlar stokta kalır, borca eklenmez.`, 'fazla_teslim',
      { fazla: fazla.map((u) => ({ ilac_id: u.ilac_id, ad: u.ad, adet: u.fazla })) });
  }
  const maliyetler = faturaSatirMaliyetleri(f, satirlar.map((x) => ({ ...x, kdv_orani: x.kdv_orani ?? 0 })));
  const maliyet = new Map(satirlar.map((x, i) => [x.id, maliyetler[i]]));
  const borcPayi = f.odeme_sekli === 'pesin' ? kurus(f.toplam) : M.faturaBorcPayi(f, satirlar, teslimler);
  if (borcPayi === null || girisler.some((g) => [...g.parcalar.values()].some((p) => p.f.adet > 0 && maliyet.get(p.f.id).kdv_dahil === null))) {
    return hata('Faturanın satır tutarları hesaplanamadı; satırları kontrol edin.', 'maliyet_yok');
  }
  const yazilan = OSS.faturaBorclari(f).reduce((t, h) => t + kurus(h.tutar), 0n);
  if (yazilan > kurus(f.toplam)) return hata('Faturaya yazılmış borç ödenecek tutarı aşıyor; cari kayıtlarını kontrol edin.', 'borc_fazla');
  const borcKurus = borcPayi > yazilan ? borcPayi - yazilan : 0n;

  const elleBorc = borcKurus > 0n ? OSS.elleBorcDenetle({ fatura: f, belgeNo: f.fatura_no, tedarikciId: satici.id, subeId, istek: { mukerrer_onay: mukerrerOnay } }) : null;
  if (elleBorc) return yanit(elleBorc.kod, elleBorc.veri);

  // 1) Eski borç silinmez, ters kayıtla kapanır
  const borclar = acikBorclar(kabul.id, subeId);
  for (const h of borclar) {
    const ters = cariTersKayitOlustur({ hareket: h, subeId, kullanici, gerekce: `Mal kabul #${kabul.id} fatura ${f.fatura_no || '#' + f.id} ile bağlandı`,
      tersAnahtar: `ters:baglama:${kabul.id}:${h.id}`, kaynakTarihFallback: kabul.gun });
    if (!ters.ok) return hata(ters.hata, ters.kod, { ...(ters.donem_kilidi ? { donem_kilidi: ters.donem_kilidi } : {}), ...(ters.odeme_id ? { odeme_id: ters.odeme_id } : {}) }, ters.durum || 409);
  }

  // 2) Kalemler: kutu, parti ve stok aynı kalır; satır faturaya bağlanır, maliyeti faturadan gelir
  const veri = {
    surum: 1, fatura_id: f.id,
    kabul: Object.fromEntries(['tedarikci_id', 'fatura_no', 'fatura_tarihi', 'belge_anahtari', 'teslim_ozeti', 'toplam_tutar'].map((a) => [a, kabul[a]])),
    fatura: Object.fromEntries(['siparis_id', 'tedarikci_hareket_id', 'ters_islem_hareket_id', 'vade_tarihi', 'vade_hesaplanan'].map((a) => [a, f[a]])),
    kalemler: [], eklenen: [], borclar: borclar.map((h) => h.id), fiyatlar: [], yeni_hareket_id: null, vade: null
  };
  const guncelle = db.prepare('UPDATE mal_kabul_kalemleri SET adet = ?, mf = ?, alis_fiyati = ?, birim_maliyet = ?, fatura_kalem_id = ? WHERE id = ?');
  const ekle = db.prepare(`INSERT INTO mal_kabul_kalemleri (mal_kabul_id, ilac_id, adet, mf, alis_fiyati, birim_maliyet, parti_no, skt,
      siparis_kalem_id, fatura_kalem_id, parti_id, onceki_alis_fiyati, yazilan_alis_fiyati) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const carpanYaz = db.prepare('UPDATE fatura_kalemleri SET birim_carpani = ? WHERE id = ? AND fatura_id = ?');
  const bagliIlaclar = new Set();
  for (const g of girisler) {
    if (!g.parcalar.size) continue;
    veri.kalemler.push({ id: g.k.id, ...Object.fromEntries(KALEM_ALANLARI.map((a) => [a, g.k[a]])) });
    bagliIlaclar.add(g.k.ilac_id);
    const parcalar = [...g.parcalar.values()].map((p) => {
      if (p.f.koli) carpanYaz.run(p.f.koli.carpan, p.f.id, f.id);
      const m = maliyet.get(p.f.id);
      const tutar = kurus(m.kdv_dahil) ?? 0n;
      return { adet: p.adet, mf: p.mf, kalemId: p.f.id,
        alis: p.f.adet ? Math.round((Number(tutar) / 100 / p.f.adet) * 1e8) / 1e8 : 0, birim: para(bolYuvarla(tutar, BigInt(p.f.adet + p.f.mf))) };
    });
    if (g.kalan.adet + g.kalan.mf) parcalar.push({ ...g.kalan, kalemId: null, alis: g.k.alis_fiyati, birim: g.k.birim_maliyet });
    parcalar.forEach((p, i) => {
      if (!i) guncelle.run(p.adet, p.mf, p.alis, p.birim, p.kalemId, g.k.id);
      else veri.eklenen.push(Number(ekle.run(kabul.id, g.k.ilac_id, p.adet, p.mf, p.alis, p.birim, g.k.parti_no, g.k.skt, g.k.siparis_kalem_id,
        p.kalemId, g.k.parti_id, g.k.onceki_alis_fiyati, g.k.yazilan_alis_fiyati).lastInsertRowid));
    });
  }
  carpanlariKesinlestir({ subeId, fatura: f, kabulId: kabul.id, ilacIdleri: bagliIlaclar, kullaniciId: kullanici?.id ?? null });
  const fiyat = alisGuncelle ? fiyatlariYaz(kabul, kalemler, bagliIlaclar, satirlar, maliyetler, dususOnay) : { fiyatlar: [], uyarilar: [], degisen: [] };
  if (fiyat.soru) return yanit(409, fiyat.soru);
  veri.fiyatlar = fiyat.fiyatlar;

  // 3) Kabul ve fatura birbirine bağlanır; eksik kalan satır varsa fatura "parçalı teslim" durumunda kalır
  const tamam = satirlar.every((x) => teslimler.get(x.id).adet >= x.adet && teslimler.get(x.id).mf >= x.mf);
  db.prepare(`UPDATE mal_kabulleri SET fatura_id = ?, tedarikci_id = ?, fatura_no = ?, fatura_tarihi = ?, belge_anahtari = ?, teslim_ozeti = NULL,
    toplam_tutar = ? WHERE id = ?`).run(f.id, satici.id, f.fatura_no, f.tarih, anahtar, para(borcKurus), kabul.id);
  db.prepare('UPDATE faturalar SET mal_kabul_id = ?, siparis_id = COALESCE(siparis_id, ?) WHERE id = ? AND sube_id = ?')
    .run(tamam ? kabul.id : null, kabul.siparis_id, f.id, subeId);
  faturadanOgren(f.id);

  // 4) Faturanın borcu, vadesi ve peşinse ödemesi (stoğa alma ile aynı kural)
  if (borcKurus > 0n) {
    const cariTarihi = f.tarih || yerelGun();
    const faturaVadesi = gecerliGun(f.vade_tarihi) ? f.vade_tarihi : null;
    const vade = faturaVadesi || require('./odemeSekli').tedarikciVadesi(cariTarihi, satici, 30);
    veri.yeni_hareket_id = Number(db.prepare(`INSERT INTO tedarikci_hareketleri
      (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, vade_tarihi, aciklama, mal_kabul_id, kullanici_id, belge_anahtari)
      VALUES (?, ?, 'fatura', ?, ?, ?, ?, ?, ?, ?, ?)`).run(satici.id, subeId, para(borcKurus), f.fatura_no, cariTarihi, vade,
      `Mal kabul #${kabul.id}`, kabul.id, kullanici?.id ?? null, anahtar).lastInsertRowid);
    if (!faturaVadesi) {
      veri.vade = vade;
      db.prepare('UPDATE faturalar SET vade_tarihi = ?, vade_hesaplanan = 1 WHERE id = ? AND sube_id = ?').run(vade, f.id, subeId);
    }
    db.prepare(`UPDATE faturalar SET tedarikci_hareket_id = ?, ters_islem_hareket_id = NULL WHERE id = ? AND sube_id = ?
      AND NOT EXISTS (SELECT 1 FROM tedarikci_hareketleri h WHERE h.id = faturalar.tedarikci_hareket_id AND ${TERSLENMEMIS})`).run(veri.yeni_hareket_id, f.id, subeId);
    OSS.pesinOdemeYaz({ hareketId: veri.yeni_hareket_id, faturaId: f.id, subeId, kullaniciId: kullanici?.id ?? null });
  }
  db.prepare('UPDATE mal_kabulleri SET baglama_verisi = ? WHERE id = ?').run(JSON.stringify(veri), kabul.id);
  return yanit(200, { ok: true, mal_kabul_id: kabul.id, fatura_id: f.id, tam: tamam, borc: para(borcKurus), uyarilar: fiyat.uyarilar, degisen_fiyatlar: fiyat.degisen });
}

// malKabulGeriAl içinden çağrılır (açık işlem): bağlantı kalkar, giriş ve borcu bağlamadan önceki hâline döner. Stok değişmez.
function baglantiyiKaldir({ kabul, subeId, kullanici, neden }) {
  const veri = JSON.parse(kabul.baglama_verisi);
  const eskiBorclar = veri.borclar.map((id) => db.prepare('SELECT * FROM tedarikci_hareketleri WHERE id = ? AND sube_id = ?').get(id, subeId)).filter(Boolean);
  const donem = donemHatasi([kabul.fatura_tarihi, String(kabul.tarih || '').slice(0, 10), veri.kabul.fatura_tarihi, yerelGun(), ...eskiBorclar.map((h) => h.belge_tarihi)],
    'fatura bağlantısı geri alınamaz');
  if (donem) return donem;
  const tersler = [];
  for (const h of acikBorclar(kabul.id, subeId)) {
    const ters = cariTersKayitOlustur({ hareket: h, subeId, kullanici, gerekce: `Fatura bağlantısı geri alındı: ${neden}`, faturaId: veri.fatura_id,
      tersAnahtar: `ters:mal-kabul:${kabul.id}:${h.id}`, kaynakTarihFallback: kabul.fatura_tarihi });
    if (!ters.ok) return hata(ters.hata, ters.kod, { ...(ters.donem_kilidi ? { donem_kilidi: ters.donem_kilidi } : {}), ...(ters.odeme_id ? { odeme_id: ters.odeme_id } : {}) }, ters.durum || 409);
    tersler.push(ters.tersHareketId);
  }
  // Bağlarken kapatılan borç aynı tutar, tarih ve vadeyle yeniden yazılır
  for (const h of eskiBorclar) {
    db.prepare(`INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, vade_tarihi, aciklama, mal_kabul_id,
      kullanici_id, belge_anahtari, fatura_id, kdv_haric, kdv) VALUES (?, ?, 'fatura', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(h.tedarikci_id, subeId, h.tutar,
      h.belge_no, h.belge_tarihi, h.vade_tarihi, h.aciklama, kabul.id, kullanici?.id ?? null, h.belge_anahtari, h.fatura_id, h.kdv_haric, h.kdv);
  }
  const kalemler = kabulKalemleri(kabul.id);
  const fiyatUyarilari = fiyatlariGeriAl(kabul.id, veri.fiyatlar, new Map(kalemler.map((k) => [k.ilac_id, k.ilac_adi])));
  carpanlariGeriAl(kabul.id);
  for (const id of veri.eklenen) db.prepare('DELETE FROM mal_kabul_kalemleri WHERE id = ? AND mal_kabul_id = ?').run(id, kabul.id);
  for (const k of veri.kalemler) {
    db.prepare('UPDATE mal_kabul_kalemleri SET adet = ?, mf = ?, alis_fiyati = ?, birim_maliyet = ?, fatura_kalem_id = ? WHERE id = ? AND mal_kabul_id = ?')
      .run(k.adet, k.mf, k.alis_fiyati, k.birim_maliyet, k.fatura_kalem_id, k.id, kabul.id);
  }
  const e = veri.kabul;
  db.prepare(`UPDATE mal_kabulleri SET fatura_id = NULL, baglama_verisi = NULL, tedarikci_id = ?, fatura_no = ?, fatura_tarihi = ?, belge_anahtari = ?,
    teslim_ozeti = ?, toplam_tutar = ? WHERE id = ?`).run(e.tedarikci_id, e.fatura_no, e.fatura_tarihi, e.belge_anahtari, e.teslim_ozeti, e.toplam_tutar, kabul.id);
  const f = faturaOku(veri.fatura_id, subeId);
  if (f) {
    const baskaTeslim = db.prepare('SELECT 1 FROM mal_kabulleri WHERE fatura_id = ? AND sube_id = ? AND geri_alma_tarihi IS NULL LIMIT 1').get(f.id, subeId);
    const bizimBorc = f.tedarikci_hareket_id !== null && f.tedarikci_hareket_id === veri.yeni_hareket_id;
    const bizimVade = veri.vade && !baskaTeslim && f.vade_hesaplanan && f.vade_tarihi === veri.vade;
    db.prepare(`UPDATE faturalar SET mal_kabul_id = NULL, siparis_id = ?, tedarikci_hareket_id = ?, ters_islem_hareket_id = ?, vade_tarihi = ?, vade_hesaplanan = ?
      WHERE id = ? AND sube_id = ?`).run(baskaTeslim ? f.siparis_id : veri.fatura.siparis_id,
      bizimBorc ? veri.fatura.tedarikci_hareket_id : f.tedarikci_hareket_id, bizimBorc ? veri.fatura.ters_islem_hareket_id : f.ters_islem_hareket_id,
      bizimVade ? veri.fatura.vade_tarihi : f.vade_tarihi, bizimVade ? veri.fatura.vade_hesaplanan : f.vade_hesaplanan, f.id, subeId);
  }
  return yanit(200, { ok: true, mal_kabul_id: kabul.id, fatura_id: veri.fatura_id, geri_alinan_adet: 0, kalem_sayisi: kalemler.length - veri.eklenen.length,
    ters_hareket_ids: tersler, uyarilar: fiyatUyarilari, baglanti_kaldirildi: true });
}

module.exports = { GUN_SINIRI, adaylariBul, faturayaBagla, baglantiyiKaldir };
