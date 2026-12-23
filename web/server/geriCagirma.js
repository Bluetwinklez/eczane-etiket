// Geri çağrılan parti denetimi: açık kaydı olan (ürün, parti) kutusu satılmaz, onaysız stoğa alınmaz.
// Kayıt geri_cagirmalar tablosundadır. Kapanış bilgisi açıklamanın sonunda ayraçtan sonra JSON olarak durur (ayrı sütun yok);
// ayraç kullanıcının yazdığı metinden atılır. Satışta tablo taranmasın diye açık kayıtlar ayarlar tablosunun birincil
// anahtarında dizinlenir: "geri_cagirma:<şube>:<ilaç>:<kayıt>:". Dizin kayıttan türetilir; açılışta ve yedekten dönüşte kurulur.
const { db } = require('./db');

const AYRAC = '\u001f';
const ACIK = (t) => `instr(COALESCE(${t}.aciklama, ''), char(31)) = 0`;
const ANAHTAR = (t) => `'geri_cagirma:' || ${t}.sube_id || ':' || ${t}.ilac_id || ':' || ${t}.id || ':'`;
const GOREV_BASLIGI = 'Geri çağrılan kutu satılmış: ';

// Yalnız büyük/küçük harf ve baştaki/sondaki boşluk farkı yok sayılır
const lotAnahtari = (v) => String(v ?? '').trim().toUpperCase();

function kayitCoz({ aciklama, ...kayit }) {
  const [metin, kapanis] = String(aciklama ?? '').split(AYRAC);
  const k = kapanis === undefined ? null : JSON.parse(kapanis);
  return {
    ...kayit, aciklama: metin || null, durum: k ? k.durum : 'acik',
    kapanis_tarihi: k?.tarih ?? null, kapatan: k?.kapatan ?? null, kapanis_nedeni: k?.neden ?? null
  };
}

const aciklamaTemizle = (v) => (v ? v.replaceAll(AYRAC, ' ').trim() || null : null);

function dizinEsitle() {
  db.prepare(`DELETE FROM ayarlar WHERE anahtar >= 'geri_cagirma:' AND anahtar < 'geri_cagirma;'
    AND anahtar NOT IN (SELECT ${ANAHTAR('g')} FROM geri_cagirmalar g WHERE ${ACIK('g')})`).run();
  db.prepare(`INSERT INTO ayarlar (anahtar, deger) SELECT ${ANAHTAR('g')}, CAST(g.id AS TEXT) FROM geri_cagirmalar g
    WHERE ${ACIK('g')} ON CONFLICT (anahtar) DO NOTHING`).run();
}

function kapat(kayit, { durum, neden, kapatan }) {
  const tarih = db.prepare("SELECT datetime('now') AS t").get().t;
  const son = JSON.stringify({ durum, tarih, kapatan, neden: aciklamaTemizle(neden) });
  db.prepare("UPDATE geri_cagirmalar SET aciklama = COALESCE(aciklama, '') || ? WHERE id = ?").run(AYRAC + son, kayit.id);
  dizinEsitle();
}

// Ürünün bu şubedeki açık geri çağırmaları: Map(parti anahtarı -> kayıttaki parti no)
function acikLotlar(subeId, ilacId) {
  const on = `geri_cagirma:${Number(subeId)}:${Number(ilacId)}`;
  return new Map(db.prepare(`SELECT g.parti_no FROM ayarlar a CROSS JOIN geri_cagirmalar g ON g.id = CAST(a.deger AS INTEGER)
    WHERE a.anahtar >= ? AND a.anahtar < ? AND g.sube_id = ? AND g.ilac_id = ? AND ${ACIK('g')}`)
    .all(on + ':', on + ';', subeId, ilacId).map((r) => [lotAnahtari(r.parti_no), r.parti_no]));
}

// Ürünün stokta kutusu olan geri çağrılmış partileri
function cagrilanPartiler(subeId, ilacId, lotlar = acikLotlar(subeId, ilacId)) {
  if (!lotlar.size) return [];
  return db.prepare('SELECT id, parti_no, skt, miktar FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? AND miktar > 0 AND parti_no IS NOT NULL')
    .all(ilacId, subeId).filter((p) => lotlar.has(lotAnahtari(p.parti_no)));
}

// Şubede stokta duran bütün geri çağrılmış partilerin kimlikleri (imha ve depo iadesi listeleri)
function cagrilanPartiKimlikleri(subeId) {
  const on = `geri_cagirma:${Number(subeId)}`;
  return db.prepare(`SELECT DISTINCT g.ilac_id FROM ayarlar a CROSS JOIN geri_cagirmalar g ON g.id = CAST(a.deger AS INTEGER)
    WHERE a.anahtar >= ? AND a.anahtar < ? AND g.sube_id = ? AND ${ACIK('g')}`).all(on + ':', on + ';', subeId)
    .flatMap((r) => cagrilanPartiler(subeId, r.ilac_id).map((p) => p.id));
}

