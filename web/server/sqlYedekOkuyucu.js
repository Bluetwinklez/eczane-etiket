// SQL Server yedeğinden (.bak) ya da veri dosyasından (.mdf) tabloları doğrudan okur; SQL Server gerekmez.
//  1. sqlYedekKap.js sayfaların dosyadaki yerini bulur.
//  2. Burada sistem tabloları okunur: sysallocunits -> sysrowsets/syscolpars/sysrscols/sysschobjs.
//     Sistem tablolarının düzeni syscolpars'taki kendi tanımlarından alınır, sürüme göre sabitlenmez.
//  3. Satırlar yığın (IAM) ya da kümeli dizin (yaprak zinciri) sırasıyla çözülür.
// Dosya güvenilmez girdidir: her konum denetlenir, her zincir ziyaret kümesiyle sınırlıdır. Bozuk içerik
// ya açık bir Türkçe hatayla biter ya da sayılıp uyarı olarak bildirilir; sessizce atlanmaz.
const { SayfaKaynagi, SAYFA, hata, sunucuHatasi, lsnOku, lsnFark, TAM_YEDEK } = require('./sqlYedekKap');
const D = require('./sqlYedekDeger');

const BASLIK = 96;
const EN_ESKI_SURUM = 655; // SQL Server 2008
const SISTEM = { rscols: 3, rowsets: 5, allocunits: 7, schobjs: 34, colpars: 41, clsobjs: 64 };
const LOB_DERINLIK = 10;
const EN_COK_HUCRE = 64 * 1024 * 1024;
const EN_COK_SUTUN = 4096;
const ONBELLEK_SAYFA = 64;
// Satır/sayfa sıkıştırmasında gerçek SQL Server örneğiyle karşılaştırılmış türler (aynı kuralı kullanan küçük tamsayılarla)
const DOGRULANAN_SIKI = new Set([D.T.bigint, D.T.int, D.T.smallint, D.T.tinyint, D.T.bit, D.T.money, D.T.smallmoney, D.T.decimal, D.T.numeric, D.T.datetime, D.T.nvarchar, D.T.nchar, D.T.varchar, D.T.char, D.T.uniqueidentifier]);
const bozukSistem = () => sunucuHatasi(`Yedeğin sistem tabloları okunamadı; dosya şifrelenmiş (TDE), eksik ya da bozuk olabilir. ${TAM_YEDEK}`);
const kendiHatasi = (err) => err instanceof Error && err.constructor === Error && err.code === undefined;

// ---- Sayfa koruması ----
function saglamaTut(b) {
  let toplam = 0;
  for (let s = 0; s < 16; s++) {
    let x = 0;
    for (let i = 0; i < 128; i++) {
      const o = s * 512 + i * 4;
      if (o !== 60) x ^= b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);
    }
    const r = 15 - s;
    toplam ^= r ? (x << r) | (x >>> (32 - r)) : x;
  }
  return toplam >>> 0 === b.readUInt32LE(60);
}
// Yırtık sayfa koruması her 512 baytlık dilimin 2 bitini imzayla değiştirir, asıl bitleri başlıkta saklar.
// İmzanın yeri 15 dilimin hepsinde aynı değer aranarak doğrulanır; tutmazsa sayfa bozuk sayılır.
function yirtikOnar(b) {
  const bitler = b.readUInt32LE(60);
  const imza = bitler & 3;
  for (const yer of [511, 0]) {
    let tam = imza === 1 || imza === 2;
    for (let i = 1; tam && i < 16; i++) tam = (b[i * 512 + yer] & 3) === imza;
    if (!tam) continue;
    for (let i = 1; i < 16; i++) b[i * 512 + yer] = (b[i * 512 + yer] & 0xfc) | ((bitler >>> (2 * i)) & 3);
    return true;
  }
  return false;
}

const isaretci = (b, o) => ({ sayfa: b.readUInt32LE(o), dosya: b.readUInt16LE(o + 4) });
const anahtar = (p) => p.dosya * 2 ** 32 + p.sayfa;

class SqlYedek {
  constructor(yollar, { kayitli = null } = {}) {
    this.kaynak = new SayfaKaynagi(yollar, kayitli?.kap);
    this.onbellek = new Map();
    this.uyarilar = [...this.kaynak.bilgi.uyarilar];
    try {
      this.sistemiOku();
    } catch (err) {
      this.kapat();
      if (kendiHatasi(err)) throw err;
      throw bozukSistem();
    }
  }
  kayit() { return { kap: this.kaynak.kayit() }; }
  kapat() { this.kaynak.kapat(); }

  // Doğrulanmış sayfa ya da null (yedekte yok / bozuk). Son kullanılan birkaç sayfa bellekte kalır.
  sayfa(p) {
    const k = anahtar(p);
    if (this.onbellek.has(k)) {
      const b = this.onbellek.get(k);
      this.onbellek.delete(k);
      this.onbellek.set(k, b);
      return b;
    }
    let b = this.kaynak.ham(p.dosya, p.sayfa);
    if (!b && this.kaynak.bilgi.tur === 'mdf' && !this.kaynak.dosyaVarMi(p.dosya)) throw hata('Bu tablonun bir bölümü seçilmeyen başka bir veri dosyasında (.ndf). "Klasör seç" ile bulunan .mdf ve .ndf dosyalarını birlikte işaretleyip okuyun.');
    if (b) {
      const bayrak = b.readUInt16LE(4);
      if (b[0] !== 1 || b.readUInt32LE(32) !== p.sayfa || b.readUInt16LE(36) !== p.dosya) b = null;
      else if (bayrak & 0x200) { if (!saglamaTut(b)) b = null; } else if (bayrak & 0x100) { if (!yirtikOnar(b)) b = null; }
    }
    this.onbellek.set(k, b);
    if (this.onbellek.size > ONBELLEK_SAYFA) this.onbellek.delete(this.onbellek.keys().next().value);
    return b;
  }

