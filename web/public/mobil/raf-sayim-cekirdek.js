// Eczam Mobil — karekodla raf sayımının ekrandan bağımsız çekirdeği: okuma tekilleştirme, telefondaki
// kalıcı taslak (IndexedDB, yoksa localStorage) ve bağlantı gelince tek seferlik gönderim.
// Taslak düz JSON'dur; her okuma telefonda bir kimlik alır. Sunucu (sayım, GTIN, seri) ve (sayım, okuma kimliği)
// ile tekildir; yanıt kaybolup paket yeniden gönderilse de sayaç artmaz.
/* global module, require */
(function (kok, fabrika) {
  if (typeof module === 'object' && module.exports) module.exports = fabrika(require('./gs1.js'), kok);
  else kok.EczamRafSayimCekirdek = fabrika(kok.EczamGS1, kok);
})(typeof globalThis !== 'undefined' ? globalThis : this, function (GS1, kok) {
  'use strict';
  const TASLAK_SURUMU = 1;
  // Kamera aynı kutuyu görmeye devam ederken yeni bir okuma veya tekrar olayı oluşmaz.
  const SERISIZ_BEKLEME = 2000;
  const PAKET = 200;
  const SAYAC_DURUMLARI = Object.freeze({
    onayli: { ad: 'Onaylı', simge: '✓', renk: '#1fbf75' },
    bekleyen: { ad: 'Bekleyen', simge: '◷', renk: '#f3b33d' },
    tekrar: { ad: 'Tekrar', simge: '↶', renk: '#bd9aff' },
    kontrol: { ad: 'Kontrol', simge: '!', renk: '#e5484d' }
  });
  const KONTROL_NEDENLERI = Object.freeze({ bozuk: 'Karekod okunamadı', skt_belirsiz: 'Karekoddaki tarih eksik veya geçersiz', katalogda_yok: 'Katalogda yok', kapsam_disi: 'Sayım kapsamı dışında' });

  function kutuDurumu(okuma) {
    if (okuma.yerel_kontrol) return 'kontrol';
    if (!okuma.gonderildi || !okuma.sonuc) return okuma.yerel_kayit === false ? 'okundu' : 'kaydedildi';
    const { durum, sayilan, sayima_alindi: sayimaAlindi } = okuma.sonuc;
    // Eski taslaklarda kayıp yanıtın tekrarı da "eklendi" olarak saklanıyordu.
    if (durum === 'eklendi') return (sayimaAlindi ?? (sayilan > 0)) ? 'onayli' : 'kontrol';
    return durum === 'zaten' ? 'tekrar' : 'kontrol';
  }

  const sunucuSayaclari = (veri) => ({
    onayli: veri.okuma_sayaclari?.onayli ?? null,
    bekleyen: null,
    tekrar: null,
    kontrol: veri.okuma_sayaclari?.kontrol ?? veri.ozet.sistemde_yok_kutu
  });

  const yeniKimlik = () => (kok.crypto && typeof kok.crypto.randomUUID === 'function'
    ? kok.crypto.randomUUID()
    : 'k' + Date.now().toString(36) + Math.random().toString(36).slice(2, 12));

  function yerelGun(t = new Date()) {
    const d = new Date(t.getTime() - t.getTimezoneOffset() * 60000);
    return d.toISOString().slice(0, 10);
  }

  // SKT uyarısı: geçmiş, yakın (6 ay içinde) ya da iyi
  function sktDurumu(skt, bugun = yerelGun(), ayEsigi = 6) {
    if (!skt || !/^\d{4}-\d{2}-\d{2}$/.test(skt)) return null;
    const tarih = new Date(skt + 'T00:00:00Z');
    if (!Number.isFinite(tarih.getTime()) || tarih.toISOString().slice(0, 10) !== skt) return null;
    if (skt < bugun) return 'gecmis';
    const [y, a, g] = bugun.split('-').map(Number);
    const sinir = new Date(Date.UTC(y, a - 1 + ayEsigi, g)).toISOString().slice(0, 10);
    return skt < sinir ? 'yakin' : 'iyi';
  }

  function yeniTaslak({ sahip, sayimId, bolumAdi, simdi = Date.now(), kimlik = yeniKimlik() }) {
    const ad = String(bolumAdi || '').trim().slice(0, 80);
    if (!ad) throw new Error('Raf/bölüm adı yazın');
    return {
      surum: TASLAK_SURUMU,
      anahtar: `${sahip}:${sayimId}:${kimlik}`,
      sahip,
      sayim_id: sayimId,
      bolum: { istemci_id: kimlik, ad, durum: 'acik', baslangic: simdi, gonderilen_durum: null, sunucu_id: null },
      okumalar: [],
      kapali: false,
      olusturma: simdi,
      guncelleme: simdi
    };
  }

  // Çalışma anı durumu (kalıcı değil): seri numaralı kutu dizini ve kodların son görülme zamanı.
  const dizinler = new WeakMap();
  function dizin(taslak) {
    let d = dizinler.get(taslak);
    if (!d) {
      d = { seriler: new Map(), kontroller: new Map(), gorulen: new Map() };
      for (const o of taslak.okumalar) {
        if (o.yerel_kontrol) d.kontroller.set(o.anahtar, o);
        else if (!o.seri_yok && o.anahtar) d.seriler.set(o.anahtar, o);
      }
      dizinler.set(taslak, d);
    }
    return d;
  }

  // Bir okutma sonucunu taslağa işler. Dönüş durumu:
  // yeni, zaten, bekle, kontrol (yerel inceleme kaydı), bozuk, tanimsiz, bos.
  // elle: kullanıcı kodu kendisi girdi; serisiz barkod bekleme süresine takılmaz.
  function okumaEkle(taslak, hamMetin, { simdi = Date.now(), kimlik = yeniKimlik, bugun = yerelGun(new Date(simdi)), elle = false } = {}) {
    const ham = String(hamMetin ?? '').trim();
    if (!ham) return { durum: 'bos' };
    if (ham.length > 240) return { durum: 'bozuk' };
    const d = dizin(taslak);
    const { karekod: k, barkod, hata, gtin } = GS1.rafOkumasiCoz(ham);
    if (hata === 'skt_belirsiz' || hata === 'bozuk') {
      const anahtar = GS1.normallestir(ham);
      const onceki = d.kontroller.get(anahtar);
      if (onceki) return { durum: 'kontrol', okuma: onceki };
      const kontrol = { id: kimlik(), ham, anahtar, gtin, zaman: simdi, yerel_kontrol: true, yerel_kayit: false, gonderildi: false, sonuc: { durum: hata } };
      d.kontroller.set(anahtar, kontrol);
      taslak.okumalar.push(kontrol);
      taslak.guncelleme = simdi;
      return { durum: 'kontrol', okuma: kontrol, yeni: true };
    }
    if (hata) return { durum: hata };
    let okuma;
    if (k && k.seri_no) {
      const anahtar = `S|${GS1.gtinAnahtar(k.gtin)}|${k.seri_no}`;
      const onceki = d.seriler.get(anahtar);
      const son = d.gorulen.get(anahtar);
      d.gorulen.set(anahtar, simdi);
      if (onceki) {
        const bildir = elle || (son !== undefined && simdi - son >= SERISIZ_BEKLEME);
        if (bildir) taslak.yerel_tekrar = (taslak.yerel_tekrar || 0) + 1;
        return { durum: 'zaten', okuma: onceki, bildir };
      }
      okuma = { anahtar, gtin: GS1.gtinAnahtar(k.gtin), seri_no: k.seri_no, skt: k.skt, parti_no: k.parti_no, seri_yok: false };
      d.seriler.set(anahtar, okuma);
    } else {
      const gtin = GS1.gtinAnahtar(k ? k.gtin : barkod);
      const anahtar = `B|${gtin}`;
      const son = d.gorulen.get(anahtar);
      d.gorulen.set(anahtar, simdi);
      if (!elle && son !== undefined && simdi - son < SERISIZ_BEKLEME) return { durum: 'bekle' };
      okuma = { anahtar, gtin, seri_no: null, skt: k ? k.skt : null, parti_no: k ? k.parti_no : null, seri_yok: true };
    }
    Object.assign(okuma, { id: kimlik(), ham, zaman: simdi, skt_durumu: sktDurumu(okuma.skt, bugun), yerel_kayit: false, gonderildi: false, sonuc: null });
    taslak.okumalar.push(okuma);
    taslak.guncelleme = simdi;
    return { durum: 'yeni', okuma };
  }

  const gonderilecekler = (taslak, limit = PAKET) => taslak.okumalar.filter((o) => !o.gonderildi && !o.yerel_kontrol).slice(0, limit);

  // Kayıp yanıtın tekrarında ilk okumanın kayıtlı kabulü kullanılır.
  function yanitIsle(taslak, yanit) {
    const kimlige = new Map(taslak.okumalar.map((o) => [o.id, o]));
    const guncellenen = [];
    for (const s of (yanit && yanit.sonuclar) || []) {
      const o = kimlige.get(s.id);
      if (!o) continue;
      o.gonderildi = true;
      let durum = s.durum;
      if (durum === 'zaten' && s.ayni_okuma) {
        durum = (s.sayima_alindi ?? (s.sayilan > 0)) ? 'eklendi' : s.ilac_id ? 'kapsam_disi' : 'katalogda_yok';
      }
      o.sonuc = {
        durum, sayima_alindi: durum === 'eklendi' && s.sayima_alindi !== false,
        ilac_id: s.ilac_id ?? null, ilac_adi: s.ilac_adi ?? null, sayilan: s.sayilan ?? null
      };
      if (s.ilac_adi && !o.ilac_adi) o.ilac_adi = s.ilac_adi;
      guncellenen.push(o);
    }
    if (yanit && yanit.bolum) {
      taslak.bolum.sunucu_id = yanit.bolum.id;
      taslak.bolum.gonderilen_durum = yanit.bolum.durum;
    }
    return guncellenen;
  }

  // Bekleyen okumaları paketler hâlinde gönderir. gonder(govde) sunucu yanıtını döner, kaydet(taslak) kalıcı yazar.
  // Her paketten sonra taslak kaydedilir; ağ koparsa kalan okumalar bir sonraki denemede gider.
  async function esitle(taslak, { gonder, kaydet, paket = PAKET }) {
    let gonderilen = 0;
    for (let tur = 0; tur < 1000; tur++) {
      if (taslak.kapali) break;
      const parca = gonderilecekler(taslak, paket);
      const bolumBekliyor = taslak.bolum.gonderilen_durum !== taslak.bolum.durum;
      if (!parca.length && !bolumBekliyor) break;
      const { istemci_id: istemciId, ad, durum } = taslak.bolum;
      let yanit;
      try {
        yanit = await gonder({ bolum: { istemci_id: istemciId, ad, durum }, okumalar: parca.map((o) => ({ id: o.id, ham: o.ham })) });
      } catch (e) {
        if (e && (e.kod === 'SAYIM_KAPALI' || e.durum === 404)) {
          taslak.kapali = true;
          await kaydet(taslak);
        }
        throw e;
      }
      yanitIsle(taslak, yanit);
      gonderilen += parca.length;
      await kaydet(taslak);
    }
    return gonderilen;
  }

  function ozet(taslak) {
    const o = { onayli: 0, bekleyen: 0, tekrar: taslak.yerel_tekrar || 0, kontrol: 0, okundu: 0, kaydedildi: 0, seri_yok: 0, skt_gecmis: 0, skt_yakin: 0 };
    for (const x of taslak.okumalar) {
      const durum = kutuDurumu(x);
      o[durum]++;
      if (durum === 'okundu' || durum === 'kaydedildi') o.bekleyen++;
      if (durum === 'tekrar' || durum === 'kontrol') continue;
      if (x.seri_yok) o.seri_yok++;
      if (x.skt_durumu === 'gecmis') o.skt_gecmis++;
      if (x.skt_durumu === 'yakin') o.skt_yakin++;
    }
    return o;
  }

  // ---------- Kalıcı depo ----------
  const VT_ADI = 'eczam-raf-sayim';
  const TABLO = 'taslaklar';
  const YEREL_ONEK = 'eczanem:raf-taslak:';
  const kopya = (v) => JSON.parse(JSON.stringify(v));

  async function taslakKaydet(taslak, yaz, { kalici = true } = {}) {
    const yazilan = taslak.okumalar.filter((o) => o.yerel_kayit === false);
    if (!kalici || !yazilan.length) return yaz(taslak);
    await yaz({ ...taslak, okumalar: taslak.okumalar.map((o) => ({ ...o, yerel_kayit: true })) });
    for (const o of yazilan) o.yerel_kayit = true;
  }

  function idbDepo(idb) {
    let acilis = null;
    const vt = () => acilis || (acilis = new Promise((tamam, hata) => {
      const r = idb.open(VT_ADI, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(TABLO, { keyPath: 'anahtar' });
      r.onsuccess = () => tamam(r.result);
      r.onerror = () => { acilis = null; hata(r.error); };
    }));
    const islem = async (mod, fn) => {
      const db = await vt();
      return new Promise((tamam, hata) => {
        const tx = db.transaction(TABLO, mod);
        let sonuc;
        const r = fn(tx.objectStore(TABLO));
        if (r) r.onsuccess = () => { sonuc = r.result; };
        tx.oncomplete = () => tamam(sonuc);
        tx.onerror = () => hata(tx.error);
        tx.onabort = () => hata(tx.error || new Error('Taslak kaydedilemedi'));
      });
    };
    return {
      tur: 'indexeddb',
      oku: (anahtar) => islem('readonly', (st) => st.get(anahtar)),
      yaz: (taslak) => islem('readwrite', (st) => st.put(kopya(taslak))),
      sil: (anahtar) => islem('readwrite', (st) => st.delete(anahtar)),
      hepsi: () => islem('readonly', (st) => st.getAll()).then((l) => l || []),
      temizle: () => islem('readwrite', (st) => st.clear())
    };
  }

  function yerelDepo(ls) {
    const anahtarlar = () => Object.keys(ls).filter((k) => k.startsWith(YEREL_ONEK));
    const oku = (k) => { try { return JSON.parse(ls.getItem(k)); } catch { return null; } };
    return {
      tur: 'localstorage',
      oku: async (anahtar) => oku(YEREL_ONEK + anahtar),
      // Depolama doluysa hata fırlatır: okuma kaydedilmiş gibi gösterilmez
      yaz: async (taslak) => { ls.setItem(YEREL_ONEK + taslak.anahtar, JSON.stringify(taslak)); },
      sil: async (anahtar) => { ls.removeItem(YEREL_ONEK + anahtar); },
      hepsi: async () => anahtarlar().map(oku).filter(Boolean),
      temizle: async () => { anahtarlar().forEach((k) => ls.removeItem(k)); }
    };
  }

  function bellekDepo() {
    const m = new Map();
    return {
      tur: 'bellek',
      oku: async (a) => (m.has(a) ? kopya(m.get(a)) : undefined),
      yaz: async (t) => { m.set(t.anahtar, kopya(t)); },
      sil: async (a) => { m.delete(a); },
      hepsi: async () => [...m.values()].map(kopya),
      temizle: async () => { m.clear(); }
    };
  }

  let varsayilan = null;
  function depo() {
    if (varsayilan) return varsayilan;
    try {
      if (kok.indexedDB) varsayilan = idbDepo(kok.indexedDB);
      else if (kok.localStorage) varsayilan = yerelDepo(kok.localStorage);
    } catch { /* Gizli tarama gibi durumlarda depolama kapalı olabilir. */ }
    return varsayilan || (varsayilan = bellekDepo());
  }
  const depoTemizle = () => depo().temizle().catch(() => {});

  return {
    SERISIZ_BEKLEME, PAKET, SAYAC_DURUMLARI, KONTROL_NEDENLERI, kutuDurumu, sunucuSayaclari,
    yeniKimlik, yerelGun, sktDurumu, yeniTaslak, okumaEkle, gonderilecekler, yanitIsle, esitle, ozet, taslakKaydet,
    depo, depoTemizle, idbDepo, yerelDepo, bellekDepo
  };
});
