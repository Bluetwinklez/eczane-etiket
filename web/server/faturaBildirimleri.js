'use strict';

// Fatura paketi 27: fatura bildirimleri (şartname 14, 18, 22, 29, 32, 40).
// Mevcut bildirim merkezinin (routes/bildirimMerkezi.js) yanında belge ve olay düzeyinde bildirim üretir.
// - Her olay şube + kalıcı anahtarla tek satırdır (fatura_bildirimleri). İki denetim aynı olayı iki kez yazmaz.
// - Aşama değişince (vade 15/7/3/1/0 gün, vade geçti, yeni rapor sürümü) aynı satır güncellenir ve yeniden duyurulur.
// - Koşul ortadan kalkınca satır "çözüldü" olur; bilgi bildirimleri (yüklendi, okundu, SKT, ay sonu) arşive geçer.
// - Yalnız kayıtlı ve doğrulanmış veriden kesin dil kullanılır; eksik ya da onaylanmamış veride "kontrol gerekli" yazılır.
// - Metinlerde para tutarı yoktur: kilit ekranında, telefonun çevrimdışı önbelleğinde ve günlüklerde tutar görünmez.
// - Denetim arka planda, açılıştan sonra ertelenmiş başlar ve türler arasında olay döngüsüne söz verir.
// Telefon (APNs) bildirimi ayrı bir kapasitedir: cihaz, izin ve sunucu anahtarı varsa gönderilir; yoksa bildirim
// yalnız uygulama içinde görünür. SMS ya da e-posta gönderilmez.
const { setImmediate: sonrakiTur } = require('node:timers/promises');
const { db, ayarOku } = require('./db');
const { arkaIs } = require('./yazmaKilidi');
const { yerelGun, gecerliGun } = require('./zaman');
const { rolUygunMu } = require('./auth');

const YONETICI = ['admin', 'eczaci'];
const TUM_ROLLER = ['admin', 'eczaci', 'kasiyer'];
const VADE_ESIKLERI = [15, 7, 3, 1, 0];
const BELGE_PENCERESI_GUN = 30;
const BILGI_PENCERESI_GUN = 7;
const GECIKMIS_VADE_YENI_GUN = 30;
const SKT_UFKU_GUN = 30;
const STOK_ANALIZI_ARALIGI_MS = 6 * 60 * 60 * 1000;
const EN_COK_YENI = 200;

// arsiv: koşulu kalkan bilgi bildirimi "çözüldü" sayılmaz, listeden kalkar.
const TURLER = {
  yuklendi: { ad: 'Yeni fatura yüklendi', seviye: 'info', link: '#faturalar', roller: YONETICI, kapanis: 'arsiv' },
  okundu: { ad: 'Fatura başarıyla okundu', seviye: 'ok', link: '#faturalar?durum=okundu', roller: YONETICI, kapanis: 'arsiv' },
  kontrol: { ad: 'Fatura kontrol bekliyor', seviye: 'warn', link: '#faturalar?durum=kontrol', roller: YONETICI,
    cozum: 'Çözüldü: fatura artık kontrol beklemiyor' },
  hata: { ad: 'Hatalı fatura', seviye: 'danger', link: '#faturalar?durum=hata', roller: YONETICI,
    cozum: 'Çözüldü: fatura yeniden okundu, elle girildi ya da iptal edildi' },
  mukerrer: { ad: 'Mükerrer fatura', seviye: 'danger', link: '#faturalar', roller: YONETICI,
    cozum: 'Çözüldü: aynı numaralı belgelerden biri iptal edildi ya da düzeltildi' },
  eksik_teslimat: { ad: 'Eksik teslimat', seviye: 'warn', link: '#mal-kabul', roller: YONETICI,
    cozum: 'Çözüldü: eksik ürünler teslim alındı ya da fatura değişti' },
  fiyat_artisi: { ad: 'Fiyat artışı', seviye: 'warn', link: '#faturalar', roller: YONETICI, maliyet: true,
    cozum: 'Çözüldü: alış maliyeti artık eşiğin altında ya da fatura değişti' },
  eksik_iskonto: { ad: 'Eksik iskonto', seviye: 'warn', link: '#faturalar', roller: YONETICI, maliyet: true,
    cozum: 'Çözüldü: kampanya farkı artık görünmüyor' },
  eksik_mf: { ad: 'Eksik bedelsiz ürün', seviye: 'warn', link: '#faturalar', roller: YONETICI, maliyet: true,
    cozum: 'Çözüldü: kampanya farkı artık görünmüyor' },
  vade_yaklasiyor: { ad: 'Vade yaklaşıyor', seviye: 'warn', link: '#tedarikciler', roller: YONETICI, maliyet: true,
    cozum: 'Çözüldü: fatura ödendi ya da vadesi değişti' },
  vade_gecti: { ad: 'Vade geçti', seviye: 'danger', link: '#tedarikciler', roller: YONETICI, maliyet: true,
    cozum: 'Çözüldü: fatura ödendi ya da vadesi değişti' },
  ekstre: { ad: 'Depo ekstresi uyuşmazlığı', seviye: 'warn', link: '#faturalar', roller: YONETICI, maliyet: true,
    cozum: 'Çözüldü: uyuşmazlık çözüldü olarak işaretlendi' },
  stok_fazlasi: { ad: 'Stok fazlası', seviye: 'info', link: '#stok-analizi', roller: YONETICI,
    cozum: 'Çözüldü: stok satış hızına göre olağan düzeyde' },
  skt: { ad: 'Yaklaşan son kullanma tarihi', seviye: 'warn', link: '#stok', roller: TUM_ROLLER, kapanis: 'arsiv' },
  eposta_alim: { ad: 'E-postadan fatura alınamıyor', seviye: 'warn', link: '#sistem?bolum=baglantilar', roller: ['admin'],
    cozum: 'Çözüldü: e-posta kutusu yeniden okunuyor ya da ayar kapatıldı' },
  ay_sonu: { ad: 'Ay sonu raporu hazırlandı', seviye: 'ok', link: '#raporlar', roller: ['admin'], maliyet: true, kapanis: 'arsiv' }
};

// Aşamalı başlıklar: aynı olayın aşaması değişince başlığı da değişir.
const VADE_BASLIKLARI = {
  15: 'Vade yaklaşıyor (15 gün içinde)',
  7: 'Vade yaklaşıyor (7 gün içinde)',
  3: 'Vade yaklaşıyor (3 gün içinde)',
  1: 'Vade yarın',
  0: 'Vade günü: bugün'
};

