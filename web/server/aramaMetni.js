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
const basKodsuz = (alan) => `CASE WHEN ${alan} LIKE '90%' THEN substr(${alan}, 3) WHEN ${alan} LIKE '0%' THEN substr(${alan}, 2) ELSE ${alan} END`;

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
    // Başta 0 ya da 90 yazıldıysa numaranın başı kastedilir: kayıtta başka biçimde yazılmış olsa da bulunur
    const govde = rakamlar.replace(/^(90|0)/, '');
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
  // Ad ve numara birlikte ("şükrü 0532"): numara kayıttaki yazılışıyla aranır; tam numara (10+ rakam) her yazılışla
  const numara = (k) => /^[\d()+./-]+$/.test(k);
  const adlar = kelimeler.filter((k) => !numara(k));
  const parca = kelimeler.filter(numara).join(' ');
  const rakamSayisi = parca.replace(/\D/g, '').length;
  if (adlar.length && rakamSayisi >= 3) {
    const tam = rakamSayisi >= 10 ? telefonKosulu(parca) : null;
    kosullar.push(`(${adKosulu(adlar)} AND (instr(m.telefon, ?) > 0${tam ? ` OR ${tam.sql}` : ''}))`);
    degerler.push(...adlar.map(globKalibi), parca, ...(tam?.degerler || []));
  }
  if (tcArama) {
    kosullar.push('instr(m.tc_no, ?) > 0');
    degerler.push(q);
  }
  return { sql: `(${kosullar.join(' OR ')})`, degerler };
}

module.exports = { sqlTurkceKucuk, sqlKatalogMetni, globKalibi, sqlTurkceSira, musteriAramaKosulu };
