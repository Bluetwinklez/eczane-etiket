// Banka mutabakati: ekstre ayristirma (bicimler), ice aktarma (tekrar yuklemede cift kayit yok),
// adaylar (POS gunu komisyonlu, tedarikci odemesi, gider), otomatik eslestirme, elle eslestirme, aciklama, geri alma.
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const { yerelGun } = require('../server/zaman');
const { ekstreAyristir, sayiCoz, tarihCoz } = require('../server/bankaEkstre');

test('ekstre ayristirma: sayi, tarih, ayirac ve borc/alacak sutunlari', () => {
  assert.equal(sayiCoz('1.234,56'), 1234.56);
  assert.equal(sayiCoz('-1,234.56'), -1234.56);
  assert.equal(sayiCoz('(50,00)'), -50);
  assert.equal(sayiCoz('12,50-'), -12.5);
  assert.equal(sayiCoz('7.000', 'tr'), 7000);
  assert.equal(sayiCoz('abc'), null);
  assert.equal(tarihCoz('05.12.2026'), '2026-12-05');
  assert.equal(tarihCoz('2026-12-05 10:00'), '2026-12-05');
  assert.equal(tarihCoz('31.02.2026'), null);
  const a = ekstreAyristir('Hesap özeti\nİşlem Tarihi;Açıklama;Tutar;Bakiye\n05.12.2026;POS;1.250,40;10.000,00\n06/12/2026;"EFT; DEPO";-3.000,00;7.000\nToplam;;;\n');
  assert.deepEqual(a.satirlar.map((s) => [s.tarih, s.aciklama, s.tutar, s.bakiye]), [['2026-12-05', 'POS', 1250.4, 10000], ['2026-12-06', 'EFT; DEPO', -3000, 7000]]);
  assert.equal(a.atlanan, 1);
  const b = ekstreAyristir('TARİH,AÇIKLAMA,BORÇ,ALACAK\n2026-12-01,Kira,5000.00,\n2026-12-02,Havale,,120.50\n');
  assert.deepEqual(b.satirlar.map((s) => s.tutar), [-5000, 120.5]);
  assert.match(ekstreAyristir('a;b;c\n1;2;3').hata, /Başlık/);
});