const EKSTRE_KATEGORILERI = {
  farkli: 'Tutar farkı',
  hareket_farki: 'İşlem yönü farkı',
  sadece_ekstrede: 'Yalnız depo ekstresinde var',
  sadece_bizde: 'Yalnız bizim kayıtlarımızda var',
  eksik_odeme: 'Ödeme kaydı eksik',
  eksik_iade: 'İade kaydı eksik',
  mukerrer: 'Ekstrede mükerrer satır',
  mukerrer_bizde: 'Kayıtlarımızda mükerrer belge',
  belirsiz: 'Birden çok aday; kontrol gerekli'
};
const EKSTRE_DURUMLARI = {
  incelenecek: 'İncelenecek',
  depoya_bildirilecek: 'Depoya bildirilecek',
  yanit_bekleniyor: 'Yanıt bekleniyor',
  duzeltme_bekleniyor: 'Düzeltme bekleniyor'
};
const KAYNAK_ADLARI = { foto: 'Fotoğraf', xml: 'e-Fatura XML', elle: 'Elle giriş' };

// Kullanıcıya gösterilen sabit metinler (çeviri testi bu listeyi kullanır).
const SABIT_METINLER = [
  ...Object.values(TURLER).flatMap((t) => [t.ad, t.cozum].filter(Boolean)),
  ...Object.values(VADE_BASLIKLARI), ...Object.values(EKSTRE_KATEGORILERI), ...Object.values(EKSTRE_DURUMLARI),
  ...Object.values(KAYNAK_ADLARI),
  'Tedarikçi okunamadı', 'Belge no okunamadı', 'Okunan alanlar kontrol edilmeden onaylanmamalı', 'Yeniden okutun ya da elle girin',
  'Aynı vergi no ve fatura no ile ikinci belge', 'Olası mükerrer: vergi no eksik; kontrol gerekli',
  'Fatura henüz onaylanmadı; okunan değerleri kontrol edin', 'Kampanya koşulu ya da fatura doğrulanmadı; kontrol gerekli',
  'Bedelsiz adet okunamadı; kontrol gerekli', 'Vade tarihi girilmemiş; belge günü esas alındı, kontrol gerekli',
  'Rapor kesin', 'Rapor kontrol bekliyor; eksik ya da onaysız belge var', 'Ürün stokta',
  'İskonto kampanyaya göre eksik görünüyor', 'Olası iskonto farkı',
  'E-posta kutusu art arda okunamadı; Ayarlar, Bağlantılar bölümünü kontrol edin'
];

const gunEkle = (gun, n) => new Date(Date.parse(gun + 'T00:00:00Z') + n * 86400000).toISOString().slice(0, 10);
const gunFarki = (bas, bit) => Math.round((Date.parse(bit + 'T00:00:00Z') - Date.parse(bas + 'T00:00:00Z')) / 86400000);
const tarihMetni = (g) => (gecerliGun(g) ? `${g.slice(8, 10)}.${g.slice(5, 7)}.${g.slice(0, 4)}` : '');
const sayiMetni = (n) => Number(n).toLocaleString('tr-TR', { maximumFractionDigits: 2 });
const temiz = (s) => String(s ?? '').normalize('NFC').trim().replace(/\s+/g, ' ');
const katla = (s) => temiz(s).toLocaleLowerCase('tr-TR');
const birlestir = (parcalar) => parcalar.filter(Boolean).join(' · ').slice(0, 500);
function belgeParcalari(f) {
  const ad = temiz(f.tedarikci_ad);
  const no = temiz(f.fatura_no);
  return [ad ? ad.slice(0, 120) : 'Tedarikçi okunamadı', no ? 'No ' + no.slice(0, 60) : 'Belge no okunamadı'];
}
const sqlGunOnce = (gun) => `datetime('now', '-${Number(gun)} days')`;

// ---------- Tercihler ----------
function rolTurleri(rol) {
  return Object.keys(TURLER).filter((tur) => TURLER[tur].roller.includes(rol));
}

function tercihOku(ham, rol) {
  let deger = {};
  try { deger = JSON.parse(ham || '{}') || {}; } catch { /* Bozuk kayıt varsayılanları kullanır. */ }
  const turler = deger.turler && typeof deger.turler === 'object' ? deger.turler : {};
  const esikler = Array.isArray(deger.vade_esikleri) ? deger.vade_esikleri.filter((e) => VADE_ESIKLERI.includes(e)) : VADE_ESIKLERI;
  return {
    turler: Object.fromEntries(rolTurleri(rol).map((tur) => [tur, turler[tur] !== false])),
    vade_esikleri: VADE_ESIKLERI.filter((e) => esikler.includes(e))
  };
}

// Girdi doğrulanır; geçersiz alan varsa null döner.
function tercihBirlestir(onceki, girdi, rol) {
  if (!girdi || typeof girdi !== 'object' || Array.isArray(girdi)) return null;
  const izinli = rolTurleri(rol);
  const sonuc = { turler: { ...onceki.turler }, vade_esikleri: onceki.vade_esikleri };
  for (const anahtar of Object.keys(girdi)) if (!['turler', 'vade_esikleri'].includes(anahtar)) return null;
  if (girdi.turler !== undefined) {
    if (!girdi.turler || typeof girdi.turler !== 'object' || Array.isArray(girdi.turler)) return null;
    for (const [tur, acik] of Object.entries(girdi.turler)) {
      if (!izinli.includes(tur) || typeof acik !== 'boolean') return null;
      sonuc.turler[tur] = acik;
    }
  }
  if (girdi.vade_esikleri !== undefined) {
    const e = girdi.vade_esikleri;
    if (!Array.isArray(e) || e.length > VADE_ESIKLERI.length || e.some((x) => !VADE_ESIKLERI.includes(x))) return null;
    sonuc.vade_esikleri = VADE_ESIKLERI.filter((x) => e.includes(x));
  }
  return sonuc;
}

function kullaniciTercihi(user) {
  const satir = Number.isSafeInteger(user?.id)
    ? db.prepare('SELECT fatura_bildirim_tercihleri AS t FROM kullanicilar WHERE id = ?').get(user.id)
    : null;
  return tercihOku(satir?.t, user?.rol);
}

