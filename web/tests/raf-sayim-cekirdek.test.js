const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../public/mobil/raf-sayim-cekirdek.js');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

const GS = '\x1d';
const kod = (seri, gtin = '08699504010012', skt = '291231') => `01${gtin}21${seri}${GS}17${skt}${GS}10P1`;
let sayac = 0;
const kimlik = () => `okuma-${String(++sayac).padStart(6, '0')}`;
const taslakYap = (sayimId = 7) => C.yeniTaslak({ sahip: '3:1', sayimId, bolumAdi: 'Raf B2', kimlik: 'bolum-000001' });

test('raf özeti parti ve SKT bazında ayrılır, Türkçe ve seriyle aranır, tekrar adedi artırmaz', () => {
  const t = taslakYap();
  const ham = (seri, skt, parti) => kod(seri, undefined, skt).replace(/P1$/, parti);
  const a = C.okumaEkle(t, ham('SERIA', '291231', 'P1'), { kimlik }).okuma;
  C.okumaEkle(t, ham('SERIB', '290101', 'P1'), { kimlik });
  C.okumaEkle(t, ham('SERIC', '291231', 'P2'), { kimlik });
  C.yanitIsle(t, { sonuclar: [{ id: a.id, durum: 'eklendi', ilac_adi: 'Deneme İlaç 500 mg', sayima_alindi: true }] });
  C.okumaEkle(t, a.ham, { kimlik, elle: true });
  const raf = C.rafOzeti(C.taslakGecir(t));
  assert.equal(raf.satirlar.length, 3);
  assert.deepEqual(raf.sayac, { onayli: 1, bekleyen: 2, tekrar: 1, kontrol: 0 });
  assert.equal(C.rafSatirlariniSuz(raf.satirlar, 'tumu', 'ilaç seria').length, 1);
  assert.equal(C.rafSatirlariniSuz(raf.satirlar, 'bekleyen', 'P2').length, 1);
  assert.equal(C.rafSatirlariniSuz(raf.satirlar, 'tekrar', '')[0].adet, 1);
  assert.equal(raf.satirlar.find((s) => s.doz)?.doz, '500 mg');
});

test('gerekçeli geri alma paket sırasını ve kutu geçmişini saklar, belirsiz gönderimi silmez', async () => {
  const t = taslakYap();
  const { okuma } = C.okumaEkle(t, kod('DENEME1'), { kimlik });
  okuma.paket_sira = 1;
  assert.equal(C.okumaGeriAl(t, okuma.id, { gerekce: 'Yanlış raf' }).durum, 'gonderim_bekleniyor');
  C.yanitIsle(t, { sonuclar: [{ id: okuma.id, durum: 'eklendi', sayima_alindi: true }] });
  assert.equal(C.okumaGeriAl(t, okuma.id, { gerekce: 'Yanlış raf', sunucuOnayli: true }).durum, 'sunucudan_geri_alindi');
  const saklanan = C.taslakGecir(t);
  assert.equal(C.ozet(saklanan).onayli, 0);
  assert.equal(saklanan.geri_almalar[0].paket_sira, 1);
  assert.equal(saklanan.geri_almalar[0].parti_no, 'P1');
  Object.assign(saklanan.bolum, {
    durum: 'bitti', gonderilen_durum: 'acik', sunucu_id: 1, kontrol_dogrula: true,
    paket_durumu: { surum: 1, son_sira: 1, kayit_sayisi: 1 }
  });
  await C.esitle(saklanan, {
    kaydet: async () => {},
    gonder: async () => assert.fail('Geri alınan kutu tekrar gönderildi'),
    kapat: async (govde) => {
      assert.equal(govde.kontrol_dogrula, true);
      assert.equal(govde.son_sira, 1);
      assert.equal(govde.kayit_sayisi, 1);
      return { bolum: { ...govde, id: 1, durum: 'bitti' } };
    }
  });
  assert.equal(saklanan.bolum.gonderilen_durum, 'bitti');
});

test('serisiz okutma elle doğrulama bekler ve doğrulanan her kutuya ayrı işlem kimliği verir', () => {
  const t = taslakYap();
  assert.equal(C.okumaEkle(t, '8699504010012', { kimlik, adetDogrula: true }).durum, 'adet_gerekli');
  assert.equal(t.okumalar.length, 0);
  assert.equal(C.serisizAdetEkle(t, '8699504010012', 2.5, { kimlik }).length, 0);
  const eklenen = C.serisizAdetEkle(t, '8699504010012', 3, { kimlik });
  assert.equal(new Set(eklenen.map((o) => o.id)).size, 3);
  assert.equal(C.ozet(t).bekleyen, 3);
});

