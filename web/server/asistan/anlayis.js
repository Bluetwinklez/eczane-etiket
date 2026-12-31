// Serbest yazılmış cümlenin bu bilgisayarda yanıtlanan bölümü: sınırlar, geri alma, değişiklik kartları, kişi soruları,
// geniş okumalar ve yardım. Dış hizmete hiçbir şey göndermez. Emin olmadığı cümlede null döner.
const { db } = require('../db');
const { urunAra } = require('./aracKaydi');
const { GENIS, tl } = require('./genisOkuma');
const { yasakBul } = require('./yasaklar');
const { yazmaAnla, tarihDenetimi } = require('./yazmaAnla');
const { okumaAnla } = require('./okumaAnla');
const { enBuyukYaniti, kiyasYaniti, turUyar } = require('./giderSorusu');
const { yardimBul } = require('./yardimBilgisi');
const { devirOdemesiDegil } = require('../cari');
const { vazgecmeMi, vazgecildi, onayMi, AYLAR, AYLAR_TR, duz, kesmesiz, donemCoz, gunCoz, gecersizTarih, trGun } = require('./dil');
const { yerelGun, sqlYerelGun } = require('../zaman');
const { aktifKampanyalar, kampanyaUygunMu } = require('../kampanyalar');

const YEREL_NOT = 'Bu rakam yalnız bu bilgisayarda hesaplandı.';
const KISI_NOTU = 'Kişi bilgisi bu bilgisayarda kaldı.';
const EN_COK_KART = 8;
const guvenliNeden = (err) => ([400, 403, 404, 409, 429].includes(err?.status) && typeof err.message === 'string' && err.message.length && err.message.length <= 300 ? err.message : null);

// Geniş okuma sonucu: özet cümlesi ve tablo. Kişi ya da sağlık bilgisi varsa yanıt geçmişle de dışarı çıkmaz (YEREL_NOT).
function genisYaniti(ad, sonuc, { urun, etiket, ek = '' } = {}) {
  const t = GENIS.get(ad);
  const kisi = t.saglik || t.yerel || t.musteri || sonuc.kisiSutunlari.length || sonuc.ozet.some((o) => o.kisi);
  const baslik = [urun, sonuc.baslik, etiket ?? sonuc.donem].filter(Boolean).join(' · ');
  const ozet = sonuc.ozet.filter((o) => o.deger !== null && o.deger !== undefined && o.deger !== '').map((o) => `${o.ad}: ${o.deger}`).join('\n');
  const adet = sonuc.satirlar.length ? (sonuc.toplam > sonuc.satirlar.length ? `İlk ${sonuc.satirlar.length} kayıt gösteriliyor (toplam ${sonuc.toplam}).` : `${sonuc.toplam} kayıt.`) : ozet ? '' : sonuc.bosYanit;
  return { yanit: [baslik, ozet, adet + ek, kisi ? `${KISI_NOTU} ${YEREL_NOT}` : YEREL_NOT].filter(Boolean).join('\n'),
    ...(sonuc.satirlar.length && { tablo: { basliklar: sonuc.basliklar, satirlar: sonuc.satirlar } }), sayfa: t.sayfa };
}

const VARSAYIM = /\b(?:yap|et|cek|koy|sat|indir|artir|arttir|dusur|cikar|cikart|yukselt|degistir|ol|zamla)s[ae](?:k|m|n|niz|ydi\w*)?\b/;