const lotMetni = (partiler) => [...new Set(partiler.map((p) => p.parti_no))].join(', ');

// Partisi okutulup geri çağrılmadığı görülen kutu sayısı
const guvenliSayisi = (okutulan, lotlar) => [...okutulan].reduce((t, [lot, o]) => t + (lot && !lotlar.has(lot) ? o.adet : 0), 0);

// Partisi okutulmamış kutular için geri çağrılan parti satılabilir stoktan sayılmaz. Yetmiyorsa hata metni döner.
function stokEngeli(subeId, ilac, adet, satilabilirStok, bugun, okutulan = new Map()) {
  const partiler = cagrilanPartiler(subeId, ilac.id).filter((p) => !p.skt || p.skt >= bugun);
  const cagrilan = partiler.reduce((t, p) => t + p.miktar, 0);
  const kalan = Math.max(0, satilabilirStok - cagrilan);
  if (!cagrilan || kalan >= adet - guvenliSayisi(okutulan, acikLotlar(subeId, ilac.id))) return null;
  return kalan
    ? `${ilac.ad}: ${cagrilan} kutu geri çağrılan partiden (${lotMetni(partiler)}), satılamaz. Satılabilir: ${kalan}.`
    : `${ilac.ad}: stokta yalnız geri çağrılan parti (${lotMetni(partiler)}) kaldı, satılamaz.`;
}

// Satışın partilerini düşer. okutulan: Map(parti anahtarı -> { parti_no, adet }).
// gerceklesmis: kutu hastaya çoktan verildi (çevrimdışı satış, Medula reçetesi); satış reddedilmez, uyarı döner.
// eksik: verilmiş ama stok kaydında bulunmayan kutular (parti satıştan çekilmiş olabilir); okutulan parti yine satışa bağlanır.
function satisPartileri({ subeId, ilac, adet, eksik = 0, okutulan = new Map(), enErkenSkt, gerceklesmis = false }) {
  const { partiCikis } = require('./partiler');
  const lotlar = acikLotlar(subeId, ilac.id);
  if (!lotlar.size) return { dagilim: partiCikis(ilac.id, subeId, adet, null, { enErkenSkt }), uyarilar: [] };
  const partiler = cagrilanPartiler(subeId, ilac.id, lotlar);
  const dagilim = [];
  const satilan = new Map();
  let kayitFarki = false;
  const dus = (n, partiId, secenek) => {
    const d = partiCikis(ilac.id, subeId, n, partiId, secenek);
    dagilim.push(...d);
    return d.reduce((t, x) => t + x.adet, 0);
  };
  let kalan = adet;
  if (gerceklesmis) {
    for (const [lot, o] of okutulan) {
      if (!lotlar.has(lot)) continue;
      satilan.set(lot, { parti_no: o.parti_no, okutuldu: true });
      let n = Math.min(o.adet, kalan + eksik);
      for (const p of partiler) {
        if (n <= 0 || kalan <= 0) break;
        if (lotAnahtari(p.parti_no) !== lot) continue;
        const d = dus(Math.min(n, kalan), p.id);
        n -= d;
        kalan -= d;
      }
      const bagli = Math.min(n, eksik);
      const parti = bagli > 0 && db.prepare('SELECT id, parti_no FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? AND parti_no IS NOT NULL ORDER BY id')
        .all(ilac.id, subeId).find((p) => lotAnahtari(p.parti_no) === lot);
      if (parti) {
        dagilim.push({ parti_id: parti.id, adet: bagli });
        eksik -= bagli;
      }
    }
  }
  if (kalan > 0) kalan -= dus(kalan, null, { enErkenSkt, haric: new Set(partiler.map((p) => p.id)) });
  if (kalan > 0 && partiler.length) {
    const uygun = partiler.filter((p) => !enErkenSkt || !p.skt || p.skt >= enErkenSkt);
    if (!gerceklesmis && uygun.length && kalan <= guvenliSayisi(okutulan, lotlar)) {
      // Kutunun partisi okutuldu ve geri çağrılmamış: satılır, ama stok kaydı raftan farklı
      dus(kalan, null, { enErkenSkt });
      kayitFarki = true;
    } else if (!gerceklesmis) {
      if (uygun.length) {
        throw Object.assign(new Error(`${ilac.ad}: kalan kutular geri çağrılan partiden (${lotMetni(uygun)}), satılamaz.`), { status: 409, kod: 'geri_cagirma' });
      }
    } else {
      const once = dagilim.length;
      dus(kalan, null, { enErkenSkt });
      for (const d of dagilim.slice(once)) {
        const p = partiler.find((x) => x.id === d.parti_id);
        const lot = p && lotAnahtari(p.parti_no);
        if (p && !satilan.has(lot)) satilan.set(lot, { parti_no: p.parti_no, okutuldu: false });
      }
    }
  }
  const uyarilar = [...satilan.values()].map((s) => ({
    tur: 'satildi', ilac_id: ilac.id, ad: ilac.ad, parti_no: s.parti_no,
    mesaj: `${ilac.ad}: geri çağrılan ${s.parti_no} partisinden kutu ${s.okutuldu ? 'satılmış' : 'satılmış görünüyor (stok kaydına göre)'}. Müşteriye ulaşıp kutuyu geri alın.`
  }));
  const partisiBelli = [...okutulan].reduce((t, [lot, o]) => t + (lot ? o.adet : 0), 0);
  if (kayitFarki) {
    uyarilar.push({
      tur: 'stok_kaydi', ilac_id: ilac.id, ad: ilac.ad, parti_no: lotMetni(partiler),
      mesaj: `${ilac.ad}: okutulan kutu geri çağrılmamış, ama stok kaydında yalnız geri çağrılan ${lotMetni(partiler)} partisi kalmıştı. Raftaki kutuları sayın.`
    });
  }
  if (!uyarilar.length && partisiBelli < adet) {
    const partiNo = [...lotlar.values()].join(', ');
    uyarilar.push({
      tur: 'parti_bilinmiyor', ilac_id: ilac.id, ad: ilac.ad, parti_no: partiNo,
      mesaj: `${ilac.ad}: ${partiNo} partisi geri çağrıldı. Satılan kutunun partisi okutulmadı; kutunun üstündeki parti numarasına bakın.`
    });
  }
  // Aynı parti iki adımda düşülmüş olabilir: satış kalemine tek satır yazılır
  const birlesik = new Map();
  for (const d of dagilim) birlesik.set(d.parti_id, (birlesik.get(d.parti_id) || 0) + d.adet);
  return { dagilim: [...birlesik].map(([parti_id, n]) => ({ parti_id, adet: n })), uyarilar };
}

