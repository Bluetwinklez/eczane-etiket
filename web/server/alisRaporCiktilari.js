'use strict';

// Fatura paketi 15 (şartname 22, 30, 36 TEST 9-10, 40): Ay Sonu Alış Özeti'nin dışa aktarımları.
// Bütün çıktılar (JSON, PDF, XLSX, CSV, yazdırma görünümü ve muhasebe ZIP'i) tek bir rapor nesnesinden
// (alisRaporu.js sözleşmesi ya da onun arşivlenmiş sürümü) kurulan aynı tablolardan üretilir.
// Burada tutar hesaplanmaz; rakamlar rapor nesnesinden olduğu gibi alınır, eksik tutar "Hesaplanamadı" yazılır.
// Çıktılara vergi/kimlik numarası, hasta ya da kullanıcı bilgisi yazılmaz.
const path = require('node:path');
const { createHash } = require('node:crypto');
const { db } = require('./db');
const AR = require('./alisRaporu');
const { csvTamponu } = require('./export');
const { xlsxYaz } = require('./xlsxYaz');
const { yerelGun } = require('./zaman');

const FONT_NORMAL = path.join(__dirname, 'fonts', 'DejaVuSans.ttf');
const FONT_KALIN = path.join(__dirname, 'fonts', 'DejaVuSans-Bold.ttf');
const PARCA = 400;
const AY_DESENI = /^\d{4}-(0[1-9]|1[0-2])$/;

const BICIMLER = ['json', 'pdf', 'xlsx', 'csv', 'yazdir'];

// Hücre türleri: düz değer metin ya da sayıdır; tutar, adet ve yüzde açıkça işaretlenir.
const P = (v, kod = 'TRY') => ({ v: v ?? null, tip: 'para', kod: kod || 'TRY' });
const S = (v) => ({ v: v ?? null, tip: 'sayi' });
const Y = (v) => ({ v: v ?? null, tip: 'yuzde' });
const EKSIK = 'Hesaplanamadı';

function hucreCoz(c) {
  if (c && typeof c === 'object') return c;
  if (typeof c === 'number') return { v: c, tip: 'sayi' };
  return { v: c ?? '', tip: 'metin' };
}

const tlMetni = (n, kod) => `${Number(n).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${kod === 'TRY' ? 'TL' : kod}`;

// Ekranda, PDF'te ve yazdırma görünümünde gösterilen metin.
function gorunen(c) {
  const h = hucreCoz(c);
  if (h.tip === 'metin') return String(h.v ?? '');
  if (h.v === null || !Number.isFinite(Number(h.v))) return EKSIK;
  if (h.tip === 'para') return tlMetni(h.v, h.kod);
  if (h.tip === 'yuzde') return '%' + Number(h.v).toLocaleString('tr-TR', { maximumFractionDigits: 2 });
  return Number(h.v).toLocaleString('tr-TR', { maximumFractionDigits: 4 });
}

// CSV: noktalı virgül ayırıcı, ondalık virgül, binlik ayırıcı yok. Metin formül kaçışı export.js'te yapılır.
function csvDegeri(c) {
  const h = hucreCoz(c);
  if (h.tip === 'metin') return h.v === null ? '' : String(h.v);
  if (h.v === null || !Number.isFinite(Number(h.v))) return EKSIK;
  if (h.tip === 'para') return Number(h.v).toFixed(2).replace('.', ',');
  return String(Number(h.v)).replace('.', ',');
}

function xlsxDegeri(c) {
  const h = hucreCoz(c);
  if (h.tip === 'metin') return h.v === null ? '' : String(h.v);
  if (h.v === null || !Number.isFinite(Number(h.v))) return EKSIK;
  if (h.tip === 'para') return { deger: Number(h.v), para: true };
  return Number(h.v);
}

// ---------------------------------------------------------------------------------------------
// Rapor kaynağı ve kimliği

const ozetle = (metin) => createHash('sha256').update(metin).digest('hex');

// Ekran (GET /api/aylik-rapor/alis) ve bütün çıktılar aynı kimliği taşır. Arşivde kayıtlı özet,
// rapor JSON'unun SHA-256'sıdır; canlı hesapta da aynı yöntemle bulunur.
function raporKimligi(subeId, donem, kaynak, meta, rapor) {
  const ozet = meta?.ozet ?? ozetle(JSON.stringify(rapor));
  const no = kaynak === 'arsiv'
    ? `AAR-${subeId}-${meta.ay}-S${meta.surum}-${ozet.slice(0, 12)}`
    : `AAR-${subeId}-${donem.bas}_${donem.bit}-C-${ozet.slice(0, 12)}`;
  return { no, kaynak, sube_id: subeId, bas: donem.bas, bit: donem.bit, ay: donem.ay ?? null, surum: meta?.surum ?? null, ozet };
}

// GET /alis ile aynı seçim: kapanmış ayda son arşiv sürümü (ya da istenen sürüm), aksi halde canlı hesap.
function raporKaynagi(subeId, { donem, surum = null, canli = false, bugun = yerelGun() }) {
  const kapali = Boolean(donem.ay) && donem.ay < AR.oAy();
  if (surum !== null) {
    if (!kapali) return { hata: 'Sürüm yalnız tamamlanmış ay için seçilebilir.', status: 400 };
    const s = AR.surumGetir(subeId, donem.ay, surum);
    if (!s) return { hata: 'Rapor sürümü bulunamadı.', status: 404 };
    return { kaynak: 'arsiv', meta: s.meta, rapor: s.veri };
  }
  const arsiv = kapali && !canli ? AR.sonSurum(subeId, donem.ay) : null;
  if (arsiv) return { kaynak: 'arsiv', meta: arsiv.meta, rapor: arsiv.veri };
  const rapor = AR.alisRaporu(subeId, { ...donem, bugun: kapali ? donem.bit : bugun });
  return { kaynak: 'canli', meta: null, rapor };
}

