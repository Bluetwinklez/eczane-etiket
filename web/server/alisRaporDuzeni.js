'use strict';

// Ay Sonu Alış Özeti'nin muhasebeciye verilecek düzeni: PDF, Excel ve yazdırma görünümü aynı belge modelinden çizilir.
// Model bölümlerden oluşur (ana rakamlar, küçük rakamlar, not, tablo). Rakamlar rapor nesnesinden gelir; burada yalnız
// listelerin toplam satırları kuruşla toplanır. Para birimleri hiçbir yerde birbirine eklenmez.
const C = require('./alisRaporCiktilari');
const { kurus, para } = require('./faturaMaliyet');
const { xlsxYaz, sutunAdi } = require('./xlsxYaz');
const { yerelGun } = require('./zaman');

const { P, S, Y, D, YOK, EKSIK, gorunen, hucreCoz, gunMetni, htmlKacis } = C;
const AYLAR = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const PDF_SATIR_SINIRI = 5000;
const KONTROL_SINIRI = 40;
const EN_UZUN_HUCRE = 300;

const birimAdi = (kod) => (kod === 'TRY' ? 'TL' : kod);
const ayAdi = (ay) => `${AYLAR[Number(ay.slice(5, 7)) - 1]} ${ay.slice(0, 4)}`;
const paraMetni = (n, kod) => gorunen(P(n, kod));
const topla = (liste, alan) => para(liste.reduce((t, x) => {
  const k = kurus(x[alan]);
  return t === null || k === null ? null : t + k;
}, 0n));
const sirala = (kodlar) => [...new Set(kodlar)].sort((a, b) => (a === 'TRY' ? -1 : b === 'TRY' ? 1 : a.localeCompare(b)));

const BELGE_TURU = { alis: 'Alış', iade: 'İade', fiyat_farki: 'Fiyat farkı', irsaliye: 'İrsaliye', genel_gider: 'Gider', hizmet: 'Hizmet' };
const belgeTuru = (f) => (f.kaynak === 'mal_kabul' ? 'Mal kabul (faturasız)'
  : BELGE_TURU[f.belge_tipi === 'alis' ? f.belge_turu || 'alis' : f.belge_tipi] || f.belge_tipi);
const ODEME_SEKLI = { pesin: 'Peşin', haftalik: 'Haftalık', vadeli: 'Vadeli' };
const odemeSekli = (f) => ODEME_SEKLI[f.odeme_sekli] || 'Belirtilmemiş';
const NEDEN = {
  onaysiz: 'Onay bekliyor', okunamadi: 'Fatura okunamadı', iptal: 'İptal edildi', irsaliye: 'İrsaliye; tutarı faturasıyla sayılır',
  tarih: 'Tarihi eksik ya da hatalı', para_birimi: 'Para birimi okunamadı', cari_tarih: 'Cari hareketin tarihi eksik',
  cari_para_birimi: 'Cari hareketin para birimi okunamadı', cari_tutar: 'Cari hareketin tutarı eksik'
};
// Kendi tablosu olan, fatura listesinden görülen ya da muhasebeciyi ilgilendirmeyen (stok, katalog) kontroller PDF'te ayrıntılanmaz;
// sayıları yine yazılır, tamamı Excel'in Kontrol Bekleyenler sayfasındadır.
const AYRI_GOSTERILEN = new Set(['okunamayan', 'onay_bekleyen', 'haric_belge', 'odenmemis', 'yaklasan_vade', 'eksik_teslimat', 'olagan_disi_maliyet',
  'tekrarlanan', 'eslesmeyen_urun', 'stoga_aktarilmamis']);

// Hücrede yazmayan değer çizgiyle gösterilir; sıfır yazılmaz.
const bilinen = (v, tur, ...ek) => (v === null || v === undefined || v === '' ? YOK : tur(v, ...ek));
const metin = (v) => bilinen(v, (x) => String(x));
const sktHucresi = (v) => (/^\d{4}-\d{2}$/.test(v ?? '') ? v.split('-').reverse().join('.') : bilinen(v, D));

// ---------------------------------------------------------------------------------------------
// Tablolar. kolonlar: [ad, PDF genişlik payı, Excel sütun genişliği, sayı mı]

const FATURA_KOLON = [['Tarih', 1.05, 12], ['Fatura no', 1.75, 21], ['Tedarikçi', 3, 38], ['Tür', 1.05, 14], ['Ödeme şekli', 1.15, 15], ['Vade', 1.05, 12],
  ['KDV hariç', 1.35, 17, true], ['KDV', 1.2, 15, true], ['Toplam', 1.4, 17, true]];
const faturaHucreleri = (f) => [bilinen(f.tarih, D), metin(f.fatura_no), metin(f.tedarikci), belgeTuru(f), odemeSekli(f), bilinen(f.vade, D),
  P(f.kdv_haric, f.para_birimi), P(f.kdv, f.para_birimi), P(f.toplam, f.para_birimi)];

const SATIR_KOLON = [['Ürün', 3.5, 42], ['Barkod', 1.45, 17], ['Miktar', 0.75, 10, true], ['MF', 0.55, 8, true], ['Birim fiyat', 1.1, 15, true],
  ['İskonto %', 0.85, 11, true], ['KDV %', 0.65, 9, true], ['KDV hariç tutar', 1.25, 17, true], ['KDV', 1.05, 14, true], ['Parti', 1.15, 16], ['SKT', 0.95, 12]];
const satirHucreleri = (s, kod) => [metin(s.urun), metin(s.barkod), bilinen(s.miktar, S), bilinen(s.mf, S), bilinen(s.birim_fiyat, P, kod),
  bilinen(s.iskonto, S), bilinen(s.kdv_orani, S), bilinen(s.tutar, P, kod), bilinen(s.kdv, P, kod), metin(s.parti), sktHucresi(s.skt)];

const TEDARIKCI_KOLON = [['Tedarikçi', 3.2, 42], ['Belge', 0.7, 9, true], ['KDV hariç', 1.3, 17, true], ['KDV dahil', 1.3, 17, true], ['İade', 1.1, 15, true],
  ['Fiyat farkı', 1.1, 15, true], ['Ödenen', 1.3, 17, true], ['Kalan borç', 1.3, 17, true]];
const TEDARIKCI_ALAN = ['kdv_haric', 'toplam', 'iade', 'fiyat_farki', 'odeme', 'kalan_borc'];
const tedarikciHucreleri = (t) => [t.tedarikci, S(t.belge_adedi), ...TEDARIKCI_ALAN.map((a) => P(t[a], t.para_birimi))];