function tercihKaydet(user, girdi) {
  const yeni = tercihBirlestir(kullaniciTercihi(user), girdi, user.rol);
  if (!yeni) return null;
  db.prepare('UPDATE kullanicilar SET fatura_bildirim_tercihleri = ? WHERE id = ?').run(JSON.stringify(yeni), user.id);
  return yeni;
}

// Vade yaklaşma bildirimi, kullanıcının seçtiği en erken eşik geldiğinde görünür olur.
function gorunurMu(user, tercih, satir) {
  const tip = TURLER[satir.tur];
  if (!tip || !rolUygunMu(user, tip.roller) || !tercih.turler[satir.tur]) return false;
  if (satir.tur === 'vade_yaklasiyor') return tercih.vade_esikleri.some((e) => e >= satir.esik);
  return true;
}

// ---------- Olay bulucular ----------
// Her bulucu: { turler, bul(baglam) } -> [{ anahtar, tur, esik, kesinlik, aciklama, fatura_id, veri, yeni }]
// yeni=false: koşul sürüyor ama yeni bildirim açılmaz (eski kayıtlar sel oluşturmasın); varsa güncellenir.

function acikFaturaIdleri(subeId, turler) {
  return db.prepare(`SELECT DISTINCT fatura_id AS id FROM fatura_bildirimleri WHERE sube_id = ? AND durum = 'acik'
    AND fatura_id IS NOT NULL AND tur IN (${turler.map(() => '?').join(',')})`).all(subeId, ...turler).map((r) => r.id);
}

const belgeBulucu = {
  turler: ['yuklendi', 'okundu', 'kontrol', 'hata'],
  bul({ subeId }) {
    const acik = acikFaturaIdleri(subeId, this.turler);
    const satirlar = db.prepare(`SELECT f.id, f.durum, f.kaynak, f.fatura_no, f.tedarikci_ad,
        f.olusturma >= ${sqlGunOnce(BILGI_PENCERESI_GUN)} AS bilgi_yeni,
        (f.olusturma >= ${sqlGunOnce(BELGE_PENCERESI_GUN)} OR f.guncelleme >= ${sqlGunOnce(BELGE_PENCERESI_GUN)}) AS belge_yeni,
        (SELECT COUNT(*) FROM fatura_kalemleri k WHERE k.fatura_id = f.id) AS kalem
      FROM faturalar f
      WHERE f.sube_id = ? AND f.iptal_tarihi IS NULL
        AND (f.olusturma >= ${sqlGunOnce(BILGI_PENCERESI_GUN)} OR f.durum IN ('kontrol', 'hata')
          OR f.id IN (SELECT value FROM json_each(?)))
      ORDER BY f.id`).all(subeId, JSON.stringify(acik));
    const olaylar = [];
    for (const f of satirlar) {
      const belge = belgeParcalari(f);
      const ortak = { fatura_id: f.id, kesinlik: 'kesin', esik: null, veri: null };
      if (f.bilgi_yeni) {
        olaylar.push({ ...ortak, anahtar: `yuklendi:${f.id}`, tur: 'yuklendi', yeni: true,
          aciklama: birlestir([...belge, KAYNAK_ADLARI[f.kaynak]]) });
        if (f.kaynak !== 'elle' && ['okundu', 'onaylandi'].includes(f.durum)) {
          olaylar.push({ ...ortak, anahtar: `okundu:${f.id}`, tur: 'okundu', yeni: true,
            aciklama: birlestir([...belge, `${f.kalem} kalem`]) });
        }
      }
      if (f.durum === 'kontrol') {
        olaylar.push({ ...ortak, anahtar: `kontrol:${f.id}`, tur: 'kontrol', yeni: Boolean(f.belge_yeni), kesinlik: 'kontrol',
          aciklama: birlestir([...belge, 'Okunan alanlar kontrol edilmeden onaylanmamalı']) });
      }
      if (f.durum === 'hata') {
        olaylar.push({ ...ortak, anahtar: `hata:${f.id}`, tur: 'hata', yeni: Boolean(f.belge_yeni),
          aciklama: birlestir([...belge, 'Yeniden okutun ya da elle girin']) });
      }
    }
    return olaylar;
  }
};

// Aynı şubede aynı tedarikçi (vergi no, yoksa ad) ve aynı fatura no ile iptal edilmemiş birden çok belge.
const mukerrerBulucu = {
  turler: ['mukerrer'],
  bul({ subeId }) {
    const satirlar = db.prepare(`SELECT id, fatura_no, tedarikci_vkn, tedarikci_ad, COALESCE(belge_tipi, 'alis') AS tip,
        olusturma >= ${sqlGunOnce(BELGE_PENCERESI_GUN)} AS yeni
      FROM faturalar WHERE sube_id = ? AND iptal_tarihi IS NULL AND fatura_no IS NOT NULL AND trim(fatura_no) <> ''
        AND (olusturma >= datetime('now', '-400 days') OR tarih >= date('now', '-400 days'))
      ORDER BY id`).all(subeId);
    const gruplar = new Map();
    for (const f of satirlar) {
      const vkn = /^\d{10,11}$/.test(temiz(f.tedarikci_vkn)) ? temiz(f.tedarikci_vkn) : '';
      const kim = vkn ? 'v:' + vkn : 'a:' + katla(f.tedarikci_ad);
      if (kim === 'a:') continue;
      const anahtar = `${kim}|${katla(f.fatura_no)}|${f.tip}`;
      if (!gruplar.has(anahtar)) gruplar.set(anahtar, []);
      gruplar.get(anahtar).push({ ...f, vkn });
    }
    const olaylar = [];
    for (const g of gruplar.values()) {
      if (g.length < 2) continue;
      const kesin = g.every((f) => f.vkn);
      const son = g[g.length - 1];
      olaylar.push({
        anahtar: `mukerrer:${g[0].id}`, tur: 'mukerrer', esik: null, fatura_id: son.id, yeni: g.some((f) => f.yeni),
        kesinlik: kesin ? 'kesin' : 'kontrol', veri: { belgeler: g.map((f) => f.id) },
        aciklama: birlestir([...belgeParcalari(son), `${g.length} belge`,
          kesin ? 'Aynı vergi no ve fatura no ile ikinci belge' : 'Olası mükerrer: vergi no eksik; kontrol gerekli'])
      });
    }
    return olaylar;
  }
};

