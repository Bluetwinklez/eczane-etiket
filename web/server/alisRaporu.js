'use strict';

// Fatura paketi 14 (şartname 22, 23, 35): Ay Sonu Alış Özeti ortak sözleşmesi, dönem sınırları ve arşiv sürümleri.
// Tutarlar alisDonemi, cariDonemi ve alisDegisim ile aynı belge kümesinden kuruş olarak toplanır.
// Eksik veri sıfır sayılmaz: hesaplanamayan alan null döner ve rapor "Kontrol bekliyor" durumunda kalır.
// Alış dönemi belge tarihidir; işlem dönemi (yükleme, onay, ödeme kaydı) Türkiye saatine göre kayıt günüdür.
// Kapanmış ayın raporu değişmez sürüm olarak saklanır; sonradan değişen veri yeni sürüm ve fark kaydı üretir.
const { createHash } = require('node:crypto');
const { db, ayarOku } = require('./db');
const { arkaIs, bakimda } = require('./yazmaKilidi');
const { alisDonemi } = require('./alisDonem');
const { cariDonemi, cariHareketleri, acikCariFaturalari } = require('./cariDonem');
const { ayDegisimi, ayAraligi, giderDonemi } = require('./alisDegisim');
const { donemMaliyetDegisimleri } = require('./alisGecmisi');
const { donemKampanyaOzeti } = require('./tedarikKampanyasi');
const { kurus, para, satirMaliyeti, belgeIskontosuUygulayici, adetOlcekle } = require('./faturaMaliyet');
const { gecerliGun, sqlYerelGun, yerelGun, yerelSimdi, saatFarki } = require('./zaman');

const SOZLESME = 1;
const LISTE = 10;
const YAKLASAN_GUN = 7;
const PARCA = 400;
const EN_UZUN_GUN = 366;
const ARSIV_GERIYE_AY = 24;
const ADET = 100_000_000n;
const AY_DESENI = /^\d{4}-(0[1-9]|1[0-2])$/;
const TR_SIRALA = new Intl.Collator('tr');
const katla = (s) => String(s ?? '').toLocaleLowerCase('tr-TR').replace(/\s+/g, ' ').trim();
const topla = (a, b) => (a === null || b === null ? null : a + b);
const adetSayi = (n) => (n === null ? null : Number(n) / Number(ADET));
const tlMetni = (n, kod = 'TRY') => `${Number(n).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${kod === 'TRY' ? 'TL' : kod}`;
const sayiMetni = (n) => Number(n).toLocaleString('tr-TR', { maximumFractionDigits: 2 });

