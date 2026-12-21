// Ortak liste çözümü ve salt okunur stok kıyası; canlı İTS çağrısı içermez.
const gtinAnahtar = (g) => String(g || '').replace(/\D/g, '').replace(/^0+/, '');

function ayiracBul(satir) {
  const adaylar = [';', '\t', ','];
  return adaylar.map((a) => [a, satir.split(a).length]).sort((x, y) => y[1] - x[1])[0][0];
}

// "GTIN;Adet" benzeri metni cozer; adet kolonu yoksa her satir bir kutu sayilir
function itsListesiCoz(metin, { seriGerekli = false, tamDogrulama = false } = {}) {
  const satirlar = String(metin || '').replace(/^\uFEFF/, '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  if (!satirlar.length) return { hata: 'Liste boş' };
  const ayirac = ayiracBul(satirlar[0]);
  if (seriGerekli && satirlar.length > 100001) return { hata: 'İTS stok listesi en fazla 100.000 satır olabilir' };
  const hucreler = satirlar.map((s) => s.split(ayirac).map((h) => h.trim().replace(/^"|"$/g, '')));
  const ilk = hucreler[0];
  let gtinKol = ilk.findIndex((h) => /gtin|barkod/i.test(h));
  if (seriGerekli) {
    const seriKol = gtinKol === -1 ? 1 : ilk.findIndex((h) => /^(sn|seri(?:[ _-]*(no|numarası|numarasi|number))?|serial(?:[ _-]*(no|number))?)$/i.test(h));
    if (seriKol < 0) return { hata: 'İTS stok listesinde seri numarası sütunu gerekli' };
    const kodlar = new Map();
    let gecersiz = 0;
    for (const h of hucreler.slice(gtinKol === -1 ? 0 : 1)) {
      const hamGtin = h[gtinKol === -1 ? 0 : gtinKol];
      const seri = h[seriKol];
      if (!/^\d{8,14}$/.test(hamGtin || '') || !seri || seri.length > 20 || [...seri].some((h) => h.charCodeAt(0) < 32)) {
        gecersiz++;
        continue;
      }
      const gtin = gtinAnahtar(hamGtin);
      kodlar.set(JSON.stringify([gtin, seri]), { gtin, seri_no: seri });
    }
    if (gecersiz) return { hata: `İTS listesinde ${gecersiz} geçersiz GTIN veya seri numarası var` };
    return kodlar.size ? { kodlar: [...kodlar.values()] } : { hata: 'İTS listesinde geçerli kutu kaydı yok' };
  }
  let adetKol = ilk.findIndex((h) => /adet|miktar|stok/i.test(h));
  let baslikVar = gtinKol !== -1;
  if (!baslikVar) {
    // Basliksiz liste: ilk kolon GTIN, ikinci kolon sayisal ise adet
    gtinKol = 0;
    adetKol = ilk.length > 1 && (tamDogrulama || /^\d{1,6}$/.test(ilk[1])) ? 1 : -1;
  }
  const toplam = new Map();
  let gecersiz = 0;
  for (const h of hucreler.slice(baslikVar ? 1 : 0)) {
    const gtin = gtinAnahtar(h[gtinKol]);
    if (!/^\d{8,14}$/.test(gtin) || (tamDogrulama && !/^\d{8,14}$/.test(h[gtinKol] || ''))) {
      gecersiz += 1;
      continue;
    }
    let adet = 1;
    if (adetKol !== -1) {
      adet = Number(String(h[adetKol] || '').replace(/\./g, '').replace(',', '.'));
      if (!Number.isFinite(adet) || adet < 0 || (tamDogrulama && !/^\d+$/.test(h[adetKol] || ''))) {
        gecersiz += 1;
        continue;
      }
    }
    toplam.set(gtin, (toplam.get(gtin) || 0) + adet);
  }
  if (!toplam.size) return { hata: 'Listede geçerli GTIN/barkod bulunamadı' };
  return { toplam, gecersiz };
}

function stokKiyasla(baglanti, subeId, cozum) {
  const sistem = baglanti
    .prepare(
      `SELECT i.id, i.ad, i.barkod, i.recete_turu, COALESCE(s.stok, 0) AS stok FROM ilaclar i
       LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = ?
       WHERE i.barkod IS NOT NULL AND i.barkod != ''`
    )
    .all(subeId);

  const katalog = new Map(sistem.map((u) => [gtinAnahtar(u.barkod), u]));
  const satirlar = [];
  const gorulen = new Set();
  for (const u of sistem) {
    const anahtar = gtinAnahtar(u.barkod);
    const its = cozum.toplam.get(anahtar) || 0;
    if (its === 0 && u.stok === 0) continue;
    gorulen.add(anahtar);
    satirlar.push({ gtin: anahtar, ilac_id: u.id, recete_turu: u.recete_turu, ilac_adi: u.ad, its_adet: its, sistem_adet: u.stok, fark: its - u.stok });
  }
  for (const [gtin, adet] of cozum.toplam) {
    if (!gorulen.has(gtin) && !katalog.has(gtin)) {
      satirlar.push({ gtin, ilac_adi: '(sistemde kayıtlı değil)', its_adet: adet, sistem_adet: 0, fark: adet });
    }
  }
  for (const s of satirlar) {
    s.durum = s.ilac_adi.startsWith('(') ? 'tanimsiz' : s.fark === 0 ? 'eslesiyor' : s.fark > 0 ? 'its_fazla' : 'sistem_fazla';
  }
  // Once farkli olanlar, en buyuk fark basta
  satirlar.sort((a, b) => (a.durum === 'eslesiyor') - (b.durum === 'eslesiyor') || Math.abs(b.fark) - Math.abs(a.fark));
  const ozet = { toplam: satirlar.length, eslesen: 0, its_fazla: 0, sistem_fazla: 0, tanimsiz: 0, gecersiz_satir: cozum.gecersiz };
  for (const s of satirlar) ozet[s.durum === 'eslesiyor' ? 'eslesen' : s.durum] += 1;
  return { ozet, satirlar };
}

module.exports = { gtinAnahtar, itsListesiCoz, stokKiyasla };