// Onaylı alış faturasının mal kabule bağlı satırlarında gelen (ücretli + bedelsiz) adet beklenenden az.
// Satırları mal kabule bağlanmamış faturada teslim durumu bilinmez; eksik iddia edilmez.
const teslimatBulucu = {
  turler: ['eksik_teslimat'],
  bul({ subeId }) {
    const { adetOlcekle } = require('./faturaMaliyet');
    const acik = acikFaturaIdleri(subeId, this.turler);
    const satirlar = db.prepare(`SELECT f.id AS fatura_id, f.fatura_no, f.tedarikci_ad, k.id AS kalem_id,
        k.miktar * COALESCE(k.birim_carpani, 1) AS miktar, k.mf * COALESCE(k.birim_carpani, 1) AS mf,
        (SELECT COALESCE(SUM(m.adet + COALESCE(m.mf, 0)), 0) FROM mal_kabul_kalemleri m JOIN mal_kabulleri mk ON mk.id = m.mal_kabul_id WHERE m.fatura_kalem_id = k.id AND mk.geri_alma_tarihi IS NULL) AS gelen,
        (f.guncelleme >= ${sqlGunOnce(BELGE_PENCERESI_GUN)}) AS yeni
      FROM faturalar f JOIN fatura_kalemleri k ON k.fatura_id = f.id
      WHERE f.sube_id = ? AND f.iptal_tarihi IS NULL AND f.durum = 'onaylandi'
        AND COALESCE(f.belge_tipi, 'alis') = 'alis' AND COALESCE(f.belge_turu, 'alis') = 'alis'
        AND (f.guncelleme >= datetime('now', '-120 days') OR f.id IN (SELECT value FROM json_each(?)))
        AND EXISTS (SELECT 1 FROM fatura_kalemleri k2 JOIN mal_kabul_kalemleri m2 ON m2.fatura_kalem_id = k2.id JOIN mal_kabulleri mk2 ON mk2.id = m2.mal_kabul_id AND mk2.geri_alma_tarihi IS NULL WHERE k2.fatura_id = f.id)
      ORDER BY f.id, k.sira, k.id`).all(subeId, JSON.stringify(acik));
    const faturalar = new Map();
    for (const s of satirlar) {
      const miktar = adetOlcekle(s.miktar);
      const mf = s.mf === null || s.mf === undefined ? 0n : adetOlcekle(s.mf);
      const gelen = adetOlcekle(s.gelen);
      if (miktar === null || mf === null || gelen === null) continue;
      const eksik = miktar + mf - gelen;
      if (eksik <= 0n) continue;
      const f = faturalar.get(s.fatura_id) || { ...s, satir: 0, eksik: 0n };
      f.satir += 1;
      f.eksik += eksik;
      faturalar.set(s.fatura_id, f);
    }
    return [...faturalar.values()].map((f) => ({
      anahtar: `eksik_teslimat:${f.fatura_id}`, tur: 'eksik_teslimat', esik: null, fatura_id: f.fatura_id, yeni: Boolean(f.yeni),
      kesinlik: 'kesin', veri: null,
      aciklama: birlestir([...belgeParcalari(f), `${f.satir} satırda ${sayiMetni(Number(f.eksik) / 1e8)} adet eksik`])
    }));
  }
};

// Fiyat artışı ve kampanya farkı: belge başına hesap pahalıdır; aynı revizyon için sonuç bellekte tutulur.
const belgeOnbellegi = new Map();
const ONBELLEK_SINIRI = 2000;
function belgeHesabi(f, hesapla) {
  const anahtar = `${f.id}:${f.revizyon}:${f.guncelleme}`;
  if (belgeOnbellegi.has(anahtar)) return belgeOnbellegi.get(anahtar);
  const sonuc = hesapla();
  if (belgeOnbellegi.size >= ONBELLEK_SINIRI) belgeOnbellegi.delete(belgeOnbellegi.keys().next().value);
  belgeOnbellegi.set(anahtar, sonuc);
  return sonuc;
}

async function incelenecekFaturalar(subeId, turler) {
  const acik = acikFaturaIdleri(subeId, turler);
  return db.prepare(`SELECT * FROM faturalar WHERE sube_id = ? AND iptal_tarihi IS NULL
      AND durum IN ('okundu', 'kontrol', 'onaylandi') AND COALESCE(belge_tipi, 'alis') = 'alis' AND COALESCE(belge_turu, 'alis') = 'alis'
      AND (olusturma >= ${sqlGunOnce(BELGE_PENCERESI_GUN)} OR guncelleme >= ${sqlGunOnce(BELGE_PENCERESI_GUN)}
        OR id IN (SELECT value FROM json_each(?)))
    ORDER BY id DESC LIMIT 300`).all(subeId, JSON.stringify(acik));
}

const fiyatBulucu = {
  turler: ['fiyat_artisi'],
  async bul({ subeId }) {
    const { faturaSatirKiyasi, esikOku } = require('./alisGecmisi');
    const esik = esikOku(ayarOku('fatura_zam_esigi_' + subeId));
    const kalemSorgusu = db.prepare('SELECT * FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira, id');
    const olaylar = [];
    let i = 0;
    for (const f of await incelenecekFaturalar(subeId, this.turler)) {
      if (++i % 10 === 0) await sonrakiTur();
      if ((f.para_birimi || 'TRY') !== 'TRY' || !gecerliGun(f.tarih)) continue;
      const asan = belgeHesabi({ ...f, id: `f${f.id}:${esik}` }, () => {
        const kiyas = faturaSatirKiyasi(db, f, kalemSorgusu.all(f.id), { esik });
        return [...kiyas.values()].filter((x) => x.esik_asildi).map((x) => x.degisim_yuzde);
      });
      if (!asan.length) continue;
      const onayli = f.durum === 'onaylandi';
      olaylar.push({
        anahtar: `fiyat_artisi:${f.id}`, tur: 'fiyat_artisi', esik: null, fatura_id: f.id, yeni: true,
        kesinlik: onayli ? 'kesin' : 'kontrol', veri: null,
        aciklama: birlestir([...belgeParcalari(f), `${asan.length} üründe alış maliyeti %${sayiMetni(esik)} eşiğini aştı`,
          `en yüksek artış %${sayiMetni(Math.max(...asan))}`, onayli ? null : 'Fatura henüz onaylanmadı; okunan değerleri kontrol edin'])
      });
    }
    return olaylar;
  }
};