// Sorgu (ya da gövde) denetimi. Dönem alisRaporu.donemCoz ile çözülür.
function istekCoz(sorgu = {}, bugun = yerelGun()) {
  const ham = sorgu;
  sorgu = {};
  for (const alan of ['ay', 'suzgec', 'bas', 'bit', 'surum', 'canli', 'bicim', 'tur', 'tablo']) {
    const v = ham[alan];
    if (v === undefined || v === null) continue;
    // JSON gövdesinde sürüm sayı olarak da gelebilir; dizi ya da nesne kabul edilmez.
    if (typeof v === 'string' || (typeof v === 'number' && Number.isInteger(v))) sorgu[alan] = String(v);
    else return { hata: `${alan} tek bir metin değeri olmalı.` };
  }
  const donem = AR.donemCoz(sorgu, bugun);
  if (donem.hata) return { hata: donem.hata };
  let surum = null;
  if (sorgu.surum !== undefined && sorgu.surum !== '') {
    if (!/^[1-9]\d{0,5}$/.test(sorgu.surum)) return { hata: 'Sürüm geçersiz.' };
    if (!donem.ay || !AY_DESENI.test(donem.ay)) return { hata: 'Sürüm yalnız ay seçiliyken kullanılabilir.' };
    surum = Number(sorgu.surum);
  }
  if (sorgu.canli !== undefined && !['', '0', '1'].includes(sorgu.canli)) return { hata: 'canli 0 ya da 1 olmalı.' };
  const canli = sorgu.canli === '1';
  if (canli && surum !== null) return { hata: 'Canlı hesap ve sürüm birlikte seçilemez.' };
  const tur = sorgu.tur || 'ayrintili';
  if (!Object.hasOwn(TURLER, tur)) return { hata: 'Bilinmeyen rapor türü.' };
  const bicim = sorgu.bicim || 'json';
  if (!BICIMLER.includes(bicim)) return { hata: 'Bilinmeyen çıktı biçimi.' };
  const tablo = sorgu.tablo || null;
  if (tablo !== null && (bicim !== 'csv' || !TURLER[tur].tablolar.includes(tablo))) {
    return { hata: 'Tablo yalnız CSV için ve seçilen rapor türündeki tablolardan biri olabilir.' };
  }
  return { donem, surum, canli, tur, bicim, tablo, bugun };
}

// ---------------------------------------------------------------------------------------------
// Tanımlayıcı bilgiler (yalnız oturumdaki şube). Tutar okunmaz; tutarlar rapor nesnesindedir.

function belgeEkleri(subeId, rapor) {
  const ek = new Map();
  const oku = (kaynak, sql, idler) => {
    for (let i = 0; i < idler.length; i += PARCA) {
      const p = idler.slice(i, i + PARCA);
      for (const s of db.prepare(sql.replace('(?)', `(${p.map(() => '?').join(',')})`)).all(subeId, ...p)) ek.set(`${kaynak}:${s.id}`, s);
    }
  };
  const idler = (kaynak) => [...new Set((rapor.belge_kimlikleri || []).filter((b) => b.kaynak === kaynak).map((b) => b.id))];
  oku('fatura', 'SELECT id, tarih, tedarikci_ad FROM faturalar WHERE sube_id = ? AND id IN (?)', idler('fatura'));
  oku('mal_kabul', `SELECT m.id, m.fatura_tarihi AS tarih, t.firma_adi AS tedarikci_ad FROM mal_kabulleri m
    LEFT JOIN tedarikciler t ON t.id = m.tedarikci_id WHERE m.sube_id = ? AND m.id IN (?)`, idler('mal_kabul'));
  const sube = db.prepare('SELECT ad FROM subeler WHERE id = ?').get(subeId);
  return { belge: (b) => ek.get(`${b.kaynak}:${b.id}`) || {}, subeAdi: sube?.ad ?? '' };
}

// ---------------------------------------------------------------------------------------------
// Tablolar: her çıktı biçimi bunlardan üretilir.

const BELGE_TURU = { alis: 'Alış faturası', iade: 'İade faturası', fiyat_farki: 'Fiyat farkı faturası' };
const belgeTuru = (b) => (b.kaynak === 'mal_kabul' ? 'Mal kabul (faturasız)' : BELGE_TURU[b.belge_tipi] || b.belge_tipi || '');
const durumMetni = (d) => (d === 'kesin' ? 'Kesin' : 'Kontrol bekliyor');
const ONEM = { yuksek: 'Yüksek', orta: 'Orta', dusuk: 'Düşük' };

