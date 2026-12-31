const express = require('express');
const { db } = require('../db');
const { partiGiris, partiyeGeriEkle } = require('../partiler');
const GC = require('../geriCagirma');
const { cariHareketEkle, musteriBakiyesi, veresiyeIadesi, yuvarla } = require('../cari');
const { puanHareketi } = require('../sadakat');
const { kodlariCoz, seriDurumu, gtinAnahtar, hareketYaz } = require('../its');
const { subeErisimi } = require('../subeErisim');
const { yerelGun, sqlYerelGun } = require('../zaman');
const { satirPaylari, iadeOdemePaylari } = require('../satirPaylari');

const { servisYaniti, yanitla } = require('../servis');
const router = express.Router();

function resolveSubeId(req, queryValue) {
  if (req.user.rol === 'admin' && queryValue) {
    return queryValue === 'all' ? null : Number(queryValue);
  }
  return req.user.sube_id;
}

function iadeEdilebilirKalemler(satis) {
  const kalemler = db
    .prepare(
      `SELECT sk.*,
         COALESCE((SELECT SUM(ik.adet) FROM iade_kalemleri ik WHERE ik.satis_kalem_id = sk.id), 0) AS iade_edilen_adet,
         COALESCE((SELECT SUM(ik.tutar) FROM iade_kalemleri ik WHERE ik.satis_kalem_id = sk.id), 0) AS iade_edilen_tutar
       FROM satis_kalemleri sk WHERE sk.satis_id = ? ORDER BY sk.id`
    )
    .all(satis.id);
  const paylar = satirPaylari(kalemler, satis.toplam_tutar);
  return kalemler.map((k, i) => {
    const satirKurus = paylar[i];
    return {
      ...k,
      iade_edilen_tutar: yuvarla(k.iade_edilen_tutar),
      iade_edilebilir_adet: k.adet - k.iade_edilen_adet,
      satir_iade_tutari: satirKurus / 100,
      birim_iade_tutari: Math.round(satirKurus / k.adet) / 100
    };
  });
}

// Bolunmus odemeli satista iade payinin dayanagi: satistaki nakit, odeme toplami ve onceki iadelerde geri verilen tutar.
// Kasa kapanisi (kasaKapanislari.js) ile ayni sayilar; iadeId verilirse yalniz ondan onceki iadeler sayilir.
function karmaDayanagi(satisId, iadeId = Number.MAX_SAFE_INTEGER) {
  return db
    .prepare(
      `SELECT (SELECT COALESCE(SUM(tutar), 0) FROM satis_odemeleri WHERE satis_id = ? AND odeme_tipi = 'nakit') AS nakit,
              (SELECT COALESCE(SUM(tutar), 0) FROM satis_odemeleri WHERE satis_id = ?) AS toplam,
              (SELECT COALESCE(SUM(toplam_tutar - COALESCE(hediye_ceki_tutari, 0) - COALESCE(sigorta_tutari, 0)), 0) FROM iadeler
               WHERE satis_id = ? AND odeme_tipi = 'karma' AND id < ?) AS onceki_iade`
    )
    .get(satisId, satisId, satisId, iadeId);
}

// Musteriye geri verilenin nakit ve kart payi (cek ve sigorta paylari haric); toplamlari iadeye kurusu kurusuna esittir
function iadeOdemesi(iade) {
  const tutar = yuvarla(iade.toplam_tutar - (iade.hediye_ceki_tutari || 0) - (iade.sigorta_tutari || 0));
  if (iade.odeme_tipi === 'karma') {
    const d = karmaDayanagi(iade.satis_id, iade.id);
    const pay = iadeOdemePaylari(d, d.onceki_iade, tutar);
    return { nakit_pay: pay.nakit, kart_pay: pay.kart };
  }
  return { nakit_pay: iade.odeme_tipi === 'nakit' ? tutar : iade.nakit_iade || 0, kart_pay: iade.odeme_tipi === 'kredi_karti' ? tutar : 0 };
}

// Bu satista karekodu okutularak satilmis ve hala "satilmis" duran kutu sayisi (ilac basina)
function acikSeriSayilari(satisId) {
  const sayim = new Map();
  const satirlar = db.prepare("SELECT DISTINCT gtin, seri_no, ilac_id FROM karekod_hareketleri WHERE satis_id = ? AND tip = 'satis'").all(satisId);
  for (const r of satirlar) if (seriDurumu(r.gtin, r.seri_no) === 'satis') sayim.set(r.ilac_id, (sayim.get(r.ilac_id) || 0) + 1);
  return sayim;
}

