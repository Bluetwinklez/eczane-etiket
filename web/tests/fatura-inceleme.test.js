// Paket 26: Ekstre inceleme, uyuşmazlık takibi, gönderimsiz mesaj taslağı ve tekil gider/belge bağlantısı
const test = require('node:test');
const assert = require('node:assert/strict');
const { sunucuBaslat, girisliIstemci } = require('./helpers');
const { db } = require('../server/db');
const FaturalarView = require('../public/js/views/faturalar.js');

test('ekstre kaynak satırı ve gönderimsiz mesaj taslağı 6.000/6.030 farkını doğru biçimlendirir', () => {
  const kaynakCsv = { dosya_adi: 'ekstre.csv', satir_no: 4, ham_satir: '10.10.2026;F-6000;Satış;6.030,00;' };
  const kaynakXlsx = { tablo: 'Ekstre', tablo_satir_no: 2, hucreler: ['10.10.2026', 'F-6000', 'Satış', 6030] };
  assert.equal(FaturalarView.ekstreKaynakMetni(kaynakCsv), 'ekstre.csv · Satır 4: 10.10.2026;F-6000;Satış;6.030,00;');
  assert.equal(FaturalarView.ekstreKaynakMetni(kaynakXlsx), 'Tablo Ekstre · Satır 2: 10.10.2026 | F-6000 | Satış | 6030');

  const taslak = FaturalarView.ekstreMesajTaslagoHazirla({
    tedarikci: 'Deneme Depo A',
    kategori: 'farkli',
    kanit: {
      ekstre: { tarih: '2026-10-10', belge_no: 'F-6000', borc: 6030, alacak: 0, kaynak: kaynakCsv },
      fatura: { id: 12, fatura_no: 'F-6000', tarih: '2026-10-10', toplam: 6000 },
      sistem_tutari: 6000,
      ekstre_tutari: 6030,
      fark: -30,
      aciklama: 'Depo ekstresinde 30 TL fazla borç görünüyor.'
    },
    durum: 'depoya_bildirilecek',
    not: 'Fatura nüshası kontrol edildi.'
  });

  assert.match(taslak, /Deneme Depo A/);
  assert.match(taslak, /F-6000/);
  assert.match(taslak, /6\.000,00 TL/);
  assert.match(taslak, /6\.030,00 TL/);
  assert.match(taslak, /Depo ekstresinde 30 TL fazla borç görünüyor\./);
  assert.match(taslak, /Satır 4/);
  assert.match(taslak, /Depoya bildirilecek/);
  assert.match(taslak, /Fatura nüshası kontrol edildi\./);

  // Belge türü rozetleri (6 tür + fiyat farkı yönü)
  assert.match(FaturalarView.belgeRozeti('fiyat_farki', 'borc_artiran'), /Borç artıran/);
  assert.match(FaturalarView.belgeRozeti('fiyat_farki', 'borc_azaltan'), /Borç azaltan/);
  assert.match(FaturalarView.belgeRozeti('genel_gider'), /Genel gider/);
  assert.match(FaturalarView.belgeRozeti('hizmet'), /Hizmet/);
  assert.match(FaturalarView.belgeRozeti('irsaliye'), /İrsaliye/);
});

