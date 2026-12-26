// Sayım sonuç raporu (PDF ve Excel). Burada hesap yapılmaz: rakamlar sonuç, SKT, İTS ve ÜTS ekranlarının kendi hesaplarından gelir.
const { P, S, xlsxUret, tabloluPdf } = require('./alisRaporCiktilari');
const { sktEsikleriCoz } = require('./sayimKarsilastir');
const { gecerliGun, yerelDamga } = require('./zaman');
const { URUN_TIPLERI } = require('./sabitler');
const { yardimcilar } = require('./routes/sayimlar');
const { raporKaynaklari } = require('./routes/rafSayim');
const { lotsuzNotu } = require('./utsStokKiyas');

const { sayimGetir, seriKarsilastir, utsKarsilastir, ITS_DURUMLARI, UTS_DURUMLARI } = yardimcilar;
const { sonucHesapla, sktRaporu, bolumler, acikKontroller, sayimCalisanlari, kapsamOku, sktFarkAnaliziAcik } = raporKaynaklari;
// Binlerce satırlık PDF okunmaz; tamamı Excel'dedir
const PDF_SATIR_SINIRI = 1000;

const gun = (g) => (gecerliGun(g) ? g.split('-').reverse().join('.') : g || '');
const zaman = (z) => (z ? `${gun(yerelDamga(z).slice(0, 10))} ${yerelDamga(z).slice(11, 16)}` : '');
const tarihler = (metin) => (metin || '').split(', ').map((g) => (g.length === 7 ? g.split('-').reverse().join('.') : gun(g))).join(', ');
const kisalt = (liste) => (liste.length > 10 ? `${liste.slice(0, 10).join(', ')} ve ${liste.length - 10} tane daha` : liste.join(', '));
// Verisi olmayan bölüm sıfırla değil, nedeniyle yazılır
const veriYok = (ad, neden) => ({ ad, kolonlar: ['Durum'], genislik: [6], satirlar: [[neden]] });

function karsilastirma(ad, sonuc, durumlar, notlar, tablo) {
  const ozet = {
    ad: `${ad} özeti`, kolonlar: ['Durum', 'Sayı'], genislik: [5, 1],
    satirlar: [...Object.entries(durumlar).map(([alan, etiket]) => [etiket, S(sonuc[alan].length)]), ...notlar.filter(([, n]) => n).map(([etiket, n]) => [etiket, S(n)])]
  };
  return [ozet, { ad: `${ad} farkları`, ...tablo, satirlar: Object.entries(durumlar).filter(([alan]) => alan !== 'eslesen')
    .flatMap(([alan, etiket]) => sonuc[alan].map((k) => [etiket, ...tablo.satir(k)])) }];
}