  // Sayfadaki kayıt başlangıçları; bozuk yuvalar bozuk() ile bildirilir
  *kayitlar(b, bozuk = () => {}) {
    const n = b.readUInt16LE(22);
    if (BASLIK + n * 2 > SAYFA) return bozuk();
    const son = SAYFA - n * 2;
    for (let i = 0; i < n; i++) {
      const o = b.readUInt16LE(SAYFA - 2 - 2 * i);
      if (o === 0) continue; // boşaltılmış yuva
      if (o < BASLIK || o + 4 > son) { bozuk(); continue; }
      yield b.subarray(o, son);
    }
    return undefined;
  }

  // Sistem tablolarının yaprak zinciri: eksik ya da bozuk sayfa kabul edilmez
  *sistemKayitlari(ilk, nesne) {
    const gorulen = new Set();
    for (let p = ilk; p.sayfa; ) {
      const b = this.sayfa(p);
      if (!b || b[1] !== 1 || b.readUInt32LE(24) !== nesne || gorulen.has(anahtar(p))) throw bozukSistem();
      gorulen.add(anahtar(p));
      for (const r of this.kayitlar(b, () => { throw bozukSistem(); })) if ((r[0] & 0x0e) === 0) yield r;
      p = isaretci(b, 16);
    }
  }

