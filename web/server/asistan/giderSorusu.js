// "En büyük giderimiz ne" ve "gider geçen aya göre arttı mı": soruyu çözer, yalnız şubenin gider kayıtlarından yanıtlar.
// Dönem ya da tür kesin anlaşılmazsa ay toplamı onun yerine söylenmez; sorunun nasıl yazılacağı gösterilir.
const { db } = require('../db');
const { yerelGun } = require('../zaman');
const { tl } = require('./genisOkuma');
const { AYLAR, AYLAR_TR, duz, gunEkle, trGun } = require('./dil');

const TUR_ADI = { kira: 'Kira', fatura: 'Fatura', maas: 'Maaş', vergi: 'Vergi', tedarik: 'Tedarik', diger: 'Diğer' };
const GIDER = /\b(?:gider(?!me|il|ek|ici|ken)|masraf|harca(?!yan|nan))\w*|\ben (?:cok|az) (?:neye|nereye) .*\b(?:para|ode)\w*|\bpara\w* .*\ben (?:cok|az) (?:neye|nereye)\b/;
// Müşterinin, personelin, firmanın ya da satışın sorusu gider kaydından yanıtlanmaz; "neden arttı" ayrı karta gider.
const BASKA = /\b(?:firma|depo|tedarikci|musteri|hasta|kim|personel|calisan|sube|urun|ilac|siparis|ciro|gelir|alis|satis|kazan|butce)\w*|\bsat(?:an|ti|il)\w*|\bkar(?:i|im|imiz|a)?\b|\bharca(?:di|mis|r|yor)(?:lar)?\b|\b(?:sabit|degisken|onay\w*|nasil|neden|niye|nicin|sebep\w*|sebeb\w*)\b/;
const EN_BUYUK = /\ben (?:cok|buyuk|yuksek|fazla|pahali|kabarik)\w*/;
const EN_KUCUK = /\ben (?:az|kucuk|dusuk|ucuz)\w*/;
const DEGISTI = /\b(?:art(?:ti|mis|iyor|is|an)|azal(?!t)|dus(?:tu|mus|uyor)|yuksel(?!t)|cogal|degis(?:ti|mis|im))\w*|\bdaha (?:mi )?(?:cok|fazla|az|yuksek|dusuk)\b/;
const KIYAS = /\b(?:gore|kiyas\w*|karsilastir\w*|fark\w*|nazaran|oranla)\b/;

const iki = (n) => String(n).padStart(2, '0');
const aySonu = (y, a) => iki(new Date(Date.UTC(y, a + 1, 0)).getUTCDate());
// Ay sıra numarasıyla tutulur (yıl * 12 + ay): önceki ay bir eksiğidir.
const ayDonemi = (sira) => {
  const [y, a] = [Math.floor(sira / 12), sira % 12];
  return { tip: 'ay', sira, bas: `${y}-${iki(a + 1)}-01`, son: `${y}-${iki(a + 1)}-${aySonu(y, a)}`, ad: `${AYLAR_TR[a]} ${y}` };
};
function birimDonemi(tip, k) {
  const n = yerelGun();
  const [y, a] = n.split('-').map(Number);
  if (tip === 'ay') return ayDonemi(y * 12 + a - 1 + k);
  if (tip === 'yil') return { tip, sira: y + k, bas: `${y + k}-01-01`, son: `${y + k}-12-31`, ad: String(y + k) };
  if (tip === 'gun') { const g = gunEkle(n, k); return { tip, sira: k, bas: g, son: g, ad: trGun(g) }; }
  const bas = gunEkle(n, -((new Date(`${n}T00:00:00Z`).getUTCDay() + 6) % 7) + 7 * k);
  return { tip, sira: k, bas, son: gunEkle(bas, 6), ad: k === 0 ? 'Bu hafta' : k === -1 ? 'Geçen hafta' : `${trGun(bas)} haftası` };
}
const onceki = (d, k = -1) => (d.tip === 'ay' ? ayDonemi(d.sira + k) : birimDonemi(d.tip, d.tip === 'yil' ? d.sira + k - Number(yerelGun().slice(0, 4)) : d.sira + k));