const kampanyaBulucu = {
  turler: ['eksik_mf', 'eksik_iskonto'],
  async bul({ subeId }) {
    const { faturaKampanyaKontrolu } = require('./tedarikKampanyasi');
    const kalemSorgusu = db.prepare('SELECT * FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira, id');
    const olaylar = [];
    let i = 0;
    for (const f of await incelenecekFaturalar(subeId, this.turler)) {
      if (++i % 10 === 0) await sonrakiTur();
      const s = belgeHesabi({ ...f, id: 'k' + f.id }, () => {
        const r = faturaKampanyaKontrolu(f, kalemSorgusu.all(f.id));
        return { uygulanabilir: r.uygulanabilir, farklar: r.farklar.map(({ tur, kesin, eksik_adet: eksik, veri_eksik: veriEksik }) => ({ tur, kesin, eksik, veriEksik })) };
      });
      if (!s.uygulanabilir || !s.farklar.length) continue;
      const onayli = f.durum === 'onaylandi';
      const belge = belgeParcalari(f);
      const mf = s.farklar.filter((x) => x.tur === 'mf');
      if (mf.length) {
        const kesin = onayli && mf.every((x) => x.kesin && !x.veriEksik);
        const adet = mf.reduce((t, x) => t + (Number(x.eksik) || 0), 0);
        olaylar.push({
          anahtar: `eksik_mf:${f.id}`, tur: 'eksik_mf', esik: null, fatura_id: f.id, yeni: true, veri: null,
          kesinlik: kesin ? 'kesin' : 'kontrol',
          aciklama: birlestir([...belge, kesin ? `${sayiMetni(adet)} adet bedelsiz ürün eksik görünüyor` : `Olası bedelsiz ürün farkı: ${sayiMetni(adet)} adet`,
            mf.some((x) => x.veriEksik) ? 'Bedelsiz adet okunamadı; kontrol gerekli' : null,
            kesin ? null : 'Kampanya koşulu ya da fatura doğrulanmadı; kontrol gerekli'])
        });
      }
      const isk = s.farklar.filter((x) => x.tur !== 'mf');
      if (isk.length) {
        const kesin = onayli && isk.every((x) => x.kesin);
        olaylar.push({
          anahtar: `eksik_iskonto:${f.id}`, tur: 'eksik_iskonto', esik: null, fatura_id: f.id, yeni: true, veri: null,
          kesinlik: kesin ? 'kesin' : 'kontrol',
          aciklama: birlestir([...belge, kesin ? 'İskonto kampanyaya göre eksik görünüyor' : 'Olası iskonto farkı',
            kesin ? null : 'Kampanya koşulu ya da fatura doğrulanmadı; kontrol gerekli'])
        });
      }
    }
    return olaylar;
  }
};

// Vade: tedarikçi cari hesabındaki açık belgeler (Paket 04 tahsis görünümüyle aynı kalan borç).
// Aşama: vadeye kalan gün 15/7/3/1/0 eşiklerinin en küçüğüne düştüğünde ilerler; vade geçince "vade geçti" olur.
function vadeAsamasi(kalanGun) {
  if (kalanGun < 0) return { tur: 'vade_gecti', esik: -1 };
  if (kalanGun > VADE_ESIKLERI[0]) return null;
  return { tur: 'vade_yaklasiyor', esik: Math.min(...VADE_ESIKLERI.filter((e) => e >= kalanGun)) };
}

const vadeBulucu = {
  turler: ['vade_yaklasiyor', 'vade_gecti'],
  bul({ subeId, bugun }) {
    const { tahsisGorunumu } = require('./odemeTahsis');
    const olaylar = [];
    for (const h of tahsisGorunumu(subeId, null).faturalar) {
      if (!(h.kalan > 0) || !gecerliGun(h.vade)) continue;
      const kalanGun = gunFarki(bugun, h.vade);
      const asama = vadeAsamasi(kalanGun);
      if (!asama) continue;
      const vadeGirildi = gecerliGun(h.vade_tarihi);
      olaylar.push({
        anahtar: `vade:${h.id}`, ...asama, fatura_id: null, veri: { vade: h.vade },
        yeni: asama.tur === 'vade_yaklasiyor' || kalanGun >= -GECIKMIS_VADE_YENI_GUN,
        kesinlik: vadeGirildi ? 'kesin' : 'kontrol',
        aciklama: birlestir([temiz(h.firma_adi) || 'Tedarikçi okunamadı', temiz(h.belge_no) ? 'No ' + temiz(h.belge_no) : 'Belge no okunamadı',
          `vade ${tarihMetni(h.vade)}`, vadeGirildi ? null : 'Vade tarihi girilmemiş; belge günü esas alındı, kontrol gerekli'])
      });
    }
    return olaylar;
  }
};

// Depo ekstresi uyuşmazlıkları (Paket 09): kullanıcının izlemeye aldığı kayıtlar; durum "çözüldü" olunca kapanır.
const ekstreBulucu = {
  turler: ['ekstre'],
  bul({ subeId }) {
    const onEk = `depo_ekstre_uyusmazlik:${ayarOku('katalog_seri')}:${subeId}:`;
    const olaylar = [];
    for (const { deger } of db.prepare('SELECT deger FROM ayarlar WHERE anahtar >= ? AND anahtar < ?').all(onEk, onEk + 'g')) {
      let k;
      try { k = JSON.parse(deger); } catch { continue; }
      if (!k || typeof k.id !== 'string' || !/^[a-f0-9]{64}$/.test(k.id) || k.durum === 'cozuldu') continue;
      olaylar.push({
        anahtar: `ekstre:${k.id}`, tur: 'ekstre', esik: null, fatura_id: Number.isSafeInteger(k.belge_fatura_id) ? k.belge_fatura_id : null,
        yeni: true, veri: null, kesinlik: k.kategori === 'belirsiz' ? 'kontrol' : 'kesin',
        aciklama: birlestir([temiz(k.tedarikci).slice(0, 120) || 'Tedarikçi okunamadı', EKSTRE_KATEGORILERI[k.kategori] || null,
          EKSTRE_DURUMLARI[k.durum] || null])
      });
    }
    return olaylar;
  }
};

