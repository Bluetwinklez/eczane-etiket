// Geri çağrılan parti denetimi: açık kaydı olan (ürün, parti) kutusu satılmaz, onaysız stoğa alınmaz.
// Satışta yalnız açık kayıtların dizini (idx_geri_cagirma_acik) okunur.
const { db } = require('./db');

const GOREV_BASLIGI = 'Geri çağrılan kutu satılmış: ';
// Verilmiş kutu için görev açan uyarı türleri; öbür uyarılar yalnız yanıtta kalır
const GOREV_BASLIKLARI = {
  satildi: GOREV_BASLIGI,
  miat_gecmis: 'Tarihi geçmiş kutu satılmış: ',
  karekod: 'Satılan kutunun karekodunu kontrol edin: '
};

// Yalnız büyük/küçük harf ve baştaki/sondaki boşluk farkı yok sayılır
const lotAnahtari = (v) => String(v ?? '').trim().toUpperCase();

// Ürünün bu şubedeki açık geri çağırmaları: Map(parti anahtarı -> kayıttaki parti no)
function acikLotlar(subeId, ilacId) {
  return new Map(db.prepare("SELECT parti_no FROM geri_cagirmalar WHERE sube_id = ? AND ilac_id = ? AND durum = 'acik'")
    .all(subeId, ilacId).map((r) => [lotAnahtari(r.parti_no), r.parti_no]));
}

// Şubede açık geri çağırması olan ürünler: Map(ilaç kimliği -> ad). Toplu işlerde ürün başına sorgu yapılmasın diye.
const cagrilanUrunler = (subeId) => new Map(db.prepare(`SELECT DISTINCT g.ilac_id, i.ad FROM geri_cagirmalar g JOIN ilaclar i ON i.id = g.ilac_id
  WHERE g.sube_id = ? AND g.durum = 'acik'`).all(subeId).map((r) => [r.ilac_id, r.ad]));

// Ürünün stokta kutusu olan geri çağrılmış partileri
function cagrilanPartiler(subeId, ilacId, lotlar = acikLotlar(subeId, ilacId)) {
  if (!lotlar.size) return [];
  return db.prepare('SELECT id, parti_no, skt, miktar FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? AND miktar > 0 AND parti_no IS NOT NULL')
    .all(ilacId, subeId).filter((p) => lotlar.has(lotAnahtari(p.parti_no)));
}

// Şubede stokta duran bütün geri çağrılmış partilerin kimlikleri (imha ve depo iadesi listeleri)
function cagrilanPartiKimlikleri(subeId) {
  return db.prepare("SELECT DISTINCT ilac_id FROM geri_cagirmalar WHERE sube_id = ? AND durum = 'acik'").all(subeId)
    .flatMap((r) => cagrilanPartiler(subeId, r.ilac_id).map((p) => p.id));
}

const lotMetni = (partiler) => [...new Set(partiler.map((p) => p.parti_no))].join(', ');

// Miadı geçmiş parti satılamaz: satılabilir stoktan düşülen kutu sayısı
const gecmisAdet = (subeId, ilacId, bugun) => db
  .prepare('SELECT COALESCE(SUM(miktar), 0) AS n FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? AND miktar > 0 AND skt IS NOT NULL AND skt < ?')
  .get(ilacId, subeId, bugun).n;

// Öneri listeleri satışın kuralını sorar: tek kutu bile geri çağırma yüzünden satılamıyorsa satışın engel metni döner
function oneriEngeli(subeId, ilac, bugun) {
  if (!acikLotlar(subeId, ilac.id).size) return null;
  const stok = db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?').get(ilac.id, subeId)?.stok || 0;
  return stokEngeli(subeId, ilac, 1, Math.max(0, stok - gecmisAdet(subeId, ilac.id, bugun)), bugun);
}

// Satışın kuralıyla partisi okutulmadan satılabilecek kutu: miadı geçmiş ve geri çağrılan parti sayılmaz
function satilabilirAdet(subeId, ilacId, stok, gecmis, bugun) {
  const cagrilan = cagrilanPartiler(subeId, ilacId).filter((p) => !p.skt || p.skt >= bugun).reduce((t, p) => t + p.miktar, 0);
  return Math.max(0, stok - gecmis - cagrilan);
}

