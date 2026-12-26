// Veri tasima API (yalnizca yonetici): dosyalari analiz et -> tur/sutun eslesmesini onayla -> aktar.
const express = require('express');
const crypto = require('node:crypto');
const { Worker } = require('node:worker_threads');
const path = require('node:path');
const fs = require('node:fs');
const { db, dbContext, aktarimIzleriniTemizle, ayarOku, ayarYaz } = require('../db');
const { tablolariAktar } = require('../veriTasimaIsi');
const { okumaHatasiMetni, EN_FAZLA_SATIR } = require('../veriOkuyucu');
const { dosyaCoz, tabloBayti } = require('../veriDosyaCoz');
const V = require('../veriTasima');
const GC = require('../geriCagirma');
const Y = require('../yerelKaynak');
const yedek = require('../yedek');
const yedekIsleri = require('../sqlYedekIsleri');
const sunucuda = require('../sqlYedekSunucu');
const Z = require('../zipAkis');
const agirIs = require('../agirIs');
const { hucreOkuyucu } = require('../veriTurleri');
const { tabloOnerileri, bayrakOnerileri } = require('../tabloOneri');
const { arkaYaziciBasladi, arkaIs } = require('../yazmaKilidi');
const gecmisSatis = require('../gecmisSatis');
const { satirSayisi, DISK_ESIGI } = require('../tabloDisk');

const router = express.Router();
// Analiz edilen dosyalar kisa sure bellekte tutulur (kullaniciya ozel)
const oturumlar = new Map();
const aktarimlar = new Map();
const OMUR = 60 * 60 * 1000;
// Bellek bütçesi: kullanıcı başına en çok 3 analiz (token), token başına ve toplamda yaklaşık bayt sınırı.
// Sınır aşılınca en uzun süredir kullanılmayan analiz bırakılır; tek başına sınırı aşan yükleme reddedilir.
const butce = { kullanici: 3, token: 256 * 1024 * 1024, toplam: 512 * 1024 * 1024 };
const veritabaniDosyasi = () => db.prepare('PRAGMA database_list').get().file || null;
// Yüklenen SQL Server yedeğinin geçici dosyası analizle birlikte silinir.
function oturumSil(token) {
  const o = oturumlar.get(token);
  oturumlar.delete(token);
  for (const yol of o?.geciciler || []) yedekIsleri.geciciSil(yol);
  for (const ad of o?.gecici_vtler || []) void sunucuda.kapat(ad);
}
// Kimse yeni istek göndermese de geçici dosya ve geçici veritabanı süresi dolunca kaldırılır.
function oturumuIzle(o) {
  if (o.izleniyor) return;
  o.izleniyor = true;
  const sayac = setInterval(() => {
    temizle();
    if (oturumlar.get(o.token) !== o) clearInterval(sayac);
  }, OMUR / 6);
  sayac.unref();
}
function geciciEkle(o, yol) {
  (o.geciciler ??= new Set()).add(yol);
  oturumuIzle(o);
}
// Dosyaya alınan büyük tabloların geçici dosyası da analizle birlikte silinir
function diskleriEkle(o, tablolar) {
  for (const t of tablolar) if (t.disk) geciciEkle(o, t.disk.yol);
}
const diskleriSil = (tablolar) => { for (const t of tablolar) if (t.disk) yedekIsleri.geciciSil(t.disk.yol); };
function temizle() {
  const simdi = Date.now();
  for (const [k, v] of oturumlar) if (simdi - v.zaman > OMUR) oturumSil(k);
  for (const [k, v] of aktarimlar) if (v.durum !== 'suruyor' && simdi - v.zaman > OMUR) aktarimlar.delete(k);
}
// asillar: birleştirilmiş tabloların birleşmeden önceki hâli (birleştirme geri alınabilsin diye)
const oturumBayti = (o) => [...o.tablolar, ...(o.asillar?.values() || [])].reduce((n, t) => n + tabloBayti(t), 0);
function bayraklar(t) {
  if (t.yalniz_onizleme) return [];
  if (t.bayraklar === undefined) Object.defineProperty(t, 'bayraklar', { value: bayrakOnerileri(t) });
  return t.bayraklar;
}
function yasakSutunlar(t) {
  if (t.yasaklar === undefined) Object.defineProperty(t, 'yasaklar', { value: gecmisSatis.yasakSutunlar(t) });
  return t.yasaklar;
}
function yeniOturum(req) {
  const kendi = [...oturumlar.values()].filter((v) => v.kullanici === req.user.id).sort((a, b) => a.zaman - b.zaman);
  while (kendi.length >= butce.kullanici) oturumSil(kendi.shift().token);
  const o = { token: crypto.randomBytes(16).toString('hex'), kullanici: req.user.id, veritabani: veritabaniDosyasi(), zaman: Date.now(), tablolar: [] };
  oturumlar.set(o.token, o);
  return o;
}
// Tablolar eklendikten sonra çağrılır. false: yükleme tek başına sınırı aşıyor (eklenenler geri alınır).
function baytButcesi(o, ilk) {
  if (oturumBayti(o) > butce.token) {
    o.tablolar.length = ilk;
    if (!ilk) oturumSil(o.token);
    return false;
  }
  let toplam = 0;
  for (const v of oturumlar.values()) toplam += oturumBayti(v);
  for (const v of [...oturumlar.values()].sort((a, b) => a.zaman - b.zaman)) {
    if (toplam <= butce.toplam) break;
    if (v === o) continue;
    toplam -= oturumBayti(v);
    oturumSil(v.token);
  }
  return true;
}
const BUTCE_HATASI = 'Yüklenen veri bellek sınırını aşıyor; dosyaları daha küçük parçalar hâlinde yükleyin.';
function oturumGetir(req, token) {
  const o = oturumlar.get(String(token || ''));
  if (!o || o.kullanici !== req.user.id || o.veritabani !== veritabaniDosyasi()) return null;
  o.zaman = Date.now();
  return o;
}
function ozet(t, id, kullaniciId) {
  const profil = db.prepare(`SELECT ad, tur, eslestirme FROM veri_tasima_profilleri
    WHERE kullanici_id = ? AND baslik_imzasi = ?`).get(kullaniciId, V.baslikImzasi(t.basliklar));
  const esleme = t.esleme_basliklari || t.basliklar;
  const tur = profil?.tur || V.turTahmin(t.kaynak, t.asil_basliklar || t.basliklar);
  const oneriler = Object.fromEntries(Object.keys(V.ALANLAR).map((k) => [k, V.eslestir(k, esleme)]));
  const oku = hucreOkuyucu(t);
  if (profil) oneriler[tur] = JSON.parse(profil.eslestirme);
  const yasaklar = yasakSutunlar(t);
  for (const i of yasaklar) delete oneriler.gecmis_satis[i];
  return {
    ...(t.oto_disi && { oto_disi: true }),
    id, kaynak: t.kaynak, satir_sayisi: t.satirlar.length, toplam_satir: t.sql_kaynak ? t.toplam_satir : (t.toplam_satir ?? t.satirlar.length),
    kesildi: Boolean(t.kesildi), kesme_uyarisi: t.kesme_uyarisi || null,
    atlanan_satir: t.atlanan_satir || 0,
    okuma_uyarilari: t.okuma_uyarilari || [],
    hareket_uyarisi: tur === 'urun' && V.hareketListesiMi(t.asil_basliklar || t.basliklar) ? V.HAREKET_UYARISI : null,
    gecmis_yasak: yasaklar, gecmis_satiri: satirSayisi(t),
    gecmis_onerisi: V.hareketListesiMi(t.basliklar) && !V.eksikAlan('gecmis_satis', oneriler.gecmis_satis),
    basliklar: t.basliklar, ornek: t.satirlar.slice(0, 5).map((s) => s.map((_, i) => oku(s, i))), tur: t.sql_kaynak ? null : tur,
    eslestirme: t.sql_kaynak ? {} : oneriler[tur], oneriler, profil_adi: profil?.ad, bayraklar: bayraklar(t), birlestirme: t.birlestirme || null,
    ...(t.sql_kaynak && {
      nesne_turu: t.nesne_turu, yalniz_onizleme: t.yalniz_onizleme, onizleme_hatasi: t.onizleme_hatasi,
      sql_giris: t.sql_kaynak.sql_giris, yedek: Boolean(t.sql_kaynak.yedek), gecici: Boolean(t.sql_kaynak.gecici), oneri_turu: Object.keys(oneriler[tur]).length ? tur : null
    })
  };
}

const otomatikOner = (ozetler) => V.otomatikSecim(ozetler.filter((t) => !t.nesne_turu && !t.oto_disi));
const dosyaYeri = (o) => Math.max(0, 100 - o.tablolar.filter((t) => !t.sql_kaynak).length);
// ---- Bu bilgisayardaki eczane programlarini bul ----
const sonTarama = new Map();
const yerel = express.Router();
router.use('/yerel', yerel);
yerel.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  const ortam = Y.desteklenirMi();
  if (ortam.destek) return next();
  if (req.method === 'GET' && (req.path === '/secenekler' || req.path === '/tara')) return res.json({ ...ortam, programlar: [], kaynaklar: [], sebepler: [], sql_ipuclari: [] });
  res.status(403).json({ error: ortam.neden });
});

const KAYNAK_PROFIL_ONEK = 'veri_tasima_kaynak_profili:';
function kaynakProfilleriniOku() {
  const sonuc = {};
  for (const anahtar of Object.keys(Y.KAYNAK_PROFIL_ANAHTARLARI)) {
    sonuc[anahtar] = Y.kaynakProfiliOkuJson(anahtar, ayarOku(KAYNAK_PROFIL_ONEK + anahtar));
  }
  return sonuc;
}

