// Medula sayfasını SGK alacak defterine aktarma: önce ön izleme, sonra yalnız seçilen satırlar.
// Ön izleme, yazma kodunun kendisini geri alınan bir işlemde çalıştırır; böylece ekranda görünen ile yazılan aynıdır.
// Aynı sayfa ikinci kez gelirse kayıt çoğalmaz: satır ya "değişiklik yok" ya da eski → yeni olarak görünür.
const crypto = require('node:crypto');
const { db } = require('./db');
const agirIs = require('./agirIs');
const S = require('./sgkAlacak');
const O = require('./medulaSayfaOku');

const SATIR_SINIRI = 500;
const DOSYA_SINIRI = 6 * 1024 * 1024;
const ALAN_KARSILIGI = { donem: 'donem', grup: 'grup', dokum_no: 'dokum_no', efatura_no: 'efatura_no', recete_sayisi: 'recete_sayisi', fatura_tarihi: 'fatura_tarihi', teslim_tarihi: 'teslim_tarihi',
  brut: 'brut_kurus', indirim: 'indirim_kurus', katilim: 'katilim_kurus', hizmet: 'hizmet_kurus', kdv: 'kdv_kurus', odenecek: 'odenecek_kurus', odenen: 'medula_odenen_kurus', kesinti: 'medula_kesinti_kurus' };
const SUTUN_ADI = { ...Object.fromEntries(Object.entries(ALAN_KARSILIGI).map(([a, s]) => [s, O.ALAN_ADLARI[a]])), medula_odenen_kurus: "Medula'da görünen ödenen", medula_kesinti_kurus: "Medula'da görünen kesinti", indirim_kdv: 'İndirim KDV oranı', hizmet_kdv: 'Hizmet KDV oranı', durum: 'Durum' };

const v = (satir, alan) => satir.alanlar[alan]?.deger ?? null;
const sutunlar = (satir) => Object.fromEntries(Object.entries(ALAN_KARSILIGI).filter(([a]) => v(satir, a) !== null).map(([a, s]) => [s, v(satir, a)]));

// ---- Girdi: köprü kutusu, yapıştırılan metin ya da dosya. Ağır okuma işçide yapılır ----
function kopruIdleri(b) {
  if (b.kopru_idler === undefined) return b.kopru_id === undefined ? null : [b.kopru_id];
  if (!Array.isArray(b.kopru_idler) || !b.kopru_idler.length || b.kopru_idler.length > 40 || b.kopru_idler.some((x) => typeof x !== 'string')) throw S.hata(400, 'Birleştirilecek sayfaları seçin (en çok 40)');
  return [...new Set(b.kopru_idler)];
}
async function yapiOku(req, b) {
  const idler = kopruIdleri(b);
  if (idler) {
    const { sayfaAl } = require('./routes/medulaKopru');
    const sayfalar = req.sgkSube === req.user.sube_id ? idler.map((id) => sayfaAl(id, req.user)) : [null];
    if (sayfalar.some((s) => !s)) throw S.hata(404, 'Medula sayfası bulunamadı; süresi dolduysa Medula ekranından yeniden gönderin');
    return sayfalar.length > 1 ? { sayfalar } : { sayfa: sayfalar[0] };
  }
  if (b.metin !== undefined) {
    if (typeof b.metin !== 'string' || b.metin.trim().length < 5) throw S.hata(400, 'Medula sayfasından kopyaladığınız metni yapıştırın');
    if (b.metin.length > 2000000) throw S.hata(413, 'Yapıştırılan metin çok uzun');
    return { metin: b.metin };
  }
  const d = b.dosya;
  if (!d || typeof d.ad !== 'string' || typeof d.veri !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(d.veri)) throw S.hata(400, 'Aktarılacak sayfayı, metni ya da dosyayı seçin');
  const veri = Buffer.from(d.veri, 'base64');
  if (!veri.length) throw S.hata(400, 'Dosya boş');
  if (veri.length > DOSYA_SINIRI) throw S.hata(413, 'Dosya 6 MB sınırını aşıyor');
  if (veri.subarray(0, 5).toString('latin1') === '%PDF-') {
    const pdf = await agirIs.calistir('pdfMetin', { veri });
    if (pdf.durum !== 'tamam') throw S.hata(400, pdf.durum === 'parolali' ? 'PDF parola korumalı' : pdf.durum === 'sinir' ? 'PDF çok uzun' : 'PDF okunamadı');
    if (!pdf.sayfalar.some((s) => s.ogeler.length)) throw S.hata(400, 'PDF taranmış görüntü; içinde okunabilir metin yok. Medula ekranındaki metni kopyalayıp yapıştırın.');
    return { pdf: { sayfalar: pdf.sayfalar } };
  }
  return { dosya: { ad: d.ad.slice(0, 200), veri } };
}

