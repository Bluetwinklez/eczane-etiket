const { yerelGun, gecerliGun, saatFarki } = require('../zaman');
// SGK Medula Eczane Stok Bilgileri servisi (eczaneStokIslemleriWS / gunlukStokBilgisiSorgulama).
// Eczanenin Medula'ya girdigi gunluk receteleri (ilac barkodu, adet, tutar, karekod) getirir;
// Eczam bunlari recete satisi olarak kaydeder ve stoktan duser. Resmi, yayinlanmis servistir:
// https://medeczane.sgk.gov.tr/eczane/EczaneStokWebServisleri.pdf
const { db, ayarOku, ayarYaz } = require('../db');
const GC = require('../geriCagirma');
const { maliyetiTamamla } = require('../satisMaliyeti');
const { arkaIs, bakimda } = require('../yazmaKilidi');
const { gtinAnahtar, hareketYaz } = require('../its');
const { iptalsizSatis } = require('../satisIptali');
const X = require('./xml');
const T = require('./medulaTakip');
const { anlat, hataTuru } = require('./medulaHata');
const { yapiOzeti } = require('./medulaYapi');

const NS = 'http://servisler.ws.eczane.gss.sgk.gov.tr';
const ADRESLER = {
  canli: 'https://medeczane.sgk.gov.tr/medula/eczane/eczaneStokIslemleriWS',
  test: 'https://sgkt.sgk.gov.tr/medula/eczane/eczaneStokIslemleriWS'
};
// Medula recete turu kodlari
const RECETE_TURU = { 1: 'beyaz', 2: 'kirmizi', 3: 'turuncu', 4: 'mor', 5: 'yesil' };

const anahtar = (subeId) => 'kamu:medula:' + subeId;
function ayarlar(subeId) {
  let a;
  try {
    a = JSON.parse(ayarOku(anahtar(subeId)) || '{}') || {};
  } catch {
    a = {};
  }
  return { mod: ['kapali', 'deneme', 'test', 'canli'].includes(a.mod) ? a.mod : 'kapali', eczane_kodu: /^\d{1,8}$/.test(String(a.eczane_kodu ?? '')) ? String(a.eczane_kodu) : '', otomatik: a.otomatik === true };
}
function ayarKaydet(subeId, girdi) {
  const a = ayarlar(subeId);
  if (girdi.mod !== undefined) {
    if (!['kapali', 'deneme', 'test', 'canli'].includes(girdi.mod)) throw new X.KamuHatasi('Geçersiz Medula modu');
    a.mod = girdi.mod;
  }
  if (girdi.eczane_kodu !== undefined) {
    const k = String(girdi.eczane_kodu).trim();
    if (k && !/^\d{1,8}$/.test(k)) throw new X.KamuHatasi('Medula eczane kodu en fazla 8 haneli sayı olmalı');
    a.eczane_kodu = k;
  }
  if (girdi.otomatik !== undefined) a.otomatik = Boolean(girdi.otomatik);
  if (['test', 'canli'].includes(a.mod) && !a.eczane_kodu) throw new X.KamuHatasi('Bu bağlantı için Medula eczane kodu gerekli');
  const once = ayarlar(subeId);
  ayarYaz(anahtar(subeId), JSON.stringify(a));
  if (once.mod !== a.mod || once.eczane_kodu !== a.eczane_kodu) T.sifirla(subeId);
  if (a.mod === 'canli') T.baslangicKur(subeId);
  return a;
}

// Sifre veritabanina ve yedeklere girmez: ortam degiskeninden okunur (subeye ozel olan once)
function kimlik(subeId) {
  const k = process.env['MEDULA_KULLANICI_' + subeId] || process.env.MEDULA_KULLANICI;
  const s = process.env['MEDULA_SIFRE_' + subeId] || process.env.MEDULA_SIFRE;
  return k && s ? { kullanici: k, sifre: s } : null;
}

function durum(subeId) {
  const a = ayarlar(subeId);
  let sonHata;
  try {
    sonHata = JSON.parse(ayarOku('kamu:medula-hata:' + subeId) || 'null');
  } catch {
    sonHata = null;
  }
  const takip = T.takipOku(subeId);
  const hazir = a.mod !== 'kapali' && a.mod !== 'deneme' && Boolean(kimlik(subeId)) && Boolean(a.eczane_kodu);
  const eksik = [a.mod === 'kapali' && 'Bağlantı türü seçilmedi', !a.eczane_kodu && 'Medula eczane kodu', !kimlik(subeId) && 'Web servis kullanıcı adı ve şifresi (.env dosyası)'].filter(Boolean);
  const is = T.isOku(subeId);
  return {
    takip: {
      eksik_ayar: a.mod === 'deneme' ? [] : eksik, son_basarili: takip.son_basarili || null, son_sinama: takip.son_sinama || null,
      hata: takip.hata ? { ...takip.hata, ...anlat(takip.hata.tur) } : null,
      durduruldu: takip.durduruldu || null, sonraki_deneme: a.otomatik && a.mod === 'canli' && hazir ? T.sonrakiDeneme(subeId) : null,
      eksik_gunler: a.mod === 'canli' ? T.eksikGunler(subeId) : [], hatali_receteler: T.hataliReceteler(subeId).slice(0, 100),
      calisiyor: T.kilitli(subeId), is: is && { ...is, kullanici_id: undefined, yarim: is.durum === 'suruyor' && T.kilitli(subeId) !== 'eksik', ...(is.hata_turu && { hata: anlat(is.hata_turu) }) }
    },
    ...a, kimlik_var: Boolean(kimlik(subeId)), hazir: a.mod === 'deneme' || (a.mod !== 'kapali' && Boolean(kimlik(subeId)) && Boolean(a.eczane_kodu)),
    kayit_yapar: a.mod === 'canli', son_hata: sonHata
  };
}

