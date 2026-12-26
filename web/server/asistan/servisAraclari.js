// Ekranların servis işlevlerini çağıran yazma araçları. Kural, dönem kilidi, revizyon ve sınırlar serviste kalır.
// Önizleme aynı servisi geri alınan bir işlemde çalıştırır; karttaki "eski → yeni" gerçek sonuçtan okunur.
// Burada olmayan işlem yoktur: şifre, kullanıcı, yetki, yedek, güncelleme, işlem kaydı ve dış gönderim için araç yazılmaz.
const { db } = require('../db');
const { islemde } = require('./islem');
const { yerelGun } = require('../zaman');
const { partiDokumu } = require('../partiler');
const { fark, tarih, para, olaganDisi, adetUyarisi } = require('./yazanAraclar');

const rota = (ad) => require(`../routes/${ad}`).servis;
const evetHayir = (x) => (x ? 'Evet' : 'Hayır');
const ONCELIK = { dusuk: 'Düşük', orta: 'Orta', yuksek: 'Yüksek' };
const GOREV_DURUMU = { bekliyor: 'Bekliyor', tamamlandi: 'Tamamlandı' };
const GIDER = { kira: 'Kira', fatura: 'Fatura', maas: 'Maaş', vergi: 'Vergi', tedarik: 'Tedarik', diger: 'Diğer' };
const ODEME = { nakit: 'Nakit', kredi_karti: 'Kart', havale: 'Havale / EFT' };