const KDV_KOLON = [['KDV oranı', 1.5, 22], ['Matrah', 1.5, 20, true], ['KDV', 1.5, 17, true], ['KDV dahil', 1.5, 17, true]];
const kdvDahil = (x) => topla([{ t: x.matrah }, { t: x.kdv }], 't');
const kdvHucreleri = (o, kod) => [o.oran === null ? 'Oranı bilinmeyen' : gorunen(Y(o.oran)), P(o.matrah, kod), P(o.kdv, kod), P(kdvDahil(o), kod)];

const HARIC_KOLON = [['Tarih', 1, 12], ['Belge no', 1.8, 22], ['Tedarikçi', 3, 38], ['Belgede yazan tutar', 1.5, 20, true], ['Toplama girmeme nedeni', 3.2, 52]];

// Aynı numaralı kayıtlar: dışarıda kalan belgenin nedenine eklenir; ikisi de toplama girdiyse liste altında uyarılır.
function tekrarlar(r) {
  return ((r.f_kontrol || []).find((x) => x.kod === 'tekrarlanan')?.kayitlar || []).filter((g) => Array.isArray(g.belgeler));
}
function haricHucreleri(r) {
  const tekrar = new Set(tekrarlar(r).flatMap((g) => g.belgeler.map((b) => `${b.kaynak}:${b.id}`)));
  return (r.haric_belgeler || []).map((h) => [bilinen(h.tarih, D), metin(h.fatura_no), metin(h.tedarikci_ad), bilinen(h.toplam, P, h.para_birimi || '?'),
    (NEDEN[h.neden] || h.neden) + (tekrar.has(`${h.kaynak}:${h.id}`) ? '; aynı numarayla başka kayıt var' : '')]);
}

const donemAdi = (d) => (d.ay ? ayAdi(d.ay) : `${gunMetni(d.bas)} – ${gunMetni(d.bit)}`);

function bosListeNotu(r) {
  const parcalar = [`${donemAdi(r.donem)} döneminde toplama giren fatura yok.`];
  const onceki = r.onceki_ay;
  if (onceki?.para_birimleri?.length) {
    parcalar.push(`Önceki ay (${ayAdi(onceki.ay)}) ${onceki.para_birimleri.map((g) =>
      `${g.belge_adedi} belge, KDV dahil net ${g.toplam === null ? 'tutarı hesaplanamadı' : paraMetni(g.toplam, g.para_birimi)}`).join('; ')} vardı.`);
  }
  if (r.donem.referans_gun && r.donem.referans_gun < r.donem.bit) {
    parcalar.push(`Dönem sürüyor (${gunMetni(r.donem.referans_gun)} itibarıyla); her fatura üzerindeki tarihin ayına yazılır.`);
  }
  if (r.haric_belgeler?.length) parcalar.push(`Toplama girmeyen ${r.haric_belgeler.length} kayıt ayrıca listelenmiştir.`);
  return parcalar.join(' ');
}
const ARSIVDE_YOK = (ne) => `Bu arşiv sürümünde ${ne} yok; sürüm, liste eklenmeden önce saklanmış. Ayı yeniden hesaplarsanız yeni sürüme eklenir.`;

// ---------------------------------------------------------------------------------------------
// Belge modeli

const BOS_GENEL = { para_birimi: 'TRY', fatura_adedi: 0, belge_adedi: 0, brut_alis: 0, iskonto: 0, kdv_haric: 0, kdv: 0, toplam: 0, iade: 0, fiyat_farki: 0,
  genel_gider: 0, odeme: 0, cari_iade: 0, donem_basi_borc: 0, donem_sonu_borc: 0, vadesi_gecmis_borc: 0, yaklasan_odeme: 0 };
const ANA = [['KDV dahil net alış', 'toplam'], ['KDV', 'kdv'], ['Ödenen', 'odeme'], ['Dönem sonu borç', 'donem_sonu_borc'], ['Vadesi geçmiş', 'vadesi_gecmis_borc']];
const DIGER = [['KDV hariç net alış', 'kdv_haric'], ['Brüt alış', 'brut_alis'], ['İskonto', 'iskonto'], ['İade', 'iade'], ['Fiyat farkı', 'fiyat_farki'],
  ['Cari iade (ödeme sayılmaz)', 'cari_iade'], ['Dönem başı borç', 'donem_basi_borc'], ['7 gün içinde vadesi gelen', 'yaklasan_odeme'], ['Genel gider', 'genel_gider']];

function genelSatirlari(r) {
  const g = r.a_genel?.length ? r.a_genel : [BOS_GENEL];
  return sirala(g.map((x) => x.para_birimi)).map((kod) => g.find((x) => x.para_birimi === kod));
}

const TARIH_KOLONU = new Set(['Vade', 'Belge tarihi', 'Yükleme günü', 'Son alış']);
// Ortak tablolardan (tablolariKur) okunur görünüm: tarih hücreleri; birim tutarın yanında yazdığı için para birimi sütunu yoktur.
// Excel'de (paraBirimi: true) birden çok birim varsa süzmek için sütun kalır.
function sadeTablo(t, { paraBirimi = false } = {}) {
  const paraKolonu = t.kolonlar.indexOf('Para birimi');
  const at = paraKolonu >= 0 && !paraBirimi ? paraKolonu : paraKolonu >= 0 && t.satirlar.every((s) => ['', 'TRY'].includes(s[paraKolonu])) ? paraKolonu : -1;
  const tut = (_, i) => i !== at;
  const satirlar = t.satirlar.map((s) => s.map((c, i) => (TARIH_KOLONU.has(t.kolonlar[i]) && c ? D(c)
    : t.kolonlar[i] === 'Ayrıntı' ? String(c).replace(/^Vade (\d{4})-(\d\d)-(\d\d)/, 'Vade $3.$2.$1') : c)).filter(tut));
  const sayi = (i) => satirlar.length > 0 && satirlar.every((s) => ['para', 'sayi', 'yuzde'].includes(hucreCoz(s[i]).tip) || gorunen(s[i]) === '') &&
    satirlar.some((s) => gorunen(s[i]) !== '');
  return { ad: t.ad, birimli: true, satirlar, kolonlar: t.kolonlar.map((ad, i) => [ad, t.genislik[i], Math.max(10, Math.round(t.genislik[i] * 13))]).filter(tut)
    .map((k, i) => [...k, sayi(i)]) };
}