const trTarih = (iso) => iso.split('-').reverse().join('.');
// Gecersiz takvim gunu (ornegin 31.02.2026) tarih sayilmaz
const isoTarih = (t) => {
  const m = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(String(t || ''));
  if (!m) return null;
  const iso = `${m[3]}-${m[2]}-${m[1]}`;
  const d = new Date(iso + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null;
};
// Tutar: sayi degilse ya da eksi ise 0 (bozuk bir alan butun aktarimi durdurmasin); "12,50" de okunur
const sayi = (v) => {
  if (v == null || v === '') return 0;
  const metin = String(v).trim();
  const n = Number(/^\d+,\d+$/.test(metin) ? metin.replace(',', '.') : metin);
  return Number.isFinite(n) && n >= 0 && n < 1e9 ? n : 0;
};
// Dolu ama sayı olmayan tutar: reçete tahminle yazılmaz, listelenir
const tutarBozuk = (v) => v != null && String(v).trim() !== '' && !/^\d+(?:[.,]\d+)?$/.test(String(v).trim());
// Kutu adedi: 1-10000 arasi tam sayi; okunamazsa 1
const adetOku = (v) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 1 ? Math.min(Math.round(n), 10000) : 1;
};

function varsaTutar(xml, alan) {
  const deger = X.deger(xml, alan);
  if (deger == null || !String(deger).trim()) return null;
  const t = Number(deger);
  return Number.isFinite(t) && t >= 0 ? Math.round(t * 100) / 100 : null;
}

function yanitiCoz(xml) {
  const donus = X.bloklar(xml, 'gunlukStokBilgisiSorgulamaReturn')[0];
  // Bağlantı ortada kesildiyse gelen kısım tam gün sayılmaz
  if (donus === undefined && /<(?:[\w.-]+:)?gunlukStokBilgisiSorgulamaReturn[\s>]/.test(String(xml))) {
    throw Object.assign(new X.KamuHatasi('Medula yanıtı yarım geldi; reçeteler alınmadı', null, 'baglanti'), { bicim: 'yarim' });
  }
  const kok = donus ?? xml;
  const sonucKodu = X.deger(kok, 'sonucKodu');
  // Beklenen yanit degilse (bos govde, bakim sayfasi, baska bir servis) "recete yok" sayilmaz: hata verilir
  if (sonucKodu === null && !/<(?:[\w.-]+:)?recete(?:Listesi|IlacListesi|SilinenListesi)[\s>]/.test(String(xml))) {
    throw Object.assign(new X.KamuHatasi('Medula yanıtı tanınmadı; reçeteler alınmadı. Servis bakımda olabilir, daha sonra tekrar denenecek', null, 'baglanti'),
      { bicim: /<html[\s>]|<!doctype html/i.test(String(xml).slice(0, 2000)) ? 'bakim' : 'yanit' });
  }
  if (sonucKodu && sonucKodu !== '0' && sonucKodu !== '0000') {
    const mesaj = X.deger(kok, 'sonucMesaji') || 'sorgu hatalı (' + sonucKodu + ')';
    throw Object.assign(new X.KamuHatasi('Medula: ' + mesaj, sonucKodu), { servis_mesaji: mesaj });
  }
  const receteler = new Map();
  let numarasiz = 0; // Reçete numarası okunamayan satır: yazılamaz, gün de tamamlanmış sayılmaz
  for (const b of X.bloklar(kok, 'receteListesi')) {
    const no = X.deger(b, 'receteNo');
    if (!no) { numarasiz++; continue; }
    receteler.set(no, {
      recete_no: no,
      recete_tarihi: isoTarih(X.deger(b, 'receteTarihi')),
      alim_tarihi: isoTarih(X.deger(b, 'ilacAlimTarihi')),
      recete_turu: RECETE_TURU[Number(X.deger(b, 'receteTuru'))] || 'beyaz',
      kapsam_turu: Number(X.deger(b, 'kapsamTuru')) || null,
      toplam: sayi(X.deger(b, 'toplamTutar')),
      odenecek: sayi(X.deger(b, 'odenecekTutar')),
      katilim_payi: sayi(X.deger(b, 'ilacKatilimPayiTutari')),
      eczane_indirimi: sayi(X.deger(b, 'eczaneIndirimTutari')),
      ilaclar: [],
      majistral: 0,
      muayene_ucreti: varsaTutar(b, 'muayeneKatilimPayiTutari') ?? varsaTutar(b, 'muayeneUcreti'),
      kamu_fiyat_farki: varsaTutar(b, 'ilacFiyatFarkiTutari'),
      karekodlar: [],
      sorunlar: tutarBozuk(X.deger(b, 'toplamTutar')) ? ['toplam tutar okunamadı'] : []
    });
  }
  const recete = (no) => {
    if (!receteler.has(no)) receteler.set(no, { recete_no: no, recete_turu: 'beyaz', toplam: 0, odenecek: 0, katilim_payi: 0, eczane_indirimi: 0, ilaclar: [], majistral: 0, karekodlar: [], sorunlar: ['reçete başlığı gelmedi'] });
    return receteler.get(no);
  };
  for (const b of X.bloklar(kok, 'receteIlacListesi')) {
    const no = X.deger(b, 'receteNo');
    if (!no) { numarasiz++; continue; }
    const adet = Number(X.deger(b, 'adet'));
    if (!Number.isFinite(adet) || adet < 1 || adet > 10000) recete(no).sorunlar.push('ilaç adedi okunamadı');
    if (tutarBozuk(X.deger(b, 'toplamTutar'))) recete(no).sorunlar.push('ilaç tutarı okunamadı');
    recete(no).ilaclar.push({
      barkod: X.deger(b, 'barkod'),
      ad: X.deger(b, 'ilacAdi') || '',
      adet: adetOku(X.deger(b, 'adet')),
      tutar: sayi(X.deger(b, 'toplamTutar')),
      raporlu: X.deger(b, 'raporlu') === 'E' || X.deger(b, 'raporlu') === '1'
    });
  }
  for (const b of X.bloklar(kok, 'receteMajistralIlacListesi')) {
    const no = X.deger(b, 'receteNo');
    const tutar = varsaTutar(b, 'genelTutar');
    if (no && tutar !== null) recete(no).majistral = Math.round((recete(no).majistral + tutar) * 100) / 100;
  }
  for (const b of X.bloklar(kok, 'receteKarekodListesi')) {
    const no = X.deger(b, 'receteNo');
    if (!no) continue;
    recete(no).karekodlar.push({ gtin: X.deger(b, 'gtin'), seri_no: X.deger(b, 'sn'), parti_no: X.deger(b, 'bn'), skt: isoTarih(X.deger(b, 'xd')) || X.deger(b, 'xd') });
  }
  const silinen = X.bloklar(kok, 'receteSilinenListesi').map((b) => X.deger(b, 'receteNo')).filter(Boolean);
  return { receteler: [...receteler.values()], silinen, numarasiz, uyari: X.deger(kok, 'uyariMesaji') };
}

