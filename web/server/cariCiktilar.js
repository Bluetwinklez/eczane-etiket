// Müşteri veresiye ekstresi ve tedarikçi cari mutabakat yazısının verisi.
// Tutarlar ekranlarla aynı kaynaktan (cari_hareketler, cariDonem.js) ve kuruş tamsayısıyla toplanır.
const { db } = require('./db');
const { NAKIT_IADE, acilisDuzeltmesi, nakitIadelerleBirlestir } = require('./cari');
const { gecerliGun, sqlYerelGun, yerelGun } = require('./zaman');
const { cariDonemi, cariHareketleri } = require('./cariDonem');
const { P, xlsxUret, tabloluPdf, yazdirmaUret } = require('./alisRaporCiktilari');

const kurus = (n) => Math.round((Number(n) || 0) * 100);
const gunMetni = (g) => g.split('-').reverse().join('.');
const HAREKET_ADI = { borc: 'Borç', tahsilat: 'Tahsilat', iade: 'İade', [NAKIT_IADE]: 'Nakit iade' };
const ODEME_ADI = { nakit: 'nakit', kredi_karti: 'kart', havale: 'havale/EFT', cek_senet: 'Çek/senet' };
const EKSTRE_BICIMLERI = ['json', 'pdf', 'xlsx', 'yazdir'];

function eczaneBasligi(subeId) {
  return db.prepare('SELECT ad, adres, telefon FROM subeler WHERE id = ?').get(subeId) || { ad: '', adres: null, telefon: null };
}

// Varsayılan dönem: içinde bulunulan ay
function ekstreDonemi({ baslangic, bitis }) {
  const bugun = yerelGun();
  const bas = baslangic === undefined || baslangic === '' ? bugun.slice(0, 8) + '01' : baslangic;
  const bit = bitis === undefined || bitis === '' ? bugun : bitis;
  if (typeof bas !== 'string' || typeof bit !== 'string' || !gecerliGun(bas) || !gecerliGun(bit)) return { hata: 'Tarih geçersiz' };
  if (bas > bit) return { hata: 'Başlangıç tarihi bitişten sonra olamaz' };
  return { bas, bit };
}

// Hareketler müşteri kartı gibi bütün şubelerden gelir; kapanış bakiyesi ekrandaki borçla aynıdır.
function veresiyeEkstresi(musteriId, { bas, bit }) {
  const satirlar = db
    .prepare(
      `SELECT c.id, c.tarih, ${sqlYerelGun('c.tarih')} AS gun, c.tip, c.tutar, c.odeme_tipi, c.aciklama, c.ters_hareket_id, ${acilisDuzeltmesi('c')} AS acilis_duzeltme, s.ad AS sube_adi
       FROM cari_hareketler c LEFT JOIN subeler s ON s.id = c.sube_id
       WHERE c.musteri_id = ? AND ${sqlYerelGun('c.tarih')} <= ? ORDER BY c.tarih, c.id`
    )
    .all(musteriId, bit);
  let acilis = 0;
  let borc = 0;
  let alacak = 0;
  const hareketler = [];
  for (const h of nakitIadelerleBirlestir(musteriId, satirlar)) {
    if (h.tip === NAKIT_IADE) {
      if (h.gun >= bas && h.gun <= bit) hareketler.push({ ...h, bakiye: (acilis + borc - alacak) / 100 });
      continue;
    }
    const k = kurus(h.tutar);
    if (h.gun < bas) {
      acilis += h.tip === 'borc' ? k : -k;
      continue;
    }
    // Geri alınan tahsilatın ters satırı borç değil, tahsilat toplamından düşüştür
    if (h.ters_hareket_id) alacak -= k;
    // Açılış borcunu azaltan düzeltme tahsilat değil, borç toplamından düşüştür
    else if (h.acilis_duzeltme) borc += h.tip === 'borc' ? k : -k;
    else if (h.tip === 'borc') borc += k;
    else alacak += k;
    hareketler.push({ ...h, bakiye: (acilis + borc - alacak) / 100 });
  }
  return {
    baslangic: bas, bitis: bit, acilis_bakiyesi: acilis / 100, toplam_borc: borc / 100, toplam_alacak: alacak / 100,
    kapanis_bakiyesi: (acilis + borc - alacak) / 100, hareketler
  };
}