for (const n of [0, 1, 199, 200, 201, 400, 401, 1000]) {
  test(`raf kapanışı ${n} kaydı 200'lük paketlerle onayladıktan sonra ayrı gider`, async () => {
    const t = taslakYap();
    for (let i = 0; i < n; i++) C.okumaEkle(t, kod('P' + i), { kimlik });
    t.bolum.durum = 'bitti';
    const paketler = [];
    let sonSira = 0;
    const gonderilen = await C.esitle(t, {
      kaydet: async () => {},
      gonder: async ({ bolum, okumalar }) => {
        assert.equal(bolum.durum, 'acik');
        paketler.push(okumalar.length);
        for (const o of okumalar) assert.equal(o.sira, ++sonSira);
        return {
          bolum: { id: 1, durum: 'acik', surum: paketler.length, son_sira: sonSira, kayit_sayisi: sonSira },
          sonuclar: okumalar.map(({ id }) => ({ id, durum: 'eklendi' }))
        };
      },
      kapat: async (govde) => {
        assert.equal(C.ozet(t).bekleyen, 0);
        assert.equal(govde.istemci_id, t.bolum.istemci_id);
        assert.deepEqual([govde.son_sira, govde.kayit_sayisi, govde.surum], [n, n, paketler.length]);
        return { bolum: { id: 1, durum: 'bitti', surum: govde.surum, son_sira: n, kayit_sayisi: n } };
      }
    });
    assert.equal(gonderilen, n);
    assert.deepEqual(paketler, n ? Array.from({ length: Math.ceil(n / 200) }, (_, i) => Math.min(200, n - i * 200)) : [0]);
    assert.equal(t.bolum.gonderilen_durum, 'bitti');
  });
}

test('kısmi yanıt kalıcı saklanır ve yeniden açılınca sadece eksik okuma gider', async () => {
  const t = taslakYap();
  const depo = C.bellekDepo();
  const [a, b] = ['KISMI1', 'KISMI2'].map((seri) => C.okumaEkle(t, kod(seri), { kimlik }).okuma.id);
  t.bolum.durum = 'bitti';
  const bolum = { id: 1, durum: 'acik', surum: 1, son_sira: 2, kayit_sayisi: 2 };
  await assert.rejects(C.esitle(t, {
    kaydet: depo.yaz,
    gonder: async () => ({ bolum, sonuclar: [{ id: a, durum: 'eklendi' }] }),
    kapat: async () => assert.fail('Eksik onayla kapanmamalı')
  }), { kod: 'RAF_EKSIK_YANIT' });
  const geri = await depo.oku(t.anahtar);
  assert.equal(geri.bolum.istemci_id, t.bolum.istemci_id);
  assert.equal(C.ozet(geri).bekleyen, 1);
  await C.esitle(geri, {
    kaydet: depo.yaz,
    gonder: async ({ okumalar }) => {
      assert.deepEqual(okumalar.map(({ id, sira }) => [id, sira]), [[b, 2]]);
      return { bolum, sonuclar: [{ id: b, durum: 'eklendi' }] };
    },
    kapat: async () => ({ bolum: { ...bolum, durum: 'bitti' } })
  });
  assert.equal(C.ozet(geri).onayli, 2);
});

test('eski taslakta onaylanmış kayıt yeniden gönderilmez, eksik kayıtla aynı raf kapanır', async () => {
  const eski = taslakYap();
  const a = C.okumaEkle(eski, kod('ESKIA'), { kimlik }).okuma;
  const b = C.okumaEkle(eski, kod('ESKIB'), { kimlik }).okuma;
  C.yanitIsle(eski, { bolum: { id: 1, durum: 'bitti' }, sonuclar: [{ id: a.id, durum: 'eklendi' }] });
  eski.bolum.durum = 'bitti';
  const t = C.taslakGecir(eski);
  const bolum = { id: 1, durum: 'acik', surum: 1, son_sira: 1, kayit_sayisi: 1 };
  assert.equal(await C.esitle(t, {
    kaydet: async () => {},
    gonder: async (govde) => {
      assert.equal(govde.bolum.istemci_id, eski.bolum.istemci_id);
      assert.equal(govde.bolum.durum, 'acik');
      assert.deepEqual(govde.okumalar.map(({ id, sira }) => [id, sira]), [[b.id, 1]]);
      return { bolum, sonuclar: [{ id: b.id, durum: 'eklendi' }] };
    },
    kapat: async (govde) => {
      assert.equal(govde.kayit_sayisi, 1);
      return { bolum: { ...bolum, durum: 'bitti' } };
    }
  }), 1);
  assert.equal(C.ozet(t).onayli, 2);
  assert.equal(t.bolum.gonderilen_durum, 'bitti');
});

test('kesintisiz tarama gönderim zamanını ertelemez, ağ hataları artan aralıkla denenir', () => {
  let zaman = 0;
  const plan = new Map();
  let gonderim = 0;
  const zamanlayici = C.gonderimZamanlayici(() => { gonderim++; }, {
    kur: (fn, ms) => { plan.set(++zaman, { fn, ms }); return zaman; },
    temizle: (id) => plan.delete(id)
  });
  zamanlayici.planla();
  zamanlayici.planla();
  assert.equal(zaman, 1);
  const calistir = (ms) => {
    const [[id, gorev]] = plan;
    assert.equal(gorev.ms, ms);
    plan.delete(id);
    gorev.fn();
  };
  calistir(500);
  for (const ms of [1000, 2000, 4000]) {
    zamanlayici.yenidenDene();
    zamanlayici.planla();
    calistir(ms);
  }
  zamanlayici.sifirla();
  zamanlayici.planla(0);
  calistir(0);
  assert.equal(gonderim, 5);
});

