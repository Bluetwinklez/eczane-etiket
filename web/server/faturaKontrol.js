// Alis faturasi onaydan once kontrol listesi.
// Okunan (ya da elle girilen) fatura su bes acidan denetlenir; sorunlu maddeleri eczaci
// tek tek isaretlemeden fatura onaylanamaz (ekranda ve sunucuda ayni liste kullanilir).
const { db } = require('./db');
const { urunMetniKosulu } = require('./aramaMetni');
const { kurus, para, satirMaliyeti, faturaSatirMaliyetleri, iskontoKonumu, fiyatlarKdvDahilOlabilir, TOPLAM_PAYI_KURUS } = require('./faturaMaliyet');
const { FATURA_ILERI_GUN, gecerliGun, yerelGun } = require('./zaman');
const { kampanyaKontrolMaddesi } = require('./tedarikKampanyasi');
const { satirAdaylari, sablonKarsilastir, tedarikciAnahtari, adBarkodCeliskileri } = require('./faturaEslesme');
const { satirCarpani } = require('./koliCarpani');
const { belgeAdaylari } = require('./faturaKimligi');
const { ayOku, sktDurumu } = require('./sktUyari');
const { iskontoFiyatta } = require('../public/mobil/sayi-oku.js');

const y2 = (n) => Math.round(n * 100) / 100;
// Biçimleyici bir kez kurulur; toLocaleString her çağrıda yeniden kurar, 50 faturalık listede yüz milisaniyeyi bulur
const ikiHane = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const enCokIkiHane = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 });
const trSayi = (n) => ikiHane.format(Number(n));
const trYuzde = (n) => enCokIkiHane.format(Math.abs(n));
const degisimMetni = (d) => `${d > 0 ? '+' : '−'}%${trYuzde(d)} ${d > 0 ? 'yükseldi' : 'düştü'}`;
// Turkiye'de ilac ve eczane urunlerinde kullanilan KDV oranlari
const GECERLI_KDV = [0, 1, 10, 20];
// Katalogdaki alis fiyatina gore bu kadar (yuzde) degisim fiyat maddesine girer; ekrandaki rozetlerle ayni esik
const FIYAT_ESIGI = 1;
// Bu kadar (yüzde) değişim kritik sayılır; öğrenilmiş eşleşmeyle bağlı satırda daha düşük eşik eşleşme şüphesidir
const KRITIK_FIYAT_ESIGI = 20;
const HAFIZA_FIYAT_ESIGI = 10;
// Her maddenin kural grubu (finans, kimlik, eşleşme, stok, kampanya, belge) ve kural kodlu gerekçeleri (Paket 19)
const SEVIYE_SIRASI = { kritik: 0, uyari: 1, bilgi: 2 };
const enAgir = (kurallar, varsayilan = 'bilgi') => kurallar.map((k) => k.seviye)
  .sort((a, b) => SEVIYE_SIRASI[a] - SEVIYE_SIRASI[b])[0] || varsayilan;
const kural = (kod, seviye, gerekce, satir = null) => ({ kod, seviye, gerekce, ...(satir !== null && satir !== undefined ? { satir } : {}) });
const EN_FAZLA_DETAY = 12;

const kucuk = (m) => String(m || '').toLocaleLowerCase('tr-TR');
const sozcukler = (m) =>
  kucuk(m)
    .replace(/[^0-9a-zçğıöşüâîû]+/g, ' ')
    .split(' ')
    .filter((s) => s.length >= 2);

// Kataloga baglanamayan satir icin ada gore en fazla 3 oneri (yalnizca katalogda olan urunler)
function adaGoreOneri(ad) {
  const aranan = sozcukler(ad);
  const anahtar = aranan.find((s) => s.length >= 3 && !/^\d+$/.test(s));
  if (!anahtar) return [];
  const kosul = urunMetniKosulu('arama_metni', anahtar);
  const adaylar = db.prepare(`SELECT id, ad, barkod FROM ilaclar WHERE ${kosul.sql} LIMIT 200`).all(...kosul.degerler);
  const noktali = (liste) => new Set(liste.map((s) => s.replaceAll('ı', 'i')));
  const kume = noktali(aranan);
  return adaylar
    .map((u) => {
      const us = noktali(sozcukler(u.ad));
      let ortak = 0;
      for (const s of kume) if (us.has(s)) ortak++;
      return { ...u, puan: ortak / Math.max(kume.size, us.size, 1) };
    })
    .filter((u) => u.puan > 0)
    .sort((a, b) => b.puan - a.puan || a.ad.localeCompare(b.ad, 'tr'))
    .slice(0, 3)
    .map(({ id, ad: urunAd, barkod }) => ({ id, ad: urunAd, barkod }));
}

const kisalt = (dizi) => (dizi.length > EN_FAZLA_DETAY ? [...dizi.slice(0, EN_FAZLA_DETAY), `+${dizi.length - EN_FAZLA_DETAY} satır daha`] : dizi);