function gunEkle(gun, n) {
  const d = new Date(gun + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function ayKaydir(ay, n) {
  const [y, m] = ay.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7);
}

const oAy = (simdi = yerelSimdi()) => simdi.toISOString().slice(0, 7);
const haftaBasi = (gun) => gunEkle(gun, -((new Date(gun + 'T00:00:00Z').getUTCDay() + 6) % 7));
const ayDonemi = (ay) => ({ ...ayAraligi(ay), ay });

// Şartname 22'deki tarih süzgeçleri. Hafta pazartesi başlar; ay süzgeçleri ayın tamamını kapsar.
const SUZGECLER = {
  bugun: (b) => ({ bas: b, bit: b }),
  dun: (b) => ({ bas: gunEkle(b, -1), bit: gunEkle(b, -1) }),
  bu_hafta: (b) => ({ bas: haftaBasi(b), bit: gunEkle(haftaBasi(b), 6) }),
  gecen_hafta: (b) => ({ bas: gunEkle(haftaBasi(b), -7), bit: gunEkle(haftaBasi(b), -1) }),
  bu_ay: (b) => ayDonemi(b.slice(0, 7)),
  gecen_ay: (b) => ayDonemi(ayKaydir(b.slice(0, 7), -1)),
  son_30_gun: (b) => ({ bas: gunEkle(b, -29), bit: b }),
  son_90_gun: (b) => ({ bas: gunEkle(b, -89), bit: b }),
  son_6_ay: (b) => ({ bas: ayKaydir(b.slice(0, 7), -5) + '-01', bit: b }),
  bu_yil: (b) => ({ bas: b.slice(0, 4) + '-01-01', bit: b.slice(0, 4) + '-12-31' }),
  gecen_yil: (b) => ({ bas: `${Number(b.slice(0, 4)) - 1}-01-01`, bit: `${Number(b.slice(0, 4)) - 1}-12-31` })
};

function donemCoz(sorgu = {}, bugun = yerelGun()) {
  const tek = (v) => (typeof v === 'string' ? v : '');
  const ay = tek(sorgu.ay);
  const suzgec = tek(sorgu.suzgec) || (ay ? 'ay' : sorgu.bas || sorgu.bit ? 'ozel' : 'bu_ay');
  if (suzgec === 'ay') {
    if (!AY_DESENI.test(ay) || ay < '2000-01') return { hata: 'Ayı YYYY-AA biçiminde seçin.' };
    return { suzgec, ...ayDonemi(ay) };
  }
  if (Object.hasOwn(SUZGECLER, suzgec)) return { suzgec, ay: null, ...SUZGECLER[suzgec](bugun) };
  if (suzgec !== 'ozel') return { hata: 'Bilinmeyen tarih süzgeci.' };
  const bas = tek(sorgu.bas);
  const bit = tek(sorgu.bit);
  if (!gecerliGun(bas) || !gecerliGun(bit)) return { hata: 'Tarihler YYYY-AA-GG biçiminde olmalı.' };
  if (bas > bit) return { hata: 'Başlangıç tarihi bitişten sonra olamaz.' };
  if ((Date.parse(bit) - Date.parse(bas)) / 86400000 >= EN_UZUN_GUN) return { hata: 'Özel aralık en çok bir yıl olabilir.' };
  const tamAy = bas.endsWith('-01') && ayAraligi(bas.slice(0, 7)).bit === bit;
  return { suzgec, bas, bit, ay: tamAy ? bas.slice(0, 7) : null };
}

function parcala(liste) {
  const parcalar = [];
  for (let i = 0; i < liste.length; i += PARCA) parcalar.push(liste.slice(i, i + PARCA));
  return parcalar;
}

function idIle(sql, idler, ...onEk) {
  const satirlar = [];
  for (const p of parcala(idler)) {
    satirlar.push(...db.prepare(sql.replace('(?)', `(${p.map(() => '?').join(',')})`)).all(...onEk, ...p));
  }
  return satirlar;
}

function vknAnahtari(vkn, ad) {
  const temiz = String(vkn ?? '').replace(/\D/g, '');
  if (/^\d{10,11}$/.test(temiz)) return 'vkn:' + temiz;
  const a = katla(ad);
  return a ? 'ad:' + a : 'belirtilmemis';
}

function faturaBilgileri(idler) {
  const harita = new Map();
  const sql = `SELECT id, fatura_no, tedarikci_ad, tedarikci_vkn, tarih, durum, belge_tipi, para_birimi, iptal_tarihi,
      belge_turu, odeme_sekli, vade_tarihi, mal_kabul_id, ${sqlYerelGun('olusturma')} AS yukleme_gunu FROM faturalar WHERE id IN (?)`;
  for (const f of idIle(sql, idler)) harita.set(f.id, f);
  return harita;
}

function kabulBilgileri(idler) {
  const harita = new Map();
  const sql = `SELECT m.id, m.fatura_no, m.fatura_tarihi AS tarih, t.firma_adi AS tedarikci_ad, t.vergi_no AS tedarikci_vkn,
      ${sqlYerelGun('m.tarih')} AS yukleme_gunu FROM mal_kabulleri m LEFT JOIN tedarikciler t ON t.id = m.tedarikci_id WHERE m.id IN (?)`;
  for (const m of idIle(sql, idler)) harita.set(m.id, m);
  return harita;
}

// Toplama giren her belge bir satırdır; tutarlar raporun saydığı işaretle gelir (iade eksi).
// Para birimi bazında toplamları A bölümündeki kdv_haric, kdv ve toplam ile aynıdır.
function faturaListesi(belgeler, bilgi) {
  return belgeler.map((b) => {
    const i = bilgi(b);
    return { kaynak: b.kaynak, id: b.id, tarih: i.tarih ?? null, fatura_no: i.fatura_no ?? null, tedarikci: i.tedarikci_ad ?? null,
      belge_tipi: b.belge_tipi, belge_turu: b.belge_turu ?? null, odeme_sekli: i.odeme_sekli ?? null, vade: i.vade_tarihi ?? null,
      para_birimi: b.para_birimi, kdv_haric: para(b.tutarlar.kdv_haric), kdv: para(b.tutarlar.kdv), toplam: para(b.tutarlar.toplam) };
  }).sort((a, b) => (a.tarih ?? '').localeCompare(b.tarih ?? '') || a.kaynak.localeCompare(b.kaynak) || a.id - b.id);
}

// Listedeki belgelerin ürün satırları, liste sırasıyla. Belge altı iskontosu satır tutarına dağıtılmış haldedir.
// İade satırında miktar ve tutar, eksiltici fiyat farkında tutar eksidir. Okunamayan değer null kalır.
function faturaSatirlari(liste) {
  const gruplar = new Map(liste.map((b) => [`${b.kaynak}:${b.id}`, []]));
  const idler = (kaynak) => liste.filter((b) => b.kaynak === kaynak).map((b) => b.id);
  const kalemler = idIle(`SELECT k.*, f.para_birimi AS belge_parasi, f.id AS belge_id, k.id AS satir_id, f.iskonto AS belge_iskontosu,
      f.kaynak AS belge_kaynagi, i.barkod AS katalog_barkodu
    FROM fatura_kalemleri k JOIN faturalar f ON f.id = k.fatura_id LEFT JOIN ilaclar i ON i.id = k.ilac_id
    WHERE k.fatura_id IN (?) ORDER BY k.fatura_id, k.sira, k.id`, idler('fatura')).map(belgeIskontosuUygulayici(db));
  for (const k of kalemler) {
    const m = satirMaliyeti({ ...k, para_birimi: k.belge_parasi });
    gruplar.get(`fatura:${k.fatura_id}`).push({ kaynak: 'fatura', id: k.fatura_id, urun: k.urun_adi, barkod: k.barkod || k.katalog_barkodu || null,
      miktar: k.miktar, mf: k.mf, birim_fiyat: k.birim_fiyat, iskonto: k.iskonto_orani, kdv_orani: m.kdv_orani, tutar: m.tutar, kdv: m.kdv_tutari,
      parti: k.parti_no || null, skt: k.skt || null });
  }
  // Faturasız mal kabulde fiyatın KDV durumu bilinmez; yalnız ürün ve miktar yazılır.
  for (const k of idIle(`SELECT k.mal_kabul_id, i.ad, i.barkod, k.adet, k.mf, k.parti_no, k.skt FROM mal_kabul_kalemleri k
      JOIN ilaclar i ON i.id = k.ilac_id WHERE k.mal_kabul_id IN (?) ORDER BY k.mal_kabul_id, k.id`, idler('mal_kabul'))) {
    gruplar.get(`mal_kabul:${k.mal_kabul_id}`).push({ kaynak: 'mal_kabul', id: k.mal_kabul_id, urun: k.ad, barkod: k.barkod || null, miktar: k.adet,
      mf: k.mf, birim_fiyat: null, iskonto: null, kdv_orani: null, tutar: null, kdv: null, parti: k.parti_no || null, skt: k.skt || null });
  }
  for (const b of liste) {
    if (b.belge_tipi === 'alis') continue;
    const satirlar = gruplar.get(`${b.kaynak}:${b.id}`);
    const yon = b.belge_tipi === 'iade' || (b.toplam || b.kdv_haric || b.kdv) < 0 ? -1n : 1n;
    // Bazı belgelerde satırlar zaten eksi saklanır; işaret alisDonem'deki KDV gruplarıyla aynı kurala uyar.
    for (const alan of ['tutar', 'kdv']) {
      const toplam = satirlar.reduce((t, s) => t + (kurus(s[alan]) ?? 0n), 0n);
      const isaret = yon * (toplam < 0n ? -1n : 1n);
      for (const s of satirlar) if (s[alan] !== null) s[alan] = para(kurus(s[alan]) * isaret);
    }
    if (b.belge_tipi !== 'iade') continue;
    for (const s of satirlar) for (const alan of ['miktar', 'mf']) if (s[alan]) s[alan] = -Math.abs(s[alan]);
  }
  return [...gruplar.values()].flat();
}

// Ayda sayılan belge yoksa önceki ayın kesinleşmiş alışı, ayın neden boş olduğunu anlatmak için verilir.
function oncekiAyOzeti(subeId, ay) {
  const onceki = ayKaydir(ay, -1);
  return { ay: onceki, para_birimleri: alisDonemi(subeId, ayAraligi(onceki)).para_birimleri
    .map((g) => ({ para_birimi: g.para_birimi, belge_adedi: g.adet, toplam: g.toplam })) };
}

const belgeBaglantisi = (kaynak, id) => (kaynak === 'fatura'
  ? { kaynak, id, api: `/api/faturalar/${id}` }
  : { kaynak, id, api: `/api/mal-kabul/${id}` });

function paraKovasi(harita, kod, olustur) {
  if (!harita.has(kod)) harita.set(kod, olustur());
  return harita.get(kod);
}

// B: ürün alış özeti. Ücretli, bedelsiz ve iade adetleri 1e-8 hassasiyetle, tutarlar kuruşla toplanır.
function urunOzeti(subeId, belgeler, { bas, bit, refGun }) {
  const faturaIdleri = belgeler.filter((b) => b.kaynak === 'fatura').map((b) => b.id);
  const tip = new Map(belgeler.filter((b) => b.kaynak === 'fatura').map((b) => [b.id, b.belge_tipi]));
  const kalemler = idIle(`SELECT k.*, f.para_birimi AS belge_parasi, f.id AS belge_id, k.id AS satir_id,
      f.iskonto AS belge_iskontosu, f.kaynak AS belge_kaynagi FROM fatura_kalemleri k JOIN faturalar f ON f.id = k.fatura_id
    WHERE k.fatura_id IN (?) ORDER BY k.fatura_id, k.sira, k.id`, faturaIdleri).map(belgeIskontosuUygulayici(db));
  const urunler = new Map();
  const toplam = { ucretli: 0n, bedelsiz: 0n, iade: 0n };
  const brut = new Map();
  const eslesmeyen = [];
  const kalemFaturalari = new Set();
  for (const k of kalemler) {
    kalemFaturalari.add(k.fatura_id);
    const belgeTipi = tip.get(k.fatura_id);
    const m = satirMaliyeti({ ...k, para_birimi: k.belge_parasi });
    const kod = m.para_birimi;
    const adet = adetOlcekle(k.miktar);
    const mf = adetOlcekle(k.mf ?? 0);
    if (belgeTipi === 'alis') {
      toplam.ucretli = topla(toplam.ucretli, adet);
      toplam.bedelsiz = topla(toplam.bedelsiz, mf);
      const b = paraKovasi(brut, kod, () => ({ brut: 0n, iskonto: 0n }));
      b.brut = topla(b.brut, kurus(m.brut_tutar));
      b.iskonto = topla(b.iskonto, kurus(m.iskonto_tutari));
      if (k.ilac_id === null) eslesmeyen.push({ fatura_id: k.fatura_id, kalem_id: k.id, urun_adi: k.urun_adi });
    } else if (belgeTipi === 'iade') {
      toplam.iade = topla(toplam.iade, adet === null ? null : (adet < 0n ? -adet : adet));
    }
    if (belgeTipi !== 'alis') continue;
    const anahtar = (k.ilac_id ? 'ilac:' + k.ilac_id : 'ad:' + katla(k.urun_adi)) + ':' + kod;
    const u = paraKovasi(urunler, anahtar, () => ({ ad: k.urun_adi, ilac_id: k.ilac_id, para_birimi: kod,
      ucretli: 0n, bedelsiz: 0n, tutar: 0n, belgeler: new Set(), kalemler: [] }));
    u.ucretli = topla(u.ucretli, adet);
    u.bedelsiz = topla(u.bedelsiz, mf);
    u.tutar = topla(u.tutar, kurus(m.tutar));
    u.belgeler.add(k.fatura_id);
    if (u.kalemler.length < 50) u.kalemler.push(k.id);
  }
  // Satırı olmayan alış faturası ya da eski mal kabul kaydının brüt tutarı bilinmez; o para biriminde brüt null kalır.
  const alisKodlari = new Set();
  const satirsiz = new Set();
  for (const b of belgeler.filter((x) => x.belge_tipi === 'alis')) {
    alisKodlari.add(b.para_birimi);
    if (b.kaynak !== 'fatura' || !kalemFaturalari.has(b.id)) satirsiz.add(b.para_birimi);
  }
  const brutSonuc = new Map([...alisKodlari].map((kod) => [kod, satirsiz.has(kod) || !brut.has(kod)
    ? { brut: null, iskonto: null } : brut.get(kod)]));
  const liste = [...urunler.values()].map((u) => {
    const gelen = topla(u.ucretli, u.bedelsiz);
    const birim = u.tutar === null || gelen === null || gelen <= 0n ? null
      : Math.round(Number(u.tutar * ADET * 100n / gelen) / 100) / 100;
    return { ad: u.ad, ilac_id: u.ilac_id, para_birimi: u.para_birimi, ucretli_adet: adetSayi(u.ucretli),
      bedelsiz_adet: adetSayi(u.bedelsiz), toplam_adet: adetSayi(gelen), tutar_kdv_haric: para(u.tutar),
      birim_maliyet_kdv_haric: birim, belgeler: [...u.belgeler].map((id) => belgeBaglantisi('fatura', id)), kalemler: u.kalemler };
  });
  const sirala = (alan) => liste.filter((u) => u[alan] !== null)
    .sort((a, b) => b[alan] - a[alan] || TR_SIRALA.compare(a.ad, b.ad)).slice(0, LISTE);
  const degisim = donemMaliyetDegisimleri(db, subeId, { bas, bit, bugun: refGun, vergi: 'haric' });
  const kisa = (x) => ({ ad: x.ad, ilac_id: x.ilac_id, para_birimi: x.para_birimi, onceki_maliyet: x.onceki_maliyet ?? null,
    son_maliyet: x.son_maliyet, degisim_yuzde: x.degisim_yuzde ?? null, son_tarih: x.son_tarih, baglanti: x.baglanti });
  const net = toplam.ucretli === null || toplam.bedelsiz === null || toplam.iade === null ? null
    : toplam.ucretli + toplam.bedelsiz - toplam.iade;
  return {
    ozet: {
      toplam_ucretli_adet: adetSayi(toplam.ucretli), toplam_bedelsiz_adet: adetSayi(toplam.bedelsiz),
      toplam_iade_adet: adetSayi(toplam.iade), net_miktar: adetSayi(net), farkli_urun: urunler.size,
      ilk_kez_alinan: degisim.hata ? null : degisim.ilk_kez_alinan.length,
      tekrar_alinan: degisim.hata ? null : degisim.tekrar_alinan_sayisi
    },
    en_cok_alinan: sirala('toplam_adet'),
    en_yuksek_tutarli: sirala('tutar_kdv_haric'),
    en_pahali: sirala('birim_maliyet_kdv_haric'),
    en_cok_zamlanan: degisim.hata ? [] : degisim.en_cok_zamlanan.slice(0, LISTE).map(kisa),
    en_cok_dusen: degisim.hata ? [] : degisim.en_cok_dusen.slice(0, LISTE).map(kisa),
    ilk_kez_alinanlar: degisim.hata ? [] : degisim.ilk_kez_alinan.slice(0, LISTE).map(kisa),
    olagan_disi: degisim.hata ? [] : degisim.olagan_disi.map(kisa),
    esik_yuzde: degisim.esik ?? null,
    brut: brutSonuc,
    eslesmeyen,
    gecmis_uyarisi: degisim.uyari ?? null
  };
}

// Açık uyuşmazlıklar yalnız bu bilgisayarda (ayarlar tablosu) izlenir; kayıt biçimi routes/faturalar.js'tedir.
function ekstreUyusmazliklari(subeId) {
  const onEk = `depo_ekstre_uyusmazlik:${ayarOku('katalog_seri')}:${subeId}:`;
  return db.prepare('SELECT deger FROM ayarlar WHERE anahtar >= ? AND anahtar < ? ORDER BY anahtar').all(onEk, onEk + 'g')
    .map(({ deger }) => { try { return JSON.parse(deger); } catch { return null; } }).filter(Boolean);
}

// UTC zaman damgasının (SQLite ya da ISO biçimi) Türkiye saatine göre günü.
function utcGun(damga) {
  const metin = String(damga ?? '');
  const t = Date.parse(/[zZ]|[+-]\d\d:?\d\d$/.test(metin) ? metin : metin.replace(' ', 'T') + 'Z');
  return Number.isNaN(t) ? null : new Date(t + saatFarki() * 3600000).toISOString().slice(0, 10);
}
const gunIcinde = (damga, bas, bit) => {
  const g = utcGun(damga);
  return g !== null && (bas === null || g >= bas) && g <= bit;
};

// E: işlem dönemi. Belgenin hangi aya ait olduğundan bağımsız olarak kaydın yapıldığı yerel güne göre sayılır.
function islemler(subeId, { bas, bit }) {
  const yerel = (alan) => `${sqlYerelGun(alan)} BETWEEN ? AND ?`;
  const yuklenen = db.prepare(`SELECT id, durum, belge_tipi FROM faturalar WHERE sube_id = ? AND ${yerel('olusturma')} ORDER BY id`)
    .all(subeId, bas, bit);
  const olaylar = db.prepare(`SELECT json_extract(o.value, '$.islem_turu') AS tur, COUNT(DISTINCT f.id) AS adet,
      json_group_array(DISTINCT f.id) AS idler
    FROM faturalar f, json_each(f.degisiklik_gecmisi) o
    WHERE f.sube_id = ? AND ${sqlYerelGun("json_extract(o.value, '$.olusturma')")} BETWEEN ? AND ?
      AND json_extract(o.value, '$.islem_turu') IN ('onay', 'duzenleme', 'iptal')
    GROUP BY tur`).all(subeId, bas, bit);
  const olay = (tur) => {
    const o = olaylar.find((x) => x.tur === tur);
    return { adet: o ? o.adet : 0, belgeler: o ? JSON.parse(o.idler).sort((a, b) => a - b).map((id) => belgeBaglantisi('fatura', id)) : [] };
  };
  const kabul = db.prepare(`SELECT COUNT(*) AS teslimat, COALESCE(SUM((SELECT SUM(k.adet + k.mf) FROM mal_kabul_kalemleri k
      WHERE k.mal_kabul_id = m.id)), 0) AS urun FROM mal_kabulleri m WHERE m.sube_id = ? AND m.geri_alma_tarihi IS NULL AND ${yerel('m.tarih')}`).get(subeId, bas, bit);
  const hareket = db.prepare(`SELECT
      COUNT(*) FILTER (WHERE tip = 'odeme' AND ${require('./cari').devirOdemesiDegil()} AND COALESCE(odeme_sekli, '') <> 'iade' AND ters_odeme_id IS NULL AND ters_hareket_id IS NULL) AS odeme,
      COUNT(*) FILTER (WHERE tip = 'odeme' AND odeme_sekli = 'iade' AND ters_hareket_id IS NULL) AS cari_iade
    FROM tedarikci_hareketleri WHERE sube_id = ? AND ${yerel('tarih')}`).get(subeId, bas, bit);
  const uyusmazlik = ekstreUyusmazliklari(subeId);
  const cozulen = uyusmazlik.filter((u) => u.durum === 'cozuldu' && gunIcinde(u.guncelleme, bas, bit));
  const acik = uyusmazlik.filter((u) => u.durum !== 'cozuldu' && gunIcinde(u.olusturma, null, bit));
  const onay = olay('onay');
  const onayBekleyen = yuklenen.filter((f) => f.durum !== 'onaylandi' && f.durum !== 'hata').length;
  return {
    yuklenen_belge: yuklenen.length,
    okunan_belge: yuklenen.filter((f) => ['okundu', 'kontrol', 'onaylandi'].includes(f.durum)).length,
    okunamayan_belge: yuklenen.filter((f) => f.durum === 'hata').length,
    onaylanan_fatura: onay.adet,
    manuel_duzeltilen_fatura: olay('duzenleme').adet,
    iptal_edilen_fatura: olay('iptal').adet,
    stoga_islenen_urun: kabul.urun,
    teslimat: kabul.teslimat,
    iade_belgesi: yuklenen.filter((f) => f.belge_tipi === 'iade').length,
    cari_iade_kaydi: hareket.cari_iade,
    odeme: hareket.odeme,
    cozulen_uyusmazlik: cozulen.length,
    acik_kalan_islem: onayBekleyen + acik.length,
    yuklenen_belgeler: yuklenen.map((f) => belgeBaglantisi('fatura', f.id)),
    onaylanan_belgeler: onay.belgeler,
    kaynak_notu: 'Onay, düzeltme ve iptal sayıları belge geçmişindeki olaylardan gelir; geçmişi olmayan eski belgeler sayılmaz.',
    _acik_uyusmazlik: acik
  };
}

// Belgenin mal kabul kalemleri referans gününe kadar gelen miktarla kıyaslanır (kapanış anındaki teslim durumu).
function teslimDurumu(faturaIdleri, refGun) {
  if (!faturaIdleri.length) return { eksik: [], aktarilmamis: [] };
  const gelenSql = `SELECT COALESCE(SUM(m.adet + m.mf), 0) FROM mal_kabul_kalemleri m JOIN mal_kabulleri mk ON mk.id = m.mal_kabul_id
    WHERE m.fatura_kalem_id = k.id AND mk.geri_alma_tarihi IS NULL AND ${sqlYerelGun('mk.tarih')} <= ?`;
  const satirlar = idIle(`SELECT f.id AS fatura_id, f.fatura_no, f.tedarikci_ad, f.tedarikci_vkn, k.id AS kalem_id, k.urun_adi,
      k.miktar * COALESCE(k.birim_carpani, 1) AS miktar, k.mf * COALESCE(k.birim_carpani, 1) AS mf,
      (${gelenSql}) AS gelen,
      EXISTS (SELECT 1 FROM mal_kabulleri mk WHERE (mk.id = f.mal_kabul_id OR mk.fatura_id = f.id) AND mk.sube_id = f.sube_id
        AND mk.geri_alma_tarihi IS NULL AND ${sqlYerelGun('mk.tarih')} <= ?) AS kabul_var,
      EXISTS (SELECT 1 FROM fatura_kalemleri k2 JOIN mal_kabul_kalemleri m2 ON m2.fatura_kalem_id = k2.id JOIN mal_kabulleri mk2 ON mk2.id = m2.mal_kabul_id AND mk2.geri_alma_tarihi IS NULL WHERE k2.fatura_id = f.id) AS kalem_bagli
    FROM faturalar f JOIN fatura_kalemleri k ON k.fatura_id = f.id
    WHERE f.belge_tipi = 'alis' AND COALESCE(f.belge_turu, 'alis') = 'alis' AND f.id IN (?) ORDER BY f.id, k.sira, k.id`,
  faturaIdleri, refGun, refGun);
  const eksik = [];
  const aktarilmamis = new Map();
  for (const s of satirlar) {
    if (!s.kabul_var) {
      if (!aktarilmamis.has(s.fatura_id)) aktarilmamis.set(s.fatura_id, { ...belgeBaglantisi('fatura', s.fatura_id), fatura_no: s.fatura_no, tedarikci_ad: s.tedarikci_ad });
      continue;
    }
    if (!s.kalem_bagli) continue;
    const beklenen = topla(adetOlcekle(s.miktar), adetOlcekle(s.mf ?? 0));
    const gelen = adetOlcekle(s.gelen);
    if (beklenen === null || gelen === null || gelen >= beklenen) continue;
    eksik.push({ ...belgeBaglantisi('fatura', s.fatura_id), fatura_no: s.fatura_no, tedarikci_ad: s.tedarikci_ad,
      tedarikci: vknAnahtari(s.tedarikci_vkn, s.tedarikci_ad), kalem_id: s.kalem_id, urun_adi: s.urun_adi,
      beklenen_adet: adetSayi(beklenen), gelen_adet: adetSayi(gelen), eksik_adet: adetSayi(beklenen - gelen) });
  }
  return { eksik, aktarilmamis: [...aktarilmamis.values()] };
}

function tekrarlananlar(subeId, { bas, bit }) {
  const gruplar = new Map();
  for (const f of db.prepare(`SELECT id, fatura_no, tedarikci_vkn, tedarikci_ad FROM faturalar
    WHERE sube_id = ? AND iptal_tarihi IS NULL AND tarih BETWEEN ? AND ? AND fatura_no IS NOT NULL ORDER BY id`).all(subeId, bas, bit)) {
    const no = katla(f.fatura_no);
    if (!no) continue;
    const anahtar = vknAnahtari(f.tedarikci_vkn, f.tedarikci_ad) + '|' + no;
    if (!gruplar.has(anahtar)) gruplar.set(anahtar, []);
    gruplar.get(anahtar).push(f);
  }
  return [...gruplar.values()].filter((g) => g.length > 1).map((g) => ({
    fatura_no: g[0].fatura_no, tedarikci_ad: g[0].tedarikci_ad, belgeler: g.map((f) => belgeBaglantisi('fatura', f.id))
  }));
}

// Haftalık ödemeli depolar: fatura açıkça vadeli/peşin değilse açık borç bir sonraki haftalık ödeme gününde sayılır
function haftalikVadeBulucu(subeId) {
  const { etkinVade } = require('./odemeSekliServis');
  const tedarikciler = new Map(db.prepare("SELECT id, varsayilan_odeme_sekli, haftalik_odeme_gunu FROM tedarikciler WHERE varsayilan_odeme_sekli = 'haftalik'").all()
    .map((t) => [t.id, t]));
  if (!tedarikciler.size) return (h, vade) => vade;
  const hareketSekli = new Map();
  const kabulSekli = new Map();
  for (const f of db.prepare("SELECT tedarikci_hareket_id, mal_kabul_id, odeme_sekli FROM faturalar WHERE sube_id = ? AND iptal_tarihi IS NULL").all(subeId)) {
    if (f.tedarikci_hareket_id) hareketSekli.set(f.tedarikci_hareket_id, f.odeme_sekli);
    if (f.mal_kabul_id) kabulSekli.set(f.mal_kabul_id, f.odeme_sekli);
  }
  return (h, vade) => etkinVade(vade, h.hareket_gunu, hareketSekli.get(h.id) ?? kabulSekli.get(h.mal_kabul_id) ?? null, tedarikciler.get(h.tedarikci_id));
}

function vadeler(hareketler, refGun, subeId = null) {
  const sinir = gunEkle(refGun, YAKLASAN_GUN);
  const gruplar = new Map();
  const yaklasanlar = [];
  const odenmemis = [];
  const etkin = subeId === null ? (h, v) => v : haftalikVadeBulucu(subeId);
  for (const h of acikCariFaturalari(hareketler.filter((x) => x.hareket_gunu && x.hareket_gunu <= refGun))) {
    const kod = h.para_birimi;
    const kalan = kurus(h.kalan);
    const vade = etkin(h, h.vade_tarihi || h.hareket_gunu);
    const g = paraKovasi(gruplar, kod, () => ({ odenmemis: 0n, gecikmis: 0n, yaklasan: 0n }));
    g.odenmemis += kalan;
    const satir = { hareket_id: h.id, tedarikci_id: h.tedarikci_id, firma_adi: h.firma_adi, belge_no: h.belge_no,
      vade, para_birimi: kod, kalan: h.kalan };
    odenmemis.push(satir);
    if (vade < refGun) g.gecikmis += kalan;
    else if (vade <= sinir) { g.yaklasan += kalan; yaklasanlar.push(satir); }
  }
  return { gruplar, yaklasanlar, odenmemis, sinir };
}

// Bilgi için listelenir; dönemin kesinleşmesini bekletmez
const KAPSAM_DISI = new Set(['iptal', 'irsaliye']);
const ONEM = { yuksek: 1, orta: 2, dusuk: 3 };

// Rapor verisi. Saat, kullanıcı ya da istek bilgisi içermez; aynı veritabanı durumunda aynı JSON üretilir.
function alisRaporu(subeId, { bas, bit, ay = null, suzgec = null, bugun = yerelGun() } = {}) {
  const refGun = bit < bugun ? bit : bugun;
  const donem = alisDonemi(subeId, { bas, bit, belgeler: true });
  const dahil = donem.belgeler;
  const fBilgi = faturaBilgileri([...new Set([...dahil, ...donem.onaysiz, ...donem.haric, ...donem.kapsam_disi]
    .filter((b) => b.kaynak === 'fatura').map((b) => b.id))]);
  const kBilgi = kabulBilgileri(dahil.filter((b) => b.kaynak === 'mal_kabul').map((b) => b.id));
  const bilgi = (b) => (b.kaynak === 'fatura' ? fBilgi.get(b.id) : kBilgi.get(b.id)) || {};

  const hareketler = cariHareketleri(subeId);
  const cari = cariDonemi(subeId, { bas, bit }, hareketler);
  const vade = vadeler(hareketler, refGun, subeId);
  const gider = giderDonemi(subeId, { bas, bit });
  const urun = urunOzeti(subeId, dahil, { bas, bit, refGun });
  const e = islemler(subeId, { bas, bit });
  const teslim = teslimDurumu(dahil.filter((b) => b.kaynak === 'fatura' && b.belge_tipi === 'alis').map((b) => b.id), refGun);
  const kampanya = donemKampanyaOzeti(subeId, bas, bit);

  // A ve D: para birimi bazında. Belge kovaları alisDonemi ile aynıdır; KDV etkisi belge türüne göre ayrılır.
  const kovalar = new Map();
  for (const g of donem.para_birimleri) {
    kovalar.set(g.para_birimi, { para_birimi: g.para_birimi, fatura_adedi: g.alis_adet, belge_adedi: g.adet,
      kdv_haric: g.kdv_haric, kdv: g.kdv, toplam: g.toplam, iade: g.iade_toplam, fiyat_farki: g.fiyat_farki_toplam,
      kdv_gruplari: g.kdv_gruplari, iade_kdv: 0n, fiyat_farki_kdv: 0n });
  }
  for (const b of dahil) {
    const k = kovalar.get(b.para_birimi);
    if (b.belge_tipi === 'iade') k.iade_kdv = topla(k.iade_kdv, b.tutarlar.kdv);
    if (b.belge_tipi === 'fiyat_farki') k.fiyat_farki_kdv = topla(k.fiyat_farki_kdv, b.tutarlar.kdv);
  }
  const cariGrup = new Map(cari.para_birimleri.map((g) => [g.para_birimi, g]));
  const kodlar = [...new Set([...kovalar.keys(), ...cariGrup.keys(), ...vade.gruplar.keys(), ...(gider.toplam ? ['TRY'] : [])])].sort();
  const genel = kodlar.map((kod) => {
    const k = kovalar.get(kod);
    const c = cariGrup.get(kod);
    const v = vade.gruplar.get(kod);
    const b = urun.brut.get(kod);
    return {
      para_birimi: kod,
      fatura_adedi: k?.fatura_adedi ?? 0,
      belge_adedi: k?.belge_adedi ?? 0,
      brut_alis: b ? para(b.brut) : 0,
      iskonto: b ? para(b.iskonto) : 0,
      kdv_haric: k ? k.kdv_haric : 0,
      kdv: k ? k.kdv : 0,
      toplam: k ? k.toplam : 0,
      iade: k ? k.iade : 0,
      fiyat_farki: k ? k.fiyat_farki : 0,
      ek_masraf: null,
      genel_gider: kod === 'TRY' ? para(gider.toplam) : 0,
      odeme: c ? c.odeme : 0,
      cari_iade: c ? c.iade : 0,
      donem_basi_borc: c ? c.acilis_borcu : 0,
      donem_sonu_borc: c ? c.kapanis_borcu : 0,
      donem_basi_bakiye: c ? c.acilis_bakiyesi : 0,
      donem_sonu_bakiye: c ? c.kapanis_bakiyesi : 0,
      vadesi_gecmis_borc: v ? para(v.gecikmis) : 0,
      yaklasan_odeme: v ? para(v.yaklasan) : 0
    };
  });
  const kdv = [...kovalar.values()].map((k) => ({ para_birimi: k.para_birimi, kdv_haric: k.kdv_haric, kdv: k.kdv,
    gruplar: k.kdv_gruplari, iade_kdv_etkisi: para(k.iade_kdv), fiyat_farki_kdv_etkisi: para(k.fiyat_farki_kdv) }));

  // C: tedarikçi özeti. Belge tedarikçisi vergi numarasıyla, yoksa adıyla cari kartla birleştirilir.
  const tedarikciler = new Map();
  const tedarikciKovasi = (anahtar, ad, kod) => paraKovasi(tedarikciler, anahtar + '|' + kod, () => ({
    tedarikci: ad || 'Belirtilmemiş', anahtar, para_birimi: kod, belge_adedi: 0, kdv_haric: 0n, toplam: 0n,
    iade: 0n, fiyat_farki: 0n, odeme: 0n, kalan_borc: 0n, eksik_teslimat: 0, belgeler: [] }));
  for (const b of dahil) {
    const i = bilgi(b);
    const t = tedarikciKovasi(vknAnahtari(i.tedarikci_vkn, i.tedarikci_ad), i.tedarikci_ad, b.para_birimi);
    t.belge_adedi += 1;
    t.kdv_haric = topla(t.kdv_haric, b.tutarlar.kdv_haric);
    t.toplam = topla(t.toplam, b.tutarlar.toplam);
    if (b.belge_tipi === 'iade') t.iade = topla(t.iade, b.tutarlar.toplam === null ? null : -b.tutarlar.toplam);
    if (b.belge_tipi === 'fiyat_farki') t.fiyat_farki = topla(t.fiyat_farki, b.tutarlar.toplam);
    t.belgeler.push(belgeBaglantisi(b.kaynak, b.id));
  }
  const vergiNo = new Map(db.prepare('SELECT id, vergi_no FROM tedarikciler').all().map((t) => [t.id, t.vergi_no]));
  for (const c of cari.tedarikciler) {
    const t = tedarikciKovasi(vknAnahtari(vergiNo.get(c.tedarikci_id), c.firma_adi), c.firma_adi, c.para_birimi);
    t.odeme += kurus(c.odeme);
    t.kalan_borc += kurus(c.kapanis_borcu);
    t.tedarikci_id = c.tedarikci_id;
  }
  for (const x of teslim.eksik) {
    for (const t of tedarikciler.values()) if (t.anahtar === x.tedarikci && t.para_birimi === (fBilgi.get(x.id)?.para_birimi ?? 'TRY')) t.eksik_teslimat += 1;
  }
  const tedarikci = [...tedarikciler.values()].filter((t) => t.belge_adedi || t.odeme || t.kalan_borc)
    .map((t) => ({ ...t, kdv_haric: para(t.kdv_haric), toplam: para(t.toplam), iade: para(t.iade), fiyat_farki: para(t.fiyat_farki),
      odeme: para(t.odeme), kalan_borc: para(t.kalan_borc) }))
    .sort((a, b) => TR_SIRALA.compare(a.tedarikci, b.tedarikci) || a.para_birimi.localeCompare(b.para_birimi));

  // Toplama girmeyen belgeler: onaysız, iptal, tarihi ya da para birimi okunamayan, tutarı eksik cari hareket.
  const haric = [
    ...donem.onaysiz.map((b) => {
      const neden = b.durum === 'hata' ? 'okunamadi' : 'onaysiz';
      return { ...belgeBaglantisi('fatura', b.id), fatura_no: b.fatura_no, tedarikci_ad: b.tedarikci_ad, tarih: b.tarih,
        durum: b.durum, para_birimi: b.para_birimi, toplam: b.toplam, neden };
    }),
    ...[...donem.haric, ...donem.kapsam_disi].map((b) => ({ ...belgeBaglantisi(b.kaynak, b.id), fatura_no: b.fatura_no, tedarikci_ad: b.tedarikci_ad,
      tarih: b.tarih, durum: b.durum ?? null, para_birimi: b.para_birimi, toplam: b.toplam, neden: b.neden })),
    ...cari.haric.map((h) => ({ kaynak: 'cari_hareket', id: h.id, tarih: h.hareket_gunu, neden: 'cari_' + h.neden }))
  ];
  const nedenSay = (n) => haric.filter((h) => h.neden === n);
  const eksikTutar = genel.some((g) => g.toplam === null || g.kdv_haric === null || g.kdv === null);

  const f = [
    ['okunamayan', 'Okunamayan belgeler', 'yuksek', nedenSay('okunamadi')],
    ['onay_bekleyen', 'Onay bekleyen faturalar', 'yuksek', nedenSay('onaysiz')],
    ['eksik_teslimat', 'Eksik teslimatlar', 'yuksek', teslim.eksik],
    ['tekrarlanan', 'Tekrarlanan faturalar', 'yuksek', tekrarlananlar(subeId, { bas, bit })],
    ['eksik_tutar', 'Tutarı ya da vergisi eksik belgeler', 'yuksek', eksikTutar ? [{ not: 'Para birimi toplamlarından en az biri hesaplanamadı.' }] : []],
    ['ekstre_farki', 'Açık depo ekstresi farkları', 'yuksek', e._acik_uyusmazlik.map((u) => ({ id: u.id, tedarikci: u.tedarikci, kategori: u.kategori, durum: u.durum }))],
    ['eksik_kampanya', 'Eksik kampanya ve mal fazlası', 'orta', kampanya.belgeler.filter((x) => Number(x.kesin_kayip) > 0)
      .map((x) => ({ ...belgeBaglantisi('fatura', x.fatura_id), fatura_no: x.fatura_no, kesin_kayip: x.kesin_kayip }))],
    ['odenmemis', 'Ödenmemiş faturalar', 'orta', vade.odenmemis],
    ['yaklasan_vade', `Önümüzdeki ${YAKLASAN_GUN} gün içindeki vadeler`, 'orta', vade.yaklasanlar],
    ['stoga_aktarilmamis', 'Stoğa aktarılmamış faturalar', 'orta', teslim.aktarilmamis],
    ['eslesmeyen_urun', 'Kataloğa eşleşmeyen ürün satırları', 'orta', urun.eslesmeyen],
    ['olagan_disi_maliyet', 'Olağan dışı maliyet değişimleri', 'orta', urun.olagan_disi],
    ['haric_belge', 'Tarihi ya da para birimi okunamayan kayıtlar', 'dusuk', haric.filter((h) => !['onaysiz', 'okunamadi'].includes(h.neden) && !KAPSAM_DISI.has(h.neden))]
  ].map(([kod, baslik, onem, kayitlar]) => ({ kod, baslik, onem, adet: kayitlar.length, kayitlar }));
  const desteklenmeyen = [
    { kod: 'fiyat_uyusmazligi', baslik: 'Fiyat uyuşmazlıkları', neden: 'Satır bazında teklif ya da sipariş fiyatı kaydı yok; olağan dışı maliyet değişimleri ayrıca listelenir.' },
    { kod: 'ek_masraf', baslik: 'Toplam ek masraf', neden: 'Belgelerde ayrı ek masraf alanı saklanmıyor.' }
  ];

  const acikUyusmazlik = e._acik_uyusmazlik.length;
  delete e._acik_uyusmazlik;
  const durum = donem.kontrol_bekliyor || cari.kontrol_bekliyor || acikUyusmazlik > 0 || haric.some((h) => !KAPSAM_DISI.has(h.neden)) ? 'kontrol_bekliyor' : 'kesin';
  const rapor = {
    sozlesme: SOZLESME,
    sube_id: subeId,
    donem: { bas, bit, ay, suzgec, referans_gun: refGun, alis_donemi: 'belge_tarihi', islem_donemi: 'yerel_kayit_gunu' },
    durum,
    a_genel: genel,
    b_urun: { ...urun.ozet, en_cok_alinan: urun.en_cok_alinan, en_yuksek_tutarli: urun.en_yuksek_tutarli, en_pahali: urun.en_pahali,
      en_cok_zamlanan: urun.en_cok_zamlanan, en_cok_dusen: urun.en_cok_dusen, ilk_kez_alinanlar: urun.ilk_kez_alinanlar,
      esik_yuzde: urun.esik_yuzde, gecmis_uyarisi: urun.gecmis_uyarisi },
    c_tedarikci: tedarikci,
    d_kdv: kdv,
    e_islemler: e,
    f_kontrol: f,
    desteklenmeyen,
    haric_belgeler: haric,
    belge_kimlikleri: dahil.map((b) => ({ kaynak: b.kaynak, id: b.id, belge_tipi: b.belge_tipi, para_birimi: b.para_birimi,
      toplam: para(b.tutarlar.toplam), fatura_no: bilgi(b).fatura_no ?? null, yukleme_gunu: bilgi(b).yukleme_gunu ?? null })),
    degisim: ay ? degisimOzeti(subeId, ay) : null,
    fatura_listesi: faturaListesi(dahil, bilgi)
  };
  // Ay raporu arşivlenir, satırları da taşır. Uzun aralıkların satırları ekranı şişirmesin diye yalnız dışa aktarımda okunur.
  if (ay) rapor.fatura_satirlari = faturaSatirlari(rapor.fatura_listesi);
  if (ay && !dahil.length) rapor.onceki_ay = oncekiAyOzeti(subeId, ay);
  rapor.yonetici_ozeti = yoneticiOzeti(rapor);
  return rapor;
}

function degisimOzeti(subeId, ay) {
  const d = ayDegisimi(subeId, ay);
  if (d.hata) return null;
  return {
    onceki_ay: d.onceki_ay,
    para_birimleri: d.para_birimleri.map((p) => ({ para_birimi: p.para_birimi, onceki_toplam: p.onceki_toplam, guncel_toplam: p.guncel_toplam,
      hesaplanabilir: p.hesaplanabilir, toplam_fark: p.toplam_fark, degisim_yuzde: p.degisim_yuzde,
      bilesenler: (p.bilesenler || []).filter((b) => b.tutar !== 0).map(({ kod, ad, tutar }) => ({ kod, ad, tutar })) })),
    toplam_harcama: d.toplam_harcama
  };
}

// Şartname 23: yönetici özeti yalnız rapor nesnesindeki doğrulanmış değerlerden kurulur; sabit örnek rakam yoktur.
function yoneticiOzeti(r) {
  const maddeler = [];
  const sorular = {};
  const tedarikciSayisi = new Set(r.c_tedarikci.filter((t) => t.belge_adedi > 0).map((t) => t.anahtar)).size;
  const alislar = r.a_genel.filter((g) => g.belge_adedi > 0);
  sorular.ne_oldu = alislar.length
    ? `${tedarikciSayisi} tedarikçiden ${alislar.reduce((t, g) => t + g.belge_adedi, 0)} kesinleşmiş belge işlendi.`
    : 'Bu dönemde kesinleşmiş alış belgesi yok.';
  maddeler.push(sorular.ne_oldu);
  sorular.ne_satin_alindi = r.b_urun.farkli_urun
    ? `${r.b_urun.farkli_urun} farklı ürün satın alındı.` + (r.b_urun.toplam_ucretli_adet === null ? ' Adedi okunamayan satır var.'
      : ` Ücretli ${sayiMetni(r.b_urun.toplam_ucretli_adet)}, bedelsiz ${sayiMetni(r.b_urun.toplam_bedelsiz_adet)} adet.`)
    : null;
  if (sorular.ne_satin_alindi) maddeler.push(sorular.ne_satin_alindi);
  for (const g of alislar) {
    maddeler.push(g.toplam === null
      ? `${g.para_birimi} belgelerinden en az birinin tutarı eksik; KDV dahil net alış hesaplanamadı.`
      : `KDV dahil kesinleşmiş net alış ${tlMetni(g.toplam, g.para_birimi)} (KDV hariç ${g.kdv_haric === null ? 'hesaplanamadı' : tlMetni(g.kdv_haric, g.para_birimi)}).`);
  }
  const odemeler = r.a_genel.filter((g) => g.odeme);
  sorular.odeme = odemeler.length ? odemeler.map((g) => `${tlMetni(g.odeme, g.para_birimi)} ödeme yapıldı.`).join(' ') : 'Bu dönemde tedarikçi ödemesi kaydı yok.';
  maddeler.push(sorular.odeme);
  const borclar = r.a_genel.filter((g) => g.donem_sonu_borc);
  sorular.kalan_borc = borclar.length ? borclar.map((g) => `Dönem sonu borcu ${tlMetni(g.donem_sonu_borc, g.para_birimi)}.`).join(' ') : 'Dönem sonunda tedarikçi borcu yok.';
  maddeler.push(sorular.kalan_borc);
  sorular.degisim = null;
  for (const p of r.degisim?.para_birimleri ?? []) {
    if (!p.hesaplanabilir) { sorular.degisim = 'Dönemlerden birinde tutarı eksik belge olduğu için geçen ayla fark hesaplanmadı.'; break; }
    const yon = p.toplam_fark > 0 ? 'artış' : p.toplam_fark < 0 ? 'azalış' : 'değişim yok';
    sorular.degisim = p.toplam_fark === 0 ? `Net alış geçen ayla aynı (${p.para_birimi}).`
      : `Geçen aya göre net alışta ${tlMetni(Math.abs(p.toplam_fark), p.para_birimi)} ${yon}` +
        (p.degisim_yuzde === null ? '.' : ` (%${Math.abs(p.degisim_yuzde).toLocaleString('tr-TR', { maximumFractionDigits: 2 })}).`);
    break;
  }
  if (sorular.degisim) maddeler.push(sorular.degisim);
  const zam = r.b_urun.en_cok_zamlanan;
  sorular.artan_maliyetler = zam.length ? `${zam.length} ürünün alış maliyeti arttı; en yüksek artış ${zam[0].ad} ürününde.` : null;
  if (sorular.artan_maliyetler) maddeler.push(sorular.artan_maliyetler);
  const sorunlar = r.f_kontrol.filter((x) => x.adet > 0 && x.kod !== 'odenmemis' && x.kod !== 'yaklasan_vade');
  sorular.sorunlar = sorunlar.length ? sorunlar.map((x) => `${x.baslik}: ${x.adet}`).join(' · ') : 'Kontrol bekleyen sorun yok.';
  maddeler.push(sorular.sorunlar);
  sorular.cozulenler = r.e_islemler.cozulen_uyusmazlik ? `${r.e_islemler.cozulen_uyusmazlik} depo ekstresi uyuşmazlığı çözüldü.` : null;
  if (sorular.cozulenler) maddeler.push(sorular.cozulenler);
  const yaklasan = r.a_genel.filter((g) => g.yaklasan_odeme);
  sorular.dikkat = yaklasan.length
    ? yaklasan.map((g) => `${YAKLASAN_GUN} gün içinde ${tlMetni(g.yaklasan_odeme, g.para_birimi)} ödeme vadesi var.`).join(' ')
    : null;
  if (sorular.dikkat) maddeler.push(sorular.dikkat);
  const oncelikler = r.f_kontrol.filter((x) => x.adet > 0)
    .sort((a, b) => ONEM[a.onem] - ONEM[b.onem] || b.adet - a.adet || a.kod.localeCompare(b.kod))
    .map(({ kod, baslik, onem, adet }) => ({ kod, baslik, onem, adet }));
  return { durum_metni: r.durum === 'kesin' ? 'Kesin' : 'Kontrol bekliyor', maddeler, sorular, oncelikler };
}

// İşçide çalışır (agirIs 'alisRaporu'): salt okunur tek anlık görüntüden üretilir.
function agirIs(_baglanti, veri) {
  return alisRaporu(veri.subeId, veri);
}

// ---------------------------------------------------------------------------------------------
// Arşiv sürümleri: tablo ve kuyruk db.js'te; sürüm satırı UPDATE ile değiştirilemez (tetikleyici).

const ozetle = (metin) => createHash('sha256').update(metin).digest('hex');
const DURUM_ALANLARI = ['belge_adedi', 'kdv_haric', 'kdv', 'toplam', 'iade', 'fiyat_farki', 'odeme', 'donem_basi_borc', 'donem_sonu_borc', 'genel_gider'];
const ALAN_ADLARI = { belge_adedi: 'Belge sayısı', kdv_haric: 'KDV hariç net alış', kdv: 'KDV', toplam: 'KDV dahil net alış', iade: 'İade',
  fiyat_farki: 'Fiyat farkı', odeme: 'Ödeme', donem_basi_borc: 'Dönem başı borcu', donem_sonu_borc: 'Dönem sonu borcu', genel_gider: 'Genel gider' };

// İki rapor arasındaki fark: eklenen/çıkan/tutarı değişen belgeler ve A bölümündeki kuruş farkları.
function farkHesapla(eski, yeni) {
  const harita = (r) => new Map((r.belge_kimlikleri || []).map((b) => [`${b.kaynak}:${b.id}`, b]));
  const a = harita(eski);
  const b = harita(yeni);
  const eklenen = [...b.values()].filter((x) => !a.has(`${x.kaynak}:${x.id}`));
  const cikarilan = [...a.values()].filter((x) => !b.has(`${x.kaynak}:${x.id}`));
  const tutariDegisen = [...b.values()].filter((x) => a.has(`${x.kaynak}:${x.id}`) && a.get(`${x.kaynak}:${x.id}`).toplam !== x.toplam)
    .map((x) => ({ kaynak: x.kaynak, id: x.id, fatura_no: x.fatura_no, onceki: a.get(`${x.kaynak}:${x.id}`).toplam, yeni: x.toplam }));
  const degisenTutarlar = [];
  const kodlar = [...new Set([...eski.a_genel, ...yeni.a_genel].map((g) => g.para_birimi))].sort();
  for (const kod of kodlar) {
    const g1 = eski.a_genel.find((g) => g.para_birimi === kod) || {};
    const g2 = yeni.a_genel.find((g) => g.para_birimi === kod) || {};
    for (const alan of DURUM_ALANLARI) {
      const o = g1[alan] ?? 0;
      const y = g2[alan] ?? 0;
      if (o === y) continue;
      const fark = alan === 'belge_adedi' ? (o === null || y === null ? null : y - o)
        : o === null || y === null ? null : para(kurus(y) - kurus(o));
      degisenTutarlar.push({ para_birimi: kod, alan, ad: ALAN_ADLARI[alan], onceki: o, yeni: y, fark });
    }
  }
  const durumDegisti = eski.durum !== yeni.durum ? { onceki: eski.durum, yeni: yeni.durum } : null;
  const haricOnceki = (eski.haric_belgeler || []).length;
  const haricYeni = (yeni.haric_belgeler || []).length;
  const neden = eklenen.length ? 'sonradan_eklenen_belge' : cikarilan.length ? 'belge_cikarildi'
    : tutariDegisen.length || degisenTutarlar.length ? 'tutar_degisti' : durumDegisti || haricOnceki !== haricYeni ? 'kontrol_durumu_degisti' : 'veri_guncellendi';
  const parcalar = [];
  if (eklenen.length) parcalar.push(`${eklenen.length} belge sonradan eklendi`);
  if (cikarilan.length) parcalar.push(`${cikarilan.length} belge toplamdan çıktı`);
  if (tutariDegisen.length) parcalar.push(`${tutariDegisen.length} belgenin tutarı değişti`);
  for (const d of degisenTutarlar.filter((x) => x.alan === 'toplam')) {
    parcalar.push(`${d.ad} ${d.onceki === null ? 'hesaplanamadı' : tlMetni(d.onceki, d.para_birimi)} → ${d.yeni === null ? 'hesaplanamadı' : tlMetni(d.yeni, d.para_birimi)}`);
  }
  if (durumDegisti) parcalar.push(`Durum: ${durumDegisti.onceki === 'kesin' ? 'Kesin' : 'Kontrol bekliyor'} → ${durumDegisti.yeni === 'kesin' ? 'Kesin' : 'Kontrol bekliyor'}`);
  if (haricOnceki !== haricYeni) parcalar.push(`Toplama girmeyen belge ${haricOnceki} → ${haricYeni}`);
  return { neden, metin: parcalar.join('; ') || 'Rapor ayrıntıları güncellendi.', eklenen_belgeler: eklenen, cikarilan_belgeler: cikarilan,
    tutari_degisen_belgeler: tutariDegisen, degisen_tutarlar: degisenTutarlar, durum: durumDegisti,
    haric_belge: haricOnceki !== haricYeni ? { onceki: haricOnceki, yeni: haricYeni } : null };
}

function islem(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const sonuc = fn();
    db.exec('COMMIT');
    return sonuc;
  } catch (hata) {
    db.exec('ROLLBACK');
    throw hata;
  }
}