  sistemiOku() {
    const { bilgi } = this.kaynak;
    const acilis = this.sayfa({ dosya: 1, sayfa: 9 });
    if (!acilis || acilis[1] !== 13) {
      if (!this.kaynak.dosyaVarMi(1)) throw hata('Birinci veri dosyası (.mdf) eksik. "Klasör seç" ile bulunan .mdf ve .ndf dosyalarını birlikte işaretleyip okuyun.');
      throw bozukSistem();
    }
    this.surum = acilis.readUInt16LE(BASLIK + 4);
    if (this.surum < 500 || this.surum > 2000) throw bozukSistem();
    if (this.surum < EN_ESKI_SURUM) throw sunucuHatasi('Bu yedek SQL Server 2005 ya da daha eski bir sürümden; doğrudan okunamaz. Yedeği SQL Server 2008 R2 ile 2022 arası bir sürümde geri yükleyip yeni bir tam yedek alın ya da listeleri Excel\'e aktarın.');
    this.veritabani = acilis.toString('utf16le', BASLIK + 52, BASLIK + 52 + 256).replace(/[\0\u2020][\0\u2020 ]*$/, '').trimEnd() || bilgi.yapi?.veritabani || '';
    if (bilgi.yapi?.veritabani) this.veritabani = bilgi.yapi.veritabani;
    this.tarih = bilgi.yapi?.tarih || null;

    // sysallocunits'in yeri açılış sayfasında; düzeni önce bilinen önekle okunur, sonra tanımından doğrulanır.
    const ilk = isaretci(acilis, 612);
    const birimler = [];
    for (const r of this.sistemKayitlari(ilk, SISTEM.allocunits)) {
      birimler.push({ id: r.readBigUInt64LE(4), tur: r[12], sahip: r.readBigUInt64LE(13), ilk: isaretci(r, 27), kok: isaretci(r, 33), iam: isaretci(r, 39) });
    }
    this.birimler = new Map(); // rowset -> satır içi ayırma birimi
    for (const a of birimler) if (a.tur === 1 && !this.birimler.has(a.sahip)) this.birimler.set(a.sahip, a);
    const sistemYeri = (nesne) => {
      const a = birimler.find((x) => x.tur === 1 && ((x.id >> 16n) & 0xffffffffn) === BigInt(nesne) && (nesne < 10 || x.id >> 48n === 1n));
      if (!a) throw bozukSistem();
      return this.ilkYaprak(a) || a.ilk;
    };

    // syscolpars kendi sütunlarını da içerir: önce bilinen önek (id, number, colid, ad) ve tür alanı okunur.
    this.sutunlar = new Map();
    let toplam = 0;
    for (const r of this.sistemKayitlari(sistemYeri(SISTEM.colpars), SISTEM.colpars)) {
      if (r.readInt16LE(8) !== 0) continue; // yordam parametresi
      const id = r.readInt32LE(4);
      const s = { no: r.readInt32LE(10), ad: this.degiskenAlan(r, 0).toString('utf16le'), tur: r[14], boy: r.readInt16LE(19), duyarlik: r[21], siralama: r.readInt32LE(23), durum: r.readInt32LE(27) };
      if (!this.sutunlar.has(id)) this.sutunlar.set(id, []);
      this.sutunlar.get(id).push(s);
      if (++toplam > 5e6) throw bozukSistem();
    }
    for (const l of this.sutunlar.values()) l.sort((a, b) => a.no - b.no);
    this.duzenler = new Map();
    this.duzenDogrula(SISTEM.allocunits, { auid: 4, type: 12, ownerid: 13, pgfirst: 27, pgroot: 33, pgfirstiam: 39 });
    this.duzenDogrula(SISTEM.colpars, { id: 4, number: 8, colid: 10, xtype: 14, length: 19, prec: 21, collationid: 23, status: 27 });

    const satirlar = (nesne) => this.sistemKayitlari(sistemYeri(nesne), nesne);
    const oku = (nesne, alanlar) => {
      const d = this.sistemDuzeni(nesne);
      for (const a of alanlar) if (!d.has(a)) throw sunucuHatasi(`Bu SQL Server sürümünün (iç sürüm ${this.surum}) düzeni desteklenmiyor. ${TAM_YEDEK}`);
      return (r, a) => {
        const s = d.get(a);
        if (s.degisken) return this.degiskenAlan(r, s.yer).toString('utf16le');
        if (s.yer + s.boy > r.readUInt16LE(2)) throw bozukSistem();
        if (s.tur === D.T.char) return r.toString('latin1', s.yer, s.yer + s.boy);
        return s.boy === 8 ? r.readBigInt64LE(s.yer) : s.boy === 4 ? r.readInt32LE(s.yer) : s.boy === 2 ? r.readInt16LE(s.yer) : r[s.yer];
      };
    };

    const rs = oku(SISTEM.rowsets, ['rowsetid', 'idmajor', 'idminor', 'numpart', 'status', 'rcrows', 'cmprlevel']);
    this.kumeler = new Map(); // nesne -> satır kümeleri (bölümler)
    this.kumeSutunlari = new Map();
    for (const r of satirlar(SISTEM.rowsets)) {
      const dizinNo = rs(r, 'idminor');
      const nesne = rs(r, 'idmajor');
      if (dizinNo > 1 || nesne < 100) continue;
      const k = { id: BigInt.asUintN(64, rs(r, 'rowsetid')), dizinNo, bolum: rs(r, 'numpart'), satir: Number(rs(r, 'rcrows')), siki: rs(r, 'cmprlevel') };
      if (!this.kumeler.has(nesne)) this.kumeler.set(nesne, []);
      this.kumeler.get(nesne).push(k);
      this.kumeSutunlari.set(k.id, []);
    }
    for (const l of this.kumeler.values()) l.sort((a, b) => a.bolum - b.bolum);

    const rc = oku(SISTEM.rscols, ['rsid', 'rscolid', 'ti', 'cid', 'status', 'offset', 'nullbit', 'bitpos']);
    for (const r of satirlar(SISTEM.rscols)) {
      const l = this.kumeSutunlari.get(BigInt.asUintN(64, rc(r, 'rsid')));
      if (!l) continue;
      const yer = (rc(r, 'offset') << 16) >> 16;
      l.push({ no: rc(r, 'rscolid'), ti: rc(r, 'ti'), siralama: rc(r, 'cid') >>> 0, durum: rc(r, 'status'), yer, bosBiti: rc(r, 'nullbit') & 0xffff, bit: rc(r, 'bitpos') & 0xff });
      if (l.length > EN_COK_SUTUN) throw bozukSistem();
    }

    const semalar = new Map([[1, 'dbo']]);
    const cl = oku(SISTEM.clsobjs, ['class', 'id', 'name']);
    for (const r of satirlar(SISTEM.clsobjs)) if (cl(r, 'class') === 50) semalar.set(cl(r, 'id'), cl(r, 'name'));

    const so = oku(SISTEM.schobjs, ['id', 'name', 'nsid', 'status', 'type']);
    this.varsayilanNesnesi = null;
    this.tabloListesi = [];
    for (const r of satirlar(SISTEM.schobjs)) {
      const tur = so(r, 'type');
      const id = so(r, 'id');
      if (tur === 'S ' && so(r, 'name') === 'sysseobjvalues') this.varsayilanNesnesi = id;
      if (tur !== 'U ' || so(r, 'status') & 1) continue; // 1: SQL Server'ın kendi nesnesi
      this.tabloListesi.push({ id, sema: semalar.get(so(r, 'nsid')) || 'dbo', ad: so(r, 'name') });
    }
    this.sistemYeri = sistemYeri;
    this.tabloListesi.sort((a, b) => a.sema.localeCompare(b.sema, 'tr') || a.ad.localeCompare(b.ad, 'tr'));
    this.gunlukUyarisi();
  }

  // Yedek sürerken yapılan değişiklikler günlükte kalır; günlük uygulanmadığı için kullanıcı uyarılır.
  gunlukUyarisi() {
    const y = this.kaynak.bilgi.yapi;
    if (!y || y.sonLsn.vlf === 0) return;
    const uzun = y.sonLsn.vlf !== y.denetimLsn.vlf || y.sonLsn.blok - y.denetimLsn.blok > 128;
    if (uzun || lsnFark(y.ilkLsn, y.denetimLsn) < 0) this.yedekSirasindaYazma();
  }
  yedekSirasindaYazma() {
    const m = 'Yedek alınırken veritabanı kullanılıyormuş; o andaki son birkaç işlem eksik ya da yarım görünebilir. En doğru sonuç için eski program kapalıyken yeni bir tam yedek alın.';
    if (!this.uyarilar.includes(m)) this.uyarilar.push(m);
  }

