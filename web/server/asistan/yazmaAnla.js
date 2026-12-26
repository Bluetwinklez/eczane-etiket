// "parolün rafını a5 yap" gibi değişiklik isteyen cümleyi kayıtlı bir yazma aracına ve girdisine çevirir.
// Kesin eşleşme yoksa null döner; hiçbir şey yazmaz. Kart, yetki, kural ve kayıt aracAkisi.js ile servislerdedir.
const { db } = require('../db');
const { yerelGun } = require('../zaman');
const { urunAra } = require('./aracKaydi');
const { duz, kesmesiz, paraCoz, donemCoz, gunCoz, gunEkle, kisiBul, firmaBul, sayiOku, SAYI } = require('./dil');

const YAP = '(?:yap|olsun|ayarla|degistir|guncelle|duzelt|cek|yaz|gir|al|getir)(?:[a-z]{0,6})?';
const EKLE = '(?:ekle|gir|yaz|olustur|kaydet|ac|kur|birak|yap)(?:[a-z]{0,5})?';
const TUTAR = '(-?\\d[\\d.]*(?:,\\d{1,2})?)';
const LIRA = '(?:tl|lira|₺)(?:[a-z]{0,4})?';
const TELEFON = /(?<!\d)(?:\+?90[\s.-]?)?\(?0?[2-5]\d{2}\)?[\s.-]?\d{3}[\s.-]?\d{2}[\s.-]?\d{2}(?!\d)/;
const DOLGU = /\b(?:bi|bir|de|da|bide|bana|benim|bizim|lutfen|hemen|simdi|urunun|ilacin|adli|su|bu|o|onu|onun|bunu|bunun|ya|e|tane|adet|kutu|icin|tum|sayimda|sayim|yeni|olarak|stoktan|stoktaki)\b/g;
const buyuk = (s) => s.charAt(0).toLocaleUpperCase('tr-TR') + s.slice(1);

function yazmaAnla(user, asil, onceki = [], erisir = () => true) {
  const parcalar = kesmesiz(asil).split(/\s+(?:bi ?de|birde|ayrıca|ayrica|sonra da|ardından|ardindan)\s+|\s*;\s*|(?<=\s(?:yap|ekle|gir|yaz|koy|sil|düş|dus|taşı|tasi|bağla|bagla|onayla|değiştir|degistir))\s+ve\s+/i).filter(Boolean);
  const islemler = [];
  const notlar = [];
  const digerleri = [];
  for (const parca of parcalar) {
    const s = tekIslem(user, parca, onceki, erisir);
    if (!s) digerleri.push(parca);
    else if (s.islem) islemler.push(...[s.islem].flat());
    else notlar.push(s);
  }
  if (!islemler.length) return notlar.length ? { ...notlar[0], digerleri } : null;
  return { islemler, notlar: notlar.map((n) => n.yanit), digerleri, tamCumle: parcalar.length === islemler.length && islemler.every((i) => i.tam) };
}

