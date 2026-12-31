// Fatura ödeme şekli: veritabanı tarafı. Tespiti faturaya yazar, peşin faturanın ödeme hareketini cariye işler/geri alır,
// ödeme takvimini ve liste süzgeçlerinin "ödenmemiş / bu hafta / gecikmiş" kümelerini hesaplar. Her sorgu şube kapsamlıdır.
const { db } = require('./db');
const { kurus, para, paraBirimi } = require('./faturaMaliyet');
const { yerelGun } = require('./zaman');
const OS = require('./odemeSekli');
const KC = require('./depoKasaCikisi');
const { kilitHatasi } = require('./donemKilidi');
const { ayniFaturaBorcu } = require('./faturaHareketi');

const ELLE_BORC = 'elle_borc_var';

const TERS_YOK = `ters_hareket_id IS NULL AND ters_odeme_id IS NULL`;

// Faturadaki satıcı: önce vergi numarası, sonra aynı ad (tr-TR katlamalı). Faturada vergi numarası okunduysa başka vergi
// numaralı kart ad benzerliğiyle seçilmez (okunan ad yanlış olabilir).
function faturaTedarikcisi(f) {
  const vkn = String(f?.tedarikci_vkn || '').replace(/\D/g, '');
  const vknVar = /^\d{10,11}$/.test(vkn);
  if (vknVar) {
    const t = db.prepare('SELECT * FROM tedarikciler WHERE vergi_no = ? ORDER BY id LIMIT 1').get(vkn);
    if (t) return t;
  }
  const ad = OS.katla(f?.tedarikci_ad).replace(/\s+/g, ' ').trim();
  if (!ad) return null;
  return db.prepare('SELECT * FROM tedarikciler ORDER BY id').all()
    .find((t) => OS.katla(t.firma_adi).replace(/\s+/g, ' ').trim() === ad && !(vknVar && /^\d{10,11}$/.test(String(t.vergi_no || '').replace(/\D/g, '')))) || null;
}

function sonucuYaz(id, subeId, s, belgeVadesi) {
  db.prepare(`UPDATE faturalar SET odeme_sekli = ?, odeme_sekli_kaynak = ?, odeme_sekli_dayanak = ?, odeme_araci = ?,
      vade_tarihi = ?, vade_hesaplanan = ? WHERE id = ? AND sube_id = ?`)
    .run(s.odeme_sekli, s.kaynak, s.dayanak, s.odeme_sekli === 'pesin' ? s.arac || null : null,
      s.vade_tarihi || null, s.vade_tarihi && s.vade_tarihi !== belgeVadesi && !s.vade_belgede ? 1 : 0, id, subeId);
}

// Ödeme şekli korunan faturada kurala göre bulunmuş vade, fatura tarihi ya da depo değişince yeniden bulunur.
// Elle yazılan ve belgede yazan vade (vade_hesaplanan = 0) değişmez.
function kuralVadesi(tarih, ted, sekil, bulgu = null) {
  if (!OS.gecerliGun(tarih)) return null;
  if (sekil === 'pesin') return tarih;
  if (sekil === 'haftalik') return OS.haftalikVade(tarih, OS.haftaGunuGecerli(bulgu?.hafta_gunu) ? bulgu.hafta_gunu : Number(ted?.haftalik_odeme_gunu));
  if (sekil !== 'vadeli') return null;
  if (bulgu?.gun !== undefined) return OS.gunEkle(tarih, bulgu.gun);
  if (bulgu?.ay_sonu) return OS.aySonu(tarih);
  return OS.vadeGunuGecerli(Number(ted?.vade_gun ?? NaN)) ? OS.gunEkle(tarih, Number(ted.vade_gun)) : null;
}
// Kullanıcı "vadeli" seçtiyse ve depo kartında gün yoksa 30 gün
const seciminVadesi = (tarih, ted, sekil) => kuralVadesi(tarih, ted, sekil) || (sekil === 'vadeli' && OS.gecerliGun(tarih) ? OS.gunEkle(tarih, 30) : null);
function korunanKarar(f) {
  if (f.vade_tarihi && !f.vade_hesaplanan) return sekliOku(f);
  // Dayanak belgeden alınan parçadır ("60 gün vadeli"); gün sayısı oradan okunur
  const ted = faturaTedarikcisi(f);
  const vade = (f.odeme_sekli_kaynak === 'kullanici' ? seciminVadesi(f.tarih, ted, f.odeme_sekli)
    : kuralVadesi(f.tarih, ted, f.odeme_sekli, OS.metindenOdemeSekli(f.odeme_sekli_dayanak))) || f.vade_tarihi || null;
  db.prepare('UPDATE faturalar SET vade_tarihi = ?, vade_hesaplanan = ? WHERE id = ? AND sube_id = ?').run(vade, vade ? 1 : 0, f.id, f.sube_id);
  return sekliOku({ ...f, vade_tarihi: vade });
}