yerel.get('/secenekler', (req, res) => res.json({ destek: true, kokler: Y.gezginKokleri(), profiller: kaynakProfilleriniOku() }));
yerel.get('/profiller', (req, res) => res.json({ profiller: kaynakProfilleriniOku() }));
yerel.put('/profiller/:anahtar', (req, res) => {
  const sonuc = Y.kaynakProfiliTemizle(req.params.anahtar, req.body || {});
  if (sonuc.hata) return res.status(400).json({ error: sonuc.hata });
  ayarYaz(KAYNAK_PROFIL_ONEK + sonuc.profil.anahtar, JSON.stringify(sonuc.profil));
  res.json({ profil: sonuc.profil, profiller: kaynakProfilleriniOku() });
});
yerel.delete('/profiller/:anahtar', (req, res) => {
  const anahtar = String(req.params.anahtar || '');
  if (!Object.hasOwn(Y.KAYNAK_PROFIL_ANAHTARLARI, anahtar)) {
    return res.status(400).json({ error: 'Geçersiz profil türü. Yalnızca "eski" veya "ana" profili kullanılabilir.' });
  }
  db.prepare('DELETE FROM ayarlar WHERE anahtar = ?').run(KAYNAK_PROFIL_ONEK + anahtar);
  res.json({ ok: true, profiller: kaynakProfilleriniOku() });
});
yerel.get('/sql/sunucular', async (req, res) => {
  try {
    res.json({ sunucular: await Y.sqlSunuculari() });
  } catch {
    res.status(503).json({ error: 'SQL Server listesi alınamadı. Sunucu adını elle yazabilirsiniz.' });
  }
});
yerel.post('/klasor', (req, res) => {
  const liste = Y.klasorListele(req.body?.yol);
  if (!liste) return res.status(400).json({ error: 'Klasör bulunamadı veya erişilemiyor.' });
  res.json(liste);
});
yerel.post('/sql/dene', async (req, res) => {
  const ayar = Y.sqlAyarlari(req.body || {});
  if (!ayar) return res.status(400).json({ error: 'Geçerli bir yerel sunucu adı ve giriş bilgileri girin.' });
  res.json(await Y.sqlDene(ayar));
});

async function yerelTara(req, res, secim) {
  try {
    const r = await Y.tara(secim);
    const simdi = Date.now();
    for (const [id, onceki] of sonTarama) if (simdi - onceki.zaman > OMUR) sonTarama.delete(id);
    sonTarama.set(req.sessionID, { zaman: simdi, veritabani: veritabaniDosyasi(), kaynaklar: new Map(r.kaynaklar.map((k) => [k.id, k])) });
    res.json({
      ...r,
      kaynaklar: r.kaynaklar.map((k) => ({
        id: k.id, ad: k.ad, tur: k.tur, bicim: k.bicim || null, program: k.program, okunur: k.okunur, sunucu_ile: Boolean(k.sunucu_ile), neden: k.neden, boyut: k.boyut, degisme: k.degisme, tablo_sayisi: k.tablo_sayisi
      })),
      sebepler: (r.sebepler || []).map(({ bolum, kod, hedef, neden }) => ({ bolum, kod, hedef, neden })),
      sql_ipuclari: (r.sql_ipuclari || []).map(({ sunucu, veritabani, dosya, program }) => ({ sunucu, veritabani, dosya, program }))
    });
  } catch {
    res.status(500).json({ error: 'Bilgisayar taranamadı' });
  }
}

yerel.get('/tara', (req, res) => yerelTara(req, res));
yerel.post('/tara', (req, res) => {
  const { klasorler, haric, derinlik } = req.body || {};
  if (!Array.isArray(klasorler) || !klasorler.length || klasorler.length > 100 || !Array.isArray(haric) || haric.length > 100 || !Number.isInteger(derinlik) || derinlik < 0 || derinlik > 8) {
    return res.status(400).json({ error: 'Taranacak klasörleri seçin ve 0–8 arasında bir derinlik girin.' });
  }
  const dahil = klasorler.map((yol) => Y.gezginYolu(yol));
  const disarida = haric.map((yol) => Y.gezginYolu(yol));
  if (dahil.includes(null) || disarida.includes(null)) return res.status(400).json({ error: 'Seçilen klasörlerden birine erişilemiyor.' });
  return yerelTara(req, res, { klasorler: [...new Set(dahil)], haric: new Set(disarida), derinlik });
});

// ---- Doğrudan okunamayan yedekler (SQL Server ile aç) ve şifreli ZIP'ler ----
// Okuma sonucu: { tablolar, uyarilar, adaylar: [{ ad, yollar, neden }], sifreliler: [{ ad, yol }], geciciler: [yol] }
const EN_COK_ADAY = 64;
const bakMi = (yol) => ['bak', 'sikisik'].includes(yedekIsleri.dosyaKimligi(yol)?.tur);
async function yedekSonucu(yollar, ad, secenek) {
  try {
    const r = await Y.yedekOku(yollar, ad, secenek);
    const neden = 'Yedekteki bazı tablolar yalnız SQL Server ile okunabiliyor.';
    return { ...r, adaylar: r.sunucuIle && bakMi(yollar[0]) ? [{ ad, yollar, neden }] : [] };
  } catch (err) {
    if (err.sunucuIle && bakMi(yollar[0])) return { tablolar: [], uyarilar: [], adaylar: [{ ad, yollar, neden: err.message }] };
    return { tablolar: [], uyarilar: [`${ad}: ${okumaHatasiMetni(err)}`], adaylar: [] };
  }
}
async function zipSonucu(yol, ad, sifre, secenek) {
  const sonuc = { tablolar: [], uyarilar: [], adaylar: [], geciciler: [] };
  const icler = await Z.icindekileriAc(yol, { sifre, geciciAc: yedekIsleri.geciciAc, geciciSil: yedekIsleri.geciciSil, signal: secenek?.signal });
  const yedekler = icler.filter((g) => g.yol);
  sonuc.geciciler = yedekler.map((g) => g.yol);
  try {
    for (const g of icler) {
      if (g.hata) sonuc.uyarilar.push(`${ad} › ${g.ad}: ${g.hata}`);
      if (!g.veri) continue;
      const r = await dosyaCoz({ veri: g.veri, ad: `${ad} › ${g.ad}`, derinlik: 1 }, secenek);
      sonuc.tablolar.push(...r.tablolar);
      sonuc.uyarilar.push(...r.uyarilar);
    }
    for (const k of Y.yedekleriGrupla(yedekler.map((g) => ({ bicim: 'sqlyedek', ad: g.ad, yol: g.yol })))) {
      const r = await yedekSonucu(k.yollar, `${ad} › ${k.ad}`, secenek);
      sonuc.tablolar.push(...r.tablolar);
      sonuc.uyarilar.push(...r.uyarilar);
      sonuc.adaylar.push(...r.adaylar);
      if (!r.tablolar.length && !r.adaylar.length) {
        for (const y of k.yollar) yedekIsleri.geciciSil(y);
        sonuc.geciciler = sonuc.geciciler.filter((y) => !k.yollar.includes(y));
      }
    }
    if (secenek?.signal?.aborted) throw new Error('İşlem iptal edildi.');
    return sonuc;
  } catch (err) {
    for (const y of sonuc.geciciler) yedekIsleri.geciciSil(y);
    throw err;
  }
}
// Sonucu analize ekler ve yanıtın ortak bölümünü verir; false: bellek sınırı aşıldı.
function sonucuEkle(req, o, r) {
  const ilk = o.tablolar.length;
  for (const yol of r.geciciler || []) geciciEkle(o, yol);
  diskleriEkle(o, r.tablolar);
  let kalan = dosyaYeri(o);
  for (const t of r.tablolar) {
    if (!t.sql_kaynak && kalan-- <= 0) continue;
    o.tablolar.push(t);
  }
  if (!baytButcesi(o, ilk)) return false;
  const kaydet = (harita, liste) => liste.slice(0, Math.max(0, EN_COK_ADAY - harita.size)).map((a) => {
    const id = crypto.randomBytes(8).toString('hex');
    harita.set(id, a);
    return { id, ad: a.ad, ...(a.neden && { neden: a.neden, tsql: sunucuda.okunurYedekTsql() }) };
  });
  const oneriler = kaydet(o.adaylar ??= new Map(), r.adaylar || []);
  const sifreliler = kaydet(o.zipler ??= new Map(), r.sifreliler || []);
  const ozetler = o.tablolar.map((t, i) => ozet(t, i, req.user.id));
  return {
    token: o.token, uyarilar: r.uyarilar, tablolar: tabloOnerileri(ozetler.slice(ilk)), otomatik: otomatikOner(ozetler),
    sunucu_onerileri: oneriler, sifreli_zipler: sifreliler
  };
}
// Dosya hâlâ yerinde ve bu yöneticinin seçebileceği yerde mi
const yolGecerli = (o, yol) => Boolean(o.geciciler?.has(yol) ? fs.existsSync(yol) : Y.desteklenirMi().destek && Y.gezginYolu(yol, undefined, true));

// SQL nesneleri önizleme olarak eklenir, dosyalar mevcut aktarım akışını kullanır.
async function yerelAnaliz(req, res, kaynaklar, oku) {
  temizle();
  const tablolar = [];
  const uyarilar = [];
  const ek = { adaylar: [], sifreliler: [], geciciler: [] };
  for (const k of kaynaklar) {
    try {
      const r = await oku(k);
      for (const alan of Object.keys(ek)) ek[alan].push(...(r[alan] || []));
      for (const t of r.tablolar) {
        t.dosya_adi = k.ad || t.kaynak;
        if (!t.yalniz_onizleme) t.dosya_ozeti = V.tabloOzeti(t);
        tablolar.push(t);
      }
      uyarilar.push(...r.uyarilar);
    } catch (err) {
      uyarilar.push(`${k.ad}: okunamadı (${okumaHatasiMetni(err)})`);
    }
  }
  const o = oturumGetir(req, req.body.token) || yeniOturum(req);
  const yanit = sonucuEkle(req, o, { tablolar, uyarilar, ...ek });
  if (!yanit) return res.status(413).json({ error: BUTCE_HATASI });
  res.json(yanit);
}