  // Sistem tablosunun sabit/değişken alan yerleri, syscolpars'taki tanım sırasından
  sistemDuzeni(nesne) {
    if (this.duzenler.has(nesne)) return this.duzenler.get(nesne);
    const d = new Map();
    let yer = 4;
    let degisken = 0;
    for (const s of this.sutunlar.get(nesne) || []) {
      const deg = [D.T.nvarchar, D.T.varchar, D.T.varbinary, D.T.sql_variant, D.T.image].includes(s.tur);
      d.set(s.ad.toLowerCase(), deg ? { degisken: true, yer: degisken++, tur: s.tur } : { yer, boy: s.boy, tur: s.tur });
      if (!deg) yer += s.boy;
    }
    this.duzenler.set(nesne, d);
    return d;
  }
  duzenDogrula(nesne, beklenen) {
    const d = this.sistemDuzeni(nesne);
    for (const [ad, yer] of Object.entries(beklenen)) if (d.get(ad)?.yer !== yer) throw bozukSistem();
  }

  // FixedVar kaydın değişken bölümü: { n, son(i), bas(i) }
  degiskenler(r) {
    const sabit = r.readUInt16LE(2);
    const sutun = r.readUInt16LE(sabit);
    const v = sabit + 2 + ((sutun + 7) >> 3);
    if (!(r[0] & 0x20)) return { sutun, bit: sabit + 2, n: 0, veri: v };
    const n = r.readUInt16LE(v);
    const veri = v + 2 + 2 * n;
    if (n > EN_COK_SUTUN || veri > r.length) throw hata('bozuk kayıt');
    return { sutun, bit: sabit + 2, n, dizi: v + 2, veri };
  }
  degiskenAlan(r, i, v = this.degiskenler(r)) {
    if (i >= v.n) return Buffer.alloc(0);
    const bas = i ? r.readUInt16LE(v.dizi + 2 * i - 2) & 0x7fff : v.veri;
    const son = r.readUInt16LE(v.dizi + 2 * i) & 0x7fff;
    if (bas < v.veri || son < bas || son > r.length) throw hata('bozuk kayıt');
    return r.subarray(bas, son);
  }

  // ---- Tablo tanımı ----
  tablolar() {
    return this.tabloListesi.map((t) => {
      const kumeler = this.kumeler.get(t.id) || [];
      const sutunlar = (this.sutunlar.get(t.id) || []);
      return { sema: t.sema, ad: t.ad, satir: kumeler.reduce((n, k) => n + (Number.isSafeInteger(k.satir) && k.satir > 0 ? k.satir : 0), 0), sutunlar: sutunlar.filter((s) => !this.hesaplanan(t.id, s)).map((s) => s.ad) };
    });
  }
  // Diskte saklanmayan hesaplanmış sütun: tanımda işaretli ve satır kümesinde karşılığı yok
  hesaplanan(id, s) {
    if (!(s.durum & 0x10)) return false;
    return !(this.kumeler.get(id) || []).some((k) => this.kumeSutunlari.get(k.id).some((c) => c.no === s.no));
  }
  tanim(sema, ad) {
    const t = this.tabloListesi.find((x) => x.sema === sema && x.ad === ad);
    if (!t) throw hata('Tablo yedekte bulunamadı. Dosyayı yeniden seçin.');
    const uyarilar = new Set();
    const kumeler = this.kumeler.get(t.id) || [];
    if (!kumeler.length) throw sunucuHatasi('Bu tablo diskte saklanmayan (bellek içi) bir tablo; yedekten okunamaz. Listeyi eski programdan Excel\'e aktarın.');
    if (kumeler.some((k) => k.siki > 2)) throw sunucuHatasi('Bu tablo sütun deposu (columnstore) biçiminde; yedekten okunamaz. Listeyi eski programdan Excel\'e aktarın.');
    const hepsi = this.sutunlar.get(t.id) || [];
    const sutunlar = hepsi.filter((s) => !this.hesaplanan(t.id, s));
    if (!sutunlar.length) throw bozukSistem();
    if (sutunlar.length < hepsi.length) uyarilar.add(`hesaplanan sütunlar yedekte saklanmaz, okunmadı: ${hepsi.filter((s) => !sutunlar.includes(s)).map((s) => s.ad).join(', ')}`);
    return { ...t, kumeler, sutunlar, uyarilar };
  }

  // Bir satır kümesinin sütun çözücüleri, tablo sütun sırasıyla
  duzen(t, k) {
    const fiziksel = this.kumeSutunlari.get(k.id);
    return t.sutunlar.map((s) => {
      const c = fiziksel.find((x) => x.no === s.no && !(x.durum & 2));
      if (!c) throw hata('Tablonun sütun tanımları çözülemedi. Listeyi eski programdan Excel\'e aktarın.');
      const tur = D.turBilgisi(c.ti, c.siralama);
      if (tur.kod && !tur.kod.bilinen) t.uyarilar.add(`${s.ad} sütununun dil ayarı tanınmadı, Türkçe (1254) sayıldı; harfleri önizlemede kontrol edin`);
      if (k.siki && !DOGRULANAN_SIKI.has(tur.tur) && !D.IKILI.has(tur.tur)) t.uyarilar.add(`${s.ad} sütunu sıkıştırılmış saklanmış ve bu türün okunması gerçek örnekle doğrulanmadı; değerleri önizlemede eski programla karşılaştırın`);
      return { ...tur, no: s.no, sutunAdi: s.ad, yer: c.yer, bosBiti: c.bosBiti, bit: c.bit, bosOlamaz: Boolean(c.durum & 0x80) };
    });
  }