// Okuma/düzenleme sonrası otomatik tespit. Kullanıcının seçimi ezilmez; UBL bulgusu yalnız yeni UBL bilgisiyle değişir.
function odemeSekliniTespitEt(faturaId, subeId, { ubl = null, kullaniciVadesi = null, metin: okumaMetni = null } = {}) {
  const f = db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(faturaId, subeId);
  if (!f || f.odeme_sekli_kaynak === 'kullanici' || (f.odeme_sekli_kaynak === 'ubl' && !ubl)) return f ? korunanKarar(f) : null;
  // Elle yazılmış "Ödendi" notuyla verilen peşin kararı yeniden tespitte ezilmez (yalnız kullanıcı ya da UBL değiştirir)
  if (!ubl && f.odeme_sekli_kaynak === 'ocr' && f.odeme_sekli_dayanak === ODENDI_NOTU) return korunanKarar(f);
  const elle = OS.gecerliGun(kullaniciVadesi) ? kullaniciVadesi : null;
  const belgeVadesi = elle || (f.vade_hesaplanan ? null : (OS.gecerliGun(f.vade_tarihi) ? f.vade_tarihi : null));
  const metin = [okumaMetni, f.ocr_metin, f.notlar].filter((x) => typeof x === 'string' && x.trim()).join('\n');
  const s = OS.odemeSekliBelirle({ ubl, metin, tarih: f.tarih, belge_vadesi: belgeVadesi, kullanici_vadesi: elle, tedarikci: faturaTedarikcisi(f), toplam: f.toplam });
  sonucuYaz(f.id, subeId, s, belgeVadesi);
  return { odeme_sekli: s.odeme_sekli, odeme_sekli_kaynak: s.kaynak, odeme_sekli_dayanak: s.dayanak, vade_tarihi: s.vade_tarihi || null };
}

// Faturada elle "Ödendi" yazıyor (yapay zekâ okudu): mevcut "peşin" yolu kullanılır; ödeme hareketi ancak fatura cariye
// işlenirken (peşin faturanın olağan davranışı) yazılır. Kullanıcının seçimi ezilmez; ödeme şekli elle değiştirilerek geri alınır.
const ODENDI_NOTU = "Faturada elle 'Ödendi' yazıyor";
function odendiNotuUygula(faturaId, subeId) {
  const f = db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(faturaId, subeId);
  if (!f || f.odeme_sekli_kaynak === 'kullanici') return false;
  const belgeVadesi = !f.vade_hesaplanan && OS.gecerliGun(f.vade_tarihi) ? f.vade_tarihi : null;
  const vade = belgeVadesi || (OS.gecerliGun(f.tarih) ? f.tarih : null);
  sonucuYaz(f.id, subeId, { odeme_sekli: 'pesin', kaynak: 'ocr', dayanak: ODENDI_NOTU, arac: f.odeme_araci || null, vade_tarihi: vade }, belgeVadesi);
  const notlar = String(f.notlar || '');
  if (!notlar.includes(ODENDI_NOTU)) db.prepare('UPDATE faturalar SET notlar = ? WHERE id = ? AND sube_id = ?').run(notlar ? `${notlar}\n${ODENDI_NOTU}.` : `${ODENDI_NOTU}.`, f.id, subeId);
  return true;
}

const sekliOku = (f) => ({
  odeme_sekli: f.odeme_sekli || 'belirsiz', odeme_sekli_kaynak: f.odeme_sekli_kaynak || null,
  odeme_sekli_dayanak: f.odeme_sekli_dayanak || null, vade_tarihi: f.vade_tarihi || null
});

// Girdi denetimi (PUT gövdesi): { odeme_sekli, vade_tarihi? }
function secimOku(b) {
  if (!OS.ODEME_SEKILLERI.includes(b?.odeme_sekli)) return { hata: 'Ödeme şekli peşin, vadeli, haftalık ya da belirsiz olmalı' };
  if (b.vade_tarihi !== undefined && b.vade_tarihi !== null && b.vade_tarihi !== '' && !OS.gecerliGun(b.vade_tarihi)) {
    return { hata: 'Vade tarihi YYYY-AA-GG biçiminde, takvimde olan bir gün olmalı' };
  }
  return { odeme_sekli: b.odeme_sekli, vade_tarihi: OS.gecerliGun(b.vade_tarihi) ? b.vade_tarihi : null };
}

