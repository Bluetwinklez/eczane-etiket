const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { bosDiskDbOlustur } = require('./hiz-fiksturu');
const { utsListesiCoz, utsKiyasla } = require('../server/utsStokKiyas');
const { db } = require('../server/db');

const GS = '\x1d';
const kod = (gtin, { seri, lot, skt = '290131' }) => `01${gtin.padStart(14, '0')}${seri ? '21' + seri + GS : ''}17${skt}${lot ? '10' + lot : ''}`;
const CIHAZ = '8691234500017';
const CIHAZ2 = '8691234500024';

test('ÜTS dosyasında sütunlar başlıktan bulunur; tanınmayan, belirsiz ya da eksik dosya nedeni yazılarak reddedilir', () => {
  const coz = (...satirlar) => utsListesiCoz(satirlar.join('\n'));
  const iyi = coz('Stok Raporu;;;;', 'Ürün Numarası;Lot/Parti No;Seri No;Stok Adedi;Son Kullanma Tarihi',
    `0${CIHAZ};L1;;12;31.01.2029`, `${CIHAZ2};L2;S1;;05/2028`, `${CIHAZ2};L2;S1;1;05/2028`, `${CIHAZ2};L3;;0;`, 'HIBC+A123;L9;;1;');
  assert.deepEqual(iyi, { gtin_disi: 1, kayitlar: [
    { gtin: CIHAZ, seri_no: null, parti_no: 'L1', adet: 12, skt: '2029-01-31' },
    { gtin: CIHAZ2, seri_no: 'S1', parti_no: 'L2', adet: 1, skt: '2028-05' }
  ] });
  assert.equal(coz('UNO,LNO,SNO,ADT', `${CIHAZ},L1,S9,1`).kayitlar[0].seri_no, 'S9');
  // "S. No" tek başına sıra numarasıdır, seri sayılmaz
  assert.match(coz('Sıra No;S.No;Ürün No;Adet', `1;1;${CIHAZ};3`).hata, /Eksik: Seri numarası ya da Lot numarası/);
  for (const [satirlar, beklenen] of [
    [['Kod;Miktar', 'x;1'], /Eksik: Ürün numarası/],
    [['Ürün No;Lot No', `${CIHAZ};L1`], /Eksik: Adet/],
    [['Ürün No;Lot No;Adet;Kalan Adet', `${CIHAZ};L1;5;3`], /"Adet" için birden fazla sütun var: Adet, Kalan Adet/],
    [['Ürün No;Lot No;Adet', `${CIHAZ};L1;1.000`], /1 geçersiz kayıt.*1\. kayıt: adet okunamadı \(1\.000\)/],
    [['Ürün No;Lot No;Adet', `${CIHAZ};;1`], /seri ve lot numarası boş/],
    [['Ürün No;Lot No;Adet', `${CIHAZ};L1;`], /adet boş/],
    [['Ürün No;Seri No;Adet', `${CIHAZ};S1;2`], /adet 1 olmalı/],
    [['Ürün No;Lot No;Adet', '8,69123E+12;L1;1'], /Excel’de bozulmuş/],
    [['Ürün No;Lot No;Adet;SKT', `${CIHAZ};L1;1;31.02.2029`], /son kullanma tarihi okunamadı/],
    [['Ürün No;Lot No;Adet'], /stokta kayıt yok/], [[''], /boş/], [['PK\x03\x04abc'], /CSV olarak kaydedip/]
  ]) assert.match(coz(...satirlar).hata, beklenen);
});