// İstemci bağlantıyı keserse işçideki yedek okuması da durur.
function istekIptali(res) {
  const iptal = new AbortController();
  res.once('close', () => { if (!res.writableFinished) iptal.abort(); });
  return { signal: iptal.signal };
}

yerel.post('/oku', async (req, res) => {
  const kayit = sonTarama.get(req.sessionID);
  const idler = Array.isArray(req.body?.kaynaklar) ? req.body.kaynaklar.slice(0, 20) : [];
  if (!kayit || !idler.length || Date.now() - kayit.zaman > OMUR || kayit.veritabani !== veritabaniDosyasi()) {
    return res.status(400).json({ error: 'Önce bilgisayarı tarayın ve kaynak seçin' });
  }
  const kaynaklar = Y.yedekleriGrupla([...new Set(idler)].map((id) => kayit.kaynaklar.get(id)).filter((k) => k?.okunur || k?.sunucu_ile));
  const iptal = istekIptali(res);
  try {
    await yerelAnaliz(req, res, kaynaklar, (k) => {
      if ((k.yollar || [k.yol]).some((yol) => yol && !Y.gezginYolu(yol, undefined, true))) return { tablolar: [], uyarilar: [`${k.ad}: dosya bulunamadı veya erişilemiyor.`] };
      if (k.sunucu_ile || k.bicim === 'sqlyedek') return yedekSonucu(k.yollar || [k.yol], k.ad, iptal);
      const zip = /\.zip$/i.test(k.ad) && Z.incele(k.yol);
      if (zip) return zip.sifreli ? { tablolar: [], uyarilar: [], sifreliler: [{ ad: k.ad, yol: k.yol }] } : zipSonucu(k.yol, k.ad, null, iptal);
      return Y.kaynakOku(k, iptal);
    });
  } catch {
    res.status(500).json({ error: 'Seçilen kaynaklar okunamadı.' });
  }
});

yerel.post('/sql/oku', async (req, res) => {
  const ayar = Y.sqlAyarlari(req.body || {});
  const adlar = req.body?.veritabanlari;
  if (!ayar || !Array.isArray(adlar) || !adlar.length || adlar.length > 20 || adlar.some((ad) => typeof ad !== 'string' || !ad || ad.length > 128 || ad.includes('\0'))) {
    return res.status(400).json({ error: 'Geçerli bir bağlantı ve en fazla 20 veritabanı seçin.' });
  }
  try {
    await yerelAnaliz(req, res, [...new Set(adlar)].map((ad) => ({ ad })), (k) => Y.sqlSecileniOku(ayar, k.ad));
  } catch {
    res.status(500).json({ error: 'Seçilen veritabanları okunamadı.' });
  }
});

yerel.post('/sql/hazirla', async (req, res) => {
  temizle();
  const { token, id, kullanici, sifre } = req.body || {};
  const o = oturumGetir(req, token);
  const t = Number.isInteger(id) && o?.tablolar[id];
  if (!t?.sql_kaynak || t.sql_kaynak.yedek) return res.status(400).json({ error: 'Tablo bulunamadı. Veritabanını yeniden okuyun.' });
  if (!t.yalniz_onizleme) return res.json({ tablo: ozet(t, id, req.user.id) });
  const { sunucu, sql_giris, gecici } = t.sql_kaynak;
  if (gecici && !sunucuda.acikAyar(gecici)) return res.status(409).json({ error: 'Geçici veritabanı kaldırılmış. Yedeği yeniden SQL Server ile açın.' });
  const ayar = gecici ? sunucuda.acikAyar(gecici) : Y.sqlAyarlari({ sunucu, giris: sql_giris ? 'sql' : 'windows', kullanici, sifre });
  if (!ayar) return res.status(400).json({ error: 'SQL kullanıcı adını ve şifresini girin.' });
  try {
    const hazir = await Y.sqlTabloHazirla(t, ayar);
    if (oturumGetir(req, token) !== o) {
      if (hazir) diskleriSil([hazir]);
      return res.status(409).json({ error: 'Analizin süresi doldu. Veritabanını yeniden okuyun.' });
    }
    if (o.tablolar[id] !== t) return res.json({ tablo: ozet(o.tablolar[id], id, req.user.id) });
    if (!hazir) return res.status(409).json({ error: 'Tablonun sütunları değişti. Veritabanını yeniden okuyun.' });
    diskleriEkle(o, [hazir]);
    if (oturumBayti(o) - tabloBayti(t) + tabloBayti(hazir) > butce.token) return res.status(413).json({ error: BUTCE_HATASI });
    hazir.dosya_ozeti = V.tabloOzeti(hazir);
    o.tablolar[id] = hazir;
    baytButcesi(o, o.tablolar.length);
    res.json({ tablo: ozet(hazir, id, req.user.id) });
  } catch {
    res.status(502).json({ error: 'Tablonun satırları okunamadı. Bağlantıyı ve okuma iznini kontrol edin.' });
  }
});

// Doğrudan okunamayan yedeği, açık onaydan sonra bu bilgisayardaki SQL Server'da geçici veritabanına açar.
yerel.post('/sunucuda/ac', async (req, res) => {
  temizle();
  const { token, aday, onay, kopyala } = req.body || {};
  const o = oturumGetir(req, token);
  const a = o?.adaylar?.get(String(aday || ''));
  if (!a) return res.status(400).json({ error: 'Yedek bulunamadı. Dosyayı yeniden seçin.' });
  if (onay !== true) return res.status(400).json({ error: 'Geçici veritabanı oluşturulmasını onaylayın.' });
  const ayar = Y.sqlAyarlari(req.body);
  if (!ayar) return res.status(400).json({ error: 'Geçerli bir yerel sunucu adı ve giriş bilgileri girin.' });
  if (!a.yollar.every((yol) => yolGecerli(o, yol))) return res.status(409).json({ error: 'Yedek dosyası bulunamadı veya erişilemiyor. Dosyayı yeniden seçin.' });
  const digerleri = [...o.adaylar.values()].flatMap((x) => x.yollar).filter((yol, i, l) => !a.yollar.includes(yol) && l.indexOf(yol) === i && yolGecerli(o, yol));
  let vt = null;
  try {
    vt = await sunucuda.ac(ayar, a.yollar, { kopyala: kopyala === true, digerleri, ...istekIptali(res) });
    if (res.destroyed || oturumGetir(req, token) !== o) {
      await sunucuda.kapat(vt.ad);
      if (!res.destroyed) res.status(409).json({ error: 'Analizin süresi doldu. Yedek dosyasını yeniden seçin.' });
      return undefined;
    }
    (o.gecici_vtler ??= new Set()).add(vt.ad);
    oturumuIzle(o);
    const r = await Y.geciciVtOku(ayar, vt);
    for (const t of r.tablolar) t.dosya_adi = a.ad;
    const yanit = oturumlar.get(o.token) === o && r.tablolar.length && !res.destroyed ? sonucuEkle(req, o, r) : null;
    if (!yanit) {
      o.gecici_vtler.delete(vt.ad);
      await sunucuda.kapat(vt.ad);
      if (res.destroyed) return undefined;
      return yanit === false
        ? res.status(413).json({ error: BUTCE_HATASI })
        : res.status(422).json({ error: `Yedek açıldı ama tablolar okunamadı. ${r.uyarilar.join(' ')}`.trim() });
    }
    o.adaylar.delete(String(aday));
    return res.json(yanit);
  } catch (err) {
    if (vt) {
      o.gecici_vtler?.delete(vt.ad);
      await sunucuda.kapat(vt.ad);
    }
    if (res.destroyed) return undefined;
    if (!(err instanceof sunucuda.AcmaHatasi)) return res.status(500).json({ error: 'Yedek SQL Server ile açılamadı.' });
    return res.status(422).json({ error: err.message, kod: err.kod });
  }
});
yerel.post('/sunucuda/kapat', async (req, res) => {
  const o = oturumGetir(req, req.body?.token);
  const adlar = [...(o?.gecici_vtler || [])];
  o?.gecici_vtler?.clear();
  const sonuc = await Promise.all(adlar.map((ad) => sunucuda.kapat(ad)));
  res.json({ kaldirildi: sonuc.every(Boolean), adlar: adlar.filter((_, i) => !sonuc[i]) });
});

// Şifreli ZIP: şifre bu istekte bir kez kullanılır, hiçbir yere yazılmaz.
router.post('/zip/ac', async (req, res) => {
  temizle();
  const { token, id, sifre } = req.body || {};
  const o = oturumGetir(req, token);
  const a = o?.zipler?.get(String(id || ''));
  if (!a) return res.status(400).json({ error: 'ZIP dosyası bulunamadı. Dosyayı yeniden seçin.' });
  if (typeof sifre !== 'string' || !sifre || sifre.length > 256) return res.status(400).json({ error: 'ZIP şifresini yazın.' });
  if (!yolGecerli(o, a.yol)) return res.status(409).json({ error: 'ZIP dosyası bulunamadı veya erişilemiyor. Dosyayı yeniden seçin.' });
  try {
    const r = await zipSonucu(a.yol, a.ad, sifre, istekIptali(res));
    if (oturumGetir(req, token) !== o) {
      for (const yol of r.geciciler) yedekIsleri.geciciSil(yol);
      diskleriSil(r.tablolar);
      return res.status(409).json({ error: 'Analizin süresi doldu. Dosyayı yeniden seçin.' });
    }
    for (const t of r.tablolar) {
      t.dosya_adi = a.ad;
      if (!t.yalniz_onizleme) t.dosya_ozeti = V.tabloOzeti(t);
    }
    o.zipler.delete(String(id));
    if (o.geciciler?.delete(a.yol)) yedekIsleri.geciciSil(a.yol);
    const yanit = sonucuEkle(req, o, r);
    return yanit ? res.json(yanit) : res.status(413).json({ error: BUTCE_HATASI });
  } catch (err) {
    if (res.destroyed) return undefined;
    return res.status(422).json({ error: okumaHatasiMetni(err), ...(err.zipKodu && { kod: err.zipKodu }) });
  }
});