const DONEM_SOZU = new RegExp([
  '(?<ayni>(?:gecen|onceki) (?:yil|sene)[a-z]* (?:bu|ayni) (?:ay|donem)[a-z]*)',
  '(?<gy>(?:gecen|onceki) (?:yil|sene)[a-z]* )?(?<ay>' + AYLAR.join('|') + ')(?<ek>[a-z]{0,6})(?: ayi[a-z]*)?(?: (?<yil>20\\d\\d)[a-z]{0,3})?',
  '(?<hangi>bu|gecen|gectigimiz|(?:bir )?onceki|(?:bir )?evvelki) (?<birim>ay|hafta|yil|sene)[a-z]*',
  '(?<gun>bugun|dun)[a-z]{0,3}',
].map((x) => `\\b${x}\\b`).join('|').replaceAll('\\b(?<gy>', '(?<![a-z\\d])(?<gy>'), 'g');

// Cümledeki dönem sözleri. taban: karşılaştırılan eski dönem ("geçen aya göre", "ekimden").
function donemSozleri(d) {
  const [y, a] = yerelGun().split('-').map(Number);
  const sozler = [...d.matchAll(DONEM_SOZU)].map((m) => {
    const g = m.groups;
    let donem;
    let goreli = false;
    if (g.ayni) donem = ayDonemi((y - 1) * 12 + a - 1);
    else if (g.ay) {
      const i = AYLAR.indexOf(g.ay);
      donem = ayDonemi((g.yil ? Number(g.yil) : g.gy ? y - 1 : i <= a - 1 ? y : y - 1) * 12 + i);
    } else if (g.gun) donem = birimDonemi('gun', g.gun === 'dun' ? -1 : 0);
    else {
      goreli = /onceki|evvelki/.test(g.hangi);
      donem = birimDonemi(g.birim === 'sene' ? 'yil' : g.birim, g.hangi === 'bu' ? 0 : -1);
    }
    const sonra = d.slice(m.index + m[0].length);
    return { soz: m[0], donem, goreli, taban: /^ (?:gore|kiyasla|nazaran|oranla)\b/.test(sonra) || /[dt][ae]n$/.test(m[0]) };
  });
  // "Geçen ay gider önceki aya göre": önceki, ötekinin bir öncesidir.
  const [goreli] = sozler.filter((s) => s.goreli);
  const oteki = goreli && sozler.find((s) => s !== goreli);
  if (oteki?.donem.tip === goreli?.donem.tip && oteki) goreli.donem = onceki(oteki.donem);
  return sozler;
}

function kiyasCoz(d) {
  const sozler = donemSozleri(d);
  const kalan = sozler.reduce((s, x) => s.replace(x.soz, ' '), d);
  let [simdi, taban] = [];
  if (!sozler.length) [simdi, taban] = [birimDonemi('ay', 0), birimDonemi('ay', -1)];
  else if (sozler.length === 1) {
    const [{ donem, taban: eski }] = sozler;
    if (!eski) [simdi, taban] = [donem, onceki(donem)];
    else [simdi, taban] = [birimDonemi(donem.tip, 0), donem];
  } else if (sozler.length === 2) {
    const [a, b] = sozler;
    if (a.taban !== b.taban) [simdi, taban] = a.taban ? [b.donem, a.donem] : [a.donem, b.donem];
    else [simdi, taban] = a.donem.bas > b.donem.bas ? [a.donem, b.donem] : [b.donem, a.donem];
  }
  // "Bu ay gider geçen yıla göre": geçen yılın aynı ayı.
  if (simdi?.tip === 'ay' && taban.tip === 'yil' && taban.sira === Math.floor(simdi.sira / 12) - 1) taban = ayDonemi(simdi.sira - 12);
  if (!simdi || simdi.tip !== taban.tip || simdi.bas === taban.bas || simdi.bas > yerelGun() || taban.bas > yerelGun()) return { kalan };
  return { simdi, taban, kalan };
}

