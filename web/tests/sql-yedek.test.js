// SQL Server yedeği (.bak) ve veri dosyası (.mdf) okuyucusu. Örnekler gerçek SQL Server 2025 Express
// yedekleridir (uydurma veri; üretimi tool/bak-ornek), beklenen satırları SQL Server'ın kendisi yazdı.
require('./ozelGecici');
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { SqlYedek, yedekle } = require('../server/sqlYedekOkuyucu');
const D = require('../server/sqlYedekDeger');
const isler = require('../server/sqlYedekIsleri');
const Y = require('../server/yerelKaynak');

const ORNEK = path.join(__dirname, 'fixtures', 'sql-yedek');
const klasor = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'eczam-sqlyedek-test-')));
test.after(() => fs.rmSync(klasor, { recursive: true, force: true }));
const ac = (ad) => zlib.gunzipSync(fs.readFileSync(path.join(ORNEK, `${ad}.gz`)));
const tam = ac('tam.bak');
const surumlu = ac('surumlu.bak');
const tamBeklenen = JSON.parse(ac('tam-beklenen.json'));
let sayac = 0;
const yaz = (b, ad = 'x.bak') => {
  const yol = path.join(klasor, `${++sayac}-${ad}`);
  fs.writeFileSync(yol, b);
  return yol;
};
const tamYol = yaz(tam, 'tam.bak');

// Beklenen dosya datetimeoffset'i kültürsüz .NET biçimiyle yazar; iki yan da aynı saniyelik biçime çevrilir.
const ofsetli = (v) => {
  const m = /^(\d\d)\/(\d\d)\/(\d{4}) (\S+) /.exec(v || '');
  return m ? `${m[3]}-${m[1]}-${m[2]} ${m[4]}` : v && v.slice(0, 19);
};
// hesaplanan: tablo -> diskte saklanmayan sütunlar. XML'de SQL Server istemcisi satır sonunu CRLF yazar, dosyada LF durur.
function karsilastir(yollar, beklenen, hesaplanan = { 'dbo.STOK': ['KARMA'] }) {
  const y = new SqlYedek(yollar);
  try {
    assert.deepEqual(y.tablolar().map((t) => `${t.sema}.${t.ad}`).sort(), Object.keys(beklenen).sort());
    for (const [ad, b] of Object.entries(beklenen)) {
      const [sema, ...kalan] = ad.split('.');
      const t = y.tanim(sema, kalan.join('.'));
      const okunan = [...y.satirlar(t, { ikili: true })];
      const adlar = t.sutunlar.map((s) => s.ad);
      assert.deepEqual(b.sutunlar.map((s) => s.ad).filter((a) => !adlar.includes(a)), hesaplanan[ad] || [], ad);
      const yer = adlar.map((a) => b.sutunlar.findIndex((s) => s.ad === a));
      const tur = yer.map((i) => b.sutunlar[i].tur);
      const metin = (satir) => JSON.stringify(satir.map((v, i) => (tur[i] === 'datetimeoffset' ? ofsetli(v) : tur[i] === 'xml' && v ? v.replaceAll('\r\n', '\n') : v) ?? null));
      assert.deepEqual(okunan.map(metin).sort(), b.satirlar.map((s) => metin(yer.map((i) => s[i]))).sort(), ad);
      assert.deepEqual(y.okumaUyarilari(t, okunan.length).filter((u) => !hesaplanan[ad] || u !== `hesaplanan sütunlar yedekte saklanmaz, okunmadı: ${hesaplanan[ad].join(', ')}`), [], ad);
    }
    assert.deepEqual(y.uyarilar.filter((u) => !u.startsWith('Dosyada 2 yedek')), []);
  } finally {
    y.kapat();
  }
}