// Satırın miktar, fiyat, iskonto ve tutarı belgeden okunduğu gibi mi duruyor? Belgede yazan net fiyat ya da birleşik
// iskonto tek iskontoyla çarpılınca tutmayabilir; elle değiştirilen ya da eklenen satır için böyle bir gerekçe yoktur.
function belgedekiGibi(fatura) {
  const satirlar = new Map();
  if (fatura.id) {
    for (const r of db.prepare(`SELECT revizyon, kalem_sira, alan, deger FROM fatura_alan_kaynaklari
      WHERE fatura_id = ? AND yol <> 'elle' AND secili = 1 AND kalem_sira IS NOT NULL
        AND alan IN ('miktar', 'birim_fiyat', 'iskonto_orani', 'tutar') ORDER BY id`).all(fatura.id)) {
      const anahtar = `${r.revizyon}:${r.kalem_sira}`;
      if (!satirlar.has(anahtar)) satirlar.set(anahtar, {});
      satirlar.get(anahtar)[r.alan] = r.deger === null ? null : Number(JSON.parse(r.deger));
    }
  }
  // Kaynağı saklanmamış eski belge olduğu gibi kabul edilir
  if (!satirlar.size) return () => fatura.kaynak !== 'elle';
  const yakin = (a, b, pay) => ((a ?? null) === null || (b ?? null) === null ? (a ?? null) === (b ?? null) : Math.abs(a - b) <= pay);
  // Belgede iskonto fiyatın içindeyse miktarı düzeltilen satırda da içindedir; elle yazılmış satır için bu varsayılmaz
  return (k) => [...satirlar.values()].some((b) => yakin(b.birim_fiyat, k.birim_fiyat, 1e-4) && yakin(b.iskonto_orani, k.iskonto_orani, 0.01)
    && ((yakin(b.miktar, k.miktar, 1e-6) && yakin(b.tutar, k.tutar, 0.005)) || (iskontoFiyatta(b) && iskontoFiyatta(k))));
}
const satirFarki = (m) => (m.bildirilen_tutar === null || m.hesaplanan_tutar === null ? 0n : kurus(m.hesaplanan_tutar) - kurus(m.bildirilen_tutar));
const payiAsti = (fark) => fark > TOPLAM_PAYI_KURUS || fark < -TOPLAM_PAYI_KURUS;

// Elle değiştirilmiş ve tutarı miktar × fiyat − iskonto ile uyuşmayan ilk satır; stok maliyeti böyle satırdan hesaplanmaz.
function elleTutarsizSatir(fatura, kalemler) {
  const belgeden = belgedekiGibi(fatura);
  const i = kalemler.findIndex((k) => payiAsti(satirFarki(satirMaliyeti({ ...k, para_birimi: fatura.para_birimi }))) && !belgeden(k));
  if (i < 0) return null;
  const k = kalemler[i];
  const m = satirMaliyeti({ ...k, para_birimi: fatura.para_birimi });
  return `${k.sira || i + 1}. satırda (${k.urun_adi}) miktar × fiyat − iskonto ${trSayi(m.hesaplanan_tutar)}, tutar ${trSayi(m.bildirilen_tutar)}. Satırı düzeltmeden ürünler stoğa alınmaz.`;
}

