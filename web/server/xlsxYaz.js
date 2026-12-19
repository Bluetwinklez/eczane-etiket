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

// Stiller: 0 = genel · 1 = baslik · 2 = #,##0.00 · 3 = metin (quotePrefix)
// Hucre: sayi, metin ya da { deger: sayi, para: true } (tutar her zaman iki ondalikla gosterilir).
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

function sayfaXml({ satirlar, genislikler = [] }) {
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
  '<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  '<fill><patternFill patternType="solid"><fgColor rgb="FFE3F1FC"/></patternFill></fill></fills>' +
  '<borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>' +
  '<cellXfs count="4"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="4" applyNumberFormat="1"/><xf quotePrefix="1"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

// Excel sayfa adlari: en fazla 31 karakter, : \ / ? * [ ] olamaz
const sayfaAdi = (ad, i) => (String(ad || `Sayfa${i + 1}`).replace(/[:\\/?*[\]]/g, ' ').slice(0, 31) || `Sayfa${i + 1}`);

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
        '</sheets></workbook>'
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
