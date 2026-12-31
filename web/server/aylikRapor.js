const { iptalsizSatis } = require('./satisIptali');
const { ciroKalemleri } = require('./netCiro');
const { db, ayarOku, ayarYaz } = require('./db');
const { arkaIs } = require('./yazmaKilidi');
const { yerelSimdi, sqlYerelGun } = require('./zaman');
const { gonder } = require('./gunSonuOzeti');
const { pdfAkisi } = require('./export');
const { cariRaporSatirlari } = require('./cariDonem');

const ANAHTAR = 'aylik_yonetici_raporu:';
const VARSAYILAN = { aktif: false, adres: '', saat: '08:00' };
const tl = (n) => (Math.abs(n) < 0.005 ? 0 : Number(n || 0)).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' TL';

function oAy(simdi = yerelSimdi()) {
  return simdi.toISOString().slice(0, 7);
}

function oncekiAy(simdi = yerelSimdi()) {
  return new Date(Date.UTC(simdi.getUTCFullYear(), simdi.getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
}

function ayAraligi(ay) {
  const bas = ay + '-01';
  const bit = db.prepare("SELECT date(?, '+1 month', '-1 day') AS gun").get(bas).gun;
  return { bas, bit };
}

function ayarGetir(sube) {
  const { nesneOku, tipliBirlestir } = require('./ayarJson');
  return tipliBirlestir(VARSAYILAN, nesneOku(ayarOku(ANAHTAR + sube)), { saat: (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v) });
}

function ayarKaydet(sube, ayar) {
  ayarYaz(ANAHTAR + sube, JSON.stringify(ayar));
  return ayar;
}

function raporVerisi(sube, ay) {
  const { bas, bit } = ayAraligi(ay);
  const { ozetHesapla } = require('./routes/muhasebe');
  const { urunKar, personelPerformansi } = require('./routes/raporlar');
  const { depoKarsilastirma } = require('./routes/faturalar');
  const ozet = ozetHesapla(sube, bas, bit);
  const subeAdi = db.prepare('SELECT ad FROM subeler WHERE id = ?').get(sube).ad;
  const ayda = (t) => `${t}.sube_id = ? AND ${sqlYerelGun(`${t}.tarih`)} BETWEEN ? AND ?`;
  const cokSatan = db.prepare(`SELECT MAX(ilac_adi) AS ad, SUM(adet) AS adet FROM (${ciroKalemleri(ayda('sa'), ayda('i'))})
    GROUP BY ilac_id HAVING SUM(adet) > 0 ORDER BY adet DESC, ad LIMIT 10`).all(sube, bas, bit, sube, bas, bit);
  const zararli = urunKar(sube, bas, bit).filter((k) => k.zararina_adet > 0).slice(0, 10);
  const depo = depoKarsilastirma(sube, { bas, bit });
  const skt = db.prepare(`SELECT COALESCE(SUM(k.adet), 0) AS adet,
      ROUND(COALESCE(SUM(k.adet * k.birim_maliyet), 0), 2) AS kayip
    FROM imha_kalemleri k JOIN imhalar i ON i.id = k.imha_id
    WHERE i.sube_id = ? AND i.geri_alma_tarihi IS NULL AND ${sqlYerelGun('i.tarih')} BETWEEN ? AND ?
      AND k.skt IS NOT NULL AND k.skt < ${sqlYerelGun('i.tarih')}`)
    .get(sube, bas, bit);
  const toplamTasarruf = depo.urunler.filter((u) => u.depo_sayisi > 1).reduce((t, u) => t + u.olasi_tasarruf, 0);
  return { ay, sube_adi: subeAdi, ozet, cok_satan: cokSatan, zararli, olasi_tasarruf: Math.round(toplamTasarruf * 100) / 100,
    skt, transfer_kayip: require('./transferEksik').kayipOzeti(sube, bas, bit), personel: personelPerformansi(sube, bas, bit), alis_arsivi: alisArsivOzeti(sube, ay) };
}

// Fatura paketi 14: kapanmış ayın arşivlenmiş alış raporu sürümü (kapanış anındaki tutarlar).
function alisArsivOzeti(sube, ay) {
  const son = require('./alisRaporu').sonSurum(sube, ay);
  if (!son) return null;
  const { meta, veri } = son;
  return { surum: meta.surum, durum: meta.durum, neden: meta.neden, olusturma: meta.olusturma,
    toplamlar: veri.a_genel.map((g) => ({ para_birimi: g.para_birimi, toplam: g.toplam })),
    haric_belge: veri.haric_belgeler.length };
}

function pdfRapor(rapor) {
  const satirlar = [];
  function ekle(bolum, olcut, deger) {
    satirlar.push({ bolum, olcut, deger });
  }
  ekle('Finans', 'Net hasılat', tl(rapor.ozet.net_hasilat));
  ekle('Finans', 'Brüt kâr', tl(rapor.ozet.brut_kar));
  ekle('Finans', 'Net kâr', tl(rapor.ozet.net_kar));
  if (rapor.ozet.maliyeti_eksik) ekle('Finans', 'Maliyeti eksik satış (kâra katılmadı)', rapor.ozet.maliyeti_eksik);
  ekle('Finans', 'Satış adedi', rapor.ozet.satis_adedi);
  const alis = rapor.ozet.kesinlesmis_alis;
  for (const grup of alis.para_birimleri) {
    const tutar = grup.toplam === null ? 'Tutar eksik' : grup.toplam.toLocaleString('tr-TR', {
      style: 'currency', currency: grup.para_birimi, currencyDisplay: 'code'
    });
    ekle('Finans', `KDV dahil kesinleşmiş net alış (${grup.para_birimi})`, tutar);
  }
  if (alis.kontrol_bekliyor) ekle('Finans', 'Dönem alış hesabı', 'Kontrol bekliyor');
  if (rapor.ozet.sgk_alacagi || rapor.ozet.sgk_gelen_odeme || rapor.ozet.sgk_kesintisi) {
    ekle('SGK', 'Gelen SGK ödemesi (alacak tahsilatı, ciroya eklenmez)', tl(rapor.ozet.sgk_gelen_odeme));
    ekle('SGK', 'Yazılan SGK kesintisi', tl(rapor.ozet.sgk_kesintisi));
    ekle('SGK', 'Açık SGK alacağı (bugünkü)', tl(rapor.ozet.sgk_alacagi));
  }
  const arsiv = rapor.alis_arsivi;
  if (!arsiv) ekle('Alış arşivi', 'Ay sonu alış raporu', 'Henüz arşivlenmedi');
  else {
    ekle('Alış arşivi', 'Ay sonu alış raporu sürümü', `${arsiv.surum} · ${arsiv.durum === 'kesin' ? 'Kesin' : 'Kontrol bekliyor'} · ${arsiv.olusturma} (UTC)`);
    for (const g of arsiv.toplamlar) {
      ekle('Alış arşivi', `Arşivdeki KDV dahil net alış (${g.para_birimi})`, g.toplam === null ? 'Tutar eksik'
        : g.toplam.toLocaleString('tr-TR', { style: 'currency', currency: g.para_birimi, currencyDisplay: 'code' }));
    }
    if (arsiv.haric_belge) ekle('Alış arşivi', 'Toplama girmeyen belge', arsiv.haric_belge);
  }
  const cari = rapor.ozet.cari_donem;
  const paraYaz = (tutar, kod) => tutar.toLocaleString('tr-TR', {
    style: 'currency', currency: kod, currencyDisplay: 'code'
  });
  for (const s of cariRaporSatirlari(cari)) {
    ekle('Tedarikçi carisi', s.kalem, paraYaz(s.tutar, s.para_birimi));
  }
  for (const s of cari.tedarikciler) {
    const yaz = (tutar) => paraYaz(tutar, s.para_birimi);
    ekle('Tedarikçiler', s.firma_adi,
      `Açılış ${yaz(s.acilis_bakiyesi)} · Kapanış ${yaz(s.kapanis_bakiyesi)} · Avans ${yaz(s.kapanis_avansi)} · Alacak ${yaz(s.kapanis_alacagi)}`);
  }
  if (cari.kontrol_bekliyor) ekle('Tedarikçi carisi', 'Cari dönem hesabı', 'Kontrol bekliyor');
  ekle('Depolar', 'Karşılaştırılan alımlarda olası tasarruf', tl(rapor.olasi_tasarruf));
  ekle('SKT', 'İmha edilen ürün adedi', rapor.skt.adet);
  ekle('SKT', 'SKT nedeniyle kayıtlı imha maliyeti', tl(rapor.skt.kayip));
  if (rapor.transfer_kayip.adet) {
    ekle('Şube transferi', 'Transferde kaybolan kutu adedi', rapor.transfer_kayip.adet);
    ekle('Şube transferi', 'Transferde kaybolan kutuların maliyeti', tl(rapor.transfer_kayip.kayip));
  }
  rapor.cok_satan.forEach((u) => ekle('En çok satanlar', u.ad, `${u.adet} adet`));
  rapor.zararli.forEach((u) => ekle('Zararına satılanlar', u.ilac_adi, `${u.zararina_adet} adet · toplam ürün kârı ${u.kar === null ? 'bilinmiyor' : tl(u.kar)}`));
  rapor.personel.forEach((p) => ekle('Personel satışları', p.personel,
    `${p.satis_adedi} satış · ${tl(p.toplam_ciro)} · ${p.oneri_adedi} öneri satışı · ${tl(p.oneri_cirosu)}`));
  return pdfAkisi(`Aylık yönetici raporu · ${rapor.sube_adi} · ${rapor.ay}`, satirlar, [
    { alan: 'bolum', baslik: 'Bölüm' }, { alan: 'olcut', baslik: 'Ölçüt' }, { alan: 'deger', baslik: 'Sonuç' }
  ]);
}

// Tek sayfa: ayın para özeti, geçen aya göre fark ve bugün ilgilenilmesi gerekenler.
function tekSayfaVerisi(sube, ay) {
  const { bas, bit } = ayAraligi(ay);
  const { ozetHesapla } = require('./routes/muhasebe');
  const oncekiBas = db.prepare("SELECT date(?, '-1 month') AS gun").get(bas).gun;
  const onceki = ayAraligi(oncekiBas.slice(0, 7));
  const o = ozetHesapla(sube, bas, bit), g = ozetHesapla(sube, onceki.bas, onceki.bit);
  const olu = db.prepare(`SELECT COUNT(*) AS cesit, ROUND(COALESCE(SUM(st.stok * i.alis_fiyati), 0), 2) AS tutar
    FROM ilac_stok st JOIN ilaclar i ON i.id = st.ilac_id
    WHERE st.sube_id = ? AND st.stok > 0 AND NOT EXISTS (SELECT 1 FROM satis_kalemleri k JOIN satislar s ON s.id = k.satis_id
      WHERE k.ilac_id = i.id AND s.sube_id = st.sube_id AND ${iptalsizSatis('s')} AND s.tarih >= datetime('now', '-90 days'))`).get(sube);
  const bugun = yerelSimdi().toISOString().slice(0, 10);
  const miat = db.prepare(`SELECT COALESCE(SUM(p.miktar), 0) AS adet, ROUND(COALESCE(SUM(p.miktar * i.alis_fiyati), 0), 2) AS tutar
    FROM ilac_partileri p JOIN ilaclar i ON i.id = p.ilac_id
    WHERE p.sube_id = ? AND p.miktar > 0 AND p.skt >= ? AND p.skt <= date(?, '+90 days')`).get(sube, bugun, bugun);
  return { ay, bugun, sube_adi: db.prepare('SELECT ad FROM subeler WHERE id = ?').get(sube).ad, ozet: o, onceki: g, olu, miat };
}

function tekSayfaSatirlari({ ozet: o, onceki: g, olu, miat }) {
  const satir = (olcut, deger, eski) => ({ olcut, deger, fark: eski === undefined ? '' : (deger - eski >= 0 ? '+' : '-') + tl(Math.abs(deger - eski)) });
  const ayin = [['Net satış', 'net_hasilat'], ['Brüt kâr', 'brut_kar'], ['İşletme giderleri', 'isletme_giderleri'], ['Net kâr', 'net_kar'],
    ['Net alış (TL faturalar)', 'net_alis'], ['Tedarikçilere ödenen', 'tedarikci_odemeleri'], ['Gelen SGK ödemesi', 'sgk_gelen_odeme'], ['SGK kesintisi', 'sgk_kesintisi']]
    .map(([ad, alan]) => ({ ...satir(ad, o[alan], g[alan]), deger: tl(o[alan]) }));
  const bugunku = [['Tedarikçi borcu', o.tedarikci_borcu], ['Vadesi geçmiş borç', o.vadesi_gecmis_borc], ['Veresiye alacağı', o.veresiye_alacagi],
    ['SGK alacağı', o.sgk_alacagi], ['Geciken SGK alacağı', o.sgk_geciken_alacak],
    [`90 gündür satılmayan stok (${olu.cesit} ürün)`, olu.tutar], [`90 gün içinde miadı dolacak (${miat.adet} kutu)`, miat.tutar]]
    .map(([ad, v]) => ({ olcut: 'Bugün: ' + ad, deger: tl(v), fark: '' }));
  return [...ayin, ...bugunku];
}

function tekSayfaPdf(veri) {
  return pdfAkisi(`Aylık özet · ${veri.sube_adi} · ${veri.ay}`, tekSayfaSatirlari(veri), [
    { alan: 'olcut', baslik: 'Kalem' }, { alan: 'deger', baslik: 'Tutar' }, { alan: 'fark', baslik: 'Önceki aya göre' }
  ]);
}

async function pdfTampon(rapor) {
  const parcali = [];
  for await (const parca of pdfRapor(rapor)) parcali.push(parca);
  return Buffer.concat(parcali);
}

function sonGonderim(sube) {
  return db.prepare(`SELECT ay, durum, son_deneme FROM aylik_rapor_gonderimleri
    WHERE sube_id = ? ORDER BY ay DESC LIMIT 1`).get(sube) || null;
}

async function zamaniGeldiyseGonder(simdi = yerelSimdi(), transporter) {
  if (process.env.ECZAM_DEMO === '1') return [];
  const saat = simdi.toISOString().slice(11, 16);
  const ay = oncekiAy(simdi);
  const sonuc = [];
  for (const { id: sube } of db.prepare('SELECT id FROM subeler ORDER BY id').all()) {
    const a = ayarGetir(sube);
    if (!a.aktif || !a.adres || saat < a.saat) continue;
    const baslandi = simdi.getTime();
    const { changes } = db.prepare(`INSERT INTO aylik_rapor_gonderimleri (sube_id, ay, durum, son_deneme)
      VALUES (?, ?, 'gonderiliyor', ?)
      ON CONFLICT (sube_id, ay) DO UPDATE SET durum = 'gonderiliyor', son_deneme = excluded.son_deneme
      WHERE durum IN ('hata', 'simule') AND son_deneme <= ?
    `).run(sube, ay, baslandi, baslandi - 60 * 60_000);
    if (!changes) continue;
    let durum = 'hata';
    try {
      const rapor = raporVerisi(sube, ay);
      const pdf = await pdfTampon(rapor);
      const r = await gonder(a.adres, {
        konu: `Eczam aylık yönetici raporu · ${rapor.sube_adi} · ${ay}`,
        metin: `${ay} dönemine ait ${rapor.sube_adi} yönetici raporu ektedir.`,
        ekler: [{ filename: `eczam-yonetici-raporu-${ay}.pdf`, content: pdf, contentType: 'application/pdf' }]
      }, transporter);
      durum = r.durum;
    } catch {
      durum = 'hata';
    } finally {
      db.prepare('UPDATE aylik_rapor_gonderimleri SET durum = ? WHERE sube_id = ? AND ay = ?')
        .run(durum, sube, ay);
    }
    sonuc.push({ sube, ay, durum });
  }
  return sonuc;
}

function zamanlayiciBaslat() {
  if (process.env.ECZAM_DEMO === '1') return null;
  const tik = () => arkaIs(() => zamaniGeldiyseGonder()).catch(() => console.error('Aylık yönetici raporu oluşturulamadı.'));
  const t = setInterval(tik, 5 * 60_000);
  t.unref();
  return t;
}

module.exports = { oAy, oncekiAy, ayarGetir, ayarKaydet, raporVerisi, pdfRapor, tekSayfaVerisi, tekSayfaSatirlari, tekSayfaPdf, sonGonderim, zamaniGeldiyseGonder, zamanlayiciBaslat };