function faturaBolumleri(r, kodlar) {
  const liste = r.fatura_listesi;
  const bolumler = [];
  for (const kod of kodlar) {
    const f = liste.filter((x) => x.para_birimi === kod);
    bolumler.push({ tip: 'tablo', ad: 'Fatura listesi', birim: kod, kolonlar: FATURA_KOLON, satirlar: f.map(faturaHucreleri),
      toplamlar: [[`Toplam: ${f.length} belge`, '', '', '', '', '', ...['kdv_haric', 'kdv', 'toplam'].map((a) => P(topla(f, a), kod))]] });
  }
  const dahil = new Set(liste.map((b) => `${b.kaynak}:${b.id}`));
  for (const g of tekrarlar(r)) {
    const sayilan = g.belgeler.filter((b) => dahil.has(`${b.kaynak}:${b.id}`)).length;
    if (sayilan > 1) bolumler.push({ tip: 'not', metin: `Dikkat: ${g.fatura_no} numaralı ${g.tedarikci_ad ?? ''} faturası ${sayilan} kez kayıtlı ve hepsi toplama girdi. Aynı faturaysa fazla kaydı iptal edin.` });
  }
  return bolumler;
}

// Her fatura bir grup başlığı, altında ürün satırları. Satır toplamı belgeyle tutmuyorsa fark yazılır.
function satirBolumu(r, satirlar, kodlar) {
  const grup = Map.groupBy(satirlar, (s) => `${s.kaynak}:${s.id}`);
  const bolumler = [];
  let kalan = PDF_SATIR_SINIRI;
  for (const kod of kodlar) {
    const cikti = [];
    for (const f of r.fatura_listesi.filter((x) => x.para_birimi === kod)) {
      if (kalan <= 0) break;
      const s = (grup.get(`${f.kaynak}:${f.id}`) || []).slice(0, kalan);
      kalan -= s.length + 1;
      cikti.push({ grup: [gunMetni(f.tarih), f.fatura_no || 'Numarasız', f.tedarikci || 'Tedarikçi belirtilmemiş', belgeTuru(f), odemeSekli(f)].join('  ·  '),
        sag: `Toplam ${paraMetni(f.toplam, kod)}` });
      cikti.push(...s.map((x) => satirHucreleri(x, kod)));
      if (!s.length) cikti.push({ not: 'Bu belgede ürün satırı kayıtlı değil.' });
      else {
        const okunamayan = s.filter((x) => x.tutar === null).length;
        const fark = okunamayan || f.kdv_haric === null ? 0n : kurus(f.kdv_haric) - kurus(topla(s, 'tutar'));
        if (okunamayan && f.kaynak === 'fatura') cikti.push({ not: `${okunamayan} satırın tutarı okunamadı.` });
        else if (fark && kalan > 0) cikti.push({ not: `Satır toplamı ile faturanın KDV hariç tutarı arasında ${paraMetni(para(fark), kod)} fark var.` });
      }
    }
    if (cikti.length) bolumler.push({ tip: 'tablo', ad: 'Faturaların ürün satırları', birim: kod, kolonlar: SATIR_KOLON, satirlar: cikti });
  }
  if (kalan <= 0) bolumler.push({ tip: 'not', metin: `Burada ilk ${PDF_SATIR_SINIRI.toLocaleString('tr-TR')} satır gösterildi. Satırların tamamı Excel dosyasındadır.` });
  return bolumler;
}

function kontrolBolumu(r) {
  const satirlar = [];
  for (const k of (r.f_kontrol || []).filter((x) => x.adet && !AYRI_GOSTERILEN.has(x.kod))) {
    for (const x of k.kayitlar.slice(0, KONTROL_SINIRI)) {
      satirlar.push([k.baslik, metin(x.fatura_no ?? x.belge_no), metin(x.tedarikci_ad ?? x.firma_adi), C.kontrolAyrintisi(k.kod, x)]);
    }
    if (k.adet > KONTROL_SINIRI) satirlar.push({ not: `${k.baslik}: ${k.adet - KONTROL_SINIRI} kayıt daha var; tamamı Excel dosyasındadır.` });
  }
  return { tip: 'tablo', ad: 'Kontrol ayrıntıları', kolonlar: [['Kontrol', 2.4], ['Belge no', 1.5], ['Tedarikçi', 2.2], ['Ayrıntı', 4]], satirlar };
}