async function ekstreCiktisi(musteri, ekstre, eczane, bicim) {
  const baslik = `Veresiye Ekstresi · ${eczane.ad}`;
  const bilgi = {
    satirlar: [
      ['Eczane', [eczane.ad, eczane.adres, eczane.telefon].filter(Boolean).join(' · ')],
      ['Müşteri', musteri.ad_soyad],
      ['Dönem', `${gunMetni(ekstre.baslangic)} – ${gunMetni(ekstre.bitis)}`],
      ['Açılış bakiyesi', P(ekstre.acilis_bakiyesi)],
      ['Dönem borcu', P(ekstre.toplam_borc)],
      ['Dönem tahsilat ve iadesi', P(ekstre.toplam_alacak)],
      ['Kapanış bakiyesi', P(ekstre.kapanis_bakiyesi)],
      ['Not', 'Bilgi amaçlı hesap dökümüdür; mali belge değildir.']
    ]
  };
  const bos = (gun, ad, bakiye) => [gunMetni(gun), ad, '', '', '', P(bakiye)];
  const tablo = {
    ad: 'Hareketler', kolonlar: ['Tarih', 'İşlem', 'Açıklama', 'Borç', 'Tahsilat / İade', 'Bakiye'], genislik: [1, 1.2, 2.6, 1.2, 1.2, 1.2],
    satirlar: [
      bos(ekstre.baslangic, 'Açılış bakiyesi', ekstre.acilis_bakiyesi),
      ...ekstre.hareketler.map((h) => [
        gunMetni(h.gun), h.ters_hareket_id ? (h.odeme_tipi === 'cek_senet' ? 'Çek/senet geri alma' : 'Tahsilat geri alma') : h.acilis_duzeltme ? 'Açılış düzeltmesi' : HAREKET_ADI[h.tip] || h.tip, `${h.aciklama || ''}${ODEME_ADI[h.odeme_tipi] ? ` (${ODEME_ADI[h.odeme_tipi]})` : ''}${h.tip === NAKIT_IADE ? `: ${P(h.tutar)}` : ''}`,
        h.acilis_duzeltme ? P(h.tip === 'borc' ? h.tutar : -h.tutar) : h.tip === 'borc' && !h.ters_hareket_id ? P(h.tutar) : '', h.ters_hareket_id ? P(-h.tutar) : h.acilis_duzeltme || ['borc', NAKIT_IADE].includes(h.tip) ? '' : P(h.tutar), P(h.bakiye)
      ]),
      bos(ekstre.bitis, 'Kapanış bakiyesi', ekstre.kapanis_bakiyesi)
    ]
  };
  if (bicim === 'yazdir') return { tip: 'text/html; charset=utf-8', govde: yazdirmaUret(baslik, bilgi, [tablo]) };
  // Dosya adına müşteri adı yazılmaz
  const dosya = `veresiye-ekstresi-${musteri.id}-${ekstre.baslangic}_${ekstre.bitis}`;
  if (bicim === 'xlsx') {
    const ozet = { ad: 'Özet', kolonlar: ['Bilgi', 'Değer'], genislik: [2, 4], satirlar: bilgi.satirlar };
    return { tip: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', dosya: dosya + '.xlsx', govde: xlsxUret([tablo, ozet]) };
  }
  return { tip: 'application/pdf', dosya: dosya + '.pdf', govde: await tabloluPdf(baslik, bilgi, [tablo]) };
}

// Mutabakat: seçilen gün sonundaki bakiye ve o yılın başından seçilen güne kadarki hareket özeti.
function mutabakatVerisi(tedarikci, subeId, tarih) {
  const bugun = yerelGun();
  const gun = tarih === undefined || tarih === '' ? bugun : tarih;
  if (typeof gun !== 'string' || !gecerliGun(gun)) return { hata: 'Tarih geçersiz' };
  if (gun > bugun) return { hata: 'Mutabakat tarihi bugünden sonra olamaz' };
  const donem = cariDonemi(subeId, { bas: gun.slice(0, 5) + '01-01', bit: gun }, cariHareketleri(subeId, tedarikci.id));
  const satirlar = donem.tedarikciler.map((d) => ({
    para_birimi: d.para_birimi, acilis: d.acilis_bakiyesi, yeni_borc: d.yeni_borc, fatura_adedi: d.fatura_adedi,
    iade: d.iade, duzeltme: d.duzeltme, odeme: d.odeme, bakiye: d.kapanis_bakiyesi,
    // Artı bakiye eczanenin tedarikçiye borcudur
    yon: d.kapanis_bakiyesi > 0 ? 'eczane_borclu' : d.kapanis_bakiyesi < 0 ? 'eczane_alacakli' : 'kapali'
  }));
  if (!satirlar.length) satirlar.push({ para_birimi: 'TRY', acilis: 0, yeni_borc: 0, fatura_adedi: 0, iade: 0, duzeltme: 0, odeme: 0, bakiye: 0, yon: 'kapali' });
  return {
    tarih: gun, donem_baslangici: donem.baslangic, duzenleme_tarihi: bugun, bakiyeler: satirlar,
    haric_hareket: donem.haric.length, eczane: eczaneBasligi(subeId),
    tedarikci: { id: tedarikci.id, firma_adi: tedarikci.firma_adi, vergi_no: tedarikci.vergi_no || null, adres: tedarikci.adres || null }
  };
}

module.exports = { EKSTRE_BICIMLERI, eczaneBasligi, ekstreDonemi, veresiyeEkstresi, ekstreCiktisi, mutabakatVerisi };