test('aynı raftaki beş kutu kesin yanıt gelene kadar bekler, katalog dışı kutu kontrole ayrılır', async () => {
  const t = taslakYap();
  const depo = C.bellekDepo();
  for (let i = 0; i < 5; i++) C.okumaEkle(t, kod('P' + i, i === 4 ? '01111111111116' : undefined), { kimlik });
  const sayaclar = (taslak) => {
    const { onayli, bekleyen, tekrar, kontrol } = C.ozet(taslak);
    return [onayli, bekleyen, tekrar, kontrol];
  };
  assert.deepEqual(sayaclar(t), [0, 5, 0, 0]);
  assert.equal(C.kutuDurumu(t.okumalar[4]), 'okundu');
  let yaziyiBitir;
  const yazim = C.taslakKaydet(t, async (kopya) => {
    await new Promise((resolve) => { yaziyiBitir = resolve; });
    await depo.yaz(kopya);
  });
  assert.equal(C.kutuDurumu(t.okumalar[4]), 'okundu');
  yaziyiBitir();
  await yazim;
  const geri = await depo.oku(t.anahtar);
  assert.equal(C.kutuDurumu(geri.okumalar[4]), 'kaydedildi');
  assert.deepEqual(sayaclar(geri), [0, 5, 0, 0]);

  await C.esitle(geri, {
    kaydet: depo.yaz,
    gonder: async (govde) => {
      assert.deepEqual(sayaclar(geri), [0, 5, 0, 0]);
      return {
        bolum: { id: 1, durum: 'acik', surum: 1, son_sira: 5, kayit_sayisi: 5 },
        sonuclar: govde.okumalar.map(({ id }, i) => i === 4
          ? { id, durum: 'katalogda_yok' }
          : { id, durum: 'eklendi', ilac_id: 1, sayilan: i + 1 })
      };
    }
  });
  assert.deepEqual(sayaclar(geri), [4, 0, 0, 1]);
  assert.equal(C.kutuDurumu(geri.okumalar[0]), 'onayli');
  assert.equal(C.kutuDurumu(geri.okumalar[4]), 'kontrol');
  assert.deepEqual(sayaclar(await depo.oku(t.anahtar)), [4, 0, 0, 1]);
});

test('eski taslak açılır, başarısız yazma yeni okumayı telefona kaydedilmiş göstermez', async () => {
  const t = taslakYap();
  const eski = C.okumaEkle(t, kod('E1'), { kimlik }).okuma;
  delete eski.yerel_kayit;
  const yeni = C.okumaEkle(t, kod('E2'), { kimlik }).okuma;
  await assert.rejects(C.taslakKaydet(t, async () => { throw new Error('Depo dolu'); }), /Depo dolu/);
  assert.equal(C.kutuDurumu(eski), 'kaydedildi');
  assert.equal(C.kutuDurumu(yeni), 'okundu');
  assert.equal(C.ozet(t).bekleyen, 2);
  eski.gonderildi = true;
  eski.sonuc = { durum: 'eklendi', ilac_id: null, sayilan: null };
  assert.equal(C.kutuDurumu(eski), 'kontrol');
});

test('tekrar ve kontrol yanıtları onaylı sayılmaz', () => {
  const t = taslakYap();
  for (const seri of ['R1', 'R2', 'R3', 'R4']) C.okumaEkle(t, kod(seri), { kimlik });
  C.okumaEkle(t, kod('R1'), { elle: true });
  C.yanitIsle(t, { sonuclar: [
    { id: t.okumalar[0].id, durum: 'zaten', ayni_okuma: false },
    { id: t.okumalar[1].id, durum: 'zaten', ayni_okuma: true, ilac_id: null, sayilan: null },
    { id: t.okumalar[2].id, durum: 'zaten', ayni_okuma: true, ilac_id: 1, sayilan: 3, sayima_alindi: false },
    { id: t.okumalar[3].id, durum: 'bozuk' }
  ] });
  const { onayli, bekleyen, tekrar, kontrol } = C.ozet(t);
  assert.deepEqual([onayli, bekleyen, tekrar, kontrol], [0, 0, 2, 3]);
});