function belgeKur(rapor, { kimlik, ek, meta, T, tur, satirlar }) {
  const r = rapor;
  const d = r.donem;
  const genel = genelSatirlari(r);
  const coklu = genel.length > 1;
  const tam = tur === 'yonetici' || tur === 'ayrintili';
  const liste = r.fatura_listesi;
  const faturaKodlari = liste ? sirala(liste.map((f) => f.para_birimi)) : [];
  const surumNotu = kimlik.kaynak === 'arsiv' ? `Arşiv sürümü ${kimlik.surum}${meta?.olusturma ? `, ${gunMetni(String(meta.olusturma).slice(0, 10))} tarihinde saklandı` : ''}`
    : 'Canlı hesap (arşivlenmemiş önizleme)';
  const b = {
    eczane: ek.subeAdi, baslik: 'Alış Faturaları Raporu', tur, turAdi: { yonetici: 'Özet', ayrintili: 'Ayrıntılı' }[tur] || C.TURLER[tur].ad,
    donem: d.ay ? `${ayAdi(d.ay)} (${gunMetni(d.bas)} – ${gunMetni(d.bit)})` : donemAdi(d), donemKisa: donemAdi(d),
    durum: r.durum === 'kesin' ? 'Kesin' : 'Kontrol bekliyor', durumNotu: r.durum === 'kesin' ? '' : 'Onaylanmamış, eksik ya da uyuşmayan kayıt var; rakamlar değişebilir.',
    kimlik: kimlik.no, rapor: r, T, satirlar, genel, faturaKodlari, bolumler: [],
    bilgi: [
      `Rapor kimliği: ${kimlik.no}`, `Kaynak: ${surumNotu}`, `Çıktı tarihi: ${gunMetni(yerelGun())}`,
      'Faturalar belge tarihine göre döneme yazılır; işlemler Türkiye saatine göre kayıt gününe yazılır.',
      'İade ve borç azaltan fiyat farkı belgeleri listede eksi işaretlidir ve net alıştan düşülür; “İade” başlıklı toplamlar düşülen tutarı gösterir.',
      `“${EKSIK}”: gereken tutarlardan en az biri belgede yok ya da okunamadı; sıfır anlamına gelmez. “–”: bilgi kayıtlı değil.`,
      ...(tur === 'ayrintili' ? ['Ürün satırındaki tutar, belge altı iskontosu satırlara dağıtılmış KDV hariç tutardır. Eczam’da kayıtlı ek masraf alanı yoktur.'] : []),
      ...(coklu ? ['Her para birimi kendi içinde toplanır; kur çevrimi yapılmaz.'] : [])
    ]
  };
  const ekle = (...x) => b.bolumler.push(...x);
  if (!tam) {
    for (const k of C.TURLER[tur].tablolar) ekle({ tip: 'tablo', ...sadeTablo(T[k]) });
    return b;
  }
  for (const g of genel) {
    const k = g.para_birimi;
    ekle({ tip: 'ana', ad: coklu ? `${birimAdi(k)} tutarları` : '', ogeler: ANA.map(([ad, alan]) => [ad, paraMetni(g[alan], k)]) });
    ekle({ tip: 'kucuk', ogeler: [['Belge sayısı', `${g.belge_adedi} (${g.fatura_adedi} alış)`],
      ...DIGER.filter(([, alan]) => alan !== 'genel_gider' || k === 'TRY').map(([ad, alan]) => [ad, paraMetni(g[alan], k)])] });
  }
  const sorular = r.yonetici_ozeti?.sorular || {};
  const ozet = ['ne_satin_alindi', 'degisim', 'artan_maliyetler', 'dikkat'].map((x) => sorular[x]).filter(Boolean);
  if (ozet.length) ekle({ tip: 'not', metin: ozet.join(' ') });

  if (!liste) ekle({ tip: 'tablo', ad: 'Fatura listesi', bos: ARSIVDE_YOK('fatura listesi') });
  else if (!liste.length) ekle({ tip: 'tablo', ad: 'Fatura listesi', bos: bosListeNotu(r) });
  else ekle(...faturaBolumleri(r, faturaKodlari));

  const haric = haricHucreleri(r);
  if (haric.length) {
    ekle({ tip: 'tablo', ad: 'Toplama girmeyen kayıtlar', aciklama: 'Bu kayıtlar yukarıdaki hiçbir toplamda yoktur.', birimli: true, kolonlar: HARIC_KOLON, satirlar: haric });
  }
  for (const kod of sirala((r.c_tedarikci || []).map((t) => t.para_birimi))) {
    const t = r.c_tedarikci.filter((x) => x.para_birimi === kod);
    ekle({ tip: 'tablo', ad: 'Tedarikçi toplamları', birim: kod, kolonlar: TEDARIKCI_KOLON, satirlar: t.map(tedarikciHucreleri),
      toplamlar: [['Toplam', S(t.reduce((n, x) => n + x.belge_adedi, 0)), ...TEDARIKCI_ALAN.map((a) => P(topla(t, a), kod))]] });
  }
  for (const k of r.d_kdv || []) {
    ekle({ tip: 'tablo', ad: 'KDV dökümü', birim: k.para_birimi, dar: true, kolonlar: KDV_KOLON, satirlar: (k.gruplar || []).map((o) => kdvHucreleri(o, k.para_birimi)),
      toplamlar: [['Toplam', P(k.kdv_haric, k.para_birimi), P(k.kdv, k.para_birimi), P(kdvDahil({ matrah: k.kdv_haric, kdv: k.kdv }), k.para_birimi)]] });
    if (k.iade_kdv_etkisi || k.fiyat_farki_kdv_etkisi) {
      ekle({ tip: 'not', metin: `Bu tutarların içinde iadelerin KDV etkisi ${paraMetni(k.iade_kdv_etkisi, k.para_birimi)}, fiyat farklarının KDV etkisi ${paraMetni(k.fiyat_farki_kdv_etkisi, k.para_birimi)}.` });
    }
  }
  if (tur === 'yonetici' && T.oncelikler.satirlar.length) {
    ekle({ tip: 'not', metin: `Kontrol edilmesi gerekenler: ${T.oncelikler.satirlar.map(([, baslik, adet]) => `${baslik} (${gorunen(adet)})`).join(', ')}.` });
  } else if (T.oncelikler.satirlar.length) {
    ekle({ tip: 'tablo', ad: 'Kontrol edilmesi gerekenler', dar: true, kolonlar: [['Konu', 5], ['Önem', 1], ['Adet', 1, 0, true]],
      satirlar: T.oncelikler.satirlar.map(([onem, baslik, adet]) => [baslik, onem, adet]) });
  }
  if (tur === 'ayrintili') {
    if (liste && !satirlar) ekle({ tip: 'tablo', ad: 'Faturaların ürün satırları', bos: ARSIVDE_YOK('ürün satırları') });
    else if (liste?.length) ekle(...satirBolumu(r, satirlar, faturaKodlari));
    const acik = (r.f_kontrol || []).find((x) => x.kod === 'odenmemis')?.kayitlar || [];
    for (const kod of sirala(acik.map((x) => x.para_birimi))) {
      const a = acik.filter((x) => x.para_birimi === kod);
      ekle({ tip: 'tablo', ad: 'Ödenmemiş faturalar', birim: kod, dar: true, kolonlar: [['Vade', 1], ['Belge no', 1.7], ['Tedarikçi', 3], ['Kalan borç', 1.4, 0, true]],
        satirlar: a.map((x) => [bilinen(x.vade, D), metin(x.belge_no), metin(x.firma_adi), P(x.kalan, kod)]), toplamlar: [['Toplam', '', '', P(topla(a, 'kalan'), kod)]] });
    }
    for (const t of [kontrolBolumu(r), ...['urunler', 'fiyat_degisimleri', 'eksik_teslimatlar'].map((k) => ({ tip: 'tablo', ...sadeTablo(T[k]) }))]) {
      if (t.satirlar.length) ekle(t.ad === 'Ürünler' ? { ...t, ad: 'En çok alınan, en yüksek tutarlı ve en pahalı ürünler' } : t);
    }
  }
  return b;
}

// Tablo başlığında birim yazıyorsa hücrede yinelenmez.
function hucreMetni(c, t) {
  const h = hucreCoz(c);
  const m = h.tip === 'para' && !t.birimli && h.v !== null ? Number(h.v).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : gorunen(c);
  return m.length > EN_UZUN_HUCRE ? m.slice(0, EN_UZUN_HUCRE) + '…' : m;
}
const tabloAdi = (t) => t.ad + (t.birim ? ` (${birimAdi(t.birim)})` : '');

// ---------------------------------------------------------------------------------------------
// PDF