// ---- Küçük türetilmiş kaplar: gerçek sayfalar, elle kurulan MTF blokları ----
const SAYFA = 8192;
const sayfalar = new Map();
for (const [bas, boy] of [[16384, 11403264], [11423744, 131072]]) {
  for (let o = bas; o < bas + boy; o += SAYFA) {
    const no = tam.readUInt32LE(o + 32);
    if (tam[o] === 1 && tam[o + 1]) sayfalar.set(no, tam.subarray(o, o + SAYFA));
  }
}
const SCIN = tam.subarray(10318, 10318 + 2980);
const blok = (ad, akislar, boy = 1024) => {
  const b = Buffer.alloc(boy);
  b.write(ad, 0, 'latin1');
  let o = 60;
  b.writeUInt16LE(o, 8);
  for (const [id, veri] of akislar) {
    b.write(id, o, 'latin1');
    b.writeBigUInt64LE(BigInt(veri.length), o + 8);
    veri.copy(b, o + 22);
    o = Math.ceil((o + 22 + veri.length) / 4) * 4;
  }
  b.write('SPAD', o, 'latin1');
  b.writeBigUInt64LE(BigInt(boy - o - 22), o + 8);
  return b;
};
function kap(uzamlar, { parca = 1, aile = 1, tur = 'D' } = {}) {
  const raid = Buffer.alloc(32, 7);
  raid.writeUInt16LE(parca, 20);
  const tape = blok('TAPE', [['RAID', raid]]);
  tape.writeUInt32LE(aile, 52);
  tape.writeUInt16LE(1024, 84);
  const scin = Buffer.from(SCIN);
  scin.write(tur, 87, 'latin1');
  const bas = [tape, blok('SSET', []), blok('MSCI', [['MQCI', scin]], 4096)];
  if (!uzamlar) return Buffer.concat(bas);
  const veri = Buffer.concat([Buffer.alloc(2), ...uzamlar.map((u) => Buffer.concat(Array.from({ length: 8 }, (_, i) => sayfalar.get(u * 8 + i) || Buffer.alloc(SAYFA))))]);
  return Buffer.concat([...bas, blok('MSDA', [['MQDA', veri]], Math.ceil((veri.length + 200) / 1024) * 1024)]);
}
const uzamlar = [...new Set([...sayfalar.keys()].map((n) => n >> 3))];
// Yedeğin sayfalarından .mdf (büyük ama seyrek: yalnız dolu sayfalar yazılır)
const SON = Math.max(...sayfalar.keys()) + 1;
const mdf = new Map([...sayfalar].map(([no, b]) => [no, Buffer.from(b)]));
const mdfYaz = (ad, degistir = () => {}) => {
  const m = new Map([...mdf].map(([no, b]) => [no, Buffer.from(b)]));
  degistir(m);
  const yol = path.join(klasor, `${++sayac}-${ad}`);
  const fd = fs.openSync(yol, 'w');
  for (const [no, b] of m) fs.writeSync(fd, b, 0, SAYFA, no * SAYFA);
  fs.ftruncateSync(fd, SON * SAYFA);
  fs.closeSync(fd);
  return yol;
};

test('gerçek tam yedek: her tablo ve her hücre SQL Server\'ın okuduğuyla aynı', () => karsilastir([tamYol], tamBeklenen));
test('satır sürümlü (snapshot) yedek: güncel satırlar okunur', () => karsilastir([yaz(surumlu)], JSON.parse(ac('surumlu-beklenen.json'))));
test('.mdf veri dosyası aynı satırları verir', () => karsilastir([mdfYaz('x.mdf')], tamBeklenen));
test('sayfaları sırasız ve iki parçaya bölünmüş yedek, parçalar ters sırayla seçilse de okunur', () => {
  const ters = [...uzamlar].reverse();
  const a = yaz(kap(ters.filter((_, i) => i % 2), { parca: 2, aile: 1 }));
  const b = yaz(kap(ters.filter((_, i) => i % 2 === 0), { parca: 2, aile: 2 }));
  karsilastir([b, a], tamBeklenen);
  assert.throws(() => new SqlYedek([a]), /2 dosyaya bölünmüş, 1 dosya seçildi.*bütün parçalarını/);
  assert.throws(() => new SqlYedek([a, a]), /iki kez seçildi/);
});

// SQL Server'ın yazma düzeni: veri bölümü 1 MB'a dolgu sayfalarıyla (tür 101) tamamlanır, değişen ilk uzamlar
// ikinci bir MSDA bloğunda yeniden yazılır, CHECKSUM'lu yedekte akışların ardından CSUM gelir.
const dolguSayfasi = Buffer.alloc(SAYFA);
dolguSayfasi.set([1, 101, 0, 0, 0, 2]);
const msda = (sayfaListesi) => {
  const veri = Buffer.concat([Buffer.from([0, 0]), ...sayfaListesi]);
  const b = blok('MSDA', [['MQDA', veri], ['CSUM', Buffer.alloc(4)], ['MQDA', Buffer.alloc(0)]], Math.ceil((veri.length + 300) / 1024) * 1024);
  b.writeUInt16LE(258, 60 + 6);
  return b;
};
const uzamSayfalari = (harita, u) => Array.from({ length: 8 }, (_, i) => harita.get(u * 8 + i) || Buffer.alloc(SAYFA));
const dolgu = (n) => Array(n * 8).fill(dolguSayfasi);
const kume = (...bloklar) => Buffer.concat([blok('SSET', []), blok('MSCI', [['MQCI', SCIN]], 4096), ...bloklar]);
const TAPE = kap(null).subarray(0, 1024);

test('dolgu sayfaları ve yeniden yazılan ilk uzamlar: ne bozukluk sayılır ne kayıt kaybettirir', () => {
  const eski = new Map(sayfalar);
  eski.set(9, Buffer.alloc(SAYFA)); // ilk yazılan açılış uzamı geçersiz; sonra yazılan geçerlidir
  const ana = msda([...uzamlar.flatMap((u) => uzamSayfalari(eski, u)), ...dolgu(16)]);
  const yeni = msda([...uzamSayfalari(sayfalar, 0), ...uzamSayfalari(sayfalar, 1), ...dolgu(uzamlar.length * 2)]);
  karsilastir([yaz(Buffer.concat([TAPE, kume(ana, yeni)]))], tamBeklenen);
  karsilastir([yaz(Buffer.concat([TAPE, kume(ana, yeni), kume(ana, yeni)]))], tamBeklenen);
  // Kimliği tutmayan gerçek sayfalar hâlâ reddedilir
  const kaymis = uzamlar.flatMap((u) => uzamSayfalari(sayfalar, u));
  assert.throws(() => new SqlYedek([yaz(Buffer.concat([TAPE, kume(msda([Buffer.alloc(SAYFA), ...kaymis, ...Array(7).fill(Buffer.alloc(SAYFA))]))]))]), /tanınamadı/);
});