test('tekilleştirme: aynı GTIN+seri bir kez sayılır; GS biçimi ve AI sırası fark etmez', () => {
  const t = taslakYap();
  const ekle = (ham, simdi = 1000) => C.okumaEkle(t, ham, { simdi, kimlik, bugun: '2026-12-17' });
  assert.equal(ekle(kod('A1')).durum, 'yeni');
  assert.equal(ekle(kod('A1')).durum, 'zaten');
  assert.equal(ekle(`]d2010869950401001210P1${GS}17291231${GS}21A1`).durum, 'zaten', 'farklı sıra ve sembol ön eki');
  assert.equal(ekle('(01)08699504010012(21)A1(17)291231(10)P1').durum, 'zaten');
  assert.equal(ekle(kod('A1', '08699504010029')).durum, 'yeni', 'aynı seri başka GTIN');
  assert.equal(ekle(kod('A2', '08699504010012', '200101')).okuma.skt_durumu, 'gecmis');
  assert.equal(ekle('0108699504010012XYZ').durum, 'kontrol');
  assert.equal(ekle('https://ornek.test/qr').durum, 'tanimsiz');
  assert.equal(ekle('  ').durum, 'bos');
  assert.equal(t.okumalar.length, 4);
  assert.deepEqual(C.ozet(t), { onayli: 0, bekleyen: 3, tekrar: 0, kontrol: 1, okundu: 3, kaydedildi: 0, seri_yok: 0, skt_gecmis: 1, skt_yakin: 0 });
});

test('kamerada duran seri tekrar sayacını artırmaz, kameraya dönen seri bir kez bildirilir', () => {
  const t = taslakYap();
  const ekle = (simdi) => C.okumaEkle(t, kod('S1'), { simdi, kimlik });
  ekle(0);
  for (const simdi of [500, 1000, 2000, 3000]) assert.equal(ekle(simdi).bildir, false);
  assert.equal(ekle(5500).bildir, true);
  assert.equal(ekle(6000).bildir, false);
  assert.equal(C.ozet(t).tekrar, 1);
  assert.equal(C.ozet(t).bekleyen, 1);
});

test('seri numarasız barkod: kamerada dururken tekrar sayılmaz, çıkıp geri gelince ya da elle girilince sayılır', () => {
  const t = taslakYap();
  const ekle = (simdi, elle = false) => C.okumaEkle(t, '8699504010029', { simdi, kimlik, elle }).durum;
  assert.equal(ekle(0), 'yeni');
  assert.equal(ekle(500), 'bekle');
  assert.equal(ekle(1900), 'bekle', 'her görülüş süreyi uzatır');
  assert.equal(ekle(3901), 'yeni', 'kameradan çıkıp geri geldi');
  assert.equal(ekle(3950, true), 'yeni', 'elle giriş beklemeye takılmaz');
  assert.equal(C.ozet(t).seri_yok, 3);
  assert.ok(t.okumalar.every((o) => o.seri_yok && o.gtin === '8699504010029'));
});

test('belirsiz tarih ve sayısal DataMatrix içeriği kontrol olarak saklanır', async () => {
  const t = taslakYap();
  const depo = C.bellekDepo();
  for (const ham of [kod('K1', undefined, '270231'), '010869950401001221K2', ']d28699504010012']) {
    const ilk = C.okumaEkle(t, ham, { kimlik });
    assert.equal(ilk.durum, 'kontrol');
    assert.equal(C.kutuDurumu(ilk.okuma), 'kontrol');
    assert.equal(C.okumaEkle(t, ham, { kimlik }).okuma.id, ilk.okuma.id);
  }
  assert.equal(t.okumalar[0].sonuc.durum, 'skt_belirsiz');
  await C.taslakKaydet(t, depo.yaz);
  const geri = await depo.oku(t.anahtar);
  assert.deepEqual([C.ozet(geri).kontrol, C.ozet(geri).onayli, C.ozet(geri).seri_yok], [3, 0, 0]);
  assert.deepEqual(C.gonderilecekler(geri), []);
});

test('geçmiş ve yakın SKT uyarıları sayım adedini artırmaz ve takvim dışı tarih uyarıya girmez', () => {
  const t = taslakYap();
  const ayar = { kimlik, bugun: '2027-01-15' };
  const eski = C.okumaEkle(t, kod('E1', undefined, '270101'), ayar).okuma;
  const yakin = C.okumaEkle(t, kod('Y1', undefined, '270202'), ayar).okuma;
  C.okumaEkle(t, kod('Y1', undefined, '270202'), ayar);
  C.yanitIsle(t, { sonuclar: [eski, yakin].map(({ id }) => ({ id, durum: 'eklendi', sayilan: 2 })) });
  const o = C.ozet(t);
  assert.deepEqual([o.onayli, o.skt_gecmis, o.skt_yakin], [2, 1, 1]);
  assert.equal(C.sktDurumu('2027-02-31', ayar.bugun), null);
});

// Sunucunun tekilleştirme kuralını taklit eden sahte uç: (GTIN, seri) ve okuma kimliği
function sahteSunucu() {
  const seriler = new Map();
  const okumalar = new Set();
  const sayilan = { n: 0 };
  return {
    sayilan,
    async gonder(govde) {
      const sonuclar = govde.okumalar.map((o) => {
        const seri = require('../public/mobil/gs1.js').karekodCoz(o.ham)?.seri_no;
        if (seri) {
          if (seriler.has(seri)) return { id: o.id, durum: 'zaten', ayni_okuma: seriler.get(seri) === o.id, ilac_adi: 'Deneme Urun 1', sayilan: sayilan.n };
          seriler.set(seri, o.id);
        } else {
          if (okumalar.has(o.id)) return { id: o.id, durum: 'zaten', ayni_okuma: true, ilac_adi: 'Deneme Urun 1', sayilan: sayilan.n };
          okumalar.add(o.id);
        }
        sayilan.n++;
        return { id: o.id, durum: 'eklendi', ilac_adi: 'Deneme Urun 1', sayilan: sayilan.n };
      });
      const n = seriler.size + okumalar.size;
      return { bolum: { id: 1, durum: govde.bolum.durum, surum: 1, son_sira: n, kayit_sayisi: n }, sonuclar };
    }
  };
}