const RENK = { yazi: '#111111', soluk: '#555555', cizgi: '#c9ced3', koyuCizgi: '#333333', baslik: '#e4e8eb', serit: '#f6f7f8', grup: '#eef0f2' };

function pdfUret(b) {
  const Pdf = require('pdfkit');
  const KENAR = 34;
  const doc = new Pdf({ size: 'A4', layout: 'landscape', margins: { top: 34, left: KENAR, right: KENAR, bottom: 38 }, bufferPages: true, lang: 'tr-TR',
    info: { Title: `${b.baslik} · ${b.eczane} · ${b.donemKisa}`, Subject: b.kimlik, Creator: 'Eczam' } });
  doc.registerFont('govde', C.FONT_NORMAL);
  doc.registerFont('kalin', C.FONT_KALIN);
  const tamGenislik = doc.page.width - 2 * KENAR;
  const alt = doc.page.height - 38;
  let y = 34;
  const yaz = (m, x, yy, { font = 'govde', boyut = 8, renk = RENK.yazi, ...secenek } = {}) => doc.font(font).fontSize(boyut).fillColor(renk).text(m, x, yy, secenek);
  const olc = (m, genislik, boyut, font = 'govde') => doc.font(font).fontSize(boyut).heightOfString(m || ' ', { width: genislik });
  const cizgi = (yy, renk = RENK.cizgi, kalinlik = 0.4, x = KENAR, g = tamGenislik) =>
    doc.moveTo(x, yy).lineTo(x + g, yy).lineWidth(kalinlik).strokeColor(renk).stroke();
  const yeniSayfa = (devam = '') => {
    doc.addPage();
    yaz(`${b.eczane}  ·  ${b.baslik}  ·  ${b.donemKisa}`, KENAR, 24, { boyut: 7.5, renk: RENK.soluk, width: tamGenislik * 0.65, height: 10, ellipsis: true });
    if (devam) yaz(`${devam} – devam`, KENAR + tamGenislik * 0.65, 24, { boyut: 7.5, renk: RENK.soluk, width: tamGenislik * 0.35, align: 'right', lineBreak: false });
    cizgi(37);
    y = 46;
  };
  const yer = (h) => { if (y + h > alt) yeniSayfa(); };

  // Belge başlığı
  const sagGen = 250;
  yaz(b.eczane || 'Eczane', KENAR, y, { font: 'kalin', boyut: 11, renk: RENK.soluk, width: tamGenislik - sagGen });
  const solAlt = doc.y;
  yaz(b.baslik, KENAR, solAlt + 1, { font: 'kalin', boyut: 18, width: tamGenislik - sagGen });
  const sol = doc.y;
  yaz(b.donem, KENAR + tamGenislik - sagGen, y, { font: 'kalin', boyut: 11, width: sagGen, align: 'right' });
  yaz(`${b.turAdi}  ·  Durum: ${b.durum}`, KENAR + tamGenislik - sagGen, doc.y + 2, { boyut: 8.5, width: sagGen, align: 'right' });
  if (b.durumNotu) yaz(b.durumNotu, KENAR + tamGenislik - sagGen, doc.y + 1, { boyut: 7, renk: RENK.soluk, width: sagGen, align: 'right' });
  y = Math.max(sol, doc.y) + 5;
  cizgi(y, RENK.koyuCizgi, 1.2);
  y += 10;

  const ana = (x) => {
    const h = 40;
    yer(h + (x.ad ? 14 : 0) + 40);
    if (x.ad) { yaz(x.ad, KENAR, y, { font: 'kalin', boyut: 10 }); y += 15; }
    const bosluk = 8;
    const g = (tamGenislik - bosluk * (x.ogeler.length - 1)) / x.ogeler.length;
    x.ogeler.forEach(([ad, deger], i) => {
      const sx = KENAR + i * (g + bosluk);
      doc.rect(sx, y, g, h).lineWidth(0.7).strokeColor('#8a949c').stroke();
      yaz(ad, sx + 7, y + 6, { boyut: 7.5, renk: RENK.soluk, width: g - 14 });
      let boyut = 13;
      while (boyut > 7 && doc.font('kalin').fontSize(boyut).widthOfString(deger) > g - 14) boyut -= 0.5;
      yaz(deger, sx + 7, y + 19, { font: 'kalin', boyut, width: g - 14, lineBreak: false });
    });
    y += h + 7;
  };
  const kucuk = (x) => {
    const sutun = 5;
    const g = tamGenislik / sutun;
    const h = 23;
    yer(Math.ceil(x.ogeler.length / sutun) * h);
    x.ogeler.forEach(([ad, deger], i) => {
      const sx = KENAR + (i % sutun) * g;
      const sy = y + Math.floor(i / sutun) * h;
      yaz(ad, sx + 7, sy, { boyut: 7, renk: RENK.soluk, width: g - 10, lineBreak: false });
      yaz(deger, sx + 7, sy + 9, { boyut: 8.5, width: g - 10, lineBreak: false });
    });
    y += Math.ceil(x.ogeler.length / sutun) * h + 4;
  };
  const not = (m) => {
    const h = olc(m, tamGenislik, 8);
    yer(h + 8);
    yaz(m, KENAR, y, { boyut: 8, width: tamGenislik });
    y += h + 9;
  };

  const tablo = (t) => {
    const bosMetin = t.bos || (t.satirlar.length ? '' : 'Bu dönemde kayıt yok.');
    const BOYUT = 7.6;
    const IC = 3;
    const baslikYuksekligi = 17 + (t.aciklama ? 11 : 0);
    const adYaz = () => {
      yaz(tabloAdi(t), KENAR, y, { font: 'kalin', boyut: 10.5 });
      if (t.aciklama) yaz(t.aciklama, KENAR, y + 14, { boyut: 7.5, renk: RENK.soluk });
      y += baslikYuksekligi;
    };
    if (bosMetin) {
      const h = olc(bosMetin, tamGenislik, 8.5);
      yer(baslikYuksekligi + h);
      adYaz();
      yaz(bosMetin, KENAR, y, { boyut: 8.5, width: tamGenislik });
      y += h + 12;
      return;
    }
    const gen = t.dar ? tamGenislik * 0.62 : tamGenislik;
    const pay = t.kolonlar.reduce((a, k) => a + k[1], 0);
    const g = t.kolonlar.map((k) => (gen * k[1]) / pay);
    const x = g.map((_, i) => KENAR + g.slice(0, i).reduce((a, n) => a + n, 0));
    // Sağa yaslı sayının hemen ardından gelen metin sütunu biraz içeriden başlar
    const ic = t.kolonlar.map((k, i) => (i && t.kolonlar[i - 1][3] && !k[3] ? 12 : IC));
    const satirYuksekligi = (m, font = 'govde') => Math.max(...m.map((d, i) => olc(d, g[i] - ic[i] - IC, BOYUT, font))) + 5;
    const hucreler = (m, font, yy) => m.forEach((d, i) => d && yaz(d, x[i] + ic[i], yy + 2.5, { font, boyut: BOYUT, width: g[i] - ic[i] - IC, align: t.kolonlar[i][3] ? 'right' : 'left' }));
    const basliklar = t.kolonlar.map((k) => k[0]);
    const basH = satirYuksekligi(basliklar, 'kalin') + 1;
    let grup = null;
    const grupYaz = (s, devam) => {
      const m = s.grup + (devam ? '  (devam)' : '');
      const sg = doc.font('kalin').fontSize(BOYUT).widthOfString(s.sag) + 8;
      const h = olc(m, gen - sg - 2 * IC, BOYUT, 'kalin') + 6;
      doc.rect(KENAR, y, gen, h).fill(RENK.grup);
      yaz(m, KENAR + IC, y + 3, { font: 'kalin', boyut: BOYUT, width: gen - sg - 2 * IC });
      yaz(s.sag, KENAR + gen - sg, y + 3, { font: 'kalin', boyut: BOYUT, width: sg - IC, align: 'right' });
      y += h;
    };
    const baslikYaz = () => {
      doc.rect(KENAR, y, gen, basH).fill(RENK.baslik);
      hucreler(basliklar, 'kalin', y);
      y += basH;
      cizgi(y, RENK.koyuCizgi, 0.7, KENAR, gen);
    };
    const toplamlar = (t.toplamlar || []).map((s) => s.map((c) => hucreMetni(c, t)));
    // Toplam etiketi yanındaki boş hücrelere taşabilir
    const toplamH = toplamlar.length * 15;
    const hesap = (s) => (Array.isArray(s) ? s.map((c) => hucreMetni(c, t)) : s);
    const boy = (s) => (Array.isArray(s) ? satirYuksekligi(s) : s.grup ? 18 : olc(s.not, gen - 12, 7.2) + 5);
    let sonraki = hesap(t.satirlar[0]);
    let h = boy(sonraki);
    // Kısa tablo sayfaya bölünmez
    if (t.satirlar.length > 1 && t.satirlar.length <= 12) yer(baslikYuksekligi + basH + toplamH + t.satirlar.reduce((a, s) => a + boy(hesap(s)), 0));
    yer(baslikYuksekligi + basH + h + (t.satirlar.length === 1 ? toplamH : 0) + (sonraki.grup ? 16 : 0));
    adYaz();
    baslikYaz();
    let serit = 0;
    for (let i = 0; i < t.satirlar.length; i++) {
      const s = sonraki;
      const sh = h;
      const son = i === t.satirlar.length - 1;
      if (!son) { sonraki = hesap(t.satirlar[i + 1]); h = boy(sonraki); }
      // Grup başlığı ilk satırından, son satır toplamdan ayrılmaz
      if (y + sh + (son ? toplamH : 0) + (s.grup && !son ? h : 0) > alt) {
        yeniSayfa(tabloAdi(t));
        baslikYaz();
        if (grup && !s.grup) grupYaz(grup, true);
      }
      if (s.grup) { grup = s; serit = 0; grupYaz(s, false); continue; }
      if (s.not) {
        yaz(s.not, KENAR + 9, y + 2, { boyut: 7.2, renk: RENK.soluk, width: gen - 12 });
        y += sh;
        continue;
      }
      if (serit++ % 2) doc.rect(KENAR, y, gen, sh).fill(RENK.serit);
      hucreler(s, 'govde', y);
      y += sh;
      cizgi(y, RENK.cizgi, 0.3, KENAR, gen);
    }
    for (const m of toplamlar) {
      cizgi(y, RENK.koyuCizgi, 0.9, KENAR, gen);
      const dolu = m.findIndex((d, i) => i > 0 && d);
      yaz(m[0], x[0] + IC, y + 3, { font: 'kalin', boyut: BOYUT, width: x[dolu] - x[0] - IC, lineBreak: false });
      m.forEach((d, i) => i && d && yaz(d, x[i] - 6, y + 3, { font: 'kalin', boyut: BOYUT, width: g[i] + 6 - IC, align: 'right', lineBreak: false }));
      y += 15;
    }
    y += 12;
  };

  for (const x of b.bolumler) ({ ana, kucuk, not: (n) => not(n.metin), tablo })[x.tip](x);

  // Rapor bilgisi: küçük yazıyla son sayfada
  const kucukYazi = b.bilgi.map((x) => x.replace(/\.$/, '')).join('  ·  ');
  const bh = olc(kucukYazi, tamGenislik, 6.8) + 16;
  yer(bh);
  cizgi(y);
  yaz('Rapor bilgisi', KENAR, y + 4, { font: 'kalin', boyut: 7, renk: RENK.soluk });
  yaz(kucukYazi, KENAR, y + 14, { boyut: 6.8, renk: RENK.soluk, width: tamGenislik });

  const { start, count } = doc.bufferedPageRange();
  for (let i = 0; i < count; i++) {
    doc.switchToPage(start + i);
    doc.page.margins.bottom = 0; // alt bilgi yeni sayfa açmasın
    const fy = doc.page.height - 26;
    cizgi(fy - 4);
    yaz(`Rapor no: ${b.kimlik}`, KENAR, fy, { boyut: 6.8, renk: RENK.soluk, lineBreak: false });
    yaz(`Sayfa ${i + 1} / ${count}`, KENAR + tamGenislik - 120, fy, { boyut: 7.5, width: 120, align: 'right', lineBreak: false });
  }
  return C.pdfBitir(doc);
}

