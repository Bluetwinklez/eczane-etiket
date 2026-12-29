const path = require('path');

// pdfkit yalnızca PDF üretilirken yüklenir. CSV işçisi bu modülü hafif açar.
let PDFDocument;
const pdfSinifi = () => (PDFDocument ??= require('pdfkit'));

const VARSAYILAN_CSV_PARCA_SATIRI = 500;

// Excel formulu gibi baslayan hucre (bastaki bosluk ve tirnak da atlanir); sayilar formul sayilmaz
const formulGibi = (text) => /^[\s"']*[=+\-@\t\r]/.test(text) && !/^[+-]?\d+([.,]\d+)?$/.test(text);
// csvHucre'nin formule karsi ekledigi kesme isaretini geri alir (kendi ciktimiz ice aktarilirken)
const formulKorumasiniKaldir = (text) => (text.startsWith("'") && formulGibi(text.slice(1)) ? text.slice(1) : text);

// ayracKoru: hucredeki noktali virgul tirnak icinde korunur (kendi ice aktarmamizin okudugu dosyalar). Digerlerinde virgule
// cevrilir: depo ve kurum programlari tirnakli hucreyi okumayabilir
function csvHucre(value, ayracKoru = false) {
  let text = value == null ? '' : String(value);
  if (!ayracKoru) text = text.replace(/;/g, ',');
  // Excel formul enjeksiyonu: =, +, -, @ ile baslayan METIN hucreleri formul olarak calismasin
  // (sayilar ve negatif tutarlar oldugu gibi kalir)
  // Bastaki bosluk ve tirnak da atlanir: "=1+1" gibi tirnakli deger de formul sayilmasin
  if (typeof value === 'string' && formulGibi(text)) text = "'" + text;
  return /[;"\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function csvSatir(row, columns, ayracKoru = false) {
  return columns.map((c) => csvHucre(row[c.alan], ayracKoru)).join(';');
}

function toCsv(rows, columns) {
  const header = columns.map((c) => c.baslik).join(';');
  const lines = rows.map((row) => csvSatir(row, columns));
  return [header, ...lines].join('\n');
}

// Satirlari bellekte tek dev diziye biriktirmeden parca parca UTF-8 tamponlarina cevirir
function* csvParcalari(satirlar, columns, { bom = true, parcaSatiri = VARSAYILAN_CSV_PARCA_SATIRI, ayracKoru = false } = {}) {
  const limit = Math.max(1, Number(parcaSatiri) || VARSAYILAN_CSV_PARCA_SATIRI);
  let parca = [(bom ? '\uFEFF' : '') + columns.map((c) => c.baslik).join(';')];
  let ilkParca = true;
  for (const row of satirlar) {
    parca.push(csvSatir(row, columns, ayracKoru));
    if (parca.length >= limit) {
      yield Buffer.from((ilkParca ? '' : '\n') + parca.join('\n'), 'utf8');
      parca = [];
      ilkParca = false;
    }
  }
  if (parca.length) {
    yield Buffer.from((ilkParca ? '' : '\n') + parca.join('\n'), 'utf8');
  }
}

function csvTamponu(satirlar, columns, secenekler) {
  return Buffer.concat([...csvParcalari(satirlar, columns, secenekler)]);
}

function sendCsv(res, filename, rows, columns) {
  const csv = toCsv(rows, columns);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send('﻿' + csv);
}

// PDF'ler DejaVu Sans ile yazilir: standart Helvetica'da ş, ğ, ı, İ harfleri yoktur.
const FONT_NORMAL = path.join(__dirname, 'fonts', 'DejaVuSans.ttf');
const FONT_KALIN = path.join(__dirname, 'fonts', 'DejaVuSans-Bold.ttf');

function a4Pdf() {
  const Pdf = pdfSinifi();
  const doc = new Pdf({ margin: 40, size: 'A4' });
  doc.registerFont('govde', FONT_NORMAL);
  doc.registerFont('kalin', FONT_KALIN);
  return doc;
}

function tabloPdf(title, rows, columns) {
  const doc = a4Pdf();
  const sol = doc.page.margins.left;
  const genislik = doc.page.width - sol - doc.page.margins.right;
  const colWidth = genislik / columns.length;
  const altSinir = () => doc.page.height - doc.page.margins.bottom;

  doc.font('kalin').fontSize(16).fillColor('#000').text(title, { align: 'left' });
  doc.moveDown(0.3);
  doc.font('govde').fontSize(9).fillColor('#555').text(`Oluşturma tarihi: ${new Date().toLocaleString('tr-TR')}`);
  doc.moveDown(0.8);

  // Her satirin yuksekligi en uzun hucreye gore hesaplanir; boylece alt satira
  // kayan metin bir sonraki satirin ustune binmez.
  const satirYuksekligi = (degerler, font, boyut) => {
    doc.font(font).fontSize(boyut);
    return Math.max(...degerler.map((d) => doc.heightOfString(d, { width: colWidth - 4 }))) + 6;
  };
  const satirYaz = (degerler, font, boyut, y) => {
    doc.font(font).fontSize(boyut).fillColor('#000');
    degerler.forEach((d, i) => doc.text(d, sol + i * colWidth, y + 3, { width: colWidth - 4 }));
  };
  const basliklar = columns.map((c) => c.baslik);
  const baslikYaz = (y) => {
    const h = satirYuksekligi(basliklar, 'kalin', 9.5);
    doc.save().rect(sol, y, genislik, h).fill('#eef0e6').restore();
    satirYaz(basliklar, 'kalin', 9.5, y);
    return y + h;
  };

  let y = baslikYaz(doc.y);
  rows.forEach((row) => {
    const degerler = columns.map((c) => (row[c.alan] == null ? '' : String(row[c.alan])));
    const h = satirYuksekligi(degerler, 'govde', 9);
    if (y + h > altSinir()) {
      doc.addPage();
      y = baslikYaz(doc.page.margins.top);
    }
    satirYaz(degerler, 'govde', 9, y);
    y += h;
    doc.save().moveTo(sol, y).lineTo(sol + genislik, y).lineWidth(0.5).strokeColor('#dddddd').stroke().restore();
  });
  if (!rows.length) doc.font('govde').fontSize(10).fillColor('#555').text('Kayıt bulunamadı', sol, y + 8);

  return doc;
}

function sendPdf(res, filename, title, rows, columns) {
  pdfIndir(res, filename, tabloPdf(title, rows, columns));
}

function pdfIndir(res, filename, doc) {
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  doc.pipe(res);
  doc.end();
}

function rafKarekodCizimi(kod) {
  const { QRCodeWriter, BarcodeFormat } = require('../public/mobil/vendor/zxing.min.js');
  // ZXing dört modül beyaz kenarı matrise dahil eder.
  const matris = new QRCodeWriter().encode(kod, BarcodeFormat.QR_CODE, 0, 0, null);
  const boyut = matris.getWidth();
  const parcalar = [];
  for (let y = 0; y < boyut; y++) {
    for (let x = 0; x < boyut;) {
      const bas = x;
      while (x < boyut && matris.get(x, y)) x++;
      if (bas < x) parcalar.push(`M${bas} ${y}h${x - bas}v1H${bas}z`);
      else x++;
    }
  }
  return { boyut, yol: parcalar.join('') };
}

function rafEtiketiPdfIndir(res, etiketler, sutun) {
  const doc = a4Pdf();
  const { left, right, top, bottom } = doc.page.margins;
  const aralik = 4;
  const genislik = (doc.page.width - left - right - aralik * (sutun - 1)) / sutun;
  const yukseklik = 165;
  const qrOlcusu = 77;
  const satirSayisi = Math.floor((doc.page.height - top - bottom + aralik) / (yukseklik + aralik));
  const sayfada = satirSayisi * sutun;
  etiketler.forEach(({ ad, kod }, i) => {
    const sira = i % sayfada;
    if (i > 0 && sira === 0) doc.addPage();
    const x = left + (sira % sutun) * (genislik + aralik);
    const y = top + Math.floor(sira / sutun) * (yukseklik + aralik);
    const qr = rafKarekodCizimi(kod);
    doc.save().lineWidth(0.5).dash(2).rect(x, y, genislik, yukseklik).stroke('#666').restore();
    doc.save().translate(x + (genislik - qrOlcusu) / 2, y + 5).scale(qrOlcusu / qr.boyut);
    doc.path(qr.yol).fill('#000').restore();
    const metinGenisligi = genislik - 10;
    const metinYuksekligi = yukseklik - 92;
    doc.font('kalin').fontSize(10).fillColor('#111');
    if (doc.heightOfString(ad, { width: metinGenisligi }) > metinYuksekligi) doc.fontSize(8);
    doc.text(ad, x + 5, y + 87, { align: 'center', width: metinGenisligi, height: metinYuksekligi, ellipsis: true });
  });
  pdfIndir(res, 'raf-etiketleri.pdf', doc);
}

function pdfOlustur(title, rows, columns) {
  const doc = tabloPdf(title, rows, columns);
  return new Promise((resolve, reject) => {
    const parcalar = [];
    doc.on('data', (p) => parcalar.push(p));
    doc.on('error', reject);
    doc.on('end', () => resolve(Buffer.concat(parcalar)));
    doc.end();
  });
}

// Akis olarak PDF (ornegin dogrudan yanita yazmak icin); belge sonlandirilmis dondurulur
function pdfAkisi(title, rows, columns) {
  const doc = tabloPdf(title, rows, columns);
  doc.end();
  return doc;
}

module.exports = { formulKorumasiniKaldir, toCsv, csvParcalari, csvTamponu, sendCsv, sendPdf, pdfOlustur, pdfAkisi, rafKarekodCizimi, rafEtiketiPdfIndir };