// Deneme modu: Medula'ya baglanmadan ornek bir gun (egitim/deneme icin)
function denemeVerisi(tarih) {
  const ilk = db.prepare("SELECT barkod, ad FROM ilaclar WHERE barkod IS NOT NULL AND barkod <> '' ORDER BY id LIMIT 2").all();
  const g = trTarih(tarih);
  return `<S:Envelope xmlns:S="http://schemas.xmlsoap.org/soap/envelope/"><S:Body><ns2:gunlukStokBilgisiSorgulamaResponse xmlns:ns2="${NS}">
    <gunlukStokBilgisiSorgulamaReturn><sonucKodu>0</sonucKodu><sonucMesaji>Deneme</sonucMesaji>
      <receteListesi><receteNo>DENEME${tarih.replace(/-/g, '')}</receteNo><receteTarihi>${g}</receteTarihi><ilacAlimTarihi>${g}</ilacAlimTarihi>
        <kapsamTuru>1</kapsamTuru><receteTuru>1</receteTuru><karekodVar>H</karekodVar><eczaneIndirimTutari>0</eczaneIndirimTutari>
        <ilacKatilimPayiTutari>10</ilacKatilimPayiTutari><toplamTutar>${ilk.length * 50}</toplamTutar><odenecekTutar>${ilk.length * 50 - 10}</odenecekTutar></receteListesi>
      ${ilk.map((i) => `<receteIlacListesi><receteNo>DENEME${tarih.replace(/-/g, '')}</receteNo><barkod>${X.kacis(i.barkod)}</barkod><adet>1</adet><raporlu>H</raporlu><toplamTutar>50</toplamTutar><ilacAdi>${X.kacis(i.ad)}</ilacAdi></receteIlacListesi>`).join('')}
    </gunlukStokBilgisiSorgulamaReturn></ns2:gunlukStokBilgisiSorgulamaResponse></S:Body></S:Envelope>`;
}

async function gunlukReceteler(subeId, tarih, { bilgi = {}, tekrar = 2, sure } = {}) {
  const a = ayarlar(subeId);
  if (a.mod === 'kapali') throw new X.KamuHatasi('Medula bağlantısı kapalı');
  const baglanti = { mod: a.mod, eczane_kodu: a.eczane_kodu };
  if (a.mod === 'deneme') return { ...yanitiCoz(denemeVerisi(tarih)), baglanti };
  const k = kimlik(subeId);
  if (!k) throw new X.KamuHatasi('Medula kullanıcı adı/şifresi ayarlı değil (.env: MEDULA_KULLANICI, MEDULA_SIFRE)', null, 'ayar');
  if (!a.eczane_kodu) throw new X.KamuHatasi('Medula eczane kodu girilmemiş', null, 'ayar');
  const govde = `<ser:gunlukStokBilgisiSorgulama><arg0><receteSonIslemTarihi>${trTarih(tarih)}</receteSonIslemTarihi><eczaneKodu>${Number(a.eczane_kodu)}</eczaneKodu></arg0></ser:gunlukStokBilgisiSorgulama>`;
  const xml = X.zarf(govde, { baslik: X.guvenlikBasligi(k.kullanici, k.sifre), ad: { ser: NS } });
  const yanit = await X.soapGonder(ADRESLER[a.mod], xml, { ...k, soapAction: 'gunlukStokBilgisiSorgulama', tekrar, bilgi, ...(sure && { sure }) });
  const yapi = yapiOzeti(yanit);
  try {
    return { ...yanitiCoz(yanit), baglanti, yapi };
  } catch (err) {
    throw Object.assign(err, { yapi });
  }
}

const ilacBul = (barkod) => db.prepare('SELECT * FROM ilaclar WHERE barkod = ?').get(String(barkod)) ||
  db.prepare("SELECT * FROM ilaclar WHERE barkod IS NOT NULL AND ltrim(barkod, '0') = ?").get(gtinAnahtar(barkod));

// Barkodla urun bul; katalogda yoksa TITCK listesinden (ya da Medula'daki adla) kart acilir
function ilacBulVeyaAc(barkod, ad) {
  const anahtarG = gtinAnahtar(barkod);
  const ilac = ilacBul(barkod);
  if (ilac) return { ilac, yeni: false };
  let titck;
  try {
    titck = db.prepare("SELECT ad, firma, recete_turu FROM titck_ilaclar WHERE ltrim(barkod, '0') = ?").get(anahtarG);
  } catch {
    titck = null;
  }
  const kartAdi = (titck && titck.ad) || ad || 'Medula ürünü ' + barkod;
  const id = db.prepare('INSERT INTO ilaclar (ad, barkod, uretici, satis_fiyati, alis_fiyati) VALUES (?, ?, ?, 0, 0)')
    .run(kartAdi, String(barkod), titck ? titck.firma : null).lastInsertRowid;
  return { ilac: db.prepare('SELECT * FROM ilaclar WHERE id = ?').get(id), yeni: true };
}