// SQL Server yedeğinden seçilen tablonun satırları (yerelde bulunan ya da yüklenen yedek)
router.post('/yedek/hazirla', async (req, res) => {
  temizle();
  const { token, id } = req.body || {};
  const o = oturumGetir(req, token);
  const t = Number.isInteger(id) && o?.tablolar[id];
  if (!t?.sql_kaynak?.yedek) return res.status(400).json({ error: 'Tablo bulunamadı. Yedek dosyasını yeniden seçin.' });
  if (!t.yalniz_onizleme) return res.json({ tablo: ozet(t, id, req.user.id) });
  const yuklenen = t.sql_kaynak.yollar.every((yol) => o.geciciler?.has(yol));
  if (!yuklenen && (!Y.desteklenirMi().destek || t.sql_kaynak.yollar.some((yol) => !Y.gezginYolu(yol, undefined, true)))) {
    return res.status(409).json({ error: 'Yedek dosyası bulunamadı veya erişilemiyor. Dosyayı yeniden seçin.' });
  }
  try {
    const hazir = await Y.yedekTabloHazirla(t, butce.token, istekIptali(res));
    if (oturumGetir(req, token) !== o) {
      diskleriSil([hazir]);
      return res.status(409).json({ error: 'Analizin süresi doldu. Yedek dosyasını yeniden seçin.' });
    }
    diskleriEkle(o, [hazir]);
    if (o.tablolar[id] !== t) return res.json({ tablo: ozet(o.tablolar[id], id, req.user.id) });
    if (oturumBayti(o) - tabloBayti(t) + tabloBayti(hazir) > butce.token) return res.status(413).json({ error: BUTCE_HATASI });
    hazir.dosya_ozeti = V.tabloOzeti(hazir);
    o.tablolar[id] = hazir;
    baytButcesi(o, o.tablolar.length);
    res.json({ tablo: ozet(hazir, id, req.user.id) });
  } catch (err) {
    if (!res.writableEnded && !res.destroyed) res.status(422).json({ error: `Tablo okunamadı: ${okumaHatasiMetni(err)}` });
  }
});

// ---- Tablo birleştirme: stok, barkod ya da fiyat başka tablodaysa anahtar sütunla eklenir ----
const asilTablo = (o, id) => o.asillar?.get(id) || o.tablolar[id];
const tasinan = (t) => ({ kaynak: t.kaynak, basliklar: t.basliklar, turler: t.turler, satirlar: t.satirlar, disk: t.disk });
function birlestirilecek(o, id) {
  const t = Number.isInteger(id) && id >= 0 ? o?.tablolar[id] : null;
  if (!t) return { hata: 'Tablo bulunamadı. Dosyayı yeniden seçin.' };
  if (t.yalniz_onizleme) return { hata: 'Önce iki tablonun da aktarım satırlarını okuyun.' };
  return { t: asilTablo(o, id) };
}
function birlestirmeHatasi(res, err) {
  if (res.writableEnded || res.destroyed) return undefined;
  if (err?.code === 'AGIR_IS_SIRA_DOLU') return res.status(503).json({ error: 'Program şu anda meşgul; biraz sonra yeniden deneyin.' });
  return res.status(422).json({ error: `Tablolar birleştirilemedi: ${/bellek sınırını/.test(err?.message) ? err.message : 'satırlar işlenemedi.'}` });
}

router.post('/birlestir/oner', async (req, res) => {
  const o = oturumGetir(req, req.body?.token);
  const ana = birlestirilecek(o, req.body?.id);
  const ek = birlestirilecek(o, req.body?.ek);
  if (ana.hata || ek.hata) return res.status(400).json({ error: ana.hata || ek.hata });
  if (req.body.id === req.body.ek) return res.status(400).json({ error: 'Tablo kendisiyle birleştirilemez.' });
  try {
    const oneriler = await agirIs.calistir('veriAnahtarOner', { ana: tasinan(ana.t), ek: tasinan(ek.t) }, istekIptali(res));
    return res.json({ oneriler, sutunlar: ana.t.basliklar, ek_sutunlar: ek.t.basliklar });
  } catch (err) {
    return birlestirmeHatasi(res, err);
  }
});

// ekler tam listedir: her çağrı birleşmemiş hâlden başlar, boş liste birleştirmeyi kaldırır.
router.post('/birlestir', async (req, res) => {
  const { token, id, tur, ekler } = req.body || {};
  const o = oturumGetir(req, token);
  const ana = birlestirilecek(o, id);
  if (ana.hata) return res.status(400).json({ error: ana.hata });
  if (!Object.hasOwn(V.ALANLAR, String(tur))) return res.status(400).json({ error: 'Geçersiz veri türü' });
  if (!Array.isArray(ekler) || ekler.length > 5) return res.status(400).json({ error: 'En fazla 5 tablo eklenebilir.' });
  const onceki = o.tablolar[id];
  if (!ekler.length) {
    o.tablolar[id] = ana.t;
    o.asillar?.delete(id);
    return res.json({ tablo: ozet(ana.t, id, req.user.id) });
  }
  const liste = [];
  for (const e of ekler) {
    const ek = birlestirilecek(o, e?.id);
    if (ek.hata) return res.status(400).json({ error: ek.hata });
    if (e.id === id || liste.some((x) => x.id === e.id)) return res.status(400).json({ error: 'Her tablo bir kez eklenebilir ve kendisiyle birleştirilemez.' });
    const sutunVar = (n, t) => Number.isInteger(n) && n >= 0 && n < t.basliklar.length;
    if (!sutunVar(e.sutun, ana.t) || !sutunVar(e.ek_sutun, ek.t)) return res.status(400).json({ error: 'İki tabloyu bağlayan sütunları seçin.' });
    const es = V.eslestir(tur, ek.t.basliklar);
    const hareket = V.hareketListesiMi(ek.t.basliklar);
    const kip = V.bakiyeKipi(tur, ek.t, es).kip;
    const secili = (alanlar) => Object.keys(es).filter((i) => alanlar.includes(es[i])).map(Number);
    // Yürüyen bakiye ve hareket miktarı toplanınca yanlış sonuç verir; çok satırlıysa okunamaz bırakılır
    const reddet = [...(tur === 'urun' && hareket ? secili(['stok']) : []), ...(tur !== 'urun' && ['red', 'hepsi'].includes(kip) ? secili(['bakiye', 'alacak']) : [])];
    const topla = e.kural === 'ilk' ? [] : secili(['stok', 'bakiye', 'alacak']).filter((i) => !reddet.includes(i));
    liste.push({ id: e.id, t: ek.t, sutun: e.sutun, ek_sutun: e.ek_sutun, topla, reddet, kural: e.kural === 'ilk' ? 'ilk' : 'otomatik' });
  }
  // Fiş başlığı + fiş satırı gibi büyük satış tabloları bütün satırlarıyla dosyada birleştirilir
  const buyuk = ana.t.disk || liste.some((e) => e.t.disk)
    || (ana.t.satirlar.length > DISK_ESIGI && V.buyukTabloMu([...ana.t.basliklar, ...liste.flatMap((e) => e.t.basliklar)]));
  const diskYolu = buyuk ? yedekIsleri.geciciAc() : null;
  try {
    const kalan = butce.token - oturumBayti(o) + (o.asillar?.has(id) ? tabloBayti(onceki) : 0);
    const r = await agirIs.calistir('veriBirlestir', {
      ana: tasinan(ana.t), enCokBayt: Math.max(0, kalan), disk: diskYolu ? { yol: diskYolu, enCokSatir: EN_FAZLA_SATIR } : null,
      ekler: liste.map((e) => ({ tablo: tasinan(e.t), sutun: e.sutun, ek_sutun: e.ek_sutun, topla: e.topla, reddet: e.reddet }))
    }, istekIptali(res));
    if (oturumGetir(req, token) !== o || o.tablolar[id] !== onceki) {
      if (diskYolu) yedekIsleri.geciciSil(diskYolu);
      return res.status(409).json({ error: 'Tablo bu sırada değişti. Yeniden deneyin.' });
    }
    if (diskYolu) geciciEkle(o, diskYolu);
    const yeni = {
      ...ana.t, disk: r.disk, basliklar: r.basliklar, turler: r.turler, satirlar: r.satirlar, asil_basliklar: ana.t.basliklar,
      // Aynı adlı ikinci sütun ve toplanamayan sütun kendiliğinden eşleştirilmez
      esleme_basliklari: [...ana.t.basliklar, ...r.ek_sutunlar.map((s) => (s.cakisan || liste[s.ek].reddet.includes(s.sutun) ? '' : liste[s.ek].t.basliklar[s.sutun]))],
      dosya_ozeti: V.tabloOzeti(ana.t),
      birlestirme: liste.map((e, i) => ({
        id: e.id, kaynak: e.t.kaynak, sutun: e.sutun, ek_sutun: e.ek_sutun, kural: e.kural, baslik: ana.t.basliklar[e.sutun], ek_baslik: e.t.basliklar[e.ek_sutun], ...r.bilgi[i],
        uyari: tur === 'gecmis_satis' && r.bilgi[i].cok ? 'Bir satıra birden çok kayıt düştü ve yalnız ilki alındı. Satılan ürünlerin olduğu tabloyu asıl tablo yapın, fiş tablosunu ona ekleyin.' : e.reddet.length ? `${e.reddet.map((k) => e.t.basliklar[k]).join(', ')} hareket dökümünden geliyor; toplanmadı ve kendiliğinden eşleştirilmedi.` : null
      }))
    };
    (o.asillar ??= new Map()).set(id, ana.t);
    o.tablolar[id] = yeni;
    baytButcesi(o, o.tablolar.length);
    return res.json({ tablo: ozet(yeni, id, req.user.id) });
  } catch (err) {
    if (diskYolu) yedekIsleri.geciciSil(diskYolu);
    return birlestirmeHatasi(res, err);
  }
});