const SIRA_SOZU = /\b(?:en|cok|buyuk\w*|yuksek\w*|fazla\w*|pahali\w*|kabarik\w*|az|kucuk\w*|dusuk\w*|ucuz\w*|neye|nereye|neyin|neyden|hangisi\w*|kalem\w*|tur\w*|kategori\w*|sey\w*|ilk|git\w*|gid\w*|cik\w*|oldu\w*|nedir|neydi|neymis|biri|tek|tekil|\d{1,2})\b/g;
const KIYAS_SOZU = /\b(?:gore|kiyas\w*|karsilastir\w*|fark\w*|nazaran|oranla|art\w*|azal\w*|dus\w*|yuksel\w*|cogal\w*|degis\w*|daha|cok|fazla|az|yuksek|dusuk|m[iu](?:s[iu]n(?:[iu]z)?)?|yoksa|arasi\w*|arasinda\w*|yuzde|hic|nedir|ay\w{0,4}|hafta\w{0,4}|yil\w{0,4})\b/g;
const KAYIT_SOZU = /\b(?:kay(?:[iu]t|d)\w*|say[iu]s[iu]\w*|kez|son|yeni|neydi|goster\w*|m[iu](?:s[iu]n(?:[iu]z)?)?)\b/g;

// kalani: dönem ve soru sözlerini çıkarır (okumaAnla.js); turu: kalan söz bir gider türüyse kökünü verir.
function giderSorusu(d, donem, { kalani, turu }) {
  if (!GIDER.test(d) || BASKA.test(d)) return null;
  if (/\bson gunler\w*\b/.test(d)) return { yanit: 'Hangi dönemi soruyorsunuz? Örneğin “son 7 gün” ya da “bu ay” yazın.', sayfa: 'giderler' };
  // Döneme ait “son” çıkarılmıştır; kalan “son” kaydı, çoğulu son 10 kaydı sorar.
  const son = /\b(?:son|en yeni)\b/.test(donem?.kalan ?? d);
  const liste = son && /\b(?:giderler|masraflar)\w*\b/.test(d);
  // “Kaç oldu / kaç bin / kaç liralık” tutardır; yalnız kayıt soran adlar sayılır.
  const sayim = /\bkac (?:(?:tane|adet) )?(?:gider\w*|masraf\w*|kay(?:it|d)\w*|kez)\b/.test(d);
  if (son || sayim) {
    const kalan = kalani((donem?.kalan ?? d).replace(KAYIT_SOZU, ' '));
    const soz = kalan && turu(kalan);
    if ((kalan && !soz) || donem?.ileri) return { yanit: 'Hangi gider kayıtlarını sorduğunuzu anlayamadım. Dönemi ve isterseniz gider türünü yazın.', sayfa: 'giderler' };
    const n = yerelGun();
    return { giderAra: { son, liste, sayim, soz, baslangic: donem?.baslangic ?? (son ? '0001-01-01' : `${n.slice(0, 8)}01`), bitis: donem?.bitis && donem.bitis < n ? donem.bitis : n, etiket: donem?.etiket ?? (son ? 'Tüm kayıtlar' : 'Bu ay') } };
  }
  const az = EN_KUCUK.test(d);
  if (az || EN_BUYUK.test(d)) {
    const kalan = kalani((donem?.kalan ?? d).replace(SIRA_SOZU, ' ').replace(/\s+/g, ' ').trim());
    const soz = kalan && turu(kalan);
    if ((kalan && !soz) || donem?.ileri) return { yanit: 'Giderleri bu biçimde sıralayamıyorum; ayın toplamını onun yerine söylemiyorum. Dönemi ve isterseniz türünü yazın, örneğin “bu ay en büyük gider” ya da “geçen ay en büyük kargo gideri”.', sayfa: 'giderler' };
    const n = yerelGun();
    return { enBuyukGider: { az, soz, baslangic: donem?.baslangic ?? `${n.slice(0, 8)}01`, bitis: donem?.bitis ?? n, etiket: donem?.etiket ?? 'Bu ay', adet: Number(/\ben \w+ (\d{1,2})\b/.exec(d)?.[1]) || 10 } };
  }
  const degisti = DEGISTI.test(d);
  if (!degisti && !(KIYAS.test(d) && donemSozleri(d).length)) return null;
  const { simdi, taban, kalan: ham } = kiyasCoz(d);
  const kalan = kalani(ham.replace(KIYAS_SOZU, ' ').replace(/\s+/g, ' ').trim());
  const soz = kalan && turu(kalan);
  if (kalan && !soz && !degisti) return null;
  if (!simdi || (kalan && !soz)) return { yanit: 'Hangi iki dönemin giderini karşılaştıracağımı anlayamadım; tek dönemin toplamını onun yerine söylemiyorum. Örneğin “gider geçen aya göre arttı mı” ya da “kasım gideri ekime göre arttı mı” yazın.', sayfa: 'giderler' };
  return { giderKiyasi: { simdi, taban, soz } };
}

