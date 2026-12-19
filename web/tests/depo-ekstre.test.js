// Depo ekstresi önizlemesi, adaylar ve şube kapsamındaki uyuşmazlık takibi.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { depoEkstreAyristir, karsilastir } = require('../server/depoEkstre');

test('depo ekstresi ayristirma: Turkce sayi, borc/alacak, belge no, tek tutar sutunu', () => {
  const r = depoEkstreAyristir('﻿Cari Hesap Ekstresi\nTarih;Belge No;Açıklama;Borç;Alacak;Bakiye\n03.10.2026;A-001;Fatura;1.234,50;;1.234,50\n05.10.2026;;Havale;;300,00;934,50\nToplam;;;1.234,50;300,00;\n');
  assert.equal(r.satirlar.length, 2);
  assert.deepEqual(r.satirlar[0], {
    tarih: '2026-10-03', belge_no: 'A-001', aciklama: 'Fatura', borc: 1234.5, alacak: 0,
    kaynak: { dosya_adi: null, satir_no: 3, ham_satir: '03.10.2026;A-001;Fatura;1.234,50;;1.234,50' }
  });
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
    { tarih: '2026-10-08', belge_no: null, aciklama: 'Havale', borc: 0, alacak: 500 }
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

test('eşleşme tekil ve çift yönlü olmalı, farklı belge numarası tutarla bağlanmamalı', () => {
  const r = depoEkstreAyristir('Tarih;Belge No;Borç;Alacak\n\n02.05.2025;;100;\n03.05.2025;E-2;60;\n04.05.2025;E-3;40;\n04.05.2025;E-3;40;\n05.05.2025;E-4;20;\n06.05.2025;E-4;20;');
  const f = (id, fatura_no, tarih, toplam) => ({ id, fatura_no, tarih, toplam, belge_tipi: 'alis' });
  const k = karsilastir(r.satirlar, [
    f(1, 'A-1', '2025-05-02', 100), f(2, 'A-2', '2025-05-03', 100),
    f(3, 'A-3', '2025-05-03', 60), f(4, 'E-3', '2025-05-04', 40),
    f(5, 'E-4', '2025-05-05', 20)
  ]);
  assert.deepEqual(k.eslesen, []);
  assert.deepEqual(k.belirsiz.map((x) => x.adaylar.map((a) => a.id)), [[1, 2], [5], [5]]);
  assert.deepEqual(k.sadece_ekstrede.map((s) => s.belge_no), ['E-2']);
  assert.deepEqual(k.sadece_bizde.map((s) => s.id), [3]);
  assert.deepEqual(k.mukerrer.map((g) => g.satirlar.map((s) => s.kaynak.satir_no)), [[5, 6]]);
  assert.equal(k.belirsiz[0].ekstre.kaynak.ham_satir, '02.05.2025;;100;');
  assert.equal(k.belirsiz[0].ekstre.kaynak.satir_no, 3);
});

test('çok satırlı açıklama özgün satırda kalır, eksik tutar ve biçimi çelişen numaralar kesinleşmez', () => {
  const icerik = 'Tarih;Belge No;Açıklama;Borç;Alacak\r\n02.05.2025;AB-12;"Deneme\r\naçıklama";40;\r\n03.05.2025;D-3;Deneme;bilinmiyor;45\r\n04.05.2025;D-4;Deneme;20;';
  const r = depoEkstreAyristir(icerik);
  assert.equal(r.atlanan, 1);
  assert.equal(r.satirlar[0].kaynak.ham_satir, '02.05.2025;AB-12;"Deneme\r\naçıklama";40;');
  assert.equal(r.satirlar[1].kaynak.satir_no, 5);
  const fatura = { id: 1, tarih: '2025-05-02', toplam: 40, fatura_no: 'A-B12' };
  const k = karsilastir(r.satirlar, [fatura]);
  assert.equal(k.kesin_eslesen.length, 0);
  assert.equal(k.belirsiz[0].adaylar[0].id, 1);
  const tekrar = karsilastir(r.satirlar, [{ ...fatura, fatura_no: 'AB-12' }, { ...fatura, id: 2, fatura_no: 'AB-12' }]);
  assert.equal(tekrar.kesin_eslesen.length, 0);
  assert.deepEqual(tekrar.mukerrer_bizde[0].faturalar.map((f) => f.id), [1, 2]);
  const tarihsiz = karsilastir(r.satirlar, [{ ...fatura, fatura_no: 'AB-12', tarih: null, kayit_gunu: '2025-05-02' }]);
  assert.equal(tarihsiz.kesin_eslesen.length, 0);
  assert.equal(tarihsiz.belirsiz[0].adaylar[0].tarih, null);
});

test('iade ve ödeme eksikleri yönleriyle ayrılır, açıklamasız alacak ödeme sayılmaz', () => {
  const { satirlar } = depoEkstreAyristir('Tarih;Belge No;Açıklama;Borç;Alacak\n01.05.2025;I-1;İade;;20\n02.05.2025;;Havale;;30\n03.05.2025;;;25;\n10.05.2025;;Havale;;35\n11.05.2025;;;;30');
  const k = karsilastir(satirlar, [
    { id: 1, tarih: '2025-05-04', fatura_no: 'I-2', toplam: 10, belge_turu: 'iade' }
  ], [
    { id: 2, tarih: '2025-05-02', toplam: 30 },
    { id: 3, tarih: '2025-05-11', toplam: 15 }
  ]);
  assert.deepEqual(k.eksik_iade.map((s) => s.eksik_taraf), ['sistem', 'ekstre']);
  assert.deepEqual(k.eksik_odeme.map((s) => s.eksik_taraf), ['sistem', 'ekstre']);
  assert.equal(k.kesin_eslesen[0].hareket.id, 2);
  assert.equal(k.belirsiz[0].ekstre.tarih, '2025-05-11');
});

test('önizleme aktif cari ödemeyi ve bağımsız iadeyi şube içinde bulur, geri alınan ödemeyi dışarıda bırakır', async () => {
  const s = await sunucuBaslat();
  try {
    const ad = 'Deneme Depo Cari';
    const tedarikci = Number(db.prepare('INSERT INTO tedarikciler (firma_adi) VALUES (?)').run(ad).lastInsertRowid);
    const yaz = db.prepare(`INSERT INTO tedarikci_hareketleri
      (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi, odeme_sekli, ters_odeme_id)
      VALUES (?, ?, 'odeme', ?, ?, '2025-06-02', ?, ?)`);
    const geriAlinan = Number(yaz.run(tedarikci, 1, 15, 'O-1', 'havale', null).lastInsertRowid);
    yaz.run(tedarikci, 1, -15, 'O-1', 'havale', geriAlinan);
    const odeme = Number(yaz.run(tedarikci, 1, 45, 'O-2', 'havale', null).lastInsertRowid);
    const iade = Number(yaz.run(tedarikci, 1, 10, 'I-1', 'iade', null).lastInsertRowid);
    const sube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Cari Şube')").run().lastInsertRowid);
    yaz.run(tedarikci, sube, 20, 'O-3', 'havale', null);
    const e = await girisliIstemci(s.base, 'eczaci');
    const icerik = 'Tarih;Belge No;Açıklama;Tutar\n02.06.2025;O-1;Havale;-15\n02.06.2025;O-2;Havale;-45\n02.06.2025;I-1;İade;-10\n02.06.2025;O-3;Havale;-20';
    const r = await e.post('/api/faturalar/ekstre-karsilastir', { tedarikci: ad, icerik });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.kesin_eslesen.map((x) => x.hareket.id), [odeme, iade]);
    assert.deepEqual(r.data.eksik_odeme.map((x) => x.ekstre.belge_no), ['O-1', 'O-3']);
    assert.deepEqual(r.data.eksik_iade, []);
  } finally {
    await s.kapat();
  }
});

test('6.000 / 6.030 TL farkı ve uyuşmazlık kaydı bakiyeyi değiştirmez, erişim şubeyle sınırlıdır', async () => {
  const { cariBakiye } = require('../server/cariDonem');
  const s = await sunucuBaslat();
  try {
    const ad = 'Deneme Depo 09';
    const tid = Number(db.prepare('INSERT INTO tedarikciler (firma_adi) VALUES (?)').run(ad).lastInsertRowid);
    db.prepare("INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_tarihi) VALUES (?, 1, 'fatura', 6000, '2025-05-02')").run(tid);
    const digerSube = Number(db.prepare("INSERT INTO subeler (ad) VALUES ('Deneme Şube 09')").run().lastInsertRowid);
    const ekle = (sube) => Number(db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam) VALUES (?, 'elle', 'onaylandi', ?, 'D-09', '2025-05-02', 6000)").run(sube, ad).lastInsertRowid);
    const faturaId = ekle(1);
    const digerFatura = ekle(digerSube);
    const e = await girisliIstemci(s.base, 'eczaci');
    const diger = await girisliIstemci(s.base, 'admin');
    const adminId = db.prepare("SELECT id FROM kullanicilar WHERE rol = 'admin'").get().id;
    db.prepare('UPDATE kullanicilar SET sube_id = ? WHERE id = ?').run(digerSube, adminId);
    const govde = { tedarikci: ad, dosya_adi: 'deneme.csv', icerik: 'Tarih;Belge No;Borç;Alacak\n02.05.2025;D-09;6.030,00;' };
    const k = await e.post('/api/faturalar/ekstre-karsilastir', govde);
    assert.equal(k.status, 200);
    const [fark] = k.data.farkli;
    assert.deepEqual([fark.fatura.id, fark.sistem_tutari, fark.ekstre_tutari, fark.fark], [faturaId, 6000, 6030, -30]);
    assert.equal(fark.aciklama, 'Depo ekstresinde 30 TL fazla borç görünüyor.');
    const yol = '/api/faturalar/ekstre-uyusmazliklari';
    assert.deepEqual((await e.get(yol)).data, []);
    assert.equal(cariBakiye(tid, 1), 6000);
    const kayit = { ...govde, anahtar: k.data.uyusmazliklar[0].anahtar, belge_fatura_id: faturaId, not: 'Deneme notu', belge_referansi: 'Deneme belge 09' };
    assert.equal((await e.post(yol, { ...kayit, belge_fatura_id: digerFatura })).status, 404);
    assert.equal((await e.post(yol, { ...kayit, sorumlu_id: adminId })).status, 404);
    assert.equal((await e.post(yol, { ...kayit, icerik: govde.icerik.replace('6.030', '6.031') })).status, 409);
    const kaydedilen = await e.post(yol, kayit);
    assert.equal(kaydedilen.status, 201, JSON.stringify(kaydedilen.data));
    assert.equal(kaydedilen.data.durum, 'incelenecek');
    assert.equal(kaydedilen.data.belge_fatura_id, faturaId);
    assert.ok(kaydedilen.data.sorumlu_id > 0);
    assert.ok(kaydedilen.data.olusturma);
    assert.equal(kaydedilen.data.kanit.ekstre.kaynak.ham_satir, '02.05.2025;D-09;6.030,00;');
    assert.equal((await e.post(yol, kayit)).data.id, kaydedilen.data.id);
    const tekilYol = yol + '/' + kaydedilen.data.id;
    assert.deepEqual((await diger.get(yol)).data, []);
    assert.equal((await diger.put(tekilYol, { durum: 'cozuldu', revizyon: 1 })).status, 404);
    const g = await e.put(tekilYol, { durum: 'yanit_bekleniyor', revizyon: 1, not: 'Deneme güncellemesi' });
    assert.equal(g.status, 200);
    assert.equal(g.data.durum, 'yanit_bekleniyor');
    assert.equal(g.data.belge_referansi, 'Deneme belge 09');
    const eski = await e.put(tekilYol, { durum: 'cozuldu', revizyon: 1 });
    assert.equal(eski.status, 409);
    assert.equal(eski.data.guncel_revizyon, 2);
    assert.equal((await e.get(yol)).data.length, 1);
    assert.equal(cariBakiye(tid, 1), 6000);
    const { ayarOku, ayarYaz } = require('../server/db');
    const eskiSeri = ayarOku('katalog_seri');
    try {
      // JSON yedeği geri yüklendiğinde şube, kullanıcı ve fatura kimlikleri yeniden kullanılabilir.
      ayarYaz('katalog_seri', 'deneme-yedek-katalog');
      assert.deepEqual((await e.get(yol)).data, []);
      assert.equal((await e.put(tekilYol, { durum: 'cozuldu', revizyon: 2 })).status, 404);
    } finally {
      ayarYaz('katalog_seri', eskiSeri);
    }
  } finally {
    db.prepare("UPDATE kullanicilar SET sube_id = 1 WHERE rol = 'admin'").run();
    await s.kapat();
  }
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

test('uzun belge numarası kesilerek farklı bir faturaya bağlanmaz', () => {
  const no = 'D'.repeat(60);
  const { satirlar } = depoEkstreAyristir(`Tarih;Belge No;Tutar\n02.06.2025;${no}7;100`);
  assert.equal(satirlar[0].belge_no, no + '7');
  const k = karsilastir(satirlar, [{ id: 1, tarih: '2025-06-02', fatura_no: no, toplam: 100 }]);
  assert.deepEqual(k.kesin_eslesen, []);
  assert.equal(k.sadece_ekstrede[0].belge_no, no + '7');
});

test('bakiye işlem tutarı olarak okunmaz, taşan tutar atlanır', () => {
  const bakiye = depoEkstreAyristir('Tarih;Bakiye Tutarı\n02.06.2025;100');
  assert.ok(bakiye.hata);
  const { satirlar, atlanan } = depoEkstreAyristir(`Tarih;Tutar\n02.06.2025;1${'0'.repeat(307)}\n03.06.2025;100`);
  assert.equal(atlanan, 1);
  assert.deepEqual(satirlar.map((x) => x.borc), [100]);
});

test('onaysız fatura önizlemede kalır ve kesin mutabakata girmez', () => {
  const { satirlar } = depoEkstreAyristir('Tarih;Belge No;Tutar\n02.06.2025;D-1;100');
  const f = { id: 1, tarih: '2025-06-02', fatura_no: 'D-1', toplam: 100, durum: 'okundu' };
  const k = karsilastir(satirlar, [f]);
  assert.deepEqual(k.kesin_eslesen, []);
  assert.equal(k.belirsiz[0].neden, 'onay_bekliyor');
  assert.equal(k.eslesen[0].fatura.id, 1);
  assert.equal(karsilastir(satirlar, [{ ...f, durum: 'onaylandi' }]).kesin_eslesen[0].fatura.id, 1);
});

test('aynı gün ve tutardaki referanssız havaleler mükerrer diye düşülmez', () => {
  const { satirlar } = depoEkstreAyristir('Tarih;Açıklama;Tutar\n02.06.2025;Havale;-100\n02.06.2025;Havale;-100');
  const k = karsilastir(satirlar, [], [{ id: 1, tarih: '2025-06-02', toplam: 100 }]);
  assert.deepEqual(k.mukerrer, []);
  assert.deepEqual(k.kesin_eslesen, []);
  assert.equal(k.belirsiz.length, 2);
  assert.deepEqual(k.odeme, { adet: 2, toplam: 200 });
});

test('satır sınırını aşan ve açıkça dövizli ekstreler kısmi TL karşılaştırmasına girmez', () => {
  const irsaliye = 'Tarih;Belge No;Tutar\n02.06.2025;D-1;100\n';
  assert.ok(depoEkstreAyristir(irsaliye + '03.06.2025;D-2;100\n'.repeat(5000)).hata);
  assert.ok(depoEkstreAyristir('Tarih;Belge No;Tutar;Para Birimi\n02.06.2025;D-1;100;TRY\n03.06.2025;D-2;100;USD').hata);
  const { depoEkstreTablolardan } = require('../server/depoEkstre');
  const tablo = { basliklar: ['Tarih', 'Tutar'], satirlar: [['45810', 100]] };
  assert.ok(depoEkstreTablolardan([{ ...tablo, kesildi: true }]).hata);
  assert.equal(depoEkstreTablolardan([tablo]).satirlar.length, 1);
});

test('Excel 1904 takvimi kaynak seri değerini korur ve doğru güne eşleşir', async () => {
  const { xlsxYaz } = require('../server/xlsxYaz');
  const { zipDosyalari, dosyaOku } = require('../server/xlsxOku');
  const { zip } = require('../server/zipYaz');
  const sayfa = [{ ad: 'Ekstre', satirlar: [['Tarih', 'Belge No', 'Tutar'], [44348.75, 'X-1904', 100]] }];
  const orijinal = xlsxYaz(sayfa);
  const dizin = zipDosyalari(orijinal);
  const icerik = zip([...dizin.keys()].map((ad) => {
    const xml = dosyaOku(orijinal, dizin, ad);
    return { ad, veri: ad === 'xl/workbook.xml' ? xml.replace('<sheets>', '<workbookPr date1904="1"/><sheets>') : xml };
  }));
  const s = await sunucuBaslat();
  try {
    db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, fatura_no, tarih, toplam) VALUES (1, 'elle', 'onaylandi', 'Deneme Depo 1904', 'X-1904', '2025-06-02', 100)").run();
    const e = await girisliIstemci(s.base, 'eczaci');
    const r = await e.post('/api/faturalar/ekstre-karsilastir', {
      tedarikci: 'Deneme Depo 1904', dosya_adi: 'deneme-1904.xlsx', dosya_base64: Buffer.from(icerik).toString('base64')
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.donem.bas, '2025-06-02');
    assert.equal(r.data.kesin_eslesen[0].ekstre.kaynak.hucreler[0], '44348.75');
  } finally {
    await s.kapat();
  }
});

test('Excel ekstre: .xlsx dosyasi (tarih Excel sayisi, tutar sayi) okunur; bozuk dosya ve alanlar 400', async () => {
  const { xlsxYaz } = require('../server/xlsxYaz');
  const { excelTarihi, depoEkstreTablolardan } = require('../server/depoEkstre');
  assert.equal(excelTarihi(45810), '2025-06-02');
  assert.equal(excelTarihi(45810.999999999), '2025-06-02');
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
    assert.deepEqual(r.data.eslesen[0].ekstre.kaynak, {
      tablo: 'ekstre.xlsx › Ekstre', tablo_satir_no: 1, hucreler: ['45810', 'XL-1', 'Satış', '1520.75', null]
    });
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