// Yüklenen yedek: gövde geçici dosyaya yazılır, bölünmüş yedekte öbür parçalar beklenir.
async function yedekAnaliz(req, res, ad, gecici) {
  let o = req.query.token ? oturumGetir(req, req.query.token) : null;
  if (!o) {
    if (oturumlar.size > 50) {
      yedekIsleri.geciciSil(gecici);
      return res.status(503).json({ error: 'Sunucu meşgul; biraz sonra deneyin' });
    }
    o = yeniOturum(req);
  }
  geciciEkle(o, gecici);
  let r = { tablolar: [], uyarilar: [], adaylar: [] };
  let yollar = [gecici];
  const kim = yedekIsleri.dosyaKimligi(gecici);
  if (kim?.tur === 'bak' && kim.parca > 1) {
    o.parcalar ??= new Map();
    const p = [...(o.parcalar.get(kim.takim) || []), gecici];
    if (p.length < kim.parca) {
      o.parcalar.set(kim.takim, p);
      yollar = null;
      r.uyarilar = [`${ad}: ${kim.parca} dosyaya bölünmüş yedeğin ${p.length}. parçası alındı. Kalan ${kim.parca - p.length} parçayı da yükleyin.`];
    } else {
      o.parcalar.delete(kim.takim);
      yollar = p;
    }
  }
  if (yollar) {
    r = await yedekSonucu(yollar, ad, istekIptali(res));
    for (const t of r.tablolar) t.dosya_adi = ad;
    if (oturumlar.get(o.token) !== o) r = { ...r, tablolar: [], adaylar: [] };
    if (!r.tablolar.length && !r.adaylar.length) {
      for (const yol of yollar) {
        o.geciciler.delete(yol);
        yedekIsleri.geciciSil(yol);
      }
    }
  }
  if (res.destroyed) return undefined;
  const yanit = sonucuEkle(req, o, r);
  return yanit ? res.json({ ...yanit, onceki_aktarim: null }) : res.status(413).json({ error: BUTCE_HATASI });
}
const YUKLEME_SINIRI = 150 * 1024 * 1024;
const COK_BUYUK = "Dosya 150 MB yükleme sınırından büyük. Eczam'ın kurulu olduğu bilgisayarda yukarıdaki \"Klasör seç\" ya da \"Bilgisayarı tara\" ile seçin; orada bu sınır yoktur.";
const cokBuyuk = (res) => res.set('Connection', 'close').status(413).json({ error: COK_BUYUK });
async function yedekYukle(req, res, next) {
  const ad = String(req.query.ad || '').slice(0, 200);
  if (!yedekIsleri.yedekUzantisiMi(ad)) return next();
  temizle();
  try {
    const g = await yedekIsleri.govdeyiYaz(req, YUKLEME_SINIRI);
    if (!g) return cokBuyuk(res);
    if (!g.boy) {
      yedekIsleri.geciciSil(g.yol);
      return res.status(400).json({ error: 'Dosya gönderilmedi' });
    }
    return await yedekAnaliz(req, res, ad, g.yol);
  } catch (err) {
    console.error('Yedek yukleme hatasi', err?.code || err?.name);
    if (!res.headersSent && !res.destroyed) res.status(500).json({ error: 'Dosya alınamadı. Diskte boş yer olduğunu kontrol edip yeniden deneyin.' });
    return undefined;
  }
}

async function zipAnaliz(req, res, o, ad, sifreli) {
  const gecici = yedekIsleri.geciciAc();
  geciciEkle(o, gecici);
  const birak = () => { o.geciciler.delete(gecici); yedekIsleri.geciciSil(gecici); };
  let r;
  try {
    await fs.promises.writeFile(gecici, req.body, { mode: 0o600 });
    r = sifreli ? { tablolar: [], uyarilar: [], sifreliler: [{ ad, yol: gecici }] } : await zipSonucu(gecici, ad, null, istekIptali(res));
  } catch (err) {
    birak();
    if (res.destroyed) return undefined;
    if (err.code) return res.status(500).json({ error: 'Dosya alınamadı. Diskte boş yer olduğunu kontrol edip yeniden deneyin.' });
    r = { tablolar: [], uyarilar: [`${ad}: ${okumaHatasiMetni(err)}`] };
  }
  if (!sifreli) birak();
  for (const t of r.tablolar) {
    t.dosya_adi = ad;
    if (!t.yalniz_onizleme) t.dosya_ozeti = V.tabloOzeti(t);
  }
  if (res.destroyed || oturumlar.get(o.token) !== o) {
    for (const yol of r.geciciler || []) yedekIsleri.geciciSil(yol);
    diskleriSil(r.tablolar);
    return res.destroyed ? undefined : res.status(409).json({ error: 'Analizin süresi doldu. Dosyayı yeniden seçin.' });
  }
  const yanit = sonucuEkle(req, o, r);
  return yanit ? res.json({ ...yanit, onceki_aktarim: null }) : res.status(413).json({ error: BUTCE_HATASI });
}

// Aktarim sonrasi katalog duzenleme (TITCK ile tamamlama, ad temizligi)
router.post('/duzenle', (req, res) => res.json(V.katalogDuzenle()));

router.get('/alanlar', (req, res) => res.json({ alanlar: Object.fromEntries(Object.entries(V.ALANLAR).map(([k, v]) => [k, Object.keys(v)])), turler: V.TUR_ADLARI }));

const hamGovde = express.raw({ type: () => true, limit: YUKLEME_SINIRI });
function govdeOku(req, res, next) {
  // Bildirilen boy sınırı aşıyorsa gövde beklenmeden yanıt verilir
  if (Number(req.headers['content-length'] || 0) > YUKLEME_SINIRI) return cokBuyuk(res);
  return hamGovde(req, res, (err) => (err?.type === 'entity.too.large' ? cokBuyuk(res) : next(err)));
}

// Dosya yukle (ham govde, ?ad=dosya.xlsx&token=...): ayni token'a birden fazla dosya eklenebilir
router.post('/analiz', yedekYukle, govdeOku, async (req, res) => {
  temizle();
  if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(400).json({ error: 'Dosya gönderilmedi' });
  const ad = String(req.query.ad || 'dosya').slice(0, 200);
  // Uzantısı farklı kaydedilmiş SQL Server yedeği içeriğinden tanınır.
  if (yedekIsleri.kimlik(req.body.subarray(0, 512))) {
    const gecici = yedekIsleri.geciciAc();
    try {
      fs.writeFileSync(gecici, req.body, { mode: 0o600 });
    } catch {
      yedekIsleri.geciciSil(gecici);
      return res.status(500).json({ error: 'Dosya alınamadı. Diskte boş yer olduğunu kontrol edip yeniden deneyin.' });
    }
    return yedekAnaliz(req, res, ad, gecici);
  }
  let o = req.query.token ? oturumGetir(req, req.query.token) : null;
  if (!o) {
    if (oturumlar.size > 50) return res.status(503).json({ error: 'Sunucu meşgul; biraz sonra deneyin' });
    o = yeniOturum(req);
  }
  // Şifreli ya da içinde SQL Server yedeği olan ZIP diske alınır ve oradan açılır.
  const zip = /\.(xlsx|xlsm)$/i.test(ad) ? null : Z.incele(req.body);
  if (zip) return zipAnaliz(req, res, o, ad, zip.sifreli);
  let cozum;
  try {
    cozum = await dosyaCoz({ veri: req.body, ad, yukleme: true }, istekIptali(res));
  } catch (err) {
    if (!o.tablolar.length && oturumlar.get(o.token) === o) oturumSil(o.token);
    if (res.destroyed) return undefined;
    if (err?.code === 'AGIR_IS_SIRA_DOLU') return res.status(503).json({ error: 'Program şu anda meşgul; biraz sonra yeniden deneyin.' });
    return res.status(422).json({ error: 'Dosya okunamadı. Daha küçük parçalar hâlinde yüklemeyi deneyin.' });
  }
  const { tablolar, uyarilar, dosyaOzeti } = cozum;
  if (res.destroyed || oturumlar.get(o.token) !== o) {
    diskleriSil(tablolar);
    return res.destroyed ? undefined : res.status(409).json({ error: 'Analizin süresi doldu. Dosyayı yeniden seçin.' });
  }
  diskleriEkle(o, tablolar);
  for (const t of tablolar) t.dosya_adi = ad;
  const ilk = o.tablolar.length;
  o.tablolar.push(...tablolar.slice(0, dosyaYeri(o)));
  if (!baytButcesi(o, ilk)) return res.status(413).json({ error: BUTCE_HATASI });
  const ozetler = o.tablolar.map((t, i) => ozet(t, i, req.user.id));
  const oncekiAktarim = V.oncekiAktarimBul(dosyaOzeti);
  res.json({ token: o.token, uyarilar, tablolar: ozetler.slice(ilk), otomatik: otomatikOner(ozetler), onceki_aktarim: oncekiAktarim });
});

