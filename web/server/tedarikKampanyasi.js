'use strict';

// Tedarikci (depo) kampanya kosullari: satis kampanyalarindan (kampanyalar tablosu) ayri tutulur.
// Kosul turleri: MF (10+2 gibi), yuzdesel iskonto ve belirli tutar uzeri indirim. Her kosul tarihli,
// tedarikciye ve istege bagli olarak urunlere baglidir. Fatura gelince gecerli kosulla karsilastirilir.
// Yalnizca sozlesmeyle dogrulanan kosul kesin kayip uretir; dogrulanmamis kosulun farki "olasi" kalir.
const { db } = require('./db');
const { kurus, para, satirMaliyeti, adetOlcekle, bolYuvarla } = require('./faturaMaliyet');
const { belgeTuruOku } = require('./faturaHareketi');
const { gecerliGun } = require('./zaman');

const KAMPANYA_TURLERI = ['mf', 'yuzde_iskonto', 'tutar_ustu_indirim'];
const DOGRULAMA = ['dogrulanmadi', 'sozlesme'];
const EN_FAZLA_URUN = 500;
// Tedarikci kampanya uyumu gostergesi icin en az bu kadar dogrulanmis kosul satiri gerekir
const UYUM_ASGARI_SATIR = 3;
const ADET_BIR = adetOlcekle(1);
const YUZDE_OLCEK = ADET_BIR * 100n;

const duzNesneMi = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const tl = (k) => para(k).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const adetMetni = (n) => Number(n).toLocaleString('tr-TR', { maximumFractionDigits: 4 });
const vknTemizle = (v) => String(v ?? '').replace(/\D/g, '');

function metinOku(v, sinir) {
  if (v === undefined || v === null || v === '') return { deger: null };
  if (typeof v !== 'string' || v.trim().length > sinir) return { hata: true };
  return { deger: v.trim() || null };
}

function tamSayiOku(v) {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v;
  return Number.isInteger(n) && n > 0 && n <= 100000 ? n : null;
}