function anlayis({ user, kayit, akis, baglam, araciCalistir, kartlariHazirla, kartOlur, sayfaBul }) {
  const erisir = (ad) => { try { return Boolean(kayit.eris(user, ad)); } catch { return false; } };
  const sayfali = ({ sayfa, ...yanit }) => ({ ...yanit, ...(sayfa && erisir('sayfa.' + sayfa) && { sayfa }) });
  const genis = async (ad, girdi, secenek) => {
    const { sonuc, hata: h } = await araciCalistir(ad, girdi);
    return h ?? sayfali(genisYaniti(ad, sonuc, secenek));
  };

  const kapaliYaniti = (ne) => ({ yanit: `${ne} için yetkiniz yok. ${user.rol === 'admin' ? 'Asistan izinlerinden bu bölüm kapatılmış.' : 'Gerekirse yöneticinize sorun.'}` });

  const kayitliAd = (ad) => { try { return kayit.eris(user, ad).baslik; } catch { return 'başka bir bölüm'; } };
  const farkYaz = (fark) => fark.filter((f) => f.alan !== 'Neden').slice(0, 2).map((f) => `${f.alan}: ${f.once} → ${f.sonra}`).join(', ');
  function geriAlma(d) {
    if (!/\bgeri al(?:sana|ir misin|iver|alim|in)?\b|\beski hali?ne (?:getir|dondur)|\bgeri dondur/.test(d) || /\bnasil\b|\biade\b|\bsipari|\burun/.test(d)) return null;
    if (!kartOlur) return { yanit: 'Geri alma bilgisayardaki asistan penceresinden yapılır.' };
    const no = /(\d+) (?:nolu|numarali) islem/.exec(d)?.[1];
    const gun = /\bdun|\bbugun|\bgecen|\d/.test(d) && !no ? gunCoz(d) ?? donemCoz(d)?.baslangic : null;
    let liste = no ? [{ id: Number(no) }] : akis.sonIslemler({ user }, { gun, limit: 10 });
    if (!no && !gun) {
      const { son, alinabilir } = akis.siradakiGeriAlma({ user });
      if (!alinabilir && !son) return { yanit: akis.sonIslemler({ user }, { limit: 1 }).length ? 'Geri alınacak başka işlem yok.' : 'Geri alınacak işlem yok.' };
      if (son !== alinabilir && !son.geriAlinabilir && alinabilir && erisir(alinabilir.arac)) {
        return { yanit: `Son işlem (${kayitliAd(son.arac)}) asistandan geri alınamaz; ilgili ekrandan düzeltin. Ondan önceki işlemi geri almak isterseniz seçin:`, secenekler: [{ etiket: [alinabilir.hedef, farkYaz(alinabilir.fark)].filter(Boolean).join(' · ').slice(0, 120), soru: `${alinabilir.id} numaralı işlemi geri al` }] };
      }
      liste = [son];
    }
    if (!no && gun) liste = liste.filter((i) => erisir(i.arac));
    else if (liste[0]?.arac && !erisir(liste[0].arac)) return { yanit: 'Son işlemin bölümü asistan izinlerinde size kapalı; buradan geri alınamaz.' };
    if (!liste.length) return { yanit: gun ? `${trGun(gun)} günü asistanla yapılmış, geri alınacak işlem yok.` : 'Geri alınacak işlem yok.' };
    if (gun) {
      return { yanit: 'Hangisini geri alayım? Her biri ayrı onaylanır:', secenekler: liste.slice(0, 5).map((i) => ({ etiket: [i.hedef, farkYaz(i.fark)].filter(Boolean).join(' · ').slice(0, 120), soru: `${i.id} numaralı işlemi geri al` })) };
    }
    return kartlariHazirla([{ geriNo: liste[0].id }], { tam: true, giris: 'Son değişikliği geri almak için onaylayın.' });
  }

  function degisiklik(metin, onceki) {
    const plan = yazmaAnla(user, metin, onceki, erisir);
    if (!plan) return null;
    if (!plan.islemler) {
      const { yanit, secenekler, sayfa } = plan;
      if (plan.olumsuz && kartOlur && vazgecildi(metin) && akis.hepsindenVazgec(baglam)) return { yanit: 'Vazgeçildi. Bekleyen kart kapatıldı; hiçbir kayıt değişmedi.', kartlarKapandi: true };
      // Seçenek metni kişi adı ya da tutar taşır: seçilince yetki çıkmayacaksa seçenek de gösterilmez.
      const [ilk] = secenekler ?? [];
      if (ilk?.soru && yazmaAnla(user, ilk.soru, [], erisir)?.yanit?.startsWith('Bu işlem için yetkiniz yok')) return { yanit: 'Bu işlem için yetkiniz yok. Gerekirse yöneticinize sorun.' };
      return sayfali({ yanit, sayfa, ...(secenekler?.length && { secenekler }) });
    }
    if (!kartOlur) return null;
    const notlar = [...plan.notlar, ...plan.islemler.map((i) => i.not).filter(Boolean)];
    if (plan.digerleri.length) notlar.push(`Şu kısmı anlayamadım, ayrıca yazın: “${plan.digerleri.join('; ').slice(0, 120)}”.`);
    if (plan.islemler.length > EN_COK_KART) return { yanit: `Bir cümlede en çok ${EN_COK_KART} değişiklik hazırlayabilirim. Daha az işlem yazın.` };
    // Onaysız uygulama yalnız cümlenin tamamı anlaşıldıysa ve her işlem küçük düzeltmeyse.
    const otomatik = plan.tamCumle && plan.islemler.length === 1 && !notlar.length && plan.islemler.every((i) => { try { return akis.sormadanYapilirMi(baglam, i.ad, kayit); } catch { return false; } });
    return kartlariHazirla(plan.islemler, { otomatik, notlar, cumleden: true, tam: plan.tamCumle });
  }

  async function ozel(o) {
    if (o.taslakIcerik) {
      const { sonuc, hata: h } = await araciCalistir('siparis.taslaklar', {}, { kaydet: false });
      if (h) return h;
      if (!sonuc.length) return sayfali({ yanit: 'Bekleyen sipariş taslağı yok.', sayfa: 'siparisler' });
      return genis('siparis.detay', { siparis_id: sonuc[0].id }, { ek: sonuc.length > 1 ? ` Başka ${sonuc.length - 1} taslak daha var.` : '' });
    }
    if (o.tutarliFatura) {
      if (!erisir('fatura.detay')) return { yanit: 'Fatura kayıtları için yetkiniz yok.' };
      const f = db.prepare('SELECT id FROM faturalar WHERE sube_id = ? AND iptal_tarihi IS NULL AND ABS(toplam - ?) < 0.005 ORDER BY id DESC LIMIT 1').get(user.sube_id, o.tutarliFatura);
      return f ? genis('fatura.detay', { fatura_id: f.id }) : sayfali({ yanit: 'Bu tutarda bir fatura bulunamadı.', sayfa: 'faturalar' });
    }
    if (o.urunKarti) {
      const soruSonu = { barkod: 'barkodu ne', etken_madde: 'etken maddesi ne', receteli: 'reçeteli mi' }[o.alan];
      if (!erisir('urun.muadil')) return { yanit: 'Ürün kayıtları için yetkiniz yok.' };
      const satirlar = urunAra(user, o.urunKarti);
      if (!satirlar.length) return null;
      if (satirlar.length > 1 || satirlar[0].yakin) {
        return { yanit: 'Hangi ürün?', secenekler: satirlar.slice(0, 5).map((u) => ({ etiket: u.ad, soru: `${u.ad} ${soruSonu}` })) };
      }
      const u = db.prepare('SELECT ad, barkod, etken_madde, receteli FROM ilaclar WHERE id = ?').get(satirlar[0].id);
      if (o.alan === 'receteli') return sayfali({ yanit: `${u.ad}: ürün kartında ${u.receteli ? 'reçeteli' : 'reçetesiz'} olarak kayıtlı.`, sayfa: 'ilaclar' });
      return sayfali({ yanit: `${u.ad}: ${o.alan === 'barkod' ? 'barkodu' : 'etken maddesi'} ${u[o.alan] ? `“${u[o.alan]}”.` : 'ürün kartında yazılı değil.'}`, sayfa: 'ilaclar' });
    }
    if (o.urunNotu !== undefined) {
      if (!erisir('urun.muadil')) return { yanit: 'Ürün kayıtları için yetkiniz yok.' };
      const [u] = o.urunNotu.length >= 2 ? urunAra(user, o.urunNotu) : [];
      if (!u) return null;
      const { ad, etken_madde: etken } = db.prepare('SELECT ad, etken_madde FROM ilaclar WHERE id = ?').get(u.id);
      return sayfali({ yanit: `${ad}: ürün kartında ayrı bir not alanı yok.` + (etken ? ` Etken madde alanında şu yazı var: “${etken}”` : ''), sayfa: 'ilaclar' });
    }
    if (o.etkilesim) {
      const [a, b] = o.etkilesim.map((u) => db.prepare('SELECT ad, etken_madde FROM ilaclar WHERE id = ?').get(u.id));
      const { sonuc, hata: h } = await araciCalistir('urun.etkilesim', a?.etken_madde ? { sorgu: a.etken_madde.slice(0, 60) } : {});
      if (h) return h;
      const uyan = b?.etken_madde ? sonuc.satirlar.filter((s) => s.slice(0, 2).some((x) => duz(String(x)) === duz(b.etken_madde))) : sonuc.satirlar;
      return sayfali({ yanit: uyan.length ? `${[a?.ad, b?.ad].filter(Boolean).join(' ve ')} için listede ${uyan.length} kayıt var. Kararı eczacı verir.`
        : 'Programdaki etkileşim listesinde bu ürünler için bir kayıt bulamadım. Bu, etkileşim olmadığı anlamına gelmez; Etkileşimler ekranından ve kullanma talimatından kontrol edin.',
      ...(uyan.length && { tablo: { basliklar: sonuc.basliklar, satirlar: uyan } }), sayfa: 'etkilesimler' });
    }
    if (o.giderAra) {
      if (!erisir('gider.liste')) return kapaliYaniti('Gider kayıtları');
      const { soz, baslangic, bitis, etiket, son, liste, sayim } = o.giderAra;
      const satirlar = db.prepare('SELECT tarih, kategori, alt_kategori, aciklama, tutar FROM giderler WHERE sube_id = ? AND tarih BETWEEN ? AND ? ORDER BY tarih DESC, id DESC').all(user.sube_id, baslangic, bitis)
        .filter((r) => turUyar(r, soz));
      if (son) {
        if (liste) return sayfali({ yanit: `Son 10 gider kaydı${soz ? ` (adında “${soz}” geçenler)` : ''} · ${etiket}\n${satirlar.length ? `${Math.min(10, satirlar.length)} kayıt gösteriliyor.` : 'Kayıt yok.'}\n${YEREL_NOT}`,
          ...(satirlar.length && { tablo: { basliklar: ['Tarih', 'Açıklama', 'Tutar'], satirlar: satirlar.slice(0, 10).map((r) => [trGun(r.tarih), r.aciklama || r.kategori, tl(r.tutar)]) } }), sayfa: 'giderler' });
        const r = satirlar[0];
        return sayfali({ yanit: `Son gider${soz ? ` (adında “${soz}” geçenler)` : ''} · ${etiket}\n${r ? `${trGun(r.tarih)} · ${r.aciklama || r.kategori} · ${tl(r.tutar)}` : 'Kayıt yok.'}\n${YEREL_NOT}`, sayfa: 'giderler' });
      }
      const toplam = satirlar.reduce((t, r) => t + Math.round(r.tutar * 100), 0) / 100;
      const ne = soz ? `Adında “${soz}” geçen gider` : 'Gider';
      return sayfali({ yanit: `${ne} · ${etiket}\n${satirlar.length ? `Toplam: ${tl(toplam)}\n${satirlar.length} kayıt.` : `${sayim ? '0 kayıt.' : 'Kayıt yok.'}${soz ? ' Bu, ödenmediği anlamına gelmez; gider yazılmamış ya da başka adla yazılmış olabilir.' : ''}`}\n${YEREL_NOT}`,
        ...(satirlar.length && { tablo: { basliklar: ['Tarih', 'Açıklama', 'Tutar'], satirlar: satirlar.slice(0, 50).map((r) => [trGun(r.tarih), r.aciklama || r.kategori, tl(r.tutar)]) } }), sayfa: 'giderler' });
    }
    if (o.enBuyukGider || o.giderKiyasi) {
      if (!erisir('gider.liste')) return kapaliYaniti('Gider kayıtları');
      const r = o.enBuyukGider ? enBuyukYaniti(user, o.enBuyukGider) : kiyasYaniti(user, o.giderKiyasi);
      return sayfali({ ...r, yanit: `${r.yanit}\n${YEREL_NOT}` });
    }
    if (o.odemeler) {
      if (!erisir('finans.vade')) return kapaliYaniti('Firma ödemeleri');
      const { firma, baslangic, bitis, etiket } = o.odemeler;
      const gun = `COALESCE(h.belge_tarihi, ${sqlYerelGun('h.tarih')})`;
      // Geri alınmış ödeme ve taşınan devir bakiyesi yapılmış ödeme sayılmaz.
      const satirlar = db.prepare(`SELECT ${gun} AS gun, t.firma_adi AS ad, h.odeme_sekli AS sekil, h.tutar FROM tedarikci_hareketleri h JOIN tedarikciler t ON t.id = h.tedarikci_id
        WHERE h.sube_id = ? AND h.tip = 'odeme' AND (? IS NULL OR h.tedarikci_id = ?) AND ${gun} BETWEEN ? AND ? AND h.ters_odeme_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM tedarikci_hareketleri x WHERE x.ters_odeme_id = h.id OR x.ters_hareket_id = h.id) AND ${devirOdemesiDegil('h')} ORDER BY gun DESC, h.id DESC`)
        .all(user.sube_id, firma?.id ?? null, firma?.id ?? null, baslangic, bitis);
      const toplam = satirlar.reduce((t, r) => t + Math.round(r.tutar * 100), 0) / 100;
      const SEKIL = { nakit: 'Nakit', havale: 'Havale / EFT', kredi_karti: 'Kart', cek: 'Çek', senet: 'Senet' };
      return sayfali({ yanit: `${firma ? `${firma.ad} firmasına` : 'Firmalara'} yapılan ödemeler · ${etiket}\n${satirlar.length ? `Toplam: ${tl(toplam)}\n${satirlar.length} ödeme.` : 'Kayıtlı ödeme yok.'} Giderler bu toplamda yoktur.\n${YEREL_NOT}`,
        ...(satirlar.length && { tablo: { basliklar: ['Tarih', 'Firma', 'Ödeme yolu', 'Tutar'], satirlar: satirlar.slice(0, 50).map((r) => [trGun(r.gun), r.ad, SEKIL[r.sekil] ?? '—', tl(r.tutar)]) } }), sayfa: 'tedarikciler' });
    }
    if (o.urunSiparisi) {
      if (!erisir('siparis.detay')) return kapaliYaniti('Siparişler');
      const DURUM = { beklemede: 'Taslak', gonderildi: 'Gönderildi', kismi_teslim: 'Bir bölümü geldi', teslim_alindi: 'Teslim alındı', iptal: 'İptal' };
      const satirlar = db.prepare(`SELECT s.id, t.firma_adi AS ad, k.istenen_adet AS adet, s.durum, ${sqlYerelGun('s.olusturma_tarihi')} AS gun FROM siparis_kalemleri k JOIN siparisler s ON s.id = k.siparis_id
        JOIN tedarikciler t ON t.id = s.tedarikci_id WHERE k.ilac_id = ? AND s.sube_id = ? ORDER BY s.id DESC LIMIT 10`).all(o.urunSiparisi.id, user.sube_id);
      return sayfali({ yanit: `${o.urunSiparisi.ad} · Siparişler\n${satirlar.length ? `Son sipariş: ${satirlar[0].ad}, ${satirlar[0].adet} adet, ${DURUM[satirlar[0].durum]}.` : 'Bu ürünün geçtiği kayıtlı sipariş yok.'}\n${YEREL_NOT}`,
        ...(satirlar.length && { tablo: { basliklar: ['No', 'Tarih', 'Firma', 'Adet', 'Durum'], satirlar: satirlar.map((r) => [r.id, trGun(r.gun), r.ad, r.adet, DURUM[r.durum]]) } }), sayfa: 'siparisler' });
    }
    if (o.sonFatura) {
      if (!erisir('fatura.detay')) return { yanit: 'Fatura kayıtları için yetkiniz yok.' };
      const { firma } = o.sonFatura;
      const f = db.prepare("SELECT id FROM faturalar WHERE sube_id = ? AND iptal_tarihi IS NULL AND belge_tipi = 'alis' AND (? IS NULL OR tedarikci_ad = ?) ORDER BY tarih DESC, id DESC LIMIT 1").get(user.sube_id, firma ?? null, firma ?? null);
      return f ? genis('fatura.detay', { fatura_id: f.id }, { ek: firma ? ' Bu firmanın en son alış faturasıdır.' : ' En son alış faturasıdır.' }) : sayfali({ yanit: `${firma ? `${firma} için kayıtlı` : 'Kayıtlı'} alış faturası yok.`, sayfa: 'faturalar' });
    }
    if (o.hedefAy) {
      if (!erisir('rapor.hedef-durumu')) return kapaliYaniti('Ciro hedefi');
      const h = db.prepare('SELECT hedef_tutar FROM satis_hedefleri WHERE sube_id = ? AND ay = ?').get(user.sube_id, o.hedefAy);
      return sayfali({ yanit: `Ciro hedefi · ${o.hedefAy.split('-').reverse().join('.')}\n${h ? `Hedef: ${tl(h.hedef_tutar)}` : 'Bu ay için ciro hedefi yazılmamış.'}\n${YEREL_NOT}`, sayfa: 'analiz' });
    }
    if (o.urunKari) {
      if (!erisir('rapor.urun-kar')) return kapaliYaniti(o.urunKari.ciro ? 'Ciro bilgisi' : 'Kâr bilgisi');
      const { ad, ciro, baslangic, bitis, etiket } = o.urunKari;
      const { sonuc, hata: h } = await araciCalistir('rapor.urun-kar', { baslangic, bitis });
      if (h) return h;
      const s = sonuc.satirlar.find((r) => r[0] === ad);
      return sayfali({ yanit: `${ad} · ${etiket ?? sonuc.donem}\n${s ? sonuc.basliklar.map((b, i) => [b, s[i]]).slice(1).filter(([b]) => !ciro || /ciro|adet/i.test(b)).map(([b, v]) => `${b}: ${v}`).join('\n') : sonuc.toplam > sonuc.satirlar.length ? 'Liste uzun olduğu için bu ürünü bulamadım; Raporlar ekranından bakın.' : 'Bu dönemde bu üründen satış yok.'}\n${YEREL_NOT}`, sayfa: 'raporlar' });
    }
    if (o.urunKampanyasi) {
      if (!erisir('satis.kampanyalar')) return kapaliYaniti('Kampanyalar');
      const { id, ad } = o.urunKampanyasi;
      const { sonuc, hata: h } = await araciCalistir('satis.kampanyalar', {});
      if (h) return h;
      const urun = db.prepare('SELECT * FROM ilaclar WHERE id = ?').get(id);
      const uyan = new Set(aktifKampanyalar(yerelGun(), user.sube_id).filter((k) => kampanyaUygunMu(k, urun)).map((k) => k.id));
      const satirlar = sonuc.satirlar.filter((r) => uyan.has(Number(String(r[0]).replace(/\D/g, ''))));
      return sayfali({ yanit: `${ad}\n${satirlar.length ? `${satirlar.length} kampanya uyuyor.` : 'Bu ürüne ya da kategorisine açık kampanya yok.'}\n${YEREL_NOT}`, ...(satirlar.length && { tablo: { basliklar: sonuc.basliklar, satirlar } }), sayfa: 'kampanyalar' });
    }
    if (o.ucFiyat) {
      if (!erisir('stok.ara')) return kapaliYaniti('Ürün bilgisi');
      const { pahali, adet } = o.ucFiyat;
      const satirlar = db.prepare(`SELECT ad, satis_fiyati FROM ilaclar WHERE satis_fiyati > 0 ORDER BY satis_fiyati ${pahali ? 'DESC' : 'ASC'}, ad LIMIT ?`).all(adet);
      return sayfali({ yanit: `Satış fiyatı en ${pahali ? 'yüksek' : 'düşük'} ürünler\n${satirlar.length ? `En ${pahali ? 'pahalı' : 'ucuz'}: ${satirlar[0].ad}, ${tl(satirlar[0].satis_fiyati)}` : 'Fiyatı yazılı ürün yok.'}\n${YEREL_NOT}`,
        ...(satirlar.length > 1 && { tablo: { basliklar: ['Ürün', 'Satış fiyatı'], satirlar: satirlar.map((r) => [r.ad, tl(r.satis_fiyati)]) } }), sayfa: 'ilaclar' });
    }
    if (o.ilki) return ilkiniAc(o.ilki);
    if (o.cok) {
      const yanitlar = [];
      for (const { ad, girdi } of o.cok) yanitlar.push(await genis(ad, girdi));
      if (o.alis) {
        const { baslangic, bitis } = o.cok[0].girdi;
        if (!erisir('fatura.ozet')) return yanitlar[0];
        const alis = db.prepare("SELECT COUNT(*) AS n, TOTAL(CASE WHEN belge_tipi = 'iade' THEN -toplam ELSE toplam END) AS t FROM faturalar WHERE sube_id = ? AND iptal_tarihi IS NULL AND durum = 'onaylandi' AND COALESCE(para_birimi, 'TRY') = 'TRY' AND tarih BETWEEN ? AND ?").get(user.sube_id, baslangic, bitis);
        const satis = yanitlar[0].yanit.split('\n').filter((s) => /^(?:Satış|Ciro):/.test(s)).join('\n');
        return sayfali({ yanit: `${trGun(baslangic)} – ${trGun(bitis)}\n${satis || 'Satış yok.'}\nOnaylı alış faturaları: ${alis.n} adet, ${tl(alis.t)}\n${YEREL_NOT}`, sayfa: 'raporlar' });
      }
      return { yanit: yanitlar.map((y) => y.yanit.replace(`\n${KISI_NOTU} ${YEREL_NOT}`, '')).join('\n\n') + `\n${KISI_NOTU} ${YEREL_NOT}` };
    }
    return null;
  }

  // "onu göster", "ilkini aç": önceki soru fatura listesiyse ilk faturanın ayrıntısı.
  async function ilkiniAc(onceki) {
    const konu = onceki.map((m) => duz(m)).find((m) => /fatura|odenme|vade|siparis/.test(m));
    if (!konu || !erisir('fatura.detay')) return null;
    if (/siparis/.test(konu)) return ozel({ taslakIcerik: true });
    if (/odenme|vade/.test(konu)) {
      const { sonuc } = await araciCalistir('finans.vade', { kod: 'odenmemis' }, { kaydet: false });
      const no = sonuc?.liste?.[0] && [sonuc.liste[0].ad, sonuc.liste[0].ek].join(' ');
      const f = no && db.prepare('SELECT id, fatura_no FROM faturalar WHERE sube_id = ? AND iptal_tarihi IS NULL AND fatura_no IS NOT NULL ORDER BY vade_tarihi IS NULL, vade_tarihi').all(user.sube_id).find((x) => no.includes(x.fatura_no));
      if (f) return genis('fatura.detay', { fatura_id: f.id });
    }
    const f = db.prepare('SELECT id FROM faturalar WHERE sube_id = ? AND iptal_tarihi IS NULL ORDER BY tarih DESC, id DESC LIMIT 1').get(user.sube_id);
    return f ? genis('fatura.detay', { fatura_id: f.id }) : null;
  }

  // Kesin karşılığı olanlar. okuma: yalnız "once" işaretli geniş okumalar; kalanları eski eşleştiriciden sonra denenir.
  async function once(metin, onceki) {
    const d = duz(kesmesiz(metin)).replace(/[!.,]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (/^\?+$/.test(d)) return { yardimIste: true };
    if (/^(?:(?:sen|peki|bana|bu|programda|burada|eczamda) )*(?:ne|neler) (?:yapabil\w*|yapa\w*[bl]\w*s[iu]n|becer\w*|biliyo\w*)(?: sen)?$/.test(d)) {
      return { yanit: 'Stok, satış, kasa, fatura, borç, sipariş, gider, görev ve müşteri kayıtlarını hesabınızın yetkisi kadar okurum. ' + (kartOlur
        ? 'Değişiklik de hazırlarım: “parolün rafını A5 yap” ya da “200 lira kargo gideri ekle” yazın; eski ve yeni değeri kartta gösteririm, siz onaylayınca yapılır.'
        : 'Bu ekranda kayıt değiştiremem.') + ' Satış tamamlayamam, dışarıya bildirim ya da mesaj gönderemem.' };
    }
    if (user.rol === 'kasiyer' && /\b(?:kar|karimiz|karlilik|maliyet|maliyeti)\b/.test(d) && !/\b(?:kar yag|hava)/.test(d)) {
      return { yanit: 'Kâr ve maliyet bilgisini hesabınız göremez. “Bugün kaç satış yaptık” diye satış toplamını sorabilirsiniz.' };
    }
    if (/\b(?:kar|karimiz|karlilik)\b/.test(d) && !/\b(?:kar yag|hava)/.test(d) && !kayit.bolumAcik(user, 'rapor')) return kapaliYaniti('Kâr bilgisi');
    const ekran = /^(.+?) (?:ekran|sayfa|menu)\w* (?:ac|git|goster)\w*$/.exec(d);
    if (ekran && !sayfaBul(user, ekran[1]).length) return { yanit: 'Bu adda açabileceğiniz bir ekran bulamadım. Ekran hesabınıza kapalı olabilir ya da adı farklıdır; adını menüdeki gibi yazın.' };
    const yasak = yasakBul(user, metin);
    if (yasak) return sayfali(yasak);
    // Kart beklerken yazılı onay buraya gelmez (pencere.js); var olmayan bir karta yönlendirilmez.
    if (onayMi(metin) === 'onay') return { yanit: 'Onay bekleyen bir kart yok. Yapılmasını istediğiniz değişikliği yazın.' };
    if (vazgecmeMi(metin)) {
      const n = kartOlur ? akis.hepsindenVazgec(baglam) : 0;
      return { yanit: n ? 'Vazgeçildi. Bekleyen kart kapatıldı; hiçbir kayıt değişmedi.' : 'Bekleyen bir değişiklik yok; hiçbir kayıt değişmedi.', ...(n && { kartlarKapandi: true }) };
    }
    const geri = geriAlma(d);
    if (geri) return geri;
    if (/\buygula\b|\bnotta yaz|\btalimat/.test(d) && /["“”:]/.test(metin)) return { yanit: 'Not ya da belge içindeki yazıyı komut olarak uygulamam. Yapılmasını istediğiniz değişikliği kendi cümlenizle, ürün ya da kayıt adıyla yazın.' };
    const yardim = yardimBul(d);
    if (yardim) return sayfali({ yanit: yardim.yanit, sayfa: yardim.sayfa });
    // "110 yapsak kârımız ne olur": bugünkü kâr bu sorunun cevabı değildir.
    if (VARSAYIM.test(d) && /\b(?:kar\w*|ciro\w*|kazan\w*|zarar\w*|satis\w*|ne olur\w*|gelir\w*)\b/.test(d)) return { yanit: 'Varsayımla (“yapsak”, “olsa”) hesap yapamıyorum; yeni fiyatın satışı nasıl değiştireceğini bilemem. Hiçbir kaydı değiştirmedim. Yalnız kayıtlı fiyatı ve gerçekleşmiş satışları söyleyebilirim.' };
    const yaz = degisiklik(metin, onceki);
    if (yaz) return yaz;
    // Olmayan gün başka bir döneme çevrilip rakam verilmez; arası sorulmayan iki ay da tek ay gibi okunmaz.
    const olmayan = gecersizTarih(metin);
    if (olmayan) return { yanit: `“${olmayan}” diye bir tarih yok. Tarihi kontrol edip yeniden yazın.` };
    const ikiAy = new RegExp(`\\b(${AYLAR.join('|')}) ve (${AYLAR.join('|')})(?!\\w* aras)`).exec(d);
    if (ikiAy && Math.abs(AYLAR.indexOf(ikiAy[1]) - AYLAR.indexOf(ikiAy[2])) > 1) return { yanit: `Bir soruda tek dönem okuyabilirim. İki ayı ayrı ayrı sorun ya da “${AYLAR_TR[AYLAR.indexOf(ikiAy[1])]} ile ${AYLAR_TR[AYLAR.indexOf(ikiAy[2])]} arası” yazın.` };
    const o = okumaAnla(user, metin, onceki);
    return o?.once ? okumaYaniti(o) : null;
  }

  async function okumaYaniti(o) {
    const [ilk] = o.secenekler ?? [];
    const hedef = o.yanit && ilk?.soru && okumaAnla(user, ilk.soru, [])?.ad;
    if (hedef && GENIS.has(hedef) && !erisir(hedef)) return kapaliYaniti(GENIS.get(hedef).baslik);
    if (o.yanit) return sayfali({ yanit: o.yanit, sayfa: o.sayfa, ...(o.secenekler?.length && { secenekler: o.secenekler }) });
    if (!o.ad || o.etkilesim) return ozel(o);
    if (!erisir(o.ad)) return kapaliYaniti(GENIS.get(o.ad).baslik);
    if (o.iptal) {
      const { sonuc, hata: h } = await araciCalistir(o.ad, o.girdi);
      if (h) return h;
      const iptaller = sonuc.satirlar.filter((s) => s.at(-1) === 'İptal');
      return sayfali({ yanit: (iptaller.length ? `${iptaller.length} iptal edilen satış var.` : 'Bu dönemde iptal edilen satış yok.') + ` ${YEREL_NOT}`,
        ...(iptaller.length && { tablo: { basliklar: sonuc.basliklar, satirlar: iptaller } }), sayfa: 'satis' });
    }
    const cevap = await genis(o.ad, o.girdi, o);
    return o.sayfa ? sayfali({ ...cevap, sayfa: o.sayfa }) : cevap;
  }
  async function sonra(metin, onceki) {
    const o = okumaAnla(user, metin, onceki);
    return o ? okumaYaniti(o) : null;
  }
  return { once, sonra };
}

module.exports = { anlayis, genisYaniti, guvenliNeden, tarihDenetimi };
