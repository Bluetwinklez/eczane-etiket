// Bagimliliksiz XLSX yazici: [{ ad, satirlar: [[hucre, ...], ...], genislikler: [sayi, ...] }] -> Buffer.
// Ilk satir baslik kabul edilir (kalin, dondurulmus). Sayi -> sayi hucresi, digerleri metin.
// Paket: OOXML SpreadsheetML; zip, zlib.deflateRawSync + zlib.crc32 ile elle kurulur.
const { zip } = require('./zipYaz');

const xmlKacis = (s) =>
  String(s)
    // XML 1.0'da gecersiz kontrol karakterleri, U+FFFE/U+FFFF ve eslesmemis vekil (surrogate) karakterler atilir
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function sutunAdi(i) {
  let ad = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) ad = String.fromCharCode(65 + ((n - 1) % 26)) + ad;
  return ad;
}

// Excel hucresinde en cok 32.767 karakter olabilir; fazlasi dosyayi bozuk gosterir.
const EN_UZUN_METIN = 32767;
// Formul gibi baslayan metin (=, +, -, @, sekme, satir basi): hucre zaten metin (inlineStr) olarak yazilir,
// ayrica "quotePrefix" stiliyle isaretlenir; kullanici hucreyi duzenleyip Enter'a bassa da formule donmez.
const FORMUL_GIBI = /^[\s"']*[=+\-@\t\r]/;

// Stiller: 0 = genel · 1 = baslik · 2 = #,##0.00 · 3 = metin (quotePrefix); sonrasi yalniz "duzen: true" sayfalarda kullanilir.
// Hucre: sayi, metin, { deger: sayi, para: true ya da 'TRY' } (tutar her zaman iki ondalikla gosterilir) ya da { tarih: 'YYYY-AA-GG' }.
// { deger, formul } formul hucresidir: formul metnini yalniz program kurar, deger hesaplanmis sonuctur.
const PARA_BICIMLERI = { TRY: '#,##0.00\\ "TL"', USD: '#,##0.00\\ "USD"', EUR: '#,##0.00\\ "EUR"', GBP: '#,##0.00\\ "GBP"' };
const XFLER = ['<xf/>', '<xf fontId="1" fillId="2" applyFont="1" applyFill="1"/>', '<xf numFmtId="4" applyNumberFormat="1"/>', '<xf quotePrefix="1"/>'];
const STIL = {};
const stilEkle = (ad, nitelik, hiza = '') => {
  STIL[ad] = XFLER.length;
  XFLER.push(`<xf ${nitelik} applyAlignment="1"><alignment vertical="top"${hiza}/></xf>`);
};
const SAR = ' wrapText="1"';
stilEkle('sutunBasligi', 'fontId="1" fillId="2" borderId="1" applyFont="1" applyFill="1" applyBorder="1"', SAR);
stilEkle('belgeBasligi', 'fontId="2" applyFont="1"');
stilEkle('altBaslik', 'fontId="1" applyFont="1"');
for (const [ek, kalin] of [['', ''], ['Toplam', ' fontId="1" borderId="2" applyFont="1" applyBorder="1"']]) {
  stilEkle('metin' + ek, 'numFmtId="0"' + kalin, SAR);
  stilEkle('kacisli' + ek, 'quotePrefix="1"' + kalin, SAR);
  stilEkle('sayi' + ek, 'numFmtId="0"' + kalin);
  stilEkle('tarih' + ek, 'numFmtId="164" applyNumberFormat="1"' + kalin, ' horizontal="left"');
  stilEkle('para' + ek, 'numFmtId="4" applyNumberFormat="1"' + kalin);
  Object.keys(PARA_BICIMLERI).forEach((kod, i) => stilEkle('para' + kod + ek, `numFmtId="${165 + i}" applyNumberFormat="1"` + kalin));
}

// Excel gun numarasi (1900 takvimi); gecersiz tarih metin kalir
function gunNumarasi(tarih) {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(tarih) ? Date.parse(tarih + 'T00:00:00Z') : NaN;
  return Number.isNaN(t) || tarih < '1900-03-01' || new Date(t).toISOString().slice(0, 10) !== tarih ? null : t / 86400000 + 25569;
}

// Duzenli sayfanin hucresi: tarih ve para birimi bicimli, uzun metin kaydirmali; ek 'Toplam' ise kalin ve ust cizgili.
function duzenliHucre(deger, ref, ek) {
  const bos = deger === null || deger === undefined || deger === '';
  if (bos) return ek ? `<c r="${ref}" s="${STIL['metin' + ek]}"/>` : '';
  if (typeof deger === 'number') deger = { deger };
  if (typeof deger === 'object' && deger.tarih !== undefined) {
    const gun = gunNumarasi(String(deger.tarih));
    if (gun !== null) return `<c r="${ref}" s="${STIL['tarih' + ek]}"><v>${gun}</v></c>`;
    deger = String(deger.tarih ?? '');
  }
  if (typeof deger === 'object' && Number.isFinite(deger.deger)) {
    const stil = !deger.para ? 'sayi' : Object.hasOwn(PARA_BICIMLERI, deger.para) ? 'para' + deger.para : 'para';
    return `<c r="${ref}" s="${STIL[stil + ek]}">${deger.formul ? `<f>${xmlKacis(deger.formul)}</f>` : ''}<v>${deger.deger}</v></c>`;
  }
  return metinHucresi(deger, ref, FORMUL_GIBI.test(String(deger)) ? STIL['kacisli' + ek] : STIL['metin' + ek]);
}

const metinHucresi = (metin, ref, stil) =>
  `<c r="${ref}" t="inlineStr" s="${stil}"><is><t xml:space="preserve">${xmlKacis(String(metin).slice(0, EN_UZUN_METIN))}</t></is></c>`;

function hucre(deger, ref, baslik) {
  const stil = baslik ? ' s="1"' : '';
  if (deger === null || deger === undefined || deger === '') return '';
  if (typeof deger === 'object' && typeof deger.deger === 'number' && Number.isFinite(deger.deger)) {
    return `<c r="${ref}" s="${baslik ? 1 : 2}"><v>${deger.deger}</v></c>`;
  }
  if (typeof deger === 'number' && Number.isFinite(deger)) {
    const s = baslik ? 1 : Number.isInteger(deger) ? 0 : 2;
    return `<c r="${ref}"${s ? ` s="${s}"` : ''}><v>${deger}</v></c>`;
  }
  const metin = String(typeof deger === 'object' ? (deger.deger ?? '') : deger).slice(0, EN_UZUN_METIN);
  const s = baslik ? stil : FORMUL_GIBI.test(metin) ? ' s="3"' : '';
  return `<c r="${ref}" t="inlineStr"${s}><is><t xml:space="preserve">${xmlKacis(metin)}</t></is></c>`;
}

// Duzenli sayfa (duzen: true): ustSatirlar baslik satirinin ustune yazilan belge basligi, toplamSatiri en alttaki toplam satiri sayisidir.
// Toplam satirlari suzgecin disinda kalir; yazdirmada sayfa yatay ve genislige sigar, baslik her sayfada yinelenir.
function duzenliSayfaXml({ satirlar, genislikler = [], ustSatirlar = [], toplamSatiri = 0 }) {
  const sutun = Math.max(1, ...ustSatirlar.map((s) => s.length), genislikler.length, satirlar[0].length);
  const sutunlar = Array.from({ length: sutun }, (_, i) => sutunAdi(i));
  const ust = ustSatirlar.length;
  const bloklar = ustSatirlar.map((s, r) => `<row r="${r + 1}">${s.map((h, c) => metinHucresi(h, sutunlar[c] + (r + 1), r ? STIL.altBaslik : STIL.belgeBasligi)).join('')}</row>`);
  satirlar.forEach((satir, r) => {
    const no = ust + r + 1;
    const ek = r >= satirlar.length - toplamSatiri ? 'Toplam' : '';
    bloklar.push(`<row r="${no}">${satir.map((h, c) => (r ? duzenliHucre(h, sutunlar[c] + no, ek) : metinHucresi(h, sutunlar[c] + no, STIL.sutunBasligi))).join('')}</row>`);
  });
  const son = ust + satirlar.length - toplamSatiri;
  const baslik = ust + 1;
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>' +
    `<sheetViews><sheetView workbookViewId="0"><pane ySplit="${baslik}" topLeftCell="A${baslik + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>` +
    (genislikler.length ? `<cols>${genislikler.map((g, i) => `<col min="${i + 1}" max="${i + 1}" width="${g}" customWidth="1"/>`).join('')}</cols>` : '') +
    `<sheetData>${bloklar.join('')}</sheetData>` +
    (son > baslik ? `<autoFilter ref="A${baslik}:${sutunlar[satirlar[0].length - 1]}${son}"/>` : '') +
    '<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.3" footer="0.3"/>' +
    '<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>' +
    '<headerFooter><oddFooter>&amp;L&amp;A&amp;RSayfa &amp;P / &amp;N</oddFooter></headerFooter></worksheet>'
  );
}