// Girdi dogrulama. mevcut verilirse gonderilmeyen alanlar mevcut degerden alinir (PUT).
function kampanyaHazirla(girdi, mevcut = null) {
  if (!duzNesneMi(girdi)) return { hata: 'Geçersiz istek gövdesi' };
  const al = (alan) => (girdi[alan] !== undefined ? girdi[alan] : mevcut ? mevcut[alan] : undefined);
  const tedarikciId = Number(al('tedarikci_id'));
  if (!Number.isInteger(tedarikciId) || tedarikciId <= 0) return { hata: 'Tedarikçi seçin' };
  const ad = metinOku(al('ad'), 200);
  if (ad.hata || !ad.deger) return { hata: 'Kampanya adı zorunludur (en fazla 200 karakter)' };
  const tur = al('tur');
  if (!KAMPANYA_TURLERI.includes(tur)) return { hata: 'Kampanya türü mf, yuzde_iskonto ya da tutar_ustu_indirim olmalı' };
  const baslangic = al('baslangic');
  const bitis = al('bitis');
  if (typeof baslangic !== 'string' || !gecerliGun(baslangic) || typeof bitis !== 'string' || !gecerliGun(bitis)) {
    return { hata: 'Başlangıç ve bitiş tarihi YYYY-AA-GG biçiminde gerçek bir gün olmalı' };
  }
  if (bitis < baslangic) return { hata: 'Bitiş tarihi başlangıçtan önce olamaz' };
  const k = { tedarikci_id: tedarikciId, ad: ad.deger, tur, baslangic, bitis, baz_adet: null, mf_adet: null, iskonto_orani: null, esik_kurus: null, indirim_kurus: null };
  if (tur === 'mf') {
    k.baz_adet = tamSayiOku(al('baz_adet'));
    k.mf_adet = tamSayiOku(al('mf_adet'));
    if (!k.baz_adet || !k.mf_adet) return { hata: 'MF kampanyasında ücretli adet ve bedelsiz adet pozitif tam sayı olmalı (ör. 10+2)' };
  } else if (tur === 'yuzde_iskonto') {
    const o = al('iskonto_orani');
    const oran = typeof o === 'number' || (typeof o === 'string' && o.trim()) ? Number(o) : NaN;
    if (!Number.isFinite(oran) || oran <= 0 || oran >= 100) return { hata: 'İskonto oranı 0 ile 100 arasında olmalı' };
    k.iskonto_orani = Math.round(oran * 10000) / 10000;
  } else {
    const esik = girdi.esik_tutar !== undefined ? kurus(girdi.esik_tutar) : mevcut ? BigInt(mevcut.esik_kurus ?? 0) : null;
    const indirim = girdi.indirim_tutari !== undefined ? kurus(girdi.indirim_tutari) : mevcut ? BigInt(mevcut.indirim_kurus ?? 0) : null;
    if (esik === null || indirim === null || esik <= 0n || indirim <= 0n || esik > 100000000000n || indirim >= esik) {
      return { hata: 'Tutar eşiği ve indirim tutarı pozitif olmalı; indirim eşikten küçük olmalı' };
    }
    k.esik_kurus = Number(esik);
    k.indirim_kurus = Number(indirim);
  }
  const dogrulama = al('dogrulama') ?? 'dogrulanmadi';
  if (!DOGRULAMA.includes(dogrulama)) return { hata: 'Doğrulama dogrulanmadi ya da sozlesme olmalı' };
  const belge = metinOku(al('dogrulama_belgesi'), 300);
  if (belge.hata) return { hata: 'Sözleşme bilgisi en fazla 300 karakter olmalı' };
  if (dogrulama === 'sozlesme' && !belge.deger) return { hata: 'Sözleşmeyle doğrulanan kampanyada sözleşme ya da yazı bilgisi zorunludur' };
  const notlar = metinOku(al('notlar'), 1000);
  if (notlar.hata) return { hata: 'Not en fazla 1000 karakter olmalı' };
  Object.assign(k, { dogrulama, dogrulama_belgesi: belge.deger, notlar: notlar.deger });

  let urunler = null;
  if (girdi.urunler !== undefined) {
    if (!Array.isArray(girdi.urunler) || girdi.urunler.length > EN_FAZLA_URUN) return { hata: 'Ürün listesi geçersiz' };
    urunler = [];
    for (const u of girdi.urunler) {
      if (!duzNesneMi(u)) return { hata: 'Ürün listesi geçersiz' };
      const ilacId = u.ilac_id === undefined || u.ilac_id === null || u.ilac_id === '' ? null : Number(u.ilac_id);
      if (ilacId !== null && !(Number.isInteger(ilacId) && ilacId > 0)) return { hata: 'Ürün kimliği geçersiz' };
      const barkod = u.barkod === undefined || u.barkod === null || u.barkod === '' ? null : String(u.barkod).trim();
      if (barkod !== null && !/^[0-9A-Za-z]{4,40}$/.test(barkod)) return { hata: 'Ürün barkodu geçersiz' };
      if (ilacId === null && barkod === null) return { hata: 'Her ürün için katalog ürünü ya da barkod verin' };
      urunler.push({ ilac_id: ilacId, barkod });
    }
  }
  if (tur === 'mf' && (urunler !== null ? !urunler.length : !mevcut)) return { hata: 'MF kampanyası en az bir ürüne bağlı olmalı' };
  return { kampanya: k, urunler };
}

// İstek bağlamındaki bağlantıyı kullan; uygulama açılırken hazırlanan sorgu başka bağlantıda kalabilir.
const urunleriOku = (id) => db.prepare('SELECT ilac_id, barkod FROM tedarik_kampanya_urunleri WHERE kampanya_id = ? ORDER BY id').all(id);

function kampanyaGorunumu(k) {
  if (!k) return null;
  return {
    ...k,
    esik_tutar: k.esik_kurus === null ? null : para(BigInt(k.esik_kurus)),
    indirim_tutari: k.indirim_kurus === null ? null : para(BigInt(k.indirim_kurus)),
    kosul: kosulMetni(k),
    urunler: urunleriOku(k.id)
  };
}

