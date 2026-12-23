// Şubeler arası transferde eksik gelen kutular. Alıcı gelen adedi yazar (karekodlu gönderide gelen kutuları okutur);
// gelmeyen kutu kimsenin stoğuna girmez, transferde "eksik" olarak durur ve her kutu bir kez çözülür:
// alıcıda bulundu, gönderende kaldı ya da kayıp. Karekodlar yalnız bu programda izlenir; İTS'ye hiçbir şey gönderilmez.
const { db } = require('./db');
const { partiGiris } = require('./partiler');
const { partiyeDondur } = require('./stokCikisiGeriAl');
const { gtinAnahtar, kodlariCoz, hareketYaz, transferKutusu } = require('./its');
const { acikLotlar, lotAnahtari, girisUyarisi } = require('./geriCagirma');
const { yerelGun, sqlYerelGun } = require('./zaman');

const SEKILLER = ['alicida', 'gonderende', 'kayip'];
const EN_COK_KUTU = 500;
const hata = (status, error, kod) => ({ status, govde: { error, kod } });
const tamSayi = (v) => {
  const n = typeof v === 'string' && v.trim() ? Number(v) : v;
  return Number.isSafeInteger(n) ? n : null;
};

function kodlariOku(girdi) {
  if (girdi != null && (!Array.isArray(girdi) || girdi.length > EN_COK_KUTU || girdi.some((k) => typeof k !== 'string' || k.length > 240))) {
    return { hata: `En fazla ${EN_COK_KUTU} karekod içeren bir liste gönderin` };
  }
  return kodlariCoz(girdi);
}

// ---- Gönderim: isteğe bağlı karekodlar ----
// Bir ürünün kutuları okutulduysa hepsi okutulmalı; yoksa hangi kutunun eksik geldiği bilinemez.
function gonderilenKutular(girdi, adetler) {
  const { kayitlar, hata: mesaj } = kodlariOku(girdi);
  if (mesaj) return { hata: mesaj };
  const urunler = new Map();
  if (!kayitlar.length) return { urunler };
  const ilacOku = db.prepare('SELECT id, ad, barkod FROM ilaclar WHERE id = ?');
  const ilaclar = [...adetler.keys()].map((id) => ilacOku.get(id)).filter((i) => i?.barkod);
  for (const k of kayitlar) {
    const ilac = ilaclar.find((i) => gtinAnahtar(i.barkod) === gtinAnahtar(k.gtin));
    if (!ilac) return { hata: `Karekod (seri ${k.seri_no}) gönderilen ürünlerden hiçbirine ait değil` };
    if (!urunler.has(ilac.id)) urunler.set(ilac.id, { ad: ilac.ad, kutular: [] });
    urunler.get(ilac.id).kutular.push(k);
  }
  for (const [id, { ad, kutular }] of urunler) {
    if (kutular.length !== adetler.get(id)) {
      return { hata: `${ad}: ${adetler.get(id)} kutu gönderiliyor ama ${kutular.length} karekod okutuldu. Ürünün bütün kutularını okutun ya da hiç okutmayın.` };
    }
  }
  return { urunler };
}

