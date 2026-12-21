// Kendini geliştiren fatura okuma (öğrenen okuma). Akış: yerel OCR -> depo kuralları -> güven puanı. Puan eşiğin
// altındaysa ya da depo henüz "öğrenildi" değilse maskeli görüntü yapay zekâya gider; gelen cevap yerel sonuçla
// alan alan karşılaştırılır ve farklar depo (VKN) bazında öğrenme tablosuna yazılır: metin düzeltmeleri, alan
// etiketleri ve ödeme şekli. Kullanıcının elle düzeltmesi en güçlü kayıttır ve yapay zekânın cevabını ezer.
// Gizlilik: tabloda kişisel veri tutulmaz; yalnız şube, depo VKN'si, kurallar (ürün adı parçası, etiket) ve sayaçlar.
const { db, ayarOku, ayarYaz } = require('./db');
const { kurus, adetOlcekle } = require('./faturaMaliyet');
const { kalemGuveni, kontrolEt } = require('./faturaOku');
const OS = require('./odemeSekli');
const { haricVknKaynagiKaydet } = require('./faturaMetinCoz');

const KIPLER = ['her_zaman', 'emin_degilse', 'kapali'];
const VARSAYILAN_KIP = 'emin_degilse';
const ESIK = 80; // güven puanı bunun altındaysa yapay zekâya sorulur
const OGRENME_SAYISI = 3; // art arda bu kadar tam uyumlu fatura -> depo öğrenildi
const ODEME_SAYISI = 3; // art arda bu kadar tutarlı ödeme şekli cevabı -> yerelde belirlenir
const KURAL_SAYISI = 2; // yapay zekâdan gelen metin/etiket kuralı bu kadar tekrar edince uygulanır
const KULLANICI_SAYACI = 1000; // kullanıcı kuralı yapay zekâ kuralını her zaman ezer
const KURAL_SINIRI = 200; // depo başına en fazla kural
const ODEME_SEKILLERI = ['pesin', 'vadeli', 'haftalik'];
const TARIH_ALANLARI = ['vade_tarihi', 'tarih'];

const subeGecerli = (s) => Number.isSafeInteger(s) && s > 0;
const vknCoz = (x) => {
  const v = String(x ?? '').replace(/\D/g, '');
  return /^\d{10,11}$/.test(v) ? v : null;
};
const katla = (s) => OS.katla(s).replace(/\s+/g, ' ').trim();
const simdi = () => new Date().toISOString().slice(0, 19).replace('T', ' ');

// ---- Ayar: yapay zekâ kontrolü kipi (şube bazında) ----
const kipAnahtari = (subeId) => `fatura_yz_kontrol:${subeId}`;
function kipOku(subeId) {
  if (!subeGecerli(subeId)) return VARSAYILAN_KIP;
  const ham = ayarOku(kipAnahtari(subeId));
  return KIPLER.includes(ham) ? ham : VARSAYILAN_KIP;
}
function kipYaz(subeId, kip) {
  if (!subeGecerli(subeId)) throw Object.assign(new Error('Etkin şube gerekli'), { status: 403 });
  if (!KIPLER.includes(kip)) throw Object.assign(new Error('Geçersiz yapay zekâ kontrol ayarı'), { status: 400 });
  if (kipOku(subeId) !== kip || ayarOku(kipAnahtari(subeId)) === null) ayarYaz(kipAnahtari(subeId), kip);
  return kip;
}

// ---- Eczanenin kendi VKN/TCKN'si (e-Arşiv fatura bilgileri): satıcı VKN'si olarak asla kabul edilmez ----
function kendiVknleri() {
  try {
    const v = vknCoz(require('./eArsiv').ayarlar().vkn);
    return v ? [v] : [];
  } catch {
    return [];
  }
}
haricVknKaynagiKaydet(kendiVknleri);
// Okunan satıcı VKN'si eczanenin kendi numarasıysa (alıcı bloğundan okunmuş) yedek değer (yoksa boş) yazılır
function kendiVknAyikla(baslik, yedek = null) {
  if (!baslik) return false;
  const kendi = kendiVknleri();
  const v = vknCoz(baslik.tedarikci_vkn);
  if (!v || !kendi.includes(v)) return false;
  const y = vknCoz(yedek);
  baslik.tedarikci_vkn = y && !kendi.includes(y) ? y : null;
  return true;
}