function kosulMetni(k) {
  if (k.tur === 'mf') return `${k.baz_adet}+${k.mf_adet}`;
  if (k.tur === 'yuzde_iskonto') return `%${Number(k.iskonto_orani).toLocaleString('tr-TR')} iskonto`;
  return `${tl(BigInt(k.esik_kurus))} TL üzeri ${tl(BigInt(k.indirim_kurus))} TL indirim`;
}

function kampanyaGetir(id, subeId) {
  return kampanyaGorunumu(db.prepare('SELECT * FROM tedarik_kampanyalari WHERE id = ? AND sube_id = ?').get(id, subeId));
}

function kampanyalariListele(subeId, { tedarikciId = null, tarih = null, tumu = false } = {}) {
  let sql = 'SELECT * FROM tedarik_kampanyalari WHERE sube_id = ?';
  const p = [subeId];
  if (tedarikciId) { sql += ' AND tedarikci_id = ?'; p.push(tedarikciId); }
  if (tarih) { sql += ' AND baslangic <= ? AND bitis >= ?'; p.push(tarih, tarih); }
  if (!tumu) sql += ' AND aktif = 1';
  sql += ' ORDER BY baslangic DESC, id DESC LIMIT 500';
  return db.prepare(sql).all(...p).map(kampanyaGorunumu);
}

function urunleriYaz(kampanyaId, urunler) {
  if (urunler === null) return;
  db.prepare('DELETE FROM tedarik_kampanya_urunleri WHERE kampanya_id = ?').run(kampanyaId);
  const ekle = db.prepare('INSERT INTO tedarik_kampanya_urunleri (kampanya_id, ilac_id, barkod) VALUES (?, ?, ?)');
  for (const u of urunler) ekle.run(kampanyaId, u.ilac_id, u.barkod);
}

function islem(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const sonuc = fn();
    db.exec('COMMIT');
    return sonuc;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  }
}

function urunlerGecerliMi(urunler) {
  if (!urunler) return true;
  const ilacVar = db.prepare('SELECT 1 FROM ilaclar WHERE id = ?');
  return urunler.every((u) => u.ilac_id === null || ilacVar.get(u.ilac_id));
}

function kampanyaEkle(subeId, kullaniciId, { kampanya: k, urunler }) {
  return islem(() => {
    const { lastInsertRowid: id } = db.prepare(`INSERT INTO tedarik_kampanyalari
      (sube_id, tedarikci_id, ad, tur, baz_adet, mf_adet, iskonto_orani, esik_kurus, indirim_kurus, baslangic, bitis,
       dogrulama, dogrulama_belgesi, dogrulayan_kullanici_id, dogrulama_zamani, notlar, kullanici_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${k.dogrulama === 'sozlesme' ? "datetime('now')" : 'NULL'}, ?, ?)`)
      .run(subeId, k.tedarikci_id, k.ad, k.tur, k.baz_adet, k.mf_adet, k.iskonto_orani, k.esik_kurus, k.indirim_kurus, k.baslangic, k.bitis,
        k.dogrulama, k.dogrulama_belgesi, k.dogrulama === 'sozlesme' ? kullaniciId : null, k.notlar, kullaniciId);
    urunleriYaz(id, urunler ?? []);
    return Number(id);
  });
}