// Iade icin satis bilgisi: fis numarasiyla aranir
router.get('/satis/:satisId', (req, res) => {
  const satis = db
    .prepare(
      `SELECT sa.*, m.ad_soyad AS musteri_adi FROM satislar sa
       LEFT JOIN musteriler m ON m.id = sa.musteri_id WHERE sa.id = ?`
    )
    .get(req.params.satisId);
  if (!subeErisimi(req, satis)) return res.status(404).json({ error: 'Satış bulunamadı' });
  const iadeler = db.prepare('SELECT * FROM iadeler WHERE satis_id = ? ORDER BY tarih').all(satis.id);
  // karekod_adet: stoga geri alinirken karekodu okutulmasi gereken kutu sayisinin ust siniri
  const seriler = acikSeriSayilari(satis.id);
  const veresiye = satis.odeme_tipi === 'veresiye' && satis.musteri_id;
  res.json({ ...satis, ...(satis.odeme_tipi === 'karma' && { karma: karmaDayanagi(satis.id) }), ...(veresiye && { veresiye_borcu: Math.max(0, musteriBakiyesi(satis.musteri_id)) }), kalemler: iadeEdilebilirKalemler(satis).map((k) => ({ ...k, karekod_adet: seriler.get(k.ilac_id) || 0 })), iadeler, hediye_ceki: require('../hediyeCeki').cekDurumu(satis.hediye_ceki_id) });
});

router.get('/', (req, res) => {
  const subeId = resolveSubeId(req, req.query.sube_id);
  let sql = `
    SELECT i.*, ${require('../hediyeCeki').CEK_NAKDI('i')} AS hediye_ceki_nakit, u.ad_soyad AS kullanici_adi, m.ad_soyad AS musteri_adi,
           (SELECT GROUP_CONCAT(ik.ilac_adi || ' x' || ik.adet, ', ') FROM iade_kalemleri ik WHERE ik.iade_id = i.id) AS urunler
    FROM iadeler i
    JOIN satislar sa ON sa.id = i.satis_id
    LEFT JOIN musteriler m ON m.id = sa.musteri_id
    LEFT JOIN kullanicilar u ON u.id = i.kullanici_id
    WHERE 1=1`;
  const params = [];
  if (subeId) {
    sql += ' AND i.sube_id = ?';
    params.push(subeId);
  }
  sql += ' ORDER BY i.tarih DESC, i.id DESC LIMIT 200';
  res.json(db.prepare(sql).all(...params));
});

