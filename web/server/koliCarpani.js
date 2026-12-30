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

// Önce bu faturada yazılan, sonra ürünün hatırlanan çarpanı ('urun'), yoksa deponun "paket = 1 kutu" kaydı ('depo').
// ekranda: kullanıcının başında olduğu akış (önizleme, mal kabul); dosyadan açılan faturada yazılıp bekleyen adet de geçer.
function carpanBul(subeId, fatura, ilacId, tur, { ekranda = false } = {}) {
  const ted = tedarikciAnahtari(fatura);
  if (!ted || !tur) return null;
  const yeni = ilacId && fatura.id ? bekleyenOku(subeId, ted, ilacId, tur, fatura.id) : null;
  if (yeni) return { adet: yeni.kutu_adedi, kaynak: 'urun', yeni: true };
  const kayitli = ilacId ? kaliciOku(subeId, ted, ilacId, tur) : null;
  if (kayitli) return { adet: kayitli, kaynak: 'urun' };
  const dosyadan = ilacId && ekranda ? bekleyenOku(subeId, ted, ilacId, tur, null, belgeEki(fatura)) : null;
  if (dosyadan) return { adet: dosyadan.kutu_adedi, kaynak: 'urun', yeni: true };
  return tur === 'paket' && paketVarsayilani(subeId, fatura) ? { adet: 1, kaynak: 'depo' } : null;
}
const carpanOku = (subeId, fatura, ilacId, tur) => carpanBul(subeId, fatura, ilacId, tur)?.adet ?? null;

// Bir fatura satırı biriminde kaç kutu var; koli/paket çarpanı bilinmiyorsa null (koli tutarı kutu fiyatıyla kıyaslanmaz)
function satirCarpani(fatura, k) {
  const tur = koliTuru(k.birim);
  return tur ? carpanOku(fatura.sube_id ?? null, fatura, k.ilac_id, tur) ?? k.birim_carpani ?? null : 1;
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
    if (onceki === b.kutu_adedi) continue;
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
  const c = carpanBul(fatura.sube_id, fatura, k.ilac_id, tur);
  return c && { tur, kutu_adedi: c.adet, onceki_kayittan: !c.yeni };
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
    const bulunan = kilitli ? null : carpanBul(fatura.sube_id, fatura, k.eslesen_id ?? secilen?.get(k.id), tur, { ekranda: true });
    const carpan = kilitli ? k.birim_carpani ?? 1 : bulunan?.adet ?? null;
    const n = carpan ?? 1;
    return { ...k, adet: Math.max(0, Math.round((k.miktar || 0) * n)), mf: Math.max(0, Math.round((k.mf || 0) * n)),
      koli: { tur, carpan, kaynak: bulunan?.kaynak ?? null, kilitli, miktar: k.miktar || 0, mf: k.mf || 0 } };
  });
}

// Önizleme satırı: s.adet/mf/birim fiyat koli başına gelir. Ham değerler ekranda yeniden hesap için s.koli içinde kalır.
function onizlemeyiCevir(s, { subeId, fatura, koli = null }) {
  const tur = koliTuru(s.birim);
  if (!tur) return;
  // Ürünü önizlemede (adla) bulunan satırda ürünün kendi çarpanı depo kaydından önce gelir
  const bulunan = koli?.kilitli ? null : carpanBul(subeId, fatura, s.ilac_id, tur, { ekranda: true });
  const carpan = koli?.kilitli ? koli.carpan : bulunan?.adet ?? null;
  const ham = { miktar: koli?.miktar ?? s.adet ?? 0, mf: koli?.mf ?? s.mf ?? 0,
    birim_fiyat_kdv_haric: s.birim_fiyat_kdv_haric ?? null, birim_fiyat_kdv_dahil: s.birim_fiyat_kdv_dahil ?? null };
  s.koli = { tur, birim: s.birim, kutu_adedi: carpan, kaynak: bulunan?.kaynak ?? null, onceki_kayittan: bulunan?.kaynak === 'urun' && !bulunan.yeni, kilitli: Boolean(koli?.kilitli), ...ham };
  if (!carpan) return;
  s.adet = Math.round(ham.miktar * carpan);
  s.mf = Math.round(ham.mf * carpan);
  const net = kurus(s.tutar);
  const kdv = kurus(s.kdv_tutari);
  const bol = (tutar, fiyat) => (tutar !== null && s.adet > 0 ? birim(tutar, adetOlcekle(s.adet)) : fiyat === null ? null : Math.round((fiyat / carpan) * 1e8) / 1e8);
  s.birim_fiyat_kdv_haric = ham.birim_fiyat_kdv_haric === null ? null : bol(net, ham.birim_fiyat_kdv_haric);
  s.birim_fiyat_kdv_dahil = ham.birim_fiyat_kdv_dahil === null ? null : bol(net === null || kdv === null ? null : net + kdv, ham.birim_fiyat_kdv_dahil);
}

const eksikMetni = (k) => `${k.urun_adi}: faturada birim "${k.birim}" yazıyor. Mal Kabul ekranında 1 ${k.koli.tur} içinde kaç kutu olduğunu girin.`;

module.exports = { EN_BUYUK_CARPAN, koliTuru, carpanGecerli, carpanOku, satirCarpani, carpanYaz, carpanBeklet, carpanlariKesinlestir, carpanlariGeriAl, satirBilgisi, satirKilitli, paketVarsayilani, paketVarsayilaniYaz, satirlariCevir, onizlemeyiCevir, eksikMetni };