function kampanyaGuncelle(mevcut, kullaniciId, { kampanya: k, urunler }) {
  return islem(() => {
    const dogrulamaDegisti = k.dogrulama !== mevcut.dogrulama || k.dogrulama_belgesi !== mevcut.dogrulama_belgesi;
    const sonuc = db.prepare(`UPDATE tedarik_kampanyalari SET tedarikci_id = ?, ad = ?, tur = ?, baz_adet = ?, mf_adet = ?, iskonto_orani = ?,
        esik_kurus = ?, indirim_kurus = ?, baslangic = ?, bitis = ?, dogrulama = ?, dogrulama_belgesi = ?,
        dogrulayan_kullanici_id = CASE WHEN ? THEN ? ELSE dogrulayan_kullanici_id END,
        dogrulama_zamani = CASE WHEN ? THEN ? ELSE dogrulama_zamani END,
        notlar = ?, revizyon = revizyon + 1, guncelleme = datetime('now')
      WHERE id = ? AND revizyon = ?`)
      .run(k.tedarikci_id, k.ad, k.tur, k.baz_adet, k.mf_adet, k.iskonto_orani, k.esik_kurus, k.indirim_kurus, k.baslangic, k.bitis,
        k.dogrulama, k.dogrulama_belgesi,
        dogrulamaDegisti ? 1 : 0, k.dogrulama === 'sozlesme' ? kullaniciId : null,
        dogrulamaDegisti ? 1 : 0, k.dogrulama === 'sozlesme' ? new Date().toISOString().slice(0, 19).replace('T', ' ') : null,
        k.notlar, mevcut.id, mevcut.revizyon);
    if (!sonuc.changes) return false;
    urunleriYaz(mevcut.id, urunler);
    return true;
  });
}

// ---- Fatura karsilastirmasi ----

function faturaTedarikcisi(fatura) {
  const vkn = vknTemizle(fatura.tedarikci_vkn);
  if (!vkn) return null;
  return db.prepare('SELECT id, firma_adi FROM tedarikciler WHERE vergi_no = ? ORDER BY id LIMIT 1').get(vkn) || null;
}

function gecerliKampanyalar(subeId, tedarikciId, tarih) {
  return db.prepare(`SELECT * FROM tedarik_kampanyalari
    WHERE sube_id = ? AND tedarikci_id = ? AND aktif = 1 AND baslangic <= ? AND bitis >= ? ORDER BY id`)
    .all(subeId, tedarikciId, tarih, tarih)
    .map((k) => ({ ...k, urunler: urunleriOku(k.id) }));
}

// Urun kimligi: once katalog baglantisi, katalogda baglanmamis satirda barkod.
function urunUyar(k, kalem) {
  if (!k.urunler.length) return k.tur !== 'mf';
  const barkod = kalem.barkod ? String(kalem.barkod).trim() : '';
  return k.urunler.some((u) => (u.ilac_id !== null && kalem.ilac_id && Number(kalem.ilac_id) === u.ilac_id)
    || (u.barkod !== null && barkod && barkod === u.barkod && (!kalem.ilac_id || u.ilac_id === null)));
}

function kanit(k) {
  return {
    kampanya_id: k.id, kampanya_adi: k.ad, kosul: kosulMetni(k), gecerlilik: `${k.baslangic} – ${k.bitis}`,
    dogrulama: k.dogrulama, dogrulama_belgesi: k.dogrulama_belgesi, dogrulama_zamani: k.dogrulama_zamani
  };
}

const bos = (neden) => ({
  uygulanabilir: false, neden, kampanya_sayisi: 0, farklar: [], cakisanlar: [], notlar: [], degerlendirmeler: [],
  kesin_kayip: 0, olasi_fark: 0, kesin_eksik_mf: 0
});