  // ---- Sayfa dolaşımı ----
  *sayfalar(k, durum) {
    const birim = this.birimler.get(k.id);
    if (!birim) return;
    const nesne = Number((birim.id >> 16n) & 0xffffffffn);
    const dizin = Number(birim.id >> 48n);
    const uygun = (b) => b && b.readUInt32LE(24) === nesne && b.readUInt16LE(6) === dizin;
    const gorulen = new Set();
    if (k.dizinNo === 1) {
      let p = this.ilkYaprak(birim) || birim.ilk;
      let saglam = !isaretci(this.sayfa(p) || Buffer.alloc(SAYFA), 8).sayfa;
      while (saglam && p.sayfa) {
        const b = this.sayfa(p);
        if (!uygun(b) || b[1] !== 1 || b[3] !== 0 || gorulen.has(anahtar(p))) { saglam = false; break; }
        gorulen.add(anahtar(p));
        yield b;
        p = isaretci(b, 16);
      }
      if (saglam) return;
      durum.zincirKoptu = true;
    }
    // Yığın sırası ya da kopmuş zincirde kalan sayfalar: IAM haritası + PFS "ayrılmış" biti
    for (const p of this.iamSayfalari(birim.iam, nesne, dizin, durum)) {
      if (gorulen.has(anahtar(p))) continue;
      const b = this.sayfa(p);
      if (!b) {
        if (this.ayrilmisMi(p) !== false) durum.bozukSayfa++;
        continue;
      }
      if (!uygun(b) || b[1] !== 1 || b[3] !== 0 || this.ayrilmisMi(p) === false) continue;
      gorulen.add(anahtar(p));
      yield b;
    }
  }
  // Kümeli dizinin en soldaki yaprağı, kökten inerek. Birim kaydındaki "ilk sayfa" yalnız ipucudur: veritabanı
  // küçültülünce ya da sayfalar bölününce güncellenmez ve ayrılmamış ya da başka yerdeki bir sayfayı gösterebilir.
  // Bulunamazsa null.
  ilkYaprak(birim) {
    const nesne = Number((birim.id >> 16n) & 0xffffffffn);
    const dizin = Number(birim.id >> 48n);
    let p = birim.kok;
    let duzey = null;
    for (let i = 0; p.sayfa && i < 32; i++) {
      const b = this.sayfa(p);
      if (!b || b.readUInt32LE(24) !== nesne || b.readUInt16LE(6) !== dizin || (duzey !== null && b[3] !== duzey - 1)) return null;
      duzey = b[3];
      if (duzey === 0) return b[1] === 1 && !isaretci(b, 8).sayfa ? p : null;
      if (b[1] !== 2 || !b.readUInt16LE(22)) return null;
      const o = b.readUInt16LE(SAYFA - 2);
      const boy = b.readUInt16LE(14); // sabit bölüm; çocuk göstergesi son 6 bayttır
      if (o < BASLIK || o + boy > SAYFA || boy < 7) return null;
      if (b[o] & 1) { // sıkıştırılmış dizin kaydı: gösterge son sütundur
        const son = this.cdCoz(b.subarray(o)).at(-1)?.b;
        if (son?.length !== 6) return null;
        p = isaretci(son, 0);
      } else p = isaretci(b, o + boy - 6);
    }
    return null;
  }
  ayrilmisMi(p) {
    const pfs = this.sayfa({ dosya: p.dosya, sayfa: p.sayfa < 8088 ? 1 : p.sayfa - (p.sayfa % 8088) });
    if (!pfs || pfs[1] !== 11) return null;
    return Boolean(pfs[BASLIK + 4 + (p.sayfa % 8088)] & 0x40);
  }
  *iamSayfalari(ilk, nesne, dizin, durum) {
    const gorulen = new Set();
    for (let p = ilk; p.sayfa; ) {
      const b = this.sayfa(p);
      if (!b || b[1] !== 10 || b.readUInt32LE(24) !== nesne || b.readUInt16LE(6) !== dizin || gorulen.has(anahtar(p))) {
        durum.bozukSayfa++;
        return;
      }
      gorulen.add(anahtar(p));
      const bas = isaretci(b, BASLIK + 40);
      const tekler = [];
      for (let i = 0; i < 8; i++) {
        const t = isaretci(b, BASLIK + 46 + 6 * i);
        if (t.sayfa) tekler.push(t);
      }
      const harita = Buffer.from(b.subarray(194, 194 + 7988));
      const sonraki = isaretci(b, 16);
      yield* tekler;
      for (let i = 0; i < harita.length; i++) {
        if (!harita[i]) continue;
        for (let bit = 0; bit < 8; bit++) {
          if (!(harita[i] & (1 << bit))) continue;
          for (let s = 0; s < 8; s++) yield { dosya: bas.dosya, sayfa: bas.sayfa + (i * 8 + bit) * 8 + s };
        }
      }
      p = sonraki;
    }
  }

