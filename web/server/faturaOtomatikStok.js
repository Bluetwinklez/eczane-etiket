const { db } = require('./db');
const { gecerliGun, yerelGun } = require('./zaman');
const { kilitliMi, kilitNedeni } = require('./donemKilidi');
const { stogaAlinabilirMi } = require('./faturaHareketi');
const { anlikGoruntu, olayKaydet, bagliMaliHareket } = require('./faturaGecmisi');
const { belgeAdaylari, tekrarOnElemesi } = require('./faturaKimligi');
const { barkodlaBul } = require('./faturaEslesme');
const { kontrolListesi, elleTutarsizSatir } = require('./faturaKontrol');
const { faturaSatirMaliyetleri } = require('./faturaMaliyet');
const { kabulKaydet } = require('./routes/malKabul');
const { koliTuru, carpanOku, satirCeliskisi, maliyetSuphesi } = require('./koliCarpani');
const FT = require('./faturaTedarikcisi');
const { ELLE_BORC, elleBorcDenetle } = require('./odemeSekliServis');
const { tamamla } = require('./faturaKendi');
const { bekleyenBirak, bekleyenFiyatlar } = require('./alisFiyati');

const EKRAN_SORULARI = ['skt_bos', 'pesin_kaynak_sor', 'pesin_kaynak_gecersiz', 'kasa_kapali'];
const bekle = (neden, ek) => ({ stok_bekleme_nedeni: neden, ...ek });

// Birim sütunu olmayan basılı faturada kutu sayılmasını onaylayan kişi söyler. Birim fiyatı PSF'yi aşan satır koli olabilir;
// o satır soruya girmez, birimi elle yazılır. Elle girilen faturada boş birim zaten kutudur.
const BIRIM_KOD = 'birim_bos';
const psfUstu = (k) => k.psf > 0 && k.birim_fiyat > k.psf * 1.001;
function bosBirimler(f, satirlar) {
  const bos = f.kaynak === 'elle' || f.mal_kabul_id || !stogaAlinabilirMi(f).izinli ? [] : satirlar.filter((k) => !k.birim?.trim());
  return { kutu: bos.filter((k) => !psfUstu(k)), supheli: bos.filter(psfUstu) };
}
const birimSorusu = (satirlar, { kutu, supheli }) => ({
  error: 'Faturada birim yazmıyor. Miktarlar kutu mu?', kod: BIRIM_KOD,
  satirlar: kutu.map((k) => k.sira), hepsi: kutu.length + supheli.length === satirlar.length, supheli: supheli.map((k) => k.sira)
});
const tutar = (n) => n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const bosBirimNedeni = (k) => (psfUstu(k)
  ? `${k.sira}. satırın birimi boş ve birim fiyatı (${tutar(k.birim_fiyat)}) PSF'den (${tutar(k.psf)}) yüksek; koli olabilir. Birimini kendiniz yazın.`
  : `${k.sira}. satırın birimi boş; KUTU ya da ADET yazın.`);
const urunNedeni = (k) => `${k.sira}. satırdaki ürünü katalogla eşleştirin.`;
// Birim yazılınca ürün eşleşmesi yine bekletecekse ikisi baştan birlikte söylenir
const birimVeUrun = (k, eslesmeyen) => [bosBirimNedeni(k), eslesmeyen && urunNedeni(eslesmeyen)].filter(Boolean).join(' ');
// Neden boş birimse ve kutu sayılabilecek satır varsa ekranda "Evet, hepsi kutu" düğmesi çıkar
const birimKodu = (neden, f, satirlar) => (/satırın birimi boş/.test(neden) && bosBirimler(f, satirlar).kutu.length ? { stok_bekleme_kodu: BIRIM_KOD } : {});

// Toplamları tutan faturada zam ve eksik kampanya stoğu bekletmez; not olarak yazılır. Öğrenilmiş eşleşmede büyük fiyat farkı
// yanlış ürün demek olabilir, o yine sorulur.
const yalnizBilgi = (m) => m.kod === 'kampanya' || (m.kod === 'fiyat' && !m.kurallar.some((k) => k.kod === 'ESL_FIYAT_SUPHELI'));