function kuyrugaEkle(subeId, ay) {
  db.prepare(`INSERT INTO alis_rapor_kuyrugu (sube_id, ay) VALUES (?, ?)
    ON CONFLICT (sube_id, ay) DO UPDATE SET degisim = degisim + 1`).run(subeId, ay);
}

const kuyrukDegisimi = (subeId, ay) => db.prepare('SELECT degisim FROM alis_rapor_kuyrugu WHERE sube_id = ? AND ay = ?').get(subeId, ay)?.degisim ?? null;

// Hesap kuyruk satırı okunduktan sonra başlar. Arada veri değiştiyse (degisim arttıysa) sonuç bayattır,
// yazılmaz ve satır sonraki turda yeniden hesaplanır. Aynı özet yeni sürüm açmaz.
function surumKaydet(subeId, ay, veri, { degisim = null, kullaniciId = null, aciklama = null, elle = false } = {}) {
  const json = JSON.stringify(veri);
  const ozet = ozetle(json);
  return islem(() => {
    if (degisim !== null) {
      if (kuyrukDegisimi(subeId, ay) !== degisim) return { durum: 'bayat' };
      db.prepare('DELETE FROM alis_rapor_kuyrugu WHERE sube_id = ? AND ay = ? AND degisim = ?').run(subeId, ay, degisim);
    }
    const son = db.prepare(`SELECT surum, ozet, veri FROM alis_rapor_surumleri WHERE sube_id = ? AND ay = ?
      ORDER BY surum DESC LIMIT 1`).get(subeId, ay);
    if (son && son.ozet === ozet) return { durum: 'ayni', surum: son.surum };
    const fark = son ? farkHesapla(JSON.parse(son.veri), veri) : null;
    const neden = !son ? 'ilk_kapanis' : elle ? 'elle_duzeltme' : fark.neden;
    const metin = [aciklama, fark?.metin].filter(Boolean).join(' · ') || null;
    const surum = (son?.surum ?? 0) + 1;
    db.prepare(`INSERT INTO alis_rapor_surumleri (sube_id, ay, surum, durum, neden, aciklama, kullanici_id, ozet, veri, fark)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(subeId, ay, surum, veri.durum, neden, metin, kullaniciId, ozet, json, fark ? JSON.stringify(fark) : null);
    return { durum: 'yeni', surum, neden, ilk: !son };
  });
}

// Kapanmamış ayların ve uygulamanın kapalı olduğu sürede kapanan ayların eksik kayıtlarını kuyruğa ekler.
function eksikAylariKuyrukla(simdiAy, subeId = null) {
  const sonAy = ayKaydir(simdiAy, -1);
  const altAy = ayKaydir(simdiAy, -ARSIV_GERIYE_AY);
  const subeler = subeId ? [{ id: subeId }] : db.prepare('SELECT id FROM subeler ORDER BY id').all();
  for (const { id } of subeler) {
    const ilk = db.prepare(`SELECT MIN(ay) AS ay FROM (
        SELECT substr(MIN(tarih), 1, 7) AS ay FROM faturalar WHERE sube_id = ? AND tarih >= '2000-01-01'
        UNION ALL SELECT substr(MIN(tarih), 1, 7) FROM mal_kabulleri WHERE sube_id = ? AND tarih >= '2000-01-01'
        UNION ALL SELECT substr(MIN(tarih), 1, 7) FROM tedarikci_hareketleri WHERE sube_id = ? AND tarih >= '2000-01-01')`)
      .get(id, id, id).ay;
    if (!ilk || !AY_DESENI.test(ilk)) continue;
    const arsivli = new Set(db.prepare('SELECT DISTINCT ay FROM alis_rapor_surumleri WHERE sube_id = ?').all(id).map((r) => r.ay));
    const ekle = db.prepare('INSERT INTO alis_rapor_kuyrugu (sube_id, ay) VALUES (?, ?) ON CONFLICT (sube_id, ay) DO NOTHING');
    for (let ay = ilk > altAy ? ilk : altAy; ay <= sonAy; ay = ayKaydir(ay, 1)) {
      if (!arsivli.has(ay)) ekle.run(id, ay);
    }
  }
}

async function varsayilanHesapla(subeId, ay) {
  const { bas, bit } = ayAraligi(ay);
  return require('./agirIs').calistir('alisRaporu', { subeId, bas, bit, ay, suzgec: 'ay', bugun: bit });
}

let isleniyor = null;

// Kapanış kuyruğunu işler. Aynı süreçte tek işleyici çalışır; ikinci çağrı ilkini bekleyip boş döner.
// Döner: yeni oluşan sürümler (bildirim olayları). Aynı ay ve aynı veri ikinci kez olay üretmez.
async function kapanisKuyrugunuIsle({ simdiAy = oAy(), subeId = null, sinir = 12, hesapla = varsayilanHesapla } = {}) {
  if (isleniyor) {
    await isleniyor.catch(() => {});
    return [];
  }
  isleniyor = (async () => {
    eksikAylariKuyrukla(simdiAy, subeId);
    // Süren ay canlı önizlenir; kapanınca eksik ay olarak kuyruğa girer.
    db.prepare(`DELETE FROM alis_rapor_kuyrugu WHERE ay >= ?${subeId ? ' AND sube_id = ?' : ''}`).run(...(subeId ? [simdiAy, subeId] : [simdiAy]));
    const satirlar = db.prepare(`SELECT sube_id, ay, degisim FROM alis_rapor_kuyrugu WHERE ay < ?${subeId ? ' AND sube_id = ?' : ''}
      ORDER BY ay, sube_id LIMIT ?`).all(...(subeId ? [simdiAy, subeId, sinir] : [simdiAy, sinir]));
    const olaylar = [];
    for (const s of satirlar) {
      if (bakimda()) break; // geri yükleme bekliyor: kalan aylar kuyrukta durur
      let veri;
      try {
        veri = await hesapla(s.sube_id, s.ay);
      } catch (hata) {
        console.error('Ay sonu alış raporu hesaplanamadı:', s.ay, hata?.message);
        continue;
      }
      const sonuc = surumKaydet(s.sube_id, s.ay, veri, { degisim: s.degisim });
      if (sonuc.durum !== 'yeni') continue;
      olaylar.push({ sube_id: s.sube_id, ay: s.ay, surum: sonuc.surum, neden: sonuc.neden, durum: veri.durum });
      // Borç ve "ilk kez alınan" sonraki aylara taşınır; arşivli sonraki ay yeniden denetlenir.
      const sonraki = ayKaydir(s.ay, 1);
      if (sonraki < simdiAy && db.prepare('SELECT 1 FROM alis_rapor_surumleri WHERE sube_id = ? AND ay = ? LIMIT 1').get(s.sube_id, sonraki)) {
        kuyrugaEkle(s.sube_id, sonraki);
      }
    }
    return olaylar;
  })();
  try {
    return await isleniyor;
  } finally {
    isleniyor = null;
  }
}

// Kullanıcının istediği yeniden hesap: değişiklik varsa gerekçesiyle yeni sürüm, yoksa mevcut sürüm kalır.
async function elleYenidenHesapla(subeId, ay, { kullaniciId, aciklama, hesapla = varsayilanHesapla }) {
  kuyrugaEkle(subeId, ay);
  const degisim = kuyrukDegisimi(subeId, ay);
  const veri = await hesapla(subeId, ay);
  const sonuc = surumKaydet(subeId, ay, veri, { degisim, kullaniciId, aciklama, elle: true });
  if (sonuc.durum === 'bayat') return { durum: 'bayat' };
  return sonuc;
}

const METAALANLARI = 'id, ay, surum, durum, neden, aciklama, kullanici_id, ozet, olusturma';
function surumMeta(s) {
  if (!s) return null;
  const { bit } = ayAraligi(s.ay);
  const kayitGunu = utcGun(s.olusturma);
  return { ...s, fark: s.fark ? JSON.parse(s.fark) : null, gec_kapanis: s.surum === 1 && kayitGunu !== null && kayitGunu > gunEkle(bit, 7) };
}

function sonSurum(subeId, ay) {
  const s = db.prepare(`SELECT ${METAALANLARI}, veri FROM alis_rapor_surumleri WHERE sube_id = ? AND ay = ? ORDER BY surum DESC LIMIT 1`).get(subeId, ay);
  if (!s) return null;
  const { veri, ...meta } = s;
  return { meta: surumMeta(meta), veri: JSON.parse(veri) };
}

function surumGetir(subeId, ay, surum) {
  const s = db.prepare(`SELECT ${METAALANLARI}, fark, veri FROM alis_rapor_surumleri WHERE sube_id = ? AND ay = ? AND surum = ?`).get(subeId, ay, surum);
  if (!s) return null;
  const { veri, ...meta } = s;
  return { meta: surumMeta(meta), veri: JSON.parse(veri) };
}

function surumleriListele(subeId, ay) {
  return db.prepare(`SELECT ${METAALANLARI}, fark FROM alis_rapor_surumleri WHERE sube_id = ? AND ay = ? ORDER BY surum`).all(subeId, ay).map(surumMeta);
}

function arsivListesi(subeId) {
  const aylar = db.prepare(`SELECT ${METAALANLARI.split(', ').map((a) => 's.' + a).join(', ')}, NULL AS fark,
      (SELECT COUNT(*) FROM alis_rapor_surumleri x WHERE x.sube_id = s.sube_id AND x.ay = s.ay) AS surum_sayisi
    FROM alis_rapor_surumleri s WHERE s.sube_id = ? AND s.surum = (SELECT MAX(surum) FROM alis_rapor_surumleri x WHERE x.sube_id = s.sube_id AND x.ay = s.ay)
    ORDER BY s.ay DESC LIMIT 60`).all(subeId).map(surumMeta);
  const bekleyen = db.prepare('SELECT ay FROM alis_rapor_kuyrugu WHERE sube_id = ? AND ay < ? ORDER BY ay').all(subeId, oAy()).map((r) => r.ay);
  return { aylar, bekleyen };
}

const kuyruktaMi = (subeId, ay) => kuyrukDegisimi(subeId, ay) !== null;

function kapanisZamanlayicisiBaslat() {
  if (process.env.ECZAM_DEMO === '1') return null;
  const tik = () => arkaIs(() => kapanisKuyrugunuIsle()).catch((hata) => console.error('Ay sonu alış arşivi işlenemedi:', hata?.message));
  // Açılışı bekletmez: ilk tur sunucu açıldıktan bir dakika sonra, sonra her on dakikada bir.
  setTimeout(tik, 60_000).unref();
  const t = setInterval(tik, 10 * 60_000);
  t.unref();
  return t;
}

module.exports = {
  SOZLESME, donemCoz, alisRaporu, faturaSatirlari, yoneticiOzeti, agirIs, farkHesapla, surumKaydet, kuyrugaEkle, eksikAylariKuyrukla,
  kapanisKuyrugunuIsle, elleYenidenHesapla, sonSurum, surumGetir, surumleriListele, arsivListesi, kuyruktaMi,
  kapanisZamanlayicisiBaslat, oAy, ayKaydir
};