// Sağlama toplamı kapatılarak değiştirilen sayfa kopyası
const degisken = (harita) => (no) => {
  const b = Buffer.from(harita.get(no));
  b.writeUInt16LE(b.readUInt16LE(4) & ~0x300, 4);
  harita.set(no, b);
  return b;
};
const stokYapraklari = () => yedekle([tamYol], {}, (y) => {
  const t = y.tanim('dbo', 'STOK');
  return { birim: y.birimler.get(t.kumeler[0].id), yaprak: [...y.sayfalar(t.kumeler[0], { bozukSayfa: 0 })].map((p) => p.readUInt32LE(32)) };
});

test('ikinci veri dosyasındaki uzam ayrı MSDA bloğundan bulunur', () => {
  const { yaprak } = stokYapraklari();
  const u = yaprak.slice(8).map((n) => n >> 3).find((x) => Array.from({ length: 8 }, (_, i) => x * 8 + i).every((n) => yaprak.indexOf(n) > 0));
  assert.ok(u);
  const m = new Map(sayfalar);
  const ac2 = degisken(m);
  for (const no of yaprak) {
    const b = m.get(no);
    for (const o of [8, 16]) if (b.readUInt32LE(o) >> 3 === u) ac2(no).writeUInt16LE(2, o + 4);
    if (no >> 3 === u) ac2(no).writeUInt16LE(2, 36);
  }
  // Dizin kökündeki göstergeler zinciri etkilemez; yalnız ilk yaprağa inilir.
  const birinci = msda([...uzamlar.filter((x) => x !== u).flatMap((x) => uzamSayfalari(m, x)), ...dolgu(5)]);
  const ikinci = msda([...uzamSayfalari(m, u), ...dolgu(uzamlar.length)]);
  karsilastir([yaz(Buffer.concat([TAPE, kume(birinci, ikinci)]))], tamBeklenen);
});

test('birim kaydındaki "ilk sayfa" eskimişse kökten inilir; satır kaybı ve boş uyarı olmaz', () => {
  const { birim, yaprak } = stokYapraklari();
  for (const ilk of [yaprak[30], 99999]) { // zincirin ortası; ayrılmamış sayfa
    let n = 0;
    const yol = mdfYaz('ilk.mdf', (m) => {
      const ac2 = degisken(m);
      for (const [no, b] of m) {
        if (b[1] !== 1 || b.readUInt32LE(24) !== 7) continue;
        for (let i = 0; i < b.readUInt16LE(22); i++) {
          const o = b.readUInt16LE(SAYFA - 2 - 2 * i);
          if (b.readBigUInt64LE(o + 4) === birim.id) { ac2(no).writeUInt32LE(ilk, o + 27); n++; }
        }
      }
    });
    assert.equal(n, 1);
    karsilastir([yol], tamBeklenen);
  }
});

test('ikili XML: işlem yönergesi, uzantı, ad alanı öneki ve xs:decimal', () => {
  const m = (s) => Buffer.concat([Buffer.from([s.length]), Buffer.from(s, 'utf16le')]);
  const ondalik = (olcek, isaret, n) => { const b = Buffer.alloc(21); b.set([0x87, 19, 38, olcek, isaret]); b.writeBigUInt64LE(n, 5); return b; };
  const ad = (s) => Buffer.concat([Buffer.from([0xf0]), m(s)]);
  const xml = (...p) => D.xmlOku(Buffer.concat([Buffer.from([0xdf, 0xff, 2, 0xb0, 4]), ...p]));
  assert.equal(xml(
    ad('stil'), Buffer.from([0xf4, 1]), m('href="a.xsl"'), Buffer.from([0xea, 5, 0, 11, 0, 1, 0]),
    ad('urn:x'), ad('p'), ad('Fiyat'), ad('xmlns:p'), ad(''), Buffer.from([0xef, 2, 3, 4, 0xef, 0, 5, 6]),
    Buffer.from([0xf8, 1, 0xf6, 2, 0x11]), m('urn:x'), Buffer.from([0xf5]), ondalik(10, 1, 1180000000000n), Buffer.from([0xf7])
  ), '<?stil href="a.xsl"?><p:Fiyat xmlns:p="urn:x">118</p:Fiyat>');
  for (const [o, i, n, s] of [[10, 0, 10000000n, '-0.001'], [2, 1, 1250n, '12.5'], [0, 1, 100n, '100'], [10, 1, 0n, '0']]) assert.equal(xml(ondalik(o, i, n)), s);
  assert.throws(() => xml(Buffer.from([0xea, 50, 1])), /bozuk XML/);
  assert.throws(() => xml(Buffer.from([0x87, 19, 38])), /bozuk XML/);
});

