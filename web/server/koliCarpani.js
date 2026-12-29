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
  const b = String(birimAdi ?? '').trim().toLocaleUpperCase('tr-TR');
  return TURLER.find(([, desen]) => desen.test(b))?.[0] ?? null;
}

const carpanGecerli = (n) => Number.isInteger(n) && n >= 1 && n <= EN_BUYUK_CARPAN;

// Önce ürünün kendi çarpanı ('urun'), yoksa deponun "paket = 1 kutu" kaydı ('depo')
function carpanBul(subeId, fatura, ilacId, tur) {
  const ted = tedarikciAnahtari(fatura);
  if (!ted || !tur) return null;
  const urun = ilacId ? db.prepare(`SELECT kutu_adedi FROM urun_koli_carpanlari
    WHERE sube_id = ? AND tedarikci_anahtar = ? AND ilac_id = ? AND birim = ?`).get(subeId, ted, ilacId, tur) : null;
  if (urun) return { adet: urun.kutu_adedi, kaynak: 'urun' };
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

// Mal kabul için hazırlanmış fatura satırlarında (adet/mf tam sayı) koli adedini kutuya çevirir ve satıra koli bilgisini ekler.
// Teslimi başlamış satırda stoğa alınırken kullanılan çarpan geçerlidir (eski kayıtta çarpan yoksa çevrilmemiştir: 1).
// secilen: fatura satırı -> ürün; katalogla eşleşmemiş satırda kullanıcının seçtiği ürün.
function satirlariCevir(faturaId, satirlar, secilen = null) {
  if (!satirlar.some((k) => koliTuru(k.birim))) return satirlar;
  const fatura = db.prepare('SELECT id, sube_id, mal_kabul_id, tedarikci_vkn, tedarikci_ad FROM faturalar WHERE id = ?').get(faturaId);
  const teslim = db.prepare(`SELECT 1 FROM mal_kabul_kalemleri k JOIN mal_kabulleri mk ON mk.id = k.mal_kabul_id
    WHERE k.fatura_kalem_id = ? AND mk.fatura_id = ? AND mk.geri_alma_tarihi IS NULL LIMIT 1`);
  return satirlar.map((k) => {
    const tur = koliTuru(k.birim);
    if (!tur) return k;
    const kilitli = Boolean(fatura.mal_kabul_id || teslim.get(k.id, fatura.id));
    const bulunan = kilitli ? null : carpanBul(fatura.sube_id, fatura, k.eslesen_id ?? secilen?.get(k.id), tur);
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
  const bulunan = koli?.kilitli ? null : carpanBul(subeId, fatura, s.ilac_id, tur);
  const carpan = koli?.kilitli ? koli.carpan : bulunan?.adet ?? null;
  const ham = { miktar: koli?.miktar ?? s.adet ?? 0, mf: koli?.mf ?? s.mf ?? 0,
    birim_fiyat_kdv_haric: s.birim_fiyat_kdv_haric ?? null, birim_fiyat_kdv_dahil: s.birim_fiyat_kdv_dahil ?? null };
  s.koli = { tur, birim: s.birim, kutu_adedi: carpan, kaynak: bulunan?.kaynak ?? null, kilitli: Boolean(koli?.kilitli), ...ham };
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

module.exports = { EN_BUYUK_CARPAN, koliTuru, carpanGecerli, carpanOku, satirCarpani, carpanYaz, paketVarsayilani, paketVarsayilaniYaz, satirlariCevir, onizlemeyiCevir, eksikMetni };