// e-Fatura numarası: 3 karakter + yıl + 9 rakam (16 karakter)
const EFATURA_NO = /^[A-Z0-9]{3}20\d{2}\d{9}$/;
// Yapay zekâ numaraya fazladan ya da eksik rakam koyduysa (ör. araya bir "0"), karekod/yerel okumadaki aynı önekli ve bir
// karakter farklı uzunluktaki numara e-fatura desenine uyuyorsa o alınır. Dönüş: düzeltildiyse true.
function faturaNoUzlastir(yzBaslik, aday) {
  const yz = String(yzBaslik?.fatura_no ?? '').replace(/\s+/g, '').toLocaleUpperCase('tr-TR');
  const yerel = String(aday ?? '').replace(/\s+/g, '').toLocaleUpperCase('tr-TR');
  if (!yz || !yerel || yz === yerel || Math.abs(yz.length - yerel.length) !== 1) return false;
  if (yz.slice(0, 3) !== yerel.slice(0, 3) || !EFATURA_NO.test(yerel) || EFATURA_NO.test(yz)) return false;
  yzBaslik.fatura_no = yerel;
  return true;
}

// ---- Depo kaydı ----
function depoGetir(subeId, vkn) {
  return db.prepare('SELECT * FROM fatura_ogrenme_depolari WHERE sube_id = ? AND vkn = ?').get(subeId, vkn) || null;
}
function depoGarantile(subeId, vkn) {
  db.prepare('INSERT OR IGNORE INTO fatura_ogrenme_depolari (sube_id, vkn) VALUES (?, ?)').run(subeId, vkn);
  return depoGetir(subeId, vkn);
}
function depoGuncelle(subeId, vkn, alanlar) {
  const set = Object.keys(alanlar);
  db.prepare(`UPDATE fatura_ogrenme_depolari SET ${set.map((k) => `${k} = ?`).join(', ')}, guncelleme = ? WHERE sube_id = ? AND vkn = ?`)
    .run(...set.map((k) => alanlar[k]), simdi(), subeId, vkn);
}
function kurallar(subeId, vkn) {
  return db.prepare('SELECT * FROM fatura_ogrenme_kurallari WHERE sube_id = ? AND vkn = ? ORDER BY id').all(subeId, vkn);
}
const kuralEtkin = (k) => !k.kapali && (k.kaynak === 'kullanici' || k.sayac >= KURAL_SAYISI);

