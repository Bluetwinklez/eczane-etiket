// TITCK Ilac Takip Sistemi bildirimleri. Karekodlu hareketler kuyruga yazilir; arka plandaki
// gonderici ayni turdekileri toplu SOAP bildirimine cevirir. Alan adlari "ITS Web Servisleri
// Kilavuzu 1.2" (TITCK) ile aynidir. Servis adresleri ITS'nin eczaneye verdigi WSDL'lerden girilir.
const { db, ayarOku, ayarYaz } = require('../db');
const { bakimda } = require('../yazmaKilidi');
const X = require('./xml');

// tip -> SOAP govdesi
const SERVISLER = {
  satis: { ad: 'Satış', ns: 'http://its.iegm.gov.tr/bildirim/BR/v1/Satis/EczaneSatis', istek: 'EczaneSatisBildirim', dt: 'S' },
  satis_iptal: { ad: 'Satış iptal', ns: 'http://its.iegm.gov.tr/bildirim/BR/v1/SatisIptal/EczaneSatisIptal', istek: 'EczaneSatisIptalBildirim', dt: 'C' },
  alim: { ad: 'Mal alım', ns: 'http://its.iegm.gov.tr/notification/receipt', istek: 'ReceiptRequest', urunler: 'PRODUCTS', urun: 'PRODUCT' },
  iade: { ad: 'Mal iade (depoya)', ns: 'http://its.iegm.gov.tr/p2/notification/return', istek: 'ReturnRequest', urunler: 'PRODUCTS', urun: 'PRODUCT', togln: true },
  devir: { ad: 'Mal devir (eczaneye)', ns: 'http://its.iegm.gov.tr/notification/BR/v1/Transfer/General', istek: 'TransferRequest', urunler: 'PRODUCTS', urun: 'PRODUCT', togln: true },
  deaktivasyon: { ad: 'Deaktivasyon', ns: 'http://its.iegm.gov.tr/bildirim/BR/v1/Deaktivasyon', istek: 'DeaktivasyonBildirim', dt: 'D' }
};
// Sik gorulen uyari kodlari (tam liste TITCK sitesinde)
const KODLAR = { '00000': 'Başarılı', 11004: 'Yanlış GTIN: bu numarada kayıtlı ürün yok', 10203: 'Ürün sistemde bulunamadı', 10219: 'Ürün satış iptaline uygun değil', 10222: 'Ürün iadeye uygun değil', 10303: 'Ürün alıma uygun değil' };

const anahtar = (subeId) => 'kamu:its:' + subeId;
function ayarlar(subeId) {
  let a = {};
  try {
    a = JSON.parse(ayarOku(anahtar(subeId)) || '{}') || {};
  } catch {
    a = {};
  }
  return {
    mod: ['kapali', 'deneme', 'canli'].includes(a.mod) ? a.mod : 'kapali',
    // Kayit bozuksa (elle degistirilmis veri, eski yedek) yanlis tipteki deger istege yazilmaz: alan bos sayilir
    gln: typeof a.gln === 'string' && GLN.test(a.gln) ? a.gln : '',
    elden_gln: typeof a.elden_gln === 'string' && GLN.test(a.elden_gln) ? a.elden_gln : '',
    adresler: Object.fromEntries(Object.keys(SERVISLER).map((t) => [t, a.adresler && typeof a.adresler[t] === 'string' ? a.adresler[t] : ''])),
    bildirimler: Object.fromEntries(['alim', 'satis', 'satis_iptal'].map((t) => [t, !(a.bildirimler && a.bildirimler[t] === false)]))
  };
}
const GLN = /^\d{13}$/;
// Kimlik bilgisi (Basic) bu adrese gonderilir: yalnizca resmi kamu alan adlarina izin verilir
const RESMI_ALANLAR = ['saglik.gov.tr', 'its.gov.tr', 'titck.gov.tr'];
function itsAdresiUygun(v) {
  let u;
  try {
    u = new URL(v);
  } catch {
    return false;
  }
  if (u.protocol !== 'https:' || u.username || u.password || (u.port && u.port !== '443')) return false;
  const h = u.hostname.toLowerCase();
  return RESMI_ALANLAR.some((a) => h === a || h.endsWith('.' + a));
}
function ayarKaydet(subeId, g) {
  const a = ayarlar(subeId);
  if (g.mod !== undefined) {
    if (!['kapali', 'deneme', 'canli'].includes(g.mod)) throw new X.KamuHatasi('Geçersiz İTS modu');
    a.mod = g.mod;
  }
  for (const alan of ['gln', 'elden_gln']) {
    if (g[alan] === undefined) continue;
    const v = String(g[alan]).trim();
    if (v && !GLN.test(v)) throw new X.KamuHatasi('GLN 13 haneli sayı olmalı');
    a[alan] = v;
  }
  if (g.adresler && typeof g.adresler === 'object') {
    for (const t of Object.keys(SERVISLER)) {
      if (g.adresler[t] === undefined) continue;
      const v = String(g.adresler[t]).trim();
      if (v && !itsAdresiUygun(v)) throw new X.KamuHatasi('Servis adresi yalnızca https:// ile başlayan resmi İTS (saglik.gov.tr / its.gov.tr / titck.gov.tr) adresi olabilir');
      a.adresler[t] = v;
    }
  }
  if (g.bildirimler !== undefined) {
    if (!g.bildirimler || typeof g.bildirimler !== 'object' || Array.isArray(g.bildirimler)) throw new X.KamuHatasi('Bildirim ayarları nesne olmalı');
    for (const t of ['alim', 'satis', 'satis_iptal']) {
      if (!Object.hasOwn(g.bildirimler, t)) continue;
      if (typeof g.bildirimler[t] !== 'boolean') throw new X.KamuHatasi('Bildirim seçimi açık ya da kapalı olmalı');
      a.bildirimler[t] = g.bildirimler[t];
    }
  }
  if (a.mod === 'canli' && !a.gln) throw new X.KamuHatasi('Canlı mod için eczane GLN numarası gerekli');
  ayarYaz(anahtar(subeId), JSON.stringify(a));
  return a;
}