function engel(f, satirlar, onayli, ortaklar = () => null) {
  if (f.epostadan && !onayli) return 'E-postadan gelen fatura siz onaylamadan stoğa alınmaz.';
  if (f.para_birimi !== 'TRY') return 'Dövizli veya para birimi belirsiz fatura stoğa alınamaz. Stok maliyeti, alış fiyatı ve tedarikçi borcu yalnız TL ile işlenir.';
  if (f.iptal_tarihi || !stogaAlinabilirMi(f).izinli) return 'Yalnızca geçerli alış faturaları stoğa girer.';
  if (f.siparis_id || bagliMaliHareket(f).aktifBagli) return 'Bağlı işlem var. Mal kabul ekranını kontrol edin.';
  if (f.durum !== (onayli ? 'onaylandi' : 'okundu')) return 'Faturayı kontrol edip onaylayın.';
  if (!f.fatura_no?.trim()) return 'Fatura numarasını yazın.';
  if (!(f.tedarikci_ad?.trim() || f.tedarikci_vkn)) return 'Tedarikçi adını ya da vergi numarasını yazın.';
  if (!gecerliGun(f.tarih)) return 'Fatura tarihini yazın.';
  // Depo akşam kestiği faturaya ertesi günü yazabilir: siz onayladıysanız 1 gün ileri tarih stoğu bekletmez
  if (f.tarih > yerelGun(onayli ? 1 : 0)) return 'Fatura tarihi ileri bir gün; belgeyle karşılaştırın.';
  if (kilitliMi(f.tarih)) return 'Fatura tarihi kilitli dönemde; yönetici dönem kilidini açmadan stoğa alınamaz.';
  if (!(f.toplam > 0)) return 'Fatura toplamını yazın.';
  if (!satirlar.length) return 'Ürün satırı bulunamadı.';
  const yalniz = ortaklar(f);
  const aday = yalniz === false ? null : belgeAdaylari(f.sube_id, f, { haricId: f.id, kalemler: satirlar, yalniz });
  if (aday && (aday.kesin.length || aday.olasi.length)) return 'Mükerrer belge olasılığını kontrol edin.';
  const eslesmedi = (k) => {
    const es = barkodlaBul(k.barkod);
    // Barkod yazmayan satırı bu deponun öğrenilmiş eşleşmesi bağladıysa ayrıca sorulmaz
    const ogrenilmis = !k.barkod && ['hafiza', 'elle'].includes(k.ilac_kaynak);
    return !k.ilac_id || (es && es.ilac.id !== k.ilac_id) || (!onayli && !es?.dogrulandi && !ogrenilmis);
  };
  for (const k of satirlar) {
    if (!Number.isSafeInteger(k.miktar) || k.miktar <= 0 || !Number.isSafeInteger(k.mf ?? 0) || k.mf < 0) return `${k.sira}. satırın miktarını ve mal fazlasını kontrol edin.`;
    // Elle girilip onaylanan satırda boş birim kutudur (Mal Kabul ekranı da öyle sayar); belgeden okunan satırda birim aranır
    const birim = k.birim?.trim() || (onayli && f.kaynak === 'elle' ? 'KUTU' : '');
    if (!koliTuru(birim) && !/^(KUTU|ADET|AD|NIU|C62|PCE|EA|BX)$/i.test(birim)) return birim ? `${k.sira}. satırın birimi "${birim}" tanınmadı; KUTU ya da ADET yazın.` : birimVeUrun(k, satirlar.find(eslesmedi));
    if (k.skt && (!gecerliGun(k.skt) || k.skt < yerelGun())) return `${k.sira}. satırın son kullanma tarihi geçmiş ya da hatalı; belgeyle karşılaştırın.`;
    if (eslesmedi(k)) return urunNedeni(k);
  }
  const koliEksik = satirlar.find((k) => koliTuru(k.birim) && !carpanOku(f.sube_id, f, k.ilac_id, koliTuru(k.birim), k));
  if (koliEksik) return satirCeliskisi(f, koliEksik) ? `${koliEksik.sira}. satır: ${satirCeliskisi(f, koliEksik)}` : `${koliEksik.sira}. satırın birimi "${koliEksik.birim.trim()}". Mal Kabul ekranında 1 ${koliTuru(koliEksik.birim)} içinde kaç kutu olduğunu girin.`;
  if (satirlar.some((k) => koliTuru(k.birim))) {
    const maliyetler = faturaSatirMaliyetleri(f, satirlar);
    for (const [i, k] of satirlar.entries()) {
      const suphe = maliyetSuphesi(f, k, maliyetler[i].net_birim_dahil);
      if (suphe) return `${k.sira}. satır: ${suphe}`;
    }
  }
  const tutarsiz = elleTutarsizSatir(f, satirlar);
  if (tutarsiz) return tutarsiz;
  // Kontrol kutusunu işaretlemek yanlış okunan miktarı düzeltmez.
  const sorun = kontrolListesi(f, satirlar, { ortaklar: yalniz }).find((m) => m.sorun &&
    (onayli ? ['toplam', 'kdv', 'mukerrer'].includes(m.kod) : !yalnizBilgi(m)));
  if (sorun) return (sorun.kod === 'ad_barkod' && sorun.detay[0]) || sorun.sorun_baslik || 'Fatura kontrollerini tamamlayın.';
  if (!onayli) {
    if (db.prepare(`SELECT 1 FROM fatura_alan_kaynaklari WHERE fatura_id=? AND revizyon=? AND kontrol=1
      AND (secili=0 OR alan IN ('miktar','mf','barkod','parti_no','skt','fatura_no','toplam')) LIMIT 1`)
      .get(f.id, f.revizyon)) return 'Okunan alanları belgeyle karşılaştırın.';
  }
  return null;
}

