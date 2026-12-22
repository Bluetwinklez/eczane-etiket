// Medula fatura, ek fatura, kesinti, reçete listesi ve emekli katılım sayfalarını tanıyan saf ayrıştırıcı.
// Girdi: { baslik, alanlar: [{ etiket, deger }], tablolar: [{ baslik?, satirlar: [[...]] }] } (tarayıcı düğmesi, yapıştırılan metin,
// kaydedilmiş sayfa, Excel/CSV ya da PDF'ten gelir). Gerçek sayfa örneği olmadan yazıldı: bu yüzden hiçbir tutar tahmin edilmez,
// her değer hangi başlıktan okunduğunu taşır, tanınmayan sütun kullanıcıya sorulur ve satırlar toplamla karşılaştırılır.
const crypto = require('node:crypto');
const { trFold, tarihCoz } = require('./bankaEkstre');
const { guvenliBaslik } = require('./medulaSozluk');

const SINIR = { tablo: 40, satir: 5000, sutun: 60, hucre: 300, alan: 200, toplamHucre: 100000 };
const katla = (s) => trFold(String(s ?? '')).replace(/[^a-z0-9]+/g, ' ').trim();

// ---- Kişisel veri: hasta, hekim ve kimlik sütunları okunmadan atılır, 11 haneli sayılar gizlenir ----
const KISISEL_BASLIK = /\b(hasta|sigortali|hak sahibi|ad|adi|soyad|soyadi|isim|unvan|tc|tckn|t c|kimlik|dogum|telefon|tel|gsm|adres|yakinlik|karne|doktor|hekim|tabip|eposta|e posta|mail|sifre|parola|kullanici)\b/;
const kisiselBaslik = (b) => KISISEL_BASLIK.test(katla(b));
const temizle = (s) => String(s ?? '').slice(0, 2000).normalize('NFKC').replace(/[\p{Cc}\p{Cf}]+/gu, ' ')
  .replace(/(?<!\d)\d{11}(?!\d)/g, '***********')
  // Açıklama içinde geçen hasta adı: "Hasta: AYŞE ...", "hasta adı ...", "hasta Ayşe Yılmaz"
  .replace(/(hasta(?:n[ıi]n)?(?:\s+ad[ıi](?:\s+soyad[ıi])?)?\s*[:-]\s*|hasta\s+ad[ıi](?:\s+soyad[ıi])?\s+)\p{L}+(?:\s+\p{L}+){0,3}/giu, '$1***')
  .replace(/([Hh]asta\s+)(?!Kat[ıi]l|Pay|Rapor)\p{Lu}\p{Ll}+(?:\s+\p{Lu}\p{Ll}+){1,3}/gu, '$1***')
  .replace(/\s+/g, ' ').trim().slice(0, SINIR.hucre);