// Kullanıcının seçimi. Vade verilmezse belgedeki vade korunur, yoksa kurala göre hesaplanır.
function kullaniciSeciminiYaz(f, secim) {
  const ted = faturaTedarikcisi(f);
  const belgeVadesi = f.vade_hesaplanan ? null : (OS.gecerliGun(f.vade_tarihi) ? f.vade_tarihi : null);
  let vade = secim.vade_tarihi || belgeVadesi || seciminVadesi(f.tarih, ted, secim.odeme_sekli);
  const tarih = OS.gecerliGun(f.tarih) ? f.tarih : null;
  if (secim.odeme_sekli === 'pesin' && secim.vade_tarihi === null && tarih) vade = tarih;
  const s = { odeme_sekli: secim.odeme_sekli, kaynak: 'kullanici', dayanak: 'Elle seçildi', arac: f.odeme_araci || null, vade_tarihi: vade };
  sonucuYaz(f.id, f.sube_id, s, secim.vade_tarihi || belgeVadesi);
  return s;
}

// ---- Peşin fatura: borç hareketiyle birlikte aynı tutarda ödeme hareketi (tahsisli, bakiye etkisi sıfır)
const pesinAnahtari = (hareketId) => `pesin:${hareketId}`;

function pesinOdemesi(subeId, hareketId) {
  const a = pesinAnahtari(hareketId);
  return db.prepare(`SELECT o.* FROM tedarikci_hareketleri o WHERE o.sube_id = ? AND (o.istek_anahtari = ? OR o.istek_anahtari LIKE ?)
    AND NOT EXISTS (SELECT 1 FROM tedarikci_hareketleri r WHERE r.sube_id = o.sube_id AND r.ters_odeme_id = o.id)
    ORDER BY o.id DESC LIMIT 1`).get(subeId, a, a + ':%') || null;
}

// Peşin ödemenin parası nereden çıktı: 'kasa' (kasa çıkışı da yazılır), 'banka' (banka ya da kart), 'sonra' (belirsiz, kasaya dokunulmaz)
const PESIN_KAYNAKLARI = ['kasa', 'banka', 'sonra'];
const bankaSekli = (arac) => (arac === 'kredi_karti' ? 'kredi_karti' : 'havale');

// Kasa çıkışı elle girilen kasadan ödemedeki gibi yalnız bugünün açık kasasına yazılır
function pesinKasaEngeli(subeId) {
  const kilit = kilitHatasi(yerelGun());
  if (kilit) return kilit;
  const engel = KC.yazmaEngeli(subeId);
  return engel && { ...engel, hata: 'Bugünün kasası kapatıldı; kasadan çıkış yazılamaz. "Banka/kart" ya da "Sonra belirteceğim" seçin.' };
}

// Peşin ödeme yazılmadan önce, açık işlem içinde: istek bozuksa, ekran başındaki kullanıcıya sorulacaksa (pesin_sor) ya da
// kasa engeli varsa { kod, veri } döner. Kaynak gönderilmezse ödeme eskisi gibi yazılır, kasaya dokunulmaz.
function pesinKaynakDenetle({ fatura, tutar, subeId, istek }) {
  const kaynak = istek?.pesin_kaynak ?? null;
  if (kaynak !== null && !PESIN_KAYNAKLARI.includes(kaynak)) return { kod: 400, veri: { error: 'Peşin ödemenin kaynağı geçersiz', kod: 'pesin_kaynak_gecersiz' } };
  if (fatura?.odeme_sekli !== 'pesin' || (paraBirimi(fatura.para_birimi) || 'TRY') !== 'TRY' || !(tutar > 0)) return null;
  if (kaynak === null && istek?.pesin_sor === true) {
    return { kod: 409, veri: { error: 'Peşin faturanın nasıl ödendiğini seçin.', kod: 'pesin_kaynak_sor', tutar, kasa_kapali: Boolean(KC.yazmaEngeli(subeId)) } };
  }
  const engel = kaynak === 'kasa' ? pesinKasaEngeli(subeId) : null;
  return engel && { kod: 409, veri: { error: engel.hata, ...(engel.kod ? { kod: engel.kod } : {}), ...(engel.donem_kilidi ? { donem_kilidi: engel.donem_kilidi } : {}) } };
}

function pesinKasayaYaz({ odemeId, subeId, tutar, tedarikciId, belgeNo, kullaniciId }) {
  const { firma_adi: firma } = db.prepare('SELECT firma_adi FROM tedarikciler WHERE id = ?').get(tedarikciId);
  KC.yaz({ hareketId: odemeId, subeId, tutar, firma, belgeNo, kullaniciId });
}

