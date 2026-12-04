// Bagimliliksiz XLSX yazici: [{ ad, satirlar: [[hucre, ...], ...], genislikler: [sayi, ...] }] -> Buffer.
// Ilk satir baslik kabul edilir (kalin, dondurulmus). Sayi -> sayi hucresi, digerleri metin.
// Paket: OOXML SpreadsheetML; zip, zlib.deflateRawSync + zlib.crc32 ile elle kurulur.
const zlib = require('zlib');

const xmlKacis = (s) =>
  String(s)
    // XML 1.0'da gecersiz kontrol karakterleri atilir
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function sutunAdi(i) {
  let ad = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) ad = String.fromCharCode(65 + ((n - 1) % 26)) + ad;
  return ad;
}

// Sayi bicimleri: 3 = #,##0 · 4 = #,##0.00 (yerlesik)
function hucre(deger, ref, baslik) {
  const stil = baslik ? ' s="1"' : '';
  if (deger === null || deger === undefined || deger === '') return '';
  if (typeof deger === 'number' && Number.isFinite(deger)) {
    const s = baslik ? 1 : Number.isInteger(deger) ? 0 : 2;
    return `<c r="${ref}"${s ? ` s="${s}"` : ''}><v>${deger}</v></c>`;
  }
  return `<c r="${ref}" t="inlineStr"${stil}><is><t xml:space="preserve">${xmlKacis(deger)}</t></is></c>`;
}

function sayfaXml({ satirlar, genislikler = [] }) {
  const cols = genislikler.length
    ? `<cols>${genislikler.map((g, i) => `<col min="${i + 1}" max="${i + 1}" width="${g}" customWidth="1"/>`).join('')}</cols>`
    : '';
  const rows = satirlar
    .map((satir, r) => `<row r="${r + 1}">${satir.map((d, c) => hucre(d, `${sutunAdi(c)}${r + 1}`, r === 0)).join('')}</row>`)
    .join('');
  const sutunSayisi = Math.max(1, ...satirlar.map((s) => s.length));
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
  '<cellXfs count="3"><xf/><xf fontId="1" fillId="2" applyFont="1" applyFill="1"/><xf numFmtId="4" applyNumberFormat="1"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>';

function zip(dosyalar) {
  const yerel = [];
  const merkez = [];
  let ofset = 0;
  for (const { ad, veri } of dosyalar) {
    const adB = Buffer.from(ad, 'utf8');
    const ham = Buffer.from(veri, 'utf8');
    const sikisik = zlib.deflateRawSync(ham);
    const crc = zlib.crc32(ham);
    const bas = Buffer.alloc(30);
    bas.writeUInt32LE(0x04034b50, 0);
    bas.writeUInt16LE(20, 4);
    bas.writeUInt16LE(0x0800, 6); // UTF-8 dosya adi
    bas.writeUInt16LE(8, 8); // deflate
    bas.writeUInt32LE(crc, 14);
    bas.writeUInt32LE(sikisik.length, 18);
    bas.writeUInt32LE(ham.length, 22);
    bas.writeUInt16LE(adB.length, 26);
    yerel.push(bas, adB, sikisik);
    const m = Buffer.alloc(46);
    m.writeUInt32LE(0x02014b50, 0);
    m.writeUInt16LE(20, 4);
    m.writeUInt16LE(20, 6);
    m.writeUInt16LE(0x0800, 8);
    m.writeUInt16LE(8, 10);
    m.writeUInt32LE(crc, 16);
    m.writeUInt32LE(sikisik.length, 20);
    m.writeUInt32LE(ham.length, 24);
    m.writeUInt16LE(adB.length, 28);
    m.writeUInt32LE(ofset, 42);
    merkez.push(m, adB);
    ofset += 30 + adB.length + sikisik.length;
  }
  const merkezB = Buffer.concat(merkez);
  const son = Buffer.alloc(22);
  son.writeUInt32LE(0x06054b50, 0);
  son.writeUInt16LE(dosyalar.length, 8);
  son.writeUInt16LE(dosyalar.length, 10);
  son.writeUInt32LE(merkezB.length, 12);
  son.writeUInt32LE(ofset, 16);
  return Buffer.concat([...yerel, merkezB, son]);
}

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

module.exports = { xlsxYaz, sutunAdi };