  // ---- Büyük alanlar (LOB ve satır taşması) ----
  lobKayit(p, yuva) {
    const b = this.sayfa(p);
    if (!b || (b[1] !== 3 && b[1] !== 4) || yuva >= b.readUInt16LE(22)) throw hata('eksik büyük alan');
    const o = b.readUInt16LE(SAYFA - 2 - 2 * yuva);
    if (o < BASLIK || o + 14 > SAYFA) throw hata('bozuk büyük alan');
    const r = b.subarray(o);
    const boy = r.readUInt16LE(2);
    if ((r[0] & 0x0e) !== 8 || boy < 14 || o + boy > SAYFA) throw hata('bozuk büyük alan');
    return r.subarray(0, boy);
  }
  lobTopla(p, yuva, d, derinlik) {
    if (derinlik > LOB_DERINLIK || --d.hak < 0) throw hata('bozuk büyük alan');
    if (d.boy >= d.sinir) return;
    const r = this.lobKayit(p, yuva);
    const tur = r.readUInt16LE(12);
    const ekle = (b) => { d.parcalar.push(Buffer.from(b)); d.boy += b.length; };
    if (tur === 3) ekle(r.subarray(14));
    else if (tur === 0) {
      const n = r.readUInt16LE(14);
      if (20 + n > r.length) throw hata('bozuk büyük alan');
      ekle(r.subarray(20, 20 + n));
    } else if (tur === 2 || tur === 5 || tur === 1 || tur === 4) {
      const n = r.readUInt16LE(16);
      const ic = tur === 2;
      const bas = ic ? 20 : 24;
      const adim = ic ? 16 : 12;
      if (bas + n * adim > r.length) throw hata('bozuk büyük alan');
      const dallar = [];
      for (let i = 0; i < n; i++) dallar.push(isaretci(r, bas + i * adim + (ic ? 8 : 4)), r.readUInt16LE(bas + i * adim + (ic ? 14 : 10)));
      for (let i = 0; i < dallar.length; i += 2) this.lobTopla(dallar[i], dallar[i + 1], d, derinlik + 1);
    } else if (tur !== 8) throw hata('bozuk büyük alan');
  }
  // Satırdaki gösterge -> { veri, kesik }. sinir: en çok bayt (fazlası okunmaz)
  lobOku(g, sinir) {
    const d = { parcalar: [], boy: 0, sinir, hak: 200000 };
    let tam = null;
    if (g.length === 16) this.lobTopla(isaretci(g, 8), g.readUInt16LE(14), d, 0);
    else if (g.length >= 24 && (g.length - 12) % 12 === 0 && (g[0] === 2 || g[0] === 4)) {
      const dallar = [];
      for (let o = 12; o < g.length; o += 12) {
        tam = g.readUInt32LE(o);
        dallar.push([isaretci(g, o + 4), g.readUInt16LE(o + 10)]);
      }
      for (const [p, y] of dallar) this.lobTopla(p, y, d, 0);
    } else throw hata('bozuk büyük alan');
    const veri = Buffer.concat(d.parcalar);
    if (tam !== null && veri.length !== tam && veri.length < sinir) throw hata('eksik büyük alan');
    return veri.length > sinir ? { veri: veri.subarray(0, sinir), kesik: true } : { veri, kesik: tam !== null && tam > veri.length };
  }

  // Eklenen sütunun yalnızca tanımda duran varsayılanı (satırlar yeniden yazılmamışsa)
  varsayilan(k, c) {
    this.varsayilanlar ??= this.varsayilanlariOku();
    return this.varsayilanlar.get(`${k.id}:${c.no}`) ?? null;
  }
  varsayilanlariOku() {
    const m = new Map();
    if (!this.varsayilanNesnesi) return m;
    const d = this.sistemDuzeni(this.varsayilanNesnesi);
    const [id, alt, deger] = ['id', 'subid', 'value'].map((a) => d.get(a));
    if (!id || !alt || !deger?.degisken || id.boy !== 8 || alt.boy !== 8) return m;
    try {
      for (const r of this.sistemKayitlari(this.sistemYeri(this.varsayilanNesnesi), this.varsayilanNesnesi)) {
        const b = this.degiskenAlan(r, deger.yer);
        if (b.length) m.set(`${r.readBigUInt64LE(id.yer)}:${r.readBigInt64LE(alt.yer)}`, D.variantOku(b));
      }
    } catch { /* varsayılan okunamazsa sütun boş kalır ve uyarı verilir */ }
    return m;
  }