test('banka mutabakati: ice aktarma, otomatik ve elle eslestirme', async () => {
  const s = await sunucuBaslat();
  try {
    const admin = await girisliIstemci(s.base, 'admin');
    const kasiyer = await girisliIstemci(s.base, 'kasiyer');
    assert.equal((await kasiyer.get('/api/banka/hesaplar')).status, 403);
    assert.equal((await admin.post('/api/banka/hesaplar', { ad: 'X', iban: 'TR12' })).status, 400);
    const hesap = (await admin.post('/api/banka/hesaplar', { ad: 'Ana hesap', iban: 'TR33 0006 1005 1978 6457 8413 26' })).data;
    assert.equal(hesap.iban, 'TR330006100519786457841326');

    // Programdaki kayitlar: bugunun kart satisi, gider, tedarikci odemesi
    const gun = yerelGun();
    const kart = (await admin.post('/api/satislar', { kalemler: [{ ilac_id: 1, adet: 2 }], odeme_tipi: 'kredi_karti' })).data;
    assert.ok(kart.id, JSON.stringify(kart));
    const kasa = (await admin.get(`/api/muhasebe/kasa?baslangic=${gun}&bitis=${gun}`)).data.find((r) => r.tarih === gun);
    const gider = (await admin.post('/api/giderler', { kategori: 'kira', tutar: 4321.5, tarih: gun, aciklama: 'Aralık kirası' })).data;
    assert.ok(gider.id, JSON.stringify(gider));
    const ted = db.prepare('SELECT id FROM tedarikciler LIMIT 1').get();
    assert.ok(ted, 'demo tedarikci var');
    const odeme = (await admin.post(`/api/tedarikciler/${ted.id}/hareketler`, { tip: 'odeme', tutar: 987.65, odeme_sekli: 'havale', belge_tarihi: gun })).data;
    assert.ok(odeme.hareket.id, JSON.stringify(odeme));

    const tl = (n) => n.toFixed(2).replace('.', ',');
    const komisyonlu = Math.round(kasa.kart * 0.98 * 100) / 100;
    const [y, a, g] = gun.split('-');
    const ekstre = ['Tarih;Açıklama;Tutar;Bakiye',
      `${g}.${a}.${y};KİRA ÖDEMESİ;-${tl(4321.5)};`,
      `${g}.${a}.${y};EFT DEPO;-${tl(987.65)};`,
      `${g}.${a}.${y};POS ÜYE İŞYERİ;${tl(komisyonlu)};`,
      `${g}.${a}.${y};HESAP İŞLETİM ÜCRETİ;-${tl(12.5)};100,00`].join('\n');
    const yukle = (await admin.post(`/api/banka/hesaplar/${hesap.id}/ekstre`, { icerik: ekstre })).data;
    assert.equal(yukle.eklenen, 4);
    assert.equal(yukle.otomatik_eslesen, 2, 'kira ve tedarikci odemesi kesin eslesir; komisyonlu POS ve masraf eslesmez');
    // Ayni dosya tekrar: yeni kayit yok
    const tekrar = (await admin.post(`/api/banka/hesaplar/${hesap.id}/ekstre`, { icerik: ekstre })).data;
    assert.equal(tekrar.eklenen, 0);
    assert.equal(tekrar.mevcut, 4);

    let liste = (await admin.get(`/api/banka/hesaplar/${hesap.id}/hareketler`)).data;
    assert.equal(liste.ozet.bekleyen, 2);
    assert.equal(liste.ozet.son_bakiye, 100);
    const pos = liste.hareketler.find((h) => h.aciklama === 'POS ÜYE İŞYERİ');
    const masraf = liste.hareketler.find((h) => h.aciklama === 'HESAP İŞLETİM ÜCRETİ');
    assert.equal(liste.hareketler.find((h) => h.aciklama === 'KİRA ÖDEMESİ').eslesme_tip, 'gider');

    // POS: komisyon farkli aday
    const adaylar = (await admin.get(`/api/banka/hareketler/${pos.id}/adaylar`)).data;
    const posAday = adaylar.find((x) => x.tip === 'pos' && x.ref === gun);
    assert.ok(posAday, JSON.stringify(adaylar));
    assert.equal(posAday.kesin, false);
    assert.equal(posAday.fark, Math.round((komisyonlu - kasa.kart) * 100) / 100);
    assert.equal((await admin.post(`/api/banka/hareketler/${pos.id}/eslestir`, { tip: 'gider', ref: gider.id })).status, 400, 'tutari tutmayan kayit eslestirilemez');
    const es = (await admin.post(`/api/banka/hareketler/${pos.id}/eslestir`, { tip: 'pos', ref: gun })).data;
    assert.equal(es.durum, 'eslesti');
    assert.match(es.eslesme_notu, /fark/);
    assert.equal((await admin.post(`/api/banka/hareketler/${pos.id}/eslestir`, { tip: 'pos', ref: gun })).status, 409);

    // Masraf: aciklama ile kapatilir; bos aciklama olmaz
    assert.equal((await admin.post(`/api/banka/hareketler/${masraf.id}/acikla`, { not: ' ' })).status, 400);
    assert.equal((await admin.post(`/api/banka/hareketler/${masraf.id}/acikla`, { not: 'Banka masrafı' })).data.durum, 'aciklandi');
    liste = (await admin.get(`/api/banka/hesaplar/${hesap.id}/hareketler?durum=bekliyor`)).data;
    assert.equal(liste.hareketler.length, 0);

    // Geri al: hareket bekliyor'a doner, kayit yeniden aday olur
    await admin.post(`/api/banka/hareketler/${pos.id}/geri-al`, {});
    assert.ok((await admin.get(`/api/banka/hareketler/${pos.id}/adaylar`)).data.some((x) => x.tip === 'pos'));
    // Kapatilmis hareket silinemez, bekleyen silinir
    const kira = liste.hareketler.find((h) => h.aciklama === 'KİRA ÖDEMESİ') || db.prepare("SELECT id FROM banka_hareketleri WHERE aciklama = 'KİRA ÖDEMESİ'").get();
    assert.equal((await admin.del(`/api/banka/hareketler/${kira.id}`)).status, 409);
    assert.equal((await admin.del(`/api/banka/hareketler/${pos.id}`)).status, 200);
  } finally {
    await s.kapat();
  }
});