// Okutulan her kutunun çıkacağı partiyi bulur. Çağıranın işlemi içinde çalışır. { plan } ya da { engel } döner.
function kutuPlani(urunler, subeId, gecmisDahil) {
  const plan = new Map();
  const sonHareket = db.prepare("SELECT sube_id, tip FROM karekod_hareketleri WHERE ltrim(gtin, '0') = ? AND seri_no = ? ORDER BY id DESC LIMIT 1");
  const bugun = yerelGun();
  for (const [ilacId, { ad, kutular }] of urunler) {
    const partiler = db.prepare(`SELECT id, parti_no, skt, miktar FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? AND miktar > 0
      ORDER BY (skt IS NULL), skt, id`).all(ilacId, subeId).filter((p) => gecmisDahil || !p.skt || p.skt >= bugun);
    const lotlar = acikLotlar(subeId, ilacId);
    const cagrilmis = (partiNo) => (lotlar.has(lotAnahtari(partiNo))
      ? { engel: hata(409, `${ad}: geri çağrılan parti (${partiNo}) başka şubeye gönderilmez. Kutuyu ayırın.`, 'geri_cagirma') } : null);
    const satirlar = new Map();
    for (const k of kutular) {
      const kutuEngeli = cagrilmis(k.parti_no);
      if (kutuEngeli) return kutuEngeli;
      const acik = transferKutusu(k.gtin, k.seri_no);
      if (acik) return { engel: hata(409, `${ad}: ${acik.metin}`, 'kutu_uygun_degil') };
      const son = sonHareket.get(gtinAnahtar(k.gtin), k.seri_no);
      if (son && (son.sube_id !== subeId || son.tip === 'satis')) {
        return { engel: hata(409, `${ad}: seri ${k.seri_no} bu şubenin stokunda görünmüyor`, 'kutu_uygun_degil') };
      }
      if (!gecmisDahil && k.skt && k.skt < bugun) {
        return { engel: hata(409, `${ad}: seri ${k.seri_no} miadı geçmiş`, 'miadi_gecmis') };
      }
      const parti = partiler.find((p) => p.miktar > 0 && k.parti_no && p.parti_no === k.parti_no && p.skt === k.skt)
        || partiler.find((p) => p.miktar > 0 && k.parti_no && p.parti_no === k.parti_no)
        || partiler.find((p) => p.miktar > 0 && !p.parti_no);
      if (!parti) {
        return { engel: hata(409, `${ad}: seri ${k.seri_no} için ${k.parti_no || '-'} partisinde stok yok. Parti stokunu düzeltin ya da bu ürünü karekodsuz gönderin.`, 'parti_yok') };
      }
      const partiEngeli = cagrilmis(parti.parti_no);
      if (partiEngeli) return partiEngeli;
      parti.miktar -= 1;
      if (!satirlar.has(parti.id)) satirlar.set(parti.id, { parti, kutular: [] });
      satirlar.get(parti.id).kutular.push(k);
    }
    plan.set(ilacId, [...satirlar.values()]);
  }
  return { plan };
}

function kutulariGonder(transferId, ilacId, satirlar) {
  const dus = db.prepare('UPDATE ilac_partileri SET miktar = miktar - ? WHERE id = ?');
  const kalemEkle = db.prepare('INSERT INTO transfer_kalemleri (transfer_id, ilac_id, adet, parti_no, skt, kaynak_parti_id) VALUES (?, ?, ?, ?, ?, ?)');
  const kutuEkle = db.prepare('INSERT INTO transfer_karekodlari (transfer_id, kalem_id, gtin, seri_no, parti_no, skt) VALUES (?, ?, ?, ?, ?, ?)');
  for (const { parti, kutular } of satirlar) {
    dus.run(kutular.length, parti.id);
    const kalemId = kalemEkle.run(transferId, ilacId, kutular.length, parti.parti_no, parti.skt, parti.id).lastInsertRowid;
    for (const k of kutular) kutuEkle.run(transferId, kalemId, gtinAnahtar(k.gtin), k.seri_no, k.parti_no || null, k.skt || null);
  }
}