// Partisi okutulup geri çağrılmadığı görülen kutu sayısı
const guvenliSayisi = (okutulan, lotlar) => [...okutulan].reduce((t, [lot, o]) => t + (lot && !lotlar.has(lot) ? o.kutular.length : 0), 0);

// Partisi okutulmamış kutular için geri çağrılan parti satılabilir stoktan sayılmaz. Yetmiyorsa hata metni döner.
const SATIS = { olmaz: 'satılamaz', kalan: 'Satılabilir' };
const EMANET = { olmaz: 'başka eczaneye verilemez', kalan: 'Verilebilir' };
function stokEngeli(subeId, ilac, adet, satilabilirStok, bugun, okutulan = new Map(), soz = SATIS) {
  const partiler = cagrilanPartiler(subeId, ilac.id).filter((p) => !p.skt || p.skt >= bugun);
  const cagrilan = partiler.reduce((t, p) => t + p.miktar, 0);
  const kalan = Math.max(0, satilabilirStok - cagrilan);
  // Partisi okutulan kutular kalan stoğun kendi payını kullanır; okutulmayanlara geri çağrılan parti düşmemeli
  const guvenli = cagrilan ? Math.min(adet, guvenliSayisi(okutulan, acikLotlar(subeId, ilac.id))) : 0;
  if (!cagrilan || Math.max(0, kalan - guvenli) >= adet - guvenli) return null;
  return kalan
    ? `${ilac.ad}: ${cagrilan} kutu geri çağrılan partiden (${lotMetni(partiler)}), ${soz.olmaz}. ${soz.kalan}: ${kalan}.`
    : `${ilac.ad}: stokta yalnız geri çağrılan parti (${lotMetni(partiler)}) kaldı, ${soz.olmaz}.`;
}

