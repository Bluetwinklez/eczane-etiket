// SQLite lower() ASCII icin calisir. Turkce buyuk harfleri once donustur.
const sqlTurkceKucuk = (alan) => {
  const harfler = [['I', 'ı'], ['İ', 'i'], ['Ç', 'ç'], ['Ğ', 'ğ'], ['Ö', 'ö'], ['Ş', 'ş'], ['Ü', 'ü']];
  return `lower(${harfler.reduce((ifade, [a, b]) => `replace(${ifade}, '${a}', '${b}')`, alan)})`;
};
const sqlKatalogMetni = (tablo) => sqlTurkceKucuk(['ad', 'barkod', 'kategori', 'etken_madde']
  .map(alan => `COALESCE(${tablo}.${alan}, '')`).join(' || char(31) || '));


// SQLite LIKE yalnız A-Z harflerinde büyük/küçük ayrımını yok sayar: "şifa" aramasi "ŞİFA"yı bulmaz.
// GLOB kalıbında her harf Türkçe ve Türkçesiz yazılışlarıyla eşlenir; %, _, * ve ? düz karakter sayılır.
const HARF_KUMELERI = ['cCçÇ', 'gGğĞ', 'iIıİ', 'oOöÖ', 'sSşŞ', 'uUüÜ'];
const globKalibi = (aranan) => `*${[...String(aranan).normalize('NFC').replace(/\u0307/g, '')].map((h) => {
  if ('*?['.includes(h)) return `[${h}]`;
  const kume = HARF_KUMELERI.find((k) => k.includes(h));
  if (kume) return `[${kume}]`;
  const [kucuk, buyuk] = [h.toLowerCase(), h.toUpperCase()];
  return kucuk === buyuk || kucuk.length !== h.length || buyuk.length !== h.length ? h : `[${kucuk}${buyuk}]`;
}).join('')}*`;

// Türk alfabesine göre sıralama anahtarı: ç c'den, ş s'den hemen sonra gelir ("~" bütün harflerden büyüktür)
const sqlTurkceSira = (alan) => [['ç', 'c~'], ['ğ', 'g~'], ['ı', 'h~'], ['ö', 'o~'], ['ş', 's~'], ['ü', 'u~']]
  .reduce((ifade, [a, b]) => `replace(${ifade}, '${a}', '${b}')`, sqlTurkceKucuk(alan));

// Telefon yazılışındaki ayraçlar atılır: "+90 (533) 222-33.44" → "905332223344"
const sqlRakamlar = (alan) => [' ', '-', '(', ')', '+', '.', '/']
  .reduce((ifade, ayrac) => `replace(${ifade}, '${ayrac}', '')`, alan);
const basKodsuz = (alan) => `CASE ${['00900', '0090', '900', '90', '0'].map((bas) => `WHEN ${alan} LIKE '${bas}%' THEN substr(${alan}, ${bas.length + 1})`).join(' ')} ELSE ${alan} END`;

// Müşteri araması (musteriler tablosu "m" takma adıyla). Yazılan her kelime adda geçmeli (sıra önemsiz, Türkçe harfler katlanır).
// Telefonda yalnız numaraya benzeyen en az 3 rakamlı sorgu rakam rakam aranır. TC araması yalnız tcArama ile açılır.
function musteriAramaKosulu(aranan, { tcArama = false } = {}) {
  const q = String(aranan).trim();
  const kelimeler = q.split(/\s+/);
  const adKosulu = (liste) => `(${liste.map(() => 'm.ad_soyad GLOB ?').join(' AND ')})`;
  const kosullar = [adKosulu(kelimeler), 'instr(m.telefon, ?) > 0'];
  const degerler = [...kelimeler.map(globKalibi), q];
  const telefonKosulu = (sorgu) => {
    const rakamlar = sorgu.replace(/\D/g, '');
    if (rakamlar.length < 3 || !/^[\d\s()+./-]+$/.test(sorgu)) return null;
    const telefon = sqlRakamlar('m.telefon');
    const alt = [`instr(${telefon}, ?) > 0`];
    const altDegerler = [rakamlar];
    // Başta 0, 90 ya da 0090 yazıldıysa numaranın başı kastedilir: kayıtta başka biçimde yazılmış olsa da bulunur
    const govde = rakamlar.replace(/^(?:(?:00)?90)?0?/, '');
    if (govde && govde !== rakamlar) {
      alt.push(`instr(${basKodsuz(telefon)}, ?) = 1`);
      altDegerler.push(govde);
    }
    // Ön eleme (hız): rakamları bu sırayla içermeyen numarada ayraç atmaya gerek yoktur
    return { sql: `(m.telefon GLOB ? AND (${alt.join(' OR ')}))`, degerler: [`*${[...(govde || rakamlar)].join('*')}*`, ...altDegerler] };
  };
  const telefon = telefonKosulu(q);
  if (telefon) {
    kosullar.push(telefon.sql);
    degerler.push(...telefon.degerler);
  }
  // Ad ve numara birlikte ("şükrü 0532"): numaranın parçası da kayıttaki boşluk ve baş kodundan bağımsız aranır
  const numara = (k) => /^[\d()+./-]+$/.test(k);
  const adlar = kelimeler.filter((k) => !numara(k));
  const parca = kelimeler.filter(numara).join(' ');
  const numarali = adlar.length ? telefonKosulu(parca) : null;
  if (numarali) {
    kosullar.push(`(${adKosulu(adlar)} AND (instr(m.telefon, ?) > 0 OR ${numarali.sql}))`);
    degerler.push(...adlar.map(globKalibi), parca, ...numarali.degerler);
  }
  if (tcArama) {
    kosullar.push('instr(m.tc_no, ?) > 0');
    degerler.push(q);
  }
  return { sql: `(${kosullar.join(' OR ')})`, degerler };
}

// Resmî listeler ve faturalar "CORASPIN" yazar; Türkçe küçültmede bu "coraspın" olur ve "coraspin" araması onu bulmaz.
// Aranan metin i/ı harflerinin bütün yazılışlarıyla döner: en çok 3 i harfinde her birleşim, daha çoğunda hepsi i ya da hepsi ı.
function iBicimleri(aranan) {
  const yerler = [...aranan.matchAll(/[iı]/g)].map((m) => m.index);
  const hepsi = (h) => aranan.replace(/[iı]/g, h);
  // ş, ğ, ç, ö, ü yazan kişi Türkçe harfleri ayırıyordur: "işik" "ışık" sayılmaz
  if (!yerler.length || /[şğçöü]/.test(aranan)) return [aranan];
  if (yerler.length > 3) return [...new Set([aranan, hepsi('i'), hepsi('ı')])];
  const bicimler = Array.from({ length: 2 ** yerler.length }, (_, n) => {
    const harfler = [...aranan].length === aranan.length ? [...aranan] : aranan.split('');
    yerler.forEach((y, i) => { harfler[y] = (n >> i) & 1 ? 'ı' : 'i'; });
    return harfler.join('');
  });
  return [...new Set([aranan, ...bicimler])];
}
// Ürün adı araması: { sql, degerler }; ilk değer her zaman yazılan metnin kendisidir
function urunMetniKosulu(sutun, aranan) {
  const degerler = iBicimleri(aranan);
  return { sql: `(${degerler.map(() => `instr(${sutun}, ?) > 0`).join(' OR ')})`, degerler };
}

module.exports = { iBicimleri, urunMetniKosulu, sqlTurkceKucuk, sqlKatalogMetni, globKalibi, sqlTurkceSira, musteriAramaKosulu };