function kontrolAyrintisi(kod, x) {
  switch (kod) {
    case 'eksik_teslimat': return `${x.urun_adi ?? ''}: beklenen ${gorunen(S(x.beklenen_adet))}, gelen ${gorunen(S(x.gelen_adet))}, eksik ${gorunen(S(x.eksik_adet))}`;
    case 'odenmemis':
    case 'yaklasan_vade': return `Vade ${x.vade ?? ''}, kalan ${gorunen(P(x.kalan, x.para_birimi))}`;
    case 'eksik_kampanya': return `Kesin kampanya kaybı ${gorunen(P(x.kesin_kayip))}`;
    case 'olagan_disi_maliyet': return `${x.ad ?? ''}: ${gorunen(P(x.onceki_maliyet, x.para_birimi))} → ${gorunen(P(x.son_maliyet, x.para_birimi))}`;
    case 'eslesmeyen_urun': return x.urun_adi ?? '';
    case 'ekstre_farki': return [x.kategori, x.durum].filter(Boolean).join(' · ');
    case 'eksik_tutar': return x.not ?? '';
    case 'haric_belge': return `Neden: ${x.neden ?? ''}`;
    default: return x.neden ? `Neden: ${x.neden}` : '';
  }
}

function tablolariKur(rapor, { kimlik, ek, meta }) {
  const r = rapor;
  const g = r.a_genel || [];
  const b = r.b_urun || {};
  const e = r.e_islemler || {};
  const belgeler = r.belge_kimlikleri || [];
  const kontrol = (kod) => (r.f_kontrol || []).find((x) => x.kod === kod)?.kayitlar || [];
  const T = {};

  T.bilgi = { ad: 'Rapor Bilgisi', kolonlar: ['Bilgi', 'Değer'], genislik: [1, 3], satirlar: [
    ['Rapor', 'Ay Sonu Alış Özeti'],
    ['Rapor kimliği', kimlik.no],
    ['Şube', ek.subeAdi],
    ['Dönem', `${r.donem.bas} – ${r.donem.bit}`],
    ['Kaynak', kimlik.kaynak === 'arsiv' ? `Arşiv sürümü ${kimlik.surum} (${meta?.olusturma ?? ''} UTC)` : 'Canlı hesap (arşivlenmemiş önizleme)'],
    ['Durum', durumMetni(r.durum)],
    ['Alış dönemi', 'Belge tarihi; işlemler Türkiye saatine göre kayıt günü'],
    ['Toplama girmeyen belge', S((r.haric_belgeler || []).length)]
  ] };

  const genel = [];
  if (!g.length) genel.push(['Kesinleşmiş alış', '', 'Bu dönemde kesinleşmiş alış belgesi yok']);
  for (const x of g) {
    const k = x.para_birimi;
    genel.push(
      ['Alış faturası sayısı', k, S(x.fatura_adedi)], ['Belge sayısı', k, S(x.belge_adedi)],
      ['Toplam brüt alış', k, P(x.brut_alis, k)], ['Toplam iskonto', k, P(x.iskonto, k)],
      ['KDV hariç net alış', k, P(x.kdv_haric, k)], ['Toplam KDV', k, P(x.kdv, k)], ['KDV dahil net alış', k, P(x.toplam, k)],
      ['Toplam iade', k, P(x.iade, k)], ['Toplam fiyat farkı', k, P(x.fiyat_farki, k)],
      ['Toplam ek masraf', k, x.ek_masraf === null ? 'Desteklenmiyor (belgelerde ayrı alan yok)' : P(x.ek_masraf, k)],
      ['Toplam genel gider', k, P(x.genel_gider, k)], ['Toplam ödeme', k, P(x.odeme, k)],
      ['Cari iade (ödeme sayılmaz)', k, P(x.cari_iade, k)], ['Dönem başı borcu', k, P(x.donem_basi_borc, k)],
      ['Dönem sonu borcu', k, P(x.donem_sonu_borc, k)], ['Vadesi geçmiş borç', k, P(x.vadesi_gecmis_borc, k)],
      ['Yaklaşan ödemeler (7 gün)', k, P(x.yaklasan_odeme, k)]
    );
  }
  genel.push(
    ['Toplam ücretli ürün adedi', '', S(b.toplam_ucretli_adet)], ['Toplam bedelsiz ürün adedi', '', S(b.toplam_bedelsiz_adet)],
    ['Toplam iade edilen ürün', '', S(b.toplam_iade_adet)], ['Net ürün miktarı', '', S(b.net_miktar)],
    ['Farklı ürün sayısı', '', S(b.farkli_urun)], ['İlk kez alınan ürün', '', S(b.ilk_kez_alinan)], ['Tekrar alınan ürün', '', S(b.tekrar_alinan)],
    ['Yüklenen belge', '', S(e.yuklenen_belge)], ['Okunan belge', '', S(e.okunan_belge)], ['Okunamayan belge', '', S(e.okunamayan_belge)],
    ['Onaylanan fatura', '', S(e.onaylanan_fatura)], ['Elle düzeltilen fatura', '', S(e.manuel_duzeltilen_fatura)],
    ['Stoğa işlenen ürün', '', S(e.stoga_islenen_urun)], ['Teslimat', '', S(e.teslimat)], ['İade belgesi', '', S(e.iade_belgesi)],
    ['Ödeme kaydı', '', S(e.odeme)], ['Çözülen uyuşmazlık', '', S(e.cozulen_uyusmazlik)], ['Açık kalan işlem', '', S(e.acik_kalan_islem)]
  );
  T.genel_ozet = { ad: 'Genel Özet', kolonlar: ['Kalem', 'Para birimi', 'Değer'], genislik: [3, 1, 2], satirlar: genel };

  const yo = r.yonetici_ozeti || { maddeler: [], oncelikler: [] };
  T.yonetici = { ad: 'Yönetici Özeti', kolonlar: ['Sıra', 'Madde'], genislik: [1, 12],
    satirlar: [['', `Durum: ${yo.durum_metni ?? durumMetni(r.durum)}`], ...yo.maddeler.map((m, i) => [S(i + 1), m])] };
  T.oncelikler = { ad: 'Öncelikler', kolonlar: ['Önem', 'Kontrol', 'Adet'], genislik: [1, 4, 1],
    satirlar: (yo.oncelikler || []).map((o) => [ONEM[o.onem] || o.onem, o.baslik, S(o.adet)]) };

  const belgeSatiri = (x) => {
    const i = ek.belge(x);
    return [x.kaynak === 'fatura' ? 'Fatura' : 'Mal kabul', x.fatura_no ?? '', belgeTuru(x), i.tarih ?? '', i.tedarikci_ad ?? '',
      x.yukleme_gunu ?? '', x.para_birimi, P(x.toplam, x.para_birimi)];
  };
  const BELGE_KOLON = ['Kaynak', 'Belge no', 'Belge türü', 'Belge tarihi', 'Tedarikçi', 'Yükleme günü', 'Para birimi', 'KDV dahil tutar'];
  const BELGE_GEN = [1, 1.6, 1.5, 1.1, 2.2, 1.1, 0.8, 1.4];
  T.faturalar = { ad: 'Faturalar', kolonlar: BELGE_KOLON, genislik: BELGE_GEN, satirlar: belgeler.map(belgeSatiri) };

  const urunSatiri = (liste) => (u) => [liste, u.ad ?? '', u.para_birimi, S(u.ucretli_adet), S(u.bedelsiz_adet), S(u.toplam_adet),
    P(u.tutar_kdv_haric, u.para_birimi), P(u.birim_maliyet_kdv_haric, u.para_birimi)];
  T.urunler = { ad: 'Ürünler', kolonlar: ['Liste', 'Ürün', 'Para birimi', 'Ücretli adet', 'Bedelsiz adet', 'Toplam adet', 'KDV hariç tutar', 'Birim maliyet (KDV hariç)'],
    genislik: [1.4, 3, 0.8, 1, 1, 1, 1.4, 1.4], satirlar: [
      ...(b.en_cok_alinan || []).map(urunSatiri('En çok alınan')),
      ...(b.en_yuksek_tutarli || []).map(urunSatiri('En yüksek tutarlı')),
      ...(b.en_pahali || []).map(urunSatiri('En pahalı'))
    ] };

  T.tedarikciler = { ad: 'Tedarikçiler', kolonlar: ['Tedarikçi', 'Para birimi', 'Belge sayısı', 'KDV hariç', 'KDV dahil', 'İade', 'Fiyat farkı', 'Ödeme', 'Kalan borç', 'Eksik teslimat'],
    genislik: [2.6, 0.8, 0.8, 1.2, 1.2, 1.1, 1.1, 1.2, 1.2, 0.8],
    satirlar: (r.c_tedarikci || []).map((t) => [t.tedarikci, t.para_birimi, S(t.belge_adedi), P(t.kdv_haric, t.para_birimi), P(t.toplam, t.para_birimi),
      P(t.iade, t.para_birimi), P(t.fiyat_farki, t.para_birimi), P(t.odeme, t.para_birimi), P(t.kalan_borc, t.para_birimi), S(t.eksik_teslimat)]) };

  const kdv = [];
  for (const d of r.d_kdv || []) {
    const k = d.para_birimi;
    for (const o of d.gruplar || []) kdv.push([k, 'Oran grubu', Y(o.oran), P(o.matrah, k), P(o.kdv, k)]);
    kdv.push([k, 'İade KDV etkisi', '', '', P(d.iade_kdv_etkisi, k)], [k, 'Fiyat farkı KDV etkisi', '', '', P(d.fiyat_farki_kdv_etkisi, k)],
      [k, 'Toplam', '', P(d.kdv_haric, k), P(d.kdv, k)]);
  }
  T.kdv = { ad: 'KDV', kolonlar: ['Para birimi', 'Kalem', 'KDV oranı', 'Matrah', 'KDV'], genislik: [1, 2, 1, 1.5, 1.5], satirlar: kdv };

  T.iskontolar = { ad: 'İskontolar', kolonlar: ['Para birimi', 'Brüt alış', 'İskonto', 'KDV hariç net alış', 'Not'], genislik: [1, 1.5, 1.5, 1.5, 4],
    satirlar: g.map((x) => [x.para_birimi, P(x.brut_alis, x.para_birimi), P(x.iskonto, x.para_birimi), P(x.kdv_haric, x.para_birimi),
      x.brut_alis === null ? 'Satır liste fiyatı olmayan belge var; brüt ve iskonto bilinmiyor.' : '']) };

  const mf = [['Toplam bedelsiz ürün adedi', '', S(b.toplam_bedelsiz_adet), '']];
  const gorulen = new Set();
  for (const u of [...(b.en_cok_alinan || []), ...(b.en_yuksek_tutarli || []), ...(b.en_pahali || [])]) {
    const anahtar = `${u.ilac_id ?? u.ad}:${u.para_birimi}`;
    if (gorulen.has(anahtar) || !(u.bedelsiz_adet > 0)) continue;
    gorulen.add(anahtar);
    mf.push(['Listelenen ürünün bedelsiz adedi', u.ad ?? '', S(u.bedelsiz_adet), '']);
  }
  for (const x of kontrol('eksik_kampanya')) mf.push(['Eksik kampanya ve mal fazlası', x.fatura_no ?? '', '', P(x.kesin_kayip)]);
  T.mal_fazlasi = { ad: 'Mal Fazlası', kolonlar: ['Kalem', 'Ürün / belge', 'Adet', 'Tutar'], genislik: [3, 3, 1, 1.5], satirlar: mf };

  const odeme = [];
  for (const x of g) {
    odeme.push(['Toplam ödeme', '', x.para_birimi, P(x.odeme, x.para_birimi)], ['Cari iade (ödeme sayılmaz)', '', x.para_birimi, P(x.cari_iade, x.para_birimi)]);
  }
  for (const t of r.c_tedarikci || []) if (t.odeme) odeme.push(['Tedarikçiye ödeme', t.tedarikci, t.para_birimi, P(t.odeme, t.para_birimi)]);
  T.odemeler = { ad: 'Ödemeler', kolonlar: ['Kalem', 'Tedarikçi', 'Para birimi', 'Tutar'], genislik: [2.5, 3, 1, 1.5], satirlar: odeme };

  const borc = [];
  for (const x of g) {
    const k = x.para_birimi;
    borc.push(['Dönem başı borcu', '', '', '', k, P(x.donem_basi_borc, k)], ['Dönem sonu borcu', '', '', '', k, P(x.donem_sonu_borc, k)],
      ['Vadesi geçmiş borç', '', '', '', k, P(x.vadesi_gecmis_borc, k)], ['Yaklaşan ödemeler (7 gün)', '', '', '', k, P(x.yaklasan_odeme, k)]);
  }
  for (const t of r.c_tedarikci || []) if (t.kalan_borc) borc.push(['Tedarikçi kalan borcu', t.tedarikci, '', '', t.para_birimi, P(t.kalan_borc, t.para_birimi)]);
  for (const x of kontrol('odenmemis')) borc.push(['Ödenmemiş belge', x.firma_adi ?? '', x.belge_no ?? '', x.vade ?? '', x.para_birimi, P(x.kalan, x.para_birimi)]);
  T.borclar = { ad: 'Borçlar', kolonlar: ['Kalem', 'Tedarikçi', 'Belge no', 'Vade', 'Para birimi', 'Tutar'], genislik: [2.2, 2.6, 1.4, 1, 0.8, 1.4], satirlar: borc };

  const tipliBelgeler = (tip, baslik, alan) => {
    const satirlar = g.map((x) => [baslik, '', '', x.para_birimi, P(x[alan], x.para_birimi)]);
    for (const x of belgeler.filter((y) => y.belge_tipi === tip)) {
      satirlar.push([BELGE_TURU[tip], x.fatura_no ?? '', ek.belge(x).tedarikci_ad ?? '', x.para_birimi, P(x.toplam, x.para_birimi)]);
    }
    for (const t of r.c_tedarikci || []) if (t[alan]) satirlar.push(['Tedarikçi toplamı', '', t.tedarikci, t.para_birimi, P(t[alan], t.para_birimi)]);
    return satirlar;
  };
  const KOLON_TIPLI = ['Kalem', 'Belge no', 'Tedarikçi', 'Para birimi', 'Tutar'];
  T.iadeler = { ad: 'İadeler', kolonlar: KOLON_TIPLI, genislik: [2, 1.6, 3, 1, 1.5], satirlar: [
    ...tipliBelgeler('iade', 'Toplam iade', 'iade'), ['Toplam iade edilen ürün adedi', '', '', '', S(b.toplam_iade_adet)]] };
  T.fiyat_farklari = { ad: 'Fiyat Farkları', kolonlar: KOLON_TIPLI, genislik: [2, 1.6, 3, 1, 1.5], satirlar: tipliBelgeler('fiyat_farki', 'Toplam fiyat farkı', 'fiyat_farki') };

  T.giderler = { ad: 'Giderler', kolonlar: ['Kalem', 'Para birimi', 'Tutar'], genislik: [4, 1, 1.5],
    satirlar: g.filter((x) => x.para_birimi === 'TRY').map((x) => ['Toplam genel gider (alışa bağlanmamış)', 'TRY', P(x.genel_gider, 'TRY')]) };

  const kontrolSatirlari = [];
  for (const k of r.f_kontrol || []) {
    if (!k.adet) continue;
    for (const x of k.kayitlar) {
      kontrolSatirlari.push([k.baslik, ONEM[k.onem] || k.onem, x.fatura_no ?? x.belge_no ?? '', x.tedarikci_ad ?? x.firma_adi ?? (typeof x.tedarikci === 'string' && !/^(vkn|ad):/.test(x.tedarikci) ? x.tedarikci : ''),
        kontrolAyrintisi(k.kod, x)]);
    }
  }
  for (const h of (r.haric_belgeler || []).filter((x) => x.neden === 'iptal')) {
    kontrolSatirlari.push(['Toplama girmeyen iptal belge', ONEM.dusuk, h.fatura_no ?? '', h.tedarikci_ad ?? '', 'Neden: iptal']);
  }
  for (const d of r.desteklenmeyen || []) kontrolSatirlari.push([d.baslik, 'Bilgi', '', '', `Desteklenmiyor: ${d.neden}`]);
  T.kontrol = { ad: 'Kontrol Bekleyenler', kolonlar: ['Kontrol', 'Önem', 'Belge no', 'Tedarikçi', 'Ayrıntı'], genislik: [2.4, 0.8, 1.4, 2.2, 4], satirlar: kontrolSatirlari };

  const degisimSatiri = (liste) => (u) => [liste, u.ad ?? '', u.para_birimi, P(u.onceki_maliyet, u.para_birimi), P(u.son_maliyet, u.para_birimi),
    u.degisim_yuzde === null || u.degisim_yuzde === undefined ? '' : Y(u.degisim_yuzde), u.son_tarih ?? ''];
  T.fiyat_degisimleri = { ad: 'Fiyat Değişimleri', kolonlar: ['Liste', 'Ürün', 'Para birimi', 'Önceki maliyet', 'Son maliyet', 'Değişim', 'Son alış'],
    genislik: [1.6, 3, 0.8, 1.3, 1.3, 1, 1.1], satirlar: [
      ...(b.en_cok_zamlanan || []).map(degisimSatiri('En çok zamlanan')),
      ...(b.en_cok_dusen || []).map(degisimSatiri('En çok düşen')),
      ...(b.ilk_kez_alinanlar || []).map(degisimSatiri('İlk kez alınan')),
      ...kontrol('olagan_disi_maliyet').map(degisimSatiri('Olağan dışı değişim'))
    ] };

  T.eksik_teslimatlar = { ad: 'Eksik Teslimatlar', kolonlar: ['Belge no', 'Tedarikçi', 'Ürün', 'Beklenen', 'Gelen', 'Eksik'], genislik: [1.4, 2.4, 3, 1, 1, 1],
    satirlar: kontrol('eksik_teslimat').map((x) => [x.fatura_no ?? '', x.tedarikci_ad ?? '', x.urun_adi ?? '', S(x.beklenen_adet), S(x.gelen_adet), S(x.eksik_adet)]) };
  return T;
}