// ---------------------------------------------------------------------------------------------
// Yazdırma görünümü

function htmlUret(b) {
  const k = htmlKacis;
  const tablo = (t) => {
    const bas = `<section><h2>${k(tabloAdi(t))}</h2>${t.aciklama ? `<p class="soluk">${k(t.aciklama)}</p>` : ''}`;
    if (t.bos || !t.satirlar.length) return `${bas}<p>${k(t.bos || 'Bu dönemde kayıt yok.')}</p></section>`;
    const n = t.kolonlar.length;
    const hucre = (c, i) => `<td${t.kolonlar[i][3] ? ' class="sayi"' : ''}>${k(hucreMetni(c, t))}</td>`;
    const satir = (s) => (Array.isArray(s) ? `<tr>${s.map(hucre).join('')}</tr>`
      : s.grup ? `<tr class="grup"><td colspan="${n}">${k(s.grup)}<b>${k(s.sag)}</b></td></tr>` : `<tr><td colspan="${n}" class="soluk">${k(s.not)}</td></tr>`);
    const toplam = (s) => {
      const dolu = s.findIndex((d, i) => i > 0 && d !== '');
      return `<tr class="toplam"><td colspan="${dolu}">${k(s[0])}</td>${s.slice(dolu).map((c, i) => hucre(c, i + dolu)).join('')}</tr>`;
    };
    return `${bas}<table${t.dar ? ' class="dar"' : ''}><thead><tr>${t.kolonlar.map((x) => `<th${x[3] ? ' class="sayi"' : ''}>${k(x[0])}</th>`).join('')}</tr></thead>` +
      `<tbody>${t.satirlar.map(satir).join('')}${(t.toplamlar || []).map(toplam).join('')}</tbody></table></section>`;
  };
  const ogeler = (x, sinif) => `<dl class="${sinif}">${x.ogeler.map(([ad, d]) => `<div><dt>${k(ad)}</dt><dd>${k(d)}</dd></div>`).join('')}</dl>`;
  const bolum = { ana: (x) => (x.ad ? `<h2>${k(x.ad)}</h2>` : '') + ogeler(x, 'ana'), kucuk: (x) => ogeler(x, 'kucuk'), not: (x) => `<p>${k(x.metin)}</p>`, tablo };
  return Buffer.from(`<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${k(`${b.baslik} · ${b.eczane} · ${b.donemKisa}`)}</title><style>
@page{size:A4 landscape;margin:12mm 12mm 14mm;@bottom-right{content:"Sayfa " counter(page) " / " counter(pages);font-size:8pt}}
body{font-family:"DejaVu Sans",Arial,sans-serif;font-size:11px;color:#111;margin:24px}
header{display:flex;justify-content:space-between;gap:24px;border-bottom:2px solid #333;padding-bottom:8px;margin-bottom:12px}
header p{margin:0 0 2px}.sag{text-align:right}h1{font-size:22px;margin:0}h2{font-size:14px;margin:16px 0 5px;break-after:avoid}
.soluk,footer{color:#555}footer{font-size:9px;border-top:1px solid #ccc;margin-top:16px;padding-top:6px}footer p{margin:0 0 2px}
dl{display:grid;grid-template-columns:repeat(5,1fr);gap:8px;margin:0 0 10px}dt{color:#555;font-size:10px}dd{margin:2px 0 0}
.ana div{border:1px solid #8a949c;padding:6px 8px}.ana dd{font-size:17px;font-weight:bold}.kucuk div{padding:0 8px}
table{border-collapse:collapse;width:100%}table.dar{width:62%}thead{display:table-header-group}
th,td{border-bottom:1px solid #ccc;padding:3px 5px;text-align:left;vertical-align:top;overflow-wrap:break-word}th{background:#e4e8eb;border-bottom-color:#333}
.sayi{text-align:right;white-space:nowrap}th.sayi{white-space:normal}.grup td{background:#eef0f2;font-weight:bold}.grup b{float:right}.toplam td{border-top:2px solid #333;font-weight:bold}
@media print{.ekran{display:none}body{margin:0}tr,dl{break-inside:avoid}.grup{break-after:avoid}}@media(max-width:700px){header{display:block}.sag{text-align:left}dl{grid-template-columns:repeat(2,1fr)}section{overflow-x:auto}}
</style></head><body><header><div><p><b>${k(b.eczane)}</b></p><h1>${k(b.baslik)}</h1></div>
<div class="sag"><p><b>${k(b.donem)}</b></p><p>${k(b.turAdi)} · Durum: ${k(b.durum)}</p><p class="soluk">${k(b.durumNotu)}</p></div></header>
<p class="ekran soluk">Yazdırmak için tarayıcının Yazdır komutunu kullanın (Ctrl+P).</p>${b.bolumler.map((x) => bolum[x.tip](x)).join('')}
<footer>${b.bilgi.map((x) => `<p>${k(x)}</p>`).join('')}</footer></body></html>`, 'utf8');
}