// fatura: faturalar satiri (sube_id, id, tedarikci_*, fatura_no, kdv_haric, kdv, toplam)
// kalemler: fatura_kalemleri satirlari (sira, urun_adi, barkod, miktar, mf, birim_fiyat, iskonto_orani, kdv_orani, kdv_tutari, tutar, ilac_id)
// ortaklar: liste ekranının ön elemesi (faturaKimligi.tekrarOnElemesi); false ise ortak kimlikli başka fatura yoktur
function kontrolListesi(fatura, kalemler, { ortaklar = null } = {}) {
  const maddeler = [];
  const maliyetler = kalemler.map((k) => satirMaliyeti({ ...k, para_birimi: fatura.para_birimi }));

  // 1) Satir toplamlari fatura toplamlarini tutuyor mu?
  {
    const toplam = (alan) => maliyetler.reduce((t, k) => {
      const deger = kurus(k[alan]);
      return t === null || deger === null ? null : t + deger;
    }, 0n);
    const net = toplam('tutar');
    const kdv = toplam('kdv_tutari');
    const detay = [];
    const kurallar = [];
    let sorun = false;
    const TOPLAM_KODU = { 'KDV hariç': 'TOPLAM_KDV_HARIC', KDV: 'TOPLAM_KDV', 'Genel toplam': 'TOPLAM_GENEL' };
    // Belge duzeyi iskonto (baslik): satir toplamindan dusulur, KDV orantili yeniden hesaplanir.
    // Belge iskonto oncesi ya da sonrasi tutarlarla girilmis olabilir; hangisi daha yakinsa o kullanilir.
    const iskonto = kurus(fatura.iskonto) || 0n;
    const iskontoVar = iskonto > 0n && net !== null && net > 0n && iskonto < net;
    const netSonra = iskontoVar ? net - iskonto : net;
    const kdvSonra = iskontoVar && kdv !== null ? (kdv * netSonra * 2n + net) / (net * 2n) : kdv;
    const enYakin = (adaylar, beklenen) => adaylar.filter((x) => x !== null && x !== undefined).reduce((en, x) => {
      const f = (v) => (v > beklenen ? v - beklenen : beklenen - v);
      return en === null || f(x) < f(en) ? x : en;
    }, null);
    const fark = (ad, satirHam, belgeTutari, iskontolu = null) => {
      const beklenen = kurus(belgeTutari);
      if (beklenen === null) return;
      const satir = satirHam === null ? null : (iskontoVar && iskontolu !== null ? enYakin([satirHam, iskontolu], beklenen) : satirHam);
      if (satir === null) {
        detay.push(`${ad}: tutarı eksik satır var, toplam karşılaştırılamadı.`);
        kurallar.push(kural('TOPLAM_TUTAR_EKSIK', 'kritik', detay[detay.length - 1]));
        sorun = true;
        return;
      }
      const farkKurus = satir - beklenen;
      const asti = farkKurus > TOPLAM_PAYI_KURUS || farkKurus < -TOPLAM_PAYI_KURUS;
      if (farkKurus) {
        detay.push(`${ad}: satırların toplamı ${trSayi(para(satir))}, faturada ${trSayi(para(beklenen))} (fark ${trSayi(para(farkKurus))})`);
        kurallar.push(kural(TOPLAM_KODU[ad], asti ? 'kritik' : 'bilgi', detay[detay.length - 1]));
      }
      sorun ||= asti;
    };
    if (!kalemler.length) {
      detay.push('Faturada ürün satırı yok.');
      kurallar.push(kural('TOPLAM_SATIR_YOK', 'kritik', 'Faturada ürün satırı yok.'));
      sorun = true;
    } else {
      fark('KDV hariç', net, fatura.kdv_haric, netSonra);
      fark('KDV', kdv, fatura.kdv, kdvSonra);
      fark('Genel toplam', net === null || kdv === null ? null : net + kdv, fatura.toplam, netSonra === null || kdvSonra === null ? null : netSonra + kdvSonra);
      const belgeden = fatura.kaynak === 'xml' ? belgedekiGibi(fatura) : null;
      maliyetler.forEach((m, i) => {
        const farkKurus = satirFarki(m);
        if (!farkKurus || belgeden?.(kalemler[i]) || (fatura.kaynak !== 'elle' && iskontoFiyatta(kalemler[i]))) return;
        const asti = payiAsti(farkKurus);
        if (farkKurus) {
          detay.push(`${sira(kalemler[i], i)}. satır (${kalemler[i].urun_adi}): tutar ${trSayi(m.bildirilen_tutar)}, hesaplanan ${trSayi(m.hesaplanan_tutar)} (fark ${trSayi(para(farkKurus))})`);
          kurallar.push(kural('TOPLAM_SATIR', asti ? 'kritik' : 'bilgi', detay[detay.length - 1], sira(kalemler[i], i)));
        }
        sorun ||= asti;
      });
      if ((fatura.belge_turu || fatura.belge_tipi || 'alis') === 'alis' && (kurus(fatura.toplam) ?? 0n) < 0n) {
        detay.push('Alış faturasının genel toplamı eksi. İade faturasıysa belge türünü iade seçin.');
        kurallar.push(kural('TOPLAM_EKSI', 'kritik', detay[detay.length - 1]));
        sorun = true;
      }
      if ([fatura.kdv_haric, fatura.kdv, fatura.toplam].every((x) => x === null || x === undefined)) {
        detay.push('Faturanın toplam tutarları girilmemiş; satırlarla karşılaştırılamadı.');
        kurallar.push(kural('TOPLAM_BELGE_YOK', 'kritik', detay[detay.length - 1]));
        sorun = true;
      }
    }
    // KDV hariç toplam boş ve öbür tutarlar da göstermiyorsa stok maliyetinin iskontolu olup olmadığı bilinemez
    const iskontoBelirsiz = !sorun && iskonto > 0n && fatura.kaynak !== 'xml' && kurus(fatura.kdv_haric) === null && iskontoKonumu(fatura, kalemler) === null;
    if (iskontoBelirsiz) {
      detay.push(`Toplam iskonto ${trSayi(para(iskonto))} ${fatura.para_birimi && fatura.para_birimi !== 'TRY' ? fatura.para_birimi : 'TL'}. Satır tutarları iskontodan önce mi sonra mı yazılmış, faturadaki toplamlardan anlaşılmıyor.`);
      kurallar.push(kural('TOPLAM_ISKONTO_BELIRSIZ', 'kritik', detay[detay.length - 1]));
      sorun = true;
    }
    const bilgi = detay.length && !sorun ? 'Tutar farkı yuvarlama payı içinde.' : null;
    // Toplam yalnız KDV oranı boş satır yüzünden karşılaştırılamadıysa asıl neden yazılır; "tutmuyor" denmez
    const kdvBos = kalemler.findIndex((k, i) => maliyetler[i].kdv_tutari === null && (k.kdv_orani === null || k.kdv_orani === undefined));
    const yalnizKdvBos = kdvBos >= 0 && net !== null && kurallar.every((x) => x.seviye !== 'kritik' || x.kod === 'TOPLAM_TUTAR_EKSIK');
    const tutmuyor = `Satır toplamları fatura toplamını tutmuyor${sorun && fiyatlarKdvDahilOlabilir(fatura, kalemler) ? '; fiyatlar KDV dahil olabilir' : ''}`;
    const sorunBasligi = iskontoBelirsiz ? 'Toplam iskonto satırlara işlenmiş mi belli değil; KDV hariç tutarı yazın' : yalnizKdvBos ? `${sira(kalemler[kdvBos], kdvBos)}. satırın KDV oranı boş; oranı belgeye bakarak yazın.` : tutmuyor;
    maddeler.push({ kod: 'toplam', grup: 'finans', seviye: sorun ? 'kritik' : 'bilgi', baslik: 'Satır toplamları fatura toplamını tutuyor', sorun_baslik: sorunBasligi, sorun, detay: kisalt(detay), kurallar, ...(bilgi ? { bilgi } : {}) });
  }

  // 2) KDV oranlari mantikli mi?
  {
    const detay = [];
    const kurallar = [];
    const ekle = (kod, seviye, metin, satir) => {
      detay.push(metin);
      kurallar.push(kural(kod, seviye, metin, satir));
    };
    kalemler.forEach((k, i) => {
      const oran = k.kdv_orani;
      if (oran === null || oran === undefined) {
        ekle('KDV_ORAN_BOS', 'uyari', `${sira(k, i)}. satır (${k.urun_adi}): KDV oranı boş`, sira(k, i));
        return;
      }
      if (!GECERLI_KDV.includes(Number(oran))) {
        ekle('KDV_ORAN_OLAGANDISI', 'kritik', `${sira(k, i)}. satır (${k.urun_adi}): KDV %${oran} olağan değil (%0, %1, %10 ya da %20 beklenir)`, sira(k, i));
        return;
      }
      if (maliyetler[i].tutar !== null && k.kdv_tutari != null) {
        const beklenen = satirMaliyeti({ tutar: maliyetler[i].tutar, kdv_orani: oran }).kdv_tutari;
        if (Math.abs(para(kurus(beklenen) - kurus(k.kdv_tutari))) > Math.max(0.5, Math.abs(beklenen) * 0.02))
          ekle('KDV_TUTAR', 'kritik', `${sira(k, i)}. satır (${k.urun_adi}): KDV tutarı ${trSayi(Number(k.kdv_tutari))}, %${oran} ile ${trSayi(beklenen)} olmalı`, sira(k, i));
      }
    });
    maddeler.push({ kod: 'kdv', grup: 'finans', seviye: enAgir(kurallar), baslik: 'KDV oranları ve tutarları mantıklı', sorun_baslik: 'Olağan dışı KDV oranı ya da tutarı var', sorun: detay.length > 0, detay: kisalt(detay), kurallar });
  }

  // 3) Ayni tedarikciden ayni fatura numarasi daha once girildi mi?
  {
    const detay = [];
    const no = String(fatura.fatura_no || '').trim();
    const vkn = String(fatura.tedarikci_vkn || '').trim();
    const ad = kucuk(fatura.tedarikci_ad).replace(/\s+/g, ' ').trim();
    const bilgi = no && !vkn && !ad ? 'Tedarikçi bilgisi boş; aynı fatura numarası denetlenemedi.' : null;
    const kurallar = [];
    if (!no) {
      detay.push('Fatura numarası boş; daha önce girilip girilmediği denetlenemedi.');
      kurallar.push(kural('KIMLIK_NUMARA_YOK', 'uyari', detay[0]));
    } else if (!bilgi) {
      const ayni = ortaklar === false ? [] : db.prepare(`
        SELECT id, tarih, mal_kabul_id, tedarikci_ad, tedarikci_vkn FROM faturalar
        WHERE sube_id = ? AND id <> ? AND iptal_tarihi IS NULL AND lower(trim(fatura_no)) = lower(?)
          AND (? = '' OR COALESCE(trim(tedarikci_vkn), '') IN ('', ?))
          ${ortaklar ? 'AND id IN (SELECT value FROM json_each(?))' : ''}
        ORDER BY id
      `).all(fatura.sube_id, fatura.id || 0, no, vkn, vkn, ...(ortaklar ? [JSON.stringify(ortaklar)] : []));
      for (const x of ayni) {
        const xv = String(x.tedarikci_vkn || '').trim();
        const eslesti = vkn && xv ? vkn === xv : ad && kucuk(x.tedarikci_ad).replace(/\s+/g, ' ').trim() === ad;
        if (eslesti) {
          detay.push(`Aynı numara #${x.id} numaralı faturada da var${x.tarih ? ` (${x.tarih})` : ''}${x.mal_kabul_id ? ', o fatura stoğa alınmış' : ''}.`);
          kurallar.push(kural('KIMLIK_AYNI_NUMARA', 'kritik', detay[detay.length - 1]));
        }
      }
    }
    // Bir tarafın vergi numarası okunamamış: resmi numara ve tutar aynıysa onaydan önce işaretlenmesi gerekir
    const benzer = no && ortaklar !== false && fatura.toplam != null && Number.isFinite(Number(fatura.toplam)) ? belgeAdaylari(fatura.sube_id, fatura, { haricId: fatura.id || 0, ayniTutar: true, yalniz: ortaklar }) : { olasi: [], baskaNumara: [], farkliNumara: [] };
    // Kesik fişten "Fatura No" ile alınan belge, e-Fatura numarasıyla yeniden gelmiş olabilir
    for (const { kayit: x } of benzer.baskaNumara) {
      detay.push(`Aynı depo, tarih ve tutarda #${x.id} numaralı fatura var (${x.fatura_no}). Biri fişteki numarayla, öbürü e-Fatura numarasıyla kayıtlı; aynı fatura olabilir, belgeleri karşılaştırın.`);
      kurallar.push(kural('KIMLIK_AYNI_NUMARA', 'kritik', detay[detay.length - 1]));
    }
    for (const { kayit: x } of benzer.olasi.filter((a) => a.eksikKimlik)) {
      detay.push(`Aynı numara ve tutar #${x.id} numaralı faturada da var${x.tarih ? ` (${x.tarih})` : ''}; vergi numarası birinde okunamadığı için kesin değil, belgeleri karşılaştırın.`);
      kurallar.push(kural('KIMLIK_AYNI_NUMARA', 'kritik', detay[detay.length - 1]));
    }
    if (bilgi) kurallar.push(kural('KIMLIK_TEDARIKCI_YOK', 'bilgi', bilgi));
    maddeler.push({ kod: 'mukerrer', grup: 'kimlik', seviye: enAgir(kurallar), kurallar, baslik: 'Bu fatura daha önce girilmemiş', sorun_baslik: 'Bu fatura numarası daha önce girilmiş olabilir', sorun: detay.length > 0, detay: kisalt(detay), ...(bilgi ? { bilgi } : {}) });
    // Numarası başka, deposu, günü ve tutarı aynı fatura ayrı bir alış da olabilir: işaretlenince stok beklemez
    if (benzer.farkliNumara.length) {
      const benzerDetay = benzer.farkliNumara.map(({ kayit: x }) => `#${x.id} numaralı fatura (${x.fatura_no}) aynı depodan, aynı tarihte ve aynı tutarda. Belgeleri karşılaştırın; ayrı bir faturaysa işaretleyin.`);
      maddeler.push({
        kod: 'benzer_fatura', grup: 'kimlik', seviye: 'uyari', kurallar: benzerDetay.map((d) => kural('KIMLIK_BENZER_FATURA', 'uyari', d)),
        baslik: 'Aynı depo, tarih ve tutarda başka fatura yok', sorun_baslik: 'Aynı depo, tarih ve tutarda başka fatura var', sorun: true, detay: kisalt(benzerDetay)
      });
    }
  }

  // 4) Kataloga baglanamayan urun var mi? (ada gore oneri)
  {
    // Kendiliğinden bağlanmayan satır "kontrol gerekli"dir: öneriler sıralı (öğrenilmiş, ad + doz + ambalaj, benzer ad);
    // dozu, formu ya da ambalajı farklı ürünler öneriye girmez, gerekçesiyle ayrı listelenir.
    const baglanmamis = kalemler.filter((k) => !k.ilac_id);
    const baglam = { subeId: fatura.sube_id ?? null, ted: tedarikciAnahtari(fatura) };
    const satirlar = baglanmamis.slice(0, 30).map((k) => {
      const a = satirAdaylari(k, baglam);
      return {
        sira: k.sira, urun_adi: k.urun_adi, barkod: k.barkod || null, urun_kodu: k.urun_kodu || null, durum: 'kontrol_gerekli',
        kural_kodu: a.kural_kodu, gerekce: a.gerekce, oneriler: a.oneriler, farkli_adaylar: a.farkli_adaylar
      };
    });
    const detay = baglanmamis.map((k) => `${k.sira}. satır (${k.urun_adi})${k.barkod ? ` · barkod ${k.barkod}` : ' · barkod yok'}: katalogdaki bir ürüne bağlı değil`);
    const kurallar = satirlar.map((s) => kural(s.kural_kodu, 'uyari', `${s.sira}. satır (${s.urun_adi}): ${s.gerekce}`, s.sira));
    if (baglanmamis.length > satirlar.length) kurallar.push(kural('ESL_YOK', 'uyari', `+${baglanmamis.length - satirlar.length} satır daha bağlı değil`));
    maddeler.push({ kod: 'katalog', grup: 'eslesme', seviye: baglanmamis.length ? 'uyari' : 'bilgi', kurallar, baslik: 'Bütün ürünler katalogdaki bir ürüne bağlı', sorun_baslik: 'Katalogdaki bir ürüne bağlı olmayan satır var', sorun: baglanmamis.length > 0, detay: kisalt(detay), satirlar, kalan: Math.max(0, baglanmamis.length - satirlar.length) });
  }

  // 4b) Satırdaki ad barkodun ürünüyle açıkça çelişiyor mu? İşaretlenip onaylanan ad hatırlanır. Stoğa alınmış faturada artık sorulmaz.
  {
    const detay = [];
    const kurallar = [];
    for (const { kalem: k, katalog_ad: katalogAd } of fatura.mal_kabul_id ? [] : adBarkodCeliskileri(fatura, kalemler)) {
      detay.push(`${sira(k, kalemler.indexOf(k))}. satırdaki ad (${k.urun_adi}) ile barkodun ürünü (${katalogAd}) farklı görünüyor. Doğruysa işaretleyin.`);
      kurallar.push(kural('ESL_AD_BARKOD', 'kritik', detay[detay.length - 1], sira(k, kalemler.indexOf(k))));
    }
    if (detay.length) {
      maddeler.push({ kod: 'ad_barkod', grup: 'eslesme', seviye: 'kritik', kurallar, baslik: 'Satır adları barkodların ürünleriyle uyumlu', sorun_baslik: 'Satırdaki ad ile barkodun ürünü farklı görünüyor', sorun: true, detay: kisalt(detay) });
    }
  }

  // 5) Alis fiyati degisen urunler (bilgi; zam varsa satis fiyatina bakilsin)
  {
    const urun = db.prepare('SELECT alis_fiyati FROM ilaclar WHERE id = ?');
    const stokMaliyetleri = faturaSatirMaliyetleri(fatura, kalemler);
    const detay = [];
    const kurallar = [];
    for (const [i, k] of kalemler.entries()) {
      if (fatura.para_birimi !== 'TRY' || !k.ilac_id || !k.miktar) continue;
      const u = urun.get(k.ilac_id);
      // Koli fiyatı kutu fiyatıyla kıyaslanmaz: çarpan bilinmiyorsa karşılaştırma yapılmaz
      const carpan = satirCarpani(fatura, k);
      if (!carpan) continue;
      const koliMaliyeti = stokMaliyetleri[i].birim_maliyet_dahil;
      const yeni = koliMaliyeti === null || carpan === 1 ? koliMaliyeti : koliMaliyeti / carpan;
      if (!u || !(u.alis_fiyati > 0) || yeni === null) continue;
      const degisim = y2(((yeni - u.alis_fiyati) / u.alis_fiyati) * 100);
      if (Math.abs(degisim) < FIYAT_ESIGI) continue;
      const metin = `${k.urun_adi}: alış ${trSayi(u.alis_fiyati)} TL → ${trSayi(yeni)} TL (${degisimMetni(degisim)})`;
      detay.push(metin);
      if (k.ilac_kaynak === 'hafiza' && Math.abs(degisim) >= HAFIZA_FIYAT_ESIGI) {
        kurallar.push(kural('ESL_FIYAT_SUPHELI', 'kritik', `${metin}. Satır öğrenilmiş eşleşmeyle bağlandı; fiyat farkı yanlış ürüne bağlandığını gösterebilir.`, sira(k, i)));
      } else if (Math.abs(degisim) >= KRITIK_FIYAT_ESIGI) {
        kurallar.push(kural('FIYAT_KRITIK', 'kritik', `${metin}. Değişim %${KRITIK_FIYAT_ESIGI} eşiğini aşıyor; birim fiyatı ve eşleşmeyi belgeyle karşılaştırın.`, sira(k, i)));
      } else {
        kurallar.push(kural('FIYAT_DEGISTI', 'uyari', metin, sira(k, i)));
      }
    }
    maddeler.push({ kod: 'fiyat', grup: 'finans', seviye: enAgir(kurallar), kurallar, baslik: 'Alış fiyatı değişen ürün yok', sorun_baslik: 'Alış fiyatı değişen ürün var', sorun: detay.length > 0, detay: kisalt(detay) });
  }

  // 6) Miadi gecmis SKT iceren satirlar (yalnizca gecmis SKT varsa onay listesine eklenir)
  {
    const bugun = yerelGun();
    const detay = [];
    kalemler.forEach((k, i) => {
      if (typeof k.skt === 'string' && gecerliGun(k.skt) && k.skt < bugun) {
        detay.push(`${sira(k, i)}. satır (${k.urun_adi}): SKT ${k.skt} geçmiş görünüyor`);
      }
    });
    if (detay.length) {
      maddeler.push({ kod: 'skt', grup: 'stok', seviye: 'uyari', kurallar: detay.map((d) => kural('SKT_GECMIS', 'uyari', d)), baslik: 'Miadı geçmiş SKT yok', sorun_baslik: 'Miadı geçmiş SKT içeren satır var', sorun: true, detay: kisalt(detay) });
    }
  }

  // 6a) Miadı yakın satırlar: yalnız bilgi verir, onayı engellemez
  {
    const ay = ayOku(fatura.sube_id);
    const detay = [];
    kalemler.forEach((k, i) => {
      if (sktDurumu(k.skt, ay) === 'yakin') detay.push(`${sira(k, i)}. satır (${k.urun_adi}): SKT ${k.skt}, ${ay} aydan az kalmış`);
    });
    if (detay.length) {
      maddeler.push({ kod: 'skt_yakin', grup: 'stok', seviye: 'uyari', kurallar: detay.map((d) => kural('SKT_YAKIN', 'uyari', d)), baslik: 'Miadı yakın ürün yok', bilgi: `Miadı ${ay} aydan yakın ürün var`, sorun: false, detay: kisalt(detay) });
    }
  }

  // 6a) Fatura tarihi çok ileride mi? Taslakta serbesttir; onayda sorulur.
  if (fatura.tarih > yerelGun(FATURA_ILERI_GUN)) {
    const detay = [`Fatura tarihi ${fatura.tarih.split('-').reverse().join('.')}; bugünden ${FATURA_ILERI_GUN} günden daha ileride.`];
    maddeler.push({
      kod: 'tarih', grup: 'belge', seviye: 'uyari', kurallar: detay.map((d) => kural('TARIH_ILERI', 'uyari', d)),
      baslik: 'Fatura tarihi makul', sorun_baslik: 'Fatura tarihi çok ileride', sorun: true, detay
    });
  }

  // 6a) Vade fatura tarihinden önce mi? Borç takvimi yanlış olur; onayda sorulur.
  if ((fatura.belge_turu || fatura.belge_tipi || 'alis') !== 'iade' && gecerliGun(fatura.tarih) && gecerliGun(fatura.vade_tarihi) && fatura.vade_tarihi < fatura.tarih) {
    const [vade, tarih] = [fatura.vade_tarihi, fatura.tarih].map((g) => g.split('-').reverse().join('.'));
    const detay = [`Vade ${vade}, fatura tarihi ${tarih}. İki tarihi belgeyle karşılaştırın.`];
    maddeler.push({
      kod: 'vade', grup: 'belge', seviye: 'uyari', kurallar: detay.map((d) => kural('VADE_ONCE', 'uyari', d)),
      baslik: 'Vade tarihi fatura tarihinden sonra', sorun_baslik: 'Vade tarihi fatura tarihinden önce', sorun: true, detay
    });
  }

  // 6b) Mal fazlası belirsiz mi (XML notu ya da fotoğrafta okunamayan hücre)? MF girilince madde kalkar; MF yoksa eczacı işaretleyerek onaylar.
  {
    const detay = mfBelirsizUyarilari(mfKaydi(fatura), kalemler);
    if (detay.length) {
      maddeler.push({
        kod: 'mf', grup: 'stok', seviye: 'uyari', kurallar: detay.map((d) => kural('MF_BELIRSIZ', 'uyari', d)),
        baslik: 'Mal fazlası (MF) belli', sorun_baslik: 'Mal fazlası (MF) belirsiz satır var', sorun: true, detay: kisalt(detay)
      });
    }
  }

  // 7) Kayitli tedarikci kampanyasina uyum (yalnizca faturanin tarihinde gecerli kampanya varsa eklenir)
  {
    const madde = kampanyaKontrolMaddesi(fatura, kalemler);
    if (madde) {
      const kurallar = madde.detay.map((d) => kural(madde.sorun ? 'KAMPANYA_EKSIK' : 'KAMPANYA_OLASI', madde.sorun ? 'uyari' : 'bilgi', d));
      maddeler.push({ ...madde, grup: 'kampanya', seviye: enAgir(kurallar), kurallar, detay: kisalt(madde.detay) });
    }
  }

  // 8) Tedarikçinin belge dizilimi onaylanmış şablondan farklı mı? (yalnızca yerel okumada imza varsa)
  {
    const k = sablonKarsilastir(fatura);
    if (k && k.durum === 'farkli') {
      const gerekce = 'Tedarikçinin fatura dizilimi değişmiş. Eski sütun eşlemesi bu belgeye uygulanmadı; miktar, MF, iskonto, KDV ve tutar sütunlarını belgeyle karşılaştırın.';
      maddeler.push({
        kod: 'sablon', grup: 'belge', seviye: 'uyari', baslik: 'Belge dizilimi tedarikçinin şablonuyla aynı',
        sorun_baslik: 'Belge dizilimi tedarikçinin önceki şablonundan farklı', sorun: true,
        detay: [...k.farklar, gerekce], kurallar: [kural('SABLON_DEGISTI', 'uyari', `${k.farklar.join('. ')}. ${gerekce}`)],
        sablon: { surum: k.sablon.surum, eski: JSON.parse(k.sablon.sutunlar || '{}'), yeni: { sutunlar: k.imza.sutunlar, no_konum: k.imza.no_konum, toplam_konum: k.imza.toplam_konum } }
      });
    }
  }

  return maddeler;
}