// İşçide çalışır (veritabanı kullanmaz)
function girdidenOku({ girdi, secenek }) {
  let yapi = girdi.sayfa;
  if (girdi.metin !== undefined) yapi = /<table[\s>]/i.test(girdi.metin) ? O.htmlden(girdi.metin) : O.metinden(girdi.metin);
  else if (girdi.pdf) yapi = O.pdften(girdi.pdf);
  else if (girdi.dosya) yapi = dosyadan(Buffer.from(girdi.dosya.veri), girdi.dosya.ad);
  else if (girdi.sayfalar) yapi = O.sayfalariBirlestir(girdi.sayfalar);
  const hatirla = (r, tur) => {
    const h = !secenek.eslemeVerildi && r.imza && secenek.hatirlananlar[r.imza];
    return h ? { ...O.sayfaOku(yapi, { ...secenek, tur, esleme: h }), hatirlandi: true } : null;
  };
  const ilk = O.sayfaOku(yapi, secenek);
  let sonuc = hatirla(ilk, secenek.tur);
  // Türü anlaşılmayan düzen daha önce elle eşlendiyse aynı seçim kendiliğinden gelir
  if (!sonuc && !ilk.tur && !secenek.tur && Object.keys(secenek.hatirlananlar).length) {
    for (const tur of Object.keys(O.ALANLAR)) if ((sonuc = hatirla(O.sayfaOku(yapi, { ...secenek, tur }), tur))) break;
  }
  const okunan = sonuc || ilk;
  return secenek.yapiGerek ? { okunan, yapi: { tablolar: yapi.tablolar, alanlar: yapi.alanlar } } : okunan;
}
function dosyadan(veri, ad) {
  const V = require('./veriOkuyucu');
  let sayfalar;
  if (veri.length > 4 && veri.readUInt32LE(0) === 0x04034b50) sayfalar = require('./xlsxOku').xlsxOku(veri);
  else if (veri.length > 8 && veri.readUInt32LE(0) === 0xe011cfd0) sayfalar = V.xlsOku(veri);
  else {
    const metin = V.metneCevir(veri);
    return /<(table|html|body)[\s>]/i.test(metin) ? O.htmlden(metin) : O.metinden(metin);
  }
  const alanlar = [];
  for (const s of sayfalar) for (const satir of s.satirlar) {
    const dolu = satir.map((h) => String(h ?? '').trim()).filter(Boolean);
    if (dolu.length === 2 && O.alanBul(dolu[0], 'fatura')) alanlar.push({ etiket: dolu[0].replace(/\s*:\s*$/, ''), deger: dolu[1] });
  }
  const tek = sayfalar.flatMap((s) => s.satirlar.slice(0, 5)).map((s) => s.filter((h) => String(h ?? '').trim())).filter((s) => s.length === 1).map((s) => s[0]);
  return { baslik: [ad.replace(/\.[a-z0-9]+$/i, ''), ...sayfalar.map((s) => s.ad), ...tek].join(' '), alanlar, tablolar: sayfalar.map((s) => ({ baslik: s.ad, satirlar: s.satirlar })) };
}

// ---- Satır → kayıt ----
function faturaEsle(sube, satir, tur, faturaId) {
  if (faturaId) {
    const f = S.faturaGetir(sube, faturaId);
    if (f.durum === 'iptal') throw S.hata(409, 'Seçilen fatura iptal edilmiş');
    return f;
  }
  const bul = (kosul, ...p) => db.prepare(`SELECT id FROM sgk_faturalari WHERE sube_id = ? AND durum <> 'iptal' AND ${kosul} LIMIT 3`).all(sube, ...p).map((r) => r.id);
  const dokum = v(satir, 'dokum_no');
  const efatura = v(satir, 'efatura_no');
  let idler = dokum ? bul('dokum_no = ?', dokum) : [];
  if (!idler.length && efatura) idler = bul('efatura_no = ?', efatura);
  if (!idler.length && v(satir, 'donem') && v(satir, 'grup')) {
    idler = bul(`donem = ? AND grup = ? AND ${tur === 'ek' ? "tur = 'ek'" : "tur <> 'ek'"}${dokum ? ' AND dokum_no IS NULL' : ''}`, v(satir, 'donem'), v(satir, 'grup'));
  }
  if (idler.length > 1) throw S.hata(409, 'Birden çok faturayla eşleşiyor; faturayı seçin');
  return idler.length ? S.faturaGetir(sube, idler[0]) : null;
}