test('çevrimdışı taslak: ağ yokken okumalar telefonda kalır, bağlantı gelince bir kez gönderilir', async () => {
  const depo = C.bellekDepo();
  const t = taslakYap();
  for (const s of ['K1', 'K2', 'K3']) C.okumaEkle(t, kod(s), { kimlik });
  C.okumaEkle(t, '8699504010029', { kimlik });
  await depo.yaz(t);
  const cevrimdisi = Object.assign(new Error('Sunucuya ulaşılamıyor'), { cevrimdisi: true });
  await assert.rejects(C.esitle(t, { gonder: async () => { throw cevrimdisi; }, kaydet: depo.yaz }), /ulaşılamıyor/);
  // Uygulama kapanıp açıldı: taslak depodan okunur
  const geri = await depo.oku(t.anahtar);
  assert.equal(C.ozet(geri).bekleyen, 4);
  const sunucu = sahteSunucu();
  let istek = 0;
  // İlk istek sunucuda işlendi ama yanıt yolda kayboldu
  const kayipli = async (govde) => {
    istek++;
    const yanit = await sunucu.gonder(govde);
    if (istek === 1) throw Object.assign(new Error('Sunucuya ulaşılamıyor'), { cevrimdisi: true });
    return yanit;
  };
  await assert.rejects(C.esitle(geri, { gonder: kayipli, kaydet: depo.yaz }));
  assert.equal(C.ozet(geri).bekleyen, 4, 'yanıt gelmediği için hâlâ bekliyor');
  assert.equal(await C.esitle(geri, { gonder: kayipli, kaydet: depo.yaz }), 4);
  assert.equal(sunucu.sayilan.n, 4, 'yeniden gönderim sayacı artırmadı');
  assert.equal(C.ozet(geri).bekleyen, 0);
  assert.equal(C.ozet(geri).onayli, 4, 'sayım adedi dönen ayni_okuma yanıtı bizim okumamız sayılır');
  assert.equal(geri.okumalar[0].sonuc.ilac_adi, 'Deneme Urun 1');
  // Gönderilen bir daha gönderilmez; bölüm ayrı bir istekle kapanır.
  assert.equal(await C.esitle(geri, { gonder: kayipli, kaydet: depo.yaz }), 0);
  assert.equal(istek, 2);
  geri.bolum.durum = 'bitti';
  let kapanis = 0;
  await C.esitle(geri, {
    gonder: kayipli,
    kaydet: depo.yaz,
    kapat: async ({ surum, son_sira, kayit_sayisi }) => {
      kapanis++;
      return { bolum: { id: 1, durum: 'bitti', surum, son_sira, kayit_sayisi } };
    }
  });
  assert.equal(istek, 2);
  assert.equal(kapanis, 1);
  assert.equal((await depo.oku(t.anahtar)).bolum.gonderilen_durum, 'bitti');
});

test('başka telefonda sayılmış kutu yerel sayaçtan düşer; kapanmış sayım taslağı kilitler', async () => {
  const t = taslakYap();
  C.okumaEkle(t, kod('Z1'), { kimlik });
  await C.esitle(t, {
    gonder: async (g) => ({
      bolum: { id: 1, durum: 'acik', surum: 1, son_sira: 1, kayit_sayisi: 1 },
      sonuclar: g.okumalar.map((o) => ({ id: o.id, durum: 'zaten', ayni_okuma: false }))
    }),
    kaydet: async () => {}
  });
  assert.deepEqual([C.ozet(t).onayli, C.ozet(t).tekrar], [0, 1]);
  C.okumaEkle(t, kod('Z2'), { kimlik });
  const kapali = Object.assign(new Error('Sayım kapanmış'), { durum: 409, kod: 'SAYIM_KAPALI' });
  await assert.rejects(C.esitle(t, { gonder: async () => { throw kapali; }, kaydet: async () => {} }));
  assert.equal(t.kapali, true);
  assert.equal(await C.esitle(t, { gonder: async () => assert.fail('gönderilmemeli'), kaydet: async () => {} }), 0);
});