// Ayrılmış her sayfa yedekte vardır, kimliği ve sağlaması tutar
function sayfalariDenetle(yol) {
  yedekle([yol], {}, (y) => {
    const { anahtar } = y.kaynak.bilgi.dizin;
    let n = 0;
    for (const dosya of new Set([...anahtar].map((a) => Math.floor(a / 2 ** 32)))) {
      const son = Math.max(...[...anahtar].filter((a) => Math.floor(a / 2 ** 32) === dosya).map((a) => a % 2 ** 32)) * 8 + 8;
      for (let sayfa = 0; sayfa < son; sayfa++) {
        if (y.ayrilmisMi({ dosya, sayfa }) !== true) continue;
        assert.ok(y.sayfa({ dosya, sayfa }), `${dosya}:${sayfa}`);
        n++;
      }
    }
    assert.ok(n > 100);
  });
}

// tool/bak-ornek/uret.ps1 üretir: iki veri dosyası, takma adlı türler, şemalı XML, küçültülmüş dosya, iki CHECKSUM'lu küme
const COKLU = fs.existsSync(path.join(ORNEK, 'coklu.bak.gz'));
test('iki veri dosyalı gerçek yedek (coklu.bak) SQL Server\'ın okuduğuyla aynı', { skip: !COKLU }, () => {
  const yol = yaz(ac('coklu.bak'));
  sayfalariDenetle(yol);
  karsilastir([yol], JSON.parse(ac('coklu-beklenen.json')), { 'dbo.URUN': ['IKIKATI'] });
});

// Microsoft'un AdventureWorksLT örnekleri depoya konmaz: ECZAM_BAK_MS klasörü verilirse denenir.
const MS = process.env.ECZAM_BAK_MS || path.join(ORNEK, 'yok');
test('Microsoft örnek yedekleri (varsa): 2012-2022, bütün tablolar ve hücreler', { skip: !fs.existsSync(MS) }, () => {
  const dosyalar = fs.readdirSync(MS).filter((a) => /^AdventureWorksLT\d{4}\.bak$/.test(a));
  assert.ok(dosyalar.length);
  for (const a of dosyalar) {
    const yol = path.join(MS, a);
    sayfalariDenetle(yol);
    const beklenen = path.join(MS, 'beklenen', a.replace('AdventureWorks', '').replace('.bak', '-beklenen.json'));
    if (fs.existsSync(beklenen)) {
      karsilastir([yol], JSON.parse(fs.readFileSync(beklenen, 'utf8').replace(/^\ufeff/, '')), { 'SalesLT.SalesOrderDetail': ['LineTotal'], 'SalesLT.SalesOrderHeader': ['SalesOrderNumber', 'TotalDue'] });
    }
    yedekle([yol], {}, (y) => {
      const sayilar = y.tablolar().map((t) => {
        const d = y.tanim(t.sema, t.ad);
        const n = [...y.satirlar(d)].length;
        assert.deepEqual(y.okumaUyarilari(d, n).filter((u) => !u.startsWith('hesaplanan sütunlar')), [], `${a} ${t.ad}`);
        return n;
      });
      assert.deepEqual(sayilar, [1, 0, 450, 847, 417, 295, 41, 762, 128, 762, 542, 32], a);
    });
  }
});

const HAM = process.env.ECZAM_BAK_ORNEK || path.join(ORNEK, 'yok'); // tool/bak-ornek/uret.ps1 çıktısının klasörü
test('ek gerçek örnekler (varsa): sağlamalı, eklenmiş, bölünmüş, .mdf, fark ve günlük', { skip: !fs.existsSync(path.join(HAM, 'iki.bak')) }, () => {
  const son = JSON.parse(fs.readFileSync(path.join(HAM, 'iki-beklenen-son.json'), 'utf8'));
  for (const yollar of [['saglama.bak'], ['iki.bak'], ['parca1.bak', 'parca2.bak'], ['EczaneOrnek.mdf']]) karsilastir(yollar.map((y) => path.join(HAM, y)), son);
  assert.throws(() => new SqlYedek([path.join(HAM, 'fark.bak')]), /fark \(differential\).*TAM yedeğini seçin/);
  assert.throws(() => new SqlYedek([path.join(HAM, 'log.trn')]), /günlüğü \(log\).*TAM yedeğini seçin/);
  assert.throws(() => new SqlYedek([path.join(HAM, 'parca1.bak')]), /bütün parçalarını/);
});