// Kural ekler ya da sayacını artırır. Kullanıcı kuralı yapay zekâ kuralını ezer; yapay zekâ kullanıcı kuralını değiştiremez.
function kuralYaz(subeId, vkn, { tur, kaynak, anahtar, deger }, faturaId = null) {
  if (!anahtar || !deger || anahtar.length > 60 || deger.length > 60) return;
  const var_ = db.prepare('SELECT * FROM fatura_ogrenme_kurallari WHERE sube_id = ? AND vkn = ? AND tur = ? AND anahtar = ?')
    .get(subeId, vkn, tur, anahtar);
  if (!var_) {
    const sayi = db.prepare('SELECT COUNT(*) AS n FROM fatura_ogrenme_kurallari WHERE sube_id = ? AND vkn = ?').get(subeId, vkn).n;
    if (sayi >= KURAL_SINIRI) return;
    db.prepare(`INSERT INTO fatura_ogrenme_kurallari (sube_id, vkn, tur, kaynak, anahtar, deger, sayac, guncelleme, faturalar)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(subeId, vkn, tur, kaynak, anahtar, deger, kaynak === 'kullanici' ? KULLANICI_SAYACI : 1, simdi(), JSON.stringify(kaynakFaturalar(subeId, faturaId)));
    return;
  }
  if (var_.kaynak === 'kullanici' && kaynak !== 'kullanici') return;
  const ayni = var_.deger === deger && var_.kaynak === kaynak;
  const sayac = kaynak === 'kullanici' ? KULLANICI_SAYACI : ayni ? var_.sayac + 1 : 1;
  db.prepare('UPDATE fatura_ogrenme_kurallari SET kaynak = ?, deger = ?, sayac = ?, guncelleme = ?, faturalar = ? WHERE id = ?')
    .run(kaynak, deger, sayac, simdi(), JSON.stringify([...new Set([...(ayni ? JSON.parse(var_.faturalar) : []), ...kaynakFaturalar(subeId, faturaId)])]), var_.id);
}

// ---- Metin düzeltmesi: ürün adlarında sözcük bazında ("20NG" -> "20MG") ----
const sozcukler = (s) => String(s ?? '').toLocaleUpperCase('tr-TR').split(/\s+/).filter(Boolean);
function mesafe(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 99;
  let onceki = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const satir = [i];
    for (let j = 1; j <= b.length; j++) satir[j] = Math.min(onceki[j] + 1, satir[j - 1] + 1, onceki[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    onceki = satir;
  }
  return onceki[b.length];
}
// Yalnız harf/rakam içeren, aynı uzunluğa yakın ve 1-2 karakter farklı sözcük çiftleri (OCR karıştırması) öğrenilir
const sozcukGecerli = (s) => /^[\p{L}\p{N}.,/%-]{2,30}$/u.test(s);
function metinFarklari(yerelAd, dogruAd) {
  const a = sozcukler(yerelAd);
  const b = sozcukler(dogruAd);
  if (!a.length || a.length !== b.length) return [];
  const farklar = [];
  for (let i = 0; i < a.length; i++) {
    if (a[i] === b[i]) continue;
    const m = mesafe(a[i], b[i]);
    if (m > 2 || m * 2 > Math.max(a[i].length, b[i].length) || !sozcukGecerli(a[i]) || !sozcukGecerli(b[i])) return [];
    farklar.push([a[i], b[i]]);
  }
  return farklar.length <= 3 ? farklar : [];
}
function metinDuzelt(ad, duzeltmeler) {
  if (!duzeltmeler.size || typeof ad !== 'string') return ad;
  const parcalar = ad.split(/(\s+)/);
  let degisti = false;
  const yeni = parcalar.map((p) => {
    const d = duzeltmeler.get(p.toLocaleUpperCase('tr-TR'));
    if (d && !/^\s+$/.test(p)) {
      degisti = true;
      return d;
    }
    return p;
  });
  return degisti ? yeni.join('') : ad;
}

// ---- Alan etiketi: "Ortalama Vade 15.03.2026" -> o satırdaki tarih vade_tarihidir ----
const TARIH_RE = /(\d{1,2})[./-](\d{1,2})[./-](\d{4})/g;
const isoTarih = (g, a, y) => `${y}-${String(a).padStart(2, '0')}-${String(g).padStart(2, '0')}`;
function etiketBul(metin, iso) {
  for (const satir of String(metin || '').split(/\r?\n/)) {
    for (const m of satir.matchAll(TARIH_RE)) {
      if (isoTarih(m[1], m[2], m[3]) !== iso) continue;
      // Tarihin hemen önündeki en çok üç harf sözcüğü etikettir (rakam, kişi verisi taşımaz)
      const once = satir.slice(0, m.index).replace(/[:=|\-–]+\s*$/, '').trim();
      const kelimeler = once.split(/\s+/).filter((k) => /^\p{L}{2,20}\.?$/u.test(k)).slice(-3);
      if (!kelimeler.length || !once.endsWith(kelimeler[kelimeler.length - 1])) continue;
      return katla(kelimeler.join(' '));
    }
  }
  return null;
}
function etiketleTarihBul(metin, etiket) {
  for (const satir of String(metin || '').split(/\r?\n/)) {
    const k = katla(satir);
    const yer = k.indexOf(etiket);
    if (yer < 0) continue;
    // katla uzunluğu korur; etiketten sonraki ilk tarih alınır
    const kalan = satir.replace(/\s+/g, ' ').trim().slice(yer + etiket.length);
    const m = /(\d{1,2})[./-](\d{1,2})[./-](\d{4})/.exec(kalan);
    if (m && /^[\s:=|\-–]*$/.test(kalan.slice(0, m.index))) {
      const iso = isoTarih(m[1], m[2], m[3]);
      if (OS.gecerliGun(iso)) return iso;
    }
  }
  return null;
}

// ---- Güven puanı (0-100) ----
function guvenPuani(sonuc) {
  if (!sonuc || !sonuc.baslik) return 0;
  const b = sonuc.baslik;
  const kalemler = Array.isArray(sonuc.kalemler) ? sonuc.kalemler : [];
  let puan = 100;
  if (!vknCoz(b.tedarikci_vkn)) puan -= 30;
  if (!b.fatura_no) puan -= 20;
  if (b.toplam === null || b.toplam === undefined) puan -= 20;
  if (!b.tarih) puan -= 10;
  if (!kalemler.length) puan -= 30;
  puan -= Math.min(40, kontrolEt(sonuc).length * 10);
  const zayif = kalemler.filter((k) => kalemGuveni(k).uyari_bayraklari.some((f) => f.seviye === 'dusuk' && f.kod !== 'skt_gecmis')).length;
  puan -= Math.min(40, zayif * 10);
  puan -= Math.min(20, (sonuc.kaynak?.uyarilar?.length || 0) * 5);
  return Math.max(0, Math.min(100, puan));
}

// Öğrenilmiş kuralları yerel sonuca uygular (sonuç yerinde değişir). Dönüş: uygulanan kural sayısı.
function kurallariUygula(subeId, sonuc, metin = null) {
  const vkn = vknCoz(sonuc?.baslik?.tedarikci_vkn);
  if (!subeGecerli(subeId) || !vkn) return 0;
  const etkin = kurallar(subeId, vkn).filter(kuralEtkin);
  let sayi = 0;
  const duzeltmeler = new Map(etkin.filter((k) => k.tur === 'metin').map((k) => [k.anahtar, k.deger]));
  for (const k of sonuc.kalemler || []) {
    const yeni = metinDuzelt(k.urun_adi, duzeltmeler);
    if (yeni !== k.urun_adi) {
      k.urun_adi = yeni;
      sayi++;
    }
  }
  for (const k of etkin.filter((x) => x.tur === 'etiket' && TARIH_ALANLARI.includes(x.deger))) {
    const iso = etiketleTarihBul(metin, k.anahtar);
    if (iso && sonuc.baslik[k.deger] !== iso) {
      sonuc.baslik[k.deger] = iso;
      sayi++;
    }
  }
  return sayi;
}

// Yerel okuma için karar: kurallar uygulanır, puan hesaplanır, yapay zekâya sorulup sorulmayacağı belirlenir.
// Öğrenilmiş depoda yerel okuma tutarlılık kontrolünden uyarı alırsa güvenilmez: yapay zekâya sorulur (izin varsa) ve
// bu okuma uyumsuzluk sayılır; depo yeniden öğrenme moduna döner.
function yerelKarar(subeId, sonuc, metin = null) {
  const kip = kipOku(subeId);
  if (sonuc?.baslik) kendiVknAyikla(sonuc.baslik);
  const vkn = vknCoz(sonuc?.baslik?.tedarikci_vkn);
  const uygulanan = sonuc ? kurallariUygula(subeId, sonuc, metin) : 0;
  const puan = guvenPuani(sonuc);
  const depo = vkn && subeGecerli(subeId) ? depoGetir(subeId, vkn) : null;
  const ogrenildi = depo?.durum === 'ogrenildi';
  const tutarsizlik = sonuc?.baslik ? kontrolEt(sonuc) : [];
  let sor = kip === 'her_zaman' || (kip === 'emin_degilse' && (!ogrenildi || puan < ESIK));
  let geriDondu = false;
  if (ogrenildi && kip !== 'kapali' && tutarsizlik.length) {
    sor = true;
    depoGuncelle(subeId, vkn, { durum: 'ogreniyor', ardisik_uyum: 0, son_fark_sayisi: tutarsizlik.length });
    geriDondu = true;
  }
  return { kip, vkn, puan, ogrenildi: ogrenildi && !geriDondu, sor, uygulanan, sonuc, metin, tutarsizlik, geri_dondu: geriDondu };
}

// ---- Karşılaştırma ----
const paraEsit = (a, b, pay = 1n) => {
  const x = kurus(a);
  const y = kurus(b);
  if (x === null || y === null) return x === y;
  const fark = x - y;
  return (fark < 0n ? -fark : fark) <= pay;
};
const metinEsit = (a, b) => String(a ?? '').replace(/\s+/g, '').toLocaleUpperCase('tr-TR') === String(b ?? '').replace(/\s+/g, '').toLocaleUpperCase('tr-TR');
const sayiEsit = (a, b) => (a ?? null) === (b ?? null)
  || (a != null && b != null && Number(a) === Number(b));

// GİB e-fatura/e-arşiv numarası: 3 harf/rakam + yıl + 9 rakam. Yerel okuma bunu bulduysa ve yapay zekânın
// cevabı bu biçimde değilse yanlış olan yapay zekâdır; fark sayılmaz.
const eBelgeNo = (v) => /^[A-Z0-9]{3}20\d{2}\d{9}$/.test(String(v ?? '').replace(/\s+/g, '').toLocaleUpperCase('tr-TR'));

function ocrBelgeNoEsit(a, b) {
  const rakam = { O: '0', Q: '0', I: '1', L: '1', S: '5', B: '8', Z: '2' };
  const katla = (v) => String(v ?? '').replace(/\s+/g, '').toLocaleUpperCase('tr-TR')
    .replace(/[OQILSBZ]/g, (h) => rakam[h]);
  const no = katla(a);
  return /^[A-Z0-9]{16}$/.test(no) && no === katla(b);
}

// Kritik alanlar: fatura no, tarih, vade, toplam, KDV, KDV hariç, kalem sayısı ve her kalemin miktar/MF/tutar/barkodu
function kritikFarklar(yerel, yz) {
  const a = yerel.baslik;
  const b = yz.baslik;
  const farklar = [];
  if (!metinEsit(a.fatura_no, b.fatura_no) && !ocrBelgeNoEsit(a.fatura_no, b.fatura_no)
    && !(eBelgeNo(a.fatura_no) && !eBelgeNo(b.fatura_no))) farklar.push('fatura_no');
  if ((a.tarih || null) !== (b.tarih || null)) farklar.push('tarih');
  if ((a.vade_tarihi || null) !== (b.vade_tarihi || null)) farklar.push('vade_tarihi');
  for (const alan of ['toplam', 'kdv', 'kdv_haric']) if (!paraEsit(a[alan], b[alan])) farklar.push(alan);
  const ka = yerel.kalemler || [];
  const kb = yz.kalemler || [];
  if (ka.length !== kb.length) farklar.push('kalem_sayisi');
  else {
    ka.forEach((k, i) => {
      const y = kb[i];
      // max(0,02 TL, miktar × 0,005 TL); tam kuruş farkı için pay aşağı yuvarlanabilir.
      const miktarPayi = (adetOlcekle(k.miktar) ?? 0n) / 200_000_000n;
      const tutarPayi = miktarPayi > 2n ? miktarPayi : 2n;
      if (!sayiEsit(k.miktar, y.miktar) || !sayiEsit(k.mf ?? 0, y.mf ?? 0)
        || !paraEsit(k.tutar, y.tutar, tutarPayi) || (k.barkod && y.barkod && k.barkod !== y.barkod)) farklar.push(`kalem_${i + 1}`);
    });
  }
  return farklar;
}

// Kalemleri eşler: önce barkod, sonra sıra (sayı eşitse)
function kalemEslesmesi(ka, kb) {
  const ciftler = [];
  const kullanilan = new Set();
  ka.forEach((k, i) => {
    let j = k.barkod ? kb.findIndex((y, jj) => !kullanilan.has(jj) && y.barkod === k.barkod) : -1;
    if (j < 0 && ka.length === kb.length && !kullanilan.has(i)) j = i;
    if (j >= 0) {
      kullanilan.add(j);
      ciftler.push([k, kb[j]]);
    }
  });
  return ciftler;
}

function metinKurallariniOgren(subeId, vkn, ciftler, kaynak, faturaId = null) {
  for (const [yerel, dogru] of ciftler) {
    for (const [yanlis, duzgun] of metinFarklari(yerel.urun_adi, dogru.urun_adi)) {
      kuralYaz(subeId, vkn, { tur: 'metin', kaynak, anahtar: yanlis, deger: duzgun }, faturaId);
    }
  }
}

// Ödeme şekli cevabı: aynı depodan art arda ODEME_SAYISI tutarlı cevap -> yerelde belirlenir. Kullanıcı seçimi ezilmez.
function odemeCevabiYaz(subeId, vkn, sekli, dayanak, kaynak) {
  if (!ODEME_SEKILLERI.includes(sekli)) return;
  const depo = depoGarantile(subeId, vkn);
  const temizDayanak = dayanakTemizle(dayanak);
  if (kaynak === 'kullanici') {
    depoGuncelle(subeId, vkn, { odeme_sekli: sekli, odeme_kaynak: 'kullanici', odeme_ardisik: ODEME_SAYISI, odeme_dayanak: 'Elle seçildi' });
    return;
  }
  if (depo.odeme_kaynak === 'kullanici') return;
  const ardisik = depo.odeme_sekli === sekli ? depo.odeme_ardisik + 1 : 1;
  depoGuncelle(subeId, vkn, { odeme_sekli: sekli, odeme_kaynak: 'yapay_zeka', odeme_ardisik: ardisik, odeme_dayanak: temizDayanak });
}
// Dayanak yalnız kısa ödeme ifadesi olarak saklanır: rakam dizileri ve uzun metin atılır (kişisel veri tutulmaz)
function dayanakTemizle(d) {
  if (typeof d !== 'string') return null;
  const t = d.replace(/\d[\d\s./-]{4,}\d/g, '').replace(/[^\p{L}\p{N}%.,:;()\s-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
  return t || null;
}
function odemeOgrenildi(depo) {
  return Boolean(depo && ODEME_SEKILLERI.includes(depo.odeme_sekli) && (depo.odeme_kaynak === 'kullanici' || depo.odeme_ardisik >= ODEME_SAYISI));
}

// Yapay zekânın boş bıraktığı kimlik alanlarını (fatura no, tarih, VKN) yerel okumadan tamamlar. Dolu yapay zekâ değeri
// asla ezilmez ve boş yerel değerle de değiştirilmez. Dönüş: tamamlanan alan adları.
function yzBosAlanlariTamamla(yzBaslik, yerelBaslik) {
  const doldu = [];
  if (!yzBaslik || !yerelBaslik) return doldu;
  for (const alan of ['fatura_no', 'tarih', 'tedarikci_vkn']) {
    const yz = yzBaslik[alan];
    const yerel = yerelBaslik[alan];
    if ((yz === null || yz === undefined || String(yz).trim() === '') && yerel !== null && yerel !== undefined && String(yerel).trim() !== '') {
      yzBaslik[alan] = yerel;
      doldu.push(alan);
    }
  }
  return doldu;
}

// Yapay zekâ cevabıyla yerel sonucu karşılaştırır ve öğrenir. yerel: yerelKarar() sonucu; yz: normalize edilmiş veri.
function yzIleKarsilastir(subeId, yerel, yz, yedekVkn = null, faturaId = null) {
  const vkn = vknCoz(yz?.baslik?.tedarikci_vkn) || vknCoz(yerel?.vkn) || vknCoz(yedekVkn);
  if (!subeGecerli(subeId) || !vkn || !yz?.baslik) return null;
  const depo = depoGarantile(subeId, vkn);
  const sonuc = yerel?.sonuc && yerel.sonuc.baslik ? yerel.sonuc : null;
  // Ödeme şekli öğrenildiyse o alan için yapay zekânın cevabı artık sayılmaz
  if (!odemeOgrenildi(depo)) odemeCevabiYaz(subeId, vkn, yz.baslik.odeme_sekli, yz.baslik.odeme_dayanak, 'yapay_zeka');
  if (!sonuc) {
    depoGuncelle(subeId, vkn, { yz_cagrisi: depo.yz_cagrisi + 1 });
    return { vkn, farklar: null, durum: depo.durum };
  }
  metinKurallariniOgren(subeId, vkn, kalemEslesmesi(sonuc.kalemler || [], yz.kalemler || []), 'yapay_zeka', faturaId);
  for (const alan of TARIH_ALANLARI) {
    const dogru = yz.baslik[alan];
    if (dogru && sonuc.baslik[alan] !== dogru) {
      const etiket = etiketBul(yerel.metin, dogru);
      if (etiket) kuralYaz(subeId, vkn, { tur: 'etiket', kaynak: 'yapay_zeka', anahtar: etiket, deger: alan }, faturaId);
    }
  }
  const farklar = kritikFarklar(sonuc, yz);
  const ardisik = farklar.length ? 0 : depo.ardisik_uyum + 1;
  const durum = ardisik >= OGRENME_SAYISI ? 'ogrenildi' : 'ogreniyor';
  depoGuncelle(subeId, vkn, {
    ogrenilme_tarihi: durum === 'ogrenildi' && depo.durum !== 'ogrenildi' ? simdi() : depo.ogrenilme_tarihi,
    ardisik_uyum: ardisik, durum, karsilastirma: depo.karsilastirma + 1, yz_cagrisi: depo.yz_cagrisi + 1,
    son_fark_sayisi: farklar.length
  });
  return { vkn, farklar, durum, ardisik };
}

// Yapay zekâya sorulmadan yerelde okunan fatura sayacı
function yerelOkumaSay(subeId, vkn) {
  if (!subeGecerli(subeId) || !vknCoz(vkn)) return;
  const depo = depoGetir(subeId, vkn);
  if (depo) depoGuncelle(subeId, vkn, { yerel_okuma: depo.yerel_okuma + 1 });
}

// Öğrenilen (ya da yapay zekânın bu faturada verdiği) ödeme şeklini faturaya yazar. Belgeden/UBL'den ya da
// kullanıcıdan gelen tespit ezilmez; yalnız belirsiz ya da tedarikçi varsayılanı olan tespit değişir.
function odemeUygula(faturaId, subeId, { yzSekli = null, yzDayanak = null } = {}) {
  const f = db.prepare('SELECT id, tedarikci_vkn, odeme_sekli, odeme_sekli_kaynak FROM faturalar WHERE id = ? AND sube_id = ?').get(faturaId, subeId);
  if (!f || !(f.odeme_sekli_kaynak === null || f.odeme_sekli_kaynak === 'tedarikci_varsayilan' || f.odeme_sekli === 'belirsiz')) return null;
  if (f.odeme_sekli_kaynak === 'kullanici' || f.odeme_sekli_kaynak === 'ubl') return null;
  const vkn = vknCoz(f.tedarikci_vkn);
  const depo = vkn ? depoGetir(subeId, vkn) : null;
  let sekli = null;
  let dayanak = null;
  if (odemeOgrenildi(depo)) {
    sekli = depo.odeme_sekli;
    dayanak = depo.odeme_kaynak === 'kullanici' ? 'Öğrenilen depo kuralı (elle seçim)' : `Öğrenilen depo kuralı (${depo.odeme_ardisik} tutarlı cevap)`;
  } else if (ODEME_SEKILLERI.includes(yzSekli)) {
    sekli = yzSekli;
    dayanak = `Yapay zekâ: ${dayanakTemizle(yzDayanak) || OS.ODEME_SEKLI_ADI[yzSekli]}`;
  }
  if (!sekli) return null;
  db.prepare("UPDATE faturalar SET odeme_sekli = ?, odeme_sekli_kaynak = 'ocr', odeme_sekli_dayanak = ? WHERE id = ? AND sube_id = ?")
    .run(sekli, dayanak.slice(0, 120), faturaId, subeId);
  return sekli;
}

// Kullanıcının elle düzeltmesi: en güçlü kayıt. Ürün adı düzeltmeleri kullanıcı kuralı olur; kritik alan düzeltildiyse
// depo yeniden öğrenme moduna döner. onceki/sonraki: faturaGecmisi.anlikGoruntu.
function kullaniciDuzeltmesi(subeId, onceki, sonraki, faturaId = null) {
  const vkn = vknCoz(sonraki?.tedarikci_vkn) || vknCoz(onceki?.tedarikci_vkn);
  if (!subeGecerli(subeId) || !vkn || !onceki || !sonraki) return null;
  const depo = depoGetir(subeId, vkn);
  if (!depo) return null; // bu depo hiç öğrenilmediyse elle giriş öğrenme kaydı açmaz
  const oncekiKalemler = Array.isArray(onceki.kalemler) ? onceki.kalemler : [];
  const sonrakiKalemler = Array.isArray(sonraki.kalemler) ? sonraki.kalemler : null;
  let kural = 0;
  if (sonrakiKalemler) {
    const ciftler = oncekiKalemler.map((k) => [k, sonrakiKalemler.find((s) => s.id !== null && s.id === k.id)]).filter(([, s]) => s);
    for (const [a, b] of ciftler) kural += metinFarklari(a.urun_adi, b.urun_adi).length;
    metinKurallariniOgren(subeId, vkn, ciftler, 'kullanici', faturaId);
  }
  const kritik = kritikFarklar(
    { baslik: onceki, kalemler: sonrakiKalemler ? oncekiKalemler : [] },
    { baslik: sonraki, kalemler: sonrakiKalemler || [] }
  );
  if (kritik.length || kural) {
    depoGuncelle(subeId, vkn, { durum: 'ogreniyor', ardisik_uyum: 0, kullanici_duzeltmesi: depo.kullanici_duzeltmesi + 1 });
  }
  return { vkn, kritik, kural };
}
function kullaniciOdemeSecimi(subeId, vkn, sekli) {
  const v = vknCoz(vkn);
  if (!subeGecerli(subeId) || !v || !ODEME_SEKILLERI.includes(sekli)) return;
  const depo = depoGetir(subeId, v);
  if (!depo) return;
  if (depo.odeme_sekli !== sekli || depo.odeme_kaynak !== 'kullanici') {
    odemeCevabiYaz(subeId, v, sekli, null, 'kullanici');
    depoGuncelle(subeId, v, { durum: 'ogreniyor', ardisik_uyum: 0, kullanici_duzeltmesi: depo.kullanici_duzeltmesi + 1 });
  }
}

// ---- Panel ----
function depoListesi(subeId) {
  if (!subeGecerli(subeId)) return [];
  const sayac = new Map(db.prepare(`SELECT vkn, COUNT(*) AS n, SUM(CASE WHEN kapali = 0 AND (kaynak = 'kullanici' OR sayac >= ?) THEN 1 ELSE 0 END) AS etkin
    FROM fatura_ogrenme_kurallari WHERE sube_id = ? GROUP BY vkn`).all(KURAL_SAYISI, subeId).map((r) => [r.vkn, r]));
  // Depo adı tedarikçi kartından gelir (öğrenme tablosunda ad tutulmaz)
  const adlar = new Map(db.prepare('SELECT vergi_no, firma_adi FROM tedarikciler WHERE vergi_no IS NOT NULL').all().map((t) => [t.vergi_no, t.firma_adi]));
  return db.prepare('SELECT * FROM fatura_ogrenme_depolari WHERE sube_id = ? ORDER BY guncelleme DESC, vkn').all(subeId).map((d) => ({
    vkn: d.vkn, ad: adlar.get(d.vkn) || null, durum: d.durum, ardisik_uyum: d.ardisik_uyum, gereken: OGRENME_SAYISI,
    karsilastirma: d.karsilastirma, yz_cagrisi: d.yz_cagrisi, yerel_okuma: d.yerel_okuma, kullanici_duzeltmesi: d.kullanici_duzeltmesi,
    kural_sayisi: sayac.get(d.vkn)?.n || 0, etkin_kural: sayac.get(d.vkn)?.etkin || 0,
    odeme_sekli: d.odeme_sekli, odeme_ardisik: d.odeme_ardisik, odeme_kaynak: d.odeme_kaynak, odeme_ogrenildi: odemeOgrenildi(d),
    guncelleme: d.guncelleme, ogrenilme_tarihi: d.ogrenilme_tarihi
  }));
}
// Kaynak kimliği yalnız aynı şubedeki faturadan kabul edilir.
function kaynakFaturalar(subeId, id) {
  return Number.isSafeInteger(id) && db.prepare('SELECT id FROM faturalar WHERE id = ? AND sube_id = ?').get(id, subeId) ? [id] : [];
}
function gecmis(subeId, vkn) {
  return kurallar(subeId, vkn).map((k) => ({ ...k, etkin: kuralEtkin(k),
    faturalar: JSON.parse(k.faturalar).flatMap((id) => {
      const f = db.prepare('SELECT id, fatura_no FROM faturalar WHERE id = ? AND sube_id = ?').get(id, subeId);
      return f ? [f] : [];
    })
  }));
}
function kuralKapat(subeId, vkn, id) {
  const degisti = db.prepare('UPDATE fatura_ogrenme_kurallari SET kapali = 1 WHERE id = ? AND sube_id = ? AND vkn = ? AND kapali = 0').run(id, subeId, vkn).changes;
  if (degisti) depoGuncelle(subeId, vkn, { durum: 'ogreniyor', ardisik_uyum: 0 });
  return degisti > 0;
}
function yedekBilgisi(subeId) {
  return db.prepare('SELECT vkn, olusturma FROM fatura_ogrenme_yedegi WHERE sube_id = ?').get(subeId) || null;
}
function sifirla(subeId, vkn) {
  const v = vknCoz(vkn);
  if (!subeGecerli(subeId) || !v) return false;
  const depo = depoGetir(subeId, v);
  if (!depo) return false;
  db.exec('SAVEPOINT ogrenme_sifirla');
  try {
    db.prepare(`INSERT OR REPLACE INTO fatura_ogrenme_yedegi (sube_id, vkn, durum) VALUES (?, ?, ?)`)
      .run(subeId, v, JSON.stringify({ depo, kurallar: kurallar(subeId, v) }));
    db.prepare('DELETE FROM fatura_ogrenme_kurallari WHERE sube_id = ? AND vkn = ?').run(subeId, v);
    db.prepare('DELETE FROM fatura_ogrenme_depolari WHERE sube_id = ? AND vkn = ?').run(subeId, v);
    db.exec('RELEASE ogrenme_sifirla');
    return true;
  } catch (err) { db.exec('ROLLBACK TO ogrenme_sifirla; RELEASE ogrenme_sifirla'); throw err; }
}
function geriAl(subeId) {
  if (!subeGecerli(subeId)) return false;
  const y = db.prepare('SELECT * FROM fatura_ogrenme_yedegi WHERE sube_id = ?').get(subeId);
  if (!y) return false;
  const d = JSON.parse(y.durum);
  db.exec('SAVEPOINT ogrenme_geri');
  try {
    db.prepare('DELETE FROM fatura_ogrenme_kurallari WHERE sube_id = ? AND vkn = ?').run(subeId, y.vkn);
    db.prepare('DELETE FROM fatura_ogrenme_depolari WHERE sube_id = ? AND vkn = ?').run(subeId, y.vkn);
    const ekle = (tablo, satir) => {
      const alanlar = Object.keys(satir).filter((a) => a !== 'id');
      db.prepare(`INSERT INTO ${tablo} (${alanlar.join(',')}) VALUES (${alanlar.map(() => '?').join(',')})`).run(...alanlar.map((a) => satir[a]));
    };
    ekle('fatura_ogrenme_depolari', d.depo);
    for (const k of d.kurallar) ekle('fatura_ogrenme_kurallari', k);
    db.prepare('DELETE FROM fatura_ogrenme_yedegi WHERE sube_id = ?').run(subeId);
    db.exec('RELEASE ogrenme_geri');
    return true;
  } catch (err) { db.exec('ROLLBACK TO ogrenme_geri; RELEASE ogrenme_geri'); throw err; }
}

module.exports = {
  KIPLER, VARSAYILAN_KIP, ESIK, OGRENME_SAYISI, ODEME_SAYISI, KURAL_SAYISI,
  kipOku, kipYaz, yzBosAlanlariTamamla, kendiVknleri, kendiVknAyikla, faturaNoUzlastir, guvenPuani, kurallariUygula, yerelKarar, yzIleKarsilastir, yerelOkumaSay, odemeUygula,
  kullaniciDuzeltmesi, kullaniciOdemeSecimi, depoListesi, sifirla, geriAl, yedekBilgisi, gecmis, kuralKapat, metinFarklari, etiketBul, etiketleTarihBul, kritikFarklar, depoGetir
};