function tekIslem(user, asil, onceki, erisir) {
  const m = asil.replace(/[.!?\s]+$/, '').replace(/\bsp ?(\d+)\b/gi, '$1 numaralı sipariş');
  const d = duz(m);
  if (/\bnasil\b|\bkac\b|\bne kadar\b|\bneden\b|\bm[iu](?:yim|sin)?$|\bne(?:ydi)?$/.test(d)) return null;
  const bul = (desen) => new RegExp(desen).exec(d);
  const YETKI_YOK = { yanit: 'Bu işlem için yetkiniz yok. Gerekirse yöneticinize sorun.' };
  // Grubun asıl yazımı (Türkçe harfler korunur); d ile m aynı uzunluktadır.
  const asilGrup = (g, i) => { const bas = d.indexOf(g[i], g.index); return m.slice(bas, bas + g[i].length); };
  const yaz = (ad, girdi, tam = true) => (erisir(ad) ? { islem: { ad, girdi, tam } } : YETKI_YOK);
  const sor = (yanit, secenekler, sayfa) => ({ yanit, secenekler: secenekler?.map(([etiket, soru]) => ({ etiket, soru })), sayfa });

  // Ürün cümlede yazmıyorsa son konuşulan ürün alınır. Birden çok ürün uyarsa seçtirilir.
  function urunIle(soz, cumle, isle) {
    let aranan = soz.replace(DOLGU, ' ').replace(/\s+/g, ' ').trim();
    let satirlar = aranan.length >= 2 ? urunAra(user, aranan) : [];
    if (!satirlar.length && aranan.split(' ').length > 1) {
      for (const k of aranan.split(' ').filter((x) => x.length >= 4)) if (!satirlar.length) satirlar = urunAra(user, k).filter((r) => !r.yakin);
    }
    if (!aranan) {
      for (const eski of onceki) {
        aranan = duz(kesmesiz(eski)).replace(/[?!.,]/g, ' ').split(' ').find((k) => k.length >= 4 && !/^(?:fiyat|stok|kac|varmi|miad|kritik|liste|satis|goster|bugun|gecen|kadar|rafi)/.test(k) && urunAra(user, k).some((r) => !r.yakin));
        if (aranan) { satirlar = urunAra(user, aranan).filter((r) => !r.yakin); break; }
      }
      if (!satirlar.length) return sor('Hangi ürün için? Ürünün adını da yazın.');
    }
    if (!satirlar.length) return sor(`“${soz.trim()}” adında bir ürün bulamadım. Adını ya da barkodunu kontrol edin.`, null, 'ilaclar');
    if (satirlar.length > 1 || satirlar[0].yakin) {
      return sor(satirlar.length > 1 ? 'Hangi ürünü kastettiniz?' : 'Şunu mu demek istediniz?', satirlar.slice(0, 5).map((r) => [r.ad, cumle(r.ad)]));
    }
    return isle(satirlar[0]);
  }

  function kisiIle(isle) {
    const { tam, adaylar } = kisiBul(m);
    if (tam.length === 1) return isle(tam[0]);
    if (!tam.length && !adaylar.length) return sor('Bu adda kayıtlı bir müşteri bulamadım. Adını ve soyadını tam yazın.', null, 'musteriler');
    return sor('Hangi müşteri? Adını ve soyadını birlikte yazın:', (tam.length ? tam : adaylar).slice(0, 5).map((k) => [k.ad, `${k.ad} ${m}`]));
  }

  // Yetki, kayıt aranmadan önce sorulur: yanıt başkasının göremeyeceği bir adı ya da tutarı ele vermez.
  const faturaBul = () => {
    if (!erisir('fatura.detay')) return null;
    const alanlar = 'SELECT * FROM faturalar WHERE sube_id = ? AND iptal_tarihi IS NULL';
    for (const metin of [m, ...(/\bfatura\w*|\bonu\b|\bbunu\b/.test(d) ? onceki : [])]) {
      const kelimeler = kesmesiz(metin).match(/[\p{L}\d-]+/gu) ?? [];
      for (const k of kelimeler.filter((x) => /\d/.test(x) && x.length >= 4)) {
        const no = duz(k).toUpperCase();
        const f = db.prepare(alanlar + " AND fatura_no IS NOT NULL AND (UPPER(fatura_no) = ? OR (length(fatura_no) >= 4 AND ? LIKE UPPER(fatura_no) || '%')) ORDER BY id DESC LIMIT 1").get(user.sube_id, no, no);
        if (f) return f;
      }
      const no = /(?:#|no ?:? ?|^)(\d{1,9})(?= (?:nolu|numarali)? ?fatura)|(\d{1,9}) (?:nolu|numarali) fatura|#(\d{1,9})/.exec(duz(metin));
      const f = no && db.prepare(alanlar + ' AND id = ?').get(user.sube_id, Number(no[1] ?? no[2] ?? no[3]));
      if (f) return f;
    }
    return null;
  };
  const faturaIle = (isle) => {
    if (!erisir('fatura.detay')) return YETKI_YOK;
    const f = faturaBul();
    return f ? isle(f) : sor('Hangi fatura? Fatura numarasını da yazın, örneğin “ABC2026001 faturasının vadesini 15 ocağa al”.', null, 'faturalar');
  };
  const faturaSozu = /\bfatura\w*|\bvade\w*/.test(d) || (/\d/.test(d) && Boolean(faturaBul()));
  let g;

  // ---- Fatura ----
  if (faturaSozu && (g = bul('\\bnot (?:ekle|yaz|dus)[a-z]{0,4}[: ,]+(.+)$'))) { const n = asilGrup(g, 1); return faturaIle((f) => yaz('fatura.not-ekle', { fatura_id: f.id, notlar: n })); }
  if ((g = bul(`\\bvade\\w* (.+?) (?:${YAP})$`))) {
    const gun = gunCoz(g[1], { ileri: true });
    return gun ? faturaIle((f) => yaz('fatura.vade-degistir', { fatura_id: f.id, vade_tarihi: gun })) : sor('Yeni vadeyi gün ve ayla yazın, örneğin “15 ocak”.');
  }
  if ((g = bul(`\\btoplam\\w* ${TUTAR}(?: ${LIRA})? (?:${YAP})$`))) return faturaIle((f) => yaz('fatura.toplam-degistir', { fatura_id: f.id, toplam: paraCoz(g[1]) }));
  if (/\bfatura\w* (?:tarih|gun)\w* .*\b(?:yap|olsun|al|degistir)\w*$/.test(d)) {
    const gun = gunCoz(d.replace(/.*(?:tarih|gun)\w*/, ''));
    return gun ? faturaIle((f) => yaz('fatura.tarih-degistir', { fatura_id: f.id, tarih: gun })) : null;
  }
  if (/\bonayla(?:r misin|yiver|sana|yalim)?$/.test(d) && !/\b(?:hepsi|tumu|kart|bunlar)/.test(d) && faturaSozu) return faturaIle((f) => yaz('fatura.onaylandi-yap', { fatura_id: f.id }));
  if (faturaSozu && /\bode(?:ndi|dim|dik|me|yelim)\w*/.test(d) && /\b(?:yap|isle|ode(?:dim|dik)|gir|yaz|isaretle|say)\w*$/.test(d)) {
    return faturaIle((f) => {
      const t = db.prepare('SELECT id FROM tedarikciler WHERE firma_adi = ?').get(f.tedarikci_ad);
      if (!t || !(f.toplam > 0)) return sor('Bu faturanın firması ya da tutarı eksik. Önce Faturalar ekranında tamamlayın.', null, 'faturalar');
      const yol = odemeYolu(d);
      const ad = f.fatura_no || `#${f.id}`;
      if (!yol) return sor(`${f.tedarikci_ad}, ${ad}: ${f.toplam.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL. Ödeme hangi yolla yapıldı?`,
        [['Havale / EFT', 'havale ile'], ['Nakit (kasadan)', 'nakit'], ['Kart', 'kartla']].map(([e, y]) => [e, `${ad} faturasını ${y} ödendi yap`]));
      return yaz('odeme.ekle', { tedarikci_id: t.id, tutar: f.toplam, odeme_sekli: yol });
    });
  }
  if (/\bmal\w* (?:kabul|teslim|al)\w*|\bstoga (?:al|isle|gir)\w*$/.test(d) && !/\bkac\b/.test(d)) {
    if (!erisir('malkabul.ekle')) return YETKI_YOK;
    let f = faturaBul();
    const [firma] = firmaBul(m);
    if (!f && firma) f = db.prepare("SELECT * FROM faturalar WHERE sube_id = ? AND tedarikci_ad = ? AND mal_kabul_id IS NULL AND iptal_tarihi IS NULL AND belge_tipi = 'alis' AND durum <> 'onaylandi' ORDER BY id DESC LIMIT 1").get(user.sube_id, firma.ad)
      ?? db.prepare("SELECT * FROM faturalar WHERE sube_id = ? AND tedarikci_ad = ? AND mal_kabul_id IS NULL AND iptal_tarihi IS NULL AND belge_tipi = 'alis' ORDER BY id DESC LIMIT 1").get(user.sube_id, firma.ad);
    if (!f) return sor('Stoğa alınacak faturayı bulamadım. Fatura numarasını yazın ya da Mal Kabul ekranını açın.', null, 'mal-kabul');
    if (f.durum !== 'onaylandi') {
      return { islem: { ad: 'fatura.onaylandi-yap', girdi: { fatura_id: f.id }, tam: false, not: `${f.fatura_no} önce onaylanmalı. Onayladıktan sonra “${f.fatura_no} faturasını stoğa al” yazın.` } };
    }
    return yaz('malkabul.ekle', { fatura_id: f.id });
  }

  // ---- Kişi ve veresiye ----
  if ((g = bul('\\bmusteri (?:ekle|ac|kaydet|olustur)[a-z]{0,4}[: ,]+(.+)$|^(.+?) (?:diye |adinda |isminde )?(?:yeni )?(?:bir )?musteri (?:ekle|ac|kaydet)[a-z]{0,4}$'))) {
    const soz = asilGrup(g, g[1] ? 1 : 2);
    const tel = TELEFON.exec(soz)?.[0];
    const ad = soz.replace(TELEFON, ' ').replace(/\b(?:telefonu?|tel|numarası|adı|soyadı|ismi)\b|[:,]/giu, ' ').replace(/\s+/g, ' ').trim().split(' ').map(buyuk).join(' ');
    return ad.length >= 3 ? yaz('musteri.ekle', { ad_soyad: ad, ...(tel && { telefon: tel.trim() }) }) : sor('Müşterinin adını ve soyadını yazın.');
  }
  if (/\b(?:tel(?:efon)?\w*|numara\w*)\b/.test(d) && TELEFON.test(m) && new RegExp(`(?:${YAP}|kaydet)$`).test(d)) {
    const telefon = TELEFON.exec(m)[0].trim();
    const [firma] = firmaBul(m);
    if (firma && !kisiBul(m).tam.length) return yaz('tedarikci.duzenle', { tedarikci_id: firma.id, telefon });
    return kisiIle((k) => yaz('musteri.duzenle', { musteri_id: k.id, telefon }));
  }
  if ((g = bul(`${TUTAR} ?${LIRA}`)) && /\b(?:tahsil\w*|odeme al\w*|(?:borc\w* )?ode(?:di|mis)\b|borcundan dus)/.test(d)) {
    const tutar = paraCoz(g[1]);
    return kisiIle((k) => yaz('veresiye.tahsilat', { musteri_id: k.id, tutar, odeme_tipi: odemeYolu(d) ?? 'nakit' }));
  }
  if (/\bhatirlat(?:ma|ici)\w*/.test(d) && /\b(?:kur|ekle|ertele|yap|ayarla|olustur|ileri al)\w*$/.test(d)) {
    return kisiIle((k) => {
      const sure = new RegExp(`${SAYI} (gun|hafta|ay)`).exec(d);
      const gun = sure ? sayiOku(sure[1]) * { gun: 1, hafta: 7, ay: 30 }[sure[2]] : null;
      const ilaclar = db.prepare(`SELECT DISTINCT i.id, i.ad FROM satis_kalemleri sk JOIN satislar s ON s.id = sk.satis_id JOIN ilaclar i ON i.id = sk.ilac_id
        WHERE s.musteri_id = ? AND s.sube_id = ? AND s.iptal_tarihi IS NULL ORDER BY s.id DESC LIMIT 6`).all(k.id, user.sube_id);
      const adi = ilaclar.filter((i) => d.includes(duz(i.ad).split(' ')[0]));
      const secilen = adi.length === 1 ? adi : ilaclar;
      if (!gun) return sor('Kaç gün ya da ay sonra hatırlatılsın?');
      if (!secilen.length) return sor('Bu müşterinin kayıtlı ilaç alımı yok; hatırlatma satış kaydından kurulur.', null, 'hatirlatmalar');
      if (secilen.length > 1) return sor('Hangi ilaç için?', secilen.slice(0, 5).map((i) => [i.ad, `${k.ad} için ${i.ad} hatırlatmasını ${gun} gün sonraya kur`]));
      return yaz('hatirlatma.ertele', { musteri_id: k.id, ilac_id: secilen[0].id, gun });
    });
  }

  // ---- Görev, not, nöbet, dolap ----
  if ((g = bul(`\\bgorev ${EKLE}[: ,]+(.+)$|^(.+?) (?:diye |icin )?(?:bi |bir )?(?:yeni )?gorev ${EKLE}$`))) return yaz('gorev.ekle', { baslik: buyuk(asilGrup(g, g[1] ? 1 : 2)).slice(0, 200) });
  if (/\bgorev\w*/.test(d) && /\b(?:tamamla|bitir|bitti|tamamlandi|yapildi|sil)\w*(?: yap| isaretle)?$/.test(d)) {
    const acik = db.prepare("SELECT id, baslik FROM gorevler WHERE sube_id = ? AND durum <> 'tamamlandi' ORDER BY id DESC LIMIT 200").all(user.sube_id);
    const no = /\d+/.exec(d)?.[0];
    const sil = /\bsil\w*$/.test(d);
    const kelimeler = d.replace(/\b(?:gorev\w*|tamamla\w*|bitir\w*|bitti|yap\w*|sil\w*|isaretle|olarak)\b/g, ' ').split(' ').filter((k) => k.length >= 4);
    const uyan = acik.filter((x) => (no ? x.id === Number(no) : kelimeler.length && kelimeler.every((k) => duz(x.baslik).includes(k.slice(0, Math.max(4, k.length - 3))))));
    const secili = uyan.length ? uyan : acik;
    if (!acik.length) return sor('Açık görev yok.', null, 'gorevler');
    if (secili.length > 1 || !uyan.length) return sor('Hangi görev?', secili.slice(0, 5).map((x) => [x.baslik, `${x.id} numaralı görevi ${sil ? 'sil' : 'tamamla'}`]), 'gorevler');
    return sil ? yaz('gorev.sil', { gorev_id: secili[0].id }) : yaz('gorev.duzenle', { gorev_id: secili[0].id, durum: 'tamamlandi' });
  }
  if ((g = bul('\\b(?:vardiya\\w* )?not(?:u)? (?:ekle|yaz|birak|al)[a-z]{0,4}[: ,]+(.+)$|^(?:vardiya(?:ya)?|deftere) not[: ,]+(.+)$|^(?:su )?notu (?:kaydet|yaz|ekle)[: ,]+(.+)$'))) {
    return yaz('not.ekle', { metin: asilGrup(g, g[1] ? 1 : g[2] ? 2 : 3).replace(/^["“]|["”]$/g, '') });
  }
  if ((g = bul('^(.+?) nobet\\w* (.+?) (?:al|tasi|kaydir|cek)[a-z]{0,4}$'))) {
    const [eski, yeni] = [gunCoz(g[1], { ileri: true }), gunCoz(g[2], { ileri: true })];
    if (!eski || !yeni) return sor('Nöbetin şimdiki ve yeni gününü yazın, örneğin “cumartesi nöbetini pazara al”.', null, 'nobetler');
    return yaz('nobet.tasi', { tarih: eski, yeni_tarih: yeni <= eski && /^(?:pazar|sal|cars|pers|cuma)/.test(g[2]) && yeni < eski ? gunEkle(yeni, 7) : yeni });
  }
  if ((g = bul(`^(.+?) nobet (?:${EKLE})$`))) { const gun = gunCoz(g[1], { ileri: true }); return gun ? yaz('nobet.ekle', { tarih: gun }) : null; }
  if (/\b(?:dolap|dolab|sicaklig|sicaklik)\w*/.test(d) && (g = bul(`(-?\\d{1,2}(?:[.,]\\d)?) ?(?:derece\\w*|c)? ?(?:olarak )?(?:${EKLE})$`))) return yaz('kalite.sicaklik', { sicaklik: Number(g[1].replace(',', '.')) });

  // ---- Para: gider, ödeme, hedef, kasa, kampanya ----
  if (/\b(?:gider|masraf)\w*/.test(d) && (g = bul(`${TUTAR} ?${LIRA}`)) && /\b(?:ekle|gir|yaz|kaydet|isle)\w*\b/.test(d)) {
    const gun = gunCoz(d);
    const aciklama = m.slice(0, g.index).concat(' ', m.slice(g.index + g[0].length)).replace(/\s+/g, ' ')
      .split(' ').filter((k) => !/^(?:gider|masraf|ekle|gir|yaz|kaydet|isle|tarih|olarak|diye|icin|bi|bir)/.test(duz(k)) && !(gun && (/^\d/.test(k) || donemCoz(k) || gunCoz('1 ' + k)))).join(' ').trim();
    const kategori = /\bkira/.test(d) ? 'kira' : /elektrik|dogalgaz|\bsu fatura|internet|telefon/.test(d) ? 'fatura' : /maas|avans/.test(d) ? 'maas' : /vergi|stopaj/.test(d) ? 'vergi' : 'diger';
    return yaz('gider.ekle', { kategori, tutar: paraCoz(g[1]), ...(gun && { tarih: gun }), ...(aciklama && { aciklama: buyuk(aciklama) }) });
  }
  if ((g = bul(`${TUTAR} ?${LIRA}`)) && /\bode(?:me (?:gir|yap|ekle|kaydet)|dim|dik)\w*$/.test(d)) {
    const firmalar = firmaBul(m);
    if (!erisir('odeme.ekle')) return YETKI_YOK;
    if (firmalar.length !== 1) return firmalar.length ? sor('Hangi firma?', firmalar.map((f) => [f.ad, `${f.ad} için ${g[0]} ödeme gir`])) : sor('Ödemenin hangi firmaya yapıldığını da yazın.', null, 'tedarikciler');
    const yol = odemeYolu(d);
    if (!yol) return sor('Ödeme hangi yolla yapıldı?', [['Havale / EFT', 'havale ile'], ['Nakit (kasadan)', 'nakit'], ['Kart', 'kartla']].map(([e, y]) => [e, `${firmalar[0].ad} firmasına ${g[1]} lira ${y} ödeme gir`]));
    return yaz('odeme.ekle', { tedarikci_id: firmalar[0].id, tutar: paraCoz(g[1]), odeme_sekli: yol });
  }
  if ((g = bul(`\\bhedef\\w* ${TUTAR}(?: ?${LIRA})? (?:${YAP})$`))) return yaz('rapor.hedef', { ay: (donemCoz(d)?.baslangic ?? yerelGun()).slice(0, 7), hedef_tutar: paraCoz(g[1]) });
  if (/\bkasa\w* kapat\w*|\bgun\w* kapat\w*/.test(d)) {
    g = bul(TUTAR);
    return g ? yaz('kasa.kapat', { nakit_sayilan: paraCoz(g[1]) }) : sor('Kasadaki nakdi sayıp tutarıyla yazın, örneğin “kasayı kapat sayılan 580”.', null, 'kasa-kapanisi');
  }
  if ((g = bul(`^(.*?) ?kampanya\\w* .*?(?:%|yuzde )? ?(\\d{1,2}(?:,\\d)?) ?(?:e|a|ye|ya)? (?:${YAP})$`))) {
    const aday = db.prepare('SELECT id, ad FROM kampanyalar WHERE skt_sube_id IS NULL OR skt_sube_id = ?').all(user.sube_id)
      .filter((k) => g[1].split(' ').some((x) => x.length >= 4 && duz(k.ad).includes(x)));
    if (aday.length !== 1) return sor(aday.length ? 'Hangi kampanya?' : 'Bu adda bir kampanya bulamadım.', aday.map((k) => [k.ad, `${k.ad} kampanyasını %${g[2]} yap`]), 'kampanyalar');
    return yaz('kampanya.oran', { kampanya_id: aday[0].id, indirim_yuzdesi: Number(g[2].replace(',', '.')) });
  }
  if (/\b(?:butun|tum|hepsi)\w* .*(?:zam|artir|arttir|indirim|dusur)/.test(d) && /urun|ilac|fiyat/.test(d) && (g = bul('(?:%|yuzde) ?(\\d{1,3}(?:,\\d{1,2})?)|(\\d{1,3})(?: ?%)'))) {
    const n = Number((g[1] ?? g[2]).replace(',', '.'));
    return yaz('urun.toplu-fiyat', { yuzde: /indirim|dusur/.test(d) ? -n : n });
  }
  if (/\bsatis\w* iptal/.test(d)) {
    if (!erisir('satis.iptal')) return YETKI_YOK;
    if (/\bdun|\bgecen|\bonceki gun/.test(d)) return sor('Yalnız bugünkü satış iptal edilebilir. Eski satış için İadeler ekranından iade alın.', null, 'iadeler');
    const no = /(\d+)/.exec(d)?.[1];
    const bugunku = db.prepare('SELECT id, toplam_tutar FROM satislar WHERE sube_id = ? AND iptal_tarihi IS NULL ORDER BY id DESC LIMIT 5').all(user.sube_id);
    if (!no) return sor('Hangi satış? Satış numarasını seçin:', bugunku.map((x) => [`#${x.id} · ${x.toplam_tutar.toLocaleString('tr-TR', { minimumFractionDigits: 2 })} TL`, `${x.id} numaralı satışı iptal et`]), 'satis');
    const neden = /iptal (?:et|edelim|ettir)\w*[ ,:]+(.{3,})$/.exec(d);
    return yaz('satis.iptal', { satis_id: Number(no), neden: neden ? asilGrup(neden, 1) : 'Neden belirtilmedi (asistanla istendi)' });
  }

  // ---- Sipariş ----
  if (/\bkritik\w*/.test(d) && /\bsiparis\w*/.test(d) && /\b(?:yap|et|olustur|ver|hazirla|cikar)\w*$/.test(d)) {
    if (!erisir('siparis.taslak-olustur')) return YETKI_YOK;
    const firmalar = firmaBul(m);
    const urunler = db.prepare(`SELECT i.id AS ilac_id, i.kritik_stok * 2 - COALESCE(s.stok, 0) AS istenen_adet FROM ilaclar i LEFT JOIN ilac_stok s ON s.ilac_id = i.id AND s.sube_id = ?
      WHERE i.kritik_stok > 0 AND COALESCE(s.stok, 0) <= i.kritik_stok ORDER BY i.ad LIMIT 100`).all(user.sube_id).filter((u) => u.istenen_adet > 0);
    if (!urunler.length) return sor('Kritik stokta ürün yok; sipariş gerekmiyor.', null, 'siparisler');
    if (firmalar.length !== 1) {
      const liste = firmalar.length ? firmalar : db.prepare('SELECT firma_adi AS ad FROM tedarikciler ORDER BY id LIMIT 5').all();
      return sor(`Kritik stokta ${urunler.length} ürün var. Siparişi hangi firmaya hazırlayayım?`, liste.slice(0, 5).map((f) => [f.ad, `kritik ürünleri ${f.ad} için sipariş taslağı yap`]), 'siparisler');
    }
    return yaz('siparis.taslak-olustur', { tedarikci_id: firmalar[0].id, kalemler: urunler });
  }
  if (/\bsiparis taslag\w* (?:yap|olustur|hazirla|cikar)\w*$/.test(d) && !/\d/.test(d)) {
    return firmaBul(m).length === 1 ? tekIslem(user, `kritik ürünleri ${firmaBul(m)[0].ad} için sipariş taslağı yap`, onceki, erisir) : null;
  }
  const taslaklar = () => db.prepare("SELECT s.id, t.firma_adi AS ad FROM siparisler s JOIN tedarikciler t ON t.id = s.tedarikci_id WHERE s.sube_id = ? AND s.durum = 'beklemede' ORDER BY s.id DESC LIMIT 5").all(user.sube_id);
  const taslakIle = (isle) => {
    if (!erisir('siparis.urun-ekle')) return YETKI_YOK;
    const hepsi = taslaklar();
    const no = /(\d+) (?:nolu|numarali) siparis/.exec(d)?.[1];
    const uyan = hepsi.filter((t) => (no ? t.id === Number(no) : true));
    if (!uyan.length) return sor('Bekleyen sipariş taslağı bulamadım.', null, 'siparisler');
    return uyan.length > 1 ? sor('Hangi taslak?', uyan.map((t) => [`#${t.id} · ${t.ad}`, `${t.id} numaralı siparişte ${m}`]), 'siparisler') : isle(uyan[0]);
  };
  if ((g = bul('\\b(?:siparis|taslak|taslag)\\w* (?:.*? )?(.+?) (?:cikar|sil|kaldir)\\w*$')) && /(?:ten|tan|den|dan|te|ta)\b/.test(d)) {
    const soz = g[1];
    return taslakIle((t) => urunIle(soz, (ad) => `${t.id} numaralı siparişten ${ad} çıkar`, (u) => yaz('siparis.kalem-cikar', { siparis_id: t.id, ilac_id: u.id })));
  }
  if ((g = bul(`\\b(?:siparis|taslag|taslak)\\w* ${SAYI} (?:tane |adet |kutu )?(.+?) (?:ekle|yaz|koy)\\w*$`))) {
    const [, n, soz] = g;
    return taslakIle((t) => urunIle(soz, (ad) => `siparişe ${n} adet ${ad} ekle`, (u) => yaz('siparis.urun-ekle', { siparis_id: t.id, ilac_id: u.id, istenen_adet: sayiOku(n) })));
  }
  if ((g = bul(`${SAYI} (?:tane |adet |kutu )?(.+?) siparis (?:et|ver|gec|yap)\\w*$`))) {
    const [firma, ...fazla] = firmaBul(m);
    const soz = g[2].replace(firma?.kelime.k ?? /$^/, ' ');
    if (!firma || fazla.length) return sor('Siparişi hangi firmaya hazırlayayım? Firmanın adını da yazın.', null, 'siparisler');
    return urunIle(soz, (ad) => `${firma.ad} firmasından ${g[1]} adet ${ad} sipariş et`, (u) => yaz('siparis.taslak-olustur', { tedarikci_id: firma.id, kalemler: [{ ilac_id: u.id, istenen_adet: sayiOku(g[1]) }] }));
  }

  // ---- Araçla yapılamayan ama sık istenenler: yarım iş yapılmaz, doğru ekran açılır ----
  if (/\btransfer\w* (?:et|yap|gonder|olustur|baslat)\w*$/.test(d)) return sor('Şube transferini asistanla başlatamam. Transferler ekranında “Taslak oluştur” ile hazırlayın; gönderim ve teslim orada onaylanır.', null, 'transferler');
  if (/\bdepoya iade\b.*\b(?:et|yap|hazirla|olustur)\w*$/.test(d)) return sor('Depo iadesini asistanla oluşturamam. Depoya İade ekranında ürünü seçip iade belgesini hazırlayın.', null, 'depo-iade');
  if (/\biade (?:al|et|yap|baslat)\w*$/.test(d)) return sor('Satış iadesini asistanla yapamam; iade edilecek satışı ve ürünü sizin seçmeniz gerekir. İadeler ekranında “İade Başlat” düğmesini kullanın.', null, 'iadeler');
  if (/\bsayim\w* (?:baslat|ac|bitir|tamamla|kapat)\w*$/.test(d)) return sor(user.rol === 'kasiyer' ? 'Sayım başlatmaya yetkiniz yok. Bunu eczacı ya da yönetici yapar.' : 'Sayımı asistanla açıp kapatamam. Stok Sayımı ekranında “Yeni sayım başlat” düğmesini kullanın.', null, 'sayim');
  if (/(?:urun|ilac|olan|stok|musteri|fatura|satis|tedarikci|bunlar|hepsi)\w* (?:.* )?(?:sil|kaldir|temizle)\w*$/.test(d)) return sor('Kayıt silmeyi asistanla yapamam; geri alınamaz. İlgili ekranda kaydı kendiniz seçip silebilirsiniz.', null, /fatura/.test(d) ? 'faturalar' : /musteri/.test(d) ? 'musteriler' : 'ilaclar');
  if (/\bvardiya\w* (?:ekle|yaz|degistir|sil)\w*$/.test(d)) return sor('Vardiya çizelgesini asistanla değiştiremem. Vardiya ekranından düzenleyin.', null, 'vardiya');

  // ---- Ürün ve stok ----
  if ((g = bul(`^(.*?) ?\\braf\\w*(?: yer\\w*)? ([a-z]{0,3}[- ]?\\d{0,4}[a-z]?) (?:${YAP}|tasi|koy|kaydir)(.*)$`)) && g[2].trim()) {
    const raf = asilGrup(g, 2).trim().toLocaleUpperCase('tr-TR').replace(/\s/g, '');
    return urunIle(g[1], (ad) => `${ad} rafını ${raf} yap`, (u) => yaz('urun.raf-degistir', { ilac_id: u.id, raf_konumu: raf }, !g[3].trim()));
  }
  if ((g = bul(`^(.*?) ?\\bkritik (?:stok|stog|seviye|esig|esik|duzey)\\w* (\\d{1,6}) ?(?:e|a|ye|ya)? ?(?:${YAP}|cikar)$`))) return urunIle(g[1], (ad) => `${ad} kritik stoğunu ${g[2]} yap`, (u) => yaz('urun.kritik-stok-degistir', { ilac_id: u.id, kritik_stok: Number(g[2]) }));
  if ((g = bul(`^(.*?) ?\\b(alis |maliyet )?fiyat\\w* ${TUTAR}(?: ?${LIRA})? ?(?:e|a|ye|ya)? ?(?:${YAP}|cikar|indir)$`))) {
    const fiyat = paraCoz(g[3]);
    if (!(fiyat >= 0)) return sor('Fiyat sıfırdan küçük olamaz. Yeni fiyatı kontrol edin.');
    return urunIle(g[1], (ad) => `${ad} ${g[2] ? 'alış ' : ''}fiyatını ${g[3]} yap`, (u) => (g[2] ? yaz('urun.alis-fiyati-degistir', { ilac_id: u.id, alis_fiyati: fiyat }) : yaz('urun.fiyat-degistir', { ilac_id: u.id, satis_fiyati: fiyat })));
  }
  if ((g = bul(`^(.+?) (?:adini|ismini) (.+?) (?:yap|olsun|olarak degistir|degistir)$`))) { const ad = buyuk(asilGrup(g, 2)); return urunIle(g[1], (u) => `${u} adını ${ad} yap`, (u) => yaz('urun.ad-degistir', { ilac_id: u.id, ad })); }
  if ((g = bul('^(.+?) barkod\\w* (\\d{8,14}) (?:yap|olsun|degistir)$'))) return urunIle(g[1], (ad) => `${ad} barkodunu ${g[2]} yap`, (u) => yaz('urun.barkod-degistir', { ilac_id: u.id, barkod: g[2] }));
  if ((g = bul('^(.+?) kategori\\w* (.+?) (?:yap|olsun)$'))) { const kategori = buyuk(asilGrup(g, 2)); return urunIle(g[1], (ad) => `${ad} kategorisini ${kategori} yap`, (u) => yaz('urun.kategori-degistir', { ilac_id: u.id, kategori })); }
  if ((g = bul(`^(.*?)(?:icin )?${SAYI} (?:tane |adet )?(?:raf )?etiket\\w* (?:bas|yazdir|cikar|kuyruga)\\w*$`))) return urunIle(g[1], (ad) => `${ad} için ${g[2]} etiket bas`, (u) => yaz('etiket.kuyruga-ekle', { ilac_id: u.id, adet: sayiOku(g[2]) }));

  const NEDEN = [['Kırıldı', 'kırıldı'], ['Sayım farkı', 'sayım farkı'], ['Kayıp', 'kayıp']];
  if ((g = bul(`^(.+?) ${SAYI} (?:tane |adet |kutu )?(dus|eksilt|azalt|artir|arttir)(?:[a-z]{0,4})?(?:[ ,:]+(.+))?$`))) {
    const [, soz, n, is] = g;
    const adet = sayiOku(n) * (/^art/.test(is) ? 1 : -1);
    const neden = g[4] && asilGrup(g, 4);
    return urunIle(soz, (ad) => `${ad} ${n} adet ${is} ${neden ?? ''}`.trim(), (u) => {
      if (u.stok + adet < 0) return sor(`${u.ad} stokta ${u.stok} adet; ${n} adet düşülemez.`);
      if (!neden) return sor(`${u.ad}: ${u.stok} → ${u.stok + adet}. Nedenini de yazın ya da seçin:`, NEDEN.map(([e, x]) => [e, `${u.ad} ${n} adet ${is} ${x}`]));
      return yaz('stok.duzelt', { ilac_id: u.id, yeni_stok: u.stok + adet, neden: buyuk(neden) });
    });
  }
  const sayimda = bul('^sayim\\w* (.+?) (-?\\d{1,7}) (?:yaz|gir|yap|olsun|say)\\w*$');
  if ((g = sayimda ?? bul(`^(.+?) (?:sto[kg]\\w*|aded\\w*) (-?\\d{1,7}) ?(?:e|a|ye|ya)? ?(?:${YAP})(?:[ ,:]+(.+))?$`))) {
    const yeni = Number(g[2]);
    if (yeni < 0) return sor('Stok sıfırın altına düşürülemez. Raftaki gerçek adedi yazın.');
    const neden = sayimda ? 'Sayım farkı' : g[3] && buyuk(asilGrup(g, 3));
    return urunIle(g[1], (ad) => (sayimda ? `sayımda ${ad} ${yeni} yaz` : `${ad} stoğunu ${yeni} yap ${neden ?? ''}`.trim()), (u) => (neden ? yaz('stok.duzelt', { ilac_id: u.id, yeni_stok: yeni, neden })
      : sor(`${u.ad}: ${u.stok} → ${yeni}. Nedenini de yazın ya da seçin:`, NEDEN.map(([e, x]) => [e, `${u.ad} stoğunu ${yeni} yap ${x}`]))));
  }
  return null;
}

const odemeYolu = (d) => (/\bnakit|kasadan|elden/.test(d) ? 'nakit' : /\bhavale|\beft|banka/.test(d) ? 'havale' : /\bkart|kredi/.test(d) ? 'kredi_karti' : null);

module.exports = { yazmaAnla };