// "Sonra belirteceğim" denen ya da arka planda yazılan peşin ödemenin kaynağı cari hesaptan tamamlanır. Açık işlem içinde çağrılır.
function pesinKaynakTamamla({ id, kaynak, kullanici }) {
  const subeId = kullanici.sube_id;
  if (!['kasa', 'banka'].includes(kaynak)) return { durum: 400, hata: 'Peşin ödemenin kaynağı geçersiz' };
  const o = db.prepare("SELECT * FROM tedarikci_hareketleri WHERE id = ? AND sube_id = ? AND tip = 'odeme' AND istek_anahtari LIKE 'pesin:%'").get(id, subeId);
  if (!o) return { durum: 404, hata: 'Peşin ödeme bulunamadı' };
  if (db.prepare('SELECT 1 FROM tedarikci_hareketleri WHERE sube_id = ? AND (ters_odeme_id = ? OR ters_hareket_id = ?)').get(subeId, o.id, o.id)) {
    return { durum: 409, hata: 'Bu ödeme geri alınmış' };
  }
  if (KC.kasadanMi(o.id, subeId)) {
    return kaynak === 'kasa' ? { durum: 200, kasadan: true } : { durum: 409, hata: 'Bu ödeme kasadan düşülmüş. Değiştirmek için ödemeyi geri alın.' };
  }
  if (kaynak === 'banka' && o.odeme_sekli !== 'nakit') return { durum: 200, kasadan: false };
  const engel = kilitHatasi(o.belge_tarihi) || (kaynak === 'kasa' ? pesinKasaEngeli(subeId) : null);
  if (engel) return { durum: 409, ...engel };
  if (kaynak === 'banka') {
    db.prepare('UPDATE tedarikci_hareketleri SET odeme_sekli = ? WHERE id = ? AND sube_id = ?').run(bankaSekli(null), o.id, subeId);
    return { durum: 200, kasadan: false };
  }
  if (db.prepare("SELECT 1 FROM banka_hareketleri WHERE sube_id = ? AND durum = 'eslesti' AND eslesme_tip = 'tedarikci_odeme' AND eslesme_ref = ?").get(subeId, String(o.id))) {
    return { durum: 409, hata: 'Bu ödeme bir banka hareketiyle eşleşmiş; kasadan düşülemez.' };
  }
  db.prepare("UPDATE tedarikci_hareketleri SET odeme_sekli = 'nakit', belge_tarihi = ? WHERE id = ? AND sube_id = ?").run(yerelGun(), o.id, subeId);
  pesinKasayaYaz({ odemeId: o.id, subeId, tutar: o.tutar, tedarikciId: o.tedarikci_id, belgeNo: o.belge_no, kullaniciId: kullanici.id });
  return { durum: 200, kasadan: true };
}

const pesinKasadanMi = (subeId, hareketId) => KC.kasadanMi(pesinOdemesi(subeId, hareketId)?.id ?? 0, subeId);