const govdeyeCevir = (s) => ({ ...s, ...Object.fromEntries(Object.entries(S.TUTAR_ALANLARI).map(([sutun, [kisa]]) => [kisa, s[sutun] === null || s[sutun] === undefined ? null : s[sutun] / 100])) });

function faturaUygula(sube, kullanici, satir, tur, secenek) {
  let yeni = sutunlar(satir);
  let hesap = null;
  if (tur === 'ek') {
    if (yeni.odenecek_kurus === undefined) {
      const { indirim, hizmet } = secenek.oranlar;
      const i = yeni.indirim_kurus || 0;
      const h = yeni.hizmet_kurus || 0;
      const kdv = Math.round((i * indirim) / 100) + Math.round((h * hizmet) / 100);
      yeni = { ...yeni, kdv_kurus: kdv, odenecek_kurus: i + h + kdv, indirim_kdv: indirim, hizmet_kdv: hizmet };
      hesap = { oranli: true, kdv_kurus: kdv, odenecek_kurus: yeni.odenecek_kurus };
    }
    if (yeni.odenecek_kurus === 0) throw S.hata(400, 'Ek fatura tutarı sıfır; kayıt gerekmez');
  }
  const eski = faturaEsle(sube, satir, tur, secenek.duzeltme[satir.no]?.fatura_id);
  if (!eski) {
    const ftur = tur === 'ek' ? 'ek' : yeni.grup === 'kan' ? 'kan' : 'ana';
    // Artı ek fatura henüz kesilmemiştir: taslak açılır. Eksi olan SGK'ya borçtur, mahsup için açık sayılır.
    const durum = tur === 'ek' && yeni.odenecek_kurus > 0 && !yeni.efatura_no ? 'taslak' : 'teslim';
    const id = S.faturaYaz(sube, kullanici, govdeyeCevir({ ...yeni, tur: ftur }), { kaynak: 'medula', durum });
    return { eylem: 'yeni', fatura_id: id, hesap, durum };
  }
  const son = { ...eski, ...yeni };
  const gecis = tur !== 'ek' && eski.durum === 'taslak';
  const degisim = Object.keys(yeni).filter((k) => (eski[k] ?? null) !== yeni[k]).map((k) => ({ alan: k, ad: SUTUN_ADI[k] || k, eski: eski[k] ?? null, yeni: yeni[k] }));
  if (gecis) degisim.push({ alan: 'durum', ad: 'Durum', eski: S.DURUMLAR.taslak, yeni: S.DURUMLAR.teslim });
  if (!degisim.length) return { eylem: 'ayni', fatura_id: eski.id, hesap };
  if (eski.durum === 'kapandi') throw S.hata(409, 'Fatura kapatılmış; değişiklik için önce yeniden açın');
  S.degisiklikYaz(sube, kullanici, eski, S.faturaGovdesi(sube, govdeyeCevir(son)), { gerekce: 'Medula sayfası', islemAdi: 'medula' });
  if (gecis) S.durumYaz(sube, kullanici, eski, 'teslim', 'Medula sayfası');
  return { eylem: 'degisti', fatura_id: eski.id, degisim, hesap };
}