  // ---- Satırlar ----
  // secenek: { sinir, ikili (0x.. metni; yoksa ikili alanlar boş), enCokMetin (hücre başına bayt) }
  *satirlar(t, { sinir = Infinity, ikili = false, enCokMetin = EN_COK_HUCRE } = {}) {
    const durum = { bozukSayfa: 0, bozukSatir: 0, bozukHucre: 0, zincirKoptu: false, kesikHucre: 0, eksikVarsayilan: false };
    t.durum = durum;
    let n = 0;
    const denetim = this.kaynak.bilgi.yapi?.denetimLsn;
    for (const k of t.kumeler) {
      const sutunlar = this.duzen(t, k);
      const s = { k, sutunlar, ikili, enCokMetin, durum, uyarilar: t.uyarilar };
      for (const b of this.sayfalar(k, durum)) {
        if (denetim && lsnFark(lsnOku(b, 40), denetim) > 0) this.yedekSirasindaYazma();
        let baglam = null;
        try {
          if (k.siki === 2 && b[2] & 0x80) baglam = this.sayfaBaglami(b);
        } catch {
          durum.bozukSayfa++;
          continue;
        }
        for (const r of this.kayitlar(b, () => durum.bozukSatir++)) {
          let satir;
          try {
            satir = k.siki ? this.sikiKayit(r, s, baglam) : this.duzKayit(r, s);
          } catch {
            durum.bozukSatir++;
            continue;
          }
          if (!satir) continue;
          yield satir;
          if (++n >= sinir) return;
        }
      }
    }
  }
  okumaUyarilari(t, okunan) {
    const d = t.durum;
    const u = [...t.uyarilar];
    if (d.bozukSayfa) u.push(`${d.bozukSayfa} bozuk ya da eksik sayfa atlandı; bu sayfalardaki kayıtlar okunamadı`);
    if (d.zincirKoptu) u.push('kayıtların sayfa sırası bozuk; kalan sayfalar tek tek arandı');
    if (d.bozukSatir) u.push(`${d.bozukSatir} bozuk satır atlandı`);
    if (d.bozukHucre) u.push(`${d.bozukHucre} hücre okunamadı, boş bırakıldı`);
    if (d.kesikHucre) u.push(`${d.kesikHucre} çok uzun metin kısaltıldı`);
    if (d.eksikVarsayilan) u.push('sonradan eklenen bir sütunun eski kayıtlardaki varsayılan değeri okunamadı, boş bırakıldı');
    const beklenen = t.kumeler.reduce((n, k) => n + k.satir, 0);
    if (okunan !== null && okunan !== beklenen && beklenen >= 0) u.push(`veritabanı ${beklenen} satır bildiriyor, ${okunan} satır okundu; sayıyı eski programla karşılaştırın`);
    return u;
  }

  hucre(b, c, s, coz) {
    if (!s.ikili && D.IKILI.has(c.tur)) return null;
    if (!c.ad) {
      s.uyarilar.add(`${c.sutunAdi} sütununun türü desteklenmiyor, boş bırakıldı`);
      return null;
    }
    try {
      return coz(b, c);
    } catch {
      s.durum.bozukHucre++;
      return null;
    }
  }
  buyukHucre(b, c, s) {
    if (!s.ikili && D.IKILI.has(c.tur)) return null;
    // XML ve değişken tür kesilerek çözülemez; onlar bütün okunur.
    const kesilir = c.tur !== D.T.xml && c.tur !== D.T.sql_variant;
    try {
      const { veri, kesik } = this.lobOku(b, kesilir ? s.enCokMetin & ~1 : EN_COK_HUCRE);
      if (kesik) s.durum.kesikHucre++;
      return this.hucre(veri, c, s, D.degerOku);
    } catch {
      s.durum.bozukHucre++;
      return null;
    }
  }
  eksikSutun(c, s) {
    const v = this.varsayilan(s.k, c);
    if (v === null && c.bosOlamaz) s.durum.eksikVarsayilan = true;
    return v;
  }

  duzKayit(r, s) {
    const tur = (r[0] >> 1) & 7;
    if (tur !== 0 && tur !== 1) return null; // yönlendirme göstergesi, silinmiş (hayalet) ya da dizin kaydı
    const v = this.degiskenler(r);
    const sabit = r.readUInt16LE(2);
    const bosVar = r[0] & 0x10;
    return s.sutunlar.map((c) => {
      if (c.bosBiti > v.sutun) return this.eksikSutun(c, s);
      if (bosVar && r[v.bit + ((c.bosBiti - 1) >> 3)] & (1 << ((c.bosBiti - 1) & 7))) return null;
      if (c.yer >= 0) {
        if (c.yer < 4 || c.yer + c.boy > sabit) throw hata('bozuk kayıt');
        if (c.tur === D.T.bit) return r[c.yer] & (1 << c.bit) ? 'True' : 'False';
        return this.hucre(r.subarray(c.yer, c.yer + c.boy), c, s, D.degerOku);
      }
      const i = -c.yer - 1;
      const b = this.degiskenAlan(r, i, v);
      if (i < v.n && r.readUInt16LE(v.dizi + 2 * i) & 0x8000) return this.buyukHucre(b, c, s);
      return this.metinHucre(b, c, s, D.degerOku);
    });
  }
  metinHucre(b, c, s, coz) {
    if (b.length > s.enCokMetin && !D.IKILI.has(c.tur) && c.tur !== D.T.xml && c.tur !== D.T.sql_variant) {
      s.durum.kesikHucre++;
      b = b.subarray(0, s.enCokMetin & ~1);
    }
    return this.hucre(b, c, s, coz);
  }