test('localStorage deposu: dolu depolama hatası saklanmış gibi gösterilmez', async () => {
  // localStorage gibi: kayıtlar nesnenin kendi alanları, yöntemler sayılmaz
  const ls = {};
  Object.defineProperties(ls, {
    getItem: { value: (k) => (Object.hasOwn(ls, k) ? ls[k] : null) },
    setItem: { value: (k, v) => { ls[k] = String(v); } },
    removeItem: { value: (k) => { delete ls[k]; } }
  });
  ls['eczanem:dil'] = 'tr';
  const depo = C.yerelDepo(ls);
  const t = taslakYap();
  C.okumaEkle(t, kod('L1'), { kimlik });
  await depo.yaz(t);
  assert.equal((await depo.hepsi()).length, 1);
  assert.equal((await depo.oku(t.anahtar)).okumalar[0].seri_no, 'L1');
  const dolu = C.yerelDepo({ setItem() { throw new Error('QuotaExceededError'); } });
  await assert.rejects(dolu.yaz(t), /Quota/);
  await depo.temizle();
  assert.equal((await depo.hepsi()).length, 0);
  assert.equal(ls['eczanem:dil'], 'tr', 'başka kayıtlara dokunulmaz');
});

test('gerçek sunucuyla: taslak paketler hâlinde gider, kayıp yanıttan sonra yeniden gönderim stoğu iki kez saymaz', async () => {
  const s = await sunucuBaslat();
  try {
    const eczaci = await girisliIstemci(s.base, 'eczaci');
    const sayim = (await eczaci.post('/api/sayimlar', { tur: 'karekod' })).data;
    const t = C.yeniTaslak({ sahip: '2:1', sayimId: sayim.id, bolumAdi: 'Raf C1' });
    for (let i = 0; i < 5; i++) C.okumaEkle(t, kod('G' + i));
    let kayip = true;
    let ilkYanit;
    const gonder = async (govde) => {
      const r = await eczaci.post(`/api/raf-sayim/${sayim.id}/okumalar`, govde);
      if (r.status !== 200) throw Object.assign(new Error(r.data.error), { durum: r.status, kod: r.data.kod });
      if (kayip) {
        kayip = false;
        ilkYanit = r.data;
        throw Object.assign(new Error('Sunucuya ulaşılamıyor'), { cevrimdisi: true });
      }
      if (r.data.sonuclar[0]?.id === ilkYanit.sonuclar[0].id) {
        assert.deepEqual(r.data.sonuclar, ilkYanit.sonuclar);
        assert.equal(r.data.bolum.surum, ilkYanit.bolum.surum);
      }
      return r.data;
    };
    await assert.rejects(C.esitle(t, { gonder, kaydet: async () => {}, paket: 2 }));
    assert.equal(await C.esitle(t, { gonder, kaydet: async () => {}, paket: 2 }), 5);
    const sonuc = (await eczaci.get(`/api/raf-sayim/${sayim.id}/sonuc`)).data;
    assert.equal(sonuc.satirlar.find((x) => x.id === 1).sayilan, 5);
    assert.equal(sonuc.bolumler[0].okunan, 5);
    assert.equal(C.ozet(t).onayli, 5);
    await eczaci.post(`/api/sayimlar/${sayim.id}/iptal`, {});
  } finally {
    await s.kapat();
  }
});