// Satışın partilerini düşer: okutulan kutu kendi partisinden, kalanı SKT'si en yakın partiden. okutulan: okutulanEkle'nin
// haritası; kullanılan kutular haritadan çıkar ki aynı ürünün sonraki satırında yeniden sayılmasın.
// gerceklesmis: kutu hastaya çoktan verildi (çevrimdışı satış, Medula reçetesi); satış reddedilmez, uyarı döner.
// eksik: verilmiş ama stok kaydında bulunmayan kutular (parti satıştan çekilmiş olabilir); okutulan parti yine satışa bağlanır.
// gecerliStok: miadı geçmemiş stok. Çevrimdışı satışta bunu aşan kutu ancak miadı geçmiş partiden verilmiş olabilir.
// satisGunu: kutunun verildiği gün; miat uyarısı buna göredir.
function satisPartileri({ subeId, ilac, adet, eksik = 0, okutulan = new Map(), enErkenSkt, gerceklesmis = false, gecerliStok = Infinity, satisGunu = enErkenSkt }) {
  const { partiCikis } = require('./partiler');
  const lotlar = acikLotlar(subeId, ilac.id);
  const partiler = cagrilanPartiler(subeId, ilac.id, lotlar);
  const partisiBelli = [...okutulan].reduce((t, [lot, o]) => t + (lot ? o.kutular.length : 0), 0);
  const dagilim = [];
  const satilan = new Map();
  const miadiGecen = [];
  const gecmisMi = (p) => Boolean(enErkenSkt && p.skt && p.skt < enErkenSkt);
  let gecmisten = 0;
  let kayitFarki = false;
  const dus = (n, partiId, secenek) => {
    const d = partiCikis(ilac.id, subeId, n, partiId, secenek);
    dagilim.push(...d);
    return d.reduce((t, x) => t + x.adet, 0);
  };
  let kalan = adet;
  if (gerceklesmis) {
    for (const [lot, o] of okutulan) {
      if (!lotlar.has(lot) || !o.kutular.length) continue;
      satilan.set(lot, { parti_no: o.parti_no, okutuldu: true });
      let n = o.kutular.splice(0, kalan + eksik).length;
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
  // Geri çağrılmamış okutulan kutular: partisi kayıtta bulunan önce, bulunmayan aşağıda okutulmamış gibi düşer
  const kutular = [...okutulan].flatMap(([lot, o]) => (lot && !lotlar.has(lot) ? o.kutular : []));
  let partisizKutu = 0;
  if (kutular.length && kalan > 0) {
    // Aynı parti numarası iki tarihle kayıtlı olabilir: miadı geçmiş kayıt yalnız verilmiş kutuda ve en son denenir
    const kayitli = subePartileri(subeId, ilac.id);
    const eslesen = kutuPartileri([...kayitli.filter((p) => !gecmisMi(p)), ...(gerceklesmis ? kayitli.filter(gecmisMi) : [])], kutular);
    const siradaki = [...eslesen.keys(), ...kutular.filter((k) => !eslesen.has(k))].slice(0, kalan + eksik);
    for (const k of siradaki) {
      const liste = okutulan.get(lotAnahtari(k.parti_no)).kutular;
      liste.splice(liste.indexOf(k), 1);
      if (kalan > 0 && eslesen.has(k)) {
        kalan -= dus(1, eslesen.get(k).id);
        if (gecmisMi(eslesen.get(k))) gecmisten += 1;
      } else partisizKutu += 1;
    }
  }
  if (kalan > 0) kalan -= dus(kalan, null, { enErkenSkt, haric: new Set(partiler.map((p) => p.id)) });
  if (kalan > 0 && partiler.length) {
    const uygun = partiler.filter((p) => !enErkenSkt || !p.skt || p.skt >= enErkenSkt);
    if (!gerceklesmis && uygun.length && kalan <= partisizKutu) {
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
  const fazla = Math.min(kalan, adet - gecmisten - gecerliStok);
  if (gerceklesmis && fazla > 0) {
    for (const d of partiCikis(ilac.id, subeId, fazla, null, { haric: new Set(partiler.map((p) => p.id)) })) {
      dagilim.push(d);
      const p = db.prepare('SELECT parti_no, skt FROM ilac_partileri WHERE id = ?').get(d.parti_id);
      if (p.skt && p.skt < satisGunu) miadiGecen.push(p);
    }
  }
  const uyarilar = [...satilan.values()].map((s) => ({
    tur: 'satildi', ilac_id: ilac.id, ad: ilac.ad, parti_no: s.parti_no,
    mesaj: `${ilac.ad}: geri çağrılan ${s.parti_no} partisinden kutu ${s.okutuldu ? 'satılmış' : 'satılmış görünüyor (stok kaydına göre)'}. Müşteriye ulaşıp kutuyu geri alın.`
  }));
  uyarilar.push(...miatUyarilari(ilac, miadiGecen, false));
  if (kayitFarki) {
    uyarilar.push({
      tur: 'stok_kaydi', ilac_id: ilac.id, ad: ilac.ad, parti_no: lotMetni(partiler),
      mesaj: `${ilac.ad}: okutulan kutu geri çağrılmamış, ama stok kaydında yalnız geri çağrılan ${lotMetni(partiler)} partisi kalmıştı. Raftaki kutuları sayın.`
    });
  }
  if (lotlar.size && !uyarilar.length && partisiBelli < adet) {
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

// Okutulan kutuyu haritaya ekler: Map(parti anahtarı -> { parti_no, kutular }). Eski telefon SKT göndermez.
function okutulanEkle(harita, partiNo, skt) {
  const lot = lotAnahtari(partiNo);
  const o = harita.get(lot) || { parti_no: String(partiNo ?? '').trim(), kutular: [] };
  o.kutular.push({ parti_no: o.parti_no, skt });
  harita.set(lot, o);
}

const tarihYaz = (gun) => gun.split('-').reverse().join('.');

// Okutulan kutulardan miadı geçenler: kutunun kendi tarihi ya da kayıttaki partisinin tarihi gunden önceyse. Son gün geçerlidir.
// { lot, parti_no, skt, kayittan } listesi; kayittan: tarih kutudan değil parti kaydından geldi.
function miadiGecenKutular(subeId, ilacId, okutulan, gun) {
  const kayitlar = [...okutulan.keys()].some(Boolean)
    ? db.prepare('SELECT parti_no, skt, miktar FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? AND parti_no IS NOT NULL').all(ilacId, subeId) : [];
  return [...okutulan].flatMap(([lot, o]) => {
    const ayni = lot ? kayitlar.filter((p) => lotAnahtari(p.parti_no) === lot) : [];
    const stokta = ayni.filter((p) => p.miktar > 0);
    return o.kutular.flatMap((k) => {
      if (k.skt && k.skt < gun) return [{ lot, parti_no: o.parti_no, skt: k.skt, kayittan: false }];
      // Biten partinin kaydı yalnız tarihi bilinmeyen kutuda kullanılır
      const adaylar = stokta.length || k.skt ? stokta : ayni;
      if (!adaylar.length || adaylar.some((p) => !p.skt || p.skt >= gun)) return [];
      return [{ lot, parti_no: o.parti_no, skt: adaylar.map((p) => p.skt).sort().at(-1), kayittan: true }];
    });
  });
}

// Miadı geçmiş kutu okutulduysa satışı durduran metin. Tarih yazılır: parti kaydı yanlışsa eczacı düzeltebilsin.
function miatEngeli(ilac, gecenler) {
  const k = gecenler[0];
  if (!k) return null;
  return k.kayittan
    ? `${ilac.ad}: ${k.parti_no} partisinin kayıtlı son kullanma tarihi geçmiş (${tarihYaz(k.skt)}). Satılamaz.`
    : `${ilac.ad}: bu kutunun son kullanma tarihi geçmiş (${tarihYaz(k.skt)}). Satılamaz.`;
}

// Miadı geçmiş kutu verilmişse parti başına bir uyarı
function miatUyarilari(ilac, partiler, okutuldu) {
  return [...new Map(partiler.map((p) => [`${lotAnahtari(p.parti_no)}|${p.skt}`, p])).values()].map((p) => ({
    tur: 'miat_gecmis', ilac_id: ilac.id, ad: ilac.ad, parti_no: p.parti_no || null,
    mesaj: `${ilac.ad}: son kullanma tarihi geçmiş (${tarihYaz(p.skt)}) kutu ${okutuldu ? 'satılmış' : 'satılmış görünüyor (stok kaydına göre)'}. Müşteriye ulaşıp kutuyu geri alın.`
  }));
}

// Okutulan kutular geri çağrılmışsa satışı durduran metin
function okutulanEngeli(subeId, ilac, okutulan, soz = SATIS) {
  if (!okutulan?.size) return null;
  const lotlar = acikLotlar(subeId, ilac.id);
  const o = [...okutulan].find(([lot]) => lotlar.has(lot));
  return o ? `${ilac.ad}: okutulan kutu geri çağrılan ${o[1].parti_no} partisinden, ${soz.olmaz}. Kutuyu ayırın.` : null;
}

// Verilmiş geri çağrılmış kutu gözden kaçmasın: görev açılır. Görevi kasiyer de görür; hasta ve reçete bilgisi yazılmaz.
function gorevAc(subeId, kullaniciId, satisId, uyarilar) {
  const ekle = db.prepare(`INSERT INTO gorevler (sube_id, baslik, aciklama, olusturan_kullanici_id, oncelik, etiketler)
    VALUES (?, ?, ?, ?, 'yuksek', '["acil"]')`);
  for (const u of uyarilar) {
    // Uyarı hastanın eski ilacından ya da alerji notundan gelebilir: görevde yalnız satış numarası yazar
    if (u.tur === 'ciddi_etkilesim') {
      ekle.run(subeId, `Ciddi uyarı sorulmadan satış yapılmış: #${satisId}`, `Satış #${satisId} bağlantı yokken yapıldı; ciddi uyarı için onay sorulmadı. Eczacı satışı kontrol etsin.`, kullaniciId || null);
      continue;
    }
    const baslik = GOREV_BASLIKLARI[u.tur];
    if (!baslik) continue;
    ekle.run(subeId, (baslik + u.ad).slice(0, 200), `${u.parti_no ? `Parti ${u.parti_no} · ` : ''}Satış #${satisId}. ${u.mesaj}`, kullaniciId || null);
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

// Komşu eczaneye emanet verme satışla aynı kurala bağlıdır. kutular: okutulan karekodlar. Engel yoksa null döner.
function emanetEngeli(subeId, ilac, adet, stok, kutular) {
  const okutulan = new Map();
  for (const k of kutular) okutulanEkle(okutulan, k.parti_no);
  const error = okutulanEngeli(subeId, ilac, okutulan, EMANET) || stokEngeli(subeId, ilac, adet, stok, '', okutulan, EMANET);
  return error ? { error, kod: 'geri_cagirma' } : null;
}

// Partisi bilinmeyen kutuyu düşer: önce geri çağrılmamış partiler, onlar bitince geri çağrılan. Emanet verirken engel
// önceden denetlenir; ödünç alınanı geri verme, sayım eksiği ve elle çıkış serbesttir. partiCikis gibi düşülen partileri döner.
// enErkenSkt verilirse miadı geçmiş partiler de sağlamlardan sonraya kalır.
function saglamOnceCikis(subeId, ilacId, adet, { enErkenSkt } = {}) {
  const { partiCikis } = require('./partiler');
  const haric = new Set(cagrilanPartiler(subeId, ilacId).map((p) => p.id));
  const dagilim = [];
  let kalan = adet;
  for (const secenek of [...(enErkenSkt ? [{ enErkenSkt, haric }] : []), { haric }, ...(haric.size ? [{}] : [])]) {
    if (kalan <= 0) break;
    const d = partiCikis(ilacId, subeId, kalan, null, secenek);
    dagilim.push(...d);
    kalan = d.reduce((t, x) => t - x.adet, kalan);
  }
  return dagilim;
}

// Şubedeki stoklu partiler, SKT'si en yakın olan önce
function subePartileri(subeId, ilacId) {
  const { FEFO_SIRASI } = require('./partiler');
  return db.prepare(`SELECT id, parti_no, skt, miktar FROM ilac_partileri WHERE ilac_id = ? AND sube_id = ? AND miktar > 0 ${FEFO_SIRASI}`)
    .all(ilacId, subeId);
}

// Emanet verirken miadı geçmiş kutu, transferdeki gibi, ancak onayla çıkar. kutular: okutulan karekodlar. Onay gerekmiyorsa null döner.
function emanetMiadiGecmis(subeId, ilac, adet, kutular, bugun) {
  const gecmis = kutular.find((k) => k.skt && k.skt < bugun);
  if (gecmis) return { error: `${ilac.ad}: seri ${gecmis.seri_no} miadı geçmiş`, kod: 'miadi_gecmis' };
  const lotlar = acikLotlar(subeId, ilac.id);
  const partiler = subePartileri(subeId, ilac.id);
  const saglamlar = partiler.filter((p) => (!p.skt || p.skt >= bugun) && !lotlar.has(lotAnahtari(p.parti_no)));
  const toplam = () => saglamlar.reduce((t, p) => t + p.miktar, 0);
  const saglam = toplam();
  // Okutulan kutular paylarını alır; partisi bulunamayan da sağlam stoktan düşer
  const partisiz = kutular.length - kutuPartileri(partiler, kutular).size;
  if (adet - kutular.length <= Math.max(0, toplam() - partisiz)) return null;
  return { error: `Miadı geçmemiş stok yetmiyor: ${ilac.ad} (miadı geçmemiş: ${saglam}, istenen: ${adet})`, kod: 'miadi_gecmis' };
}

// Okutulan kutuları kayıttaki partilerle eşler: önce parti no ve SKT, sonra yalnız parti no. Eşlenen partinin miktarı azalır.
// Map(kutu -> parti) döner; partisi bulunamayan kutu listede olmaz.
function kutuPartileri(partiler, kutular) {
  const eslesen = new Map();
  for (const sktAyni of [true, false]) {
    for (const k of kutular) {
      const lot = lotAnahtari(k.parti_no);
      if (!lot || eslesen.has(k)) continue;
      const parti = partiler.find((p) => p.miktar > 0 && lotAnahtari(p.parti_no) === lot && (!sktAyni || p.skt === k.skt));
      if (!parti) continue;
      parti.miktar -= 1;
      eslesen.set(k, parti);
    }
  }
  return eslesen;
}

// Sayım eksiğini düşer. Sayılan kutuların tamamı partisiyle okutulduysa eksik çıkan parti bellidir ve önce o düşer.
function sayimCikisi(sayimId, subeId, { ilac_id: ilacId, sayilan }, adet) {
  const { partiCikis } = require('./partiler');
  const kutular = db.prepare('SELECT parti_no, skt FROM sayim_karekodlari WHERE sayim_id = ? AND ilac_id = ?').all(sayimId, ilacId);
  let kalan = adet;
  if (kutular.length && kutular.length === sayilan && kutular.every((k) => lotAnahtari(k.parti_no))) {
    const partiler = subePartileri(subeId, ilacId);
    const eslesen = kutuPartileri(partiler, kutular);
    const sayilanlar = new Set(eslesen.values());
    // Kayıtta partisi olmayan kutular partisiz stoktan sayılır
    let partisiz = kutular.length - eslesen.size;
    for (const p of partiler.filter((x) => !lotAnahtari(x.parti_no))) {
      const n = Math.min(p.miktar, partisiz);
      p.miktar -= n;
      partisiz -= n;
    }
    // Hiç okutulmayan parti sayımdan sonra girmiş ya da adı değişmiş olabilir: sayılan partilerden sonra gelir
    const lotlar = acikLotlar(subeId, ilacId);
    const sira = (p) => (sayilanlar.has(p) ? 0 : 2) + (lotlar.has(lotAnahtari(p.parti_no)) ? 1 : 0);
    for (const p of partiler.sort((a, b) => sira(a) - sira(b))) {
      const n = Math.min(p.miktar, kalan);
      if (n > 0) partiCikis(ilacId, subeId, n, p.id);
      kalan -= n;
    }
  }
  if (kalan > 0) saglamOnceCikis(subeId, ilacId, kalan);
}

// Partisi okutulmayan emanet kutusu durdurulmaz, uyarılır
function partisizUyari(subeId, ilac, kutular = []) {
  const lotlar = kutular.length && kutular.every((k) => k.parti_no) ? new Map() : acikLotlar(subeId, ilac.id);
  return lotlar.size ? [`${ilac.ad}: ${[...lotlar.values()].join(', ')} partisi geri çağrıldı. Kutunun üstündeki parti numarasına bakın.`] : [];
}

// Sayım onayını durdurmaz: sayılan ürünlerden geri çağrılanlar için uyarı metinleri
function sayimUyarilari(sayimId, subeId) {
  const acik = db.prepare(`SELECT DISTINCT g.ilac_id, g.parti_no, i.ad FROM geri_cagirmalar g JOIN ilaclar i ON i.id = g.ilac_id
    JOIN sayim_kalemleri k ON k.sayim_id = ? AND k.ilac_id = g.ilac_id WHERE g.sube_id = ? AND g.durum = 'acik'`).all(sayimId, subeId);
  const gorulen = new Set();
  const uyarilar = [];
  for (const g of acik) {
    const lot = lotAnahtari(g.parti_no);
    if (gorulen.has(`${g.ilac_id}:${lot}`)) continue;
    gorulen.add(`${g.ilac_id}:${lot}`);
    const kutu = db.prepare('SELECT parti_no FROM sayim_karekodlari WHERE sayim_id = ? AND ilac_id = ? AND parti_no IS NOT NULL')
      .all(sayimId, g.ilac_id).filter((k) => lotAnahtari(k.parti_no) === lot).length;
    uyarilar.push(kutu
      ? `${g.ad}: geri çağrılan ${g.parti_no} partisinden ${kutu} kutu sayıldı. Bu kutuları ayırın.`
      : `${g.ad}: ${g.parti_no} partisi geri çağrıldı. Sayılan kutuların parti numarasına bakın.`);
  }
  return uyarilar;
}

// Güncellemeden önce yazılmış (ya da eski yedekten gelmiş) kayıtlar açık sayılır ve satışı durdurur. Stokta kutusu olanlar
// eczacı görene ya da kayıt kapanana kadar bildirilir.
function gozdenGecirilecekler(subeId) {
  return db.prepare(`SELECT g.id, g.ilac_id, g.parti_no, i.ad FROM geri_cagirmalar g JOIN ilaclar i ON i.id = g.ilac_id
    WHERE g.sube_id = ? AND g.durum = 'acik' AND g.gozden_gecirildi = 0 ORDER BY g.id`).all(subeId)
    .map((g) => ({ ...g, stok: cagrilanPartiler(subeId, g.ilac_id, new Map([[lotAnahtari(g.parti_no), g.parti_no]])).reduce((t, p) => t + p.miktar, 0) }))
    .filter((g) => g.stok > 0);
}

module.exports = {
  lotAnahtari, acikLotlar, cagrilanUrunler, cagrilanPartiler, cagrilanPartiKimlikleri, stokEngeli, satisPartileri, okutulanEkle,
  okutulanEngeli, miadiGecenKutular, miatEngeli, miatUyarilari, gorevAc, acikGorevSayisi, girisUyarisi, gozdenGecirilecekler,
  emanetEngeli, gecmisAdet, satilabilirAdet, oneriEngeli, lotMetni, emanetMiadiGecmis, emanetCikisi: saglamOnceCikis, saglamOnceCikis, kutuPartileri, sayimCikisi, partisizUyari, sayimUyarilari
};
