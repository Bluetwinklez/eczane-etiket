// Tıbbi cihaz (ÜTS) stok dosyasının çözümü ve sayımla kıyası; canlı ÜTS çağrısı içermez.
// Gerçek bir ÜTS dökümü görülmedi: sütunlar başlık adından bulunur, tanınmayan ya da belirsiz dosya reddedilir.
const { csvAyristir, tarih, tarihBosMu } = require('./csvIceAktar');
const { gtinAnahtar } = require('./itsStokKiyas');

const EN_FAZLA_SATIR = 100000;
const SUTUNLAR = {
  gtin: { ad: 'Ürün numarası', basliklar: ['urunno', 'urunnumarasi', 'urunnumarasibarkod', 'urunnobarkod', 'birincilurunnumarasi', 'uno', 'udidi', 'gtin', 'barkod', 'barkodno', 'barkodnumarasi', 'urunbarkodu'] },
  seri_no: { ad: 'Seri numarası', basliklar: ['sn', 'seri', 'serino', 'serinumarasi', 'serisirano', 'serisiranumarasi', 'serial', 'serialno', 'serialnumber'] },
  parti_no: { ad: 'Lot numarası', basliklar: ['lot', 'lotno', 'lotnumarasi', 'lno', 'lotpartino', 'lotpartinumarasi', 'parti', 'partino', 'partinumarasi', 'partilotno', 'batch', 'batchno', 'lotnumber', 'batchnumber'] },
  adet: { ad: 'Adet', basliklar: ['adet', 'adt', 'miktar', 'stok', 'stokadedi', 'stokmiktari', 'mevcutadet', 'mevcutmiktar', 'kalanadet', 'kalanmiktar', 'quantity', 'qty'] },
  skt: { ad: 'Son kullanma tarihi', basliklar: ['skt', 'sonkullanmatarihi', 'sonkullanimtarihi', 'sonkullanma', 'expirydate', 'expirationdate'] }
};
const anahtar = (metin) => String(metin || '').toLocaleLowerCase('tr-TR').normalize('NFD').replace(/ı/g, 'i').replace(/[^a-z0-9]/g, '');

function sutunlariBul(satir) {
  const adlar = satir.map(anahtar);
  const yer = {};
  for (const [alan, { ad, basliklar }] of Object.entries(SUTUNLAR)) {
    const bulunan = adlar.flatMap((a, i) => (basliklar.includes(a) ? [i] : []));
    if (bulunan.length > 1) return { hata: `ÜTS dosyasında "${ad}" için birden fazla sütun var: ${bulunan.map((i) => satir[i].trim()).join(', ')}. Yalnız birini bırakın.` };
    yer[alan] = bulunan[0] ?? -1;
  }
  // "S. No" sıra numarası da olabilir; yalnız UNO/LNO/SNO kısaltmaları birlikte kullanılmışsa seri numarasıdır
  if (yer.seri_no < 0 && adlar.includes('uno')) yer.seri_no = adlar.indexOf('sno');
  return { yer };
}

// Yalnız ay verilmişse gün uydurulmaz: "2027-05" olarak kalır ve ay düzeyinde karşılaştırılır
function sktOku(ham) {
  const ay = ham.match(/^(\d{1,2})[./-](\d{4})$/) || ham.match(/^(\d{4})[./-](\d{1,2})$/)?.map((x, i, d) => (i ? d[3 - i] : x));
  if (!ay) return tarih(ham);
  return Number(ay[1]) >= 1 && Number(ay[1]) <= 12 ? `${ay[2]}-${ay[1].padStart(2, '0')}` : null;
}