// Reçete numarası bu şubede kasadan girilmiş, iptal edilmemiş ve başka Medula reçetesine bağlı olmayan satışlar.
// Tamamı iade edilmiş satış sayılmaz. Ürün ve adet farkları iadeler düşülerek bulunur.
const receteAnahtari = (no) => String(no ?? '').trim().toUpperCase();
function kasaDizini(subeId) {
  const dizin = new Map();
  for (const s of db.prepare(`SELECT s.id, s.recete_no FROM satislar s WHERE s.sube_id = ? AND s.recete_no IS NOT NULL AND ${iptalsizSatis('s')} ORDER BY s.id`).iterate(subeId)) {
    const no = receteAnahtari(s.recete_no);
    if (no) dizin.set(no, [...(dizin.get(no) || []), s.id]);
  }
  return dizin;
}
function kasaSatislari(dizin, r) {
  const adaylar = dizin.get(receteAnahtari(r.recete_no));
  if (!adaylar) return [];
  const istenen = new Map();
  for (const i of r.ilaclar) {
    if (!i.barkod) continue;
    const ilac = ilacBul(i.barkod);
    const anahtar = ilac ? ilac.id : 'yok:' + i.barkod;
    const k = istenen.get(anahtar) || { ad: ilac?.ad || i.ad || i.barkod, adet: 0 };
    k.adet += i.adet;
    istenen.set(anahtar, k);
  }
  return db.prepare(`SELECT s.id, s.tarih, s.toplam_tutar, s.odeme_tipi, s.sgk_recete FROM satislar s
    WHERE s.id IN (SELECT value FROM json_each(?))
      AND NOT EXISTS (SELECT 1 FROM medula_receteler m WHERE m.satis_id = s.id) ORDER BY s.id`).all(JSON.stringify(adaylar))
    .map((s) => {
      const satilan = db.prepare(`SELECT k.ilac_id, MIN(k.ilac_adi) AS ad, SUM(k.adet
          - COALESCE((SELECT SUM(ik.adet) FROM iade_kalemleri ik WHERE ik.satis_kalem_id = k.id), 0)) AS kalan
        FROM satis_kalemleri k WHERE k.satis_id = ? GROUP BY k.ilac_id HAVING kalan > 0 ORDER BY MIN(k.id)`).all(s.id);
      const farklar = [];
      for (const [id, i] of istenen) {
        const adet = satilan.find((k) => k.ilac_id === id)?.kalan || 0;
        if (adet !== i.adet) farklar.push(`${i.ad}: Medula ${i.adet}, satış ${adet}`);
      }
      for (const k of satilan) if (!istenen.has(k.ilac_id)) farklar.push(`${k.ad}: Medula 0, satış ${k.kalan}`);
      return { satis_id: s.id, tarih: s.tarih, toplam: s.toplam_tutar, odeme_tipi: s.odeme_tipi, sgk_recete: s.sgk_recete,
        ilaclar: satilan.map((k) => `${k.ad} x${k.kalan}`).join(', '), farklar };
    }).filter((s) => s.ilaclar);
}

const kararOzeti = (r, satislar) => ({
  recete_no: r.recete_no, alim_tarihi: r.alim_tarihi, toplam: r.toplam,
  ilaclar: r.ilaclar.map((i) => `${i.ad || i.barkod} x${i.adet}`).join(', '),
  neden: satislar.length > 1 ? 'Bu reçete numarası birden çok satışta var.' : satislar.length
    ? 'Satıştaki ürün ya da adet reçeteyle aynı değil.' : 'Bu numarayla eşleşen satış artık yok; reçete yeni satış olarak yazılabilir.',
  satislar
});

// Elle karar bekleyen reçeteler Medula yanıtıyla saklanır; satışlarla farkları her okunuşta yeniden hesaplanır.
const kararAnahtari = (subeId) => 'kamu:medula-karar:' + subeId;
function bekleyenOku(subeId) {
  let liste;
  try {
    liste = JSON.parse(ayarOku(kararAnahtari(subeId)) || '[]');
  } catch {
    liste = [];
  }
  const varMi = db.prepare('SELECT 1 FROM medula_receteler WHERE sube_id = ? AND recete_no = ?');
  return (Array.isArray(liste) ? liste : []).filter((r) => !varMi.get(subeId, r.recete_no));
}
function kararBekleyenler(subeId) {
  const liste = bekleyenOku(subeId);
  const dizin = liste.length ? kasaDizini(subeId) : null;
  return liste.map((r) => kararOzeti(r, kasaSatislari(dizin, r)));
}

function receteKaydiYaz(subeId, r, toplam, satisId) {
  db.prepare(
    `INSERT INTO medula_receteler (sube_id, recete_no, recete_tarihi, alim_tarihi, recete_turu, kapsam_turu, toplam, odenecek,
       katilim_payi, eczane_indirimi, satis_id, majistral_tutar, muayene_ucreti, kamu_fiyat_farki)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(subeId, r.recete_no, r.recete_tarihi, r.alim_tarihi, r.recete_turu, r.kapsam_turu, toplam, r.odenecek, r.katilim_payi, r.eczane_indirimi, satisId, r.majistral, r.muayene_ucreti ?? null, r.kamu_fiyat_farki ?? null);
}

// Kasada zaten satılmış reçete: satış ve stok yazılmaz, yalnız Medula kaydı satışa bağlanır. Kasada okutulmamış
// karekodlar satışın defterine eklenir (İTS bildirimini Medula yaptı).
function satisaBagla(subeId, kullaniciId, r, satisId) {
  const toplam = Math.round((r.toplam || r.ilaclar.reduce((t, i) => t + i.tutar, 0) + r.majistral) * 100) / 100;
  const kayitli = new Set(db.prepare("SELECT gtin, seri_no FROM karekod_hareketleri WHERE satis_id = ? AND tip = 'satis'").all(satisId)
    .map((k) => gtinAnahtar(k.gtin) + '|' + k.seri_no));
  const uyarilar = [];
  const uyarilan = new Set();
  for (const kod of r.karekodlar) {
    if (!kod.gtin || !kod.seri_no || kayitli.has(gtinAnahtar(kod.gtin) + '|' + kod.seri_no)) continue;
    hareketYaz({ subeId, tip: 'satis', k: { gtin: String(kod.gtin).padStart(14, '0'), seri_no: kod.seri_no, parti_no: kod.parti_no, skt: kod.skt }, ilacId: ilacBul(kod.gtin)?.id ?? null, satisId, kullaniciId, itsBildir: false });
    const ilac = ilacBul(kod.gtin);
    const lot = GC.lotAnahtari(kod.parti_no);
    if (!ilac || uyarilan.has(ilac.id + '|' + lot) || !GC.acikLotlar(subeId, ilac.id).has(lot)) continue;
    uyarilan.add(ilac.id + '|' + lot);
    uyarilar.push({ tur: 'satildi', ilac_id: ilac.id, ad: ilac.ad, parti_no: kod.parti_no,
      mesaj: `${ilac.ad}: geri çağrılan ${kod.parti_no} partisinden kutu Medula'da verilmiş. Müşteriye ulaşıp kutuyu geri alın.` });
  }
  receteKaydiYaz(subeId, r, toplam, satisId);
  GC.gorevAc(subeId, kullaniciId, satisId, uyarilar);
  return uyarilar;
}