// Şartname 30'daki rapor seçenekleri. Muhasebe paketi ayrı uçtan (ZIP) üretilir.
const TURLER = {
  yonetici: { ad: 'Yönetici özeti', tablolar: ['yonetici', 'genel_ozet', 'oncelikler'] },
  ayrintili: { ad: 'Ayrıntılı aylık rapor', tablolar: ['genel_ozet', 'yonetici', 'faturalar', 'urunler', 'tedarikciler', 'kdv', 'iskontolar', 'mal_fazlasi',
    'odemeler', 'borclar', 'iadeler', 'fiyat_farklari', 'giderler', 'kontrol', 'fiyat_degisimleri', 'eksik_teslimatlar'] },
  tedarikci: { ad: 'Tedarikçi raporu', tablolar: ['tedarikciler', 'eksik_teslimatlar'] },
  urun: { ad: 'Ürün alış raporu', tablolar: ['urunler', 'mal_fazlasi'] },
  kdv: { ad: 'KDV raporu', tablolar: ['kdv'] },
  odeme: { ad: 'Ödeme ve borç raporu', tablolar: ['odemeler', 'borclar'] },
  iade: { ad: 'İade raporu', tablolar: ['iadeler'] },
  fiyat_degisim: { ad: 'Fiyat değişim raporu', tablolar: ['fiyat_degisimleri', 'fiyat_farklari'] },
  eksik_teslimat: { ad: 'Eksik teslimat raporu', tablolar: ['eksik_teslimatlar'] }
};

