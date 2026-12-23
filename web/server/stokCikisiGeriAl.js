// Yanlış girilen depoya iadeyi ve imhayı geri alma. Kayıt silinmez; geri_alma_tarihi / nedeni / kullanıcısı ile işaretlenir.
// Kutular çıktıkları partiye (aynı parti no ve SKT) döner. Depo hesabındaki iade satırı değişmez, bugüne ters kayıt yazılır:
// kilitli ya da kapanmış dönemin tutarı aynı kalır.
// Bu iki ekran kutuların karekodunu kaydetmez, bu yüzden karekod defterinde geri alınacak satır yoktur. İTS ekranından
// elle bildirilen kutular kayda ürün, parti ve zamanla eşlenir; İTS'ye buradan hiçbir şey gönderilmez.
const { db } = require('./db');
const { sqlYerelGun } = require('./zaman');
const { kilitliMi, kilitTarihi } = require('./donemKilidi');
const { TERSLENMEMIS, ayniIadeHareketi, aktifOdemeTahsisiVarMi, belgeNoSade, belgeTuruOku, cariTersKayitOlustur } = require('./faturaHareketi');
const { faturaTedarikcisi } = require('./odemeSekliServis');

const TURLER = {
  iade: { tablo: 'depo_iadeleri', kalem: 'depo_iade_kalemleri', bag: 'iade_id', ad: 'Depoya iade', bulunamadi: 'İade bulunamadı', its: () => 'iade' },
  imha: {
    tablo: 'imhalar', kalem: 'imha_kalemleri', bag: 'imha_id', ad: 'İmha', bulunamadi: 'İmha kaydı bulunamadı',
    its: (k) => (k.yontem === 'depo_iadesi' ? 'iade' : 'deaktivasyon')
  }
};
const KAREKOD_ADI = { giris: 'Giriş', satis: 'Satış', iade: 'Müşteri iadesi' };
const gunMetni = (g) => g.split('-').reverse().join('.');
const hata = (status, mesaj, kod, ek) => ({ status, govde: { error: mesaj, kod, ...ek } });

function kayitOku(t, id, subeId) {
  const k = db.prepare(`SELECT d.*, ${sqlYerelGun('d.tarih')} AS gun FROM ${t.tablo} d WHERE d.id = ? AND d.sube_id = ?`).get(id, subeId);
  if (k) {
    k.kalemler = db.prepare(`SELECT k.*, i.ad, i.barkod FROM ${t.kalem} k JOIN ilaclar i ON i.id = k.ilac_id WHERE k.${t.bag} = ? ORDER BY k.id`).all(k.id);
  }
  return k;
}

// Kayıttan sonra aynı ürün ve parti için yapılan İTS bildirimleri. Aynı parti sonra yeniden çıkmışsa bildirim o kayda aittir.
function itsKutulari(t, kayit) {
  const sonraki = db.prepare(`SELECT MIN(d.tarih) AS tarih FROM ${t.tablo} d JOIN ${t.kalem} k ON k.${t.bag} = d.id
    WHERE d.sube_id = ? AND d.id > ? AND k.ilac_id = ? AND k.parti_no IS ?`);
  const bul = db.prepare(`SELECT id, gtin, seri_no, durum, belirsiz, olusturma FROM its_bildirimleri
    WHERE sube_id = ? AND tip = ? AND deneme_kaydi = 0 AND durum <> 'reddedildi' AND ltrim(gtin, '0') = ltrim(?, '0')
      AND (? IS NULL OR upper(COALESCE(parti_no, '')) = upper(?)) AND olusturma >= ? AND (? IS NULL OR olusturma < ?) ORDER BY id`);
  const kutular = new Map();
  for (const k of kayit.kalemler) {
    if (!k.barkod) continue;
    const bitis = sonraki.get(kayit.sube_id, kayit.id, k.ilac_id, k.parti_no).tarih;
    for (const b of bul.all(kayit.sube_id, t.its(kayit), k.barkod, k.parti_no, k.parti_no, kayit.tarih, bitis, bitis)) {
      kutular.set(`${b.gtin.replace(/^0+/, '')}|${b.seri_no}`, { ...b, ad: k.ad });
    }
  }
  return [...kutular.values()];
}

// Bildirilen kutu sonradan yeniden işlem gördüyse (ör. mal kabulle geri geldi) stok ikinci kez artardı
function sonrakiHareket(kutular) {
  const son = db.prepare(`SELECT tip FROM karekod_hareketleri WHERE seri_no = ? AND ltrim(gtin, '0') = ltrim(?, '0') AND tarih > ?
    ORDER BY id DESC LIMIT 1`);
  for (const k of kutular) {
    const h = son.get(k.seri_no, k.gtin, k.olusturma);
    if (h) return { kutu: k, tip: h.tip };
  }
  return null;
}

const cariHareketi = (kayit) => (kayit.cari_hareket_id
  ? db.prepare(`SELECT h.*, (${TERSLENMEMIS}) AS acik FROM tedarikci_hareketleri h WHERE h.id = ? AND h.sube_id = ?`).get(kayit.cari_hareket_id, kayit.sube_id)
  : null);