// ---------------------------------------------------------------------------------------------
// Excel

const excelHucre = (c) => {
  const h = hucreCoz(c);
  return h.tip === 'para' && h.v !== null && Number.isFinite(Number(h.v)) ? { deger: Number(h.v), para: h.kod } : C.xlsxDegeri(c);
};

// Bütün para birimleri tek sayfadadır ki süzülebilsin; birden çoksa para birimi sütunu eklenir ve toplamlar ayrı ayrı alınır.
// kalemler: [{ kod, hucreler, tutarlar }]; toplam: toplanacak sütunların sırası. Tutarı eksik sütunun toplamı formül değil metindir.
function excelListesi({ ad, kolonlar, kalemler, toplam = [], toplamAdi = () => 'Toplam', bos = 'Bu dönemde kayıt yok.' }) {
  const kodlar = sirala(kalemler.map((x) => x.kod));
  const coklu = kodlar.length > 1;
  const basliklar = [...kolonlar.map((k) => k[0] + (k[4] === 'para' && !coklu && kodlar.length ? ` (${birimAdi(kodlar[0])})` : '')), ...(coklu ? ['Para birimi'] : [])];
  const sayfa = { ad, duzen: true, genislikler: [...kolonlar.map((k) => k[2]), ...(coklu ? [13] : [])], satirlar: [basliklar] };
  if (!kalemler.length) {
    sayfa.genislikler[0] = 90;
    sayfa.satirlar = [[ad], [bos]];
    return sayfa;
  }
  for (const x of kalemler) sayfa.satirlar.push([...x.hucreler.map(excelHucre), ...(coklu ? [birimAdi(x.kod)] : [])]);
  if (!toplam.length) return sayfa;
  const son = kalemler.length + 1;
  const kodSutunu = sutunAdi(kolonlar.length);
  for (const kod of kodlar) {
    const grup = kalemler.filter((x) => x.kod === kod);
    const satir = Array(basliklar.length).fill('');
    satir[0] = toplamAdi(grup.length);
    if (coklu) satir[kolonlar.length] = birimAdi(kod);
    for (const i of toplam) {
      const hucreler = grup.map((x) => hucreCoz(x.hucreler[i]));
      const paraMi = hucreler[0].tip === 'para' || hucreler.some((h) => h.tip === 'para');
      const deger = paraMi ? topla(hucreler, 'v') : hucreler.reduce((t, h) => t + Number(h.v), 0);
      if (deger === null) { satir[i] = EKSIK; continue; }
      const s = sutunAdi(i);
      satir[i] = { deger, ...(paraMi ? { para: kod } : {}),
        formul: coklu ? `SUMIF(${kodSutunu}2:${kodSutunu}${son},"${birimAdi(kod)}",${s}2:${s}${son})` : `SUM(${s}2:${s}${son})` };
    }
    sayfa.satirlar.push(satir);
  }
  sayfa.toplamSatiri = kodlar.length;
  return sayfa;
}