// ---- Teslim ----
// Kalem başına gelen adet; yazılmayan kalem tam gelmiş sayılır. Karekodlu kalemde adedi okutulan kutular belirler.
function gelenOku(t, govde) {
  const girdi = govde?.kalemler ?? [];
  if (!Array.isArray(girdi)) return { hata: 'Gelen kutu listesi geçersiz' };
  const kalemler = new Map(t.kalemler.map((k) => [k.id, k]));
  const yazilan = new Map();
  for (const g of girdi) {
    const k = g && typeof g === 'object' ? kalemler.get(tamSayi(g.id)) : null;
    if (!k) return { hata: 'Gelen kutu listesinde bu transfere ait olmayan satır var' };
    if (yazilan.has(k.id)) return { hata: `${k.ilac_adi}: aynı satır iki kez gönderildi` };
    const gelen = tamSayi(g.gelen);
    if (gelen === null || gelen < 0) return { hata: `${k.ilac_adi}: gelen adedi 0 ile ${k.adet} arasında tam sayı yazın` };
    if (gelen > k.adet) return { hata: `${k.ilac_adi}: ${k.adet} kutu gönderildi, ${gelen} kutu teslim alınamaz` };
    yazilan.set(k.id, gelen);
  }
  const { kayitlar, hata: mesaj } = kodlariOku(govde?.karekodlar);
  if (mesaj) return { hata: mesaj };
  if (kayitlar.length && !t.karekodlar.length) return { hata: 'Bu transfer karekodsuz gönderilmiş; gelen kutuların adedini yazın' };
  if (t.karekodlar.length && !Array.isArray(govde?.karekodlar)) {
    return { hata: 'Bu transfer karekodla gönderilmiş; gelen kutuların karekodlarını okutun', kod: 'karekod_gerekli' };
  }
  const gelenKutular = new Set();
  for (const k of kayitlar) {
    const kutu = t.karekodlar.find((x) => x.gtin === gtinAnahtar(k.gtin) && x.seri_no === k.seri_no);
    if (!kutu) return { hata: `Seri ${k.seri_no} bu transferde gönderilen kutular arasında yok` };
    gelenKutular.add(kutu.id);
  }
  const adetler = new Map();
  for (const k of t.kalemler) {
    const kutular = t.karekodlar.filter((x) => x.kalem_id === k.id);
    const gelen = kutular.length ? kutular.filter((x) => gelenKutular.has(x.id)).length : yazilan.get(k.id) ?? k.adet;
    if (kutular.length && yazilan.has(k.id) && yazilan.get(k.id) !== gelen) {
      return { hata: `${k.ilac_adi}: ${yazilan.get(k.id)} kutu yazıldı ama ${gelen} karekod okutuldu` };
    }
    adetler.set(k.id, gelen);
  }
  return { adetler, gelenKutular };
}

// Stoğa gerçekten girecek satırlardan geri çağrılanlar için onay yanıtı; yoksa null. Hiç gelmeyen satır sorulmaz.
const teslimUyarisi = (t, gelen) => girisUyarisi(t.hedef_sube_id, t.kalemler.filter((k) => gelen.adetler.get(k.id) > 0).map((k) => ({
  ilac_id: k.ilac_id, ad: k.ilac_adi,
  partiler: [k.parti_no, ...t.karekodlar.filter((x) => x.kalem_id === k.id && gelen.gelenKutular.has(x.id)).map((x) => x.parti_no)]
})));

const alicidaYaz = (t, kalem, kutu, kullanici) => hareketYaz({
  subeId: t.hedef_sube_id, tip: 'giris', k: { ...kutu, gtin: kutu.gtin.padStart(14, '0') }, ilacId: kalem.ilac_id, kullaniciId: kullanici.id, itsBildir: false
});

// Teslim ya da iptal aynı işlemde eksikleri ve kutuların durumunu yazar. gelen yoksa transfer iptal edilmiştir.
function kapanisYaz(t, gelen, kullanici) {
  const durumYaz = db.prepare('UPDATE transfer_karekodlari SET durum = ? WHERE id = ?');
  const kalemler = new Map(t.kalemler.map((k) => [k.id, k]));
  for (const kutu of t.karekodlar) {
    if (!gelen) {
      durumYaz.run('iptal', kutu.id);
      continue;
    }
    const geldi = gelen.gelenKutular.has(kutu.id);
    durumYaz.run(geldi ? 'geldi' : 'eksik', kutu.id);
    if (geldi) alicidaYaz(t, kalemler.get(kutu.kalem_id), kutu, kullanici);
  }
  if (!gelen) return;
  const ekle = db.prepare('INSERT INTO transfer_eksikleri (transfer_id, kalem_id, adet, kalan, kullanici_id) VALUES (?, ?, ?, ?, ?)');
  for (const k of t.kalemler) {
    const eksik = k.adet - gelen.adetler.get(k.id);
    if (eksik) ekle.run(t.id, k.id, eksik, eksik, kullanici.id);
  }
}

// ---- Okuma ----
const EKSIK_SQL = `SELECT e.id, e.transfer_id, e.kalem_id, e.adet, e.kalan, e.tarih, u.ad_soyad AS kullanici, k.ilac_id, i.ad AS ilac_adi, k.parti_no, k.skt
  FROM transfer_eksikleri e JOIN transfer_kalemleri k ON k.id = e.kalem_id JOIN ilaclar i ON i.id = k.ilac_id
  LEFT JOIN kullanicilar u ON u.id = e.kullanici_id`;