const turUyar = (r, soz) => !soz || duz(`${r.kategori} ${r.alt_kategori ?? ''} ${r.aciklama ?? ''}`).split(/[^a-z]+/).some((k) => (soz === 'su' ? /^su(?:y\w*)?$/.test(k) : k.startsWith(soz)));
const oku = (subeId, bas, son, soz) => db.prepare('SELECT tarih, kategori, alt_kategori, aciklama, tutar FROM giderler WHERE sube_id = ? AND tarih BETWEEN ? AND ? ORDER BY tarih DESC, id DESC').all(subeId, bas, son).filter((r) => turUyar(r, soz));
const kurus = (satirlar) => satirlar.reduce((t, r) => t + Math.round(r.tutar * 100), 0);
const turAdi = (k) => TUR_ADI[k] ?? k;
const gunSonrasi = (subeId, son, soz) => {
  const adet = oku(subeId, gunEkle(yerelGun(), 1), son, soz).length;
  return adet ? `Bugünden sonraki güne yazılmış ${adet} gider hesaba girmedi.` : '';
};
const KAYNAK = 'Yalnız Giderler ekranındaki kayıtlara bakıldı.';

function enBuyukYaniti(user, { az, soz, baslangic, bitis, etiket, adet }) {
  const satirlar = oku(user.sube_id, baslangic, bitis, soz).sort((a, b) => (az ? a.tutar - b.tutar : b.tutar - a.tutar));
  const baslik = `${az ? 'En küçük' : 'En büyük'} gider${soz ? ` (adında “${soz}” geçenler)` : ''} · ${etiket}`;
  const not = etiket === 'Bu ay' ? gunSonrasi(user.sube_id, birimDonemi('ay', 0).son, soz) : '';
  if (!satirlar.length) return { yanit: [baslik, 'Kayıt yok.', not, KAYNAK].filter(Boolean).join('\n'), sayfa: 'giderler' };
  const [ilk] = satirlar;
  const ayni = satirlar.filter((r) => r.tutar === ilk.tutar).length - 1;
  const turler = [...Map.groupBy(satirlar, (r) => r.kategori)].map(([k, liste]) => ({ k, adet: liste.length, t: kurus(liste) })).sort((a, b) => (az ? a.t - b.t : b.t - a.t));
  const esit = turler.filter((x) => x.t === turler[0].t);
  return { yanit: [baslik,
    `${az ? 'En küçük' : 'En büyük'} kayıt: ${ilk.aciklama || turAdi(ilk.kategori)}, ${tl(ilk.tutar)} (${trGun(ilk.tarih)}).${ayni ? ` Aynı tutarda ${ayni} kayıt daha var.` : ''}`,
    !soz && `En ${az ? 'az' : 'çok'} harcanan tür: ${esit.map((x) => turAdi(x.k)).join(', ')}, ${tl(turler[0].t / 100)}${esit.length > 1 ? ' (eşit)' : ` (${turler[0].adet} kayıt)`}.`,
    `Dönemin toplamı: ${tl(kurus(satirlar) / 100)}, ${satirlar.length} kayıt.`, not, KAYNAK].filter(Boolean).join('\n'),
  tablo: { basliklar: ['Tarih', 'Tür', 'Açıklama', 'Tutar'], satirlar: satirlar.slice(0, Math.min(25, Math.max(1, adet))).map((r) => [trGun(r.tarih), turAdi(r.kategori), r.aciklama || '—', tl(r.tutar)]) }, sayfa: 'giderler' };
}