// Iadenin butun etkilerini yazar (cagiran islemi acmis olmali): iade kaydi, stok ve parti, karekod defteri,
// hediye ceki, ozel sigorta payi, sadakat puani ve veresiye borcu. Kismi iade ve satis iptali ayni yolu kullanir.
// secilen: [{ kalem, adet, tutar }], karekodlar: cozulmus kutular, karekodIlac: ayni sirayla ilac id. Donen: iade id.
function iadeYaz({ satis, mevcutKalemler, secilen, stogaAl, karekodlar, karekodIlac, neden, kullaniciId, cekYolu, iptal = false }) {
  const HC = require('../hediyeCeki');
  const toplam = yuvarla(secilen.reduce((t, s) => t + s.tutar, 0));
  const iadeEdilen = mevcutKalemler.reduce((t, k) => t + Math.round(k.iade_edilen_tutar * 100), 0);
  // Hediye cekiyle odenen satisin iadesinde cekle odenen pay secime gore cek ya da nakit verilir, kalani nakit/kart iade edilir
  const cekPayi = HC.iadePayi(satis, toplam);
  // Ozel sigortali satista kurum payi alacaktan duser; hastaya yalnizca kendi odedigi pay geri verilir
  // Iki pay ayri yuvarlaninca toplami iadeyi bir kurus asabilir; asan kurus sonraki iadede tamamlanir
  const sigortaPayi = Math.min(require('../ozelSigorta').iadePayi(satis, toplam), yuvarla(toplam - cekPayi));
  // Veresiye satista once musterinin kalan borcu duser; odenmis kisim kasadan nakit geri verilir
  const veresiye = satis.odeme_tipi === 'veresiye' && satis.musteri_id ? veresiyeIadesi(satis.musteri_id, toplam) : { borctan: 0, nakit: 0 };
  const iadeId = Number(
    db
      .prepare(
        `INSERT INTO iadeler (satis_id, sube_id, kullanici_id, toplam_tutar, odeme_tipi, stoga_alindi, neden, hediye_ceki_tutari, sigorta_tutari, satis_iptali, nakit_iade)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(satis.id, satis.sube_id, kullaniciId, toplam, satis.odeme_tipi, stogaAl ? 1 : 0, neden, cekPayi, sigortaPayi, iptal ? 1 : 0, veresiye.nakit).lastInsertRowid
  );
  HC.iadePayiniVer({ satis, iadeId, tutar: cekPayi, yol: cekYolu, kullaniciId });

  const insertKalem = db.prepare(
    `INSERT INTO iade_kalemleri (iade_id, satis_kalem_id, ilac_id, ilac_adi, adet, tutar, alis_fiyati)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );

  const donen = new Set();
  for (const { kalem, adet, tutar } of secilen) {
    insertKalem.run(iadeId, kalem.id, kalem.ilac_id, kalem.ilac_adi, adet, tutar, kalem.alis_fiyati);
    if (!stogaAl) continue;

    db.prepare(
      `INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, ?)
       ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = stok + excluded.stok`
    ).run(kalem.ilac_id, satis.sube_id, adet);
    db.prepare(
      `INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, ?, 'giris', ?, ?)`
    ).run(kalem.ilac_id, satis.sube_id, adet, `İade #${iadeId} (Satış #${satis.id}${iptal ? ' iptali' : ''})`);

    // Karekodu okutulan kutu geri cagrilan partidense o partiye doner; satista baska partiden dusulmus olsa da satilabilir stoga karismaz
    const lotlar = GC.acikLotlar(satis.sube_id, kalem.ilac_id);
    const cagrilan = lotlar.size ? karekodlar.filter((k, i) => karekodIlac[i] === kalem.ilac_id && !donen.has(k) && lotlar.has(GC.lotAnahtari(k.parti_no))) : [];
    const cagrilanParti = (id) => lotlar.size > 0 && lotlar.has(GC.lotAnahtari(db.prepare('SELECT parti_no FROM ilac_partileri WHERE id = ?').get(id)?.parti_no));

    // Urun satildigi partilere geri doner: once okutulan kutu ciktigi partiye, sonra son dusulen parti once
    let kalan = adet;
    const dagilim = db
      .prepare('SELECT * FROM satis_kalemi_partileri WHERE satis_kalem_id = ? ORDER BY id DESC')
      .all(kalem.id);
    const partiNosu = new Map(dagilim.map((d) => [d, GC.lotAnahtari(db.prepare('SELECT parti_no FROM ilac_partileri WHERE id = ?').get(d.parti_id)?.parti_no)]));
    for (const [i, k] of karekodlar.entries()) {
      const lot = GC.lotAnahtari(k.parti_no);
      if (kalan <= 0) break;
      if (!lot || karekodIlac[i] !== kalem.ilac_id || donen.has(k)) continue;
      const d = dagilim.find((x) => x.adet > x.iade_edilen && partiNosu.get(x) === lot);
      if (!d || !partiyeGeriEkle(d.parti_id, 1)) continue;
      db.prepare('UPDATE satis_kalemi_partileri SET iade_edilen = iade_edilen + 1 WHERE id = ?').run(d.id);
      d.iade_edilen += 1;
      kalan -= 1;
      donen.add(k);
      if (cagrilan.includes(k)) cagrilan.splice(cagrilan.indexOf(k), 1);
    }
    for (const d of dagilim) {
      if (kalan <= 0) break;
      const geriAlinabilir = d.adet - d.iade_edilen;
      if (geriAlinabilir <= 0 || !d.parti_id) continue;
      const miktar = Math.min(geriAlinabilir, kalan);
      if (cagrilan.length) {
        const kutular = cagrilan.splice(0, miktar);
        kutular.forEach((k) => donen.add(k));
        const ayniParti = cagrilanParti(d.parti_id);
        for (const k of ayniParti ? [] : kutular) partiGiris(kalem.ilac_id, satis.sube_id, 1, { parti_no: k.parti_no, skt: k.skt, kaynak: `iade #${iadeId}` });
        const kalanMiktar = ayniParti ? miktar : miktar - kutular.length;
        if (kalanMiktar) partiyeGeriEkle(d.parti_id, kalanMiktar);
        db.prepare('UPDATE satis_kalemi_partileri SET iade_edilen = iade_edilen + ? WHERE id = ?').run(miktar, d.id);
        kalan -= miktar;
        continue;
      }
      if (partiyeGeriEkle(d.parti_id, miktar)) {
        db.prepare('UPDATE satis_kalemi_partileri SET iade_edilen = iade_edilen + ? WHERE id = ?').run(miktar, d.id);
        kalan -= miktar;
      }
    }
    // Parti kaydi bulunamayan kisim (eski satis veya silinmis parti) yeni bir iade partisi olur
    while (kalan > 0 && cagrilan.length) {
      const k = cagrilan.shift();
      donen.add(k);
      partiGiris(kalem.ilac_id, satis.sube_id, 1, { parti_no: k.parti_no, skt: k.skt, kaynak: `iade #${iadeId}` });
      kalan -= 1;
    }
    if (kalan > 0) partiGiris(kalem.ilac_id, satis.sube_id, kalan, { kaynak: `iade #${iadeId}` });
  }

  if (stogaAl) {
    karekodlar.forEach((k, i) =>
      hareketYaz({ subeId: satis.sube_id, tip: 'iade', k, ilacId: karekodIlac[i], satisId: satis.id, iadeId, kullaniciId })
    );
  }

  // Sadakat puani: kazanilan puan geri alinir, kullanilan puan iade oraninda geri yuklenir.
  // Receteli urun puan kazandirmaz: kazanilan puan yalniz satista recetesiz olan satirlarin iade edilen payi kadar geri alinir.
  // Urunun satis anindaki durumu satirda durur; bunu saklamayan eski satislarda bugunku durumuna bakilir.
  // Oran birikimlidir: birden cok kismi iade toplamda tam kullanilan puani verir, fazlasini vermez.
  // Satis tutari 0 ise (tamami puanla odendi) oran iade edilen adetten bulunur.
  if (satis.musteri_id && ((satis.kullanilan_puan || 0) > 0 || (satis.kazanilan_puan || 0) > 0)) {
    const yeniAdet = new Map(secilen.map((s) => [s.kalem.id, s.adet]));
    // Satirlarin iade edilen payi (0-1), tutar agirlikli; agirlik yoksa null
    const iadeOrani = (kalemler, enAz) => {
      let agirlik = 0;
      let pay = 0;
      for (const k of kalemler) {
        const w = Math.max(enAz, Math.round(k.ara_toplam * 100));
        agirlik += w;
        pay += (w * (k.iade_edilen_adet + (yeniAdet.get(k.id) || 0))) / k.adet;
      }
      return agirlik ? pay / agirlik : null;
    };
    let oran;
    if (satis.toplam_tutar > 0) {
      oran = (iadeEdilen + Math.round(toplam * 100)) / Math.round(satis.toplam_tutar * 100);
    } else {
      oran = iadeOrani(mevcutKalemler, 1) ?? 0;
    }
    oran = Math.min(1, Math.max(0, oran));
    const receteliMi = db.prepare('SELECT receteli FROM ilaclar WHERE id = ?');
    const kazandiran = mevcutKalemler.filter((k) => !(k.satista_receteli ?? receteliMi.get(k.ilac_id)?.receteli));
    // Puan kazandiran satir bulunamazsa (eski satisin urunu sonradan receteli yapilmis) satisin geneline bakilir
    const kazanimOrani = Math.min(1, iadeOrani(kazandiran, 0) ?? oran);
    const oncekiPuan = (ek) => Math.abs(db.prepare(
      "SELECT COALESCE(SUM(puan), 0) AS p FROM puan_hareketleri WHERE satis_id = ? AND iade_id IS NOT NULL AND aciklama LIKE ?"
    ).get(satis.id, `%${ek}`).p);
    const kazanimGeri = Math.max(0, Math.min(satis.kazanilan_puan || 0, Math.round((satis.kazanilan_puan || 0) * kazanimOrani)) - oncekiPuan('kazanım iptali'));
    const kullanimGeri = Math.max(0, Math.min(satis.kullanilan_puan || 0, Math.round((satis.kullanilan_puan || 0) * oran)) - oncekiPuan('puan iadesi'));
    puanHareketi(satis.musteri_id, -kazanimGeri, `İade #${iadeId} kazanım iptali`, satis.id, iadeId);
    puanHareketi(satis.musteri_id, kullanimGeri, `İade #${iadeId} puan iadesi`, satis.id, iadeId);
  }

  // Veresiye satisin iadesi musterinin borcundan dusulur
  if (veresiye.borctan > 0) {
    cariHareketEkle({
      musteri_id: satis.musteri_id,
      sube_id: satis.sube_id,
      tip: 'iade',
      tutar: veresiye.borctan,
      satis_id: satis.id,
      aciklama: `İade #${iadeId} (Satış #${satis.id}${iptal ? ' iptali' : ''})`,
      kullanici_id: kullaniciId
    });
  }
  return iadeId;
}

// ---- Satisi iptal et: yanlislikla yapilan satis, ayni gun ve kasa kapanmadan ----
const IADE_YOLU = 'Ürünleri geri almak için Satış İadeleri ekranından iade alın.';

// Iptale engel varsa { kod, mesaj }, yoksa null
function iptalEngeli(satis) {
  if (satis.iptal_tarihi) return { kod: 'iptal_edilmis', mesaj: `Satış #${satis.id} zaten iptal edilmiş.` };
  const gun = db.prepare(`SELECT ${sqlYerelGun('?')} AS g`).get(satis.tarih).g;
  if (gun !== yerelGun()) return { kod: 'gun', mesaj: `Yalnızca bugün yapılan satış iptal edilebilir. ${IADE_YOLU}` };
  if (db.prepare('SELECT 1 FROM kasa_kapanislari WHERE sube_id = ? AND tarih = ?').get(satis.sube_id, gun)) {
    return { kod: 'kasa', mesaj: `Bugünün kasası kapatılmış; satış iptal edilemez. ${IADE_YOLU}` };
  }
  if (db.prepare('SELECT 1 FROM iadeler WHERE satis_id = ?').get(satis.id)) {
    return { kod: 'iade', mesaj: `Bu satıştan iade alınmış; satış artık iptal edilemez. ${IADE_YOLU.replace('Ürünleri', 'Kalan ürünleri')}` };
  }
  const fatura = db.prepare('SELECT fatura_no FROM e_arsiv_faturalari WHERE satis_id = ?').get(satis.id);
  if (fatura) {
    return { kod: 'e_arsiv', mesaj: `Bu satışa e-Arşiv fatura düzenlenmiş (${fatura.fatura_no}). Program faturayı iptal etmez; satış da iptal edilemez. ${IADE_YOLU}` };
  }
  const medula = db.prepare('SELECT 1 FROM medula_receteler WHERE sube_id = ? AND silindi = 0 AND (satis_id = ? OR recete_no = ?)').get(satis.sube_id, satis.id, satis.recete_no);
  if (satis.sgk_recete || satis.odeme_tipi === 'sgk' || medula) {
    return { kod: 'sgk', mesaj: `Bu satış SGK/Medula reçetesine bağlı; satış buradan iptal edilemez. Reçete işlemini Medula ekranında yapın. ${IADE_YOLU}` };
  }
  const okc = db.prepare('SELECT durum FROM okc_islemleri WHERE satis_id = ?').get(satis.id);
  if (okc && ['gonderiliyor', 'belirsiz'].includes(okc.durum)) {
    return { kod: 'okc', mesaj: `Bu satışın yazarkasa sonucu henüz belli değil. Önce işlemin sonucunu sorgulayın. ${IADE_YOLU}` };
  }
  return null;
}

// Iptalde kasadan cikacak / kasaya girecek para: satisin odeme dokumunun tersi
function geriVerilecekler(satis) {
  const kalan = yuvarla(satis.toplam_tutar - (satis.hediye_ceki_tutari || 0) - (satis.sigorta_tutari || 0));
  const parca = satis.odeme_tipi === 'karma'
    ? db.prepare('SELECT odeme_tipi, SUM(tutar) AS tutar FROM satis_odemeleri WHERE satis_id = ? GROUP BY odeme_tipi').all(satis.id)
    : [{ odeme_tipi: satis.odeme_tipi, tutar: kalan }];
  const tutar = (tip) => yuvarla(parca.filter((p) => p.odeme_tipi === tip).reduce((t, p) => t + p.tutar, 0));
  const doviz = satis.doviz_cinsi
    ? { cins: satis.doviz_cinsi, tutar: satis.doviz_tutari, para_ustu: yuvarla(yuvarla(satis.doviz_tutari * satis.doviz_kuru) - kalan) }
    : null;
  const veresiye = satis.musteri_id ? veresiyeIadesi(satis.musteri_id, tutar('veresiye')) : { borctan: tutar('veresiye'), nakit: 0 };
  return {
    nakit: doviz ? 0 : yuvarla(tutar('nakit') + veresiye.nakit), kart: tutar('kredi_karti'), veresiye: veresiye.borctan, doviz,
    hediye_ceki: satis.hediye_ceki_tutari || 0, ozel_sigorta: satis.sigorta_tutari || 0,
    kazanilan_puan: satis.kazanilan_puan || 0, kullanilan_puan: satis.kullanilan_puan || 0
  };
}

// Cek payi nakit verilecekse dokumde cekten nakde gecer
const cekYoluyla = (geri, yol) => (yol === 'nakit' ? { ...geri, nakit: yuvarla(geri.nakit + geri.hediye_ceki), hediye_ceki: 0 } : geri);

// Iptal penceresi: iptal edilebilir mi, edilemezse neden; edilirse ne geri verilecek
router.get('/iptal/:satisId', (req, res) => {
  const satis = db
    .prepare('SELECT sa.*, m.ad_soyad AS musteri_adi FROM satislar sa LEFT JOIN musteriler m ON m.id = sa.musteri_id WHERE sa.id = ?')
    .get(req.params.satisId);
  if (!subeErisimi(req, satis)) return res.status(404).json({ error: 'Satış bulunamadı' });
  res.json({
    satis: { id: satis.id, tarih: satis.tarih, toplam_tutar: satis.toplam_tutar, odeme_tipi: satis.odeme_tipi, musteri_adi: satis.musteri_adi, okc_fis_no: satis.okc_fis_no || null },
    kalemler: db.prepare('SELECT ilac_adi, adet FROM satis_kalemleri WHERE satis_id = ? ORDER BY id').all(satis.id),
    karekod_adet: [...acikSeriSayilari(satis.id).values()].reduce((t, n) => t + n, 0),
    engel: iptalEngeli(satis),
    hediye_ceki: require('../hediyeCeki').cekDurumu(satis.hediye_ceki_id),
    geri: geriVerilecekler(satis)
  });
});

function satisIptalEt(user, satisId, govde) {
  const neden = govde && typeof govde.neden === 'string' ? govde.neden.trim() : '';
  if (neden.length < 3 || neden.length > 500) return servisYaniti(400, { error: 'İptal nedenini yazın (3-500 karakter)' });
  // Denetim yazma kilidi alindiktan sonra yapilir: iki kasadan gelen iptal ya da araya giren iade cift kayit yazmasin
  db.exec('BEGIN IMMEDIATE');
  let bitti = false;
  try {
    const satis = db.prepare('SELECT * FROM satislar WHERE id = ?').get(satisId);
    if (!subeErisimi({ user }, satis)) return servisYaniti(404, { error: 'Satış bulunamadı' });
    const engel = iptalEngeli(satis);
    if (engel) return servisYaniti(409, { error: engel.mesaj, engel: engel.kod });

    const cek = require('../hediyeCeki').iadeYolu(satis, satis.toplam_tutar, govde.hediye_ceki_iade);
    if (cek.hata) return servisYaniti(cek.kod, { error: cek.hata });

    const mevcutKalemler = iadeEdilebilirKalemler(satis);
    // Satisin butun kutulari geri dondugu icin karekodlar yeniden okutulmaz; satista okutulan serilerin tamami geri alinir
    const karekodlar = db
      .prepare("SELECT gtin, seri_no, parti_no, skt, ilac_id FROM karekod_hareketleri WHERE satis_id = ? AND tip = 'satis' GROUP BY gtin, seri_no ORDER BY id")
      .all(satis.id)
      .filter((k) => seriDurumu(k.gtin, k.seri_no) === 'satis');
    const geri = geriVerilecekler(satis);
    const iadeId = iadeYaz({
      satis, mevcutKalemler, secilen: mevcutKalemler.map((k) => ({ kalem: k, adet: k.adet, tutar: k.satir_iade_tutari })),
      stogaAl: true, karekodlar, karekodIlac: karekodlar.map((k) => k.ilac_id), neden, kullaniciId: user.id, cekYolu: cek.yol, iptal: true
    });
    db.prepare("UPDATE satislar SET iptal_tarihi = datetime('now'), iptal_eden_id = ?, iptal_nedeni = ? WHERE id = ?").run(user.id, neden, satis.id);
    db.exec('COMMIT');
    bitti = true;
    return servisYaniti(201, { satis_id: satis.id, iade_id: iadeId, toplam_tutar: satis.toplam_tutar, geri: cekYoluyla(geri, cek.yol), ...require('../hediyeCeki').iadeSonucu(iadeId) });
  } catch (err) {
    require('../hataGunlugu').hataKaydet('satis', err.message, { yigin: String(err.stack || '').split('\n').slice(0, 6).join(' | ') });
    return servisYaniti(500, { error: 'Satış iptal edilemedi; hiçbir kayıt değişmedi' });
  } finally {
    if (!bitti) db.exec('ROLLBACK');
  }
}
router.post('/iptal/:satisId', (req, res) => yanitla(res, satisIptalEt(req.user, req.params.satisId, req.body)));

// Iade fisi verisi: iade, kalemleri ve eczane basligi. Yazdirilan fis mali belge degildir.
router.get('/fis/:iadeId', (req, res) => {
  const iade = db
    .prepare(
      `SELECT i.id, i.satis_id, i.sube_id, i.tarih, i.toplam_tutar, i.odeme_tipi, i.stoga_alindi, i.neden, i.satis_iptali, i.nakit_iade,
              COALESCE(i.hediye_ceki_tutari, 0) AS hediye_ceki_tutari, COALESCE(i.sigorta_tutari, 0) AS sigorta_tutari,
              sa.tarih AS satis_tarihi, m.ad_soyad AS musteri_adi, u.ad_soyad AS kullanici_adi,
              s.ad AS sube_adi, s.adres AS sube_adres, s.telefon AS sube_telefon
       FROM iadeler i JOIN satislar sa ON sa.id = i.satis_id
       LEFT JOIN musteriler m ON m.id = sa.musteri_id
       LEFT JOIN kullanicilar u ON u.id = i.kullanici_id
       LEFT JOIN subeler s ON s.id = i.sube_id WHERE i.id = ?`
    )
    .get(req.params.iadeId);
  if (!subeErisimi(req, iade)) return res.status(404).json({ error: 'İade bulunamadı' });
  const kalemler = db.prepare('SELECT ilac_adi, adet, tutar FROM iade_kalemleri WHERE iade_id = ? ORDER BY id').all(iade.id);
  const musteriye = yuvarla(iade.toplam_tutar - iade.hediye_ceki_tutari - iade.sigorta_tutari);
  res.json({ ...iade, ...iadeOdemesi(iade), musteriye_odenen: musteriye, borctan_dusulen: iade.odeme_tipi === 'veresiye' ? yuvarla(musteriye - iade.nakit_iade) : 0, ...require('../hediyeCeki').iadeSonucu(iade.id), kalemler });
});

router.post('/', (req, res) => {
  const { satis_id, kalemler, neden } = req.body;
  const stogaAl = req.body.stoga_geri_al !== false;

  const satis = db.prepare('SELECT * FROM satislar WHERE id = ?').get(satis_id);
  if (!subeErisimi(req, satis)) return res.status(404).json({ error: 'Satış bulunamadı' });
  if (satis.iptal_tarihi) return res.status(409).json({ error: 'Bu satış iptal edilmiş; iade alınamaz' });
  if (!Array.isArray(kalemler) || kalemler.length === 0) {
    return res.status(400).json({ error: 'İade edilecek kalem seçin' });
  }

  if (neden != null && (typeof neden !== 'string' || neden.length > 500)) {
    return res.status(400).json({ error: 'İade nedeni en fazla 500 karakterlik metin olmalı' });
  }

  const mevcutKalemler = iadeEdilebilirKalemler(satis);
  // Ayni kalem istekte birden fazla kez gelirse adetler toplanir: her satir tek tek sinirin altinda kalip
  // toplamda satilandan fazlasi iade edilemesin
  const istenen = new Map();
  for (const k of kalemler) {
    if (!k || typeof k !== 'object') return res.status(400).json({ error: 'Geçersiz iade kalemi' });
    const adet = Number(k.adet);
    if (!Number.isInteger(adet) || adet <= 0) continue;
    const kalemId = Number(k.satis_kalem_id);
    istenen.set(kalemId, (istenen.get(kalemId) || 0) + adet);
  }
  const secilen = [];
  const iadeEdilen = mevcutKalemler.reduce((t, k) => t + Math.round(k.iade_edilen_tutar * 100), 0);
  let kalanKurus = Math.max(0, Math.round(satis.toplam_tutar * 100) - iadeEdilen);
  for (const [kalemId, adet] of istenen) {
    const kalem = mevcutKalemler.find((m) => m.id === kalemId);
    if (!kalem) return res.status(400).json({ error: 'Kalem bu satışa ait değil' });
    if (adet > kalem.iade_edilebilir_adet) {
      return res.status(400).json({ error: `${kalem.ilac_adi}: en fazla ${kalem.iade_edilebilir_adet} adet iade edilebilir` });
    }
    // Kümülatif tutarı kuruşa yuvarla ve gerçekten ödenen önceki iadeleri düş.
    const hedef = Math.round(Math.round(kalem.satir_iade_tutari * 100) * (adet + kalem.iade_edilen_adet) / kalem.adet);
    const kurus = Math.min(kalanKurus, Math.max(0, hedef - Math.round(kalem.iade_edilen_tutar * 100)));
    kalanKurus -= kurus;
    secilen.push({ kalem, adet, tutar: kurus / 100 });
  }
  if (!secilen.length) return res.status(400).json({ error: 'İade edilecek kalem seçin' });

  const cek = require('../hediyeCeki').iadeYolu(satis, yuvarla(secilen.reduce((t, s) => t + s.tutar, 0)), req.body.hediye_ceki_iade);
  if (cek.hata) return res.status(cek.kod).json({ error: cek.hata });

  // Karekodlu iade: seri bu satisla satilmis olmali; kutu stoga donerse ITS defterinde 'iade' olur
  const karekod = kodlariCoz(req.body.karekodlar);
  if (karekod.hata) return res.status(400).json({ error: karekod.hata });
  const karekodIlac = [];
  for (const k of karekod.kayitlar) {
    const satirlar = db.prepare("SELECT gtin, satis_id, ilac_id FROM karekod_hareketleri WHERE seri_no = ? AND tip = 'satis' ORDER BY id DESC").all(k.seri_no);
    const kayit = satirlar.find((r) => gtinAnahtar(r.gtin) === gtinAnahtar(k.gtin));
    if (!kayit || kayit.satis_id !== satis.id || seriDurumu(k.gtin, k.seri_no) !== 'satis') {
      return res.status(400).json({ error: `Seri ${k.seri_no} bu satışta satılmış görünmüyor` });
    }
    if (!secilen.some((s) => s.kalem.ilac_id === kayit.ilac_id)) {
      return res.status(400).json({ error: `Seri ${k.seri_no} iade edilen kalemlerle eşleşmiyor` });
    }
    karekodIlac.push(kayit.ilac_id);
  }

  // Karekodla satilmis kutu stoga donuyorsa karekodu okutulur; yoksa seri "satilmis" kalir ve kutu yeniden satilamaz.
  // Karekod okunmuyorsa (yirtik, silik) yalnizca eczaci/yonetici neden yazarak okutmadan gecebilir.
  const okunmuyor = req.body.karekod_okunmuyor === true;
  if (okunmuyor) {
    if (req.user.rol === 'kasiyer') return res.status(403).json({ error: 'Karekod okutmadan iadeyi yalnızca eczacı ya da yönetici yapabilir' });
    if (!neden || !neden.trim()) return res.status(400).json({ error: 'Karekod okutulmadan iade için iade nedenini yazın' });
  }
  const iadeAdedi = new Map();
  for (const { kalem, adet } of secilen) iadeAdedi.set(kalem.ilac_id, (iadeAdedi.get(kalem.ilac_id) || 0) + adet);
  const okutulan = new Map();
  for (const id of karekodIlac) okutulan.set(id, (okutulan.get(id) || 0) + 1);
  const seriler = acikSeriSayilari(satis.id);
  for (const [ilacId, adet] of iadeAdedi) {
    const ad = secilen.find((x) => x.kalem.ilac_id === ilacId).kalem.ilac_adi;
    const okunan = okutulan.get(ilacId) || 0;
    if (okunan > adet) return res.status(400).json({ error: `${ad}: ${adet} kutu iade ediliyor ama ${okunan} karekod okutuldu` });
    const gereken = Math.min(adet, seriler.get(ilacId) || 0);
    if (stogaAl && !okunmuyor && okunan < gereken) {
      return res.status(400).json({ error: `${ad}: bu satışta karekodu okutulmuş ${gereken} kutu stoğa dönüyor; kutuların karekodunu okutun (${okunan} okutuldu)`, karekod_gerekli: true });
    }
  }
  const kayitNedeni = okunmuyor ? `[Karekod okunmadı] ${neden.trim()}`.slice(0, 500) : neden || null;

  db.exec('BEGIN IMMEDIATE');
  try {
    const iadeId = iadeYaz({
      satis, mevcutKalemler, secilen, stogaAl, karekodlar: karekod.kayitlar, karekodIlac, neden: kayitNedeni, kullaniciId: req.user.id, cekYolu: cek.yol
    });
    db.exec('COMMIT');
    const iade = db.prepare('SELECT * FROM iadeler WHERE id = ?').get(iadeId);
    const iadeKalemleri = db.prepare('SELECT * FROM iade_kalemleri WHERE iade_id = ?').all(iadeId);
    res.status(201).json({ ...iade, ...iadeOdemesi(iade), kalemler: iadeKalemleri, ...require('../hediyeCeki').iadeSonucu(iadeId), ...require('../kasaKapanisSonrasi').kapaliBilgisi(iade.sube_id) });
  } catch {
    db.exec('ROLLBACK');
    res.status(500).json({ error: 'İade kaydedilemedi' });
  }
});

module.exports = router;
module.exports.servis = { satisIptalEt };