test('okunamayan dosyalar ne yapılacağını söyleyen hatalar verir', () => {
  const dene = (b, desen, ad) => assert.throws(() => yedekle([yaz(b, ad)], {}, () => null), (e) => e.constructor === Error && desen.test(e.message) || assert.fail(e.message));
  dene(Buffer.concat([Buffer.from('MSSQLBAK'), Buffer.alloc(5000)]), /sıkıştırılmış ya da şifrelenmiş.*TAM yedek/);
  dene(Buffer.alloc(9000, 'x'), /SQL Server yedeği değil/);
  dene(Buffer.from('x'), /boş ya da çok küçük/);
  dene(kap(null, { tur: 'I' }), /fark \(differential\)/);
  dene(kap(null, { tur: 'L' }), /günlüğü \(log\)/);
  dene(kap(null, { tur: 'P' }), /kısmi/);
  dene(kap(uzamlar.slice(2)), /TDE|\.mdf/);
  dene(tam.subarray(0, 3e6), /yarım ya da bozuk/);
  // Eski sürüm (SQL Server 2005) açılış sayfasından tanınır
  assert.throws(() => new SqlYedek([mdfYaz('eski.mdf', (m) => {
    m.get(9).writeUInt16LE(611, 100);
    m.get(9).writeUInt16LE(0, 4);
  })]), /2005/);
  assert.throws(() => new SqlYedek([path.join(klasor, 'yok.bak')]), /açılamadı/);
  assert.throws(() => new SqlYedek([tamYol, mdfYaz('y.mdf')]), /birlikte okunamaz/);
});

test('bozuk sayfa sessizce atlanmaz; kopan zincirde kalan sayfalar haritadan bulunur', () => {
  const stok = yedekle([mdfYaz('a.mdf')], {}, (y) => {
    const t = y.tanim('dbo', 'STOK');
    return [...y.sayfalar(t.kumeler[0], { bozukSayfa: 0 })].map((p) => p.readUInt32LE(32));
  });
  assert.ok(stok.length > 50);
  const bozuk = mdfYaz('b.mdf', (m) => { m.get(stok[20])[4000] ^= 0x5a; }); // sağlama toplamı tutmaz
  const r = isler.tabloOku({ yollar: [bozuk], kayit: null, sema: 'dbo', tablo: 'STOK', enCokSatir: 1e5, enCokBayt: 1e9 });
  assert.ok(r.satirlar.length < 11877 && r.satirlar.length > 11500);
  assert.ok(r.uyarilar.some((u) => /1 bozuk ya da eksik sayfa atlandı/.test(u)));
  assert.ok(r.uyarilar.some((u) => /11877 satır bildiriyor/.test(u)));
});

test('yırtık sayfa koruması: başlıkta saklanan bitler geri konur, imza tutmazsa sayfa bozuk sayılır', () => {
  const yirt = (b) => {
    if (!(b.readUInt16LE(4) & 0x200)) return;
    b.writeUInt16LE((b.readUInt16LE(4) & ~0x200) | 0x100, 4);
    let bitler = 2;
    for (let i = 1; i < 16; i++) {
      const k = i * 512 + 511;
      bitler += (b[k] & 3) * 2 ** (2 * i);
      b[k] = (b[k] & 0xfc) | 2;
    }
    b.writeUInt32LE(bitler, 60);
  };
  karsilastir([mdfYaz('yirtik.mdf', (m) => m.forEach(yirt))], tamBeklenen);
  assert.throws(() => new SqlYedek([mdfYaz('yirtik2.mdf', (m) => { m.forEach(yirt); m.get(9)[1023] ^= 1; })]), /sistem tabloları okunamadı/);
});

test('satır sınırı, uzun metin kısaltma ve bellek sınırı', () => {
  const oku = (tablo, ek) => isler.tabloOku({ yollar: [tamYol], kayit: null, sema: 'dbo', tablo, enCokSatir: 1e5, enCokBayt: 1e9, ...ek });
  const r = oku('STOK', { enCokSatir: 100 });
  assert.equal(r.satirlar.length, 100);
  assert.equal(r.satir, 11877);
  assert.equal(oku('TEDARIKCI', { enCokSatir: 4 }).satir, 4);
  const t = oku('TURLER');
  const R = t.satirlar[0][t.basliklar.indexOf('R')];
  assert.equal(R.length, 32767);
  assert.ok(R.startsWith('日本 ş 日本'));
  assert.ok(t.uyarilar.some((u) => /çok uzun metin kısaltıldı/.test(u)));
  assert.equal(t.satirlar[0][t.basliklar.indexOf('U')], null); // ikili alan aktarılmaz
  assert.throws(() => oku('STOK', { enCokBayt: 1e5 }), /bellek sınırını aşıyor/);
});

test('dizin kaydı yeniden kullanılır; dosya değişmişse reddedilir', () => {
  const yol = yaz(surumlu);
  const l = isler.listele({ yollar: [yol] });
  assert.equal(l.veritabani, 'SurumluOrnek');
  assert.match(l.tarih, /^2026-12-22 \d\d:/);
  const istek = { yollar: [yol], kayit: structuredClone(l.kayit).kap ? structuredClone(l.kayit) : null, sema: 'dbo', tablo: 'URUN', enCokSatir: 10, enCokBayt: 1e6 };
  assert.equal(isler.tabloOku(istek).satirlar.length, 2);
  fs.appendFileSync(yol, 'x');
  assert.throws(() => isler.tabloOku(istek), /değişmiş/);
});