// fatura: faturalar satiri; kalemler: fatura_kalemleri satirlari
function faturaKampanyaKontrolu(fatura, kalemler) {
  if (!fatura) return bos('Fatura yok.');
  if (fatura.iptal_tarihi) return bos('Fatura iptal edilmiş.');
  if (belgeTuruOku(fatura) !== 'alis') return bos('Kampanya karşılaştırması yalnızca alış faturalarında yapılır.');
  if ((fatura.para_birimi || 'TRY') !== 'TRY') return bos('Kampanya karşılaştırması TL faturalarda yapılır.');
  if (typeof fatura.tarih !== 'string' || !gecerliGun(fatura.tarih)) return bos('Fatura tarihi olmadığı için geçerli kampanya seçilemedi.');
  const ted = faturaTedarikcisi(fatura);
  if (!ted) return bos('Faturadaki vergi numarası kayıtlı bir tedarikçiyle eşleşmedi.');
  const kampanyalar = gecerliKampanyalar(fatura.sube_id, ted.id, fatura.tarih);
  const sonuc = { ...bos(null), uygulanabilir: true, tedarikci_id: ted.id, tedarikci_adi: ted.firma_adi, kampanya_sayisi: kampanyalar.length };
  if (!kampanyalar.length) return sonuc;
  let kesin = 0n;
  let olasi = 0n;
  let kesinMf = 0;
  const farkEkle = (f, tutarKurus) => {
    const dogrulanmis = f.kanit.dogrulama === 'sozlesme' && !f.veri_eksik;
    const kayit = { ...f, kesin: dogrulanmis, tahmini_tutar: tutarKurus === null ? null : para(tutarKurus) };
    if (dogrulanmis) {
      if (tutarKurus !== null) kesin += tutarKurus;
      if (f.tur === 'mf') kesinMf += f.eksik_adet;
    } else if (tutarKurus !== null) olasi += tutarKurus;
    sonuc.farklar.push(kayit);
  };
  const degerlendir = (k, sira, uyumlu) => sonuc.degerlendirmeler.push({ kampanya_id: k.id, tur: k.tur, sira, dogrulanmis: k.dogrulama === 'sozlesme', uyumlu });

  kalemler.forEach((kalem, i) => {
    const sira = kalem.sira || i + 1;
    const ad = kalem.urun_adi || '';
    const uyanlar = kampanyalar.filter((k) => k.tur !== 'tutar_ustu_indirim' && urunUyar(k, kalem));
    for (const tur of ['mf', 'yuzde_iskonto']) {
      const liste = uyanlar.filter((k) => k.tur === tur);
      if (!liste.length) continue;
      if (liste.length > 1) {
        sonuc.cakisanlar.push({ sira, urun_adi: ad, tur, kampanyalar: liste.map(kanit),
          mesaj: `${sira}. satır (${ad}) için aynı tarihte birden çok ${tur === 'mf' ? 'MF' : 'iskonto'} kampanyası geçerli; fark otomatik hesaplanmadı.` });
        continue;
      }
      const k = liste[0];
      const m = satirMaliyeti({ ...kalem, para_birimi: 'TRY' });
      const netKurus = kurus(m.tutar);
      if (tur === 'mf') {
        const miktar = Number(kalem.miktar);
        if (!(miktar > 0)) {
          sonuc.notlar.push(`${sira}. satır (${ad}): ücretli adet okunamadı; ${kosulMetni(k)} kampanyasıyla karşılaştırılamadı.`);
          continue;
        }
        const beklenen = Math.floor(miktar / k.baz_adet) * k.mf_adet;
        if (beklenen <= 0) continue;
        const mfVar = kalem.mf !== null && kalem.mf !== undefined && kalem.mf !== '';
        const faturalanan = mfVar ? Number(kalem.mf) : 0;
        const eksik = beklenen - faturalanan;
        degerlendir(k, sira, eksik <= 0);
        if (eksik <= 0) continue;
        const adet = adetOlcekle(kalem.miktar);
        const tutar = netKurus === null || adet === null || adet <= 0n ? null : bolYuvarla(netKurus * BigInt(Math.round(eksik * 10000)) * ADET_BIR, adet * 10000n);
        farkEkle({
          tur: 'mf', sira, urun_adi: ad, kanit: kanit(k), kosul: kosulMetni(k),
          faturalanan: `${adetMetni(miktar)}+${mfVar ? adetMetni(faturalanan) : '?'}`,
          beklenen_mf: beklenen, faturalanan_mf: mfVar ? faturalanan : null, eksik_adet: eksik, veri_eksik: !mfVar,
          mesaj: mfVar
            ? `${adetMetni(eksik)} adet bedelsiz ürün eksik görünüyor.`
            : `Satırda bedelsiz adet bilgisi yok; ${adetMetni(eksik)} adet bedelsiz ürün eksik olabilir.`
        }, tutar);
      } else {
        const brut = kurus(m.brut_tutar);
        if (brut === null || netKurus === null || brut <= 0n) {
          sonuc.notlar.push(`${sira}. satır (${ad}): brüt ya da net tutar okunamadı; ${kosulMetni(k)} kampanyasıyla karşılaştırılamadı.`);
          continue;
        }
        const beklenenIskonto = bolYuvarla(brut * adetOlcekle(k.iskonto_orani), YUZDE_OLCEK);
        const uygulanan = brut - netKurus;
        const eksik = beklenenIskonto - uygulanan;
        // Satir yuvarlamasi icin 1 kurus pay
        degerlendir(k, sira, eksik <= 1n);
        if (eksik <= 1n) continue;
        farkEkle({
          tur: 'yuzde_iskonto', sira, urun_adi: ad, kanit: kanit(k), kosul: kosulMetni(k),
          beklenen_iskonto: para(beklenenIskonto), uygulanan_iskonto: para(uygulanan), veri_eksik: false,
          mesaj: `İskonto ${tl(uygulanan)} TL uygulanmış, kampanyaya göre ${tl(beklenenIskonto)} TL olmalıydı.`
        }, eksik);
      }
    }
  });

  // Belge duzeyi: belirli tutar uzeri indirim
  const tutarUstu = kampanyalar.filter((k) => k.tur === 'tutar_ustu_indirim');
  if (tutarUstu.length > 1) {
    sonuc.cakisanlar.push({ sira: null, tur: 'tutar_ustu_indirim', kampanyalar: tutarUstu.map(kanit),
      mesaj: 'Aynı tarihte birden çok tutar üzeri indirim kampanyası geçerli; fark otomatik hesaplanmadı.' });
  } else if (tutarUstu.length === 1) {
    const k = tutarUstu[0];
    const uyan = kalemler.filter((kalem) => urunUyar(k, kalem));
    const netler = uyan.map((kalem) => kurus(satirMaliyeti({ ...kalem, para_birimi: 'TRY' }).tutar));
    const toplam = netler.length && netler.every((n) => n !== null) ? netler.reduce((a, b) => a + b, 0n) : null;
    const belgeIskontosu = kurus(fatura.iskonto);
    if (toplam === null) {
      sonuc.notlar.push(`Satır tutarları eksik; ${kosulMetni(k)} kampanyası karşılaştırılamadı.`);
    } else if (toplam + (belgeIskontosu ?? 0n) >= BigInt(k.esik_kurus)) {
      // Satir netleri belge indiriminden once ya da sonra olabilir; esik iki durumda da asilmissa karsilastirilir
      if (belgeIskontosu === null) {
        sonuc.notlar.push(`Faturada iskonto toplamı yok; ${kosulMetni(k)} kampanyasının indirimi doğrulanamadı.`);
      } else {
        const eksik = BigInt(k.indirim_kurus) - belgeIskontosu;
        degerlendir(k, null, eksik <= 0n);
        if (eksik > 0n) {
          farkEkle({
            tur: 'tutar_ustu_indirim', sira: null, urun_adi: null, kanit: kanit(k), kosul: kosulMetni(k), veri_eksik: false,
            beklenen_indirim: para(BigInt(k.indirim_kurus)), faturadaki_iskonto: para(belgeIskontosu),
            mesaj: `Faturadaki iskonto ${tl(belgeIskontosu)} TL; kampanyaya göre en az ${tl(BigInt(k.indirim_kurus))} TL olmalıydı.`
          }, eksik);
        }
      }
    }
  }
  sonuc.kesin_kayip = para(kesin);
  sonuc.olasi_fark = para(olasi);
  sonuc.kesin_eksik_mf = kesinMf;
  return sonuc;
}