// Stok fazlası: Paket 13 analizinin "Gereğinden fazla stok" etiketi; ağır okuma işçisinde hesaplanır, ana iş parçacığını tutmaz.
const stokAnaliziZamani = new Map();
const stokBulucu = {
  turler: ['stok_fazlasi'],
  async bul({ subeId, bugun, zorla }) {
    const son = stokAnaliziZamani.get(subeId) || 0;
    if (!zorla && Date.now() - son < STOK_ANALIZI_ARALIGI_MS) return null;
    const sonuc = await require('./agirIs').calistir('alisStokAnalizi', { tur: 'liste', subeId, sorgu: { etiket: 'fazla_stok', limit: 200, bugun } });
    if (!sonuc || sonuc.hata || !Array.isArray(sonuc.urunler)) throw new Error(sonuc?.hata || 'Stok analizi okunamadı');
    stokAnaliziZamani.set(subeId, Date.now());
    return sonuc.urunler.filter((u) => Number.isSafeInteger(u.ilac_id) && Number.isFinite(u.hiz?.yeterlilik_gun)).map((u) => ({
      anahtar: `stok_fazlasi:${u.ilac_id}`, tur: 'stok_fazlasi', esik: null, fatura_id: null, veri: { ilac_id: u.ilac_id },
      // Yalnız dönemde alınan ürün yeni bildirim açar: uyarı alışla ilgilidir.
      yeni: (u.alis?.gelen_adet ?? 0) > 0, kesinlik: 'kesin',
      aciklama: birlestir([temiz(u.ad).slice(0, 160), `stok mevcut satış hızıyla yaklaşık ${u.hiz.yeterlilik_gun} gün yeter`])
    }));
  }
};

// Faturayla gelen ve stokta bulunan ürünün SKT'si 30 gün içinde. Kasiyer de görür; metinde maliyet yoktur.
const sktBulucu = {
  turler: ['skt'],
  bul({ subeId, bugun }) {
    const satirlar = db.prepare(`SELECT f.id AS fatura_id, f.fatura_no, f.tedarikci_ad, k.skt
      FROM faturalar f JOIN fatura_kalemleri k ON k.fatura_id = f.id
      JOIN ilac_stok s ON s.ilac_id = k.ilac_id AND s.sube_id = f.sube_id
      WHERE f.sube_id = ? AND f.iptal_tarihi IS NULL AND f.durum = 'onaylandi' AND COALESCE(f.belge_tipi, 'alis') = 'alis'
        AND k.skt >= ? AND k.skt <= ? AND s.stok > 0 AND f.guncelleme >= datetime('now', '-400 days')
      ORDER BY f.id, k.skt`).all(subeId, bugun, gunEkle(bugun, SKT_UFKU_GUN));
    const faturalar = new Map();
    for (const s of satirlar) {
      if (!gecerliGun(s.skt)) continue;
      const f = faturalar.get(s.fatura_id) || { ...s, adet: 0 };
      f.adet += 1;
      faturalar.set(s.fatura_id, f);
    }
    return [...faturalar.values()].map((f) => ({
      anahtar: `skt:${f.fatura_id}`, tur: 'skt', esik: null, fatura_id: f.fatura_id, yeni: true, kesinlik: 'kesin', veri: null,
      aciklama: birlestir([...belgeParcalari(f), `${f.adet} ürünün SKT'si 30 gün içinde`, `en yakın SKT ${tarihMetni(f.skt)}`, 'Ürün stokta'])
    }));
  }
};

// Ay sonu alış raporu (Paket 14): arşivdeki son sürüm. Yeni sürüm aynı bildirimi günceller ve yeniden duyurur.
const aySonuBulucu = {
  turler: ['ay_sonu'],
  bul({ subeId, bugun }) {
    const altAy = gunEkle(bugun.slice(0, 8) + '01', -75).slice(0, 7);
    const satirlar = db.prepare(`SELECT s.ay, s.surum, s.durum FROM alis_rapor_surumleri s
      WHERE s.sube_id = ? AND s.ay >= ? AND s.surum = (SELECT MAX(x.surum) FROM alis_rapor_surumleri x WHERE x.sube_id = s.sube_id AND x.ay = s.ay)
      ORDER BY s.ay`).all(subeId, altAy);
    return satirlar.map((r) => ({
      anahtar: `ay_sonu:${r.ay}`, tur: 'ay_sonu', esik: r.surum, fatura_id: null, yeni: true, veri: { ay: r.ay },
      kesinlik: r.durum === 'kesin' ? 'kesin' : 'kontrol',
      aciklama: birlestir([`Dönem ${r.ay}`, `sürüm ${r.surum}`, r.durum === 'kesin' ? 'Rapor kesin' : 'Rapor kontrol bekliyor; eksik ya da onaysız belge var'])
    }));
  }
};

// E-posta kutusu art arda okunamadı (faturaEposta.js); başarılı denetimde ya da ayar kapatılınca çözülür.
const epostaBulucu = {
  turler: ['eposta_alim'],
  bul({ subeId }) {
    if (!require('./faturaEposta').uyariGerekliMi(subeId)) return [];
    return [{ anahtar: 'eposta_alim', tur: 'eposta_alim', esik: null, fatura_id: null, yeni: true, veri: null, kesinlik: 'kesin',
      aciklama: 'E-posta kutusu art arda okunamadı; Ayarlar, Bağlantılar bölümünü kontrol edin' }];
  }
};

const BULUCULAR = [belgeBulucu, mukerrerBulucu, teslimatBulucu, fiyatBulucu, kampanyaBulucu, vadeBulucu, ekstreBulucu, stokBulucu, sktBulucu, aySonuBulucu, epostaBulucu];

// ---------- Yazma ----------
function subeKullanicilari(subeId) {
  return db.prepare('SELECT id, rol, fatura_bildirim_tercihleri FROM kullanicilar WHERE sube_id = ? AND aktif = 1').all(subeId)
    .map((u) => ({ ...u, tercih: tercihOku(u.fatura_bildirim_tercihleri, u.rol) }));
}