function utsListesiCoz(metin) {
  if (metin.startsWith('PK\x03\x04') || metin[2] === '\x11') return { hata: 'Excel dosyası doğrudan okunamaz. Dosyayı Excel’de CSV olarak kaydedip onu seçin.' };
  const tablo = csvAyristir(metin);
  if (!tablo.length) return { hata: 'ÜTS stok dosyası boş' };
  // Başlığın üstünde rapor adı gibi satırlar olabilir
  const baslik = tablo.slice(0, 15).findIndex((s) => s.some((h) => SUTUNLAR.gtin.basliklar.includes(anahtar(h))));
  if (baslik < 0) return { hata: 'ÜTS dosyasının sütunları tanınmadı. Eksik: Ürün numarası. Başlık satırında ürün numarası ile seri ya da lot numarası olmalı.' };
  const { hata, yer } = sutunlariBul(tablo[baslik]);
  if (hata) return { hata };
  if (yer.seri_no < 0 && yer.parti_no < 0) return { hata: 'ÜTS dosyasının sütunları tanınmadı. Eksik: Seri numarası ya da Lot numarası.' };
  if (yer.seri_no < 0 && yer.adet < 0) return { hata: 'ÜTS dosyasının sütunları tanınmadı. Eksik: Adet. Lotla izlenen cihazlar için adet sütunu gerekli.' };
  const satirlar = tablo.slice(baslik + 1);
  if (satirlar.length > EN_FAZLA_SATIR) return { hata: 'ÜTS stok dosyası en fazla 100.000 satır olabilir' };

  const kayitlar = [];
  const seriler = new Map();
  const hatalar = [];
  let gtinDisi = 0;
  satirlar.forEach((s, i) => {
    const al = (alan) => (yer[alan] < 0 ? '' : String(s[yer[alan]] ?? '').trim());
    const [no, seri, parti, adetHam, sktHam] = ['gtin', 'seri_no', 'parti_no', 'adet', 'skt'].map(al);
    const reddet = (neden) => hatalar.push(`${i + 1}. kayıt: ${neden}`);
    if (!no) return reddet('ürün numarası boş');
    if (/^\d+([.,]\d+)?E\+?\d+$/i.test(no)) return reddet('ürün numarası Excel’de bozulmuş (sütunu metin olarak kaydedin)');
    if (!/^\d{8,14}$/.test(no)) { gtinDisi++; return undefined; }
    if (!seri && !parti) return reddet('seri ve lot numarası boş');
    // "1.000" bir mi bin mi belli değildir; tahmin edilmez
    if (!/^\d{1,7}([.,]0{1,2})?$/.test(adetHam) && (adetHam || !seri)) return reddet(adetHam ? `adet okunamadı (${adetHam.slice(0, 20)})` : 'adet boş');
    const adet = adetHam ? Number(adetHam.replace(/[.,]0+$/, '')) : 1;
    if (seri && adet > 1) return reddet('seri numaralı kayıtta adet 1 olmalı');
    const skt = sktHam && !tarihBosMu(sktHam) ? sktOku(sktHam) : null;
    if (skt === null && sktHam && !tarihBosMu(sktHam)) return reddet('son kullanma tarihi okunamadı');
    if (adet === 0) return undefined;
    const k = { gtin: gtinAnahtar(no), seri_no: seri || null, parti_no: parti || null, adet, skt };
    if (!seri) return kayitlar.push(k);
    const a = JSON.stringify([k.gtin, seri]);
    const onceki = seriler.get(a);
    // Aynı seri bir kutudur; farklı lot/SKT varsa dosya sırasına göre seçim yapılmaz.
    if (onceki) {
      if (onceki.parti_no !== k.parti_no || onceki.skt !== k.skt) return reddet('aynı ürün ve seri için çelişen lot veya SKT');
      return undefined;
    }
    seriler.set(a, k);
    kayitlar.push(k);
    return undefined;
  });
  if (hatalar.length) return { hata: `ÜTS dosyasında ${hatalar.length} geçersiz kayıt var. ${hatalar.slice(0, 3).join('; ')}` };
  if (!kayitlar.length) return { hata: gtinDisi ? 'ÜTS dosyasındaki ürün numaraları barkod (GTIN) değil; karşılaştırılamaz' : 'ÜTS dosyasında stokta kayıt yok' };
  return { kayitlar, gtin_disi: gtinDisi };
}

const sktAyni = (a, b) => { const n = Math.min(a.length, b.length); return a.slice(0, n) === b.slice(0, n); };
// Bir taraf SKT vermiyorsa karşılaştırılmaz
const sktFarkli = (raf, uts) => raf.length > 0 && uts.length > 0 &&
  !(raf.every((a) => uts.some((b) => sktAyni(a, b))) && uts.every((b) => raf.some((a) => sktAyni(a, b))));