function servisAraclari({ yaz, sema, metin, adet, kimlik, hata, YONETIM, TUMU }) {
  const secim = (description, tablo) => ({ type: 'string', enum: Object.keys(tablo), description });
  const tutar = (description, enCok = 1e9) => ({ type: 'number', exclusiveMinimum: 0, maximum: enCok, description });
  const gun = (description) => metin(`${description} (YYYY-AA-GG)`, 10);
  const urunId = kimlik('Ürün numarası');

  function servisli({ kod, veri }) {
    if (kod >= 400) hata([400, 403, 404, 409].includes(kod) ? kod : 409, veri?.error || 'İşlem yapılamadı');
    return veri;
  }

  // geriNo: geri alınan asistan işleminin numarası; yalnız partileri eski hâline döndüren stok düzeltmesi kullanır.
  // hazirla(user, girdi, geriNo) → { id, hedef, oku(sonuc), cagri(), uyari?, uyarilar? }; etiketler: { alan: [Etiket, biçim] }
  function servis(ad, baslik, aciklama, roller, girdiSemasi, sayfa, etiketler, hazirla, { kucuk = false, kisisel, acik, geri } = {}) {
    const satirlar = (once, sonra) => Object.entries(etiketler).flatMap(([alan, [etiket, bicim = (x) => x]]) => {
      const [eski, yeni] = [once?.[alan], sonra?.[alan]].map((x) => (x == null || x === '' ? null : bicim(x)));
      return eski === yeni ? [] : [fark(etiket, eski, yeni)];
    });
    return {
      ...yaz(ad, baslik, aciklama, roller, girdiSemasi, ({ user, geriNo }, girdi) => {
        const is = hazirla(user, girdi, geriNo);
        const once = is.oku ? is.oku() : null;
        let sonuc;
        const sonra = islemde(() => {
          sonuc = servisli(is.cagri());
          return is.sonra ? is.sonra(sonuc) : is.oku(sonuc);
        }, { dene: true });
        const degisen = satirlar(once, sonra);
        if (!degisen.length) hata(409, 'Kayıtta değişecek bir şey yok.');
        return { id: is.id, hedef: is.hedef, fark: degisen, surum: is.surum ?? once, girdi,
          uyari: typeof is.uyari === 'function' ? is.uyari(once, sonra, sonuc) : is.uyari };
      }, ({ user, geriNo }, { girdi }) => servisli(hazirla(user, girdi, geriNo).cagri())),
      sayfa, pencereyeOzel: true, kucuk, kisisel, acik,
      geri: geri && ((plan, sonuc) => geri(plan, sonuc))
    };
  }

  const bul = (sql, params, mesaj) => db.prepare(sql).get(...params) || hata(404, mesaj);
  const subeKaydi = (tablo, id, user, mesaj) => bul(`SELECT * FROM ${tablo} WHERE id = ? AND sube_id = ?`, [id, user.sube_id], mesaj);
  const urunAdi = (id) => bul('SELECT ad FROM ilaclar WHERE id = ?', [id], 'Ürün bulunamadı').ad;
  const stokOku = (id, user) => db.prepare('SELECT stok FROM ilac_stok WHERE ilac_id = ? AND sube_id = ?').get(id, user.sube_id)?.stok ?? 0;
  const satir = (sql, ...params) => () => db.prepare(sql).get(...params) ?? null;
  const tekSube = (user) => {
    if (db.prepare('SELECT 1 FROM subeler WHERE id <> ? LIMIT 1').get(user.sube_id)) {
      hata(403, 'Ortak ürün kataloğu birden fazla şubeyi etkilediği için asistanla düzenlenemez.');
    }
  };
  // Yalnız değişen alan geri yazılır; tek satırlık değişiklikte eski değer bellidir.
  const eskiyeDon = (ad, idAlani) => ({ id, surum, girdi }) => {
    const alanlar = Object.keys(girdi).filter((a) => a !== idAlani);
    return alanlar.every((a) => surum[a] != null) ? { ad, girdi: { [idAlani]: id, ...Object.fromEntries(alanlar.map((a) => [a, surum[a]])) } } : null;
  };

  const stokuGeriAl = (user, ilacId, geriNo) => {
    const { parti } = JSON.parse(bul('SELECT geri FROM asistan_islemleri WHERE id = ? AND sube_id = ?', [geriNo, user.sube_id], 'İşlem bulunamadı').geri);
    // Parti dökümü tutulmadan önce yapılmış düzeltme: hangi partinin değiştiği bilinmez.
    if (!parti) hata(409, 'Bu düzeltmede hangi partinin değiştiği kayıtlı değil; stoğu Stok ekranından düzeltin.');
    const sonuc = rota('ilaclar').stokHareketiGeriAl(user, ilacId, parti);
    // Stok bir önceki düzeltmenin bıraktığı hâle aynen döndü: geri alma onun için araya girmiş hareket sayılmaz, sıradaki geri alınabilir.
    if (sonuc.kod < 400) {
      db.prepare(`UPDATE asistan_islemleri SET geri = json_set(geri, '$.parti.sonra.hareket', ?) WHERE sube_id = ? AND id < ? AND arac = 'stok.duzelt' AND durum = 'yapildi'
        AND json_extract(geri, '$.girdi.ilac_id') = ? AND json_extract(geri, '$.parti.sonra.hareket') = ?`).run(partiDokumu(ilacId, user.sube_id).hareket, user.sube_id, geriNo, ilacId, parti.once.hareket);
    }
    return sonuc;
  };

  return [
    // ---- Stok ----
    servis('stok.duzelt', 'Stok düzelt', 'Sayılan ya da değişen adedi, nedenini yazarak düzeltir.', YONETIM,
      sema({ ilac_id: urunId, yeni_stok: { type: 'integer', minimum: 0, maximum: 1000000, description: 'Olması gereken stok adedi' },
        neden: metin('Düzeltmenin nedeni', 200) }), 'stok', { stok: ['Stok'], neden: ['Neden'] },
      (user, { ilac_id, yeni_stok, neden }, geriNo) => {
        const ad = urunAdi(ilac_id);
        const eski = stokOku(ilac_id, user);
        return { id: ilac_id, hedef: `${ad} · #${ilac_id}`, surum: eski, oku: () => ({ stok: String(stokOku(ilac_id, user)) }),
          sonra: () => ({ stok: String(stokOku(ilac_id, user)), neden }),
          cagri: () => {
            if (yeni_stok === eski) return { kod: 409, veri: { error: `${ad} zaten ${eski} adet.` } };
            if (geriNo) return stokuGeriAl(user, ilac_id, geriNo);
            const once = partiDokumu(ilac_id, user.sube_id);
            const { kod, veri } = rota('ilaclar').stokHareketi(user, ilac_id, { tip: yeni_stok > eski ? 'giris' : 'cikis', adet: Math.abs(yeni_stok - eski), aciklama: `Düzeltme: ${neden}` });
            return { kod, veri: kod < 400 ? { ...veri, parti: { once, sonra: partiDokumu(ilac_id, user.sube_id) } } : veri };
          },
          uyari: [adetUyarisi(eski, yeni_stok), 'Program İTS bildirimi yapmaz; karekodlu kutu için bildirimi ayrıca yapın.'].filter(Boolean).join(' ') };
      },
      { geri: ({ id, surum }, sonuc) => {
        // Parti dökümü yalnız geri alma kaydında durur; yanıta girmez.
        const { parti } = sonuc;
        delete sonuc.parti;
        return { ad: 'stok.duzelt', girdi: { ilac_id: id, yeni_stok: surum, neden: 'Asistan işlemi geri alındı' }, parti };
      } }),
    servis('urun.toplu-fiyat', 'Toplu fiyat değiştir', 'Bütün ürünlerin satış fiyatını yüzdeyle değiştirir.', YONETIM,
      sema({ yuzde: { type: 'number', minimum: -90, maximum: 500, description: 'Değişim yüzdesi (artış +, indirim -)' } }), 'ilaclar',
      { adet: ['Etkilenen ürün'], yuzde: ['Satış fiyatı değişimi'], ornek: ['Örnekler'] },
      (user, { yuzde }) => {
        tekSube(user);
        const govde = { hedef: { tip: 'tumu' }, yuzde, alan: 'satis' };
        return { hedef: 'Bütün ürünler', cagri: () => rota('ilaclar').topluFiyat(govde),
          surum: db.prepare('SELECT COUNT(*) AS n, SUM(satis_fiyati) AS t FROM ilaclar').get(),
          sonra: ({ urun_sayisi, degisiklikler }) => ({ adet: `${urun_sayisi} ürün`, yuzde: `%${yuzde.toLocaleString('tr-TR')}`,
            ornek: degisiklikler.slice(0, 3).map((d) => `${d.ad}: ${para(d.eski_satis)} → ${para(d.yeni_satis)}`).join('; ') }),
          uyari: (_o, _s, { degisiklikler }) => {
            const n = degisiklikler.filter((d) => d.zararina).length;
            return n ? `${n} ürünün yeni fiyatı alış fiyatının altında kalıyor.` : undefined;
          } };
      }),

    // ---- Fatura ----
    servis('fatura.kalem-bagla', 'Fatura satırını ürüne bağla', 'Fatura numarası, satır sırası ve ürün numarasıyla eşleştirir.', YONETIM,
      sema({ fatura_id: kimlik('Fatura numarası'), sira: kimlik('Satır sırası'), ilac_id: urunId }), 'faturalar',
      { urun: ['Bağlı ürün'], durum: ['Fatura durumu'] },
      (user, { fatura_id, sira, ilac_id }) => {
        const f = subeKaydi('faturalar', fatura_id, user, 'Fatura bulunamadı');
        const k = bul('SELECT urun_adi FROM fatura_kalemleri WHERE fatura_id = ? AND sira = ?', [f.id, sira], 'Satır bulunamadı');
        return { id: f.id, hedef: `${f.fatura_no || '#' + f.id} · ${sira}. satır · ${k.urun_adi}`, surum: f.revizyon,
          oku: satir(`SELECT i.ad AS urun, f.durum FROM faturalar f JOIN fatura_kalemleri k ON k.fatura_id = f.id
            LEFT JOIN ilaclar i ON i.id = k.ilac_id WHERE f.id = ? AND k.sira = ?`, f.id, sira),
          cagri: () => require('../routes/faturalar').servis.kalemIlacBagla(user, f.id, sira, { ilac_id, revizyon: f.revizyon }) };
      }),
    servis('malkabul.ekle', 'Faturayı stoğa al', 'Onaylı faturanın teslim alınan bütün satırlarını stoğa ve tedarikçi borcuna işler.', YONETIM,
      sema({ fatura_id: kimlik('Fatura numarası') }), 'mal-kabul',
      { kalem: ['Stoğa girecek'], tutar: ['Fatura toplamı', para], borc: ['Tedarikçi borcu'] },
      (user, { fatura_id }) => {
        const f = subeKaydi('faturalar', fatura_id, user, 'Fatura bulunamadı');
        if (f.durum !== 'onaylandi') hata(409, 'Stoğa almadan önce faturayı onaylayın.');
        const { kabulKaydet, faturaOnizlemeTeslimleri } = require('../routes/malKabul');
        const eslesen = faturaOnizlemeTeslimleri(f.id);
        const satirlari = db.prepare('SELECT id, urun_adi, miktar, mf, birim_fiyat, iskonto_orani FROM fatura_kalemleri WHERE fatura_id = ? ORDER BY sira, id').all(f.id);
        const eksik = satirlari.filter((k) => !eslesen.get(k.id)?.ilac_id);
        if (!satirlari.length || eksik.length) hata(409, eksik.length ? `${eksik.length} fatura satırı ürüne bağlı değil. Önce satırları eşleştirin.` : 'Faturada ürün satırı yok.');
        const kalemler = satirlari.map((k) => ({ fatura_kalem_id: k.id, ilac_id: eslesen.get(k.id).ilac_id, adet: Math.round(k.miktar || 0), mf: Math.round(k.mf || 0),
          alis_fiyati: Math.round((k.birim_fiyat || 0) * (1 - (k.iskonto_orani || 0) / 100) * 100) / 100 }));
        const kutu = kalemler.reduce((t, k) => t + k.adet + k.mf, 0);
        return { id: f.id, hedef: `${f.fatura_no || '#' + f.id} · ${f.tedarikci_ad ?? ''}`, surum: [f.revizyon, kalemler],
          cagri: () => kabulKaydet({ user, body: { fatura_id: f.id, fatura_no: f.fatura_no, fatura_tarihi: f.tarih, kalemler } }),
          sonra: () => ({ kalem: `${kalemler.length} ürün, ${kutu} kutu`, tutar: f.toplam, borc: 'Faturadan yazılır' }),
          uyari: 'Parti no, SKT ve karekod girilmez. Bunları girecekseniz Mal Kabul ekranını kullanın.' };
      }),

    // ---- Tedarikçi ----
    servis('tedarikci.duzenle', 'Tedarikçi bilgisini değiştir', 'Firma adı, yetkili, telefon, e-posta ya da vade gününü değiştirir.', YONETIM,
      sema({ tedarikci_id: kimlik('Tedarikçi numarası'), firma_adi: metin('Firma adı', 200), yetkili: metin('Yetkili', 200), telefon: metin('Telefon', 50),
        email: metin('E-posta', 200), vade_gun: { type: 'integer', minimum: 0, maximum: 365, description: 'Vade günü' } }, ['tedarikci_id']), 'tedarikciler',
      { firma_adi: ['Firma adı'], yetkili: ['Yetkili'], telefon: ['Telefon'], email: ['E-posta'], vade_gun: ['Vade günü', String] },
      (user, { tedarikci_id, ...alanlar }) => {
        const oku = satir('SELECT id, firma_adi, yetkili, telefon, email, vade_gun FROM tedarikciler WHERE id = ?', tedarikci_id);
        const t = oku() || hata(404, 'Tedarikçi bulunamadı');
        return { id: t.id, hedef: t.firma_adi, oku, cagri: () => rota('tedarikciler').tedarikciGuncelle(user, t.id, { ...t, ...alanlar }) };
      }, { acik: true, geri: eskiyeDon('tedarikci.duzenle', 'tedarikci_id') }),
    servis('odeme.ekle', 'Tedarikçiye ödeme gir', 'Depoya yapılan ödemeyi kaydeder ve açık faturalara dağıtır. Para göndermez.', YONETIM,
      sema({ tedarikci_id: kimlik('Tedarikçi numarası'), tutar: tutar('Ödenen tutar (TL)'), odeme_sekli: secim('Ödeme yolu', { nakit: 1, havale: 1, kredi_karti: 1 }) }), 'tedarikciler',
      { borc: ['Borç', para], tutar: ['Ödeme', para], yol: ['Ödeme yolu'] },
      (user, { tedarikci_id, tutar: t, odeme_sekli }) => {
        const firma = bul('SELECT id, firma_adi FROM tedarikciler WHERE id = ?', [tedarikci_id], 'Tedarikçi bulunamadı');
        const borc = () => db.prepare("SELECT ROUND(COALESCE(SUM(CASE WHEN tip = 'fatura' THEN tutar ELSE -tutar END), 0), 2) AS b FROM tedarikci_hareketleri WHERE tedarikci_id = ? AND sube_id = ?").get(firma.id, user.sube_id).b;
        return { id: firma.id, hedef: firma.firma_adi, oku: () => ({ borc: borc() }),
          sonra: () => ({ borc: borc(), tutar: t, yol: ODEME[odeme_sekli] + (odeme_sekli === 'nakit' ? ' (kasadan)' : '') }),
          cagri: () => rota('tedarikciler').tedarikciHareketiEkle(user, firma.id, { tip: 'odeme', tutar: t, odeme_sekli, kasadan: odeme_sekli === 'nakit', otomatik_dagit: true, aciklama: 'Asistanla girildi' }),
          uyari: (once) => {
            const kasada = odeme_sekli === 'nakit' ? require('../routes/kasaKapanislari').kasaDurumu(user, yerelGun()).beklenen_nakit : null;
            return [t > once.borc && `Ödeme kayıtlı borçtan (${para(once.borc)}) fazla.`,
              kasada !== null && t > kasada && `Kasada ${para(kasada)} görünüyor; ödeme bundan fazla.`].filter(Boolean).join(' ') || undefined;
          } };
      }),

    // ---- Görev, not, nöbet ----
    servis('gorev.duzenle', 'Görevi değiştir', 'Görevin başlığını, önceliğini ya da durumunu değiştirir.', TUMU,
      sema({ gorev_id: kimlik('Görev numarası'), baslik: metin('Başlık', 200), oncelik: secim('Öncelik', ONCELIK), durum: secim('Durum', GOREV_DURUMU) }, ['gorev_id']), 'gorevler',
      { baslik: ['Başlık'], oncelik: ['Öncelik', (x) => ONCELIK[x]], durum: ['Durum', (x) => GOREV_DURUMU[x]] },
      (user, { gorev_id, ...alanlar }) => {
        const g = subeKaydi('gorevler', gorev_id, user, 'Görev bulunamadı');
        return { id: g.id, hedef: `Görev #${g.id} · ${g.baslik}`, oku: satir('SELECT baslik, oncelik, durum FROM gorevler WHERE id = ?', g.id),
          cagri: () => rota('gorevler').gorevGuncelle(user, g.id, alanlar) };
      }, { kucuk: true, geri: eskiyeDon('gorev.duzenle', 'gorev_id') }),
    servis('gorev.sil', 'Görevi sil', 'Görevi kalıcı olarak siler.', TUMU, sema({ gorev_id: kimlik('Görev numarası') }), 'gorevler',
      { baslik: ['Başlık'], oncelik: ['Öncelik', (x) => ONCELIK[x]], aciklama: ['Açıklama'] },
      (user, { gorev_id }) => {
        const g = subeKaydi('gorevler', gorev_id, user, 'Görev bulunamadı');
        return { id: g.id, hedef: `Görev #${g.id} · ${g.baslik}`, oku: satir('SELECT baslik, oncelik, aciklama FROM gorevler WHERE id = ?', g.id),
          cagri: () => rota('gorevler').gorevSil(user, g.id), uyari: 'Silinen görev geri getirilemez.' };
      }),
    servis('not.ekle', 'Vardiya notu yaz', 'Vardiya defterine not ekler. Hasta bilgisi yazılmaz.', TUMU, sema({ metin: metin('Not', 1000) }), 'vardiyalar',
      { metin: ['Not'] },
      (user, { metin: m }) => ({ hedef: 'Vardiya notları', sonra: (n) => ({ metin: n.metin }), cagri: () => rota('vardiyalar').notEkle(user, { metin: m }) })),
    servis('not.durum', 'Vardiya notunu tamamla', 'Vardiya notunu tamamlandı ya da açık yapar.', TUMU,
      sema({ not_id: kimlik('Not numarası'), durum: secim('Durum', GOREV_DURUMU) }), 'vardiyalar', { tamamlandi: ['Tamamlandı', evetHayir] },
      (user, { not_id, durum }) => {
        const n = subeKaydi('vardiya_notlari', not_id, user, 'Not bulunamadı');
        return { id: n.id, hedef: `Not #${n.id} · ${n.metin.slice(0, 80)}`, oku: satir('SELECT tamamlandi FROM vardiya_notlari WHERE id = ?', n.id),
          cagri: () => rota('vardiyalar').notGuncelle(user, n.id, { tamamlandi: durum === 'tamamlandi' }) };
      }, { kucuk: true, geri: ({ id, surum }) => ({ ad: 'not.durum', girdi: { not_id: id, durum: surum.tamamlandi ? 'tamamlandi' : 'bekliyor' } }) }),
    servis('nobet.ekle', 'Nöbet ekle', 'Nöbet gününü takvime ekler.', YONETIM, sema({ tarih: gun('Nöbet günü'), notlar: metin('Not', 300) }, ['tarih']), 'nobetler',
      { tarih: ['Nöbet günü', tarih], notlar: ['Not'] },
      (user, girdi) => ({ hedef: 'Nöbet takvimi', sonra: (n) => n, cagri: () => rota('nobetler').nobetEkle(user, girdi) })),
    servis('nobet.tasi', 'Nöbeti başka güne al', 'Kayıtlı nöbetin gününü değiştirir.', YONETIM, sema({ tarih: gun('Şimdiki gün'), yeni_tarih: gun('Yeni gün') }), 'nobetler',
      { tarih: ['Nöbet günü', tarih] },
      (user, { tarih: eski, yeni_tarih }) => {
        const n = bul('SELECT * FROM nobetler WHERE sube_id = ? AND tarih = ?', [user.sube_id, eski], `${tarih(eski)} için nöbet kaydı yok`);
        return { id: n.id, hedef: 'Nöbet takvimi', surum: n, oku: (yeni) => (yeni ? { tarih: yeni.tarih } : { tarih: n.tarih }),
          cagri: () => islemde(() => {
            servisli(rota('nobetler').nobetSil(user, n.id));
            const yanit = rota('nobetler').nobetEkle(user, { tarih: yeni_tarih, notlar: n.notlar });
            servisli(yanit);
            return yanit;
          }) };
      }, { kucuk: true, geri: ({ girdi }) => ({ ad: 'nobet.tasi', girdi: { tarih: girdi.yeni_tarih, yeni_tarih: girdi.tarih } }) }),
    servis('kalite.sicaklik', 'Dolap sıcaklığı yaz', 'Soğuk dolap ölçümünü kaydeder.', TUMU,
      sema({ sicaklik: { type: 'number', minimum: -30, maximum: 50, description: 'Sıcaklık (°C)' }, dolap: metin('Dolap adı', 40) }, ['sicaklik']), 'kalite',
      { dolap: ['Dolap'], sicaklik: ['Sıcaklık', (x) => `${x.toLocaleString('tr-TR')} °C`] },
      (user, girdi) => ({ hedef: 'Sıcaklık kaydı', sonra: (k) => k, cagri: () => rota('kalite').sicaklikEkle(user, girdi),
        uyari: (_o, s) => (s.aralik_disi ? 'Ölçüm izin verilen aralığın dışında.' : undefined) })),

    // ---- Gider, kampanya, hedef, kasa ----
    servis('gider.duzenle', 'Gider kaydını değiştir', 'Giderin kategorisini, tutarını ya da açıklamasını değiştirir.', YONETIM,
      sema({ gider_id: kimlik('Gider numarası'), kategori: secim('Kategori', GIDER), tutar: tutar('Tutar (TL)'), aciklama: metin('Açıklama', 500) }, ['gider_id']), 'giderler',
      { kategori: ['Kategori', (x) => GIDER[x]], tutar: ['Tutar', para], aciklama: ['Açıklama'] },
      (user, { gider_id, ...alanlar }) => {
        const g = subeKaydi('giderler', gider_id, user, 'Gider bulunamadı');
        return { id: g.id, hedef: `Gider #${g.id}`, oku: satir('SELECT kategori, tutar, aciklama, tarih FROM giderler WHERE id = ?', g.id),
          cagri: () => rota('giderler').giderGuncelle(user, g.id, { kategori: g.kategori, tutar: g.tutar, aciklama: g.aciklama, tarih: g.tarih, ...alanlar }),
          uyari: (once, sonra) => olaganDisi(once.tutar, sonra.tutar) };
      }, { geri: eskiyeDon('gider.duzenle', 'gider_id') }),
    servis('kampanya.oran', 'Kampanya indirimini değiştir', 'Yüzde indirimli kampanyanın oranını değiştirir.', YONETIM,
      sema({ kampanya_id: kimlik('Kampanya numarası'), indirim_yuzdesi: { type: 'number', exclusiveMinimum: 0, maximum: 100, description: 'İndirim yüzdesi' } }), 'kampanyalar',
      { indirim_yuzdesi: ['İndirim', (x) => `%${x.toLocaleString('tr-TR')}`] },
      (user, { kampanya_id, indirim_yuzdesi }) => {
        const k = bul('SELECT * FROM kampanyalar WHERE id = ? AND (skt_sube_id IS NULL OR skt_sube_id = ?)', [kampanya_id, user.sube_id], 'Kampanya bulunamadı');
        if (k.tip !== 'yuzde') hata(409, 'Bu kampanya yüzde indirimli değil; Kampanyalar ekranından düzenleyin.');
        tekSube(user);
        return { id: k.id, hedef: k.ad, oku: satir('SELECT indirim_yuzdesi FROM kampanyalar WHERE id = ?', k.id),
          cagri: () => rota('kampanyalar').kampanyaGuncelle(user, k.id, { ...k, indirim_yuzdesi }) };
      }, { geri: eskiyeDon('kampanya.oran', 'kampanya_id') }),
    servis('rapor.hedef', 'Aylık ciro hedefini değiştir', 'Şubenin aylık satış hedefini yazar.', YONETIM,
      sema({ ay: metin('Ay (YYYY-AA)', 7), hedef_tutar: tutar('Hedef (TL)') }), 'anasayfa', { hedef_tutar: ['Hedef', para] },
      (user, girdi) => ({ hedef: `${girdi.ay} hedefi`, oku: satir('SELECT hedef_tutar FROM satis_hedefleri WHERE sube_id = ? AND ay = ?', user.sube_id, girdi.ay),
        cagri: () => rota('hedefler').hedefYaz(user, girdi), uyari: (once, sonra) => olaganDisi(once?.hedef_tutar, sonra.hedef_tutar) }),
      { geri: ({ surum, girdi }) => (surum ? { ad: 'rapor.hedef', girdi: { ay: girdi.ay, hedef_tutar: surum.hedef_tutar } } : null) }),
    servis('kasa.kapat', 'Günün kasasını kapat', 'Sayılan nakdi yazıp bugünün kasasını kapatır.', TUMU,
      sema({ nakit_sayilan: { type: 'number', minimum: 0, maximum: 1e7, description: 'Sayılan nakit (TL)' } }), 'kasa-kapanisi',
      { beklenen: ['Beklenen nakit', para], sayilan: ['Sayılan nakit', para], fark: ['Fark', para] },
      (user, { nakit_sayilan }) => {
        const kor = require('../routes/kasaKapanislari').korKasaMi(user);
        return { hedef: 'Bugünün kasası', cagri: () => rota('kasaKapanislari').kasayiKapat(user, { nakit_sayilan }),
          sonra: () => {
            const k = db.prepare('SELECT * FROM kasa_kapanislari WHERE sube_id = ? ORDER BY id DESC LIMIT 1').get(user.sube_id);
            return { sayilan: nakit_sayilan, ...(!kor && { beklenen: Math.round((nakit_sayilan - k.fark) * 100) / 100, fark: k.fark }) };
          },
          // Kör kasada beklenen tutar yazılmaz; uyarı da onu ele vermez.
          uyari: (_o, s) => [!kor && Math.abs(s.fark) >= 100 && olaganDisi(s.beklenen, s.sayilan) && `Sayılan tutar beklenenden çok farklı: beklenen ${para(s.beklenen)}, sayılan ${para(s.sayilan)}.`,
            'Kapanan gün asistandan yeniden açılamaz.'].filter(Boolean).join(' ') };
      }),
    servis('satis.iptal', 'Satışı iptal et', 'Bugün yapılan satışı iptal eder; ürünler stoğa döner, para iade edilir.', YONETIM,
      sema({ satis_id: kimlik('Satış numarası'), neden: metin('İptal nedeni', 500) }), 'iadeler',
      { tutar: ['Satış tutarı', para], stok: ['Stoğa dönecek'], neden: ['Neden'], durum: ['Durum'] },
      (user, { satis_id, neden }) => {
        const s = subeKaydi('satislar', satis_id, user, 'Satış bulunamadı');
        const kalemler = db.prepare('SELECT i.ad, k.adet FROM satis_kalemleri k JOIN ilaclar i ON i.id = k.ilac_id WHERE k.satis_id = ?').all(s.id);
        return { id: s.id, hedef: `Satış #${s.id}`, surum: s, oku: () => ({ tutar: s.toplam_tutar, durum: 'Tamamlandı' }),
          sonra: () => ({ tutar: null, durum: 'İptal', stok: kalemler.map((k) => `${k.ad} +${k.adet}`).join(', '), neden }),
          cagri: () => rota('iadeler').satisIptalEt(user, s.id, { neden }) };
      }),

    // ---- Müşteri ve veresiye: yalnız kartla; işlem kaydına kişisel değer yazılmaz, hizmete gitmez ----
    servis('musteri.ekle', 'Müşteri ekle', 'Yeni müşteri kartı açar.', TUMU,
      sema({ ad_soyad: metin('Ad soyad', 120), telefon: metin('Telefon', 40) }, ['ad_soyad']), 'musteriler', { ad_soyad: ['Ad soyad'], telefon: ['Telefon'] },
      (user, girdi) => ({ hedef: girdi.ad_soyad, sonra: (m) => m, cagri: () => rota('musteriler').musteriEkle(user, girdi),
        uyari: db.prepare('SELECT 1 FROM musteriler WHERE ad_soyad = ? COLLATE NOCASE LIMIT 1').get(girdi.ad_soyad) ? 'Aynı adla kayıtlı bir müşteri var.' : undefined }),
      { kisisel: 'Müşteri' }),
    servis('musteri.duzenle', 'Müşteri bilgisini değiştir', 'Müşterinin adını, telefonunu, e-postasını ya da adresini değiştirir.', TUMU,
      sema({ musteri_id: kimlik('Müşteri numarası'), ad_soyad: metin('Ad soyad', 120), telefon: metin('Telefon', 40), email: metin('E-posta', 200), adres: metin('Adres', 500) }, ['musteri_id']), 'musteriler',
      { ad_soyad: ['Ad soyad'], telefon: ['Telefon'], email: ['E-posta'], adres: ['Adres'] },
      (user, { musteri_id, ...alanlar }) => {
        const m = bul('SELECT * FROM musteriler WHERE id = ?', [musteri_id], 'Müşteri bulunamadı');
        return { id: m.id, hedef: m.ad_soyad, oku: satir('SELECT ad_soyad, telefon, email, adres FROM musteriler WHERE id = ?', m.id),
          // Rıza alanları gönderilmez: karttaki açık rıza olduğu gibi kalır.
          cagri: () => {
            const kart = Object.fromEntries(Object.entries(m).filter(([k]) => !k.includes('riza')));
            return rota('musteriler').musteriGuncelle(user, m.id, { ...kart, ...alanlar });
          } };
      }, { kisisel: 'Müşteri' }),
    servis('veresiye.tahsilat', 'Veresiye tahsilatı gir', 'Müşterinin borcundan yapılan tahsilatı kaydeder.', TUMU,
      sema({ musteri_id: kimlik('Müşteri numarası'), tutar: tutar('Tahsilat (TL)'), odeme_tipi: secim('Ödeme yolu', { nakit: 1, kredi_karti: 1, havale: 1 }) }, ['musteri_id', 'tutar']), 'veresiye',
      { borc: ['Borç', para], tahsilat: ['Tahsilat', para], yol: ['Ödeme yolu'] },
      (user, { musteri_id, tutar: t, odeme_tipi = 'nakit' }) => {
        const m = bul('SELECT id, ad_soyad FROM musteriler WHERE id = ?', [musteri_id], 'Müşteri bulunamadı');
        const { musteriBakiyesi } = require('../cari');
        return { id: m.id, hedef: m.ad_soyad, oku: () => ({ borc: musteriBakiyesi(m.id) }),
          sonra: () => ({ borc: musteriBakiyesi(m.id), tahsilat: t, yol: ODEME[odeme_tipi] }),
          cagri: () => rota('veresiye').tahsilatEkle(user, m.id, { tutar: t, odeme_tipi }) };
      }, { kisisel: 'Müşteri' }),
    servis('istek.ekle', 'İstek defterine yaz', 'Müşterinin istediği ürünü istek defterine ekler.', TUMU,
      sema({ musteri_adi: metin('Müşteri adı', 120), ilac_id: urunId, urun_adi: metin('Ürün adı', 200), adet: adet('Adet', 100000) }, ['musteri_adi']), 'istekler',
      { urun_adi: ['Ürün'], adet: ['Adet'], musteri_adi: ['Müşteri'] },
      (user, girdi) => ({ hedef: 'İstek defteri', sonra: (i) => i, cagri: () => rota('istekler').istekEkle(user, girdi) }), { kisisel: 'İstek' }),
    servis('hatirlatma.ertele', 'İlaç hatırlatmasını ertele', 'Kronik ilaç takviminde hatırlatma gününü ileri alır. İleti göndermez.', YONETIM,
      sema({ musteri_id: kimlik('Müşteri numarası'), ilac_id: urunId, gun: adet('Kaç gün sonra', 365) }), 'hatirlatmalar',
      { erteleme_tarihi: ['Hatırlatma günü', tarih] },
      (user, { musteri_id, ilac_id, gun: g }) => {
        const m = bul('SELECT id, ad_soyad FROM musteriler WHERE id = ?', [musteri_id], 'Müşteri bulunamadı');
        return { id: m.id, hedef: `${m.ad_soyad} · ${urunAdi(ilac_id)}`,
          oku: satir('SELECT erteleme_tarihi FROM ilac_takipleri WHERE sube_id = ? AND musteri_id = ? AND ilac_id = ?', user.sube_id, m.id, ilac_id),
          cagri: () => rota('hatirlatmalar').takipIsle(user, { musteri_id: m.id, ilac_id, gun: g, islem: 'ertele' }) };
      }, { kisisel: 'Hatırlatma' })
  ];
}

module.exports = { servisAraclari };