function sayfaXml(sayfa) {
  if (sayfa.duzen) return duzenliSayfaXml(sayfa);
  const { satirlar, genislikler = [] } = sayfa;
  const cols = genislikler.length
    ? `<cols>${genislikler.map((g, i) => `<col min="${i + 1}" max="${i + 1}" width="${g}" customWidth="1"/>`).join('')}</cols>`
    : '';
  // Satır sayısı JS çağrı sınırını aşabilir. En geniş satırı yazarken bul,
  // sütun harflerini yeniden kullan ve satır metinlerini bloklar halinde birleştir.
  const sutunlar = [];
  const bloklar = [];
  const blok = [];
  for (let r = 0; r < satirlar.length; r++) {
    const satir = satirlar[r];
    while (sutunlar.length < satir.length) sutunlar.push(sutunAdi(sutunlar.length));
    const no = String(r + 1);
    const hucreler = [];
    for (let c = 0; c < satir.length; c++) {
      hucreler.push(hucre(satir[c], sutunlar[c] + no, r === 0));
    }
    blok.push(`<row r="${no}">${hucreler.join('')}</row>`);
    if (blok.length === 1024) {
      bloklar.push(blok.join(''));
      blok.length = 0;
    }
  }
  if (blok.length) bloklar.push(blok.join(''));
  const rows = bloklar.join('');
  const sutunSayisi = Math.max(1, sutunlar.length);
  const filtre = satirlar.length > 1 ? `<autoFilter ref="A1:${sutunAdi(sutunSayisi - 1)}${satirlar.length}"/>` : '';
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    `${cols}<sheetData>${rows}</sheetData>${filtre}</worksheet>`
  );
}