function istekCoz(req, is) {
  const o = oturumGetir(req, req.body && req.body.token);
  if (!o) return { hata: 'Yüklenen dosyaların süresi doldu; yeniden yükleyin' };
  const t = o.tablolar[Number(is.id)];
  if (!t) return { hata: 'Tablo bulunamadı' };
  if (t.sql_kaynak && !t.sql_kaynak.yedek && !Y.desteklenirMi().destek) return { hata: 'Yerel veritabanı aktarımı bu ortamda kapalı.' };
  if (t.yalniz_onizleme) return { hata: 'Önce tablonun aktarım satırlarını okuyun.' };
  if (!Object.hasOwn(V.ALANLAR, is.tur)) return { hata: 'Geçersiz veri türü' };
  const eslestirme = {};
  const kullanilan = new Set();
  for (const [i, alan] of Object.entries(is.eslestirme || {})) {
    if (!/^(0|[1-9]\d*)$/.test(i) || Number(i) >= t.basliklar.length || !Object.hasOwn(V.ALANLAR[is.tur], alan)) continue;
    if (is.tur === 'gecmis_satis' && yasakSutunlar(t).includes(Number(i))) return { hata: `"${t.basliklar[i]}" sütunu kimlik, tanı ya da reçete bilgisi içeriyor; geçmiş satışlara alınmaz.` };
    if (kullanilan.has(alan)) return { hata: 'Bir alan birden fazla sütuna eşleştirilemez.' };
    kullanilan.add(alan);
    eslestirme[i] = alan;
  }
  const eksik = V.eksikAlan(is.tur, eslestirme);
  if (eksik) return { hata: `${t.kaynak}: ${eksik}` };
  // Silinmiş/pasif satır süzgeci: sütun ve dışarıda kalacak değer
  const haric = is.haric === undefined ? [] : is.haric;
  if (!Array.isArray(haric) || haric.length > 12 || haric.some((h) => !Number.isInteger(h?.sutun) || h.sutun < 0 || h.sutun >= t.basliklar.length || typeof h.deger !== 'string' || !h.deger || h.deger.length > 60)) {
    return { hata: 'Dışarıda bırakılacak satır seçimi geçersiz.' };
  }
  return { t, eslestirme, haric: haric.map(({ sutun, deger }) => ({ sutun, deger: V.bayrakDegeri(deger) })) };
}
// Hedef şube: istekte yoksa kullanıcının şubesi. Başka şube yalnız yöneticiye ve kayıtlı şubeye açıktır.
const cokSubeli = () => db.prepare('SELECT COUNT(*) AS n FROM subeler').get().n > 1;
const SUBE_HATASI = 'Seçilen şube bulunamadı ya da bu şubeye yetkiniz yok.';
function subeBelirle(req, res, next) {
  const ham = req.body?.sube_id ?? req.query.sube_id;
  if (ham === undefined || ham === null || ham === '') {
    req.hedefSube = req.user.sube_id;
    return next();
  }
  const id = Number(ham);
  if (!Number.isSafeInteger(id) || (id !== req.user.sube_id && req.user.rol !== 'admin') || !db.prepare('SELECT 1 FROM subeler WHERE id = ?').get(id)) {
    return res.status(403).json({ error: SUBE_HATASI });
  }
  req.hedefSube = id;
  req.subeSecildi = true;
  return next();
}
const secenek = (req, kuru) => ({
  subeId: req.hedefSube,
  kullaniciId: req.user.id,
  stokUzerineYaz: req.body.stok_uzerine_yaz !== false,
  mevcutStokKalsin: req.body.mevcut_stok_kalsin === true,
  stogaDokunma: req.body.stoga_dokunma === true,
  geriCagirmaOnay: req.body.geri_cagirma_onay === true,
  fiyatGuncelle: req.body.fiyat_guncelle !== false,
  kuru
});

router.post('/profil', (req, res) => {
  const c = istekCoz(req, req.body || {});
  if (c.hata) return res.status(400).json({ error: c.hata });
  const ad = String(req.body.ad || '').trim();
  if (!ad || ad.length > 80) return res.status(400).json({ error: 'Profil adı 1–80 karakter olmalı.' });
  db.prepare(`INSERT INTO veri_tasima_profilleri (kullanici_id, baslik_imzasi, ad, tur, eslestirme)
    VALUES (?, ?, ?, ?, ?) ON CONFLICT (kullanici_id, baslik_imzasi) DO UPDATE SET
    ad = excluded.ad, tur = excluded.tur, eslestirme = excluded.eslestirme`)
    .run(req.user.id, V.baslikImzasi(c.t.basliklar), ad, req.body.tur, JSON.stringify(c.eslestirme));
  res.json({ ad });
});

// Geçmiş satışların denemesi işçide yapılır: yüz binlerce satırda kasalar beklemez, yazma kilidi alınmaz.
const gecmisKuru = (req, liste, iptal) => agirIs.calistir('gecmisSatisKuru', {
  subeId: req.hedefSube, hazir: liste.map((h) => ({ t: gecmisSatis.isTablosu(h.t), eslestirme: h.eslestirme, haric: h.haric }))
}, { ...iptal, zamanAsimi: 10 * 60 * 1000 });
// Ürün, müşteri ve tedarikçi denemesi de işçide yapılır. Tablonun yalnız denemede okunan alanları gider (kaynak bağlantı bilgisi gitmez).
const denemeTablosu = (t) => ({ ...tasinan(t), asil_basliklar: t.asil_basliklar, kesildi: t.kesildi, toplam_satir: t.toplam_satir, kesme_uyarisi: t.kesme_uyarisi });
const kuruCalistir = (req, liste, { tek = false, ...iptal } = {}) => agirIs.calistir('veriKuruCalistir', {
  tek, secenekler: secenek(req, true), hazir: liste.map((h) => ({ tur: h.tur, t: denemeTablosu(h.t), eslestirme: h.eslestirme, haric: h.haric }))
}, { ...iptal, zamanAsimi: 10 * 60 * 1000 });
// İstemci gittiyse yanıt yoktur; sıra doluysa komşularıyla aynı yanıt, başka hata eskisi gibi genel hata yanıtına gider
function kuruHatasi(res, err) {
  if (err?.code === 'AGIR_IS_SIRA_DOLU' || res.writableEnded || res.destroyed) return denemeHatasi(res, err);
  throw err;
}
function denemeHatasi(res, err) {
  if (res.writableEnded || res.destroyed) return undefined;
  if (err?.code === 'AGIR_IS_SIRA_DOLU') return res.status(503).json({ error: 'Program şu anda meşgul; biraz sonra yeniden deneyin.' });
  return res.status(422).json({ error: 'Satış geçmişi okunamadı. Dosyayı yeniden seçip deneyin.' });
}

// Kuru calistirma (tek tablo): kac kayit eklenecek / guncellenecek / atlanacak / hatali
router.post('/onizle', subeBelirle, async (req, res) => {
  const c = istekCoz(req, req.body || {});
  if (c.hata) return res.status(400).json({ error: c.hata });
  let rapor;
  if (req.body.tur === 'gecmis_satis') {
    try {
      [rapor] = await gecmisKuru(req, [c], istekIptali(res));
    } catch (err) {
      return denemeHatasi(res, err);
    }
  } else {
    try {
      rapor = await kuruCalistir(req, [{ ...c, tur: req.body.tur }], { tek: true, ...istekIptali(res) });
    } catch (err) {
      return kuruHatasi(res, err);
    }
  }
  const onceki = V.oncekiAktarimBul(V.tabloOzeti(c.t));
  if (onceki) rapor.onceki_aktarim = onceki;
  res.json(rapor);
});

function aktarimHazirla(req) {
  const islemler = Array.isArray(req.body && req.body.islemler) ? req.body.islemler : [];
  if (!islemler.length) return { hata: 'Aktarılacak tablo seçilmedi' };
  const hazir = [];
  const idler = new Set();
  for (const is of islemler) {
    if (!is || idler.has(Number(is.id))) return { hata: 'Bir tablo yalnızca bir kez aktarılabilir.' };
    const c = istekCoz(req, is);
    if (c.hata) return c;
    idler.add(Number(is.id));
    hazir.push({ ...c, tur: is.tur });
  }
  // Geçmiş satışlar en sonda: aynı anda gelen ürün ve müşterilerle de eşleşir
  const sira = { tedarikci: 0, musteri: 1, urun: 2, gecmis_satis: 3 };
  hazir.sort((a, b) => sira[a.tur] - sira[b.tur]);
  return { hazir };
}

// Kuru calistirma (secili tum tablolar): hicbir sey yazmadan rapor ve karsilastirma doner
router.post('/kuru-calistir', subeBelirle, async (req, res) => {
  const { hazir, hata } = aktarimHazirla(req);
  if (hata) return res.status(400).json({ error: hata });
  const gecmis = hazir.filter((h) => h.tur === 'gecmis_satis');
  const kartlar = hazir.filter((h) => h.tur !== 'gecmis_satis');
  const iptal = istekIptali(res);
  let rapor;
  try {
    rapor = kartlar.length ? await kuruCalistir(req, kartlar, iptal) : V.kuruCalistir([], { icIslem: false });
  } catch (err) {
    return kuruHatasi(res, err);
  }
  if (gecmis.length) {
    let raporlar;
    try {
      raporlar = await gecmisKuru(req, gecmis, iptal);
    } catch (err) {
      return denemeHatasi(res, err);
    }
    const toplam = { eklendi: 0, guncellendi: 0, atlandi: 0, hatali: 0 };
    for (const r of raporlar) {
      for (const k of Object.keys(toplam)) toplam[k] += r[k];
      if (r.gecmis.eslesmeyen && gecmis.length < hazir.length) r.dikkat.push('Seçili ürün ve müşteri listeleri satışlardan önce aktarılır; eşleşmeyen sayısı aktarımda azalabilir.');
    }
    rapor.tablolar.push(...raporlar);
    rapor.turler.gecmis_satis = toplam;
    // Yalnız geçmiş satış varsa stok ve bakiye karşılaştırması anlamsızdır
    if (gecmis.length === hazir.length) rapor.karsilastirma = null;
  }
  const onceki = V.oncekiAktarimBul(V.dosyaOzetiHesapla(hazir), hazir.map((h) => V.tabloOzeti(h.t)));
  res.json({ ...rapor, onceki_aktarim: onceki });
});

// Yedek ya da geri çağırma denemesi beklenirken ikinci aktarım başlamasın
const dogrudanAktarilan = new Set();
function surenAktarim(veritabani) {
  return dogrudanAktarilan.has(veritabani) || [...aktarimlar.values()].some((is) => is.durum === 'suruyor' && is.veritabani === veritabani);
}

const yedekHatasiMetni = (mesaj) => 'Aktarımdan önce otomatik yedek alınamadı: ' + (mesaj || 'bilinmeyen hata');