// Receteleri satis olarak kaydet: zaten aktarilanlar atlanir, stok FEFO ile duser.
// karar: eczacının elle verdiği karar ({ satis_id } bağlar, { yeni: true } yeni satış yazar)
function aktar(subeId, kullaniciId, veri, karar = null) {
  const sonuc = { baglanan: [], karar_bekleyen: [], aktarilan: 0, atlanan: 0, yeni_kart: 0, stok_yetersiz: [], silinen: [], satislar: [], hatali: [], geri_cagirma: [] };
  const varMi = db.prepare('SELECT id, satis_id, silindi, alim_tarihi, recete_tarihi FROM medula_receteler WHERE sube_id = ? AND recete_no = ?');
  const kapaliMi = db.prepare("SELECT 1 FROM sgk_donemleri WHERE sube_id = ? AND donem = ? AND durum = 'kapandi'");
  sonuc.kapali_donem = [];
  db.exec('BEGIN IMMEDIATE');
  try {
    const dizin = kasaDizini(subeId);
    const bekleyen = new Map(bekleyenOku(subeId).map((r) => [r.recete_no, r]));
    for (const r of veri.receteler) {
      if (varMi.get(subeId, r.recete_no)) {
        sonuc.atlanan++;
        continue;
      }
      const donem = (r.alim_tarihi || r.recete_tarihi || yerelGun()).slice(0, 7);
      if (kapaliMi.get(subeId, donem)) {
        sonuc.kapali_donem.push({ recete_no: r.recete_no, donem });
        continue;
      }
      // Her recete kendi kayit noktasinda islenir: biri bozuksa yalnizca o geri alinir, digerleri aktarilir
      const yerel = { yeni_kart: 0, stok_yetersiz: [], geri_cagirma: [] };
      db.exec('SAVEPOINT recete');
      try {
        const kasada = karar?.yeni ? [] : kasaSatislari(dizin, r);
        const bagli = karar ? kasada.find((s) => s.satis_id === karar.satis_id) : kasada.length === 1 && !kasada[0].farklar.length && !r.sorunlar?.length ? kasada[0] : null;
        if (bagli) {
          const uyarilar = satisaBagla(subeId, kullaniciId, r, bagli.satis_id);
          db.exec('RELEASE recete');
          sonuc.geri_cagirma.push(...uyarilar.map((u) => ({ ...u, satis_id: bagli.satis_id })));
          sonuc.baglanan.push({ recete_no: r.recete_no, satis_id: bagli.satis_id });
          continue;
        }
        if (kasada.length || (karar && !karar.yeni)) {
          db.exec('RELEASE recete');
          sonuc.karar_bekleyen.push(kararOzeti(r, kasada));
          bekleyen.set(r.recete_no, r);
          continue;
        }
        if (r.sorunlar?.length) throw new Error(`${[...new Set(r.sorunlar)].join(', ')}; reçete yazılmadı. Medula ekranına bakıp kasadan elle girin`);
        const kalemler = [];
        for (const i of r.ilaclar) {
          if (!i.barkod) continue;
          const { ilac, yeni } = ilacBulVeyaAc(i.barkod, i.ad);
          if (yeni) yerel.yeni_kart++;
          kalemler.push({ ilac, adet: i.adet, tutar: Math.round(i.tutar * 100) / 100 });
        }
        const toplam = Math.round((r.toplam || kalemler.reduce((t, k) => t + k.tutar, 0) + r.majistral) * 100) / 100;
        const satisId = Number(db.prepare(
          `INSERT INTO satislar (sube_id, kullanici_id, ara_toplam, indirim_tutari, toplam_tutar, odeme_tipi, sgk_recete,
             recete_no, recete_turu, recete_tarihi, tarih)
           VALUES (?, ?, ?, ?, ?, 'sgk', 1, ?, ?, ?, COALESCE(?, datetime('now')))`
        ).run(
          subeId, kullaniciId, toplam, Math.round(r.eczane_indirimi * 100) / 100, toplam,
          r.recete_no, r.recete_turu, r.recete_tarihi, r.alim_tarihi ? r.alim_tarihi + ' 12:00:00' : null
        ).lastInsertRowid);
        const okutulan = new Map();
        for (const kod of r.karekodlar) {
          const k = kod.gtin && kalemler.find((x) => gtinAnahtar(x.ilac.barkod) === gtinAnahtar(kod.gtin));
          if (!k) continue;
          if (!okutulan.has(k.ilac.id)) okutulan.set(k.ilac.id, new Map());
          GC.okutulanEkle(okutulan.get(k.ilac.id), kod.parti_no, kod.skt);
        }
        for (const k of kalemler) {
          const birim = k.adet ? Math.round((k.tutar / k.adet) * 100) / 100 : 0;
          const kalemId = db.prepare(
            `INSERT INTO satis_kalemleri (satis_id, ilac_id, ilac_adi, adet, birim_fiyat, alis_fiyati, ara_toplam, satista_receteli, kamu_fiyati)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, (SELECT kf FROM fiyat_hareketleri WHERE ilac_id = ? AND date(tarih) <= ?
               AND kf IS NOT NULL ORDER BY tarih DESC, id DESC LIMIT 1))`
          ).run(satisId, k.ilac.id, k.ilac.ad, k.adet, birim, k.ilac.alis_fiyati || 0, k.tutar, k.ilac.receteli ? 1 : 0, k.ilac.id, r.alim_tarihi).lastInsertRowid;
          const stok = (db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?').get(k.ilac.id, subeId) || { stok: 0 }).stok;
          // Ilac hastaya zaten verildi: sistemde stok eksikse sifirda durur, sayim gerektigi bildirilir
          const dus = Math.min(stok, k.adet);
          if (dus < k.adet) yerel.stok_yetersiz.push({ ilac: k.ilac.ad, eksik: k.adet - dus, recete_no: r.recete_no });
          db.prepare(
            `INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, 0)
             ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = stok - ?`
          ).run(k.ilac.id, subeId, dus);
          // İlaç verildi: geri çağrılan parti de olsa reçete yazılır, uyarı ve görev açılır
          const cikis = GC.satisPartileri({ subeId, ilac: k.ilac, adet: dus, eksik: k.adet - dus, okutulan: okutulan.get(k.ilac.id), gerceklesmis: true });
          yerel.geri_cagirma.push(...cikis.uyarilar);
          for (const d of cikis.dagilim) {
            db.prepare('INSERT INTO satis_kalemi_partileri (satis_kalem_id, parti_id, adet) VALUES (?, ?, ?)').run(kalemId, d.parti_id, d.adet);
          }
          maliyetiTamamla(kalemId, k.ilac, k.adet, cikis.dagilim);
          if (dus) db.prepare(`INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, ?, 'cikis', ?, ?)`).run(k.ilac.id, subeId, dus, `Satış #${satisId}`);
        }
        // Medula'da okutulan karekodlar defterimize islenir (ITS bildirimini Medula yapti)
        for (const kod of r.karekodlar) {
          if (!kod.gtin || !kod.seri_no) continue;
          const k = kalemler.find((x) => gtinAnahtar(x.ilac.barkod) === gtinAnahtar(kod.gtin));
          hareketYaz({ subeId, tip: 'satis', k: { gtin: String(kod.gtin).padStart(14, '0'), seri_no: kod.seri_no, parti_no: kod.parti_no, skt: kod.skt }, ilacId: k ? k.ilac.id : null, satisId, kullaniciId, itsBildir: false });
        }
        receteKaydiYaz(subeId, r, toplam, satisId);
        GC.gorevAc(subeId, kullaniciId, satisId, yerel.geri_cagirma);
        db.exec('RELEASE recete');
        sonuc.geri_cagirma.push(...yerel.geri_cagirma.map((u) => ({ ...u, satis_id: satisId })));
        sonuc.yeni_kart += yerel.yeni_kart;
        sonuc.stok_yetersiz.push(...yerel.stok_yetersiz);
        sonuc.aktarilan++;
        sonuc.satislar.push(satisId);
      } catch (err) {
        db.exec('ROLLBACK TO recete');
        db.exec('RELEASE recete');
        sonuc.hatali.push({ recete_no: r.recete_no, hata: String(err.message).slice(0, 200) });
      }
    }
    // Medula'da silinen recete: satis otomatik geri alinmaz; eczaci iade eder
    for (const no of veri.silinen) {
      const v = varMi.get(subeId, no);
      if (v && !v.silindi) {
        const donem = (v.alim_tarihi || v.recete_tarihi || yerelGun()).slice(0, 7);
        if (kapaliMi.get(subeId, donem)) {
          sonuc.kapali_donem.push({ recete_no: no, donem });
          continue;
        }
        db.prepare('UPDATE medula_receteler SET silindi = 1 WHERE id = ?').run(v.id);
        sonuc.silinen.push({ recete_no: no, satis_id: v.satis_id });
      }
    }
    for (const no of veri.silinen) bekleyen.delete(no);
    ayarYaz(kararAnahtari(subeId), JSON.stringify([...bekleyen.values()].filter((r) => !varMi.get(subeId, r.recete_no))));
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return sonuc;
}

function kasaOnizlemesi(dizin, r) {
  const kasada = kasaSatislari(dizin, r);
  if (!kasada.length) return {};
  return kasada.length === 1 && !kasada[0].farklar.length ? { baglanacak_satis: kasada[0].satis_id } : { karar: kararOzeti(r, kasada) };
}

// Elle karar: saklanan reçete seçilen satışa bağlanır ya da açık onayla yeni satış olarak yazılır
function kararVer(subeId, kullaniciId, { recete_no: no, karar, satis_id: satisId, onay }) {
  const r = bekleyenOku(subeId).find((x) => x.recete_no === no);
  if (!r) throw new X.KamuHatasi('Bu reçete artık karar beklemiyor; listeyi yenileyin');
  if (!['bagla', 'yeni'].includes(karar)) throw new X.KamuHatasi('Karar "bagla" ya da "yeni" olmalı');
  if (karar === 'yeni' && onay !== true) throw new X.KamuHatasi('Yeni satış yazmak stoktan ikinci kez düşebilir; önce onaylayın');
  const sonuc = aktar(subeId, kullaniciId, { receteler: [r], silinen: [] }, karar === 'yeni' ? { yeni: true } : { satis_id: Number(satisId) });
  if (sonuc.kapali_donem.length) throw new X.KamuHatasi('Reçetenin SGK dönemi kapalı; önce dönemi açın');
  if (sonuc.hatali.length) throw new X.KamuHatasi(sonuc.hatali[0].hata);
  if (sonuc.karar_bekleyen.length) throw new X.KamuHatasi('Seçilen satış bu reçeteye bağlanamıyor; listeyi yenileyin');
  return sonuc;
}

async function gunuAl(subeId, kullaniciId, tarih, { onizle = false } = {}) {
  const veri = await gunlukReceteler(subeId, tarih);
  const baslangic = veri.baglanti;
  const a = ayarlar(subeId);
  // Sorgu havadayken baglanti modu veya eczane kodu degistiyse eski yanit uygulanmaz
  if (!baslangic || baslangic.mod !== a.mod || baslangic.eczane_kodu !== a.eczane_kodu) {
    throw new X.KamuHatasi('Medula bağlantı ayarları sorgu sırasında değişti; eski yanıt uygulanmadı', null, 'ayar');
  }
  // Deneme, SGK test sunucusu ve "önizle" yalnizca onizleme yapar: gercek satis, stok ve karekod kaydi olusmaz
  if (onizle || baslangic.mod !== 'canli') {
    const varMi = db.prepare('SELECT 1 FROM medula_receteler WHERE sube_id = ? AND recete_no = ?');
    const dizin = kasaDizini(subeId);
    return {
      onizleme: true, mod: baslangic.mod, yapi: veri.yapi, numarasiz: veri.numarasiz, recete_sayisi: veri.receteler.length, aktarilan: 0, atlanan: 0, yeni_kart: 0,
      toplam: Math.round(veri.receteler.reduce((t, r) => t + r.toplam * 100, 0)) / 100,
      stok_yetersiz: [], silinen: veri.silinen.map((no) => ({ recete_no: no })), uyari: veri.uyari,
      receteler: veri.receteler.map((r) => ({ ...kasaOnizlemesi(dizin, r),
        recete_no: r.recete_no, alim_tarihi: r.alim_tarihi, recete_turu: r.recete_turu, toplam: r.toplam, sorunlar: [...new Set(r.sorunlar)],
        katilim_payi: r.katilim_payi, karekod_sayisi: r.karekodlar.length, zaten_alindi: Boolean(varMi.get(subeId, r.recete_no)),
        ilaclar: r.ilaclar.map((i) => `${i.ad || i.barkod} x${i.adet}`).join(', ')
      }))
    };
  }
  const sonuc = aktar(subeId, kullaniciId, veri);
  // Recete Kontrol adim f: anahtar aciksa yeni receteler otomatik kontrol edilir (yalnizca canli modda buraya gelinir)
  try {
    const hatali = new Set(sonuc.hatali.map((h) => h.recete_no));
    const kapali = new Set(sonuc.kapali_donem.map((h) => h.recete_no));
    sonuc.recete_kontrol = require('../routes/receteKontrol').medulaReceteleriniKontrolEt(subeId, kullaniciId, veri.receteler.filter((r) => !hatali.has(r.recete_no) && !kapali.has(r.recete_no)));
  } catch (err) {
    console.error('Recete kontrol otomatik calismadi', err.message);
  }
  sonuc.numarasiz = veri.numarasiz;
  const gunDurumu = T.gunYaz(subeId, tarih, { ...sonuc, okunan: veri.receteler.length });
  // Aktarilamayan recete varsa ekranda ve zilde gorunsun; baska gunun yazilamayan recetesi bu gunun basarisiyla kaybolmaz
  const kalan = T.hataliReceteler(subeId);
  ayarYaz('kamu:medula-hata:' + subeId, kalan.length
    ? JSON.stringify({ zaman: new Date().toISOString(), mesaj: `${kalan.length} reçete aktarılamadı (${kalan[0].recete_no}: ${kalan[0].hata})`.slice(0, 300) })
    : '');
  ayarYaz('kamu:medula-son:' + subeId, JSON.stringify({ zaman: new Date().toISOString(), tarih, mod: baslangic.mod, ...sonuc, satislar: undefined }));
  const donemUyarisi = sonuc.kapali_donem.length ? 'Kapalı döneme ait reçeteler aktarılmadı veya değiştirilmedi.' : null;
  const numaraUyarisi = veri.numarasiz ? `${veri.numarasiz} satırın reçete numarası okunamadı; yazılmadı.` : null;
  return { ...sonuc, mod: baslangic.mod, yapi: veri.yapi, gun_durumu: gunDurumu, uyari: [veri.uyari, donemUyarisi, numaraUyarisi].filter(Boolean).join(' ') || null, recete_sayisi: veri.receteler.length };
}

// Gunu alir ve sonucunu (basari ya da hata) baglanti durumuna yazar. Kilidi cagiran tutar.
async function kayitliAl(subeId, kullaniciId, tarih, { onizle, otomatik } = {}) {
  try {
    const { yapi, ...sonuc } = await gunuAl(subeId, kullaniciId, tarih, { onizle });
    if (sonuc.mod !== 'deneme') T.basari(subeId, { gun: tarih, mod: sonuc.mod, otomatik, yapi });
    return sonuc;
  } catch (err) {
    if (err.tur !== 'ayar') T.hata(subeId, err, { otomatik, adim: 'alma' });
    throw err;
  }
}
async function kilitle(subeId, ne, is) {
  const birak = T.kilitAl(subeId, ne);
  if (!birak) {
    throw new X.KamuHatasi(T.kilitli(subeId) === 'eksik' ? 'Eksik günler alınıyor; bitmesini bekleyin ya da durdurun' : 'Medula ile bağlantı şu an sürüyor; bitmesini bekleyin', null, 'mesgul');
  }
  try {
    return await arkaIs(is, { bekle: true });
  } finally {
    birak();
  }
}
const esitle = (subeId, kullaniciId, tarih, { onizle = false } = {}) => kilitle(subeId, 'alma', () => kayitliAl(subeId, kullaniciId, tarih, { onizle }));

// Zamanlayicinin cagirdigi esitleme: gunun recetelerini alir; gunun ilk basarili turunda dunu de alir
// (aksam gec girilen receteler). Sunucu gunlerce kapali kaldiysa (tatil, ariza) son basarili gunden
// bugune kadar, en cok 7 gun geriye alinir. Hata olursa ekranda gorunsun diye saklanir.
const TELAFI_GUN = 7;
function alinacakGunler(sonBasarili, bugun) {
  if (sonBasarili === bugun) return [bugun];
  const gunler = [];
  for (let i = TELAFI_GUN; i >= 0; i--) {
    const g = yerelGun(-i);
    // Son basarili gun de yeniden alinir: o gun gec girilen receteler kacmasin (alinmis olanlar atlanir)
    if (i <= 1 || (/^\d{4}-\d{2}-\d{2}$/.test(String(sonBasarili)) && g >= sonBasarili && sonBasarili < bugun)) gunler.push(g);
  }
  return gunler;
}
// Telafi penceresindeki eksik gunler de alinir; yazilamayan recetesi olan gun gunde bir kez yeniden denenir
function telafiGunleri(subeId, bugun) {
  if (ayarlar(subeId).mod !== 'canli') return [];
  return T.eksikGunler(subeId).filter((e) => e.gun >= yerelGun(-TELAFI_GUN) && e.durum !== 'kapali' && !(e.durum === 'hatali' && yerelGunu(e.zaman) === bugun)).map((e) => e.gun);
}
const yerelGunu = (iso) => new Date(Date.parse(iso) + saatFarki() * 3600000).toISOString().slice(0, 10);
const otomatikEsitle = (subeId) => kilitle(subeId, 'alma', async () => {
  const bugun = yerelGun();
  const dunAnahtari = 'kamu:medula-dun:' + subeId;
  const gunler = [...new Set([...alinacakGunler(ayarOku(dunAnahtari), bugun), ...telafiGunleri(subeId, bugun)])].sort();
  try {
    const sonuclar = [];
    for (const g of gunler) {
      if (bakimda()) break; // geri yükleme bekliyor: kalan günler sonraki turda alınır
      const sonuc = await kayitliAl(subeId, null, g, { otomatik: true });
      sonuclar.push(sonuc);
      // Ilerleme yalnizca canli aktarim tamamlandiginda saklanir; deneme/test onizlemesi telafi penceresini kapatmaz
      if (!sonuc.onizleme && sonuc.mod === 'canli') {
        ayarYaz(dunAnahtari, g);
      }
    }
    return sonuclar;
  } catch (err) {
    ayarYaz('kamu:medula-hata:' + subeId, JSON.stringify({ zaman: new Date().toISOString(), mesaj: String(err.message).slice(0, 300) }));
    throw err;
  }
});

// ---- Seçilen aralığın eksik günlerini arka planda alma ----
// Her gün tek işlemde yazılır ve ilerleme günden sonra saklanır: yarıda kapanırsa aynı gün yeniden okunur, alınmış reçete atlanır.
const EN_COK_ARALIK = 92;
const durdurulacak = new Set();
function eksikAl(subeId, kullaniciId, { bas, bit, hepsi = false } = {}) {
  const bugun = yerelGun();
  if (!gecerliGun(bas) || !gecerliGun(bit) || bas > bit || bit > bugun) throw new X.KamuHatasi('Geçerli bir tarih aralığı seçin (bitiş bugünden sonra olamaz)');
  const n = Math.round((Date.parse(bit) - Date.parse(bas)) / 86400000) + 1;
  if (n > EN_COK_ARALIK) throw new X.KamuHatasi(`Bir seferde en çok ${EN_COK_ARALIK} gün alınır; aralığı daraltın`);
  if (ayarlar(subeId).mod !== 'canli') throw new X.KamuHatasi('Eksik günler yalnızca canlı bağlantıda alınır', null, 'ayar');
  const kayit = T.gunleriOku(subeId);
  const gunler = Array.from({ length: n }, (_, i) => new Date(Date.parse(bas) + i * 86400000).toISOString().slice(0, 10)).filter((g) => hepsi || kayit[g]?.durum !== 'tamam');
  if (!gunler.length) throw new X.KamuHatasi('Bu aralıkta eksik gün yok');
  return isiYurut(subeId, { bas, bit, gunler, sira: 0, durum: 'suruyor', kullanici_id: kullaniciId, baslama: new Date().toISOString(), okunan: 0, yeni: 0, hatali: 0 });
}
function eksikSurdur(subeId) {
  const is = T.isOku(subeId);
  if (!is || !Array.isArray(is.gunler) || is.sira >= is.gunler.length) throw new X.KamuHatasi('Sürdürülecek iş yok');
  if (ayarlar(subeId).mod !== 'canli') throw new X.KamuHatasi('Eksik günler yalnızca canlı bağlantıda alınır', null, 'ayar');
  return isiYurut(subeId, { ...is, durum: 'suruyor', hata_turu: undefined });
}
function eksikDurdur(subeId) {
  if (T.kilitli(subeId) === 'eksik') { durdurulacak.add(subeId); return; }
  const is = T.isOku(subeId);
  if (is?.durum === 'suruyor') T.isYaz(subeId, { ...is, durum: 'iptal' });
}
// Kilit hemen denenir (doluysa hata doğrudan çağırana gider); iş arka planda sürer
function isiYurut(subeId, is) {
  if (T.kilitli(subeId)) throw new X.KamuHatasi('Medula ile bağlantı şu an sürüyor; bitmesini bekleyin', null, 'mesgul');
  return kilitle(subeId, 'eksik', async () => {
    durdurulacak.delete(subeId);
    T.isYaz(subeId, is);
    while (is.sira < is.gunler.length) {
      if (durdurulacak.has(subeId)) { is.durum = 'iptal'; break; }
      if (bakimda()) return; // geri yükleme bekliyor: iş yarım kalır, zamanlayıcı kaldığı günden sürdürür
      try {
        if (ayarlar(subeId).mod !== 'canli') throw new X.KamuHatasi('Bağlantı canlı değil', null, 'ayar');
        const kullanici = db.prepare('SELECT id FROM kullanicilar WHERE id = ?').get(is.kullanici_id ?? 0)?.id ?? null;
        const s = await kayitliAl(subeId, kullanici, is.gunler[is.sira]);
        is.okunan += s.recete_sayisi;
        is.yeni += s.aktarilan;
        is.hatali += s.hatali.length;
        is.sira++;
      } catch (err) {
        is.durum = 'durdu';
        is.hata_turu = hataTuru(err);
        break;
      }
      T.isYaz(subeId, is);
      if (is.sira < is.gunler.length) await X.bekle(1000); // SGK'ya art arda yüklenilmez
    }
    if (is.durum === 'suruyor') is.durum = 'bitti';
    durdurulacak.delete(subeId);
    T.isYaz(subeId, is);
  });
}
// 5 dakikada bir: yarım kalan iş sürdürülür, zamanı gelen şubenin günü alınır
async function zamanlayiciTuru(subeId) {
  if (T.kilitli(subeId) || bakimda()) return;
  const d = durum(subeId);
  if (d.takip.is?.yarim && d.mod === 'canli' && d.hazir && !d.takip.durduruldu) await eksikSurdur(subeId);
  if (d.otomatik && d.hazir && d.kayit_yapar && T.zamaniGeldi(subeId)) await otomatikEsitle(subeId);
}

function sonEsitleme(subeId) {
  try {
    return JSON.parse(ayarOku('kamu:medula-son:' + subeId) || 'null');
  } catch {
    return null;
  }
}

module.exports = { kararBekleyenler, kararVer, ADRESLER, ayarlar, ayarKaydet, durum, gunlukReceteler, yanitiCoz, aktar, esitle, sonEsitleme, RECETE_TURU, otomatikEsitle, alinacakGunler, kilitle, eksikAl, eksikSurdur, eksikDurdur, zamanlayiciTuru };