// Onay kontrol listesi maddesi. Gecerli kampanya yoksa madde eklenmez.
function kampanyaKontrolMaddesi(fatura, kalemler) {
  const s = faturaKampanyaKontrolu(fatura, kalemler);
  if (!s.uygulanabilir || !s.kampanya_sayisi) return null;
  const satirAdi = (f) => (f.sira ? `${f.sira}. satır (${f.urun_adi})` : 'Fatura');
  const detay = [];
  const kesinler = s.farklar.filter((f) => f.kesin);
  const olasilar = s.farklar.filter((f) => !f.kesin);
  for (const f of kesinler) {
    detay.push(`${satirAdi(f)}: kampanya ${f.kosul}${f.faturalanan ? `, faturada ${f.faturalanan}` : ''}. ${f.mesaj}`
      + `${f.tahmini_tutar !== null ? ` Yaklaşık karşılığı ${tl(kurus(f.tahmini_tutar))} TL.` : ''} Dayanak: ${f.kanit.dogrulama_belgesi}.`);
  }
  for (const f of olasilar) {
    detay.push(`${satirAdi(f)}: kampanya ${f.kosul}${f.faturalanan ? `, faturada ${f.faturalanan}` : ''}. ${f.mesaj}`
      + `${f.tahmini_tutar !== null ? ` Olası karşılığı ${tl(kurus(f.tahmini_tutar))} TL.` : ''} Kampanya koşulu doğrulanmadığı için kesin kayıp sayılmadı.`);
  }
  for (const c of s.cakisanlar) detay.push(c.mesaj);
  detay.push(...s.notlar);
  const sorun = kesinler.length > 0;
  const bilgi = !sorun && detay.length ? 'Doğrulanmamış, çakışan ya da eksik verili kampanya karşılaştırması var; kesin kayıp sayılmadı.' : null;
  return {
    kod: 'kampanya',
    baslik: 'Kayıtlı tedarikçi kampanyalarına uygun',
    sorun_baslik: 'Kayıtlı tedarikçi kampanyasına göre eksik bedelsiz ürün ya da iskonto var',
    sorun,
    detay,
    kesin_kayip: s.kesin_kayip,
    olasi_fark: s.olasi_fark,
    ...(bilgi ? { bilgi } : {})
  };
}

