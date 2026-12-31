// Koli/paket birimli fatura satırını kutuya çevirme: "1 koli = N kutu" depo + ürün + birim başına elle girilir ve hatırlanır.
// Çarpan hiçbir zaman ürün adından tahmin edilmez. Çevirme yalnız adedi ve birim maliyeti değiştirir; satır tutarı aynı kalır.
const { db } = require('./db');
const { kurus, birim, adetOlcekle } = require('./faturaMaliyet');
const { tedarikciAnahtari } = require('./faturaEslesme');

const EN_BUYUK_CARPAN = 10000;
// CT/CS (koli) ve PK/PA (paket) e-Fatura birim kodlarıdır. BX kutudur, çevrilmez.
const TURLER = [
  ['koli', /^(?:X?C[TS]|KOL[Iİ]?|KARTON|CARTON|CASE)\.?$/],
  ['paket', /^(?:X?P[KA]|PKT|PAK|PAKET|PACK)\.?$/]
];

function koliTuru(birimAdi) {
  // "KOLİ(12)", "KOLİ/12", "KOLİ 12'Lİ", "12'Lİ KOLİ": yazan sayı atılır, kutu adedi yine sorulur; tanınmazsa koli 1 kutu sayılırdı
  const b = String(birimAdi ?? '').trim().toLocaleUpperCase('tr-TR')
    .replace(/^\d{1,4}\s*['’]?\s*L[IİUÜ]\s+/, '')
    .replace(/\s*[(/x*X-]?\s*\d{1,4}\s*(?:['’]?\s*L[IİUÜ]|ADET|AD\.?|KUTU)?\s*\)?$/, '').trim();
  return TURLER.find(([, desen]) => desen.test(b))?.[0] ?? null;
}

// Satırda YAZAN koli içeriği ("12'Lİ KOLİ", "KOLİ(12)", "KOLİ 12 KUTU"); çarpan olarak kullanılmaz, yalnız hatırlanan adetle karşılaştırılır.
// Sayı koli/paket kelimesine bitişik olmalı: "20 TABLET", "20'Lİ TB" ve "50'Lİ KUTU" kutunun içidir. Yazmıyorsa null.
const LI = "\\s*['’`´]?\\s*L[IİUÜ]K?(?!\\p{L})";
const ADDA_YAZAN = Object.fromEntries([['koli', '(?:KOL[Iİ]|KARTON)'], ['paket', '(?:PAKET|PKT)']].map(([tur, ad]) => [tur, [
  new RegExp(`(?<![\\d.,])(\\d{1,4})${LI}\\s*${ad}(?!\\p{L})`, 'u'),
  new RegExp(`(?<!\\p{L})${ad}(?:\\s*[Iİ][CÇ][Iİ])?\\s*[(/X*:=-]?\\s*(\\d{1,4})\\s*(?:(?:${LI}|ADET|AD\\.?)?\\s*(?:\\)|$)|KUTU(?!\\p{L}))`, 'u'),
  new RegExp(`(?<![\\d.,])(\\d{1,4})\\s*KUTU\\s*[/=]?\\s*(?:1\\s*)?${ad}(?!\\p{L})`, 'u')
]]));
function yazanAdet(satir, tur, { yalnizBirim = false } = {}) {
  const birimAdi = String(satir?.birim ?? '').trim().toLocaleUpperCase('tr-TR');
  const birimde = koliTuru(birimAdi) === tur ? birimAdi.match(/\d{1,4}/)?.[0] : null;
  const ad = String(satir?.urun_adi ?? satir?.ad ?? '').trim().toLocaleUpperCase('tr-TR');
  const adda = birimde || yalnizBirim ? null : ADDA_YAZAN[tur]?.map((d) => ad.match(d)?.[1]).find(Boolean);
  const n = Number(birimde || adda);
  return n > 1 ? n : null; // "1 KOLİ" kolinin sayısıdır, içeriği değil
}

const carpanGecerli = (n) => Number.isInteger(n) && n >= 1 && n <= EN_BUYUK_CARPAN;

const kaliciOku = (subeId, ted, ilacId, tur) => db.prepare(`SELECT kutu_adedi FROM urun_koli_carpanlari
  WHERE sube_id = ? AND tedarikci_anahtar = ? AND ilac_id = ? AND birim = ?`).get(subeId, ted, ilacId, tur)?.kutu_adedi ?? null;

// Stok girişi henüz kaydedilmemiş kutu adedi: yalnız yazıldığı faturada geçerlidir. Arşivde olmayan e-Fatura dosyasında
// (faturaId yok) depoya ve belge numarasına bağlıdır, bir gün bekler; başka belgenin önizlemesini doldurmaz.
const belgeEki = (fatura) => {
  const [tur, deger] = String(fatura.fatura_no ?? '').trim() ? ['no', fatura.fatura_no] : ['ettn', fatura.ettn];
  const sade = String(deger ?? '').replace(/\s+/g, '').toLocaleUpperCase('tr-TR');
  return sade ? `|${tur}:${sade}` : '';
};
const bekleyenOku = (subeId, ted, ilacId, tur, faturaId, belge = '') => (faturaId
  ? db.prepare(`SELECT id, kutu_adedi FROM koli_carpan_kayitlari WHERE mal_kabul_id IS NULL AND fatura_id = ? AND sube_id = ? AND ilac_id = ? AND birim = ?
      ORDER BY id DESC LIMIT 1`).get(faturaId, subeId, ilacId, tur)
  : db.prepare(`SELECT id, kutu_adedi FROM koli_carpan_kayitlari WHERE mal_kabul_id IS NULL AND fatura_id IS NULL AND sube_id = ? AND tedarikci_anahtar IN (?, ?)
      AND ilac_id = ? AND birim = ? AND guncelleme >= datetime('now', '-1 day') ORDER BY id DESC LIMIT 1`).get(subeId, ted + belge, ted, ilacId, tur)) || null;

// Kullanıcı aynı yazıya rağmen bu adedi daha önce girip stoğa aldı mı? (Koli kutu değil parça sayısını yazıyor olabilir.) O zaman yeniden sorulmaz.
const yaziOnayli = (subeId, ted, ilacId, tur, kayitli, yazan) => db.prepare(`SELECT k.birim, k.urun_adi FROM koli_carpan_kayitlari c
  JOIN fatura_kalemleri k ON k.fatura_id = c.fatura_id AND k.ilac_id = c.ilac_id
  WHERE c.mal_kabul_id IS NOT NULL AND c.sube_id = ? AND c.tedarikci_anahtar = ? AND c.ilac_id = ? AND c.birim = ? AND c.kutu_adedi = ?`)
  .all(subeId, ted, ilacId, tur, kayitli).some((k) => yazanAdet(k, tur) === yazan);

// satir verilirse: satırda hatırlanandan başka bir koli içeriği yazıyorsa adet boş döner ({ adet: null, kayitli, yazan }) ve yeniden sorulur.
// Önce bu faturada yazılan, sonra ürünün hatırlanan çarpanı ('urun'), yoksa deponun "paket = 1 kutu" kaydı ('depo').
// ekranda: kullanıcının başında olduğu akış (önizleme, mal kabul); dosyadan açılan faturada yazılıp bekleyen adet de geçer.
function carpanBul(subeId, fatura, ilacId, tur, { ekranda = false, satir = null } = {}) {
  const ted = tedarikciAnahtari(fatura);
  if (!ted || !tur) return null;
  const yeni = ilacId && fatura.id ? bekleyenOku(subeId, ted, ilacId, tur, fatura.id) : null;
  if (yeni) return { adet: yeni.kutu_adedi, kaynak: 'urun', yeni: true };
  const kayitli = ilacId ? kaliciOku(subeId, ted, ilacId, tur) : null;
  const yazan = satir && kayitli ? yazanAdet(satir, tur) : null;
  const celisir = Boolean(yazan && yazan !== kayitli && !yaziOnayli(subeId, ted, ilacId, tur, kayitli, yazan));
  if (kayitli && !celisir) return { adet: kayitli, kaynak: 'urun' };
  const dosyadan = ilacId && ekranda ? bekleyenOku(subeId, ted, ilacId, tur, null, belgeEki(fatura)) : null;
  if (dosyadan) return { adet: dosyadan.kutu_adedi, kaynak: 'urun', yeni: true };
  if (celisir) return { adet: null, kaynak: null, kayitli, yazan };
  if (tur !== 'paket' || !paketVarsayilani(subeId, fatura)) return null;
  // Depo her kutuya "paket" diyorsa ad kutunun içini anlatır; yalnız birim sütununda yazan sayı sorulur
  const birimde = satir ? yazanAdet(satir, tur, { yalnizBirim: true }) : null;
  return birimde ? { adet: null, kaynak: null, kayitli: 1, yazan: birimde } : { adet: 1, kaynak: 'depo' };
}
const carpanOku = (subeId, fatura, ilacId, tur, satir = null) => carpanBul(subeId, fatura, ilacId, tur, { satir })?.adet ?? null;
// Hatırlanan ile faturada yazan adet farklıysa ekrandaki soru
const celiskiMetni = (tur, { kayitli, yazan }) => `Bu ürün için kayıtlı ${tur} içeriği ${kayitli} kutu, faturada ${yazan} yazıyor. Mal Kabul ekranında 1 ${tur} içinde kaç kutu olduğunu girin.`;
const satirCeliskisi = (fatura, k) => {
  const tur = koliTuru(k.birim);
  const c = tur ? carpanBul(fatura.sube_id, fatura, k.ilac_id, tur, { satir: k }) : null;
  return c?.yazan ? celiskiMetni(tur, c) : null;
};

// Hatırlanan adetle bulunan kutu maliyeti son alıştan çok uzaksa (yarısından az, iki katından fazla) ya da ilk alışta satış fiyatını
// aşıyorsa koli içeriği değişmiş olabilir. Bu faturada elle yazılan adet sorgulanmaz.
const tl = (n) => n.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
function maliyetSuphesi(fatura, k, koliMaliyeti) {
  const tur = koliTuru(k.birim);
  const c = tur ? carpanBul(fatura.sube_id, fatura, k.ilac_id, tur, { satir: k }) : null;
  if (!c?.adet || c.yeni || !(koliMaliyeti > 0)) return null;
  const maliyet = koliMaliyeti / c.adet;
  // Son girişte fiyat elle yazılmış olabilir: o girişin fatura satırındaki kutu tutarı da ölçüdür, aynı fatura yeniden gelince sorulmaz
  const sonGiris = db.prepare(`SELECT mkk.alis_fiyati, (fk.tutar + COALESCE(fk.kdv_tutari, 0)) / (NULLIF(fk.miktar, 0) * COALESCE(fk.birim_carpani, 1)) AS faturada
    FROM mal_kabul_kalemleri mkk JOIN mal_kabulleri mk ON mk.id = mkk.mal_kabul_id LEFT JOIN fatura_kalemleri fk ON fk.id = mkk.fatura_kalem_id
    WHERE mkk.ilac_id = ? AND mk.sube_id = ? AND mk.geri_alma_tarihi IS NULL AND mkk.alis_fiyati > 0 ORDER BY mk.id DESC LIMIT 1`).get(k.ilac_id, fatura.sube_id);
  const son = sonGiris?.alis_fiyati;
  const uzak = (n) => !(n > 0) || maliyet < n / 2 || maliyet > n * 2;
  const satis = db.prepare('SELECT satis_fiyati FROM ilaclar WHERE id = ?').get(k.ilac_id)?.satis_fiyati;
  const neden = son ? uzak(son) && uzak(sonGiris.faturada) && `son alış ${tl(son)}` : satis > 0 && maliyet > satis && `satış fiyatı ${tl(satis)}`;
  return neden ? `Kayıtlı ${tur} içeriği ${c.adet} kutu; kutu maliyeti ${tl(maliyet)} TL çıkıyor, ${neden} TL. Mal Kabul ekranında 1 ${tur} içinde kaç kutu olduğunu kontrol edin.` : null;
}

// Bir fatura satırı biriminde kaç kutu var; koli/paket çarpanı bilinmiyorsa null (koli tutarı kutu fiyatıyla kıyaslanmaz)
function satirCarpani(fatura, k) {
  const tur = koliTuru(k.birim);
  return tur ? carpanOku(fatura.sube_id ?? null, fatura, k.ilac_id, tur, k) ?? k.birim_carpani ?? null : 1;
}

function paketVarsayilani(subeId, fatura) {
  const ted = tedarikciAnahtari(fatura);
  return Boolean(ted && db.prepare("SELECT 1 FROM depo_paket_varsayilanlari WHERE sube_id = ? AND tedarikci_anahtar = ? AND birim = 'paket'").get(subeId, ted));
}

function paketVarsayilaniYaz({ subeId, fatura, acik, kullaniciId = null }) {
  const ted = tedarikciAnahtari(fatura);
  if (!ted) return false;
  if (acik) db.prepare('INSERT OR IGNORE INTO depo_paket_varsayilanlari (sube_id, tedarikci_anahtar, kullanici_id) VALUES (?, ?, ?)').run(subeId, ted, kullaniciId);
  else db.prepare('DELETE FROM depo_paket_varsayilanlari WHERE sube_id = ? AND tedarikci_anahtar = ?').run(subeId, ted);
  return true;
}

function carpanYaz({ subeId, fatura, ilacId, tur, kutuAdedi, kullaniciId = null }) {
  const ted = tedarikciAnahtari(fatura);
  if (!ted) return false;
  if (kutuAdedi === null) {
    db.prepare('DELETE FROM urun_koli_carpanlari WHERE sube_id = ? AND tedarikci_anahtar = ? AND ilac_id = ? AND birim = ?').run(subeId, ted, ilacId, tur);
  } else {
    db.prepare(`INSERT INTO urun_koli_carpanlari (sube_id, tedarikci_anahtar, ilac_id, birim, kutu_adedi, kullanici_id) VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT (sube_id, tedarikci_anahtar, ilac_id, birim) DO UPDATE SET kutu_adedi = excluded.kutu_adedi,
        kullanici_id = excluded.kullanici_id, guncelleme = datetime('now')`).run(subeId, ted, ilacId, tur, kutuAdedi, kullaniciId);
  }
  return true;
}

// Ekranda yazılan çarpan ("Forma aktar", telefonda "Stoğa al") giriş kaydedilene kadar bekler; başka faturayı etkilemez.
// Faturanın başka satırı stoğa alınmış olsa da bekler. kutuAdedi null: hatırlanan da silinir.
function carpanBeklet({ subeId, fatura, ilacId, tur, kutuAdedi, kullaniciId = null }) {
  const ted = tedarikciAnahtari(fatura);
  if (!ted) return false;
  const faturaId = fatura.id ?? null;
  const anahtar = faturaId ? ted : ted + belgeEki(fatura);
  db.prepare(`DELETE FROM koli_carpan_kayitlari WHERE mal_kabul_id IS NULL AND ((sube_id = ? AND ilac_id = ? AND birim = ?
    AND (fatura_id = ? OR (? IS NULL AND fatura_id IS NULL AND tedarikci_anahtar IN (?, ?))))
    OR (fatura_id IS NULL AND guncelleme < datetime('now', '-1 day')))`).run(subeId, ilacId, tur, faturaId, faturaId, anahtar, ted);
  if (kutuAdedi === null) return carpanYaz({ subeId, fatura, ilacId, tur, kutuAdedi, kullaniciId });
  db.prepare(`INSERT INTO koli_carpan_kayitlari (sube_id, tedarikci_anahtar, ilac_id, birim, kutu_adedi, fatura_id, kullanici_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(subeId, anahtar, ilacId, tur, kutuAdedi, faturaId, kullaniciId);
  return true;
}

// Stok girişi kaydedilirken (açık işlem içinde) bekleyen çarpanlar kalıcı olur. Değeri değiştiren giriş önceki değeri tutar.
function carpanlariKesinlestir({ subeId, fatura, kabulId, ilacIdleri, kullaniciId = null }) {
  const ted = tedarikciAnahtari(fatura);
  if (!ted) return;
  const sil = db.prepare('DELETE FROM koli_carpan_kayitlari WHERE id = ?');
  for (const ilacId of new Set(ilacIdleri)) for (const [tur] of TURLER) {
    const dosyadan = bekleyenOku(subeId, ted, ilacId, tur, null, belgeEki(fatura));
    const b = (fatura.id && bekleyenOku(subeId, ted, ilacId, tur, fatura.id)) || dosyadan;
    if (!b) continue;
    if (dosyadan && dosyadan.id !== b.id) sil.run(dosyadan.id);
    const onceki = kaliciOku(subeId, ted, ilacId, tur);
    sil.run(b.id);
    // Aynı adet yalnız faturada başka sayı yazıyorsa kayda geçer: kullanıcının "yazıya rağmen bu" yanıtı hatırlanır
    if (onceki === b.kutu_adedi && !(fatura.id && db.prepare('SELECT birim, urun_adi FROM fatura_kalemleri WHERE fatura_id = ? AND ilac_id = ?').all(fatura.id, ilacId)
      .some((k) => (yazanAdet(k, tur) ?? onceki) !== onceki))) continue;
    carpanYaz({ subeId, fatura, ilacId, tur, kutuAdedi: b.kutu_adedi, kullaniciId });
    db.prepare(`INSERT INTO koli_carpan_kayitlari (sube_id, tedarikci_anahtar, ilac_id, birim, kutu_adedi, onceki_adet, fatura_id, mal_kabul_id, kullanici_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(subeId, ted, ilacId, tur, b.kutu_adedi, onceki, fatura.id ?? null, kabulId, kullaniciId);
  }
}

// Stok girişi geri alınınca o girişin getirdiği çarpan da kalkar. Sonraki bir giriş değeri değiştirdiyse değer ona aittir;
// yalnız onun "önceki değeri" düzeltilir (alış fiyatındaki kuralın aynısı).
function carpanlariGeriAl(kabulId) {
  for (const k of db.prepare('SELECT * FROM koli_carpan_kayitlari WHERE mal_kabul_id = ? ORDER BY id DESC').all(kabulId)) {
    const anahtar = [k.sube_id, k.tedarikci_anahtar, k.ilac_id, k.birim];
    const sonraki = db.prepare(`SELECT id FROM koli_carpan_kayitlari WHERE sube_id = ? AND tedarikci_anahtar = ? AND ilac_id = ? AND birim = ?
      AND mal_kabul_id IS NOT NULL AND id > ? ORDER BY id LIMIT 1`).get(...anahtar, k.id);
    if (sonraki) db.prepare('UPDATE koli_carpan_kayitlari SET onceki_adet = ? WHERE id = ?').run(k.onceki_adet, sonraki.id);
    else if (kaliciOku(...anahtar) === k.kutu_adedi) {
      const kosul = 'WHERE sube_id = ? AND tedarikci_anahtar = ? AND ilac_id = ? AND birim = ?';
      if (k.onceki_adet === null) db.prepare(`DELETE FROM urun_koli_carpanlari ${kosul}`).run(...anahtar);
      else db.prepare(`UPDATE urun_koli_carpanlari SET kutu_adedi = ?, guncelleme = datetime('now') ${kosul}`).run(k.onceki_adet, ...anahtar);
    }
    db.prepare('DELETE FROM koli_carpan_kayitlari WHERE id = ?').run(k.id);
  }
}

// Fatura satırında gösterilen koli bilgisi: { tur, kutu_adedi, onceki_kayittan }. Adet bu faturada yazılmadıysa önceki kayıttan gelmiştir.
function satirBilgisi(fatura, k) {
  const tur = koliTuru(k.birim);
  if (!tur || !k.ilac_id) return null;
  const giris = k.birim_carpani && db.prepare(`SELECT mk.id FROM mal_kabul_kalemleri mkk JOIN mal_kabulleri mk ON mk.id = mkk.mal_kabul_id
    WHERE mkk.fatura_kalem_id = ? AND mk.fatura_id = ? AND mk.geri_alma_tarihi IS NULL LIMIT 1`).get(k.id, fatura.id);
  if (giris) {
    const yazilan = db.prepare(`SELECT 1 FROM koli_carpan_kayitlari WHERE ilac_id = ? AND birim = ? AND mal_kabul_id IN
      (SELECT id FROM mal_kabulleri WHERE fatura_id = ? AND geri_alma_tarihi IS NULL) LIMIT 1`).get(k.ilac_id, tur, fatura.id);
    return { tur, kutu_adedi: k.birim_carpani, onceki_kayittan: !yazilan };
  }
  const c = carpanBul(fatura.sube_id, fatura, k.ilac_id, tur, { satir: k });
  return c?.adet ? { tur, kutu_adedi: c.adet, onceki_kayittan: !c.yeni } : null;
}

// Stoğa alınan satırın kutu adedi artık değişmez; yanlışsa stok girişi geri alınır
const satirKilitli = (fatura, kalemId) => Boolean(fatura.mal_kabul_id || db.prepare(`SELECT 1 FROM mal_kabul_kalemleri k JOIN mal_kabulleri mk ON mk.id = k.mal_kabul_id
  WHERE k.fatura_kalem_id = ? AND mk.fatura_id = ? AND mk.geri_alma_tarihi IS NULL LIMIT 1`).get(kalemId, fatura.id));

// Mal kabul için hazırlanmış fatura satırlarında (adet/mf tam sayı) koli adedini kutuya çevirir ve satıra koli bilgisini ekler.
// Teslimi başlamış satırda stoğa alınırken kullanılan çarpan geçerlidir (eski kayıtta çarpan yoksa çevrilmemiştir: 1).
// secilen: fatura satırı -> ürün; katalogla eşleşmemiş satırda kullanıcının seçtiği ürün.
function satirlariCevir(faturaId, satirlar, secilen = null) {
  if (!satirlar.some((k) => koliTuru(k.birim))) return satirlar;
  const fatura = db.prepare('SELECT id, sube_id, mal_kabul_id, tedarikci_vkn, tedarikci_ad, fatura_no, ettn FROM faturalar WHERE id = ?').get(faturaId);
  return satirlar.map((k) => {
    const tur = koliTuru(k.birim);
    if (!tur) return k;
    const kilitli = satirKilitli(fatura, k.id);
    const bulunan = kilitli ? null : carpanBul(fatura.sube_id, fatura, k.eslesen_id ?? secilen?.get(k.id), tur, { ekranda: true, satir: k });
    const carpan = kilitli ? k.birim_carpani ?? 1 : bulunan?.adet ?? null;
    const n = carpan ?? 1;
    return { ...k, adet: Math.max(0, Math.round((k.miktar || 0) * n)), mf: Math.max(0, Math.round((k.mf || 0) * n)),
      koli: { tur, carpan, kaynak: bulunan?.kaynak ?? null, ...(bulunan?.yazan ? { kayitli: bulunan.kayitli, yazan: bulunan.yazan } : {}), kilitli, miktar: k.miktar || 0, mf: k.mf || 0 } };
  });
}

// Önizleme satırı: s.adet/mf/birim fiyat koli başına gelir. Ham değerler ekranda yeniden hesap için s.koli içinde kalır.
function onizlemeyiCevir(s, { subeId, fatura, koli = null }) {
  const tur = koliTuru(s.birim);
  if (!tur) return;
  // Ürünü önizlemede (adla) bulunan satırda ürünün kendi çarpanı depo kaydından önce gelir
  const bulunan = koli?.kilitli ? null : carpanBul(subeId, fatura, s.ilac_id, tur, { ekranda: true, satir: s });
  const carpan = koli?.kilitli ? koli.carpan : bulunan?.adet ?? null;
  const ham = { miktar: koli?.miktar ?? s.adet ?? 0, mf: koli?.mf ?? s.mf ?? 0,
    birim_fiyat_kdv_haric: s.birim_fiyat_kdv_haric ?? null, birim_fiyat_kdv_dahil: s.birim_fiyat_kdv_dahil ?? null };
  s.koli = { tur, birim: s.birim, kutu_adedi: carpan, kaynak: bulunan?.kaynak ?? null, onceki_kayittan: bulunan?.kaynak === 'urun' && !bulunan.yeni,
    ...(bulunan?.yazan ? { kayitli: bulunan.kayitli, yazan: bulunan.yazan } : {}), kilitli: Boolean(koli?.kilitli), ...ham };
  if (!carpan) return;
  s.adet = Math.round(ham.miktar * carpan);
  s.mf = Math.round(ham.mf * carpan);
  const net = kurus(s.tutar);
  const kdv = kurus(s.kdv_tutari);
  const bol = (tutar, fiyat) => (tutar !== null && s.adet > 0 ? birim(tutar, adetOlcekle(s.adet)) : fiyat === null ? null : Math.round((fiyat / carpan) * 1e8) / 1e8);
  s.birim_fiyat_kdv_haric = ham.birim_fiyat_kdv_haric === null ? null : bol(net, ham.birim_fiyat_kdv_haric);
  s.birim_fiyat_kdv_dahil = ham.birim_fiyat_kdv_dahil === null ? null : bol(net === null || kdv === null ? null : net + kdv, ham.birim_fiyat_kdv_dahil);
}

const eksikMetni = (k) => (k.koli.yazan ? `${k.urun_adi}: ${celiskiMetni(k.koli.tur, k.koli)}` : `${k.urun_adi}: faturada birim "${k.birim}" yazıyor. Mal Kabul ekranında 1 ${k.koli.tur} içinde kaç kutu olduğunu girin.`);

module.exports = { EN_BUYUK_CARPAN, koliTuru, carpanGecerli, carpanOku, yazanAdet, satirCeliskisi, maliyetSuphesi, satirCarpani, carpanYaz, carpanBeklet, carpanlariKesinlestir, carpanlariGeriAl, satirBilgisi, satirKilitli, paketVarsayilani, paketVarsayilaniYaz, satirlariCevir, onizlemeyiCevir, eksikMetni };