function ayniGun(sube, fatura, tur, neden, satir, recete) {
  return !recete && db.prepare(`SELECT 1 FROM sgk_kesintileri k WHERE k.sube_id = ? AND k.fatura_id = ? AND k.kaynak = 'medula' AND k.tur = ? AND k.neden IS ? AND k.tarih = ? AND k.tutar_kurus <> ?
    AND k.recete_no IS NULL AND k.ters_kesinti_id IS NULL AND NOT EXISTS (SELECT 1 FROM sgk_kesintileri t WHERE t.ters_kesinti_id = k.id)`).get(sube, fatura, tur, neden, v(satir, 'tarih'), v(satir, 'tutar'));
}
function kesintiUygula(sube, kullanici, satir, secenek, sayac) {
  const f = faturaEsle(sube, satir, 'kesinti', secenek.duzeltme[satir.no]?.fatura_id || secenek.faturaId);
  if (!f) throw S.hata(409, 'Kesintinin faturası bulunamadı; listeden seçin ya da önce fatura sayfasını aktarın');
  const turu = v(satir, 'kesinti_turu') || 'diger';
  const turMetni = satir.alanlar.kesinti_turu?.ham;
  const neden = [turu === 'diger' && turMetni ? turMetni : null, v(satir, 'neden')].filter(Boolean).join(' · ') || null;
  // Reçete no varsa aynı kesintinin değişen tutarı tanınır. Yoksa aynı gün ve nedenle başka bir kesinti olabilir: tutar da kimliğe girer.
  const recete = v(satir, 'recete_no');
  const temel = [f.id, turu, O.katla(neden || ''), v(satir, 'tarih'), recete || `tutar:${v(satir, 'tutar')}`].join('|');
  const n = (sayac.get(temel) || 0) + 1;
  sayac.set(temel, n);
  const anahtar = crypto.createHash('sha256').update(`${temel}|${n}`).digest('hex');
  const kayit = db.prepare(`SELECT k.id, k.tutar_kurus, EXISTS (SELECT 1 FROM sgk_kesintileri t WHERE t.ters_kesinti_id = k.id) AS geri
    FROM sgk_kesintileri k WHERE k.sube_id = ? AND k.anahtar = ? ORDER BY k.id DESC LIMIT 1`).get(sube, anahtar);
  const tutar = v(satir, 'tutar');
  const govde = { tur: turu, neden, tutar: tutar / 100, tarih: v(satir, 'tarih'), recete_no: v(satir, 'recete_no') };
  const yaz = () => S.kesintiYaz(sube, kullanici, f.id, govde, { kaynak: 'medula', anahtar });
  if (kayit && !kayit.geri) {
    if (kayit.tutar_kurus === tutar) return { eylem: 'ayni', fatura_id: f.id };
    S.kesintiTersYaz(sube, kullanici, kayit.id, "Medula'da tutar değişti");
    yaz();
    return { eylem: 'degisti', fatura_id: f.id, degisim: [{ alan: 'tutar_kurus', ad: 'Kesinti tutarı', eski: kayit.tutar_kurus, yeni: tutar }] };
  }
  const benzer = kayit?.geri ? 'Bu kesinti daha önce geri alınmış; seçerseniz yeniden yazılır.'
    : ayniGun(sube, f.id, turu, neden, satir, recete) ? 'Aynı gün ve nedenle farklı tutarda kesinti kayıtlı. Düzeltmeyse önce eskisini geri alın; ayrı kesintiyse seçin.'
    : db.prepare(`SELECT 1 FROM sgk_kesintileri k WHERE k.sube_id = ? AND k.fatura_id = ? AND k.kaynak = 'elle' AND k.tutar_kurus = ? AND k.tarih = ? AND k.ters_kesinti_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM sgk_kesintileri t WHERE t.ters_kesinti_id = k.id)`).get(sube, f.id, tutar, v(satir, 'tarih')) ? 'Aynı gün ve tutarda elle girilmiş kesinti var; iki kez yazmayın.' : null;
  yaz();
  return { eylem: 'yeni', fatura_id: f.id, dikkat: benzer };
}

function detayUygula(sube, satir, secenek, onbellek) {
  const anahtar = `${v(satir, 'dokum_no')}|${v(satir, 'donem')}|${v(satir, 'grup')}`;
  let f = onbellek.get(anahtar);
  if (!f) {
    f = faturaEsle(sube, satir, 'detay', secenek.faturaId);
    if (!f) throw S.hata(409, 'Reçete listesinin ait olduğu faturayı seçin');
    onbellek.set(anahtar, f);
  }
  const no = v(satir, 'recete_no');
  const tutar = v(satir, 'recete_tutari');
  const eski = db.prepare('SELECT tutar_kurus FROM sgk_fatura_receteleri WHERE fatura_id = ? AND recete_no = ?').get(f.id, no);
  if (eski && (eski.tutar_kurus === tutar || tutar === null)) return { eylem: 'ayni', fatura_id: f.id };
  db.prepare('INSERT INTO sgk_fatura_receteleri (sube_id, fatura_id, recete_no, tutar_kurus) VALUES (?, ?, ?, ?) ON CONFLICT(fatura_id, recete_no) DO UPDATE SET tutar_kurus = excluded.tutar_kurus').run(sube, f.id, no, tutar);
  return eski ? { eylem: 'degisti', fatura_id: f.id, degisim: [{ alan: 'tutar_kurus', ad: 'Reçete tutarı', eski: eski.tutar_kurus, yeni: tutar }] } : { eylem: 'yeni', fatura_id: f.id };
}