test('TEST 7: 6.000/6.030 farkı gösterilir, iş durumu kaydedilir ve tedarikçi borcu değişmez', async () => {
  const s = await sunucuBaslat();
  try {
    const c = await girisliIstemci(s.base);
    const ad = 'Deneme Depo 6000';
    const tedId = Number(db.prepare('INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES (?, ?)').run(ad, '1234567890').lastInsertRowid);
    db.prepare("INSERT INTO tedarikci_hareketleri (tedarikci_id, sube_id, tip, tutar, belge_no, belge_tarihi) VALUES (?, 1, 'fatura', 6000, 'F-6000', '2026-10-10')").run(tedId);
    const fatId = Number(
      db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, toplam, para_birimi, belge_tipi, belge_turu) VALUES (1, 'elle', 'onaylandi', ?, '1234567890', 'F-6000', '2026-10-10', 6000, 'TRY', 'alis', 'alis')")
        .run(ad).lastInsertRowid
    );

    const borcOnce = (await c.get('/api/tedarikciler')).body.find((t) => t.id === tedId).bakiye;
    assert.equal(borcOnce, 6000);

    const govde = {
      tedarikci: ad,
      dosya_adi: 'deneme-ekstre.csv',
      icerik: 'Tarih;Belge No;Açıklama;Borç;Alacak\n10.10.2026;F-6000;Satış Faturası;6.030,00;\n'
    };
    const onizleme = await c.post('/api/faturalar/ekstre-karsilastir', govde);
    assert.equal(onizleme.status, 200);
    assert.equal(onizleme.body.farkli.length, 1);
    assert.equal(onizleme.body.farkli[0].sistem_tutari, 6000);
    assert.equal(onizleme.body.farkli[0].ekstre_tutari, 6030);
    assert.equal(onizleme.body.farkli[0].fark, -30);
    assert.equal(onizleme.body.farkli[0].aciklama, 'Depo ekstresinde 30 TL fazla borç görünüyor.');
    assert.equal(onizleme.body.farkli[0].ekstre.kaynak.satir_no, 2);

    const anahtar = onizleme.body.uyusmazliklar[0].anahtar;
    const kayit = await c.post('/api/faturalar/ekstre-uyusmazliklari', {
      ...govde,
      anahtar,
      durum: 'depoya_bildirilecek',
      not: '30 TL fark için depo aranacak',
      belge_fatura_id: fatId,
      belge_referansi: 'F-6000'
    });
    assert.equal(kayit.status, 201);
    assert.equal(kayit.body.durum, 'depoya_bildirilecek');
    assert.equal(kayit.body.belge_fatura_id, fatId);

    const guncel = await c.put(`/api/faturalar/ekstre-uyusmazliklari/${kayit.body.id}`, {
      durum: 'yanit_bekleniyor',
      not: 'Depoya taslak iletildi',
      revizyon: kayit.body.revizyon
    });
    assert.equal(guncel.status, 200);
    assert.equal(guncel.body.durum, 'yanit_bekleniyor');
    assert.equal(guncel.body.revizyon, 2);

    const liste = await c.get('/api/faturalar/ekstre-uyusmazliklari');
    assert.equal(liste.status, 200);
    const kayitlar = Array.isArray(liste.body) ? liste.body : liste.body.kayitlar;
    assert.ok(kayitlar.some((x) => x.id === kayit.body.id && x.durum === 'yanit_bekleniyor'));

    // Ekstre karşılaştırması ve uyuşmazlık takibi tedarikçi borcunu DEĞİŞTİRMEZ
    const borcSonra = (await c.get('/api/tedarikciler')).body.find((t) => t.id === tedId).bakiye;
    assert.equal(borcSonra, borcOnce);
  } finally {
    await s.kapat();
  }
});