function ayrintiEkle(t) {
  t.karekodlar = db.prepare('SELECT id, kalem_id, gtin, seri_no, parti_no, skt, durum FROM transfer_karekodlari WHERE transfer_id = ? ORDER BY id').all(t.id);
  const cozumler = db.prepare(`SELECT c.sekil, c.adet, c.neden, c.tarih, u.ad_soyad AS kullanici FROM transfer_eksik_cozumleri c
    LEFT JOIN kullanicilar u ON u.id = c.kullanici_id WHERE c.eksik_id = ? ORDER BY c.id`);
  t.eksikler = db.prepare(`${EKSIK_SQL} WHERE e.transfer_id = ? ORDER BY i.ad, e.id`).all(t.id).map((e) => ({
    ...e, cozumler: cozumler.all(e.id),
    kutular: t.karekodlar.filter((k) => k.kalem_id === e.kalem_id && k.durum === 'eksik').map((k) => ({ id: k.id, seri_no: k.seri_no }))
  }));
  return t;
}

function acikEksikler(user) {
  const admin = user.rol === 'admin';
  return db.prepare(`SELECT x.*, ks.ad AS kaynak_sube, hs.ad AS hedef_sube FROM (${EKSIK_SQL} WHERE e.kalan > 0) x
    JOIN transferler t ON t.id = x.transfer_id JOIN subeler ks ON ks.id = t.kaynak_sube_id JOIN subeler hs ON hs.id = t.hedef_sube_id
    ${admin ? '' : 'WHERE t.kaynak_sube_id = ? OR t.hedef_sube_id = ?'} ORDER BY x.id LIMIT 200`)
    .all(...(admin ? [] : [user.sube_id, user.sube_id]));
}

