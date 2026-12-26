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
  const TASLAK_SURUMU = 2;
  const VT_SURUMU = 2;
  // Kamera aynı kutuyu görmeye devam ederken yeni bir okuma veya tekrar olayı oluşmaz.
  const SERISIZ_BEKLEME = 2000;
  const PAKET = 200;
  const KAYIT_AYIRICI = '\u001f';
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

  function sayiVeyaNull(v) {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isSafeInteger(n) ? n : null;
  }

  function sahipCoz(sahipDegeri) {
    const parca = String(sahipDegeri || '').split(':');
    return {
      kullaniciId: parca.length >= 1 ? sayiVeyaNull(parca[0]) : null,
      subeId: parca.length >= 2 ? sayiVeyaNull(parca[1]) : null
    };
  }

  function taslakKapsamaUygunMu(taslak, kapsam) {
    if (!taslak || !kapsam) return false;
    const hedefSahip = kapsam.sahip ?? (kapsam.kullaniciId != null && kapsam.subeId != null
      ? `${kapsam.kullaniciId}:${kapsam.subeId}` : null);
    if (!hedefSahip || taslak.sahip !== hedefSahip) return false;
    const cozulmus = sahipCoz(taslak.sahip);
    const tKullanici = taslak.kullanici_id ?? cozulmus.kullaniciId;
    const tSube = taslak.sube_id ?? cozulmus.subeId;
    if (kapsam.kullaniciId != null && tKullanici != null && Number(tKullanici) !== Number(kapsam.kullaniciId)) return false;
    if (kapsam.subeId != null && tSube != null && Number(tSube) !== Number(kapsam.subeId)) return false;
    if (kapsam.sayimId != null && Number(taslak.sayim_id) !== Number(kapsam.sayimId)) return false;
    if (kapsam.bolumId != null && taslak.bolum?.istemci_id !== kapsam.bolumId) return false;
    return true;
  }

  function depoHataSinifla(hata) {
    const ad = String(hata?.name || '');
    const mesaj = String(hata?.message || '');
    if (hata?.kod === 'KALICI_DEPO_YOK') {
      return {
        tur: 'kalici_yok',
        mesaj: 'Bu tarayıcıda kalıcı telefon depolaması kapalı. Veri kaybını önlemek için tarama durduruldu.'
      };
    }
    if (ad === 'QuotaExceededError' || /quota|dolu|storage full|space/i.test(mesaj)) {
      return {
        tur: 'kota',
        mesaj: 'Telefon depolama alanı dolu. Yer açıp Tekrar dene düğmesine basın.'
      };
    }
    return {
      tur: 'yazma',
      mesaj: 'Okuma telefona kalıcı kaydedilemedi. Veri kaybını önlemek için tarama durduruldu.'
    };
  }

  // Güncelleme öncesi (v0/v1) taslakları yeni sürüme kayıpsız geçirir.
  function taslakGecir(ham) {
    if (!ham || typeof ham !== 'object') return null;
    const parca = String(ham.anahtar || '').split(':');
    const sahip = ham.sahip || (parca.length >= 2 ? `${parca[0]}:${parca[1]}` : '');
    const cozulmus = sahipCoz(sahip);
    const sayimId = sayiVeyaNull(ham.sayim_id) ?? (parca.length >= 3 ? sayiVeyaNull(parca[2]) : null) ?? ham.sayim_id;
    const bolumHam = ham.bolum && typeof ham.bolum === 'object' ? ham.bolum : {};
    const bolumId = bolumHam.istemci_id || parca[3] || yeniKimlik();
    const simdi = Number.isFinite(ham.olusturma) ? ham.olusturma : Date.now();
    const bolum = {
      istemci_id: bolumId,
      ad: String(bolumHam.ad || 'Bölüm').trim().slice(0, 80) || 'Bölüm',
      durum: ['acik', 'duraklatildi', 'bitti'].includes(bolumHam.durum) ? bolumHam.durum : 'acik',
      baslangic: Number.isFinite(bolumHam.baslangic) ? bolumHam.baslangic : simdi,
      gonderilen_durum: bolumHam.gonderilen_durum ?? null,
      sunucu_id: bolumHam.sunucu_id ?? null,
      ...(GS1.rafEtiketiKimligiGecerli(bolumHam.raf_etiketi_id) ? { raf_etiketi_id: bolumHam.raf_etiketi_id } : {}),
      paket_durumu: bolumHam.paket_durumu ?? null,
      ...(bolumHam.cihaz_id ? { cihaz_id: bolumHam.cihaz_id } : {}),
      ...(bolumHam.cihaz_adi ? { cihaz_adi: bolumHam.cihaz_adi } : {}),
      ...(bolumHam.raf_ac === true ? { raf_ac: true } : {}),
      ...(bolumHam.kontrol_dogrula === true ? { kontrol_dogrula: true } : {}),
      ...(bolumHam.cevrimdisi_taslak ? { cevrimdisi_taslak: true } : {})
    };
    const okumalar = Array.isArray(ham.okumalar) ? ham.okumalar.map((o, idx) => {
      if (!o || typeof o !== 'object') return null;
      const temiz = { ...o };
      delete temiz.kayit_anahtari;
      delete temiz.taslak_anahtar;
      if (!temiz.id) temiz.id = yeniKimlik();
      if (temiz.yerel_kayit === undefined) temiz.yerel_kayit = true;
      temiz.gonderildi = Boolean(temiz.gonderildi);
      temiz.yerel_kontrol = Boolean(temiz.yerel_kontrol);
      temiz.seri_yok = Boolean(temiz.seri_yok);
      if (temiz.sonuc === undefined) temiz.sonuc = null;
      if (!Number.isFinite(temiz.sira)) temiz.sira = idx;
      return temiz;
    }).filter(Boolean) : [];
    okumalar.sort((a, b) => a.sira - b.sira);
    return {
      surum: TASLAK_SURUMU,
      anahtar: ham.anahtar || `${sahip}:${sayimId}:${bolumId}`,
      sahip,
      kullanici_id: ham.kullanici_id ?? cozulmus.kullaniciId,
      sube_id: ham.sube_id ?? cozulmus.subeId,
      sayim_id: sayimId,
      bolum,
      okumalar,
      manuel_kontroller: Array.isArray(ham.manuel_kontroller) ? ham.manuel_kontroller
        .filter((k) => typeof k?.id === 'string' && typeof k.not === 'string' && k.not.trim())
        .slice(0, 100).map((k) => ({ id: k.id, not: k.not.slice(0, 160), tamam: k.tamam === true })) : [],
      manuel_kontrol_taslagi: typeof ham.manuel_kontrol_taslagi === 'string' ? ham.manuel_kontrol_taslagi.slice(0, 160) : '',
      geri_almalar: Array.isArray(ham.geri_almalar) ? ham.geri_almalar : [],
      yerel_tekrar: Number(ham.yerel_tekrar) || 0,
      kapali: Boolean(ham.kapali),
      olusturma: simdi,
      guncelleme: Number.isFinite(ham.guncelleme) ? ham.guncelleme : simdi
    };
  }

  function yeniTaslak({ sahip, kullaniciId, subeId, sayimId, bolumAdi, simdi = Date.now(), kimlik = yeniKimlik() }) {
    const ad = String(bolumAdi || '').trim().slice(0, 80);
    if (!ad) throw new Error('Raf/bölüm adı yazın');
    const cozulmus = sahipCoz(sahip);
    const kId = kullaniciId ?? cozulmus.kullaniciId;
    const sId = subeId ?? cozulmus.subeId;
    const sahipMetin = sahip || (kId != null && sId != null ? `${kId}:${sId}` : '');
    return {
      surum: TASLAK_SURUMU,
      anahtar: `${sahipMetin}:${sayimId}:${kimlik}`,
      sahip: sahipMetin,
      kullanici_id: kId,
      sube_id: sId,
      sayim_id: sayimId,
      bolum: { istemci_id: kimlik, ad, durum: 'acik', baslangic: simdi, gonderilen_durum: null, sunucu_id: null },
      okumalar: [],
      manuel_kontroller: [],
      manuel_kontrol_taslagi: '',
      yerel_tekrar: 0,
      kapali: false,
      olusturma: simdi,
      guncelleme: simdi
    };
  }

  // Çalışma anı durumu (kalıcı değil): seri numaralı kutu dizini, son görülme zamanı ve artımlı yazma izi.
  const dizinler = new WeakMap();
  function dizin(taslak) {
    let d = dizinler.get(taslak);
    if (!d) {
      d = {
        seriler: new Map(),
        kontroller: new Map(),
        idHaritasi: new Map(),
        gorulen: new Map(),
        kirliOkumalar: new Set(),
        kayitsizOkumalar: new Set(),
        silinenOkumalar: new Set(),
        yazilanDepolar: new WeakSet(),
        sonrakiSira: 0
      };
      for (const o of taslak.okumalar) {
        if (Number.isFinite(o.sira) && o.sira >= d.sonrakiSira) d.sonrakiSira = o.sira + 1;
        else d.sonrakiSira++;
        if (o.id) d.idHaritasi.set(o.id, o);
        if (o.yerel_kayit === false) d.kayitsizOkumalar.add(o);
        if (o.yerel_kontrol || o.kontrol_okumasi) d.kontroller.set(o.anahtar, o);
        else if (!o.seri_yok && o.anahtar) d.seriler.set(o.anahtar, o);
      }
      dizinler.set(taslak, d);
    }
    return d;
  }

  function okumaBul(taslak, id) {
    if (!taslak || !id) return null;
    const d = dizin(taslak);
    const bulunan = d.idHaritasi.get(id);
    if (bulunan) return bulunan;
    return taslak.okumalar.find((x) => x.id === id) || null;
  }

  // Bir okutma sonucunu taslağa işler. Dönüş durumu:
  // yeni, zaten, bekle, kontrol (yerel inceleme kaydı), bozuk, tanimsiz, bos.
  // elle: kullanıcı kodu kendisi girdi; serisiz barkod bekleme süresine takılmaz.
  function okumaEkle(taslak, hamMetin, { simdi = Date.now(), kimlik = yeniKimlik, bugun = yerelGun(new Date(simdi)), elle = false,
    adetDogrula = false, yenidenOkumaId = null } = {}) {
    const ham = String(hamMetin ?? '').trim();
    if (!ham) return { durum: 'bos' };
    if (ham.length > 240) return { durum: 'bozuk' };
    const d = dizin(taslak);
    const { karekod: k, barkod, hata, gtin, seri_no: hataSeri, parti_no: hataParti } = GS1.rafOkumasiCoz(ham);
    if (hata === 'skt_belirsiz' || hata === 'bozuk') {
      const anahtar = GS1.normallestir(ham);
      const onceki = d.kontroller.get(anahtar);
      if (onceki) return { durum: 'kontrol', okuma: onceki };
      const kontrol = { id: kimlik(), sira: d.sonrakiSira++, ham, anahtar, gtin: GS1.gtinAnahtar(gtin) || null,
        seri_no: hataSeri, parti_no: hataParti, zaman: simdi, yerel_kontrol: true, yerel_kayit: false, gonderildi: false, sonuc: { durum: hata } };
      d.kontroller.set(anahtar, kontrol);
      d.idHaritasi.set(kontrol.id, kontrol);
      d.kirliOkumalar.add(kontrol);
      d.kayitsizOkumalar.add(kontrol);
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
      const yeniden = yenidenOkumaId && (!onceki || (onceki.id === yenidenOkumaId &&
        ['katalogda_yok', 'kapsam_disi'].includes(onceki.sonuc?.durum)));
      if (onceki && !yeniden) {
        const bildir = elle || (son !== undefined && simdi - son >= SERISIZ_BEKLEME);
        if (bildir) {
          taslak.yerel_tekrar = (taslak.yerel_tekrar || 0) + 1;
          onceki.yerel_tekrar = (onceki.yerel_tekrar || 0) + 1;
          d.kirliOkumalar.add(onceki);
        }
        return { durum: 'zaten', okuma: onceki, bildir };
      }
      okuma = { anahtar, gtin: GS1.gtinAnahtar(k.gtin), seri_no: k.seri_no, skt: k.skt, parti_no: k.parti_no, seri_yok: false };
      if (yeniden) okuma.yeniden_okuma_id = yenidenOkumaId;
      d.seriler.set(anahtar, okuma);
    } else {
      if (adetDogrula) return { durum: 'adet_gerekli' };
      const gtin = GS1.gtinAnahtar(k ? k.gtin : barkod);
      const anahtar = `B|${gtin}`;
      const son = d.gorulen.get(anahtar);
      d.gorulen.set(anahtar, simdi);
      if (!elle && son !== undefined && simdi - son < SERISIZ_BEKLEME) return { durum: 'bekle' };
      okuma = { anahtar, gtin, seri_no: null, skt: k ? k.skt : null, parti_no: k ? k.parti_no : null, seri_yok: true };
    }
    Object.assign(okuma, { id: kimlik(), sira: d.sonrakiSira++, ham, zaman: simdi, skt_durumu: sktDurumu(okuma.skt, bugun), yerel_kayit: false, gonderildi: false, sonuc: null });
    d.idHaritasi.set(okuma.id, okuma);
    d.kirliOkumalar.add(okuma);
    d.kayitsizOkumalar.add(okuma);
    taslak.okumalar.push(okuma);
    taslak.guncelleme = simdi;
    return { durum: 'yeni', okuma };
  }

  const ELLE_ADET_SINIRI = 200;
  function serisizAdetEkle(taslak, ham, adet, secenekler = {}) {
    if (!Number.isSafeInteger(adet) || adet < 1 || adet > ELLE_ADET_SINIRI) return [];
    const { karekod, barkod, hata } = GS1.rafOkumasiCoz(ham);
    if (hata || karekod?.seri_no || (!karekod && !barkod)) return [];
    return Array.from({ length: adet }, () => okumaEkle(taslak, ham, { ...secenekler, elle: true }).okuma);
  }

  function yerelKontroluKuyrukla(taslak, okuma) {
    if (!okuma.yerel_kontrol) return;
    const d = dizin(taslak);
    okuma.kontrol_okumasi = true;
    okuma.yerel_kontrol = false;
    okuma.seri_yok = !okuma.seri_no;
    d.kirliOkumalar.add(okuma);
  }

  function okumaAdiYaz(taslak, okuma, ad) {
    if (!ad || okuma.ilac_adi) return false;
    const d = dizin(taslak);
    if (d.idHaritasi.get(okuma.id) !== okuma && !taslak.okumalar.includes(okuma)) return false;
    okuma.ilac_adi = ad;
    d.kirliOkumalar.add(okuma);
    return true;
  }

  // Bu raftaki (taslaktaki) aynı ürünün onaylı kutu sayısını döndürür.
  function raftaOnayliAdet(taslak, okuma) {
    if (!taslak || !okuma) return 0;
    const hedefIlac = okuma.sonuc?.ilac_id ?? null;
    const hedefGtin = okuma.gtin || null;
    let n = 0;
    for (const x of taslak.okumalar) {
      if (kutuDurumu(x) !== 'onayli') continue;
      if (hedefIlac != null && x.sonuc?.ilac_id === hedefIlac) n++;
      else if (hedefIlac == null && hedefGtin && x.gtin === hedefGtin) n++;
    }
    return n;
  }

  // Gerekçeli geri alma: henüz sunucuya gönderilmemiş veya yerel kontrol kaydı ise taslaktan kaldırır;
  // sunucuda onaylanmışsa sunucu onayı gerektiğini bildirir. sunucuOnayli=true ile sunucudan geri alınan kaydı yerelden de düşer.
  function okumaGeriAl(taslak, okumaId = null, { gerekce = '', simdi = Date.now(), sunucuOnayli = false } = {}) {
    const temizGerekce = String(gerekce || '').trim();
    if (temizGerekce.length < 3) return { durum: 'gerekce_gerekli' };
    const idx = okumaId
      ? taslak.okumalar.findIndex((o) => o.id === okumaId)
      : taslak.okumalar.length - 1;
    if (idx < 0) return { durum: 'yok' };
    const okuma = taslak.okumalar[idx];
    const sunucuda = sunucuOnayli || Boolean(okuma.gonderildi && okuma.sonuc && !okuma.yerel_kontrol);
    if (okuma.paket_sira != null && !sunucuda) return { durum: 'gonderim_bekleniyor', okuma };
    if (sunucuda && !sunucuOnayli) return { durum: 'sunucu_gerekli', okuma };
    const d = dizin(taslak);
    taslak.okumalar.splice(idx, 1);
    if (d.idHaritasi.get(okuma.id) === okuma) d.idHaritasi.delete(okuma.id);
    if (d.kontroller.get(okuma.anahtar) === okuma) d.kontroller.delete(okuma.anahtar);
    if (!okuma.seri_yok && okuma.anahtar && d.seriler.get(okuma.anahtar) === okuma) d.seriler.delete(okuma.anahtar);
    if (okuma.anahtar) d.gorulen.delete(okuma.anahtar);
    d.kirliOkumalar.delete(okuma);
    d.kayitsizOkumalar.delete(okuma);
    d.silinenOkumalar.add(okuma.id);
    if (!Array.isArray(taslak.geri_almalar)) taslak.geri_almalar = [];
    taslak.geri_almalar.push({
      okuma_id: okuma.id,
      gtin: okuma.gtin || null,
      seri_no: okuma.seri_no || null,
      parti_no: okuma.parti_no || null,
      skt: okuma.skt || null,
      okuma_zamani: okuma.zaman ?? null,
      sunucu_zamani: okuma.sonuc?.sunucu_zamani ?? null,
      cihaz_id: okuma.sonuc?.cihaz_id ?? taslak.bolum.cihaz_id ?? null,
      paket_sira: okuma.paket_sira ?? null,
      durum: 'geri_alindi',
      gerekce: temizGerekce.slice(0, 300),
      zaman: simdi,
      sunucu_onayli: sunucuOnayli
    });
    taslak.guncelleme = simdi;
    return { durum: sunucuda ? 'sunucudan_geri_alindi' : 'yerel_geri_alindi', okuma };
  }

  function gonderilecekler(taslak, limit = PAKET) {
    const sonuc = [];
    if (limit <= 0) return sonuc;
    for (const o of taslak.okumalar) {
      if ((!o.gonderildi || !o.sonuc) && !o.yerel_kontrol) {
        sonuc.push(o);
        if (sonuc.length >= limit) break;
      }
    }
    return sonuc;
  }
  function gonderilecekSayisi(taslak) {
    let n = 0;
    for (const o of taslak.okumalar) {
      if ((!o.gonderildi || !o.sonuc) && !o.yerel_kontrol) n++;
    }
    return n;
  }
  const esitlemeBekliyor = (taslak) => !taslak.kapali &&
    (taslak.bolum.gonderilen_durum !== taslak.bolum.durum || gonderilecekler(taslak, 1).length > 0);

  // Kayıp yanıtın tekrarında ilk okumanın kayıtlı kabulü kullanılır.
  function yanitIsle(taslak, yanit, okumalar = taslak.okumalar) {
    const d = dizin(taslak);
    const kimlige = new Map(okumalar.map((o) => [o.id, o]));
    const guncellenen = [];
    for (const s of (yanit && yanit.sonuclar) || []) {
      const o = kimlige.get(s?.id);
      if (!o || o.yerel_kontrol || (o.gonderildi && o.sonuc) ||
          (s.durum !== 'eklendi' && s.durum !== 'zaten' && !Object.hasOwn(KONTROL_NEDENLERI, s.durum))) continue;
      o.gonderildi = true;
      let durum = s.durum;
      if (durum === 'zaten' && s.ayni_okuma) {
        const ilkKontrol = s.ilk_durum === 'katalogda_yok' || s.ilk_durum === 'kapsam_disi'
          ? s.ilk_durum
          : (s.neden === 'katalogda_yok' || s.neden === 'kapsam_disi' ? s.neden : null);
        const urunVar = s.ilac_id != null || (s.ilac_id !== null && Boolean(s.ilac_adi));
        const alindi = !ilkKontrol && urunVar && (s.sayima_alindi ?? (s.sayilan > 0));
        durum = alindi ? 'eklendi' : (ilkKontrol || (s.ilac_id != null ? 'kapsam_disi' : 'katalogda_yok'));
      }
      o.sonuc = {
        durum, sayima_alindi: durum === 'eklendi' && s.sayima_alindi !== false,
        ilac_id: s.ilac_id ?? null, ilac_adi: s.ilac_adi ?? null, sayilan: s.sayilan ?? null,
        ...(s.raf_uyarisi ? { raf_uyarisi: s.raf_uyarisi } : {}),
        ...(s.yeniden_sayim_mesaji ? { yeniden_sayim_mesaji: s.yeniden_sayim_mesaji } : {}),
        ...(s.sunucu_zamani ? { sunucu_zamani: s.sunucu_zamani, cihaz_id: s.cihaz_id } : {})
      };
      if (s.ilac_adi && !o.ilac_adi) o.ilac_adi = s.ilac_adi;
      d.kirliOkumalar.add(o);
      guncellenen.push(o);
    }
    if (yanit && yanit.bolum) {
      taslak.bolum.sunucu_id = yanit.bolum.id;
      taslak.bolum.gonderilen_durum = yanit.bolum.durum;
      if (GS1.rafEtiketiKimligiGecerli(yanit.bolum.raf_etiketi_id)) {
        taslak.bolum.raf_etiketi_id = yanit.bolum.raf_etiketi_id;
        taslak.bolum.ad = yanit.bolum.ad;
      }
    }
    return guncellenen;
  }

  function paketDurumuGecerli(bolum, istemciId) {
    return bolum && (bolum.istemci_id == null || bolum.istemci_id === istemciId) &&
      [bolum.id, bolum.surum].every((n) => Number.isSafeInteger(n) && n > 0) &&
      [bolum.son_sira, bolum.kayit_sayisi].every((n) => Number.isSafeInteger(n) && n >= 0);
  }

  const eksikYanit = () => Object.assign(new Error('Raf gönderimi için sunucu onayı eksik'), { kod: 'RAF_EKSIK_YANIT' });

  // Önceki sürümde onaylanmış satırlar yeniden gönderilmez. Paket sıra numarası yeni kuyruğa aittir.
  async function esitle(taslak, { gonder, kapat, kaydet, paket = PAKET, kapsam = null }) {
    let gonderilen = 0;
    const kapsamKontrol = () => {
      if (!kapsam) return true;
      const guncel = typeof kapsam === 'function' ? kapsam() : kapsam;
      return taslakKapsamaUygunMu(taslak, guncel);
    };
    const bolum = taslak.bolum;
    const { istemci_id: istemciId, ad } = bolum;
    const sinir = Math.min(PAKET, Math.max(1, paket));
    let sonSira = 0;
    for (const o of taslak.okumalar) if (o.paket_sira > sonSira) sonSira = o.paket_sira;
    if (Array.isArray(taslak.geri_almalar)) {
      for (const o of taslak.geri_almalar) if (o.paket_sira > sonSira) sonSira = o.paket_sira;
    }
    try {
      while (esitlemeBekliyor(taslak) && kapsamKontrol()) {
        const parca = gonderilecekler(taslak, sinir);
        const sirali = parca.filter((o) => o.paket_sira != null);
        const gidecek = sirali.length ? sirali : parca;
        const durum = bolum.durum === 'bitti' ? 'acik' : bolum.durum;
        if (!gidecek.length && bolum.durum === 'bitti' && bolum.paket_durumu) {
          const { surum, son_sira: sunucuSira, kayit_sayisi: sunucuKayit } = bolum.paket_durumu;
          let kayitSayisi = 0;
          for (const o of taslak.okumalar) if (o.paket_sira != null && o.gonderildi && o.sonuc) kayitSayisi++;
          if (Array.isArray(taslak.geri_almalar)) {
            for (const o of taslak.geri_almalar) if (o.paket_sira != null && o.sunucu_onayli) kayitSayisi++;
          }
          if (sonSira !== kayitSayisi || sonSira !== sunucuSira || kayitSayisi !== sunucuKayit) {
            throw Object.assign(new Error('Raf kayıtları ve sunucu sürümü uyuşmuyor'), { kod: 'RAF_KAPANIS_UYUSMAZLIGI' });
          }
          await kaydet(taslak);
          if (!kapsamKontrol()) break;
          const yanit = await kapat({ istemci_id: istemciId, son_sira: sonSira, kayit_sayisi: kayitSayisi, surum,
            ...(bolum.kontrol_dogrula ? { kontrol_dogrula: true } : {}) });
          const kapanis = yanit?.bolum;
          if (!paketDurumuGecerli(kapanis, istemciId) || kapanis.id !== bolum.sunucu_id || kapanis.durum !== 'bitti' ||
              kapanis.surum !== surum || kapanis.son_sira !== sonSira || kapanis.kayit_sayisi !== kayitSayisi) throw eksikYanit();
          bolum.gonderilen_durum = 'bitti';
          await kaydet(taslak);
          break;
        }
        for (const o of gidecek) {
          if (o.paket_sira != null) continue;
          o.paket_sira = ++sonSira;
          dizin(taslak).kirliOkumalar.add(o);
        }
        await kaydet(taslak);
        if (!kapsamKontrol()) break;
        const kalanBekleyen = Math.max(0, gonderilecekSayisi(taslak) - gidecek.length);
        const yanit = await gonder({
          paketli: true,
          bolum: {
            istemci_id: istemciId, ad, durum,
            ...(bolum.cihaz_id ? { cihaz_id: bolum.cihaz_id } : {}),
            ...(bolum.raf_etiketi_id ? { raf_etiketi_id: bolum.raf_etiketi_id } : {}),
            ...(bolum.cihaz_adi ? { cihaz_adi: bolum.cihaz_adi } : {}),
            ...(bolum.raf_ac ? { raf_ac: true } : {}),
            ...(bolum.cevrimdisi_taslak ? { cevrimdisi_taslak: true } : {}),
            bekleyen_sayisi: kalanBekleyen,
            gonderim_durumu: kalanBekleyen > 0 ? 'gonderiliyor' : 'hazir'
          },
          okumalar: gidecek.map((o) => ({ id: o.id, ham: o.ham, sira: o.paket_sira,
            ...(Number.isFinite(o.zaman) ? { zaman: o.zaman } : {}),
            ...(o.yeniden_okuma_id ? { yeniden_okuma_id: o.yeniden_okuma_id } : {})
          }))
        });
        const sunucu = yanit?.bolum;
        const durumUygun = sunucu?.durum === durum || (bolum.cevrimdisi_taslak && sunucu?.durum === 'cevrimdisi_bekleyen');
        if (!paketDurumuGecerli(sunucu, istemciId) || !durumUygun || !Array.isArray(yanit.sonuclar)) throw eksikYanit();
        bolum.paket_durumu = { surum: sunucu.surum, son_sira: sunucu.son_sira, kayit_sayisi: sunucu.kayit_sayisi };
        if (Array.isArray(yanit.uyarilar) && yanit.uyarilar.length) bolum.son_uyarilar = yanit.uyarilar;
        else delete bolum.son_uyarilar;
        const onaylanan = yanitIsle(taslak, yanit, gidecek).length;
        gonderilen += onaylanan;
        await kaydet(taslak);
        if (onaylanan !== gidecek.length) throw eksikYanit();
      }
    } catch (e) {
      if (e?.kod === 'RAF_KONTROL_BEKLIYOR' && bolum.kontrol_dogrula && bolum.durum === 'bitti') {
        bolum.durum = bolum.gonderilen_durum === 'duraklatildi' ? 'duraklatildi' : 'acik';
        await kaydet(taslak);
      }
      if (e?.kod === 'SAYIM_KAPALI' || (e?.durum === 404 && !e.kod)) {
        taslak.kapali = true;
        await kaydet(taslak);
      }
      throw e;
    }
    return gonderilen;
  }

  function gonderimZamanlayici(gonder, { kur = setTimeout, temizle = clearTimeout } = {}) {
    let zaman = null;
    let gecikme = 0;
    const durdur = () => {
      if (zaman !== null) temizle(zaman);
      zaman = null;
    };
    const planla = (bekle = 500) => {
      if (zaman !== null) return;
      zaman = kur(() => {
        zaman = null;
        gonder();
      }, Math.max(bekle, gecikme));
    };
    return {
      planla,
      yenidenDene() {
        durdur();
        gecikme = Math.min(60000, gecikme ? gecikme * 2 : 1000);
        planla();
      },
      sifirla() {
        durdur();
        gecikme = 0;
      },
      durdur
    };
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

  function rafOzeti(taslak, sunucu = null, bugun = yerelGun()) {
    const kayitlar = new Map((sunucu?.okumalar || []).map((o) => [o.id, o]));
    const kontroller = new Map((sunucu?.kontroller || []).map((k) => [k.okuma_id, k]));
    const yerel = taslak?.okumalar || [];
    const gonderilmemis = new Set(yerel.filter((o) => !o.gonderildi).map((o) => o.id));
    for (const o of yerel) {
      const durum = kutuDurumu(o);
      const kayit = kayitlar.get(o.id);
      if (kayit) {
        kayitlar.set(o.id, { ...kayit, yerel_tekrar: o.yerel_tekrar });
      } else if (!sunucu || !o.gonderildi) {
        kayitlar.set(o.id, { ...o, ham: undefined, durum: ['okundu', 'kaydedildi'].includes(durum) ? 'bekleyen' : durum,
          neden: o.sonuc?.durum, ilac_adi: o.sonuc?.ilac_adi || o.ilac_adi,
          ilac_id: o.sonuc?.ilac_id, okuma_zamani: o.zaman, sunucu_zamani: o.sonuc?.sunucu_zamani });
      }
    }
    const sayac = { onayli: 0, bekleyen: 0, tekrar: 0, kontrol: 0 };
    const satirlar = new Map();
    const sktOnbellek = new Map();
    const sktBul = (tarih) => {
      if (!sktOnbellek.has(tarih)) sktOnbellek.set(tarih, sktDurumu(tarih, bugun));
      return sktOnbellek.get(tarih);
    };
    let bagliTekrar = 0;
    for (const kayit of kayitlar.values()) {
      const kontrol = kontroller.get(kayit.id);
      kontroller.delete(kayit.id);
      const durum = kayit.durum === 'kontrol' && sunucu && !kontrol && !gonderilmemis.has(kayit.id)
        ? 'incelendi' : kayit.durum;
      if (Object.hasOwn(sayac, durum)) sayac[durum]++;
      const tekrar = kayit.yerel_tekrar || 0;
      bagliTekrar += tekrar;
      sayac.tekrar += tekrar;
      const anahtar = `${kayit.gtin || kayit.id}\u001f${kayit.parti_no || ''}\u001f${kayit.skt || ''}`;
      const satir = satirlar.get(anahtar) || { gtin: kayit.gtin, parti_no: kayit.parti_no, skt: kayit.skt, adet: 0, okumalar: [], filtreler: new Set(),
        skt_durumu: kayit.skt ? sktBul(kayit.skt) : kayit.neden === 'skt_belirsiz' ? 'belirsiz' : null };
      if (kayit.ilac_adi) satir.ad = kayit.ilac_adi;
      if (durum === 'onayli' || durum === 'bekleyen') satir.adet++;
      satir.filtreler.add(durum);
      if (tekrar) satir.filtreler.add('tekrar');
      if (kayit.seri_yok) satir.filtreler.add('serisiz');
      if (satir.skt_durumu === 'yakin' || satir.skt_durumu === 'gecmis') satir.filtreler.add('skt_' + satir.skt_durumu);
      if (['katalogda_yok', 'kapsam_disi'].includes(kayit.neden)) satir.filtreler.add('sistemde_yok');
      satir.okumalar.push({ ...kayit, durum, kontrol });
      satirlar.set(anahtar, satir);
    }
    for (const kontrol of kontroller.values()) {
      sayac.kontrol++;
      satirlar.set(kontrol.okuma_id, { ad: kontrol.ilac_adi, gtin: kontrol.kod, adet: 0, filtreler: new Set(['kontrol']),
        okumalar: [{ id: kontrol.okuma_id, durum: 'kontrol', kontrol }] });
    }
    const eskiTekrar = Math.max(0, (taslak?.yerel_tekrar || 0) - bagliTekrar);
    if (eskiTekrar) {
      sayac.tekrar += eskiTekrar;
      satirlar.set(null, { adet: 0, tekrar: eskiTekrar, filtreler: new Set(['tekrar']), okumalar: [] });
    }
    for (const satir of satirlar.values()) {
      satir.doz = satir.ad?.match(/\b\d+(?:[.,]\d+)?\s*(?:mg\/ml|mg|mcg|µg|μg|g|ml|IU|Ü)\b/iu)?.[0];
    }
    return { sayac, satirlar: [...satirlar.values()] };
  }

  const satirAramaOnbellegi = new WeakMap();

  function rafEkOzellikAcik(ayar, ad) {
    const deger = ayar?.ekstralar?.[ad];
    if (typeof deger === 'boolean') return deger;
    return !['solEl', 'yuksekKontrast'].includes(ad);
  }

  function hizliYenidenSayimUygun(satir) {
    // Okutmaları arasında stok değişen ikinci sayım, bitmiş ya da farksız olsa da baştan yapılır
    return Boolean(satir?.ikinci_yeniden_sayim) ||
      (Number.isFinite(satir?.fark) && satir.fark !== 0 && satir.ikinci_sayim_durum !== 'tamamlandi');
  }

  function rafTaramaKayitlari(okumalar, { limit = Infinity, tekrar = true } = {}) {
    const ms = (t) => {
      if (typeof t === 'number') return t;
      if (typeof t !== 'string') return 0;
      return Date.parse(t.includes(' ') ? t.replace(' ', 'T') + 'Z' : t) || 0;
    };
    return okumalar.filter((o) => o.durum !== 'geri_alindi' && (tekrar || o.durum !== 'tekrar'))
      .map((o) => ({
        id: o.id, durum: o.durum, ilac_adi: o.ilac_adi, gtin: o.gtin, parti_no: o.parti_no, skt: o.skt,
        zaman: ms(o.okuma_zamani) || ms(o.sunucu_zamani)
      }))
      .sort((a, b) => b.zaman - a.zaman)
      .slice(0, limit);
  }

  function rafSatirlariniSuz(satirlar, filtre, sorgu) {
    const kucult = (v) => String(v ?? '').normalize('NFC').toLocaleLowerCase('tr-TR').replace(/ı/g, 'i');
    const kelimeler = sorgu ? kucult(sorgu).trim().split(/\s+/).filter(Boolean) : [];
    const aranan = kelimeler.length > 0;
    return satirlar.filter((s) => {
      if (filtre !== 'tumu' && !s.filtreler.has(filtre)) return false;
      if (!aranan) return true;
      let kayit = satirAramaOnbellegi.get(s);
      const uzunluk = s.okumalar ? s.okumalar.length : 0;
      if (!kayit || kayit.uzunluk !== uzunluk || kayit.ad !== s.ad) {
        const parcalar = [s.ad, s.gtin, s.parti_no];
        if (s.okumalar) {
          for (const o of s.okumalar) {
            if (o.seri_no) parcalar.push(o.seri_no);
            if (o.barkod) parcalar.push(o.barkod);
          }
        }
        kayit = { uzunluk, ad: s.ad, metin: parcalar.map(kucult).join(' ') };
        satirAramaOnbellegi.set(s, kayit);
      }
      return kelimeler.every((k) => kayit.metin.includes(k));
    }).map((s) => {
      if (filtre === 'tekrar') return { ...s, adet: s.tekrar ?? s.okumalar.reduce((n, o) => n + (o.yerel_tekrar || 0) + Number(o.durum === 'tekrar'), 0) };
      if (['onayli', 'bekleyen', 'kontrol'].includes(filtre)) return { ...s, adet: s.okumalar.filter((o) => o.durum === filtre).length };
      if (filtre === 'sistemde_yok') return { ...s, adet: s.okumalar.filter((o) => ['katalogda_yok', 'kapsam_disi'].includes(o.neden)).length };
      return s;
    });
  }

  // ---------- Kalıcı depo ----------
  const VT_ADI = 'eczam-raf-sayim';
  const TABLO = 'taslaklar';
  const OKUMA_TABLO = 'okumalar';
  const YEREL_ONEK = 'eczanem:raf-taslak:';
  const kopya = (v) => JSON.parse(JSON.stringify(v));

  function taslakMeta(taslak) {
    return {
      surum: TASLAK_SURUMU,
      artimli: true,
      anahtar: taslak.anahtar,
      sahip: taslak.sahip,
      kullanici_id: taslak.kullanici_id ?? null,
      sube_id: taslak.sube_id ?? null,
      sayim_id: taslak.sayim_id,
      bolum: kopya(taslak.bolum),
      manuel_kontroller: kopya(taslak.manuel_kontroller || []),
      manuel_kontrol_taslagi: taslak.manuel_kontrol_taslagi || '',
      kapali: Boolean(taslak.kapali),
      yerel_tekrar: Number(taslak.yerel_tekrar) || 0,
      geri_almalar: kopya(taslak.geri_almalar || []),
      okuma_sayisi: taslak.okumalar.length,
      olusturma: taslak.olusturma,
      guncelleme: taslak.guncelleme
    };
  }

  async function taslakKaydet(taslak, yaz, { kalici = true } = {}) {
    if (!kalici) {
      const hata = new Error('Telefonda kalıcı depolama kullanılamıyor');
      hata.kod = 'KALICI_DEPO_YOK';
      throw hata;
    }
    const d = dizin(taslak);
    if (yaz && yaz.artimli) {
      const yazilan = [...d.kayitsizOkumalar];
      await yaz(taslak, { yerelKayitIsaretle: true });
      for (const o of yazilan) {
        o.yerel_kayit = true;
        d.kayitsizOkumalar.delete(o);
      }
      return;
    }
    const yazilan = taslak.okumalar.filter((o) => o.yerel_kayit === false);
    if (!yazilan.length) return yaz(taslak);
    await yaz({ ...taslak, okumalar: taslak.okumalar.map((o) => ({ ...o, yerel_kayit: true })) });
    for (const o of yazilan) {
      o.yerel_kayit = true;
      d.kayitsizOkumalar.delete(o);
    }
  }

  function idbDepo(idb) {
    let acilis = null;
    const vt = () => acilis || (acilis = new Promise((tamam, hata) => {
      const r = idb.open(VT_ADI, VT_SURUMU);
      r.onupgradeneeded = () => {
        const db = r.result;
        if (!db.objectStoreNames.contains(TABLO)) db.createObjectStore(TABLO, { keyPath: 'anahtar' });
        if (!db.objectStoreNames.contains(OKUMA_TABLO)) {
          const st = db.createObjectStore(OKUMA_TABLO, { keyPath: 'kayit_anahtari' });
          st.createIndex('taslak_anahtar', 'taslak_anahtar', { unique: false });
        }
      };
      r.onsuccess = () => {
        const db = r.result;
        db.onversionchange = () => { db.close?.(); acilis = null; };
        db.onclose = () => { acilis = null; };
        tamam(db);
      };
      r.onerror = () => { acilis = null; hata(r.error || new Error('IndexedDB açılamadı')); };
      r.onblocked = () => { acilis = null; hata(new Error('Depolama başka sekmede kilitli')); };
    }));
    const islem = async (tablolar, mod, fn) => {
      const db = await vt();
      const liste = Array.isArray(tablolar) ? tablolar : [tablolar];
      return new Promise((tamam, hata) => {
        let tx;
        try {
          tx = db.transaction(liste, mod);
        } catch (e) {
          acilis = null;
          hata(e);
          return;
        }
        let sonuc;
        let reddedildi = false;
        const red = (e) => {
          if (reddedildi) return;
          reddedildi = true;
          hata(e || new Error('Taslak kaydedilemedi'));
        };
        tx.oncomplete = () => { if (!reddedildi) tamam(sonuc); };
        tx.onerror = () => red(tx.error);
        tx.onabort = () => red(tx.error || new Error('Taslak kaydedilemedi'));
        try {
          const r = fn(tx, (v) => { sonuc = v; });
          if (r && typeof r === 'object' && 'onsuccess' in r) {
            r.onsuccess = () => { sonuc = r.result; };
            r.onerror = () => red(r.error);
          }
        } catch (e) {
          try { tx.abort?.(); } catch { /* İşlem zaten iptal olmuş olabilir. */ }
          red(e);
        }
      });
    };

    const api = { tur: 'indexeddb', kalici: true };

    const yaz = async (taslak, secenek = {}) => {
      const d = dizin(taslak);
      const tumunuYaz = Boolean(secenek.tumunuYaz) || !d.yazilanDepolar.has(api) || Boolean(taslak._v1Gecis);
      const yazilacaklar = secenek.okumalar || (tumunuYaz ? taslak.okumalar : [...d.kirliOkumalar]);
      const yerelKayit = secenek.yerelKayitIsaretle === true;
      const meta = taslakMeta(taslak);
      const satirlar = yazilacaklar.map((o) => {
        const s = kopya(o);
        if (yerelKayit) s.yerel_kayit = true;
        s.taslak_anahtar = taslak.anahtar;
        s.kayit_anahtari = `${taslak.anahtar}${KAYIT_AYIRICI}${s.id}`;
        return s;
      });
      const silinecekler = [...d.silinenOkumalar];
      await islem([TABLO, OKUMA_TABLO], 'readwrite', (tx) => {
        tx.objectStore(TABLO).put(meta);
        const ost = tx.objectStore(OKUMA_TABLO);
        for (const id of silinecekler) ost.delete(`${taslak.anahtar}${KAYIT_AYIRICI}${id}`);
        for (const s of satirlar) ost.put(s);
      });
      d.yazilanDepolar.add(api);
      delete taslak._v1Gecis;
      for (const o of yazilacaklar) d.kirliOkumalar.delete(o);
      for (const id of silinecekler) d.silinenOkumalar.delete(id);
    };
    yaz.artimli = true;

    const oku = (anahtar) => islem([TABLO, OKUMA_TABLO], 'readonly', (tx, ayarla) => {
      const req = tx.objectStore(TABLO).get(anahtar);
      req.onsuccess = () => {
        const meta = req.result;
        if (!meta) { ayarla(undefined); return; }
        if (!meta.artimli) {
          const t = taslakGecir(meta);
          if (t) t._v1Gecis = true;
          ayarla(t);
          return;
        }
        const oreq = tx.objectStore(OKUMA_TABLO).index('taslak_anahtar').getAll(anahtar);
        oreq.onsuccess = () => {
          const t = taslakGecir({ ...meta, okumalar: oreq.result || [] });
          if (t) dizin(t).yazilanDepolar.add(api);
          ayarla(t);
        };
      };
    });

    const hepsi = () => islem([TABLO, OKUMA_TABLO], 'readonly', (tx, ayarla) => {
      const req = tx.objectStore(TABLO).getAll();
      req.onsuccess = () => {
        const kayitlar = req.result || [];
        if (!kayitlar.length) { ayarla([]); return; }
        const artimlilar = kayitlar.filter((m) => m.artimli);
        if (!artimlilar.length) {
          ayarla(kayitlar.map((m) => {
            const t = taslakGecir(m);
            if (t) t._v1Gecis = true;
            return t;
          }).filter(Boolean));
          return;
        }
        const idx = tx.objectStore(OKUMA_TABLO).index('taslak_anahtar');
        const sonuclar = new Array(kayitlar.length);
        let kalan = kayitlar.length;
        kayitlar.forEach((meta, i) => {
          if (!meta.artimli) {
            const t = taslakGecir(meta);
            if (t) t._v1Gecis = true;
            sonuclar[i] = t;
            if (--kalan === 0) ayarla(sonuclar.filter(Boolean));
            return;
          }
          const oreq = idx.getAll(meta.anahtar);
          oreq.onsuccess = () => {
            const t = taslakGecir({ ...meta, okumalar: oreq.result || [] });
            if (t) dizin(t).yazilanDepolar.add(api);
            sonuclar[i] = t;
            if (--kalan === 0) ayarla(sonuclar.filter(Boolean));
          };
        });
      };
    });

    const sil = (anahtar) => islem([TABLO, OKUMA_TABLO], 'readwrite', (tx) => {
      tx.objectStore(TABLO).delete(anahtar);
      const ost = tx.objectStore(OKUMA_TABLO);
      const idx = ost.index('taslak_anahtar');
      const kreq = typeof idx.getAllKeys === 'function' ? idx.getAllKeys(anahtar) : idx.getAll(anahtar);
      kreq.onsuccess = () => {
        for (const k of kreq.result || []) {
          ost.delete(typeof k === 'string' ? k : k.kayit_anahtari);
        }
      };
    });

    const sahipTemizle = async (sahipDegeri) => {
      const liste = await hepsi();
      for (const t of liste) if (t.sahip === sahipDegeri) await sil(t.anahtar);
    };

    const temizle = () => islem([TABLO, OKUMA_TABLO], 'readwrite', (tx) => {
      tx.objectStore(TABLO).clear();
      tx.objectStore(OKUMA_TABLO).clear();
    });

    return Object.assign(api, { oku, yaz, sil, hepsi, sahipTemizle, temizle });
  }

  function yerelDepo(ls) {
    const anahtarlar = () => Object.keys(ls).filter((k) => k.startsWith(YEREL_ONEK));
    const oku = (k) => { try { return taslakGecir(JSON.parse(ls.getItem(k))); } catch { return null; } };
    const sil = async (anahtar) => { ls.removeItem(YEREL_ONEK + anahtar); };
    const hepsi = async () => anahtarlar().map(oku).filter(Boolean);
    return {
      tur: 'localstorage',
      kalici: true,
      oku: async (anahtar) => oku(YEREL_ONEK + anahtar),
      // Depolama doluysa hata fırlatır: okuma kaydedilmiş gibi gösterilmez
      yaz: async (taslak) => { ls.setItem(YEREL_ONEK + taslak.anahtar, JSON.stringify(taslak)); },
      sil,
      hepsi,
      sahipTemizle: async (sahipDegeri) => {
        for (const t of await hepsi()) if (t.sahip === sahipDegeri) await sil(t.anahtar);
      },
      temizle: async () => { anahtarlar().forEach((k) => ls.removeItem(k)); }
    };
  }

  function bellekDepo() {
    const m = new Map();
    const sil = async (a) => { m.delete(a); };
    const hepsi = async () => [...m.values()].map((v) => taslakGecir(kopya(v))).filter(Boolean);
    return {
      tur: 'bellek',
      kalici: false,
      oku: async (a) => (m.has(a) ? taslakGecir(kopya(m.get(a))) : undefined),
      yaz: async (t) => { m.set(t.anahtar, kopya(t)); },
      sil,
      hepsi,
      sahipTemizle: async (sahipDegeri) => {
        for (const t of await hepsi()) if (t.sahip === sahipDegeri) await sil(t.anahtar);
      },
      temizle: async () => { m.clear(); }
    };
  }

  function cihazDepo(cihaz, eski, ekEski) {
    const alan = 'raf';
    const anahtar = (a) => cihaz.dosyaAdi(a);
    let gecis;
    async function hazir() {
      if (!await cihaz.kimlik()) return false;
      gecis ??= (async () => {
        for (const depo of [eski, ekEski].filter(Boolean)) {
          for (const t of await depo.hepsi()) {
            const ad = anahtar(t.anahtar);
            if (!await cihaz.depo.oku(alan, ad)) await cihaz.depo.yaz(alan, ad, t);
            await depo.sil(t.anahtar);
          }
        }
      })().catch((hata) => { gecis = null; throw hata; });
      await gecis;
      return true;
    }
    const oku = async (a) => await hazir() ? taslakGecir(await cihaz.depo.oku(alan, anahtar(a))) : eski.oku(a);
    const sil = async (a) => await hazir() ? cihaz.depo.sil(alan, anahtar(a)) : eski.sil(a);
    async function hepsi() {
      if (!await hazir()) return eski.hepsi();
      const taslaklar = [];
      for (const ad of await cihaz.depo.anahtarlar(alan)) {
        const t = taslakGecir(await cihaz.depo.oku(alan, ad));
        if (t) taslaklar.push(t);
      }
      return taslaklar;
    }
    return {
      kalici: true, oku, sil, hepsi,
      yaz: async (t) => await hazir() ? cihaz.depo.yaz(alan, anahtar(t.anahtar), t) : eski.yaz(t),
      sahipTemizle: async (sahipDegeri) => {
        for (const t of await hepsi()) if (t.sahip === sahipDegeri) await sil(t.anahtar);
      },
      temizle: async () => {
        for (const t of await hepsi()) await sil(t.anahtar);
      },
    };
  }

  let varsayilan = null;
  let kalicilikIstendi = false;
  function depo() {
    if (varsayilan) return varsayilan;
    try {
      if (kok.indexedDB) varsayilan = idbDepo(kok.indexedDB);
      else if (kok.localStorage) varsayilan = yerelDepo(kok.localStorage);
      if (kok.EczamCihaz) varsayilan = cihazDepo(kok.EczamCihaz, varsayilan || bellekDepo(),
        kok.indexedDB && kok.localStorage ? yerelDepo(kok.localStorage) : null);
    } catch { /* Gizli tarama gibi durumlarda depolama kapalı olabilir. */ }
    if (!kalicilikIstendi && varsayilan?.kalici && kok.navigator?.storage?.persist) {
      kalicilikIstendi = true;
      kok.navigator.storage.persist().catch(() => {});
    }
    return varsayilan || (varsayilan = bellekDepo());
  }
  const depoTemizle = () => depo().temizle().catch(() => {});
  const sahipDepoTemizle = (sahipDegeri) => depo().sahipTemizle(sahipDegeri).catch(() => {});

  // Bellek içi hafif performans ölçüm aracı (yalnız süre/sayı tutar, seri no veya kişisel veri kaydetmez).
  function olcumOlustur(enFazlaOrnek = 200) {
    const kayitlar = new Map();
    const ekle = (ad, ms) => {
      if (!Number.isFinite(ms) || ms < 0) return;
      let k = kayitlar.get(ad);
      if (!k) {
        k = { sayi: 0, toplam: 0, min: Infinity, max: 0, son: 0, ornekler: [] };
        kayitlar.set(ad, k);
      }
      k.sayi++;
      k.toplam += ms;
      if (ms < k.min) k.min = ms;
      if (ms > k.max) k.max = ms;
      k.son = ms;
      if (k.ornekler.length >= enFazlaOrnek) k.ornekler.shift();
      k.ornekler.push(ms);
    };
    const ozetAl = () => {
      const sonuc = {};
      for (const [ad, k] of kayitlar) {
        const sirali = [...k.ornekler].sort((a, b) => a - b);
        const p95 = sirali.length ? sirali[Math.min(sirali.length - 1, Math.floor(sirali.length * 0.95))] : 0;
        sonuc[ad] = {
          sayi: k.sayi,
          ortMs: Number((k.toplam / k.sayi).toFixed(2)),
          minMs: Number(k.min.toFixed(2)),
          maxMs: Number(k.max.toFixed(2)),
          p95Ms: Number(p95.toFixed(2)),
          sonMs: Number(k.son.toFixed(2))
        };
      }
      return sonuc;
    };
    return { ekle, ozet: ozetAl, sifirla: () => kayitlar.clear() };
  }

  return {
    TASLAK_SURUMU, VT_SURUMU, SERISIZ_BEKLEME, PAKET, SAYAC_DURUMLARI, KONTROL_NEDENLERI, kutuDurumu, sunucuSayaclari,
    yeniKimlik, yerelGun, sktDurumu, sahipCoz, taslakKapsamaUygunMu, taslakGecir, depoHataSinifla,
    yeniTaslak, okumaBul, okumaEkle, okumaGeriAl, raftaOnayliAdet, gonderilecekler, gonderilecekSayisi, esitlemeBekliyor, yanitIsle, esitle, gonderimZamanlayici, ozet, taslakKaydet,
    rafOzeti, rafSatirlariniSuz, rafEkOzellikAcik, rafTaramaKayitlari, hizliYenidenSayimUygun,
    yerelKontroluKuyrukla, okumaAdiYaz, serisizAdetEkle, ELLE_ADET_SINIRI, olcumOlustur,
    depo, depoTemizle, sahipDepoTemizle, idbDepo, yerelDepo, bellekDepo, cihazDepo
  };
});