const sira = (k, i) => k.sira || i + 1;
const listeOku = (v) => {
  if (typeof v === 'string') { try { v = JSON.parse(v); } catch { v = null; } }
  return Array.isArray(v) ? v : [];
};
// Faturanın MF şüphesi kaydı: bekleyen uyarılar ve onayda işaretlenmiş olanlar (onay bozulursa şüphe geri gelir)
function mfKaydi(fatura) {
  let onay = fatura.onay_kontrol;
  if (typeof onay === 'string') { try { onay = JSON.parse(onay); } catch { onay = null; } }
  return [...listeOku(fatura.uyarilar), ...listeOku(onay?.mf_belirsiz)];
}
// Uyarı metnindeki MF'si belirsiz satırlar: XML notu ("MF belirsiz"), fotoğraf okuması ("mal fazlası kesin okunamadı") ve
// fotoğrafın çok satırlı toplu uyarısı. Toplu uyarı 900 karakterde kesildiyse sonrası bilinmez: kalan satırlar da sorulur.
function mfSatirlariOku(uyari) {
  const metin = String(uyari);
  const tek = /^(\d+)\. satır \((.*)\): (?:MF belirsiz|[^:]*mal fazlası[^:]* kesin okunamadı)/s.exec(metin);
  if (tek) return [{ sira: Number(tek[1]), ad: tek[2].trim() }];
  const toplu = /^\d+ satırda kesin okunamayan alan boş bırakıldı: (.*)$/s.exec(metin);
  if (!toplu) return [];
  const parcalar = toplu[1].split(/; (?=\d+\. satır \()/);
  const satirlar = parcalar.flatMap((p) => {
    const m = /^(\d+)\. satır \((.*)\): (.*)$/s.exec(p);
    return m && m[3].split(', ').includes('mal fazlası') ? [{ sira: Number(m[1]), ad: m[2].trim() }] : [];
  });
  if (metin.length >= 900) satirlar.push({ sonrasi: Number.parseInt(parcalar.at(-1), 10) || 1 });
  return satirlar;
}
// MF'si belirsiz ve hâlâ girilmemiş satırların dizideki yerleri. Sırası ve adı tutan satır odur; tutmuyorsa aynı adlı
// satırlar, ad da değişmişse (öğrenilmiş ad) o sıradaki satır.
function mfBelirsizSatirlar(uyarilar, kalemler) {
  const adi = (k) => String(k.urun_adi || '').trim();
  const yerler = new Set();
  for (const u of listeOku(uyarilar)) {
    for (const { sira: no, ad, sonrasi } of mfSatirlariOku(u)) {
      if (sonrasi) { kalemler.forEach((k, i) => { if (sira(k, i) >= sonrasi) yerler.add(i); }); continue; }
      const yer = kalemler.findIndex((k, i) => sira(k, i) === no);
      const adlilar = kalemler.flatMap((k, i) => (adi(k) === ad ? [i] : []));
      for (const i of yer >= 0 && (!adlilar.length || adlilar.includes(yer)) ? [yer] : adlilar) yerler.add(i);
    }
  }
  return [...yerler].filter((i) => !(Number(kalemler[i].mf) > 0)).sort((a, b) => a - b);
}
const mfUyarisi = (k, i) => `${sira(k, i)}. satır (${k.urun_adi}): MF belirsiz; mal fazlasını elle girin.`;
const mfBelirsizUyarilari = (uyarilar, kalemler) => mfBelirsizSatirlar(uyarilar, kalemler).map((i) => mfUyarisi(kalemler[i], i));
// Düzeltme kaydında şüphe satır kimliğiyle taşınır: sıra, ad ya da aynı adlı başka satır onu kaybettirmez.
// Kimliksiz gelen satır adıyla eşlenir. MF yazılan (0 dâhil) ve silinen satırın şüphesi kapanır.
function mfUyarilariniTasi(uyarilar, eski, yeni) {
  const kimlikler = new Set(yeni.map((k) => Number(k.id)).filter(Boolean));
  const idler = new Set(), adlar = new Set();
  for (const i of mfBelirsizSatirlar(uyarilar, eski)) {
    if (kimlikler.has(Number(eski[i].id))) idler.add(Number(eski[i].id));
    else adlar.add(String(eski[i].urun_adi || '').trim());
  }
  const yazilmadi = (k) => k.mf === null || k.mf === undefined || String(k.mf).trim() === '';
  return yeni.flatMap((k, i) => (yazilmadi(k) && (Number(k.id) ? idler.has(Number(k.id)) : adlar.has(String(k.urun_adi || '').trim()))
    ? [mfUyarisi({ urun_adi: String(k.urun_adi || '').trim() }, i)] : []));
}

// Onay isteginde: sorunlu her madde isaretlenmis olmali. Eksik olanlarin kodlarini dondurur.
function isaretsizSorunlar(maddeler, isaretlenen) {
  const set = new Set(Array.isArray(isaretlenen) ? isaretlenen.filter((x) => typeof x === 'string') : []);
  return maddeler.filter((m) => m.sorun && !set.has(m.kod)).map((m) => m.kod);
}

// Finans, kimlik, eşleşme, teslim, kampanya ve belge uyarılarını tek, kural kodlu ve gerekçeli listede birleştirir.
// onay_gerekli: kuralın maddesi onaydan önce işaretlenmelidir. Teslim ve olası tekrar bilgileri onayı engellemez;
// kesin tekrar ve sorunlu maddeler engeller (isaretsizSorunlar).
// ekler: { olasiAdaylar: [{ id, fatura_no, tarih }], kalemler, teslimler: Map(kalem_id -> { teslim: { adet, mf } }) }
function birlesikKurallar(maddeler, { olasiAdaylar = [], kalemler = [], teslimler = null } = {}) {
  const liste = [];
  for (const m of maddeler) {
    for (const k of m.kurallar || []) liste.push({ ...k, grup: m.grup, madde: m.kod, onay_gerekli: Boolean(m.sorun) });
  }
  for (const a of olasiAdaylar) {
    liste.push({
      kod: 'KIMLIK_OLASI_TEKRAR', grup: 'kimlik', seviye: 'uyari', madde: null, onay_gerekli: false,
      gerekce: `#${a.id} numaralı belge${a.fatura_no ? ` (${a.fatura_no})` : ''} bu belgeyle aynı olabilir; karşılaştırıp ilişkilendirin ya da ayrı tutun.`
    });
  }
  if (teslimler) {
    const toplam = [...teslimler.values()].reduce((t, x) => t + (x.teslim ? x.teslim.adet + x.teslim.mf : 0), 0);
    for (const k of toplam > 0 ? kalemler : []) {
      const t = teslimler.get(k.id)?.teslim;
      if (!t) continue;
      const carpan = teslimler.get(k.id).koli_carpani || 1;
      const beklenen = { adet: Math.round((Number(k.miktar) || 0) * carpan), mf: Math.round((Number(k.mf) || 0) * carpan) };
      for (const [alan, ad] of [['adet', 'ücretli'], ['mf', 'bedelsiz (MF)']]) {
        const fark = beklenen[alan] - t[alan];
        if (!fark) continue;
        liste.push({
          kod: fark > 0 ? (alan === 'mf' ? 'TESLIM_MF_EKSIK' : 'TESLIM_EKSIK') : 'TESLIM_FAZLA', grup: 'teslim', seviye: 'uyari',
          madde: null, onay_gerekli: false, satir: k.sira,
          gerekce: `${k.sira}. satır (${k.urun_adi}): ${ad} beklenen ${beklenen[alan]}, teslim alınan ${t[alan]} (${fark > 0 ? `${fark} eksik` : `${-fark} fazla`}).`
        });
      }
    }
  }
  return liste.sort((a, b) => SEVIYE_SIRASI[a.seviye] - SEVIYE_SIRASI[b.seviye]);
}

module.exports = { elleTutarsizSatir, mfKaydi, mfBelirsizSatirlar, mfUyarilariniTasi, kontrolListesi, isaretsizSorunlar, birlesikKurallar, adaGoreOneri, GECERLI_KDV, KRITIK_FIYAT_ESIGI };