test('aynı gideri ikinci kez bağlama ve mal alışını gidere bağlama reddedilir', async () => {
  const s = await sunucuBaslat();
  try {
    const c = await girisliIstemci(s.base);
    const kiraFatId = Number(
      db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, toplam, para_birimi, belge_tipi, belge_turu, notlar) VALUES (1, 'elle', 'onaylandi', 'Deneme Kira A.Ş.', '9876543210', 'KIRA-2026-10', '2026-10-05', 25000, 'TRY', 'alis', 'genel_gider', 'İşyeri kirası')")
        .run().lastInsertRowid
    );
    const alisFatId = Number(
      db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, toplam, para_birimi, belge_tipi, belge_turu) VALUES (1, 'elle', 'onaylandi', 'Deneme Ecza Deposu', '1112223334', 'ALIS-10', '2026-10-06', 4500, 'TRY', 'alis', 'alis')")
        .run().lastInsertRowid
    );

    const oneri = await c.get(`/api/giderler/fatura-onerisi/${kiraFatId}`);
    assert.equal(oneri.status, 200);
    assert.equal(oneri.body.baglanabilir, true);
    assert.equal(oneri.body.oneri.alt_kategori, 'kira');
    assert.equal(oneri.body.bagli_gider, null);

    // İlk bağlantı 201 oluşturur
    const ilk = await c.post('/api/giderler/faturadan', { fatura_id: kiraFatId, alt_kategori: 'kira', gider_tipi: 'sabit' });
    assert.equal(ilk.status, 201);
    assert.equal(ilk.body.gider.kaynak_fatura_id, kiraFatId);

    // İkinci kez faturadan bağlama yeni gider oluşturmaz (tekil bağlantı)
    const ikinci = await c.post('/api/giderler/faturadan', { fatura_id: kiraFatId, alt_kategori: 'kira', gider_tipi: 'sabit' });
    assert.equal(ikinci.status, 200);
    assert.equal(ikinci.body.tekrar, true);
    assert.equal(ikinci.body.gider.id, ilk.body.gider.id);

    // Aynı VKN + belge no ile elle ikinci gider girişi 409 ayni_belge ile reddedilir
    const elleTekrar = await c.post('/api/giderler', {
      alt_kategori: 'kira',
      gider_tipi: 'sabit',
      tutar: 25000,
      tarih: '2026-10-05',
      belge_vkn: '9876543210',
      belge_no: 'kira-2026-10'
    });
    assert.equal(elleTekrar.status, 409);
    assert.equal(elleTekrar.body.kod, 'ayni_belge');

    // Mal alışı faturasını işletme giderine bağlama 409 cifte_sayim ile reddedilir
    const alisGider = await c.post('/api/giderler/faturadan', { fatura_id: alisFatId, alt_kategori: 'diger' });
    assert.equal(alisGider.status, 409);
    assert.equal(alisGider.body.kod, 'cifte_sayim');

    // Faturaya bağlı giderin tutarı değiştirilemez, açıklaması değiştirilebilir
    const tutarDegis = await c.put(`/api/giderler/${ilk.body.gider.id}`, {
      kategori: 'kira',
      alt_kategori: 'kira',
      gider_tipi: 'sabit',
      tutar: 26000,
      tarih: '2026-10-05'
    });
    assert.equal(tutarDegis.status, 409);
    assert.equal(tutarDegis.body.kod, 'faturaya_bagli');
  } finally {
    await s.kapat();
  }
});

test('iade ve fiyat farkı kaynağı/yönü düzenlenebilir ve ters kayıtla düzeltilebilir', async () => {
  const s = await sunucuBaslat();
  try {
    const c = await girisliIstemci(s.base);
    const tedId = Number(db.prepare("INSERT INTO tedarikciler (firma_adi, vergi_no) VALUES ('Deneme Depo FF', '5556667778')").run().lastInsertRowid);
    const kaynakId = Number(
      db.prepare("INSERT INTO faturalar (sube_id, kaynak, durum, tedarikci_ad, tedarikci_vkn, fatura_no, tarih, toplam, para_birimi, belge_tipi, belge_turu) VALUES (1, 'elle', 'onaylandi', 'Deneme Depo FF', '5556667778', 'AL-1', '2026-10-01', 1000, 'TRY', 'alis', 'alis')")
        .run().lastInsertRowid
    );
    const ffOlus = await c.post('/api/faturalar/elle', {
      tedarikci_ad: 'Deneme Depo FF',
      tedarikci_vkn: '5556667778',
      fatura_no: 'FF-AZALT-1',
      tarih: '2026-10-02',
      toplam: 110,
      belge_turu: 'fiyat_farki',
      fiyat_farki_yonu: 'borc_azaltan',
      kaynak_fatura_id: kaynakId
    });
    assert.equal(ffOlus.status, 201);
    const ffDetay = await c.get(`/api/faturalar/${ffOlus.body.id}`);
    assert.equal(ffDetay.body.belge_turu, 'fiyat_farki');
    assert.equal(ffDetay.body.fiyat_farki_yonu, 'borc_azaltan');
    assert.equal(ffDetay.body.kaynak_fatura_id, kaynakId);

    const cari = await c.post(`/api/faturalar/${ffOlus.body.id}/tedarikci-hesabina-isle`, {
      tedarikci_id: tedId,
      revizyon: ffDetay.body.revizyon
    });
    assert.equal(cari.status, 201);

    const ffSonra = await c.get(`/api/faturalar/${ffOlus.body.id}`);
    const ters = await c.post(`/api/faturalar/${ffOlus.body.id}/ters-islem`, {
      gerekce: 'Hatalı fiyat farkı kaydı',
      revizyon: ffSonra.body.revizyon
    });
    assert.equal(ters.status, 201);
  } finally {
    await s.kapat();
  }
});