function emekliUygula(sube, satir) {
  const donem = v(satir, 'donem');
  const yeni = { gereken_kurus: v(satir, 'gereken'), yatirilan_kurus: v(satir, 'yatirilan') };
  const eski = db.prepare('SELECT gereken_kurus, yatirilan_kurus FROM sgk_emekli_katilim WHERE sube_id = ? AND donem = ?').get(sube, donem);
  const degisim = eski ? [['gereken_kurus', 'Yatırılması gereken'], ['yatirilan_kurus', 'Yatırılan']].filter(([k]) => eski[k] !== yeni[k]).map(([alan, ad]) => ({ alan, ad, eski: eski[alan], yeni: yeni[alan] })) : [];
  if (eski && !degisim.length) return { eylem: 'ayni' };
  db.prepare(`INSERT INTO sgk_emekli_katilim (sube_id, donem, gereken_kurus, yatirilan_kurus) VALUES (?, ?, ?, ?)
    ON CONFLICT(sube_id, donem) DO UPDATE SET gereken_kurus = excluded.gereken_kurus, yatirilan_kurus = excluded.yatirilan_kurus, guncelleme = datetime('now')`).run(sube, donem, yeni.gereken_kurus, yeni.yatirilan_kurus);
  return eski ? { eylem: 'degisti', degisim } : { eylem: 'yeni' };
}

// Zorunlu alanı eksik ya da okunamayan satır yazılamaz
const ZORUNLU = { fatura: ['donem', 'grup', 'odenecek'], ek: ['donem', 'grup'], kesinti: ['tutar', 'tarih'], detay: ['recete_no'], emekli: ['donem', 'gereken'] };
function satirlariYuru(sube, kullanici, okunan, secenek, secilen) {
  const sayac = new Map();
  const onbellek = new Map();
  return okunan.satirlar.map((satir) => {
    const eksik = ZORUNLU[okunan.tur].filter((a) => v(satir, a) === null);
    if (okunan.tur === 'ek' && ['indirim', 'hizmet'].some((a) => satir.alanlar[a] && v(satir, a) === null)) eksik.push('indirim');
    if (okunan.tur !== 'ek' && Object.values(satir.alanlar).some((a) => typeof a.deger === 'number' && a.deger < 0)) eksik.push('eksi');
    if (eksik.length) return { no: satir.no, eylem: 'engelli', engel: satir.sorunlar[0] || 'Zorunlu alan eksik' };
    if (secilen && !secilen.has(satir.no)) {
      // Seçilmeyen kesinti de sıra sayısına girer: aynı satırın ikincisi her zaman aynı anahtarı alır
      if (okunan.tur !== 'kesinti') return { no: satir.no, eylem: 'atlandi' };
    }
    db.exec('SAVEPOINT sgk_satir');
    try {
      const sonuc = okunan.tur === 'kesinti' ? kesintiUygula(sube, kullanici, satir, secenek, sayac)
        : okunan.tur === 'detay' ? detayUygula(sube, satir, secenek, onbellek)
          : okunan.tur === 'emekli' ? emekliUygula(sube, satir)
            : faturaUygula(sube, kullanici, satir, okunan.tur, secenek);
      const atla = secilen && !secilen.has(satir.no);
      db.exec(`${atla ? 'ROLLBACK TO sgk_satir; ' : ''}RELEASE sgk_satir`);
      return { no: satir.no, ...(atla ? { eylem: 'atlandi' } : sonuc) };
    } catch (err) {
      db.exec('ROLLBACK TO sgk_satir; RELEASE sgk_satir');
      if (!err.sgkHata) throw err;
      return { no: satir.no, eylem: 'engelli', engel: err.message, fatura_sec: /fatura/i.test(err.message) && ['kesinti', 'detay', 'fatura', 'ek'].includes(okunan.tur) && err.status === 409 };
    }
  });
}