// ---- Sayı: Türkçe biçim esastır. Emin olunamayan metin null döner ----
function tutarCoz(ham) {
  let s = String(ham ?? '').replace(/[\s\u00a0]|TL|TRY|₺/gi, '').replace(/[−–]/g, '-');
  if (!s) return null;
  let eksi = false;
  if (/^\(.+\)$/.test(s)) { eksi = true; s = s.slice(1, -1); }
  if (/^[+-]/.test(s)) { if (s[0] === '-') { if (eksi) return null; eksi = true; } s = s.slice(1); }
  else if (s.endsWith('-')) { if (eksi) return null; eksi = true; s = s.slice(0, -1); }
  let tam;
  let kesir;
  let m;
  if ((m = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/.exec(s))) { tam = m[1].replace(/\./g, ''); kesir = m[2] || ''; }
  else if ((m = /^(\d{1,3}(?:,\d{3})+|\d+)\.(\d{1,2})$/.exec(s))) { tam = m[1].replace(/,/g, ''); kesir = m[2]; }
  else return null;
  const n = Number(tam) * 100 + Number(kesir.padEnd(2, '0'));
  if (!Number.isSafeInteger(n) || n > 1e11) return null;
  return eksi && n !== 0 ? -n : n;
}
const AYLAR = ['ocak', 'subat', 'mart', 'nisan', 'mayis', 'haziran', 'temmuz', 'agustos', 'eylul', 'ekim', 'kasim', 'aralik'];
function donemCoz(ham) {
  const s = katla(ham);
  let m;
  let y;
  let a;
  if ((m = /^(20\d{2}) ?(0?[1-9]|1[0-2])$/.exec(s))) [y, a] = [m[1], m[2]];
  else if ((m = /^(0?[1-9]|1[0-2]) (20\d{2})$/.exec(s))) [y, a] = [m[2], m[1]];
  else if ((m = /^(?:(20\d{2}) )?([a-z]+)(?: (20\d{2}))?$/.exec(s)) && AYLAR.includes(m[2]) && Boolean(m[1]) !== Boolean(m[3])) [y, a] = [m[1] || m[3], AYLAR.indexOf(m[2]) + 1];
  else return null;
  return `${y}-${String(a).padStart(2, '0')}`;
}
function sayiCoz(ham) {
  const s = String(ham ?? '').trim();
  return /^(\d{1,3}(\.\d{3})+|\d{1,7})$/.test(s) ? Number(s.replace(/\./g, '')) : null;
}
function grupCoz(ham, gruplar) {
  const s = katla(ham).replace(/\b(grubu|grup|fatura|faturasi|recete|receteleri)\b/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return null;
  const adi = (g) => katla(g.ad).replace(/\b(grubu|grup)\b/g, '').trim();
  const tam = gruplar.find((g) => katla(g.kod) === s || adi(g) === s);
  if (tam) return tam.kod;
  const ozel = [['yurtdisi', /yurt ?disi/], ['tibbi', /tibbi malzeme/], ['kan', /kan urun/]].find(([kod, k]) => k.test(s) && gruplar.some((g) => g.kod === kod));
  return ozel ? ozel[0] : null;
}
const kodCoz = (ham) => (/^[\p{L}\p{N}][\p{L}\p{N} ./_-]{0,49}$/u.test(ham) && /\d/.test(ham) ? ham : null);
function kesintiTuruCoz(ham) {
  const s = katla(ham);
  if (/icra/.test(s)) return 'icra';
  if (/avans/.test(s)) return 'avans';
  if (/prim|vergi/.test(s)) return 'prim_vergi';
  if (/recete/.test(s)) return 'recete';
  return 'diger';
}

// ---- Alan sözlüğü. "Fatura tutarı", "toplam" gibi iki anlama gelen başlıklar bilerek yoktur; kullanıcıya sorulur ----
const ORTAK = {
  donem: ['donem', 'fatura donemi', 'donemi', 'donem bilgisi'], grup: ['grup', 'fatura grubu', 'recete grubu', 'grubu', 'grup adi', 'fatura turu'],
  dokum_no: ['dokum no', 'dokum numarasi', 'evrak no', 'evrak numarasi', 'dokum evrak no', 'evrak ref no', 'dokum ref no'],
  efatura_no: ['e fatura no', 'efatura no', 'fatura no', 'fatura numarasi', 'e fatura numarasi'], recete_sayisi: ['recete sayisi', 'recete adedi', 'recete adet'],
  fatura_tarihi: ['fatura tarihi'], teslim_tarihi: ['teslim tarihi', 'fatura teslim tarihi']
};
const ALANLAR = {
  fatura: { ...ORTAK,
    brut: ['brut tutar', 'brut', 'recete toplami', 'recete tutari toplami', 'recete toplam tutari'], indirim: ['eczane indirim tutari', 'eczane indirimi', 'indirim tutari', 'indirim'],
    katilim: ['katilim payi', 'katilim payi tutari', 'hasta katilim payi', 'ilac katilim payi'], hizmet: ['eczane hizmet bedeli', 'hizmet bedeli', 'recete hizmet bedeli'],
    kdv: ['kdv', 'kdv tutari'], odenecek: ['odenecek tutar', 'odenecek', 'odenmesi gereken tutar', 'odenecek fatura tutari', 'kurum odeyecek'],
    odenen: ['odenen tutar', 'odenen', 'odenmis tutar'], kesinti: ['kesinti tutari', 'kesinti', 'toplam kesinti', 'kesinti toplami'] },
  ek: { ...ORTAK, indirim: ['eczane indirim tutari', 'eczane indirimi', 'indirim tutari'], hizmet: ['eczane hizmet bedeli', 'hizmet bedeli'], kdv: ['kdv', 'kdv tutari'],
    odenecek: ['odenecek tutar', 'odenecek', 'ek fatura toplami', 'ek fatura tutari'] },
  kesinti: { donem: ORTAK.donem, grup: ORTAK.grup, dokum_no: ORTAK.dokum_no, kesinti_turu: ['kesinti turu', 'kesinti tipi', 'tur', 'turu'], neden: ['aciklama', 'kesinti nedeni', 'kesinti aciklamasi', 'neden', 'gerekce', 'kesinti gerekcesi'],
    tutar: ['kesinti tutari', 'kesinti', 'kesilen tutar'], tarih: ['kesinti tarihi', 'tarih', 'islem tarihi'], recete_no: ['recete no', 'recete numarasi', 'e recete no'] },
  detay: { donem: ORTAK.donem, grup: ORTAK.grup, dokum_no: ORTAK.dokum_no, recete_no: ['recete no', 'recete numarasi', 'e recete no'], recete_tutari: ['recete tutari', 'odenecek tutar', 'tutar'] },
  emekli: { donem: ORTAK.donem, gereken: ['yatirilmasi gereken katilim payi tutari', 'yatirilmasi gereken katilim payi', 'yatirilmasi gereken tutar'], yatirilan: ['yatirilan katilim payi tutari', 'yatirilan katilim payi', 'yatirilan tutar'] }
};
const PARA = new Set(['brut', 'indirim', 'katilim', 'hizmet', 'kdv', 'odenecek', 'odenen', 'kesinti', 'tutar', 'recete_tutari', 'gereken', 'yatirilan']);
const EKSI_OLABILIR = new Set(['ek:indirim', 'ek:hizmet', 'ek:odenecek', 'ek:kdv']);
const ZORUNLU = { fatura: ['donem', 'grup', 'odenecek'], ek: ['donem', 'grup'], kesinti: ['tutar', 'tarih'], detay: ['recete_no'], emekli: ['donem', 'gereken'] };
const SAYFA_ADLARI = { fatura: 'Fatura listesi', ek: 'Ek fatura', kesinti: 'Kesinti listesi', detay: 'Fatura reçete listesi', emekli: 'Emekli ilaç katılım payı' };
const ALAN_ADLARI = { donem: 'Dönem', grup: 'Grup', dokum_no: 'Döküm / evrak no', efatura_no: 'e-Fatura no', recete_sayisi: 'Reçete sayısı', fatura_tarihi: 'Fatura tarihi', teslim_tarihi: 'Teslim tarihi',
  brut: 'Reçete toplamı', indirim: 'Eczane indirimi', katilim: 'Katılım payı', hizmet: 'Hizmet bedeli', kdv: 'KDV', odenecek: 'Ödenecek', odenen: 'Ödenen', kesinti: 'Kesinti', kesinti_turu: 'Kesinti türü', neden: 'Neden',
  tutar: 'Kesinti tutarı', tarih: 'Kesinti tarihi', recete_no: 'Reçete no', recete_tutari: 'Reçete tutarı', gereken: 'Yatırılması gereken', yatirilan: 'Yatırılan' };

// Önce birebir, sonra en uzun içeren ad. Aynı uzunlukta iki alan uyarsa karar verilmez.
function alanBul(baslik, tur) {
  const b = katla(baslik);
  if (!b) return null;
  const sozluk = Object.entries(ALANLAR[tur]);
  const tam = sozluk.find(([, adlar]) => adlar.includes(b));
  if (tam) return tam[0];
  const icerenler = sozluk.flatMap(([alan, adlar]) => adlar.filter((ad) => ad.includes(' ') && ` ${b} `.includes(` ${ad} `)).map((ad) => [alan, ad.length])).sort((x, y) => y[1] - x[1]);
  if (!icerenler.length || icerenler.some(([alan, u]) => u === icerenler[0][1] && alan !== icerenler[0][0])) return null;
  return icerenler[0][0];
}

// ---- Sayfalama: "1-50 / 312", "312 kayıttan 1 - 50 arası", "Toplam 312 kayıt" ----
function sayfalamaTemizle(s) {
  const tam = (n) => (Number.isSafeInteger(n) && n > 0 && n < 1e6 ? n : null);
  const [bas, bit, toplam] = [tam(s?.bas), tam(s?.bit), tam(s?.toplam)];
  const aralik = bas && bit && bas <= bit && (!toplam || bit <= toplam);
  return aralik || (toplam && !bas && !bit) ? { bas: aralik ? bas : null, bit: aralik ? bit : null, toplam } : null;
}
function sayfalamaBul(metinler) {
  const bulunan = [];
  for (const ham of metinler) {
    const s = katla(String(ham).slice(0, 200).replace(/(\d)\.(?=\d{3}(?!\d))/g, '$1').replace(/\s*[-–]\s*/g, ' ile '));
    let m;
    if ((m = /(?:^| )(\d{1,6}) ile (\d{1,6}) (?:arasi |kayit |kayitlar )*(?:of |toplam |toplamda )?(\d{1,6})(?: |$)/.exec(s))) bulunan.push({ bas: +m[1], bit: +m[2], toplam: +m[3] });
    else if ((m = /(?:^| )(?:toplam )?(\d{1,6}) (?:kayit|kayittan|kaydin|kayitin|satir|satirdan) (?:icinden |arasindan )?(\d{1,6}) ile (\d{1,6})(?: |$)/.exec(s))) bulunan.push({ bas: +m[2], bit: +m[3], toplam: +m[1] });
    else if ((m = /(?:^| )toplam (?:kayit|satir)(?: sayisi| adedi)? (\d{1,6})(?: |$)|(?:^| )toplam (\d{1,6}) (?:adet )?(?:kayit|satir)/.exec(s))) bulunan.push({ bas: null, bit: null, toplam: +(m[1] || m[2]) });
  }
  return bulunan.map(sayfalamaTemizle).filter(Boolean).slice(0, 20);
}

function girdiTemizle(ham) {
  if (!ham || typeof ham !== 'object') throw Object.assign(new Error('Sayfa içeriği okunamadı'), { oku: true });
  const dizi = (x, n) => (Array.isArray(x) ? x.slice(0, n) : []);
  const metinMi = (x) => typeof x === 'string' || typeof x === 'number';
  let hucre = 0;
  let kesildi = ham.kesildi === true || Array.isArray(ham.tablolar) && ham.tablolar.length > SINIR.tablo;
  const atilan = new Set();
  const tablolar = dizi(ham.tablolar, SINIR.tablo).map((t) => {
    if (Array.isArray(t?.satirlar) && t.satirlar.length > SINIR.satir) kesildi = true;
    const satirlar = [];
    for (const s of dizi(t?.satirlar, SINIR.satir)) {
      if (!Array.isArray(s)) continue;
      if (s.length > SINIR.sutun) kesildi = true;
      hucre += Math.min(s.length, SINIR.sutun);
      if (hucre > SINIR.toplamHucre) { kesildi = true; break; }
      satirlar.push(s.slice(0, SINIR.sutun).map((h) => (metinMi(h) ? String(h) : '')));
    }
    return { baslik: temizle(metinMi(t?.baslik) ? t.baslik : ''), satirlar, ...(Number.isSafeInteger(t?.sayfa) && { sayfa: t.sayfa }), ...(t?.devam === true && { devam: true }) };
  });
  const alanlar = dizi(ham.alanlar, SINIR.alan).filter((a) => metinMi(a?.etiket) && metinMi(a?.deger)).filter((a) => {
    if (!kisiselBaslik(a.etiket) || alanBul(a.etiket, 'fatura') || alanBul(a.etiket, 'emekli')) return true;
    atilan.add('kişisel alan');
    return false;
  }).map((a) => ({ etiket: temizle(a.etiket), deger: temizle(a.deger) }));
  return { baslik: temizle(metinMi(ham.baslik) ? ham.baslik : ''), alanlar, tablolar, kesildi, atilan, elle: ham.elle === true, sayfalama: sayfalamaTemizle(ham.sayfalama), sayfalar: dizi(ham.sayfalar, 40).map(sayfalamaTemizle), sayfalamaAdaylari: dizi(ham.sayfalamaAdaylari, 20).map(sayfalamaTemizle).filter(Boolean) };
}

// Tarayıcı düğmesinden gelen sayfa bellekte beklemeden önce: kişisel sütunlar boşaltılır, her hücre temizlenir
function saklanacakSayfa(ham) {
  const g = girdiTemizle(ham);
  if (g.elle) return elleSayfa(g);
  // Başlığı tanınmayan tablo zaten okunamaz; hiç saklanmaz
  const tablolar = g.tablolar.map((t) => ({ t, b: baslikSatiri(t.satirlar, null) })).filter((x) => x.b >= 0).map(({ t, b }) => {
    const gizli = t.satirlar[b].map((h) => kisiselBaslik(h) && !Object.keys(ALANLAR).some((tur) => alanBul(h, tur)));
    return { baslik: t.baslik, satirlar: t.satirlar.slice(b).map((s, n) => s.map((h, i) => (gizli[i] ? (n ? '' : 'Hasta') : temizle(h)))), ...(t.devam && { devam: true }) };
  });
  return { baslik: g.baslik, alanlar: g.alanlar, tablolar, ...(g.kesildi && { kesildi: true }), ...(g.sayfalama && { sayfalama: g.sayfalama }) };
}
// Kullanıcının "yine de gönder" dediği tanınmayan sayfa: başlıklar yalnız sözlükteki sözcüklerle, hücreler yalnız sayı, tarih ve
// kodla saklanır. Sütunlar aktarma ekranında elle eşlenir.
const SAYISAL = /^(?=.*\d)[\d.,:/ +()₺TL-]*$/;
const KOD = /^(?=(?:.*\d){2})[A-Z0-9][A-Z0-9./-]{2,29}$/;
function elleSayfa(g) {
  const tablolar = g.tablolar.map((t) => ({ t, b: baslikTahmini(t.satirlar) })).filter((x) => x.b >= 0).map(({ t, b }) => {
    const baslik = t.satirlar[b];
    const gizli = baslik.map((h) => kisiselBaslik(h));
    return { baslik: '', ...(t.devam && { devam: true }), satirlar: [baslik.map((h, i) => (gizli[i] ? 'Hasta' : `Sütun ${i + 1}${guvenliBaslik(h.replace(/^Sütun \d+/, '')) ? `: ${guvenliBaslik(h.replace(/^Sütun \d+/, ''))}` : ''}`)),
      ...t.satirlar.slice(b + 1).map((s) => baslik.map((_, i) => { const h = temizle(s[i]); return !gizli[i] && (SAYISAL.test(h) || KOD.test(h) || toplamMi([h])) ? h : ''; }))] };
  });
  return { baslik: guvenliBaslik(g.baslik) || '', alanlar: [], tablolar, elle: true, ...(g.kesildi && { kesildi: true }), ...(g.sayfalama && { sayfalama: g.sayfalama }) };
}
// Parça parça gelen uzun liste: başlığı aynı olan devam tablosu öncekine eklenir
function parcalariBirlestir(parcalar) {
  const [ilk, ...digerleri] = parcalar;
  const tablolar = ilk.tablolar.map((t) => ({ ...t, satirlar: [...t.satirlar] }));
  for (const p of digerleri) for (const t of p.tablolar) {
    const son = tablolar.at(-1);
    if (t.devam && son && JSON.stringify(son.satirlar[0]) === JSON.stringify(t.satirlar[0])) for (const s of t.satirlar.slice(1)) son.satirlar.push(s);
    else tablolar.push({ ...t, satirlar: [...t.satirlar] });
  }
  return { ...ilk, ...(parcalar.some((p) => p.kesildi) && { kesildi: true }), tablolar: tablolar.map((t) => ({ ...t, devam: undefined })) };
}
// Sayfalanmış listenin ayrı gönderilen sayfaları: sıraya konur, her tablo hangi sayfadan geldiğini taşır
function sayfalariBirlestir(sayfalar) {
  const sirali = [...sayfalar].sort((a, b) => (a.sayfalama?.bas || 0) - (b.sayfalama?.bas || 0));
  return { baslik: sirali[0].baslik, elle: sirali.some((s) => s.elle), kesildi: sirali.some((s) => s.kesildi), alanlar: sirali.flatMap((s) => s.alanlar), sayfalar: sirali.map((s) => s.sayfalama || null),
    tablolar: sirali.flatMap((s, n) => s.tablolar.map((t) => ({ ...t, sayfa: n + 1 }))) };
}

function turBul(girdi, basliklar) {
  const baslik = katla(girdi.baslik + ' ' + girdi.tablolar.map((t) => t.baslik).join(' '));
  const etiketler = [...girdi.alanlar.map((a) => a.etiket), ...basliklar.flat()];
  const say = (tur, alanlar) => alanlar.filter((alan) => etiketler.some((e) => alanBul(e, tur) === alan)).length;
  if (say('emekli', ['gereken', 'yatirilan'])) return 'emekli';
  if (/ek fatura/.test(baslik) && say('ek', ['indirim', 'hizmet'])) return 'ek';
  if (/kesinti/.test(baslik) && say('kesinti', ['tutar'])) return 'kesinti';
  const recete = say('detay', ['recete_no']);
  if (say('kesinti', ['tutar']) && !say('fatura', ['odenecek', 'odenen']) && (say('kesinti', ['kesinti_turu', 'neden', 'tarih']) || recete)) return 'kesinti';
  if (recete && !say('fatura', ['odenen', 'kesinti', 'recete_sayisi'])) return 'detay';
  if (say('fatura', ['odenecek', 'odenen', 'brut']) && say('fatura', ['donem', 'dokum_no', 'grup', 'recete_sayisi'])) return 'fatura';
  if (say('ek', ['indirim', 'hizmet']) === 2 && !say('fatura', ['odenen', 'brut'])) return 'ek';
  return null;
}

// Başlık satırı: ilk 15 satırda en çok alan tanınan satır; hiç tanınmıyorsa en çok metin hücresi olan
function baslikSatiri(satirlar, tur) {
  let secilen = -1;
  let puan = 0;
  for (let i = 0; i < Math.min(15, satirlar.length); i++) {
    const s = satirlar[i];
    if (s.filter((h) => h.trim()).length < 2 || s.some((h) => tutarCoz(h) !== null && /[,.]\d{2}$/.test(h.trim()))) continue;
    const taninan = s.filter((h) => (tur ? alanBul(h, tur) : Object.keys(ALANLAR).some((t) => alanBul(h, t)))).length;
    const p = taninan * 100 + s.filter((h) => /\p{L}/u.test(h)).length;
    if (taninan && p > puan) { puan = p; secilen = i; }
  }
  return secilen;
}

// Hiçbir başlık tanınmıyorsa: altında aynı genişlikte ve sayı içeren satır olan ilk metin satırı. Yoksa -1.
function baslikTahmini(satirlar) {
  for (let i = 0; i < Math.min(15, satirlar.length - 1); i++) {
    const s = satirlar[i];
    if (s.filter((h) => h.trim()).length < 3 || s.some((h) => /^[\d.,/ -]+$/.test(h.trim()))) continue;
    if (satirlar.slice(i + 1, i + 6).some((x) => x.length === s.length && x.some((h) => /\d/.test(h)))) return i;
  }
  return -1;
}
// Kaydırılan listelerde başlık ayrı, satırlar ayrı tablodadır: yalnız başlıktan oluşan tablo, aynı genişlikteki sonraki tabloyla birleşir
function basligiBagla(tablolar) {
  const sonuc = [];
  for (const t of tablolar) {
    const once = sonuc.at(-1);
    const son = once?.satirlar.at(-1);
    if (son && once.sayfa === t.sayfa && once.satirlar.length <= 2 && baslikSatiri(once.satirlar, null) === once.satirlar.length - 1 && t.satirlar.length && t.satirlar[0].length === son.length && baslikSatiri(t.satirlar, null) < 0) {
      sonuc[sonuc.length - 1] = { ...once, satirlar: [...once.satirlar, ...t.satirlar] };
    } else sonuc.push(t);
  }
  return sonuc;
}

// Tutar ve tarih iki türlü okunabiliyorsa tahmin edilmez; satır sorunlu sayılır ve kullanıcı onayı ister
function belirsizleriIsaretle(satirlar) {
  const hucreler = satirlar.flatMap((s) => Object.entries(s.alanlar).filter(([a]) => PARA.has(a)).map(([, h]) => h.ham));
  const virgullu = hucreler.some((h) => /,\d{1,2}(?!\d)/.test(h) && !/,\d{3}\./.test(h));
  const noktali = hucreler.some((h) => /\.\d{1,2}(?!\d)/.test(h));
  const tarihAlani = ['fatura_tarihi', 'teslim_tarihi', 'tarih'];
  const parcala = (h) => /^(\d{1,2})\/(\d{1,2})\/\d{4}/.exec(h || '');
  for (const s of satirlar) {
    for (const [alan, h] of Object.entries(s.alanlar)) {
      if (h.deger === null) continue;
      if (PARA.has(alan) && /^\D*\d{1,3}\.\d{3}\D*$/.test(h.ham) && (!virgullu || noktali)) s.sorunlar.push(`${ALAN_ADLARI[alan]} belirsiz: "${h.ham}" (binlik mi kuruş mu anlaşılamadı)`);
      const m = tarihAlani.includes(alan) && parcala(h.ham);
      if (m && m[1] !== m[2] && +m[1] <= 12 && +m[2] <= 12) {
        const digerleri = satirlar.map((x) => parcala(x.alanlar[alan]?.ham)).filter(Boolean);
        if (!digerleri.some((d) => +d[1] > 12) || digerleri.some((d) => +d[2] > 12)) s.sorunlar.push(`${ALAN_ADLARI[alan]} belirsiz: "${h.ham}" (gün ve ay sırası anlaşılamadı)`);
      }
    }
  }
}

function cozumle(alan, ham, gruplar) {
  if (PARA.has(alan)) return tutarCoz(ham);
  if (alan === 'donem') return donemCoz(ham);
  if (alan === 'grup') return grupCoz(ham, gruplar);
  if (alan === 'recete_sayisi') return sayiCoz(ham);
  if (['fatura_tarihi', 'teslim_tarihi', 'tarih'].includes(alan)) return tarihCoz(ham);
  if (['dokum_no', 'efatura_no', 'recete_no'].includes(alan)) return kodCoz(ham);
  if (alan === 'kesinti_turu') return kesintiTuruCoz(ham);
  return ham;
}

const toplamMi = (s) => s.some((h) => /^(genel |ara )?toplam(i|lar)?$/.test(katla(h)));

// secenek: { gruplar, tur (kullanıcı seçimi), esleme: { [tablo sütun başlığı]: alan | '' }, duzeltme: { [satır no]: { donem, grup, dokum_no, kesinti_turu } } }
function sayfaOku(ham, { gruplar = [], tur: turSecimi = null, esleme = {}, duzeltme = {} } = {}) {
  const girdi = girdiTemizle(ham);
  girdi.tablolar = basligiBagla(girdi.tablolar);
  const uyarilar = [];
  if (girdi.kesildi) uyarilar.push('Sayfa çok büyük olduğu için tamamı okunamadı. Dönemi daraltıp yeniden aktarın.');
  const adaylar = girdi.tablolar.map((t) => ({ t, b: baslikSatiri(t.satirlar, turSecimi) })).filter((x) => x.b >= 0);
  const tur = turSecimi && Object.hasOwn(ALANLAR, turSecimi) ? turSecimi : turBul(girdi, adaylar.map((x) => x.t.satirlar[x.b]));
  const bos = { tur, tur_adi: SAYFA_ADLARI[tur] || null, imza: null, sutunlar: [], satirlar: [], kontroller: [], uyarilar, gizlenen: girdi.atilan.size, kesildi: girdi.kesildi };
  if (!tur) {
    uyarilar.push('Sayfanın türü anlaşılamadı. Aşağıdan sayfa türünü seçin ya da fatura, kesinti, ek fatura veya emekli katılım sayfasını aktarın.');
    return bos;
  }
  // En çok alanı tanınan tablo esas alınır; aynı başlıklı tablolar (sayfalanmış liste) birleştirilir
  const puanla = (x) => new Set(x.t.satirlar[x.b].map((h) => alanBul(h, tur)).filter(Boolean)).size;
  const tablolar = girdi.tablolar.map((t) => ({ t, b: baslikSatiri(t.satirlar, tur) })).filter((x) => x.b >= 0 && x.t.satirlar.length > x.b + 1 && puanla(x) >= 2);
  tablolar.sort((x, y) => puanla(y) - puanla(x));
  // Başlıklar tanınmadıysa ve etiketli alanda da tutar yoksa en uzun tablo elle eşlemeye açılır
  if (!tablolar.length && turSecimi && !girdi.alanlar.some((a) => PARA.has(alanBul(a.etiket, tur)))) {
    const elle = girdi.tablolar.map((t) => { const b = baslikSatiri(t.satirlar, tur); return { t, b: b >= 0 && t.satirlar.length > b + 1 ? b : baslikTahmini(t.satirlar) }; }).filter((x) => x.b >= 0).sort((x, y) => y.t.satirlar.length - x.t.satirlar.length);
    if (elle.length) {
      tablolar.push(...elle);
      uyarilar.push('Sütun başlıkları tanınmadı. Aşağıda her sütunun ne olduğunu örneklere bakarak siz seçin.');
    }
  }
  const ana = tablolar[0];
  const anaBaslik = ana ? ana.t.satirlar[ana.b].map(temizle) : [];
  const baslikAnahtari = anaBaslik.map(katla).join('|');
  const sayfaAlanlari = {};
  const cakisan = new Set();
  for (const a of girdi.alanlar) {
    const alan = alanBul(a.etiket, tur);
    if (!alan || !a.deger) continue;
    if (sayfaAlanlari[alan] && sayfaAlanlari[alan].ham !== a.deger) cakisan.add(alan);
    sayfaAlanlari[alan] ??= { ham: a.deger, etiket: a.etiket };
  }
  for (const alan of cakisan) {
    delete sayfaAlanlari[alan];
    uyarilar.push(`"${ALAN_ADLARI[alan]}" sayfada birden çok farklı değerle yazıyor; kullanılmadı.`);
  }
  const kullanilan = new Set();
  // Aynı başlık iki sütunda varsa her biri ayrı eşlenir ("tutar", "tutar#2")
  const tekrar = new Map();
  const sutunlar = anaBaslik.map((baslik, i) => {
    const sirasi = (tekrar.get(katla(baslik)) || 0) + 1;
    tekrar.set(katla(baslik), sirasi);
    const anahtar = katla(baslik) + (sirasi > 1 ? `#${sirasi}` : '');
    if (kisiselBaslik(baslik) && !alanBul(baslik, tur)) { girdi.atilan.add(i); return { i, baslik: 'Kişisel bilgi (okunmadı)', alan: null, gizli: true, ornek: '' }; }
    const elle = Object.hasOwn(esleme, anahtar) ? esleme[anahtar] : undefined;
    let alan = elle !== undefined ? (Object.hasOwn(ALANLAR[tur], elle) ? elle : null) : alanBul(baslik, tur);
    let sorun = null;
    if (alan && kullanilan.has(alan)) { sorun = `"${ALAN_ADLARI[alan]}" başka bir sütundan okunuyor`; alan = null; }
    if (alan) kullanilan.add(alan);
    const ornekler = ana.t.satirlar.slice(ana.b + 1).filter((s) => (s[i] || '').trim()).slice(0, 3).map((s) => temizle(s[i]));
    return { i, baslik, anahtar, alan, elle: elle !== undefined, sorun, ornek: ornekler[0] || '', ornekler };
  });
  const satirlar = [];
  const toplamlar = [];
  const satirEkle = (hucreler) => {
    const no = satirlar.length;
    const alanlar = {};
    const sorunlar = [];
    for (const [alan, h] of Object.entries(hucreler)) {
      if (!h.ham) continue;
      const deger = cozumle(alan, h.ham, gruplar);
      if (deger === null) sorunlar.push(`${ALAN_ADLARI[alan]} okunamadı: "${h.ham}"`);
      else if (PARA.has(alan) && deger < 0 && !EKSI_OLABILIR.has(`${tur}:${alan}`)) sorunlar.push(`${ALAN_ADLARI[alan]} eksi yazıyor: "${h.ham}"`);
      alanlar[alan] = { deger, ham: h.ham, etiket: h.etiket };
    }
    const d = Object.hasOwn(duzeltme, no) && duzeltme[no] && typeof duzeltme[no] === 'object' ? duzeltme[no] : {};
    for (const alan of ['donem', 'grup', 'dokum_no', 'kesinti_turu']) {
      if (typeof d[alan] !== 'string' || !d[alan]) continue;
      const deger = alan === 'grup' ? gruplar.find((g) => g.kod === d.grup)?.kod ?? null : alan === 'kesinti_turu' ? d.kesinti_turu : alan === 'donem' ? donemCoz(d.donem) : kodCoz(d.dokum_no);
      if (deger === null) continue;
      const i = sorunlar.findIndex((s) => s.startsWith(ALAN_ADLARI[alan] + ' '));
      if (i >= 0) sorunlar.splice(i, 1);
      alanlar[alan] = { deger, ham: alanlar[alan]?.ham ?? '', etiket: 'Elle seçildi' };
    }
    for (const alan of ZORUNLU[tur]) if (!alanlar[alan]) sorunlar.push(`${ALAN_ADLARI[alan]} bulunamadı`);
    if (tur === 'ek' && !alanlar.indirim && !alanlar.hizmet && !alanlar.odenecek) sorunlar.push('Ek fatura tutarı bulunamadı');
    const v = (alan) => alanlar[alan]?.deger ?? null;
    const farklar = [];
    // Ödenen sıfırsa henüz ödenmemiştir; tutmazlık sayılmaz
    if (tur === 'fatura' && v('odenecek') !== null && v('odenen') && v('kesinti') !== null && v('odenecek') - v('kesinti') !== v('odenen')) {
      farklar.push({ ad: 'Ödenecek − kesinti = ödenen', beklenen: v('odenecek') - v('kesinti'), yazan: v('odenen') });
    }
    satirlar.push({ no, alanlar, sorunlar, farklar });
  };
  // Ayrı gönderilen sayfalar: aralıkları biliniyor ve çakışmıyorsa her satır ayrıdır. Bilinmiyorsa iki sayfada aynen geçen satır bir kez alınır.
  const cokSayfa = girdi.sayfalar.length > 1;
  const cakismasiz = cokSayfa && girdi.sayfalar.every((s, i, l) => s?.bas && (!i || (l[i - 1]?.bit && s.bas > l[i - 1].bit)));
  const sayfaSatirlari = new Map();
  const alinan = new Map();
  let yinelenen = 0;
  if (ana) {
    for (const x of tablolar.filter((y) => y.t.satirlar[y.b].map((h) => katla(temizle(h))).join('|') === baslikAnahtari)) {
      for (const s of x.t.satirlar.slice(x.b + 1)) {
        if (!s.some((h) => h.trim()) || (katla(s[0]) === katla(anaBaslik[0]) && s.map((h) => katla(temizle(h))).join('|') === baslikAnahtari)) continue;
        const temiz = sutunlar.map((c) => (c.gizli ? '' : temizle(s[c.i])));
        if (toplamMi(temiz)) {
          // Birleştirilmiş hücreli toplam satırı kayabilir: yalnız sütun sayısı tutuyorsa karşılaştırılır
          if (s.length === anaBaslik.length) toplamlar.push({ sayfa: x.t.sayfa, sira: satirlar.length, genel: temiz.some((h) => /genel/.test(katla(h))), temiz });
          else uyarilar.push('Toplam satırının sütunları kaymış; satır toplamı karşılaştırılamadı.');
          continue;
        }
        if (cokSayfa) {
          const bu = sayfaSatirlari.get(x.t.sayfa) || { satirlar: [], sayac: new Map() };
          sayfaSatirlari.set(x.t.sayfa, bu);
          bu.satirlar.push(temiz);
          const anahtar = temiz.join('\u0001');
          const kacinci = (bu.sayac.get(anahtar) || 0) + 1;
          bu.sayac.set(anahtar, kacinci);
          if (!cakismasiz && kacinci <= (alinan.get(anahtar) || 0)) { yinelenen++; continue; }
          alinan.set(anahtar, (alinan.get(anahtar) || 0) + 1);
        }
        const h = {};
        for (const [alan, a] of Object.entries(sayfaAlanlari)) if (!kullanilan.has(alan) && !PARA.has(alan)) h[alan] = a;
        for (const c of sutunlar) if (c.alan) h[c.alan] = { ham: temiz[c.i], etiket: c.baslik };
        satirEkle(h);
      }
    }
  } else if (Object.keys(sayfaAlanlari).length) satirEkle(sayfaAlanlari);
  if (!satirlar.length) uyarilar.push('Okunabilir satır bulunamadı.');
  belirsizleriIsaretle(satirlar);
  if (yinelenen) uyarilar.push(`${yinelenen} satır birden çok sayfada aynıydı; bir kez alındı. Ayrı kayıtlarsa o sayfayı tek başına aktarın.`);
  const eksikSayfa = cokSayfa ? girdi.sayfalar.map((_, i) => i + 1).filter((n) => !sayfaSatirlari.has(n)) : [];
  if (eksikSayfa.length) uyarilar.push(`${eksikSayfa.join(', ')}. sayfanın başlıkları farklı; satırları alınmadı. O sayfayı ayrı aktarın.`);
  // Satırların toplamı = sayfadaki toplam
  const kontroller = [];
  const son = toplamlar.at(-1);
  const sutunToplami = (l, i) => l.reduce((t, s) => t + (tutarCoz(s[i]) || 0), 0);
  if (son) {
    for (const c of sutunlar.filter((x) => x.alan && PARA.has(x.alan))) {
      const yazan = tutarCoz(son.temiz[c.i]);
      if (yazan === null) continue;
      const degerler = satirlar.map((s) => s.alanlar[c.alan]?.deger ?? null);
      const okunamayan = satirlar.filter((s) => s.alanlar[c.alan] && s.alanlar[c.alan].deger === null).length;
      const hesap = degerler.reduce((t, n) => t + (n || 0), 0);
      // Her sayfanın altında kendi toplamı varsa sayfa sayfa karşılaştırılır
      const sayfaToplamlari = cokSayfa && hesap !== yazan ? [...sayfaSatirlari].map(([n, s]) => ({ n, s, t: toplamlar.filter((x) => x.sayfa === n).at(-1) })) : [];
      if (sayfaToplamlari.length > 1 && sayfaToplamlari.every((x) => x.t && tutarCoz(x.t.temiz[c.i]) !== null) && new Set(sayfaToplamlari.map((x) => x.t.temiz[c.i])).size > 1) {
        for (const { n, s, t } of sayfaToplamlari) {
          const beklenen = tutarCoz(t.temiz[c.i]);
          const bulunan = sutunToplami(s.satirlar, c.i);
          kontroller.push({ ad: `${ALAN_ADLARI[c.alan]} toplamı (${n}. sayfa)`, etiket: c.baslik, beklenen, hesaplanan: bulunan, tutuyor: beklenen === bulunan && !okunamayan });
        }
        continue;
      }
      kontroller.push({ ad: `${ALAN_ADLARI[c.alan]} toplamı`, etiket: c.baslik, beklenen: yazan, hesaplanan: hesap, tutuyor: hesap === yazan && !okunamayan });
    }
  } else if (ana && ana.t.satirlar.length > ana.b + 2 && ['fatura', 'kesinti'].includes(tur)) uyarilar.push('Sayfada toplam satırı bulunamadı; satırları kendiniz karşılaştırın.');
  if (eksikSayfa.length) kontroller.push({ ad: 'Birleştirilen sayfa', adet: true, beklenen: girdi.sayfalar.length, hesaplanan: girdi.sayfalar.length - eksikSayfa.length, tutuyor: false });
  // Sayfanın yazdığı kayıt sayısı = okunan satır. Yapıştırılan metinde aralık ancak satır sayısını tutuyorsa sayfalama sayılır.
  const aralik = (s) => s.bit - s.bas + 1;
  const tek = girdi.sayfalama || girdi.sayfalamaAdaylari.find((s) => (s.bas ? aralik(s) === satirlar.length : s.toplam >= satirlar.length)) || null;
  const sayfalama = cokSayfa ? { bas: null, bit: null, toplam: Math.max(0, ...girdi.sayfalar.map((s) => s?.toplam || 0)) || null, sayfa_sayisi: girdi.sayfalar.length } : tek;
  if (ana && sayfalama) {
    const beklenen = sayfalama.toplam || (sayfalama.bas ? aralik(sayfalama) : null);
    if (beklenen) kontroller.push({ ad: 'Satır sayısı', adet: true, beklenen, hesaplanan: satirlar.length, tutuyor: beklenen === satirlar.length });
    if (!cokSayfa && sayfalama.bas && sayfalama.toplam > aralik(sayfalama)) uyarilar.push(`Bu sayfada ${sayfalama.bas}-${sayfalama.bit} / ${sayfalama.toplam} kayıt var. Kalan sayfaları da gönderip birlikte önizleyin.`);
  }
  for (const c of kontroller.filter((x) => !x.tutuyor)) uyarilar.push(`${c.ad} tutmuyor.`);
  return { ...bos, imza: crypto.createHash('sha256').update(`${tur}|${baslikAnahtari}`).digest('hex').slice(0, 32), sutunlar, satirlar, kontroller, sayfalama, gizlenen: girdi.atilan.size,
    sayfa_alanlari: Object.fromEntries(Object.entries(sayfaAlanlari).map(([k, v]) => [k, v.ham])) };
}

// ---- Girdi dönüştürücüler ----
// Yapıştırılan metin: "Etiket: değer" satırları ile sekme, ; ya da en az iki boşlukla ayrılmış tablo
function metinden(metin) {
  const alanlar = [];
  const satirlar = [];
  for (const ham of String(metin).slice(0, 2000000).split(/\r?\n/)) {
    if (!ham.trim()) continue;
    const hucreler = (ham.includes('\t') ? ham.split('\t') : ham.includes(';') ? ham.split(';') : ham.trim().split(/ {2,}/)).map((h) => h.trim());
    const e = hucreler.filter(Boolean).length <= 2 ? /^([^:]{2,80}?)\s*:\s*(.+)$/.exec(hucreler.filter(Boolean).join(' ')) : null;
    if (e) alanlar.push({ etiket: e[1], deger: e[2] });
    else satirlar.push(hucreler);
  }
  const baslik = satirlar.filter((s) => s.filter(Boolean).length === 1).map((s) => s.find(Boolean)).slice(0, 5).join(' ');
  return { baslik, alanlar, tablolar: [{ satirlar }], sayfalamaAdaylari: sayfalamaBul(String(metin).slice(0, 2000000).split(/\r?\n/)) };
}
// Doğrusal tarama: kapanmayan etiketli dosya işi uzatmaz
function bloklariAt(html) {
  const ac = /<(?:!--|(script|style|noscript|template|textarea|select|input)\b)/gi;
  const kucuk = html.toLowerCase();
  let sonuc = '';
  let i = 0;
  let m;
  while ((m = ac.exec(html))) {
    if (m.index < i) continue;
    const ad = m[1]?.toLowerCase();
    const kapat = !ad ? '-->' : ad === 'input' ? '>' : `</${ad}`;
    const son = kucuk.indexOf(kapat, m.index + 1);
    sonuc += html.slice(i, m.index) + ' ';
    if (son < 0) return sonuc;
    // Seçim kutusunda yalnız seçili seçeneğin metni kalır (ör. dönem)
    if (ad === 'select') sonuc += (/<option\b[^>]*\sselected\b[^>]*>([^<]{0,200})/i.exec(html.slice(m.index, son))?.[1] || '') + ' ';
    i = kapat.startsWith('</') ? Math.max(kucuk.indexOf('>', son) + 1, son + 1) : son + kapat.length;
    ac.lastIndex = i;
  }
  return sonuc + html.slice(i);
}
// İç içe tablolarda yalnız en içteki (yaprak) okunur; dıştaki çoğunlukla sayfa yerleşimidir
function yaprakTablolar(html) {
  const parca = [];
  let ac = -1;
  for (const m of html.matchAll(/<(\/?)table\b[^>]*>/gi)) {
    if (!m[1]) ac = m.index;
    else if (ac >= 0) { parca.push(html.slice(ac, m.index + m[0].length)); ac = -1; }
  }
  return parca.join('\n');
}
// Kaydedilmiş sayfa (HTML): yalnız tablo metni ve başlık okunur; betik, stil ve form değeri alınmaz
function htmlden(html) {
  const { htmlOku } = require('./veriOkuyucu');
  const temiz = bloklariAt(String(html));
  const yaprak = yaprakTablolar(temiz);
  let tablolar;
  try { tablolar = htmlOku(yaprak); } catch { throw Object.assign(new Error('Kaydedilen sayfadaki tablo bozuk. Sayfayı yeniden kaydedin ya da metni kopyalayıp yapıştırın.'), { oku: true }); }
  const alanlar = [];
  const veri = [];
  for (const t of tablolar) {
    // İki hücreli "etiket | değer" tabloları alan sayılır
    if (t.satirlar.length && t.satirlar.every((s) => s.length <= 2)) for (const [e, d] of t.satirlar) { if (e && d) alanlar.push({ etiket: e.replace(/\s*:\s*$/, ''), deger: d }); }
    else veri.push({ satirlar: t.satirlar });
  }
  const duz = (s) => s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  const baslik = [...temiz.matchAll(/<(title|h[1-4]|legend|caption)\b[^>]*>([\s\S]{0,300}?)<\/\1>/gi)].map((m) => duz(m[2])).slice(0, 10).join(' ');
  return { baslik, alanlar, tablolar: veri, sayfalamaAdaylari: sayfalamaBul(temiz.split(/<\/?(?:div|p|td|tr|table|span|li|br|h\d)\b[^>]*>/i).map(duz)) };
}
// PDF döküm: aynı yükseklikteki parçalar satır, başlık hücrelerinin konumu sütundur
function pdften(pdf) {
  const alanlar = [];
  const satirlar = [];
  let sutunlar = null;
  const basliklar = [];
  for (const s of pdf.sayfalar || []) {
    const siralar = [];
    for (const o of [...s.ogeler].sort((a, b) => a.y - b.y || a.x - b.x)) {
      const son = siralar.at(-1);
      if (son && Math.abs(son.y - o.y) <= Math.max(2, o.h * 0.4)) son.l.push(o);
      else siralar.push({ y: o.y, l: [o] });
    }
    for (const { l } of siralar) {
      const hucreler = [];
      for (const o of l.sort((a, b) => a.x - b.x)) {
        const son = hucreler.at(-1);
        if (son && o.x - (son.x + son.g) < Math.max(3, o.h * 0.6)) { son.m += (o.x - (son.x + son.g) > o.h * 0.15 ? ' ' : '') + o.m; son.g = o.x + o.g - son.x; }
        else hucreler.push({ m: o.m, x: o.x, g: o.g });
      }
      const metinler = hucreler.map((h) => h.m.trim());
      const e = hucreler.length <= 2 ? /^([^:]{2,80}?)\s*:\s*(.+)$/.exec(metinler.join(' ')) : null;
      if (e) { alanlar.push({ etiket: e[1], deger: e[2] }); continue; }
      if (hucreler.length === 1) { basliklar.push(metinler[0]); if (!sutunlar) continue; }
      const taninan = metinler.filter((m) => Object.keys(ALANLAR).some((t) => alanBul(m, t))).length;
      if (taninan >= 2 && taninan >= metinler.length / 2) sutunlar = hucreler;
      if (!sutunlar) { satirlar.push(metinler); continue; }
      if (sutunlar === hucreler || hucreler.length === sutunlar.length) { satirlar.push(metinler); continue; }
      // Boş hücreli satır: her parça yatayda en yakın sütuna konur; iki parça aynı sütuna düşerse satır olduğu gibi bırakılır
      const satir = sutunlar.map(() => '');
      let cakisti = false;
      for (const h of hucreler) {
        const uzaklik = sutunlar.map((c) => Math.min(Math.abs(c.x - h.x), Math.abs(c.x + c.g - h.x - h.g), Math.abs(c.x + c.g / 2 - h.x - h.g / 2)));
        const i = uzaklik.indexOf(Math.min(...uzaklik));
        if (satir[i]) cakisti = true;
        satir[i] = h.m.trim();
      }
      satirlar.push(cakisti ? metinler : satir);
    }
  }
  return { baslik: basliklar.slice(0, 5).join(' '), alanlar, tablolar: [{ satirlar }] };
}

module.exports = { sayfalamaBul, parcalariBirlestir, sayfalariBirlestir, sayfaOku, girdiTemizle, saklanacakSayfa, metinden, htmlden, pdften, tutarCoz, donemCoz, grupCoz, alanBul, kesintiTuruCoz, kisiselBaslik, temizle, katla, ALANLAR, ALAN_ADLARI, SAYFA_ADLARI, SINIR };