  // Sıkıştırılmış (CD) kayıt: sütun başına 4 bitlik tanım, kısa alanlar bölgesi, uzun alanlar bölgesi
  cdCoz(r) {
    if (!(r[0] & 1)) throw hata('bozuk kayıt');
    let o = 1;
    let n = r[o++];
    if (n & 0x80) n = ((n & 0x7f) << 8) | r[o++];
    if (n > EN_COK_SUTUN) throw hata('bozuk kayıt');
    const tanim = o;
    o += (n + 1) >> 1;
    const kume = Math.max(0, Math.ceil(n / 30) - 1);
    o += kume; // 30 sütunluk öbeklerin kısa bölge boyları; sırayla gezildiği için gerekmez
    if (o > r.length) throw hata('bozuk kayıt');
    const alanlar = new Array(n);
    const uzunlar = [];
    for (let i = 0; i < n; i++) {
      const t = (r[tanim + (i >> 1)] >> (i & 1 ? 4 : 0)) & 15;
      if (t === 0) alanlar[i] = { bos: true };
      else if (t === 1) alanlar[i] = { b: r.subarray(0, 0) };
      else if (t <= 9) { alanlar[i] = { b: r.subarray(o, o + t - 1) }; o += t - 1; }
      else if (t === 10) { alanlar[i] = {}; uzunlar.push(i); }
      else if (t === 11) alanlar[i] = { bir: true };
      else if (t === 12) alanlar[i] = { simge: r[o++] };
      else if (t === 13) { alanlar[i] = { simge2: [r.readUInt16LE(o), r.readUInt16BE(o)] }; o += 2; }
      else throw hata('bozuk kayıt');
      if (o > r.length) throw hata('bozuk kayıt');
    }
    if (uzunlar.length) {
      if (!(r[0] & 0x20)) throw hata('bozuk kayıt');
      const b0 = r[o++];
      const m = r.readUInt16LE(o);
      o += 2;
      if (m !== uzunlar.length) throw hata('bozuk kayıt');
      const dizi = o;
      o += 2 * m + kume;
      let bas = 0;
      uzunlar.forEach((i, j) => {
        const ham = r.readUInt16LE(dizi + 2 * j);
        const son = ham & 0x7fff;
        if (son < bas || o + son > r.length) throw hata('bozuk kayıt');
        alanlar[i] = { b: r.subarray(o + bas, o + son), buyuk: Boolean(b0 & 2 && ham & 0x8000) };
        bas = son;
      });
    }
    return alanlar;
  }
  // Sayfa sıkıştırması: çapa kaydı (sütun önekleri) ve sayfa sözlüğü
  sayfaBaglami(b) {
    const o = BASLIK;
    const bayrak = b[o];
    const uzunluklar = [];
    let k = o + 3; // bayrak + değişiklik sayacı
    const adet = bayrak & 4 ? 2 : 1; // çapa sonu [, sözlük sonu]
    for (let i = 0; i < adet; i++, k += 2) uzunluklar.push(b.readUInt16LE(k));
    const c = { capa: null, sozluk: null };
    let bas = k;
    if (bayrak & 2) {
      c.capa = this.cdCoz(b.subarray(bas, SAYFA));
      bas = o + uzunluklar[0];
    }
    if (bayrak & 4) {
      const n = b.readUInt16LE(bas);
      const veri = bas + 2 + 2 * n;
      if (veri > SAYFA) throw hata('bozuk sayfa');
      c.sozluk = [];
      let on = 0;
      for (let i = 0; i < n; i++) {
        const son = b.readUInt16LE(bas + 2 + 2 * i) & 0x7fff;
        if (son < on || veri + son > SAYFA) throw hata('bozuk sayfa');
        c.sozluk.push(b.subarray(veri + on, veri + son));
        on = son;
      }
    }
    return c;
  }
  sikiKayit(r, s, baglam) {
    const tur = (r[0] >> 2) & 7;
    if (tur !== 0 && tur !== 4) return null;
    const alanlar = this.cdCoz(r);
    return s.sutunlar.map((c) => {
      const i = -c.yer - 1;
      if (i < 0) throw hata('bozuk kayıt');
      if (i >= alanlar.length) return this.eksikSutun(c, s);
      const a = alanlar[i];
      if (a.bos) return null;
      if (a.bir) return 'True';
      let { b } = a;
      if (a.simge !== undefined || a.simge2) {
        // İki baytlık simge ancak 255'ten büyük sıralar için kullanılır; iki okuma da olasıysa tahmin edilmez.
        const adaylar = a.simge2 ? [...new Set(a.simge2)].filter((x) => x > 255 && baglam?.sozluk?.[x]) : [a.simge];
        b = adaylar.length === 1 ? baglam?.sozluk?.[adaylar[0]] : null;
        if (!b) throw hata('bozuk kayıt');
      }
      if (a.buyuk) return this.buyukHucre(b, c, s);
      const capa = baglam?.capa?.[i];
      if (capa && !capa.bos && capa.b && !b.length) b = capa.b; // çapayla aynı değer
      else if (capa && !capa.bos && capa.b) {
        // Değerin başında, çapadan alınacak önek boyu durur
        let n = b[0];
        let ek = 1;
        if (n & 0x80) { n = ((n & 0x7f) << 8) | b[1]; ek = 2; }
        if (n > capa.b.length) throw hata('bozuk kayıt');
        b = Buffer.concat([capa.b.subarray(0, n), b.subarray(ek)]);
      }
      return this.metinHucre(b, c, s, D.sikiDegerOku);
    });
  }
}

// Bütün dış çağrılar buradan geçer: dosya tanıtıcısı her durumda kapanır, iç hatalar Türkçe metne döner.
function yedekle(yollar, secenek, is) {
  let y;
  try {
    y = new SqlYedek(yollar, secenek);
    return is(y);
  } catch (err) {
    if (kendiHatasi(err)) throw err;
    throw hata(`Dosya bozuk olduğu için okunamadı. ${TAM_YEDEK}`);
  } finally {
    y?.kapat();
  }
}

module.exports = { SqlYedek, yedekle };
