const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../public/mobil/raf-sayim-cekirdek.js');
const { sunucuBaslat, girisliIstemci } = require('./helpers');

const GS = '\x1d';
const kod = (seri, gtin = '08699504010012', skt = '291231') => `01${gtin}21${seri}${GS}17${skt}${GS}10P1`;
let sayac = 0;
const kimlik = () => `okuma-${String(++sayac).padStart(6, '0')}`;
const taslakYap = (sayimId = 7) => C.yeniTaslak({ sahip: '3:1', sayimId, bolumAdi: 'Raf B2', kimlik: 'bolum-000001' });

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
        bolum: { id: 1, durum: 'acik' },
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
      return { bolum: { id: 1, durum: govde.bolum.durum }, sonuclar };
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
  // Gönderilen bir daha gönderilmez; yalnız bölüm durumu değişince boş paket gider
  assert.equal(await C.esitle(geri, { gonder: kayipli, kaydet: depo.yaz }), 0);
  assert.equal(istek, 2);
  geri.bolum.durum = 'bitti';
  await C.esitle(geri, { gonder: kayipli, kaydet: depo.yaz });
  assert.equal(istek, 3);
  assert.equal((await depo.oku(t.anahtar)).bolum.gonderilen_durum, 'bitti');
});

test('başka telefonda sayılmış kutu yerel sayaçtan düşer; kapanmış sayım taslağı kilitler', async () => {
  const t = taslakYap();
  C.okumaEkle(t, kod('Z1'), { kimlik });
  await C.esitle(t, { gonder: async (g) => ({ sonuclar: g.okumalar.map((o) => ({ id: o.id, durum: 'zaten', ayni_okuma: false })) }), kaydet: async () => {} });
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
    const gonder = async (govde) => {
      const r = await eczaci.post(`/api/raf-sayim/${sayim.id}/okumalar`, govde);
      if (r.status !== 200) throw Object.assign(new Error(r.data.error), { durum: r.status, kod: r.data.kod });
      if (kayip) { kayip = false; throw Object.assign(new Error('Sunucuya ulaşılamıyor'), { cevrimdisi: true }); }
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
