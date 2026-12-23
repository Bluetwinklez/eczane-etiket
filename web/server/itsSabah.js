const { db, baseDb, dbContext } = require('./db');
const { arkaIs, bakimda } = require('./yazmaKilidi');
const SAAT = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const calisanlar = new WeakMap();
let zamanlayici;
// Hatayla biten koşu aynı gün sınırlı sayıda yeniden denenir: 30 dakika ara ile en çok 3 kez.
// Deneme sayısı hata koşusunun kullanılmayan `toplam` sütununda tutulur (başarıda gerçek toplamla ezilir).
const YENIDEN_DENEME_ARASI_MS = 30 * 60 * 1000;
const EN_COK_YENIDEN_DENEME = 3;

function listeBilgisi(tarih, simdi = Date.now()) {
  const yas = simdi - Date.parse(tarih);
  const gun = Number.isFinite(yas) ? Math.max(0, Math.floor(yas / 86400000)) : null;
  return { liste_yasi_gun: gun, liste_uyarisi: yas > 86400000
    ? `Kaydedilmiş İTS listesi ${gun} gün önce kaydedildi. Güncel karşılaştırma için listeyi yenileyin.` : '' };
}

// İstenen saat sunucunun işletim sistemi saatidir; kasa raporlarının saat farkından bağımsızdır.
function sunucuGunu(simdi = new Date()) {
  return `${simdi.getFullYear()}-${String(simdi.getMonth() + 1).padStart(2, '0')}-${String(simdi.getDate()).padStart(2, '0')}`;
}
function vadesiGelenGun(ayar, simdi) {
  if (!ayar?.acik || !SAAT.test(ayar.saat)) return null;
  const saat = `${String(simdi.getHours()).padStart(2, '0')}:${String(simdi.getMinutes()).padStart(2, '0')}`;
  const tarih = new Date(simdi);
  if (saat < ayar.saat) tarih.setDate(tarih.getDate() - 1);
  const gun = sunucuGunu(tarih);
  return gun >= ayar.baslangic_gun ? gun : null;
}
function ayarOku(subeId) {
  const a = db.prepare('SELECT acik, saat, liste_tarihi, baslangic_gun FROM its_sabah_ayar WHERE sube_id = ?').get(subeId);
  return { acik: Boolean(a?.acik), saat: a?.saat || '07:30', liste_tarihi: a?.liste_tarihi || null, baslangic_gun: a?.baslangic_gun || null };
}
function ayarKaydet(subeId, { acik, saat }, simdi = new Date()) {
  if (typeof acik !== 'boolean' || typeof saat !== 'string' || !SAAT.test(saat)) return false;
  const once = ayarOku(subeId);
  const baslangic = acik && !once.acik ? sunucuGunu(simdi) : once.baslangic_gun;
  db.prepare(`INSERT INTO its_sabah_ayar (sube_id, acik, saat, baslangic_gun) VALUES (?, ?, ?, ?)
    ON CONFLICT(sube_id) DO UPDATE SET acik = excluded.acik, saat = excluded.saat, baslangic_gun = excluded.baslangic_gun`)
    .run(subeId, Number(acik), saat, baslangic);
  return true;
}
function listeKaydet(subeId, toplam, simdi = new Date()) {
  db.prepare(`INSERT INTO its_sabah_ayar (sube_id, liste, liste_tarihi) VALUES (?, ?, ?)
    ON CONFLICT(sube_id) DO UPDATE SET liste = excluded.liste, liste_tarihi = excluded.liste_tarihi`)
    .run(subeId, JSON.stringify([...toplam]), simdi.toISOString());
}