// İade faturası bu iadeyle belge numarasından eşlenir (hesaptan iki kez düşülmesin diye kullanılan kuralın aynısı)
function iadeFaturasi(kayit, hareket) {
  const no = belgeNoSade(kayit.belge_no || hareket?.belge_no);
  if (!no || !kayit.tedarikci_id) return null;
  return db.prepare(`SELECT * FROM faturalar WHERE sube_id = ? AND iptal_tarihi IS NULL AND fatura_no IS NOT NULL
      AND durum NOT IN ('hata', 'okunuyor') ORDER BY id`).all(kayit.sube_id)
    .find((f) => belgeTuruOku(f) === 'iade' && belgeNoSade(f.fatura_no) === no && (faturaTedarikcisi(f)?.id ?? kayit.tedarikci_id) === kayit.tedarikci_id) || null;
}

// Geri almayı durduran ilk neden ya da null
function engelBul(tur, kayit, hareket, kutular) {
  if (kayit.geri_alma_tarihi) return hata(409, 'Bu kayıt zaten geri alınmış.', 'zaten_geri_alindi');
  // İmhanın depo hesabı satırı yoktur; geri alınınca o ayın imha maliyeti azalır. Kilitli dönemin raporu değişmesin.
  if (tur === 'imha' && kilitliMi(kayit.gun)) {
    return hata(409, `${gunMetni(kilitTarihi())} tarihine kadarki dönem kilitli (muhasebeye kapatıldı); ${gunMetni(kayit.gun)} günlü imha geri alınamaz. ` +
      'Gerekiyorsa yönetici önce dönem kilidini geri alsın.', 'donem_kilitli', { donem_kilidi: kilitTarihi() });
  }
  if (tur === 'iade') {
    const fatura = iadeFaturasi(kayit, hareket);
    const digeri = kayit.tedarikci_id ? ayniIadeHareketi(kayit.sube_id, kayit.tedarikci_id, kayit.belge_no || hareket?.belge_no, hareket?.id) : null;
    if (digeri && digeri.id !== hareket?.id) {
      return hata(409, `${digeri.belge_no} numaralı iade depo hesabından ayrı bir kayıtla da düşülmüş. Önce o kaydı "Ters kayıt" ile geri alın` +
        `${fatura ? ', ardından iade faturasını iptal edin' : ''}, sonra bu iadeyi geri alın.`, 'iade_kaydi_var', { hareket_id: digeri.id });
    }
    if (fatura) {
      return hata(409, `Bu iadenin ${fatura.fatura_no} numaralı iade faturası kayıtlı. Önce Alış Faturaları'nda o faturayı iptal edin, sonra bu iadeyi geri alın.`,
        'iade_faturasi_var', { fatura_id: fatura.id });
    }
    const tahsis = hareket?.acik ? aktifOdemeTahsisiVarMi(kayit.sube_id, hareket.tedarikci_id, hareket.id) : null;
    if (tahsis) {
      return hata(409, 'Bu iadenin depo hesabındaki tutarı bir ödemeye dağıtılmış. Önce Tedarikçiler ekranından o ödemeyi geri alın.', 'odeme_tahsisi_var', { odeme_id: tahsis.odeme_id });
    }
  }
  const sonra = sonrakiHareket(kutular);
  if (sonra) {
    return hata(409, `${sonra.kutu.ad}, seri no ${sonra.kutu.seri_no}: bu kutu İTS'ye bildirildikten sonra yeniden işlem görmüş (son hareket: ${KAREKOD_ADI[sonra.tip]}). ` +
      'Kayıt geri alınırsa aynı kutu stoğa iki kez girer.', 'kutu_sonradan_islem_gordu', { seri_no: sonra.kutu.seri_no });
  }
  return null;
}

function hazirla(tur, id, subeId) {
  const t = TURLER[tur];
  const kayit = kayitOku(t, id, subeId);
  if (!kayit) return { engel: hata(404, t.bulunamadi, 'bulunamadi') };
  const hareket = tur === 'iade' ? cariHareketi(kayit) : null;
  const kutular = itsKutulari(t, kayit);
  return { t, kayit, hareket, kutular, engel: engelBul(tur, kayit, hareket, kutular) };
}

// yazilacak: ters kayıt yazılır · zaten_ters: hesaptan önceden geri alınmış · kayit_yok: hesap satırı silinmiş · yok: hesaba işlenmemiş iade
function cariDurumu(tur, kayit, hareket) {
  if (tur !== 'iade' || !kayit.tedarikci_id || !(kayit.toplam > 0)) return 'yok';
  if (!hareket) return 'kayit_yok';
  return hareket.acik ? 'yazilacak' : 'zaten_ters';
}
const itsListesi = (kutular) => kutular.map((k) => ({
  ad: k.ad, seri_no: k.seri_no, durum: k.durum === 'gonderildi' ? 'gonderildi' : k.belirsiz ? 'belirsiz' : 'kuyrukta'
}));