function okutulanEkle(harita, partiNo) {
  const lot = lotAnahtari(partiNo);
  const o = harita.get(lot) || { parti_no: String(partiNo ?? '').trim(), adet: 0 };
  o.adet += 1;
  harita.set(lot, o);
}

// Okutulan kutular geri çağrılmışsa satışı durduran metin
function okutulanEngeli(subeId, ilac, okutulan) {
  if (!okutulan?.size) return null;
  const lotlar = acikLotlar(subeId, ilac.id);
  const o = [...okutulan].find(([lot]) => lotlar.has(lot));
  return o ? `${ilac.ad}: okutulan kutu geri çağrılan ${o[1].parti_no} partisinden, satılamaz. Kutuyu ayırın.` : null;
}

// Verilmiş geri çağrılmış kutu gözden kaçmasın: görev açılır. Görevi kasiyer de görür; hasta ve reçete bilgisi yazılmaz.
function gorevAc(subeId, kullaniciId, satisId, uyarilar) {
  const ekle = db.prepare(`INSERT INTO gorevler (sube_id, baslik, aciklama, olusturan_kullanici_id, oncelik, etiketler)
    VALUES (?, ?, ?, ?, 'yuksek', '["acil"]')`);
  for (const u of uyarilar) {
    if (u.tur !== 'satildi') continue;
    ekle.run(subeId, (GOREV_BASLIGI + u.ad).slice(0, 200), `Parti ${u.parti_no} · Satış #${satisId}. ${u.mesaj}`, kullaniciId || null);
  }
}

const acikGorevSayisi = (subeId) => db.prepare(`SELECT COUNT(*) AS n FROM gorevler
  WHERE sube_id = ? AND durum = 'bekliyor' AND substr(baslik, 1, ?) = ?`).get(subeId, GOREV_BASLIGI.length, GOREV_BASLIGI).n;

// Stoğa girecek kalemlerden geri çağrılanlar için onay yanıtı; yoksa null. kalemler: [{ ilac_id, ad, partiler: [parti no] }]
function girisUyarisi(subeId, kalemler) {
  const urunler = new Map();
  for (const k of kalemler) {
    const lotlar = acikLotlar(subeId, k.ilac_id);
    if (!lotlar.size) continue;
    for (const parti of k.partiler) {
      const lot = lotAnahtari(parti);
      if (lotlar.has(lot)) urunler.set(`${k.ilac_id}:${lot}`, { ilac_id: k.ilac_id, ad: k.ad, parti_no: String(parti).trim() });
    }
  }
  if (!urunler.size) return null;
  const liste = [...urunler.values()];
  return {
    error: `Geri çağrılan parti var: ${liste.map((u) => `${u.ad} (parti ${u.parti_no})`).join(', ')}. Stoğa alınsa da geri çağırma kapanana kadar satılamaz.`,
    kod: 'geri_cagirma', urunler: liste
  };
}

module.exports = {
  lotAnahtari, kayitCoz, aciklamaTemizle, dizinEsitle, kapat, acikLotlar, cagrilanPartiler, cagrilanPartiKimlikleri, stokEngeli,
  satisPartileri, okutulanEkle, okutulanEngeli, gorevAc, acikGorevSayisi, girisUyarisi
};