async function subeKontrol(subeId, simdi = new Date(), oku = (v) => require('./agirIs').calistir('itsSabah', v), { elle = false } = {}) {
  const baglanti = dbContext.getStore() || baseDb;
  let kilitler = calisanlar.get(baglanti);
  if (!kilitler) calisanlar.set(baglanti, kilitler = new Set());
  if (kilitler.has(subeId)) return null;
  const gun = vadesiGelenGun(ayarOku(subeId), simdi);
  if (!gun) return null;
  // Tekil şube/gün anahtarı hata ve yeniden başlatma sonrasında da ikinci koşuyu önler.
  const kayit = db.prepare(`INSERT INTO its_sabah_kosular (sube_id, gun, baslama, durum)
    VALUES (?, ?, ?, 'suruyor') ON CONFLICT DO NOTHING`).run(subeId, gun, simdi.toISOString());
  let id = Number(kayit.lastInsertRowid);
  if (!kayit.changes) {
    // Bugünkü koşu hatayla bitmişse yeniden denenir (elle başlatmada bekleme ve sayı sınırı aranmaz)
    const esik = elle ? simdi.toISOString() : new Date(simdi.getTime() - YENIDEN_DENEME_ARASI_MS).toISOString();
    const yeniden = db.prepare(`UPDATE its_sabah_kosular SET durum = 'suruyor', baslama = ?, bitis = NULL, neden = NULL, toplam = toplam + 1
      WHERE sube_id = ? AND gun = ? AND durum = 'hata' AND baslama <= ? AND (? OR toplam < ?)`)
      .run(simdi.toISOString(), subeId, gun, esik, elle ? 1 : 0, EN_COK_YENIDEN_DENEME);
    if (!yeniden.changes) return null;
    id = db.prepare('SELECT id FROM its_sabah_kosular WHERE sube_id = ? AND gun = ?').get(subeId, gun).id;
  }
  kilitler.add(subeId);
  try {
    const sonuc = await oku({ subeId, gun });
    const ozet = { yeni: 0, devam: 0, kapandi: 0 };
    db.exec('SAVEPOINT its_sabah_sonuc');
    try {
      const ekle = db.prepare(`INSERT INTO its_sabah_farklar
        (kosu_id, sube_id, gtin, ilac_adi, kontrollu, its_adet, sistem_adet, fark, durum, ilk_gun, yas, neden, link)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
      for (const s of sonuc.satirlar) {
        ekle.run(id, subeId, s.gtin, s.ilac_adi, s.kontrollu, s.its_adet, s.sistem_adet, s.fark, s.durum, s.ilk_gun, s.yas, s.neden, s.link);
        ozet[s.durum]++;
      }
      db.prepare(`UPDATE its_sabah_kosular SET durum = 'tamam', bitis = ?, liste_tarihi = ?, yeni = ?, devam = ?, kapandi = ?, toplam = ?
        WHERE sube_id = ? AND id = ?`).run(new Date().toISOString(), sonuc.liste_tarihi, ozet.yeni, ozet.devam, ozet.kapandi, sonuc.toplam, subeId, id);
      db.exec('RELEASE its_sabah_sonuc');
    } catch (err) {
      db.exec('ROLLBACK TO its_sabah_sonuc; RELEASE its_sabah_sonuc');
      throw err;
    }
  } catch (err) {
    // Teknik hata içeriği bağlantı bilgisi içerebilir; ekrana yalnız bilinen sade nedenler gider.
    const neden = err.message?.startsWith('Kaydedilmiş İTS stok listesi yok.') ? err.message
      : err.code === 'AGIR_IS_ZAMAN_ASIMI' ? 'Yerel kayıtların okunması zaman aşımına uğradı.'
        : err.code === 'AGIR_IS_SIRA_DOLU' ? 'Yerel okuma sırası dolu.' : 'Yerel kayıtlar okunamadı. Sunucuyu ve kaydedilmiş listeyi kontrol edin.';
    db.prepare("UPDATE its_sabah_kosular SET durum = 'hata', neden = ?, bitis = ? WHERE sube_id = ? AND id = ?")
      .run(neden, new Date().toISOString(), subeId, id);
  } finally {
    kilitler.delete(subeId);
  }
  return id;
}

async function zamanlayiciTuru(simdi = new Date()) {
  // Yalnız işin kendi şube ayarları okunur; her ağır sorguya tek şube kimliği aktarılır.
  for (const { sube_id } of db.prepare('SELECT sube_id FROM its_sabah_ayar WHERE acik = 1').all()) {
    if (bakimda()) return;
    await subeKontrol(sube_id, simdi);
  }
}
function zamanlayiciBaslat() {
  if (zamanlayici) return;
  // Önceki süreç yarıda kapandıysa sahte sonuç ve sonsuza kadar süren durum bırakma.
  const kapat = db.prepare(`UPDATE its_sabah_kosular SET durum = 'hata', neden = 'Sunucu kontrol bitmeden kapandı.', bitis = ?
    WHERE sube_id = ? AND durum = 'suruyor'`);
  for (const { id } of db.prepare('SELECT id FROM subeler').all()) kapat.run(new Date().toISOString(), id);
  const tur = () => arkaIs(() => zamanlayiciTuru()).catch(() => console.error('Sabah stok kontrolü başlatılamadı'));
  void tur();
  zamanlayici = setInterval(tur, 60 * 1000);
  zamanlayici.unref();
}
function zamanlayiciDurdur() {
  clearInterval(zamanlayici);
  zamanlayici = null;
}

module.exports = { SAAT, sunucuGunu, vadesiGelenGun, ayarOku, ayarKaydet, listeKaydet, listeBilgisi, subeKontrol, zamanlayiciTuru, zamanlayiciBaslat, zamanlayiciDurdur };