// ---------------------------------------------------------------------------------------------
// Biçimler

function csvUret(tablo) {
  const kolonlar = tablo.kolonlar.map((baslik, i) => ({ alan: 'k' + i, baslik }));
  const satirlar = tablo.satirlar.map((s) => Object.fromEntries(s.map((c, i) => ['k' + i, csvDegeri(c)])));
  return csvTamponu(satirlar, kolonlar);
}

function xlsxUret(tablolar) {
  const adlar = new Set();
  return xlsxYaz(tablolar.map((t) => {
    let ad = t.ad.slice(0, 31);
    for (let i = 2; adlar.has(ad); i++) ad = `${t.ad.slice(0, 28)} ${i}`;
    adlar.add(ad);
    return { ad, genislikler: t.genislik.map((x) => Math.round(x * 12)), satirlar: [t.kolonlar, ...t.satirlar.map((s) => s.map(xlsxDegeri))] };
  }));
}

const htmlKacis = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function yazdirmaUret(baslik, bilgi, tablolar) {
  const tablo = (t) => `<section><h2>${htmlKacis(t.ad)}</h2>${t.satirlar.length ? `<table><thead><tr>${t.kolonlar.map((k) => `<th>${htmlKacis(k)}</th>`).join('')}</tr></thead><tbody>${
    t.satirlar.map((s) => `<tr>${s.map((c) => `<td${hucreCoz(c).tip === 'metin' ? '' : ' class="sayi"'}>${htmlKacis(gorunen(c))}</td>`).join('')}</tr>`).join('')
  }</tbody></table>` : '<p class="bos">Kayıt yok.</p>'}</section>`;
  return Buffer.from(`<!doctype html><html lang="tr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${htmlKacis(baslik)}</title><style>
body{font-family:"DejaVu Sans",Arial,sans-serif;font-size:12px;color:#111;margin:24px}
h1{font-size:18px;margin:0 0 8px}h2{font-size:14px;margin:18px 0 6px;break-after:avoid}
table{border-collapse:collapse;width:100%;margin-bottom:8px}th,td{border:1px solid #bbb;padding:3px 5px;text-align:left;vertical-align:top}
th{background:#eef0e6}td.sayi{text-align:right;white-space:nowrap}dl{display:grid;grid-template-columns:max-content 1fr;gap:2px 12px;margin:0 0 12px}
dt{font-weight:bold}.not{color:#555}.bos{color:#555}@media print{.not{display:none}body{margin:0}tr{break-inside:avoid}}
</style></head><body><h1>${htmlKacis(baslik)}</h1><dl>${bilgi.satirlar.map(([a, d]) => `<dt>${htmlKacis(a)}</dt><dd>${htmlKacis(gorunen(d))}</dd>`).join('')}</dl>
<p class="not">Yazdırmak için tarayıcının Yazdır komutunu kullanın (Ctrl+P).</p>${tablolar.map(tablo).join('')}</body></html>`, 'utf8');
}