test('kıyas önce seriyle, serisi olmayan yanda lot ve adetle eşleşir; SKT yalnız iki yanda da varsa karşılaştırılır', () => {
  const k = (gtin, seri_no, parti_no, adet = 1, skt = '2029-01-31') => ({ gtin, seri_no, parti_no, adet, skt });
  const s = utsKiyasla(
    [k('1', 'A', 'L1'), k('1', 'B', 'L1'), k('2', null, 'L2', 3), k('3', 'C', 'L3'), k('3', 'D', 'L3'), k('4', null, 'L4', 2, '2028-05-31'), k('5', null, null, 4, null), k('6', null, 'L6', 1, null)],
    [k('1', 'A', 'L1', 1, null), k('1', 'Z', 'L1'), k('2', null, 'L2', 5), k('3', null, 'L3', 2), k('4', null, 'L4', 1, '2028-05'), k('4', null, 'L4', 1, '2027-05'), k('5', null, 'L5', 4), k('6', null, 'L6')],
    (g) => 'Ürün ' + g);
  const ozet = (l) => l.map((x) => [x.gtin, x.seri_no, x.parti_no, x.sayilan, x.uts_adet]);
  assert.deepEqual(ozet(s.eslesen), [['1', 'A', 'L1', 1, 1], ['3', null, 'L3', 2, 2], ['6', null, 'L6', 1, 1]]);
  assert.deepEqual(ozet(s.sayimda_var), [['1', 'B', 'L1', 1, 0]]);
  assert.deepEqual(ozet(s.uts_var), [['1', 'Z', 'L1', 0, 1], ['5', null, 'L5', 0, 4]]);
  assert.equal(s.uts_var[1].lotsuz, 4, 'aynı üründen lotsuz sayılan kutu belirtilir');
  assert.deepEqual(ozet(s.adet_farkli), [['2', null, 'L2', 3, 5]]);
  assert.deepEqual(s.skt_farkli.map((x) => [x.gtin, x.skt, x.uts_skt]), [['4', '2028-05-31', '2027-05, 2028-05']]);
  assert.deepEqual(ozet(s.lot_okunmadi), [['5', null, null, 4, null]]);
});