// Dosyada geri cagrilan parti varsa onay yaniti. Kuru calistirma yalniz subede acik kayit ve dosyada o partinin numarasi varsa yapilir.
async function geriCagirmaUyarisi(req, hazir) {
  if (req.body.geri_cagirma_onay === true || req.body.stoga_dokunma === true) return null;
  const lotlar = new Set([...GC.cagrilanUrunler(req.hedefSube).keys()].flatMap((id) => [...GC.acikLotlar(req.hedefSube, id).keys()]));
  if (!lotlar.size) return null;
  const supheli = hazir.filter((h) => {
    const sutun = h.tur === 'urun' && Object.keys(h.eslestirme).find((i) => h.eslestirme[i] === 'parti_no');
    const oku = hucreOkuyucu(h.t);
    return sutun && h.t.satirlar.some((satir) => lotlar.has(GC.lotAnahtari(oku(satir, Number(sutun)))));
  });
  if (!supheli.length) return null;
  // İstemci ayrılsa da aktarım başlar; bu deneme bu yüzden iptal edilmez
  const urunler = new Map((await kuruCalistir(req, supheli)).tablolar.flatMap((s) => s.geri_cagirma || []).map((u) => [`${u.ilac_id}:${u.parti_no}`, u]));
  return GC.girisUyarisi(req.hedefSube, [...urunler.values()].map((u) => ({ ilac_id: u.ilac_id, ad: u.ad, partiler: [u.parti_no] })));
}

// Cift kayit denetimi + aktarim oncesi zorunlu otomatik yedek + veri_aktarimlari kaydi.
// yedekIsciye: dosya veritabaninda yedek aktarim iscisinde, yazmadan hemen once alinir;
// istek yalnizca denetim ve kaydi bekler (kabul ile yedek/commit zamani ayrilir).
async function aktarimBaslatHazirlik(req, hazir, { yedekIsciye = false } = {}) {
  const dosyaOzeti = V.dosyaOzetiHesapla(hazir);
  const tekilOzetler = hazir.map((h) => V.tabloOzeti(h.t));
  const onceki = V.oncekiAktarimBul(dosyaOzeti, tekilOzetler);
  if (onceki && req.body.yine_de_aktar !== true) {
    return {
      status: 409,
      body: {
        error: 'Bu dosya daha önce aktarılmış. Yine de aktarmak istiyorsanız onaylayın.',
        kod: 'cift_aktarim',
        onceki_aktarim: onceki
      }
    };
  }
  const farkli = gecmisSatis.farkliEslestirmeVarMi(hazir, req.hedefSube);
  if (farkli) {
    return {
      status: 409,
      body: {
        error: `Bu satışlar daha önce başka bir sütun eşleştirmesiyle alınmış ("${farkli.dosya_adi}"). Yeniden almadan önce o aktarımı geri alın; yoksa satışlar iki kez görünür.`,
        kod: 'gecmis_farkli_eslestirme'
      }
    };
  }
  const geriCagirma = await geriCagirmaUyarisi(req, hazir);
  if (geriCagirma) return { status: 409, body: geriCagirma };
  let yedekSonuc = null;
  try {
    aktarimIzleriniTemizle();
    if (!yedekIsciye) {
      yedekSonuc = await yedek.gunlukYedekAl({ zorla: true, bekle: true });
      if (!yedekSonuc || !yedekSonuc.alindi) {
        throw new Error(yedekSonuc?.sebep || 'yedek oluşturulamadı');
      }
    }
  } catch (err) {
    return {
      status: 500,
      body: { error: yedekHatasiMetni(err?.message), kod: 'yedek_alinamadi' }
    };
  }
  const dosyaAdi = [...new Set(hazir.map((h) => h.t.dosya_adi || h.t.kaynak))].join(', ').slice(0, 200);
  const aktarimId = V.aktarimKaydiOlustur({
    subeId: req.hedefSube,
    kullaniciId: req.user.id,
    dosyaAdi,
    dosyaOzeti,
    tekilOzetler,
    yedekDosyasi: yedekSonuc?.dosya || null
  });
  return { aktarimId, yedekDosyasi: yedekSonuc?.dosya || null, dosyaAdi, dosyaOzeti };
}

// arkaIs: yedek beklenirken geri yükleme başlarsa aktarılan satırlar kaybolurdu; geri yükleme bunun bitmesini bekler.
router.post('/aktar', subeBelirle, (req, res) => arkaIs(async () => {
  const veritabani = veritabaniDosyasi();
  if (surenAktarim(veritabani)) return res.status(409).json({ error: 'Bu veritabanında aktarım sürüyor.' });
  const { hazir, hata } = aktarimHazirla(req);
  if (hata) return res.status(400).json({ error: hata });
  if (veritabani && hazir.some((h) => h.tur === 'gecmis_satis')) return res.status(400).json({ error: 'Geçmiş satışlar arka planda aktarılır (/aktarim).' });
  dogrudanAktarilan.add(veritabani);
  let on;
  try {
    on = await aktarimBaslatHazirlik(req, hazir);
  } finally {
    dogrudanAktarilan.delete(veritabani);
  }
  if (on.status) return res.status(on.status).json(on.body);
  const sonuclar = tablolariAktar(hazir, { ...secenek(req, false), aktarimId: on.aktarimId });
  const ozet = V.aktarimKaydiTamamla(on.aktarimId, sonuclar);
  // Istenirse aktarimdan sonra katalog kendiliginden duzenlenir
  res.json({
    aktarim_id: on.aktarimId,
    yedek_dosyasi: on.yedekDosyasi,
    sonuclar,
    karsilastirma: ozet.karsilastirma,
    duzenleme: req.body.duzenle ? V.katalogDuzenle() : null
  });
}, { bekle: true }));

// Aktarılan büyük tablonun dosyası, analiz kapansa da aktarım bitene kadar silinmez.
function dosyalariAyir(hazir) {
  const yollar = hazir.filter((h) => h.tur === 'gecmis_satis' && h.t.disk).map((h) => h.t.disk.yol);
  const sahipler = yollar.map((yol) => [...oturumlar.values()].find((o) => o.geciciler?.delete(yol)));
  return () => yollar.forEach((yol, i) => {
    const o = sahipler[i];
    if (o && oturumlar.get(o.token) === o) o.geciciler.add(yol);
    else yedekIsleri.geciciSil(yol);
  });
}