function pdfBelgesi(yatay, ad = 'Ay Sonu Alış Özeti') {
  const Pdf = require('pdfkit');
  const doc = new Pdf({ margin: 36, size: 'A4', layout: yatay ? 'landscape' : 'portrait', info: { Title: ad, Creator: 'Eczam' } });
  doc.registerFont('govde', FONT_NORMAL);
  doc.registerFont('kalin', FONT_KALIN);
  return doc;
}

function pdfBaslik(doc, baslik, bilgi) {
  doc.font('kalin').fontSize(15).fillColor('#000').text(baslik);
  doc.moveDown(0.2);
  doc.font('govde').fontSize(8.5).fillColor('#333');
  for (const [a, d] of bilgi.satirlar) doc.text(`${a}: ${gorunen(d)}`);
  doc.moveDown(0.6);
}

function pdfTablo(doc, t, boyut = 8) {
  const sol = doc.page.margins.left;
  const genislik = doc.page.width - sol - doc.page.margins.right;
  const toplamAgirlik = t.genislik.reduce((a, x) => a + x, 0);
  const gen = t.genislik.map((x) => (genislik * x) / toplamAgirlik);
  const xler = gen.map((_, i) => sol + gen.slice(0, i).reduce((a, x) => a + x, 0));
  const alt = () => doc.page.height - doc.page.margins.bottom;
  const yukseklik = (degerler, font, b) => {
    doc.font(font).fontSize(b);
    return Math.max(...degerler.map((d, i) => doc.heightOfString(d, { width: gen[i] - 4 }))) + 5;
  };
  const yaz = (degerler, font, b, y, sayilar = []) => {
    doc.font(font).fontSize(b).fillColor('#000');
    degerler.forEach((d, i) => doc.text(d, xler[i] + 2, y + 2.5, { width: gen[i] - 4, align: sayilar[i] ? 'right' : 'left', lineBreak: true }));
  };
  // Dolu hücrelerinin hepsi sayı olan sütunun başlığı da sağa yaslanır
  const sayiKolonu = t.kolonlar.map((_, i) => {
    const dolu = t.satirlar.filter((r) => gorunen(r[i]) !== '');
    return dolu.length > 0 && dolu.every((r) => hucreCoz(r[i]).tip !== 'metin');
  });
  const baslikYaz = (y) => {
    const h = yukseklik(t.kolonlar, 'kalin', boyut);
    doc.save().rect(sol, y, genislik, h).fill('#eef0e6').restore();
    yaz(t.kolonlar, 'kalin', boyut, y, sayiKolonu);
    return y + h;
  };
  if (doc.y + 60 > alt()) doc.addPage();
  doc.font('kalin').fontSize(11).fillColor('#000').text(t.ad, sol, doc.y);
  doc.moveDown(0.2);
  let y = baslikYaz(doc.y);
  for (const s of t.satirlar) {
    const degerler = s.map(gorunen);
    const h = yukseklik(degerler, 'govde', boyut);
    if (y + h > alt()) {
      doc.addPage();
      y = baslikYaz(doc.page.margins.top);
    }
    yaz(degerler, 'govde', boyut, y, s.map((c) => hucreCoz(c).tip !== 'metin'));
    y += h;
    doc.save().moveTo(sol, y).lineTo(sol + genislik, y).lineWidth(0.4).strokeColor('#cccccc').stroke().restore();
  }
  if (!t.satirlar.length) {
    doc.font('govde').fontSize(boyut).fillColor('#555').text('Kayıt yok.', sol, y + 4);
    y = doc.y;
  }
  doc.x = sol;
  doc.y = y + 10;
}