const STILLER =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  `<numFmts count="${1 + Object.keys(PARA_BICIMLERI).length}"><numFmt numFmtId="164" formatCode="dd\\.mm\\.yyyy"/>` +
  Object.values(PARA_BICIMLERI).map((b, i) => `<numFmt numFmtId="${165 + i}" formatCode="${xmlKacis(b)}"/>`).join('') + '</numFmts>' +
  '<fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="15"/><name val="Calibri"/></font></fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFE3F1FC"/></patternFill></fill></fills>' +
  '<borders count="3"><border/><border><left/><right/><top/><bottom style="thin"><color rgb="FF7A8894"/></bottom></border><border><left/><right/><top style="thin"><color rgb="FF333333"/></top><bottom/></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>' +
  `<cellXfs count="${XFLER.length}">${XFLER.join('')}</cellXfs>` +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

// Excel sayfa adlari: en fazla 31 karakter, : \ / ? * [ ] olamaz
const sayfaAdi = (ad, i) => (String(ad || `Sayfa${i + 1}`).replace(/[:\\/?*[\]]/g, ' ').slice(0, 31) || `Sayfa${i + 1}`);

function yazdirmaBasliklari(sayfalar) {
  const adlar = sayfalar.map((s, i) => {
    if (!s.duzen) return '';
    const no = (s.ustSatirlar?.length || 0) + 1;
    return `<definedName name="_xlnm.Print_Titles" localSheetId="${i}">${xmlKacis(`'${sayfaAdi(s.ad, i).replace(/'/g, "''")}'!$${no}:$${no}`)}</definedName>`;
  }).join('');
  return adlar && `<definedNames>${adlar}</definedNames>`;
}

function xlsxYaz(sayfalar) {
  const ns = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  return zip([
    {
      ad: '[Content_Types].xml',
      veri:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        sayfalar.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
        '</Types>'
    },
    {
      ad: '_rels/.rels',
      veri: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${ns}/officeDocument" Target="xl/workbook.xml"/></Relationships>`
    },
    {
      ad: 'xl/workbook.xml',
      veri:
        `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${ns}"><sheets>` +
        sayfalar.map((s, i) => `<sheet name="${xmlKacis(sayfaAdi(s.ad, i))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('') +
        '</sheets>' + yazdirmaBasliklari(sayfalar) + '</workbook>'
    },
    {
      ad: 'xl/_rels/workbook.xml.rels',
      veri:
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sayfalar.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${ns}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
        `<Relationship Id="rId${sayfalar.length + 1}" Type="${ns}/styles" Target="styles.xml"/></Relationships>`
    },
    { ad: 'xl/styles.xml', veri: STILLER },
    ...sayfalar.map((s, i) => ({ ad: `xl/worksheets/sheet${i + 1}.xml`, veri: sayfaXml(s) }))
  ]);
}

module.exports = { xlsxYaz, sutunAdi, FORMUL_GIBI };