function kiyasYaniti(user, { simdi, taban, soz }) {
  const bugun = yerelGun();
  // Bitmemiş dönem, eski dönemin aynı gününe kadar olan bölümüyle karşılaştırılır; tam ay ile yarım ay yan yana konmaz.
  const yarim = [simdi, taban].find((x) => x.son >= bugun);
  const gecenGun = yarim && Math.round((Date.parse(bugun) - Date.parse(yarim.bas)) / 86_400_000);
  const kes = (x) => {
    if (!yarim || x.tip === 'gun') return x.son;
    if (x === yarim) return bugun;
    // Yılda aynı takvim günü alınır (29 Şubat kaydırmasın); kısa ayda ayın sonu aşılmaz.
    const son = x.tip === 'yil' ? `${x.bas.slice(0, 4)}${bugun.slice(4) === '-02-29' ? '-02-28' : bugun.slice(4)}` : gunEkle(x.bas, gecenGun);
    return son < x.son ? son : x.son;
  };
  const [a, b] = [simdi, taban].map((x) => {
    const son = kes(x);
    const satirlar = oku(user.sube_id, x.bas, son, soz);
    return { ...x, bitis: son, t: kurus(satirlar), adet: satirlar.length, tam: son < x.son && x !== yarim ? kurus(oku(user.sube_id, x.bas, x.son, soz)) : null };
  });
  const aralik = (x) => (x.bas === x.bitis ? trGun(x.bas) : `${trGun(x.bas)} – ${trGun(x.bitis)}`);
  const satir = (x) => `${x.ad}${x.tip === 'gun' ? '' : ` (${aralik(x)})`}: ${x.adet ? `${tl(x.t / 100)}, ${x.adet} kayıt` : 'kayıt yok'}.`;
  const fark = a.t - b.t;
  const bos = [a, b].filter((x) => !x.adet);
  const sonuc = bos.length ? `${bos.length === 2 ? 'İki dönemde de' : `${bos[0].ad} döneminde`} kayıt olmadığı için arttı ya da azaldı diyemem.`
    : fark === 0 ? 'Gider değişmedi; iki dönem eşit.'
      : `Gider ${fark > 0 ? 'arttı' : 'azaldı'}. Fark: ${tl(Math.abs(fark) / 100)} (%${(Math.abs(fark) / b.t * 100).toLocaleString('tr-TR', { maximumFractionDigits: 1 })}).`;
  const not = yarim && (yarim.tip === 'gun' ? 'Bugün henüz bitmedi; sonuç gün sonuna kadar değişebilir.'
    : `${yarim.ad} henüz bitmedi; iki dönemin de aynı güne kadar olan bölümü karşılaştırıldı.${[a, b].map((x) => (x.tam === null ? '' : ` ${x.ad} döneminin tamamı: ${tl(x.tam / 100)}.`)).join('')}`);
  return { yanit: [`Gider karşılaştırması${soz ? ` (adında “${soz}” geçenler)` : ''} · ${a.ad} ve ${b.ad}`, sonuc, satir(a), satir(b), not, yarim && gunSonrasi(user.sube_id, yarim.son, soz), KAYNAK].filter(Boolean).join('\n'), sayfa: 'giderler' };
}

module.exports = { giderSorusu, enBuyukYaniti, kiyasYaniti, turUyar };