// Tek sayfalık yönetici özeti: maddeler, ana tutarlar ve öncelikler. Sığmayan öncelikler sayıyla belirtilir.
function yoneticiPdf(doc, baslik, bilgi, T) {
  pdfBaslik(doc, baslik, bilgi);
  const sol = doc.page.margins.left;
  doc.font('kalin').fontSize(11).fillColor('#000').text('Özet');
  doc.font('govde').fontSize(9);
  for (const [sira, madde] of T.yonetici.satirlar) doc.text(`${hucreCoz(sira).v ? '• ' : ''}${madde}`, { paragraphGap: 1.5 });
  doc.moveDown(0.5);
  const ANA = new Set(['Belge sayısı', 'KDV hariç net alış', 'Toplam KDV', 'KDV dahil net alış', 'Toplam iade', 'Toplam fiyat farkı', 'Toplam ödeme',
    'Dönem başı borcu', 'Dönem sonu borcu', 'Vadesi geçmiş borç', 'Yaklaşan ödemeler (7 gün)', 'Kesinleşmiş alış']);
  pdfTablo(doc, { ...T.genel_ozet, ad: 'Ana tutarlar', satirlar: T.genel_ozet.satirlar.filter((s) => ANA.has(s[0])) }, 8.5);
  const sinir = 8;
  const oncelik = T.oncelikler.satirlar;
  pdfTablo(doc, { ...T.oncelikler, satirlar: oncelik.slice(0, sinir) }, 8.5);
  if (oncelik.length > sinir) doc.font('govde').fontSize(8).text(`${oncelik.length - sinir} kontrol daha ayrıntılı raporda.`, sol);
}