// Servisin verdigi hata bu kadar denemeden sonra durur; eczaci bakip elle tekrar dener
const EN_COK_DENEME = 5;

function kimlik(subeId) {
  const k = process.env['ITS_KULLANICI_' + subeId] || process.env.ITS_KULLANICI;
  const s = process.env['ITS_SIFRE_' + subeId] || process.env.ITS_SIFRE;
  return k && s ? { kullanici: k, sifre: s } : null;
}

function durum(subeId) {
  const a = ayarlar(subeId);
  const say = db.prepare('SELECT durum, COUNT(*) AS n FROM its_bildirimleri WHERE sube_id = ? AND deneme_kaydi = 0 GROUP BY durum').all(subeId);
  const denemeSayisi = db.prepare('SELECT COUNT(*) AS n FROM its_bildirimleri WHERE sube_id = ? AND deneme_kaydi = 1').get(subeId).n;
  const eksikAdres = Object.keys(SERVISLER).filter((t) => !a.adresler[t]);
  // Takilan: 5 denemede gonderilemeyen (elle "tekrar dene" bekleyen) bildirimler
  const ozet = db.prepare(
    `SELECT SUM(CASE WHEN durum = 'hata' AND deneme >= ${EN_COK_DENEME} THEN 1 ELSE 0 END) AS takilan,
       MIN(CASE WHEN durum IN ('bekliyor', 'hata') THEN olusturma END) AS en_eski_bekleyen,
       MAX(CASE WHEN durum = 'gonderildi' THEN gonderim END) AS son_basarili
     FROM its_bildirimleri WHERE sube_id = ? AND deneme_kaydi = 0`
  ).get(subeId);
  return {
    ...a, kimlik_var: Boolean(kimlik(subeId)), eksik_adres: eksikAdres, kuyruk: Object.fromEntries(say.map((r) => [r.durum, r.n])), deneme_kaydi: denemeSayisi,
    takilan: ozet.takilan || 0, en_eski_bekleyen: ozet.en_eski_bekleyen || null, son_basarili: ozet.son_basarili || null
  };
}