function secenekOku(sube, b) {
  const ayar = S.ayarGetir(sube);
  const nesne = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {});
  const esleme = Object.fromEntries(Object.entries(nesne(b.esleme)).slice(0, 60).filter(([k, d]) => k.length <= 300 && typeof d === 'string' && (d === '' || Object.hasOwn(O.ALAN_ADLARI, d))));
  const duzeltme = Object.fromEntries(Object.entries(nesne(b.duzeltme)).slice(0, 5000).filter(([k, d]) => /^\d{1,5}$/.test(k) && d && typeof d === 'object')
    .map(([k, d]) => [k, { ...d, kesinti_turu: Object.hasOwn(S.KESINTI_TURLERI, d.kesinti_turu) ? d.kesinti_turu : undefined }]));
  if (b.tur !== undefined && b.tur !== null && b.tur !== '' && !Object.hasOwn(O.SAYFA_ADLARI, b.tur)) throw S.hata(400, 'Sayfa türü geçersiz');
  const oranlar = { indirim: S.oran(b.oranlar?.indirim ?? ayar.indirim_kdv, 'İndirim KDV oranı'), hizmet: S.oran(b.oranlar?.hizmet ?? ayar.hizmet_kdv, 'Hizmet bedeli KDV oranı') };
  const hatirlananlar = Object.fromEntries(db.prepare('SELECT imza, esleme FROM sgk_sayfa_eslemeleri WHERE sube_id = ?').all(sube).map((r) => [r.imza, JSON.parse(r.esleme)]));
  return { gruplar: ayar.gruplar, tur: b.tur || null, esleme, eslemeVerildi: b.esleme !== undefined && b.esleme !== null, duzeltme, oranlar, faturaId: b.fatura_id || null, hatirlananlar };
}

async function oku(req) {
  const b = req.body || {};
  const secenek = secenekOku(req.sgkSube, b);
  let okunan;
  try {
    const girdi = await yapiOku(req, b);
    okunan = await agirIs.calistir('medulaSayfa', { girdi, secenek });
  } catch (err) {
    if (err.sgkHata || /^AGIR_IS/.test(err.code || '')) throw err;
    throw S.hata(400, 'Dosya ya da sayfa okunamadı. Sayfadaki metni kopyalayıp yapıştırmayı deneyin.');
  }
  if (okunan.tur && okunan.tur !== 'detay' && okunan.satirlar.length > SATIR_SINIRI) throw S.hata(400, `Sayfada ${okunan.satirlar.length} satır var; bir seferde en çok ${SATIR_SINIRI} satır aktarılır. Dönemi daraltın.`);
  return { okunan, secenek };
}

const planOzeti = (okunan, plan) => crypto.createHash('sha256').update(JSON.stringify([okunan.tur, okunan.satirlar, okunan.kontroller, plan.map((p) => ({ ...p, fatura_id: p.eylem === 'yeni' && okunan.tur !== 'kesinti' && okunan.tur !== 'detay' ? null : p.fatura_id }))])).digest('hex');
const uyumsuz = (okunan, no) => okunan.kontroller.some((k) => !k.tutuyor) || okunan.kesildi || okunan.satirlar.some((s) => (no === undefined || no.has(s.no)) && (s.farklar.length || s.sorunlar.length));

async function onizle(req) {
  const { okunan, secenek } = await oku(req);
  let plan = [];
  if (okunan.tur) {
    db.exec('BEGIN IMMEDIATE');
    try { plan = satirlariYuru(req.sgkSube, req.user.id, okunan, secenek, null); } finally { db.exec('ROLLBACK'); }
  }
  const satirlar = okunan.satirlar.map((s, i) => {
    const p = plan[i];
    return { ...s, ...p, onerilen: ['yeni', 'degisti'].includes(p.eylem) && !s.farklar.length && !s.sorunlar.length && !p.dikkat };
  });
  return { ...okunan, satirlar, ozet: okunan.tur ? planOzeti(okunan, plan) : null, oranlar: secenek.oranlar, uyumsuz: okunan.tur ? uyumsuz(okunan) : false,
    alan_secenekleri: okunan.tur ? Object.keys(O.ALANLAR[okunan.tur]).map((a) => ({ kod: a, ad: O.ALAN_ADLARI[a] })) : [], sayfa_turleri: O.SAYFA_ADLARI, alan_adlari: O.ALAN_ADLARI };
}

