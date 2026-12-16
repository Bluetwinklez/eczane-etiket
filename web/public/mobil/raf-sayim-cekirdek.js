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
  // Seri numarası olmayan barkod kameradan kaybolmadan tekrar sayılmaz: son görülmeden bu kadar ms geçmeli
  const SERISIZ_BEKLEME = 2000;
  const PAKET = 200;
  const SAYILMAYAN = new Set(['zaten', 'bozuk', 'katalogda_yok', 'kapsam_disi']);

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

  // Çalışma anı durumu (kalıcı değil): seri numaralı kutu dizini ve serisiz barkodların son görülme zamanı
  const dizinler = new WeakMap();
  function dizin(taslak) {
    let d = dizinler.get(taslak);
    if (!d) {
      d = { seriler: new Map(), gorulen: new Map() };
      for (const o of taslak.okumalar) if (!o.seri_yok && o.anahtar) d.seriler.set(o.anahtar, o);
      dizinler.set(taslak, d);
    }
    return d;
  }

  // Bir okutma sonucunu taslağa işler. Dönüş durumu:
  // yeni (sayıldı), zaten (bu kutu bu taslakta zaten var), bekle (serisiz barkod hâlâ kamerada), bozuk, tanimsiz, bos.
  // elle: kullanıcı kodu kendisi girdi; serisiz barkod bekleme süresine takılmaz.
  function okumaEkle(taslak, hamMetin, { simdi = Date.now(), kimlik = yeniKimlik, bugun = yerelGun(new Date(simdi)), elle = false } = {}) {
    const ham = String(hamMetin ?? '').trim();
    if (!ham) return { durum: 'bos' };
    if (ham.length > 240) return { durum: 'bozuk' };
    const d = dizin(taslak);
    const k = GS1.karekodCoz(ham);
    let okuma;
    if (k && k.seri_no) {
      const anahtar = `S|${GS1.gtinAnahtar(k.gtin)}|${k.seri_no}`;
      const onceki = d.seriler.get(anahtar);
      if (onceki) return { durum: 'zaten', okuma: onceki };
      okuma = { anahtar, gtin: GS1.gtinAnahtar(k.gtin), seri_no: k.seri_no, skt: k.skt, parti_no: k.parti_no, seri_yok: false };
      d.seriler.set(anahtar, okuma);
    } else if (k || GS1.barkodMu(ham)) {
      const gtin = GS1.gtinAnahtar(k ? k.gtin : ham);
      const anahtar = `B|${gtin}`;
      const son = d.gorulen.get(anahtar);
      d.gorulen.set(anahtar, simdi);
      if (!elle && son !== undefined && simdi - son < SERISIZ_BEKLEME) return { durum: 'bekle' };
      okuma = { anahtar, gtin, seri_no: null, skt: k ? k.skt : null, parti_no: k ? k.parti_no : null, seri_yok: true };
    } else {
      // GS1 karekoda benzeyen ama çözülemeyen (yarım okunmuş, bozuk basılmış) kod ayrı bildirilir
      return { durum: GS1.karekodMu(ham) || /^(\][A-Za-z]\d)?\(?01\)?\d{14}/.test(ham) ? 'bozuk' : 'tanimsiz' };
    }
    Object.assign(okuma, { id: kimlik(), ham, zaman: simdi, skt_durumu: sktDurumu(okuma.skt, bugun), gonderildi: false, sonuc: null });
    taslak.okumalar.push(okuma);
    taslak.guncelleme = simdi;
    return { durum: 'yeni', okuma };
  }

  const gonderilecekler = (taslak, limit = PAKET) => taslak.okumalar.filter((o) => !o.gonderildi).slice(0, limit);

  // Sunucu yanıtını taslağa işler. "zaten" + ayni_okuma: önceki gönderimin yanıtı kaybolmuş, kutu bizim sayımımız.
  function yanitIsle(taslak, yanit) {
    const kimlige = new Map(taslak.okumalar.map((o) => [o.id, o]));
    const guncellenen = [];
    for (const s of (yanit && yanit.sonuclar) || []) {
      const o = kimlige.get(s.id);
      if (!o) continue;
      o.gonderildi = true;
      const durum = s.durum === 'zaten' && s.ayni_okuma ? 'eklendi' : s.durum;
      o.sonuc = { durum, ilac_id: s.ilac_id ?? null, ilac_adi: s.ilac_adi ?? null, sayilan: s.sayilan ?? null };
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
    const o = { kutu: 0, seri_yok: 0, bekleyen: 0, katalogda_yok: 0, skt_gecmis: 0, skt_yakin: 0, baska_cihazda: 0 };
    for (const x of taslak.okumalar) {
      if (!x.gonderildi) o.bekleyen++;
      const durum = x.sonuc && x.sonuc.durum;
      if (durum === 'zaten') o.baska_cihazda++;
      if (durum === 'katalogda_yok' || durum === 'kapsam_disi') o.katalogda_yok++;
      if (SAYILMAYAN.has(durum)) continue;
      o.kutu++;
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
    SERISIZ_BEKLEME, PAKET, yeniKimlik, yerelGun, sktDurumu, yeniTaslak, okumaEkle, gonderilecekler, yanitIsle, esitle, ozet,
    depo, depoTemizle, idbDepo, yerelDepo, bellekDepo
  };
});