function raporuKur(sayim, bugun) {
  const { sayilanlar, yoklar, ozet } = sonucHesapla(sayim, { bugun });
  const kontroller = acikKontroller(sayim.id);
  const raflar = bolumler(sayim.id).filter((b) => b.durum !== 'iptal');
  const kapsam = kapsamOku(sayim);
  const acik = sayim.durum !== 'tamamlandi';
  const skt = sktFarkAnaliziAcik() ? sktRaporu(sayim, { bugun, esikler: sktEsikleriCoz() }).rapor : null;
  const its = sayim.its_stok_listesi ? seriKarsilastir(sayim, JSON.parse(sayim.its_stok_listesi)) : null;
  const uts = sayim.uts_stok_listesi ? utsKarsilastir(sayim, JSON.parse(sayim.uts_stok_listesi)) : null;
  const farklar = sayilanlar.filter((s) => s.fark);
  const fiyatsiz = farklar.filter((s) => !s.alis_fiyati).length;
  const yakin = skt?.ozet.araliklar.filter((a) => a.esik && !a.kod.endsWith('_ustu'));

  const bilgi = {
    ad: 'Özet', kolonlar: ['Bilgi', 'Değer'], genislik: [3, 5],
    satirlar: [
      ['Durum', acik ? 'KESİN DEĞİL: Sayım henüz tamamlanmadı, rakamlar değişebilir.' : 'Tamamlandı'],
      ['Sayım', sayim.aciklama ? `#${sayim.id} ${sayim.aciklama}` : `#${sayim.id}`],
      ['Şube', sayim.sube_adi || ''],
      ['Kapsam', kapsam.kategori || (kapsam.urun_tipi ? URUN_TIPLERI[kapsam.urun_tipi] || kapsam.urun_tipi : 'Bütün ürünler')],
      ['Başlangıç', zaman(sayim.baslangic)],
      ...(acik ? [] : [['Bitiş', zaman(sayim.bitis)], ['Onaylayan', sayim.onaylayan_adi || '-']]),
      ['Rapor günü', gun(bugun)],
      ['Sayımı başlatan', sayim.kullanici_adi || '-'],
      ['Sayanlar', kisalt(sayimCalisanlari(sayim.id).map((k) => `${k.ad} (${k.onayli} kutu)`)) || 'Karekod ya da raf okuması yok'],
      ['Raflar', raflar.length ? `${raflar.length} raf, ${raflar.filter((b) => b.durum === 'bitti').length} tanesi bitti: ${kisalt(raflar.map((b) => b.ad))}` : 'Raf açılmadı'],
      ['Sayılan ürün', S(ozet.sayilan_urun)],
      ['Sayılan kutu', S(ozet.sayilan_kutu)],
      ['Eksik ürün / adet', `${ozet.eksik} / ${ozet.eksik_adet}`],
      ['Eksik tutarı (alış)', P(ozet.eksik_degeri)],
      ['Fazla ürün / adet', `${ozet.fazla} / ${ozet.fazla_adet}`],
      ['Fazla tutarı (alış)', P(ozet.fazla_degeri)],
      ['Net fark (alış)', P(ozet.fark_degeri)],
      ...(fiyatsiz ? [['Alış fiyatı olmayan farklı ürün', `${fiyatsiz} (tutara katılmadı)`]] : []),
      ...(acik ? [['Stokta görünüp sayılmayan ürün', S(ozet.sayilmayan)], ['Yeniden sayılması gereken ürün', S(ozet.yeniden_sayim)]] : []),
      ['SKT’si geçmiş kutu', skt ? S(skt.ozet.gecmis) : 'SKT analizi kapalı'],
      ['SKT’si yaklaşan kutu', skt ? `${yakin.reduce((t, a) => t + a.kutu, 0)} (${yakin.at(-1).esik} gün içinde)` : 'SKT analizi kapalı'],
      ['Sistemde olmayan ürün / kutu', `${ozet.sistemde_yok} / ${ozet.sistemde_yok_kutu}`],
      ['Açık kontrol', S(kontroller.length)]
    ]
  };

  const tablolar = [
    { ad: 'Stok farkları', kolonlar: ['Ürün', 'Barkod', 'Raf', 'Sistem', 'Sayılan', 'Fark', 'Fark tutarı'], genislik: [3, 1.6, 1.4, 0.8, 0.9, 0.7, 1.3],
      satirlar: farklar.map((s) => [s.ad, s.barkod || '', s.raf_ozeti || '', S(s.sistem_stok), S(s.sayilan), S(s.fark), P(s.maliyet_farki)]) },
    ...(skt ? [
      { ad: 'SKT aralıkları', kolonlar: ['Aralık', 'Kutu'], genislik: [5, 1], satirlar: skt.ozet.araliklar.map((a) => [a.etiket, S(a.kutu)]) },
      { ad: 'Geçmiş ve yaklaşan SKT', kolonlar: ['Ürün', 'Raf', 'Parti', 'SKT', 'Durum', 'Kalan gün', 'Adet'], genislik: [3, 1.4, 1.2, 1.1, 1.4, 0.9, 0.7],
        satirlar: skt.satirlar.filter((s) => s.sinif === 'gecmis' || yakin.some((a) => a.kod === s.sinif))
          .map((s) => [s.urun_adi, s.raf, s.parti, gun(s.skt), s.sinif_etiket, S(s.kalan_gun), S(s.adet)]) }
    ] : [veriYok('SKT', 'SKT analizi kapalı')]),
    { ad: 'Sistemde olmayan ürünler', kolonlar: ['Kod', 'Ürün', 'Neden', 'En yakın SKT', 'Kutu'], genislik: [1.6, 3, 1.6, 1.2, 0.8],
      satirlar: yoklar.map((g) => [g.kod, g.katalog_adi || '', g.neden === 'kapsam_disi' ? 'Sayım kapsamı dışında' : 'Katalogda yok', gun(g.en_yakin_skt), S(g.adet)]) },
    ...(its ? karsilastirma('İTS', its, ITS_DURUMLARI, [['Sayım kapsamı dışında kalan İTS kutusu', its.kapsam_disi], ['İTS’de aranmayan tıbbi cihaz kutusu', its.tibbi_cihaz]],
      { kolonlar: ['Durum', 'Ürün', 'GTIN', 'Seri no', 'Parti', 'SKT'], genislik: [1.8, 2.6, 1.6, 1.8, 1.1, 1.1],
        satir: (k) => [k.ilac_adi || '', k.gtin, k.seri_no, k.parti_no || '', gun(k.skt)] }) : [veriYok('İTS karşılaştırması', 'İTS dosyası yüklenmedi')]),
    ...(uts ? karsilastirma('ÜTS', uts, UTS_DURUMLARI, [['Eşleşenlerden lotu okunmayan (yalnız ürün toplamı aynı)', uts.eslesen.filter((k) => k.urun_duzeyi).length],
      ['Sayım kapsamı dışında kalan ÜTS kaydı', uts.kapsam_disi],
      ['Katalogda olmadığı ya da kapsam dışı kaldığı için karşılaştırılmayan kutu', uts.bilinmeyen], ['Ürün numarası barkod olmayan ÜTS kaydı', uts.gtin_disi]],
      { kolonlar: ['Durum', 'Ürün', 'Ürün no', 'Seri / Lot', 'Sayılan', 'ÜTS', 'Sayılan SKT', 'ÜTS SKT', 'Not'], genislik: [1.5, 2, 1.6, 1.3, 0.9, 0.7, 1.2, 1.2, 2],
        satir: (k) => [k.ilac_adi || '', k.gtin, [k.seri_no, k.parti_no].filter(Boolean).join(' / '), S(k.sayilan), k.uts_adet == null ? '-' : S(k.uts_adet), tarihler(k.skt), tarihler(k.uts_skt), lotsuzNotu(k)] })
      : [veriYok('ÜTS karşılaştırması', 'ÜTS dosyası yüklenmedi')]),
    { ad: 'Açık kontroller', kolonlar: ['Raf', 'Ürün', 'Kod', 'Açıklama'], genislik: [1.3, 2.4, 1.6, 3.4],
      satirlar: kontroller.map((k) => [k.bolum_adi || '', k.ilac_adi || '', k.kod || '', k.aciklama || '']) }
  ];
  return { baslik: `Sayım #${sayim.id} Sonuç Raporu${acik ? ' (KESİN DEĞİL)' : ''}`, bilgi, tablolar };
}

// Ağır okuma işçisinde çalışır (agirIs 'sayimSonucRaporu'); şube erişimi burada da denetlenir.
async function dosyaUret({ sayimId, user, format, bugun }) {
  const sayim = sayimGetir(sayimId, { user });
  if (!sayim) throw Object.assign(new Error('Sayım bulunamadı'), { status: 404 });
  const { baslik, bilgi, tablolar } = raporuKur(sayim, bugun);
  if (format === 'xlsx') return xlsxUret([bilgi, ...tablolar]);
  return tabloluPdf(baslik, bilgi, tablolar.map((t) => (t.satirlar.length > PDF_SATIR_SINIRI
    ? { ...t, ad: `${t.ad} (ilk ${PDF_SATIR_SINIRI} satır; ${t.satirlar.length} satırın tamamı Excel dosyasında)`, satirlar: t.satirlar.slice(0, PDF_SATIR_SINIRI) } : t)));
}

const agirIs = async (_baglanti, veri) => new Uint8Array(await dosyaUret(veri));

module.exports = { agirIs };