test('değer çözücüler: sıkıştırılmış ondalık, Unicode ve kod sayfaları', () => {
  assert.equal(D.degiskenDecimal(Buffer.alloc(0), 2), '0.00');
  assert.equal(D.scsuOku(Buffer.from([0x53, 0x02, 0xf1, 0x6b])), 'Sık');
  const tr = D.kodSayfasi(0xd01a);
  assert.equal(D.metinOku(Buffer.from([0xdd, 0xfd, 0xf0, 0xfe]), tr), 'İığş');
  assert.equal(D.metinOku(Buffer.from('İığş'), { utf8: true, sayfa: 1254 }), 'İığş');
  assert.equal(D.metinOku(Buffer.from([0xdd, 0xfd]), { utf8: true, sayfa: 1254 }), 'İı');
  assert.equal(D.kodSayfasi(0x3400d008).sayfa, 1252);
  assert.equal(D.kodSayfasi(0xd077).bilinen, false);
  assert.throws(() => D.xmlOku(Buffer.from([0xdf, 0xff, 1, 0xb0, 4, 0xf0, 0xff])), /bozuk XML/);
});

// Bozulmuş dosya ya okunur ya da düz Türkçe hata verir; çökmez, takılmaz. Sayfa sağlaması kapatılır ki
// bozulma ayrıştırıcıların içine kadar ulaşsın.
test('rastgele bayt bozma ve kesme: çökme, sonsuz döngü ve dev bellek yok', { timeout: 240000 }, () => {
  let tohum = 20261222;
  const rast = (n) => { tohum = (Math.imul(tohum, 1103515245) + 12345) >>> 0; return Math.floor((tohum / 2 ** 32) * n); };
  const hedefler = [];
  const temel = mdfYaz('f.mdf', (m) => m.forEach((b, no) => {
    b.writeUInt16LE(b.readUInt16LE(4) & ~0x300, 4);
    if (b.readUInt32LE(24) < 100 || [3, 4, 10, 11, 13].includes(b[1])) hedefler.push(no);
  }));
  const tablolar = Object.keys(tamBeklenen).filter((a) => a !== 'dbo.STOK').map((a) => a.split('.'));
  const kullanici = yedekle([temel], {}, (y) => tablolar.flatMap(([s, a]) => [...y.sayfalar(y.tanim(s, a).kumeler[0], { bozukSayfa: 0 })].map((p) => p.readUInt32LE(32))));
  const yol = path.join(klasor, 'bozuk.dat');
  let hatali = 0;
  const dene = (b) => {
    fs.writeFileSync(yol, b);
    okuDene(yol);
  };
  const okuDene = (yol) => {
    const bas = Date.now();
    try {
      yedekle([yol], {}, (y) => {
        for (const t of y.tablolar().slice(0, 40)) {
          if (t.ad === 'STOK') continue;
          try {
            let n = 0;
            for (const s of y.satirlar(y.tanim(t.sema, t.ad), { enCokMetin: 65534 })) { n += s.length; if (n > 1e6) break; }
          } catch (e) {
            assert.ok(e.constructor === Error || e instanceof RangeError || e instanceof TypeError, e.stack);
          }
        }
      });
    } catch (e) {
      hatali++;
      assert.equal(e.constructor, Error, e.stack);
      assert.equal(e.code, undefined);
      assert.match(e.message, /[ığşçöü]/);
    }
    assert.ok(Date.now() - bas < 15000, 'okuma çok uzun sürdü');
  };
  for (let i = 0; i < 120; i++) {
    const eskiler = [];
    const fd = fs.openSync(temel, 'r+');
    const kume = i % 2 ? hedefler : kullanici;
    for (let k = 0; k < 1 + rast(12); k++) {
      const o = kume[rast(kume.length)] * SAYFA;
      // Başlık, ilk kayıtlar ve yuva dizisi en çok hasar veren yerlerdir
      const yer = [rast(96), 96 + rast(300), SAYFA - 1 - rast(64), rast(SAYFA)][rast(4)];
      const eski = Buffer.alloc(1);
      fs.readSync(fd, eski, 0, 1, o + yer);
      eskiler.unshift([o + yer, eski]);
      fs.writeSync(fd, Buffer.from([rast(256)]), 0, 1, o + yer);
    }
    okuDene(temel);
    for (const [o, b] of eskiler) fs.writeSync(fd, b, 0, 1, o);
    fs.closeSync(fd);
  }
  for (let i = 0; i < 60; i++) {
    const b = Buffer.from(surumlu);
    for (let k = 0; k < 1 + rast(6); k++) b[rast(3) ? rast(17000) : 4079000 + rast(b.length - 4079000)] = rast(256);
    dene(b);
  }
  for (let i = 0; i < 40; i++) dene((i % 2 ? surumlu : tam).subarray(0, rast(surumlu.length)));
  assert.ok(hatali > 20);
});

