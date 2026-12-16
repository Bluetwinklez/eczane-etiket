// Depo ekstresi karsilastirmasi: fatura no ile, yoksa tutar + tarihle eslesir; sistemde olmayan, tutari farkli
// ve ekstrede olmayan faturalar ayrilir; belge numarasiz alacak satiri odeme sayilir; bozuk girdi 400.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { depoEkstreAyristir, karsilastir } = require('../server/depoEkstre');

test('depo ekstresi ayristirma: Turkce sayi, borc/alacak, belge no, tek tutar sutunu', () => {
  const r = depoEkstreAyristir('﻿Cari Hesap Ekstresi\nTarih;Belge No;Açıklama;Borç;Alacak;Bakiye\n03.10.2026;A-001;Fatura;1.234,50;;1.234,50\n05.10.2026;;Havale;;300,00;934,50\nToplam;;;1.234,50;300,00;\n');
  assert.equal(r.satirlar.length, 2);
  assert.deepEqual(r.satirlar[0], { tarih: '2026-10-03', belge_no: 'A-001', aciklama: 'Fatura', borc: 1234.5, alacak: 0 });
  assert.equal(r.satirlar[1].alacak, 300);
  assert.equal(r.atlanan, 1, 'toplam satiri atlanir');
  const t = depoEkstreAyristir('Tarih,Fatura No,Tutar\n2026-10-03,B1,100.00\n2026-10-04,B2,-40.00\n');
  assert.deepEqual(t.satirlar.map((x) => [x.borc, x.alacak]), [[100, 0], [0, 40]]);
  assert.ok(depoEkstreAyristir('sadece;metin\nx;y').hata);
  assert.ok(depoEkstreAyristir('').hata);
});

test('karsilastir: no ile, tutar+tarihle eslesme; farkli, eksik ve fazla faturalar; odeme', () => {
  const ekstre = [
    { tarih: '2026-10-03', belge_no: 'dep 2026-001', borc: 100, alacak: 0 },
    { tarih: '2026-10-04', belge_no: null, borc: 50, alacak: 0 },
    { tarih: '2026-10-05', belge_no: 'X9', borc: 70, alacak: 0 },
    { tarih: '2026-10-06', belge_no: 'DEP2026002', borc: 200, alacak: 0 },
    { tarih: '2026-10-07', belge_no: 'IAD1', borc: 0, alacak: 30 },
    { tarih: '2026-10-08', belge_no: null, borc: 0, alacak: 500 }
  ];
  const faturalar = [
    { id: 1, fatura_no: 'DEP2026001', tarih: '2026-10-03', toplam: 100, belge_tipi: 'alis' },
    { id: 2, fatura_no: null, tarih: '2026-10-05', toplam: 50, belge_tipi: 'alis' },
    { id: 3, fatura_no: 'DEP2026002', tarih: '2026-10-06', toplam: 190, belge_tipi: 'alis' },
    { id: 4, fatura_no: 'IAD1', tarih: '2026-10-07', toplam: 30, belge_tipi: 'iade' },
    { id: 5, fatura_no: 'YOK1', tarih: '2026-10-09', toplam: 80, belge_tipi: 'alis' }
  ];
  const k = karsilastir(ekstre, faturalar);
  assert.deepEqual(k.eslesen.map((e) => e.fatura.id).sort(), [1, 2, 3, 4]);
  assert.deepEqual(k.farkli.map((e) => [e.fatura.id, e.fark]), [[3, -10]]);
  assert.deepEqual(k.sadece_ekstrede.map((s) => s.belge_no), ['X9']);
  assert.deepEqual(k.sadece_bizde.map((f) => f.id), [5]);
  assert.deepEqual(k.odeme, { adet: 1, toplam: 500 });
});

test('POST /api/faturalar/ekstre-karsilastir: secilen tedarikcinin faturalariyla, bozuk girdi 400', async () => {
  const s = await sunucuBaslat();
  try {
    const ekle = (ted, no, tarih, toplam, durum = 'okundu') => db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam) VALUES (1, 'elle', ?, ?, ?, ?, ?)").run(durum, ted, no, tarih, toplam);
    ekle('Ekstre Deposu', 'E-1', '2025-05-02', 100);
    ekle('Ekstre Deposu', 'E-2', '2025-05-10', 60);
    ekle('Ekstre Deposu', 'E-3', '2025-05-11', 10, 'hata'); // okunamayan sayilmaz
    ekle('Baska Depo', 'E-9', '2025-05-02', 999);
    const e = await girisliIstemci(s.base, 'eczaci');
    const icerik = 'Tarih;Fatura No;Borç;Alacak\n02.05.2025;E-1;100,00;\n12.05.2025;E-7;45,00;\n';
    const r = await e.post('/api/faturalar/ekstre-karsilastir', { tedarikci: 'Ekstre Deposu', icerik });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.eslesen.map((x) => x.fatura.fatura_no), ['E-1']);
    assert.deepEqual(r.data.sadece_ekstrede.map((x) => x.belge_no), ['E-7']);
    assert.deepEqual(r.data.sadece_bizde.map((x) => x.fatura_no), ['E-2']);
    for (const govde of [{ tedarikci: '', icerik }, { tedarikci: ['x'], icerik }, { tedarikci: 'Ekstre Deposu', icerik: '' }, { tedarikci: 'Ekstre Deposu', icerik: { a: 1 } }, { tedarikci: 'Ekstre Deposu', icerik: 'baslik yok\n1;2' }]) {
      assert.equal((await e.post('/api/faturalar/ekstre-karsilastir', govde)).status, 400, JSON.stringify(govde).slice(0, 60));
    }
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    assert.equal((await kasiyer.post('/api/faturalar/ekstre-karsilastir', { tedarikci: 'Ekstre Deposu', icerik })).status, 403);
  } finally {
    await s.kapat();
  }
});