// Hazırlığı süren /aktarim istekleri: aynı kimlikle yinelenen istek ilkinin sonucunu bekler
const hazirlananlar = new Map();
// arkaIs: hazırlık beklenirken geri yükleme başlamasın; aktarım işçisi başlayınca geri yükleme onu ayrıca bekler.
router.post('/aktarim', subeBelirle, (req, res) => arkaIs(() => aktarimIstegi(req, res), { bekle: true }));
async function aktarimIstegi(req, res) {
  temizle();
  const veritabani = veritabaniDosyasi();
  const id = String(req.body?.is_id || '');
  if (!/^[a-f0-9]{36}$/.test(id)) return res.status(400).json({ error: 'Aktarım kimliği geçersiz.' });
  while (hazirlananlar.has(id)) await hazirlananlar.get(id);
  const mevcut = aktarimlar.get(id);
  if (mevcut?.veritabani === veritabani && mevcut.kullanici === req.user.id) return res.status(202).json({ id, aktarim_id: mevcut.aktarim_id });
  if (mevcut || surenAktarim(veritabani)) return res.status(409).json({ error: 'Bu veritabanında başka bir aktarım sürüyor.' });
  if (aktarimlar.size >= 100) return res.status(503).json({ error: 'Aktarım hizmeti meşgul. Biraz sonra yeniden deneyin.' });
  const { hazir, hata } = aktarimHazirla(req);
  if (hata) return res.status(400).json({ error: hata });
  let on;
  const hazirlik = Promise.withResolvers();
  hazirlananlar.set(id, hazirlik.promise);
  dogrudanAktarilan.add(veritabani);
  try {
    on = await aktarimBaslatHazirlik(req, hazir, { yedekIsciye: Boolean(veritabani) });
  } finally {
    dogrudanAktarilan.delete(veritabani);
    hazirlananlar.delete(id);
    hazirlik.resolve();
  }
  if (on.status) return res.status(on.status).json(on.body);
  const iptal = new SharedArrayBuffer(4);
  // mola: geçmiş satış yazılırken her partiden sonra yazma kilidi bu kadar boş kalır (ms)
  const secenekler = { ...secenek(req, false), aktarimId: on.aktarimId, ...(veritabani && { iptal, mola: 12 }) };
  const isciTablolari = hazir.map((h) => (h.tur === 'gecmis_satis' ? { ...h, t: gecmisSatis.isTablosu(h.t) } : h));
  const is = {
    kullanici: req.user.id, veritabani, zaman: Date.now(), durum: 'suruyor',
    asama: veritabani ? 'yedek' : 'aktarim', sureler: { yedek_ms: null, aktarim_ms: null },
    islenen: 0, toplam: hazir.reduce((n, h) => n + (h.tur === 'gecmis_satis' ? satirSayisi(h.t) : h.t.satirlar.length), 0), sonuclar: [],
    iptal: veritabani && hazir.some((h) => h.tur === 'gecmis_satis') ? iptal : null, iptal_istendi: false,
    duzenle: Boolean(req.body.duzenle), duzenleme: null, hata: null, kod: null,
    aktarim_id: on.aktarimId, yedek_dosyasi: on.yedekDosyasi, karsilastirma: null
  };
  const duzenlemeYap = () => {
    if (!is.duzenle) return;
    try {
      is.duzenleme = V.katalogDuzenle();
    } catch (err) {
      console.error('Katalog duzenleme hatasi', err.message);
    }
  };
  aktarimlar.set(id, is);
  if (!veritabani) {
    is.sonuclar = tablolariAktar(hazir, secenekler, (n) => { is.islenen = n; });
    is.karsilastirma = V.aktarimKaydiTamamla(on.aktarimId, is.sonuclar).karsilastirma;
    duzenlemeYap();
    is.asama = 'bitti';
    is.durum = 'tamamlandi';
  } else {
    const aktifBaglanti = dbContext.getStore();
    try {
      // Aktarim yazarken normal API okumalarinin kilitlenmemesi icin.
      const { journal_mode } = db.prepare('PRAGMA journal_mode = WAL').get();
      if (journal_mode !== 'wal') throw new Error('WAL etkinleştirilemedi');
      // Isci ana surecin ortamini devralir (yedek/belge klasoru, yedek sifresi);
      // kendi db.js semasini bellekte kurar ve asil dosyaya ayri baglantiyla yazar.
      const worker = new Worker(path.join(__dirname, '..', 'veriTasimaIsci.js'), {
        workerData: { veritabani, hazir: isciTablolari, secenekler, yedekAl: true }
      });
      gecmisSatis.surenler.add(on.aktarimId);
      const birakDosyalar = dosyalariAyir(hazir);
      const yaziciBitti = arkaYaziciBasladi(veritabani);
      worker.once('exit', yaziciBitti);
      worker.on('message', (mesaj) => {
        if (mesaj.yedek !== undefined) {
          is.yedek_dosyasi = mesaj.yedek;
          is.sureler.yedek_ms = Math.round(mesaj.yedekMs);
          is.asama = 'aktarim';
        }
        if (mesaj.yedekHatasi !== undefined) {
          // Hicbir satir yazilmadi; neden her tablo sonucunda da gorunur.
          is.hata = yedekHatasiMetni(mesaj.yedekHatasi);
          is.kod = 'yedek_alinamadi';
          is.sonuclar = hazir.map((h) => ({ kaynak: h.t.kaynak, tur: h.tur, hata: is.hata + '; hiçbir kayıt değiştirilmedi.' }));
        }
        if (mesaj.islenen !== undefined) is.islenen = mesaj.islenen;
        if (mesaj.sonuc) is.sonuclar.push(mesaj.sonuc);
        if (mesaj.sonuclar) is.sonuclar = mesaj.sonuclar;
        if (mesaj.aktarimMs !== undefined) is.sureler.aktarim_ms = Math.round(mesaj.aktarimMs);
      });
      worker.on('error', (err) => console.error('Aktarim iscisi hatasi', err?.message)); // Durum exit olayinda kaydedilir.
      worker.on('exit', (kod) => {
        const basarili = kod === 0 && !is.hata;
        gecmisSatis.surenler.delete(on.aktarimId);
        birakDosyalar();
        const bitir = () => {
          // İşçi yarıda kapandıysa geçmiş satışlar görünür olmamıştır; kalan satırlar arkada silinir
          if (!basarili && isciTablolari.some((h) => h.tur === 'gecmis_satis') && !gecmisSatis.gecmisVarMi(on.aktarimId)) {
            is.sonuclar = is.sonuclar.map((s) => (s.tur === 'gecmis_satis' && !s.hata ? { kaynak: s.kaynak, tur: s.tur, hata: 'Aktarım kesildi; geçmiş satışların hiçbiri yazılmadı.' } : s));
            gecmisSatis.arkadaTemizle();
          }
          try {
            is.karsilastirma = V.aktarimKaydiTamamla(on.aktarimId, is.hata ? [] : is.sonuclar, { hatali: !basarili }).karsilastirma;
          } catch (err) {
            console.error('Aktarim ozeti kaydedilemedi', err.message);
          }
          if (basarili) duzenlemeYap();
        };
        if (aktifBaglanti) dbContext.run(aktifBaglanti, bitir);
        else bitir();
        is.asama = 'bitti';
        is.durum = basarili ? 'tamamlandi' : 'kesildi';
        is.zaman = Date.now();
      });
    } catch {
      aktarimlar.delete(id);
      V.aktarimKaydiTamamla(on.aktarimId, [], { hatali: true });
      return res.status(503).json({ error: 'Aktarım başlatılamadı.' });
    }
  }
  res.status(202).json({ id, aktarim_id: on.aktarimId, yedek_dosyasi: on.yedekDosyasi });
}

router.get('/aktarimlar', subeBelirle, (req, res) => {
  const subeId = req.subeSecildi ? req.hedefSube : null;
  res.set('Cache-Control', 'no-store').json({ aktarimlar: V.aktarimlariListele(req.query.limit, subeId) });
});

// Geri alma aktarımın yapıldığı şubeye bağlıdır
function aktarimSubesi(req, res, next) {
  if (req.subeSecildi || cokSubeli()) {
    const kayit = db.prepare('SELECT sube_id FROM veri_aktarimlari WHERE id = ?').get(Number(req.params.id) || 0);
    if (kayit && kayit.sube_id !== req.hedefSube) return res.status(409).json({ error: 'Bu aktarım seçili şubeye ait değil. Aktarımın yapıldığı şubeyi seçin.' });
  }
  return next();
}

// Geri almadan önce ne kalkacağını gösterir; hiçbir şey değiştirmez
router.get('/aktarimlar/:id/geri-al-onizleme', subeBelirle, aktarimSubesi, async (req, res) => {
  try {
    const onizleme = V.geriAlmaOnizleme(req.params.id);
    const gecmis = gecmisSatis.gecmisVarMi(onizleme.id) ? await agirIs.calistir('gecmisSatisOzet', { aktarimId: onizleme.id }) : null;
    return res.set('Cache-Control', 'no-store').json({ ...onizleme, gecmis_satis: gecmis });
  } catch (err) {
    if (err instanceof V.GeriAlmaHatasi) return res.status(err.status).json({ error: err.message });
    return res.status(503).json({ error: 'Geri alma dökümü hazırlanamadı. Biraz sonra yeniden deneyin.' });
  }
});

// Eski programdan gelen satışlarda hiçbir ürüne bağlanmayan ürün adları
router.get('/gecmis-satis/eslesmeyen', subeBelirle, async (req, res) => {
  try {
    return res.set('Cache-Control', 'no-store').json(await agirIs.calistir('gecmisSatisEslesmeyen', { subeId: req.hedefSube, sayfa: Number(req.query.sayfa) || 1 }));
  } catch {
    return res.status(503).json({ error: 'Liste hazırlanamadı. Biraz sonra yeniden deneyin.' });
  }
});

router.post('/aktarimlar/:id/geri-al', subeBelirle, aktarimSubesi, (req, res) => {
  if (surenAktarim(veritabaniDosyasi())) return res.status(409).json({ error: 'Bu veritabanında aktarım sürüyor.' });
  try {
    res.json(V.aktarimiGeriAl(req.params.id, req.user.id));
  } catch (err) {
    if (err instanceof V.GeriAlmaHatasi) return res.status(err.status).json({ error: err.message });
    console.error('Aktarim geri alma hatasi', err.message);
    res.status(500).json({ error: 'Aktarım geri alınamadı.' });
  }
});

router.get('/aktarim/:id/hatalar.csv', (req, res) => {
  temizle();
  const is = aktarimlar.get(req.params.id);
  if (!is || is.kullanici !== req.user.id || is.veritabani !== veritabaniDosyasi()) {
    return res.status(404).json({ error: 'Aktarım durumu bulunamadı.' });
  }
  let sonuclar = is.sonuclar;
  if (req.query.tablo !== undefined) {
    const idx = Number(req.query.tablo);
    const s = Number.isInteger(idx) ? is.sonuclar[idx] : null;
    if (!s) return res.status(404).json({ error: 'Tablo sonucu bulunamadı.' });
    sonuclar = [s];
  }
  const kayitlar = sonuclar.flatMap((s) => s.hata_kayitlari || []);
  res.set('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="aktarim-hatalari.csv"');
  res.send(V.hatalarCsv(kayitlar));
});

// Sürmekte olan aktarımı durdurur; işçi iki parti arasında bakar ve yazdığı geçmiş satışları siler
router.post('/aktarim/:id/iptal', (req, res) => {
  const is = aktarimlar.get(req.params.id);
  if (!is || is.kullanici !== req.user.id || is.veritabani !== veritabaniDosyasi()) return res.status(404).json({ error: 'Aktarım durumu bulunamadı.' });
  if (is.durum !== 'suruyor' || !is.iptal) return res.status(409).json({ error: 'Bu aktarım artık iptal edilemez.' });
  Atomics.store(new Int32Array(is.iptal), 0, 1);
  is.iptal_istendi = true;
  return res.json({ ok: true });
});

router.get('/aktarim/:id', (req, res) => {
  temizle();
  const is = aktarimlar.get(req.params.id);
  if (!is || is.kullanici !== req.user.id || is.veritabani !== veritabaniDosyasi()) {
    return res.status(404).json({ error: 'Aktarım durumu bulunamadı. Tekrar yüklemeden önce mevcut kayıtları kontrol edin.' });
  }
  const sonuclar = is.sonuclar.map(({ hata_kayitlari, ...sonuc }) => ({ ...sonuc, hata_sayisi: hata_kayitlari?.length ?? 0 }));
  res.set('Cache-Control', 'no-store').json({
    durum: is.durum,
    asama: is.asama,
    sureler: is.sureler,
    hata: is.hata,
    kod: is.kod,
    islenen: is.islenen,
    toplam: is.toplam,
    sonuclar,
    duzenleme: is.duzenleme,
    iptal_edilebilir: Boolean(is.iptal) && is.durum === 'suruyor' && !is.iptal_istendi,
    iptal_istendi: is.iptal_istendi,
    aktarim_id: is.aktarim_id,
    yedek_dosyasi: is.yedek_dosyasi,
    karsilastirma: is.karsilastirma
  });
});

module.exports = router;
module.exports.bellekButcesi = butce;
module.exports.analizOlcumu = () => {
  let bayt = 0;
  for (const o of oturumlar.values()) bayt += oturumBayti(o);
  return { token: oturumlar.size, bayt };
};