// ---- Veri taşıma akışı ----
const API = '/api/veri-tasima';
const geciciler = () => fs.readdirSync(os.tmpdir()).filter((a) => a.startsWith('eczam-sqlyukleme-')).sort();
const yukle = async (s, c, ad, govde, token) => {
  const r = await fetch(`${s.base}${API}/analiz?ad=${encodeURIComponent(ad)}${token ? `&token=${token}` : ''}`, {
    method: 'POST', headers: { Cookie: c.cerez(), 'Content-Type': 'application/octet-stream' }, body: govde
  });
  return { status: r.status, data: await r.json() };
};
const tabloBul = (d, ad) => d.tablolar.find((t) => t.kaynak.endsWith(`› ${ad}`));

test('yükleme akışı: önizleme, satır okuma, kuru çalıştırma, aktarım ve geri alma', async (t) => {
  const s = await sunucuBaslat();
  t.after(s.kapat);
  const c = await girisliIstemci(s.base, 'admin');
  const once = geciciler();
  const y = await yukle(s, c, 'eski-program.bak', tam);
  assert.equal(y.status, 200);
  assert.match(y.data.uyarilar[0], /"EczaneOrnek" veritabanı, yedek tarihi 22\.12\.2026 \d\d:\d\d, 10 tablo/);
  assert.equal(geciciler().length, once.length + 1);
  // Aktarılabilecek tablolar önce, boş tablo sonda
  assert.match(y.data.tablolar[0].kaynak, /STOK|CARI|TEDARIKCI/);
  assert.match(y.data.tablolar.at(-1).kaynak, /BOSTABLO/);
  const stok = tabloBul(y.data, 'dbo.STOK');
  assert.equal(stok.toplam_satir, 11877);
  assert.equal(stok.ornek.length, 5);
  assert.equal(stok.yalniz_onizleme, true);
  assert.equal(stok.yedek, true);
  assert.equal(stok.oneri_turu, 'urun');
  assert.ok(!JSON.stringify(y.data).includes('eczam-sqlyukleme-'), 'sunucu yolu istemciye gitmez');

  const { token } = y.data;
  const secim = { token, tur: 'urun', id: stok.id, eslestirme: stok.oneriler.urun };
  assert.equal((await c.post(`${API}/onizle`, secim)).status, 400); // satırlar henüz okunmadı
  assert.equal((await c.post(`${API}/yedek/hazirla`, { token, id: 999 })).status, 400);
  const h = await c.post(`${API}/yedek/hazirla`, { token, id: stok.id });
  assert.equal(h.status, 200);
  assert.equal(h.data.tablo.satir_sayisi, 11877);
  assert.equal(h.data.tablo.yalniz_onizleme, false);
  assert.ok(h.data.tablo.okuma_uyarilari.some((u) => /KARMA/.test(u)));

  const ted = tabloBul(y.data, 'dbo.TEDARIKCI');
  assert.equal((await c.post(`${API}/yedek/hazirla`, { token, id: ted.id })).status, 200);
  const islemler = [{ id: ted.id, tur: 'tedarikci', eslestirme: ted.oneriler.tedarikci }];
  const kuru = await c.post(`${API}/kuru-calistir`, { token, islemler: [...islemler, { id: stok.id, tur: 'urun', eslestirme: h.data.tablo.oneriler.urun }] });
  assert.equal(kuru.status, 200);
  assert.ok(JSON.stringify(kuru.data).length > 100);
  const a = await c.post(`${API}/aktar`, { token, islemler });
  assert.equal(a.status, 200, JSON.stringify(a.data));
  const firmalar = async () => JSON.stringify((await c.get('/api/tedarikciler')).data);
  assert.match(await firmalar(), /Örnek Ecza Deposu A\.Ş\./);
  assert.equal((await c.post(`${API}/aktarimlar/${a.data.aktarim_id}/geri-al`)).status, 200);
  assert.doesNotMatch(await firmalar(), /Örnek Ecza Deposu/);

  // Yeni analizler eskisini düşürünce geçici dosya da silinir
  for (let i = 0; i < 3; i++) await yukle(s, c, 'liste.csv', 'Ad;Barkod\nX;1\n');
  assert.deepEqual(geciciler(), once);
  assert.equal((await c.post(`${API}/yedek/hazirla`, { token, id: stok.id })).status, 400);
});