const kalemleriOku = () => db.prepare('SELECT * FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira, id');

// Onayli alis faturalarinda donem kampanya farki (aylik rapor ve tedarikci ozeti icin).
// Onaysiz ve iptal edilmis belgeler kesin toplama girmez; onay bekleyenler ayrica sayilir.
function donemFaturalari(subeId, bas, bit, tedarikciId) {
  const tedarikciler = db.prepare(`SELECT DISTINCT k.tedarikci_id AS id, t.vergi_no FROM tedarik_kampanyalari k
      JOIN tedarikciler t ON t.id = k.tedarikci_id
     WHERE k.sube_id = ? AND k.aktif = 1 AND k.baslangic <= ? AND k.bitis >= ? AND t.vergi_no IS NOT NULL AND t.vergi_no <> ''
       ${tedarikciId ? 'AND k.tedarikci_id = ?' : ''}`)
    .all(...[subeId, bit, bas, ...(tedarikciId ? [tedarikciId] : [])]);
  if (!tedarikciler.length) return { faturalar: [], bekleyen: 0 };
  const vknler = tedarikciler.map((t) => t.vergi_no);
  const yer = vknler.map(() => '?').join(', ');
  const kosul = `sube_id = ? AND tarih BETWEEN ? AND ? AND iptal_tarihi IS NULL AND COALESCE(para_birimi, 'TRY') = 'TRY'
      AND COALESCE(belge_turu, belge_tipi, 'alis') = 'alis' AND tedarikci_vkn IN (${yer})`;
  const faturalar = db.prepare(`SELECT * FROM faturalar WHERE ${kosul} AND durum = 'onaylandi' ORDER BY tarih, id`).all(subeId, bas, bit, ...vknler);
  const bekleyen = db.prepare(`SELECT COUNT(*) AS c FROM faturalar WHERE ${kosul} AND durum <> 'onaylandi'`).get(subeId, bas, bit, ...vknler).c;
  return { faturalar, bekleyen };
}