const paraKolonlari = (kolonlar, ...adlar) => kolonlar.map((k) => (adlar.includes(k[0]) ? [k[0], k[1], k[2], true, 'para'] : k));

function excelSade(t) {
  const s = sadeTablo(t, { paraBirimi: true });
  return { ad: s.ad, duzen: true, genislikler: s.kolonlar.map((k) => k[2]), satirlar: [s.kolonlar.map((k) => k[0]), ...s.satirlar.map((x) => x.map(excelHucre))] };
}

function excelUret(b) {
  const { rapor: r, T, genel } = b;
  const bilgi = excelSade(T.bilgi);
  bilgi.satirlar = bilgi.satirlar.map((s) => (s[0] === 'Dönem' ? ['Dönem', b.donem] : s));
  for (const x of b.bilgi.slice(3)) bilgi.satirlar.push(['Not', x]);
  const tablolar = C.TURLER[b.tur].tablolar;
  if (b.tur !== 'yonetici' && b.tur !== 'ayrintili') return xlsxYaz([...tablolar.map((k) => excelSade(T[k])), bilgi]);

  // Özet: her para birimi kendi sütununda
  const satirlar = [['Kalem', ...genel.map((g) => `Tutar (${birimAdi(g.para_birimi)})`)],
    ...[...ANA, ...DIGER].map(([ad, alan]) => [ad, ...genel.map((g) => (alan === 'genel_gider' && g.para_birimi !== 'TRY' ? '' : excelHucre(P(g[alan], g.para_birimi))))]),
    ['Belge sayısı', ...genel.map((g) => g.belge_adedi)], ['Alış faturası sayısı', ...genel.map((g) => g.fatura_adedi)],
    ...T.genel_ozet.satirlar.filter((s) => s[1] === '' && hucreCoz(s[2]).tip === 'sayi').map((s) => [s[0], excelHucre(s[2])])];
  const ozet = { ad: 'Özet', duzen: true, genislikler: [44, ...genel.map(() => 24)], satirlar,
    ustSatirlar: [[b.eczane || 'Eczane'], [`${b.baslik} · ${b.turAdi}`], [`Dönem: ${b.donem}`], [`Durum: ${b.durum}${b.durumNotu ? ` – ${b.durumNotu}` : ''}`]] };

  const liste = r.fatura_listesi || [];
  const faturalar = excelListesi({ ad: 'Faturalar', kolonlar: paraKolonlari(FATURA_KOLON, 'KDV hariç', 'KDV', 'Toplam'), toplam: [6, 7, 8],
    toplamAdi: (n) => `${n} belge`, kalemler: liste.map((f) => ({ kod: f.para_birimi, hucreler: faturaHucreleri(f) })),
    bos: r.fatura_listesi ? bosListeNotu(r) : ARSIVDE_YOK('fatura listesi') });

  const grup = Map.groupBy(b.satirlar || [], (s) => `${s.kaynak}:${s.id}`);
  const urunSatirlari = excelListesi({ ad: 'Ürün satırları', kolonlar: [...FATURA_KOLON.slice(0, 4), ...paraKolonlari(SATIR_KOLON, 'Birim fiyat', 'KDV hariç tutar', 'KDV')],
    kalemler: !b.satirlar ? [] : liste.flatMap((f) => (grup.get(`${f.kaynak}:${f.id}`) || [{ urun: 'Bu belgede ürün satırı kayıtlı değil' }])
      .map((s) => ({ kod: f.para_birimi, hucreler: [...faturaHucreleri(f).slice(0, 4), ...satirHucreleri(s, f.para_birimi)] }))),
    bos: b.satirlar ? bosListeNotu(r) : ARSIVDE_YOK('ürün satırları') });

  const tedarikciler = excelListesi({ ad: 'Tedarikçiler', toplam: [1, 2, 3, 4, 5, 6, 7],
    kolonlar: paraKolonlari(TEDARIKCI_KOLON, ...TEDARIKCI_KOLON.slice(2).map((k) => k[0])),
    kalemler: (r.c_tedarikci || []).map((t) => ({ kod: t.para_birimi, hucreler: tedarikciHucreleri(t) })) });
  const kdv = excelListesi({ ad: 'KDV', toplam: [1, 2, 3], kolonlar: paraKolonlari(KDV_KOLON, ...KDV_KOLON.slice(1).map((k) => k[0])),
    kalemler: (r.d_kdv || []).flatMap((d) => (d.gruplar || []).map((o) => ({ kod: d.para_birimi, hucreler: kdvHucreleri(o, d.para_birimi) }))) });
  const haricSatirlar = haricHucreleri(r);
  const haric = haricSatirlar.length
    ? { ad: 'Toplama girmeyenler', duzen: true, genislikler: HARIC_KOLON.map((k) => k[2]), satirlar: [HARIC_KOLON.map((k) => k[0]), ...haricSatirlar.map((s) => s.map(excelHucre))] }
    : excelListesi({ ad: 'Toplama girmeyenler', kolonlar: HARIC_KOLON, kalemler: [], bos: 'Toplama girmeyen kayıt yok.' });

  const sayfalar = [ozet, faturalar, urunSatirlari, tedarikciler, kdv, haric];
  const bosTablolar = [];
  if (b.tur === 'ayrintili') {
    for (const k of tablolar.filter((x) => !['genel_ozet', 'yonetici', 'faturalar', 'tedarikciler', 'kdv'].includes(x))) {
      if (T[k].satirlar.length) sayfalar.push(excelSade(T[k]));
      else bosTablolar.push(T[k].ad);
    }
  }
  if (bosTablolar.length) bilgi.satirlar.push(['Bu dönemde kaydı olmayan tablolar', bosTablolar.join(', ')]);
  sayfalar.push(bilgi);
  return xlsxYaz(sayfalar);
}

module.exports = { belgeKur, pdfUret, htmlUret, excelUret, PDF_SATIR_SINIRI };