// Bulunan olaylar tek işlemde yazılır. Döner: { yeni, guncellenen, yeniden, cozulen }.
function olaylariYaz(subeId, olaylar, calisanTurler) {
  const ozet = { yeni: 0, guncellenen: 0, yeniden: 0, cozulen: 0 };
  if (!calisanTurler.size) return ozet;
  const kullanicilar = subeKullanicilari(subeId);
  const getir = db.prepare('SELECT * FROM fatura_bildirimleri WHERE sube_id = ? AND anahtar = ?');
  const ekle = db.prepare(`INSERT INTO fatura_bildirimleri (sube_id, anahtar, tur, esik, kesinlik, aciklama, fatura_id, veri)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (sube_id, anahtar) DO NOTHING`);
  const guncelle = db.prepare(`UPDATE fatura_bildirimleri SET tur = ?, esik = ?, kesinlik = ?, aciklama = ?, fatura_id = ?, veri = ?,
    guncelleme = datetime('now') WHERE id = ?`);
  const yenidenDuyur = db.prepare(`UPDATE fatura_bildirimleri SET durum = 'acik', cozulme = NULL, bildirim = datetime('now'),
    push_durum = NULL WHERE id = ?`);
  const okunmaSil = db.prepare('DELETE FROM fatura_bildirim_okunmalari WHERE bildirim_id = ?');
  const kisiOkunmaSil = db.prepare('DELETE FROM fatura_bildirim_okunmalari WHERE bildirim_id = ? AND kullanici_id = ?');
  const bulunan = new Set();
  db.exec('BEGIN IMMEDIATE');
  try {
    let eklenen = 0;
    for (const o of olaylar) {
      if (!calisanTurler.has(o.tur) || bulunan.has(o.anahtar)) continue;
      bulunan.add(o.anahtar);
      const veri = o.veri ? JSON.stringify(o.veri) : null;
      const mevcut = getir.get(subeId, o.anahtar);
      if (!mevcut) {
        if (!o.yeni || eklenen >= EN_COK_YENI) continue;
        if (ekle.run(subeId, o.anahtar, o.tur, o.esik ?? null, o.kesinlik, o.aciklama, o.fatura_id ?? null, veri).changes) {
          eklenen += 1;
          ozet.yeni += 1;
        }
        continue;
      }
      const asamaDegisti = mevcut.tur !== o.tur || (mevcut.esik ?? null) !== (o.esik ?? null);
      const icerikDegisti = asamaDegisti || mevcut.kesinlik !== o.kesinlik || mevcut.aciklama !== o.aciklama
        || (mevcut.fatura_id ?? null) !== (o.fatura_id ?? null) || (mevcut.veri ?? null) !== veri;
      if (icerikDegisti) {
        guncelle.run(o.tur, o.esik ?? null, o.kesinlik, o.aciklama, o.fatura_id ?? null, veri, mevcut.id);
        ozet.guncellenen += 1;
      }
      // Kapanmış olay yeniden oluştuysa ya da aşaması ilerlediyse yeniden duyurulur; aynı aşama tekrar duyurulmaz.
      if (mevcut.durum !== 'acik' || asamaDegisti) {
        yenidenDuyur.run(mevcut.id);
        ozet.yeniden += 1;
        if (o.tur === 'vade_yaklasiyor' && mevcut.durum === 'acik') {
          // Yalnız bu eşiği seçen kullanıcı için okunmamış olur.
          for (const u of kullanicilar) if (u.tercih.vade_esikleri.includes(o.esik)) kisiOkunmaSil.run(mevcut.id, u.id);
        } else {
          okunmaSil.run(mevcut.id);
        }
      }
    }
    const acik = db.prepare(`SELECT id, anahtar, tur FROM fatura_bildirimleri WHERE sube_id = ? AND durum = 'acik'
      AND tur IN (${[...calisanTurler].map(() => '?').join(',')})`).all(subeId, ...calisanTurler);
    const kapat = db.prepare("UPDATE fatura_bildirimleri SET durum = ?, cozulme = datetime('now'), guncelleme = datetime('now') WHERE id = ?");
    for (const r of acik) {
      if (bulunan.has(r.anahtar)) continue;
      kapat.run(TURLER[r.tur]?.kapanis === 'arsiv' ? 'arsiv' : 'cozuldu', r.id);
      ozet.cozulen += 1;
    }
    db.exec('COMMIT');
  } catch (hata) {
    db.exec('ROLLBACK');
    throw hata;
  }
  return ozet;
}

// Telefon bildirimi: yeni ya da yeniden duyurulan, kullanıcının görebildiği olay varsa kişi başına tek genel ileti.
// İleti içeriği sabittir (tutar, tedarikçi, belge no yoktur). Anahtar, cihaz ya da izin yoksa gönderilmez.
async function telefonaGonder(subeId, { gonderici } = {}) {
  const bekleyen = db.prepare(`SELECT id, tur, esik, fatura_id FROM fatura_bildirimleri WHERE sube_id = ? AND durum = 'acik' AND push_durum IS NULL`).all(subeId);
  if (!bekleyen.length) return { gonderilen: 0 };
  const { pushGonder } = require('./push');
  let gonderilen = 0;
  for (const u of subeKullanicilari(subeId)) {
    const gorunen = bekleyen.filter((o) => gorunurMu(u, u.tercih, o));
    if (!gorunen.length) continue;
    if (!db.prepare('SELECT 1 FROM bildirim_cihazlari WHERE kullanici_id = ? LIMIT 1').get(u.id)) continue;
    try {
      // Görünen olayların tümü aynı faturaya aitse dokunuş onu açar.
      const faturalar = new Set(gorunen.map((o) => o.fatura_id));
      const kayit = faturalar.size === 1 ? [...faturalar][0] : null;
      const r = await pushGonder('fatura_bildirimi', { kullanici: u.id, kayit, ...(gonderici ? { gonderici } : {}) });
      gonderilen += r.gonderilen;
    } catch { /* Sağlayıcı hatası bildirimi uygulama içinde bırakır. */ }
  }
  const durum = gonderilen > 0 ? 'gonderildi' : 'gonderilmedi';
  const isaretle = db.prepare('UPDATE fatura_bildirimleri SET push_durum = ? WHERE id = ? AND push_durum IS NULL');
  for (const o of bekleyen) isaretle.run(durum, o.id);
  return { gonderilen };
}

// ---------- Eşitleme ----------
const surenler = new Map();
const sonEsitleme = new Map();

async function esitlemeYap(subeId, { bugun = yerelGun(), zorla = false, gonderici } = {}) {
  await sonrakiTur();
  const olaylar = [];
  const calisan = new Set();
  const hatalar = [];
  for (const b of BULUCULAR) {
    try {
      const sonuc = await b.bul({ subeId, bugun, zorla });
      if (sonuc === null) continue;
      olaylar.push(...sonuc);
      for (const t of b.turler) calisan.add(t);
    } catch (hata) {
      // Hata veren bulucunun bildirimleri çözülmüş sayılmaz; dokunulmadan kalır.
      hatalar.push(b.turler.join(','));
      console.error('Fatura bildirimi denetlenemedi:', b.turler.join(','), hata?.message);
    }
    await sonrakiTur();
  }
  const ozet = olaylariYaz(subeId, olaylar, calisan);
  sonEsitleme.set(subeId, Date.now());
  const telefon = await telefonaGonder(subeId, { gonderici });
  return { ...ozet, telefon: telefon.gonderilen, hatali_turler: hatalar };
}