// Karekod hareketinden kuyruk kaydi (its.hareketYaz cagirir). Kapaliyken kuyruk tutulmaz:
// sonradan acildiginda eski hareketler (elle bildirilmis olabilir) gonderilmesin.
function kuyrugaEkle({ subeId, tip, k, satisId = null, togln = null, belge = null, ds = null, hareketId = null }) {
  const a = ayarlar(subeId);
  if (a.mod === 'kapali') return null;
  if (['alim', 'satis', 'satis_iptal'].includes(tip) && !a.bildirimler[tip]) return null;
  return db.prepare(
    `INSERT INTO its_bildirimleri (sube_id, tip, gtin, seri_no, parti_no, skt, satis_id, togln, belge, ds, karekod_hareket_id, deneme_kaydi)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(subeId, tip, String(k.gtin), String(k.seri_no), k.parti_no || '', k.skt || null, satisId, togln, belge ? JSON.stringify(belge) : null, ds, hareketId, a.mod === 'deneme' ? 1 : 0).lastInsertRowid;
}

const urunXml = (u, etiket = 'URUN') =>
  `<${etiket}><GTIN>${X.kacis(String(u.gtin).padStart(14, '0'))}</GTIN><BN>${X.kacis(u.parti_no || '')}</BN><SN>${X.kacis(u.seri_no)}</SN>${u.skt ? `<XD>${X.kacis(u.skt)}</XD>` : ''}</${etiket}>`;

function istekGovdesi(tip, a, grup) {
  const s = SERVISLER[tip];
  const ilk = grup[0];
  const belge = ilk.belge ? JSON.parse(ilk.belge) : {};
  let ic;
  if (tip === 'satis') {
    ic = `<DT>S</DT><FR>${a.gln}</FR><TO>${a.elden_gln}</TO>
      <BELGE>${belge.DD ? `<DD>${X.kacis(belge.DD)}</DD>` : ''}${belge.DN ? `<DN>${X.kacis(String(belge.DN).slice(0, 20))}</DN>` : ''}</BELGE>
      <URUNLER>${grup.map((u) => urunXml(u)).join('')}</URUNLER>`;
  } else if (tip === 'satis_iptal') {
    ic = `<DT>C</DT><FR>${a.gln}</FR><TO>${a.elden_gln}</TO><BELGE><EID></EID><RKN></RKN></BELGE>
      <URUNLER>${grup.map((u) => urunXml(u)).join('')}</URUNLER>`;
  } else if (tip === 'deaktivasyon') {
    ic = `<DT>D</DT><FR>${a.gln}</FR><DS>${X.kacis(ilk.ds || '')}</DS>${belge.ISACIKLAMA ? `<ISACIKLAMA>${X.kacis(String(belge.ISACIKLAMA).slice(0, 100))}</ISACIKLAMA>` : ''}
      <URUNLER>${grup.map((u) => urunXml(u)).join('')}</URUNLER>`;
  } else {
    ic = `${s.togln ? `<TOGLN>${X.kacis(ilk.togln || '')}</TOGLN>` : ''}<${s.urunler}>${grup.map((u) => urunXml(u, s.urun)).join('')}</${s.urunler}>`;
  }
  return X.zarf(`<its:${s.istek}>${ic}</its:${s.istek}>`, { ad: { its: s.ns } });
}

// Yanittaki urun bazli UC kodlari: 00000 basarili
function sonuclariCoz(xml) {
  const no = X.deger(xml, 'BILDIRIMID') || X.deger(xml, 'NOTIFICATIONID');
  const urunler = [...X.bloklar(xml, 'URUNDURUM'), ...X.bloklar(xml, 'PRODUCT')].map((b) => ({
    gtin: (X.deger(b, 'GTIN') || '').replace(/^0+/, ''),
    seri_no: (X.deger(b, 'SN') || '').trim(),
    kod: (X.deger(b, 'UC') || '').trim()
  }));
  return { bildirim_no: no, urunler };
}

// Her subenin gonderimi ayri kilitlenir: bir subenin yavas gonderimi digerini bekletmez
const calisanlar = new Set();
// Bekleyenleri gonder (tip + karsi GLN bazinda en fazla 100'erli gruplar)
async function gonder(subeId) {
  if (calisanlar.has(subeId)) return { atlandi: true };
  calisanlar.add(subeId);
  const ozet = { gonderilen: 0, basarili: 0, hatali: 0 };
  try {
    const a = ayarlar(subeId);
    if (a.mod === 'kapali') return ozet;
    const bekleyen = db.prepare(
      // Kutu basina sira korunur: ayni kutunun daha eski bir bildirimi hala gonderilemediyse (beklemede ya da takili)
      // sonraki bildirimi (ornegin satisin iptali) one gecmez; yoksa ITS iptali reddeder, satis sonradan gecer
      // ve kutu ITS'de satilmis kalir.
      `SELECT * FROM its_bildirimleri b WHERE sube_id = ? AND durum IN ('bekliyor', 'hata') AND deneme < ${EN_COK_DENEME}
       AND deneme_kaydi = ? AND (sonraki_deneme IS NULL OR sonraki_deneme <= datetime('now'))
       AND NOT EXISTS (SELECT 1 FROM its_bildirimleri o WHERE o.sube_id = b.sube_id AND o.gtin = b.gtin AND o.seri_no = b.seri_no
         AND o.id < b.id AND o.deneme_kaydi = b.deneme_kaydi AND o.durum IN ('bekliyor', 'hata')
         AND (o.deneme >= ${EN_COK_DENEME} OR o.sonraki_deneme > datetime('now')))
       ORDER BY id LIMIT 500`
    ).all(subeId, a.mod === 'deneme' ? 1 : 0);
    const kutu = (u) => `${u.gtin}|${u.seri_no}`;
    // Kutu basina henuz sonuclanmamis bildirimler: bir kutunun bildirimi, daha eskisi sonuclanmadan gonderilmez
    // (gruplar tipe gore kuruldugundan sira kendiliginden korunmaz); bekleyen bir sonraki tura kalir
    const sonuclanmamis = new Map();
    for (const b of bekleyen) {
      if (!sonuclanmamis.has(kutu(b))) sonuclanmamis.set(kutu(b), new Set());
      sonuclanmamis.get(kutu(b)).add(b.id);
    }
    const eskisiBekliyor = (u) => [...sonuclanmamis.get(kutu(u))].some((id) => id < u.id);
    const anahtarlar = new Map();
    for (const b of bekleyen) {
      const g = `${b.tip}|${b.togln || ''}|${b.ds || ''}|${b.tip === 'satis' ? b.satis_id || '' : ''}`;
      if (!anahtarlar.has(g)) anahtarlar.set(g, []);
      anahtarlar.get(g).push(b);
    }
    // 100'den fazla kutu ayni turda 100'erli bildirimlere bolunur (sonraki tura kalmaz)
    const gruplar = [];
    for (const liste of anahtarlar.values()) for (let i = 0; i < liste.length; i += 100) gruplar.push(liste.slice(i, i + 100));
    const isaretle = db.prepare(
      `UPDATE its_bildirimleri SET durum = ?, uyari_kodu = ?, son_hata = ?, bildirim_no = ?, deneme = deneme + 1,
         gonderim = datetime('now'), sonraki_deneme = ? WHERE id = ?`
    );
    // Gecici hata (internet yok, servis kapali, ayar eksik): deneme hakki bitmez, en gec saatte bir tekrar denenir
    const ertele = db.prepare(
      `UPDATE its_bildirimleri SET durum = 'hata', uyari_kodu = ?, son_hata = ?, deneme = MIN(deneme + 1, ${EN_COK_DENEME - 1}),
         gonderim = datetime('now'), sonraki_deneme = ? WHERE id = ?`
    );
    const belirsizYap = db.prepare('UPDATE its_bildirimleri SET belirsiz = 1 WHERE id = ?');
    const belirsizYaz = db.prepare('UPDATE its_bildirimleri SET belirsiz = ? WHERE id = ?');
    const sonra = (dk) => new Date(Date.now() + dk * 60000).toISOString().replace('T', ' ').slice(0, 19);
    for (const tumGrup of gruplar) {
      const grup = tumGrup.filter((u) => !eskisiBekliyor(u));
      if (!grup.length) continue;
      if (bakimda()) break; // geri yükleme bekliyor: kalanlar sonraki turda gönderilir
      const tip = grup[0].tip;
      ozet.gonderilen += grup.length;
      let yolda = false;
      try {
        let sonuc;
        if (a.mod === 'deneme') {
          sonuc = { bildirim_no: 'DENEME', urunler: grup.map((u) => ({ gtin: String(u.gtin).replace(/^0+/, ''), seri_no: u.seri_no, kod: '00000' })) };
        } else {
          const k = kimlik(subeId);
          if (!k) throw new X.KamuHatasi('İTS kullanıcı adı/şifresi ayarlı değil (.env: ITS_KULLANICI, ITS_SIFRE)', null, 'ayar');
          if (!a.gln) throw new X.KamuHatasi('Eczane GLN numarası girilmemiş', null, 'ayar');
          if (!a.adresler[tip]) throw new X.KamuHatasi(`${SERVISLER[tip].ad} servis adresi girilmemiş`, null, 'ayar');
          if (!itsAdresiUygun(a.adresler[tip])) throw new X.KamuHatasi(`${SERVISLER[tip].ad} servis adresi resmi İTS adresi değil`, null, 'ayar');
          if (['satis', 'satis_iptal'].includes(tip) && !a.elden_gln) throw new X.KamuHatasi('Elden satış GLN numarası girilmemiş', null, 'ayar');
          const istek = istekGovdesi(tip, a, grup);
          // Istek yola cikmadan once isaretlenir: yanit gelmeden program kapanirsa (elektrik kesintisi, cokme)
          // bildirim ITS'ye ulasmis olabilir; sonraki red buna gore aciklanir. Kesin yanit gelince isaret kalkar.
          for (const u of grup) belirsizYap.run(u.id);
          yolda = true;
          const yanit = await X.soapGonder(a.adresler[tip], istek, k);
          sonuc = sonuclariCoz(yanit);
          // Hic urun sonucu yoksa yanit anlasilmamistir (ornegin ara sunucu sayfasi): reddedildi sayilmaz, tekrar denenir
          // Anlasilmayan yanitta bildirim ITS'ye ulasmis olabilir: isaret kalir
          if (!sonuc.urunler.length) throw Object.assign(new X.KamuHatasi('İTS yanıtı anlaşılamadı (ürün sonucu yok)'), { anlasilmadi: true });
          for (const u of grup) belirsizYaz.run(0, u.id);
          yolda = false;
        }
        for (const u of grup) {
          const r = sonuc.urunler.find((x) => x.seri_no === String(u.seri_no).trim() && x.gtin === String(u.gtin).replace(/^0+/, ''));
          const kod = r ? r.kod : null;
          sonuclanmamis.get(kutu(u)).delete(u.id);
          if (kod === '00000') {
            ozet.basarili++;
            isaretle.run('gonderildi', kod, null, sonuc.bildirim_no, null, u.id);
          } else {
            ozet.hatali++;
            // Urun bazli red: tekrar denemek ise yaramaz; eczaci kontrol eder
            // Onceki denemede yanit alinamadiysa bildirim ITS'ye o zaman ulasmis olabilir: bu red "zaten bildirildi"
            // anlamina gelebilir. Kod tahmin edilmez; eczaciya ITS ekranindan bakmasi soylenir.
            const neden = kod ? KODLAR[kod] || 'İTS uyarı kodu ' + kod : 'Yanıtta bu ürün yok';
            const not = u.belirsiz ? ' — Önceki denemede İTS yanıt vermemişti; bildirim o sırada ulaşmış olabilir. İTS ekranından kutunun durumuna bakın.' : '';
            isaretle.run('reddedildi', kod, (neden + not).slice(0, 300), sonuc.bildirim_no, null, u.id);
          }
        }
      } catch (err) {
        // Beklenmeyen hata (ornegin bozuk kayit) da kayda islenir: tek bozuk kayit butun kuyrugu durdurmasin
        ozet.hatali += grup.length;
        const gecici = err.tur === 'baglanti' || err.tur === 'ayar';
        for (const u of grup) {
          // Artan bekleme ile tekrar denenir (5, 15, 45 dk...); gecici hatada en fazla 60 dk
          const dk = 5 * Math.pow(3, u.deneme);
          const mesaj = String(err.message).slice(0, 300);
          // Istek gitmis ama yanit gelmemis olabilir: sonraki red buna gore aciklanir
          if (err.tur === 'baglanti') belirsizYap.run(u.id);
          // Servis kesin bir hata yaniti verdi: bildirim islenmedi, onceki isaret neyse o kalir
          else if (yolda && !err.anlasilmadi) belirsizYaz.run(u.belirsiz ? 1 : 0, u.id);
          if (gecici) ertele.run(err.kod || null, mesaj, sonra(Math.min(dk, 60)), u.id);
          else isaretle.run('hata', err.kod || null, mesaj, null, sonra(dk), u.id);
        }
        // Servise ulasilamiyor ya da sifre kabul edilmedi: kalan gruplar bu turda denenmez
        // (her biri icin beklemek ve yanlis sifreyle hesabi kilitletmek yerine sonraki tura birakilir)
        if (err.tur === 'baglanti' || err.tur === 'yetki') {
          ozet.durduruldu = err.tur;
          break;
        }
      }
    }
    return ozet;
  } finally {
    calisanlar.delete(subeId);
  }
}

// 5 denemede gonderilemeyenlerin hepsini yeniden kuyruga al (reddedilenlere dokunmaz)
function takilanlariTekrarDene(subeId) {
  return db.prepare(
    `UPDATE its_bildirimleri SET durum = 'bekliyor', deneme = 0, sonraki_deneme = NULL
     WHERE sube_id = ? AND durum = 'hata' AND deneme >= ${EN_COK_DENEME} AND deneme_kaydi = 0`
  ).run(subeId).changes;
}

function tekrarDene(subeId, id) {
  return db.prepare(
    "UPDATE its_bildirimleri SET durum = 'bekliyor', deneme = 0, sonraki_deneme = NULL WHERE id = ? AND sube_id = ? AND durum IN ('hata', 'reddedildi')"
  ).run(id, subeId).changes;
}

module.exports = { SERVISLER, KODLAR, itsAdresiUygun, ayarlar, ayarKaydet, durum, kuyrugaEkle, istekGovdesi, sonuclariCoz, gonder, tekrarDene, takilanlariTekrarDene };