const tarihler = (liste) => [...new Set(liste.map((k) => k.skt).filter(Boolean))].sort();
const topla = (liste) => liste.reduce((t, k) => t + k.adet, 0);

// Türkçe klavyede ya da Excel'de i/ı/İ birbirine dönüşebilir; dördü de aynı harf sayılır
const lotKatla = (lot) => lot.normalize('NFC').replace(/[ıİi]/g, 'I').toUpperCase();

// raf/liste: { gtin, seri_no, parti_no, skt, adet }. Önce ürün + seri, kalanlar ürün + lot + adet ile eşleşir.
function utsKiyasla(raf, liste, adBul) {
  const sonuc = { eslesen: [], adet_farkli: [], skt_farkli: [], sayimda_var: [], uts_var: [], lot_okunmadi: [] };
  const lotsuz = new Map();
  const ekle = (rafta, utste, seri) => {
    const [ilk] = rafta.length ? rafta : utste;
    const s = {
      gtin: ilk.gtin, ilac_adi: adBul(ilk.gtin), seri_no: seri, parti_no: ilk.parti_no, sayilan: topla(rafta), uts_adet: topla(utste),
      skt: tarihler(rafta).join(', ') || null, uts_skt: tarihler(utste).join(', ') || null, lotsuz: lotsuz.get(ilk.gtin) || 0
    };
    if (!utste.length) return sonuc.sayimda_var.push(s);
    if (!rafta.length) return sonuc.uts_var.push(s);
    const adetFarki = s.sayilan !== s.uts_adet;
    const sktFarki = sktFarkli(tarihler(rafta), tarihler(utste));
    if (adetFarki) sonuc.adet_farkli.push(s);
    if (sktFarki) sonuc.skt_farkli.push(s);
    if (!adetFarki && !sktFarki) sonuc.eslesen.push(s);
    return undefined;
  };

  const okunan = [];
  for (const k of raf) {
    if (k.seri_no || k.parti_no) okunan.push(k);
    else lotsuz.set(k.gtin, (lotsuz.get(k.gtin) || 0) + k.adet);
  }
  const seriAnahtar = (k) => JSON.stringify([k.gtin, k.seri_no]);
  // Lotun yalnız harf büyüklüğü farklıysa aynı lottur; bir yanda iki yazım birden varsa hangisi olduğu bilinemez, ayrı kalırlar
  const yazimlar = new Map();
  const katla = (k) => JSON.stringify([k.gtin, lotKatla(k.parti_no)]);
  for (const [yan, kayitlar] of [okunan, liste].entries()) {
    for (const k of kayitlar) {
      if (!k.parti_no) continue;
      if (!yazimlar.has(katla(k))) yazimlar.set(katla(k), [new Set(), new Set()]);
      yazimlar.get(katla(k))[yan].add(k.parti_no);
    }
  }
  const lotAnahtar = (k) => (k.parti_no && yazimlar.get(katla(k)).every((y) => y.size < 2) ? katla(k) : JSON.stringify([k.gtin, k.parti_no, 'aynen']));
  const utsSeri = new Map(liste.filter((k) => k.seri_no).map((k) => [seriAnahtar(k), k]));
  const kalanRaf = [];
  for (const k of okunan) {
    const eslesen = k.seri_no && utsSeri.get(seriAnahtar(k));
    if (!eslesen) { kalanRaf.push(k); continue; }
    utsSeri.delete(seriAnahtar(k));
    ekle([k], [eslesen], k.seri_no);
  }
  const kalanUts = [...utsSeri.values(), ...liste.filter((k) => !k.seri_no)];
  // Seri iki yanda da varsa farklı seri farklı kutudur; bir yan yalnız lot tutuyorsa o lot adetle karşılaştırılır
  const lotluMu = (kayitlar) => new Set(kayitlar.filter((k) => !k.seri_no).map(lotAnahtar));
  const [rafLot, utsLot] = [lotluMu(kalanRaf), lotluMu(kalanUts)];
  const gruplar = new Map();
  const grupla = (kayitlar, yan) => {
    for (const k of kayitlar) {
      const lotla = k.parti_no && (!k.seri_no || rafLot.has(lotAnahtar(k)) || utsLot.has(lotAnahtar(k)));
      const a = lotla ? 'L' + lotAnahtar(k) : 'S' + seriAnahtar(k);
      if (!gruplar.has(a)) gruplar.set(a, { raf: [], uts: [], seri: lotla ? null : k.seri_no });
      gruplar.get(a)[yan].push(k);
    }
  };
  grupla(kalanRaf, 'raf');
  grupla(kalanUts, 'uts');
  for (const g of gruplar.values()) ekle(g.raf, g.uts, g.seri);
  for (const [gtin, adet] of lotsuz) {
    sonuc.lot_okunmadi.push({ gtin, ilac_adi: adBul(gtin), seri_no: null, parti_no: null, sayilan: adet, uts_adet: null, skt: null, uts_skt: null, lotsuz: adet });
  }
  return sonuc;
}