// Fatura listesinde tek satıra sığan karşılığı; tam cümle yan panelde ve ayrıntıda yazar
const KISA_NEDENLER = [
  [/satırdaki ad \(.*farklı görünüyor/s, 'ad ve barkod farklı'],
  [/ayıtlı (koli|paket) içeriği/, 'koli içeriğini girin'],
  [/birimi boş.*katalogla eşleştirin/s, 'ürün ve birim eksik'], [/birimi (boş|")/, 'birim eksik'], [/miktarını ve mal fazlasını/, 'miktarı düzeltin'], [/son kullanma tarihi/, 'SKT hatalı'],
  [/katalogla eşleştirin/, 'ürün eşleşmedi'], [/^Tedarikçiyi seçin/, 'tedarikçiyi seçin'], [/^Tedarikçi adını/, 'tedarikçi eksik'],
  [/^E-postadan gelen/, 'onay bekliyor'], [/^Dövizli/, 'TL değil'], [/^Fatura numarasını/, 'fatura no eksik'],
  [/^Fatura tarihi/, 'tarihi kontrol edin'], [/^Fatura toplamını/, 'toplam eksik'], [/^Mükerrer/, 'mükerrer olabilir'], [/borç elle yazılmış/, 'borç elle yazılmış'],
  [/KDV oranı boş/, 'KDV oranı boş'], [/miktar × /, 'tutar uyuşmuyor'], [/toplam/i, 'toplam tutmuyor'], [/KDV/, 'KDV tutmuyor']
];
const kisaNeden = (neden) => KISA_NEDENLER.find(([desen]) => desen.test(neden))?.[1] || 'kontrol gerekli';

// Okunan ya da onaylanan alış faturası neden stoğa girmedi? Kayda yazılmaz, o anki duruma göre hesaplanır: engel kalkınca yazı da kalkar.
// Elle girilen taslak ve "Kontrol et" durumu için yazı çıkmaz; kilitli dönemdeki faturada neden her durumda yazılır.
function stokBeklemesi(f, satirlar, ortaklar) {
  const onayli = f.durum === 'onaylandi';
  if (f.iptal_tarihi || f.mal_kabul_id || ['okunuyor', 'hata'].includes(f.durum)
    || !stogaAlinabilirMi(f).izinli || bagliMaliHareket(f).aktifBagli) return {};
  const kilit = kilitNedeni(f.tarih);
  if (kilit) return bekle(kilit, { stok_bekleme_kisa: 'dönem kilitli', stok_bekleme_kodu: 'donem_kilidi' });
  if (!(onayli || (f.durum === 'okundu' && f.kaynak !== 'elle')) || !satirlar.length) return {};
  const neden = engel(f, satirlar, onayli, ortaklar);
  if (neden) return bekle(neden, { stok_bekleme_kisa: kisaNeden(neden), ...(onayli ? birimKodu(neden, f, satirlar) : {}) });
  const kart = FT.tekEslesen(f);
  if (!kart) return bekle('Tedarikçiyi seçin.', { stok_bekleme_kisa: kisaNeden('Tedarikçiyi seçin.'), stok_bekleme_kodu: FT.KOD });
  const elleBorc = elleBorcDenetle({ fatura: f, belgeNo: f.fatura_no, tedarikciId: kart.id, subeId: f.sube_id })?.veri;
  return elleBorc ? bekle(elleBorc.error, { stok_bekleme_kisa: kisaNeden(elleBorc.error), stok_bekleme_kodu: ELLE_BORC }) : {};
}

// Verilen faturaların aynı nedenleri. Her faturadan sonra sıra başka isteklere verilir: liste hazırlanırken kasa beklemez.
async function stokBeklemeleri(subeId, idler) {
  const sonuc = new Map();
  if (!idler.length) return sonuc;
  const kayitlar = db.prepare(`SELECT * FROM faturalar WHERE id IN (${idler.map(() => '?').join(',')}) AND sube_id = ?
    AND iptal_tarihi IS NULL AND mal_kabul_id IS NULL AND durum IN ('bekliyor', 'kontrol', 'okundu', 'onaylandi')`).all(...idler, subeId);
  if (!kayitlar.length) return sonuc;
  const adaylar = kayitlar.map((x) => x.id);
  const yer = adaylar.map(() => '?').join(',');
  const satirlar = Map.groupBy(db.prepare(`SELECT * FROM fatura_kalemleri WHERE fatura_id IN (${yer}) ORDER BY fatura_id, sira`).all(...adaylar), (k) => k.fatura_id);
  const ortaklar = await tekrarOnElemesi(subeId);
  for (const f of kayitlar) {
    sonuc.set(f.id, stokBeklemesi(f, satirlar.get(f.id) || [], ortaklar));
    await new Promise((devam) => { setImmediate(devam); });
  }
  return sonuc;
}

// Belge okuması korunur. Onay ve tüm stok satırları birlikte yazılır veya birlikte geri alınır.
// ekranSecimi: onay ekranında boş SKT için { skt_bos_sor, skt_bos_onay }, peşin fatura için { pesin_sor, pesin_kaynak },
// elle yazılmış aynı borç için { mukerrer_sor, mukerrer_onay }; ekran başında kimse yoksa SKT'siz girer, peşin ödeme kasaya
// dokunmadan yazılır, borcu elle yazılmış fatura nedeniyle birlikte bekler. Sunucunun sorusu { soru: { kod, veri } } olarak döner.
// tedarikciId: onay ekranında seçilen kart; yoksa vergi numarası tek karta uymalıdır.
function otomatikStogaAl(id, subeId, kullaniciId, onayli = false, tedarikciId = null, { bulunanlar, birimElle = false, ...ekranSecimi } = {}) {
  if (!db.isTransaction) throw new Error('Fatura işlemi gerekli');
  const user = db.prepare(`SELECT id, sube_id, kullanici_adi, ad_soyad, rol FROM kullanicilar
    WHERE id=? AND sube_id=? AND aktif=1 AND rol IN ('admin','eczaci')`).get(kullaniciId, subeId);
  if (!user) return bekle('Yetkili kullanıcı onayı gerekiyor.');
  const getir = db.prepare('SELECT * FROM faturalar WHERE id=? AND sube_id=?');
  const f = getir.get(id, subeId);
  if (!f) return bekle('Fatura bulunamadı.');
  // Okuması şüpheli, e-postadan gelen ya da stoğa girmeyecek belgede kart açılmaz
  const tamamlanir = f.durum === (onayli ? 'onaylandi' : 'okundu') && !(f.epostadan && !onayli) && f.para_birimi === 'TRY'
    && !f.iptal_tarihi && stogaAlinabilirMi(f).izinli && !bagliMaliHareket(f).aktifBagli;
  if (tamamlanir) tedarikciId ??= tamamla(f, { kullaniciId, bulunanlar, birimElle }).tedarikciId;
  const satirlar = db.prepare('SELECT * FROM fatura_kalemleri WHERE fatura_id=? ORDER BY sira').all(id);
  const neden = engel(f, satirlar, onayli);
  if (neden) return bekle(neden, onayli ? birimKodu(neden, f, satirlar) : undefined);
  const maliyetler = faturaSatirMaliyetleri(f, satirlar);
  const kalemler = satirlar.map((k, i) => {
    const tur = koliTuru(k.birim);
    const carpan = tur ? carpanOku(f.sube_id, f, k.ilac_id, tur, k) : 1;
    const fiyat = maliyetler[i].net_birim_dahil;
    return {
      fatura_kalem_id: k.id, ilac_id: k.ilac_id, adet: k.miktar * carpan, mf: (k.mf || 0) * carpan,
      parti_no: k.parti_no, skt: k.skt, ...(tur ? { koli_carpani: carpan } : {}),
      alis_fiyati: carpan === 1 || fiyat === null ? fiyat : Math.round((fiyat / carpan) * 1e8) / 1e8
    };
  });
  if (kalemler.some((k) => !Number.isFinite(k.alis_fiyati))) return bekle('Ürün maliyetlerini kontrol edin.');
  db.exec('SAVEPOINT otomatik_stok');
  let tamam = false;
  try {
    if (!onayli) {
      const kayit = { otomatik: true, kullanici: user.ad_soyad || user.kullanici_adi, zaman: new Date().toISOString(), isaretlenen: [] };
      db.prepare("UPDATE faturalar SET durum='onaylandi', onay_kontrol=? WHERE id=?").run(JSON.stringify(kayit), id);
    }
    const { kod, veri } = kabulKaydet({ user, body: { fatura_id: id, tedarikci_id: tedarikciId, alis_fiyati_guncelle: false, kalemler, ...ekranSecimi } });
    if (veri.kod === ELLE_BORC) return bekle(veri.error, { stok_bekleme_kodu: ELLE_BORC, ...(ekranSecimi.mukerrer_sor === true ? { soru: { kod, veri } } : {}) });
    if (kod !== 201) return bekle(veri.error, veri.kod === FT.KOD ? { stok_bekleme_kodu: FT.KOD } : EKRAN_SORULARI.includes(veri.kod) ? { stok_bekleme_kodu: veri.kod, soru: { kod, veri } } : undefined);
    const sonra = getir.get(id, subeId);
    if (!veri.id || sonra.mal_kabul_id !== veri.id) return bekle('Teslim tamamlanamadı.');
    bekleyenBirak(veri.id);
    const fiyatlar = bekleyenFiyatlar(id, subeId);
    const fiyatEki = { ...(fiyatlar.length ? { alis_fiyati_bekleyen: fiyatlar } : {}), ...(veri.pesin_kasadan ? { pesin_kasadan: true } : {}) };
    const adet = kalemler.reduce((n, k) => n + k.adet + k.mf, 0);
    olayKaydet({
      faturaId: id, subeId, revizyon: f.revizyon, islemTuru: 'stok_aktar', kullanici: user, faturaNo: f.fatura_no,
      gerekce: `Otomatik mal kabul #${veri.id} · ${adet} adet`, onceki: anlikGoruntu(f), sonraki: anlikGoruntu(sonra)
    });
    const psfUyarilari = veri.psf_uyarilari || [];
    if (psfUyarilari.length) {
      const uyarilar = JSON.parse(sonra.uyarilar || '[]');
      for (const u of psfUyarilari) {
        const oran = u.degisim_yuzde === null ? 'yüzde hesaplanamaz (eski fiyat sıfır)' : `%${u.degisim_yuzde.toLocaleString('tr-TR')}`;
        uyarilar.push(`PSF değişimi · ${u.ad}: ${u.eski_fiyat.toLocaleString('tr-TR')} TL → ${u.yeni_fiyat.toLocaleString('tr-TR')} TL (${oran}). Otomatik kabul sırasında katalog fiyatı değiştirilmedi; güncel farkları mal kabul ekranından kontrol edebilirsiniz.`);
      }
      db.prepare('UPDATE faturalar SET uyarilar = ? WHERE id = ? AND sube_id = ?').run(JSON.stringify(uyarilar), id, subeId);
      tamam = true;
      return { mal_kabul_id: veri.id, stok_adedi: adet, durum: sonra.durum, psf_uyarilari: psfUyarilari, uyarilar, ...fiyatEki };
    }
    tamam = true;
    return { mal_kabul_id: veri.id, stok_adedi: adet, durum: sonra.durum, psf_uyarilari: [], ...fiyatEki };
  } catch {
    return bekle('Stok kaydı tamamlanamadı. Mal kabul ekranını kontrol edin.');
  } finally {
    if (!tamam) db.exec('ROLLBACK TO otomatik_stok');
    db.exec('RELEASE otomatik_stok');
  }
}

module.exports = { bosBirimler, birimSorusu, otomatikStogaAl, stokBeklemesi, stokBeklemeleri };