// Çağıran açık işlem içindedir. Fatura peşin değilse, TL değilse ya da ödeme zaten yazılmışsa bir şey yapmaz.
// enFazla: borcun kalanı (kuruş); elle ödenmiş kısım ikinci kez ödenmez.
// kaynak 'kasa' ise çağıran önce pesinKaynakDenetle ile bakar; kasa çıkışı bugüne yazıldığı için ödemenin tarihi de bugündür.
function pesinOdemeYaz({ hareketId, faturaId, subeId, kullaniciId = null, enFazla = null, kaynak = null }) {
  const h = db.prepare(`SELECT * FROM tedarikci_hareketleri WHERE id = ? AND sube_id = ? AND tip = 'fatura' AND ${TERS_YOK}`).get(hareketId, subeId);
  const f = faturaId ? db.prepare('SELECT id, odeme_sekli, odeme_araci, para_birimi FROM faturalar WHERE id = ? AND sube_id = ?').get(faturaId, subeId) : null;
  if (!h || !f || f.odeme_sekli !== 'pesin') return null;
  if ((paraBirimi(f.para_birimi) || 'TRY') !== 'TRY') return { atlandi: 'doviz' };
  let tutar = kurus(h.tutar);
  if (tutar === null || tutar <= 0n) return null;
  // Aynı borç için ikinci (geri alınmamış) peşin ödeme yazılmaz. Geri alınmış olan varsa sıra numaralı yeni anahtar kullanılır;
  // benzersiz istek anahtarı dizini aynı anahtarla çift yazımı veritabanında da engeller.
  const onceki = pesinOdemesi(subeId, h.id);
  if (onceki) return { odeme_id: onceki.id, zaten: true };
  if (enFazla !== null && enFazla < tutar) tutar = enFazla;
  if (tutar <= 0n) return null;
  const eskiler = db.prepare('SELECT COUNT(*) AS n FROM tedarikci_hareketleri WHERE sube_id = ? AND tedarikci_id = ? AND (istek_anahtari = ? OR istek_anahtari LIKE ?)')
    .get(subeId, h.tedarikci_id, pesinAnahtari(h.id), pesinAnahtari(h.id) + ':%').n;
  const anahtar = eskiler ? `${pesinAnahtari(h.id)}:${eskiler}` : pesinAnahtari(h.id);
  const tahsis = JSON.stringify([{ fatura_hareket_id: h.id, tutar_kurus: Number(tutar) }]);
  const kasadan = kaynak === 'kasa';
  if (kasadan && pesinKasaEngeli(subeId)) throw new Error('Kasa engeli denetlenmeden peşin ödeme yazılamaz');
  const id = Number(db.prepare(`INSERT INTO tedarikci_hareketleri
    (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, odeme_sekli, aciklama, kullanici_id, tahsis_verisi, istek_anahtari)
    VALUES (?, ?, 'odeme', ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    h.tedarikci_id, subeId, para(tutar), h.belge_no, kasadan ? yerelGun() : h.belge_tarihi,
    kasadan ? 'nakit' : kaynak === 'banka' ? bankaSekli(f.odeme_araci) : f.odeme_araci || 'nakit',
    `Peşin ödeme (Alış Faturaları #${f.id})`, kullaniciId, tahsis, anahtar
  ).lastInsertRowid);
  if (kasadan) pesinKasayaYaz({ odemeId: id, subeId, tutar: para(tutar), tedarikciId: h.tedarikci_id, belgeNo: h.belge_no, kullaniciId });
  return { odeme_id: id, ...(kasadan ? { kasadan: true } : {}) };
}

// Borç ters kayda girerken (stok girişi geri alma, ters işlem, ödeme şekli değişimi) otomatik peşin ödeme de geri alınır.
// Kasadan yazıldıysa kasa çıkışı da geri alınır; o günün kasası kapandıysa hiçbir şey yazılmaz, { hata, kod } döner.
function pesinOdemeGeriAl({ hareketId, subeId, kullaniciId = null, belgeTarihi = null }) {
  const o = pesinOdemesi(subeId, hareketId);
  if (!o) return null;
  const kasaEngeli = KC.geriAl(o.id, subeId);
  if (kasaEngeli) return kasaEngeli;
  const gun = [OS.gecerliGun(o.belge_tarihi) ? o.belge_tarihi : null, belgeTarihi || yerelGun()].filter(Boolean).sort().at(-1);
  const id = Number(db.prepare(`INSERT INTO tedarikci_hareketleri
    (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, odeme_sekli, aciklama, kullanici_id, ters_odeme_id)
    VALUES (?, ?, 'odeme', ?, ?, ?, 'geri_alma', ?, ?, ?)`).run(
    o.tedarikci_id, subeId, -o.tutar, o.belge_no, gun, 'Peşin ödeme geri alındı', kullaniciId, o.id
  ).lastInsertRowid);
  return { ters_odeme_id: id, odeme_id: o.id };
}

// Faturanın geri alınmamış bütün cari borçları (parçalı teslimde her teslimin ayrı borcu vardır)
function faturaBorclari(f) {
  return db.prepare(`SELECT h.* FROM tedarikci_hareketleri h
    LEFT JOIN mal_kabulleri mk ON mk.id = h.mal_kabul_id AND mk.sube_id = h.sube_id
    WHERE h.sube_id = ? AND h.tip = 'fatura' AND h.tutar > 0 AND h.${TERS_YOK.replace(' AND ', ' AND h.')}
      AND (h.id = ? OR h.fatura_id = ? OR mk.fatura_id = ? OR (? IS NOT NULL AND h.mal_kabul_id = ?))
      AND NOT EXISTS (SELECT 1 FROM tedarikci_hareketleri r WHERE r.sube_id = h.sube_id AND r.ters_hareket_id = h.id)
    ORDER BY h.id`).all(f.sube_id, f.tedarikci_hareket_id ?? -1, f.id, f.id, f.mal_kabul_id ?? null, f.mal_kabul_id ?? null);
}

// Faturanın borcu yazılmadan önce: aynı numarayla elle yazılmış borç varsa { kod, veri } döner; mukerrer_onay ile geçilir.
// Bu faturanın önceki teslimi borç yazdıysa soru orada yanıtlanmıştır, yeniden sorulmaz.
function elleBorcDenetle({ fatura = null, belgeNo, tedarikciId, subeId, istek }) {
  if (!tedarikciId || istek?.mukerrer_onay === true || (fatura && faturaBorclari(fatura).length)) return null;
  const h = ayniFaturaBorcu(subeId, tedarikciId, belgeNo, { yalnizElle: true });
  return h && { kod: 409, veri: {
    error: `${h.belge_no} numaralı fatura için bu depoya ${String(h.belge_tarihi || '').split('-').reverse().join('.')} tarihiyle ${h.tutar.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} TL borç elle yazılmış. İşlenirse borç ikinci kez yazılır.`,
    kod: ELLE_BORC
  } };
}

// Cariye işlenmiş faturada ödeme şekli değişince: peşine geçen için ödeme yazılır, peşinden çıkan için geri alınır,
// bütün teslim borçlarının vadesi yeni vadeye çekilir.
function cariyiEsitle(f, kullaniciId) {
  const borclar = faturaBorclari(f);
  if (!borclar.length) return { cari: false };
  const guncel = db.prepare('SELECT * FROM faturalar WHERE id = ? AND sube_id = ?').get(f.id, f.sube_id);
  for (const h of borclar) {
    if (guncel.vade_tarihi && guncel.vade_tarihi !== h.vade_tarihi) {
      db.prepare('UPDATE tedarikci_hareketleri SET vade_tarihi = ? WHERE id = ? AND sube_id = ?').run(guncel.vade_tarihi, h.id, f.sube_id);
    }
  }
  const pesin = guncel.odeme_sekli === 'pesin';
  const kalanlar = new Map(pesin ? require('./odemeTahsis').tahsisGorunumu(f.sube_id, borclar[0].tedarikci_id).faturalar.map((h) => [h.id, kurus(h.kalan)]) : []);
  const sonuclar = borclar.map((h) => pesin
    ? pesinOdemeYaz({ hareketId: h.id, faturaId: f.id, subeId: f.sube_id, kullaniciId, enFazla: kalanlar.get(h.id) ?? null })
    : pesinOdemeGeriAl({ hareketId: h.id, subeId: f.sube_id, kullaniciId }));
  return { cari: true, ...(sonuclar.find((s) => s?.hata) || sonuclar.find(Boolean) || {}) };
}

// ---- Ödeme takvimi ve süzgeç kümeleri
function tedarikciHaritasi() {
  return new Map(db.prepare('SELECT id, firma_adi, vergi_no, vade_gun, varsayilan_odeme_sekli, haftalik_odeme_gunu FROM tedarikciler').all()
    .map((t) => [t.id, t]));
}

// Haftalık ödemeli depoda açık borç, fatura açıkça vadeli/peşin değilse bir sonraki ödeme gününde ödenecek sayılır.
function etkinVade(vade, belgeGunu, faturaSekli, ted) {
  if (ted?.varsayilan_odeme_sekli !== 'haftalik' || faturaSekli === 'vadeli' || faturaSekli === 'pesin') return vade;
  const h = OS.haftalikVade(belgeGunu, Number(ted.haftalik_odeme_gunu));
  return h && (!vade || h < vade) ? h : vade;
}

const SAYILAN_BELGE = "COALESCE(belge_turu, belge_tipi, 'alis') IN ('alis', 'hizmet', 'genel_gider')";

// Açık (ödenmemiş) borçlar: cari hesaptaki açık belgeler + cariye/stoğa henüz işlenmemiş onaylı ya da okunmuş faturalar.
function acikBorclar(subeId) {
  const { tahsisGorunumu } = require('./odemeTahsis');
  const ted = tedarikciHaritasi();
  const faturalar = db.prepare(`SELECT id, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, vade_tarihi, toplam, para_birimi, durum,
      COALESCE(odeme_sekli, 'belirsiz') AS odeme_sekli, mal_kabul_id, tedarikci_hareket_id
    FROM faturalar WHERE sube_id = ? AND iptal_tarihi IS NULL`).all(subeId);
  const kabulFatura = new Map(db.prepare('SELECT id, fatura_id FROM mal_kabulleri WHERE sube_id = ? AND fatura_id IS NOT NULL').all(subeId)
    .map((k) => [k.id, k.fatura_id]));
  const faturaById = new Map(faturalar.map((f) => [f.id, f]));
  const hareketFatura = new Map();
  for (const f of faturalar) if (f.tedarikci_hareket_id) hareketFatura.set(f.tedarikci_hareket_id, f.id);
  const kabulden = new Map();
  for (const f of faturalar) if (f.mal_kabul_id) kabulden.set(f.mal_kabul_id, f.id);
  // Cariye bağlanmış her fatura (açık ya da kapanmış) — işlenmemiş sayılmasın
  const bagliFaturalar = new Set();
  for (const r of db.prepare(`SELECT h.id, h.fatura_id, h.mal_kabul_id FROM tedarikci_hareketleri h WHERE h.sube_id = ? AND h.tip = 'fatura'
      AND h.ters_hareket_id IS NULL AND NOT EXISTS (SELECT 1 FROM tedarikci_hareketleri r WHERE r.sube_id = h.sube_id AND r.ters_hareket_id = h.id)`).all(subeId)) {
    const fid = hareketFatura.get(r.id) ?? r.fatura_id ?? kabulFatura.get(r.mal_kabul_id) ?? kabulden.get(r.mal_kabul_id);
    if (fid) bagliFaturalar.add(fid);
  }
  const borclar = [];
  for (const h of tahsisGorunumu(subeId, null).faturalar) {
    const kalan = kurus(h.kalan);
    if (kalan === null || kalan <= 0n) continue;
    const fid = hareketFatura.get(h.id) ?? h.fatura_id ?? kabulFatura.get(h.mal_kabul_id) ?? kabulden.get(h.mal_kabul_id) ?? null;
    const f = fid ? faturaById.get(fid) : null;
    const t = ted.get(h.tedarikci_id);
    borclar.push({
      kaynak: 'cari', hareket_id: h.id, fatura_id: f ? f.id : null, tedarikci_id: h.tedarikci_id, firma_adi: h.firma_adi || t?.firma_adi || null,
      belge_no: h.belge_no || f?.fatura_no || null, belge_gunu: h.hareket_gunu, odeme_sekli: f ? f.odeme_sekli : (t?.varsayilan_odeme_sekli || 'belirsiz'),
      para_birimi: h.para_birimi, kalan_kurus: kalan, vade: etkinVade(h.vade, h.hareket_gunu, f?.odeme_sekli, t)
    });
  }
  const vknTed = new Map([...ted.values()].filter((t) => t.vergi_no).map((t) => [t.vergi_no, t]));
  const islenmemis = db.prepare(`SELECT id FROM faturalar WHERE sube_id = ? AND iptal_tarihi IS NULL AND ters_islem_hareket_id IS NULL AND ${SAYILAN_BELGE}
    AND durum IN ('okundu', 'kontrol', 'onaylandi') AND toplam > 0 AND COALESCE(odeme_sekli, 'belirsiz') <> 'pesin'`).all(subeId);
  for (const { id } of islenmemis) {
    if (bagliFaturalar.has(id)) continue;
    const f = faturaById.get(id);
    const t = vknTed.get(String(f.tedarikci_vkn || '').replace(/\D/g, '')) || null;
    const kalan = kurus(f.toplam);
    if (kalan === null || kalan <= 0n) continue;
    const gun = OS.gecerliGun(f.tarih) ? f.tarih : null;
    borclar.push({
      kaynak: 'fatura', hareket_id: null, fatura_id: f.id, tedarikci_id: t?.id ?? null, firma_adi: t?.firma_adi || f.tedarikci_ad || null,
      belge_no: f.fatura_no || null, belge_gunu: gun, odeme_sekli: f.odeme_sekli, para_birimi: paraBirimi(f.para_birimi) || 'TRY',
      kalan_kurus: kalan, onaysiz: f.durum !== 'onaylandi', vade: etkinVade(OS.gecerliGun(f.vade_tarihi) ? f.vade_tarihi : null, gun, f.odeme_sekli, t)
    });
  }
  return { borclar, ted };
}

function toplamlar(kayitlar) {
  const m = new Map();
  for (const k of kayitlar) m.set(k.para_birimi, (m.get(k.para_birimi) || 0n) + k.kalan_kurus);
  return [...m].sort(([a], [b]) => (a === 'TRY' ? -1 : b === 'TRY' ? 1 : a.localeCompare(b)))
    .map(([para_birimi, t]) => ({ para_birimi, kurus: Number(t), tutar: para(t) }));
}

const disaVer = (k, bugun) => ({ ...k, kalan_kurus: Number(k.kalan_kurus), kalan: para(k.kalan_kurus), gecikmis: Boolean(k.vade && k.vade < bugun) });
const sirala = (a, b) => (a.vade || '9999').localeCompare(b.vade || '9999') || String(a.firma_adi || '').localeCompare(String(b.firma_adi || ''), 'tr-TR');

// Önümüzdeki N hafta (pazartesi-pazar); bu haftanın bugünden önceki günleri "gecikmiş" kovasındadır.
function odemeTakvimi(subeId, { bugun = yerelGun(), hafta = 4, yakinGun = 3 } = {}) {
  const { borclar, ted } = acikBorclar(subeId);
  const gecikmis = borclar.filter((k) => k.vade && k.vade < bugun).sort(sirala);
  const haftalar = [];
  let bas = OS.haftaBasi(bugun);
  for (let i = 0; i < hafta; i++) {
    const bit = OS.gunEkle(bas, 6);
    const kayitlar = borclar.filter((k) => k.vade && k.vade >= bugun && k.vade >= bas && k.vade <= bit).sort(sirala);
    const depolar = new Map();
    for (const k of kayitlar) {
      const t = k.tedarikci_id ? ted.get(k.tedarikci_id) : null;
      if (k.odeme_sekli !== 'haftalik' && t?.varsayilan_odeme_sekli !== 'haftalik') continue;
      const anahtar = k.tedarikci_id ?? `ad:${k.firma_adi}`;
      if (!depolar.has(anahtar)) {
        depolar.set(anahtar, { tedarikci_id: k.tedarikci_id, firma_adi: k.firma_adi, odeme_gunu: t?.haftalik_odeme_gunu ?? null,
          odeme_gunu_adi: OS.HAFTA_GUNLERI[t?.haftalik_odeme_gunu] || null, kayitlar: [] });
      }
      depolar.get(anahtar).kayitlar.push(k);
    }
    haftalar.push({
      bas, bit, bu_hafta: i === 0,
      kayitlar: kayitlar.map((k) => disaVer(k, bugun)),
      toplamlar: toplamlar(kayitlar),
      haftalik_depolar: [...depolar.values()].map((d) => ({ ...d, adet: d.kayitlar.length, tarih: d.kayitlar.map((k) => k.vade).sort().at(-1),
        toplamlar: toplamlar(d.kayitlar), kayitlar: undefined }))
    });
    bas = OS.gunEkle(bas, 7);
  }
  const yakinSinir = OS.gunEkle(bugun, yakinGun);
  const yakin = borclar.filter((k) => k.vade && k.vade >= bugun && k.vade <= yakinSinir).sort(sirala);
  const vadesiz = borclar.filter((k) => !k.vade);
  return {
    bugun, hafta_sayisi: hafta,
    gecikmis: { kayitlar: gecikmis.map((k) => disaVer(k, bugun)), toplamlar: toplamlar(gecikmis) },
    haftalar,
    yaklasan: { gun: yakinGun, sinir: yakinSinir, adet: yakin.length, kayitlar: yakin.map((k) => disaVer(k, bugun)), toplamlar: toplamlar(yakin) },
    vadesiz: { adet: vadesiz.length, toplamlar: toplamlar(vadesiz) }
  };
}

// Liste süzgeci: ödeme durumuna uyan fatura kimlikleri
const ODEME_DURUM_SUZGECLERI = ['odenmemis_vadeli', 'bu_hafta', 'gecikmis'];
// 'odenmemis_vadeli' ("Ödenmemiş"): ödeme şekli ne olursa olsun, belirsiz dahil, borcu açık her fatura. Anahtar adı değişmedi.
function odemeDurumuKalanlari(subeId, suzgec, bugun = yerelGun()) {
  const { borclar } = acikBorclar(subeId);
  const haftaSonu = OS.gunEkle(OS.haftaBasi(bugun), 6);
  const uygun = borclar.filter((k) => k.fatura_id && (
    suzgec === 'odenmemis_vadeli' ? true
      : suzgec === 'bu_hafta' ? k.vade && k.vade >= bugun && k.vade <= haftaSonu
        : suzgec === 'gecikmis' ? k.vade && k.vade < bugun : false));
  // Bir faturanın birden çok açık cari kaydı olabilir: kalanı hepsinin toplamıdır. Cari kaydı olan borca işlenmiştir.
  const m = new Map();
  for (const k of uygun) {
    const x = m.get(k.fatura_id) || { para_birimi: k.para_birimi, kalan_kurus: 0n, borca_islendi: false };
    x.kalan_kurus += k.kalan_kurus;
    x.borca_islendi ||= k.kaynak === 'cari';
    m.set(k.fatura_id, x);
  }
  return m;
}

const odemeDurumuFaturalari = (...a) => [...odemeDurumuKalanlari(...a).keys()];

// Süzülen listenin toplamı belge tutarları değil kalan borçlardır; para birimleri ve borca işlenmemişler ayrı toplanır
function kalanOzeti(kalanlar, idler) {
  const secili = idler.map((id) => kalanlar.get(id)).filter(Boolean);
  return {
    toplamlar: toplamlar(secili),
    islenen: toplamlar(secili.filter((k) => k.borca_islendi)),
    islenmeyen: toplamlar(secili.filter((k) => !k.borca_islendi))
  };
}

module.exports = {
  faturaTedarikcisi, odemeSekliniTespitEt, odendiNotuUygula, ODENDI_NOTU, secimOku, kullaniciSeciminiYaz, sekliOku,
  pesinOdemeYaz, pesinOdemeGeriAl, pesinOdemesi, pesinKasadanMi, pesinKaynakDenetle, pesinKaynakTamamla, faturaBorclari, ELLE_BORC, elleBorcDenetle, cariyiEsitle,
  etkinVade, acikBorclar, odemeTakvimi, ODEME_DURUM_SUZGECLERI, odemeDurumuFaturalari, odemeDurumuKalanlari, kalanOzeti
};