function onizleme(tur, id, subeId) {
  const { kayit, hareket, kutular, engel } = hazirla(tur, id, subeId);
  if (!kayit) return engel;
  return {
    status: 200,
    govde: {
      id: kayit.id, tarih: kayit.tarih, kalemler: kayit.kalemler.map((k) => ({ ad: k.ad, parti_no: k.parti_no, skt: k.skt, adet: k.adet })),
      cari: cariDurumu(tur, kayit, hareket), tutar: hareket?.tutar ?? null, its_kutulari: itsListesi(kutular),
      engel: engel ? engel.govde : null
    }
  };
}

function partiyeDondur(k, subeId) {
  const ayni = 'ilac_id = ? AND sube_id = ? AND parti_no IS ? AND skt IS ?';
  const parti = db.prepare(`SELECT id FROM ilac_partileri WHERE ${ayni} ORDER BY id = ? DESC, id LIMIT 1`).get(k.ilac_id, subeId, k.parti_no, k.skt, k.parti_id);
  if (parti) {
    db.prepare('UPDATE ilac_partileri SET miktar = miktar + ? WHERE id = ?').run(k.adet, parti.id);
    return;
  }
  db.prepare("INSERT INTO ilac_partileri (ilac_id, sube_id, parti_no, skt, giris_miktari, miktar, kaynak) VALUES (?, ?, ?, ?, ?, ?, 'geri_alma')")
    .run(k.ilac_id, subeId, k.parti_no, k.skt, k.adet, k.adet);
}

// Çağıranın açtığı işlem içinde çalışır; status >= 400 ise çağıran işlemi geri alır
function geriAl(tur, { id, subeId, kullanici, neden }) {
  if (!db.isTransaction) throw new Error('Geri alma için açık işlem gerekli');
  const { t, kayit, hareket, kutular, engel } = hazirla(tur, id, subeId);
  if (engel) return engel;
  const isaret = db.prepare(`UPDATE ${t.tablo} SET geri_alma_tarihi = datetime('now'), geri_alma_nedeni = ?, geri_alan_kullanici_id = ?
    WHERE id = ? AND sube_id = ? AND geri_alma_tarihi IS NULL`).run(neden, kullanici.id, kayit.id, subeId);
  if (!isaret.changes) return hata(409, 'Bu kayıt zaten geri alınmış.', 'zaten_geri_alindi');

  const stokArtir = db.prepare(`INSERT INTO ilac_stok (ilac_id, sube_id, stok) VALUES (?, ?, ?)
    ON CONFLICT(ilac_id, sube_id) DO UPDATE SET stok = stok + excluded.stok`);
  const hareketYaz = db.prepare("INSERT INTO stok_hareketleri (ilac_id, sube_id, tip, adet, aciklama) VALUES (?, ?, 'giris', ?, ?)");
  for (const k of kayit.kalemler) {
    partiyeDondur(k, subeId);
    stokArtir.run(k.ilac_id, subeId, k.adet);
    hareketYaz.run(k.ilac_id, subeId, k.adet, `${t.ad} #${kayit.id} geri alındı${k.parti_no ? ` · parti ${k.parti_no}` : ''}`);
  }

  const cari = cariDurumu(tur, kayit, hareket);
  let tersHareketId = null;
  if (cari === 'yazilacak') {
    const ters = cariTersKayitOlustur({
      hareket, subeId, kullanici, gerekce: `Depoya iade #${kayit.id} geri alındı: ${neden}`, tersAnahtar: `ters:depo-iade:${kayit.id}`, kaynakKilidiSerbest: true
    });
    if (!ters.ok) return hata(ters.durum || 409, ters.hata, ters.kod);
    tersHareketId = ters.tersHareketId;
  }
  return {
    status: 200,
    govde: {
      ok: true, id: kayit.id, geri_alinan_adet: kayit.kalemler.reduce((a, k) => a + k.adet, 0),
      cari: cari === 'yazilacak' ? 'yazildi' : cari, ters_hareket_id: tersHareketId, its_kutulari: itsListesi(kutular)
    }
  };
}

// İki ekranın ortak uçları: GET önizleme, POST geri alma
function rotalar(tur) {
  const idOku = (req) => (/^\d{1,15}$/.test(req.params.id) ? Number(req.params.id) : 0);
  return {
    onizle(req, res) {
      const s = onizleme(tur, idOku(req), req.user.sube_id);
      res.status(s.status).json(s.govde);
    },
    uygula(req, res) {
      const neden = typeof req.body?.neden === 'string' ? req.body.neden.trim() : '';
      if (neden.length < 3 || neden.length > 300) return res.status(400).json({ error: 'Geri alma nedenini yazın (3-300 karakter)', kod: 'neden_gerekli' });
      db.exec('BEGIN IMMEDIATE');
      let s;
      try {
        s = geriAl(tur, { id: idOku(req), subeId: req.user.sube_id, kullanici: req.user, neden });
        db.exec(s.status < 400 ? 'COMMIT' : 'ROLLBACK');
      } catch (err) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw err;
      }
      res.status(s.status).json(s.govde);
    }
  };
}

module.exports = { rotalar, partiyeDondur };