// Aynı şube için tek eşitleme çalışır. Süren varsa bittikten sonra güncel veriyle yeniden çalışır.
async function esitle(subeId, secenek = {}) {
  while (surenler.has(subeId)) await surenler.get(subeId).catch(() => {});
  const is = esitlemeYap(subeId, secenek);
  surenler.set(subeId, is);
  try {
    return await is;
  } finally {
    surenler.delete(subeId);
  }
}

let zamanlayici = null;
function zamanlayiciBaslat({ ilkGecikme = 2 * 60_000, aralik = 5 * 60_000 } = {}) {
  if (zamanlayici || process.env.ECZAM_DEMO === '1') return null;
  let calisiyor = false;
  const tik = async () => {
    if (calisiyor) return;
    calisiyor = true;
    try {
      for (const { id } of db.prepare('SELECT id FROM subeler ORDER BY id').all()) {
        if (!surenler.has(id)) await arkaIs(() => esitle(id));
      }
    } catch (hata) {
      console.error('Fatura bildirimleri denetimi:', hata?.message);
    } finally {
      calisiyor = false;
    }
  };
  // Açılışı bekletmez: ilk denetim açılıştan sonra, ardından belirli aralıkla.
  setTimeout(tik, ilkGecikme).unref();
  zamanlayici = setInterval(tik, aralik);
  zamanlayici.unref();
  return zamanlayici;
}

// ---------- Okuma ----------
const LISTE_SINIRI = 500;
function baslikVe(satir) {
  const tip = TURLER[satir.tur];
  const baslik = satir.tur === 'vade_yaklasiyor' ? VADE_BASLIKLARI[satir.esik] || tip.ad : tip.ad;
  return { baslik, seviye: satir.durum === 'cozuldu' ? 'ok' : tip.seviye, link: tip.link };
}

// Kullanıcının şubesindeki, rolüne ve tercihine uyan bildirimler. Çözülenler 3 gün listede kalır.
function kullaniciBildirimleri(user, { limit = 30 } = {}) {
  const sube = user?.sube_id;
  if (!Number.isSafeInteger(sube) || !Number.isSafeInteger(user?.id)) return { okunmamis: 0, olaylar: [] };
  const tercih = kullaniciTercihi(user);
  const turler = Object.keys(tercih.turler).filter((t) => tercih.turler[t]);
  if (!turler.length) return { okunmamis: 0, olaylar: [] };
  const satirlar = db.prepare(`SELECT b.id, b.tur, b.esik, b.kesinlik, b.aciklama, b.fatura_id, b.durum, b.bildirim, b.cozulme,
      o.kullanici_id IS NOT NULL AS okundu
    FROM fatura_bildirimleri b
    LEFT JOIN fatura_bildirim_okunmalari o ON o.bildirim_id = b.id AND o.kullanici_id = ?
    WHERE b.sube_id = ? AND b.tur IN (${turler.map(() => '?').join(',')})
      AND (b.durum = 'acik' OR (b.durum = 'cozuldu' AND b.cozulme >= datetime('now', '-3 days')))
    ORDER BY b.durum = 'acik' DESC, b.bildirim DESC, b.id DESC LIMIT ${LISTE_SINIRI}`).all(user.id, sube, ...turler)
    .filter((s) => gorunurMu(user, tercih, s));
  const okunmamis = satirlar.filter((s) => s.durum === 'acik' && !s.okundu).length;
  const olaylar = satirlar.slice(0, limit).map((s) => ({
    id: s.id, kod: s.tur, ...baslikVe(s), aciklama: s.aciklama, kesinlik: s.kesinlik, durum: s.durum,
    cozum: s.durum === 'cozuldu' ? TURLER[s.tur].cozum || null : null, okundu: Boolean(s.okundu),
    fatura_id: s.fatura_id, zaman: s.bildirim
  }));
  return { okunmamis, olaylar };
}

// Okundu işareti: yalnız kullanıcının şubesindeki ve görebildiği bildirim. Bulunamazsa false.
function okunduIsaretle(user, id) {
  if (!Number.isSafeInteger(id) || id <= 0) return false;
  const satir = db.prepare('SELECT id, tur, esik FROM fatura_bildirimleri WHERE id = ? AND sube_id = ?').get(id, user.sube_id);
  if (!satir || !gorunurMu(user, kullaniciTercihi(user), satir)) return false;
  db.prepare('INSERT INTO fatura_bildirim_okunmalari (bildirim_id, kullanici_id) VALUES (?, ?) ON CONFLICT DO NOTHING').run(id, user.id);
  return true;
}

function tumunuOkunduIsaretle(user) {
  const { olaylar } = kullaniciBildirimleri(user, { limit: LISTE_SINIRI });
  const ekle = db.prepare('INSERT INTO fatura_bildirim_okunmalari (bildirim_id, kullanici_id) VALUES (?, ?) ON CONFLICT DO NOTHING');
  let n = 0;
  for (const o of olaylar) if (!o.okundu) n += ekle.run(o.id, user.id).changes;
  return n;
}

function tercihCevabi(user) {
  const tercih = kullaniciTercihi(user);
  return {
    turler: Object.entries(tercih.turler).map(([kod, acik]) => ({ kod, ad: TURLER[kod].ad, acik })),
    vade_esikleri: tercih.vade_esikleri,
    vade_secenekleri: VADE_ESIKLERI,
    telefon_notu: 'Telefon bildirimi için cihaz izni ve sunucuda bildirim anahtarı gerekir; yoksa bildirimler yalnız uygulama içinde görünür.'
  };
}

module.exports = {
  TURLER, VADE_ESIKLERI, VADE_BASLIKLARI, SABIT_METINLER, vadeAsamasi, tercihOku, tercihBirlestir, tercihKaydet, tercihCevabi,
  gorunurMu, esitle, olaylariYaz, telefonaGonder, zamanlayiciBaslat, kullaniciBildirimleri, okunduIsaretle, tumunuOkunduIsaretle,
  _sonEsitleme: sonEsitleme
};