test('sayım ÜTS dosyasıyla karşılaştırılır; cihaz İTS, ilaç ÜTS eksiği görünmez, şube ve rol korunur', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    const ekle = db.prepare("INSERT INTO ilaclar (ad, barkod, urun_tipi, alis_fiyati, satis_fiyati) VALUES (?, ?, 'medikal', 10, 15) RETURNING id");
    const cihaz = ekle.get('=Deneme Cihaz', CIHAZ).id;
    ekle.get('Deneme Cihaz 2', CIHAZ2);
    const sayim = (await eczaci.post('/api/sayimlar', { tur: 'karekod' })).data;
    const url = '/api/sayimlar/' + sayim.id;
    const r = await eczaci.post(`/api/raf-sayim/${sayim.id}/okumalar`, {
      bolum: { istemci_id: randomUUID(), ad: 'Cihaz dolabı', durum: 'acik' },
      okumalar: [kod(CIHAZ, { lot: 'L1' }), kod(CIHAZ, { lot: 'L1' }), CIHAZ, kod(CIHAZ2, { seri: 'S1', lot: 'L2' }), kod(CIHAZ2, { seri: 'S2', lot: 'L2' }),
        kod('8699504010012', { seri: 'I1', lot: 'P1' }), kod('8690000000009', { seri: 'Y1' })].map((ham) => ({ id: randomUUID(), ham }))
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual({ ...db.prepare('SELECT parti_no, skt FROM sayim_barkod_okumalari WHERE sayim_id = ? ORDER BY id LIMIT 1').get(sayim.id) }, { parti_no: 'L1', skt: '2029-01-31' });

    const metin = `Ürün No;Seri No;Lot No;Adet;SKT\n${CIHAZ};;L1;3;31.01.2029\n${CIHAZ2};S1;L2;1;28.02.2029\n${CIHAZ2};S3;L2;1;31.01.2029`;
    assert.equal((await kasiyer.post(url + '/uts-karsilastir', { metin })).status, 403);
    assert.equal((await eczaci.get(url + '/uts-karsilastir')).status, 404);
    assert.match((await eczaci.post(url + '/uts-karsilastir', { metin: 'Ad;Adet\nx;1' })).data.error, /Eksik: Ürün numarası/);
    const f = await eczaci.post(url + '/uts-karsilastir', { metin });
    assert.equal(f.status, 200, JSON.stringify(f.data));
    assert.deepEqual(f.data.adet_farkli.map((k) => [k.ilac_adi, k.parti_no, k.sayilan, k.uts_adet]), [['=Deneme Cihaz', 'L1', 2, 3]]);
    assert.deepEqual(f.data.skt_farkli.map((k) => [k.seri_no, k.skt, k.uts_skt]), [['S1', '2029-01-31', '2029-02-28']]);
    assert.deepEqual(f.data.sayimda_var.map((k) => k.seri_no), ['S2'], 'ilaç listede yok');
    assert.deepEqual(f.data.uts_var.map((k) => k.seri_no), ['S3']);
    assert.deepEqual(f.data.lot_okunmadi.map((k) => [k.gtin, k.sayilan]), [[CIHAZ, 1]]);
    assert.equal(f.data.bilinmeyen, 1, 'katalogda olmayan kutu için tahmin yapılmaz');

    const its = (await eczaci.post(url + '/its-karsilastir', { metin: 'GTIN;Seri No\n8699504010012;I2' })).data;
    assert.deepEqual([its.rafta_var.map((k) => k.seri_no), its.tibbi_cihaz], [['I1', 'Y1'], 2]);

    // Seri numarası olmayan cihazın karekoddaki SKT'si SKT raporunda da kullanılır
    const skt = (await eczaci.get(`/api/raf-sayim/${sayim.id}/skt-raporu`)).data.satirlar.filter((k) => k.ilac_id === cihaz);
    assert.deepEqual(skt.map((k) => [k.parti, k.skt, k.adet]).sort(), [['-', null, 1], ['L1', '2029-01-31', 2]]);

    // Elle eklenen adedin lotu bilinmez; dosya yeniden yüklenmeden güncel sayımla kıyaslanır
    assert.equal((await eczaci.put(url + '/kalemler', { ilac_id: cihaz, sayilan: 2, arti: true })).status, 200);
    assert.equal((await eczaci.get(url + '/uts-karsilastir')).data.lot_okunmadi[0].sayilan, 3);
    const csv = await (await fetch(s.base + url + '/uts-karsilastir?format=csv', { headers: { Cookie: eczaci.cerez() } })).text();
    assert.match(csv, /Adet farklı;'=Deneme Cihaz;8691234500017;;L1;2;3/);
    const ayrinti = (await eczaci.get(url + '?limit=1')).data;
    assert.deepEqual([ayrinti.uts_listesi_var, ayrinti.uts_stok_listesi], [true, undefined]);
    assert.equal(db.prepare('SELECT COUNT(*) AS n FROM uts_bildirimleri').get().n, 0);

    const ikinci = Number(db.prepare("INSERT INTO subeler(ad) VALUES ('İkinci şube')").run().lastInsertRowid);
    db.prepare("UPDATE kullanicilar SET sube_id = ? WHERE rol = 'eczaci'").run(ikinci);
    assert.equal((await eczaci.get(url + '/uts-karsilastir')).status, 404);
    assert.equal((await eczaci.post(url + '/uts-karsilastir', { metin })).status, 404);
    const iptal = await admin.post(url + '/iptal', { gerekce: 'Deneme' });
    assert.deepEqual([iptal.status, 'uts_stok_listesi' in iptal.data], [200, false]);
    assert.equal((await admin.post(url + '/uts-karsilastir', { metin })).status, 400);
  } finally {
    await s.kapat();
  }
});

test('şema 40: eski veritabanına ÜTS ve lot sütunları eklenir, sayım okumaları korunur', () => {
  const { dbYolu, temizle } = bosDiskDbOlustur('eczam-uts-sema-');
  const ac = () => execFileSync(process.execPath, ['--no-warnings=ExperimentalWarning', '-e', "require('./server/db').baseDb.close()"],
    { cwd: path.join(__dirname, '..'), env: { ...process.env, ECZANEM_DB_PATH: dbYolu, ECZANEM_SAAT_FARKI: '3' } });
  try {
    ac();
    let vt = new DatabaseSync(dbYolu);
    vt.exec(`ALTER TABLE sayimlar DROP COLUMN uts_stok_listesi;
      ALTER TABLE sayim_barkod_okumalari DROP COLUMN parti_no; ALTER TABLE sayim_barkod_okumalari DROP COLUMN skt;
      INSERT INTO sayimlar (id, sube_id, kullanici_id, tur) VALUES (900, 1, 1, 'karekod');
      INSERT INTO sayim_barkod_okumalari (sayim_id, okuma_id, barkod) VALUES (900, 'eski-okuma', '${CIHAZ}');
      PRAGMA user_version = 39;`);
    vt.close();
    ac();
    vt = new DatabaseSync(dbYolu);
    try {
      assert.ok(vt.prepare('PRAGMA user_version').get().user_version >= 40);
      assert.deepEqual({ ...vt.prepare("SELECT barkod, parti_no, skt FROM sayim_barkod_okumalari WHERE okuma_id = 'eski-okuma'").get() }, { barkod: CIHAZ, parti_no: null, skt: null });
      assert.equal(vt.prepare('SELECT uts_stok_listesi AS u FROM sayimlar WHERE id = 900').get().u, null);
    } finally { vt.close(); }
  } finally { temizle(); }
});

test('lotun yalnız harf büyüklüğü farklıysa eşleşir; dosyada iki yazım da varsa ayrı kalır', () => {
  const k = (parti_no, adet, gtin = '1') => ({ gtin, seri_no: null, parti_no, adet, skt: null });
  const kiyas = (raf, uts) => {
    const s = utsKiyasla(raf, uts, () => 'Ürün');
    return Object.fromEntries(Object.entries(s).filter(([, l]) => l.length).map(([alan, l]) => [alan, l.map((x) => [x.parti_no, x.sayilan, x.uts_adet])]));
  };
  assert.deepEqual(kiyas([k('LA1', 2)], [k('la1', 2)]), { eslesen: [['LA1', 2, 2]] });
  for (const yazim of ['lıi7', 'LIİ7', 'lii7', 'LII7']) assert.deepEqual(kiyas([k('LIi7', 2)], [k(yazim, 2)]), { eslesen: [['LIi7', 2, 2]] }, yazim);
  assert.deepEqual(kiyas([k('LA', 2)], [k('la', 5), k('LA', 2)]), { eslesen: [['LA', 2, 2]], uts_var: [['la', 0, 5]] });
  assert.deepEqual(kiyas([k('La', 2)], [k('la', 5), k('LA', 2)]), { sayimda_var: [['La', 2, 0]], uts_var: [['la', 0, 5], ['LA', 0, 2]] });
  assert.deepEqual(kiyas([k('la', 1), k('LA', 1)], [k('LA', 2)]), { sayimda_var: [['la', 1, 0]], adet_farkli: [['LA', 1, 2]] });
  assert.deepEqual(kiyas([k('la', 1, '1')], [k('LA', 1, '2')]), { sayimda_var: [['la', 1, 0]], uts_var: [['LA', 0, 1]] }, 'başka ürünün lotu eşleşmez');
});

test('adedi elle yazılan cihaz ÜTS ile ürün toplamından karşılaştırılır; lot eşleşti denmez, adet iki kez sayılmaz', async () => {
  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const barkodlar = ['8691234500116', '8691234500123', '8691234500130', '8691234500147', '8691234500154', '8691234500161'];
    const idler = barkodlar.map((b, i) => db.prepare("INSERT INTO ilaclar (ad, barkod, urun_tipi, alis_fiyati, satis_fiyati) VALUES (?, ?, 'medikal', 10, 15) RETURNING id").get('Elle Cihaz ' + i, b).id);
    const [tam, eksik, karisik, kismi, utsYok, serili] = barkodlar;
    const sayim = (await eczaci.post('/api/sayimlar', { tur: 'karekod' })).data;
    const url = '/api/sayimlar/' + sayim.id;
    const okut = async (...kodlar) => assert.equal((await eczaci.post(`/api/raf-sayim/${sayim.id}/okumalar`, {
      bolum: { istemci_id: randomUUID(), ad: 'Dolap ' + randomUUID().slice(0, 4), durum: 'acik' }, okumalar: kodlar.map((ham) => ({ id: randomUUID(), ham })) })).status, 200);
    await okut(kod(karisik, { lot: 'L1' }), kod(karisik, { lot: 'L1' }), kod(kismi, { lot: 'L1' }));
    const yaz = async (i, sayilan, arti) => assert.equal((await eczaci.put(url + '/kalemler', { ilac_id: idler[i], sayilan, arti })).status, 200);
    await yaz(0, 10); await yaz(1, 10); await yaz(2, 5, true); await yaz(3, 1, true); await yaz(4, 4); await yaz(5, 2);
    const metin = ['Ürün No;Seri No;Lot No;Adet;SKT', `${tam};;LB;10;31.01.2029`, `${eksik};;LB;5;`, `${eksik};;LC;7;`, `${karisik};;L1;2;`, `${karisik};;L2;5;`,
      `${kismi};;L1;2;`, `${serili};S1;;1;`, `${serili};S2;;1;`].join('\n');
    const r = await eczaci.post(url + '/uts-karsilastir', { metin });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const ozet = (l) => l.map((x) => [x.gtin, x.parti_no, x.sayilan, x.uts_adet, Boolean(x.urun_duzeyi)]).sort();
    assert.deepEqual(ozet(r.data.eslesen), [[tam, null, 10, 10, true], [karisik, 'L1', 2, 2, false], [karisik, null, 5, 5, true], [serili, null, 2, 2, true]].sort());
    assert.deepEqual(ozet(r.data.adet_farkli), [[eksik, null, 10, 12, true], [kismi, 'L1', 1, 2, false]]);
    assert.deepEqual(ozet(r.data.uts_var), []);
    // Okunan lotun eksiği elle yazılan adetle kapatılmaz; ürün toplamı bilgi olarak yazılır
    assert.deepEqual(r.data.lot_okunmadi.map((x) => [x.gtin, x.sayilan, x.uts_adet, x.urun_sayilan, x.urun_uts]).sort(), [[kismi, 1, null, 2, 2], [utsYok, 4, null, 4, 0]]);
    const gruplar = [...new Set(['eslesen', 'adet_farkli', 'skt_farkli', 'sayimda_var', 'uts_var', 'lot_okunmadi'].flatMap((a) => r.data[a]))];
    assert.deepEqual([gruplar.reduce((t, x) => t + x.sayilan, 0), gruplar.reduce((t, x) => t + (x.uts_adet || 0), 0)], [10 + 10 + 7 + 2 + 4 + 2, 10 + 12 + 7 + 2 + 2], 'her kutu bir kez geçer');
    assert.deepEqual([r.data.eslesen.find((x) => x.gtin === tam).uts_lot, r.data.eslesen.find((x) => x.gtin === tam).skt], ['LB', null]);

    const csv = await (await fetch(s.base + url + '/uts-karsilastir?format=csv', { headers: { Cookie: eczaci.cerez() } })).text();
    assert.match(csv, new RegExp(`Eşleşen;Elle Cihaz 0;${tam};;;10;10;;2029-01-31;Lot okunmadı, yalnız ürün toplamı karşılaştırıldı`));
    assert.match(csv, new RegExp(`Eşleşen;Elle Cihaz 2;${karisik};;L1;2;2;2029-01-31;;\\r?\\n`));
    assert.match(csv, /Lot numarası okunmadı;Elle Cihaz 3;.*Ürün toplamı: sayılan 2, ÜTS 2/);

    // Sonuç raporu aynı rakamı aynı notla verir
    const { xlsxOku } = require('../server/xlsxOku');
    const rapor = await fetch(`${s.base}/api/raf-sayim/${sayim.id}/sonuc-raporu?format=xlsx`, { headers: { Cookie: eczaci.cerez() } });
    assert.equal(rapor.status, 200);
    const xlsx = JSON.stringify(await xlsxOku(Buffer.from(await rapor.arrayBuffer())));
    assert.match(xlsx, /lotu okunmayan/);
    assert.match(xlsx, /Lot okunmadı, yalnız ürün toplamı karşılaştırıldı/);
  } finally {
    await s.kapat();
  }
});