// Sahte IndexedDB: artımlı yazma, v1->v2 geçişi ve yazma/kota hatalarını sınamak için
function sahteIdb({ baslangicTaslaklar = [], yazmaHatasi = null } = {}) {
  const depolar = new Map();
  let yazmaSayaci = { taslaklar: 0, okumalar: 0 };
  let aktifHata = yazmaHatasi;
  if (baslangicTaslaklar.length) {
    const m = new Map();
    for (const t of baslangicTaslaklar) m.set(t.anahtar, JSON.parse(JSON.stringify(t)));
    depolar.set('taslaklar', { keyPath: 'anahtar', veri: m, indeksler: new Map() });
  }
  const db = {
    objectStoreNames: { contains: (ad) => depolar.has(ad) },
    createObjectStore(ad, { keyPath }) {
      const s = { keyPath, veri: new Map(), indeksler: new Map() };
      depolar.set(ad, s);
      return {
        createIndex(iAd, alan) { s.indeksler.set(iAd, alan); }
      };
    },
    transaction(adlar, mod) {
      const tx = { oncomplete: null, onerror: null, onabort: null, error: null, abort() {} };
      const kuyruk = [];
      let bozuldu = false;
      const bitir = () => {
        if (bozuldu) return;
        for (const fn of kuyruk) {
          try {
            fn();
          } catch (e) {
            bozuldu = true;
            tx.error = e;
            if (tx.onerror) tx.onerror();
            return;
          }
        }
        if (tx.oncomplete) tx.oncomplete();
      };
      queueMicrotask(bitir);
      tx.objectStore = (ad) => {
        const s = depolar.get(ad);
        if (!s) throw new Error('Tablo yok: ' + ad);
        const istekYap = (islem) => {
          const r = { onsuccess: null, onerror: null, result: undefined, error: null };
          kuyruk.push(() => {
            r.result = islem();
            if (r.onsuccess) r.onsuccess();
          });
          return r;
        };
        return {
          put(deger) {
            return istekYap(() => {
              if (mod === 'readwrite' && aktifHata) throw aktifHata;
              if (ad === 'taslaklar') yazmaSayaci.taslaklar++;
              if (ad === 'okumalar') yazmaSayaci.okumalar++;
              s.veri.set(deger[s.keyPath], JSON.parse(JSON.stringify(deger)));
              return deger[s.keyPath];
            });
          },
          get(k) { return istekYap(() => (s.veri.has(k) ? JSON.parse(JSON.stringify(s.veri.get(k))) : undefined)); },
          getAll() { return istekYap(() => [...s.veri.values()].map((v) => JSON.parse(JSON.stringify(v)))); },
          delete(k) { return istekYap(() => { s.veri.delete(k); }); },
          clear() { return istekYap(() => { s.veri.clear(); }); },
          index(iAd) {
            const alan = s.indeksler.get(iAd);
            return {
              getAll(deger) {
                return istekYap(() => [...s.veri.values()].filter((v) => v[alan] === deger).map((v) => JSON.parse(JSON.stringify(v))));
              },
              getAllKeys(deger) {
                return istekYap(() => [...s.veri.values()].filter((v) => v[alan] === deger).map((v) => v[s.keyPath]));
              }
            };
          }
        };
      };
      return tx;
    }
  };
  return {
    depolar,
    yazmaSayaci,
    hataAyarla: (e) => { aktifHata = e; },
    idb: {
      open() {
        const r = { result: db, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
        queueMicrotask(() => {
          if (r.onupgradeneeded) r.onupgradeneeded();
          if (r.onsuccess) r.onsuccess();
        });
        return r;
      }
    }
  };
}

test('IndexedDB deposu artımlı yazar: yeni okumada önceki yüzlerce kayıt yeniden kopyalanmaz', async () => {
  const sahte = sahteIdb();
  const depo = C.idbDepo(sahte.idb);
  assert.equal(depo.kalici, true);
  assert.equal(depo.yaz.artimli, true);
  const t = taslakYap(11);
  for (let i = 0; i < 200; i++) C.okumaEkle(t, kod('INC' + i), { kimlik });
  await C.taslakKaydet(t, depo.yaz, { kalici: depo.kalici });
  assert.equal(sahte.yazmaSayaci.okumalar, 200);
  // 1 yeni okuma eklendiğinde yalnız 1 kayıt okumalar tablosuna yazılmalı
  sahte.yazmaSayaci.okumalar = 0;
  C.okumaEkle(t, kod('INC200'), { kimlik });
  await C.taslakKaydet(t, depo.yaz, { kalici: depo.kalici });
  assert.equal(sahte.yazmaSayaci.okumalar, 1);
  // Meta kaydında okumalar dizisi şişirilmez
  const meta = sahte.depolar.get('taslaklar').veri.get(t.anahtar);
  assert.equal(meta.artimli, true);
  assert.equal(meta.okumalar, undefined);
  assert.equal(meta.okuma_sayisi, 201);
  // Geri okunduğunda tüm okumalar sırasıyla ve yerel_kayit:true döner
  const geri = await depo.oku(t.anahtar);
  assert.equal(geri.okumalar.length, 201);
  assert.equal(geri.okumalar[0].seri_no, 'INC0');
  assert.equal(geri.okumalar[200].seri_no, 'INC200');
  assert.equal(C.kutuDurumu(geri.okumalar[200]), 'kaydedildi');
  // Silme hem üst veriyi hem okumaları temizler
  await depo.sil(t.anahtar);
  assert.equal(sahte.depolar.get('taslaklar').veri.size, 0);
  assert.equal(sahte.depolar.get('okumalar').veri.size, 0);
});

test('kota dolması ve kalıcı depolama yokluğunda okuma kaydedilmiş sayılmaz, tekrar denemede kurtarılır', async () => {
  const t = taslakYap(12);
  const ilk = C.okumaEkle(t, kod('KOTA1'), { kimlik }).okuma;
  // Bellek deposuna düşme (kalici: false) reddedilir
  await assert.rejects(
    C.taslakKaydet(t, C.bellekDepo().yaz, { kalici: false }),
    (e) => e.kod === 'KALICI_DEPO_YOK'
  );
  assert.equal(C.kutuDurumu(ilk), 'okundu');
  assert.equal(C.depoHataSinifla({ kod: 'KALICI_DEPO_YOK' }).tur, 'kalici_yok');
  // IndexedDB kota hatası
  const kotaHatasi = Object.assign(new Error('QuotaExceededError'), { name: 'QuotaExceededError' });
  const sahte = sahteIdb({ yazmaHatasi: kotaHatasi });
  const depo = C.idbDepo(sahte.idb);
  await assert.rejects(C.taslakKaydet(t, depo.yaz, { kalici: depo.kalici }), /QuotaExceededError/);
  assert.equal(C.kutuDurumu(ilk), 'okundu', 'yazma hatasında kaydedildi olmamalı');
  assert.equal(C.depoHataSinifla(kotaHatasi).tur, 'kota');
  // Yer açılıp tekrar denenince kalıcı kayıt tamamlanır
  sahte.hataAyarla(null);
  await C.taslakKaydet(t, depo.yaz, { kalici: depo.kalici });
  assert.equal(C.kutuDurumu(ilk), 'kaydedildi');
  assert.equal((await depo.oku(t.anahtar)).okumalar.length, 1);
});

test('güncelleme öncesi v1 taslakları yeni sürümde açılır ve artımlı biçime geçer', async () => {
  const eskiTaslak = {
    surum: 1,
    anahtar: '5:2:19:eski-raf-1',
    sahip: '5:2',
    sayim_id: 19,
    bolum: { istemci_id: 'eski-raf-1', ad: 'Eski Raf', durum: 'acik', baslangic: 1000, gonderilen_durum: null, sunucu_id: null },
    okumalar: [
      { id: 'eski-okuma-1', anahtar: 'S|08699504010012|V1A', gtin: '08699504010012', seri_no: 'V1A', ham: kod('V1A'), zaman: 1001, gonderildi: false, sonuc: null }
    ],
    kapali: false,
    olusturma: 1000,
    guncelleme: 1001
  };
  const sahte = sahteIdb({ baslangicTaslaklar: [eskiTaslak] });
  const depo = C.idbDepo(sahte.idb);
  const acilan = await depo.oku(eskiTaslak.anahtar);
  assert.equal(acilan.surum, C.TASLAK_SURUMU);
  assert.equal(acilan.kullanici_id, 5);
  assert.equal(acilan.sube_id, 2);
  assert.equal(acilan.okumalar.length, 1);
  assert.equal(C.kutuDurumu(acilan.okumalar[0]), 'kaydedildi');
  // Üzerine yeni okuma ekleyip kaydedince v2 artımlı olarak saklanır
  C.okumaEkle(acilan, kod('V2B'), { kimlik });
  await C.taslakKaydet(acilan, depo.yaz, { kalici: depo.kalici });
  const tekrar = await depo.oku(eskiTaslak.anahtar);
  assert.equal(tekrar.okumalar.length, 2);
  assert.deepEqual(tekrar.okumalar.map((o) => o.seri_no), ['V1A', 'V2B']);
});

test('kuyruk ve eşitleme hesap, şube, sayım ve rafla sınırlıdır; sahipTemizle başka hesabı silmez', async () => {
  const t = C.yeniTaslak({ sahip: '3:1', kullaniciId: 3, subeId: 1, sayimId: 40, bolumAdi: 'Raf K1', kimlik: 'raf-k1' });
  for (let i = 0; i < 4; i++) C.okumaEkle(t, kod('KAP' + i), { kimlik });
  assert.equal(C.taslakKapsamaUygunMu(t, { sahip: '3:1', kullaniciId: 3, subeId: 1, sayimId: 40, bolumId: 'raf-k1' }), true);
  assert.equal(C.taslakKapsamaUygunMu(t, { sahip: '4:1', kullaniciId: 4, subeId: 1, sayimId: 40, bolumId: 'raf-k1' }), false, 'farklı hesap');
  assert.equal(C.taslakKapsamaUygunMu(t, { sahip: '3:2', kullaniciId: 3, subeId: 2, sayimId: 40, bolumId: 'raf-k1' }), false, 'farklı şube');
  assert.equal(C.taslakKapsamaUygunMu(t, { sahip: '3:1', kullaniciId: 3, subeId: 1, sayimId: 41, bolumId: 'raf-k1' }), false, 'farklı sayım');
  assert.equal(C.taslakKapsamaUygunMu(t, { sahip: '3:1', kullaniciId: 3, subeId: 1, sayimId: 40, bolumId: 'raf-k2' }), false, 'farklı raf');

  let cagri = 0;
  let aktifSube = 1;
  const gonderilen = await C.esitle(t, {
    paket: 2,
    kapsam: () => ({ sahip: `3:${aktifSube}`, kullaniciId: 3, subeId: aktifSube, sayimId: 40, bolumId: 'raf-k1' }),
    kaydet: async () => {},
    gonder: async (govde) => {
      cagri++;
      aktifSube = 2; // İlk paketten sonra şube değişti: ikinci paket gönderilmemeli
      return {
        bolum: { id: 1, durum: 'acik', surum: 1, son_sira: 2, kayit_sayisi: 2 },
        sonuclar: govde.okumalar.map(({ id }) => ({ id, durum: 'eklendi', sayilan: 1 }))
      };
    }
  });
  assert.equal(cagri, 1);
  assert.equal(gonderilen, 2);
  assert.equal(C.ozet(t).bekleyen, 2);

  // sahipTemizle yalnız ilgili hesap:şubeyi temizler
  const depo = C.bellekDepo();
  const diger = C.yeniTaslak({ sahip: '9:2', sayimId: 40, bolumAdi: 'Diğer Raf', kimlik: 'raf-d1' });
  await depo.yaz(t);
  await depo.yaz(diger);
  await depo.sahipTemizle('3:1');
  const kalan = await depo.hepsi();
  assert.equal(kalan.length, 1);
  assert.equal(kalan[0].sahip, '9:2');
});