test('POST /api/faturalar/elle: ekstreden gelen ust bilgilerle dolu acilir; bozuk deger 400, ayni fatura 409', async () => {
  const s = await sunucuBaslat();
  try {
    const e = await girisliIstemci(s.base, 'eczaci');
    assert.equal((await e.post('/api/faturalar/elle', {})).status, 201, 'bos acilis eskisi gibi');
    const r = await e.post('/api/faturalar/elle', { tedarikci_ad: 'Ekstre Deposu', fatura_no: 'E-77', tarih: '2025-05-12', toplam: 45.5, belge_tipi: 'alis' });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const f = db.prepare('SELECT tedarikci_ad, fatura_no, tarih, toplam, belge_tipi, durum, kaynak FROM faturalar WHERE id = ?').get(r.data.id);
    assert.deepEqual({ ...f }, { tedarikci_ad: 'Ekstre Deposu', fatura_no: 'E-77', tarih: '2025-05-12', toplam: 45.5, belge_tipi: 'alis', durum: 'bekliyor', kaynak: 'elle' });
    const tekrar = await e.post('/api/faturalar/elle', { tedarikci_ad: 'Ekstre Deposu', fatura_no: 'E-77' });
    assert.equal(tekrar.status, 409);
    assert.equal(tekrar.data.kod, 'mukerrer');
    for (const kotu of [
      { tarih: '2025-02-30' }, { tarih: '12.05.2025' }, { toplam: -1 }, { toplam: 0 }, { toplam: '45' }, { toplam: 1e12 },
      { belge_tipi: 'IADE' }, { tedarikci_ad: { a: 1 } }, { fatura_no: ['x'] }, { fatura_no: 'x'.repeat(61) }, { tedarikci_ad: true }
    ]) {
      assert.equal((await e.post('/api/faturalar/elle', kotu)).status, 400, JSON.stringify(kotu));
    }
  } finally {
    await s.kapat();
  }
});

test('Excel ekstre: .xlsx dosyasi (tarih Excel sayisi, tutar sayi) okunur; bozuk dosya ve alanlar 400', async () => {
  const { xlsxYaz } = require('../server/xlsxYaz');
  const { excelTarihi, depoEkstreTablolardan } = require('../server/depoEkstre');
  assert.equal(excelTarihi(45810), '2025-06-02');
  assert.equal(excelTarihi(5), null, 'makul olmayan sayi tarih sayilmaz');
  assert.equal(excelTarihi('45810'), null);
  assert.deepEqual(depoEkstreTablolardan([{ basliklar: ['x', 'y', 'z'], satirlar: [[1, 2, 3]] }]).hata?.slice(0, 15), 'Başlık satırı b');

  const s = await sunucuBaslat();
  try {
    const ekle = (no, tarih, toplam) => db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam) VALUES (1, 'elle', 'okundu', 'Excel Deposu', ?, ?, ?)").run(no, tarih, toplam);
    ekle('XL-1', '2025-06-02', 1520.75);
    ekle('XL-2', '2025-06-20', 60);
    const e = await girisliIstemci(s.base, 'eczaci');
    const xlsx = xlsxYaz([{ ad: 'Ekstre', satirlar: [
      ['Tarih', 'Evrak No', 'Açıklama', 'Borç', 'Alacak'],
      [45810, 'XL-1', 'Satış', 1520.75, null],
      [45812, 'XL-9', 'Satış', 99.9, null],
      [45813, null, 'Havale', null, 500]
    ] }]);
    const gonder = (govde) => e.post('/api/faturalar/ekstre-karsilastir', { tedarikci: 'Excel Deposu', ...govde });
    const r = await gonder({ dosya_base64: Buffer.from(xlsx).toString('base64'), dosya_adi: 'ekstre.xlsx' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.eslesen.map((x) => x.fatura.fatura_no), ['XL-1']);
    assert.deepEqual(r.data.sadece_ekstrede.map((x) => x.belge_no), ['XL-9']);
    assert.equal(r.data.odeme.toplam, 500);

    const kotuler = [
      { dosya_base64: '', dosya_adi: 'a.xlsx' }, { dosya_base64: 123, dosya_adi: 'a.xlsx' }, { dosya_base64: ['x'], dosya_adi: 'a.xlsx' },
      { dosya_base64: '%%%%', dosya_adi: 'a.xlsx' }, { dosya_base64: 'AAAA', dosya_adi: '' }, { dosya_base64: 'AAAA', dosya_adi: { a: 1 } },
      { dosya_base64: 'AAAA', dosya_adi: 'a'.repeat(300) },
      { dosya_base64: Buffer.from('bu bir excel degil').toString('base64'), dosya_adi: 'a.xlsx' },
      { dosya_base64: Buffer.from(xlsxYaz([{ ad: 'S', satirlar: [['a', 'b', 'c'], [1, 2, 3]] }])).toString('base64'), dosya_adi: 'baslik-yok.xlsx' }
    ];
    for (const k of kotuler) assert.equal((await gonder(k)).status, 400, JSON.stringify(k).slice(0, 60));
  } finally {
    await s.kapat();
  }
});