async function aktar(req) {
  const b = req.body || {};
  if (!Array.isArray(b.secilen) || !b.secilen.length || b.secilen.some((n) => !Number.isSafeInteger(n) || n < 0)) throw S.hata(400, 'Aktarılacak satırları seçin');
  const { okunan, secenek } = await oku(req);
  if (!okunan.tur) throw S.hata(400, 'Sayfa türünü seçin');
  const secilen = new Set(b.secilen);
  const sonuc = S.islem(() => {
    // Ön izlemeden sonra kayıt değiştiyse yazılmaz
    db.exec('SAVEPOINT sgk_plan');
    const plan = satirlariYuru(req.sgkSube, req.user.id, okunan, secenek, null);
    db.exec('ROLLBACK TO sgk_plan; RELEASE sgk_plan');
    if (b.ozet !== planOzeti(okunan, plan)) throw S.hata(409, 'Kayıtlar ya da sayfa ön izlemeden sonra değişti; ön izlemeyi yenileyin');
    if (uyumsuz(okunan, secilen) && b.uyumsuzluk_onayi !== true) throw S.hata(400, 'Tutmayan toplam ya da okunamayan alan var; kontrol ettiğinizi işaretleyin');
    if (plan.some((p) => secilen.has(p.no) && p.hesap?.oranli) && b.oran_onayi !== true) throw S.hata(400, 'KDV oranlarını kontrol ettiğinizi işaretleyin');
    const yazilan = satirlariYuru(req.sgkSube, req.user.id, okunan, secenek, secilen);
    const engelli = yazilan.find((p) => secilen.has(p.no) && p.eylem === 'engelli');
    if (engelli) throw S.hata(400, `${engelli.no + 1}. satır yazılamadı: ${engelli.engel}`);
    if (b.secilen.some((n) => n >= okunan.satirlar.length)) throw S.hata(400, 'Seçilen satır sayfada yok');
    if (secenek.eslemeVerildi && okunan.imza) {
      db.prepare(`INSERT INTO sgk_sayfa_eslemeleri (sube_id, imza, esleme) VALUES (?, ?, ?) ON CONFLICT(sube_id, imza) DO UPDATE SET esleme = excluded.esleme, guncelleme = datetime('now')`)
        .run(req.sgkSube, okunan.imza, JSON.stringify(secenek.esleme));
    }
    const say = (e) => yazilan.filter((p) => p.eylem === e).length;
    return { tur: okunan.tur, yeni: say('yeni'), degisti: say('degisti'), ayni: say('ayni'), fatura_idler: [...new Set(yazilan.filter((p) => ['yeni', 'degisti'].includes(p.eylem)).map((p) => p.fatura_id).filter(Boolean))] };
  });
  for (const id of kopruIdleri(b) || []) require('./routes/medulaKopru').sayfaSil(id, req.user);
  return sonuc;
}

// Sorun raporu: sayfanın yalnız yapısı. Değerler rapora girmez (medulaRapor.js).
async function rapor(req) {
  const b = req.body || {};
  let sonuc;
  try {
    const girdi = await yapiOku(req, b);
    sonuc = await agirIs.calistir('medulaSayfa', { girdi, secenek: { ...secenekOku(req.sgkSube, b), yapiGerek: true } });
  } catch (err) {
    if (err.sgkHata || /^AGIR_IS/.test(err.code || '')) throw err;
    throw S.hata(400, 'Dosya ya da sayfa okunamadığı için rapor çıkarılamadı');
  }
  return require('./medulaRapor').sayfaRaporu({ ...sonuc, kaynak: kopruIdleri(b) ? 'kopru' : b.metin !== undefined ? 'metin' : 'dosya', kopru: require('./routes/medulaKopru').eslesmeDurumu(req.user) });
}
// Hatırlanan sütun seçimi silinir; sayfa bir dahaki sefere baştan tanınır
function eslemeSil(sube, imza) {
  if (!/^[a-f0-9]{32}$/.test(String(imza))) throw S.hata(400, 'Sayfa düzeni geçersiz');
  return { silinen: db.prepare('DELETE FROM sgk_sayfa_eslemeleri WHERE sube_id = ? AND imza = ?').run(sube, imza).changes };
}

module.exports = { onizle, aktar, girdidenOku, rapor, eslemeSil };