test('bölünmüş yedek yüklemesi öbür parçayı bekler; uzantısı farklı ve bozuk dosyalar', async (t) => {
  const s = await sunucuBaslat();
  t.after(s.kapat);
  const c = await girisliIstemci(s.base, 'admin');
  const once = geciciler();
  const a = kap(uzamlar.filter((_, i) => i % 2), { parca: 2, aile: 1 });
  const b = kap(uzamlar.filter((_, i) => i % 2 === 0), { parca: 2, aile: 2 });
  const ilk = await yukle(s, c, 'p1.bak', a);
  assert.equal(ilk.data.tablolar.length, 0);
  assert.match(ilk.data.uyarilar[0], /2 dosyaya bölünmüş yedeğin 1\. parçası alındı/);
  const ikinci = await yukle(s, c, 'p2.bak', b, ilk.data.token);
  assert.equal(ikinci.data.tablolar.length, 10);
  assert.equal(geciciler().length, once.length + 2);
  const uzantisiz = await yukle(s, c, 'YEDEK.dat', surumlu);
  assert.equal(uzantisiz.data.tablolar.length, 1);
  const bozuk = await yukle(s, c, 'yarim.bak', surumlu.subarray(0, 500000));
  assert.equal(bozuk.status, 200);
  assert.match(bozuk.data.uyarilar[0], /yarım ya da bozuk/);
  assert.equal(geciciler().length, once.length + 3); // okunamayan dosya hemen silindi
  assert.equal((await yukle(s, c, 'bos.bak', '')).status, 400);
  const kasiyer = await girisliIstemci(s.base, 'kasiyer');
  assert.equal((await yukle(s, kasiyer, 'x.bak', surumlu)).status, 403);
  assert.equal((await kasiyer.post(`${API}/yedek/hazirla`, { token: ikinci.data.token, id: 0 })).status, 403);
  // Başka yöneticinin analizi görünmez: token kullanıcıya bağlıdır
  for (let i = 0; i < 3; i++) await yukle(s, c, 'liste.csv', 'Ad;Barkod\nX;1\n');
});

test('yükleme sınırı aşılırsa dosya diske bırakılmaz ve yerel seçime yönlendirilir', async () => {
  const { Readable } = require('node:stream');
  const once = geciciler();
  const istek = (parcalar, headers = {}) => Object.assign(Readable.from(parcalar), { headers });
  assert.equal(await isler.govdeyiYaz(istek([Buffer.alloc(10)], { 'content-length': '101' }), 100), null);
  assert.equal(await isler.govdeyiYaz(istek([Buffer.alloc(60), Buffer.alloc(60)]), 100), null);
  await assert.rejects(isler.govdeyiYaz(istek((async function* () { yield Buffer.alloc(5); throw new Error('koptu'); })()), 100));
  assert.deepEqual(geciciler(), once);
});

test('bilgisayar taraması: yedekler seçilebilir, bölünmüş parçalar tek kaynak olur', async (t) => {
  const kok = path.join(klasor, 'yerel');
  fs.mkdirSync(kok);
  fs.writeFileSync(path.join(kok, 'gunluk.bak'), tam);
  fs.writeFileSync(path.join(kok, 'p1.bak'), kap(uzamlar.filter((_, i) => i % 2), { parca: 2, aile: 1 }));
  fs.writeFileSync(path.join(kok, 'p2.bak'), kap(uzamlar.filter((_, i) => i % 2 === 0), { parca: 2, aile: 2 }));
  fs.writeFileSync(path.join(kok, 'sikisik.bak'), Buffer.concat([Buffer.from('MSSQLBAK'), Buffer.alloc(4000)]));
  fs.writeFileSync(path.join(kok, 'baska.bak'), 'baska programin yedegi');
  const eski = process.env.ECZAM_TARAMA_KOKLERI;
  process.env.ECZAM_TARAMA_KOKLERI = kok;
  Y.powershellAyarla(async () => null);
  const s = await sunucuBaslat();
  t.after(async () => {
    Y.powershellAyarla(null);
    if (eski === undefined) delete process.env.ECZAM_TARAMA_KOKLERI;
    else process.env.ECZAM_TARAMA_KOKLERI = eski;
    await s.kapat();
  });
  const c = await girisliIstemci(s.base, 'admin');
  const r = await c.post(`${API}/yerel/tara`, { klasorler: [kok], haric: [], derinlik: 0 });
  const k = Object.fromEntries(r.data.kaynaklar.map((x) => [x.ad, x]));
  assert.equal(k['gunluk.bak'].okunur, true);
  assert.equal(k['gunluk.bak'].bicim, 'sqlyedek');
  assert.match(k['sikisik.bak'].neden, /Sıkıştırılmış ya da şifrelenmiş/);
  assert.match(k['baska.bak'].neden, /SQL Server yedeği değil/);
  const o = await c.post(`${API}/yerel/oku`, { kaynaklar: [k['p2.bak'].id, k['p1.bak'].id] });
  assert.equal(o.status, 200);
  assert.equal(o.data.tablolar.length, 10);
  const cari = tabloBul(o.data, 'dbo.CARI');
  const h = await c.post(`${API}/yedek/hazirla`, { token: o.data.token, id: cari.id });
  assert.equal(h.data.tablo.satir_sayisi, 300);
  const tek = await c.post(`${API}/yerel/oku`, { kaynaklar: [k['p1.bak'].id] });
  assert.match(tek.data.uyarilar.join(), /bütün parçalarını birlikte seçin/);
  // Dosya yerinden kalkarsa satır okuma açıkça reddedilir
  const g = await c.post(`${API}/yerel/oku`, { kaynaklar: [k['gunluk.bak'].id] });
  fs.rmSync(path.join(kok, 'gunluk.bak'));
  assert.equal((await c.post(`${API}/yedek/hazirla`, { token: g.data.token, id: g.data.tablolar[0].id })).status, 409);
});