function pdfUret(baslik, bilgi, tablolar, T, tur) {
  const doc = pdfBelgesi(tur !== 'yonetici');
  if (tur === 'yonetici') yoneticiPdf(doc, baslik, bilgi, T);
  else {
    pdfBaslik(doc, baslik, bilgi);
    for (const t of tablolar) pdfTablo(doc, t);
  }
  return pdfBitir(doc);
}

// Başka ekranların dikey, bilgi başlıklı tablo çıktısı (ör. veresiye ekstresi)
function tabloluPdf(baslik, bilgi, tablolar) {
  const doc = pdfBelgesi(false, baslik);
  pdfBaslik(doc, baslik, bilgi);
  for (const t of tablolar) pdfTablo(doc, t, 8.5);
  return pdfBitir(doc);
}

function pdfBitir(doc) {
  return new Promise((resolve, reject) => {
    const parcalar = [];
    doc.on('data', (p) => parcalar.push(p));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(parcalar)));
    doc.end();
  });
}

const dosyaAdi = (kimlik, tur, uzanti) => `eczam-alis-${tur}-${kimlik.ay ?? `${kimlik.bas}_${kimlik.bit}`}${kimlik.surum ? `-s${kimlik.surum}` : ''}.${uzanti}`;

// Bir kaynaktan seçilen biçimde çıktı. Döner: { kimlik, dosya, tip, govde } ya da JSON için { kimlik, json }.
async function ciktiUret(subeId, kaynak, { tur, bicim, tablo = null }) {
  const { rapor, meta } = kaynak;
  const kimlik = raporKimligi(subeId, { bas: rapor.donem.bas, bit: rapor.donem.bit, ay: rapor.donem.ay }, kaynak.kaynak, meta, rapor);
  if (bicim === 'json') {
    return { kimlik, json: { rapor_kimligi: kimlik, kaynak: kaynak.kaynak, donem: rapor.donem, surum: meta ?? null, rapor } };
  }
  const ek = belgeEkleri(subeId, rapor);
  const T = tablolariKur(rapor, { kimlik, ek, meta });
  const secili = TURLER[tur].tablolar.map((k) => ({ kod: k, ...T[k] }));
  const baslik = `${TURLER[tur].ad} · ${ek.subeAdi} · ${rapor.donem.bas} – ${rapor.donem.bit}`;
  if (bicim === 'csv') {
    const t = tablo ? secili.find((x) => x.kod === tablo) : secili[0];
    return { kimlik, dosya: dosyaAdi(kimlik, `${tur}-${t.kod}`, 'csv'), tip: 'text/csv; charset=utf-8', govde: csvUret(t) };
  }
  if (bicim === 'xlsx') {
    return { kimlik, dosya: dosyaAdi(kimlik, tur, 'xlsx'), tip: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      govde: xlsxUret([T.bilgi, ...secili]) };
  }
  if (bicim === 'yazdir') return { kimlik, dosya: null, tip: 'text/html; charset=utf-8', govde: yazdirmaUret(baslik, T.bilgi, secili) };
  return { kimlik, dosya: dosyaAdi(kimlik, tur, 'pdf'), tip: 'application/pdf', govde: await pdfUret(baslik, T.bilgi, secili, T, tur) };
}

// Ağır okuma işçisinde çalışır (agirIs 'alisRaporCikti'). Tampon kendi ArrayBuffer'ına kopyalanır.
async function agirIs(_baglanti, veri) {
  const kaynak = raporKaynagi(veri.subeId, veri);
  if (kaynak.hata) return { hata: kaynak.hata, status: kaynak.status };
  let sonuc;
  try {
    if (veri.paket) sonuc = await require('./muhasebePaketi').alisDonemPaketi(veri.subeId, kaynak, veri.icerik);
    else sonuc = await ciktiUret(veri.subeId, kaynak, veri);
  } catch (hata) {
    if (hata?.status) return { hata: hata.message, status: hata.status };
    throw hata;
  }
  if (sonuc.govde) sonuc.govde = new Uint8Array(sonuc.govde);
  return sonuc;
}

module.exports = {
  BICIMLER, TURLER, P, S, Y, gorunen, csvDegeri, raporKimligi, raporKaynagi, istekCoz, belgeEkleri, tablolariKur,
  csvUret, xlsxUret, pdfUret, tabloluPdf, yazdirmaUret, ciktiUret, agirIs
};