function donemKampanyaOzeti(subeId, bas, bit, tedarikciId = null) {
  const { faturalar, bekleyen } = donemFaturalari(subeId, bas, bit, tedarikciId);
  const kalemler = kalemleriOku();
  let kesin = 0n;
  let olasi = 0n;
  let kesinMf = 0;
  let kesinIskonto = 0n;
  const tedarikci = new Map();
  const belgeler = [];
  for (const f of faturalar) {
    const s = faturaKampanyaKontrolu(f, kalemler.all(f.id));
    if (!s.uygulanabilir || (!s.farklar.length && !s.cakisanlar.length)) continue;
    const k = kurus(s.kesin_kayip);
    const o = kurus(s.olasi_fark);
    kesin += k;
    olasi += o;
    kesinMf += s.kesin_eksik_mf;
    for (const x of s.farklar) if (x.kesin && x.tur !== 'mf' && x.tahmini_tutar !== null) kesinIskonto += kurus(x.tahmini_tutar);
    const t = tedarikci.get(s.tedarikci_id) || { tedarikci_id: s.tedarikci_id, tedarikci_adi: s.tedarikci_adi, kesin: 0n, olasi: 0n, fatura: 0 };
    t.kesin += k; t.olasi += o; t.fatura += 1;
    tedarikci.set(s.tedarikci_id, t);
    belgeler.push({
      fatura_id: f.id, fatura_no: f.fatura_no, tarih: f.tarih, tedarikci_id: s.tedarikci_id,
      kesin_kayip: s.kesin_kayip, olasi_fark: s.olasi_fark,
      satirlar: s.farklar.map((x) => ({ sira: x.sira, urun_adi: x.urun_adi, tur: x.tur, kesin: x.kesin, mesaj: x.mesaj, tahmini_tutar: x.tahmini_tutar, kampanya_id: x.kanit.kampanya_id })),
      cakisan: s.cakisanlar.length
    });
  }
  return {
    bas, bit,
    incelenen_fatura: faturalar.length,
    onay_bekleyen_fatura: bekleyen,
    kesin_kayip: para(kesin),
    kesin_eksik_mf_adet: kesinMf,
    kesin_eksik_iskonto: para(kesinIskonto),
    kesin_eksik_mf_tutari: para(kesin - kesinIskonto),
    olasi_fark: para(olasi),
    tedarikciler: [...tedarikci.values()].map((t) => ({ ...t, kesin: para(t.kesin), olasi: para(t.olasi) })),
    belgeler
  };
}

// Tedarikci performans gostergesi: dogrulanmis kosullarin uygulandigi satirlarda uyum orani.
function kampanyaUyumu(subeId, tedarikciId, bas, bit) {
  const { faturalar } = donemFaturalari(subeId, bas, bit, tedarikciId);
  const kalemler = kalemleriOku();
  let toplam = 0;
  let uyumlu = 0;
  for (const f of faturalar) {
    const s = faturaKampanyaKontrolu(f, kalemler.all(f.id));
    if (s.tedarikci_id !== tedarikciId) continue;
    for (const d of s.degerlendirmeler) {
      if (!d.dogrulanmis) continue;
      toplam += 1;
      if (d.uyumlu) uyumlu += 1;
    }
  }
  const yeterli = toplam >= UYUM_ASGARI_SATIR;
  return {
    bas, bit, tedarikci_id: tedarikciId,
    degerlendirilen: toplam, uyumlu,
    yeterli_veri: yeterli,
    oran: yeterli ? Math.round((uyumlu / toplam) * 10000) / 100 : null,
    neden: yeterli ? null : `Değerlendirme için en az ${UYUM_ASGARI_SATIR} doğrulanmış kampanya satırı gerekir; ${toplam} satır var.`
  };
}

module.exports = {
  faturaTedarikcisi,
  KAMPANYA_TURLERI, kampanyaHazirla, kampanyaGetir, kampanyalariListele, kampanyaEkle, kampanyaGuncelle, urunlerGecerliMi,
  faturaKampanyaKontrolu, kampanyaKontrolMaddesi, donemKampanyaOzeti, kampanyaUyumu, kosulMetni
};