// Lotu okunmayan (elle yazılan ya da düz barkodla sayılan) adet, hiç okunmamış ÜTS lotlarının toplamıyla ürün düzeyinde
// karşılaştırılır. O lotların satırları bu satıra taşınır: her kutu yalnız bir satırda geçer, lot eşleşti denmez.
function lotsuzuUrunleKiyasla(sonuc) {
  const { lot_okunmadi: lotsuzlar, uts_var: utsVar } = sonuc;
  if (!lotsuzlar.length) return sonuc;
  const lotsuz = new Set(lotsuzlar.map((k) => k.gtin));
  const okunmayan = new Map();
  for (const k of utsVar) if (lotsuz.has(k.gtin)) okunmayan.set(k.gtin, [...(okunmayan.get(k.gtin) || []), k]);
  // Adedi ve SKT'si farklı satır iki listede de durur; toplamda bir kez sayılır
  const toplam = new Map();
  for (const k of new Set(['eslesen', 'adet_farkli', 'skt_farkli', 'sayimda_var', 'uts_var', 'lot_okunmadi'].flatMap((alan) => sonuc[alan]))) {
    if (!lotsuz.has(k.gtin)) continue;
    const t = toplam.get(k.gtin) || { urun_sayilan: 0, urun_uts: 0 };
    toplam.set(k.gtin, { urun_sayilan: t.urun_sayilan + k.sayilan, urun_uts: t.urun_uts + (k.uts_adet || 0) });
  }
  const yeni = { ...sonuc, eslesen: [...sonuc.eslesen], adet_farkli: [...sonuc.adet_farkli], uts_var: utsVar.filter((k) => !lotsuz.has(k.gtin)), lot_okunmadi: [] };
  for (const ham of lotsuzlar) {
    const k = { ...ham, ...toplam.get(ham.gtin) };
    const uts = okunmayan.get(k.gtin);
    if (!uts) { yeni.lot_okunmadi.push(k); continue; }
    const satir = {
      ...k, urun_duzeyi: true, uts_adet: uts.reduce((t, u) => t + u.uts_adet, 0),
      uts_skt: [...new Set(uts.flatMap((u) => (u.uts_skt ? u.uts_skt.split(', ') : [])))].sort().join(', ') || null,
      uts_lot: uts.slice(0, 10).map((u) => u.parti_no || u.seri_no).join(', ') + (uts.length > 10 ? ' …' : '')
    };
    yeni[satir.sayilan === satir.uts_adet ? 'eslesen' : 'adet_farkli'].push(satir);
  }
  return yeni;
}

// CSV ve sonuç raporundaki açıklama; ekran aynı alanlardan kendi metnini yazar
const lotsuzNotu = (k) => [
  k.urun_duzeyi && 'Lot okunmadı, yalnız ürün toplamı karşılaştırıldı',
  k.urun_duzeyi && `ÜTS’deki lot/seri: ${k.uts_lot}`,
  k.urun_uts != null && (!k.urun_duzeyi || k.urun_sayilan !== k.sayilan) && `Ürün toplamı: sayılan ${k.urun_sayilan}, ÜTS ${k.urun_uts}`
].filter(Boolean).join('. ');

module.exports = { utsListesiCoz, utsKiyasla, lotsuzuUrunleKiyasla, lotsuzNotu };