// ---- Çözüm ----
// Çağıranın açtığı işlem içinde çalışır; { status, govde } dönerse çağıran işlemi geri alır, null başarıdır.
// kalan: ekranda görülen açık adet. Başka pencere bu arada kutu çözdüyse tutmaz ve ikinci kayıt yazılmaz.
function coz(t, govde, user, stokDegistir) {
  if (!db.isTransaction) throw new Error('Eksik çözümü için açık işlem gerekli');
  const { sekil } = govde || {};
  if (!SEKILLER.includes(sekil)) return hata(400, 'Eksik kutunun ne olduğunu seçin');
  // Alıcıya giren kutuyu alıcı, gönderene dönen ya da gönderenin zararı yazılan kutuyu gönderen şube çözer
  const taraf = sekil === 'alicida' ? t.hedef_sube_id : t.kaynak_sube_id;
  if (user.rol !== 'admin' && user.sube_id !== taraf) {
    return hata(403, sekil === 'alicida' ? 'Kutunun alıcıda bulunduğunu yalnızca alıcı şube kaydeder'
      : sekil === 'gonderende' ? 'Kutunun gönderende kaldığını yalnızca gönderen şube kaydeder' : 'Kaybı yalnızca gönderen şube kaydeder');
  }
  if (sekil === 'kayip' && !['admin', 'eczaci'].includes(user.rol)) return hata(403, 'Kaybı yalnızca eczacı ya da yönetici kaydeder');
  if (govde.neden != null && typeof govde.neden !== 'string') return hata(400, 'Neden metin olmalı');
  const neden = (govde.neden || '').trim();
  if (neden.length > 300 || (sekil === 'kayip' && neden.length < 3)) return hata(400, 'Kayıp nedenini yazın (3-300 karakter)', 'neden_gerekli');

  const eksik = db.prepare('SELECT * FROM transfer_eksikleri WHERE id = ? AND transfer_id = ?').get(tamSayi(govde.eksik_id), t.id);
  if (!eksik) return hata(404, 'Eksik kaydı bulunamadı');
  if (tamSayi(govde.kalan) !== eksik.kalan || !eksik.kalan) {
    return hata(409, 'Bu eksik kaydı siz bakarken değişti. Güncel durumu görüp yeniden deneyin.', 'eksik_degisti');
  }
  const kalem = db.prepare(`SELECT k.*, i.ad AS ilac_adi, i.alis_fiyati FROM transfer_kalemleri k JOIN ilaclar i ON i.id = k.ilac_id WHERE k.id = ?`).get(eksik.kalem_id);
  const acikKutular = db.prepare("SELECT * FROM transfer_karekodlari WHERE kalem_id = ? AND durum = 'eksik'").all(kalem.id);
  let kutular = [];
  let adet = tamSayi(govde.adet);
  if (acikKutular.length) {
    const idler = Array.isArray(govde.karekod_idler) ? [...new Set(govde.karekod_idler.map(tamSayi))] : [];
    kutular = acikKutular.filter((k) => idler.includes(k.id));
    if (!kutular.length || kutular.length !== idler.length) return hata(400, `${kalem.ilac_adi}: hangi kutular olduğunu seri numarasından seçin`);
    adet = kutular.length;
  }
  if (adet === null || adet < 1 || adet > eksik.kalan) return hata(400, `${kalem.ilac_adi}: adet 1 ile ${eksik.kalan} arasında olmalı`);

  if (sekil === 'alicida' && govde.geri_cagirma_onay !== true) {
    const uyari = girisUyarisi(t.hedef_sube_id, [{ ilac_id: kalem.ilac_id, ad: kalem.ilac_adi, partiler: [kalem.parti_no, ...kutular.map((k) => k.parti_no)] }]);
    if (uyari) return { status: 409, govde: uyari };
  }

  const dus = db.prepare('UPDATE transfer_eksikleri SET kalan = kalan - ? WHERE id = ? AND kalan = ?').run(adet, eksik.id, eksik.kalan);
  if (!dus.changes) return hata(409, 'Bu eksik kaydı siz bakarken değişti. Güncel durumu görüp yeniden deneyin.', 'eksik_degisti');
  const maliyet = sekil === 'kayip' ? Math.round((Number(kalem.alis_fiyati) || 0) * 100) : null;
  const cozumId = db.prepare('INSERT INTO transfer_eksik_cozumleri (eksik_id, sekil, adet, neden, birim_maliyet_kurus, kullanici_id) VALUES (?, ?, ?, ?, ?, ?)')
    .run(eksik.id, sekil, adet, neden || null, maliyet, user.id).lastInsertRowid;

  if (sekil === 'alicida') {
    stokDegistir(kalem.ilac_id, t.hedef_sube_id, adet, 'giris', `Transfer #${t.id} eksik kutu bulundu <- ${t.kaynak_sube}`);
    partiGiris(kalem.ilac_id, t.hedef_sube_id, adet, { parti_no: kalem.parti_no, skt: kalem.skt, kaynak: `transfer #${t.id}` });
  } else if (sekil === 'gonderende') {
    stokDegistir(kalem.ilac_id, t.kaynak_sube_id, adet, 'giris', `Transfer #${t.id} eksik kutu gönderende kaldı`);
    partiyeDondur({ ...kalem, adet, parti_id: kalem.kaynak_parti_id }, t.kaynak_sube_id);
  }
  // Kayıp kutu, bu andan sonra yeniden girişi yapılmadıkça satılamaz (its.js transferKutusu)
  const sonHareket = db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM karekod_hareketleri').get().id;
  const kutuYaz = db.prepare('UPDATE transfer_karekodlari SET durum = ?, cozum_id = ?, son_hareket_id = ? WHERE id = ?');
  for (const k of kutular) {
    kutuYaz.run(sekil === 'alicida' ? 'geldi' : sekil, cozumId, sonHareket, k.id);
    if (sekil === 'alicida') alicidaYaz(t, kalem, k, user);
  }
  return null;
}

// Gönderen şubenin iki gün arasında kayıp yazdığı kutular (aylık yönetici raporu)
function kayipOzeti(subeId, bas, bit) {
  const r = db.prepare(`SELECT COALESCE(SUM(c.adet), 0) AS adet, COALESCE(SUM(c.adet * c.birim_maliyet_kurus), 0) AS kurus
    FROM transfer_eksik_cozumleri c JOIN transfer_eksikleri e ON e.id = c.eksik_id JOIN transferler t ON t.id = e.transfer_id
    WHERE c.sekil = 'kayip' AND t.kaynak_sube_id = ? AND ${sqlYerelGun('c.tarih')} BETWEEN ? AND ?`).get(subeId, bas, bit);
  return { adet: r.adet, kayip: r.kurus / 100 };
}

module.exports = { gonderilenKutular, kutuPlani, kutulariGonder, gelenOku, teslimUyarisi, kapanisYaz, ayrintiEkle, acikEksikler, coz, kayipOzeti };
