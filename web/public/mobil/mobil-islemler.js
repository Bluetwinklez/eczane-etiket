// Eczam Mobil — islem ekranlari (akilli oneriler, hizli satis, musteri/veresiye, mal kabul, siparisler).
// mobil.js'ten ONCE yuklenir ve window.EczamEklenti(M) ile ekranlari kaydeder; M, cekirdegin yardimcilarini verir.
window.EczamEklenti = (M) => {
  'use strict';
  const { gorunurYoklama, $, esc, tl, svg, get, post, put, katalogdaAra, mobilSatis, mobilIslemKimligi, turkiyeGunu, kuyrukKaydiSil, kuyrukDurumu, katalogKampanyalari, katalogUrunu, kapanisUyarisi, toast, sayfaAc, cerceve, hataKutusu, cevrimdisiNot, oturum, uyg, barkodCoz, kameraBaslat, paylasimVar, paylas, whatsAppAc, ekranGuncelligi } = M;
  const yonetici = () => ['admin', 'eczaci'].includes(oturum.kullanici.rol);
  const bos = (m) => `<div class="bos-kart">${m}</div>`;
  const listeKart = (satirlar) => `<div class="kart bg-krem liste-kart">${satirlar}</div>`;
  const ondalik = (n) => (Number(n) || 0).toLocaleString('tr-TR', { maximumFractionDigits: 2 });
  const baslik = (m) => `<h3 style="font-family:var(--font-baslik);margin:18px 0 4px">${m}</h3>`;
  const tarihKisa = (t) => (t ? String(t).slice(0, 10).split('-').reverse().join('.') : '—');
  // Sunucu zaman damgası UTC'dir: telefonun yerel gün ve saatiyle yazılır
  const tarihSaat = (t) => {
    const d = new Date(String(t).replace(' ', 'T') + (/Z|[+-]\d\d:?\d\d$/.test(t) ? '' : 'Z'));
    const p = (n) => String(n).padStart(2, '0');
    return Number.isNaN(d.getTime()) ? String(t) : `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
  };
  const hataMesaji = (e) => (e.cevrimdisi ? 'Bu işlem için internet bağlantısı gerekir.' : e.message);
  const ODEME_SEKLI = { pesin: 'Peşin', vadeli: 'Vadeli', haftalik: 'Haftalık', belirsiz: 'Belirsiz' };
  const odemeRozeti = (f) => (ODEME_SEKLI[f?.odeme_sekli] && f.odeme_sekli !== 'belirsiz'
    ? ` <span class="rozet ${f.odeme_sekli === 'pesin' ? 'yesil' : f.odeme_sekli === 'vadeli' ? 'sari' : ''} ft-odeme-rozet">${esc(ODEME_SEKLI[f.odeme_sekli])}</span>` : '');
  const paraBirimli = (tutar, birim) => {
    const b = /^[A-Z]{3}$/.test(birim) ? birim : 'TRY';
    return b === 'TRY' ? tl(tutar) : `${(Number(tutar) || 0).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${b}`;
  };
  const toplamMetni = (toplamlar) => (toplamlar || []).map((t) => paraBirimli(t.tutar ?? (Number(t.kurus) || 0) / 100, t.para_birimi)).join(' + ') || '—';
  let kameraDur = null;
  let kameraOturumu = 0;
  const kamerayiKapat = () => {
    kameraOturumu++;
    if (kameraDur) kameraDur();
    kameraDur = null;
  };
  M.ekranTemizle.push(kamerayiKapat);
  // Fatura listesi yoklamasi ekran degisince hemen kapanir (dinleyici bir sonraki gorunurluk olayini beklemez).
  let faturaBekleme = null;
  M.ekranTemizle.push(() => { faturaBekleme?.durdur(); faturaBekleme = null; });

  // Urun arama kutusu + sonuc listesi (satis ve mal kabul ortak)
  function urunAraKutusu(kapsayici, secildi, { kamera = true, rozet = 'Ekle', satis = false, listeden = null } = {}) {
    kapsayici.innerHTML = `<div style="display:flex;gap:10px;margin-bottom:10px">
        <input class="alan" id="ua-ara" inputmode="search" placeholder="Ürün adı veya barkod" aria-label="Ürün ara" autocomplete="off" />
        ${kamera ? `<button class="yuvarlak" type="button" id="ua-kamera" aria-label="Kamerayı aç/kapat">${svg('tara')}</button>` : ''}
      </div>
      <div class="kamera kapali" id="ua-kutu" hidden></div>
      <div id="ua-sonuc"></div>`;
    const girdi = $('#ua-ara', kapsayici);
    const sonuc = $('#ua-sonuc', kapsayici);
    let zamanlayici;
    let aramaNo = 0;
    let surenArama;
    const aramayiIptalEt = () => {
      clearTimeout(zamanlayici);
      aramaNo++;
    };
    const gorunumBagli = () => kapsayici.isConnected && girdi.isConnected && sonuc.isConnected;
    const aramaGecerli = (no, q) => no === aramaNo && gorunumBagli() && girdi.value.trim() === q;
    window.addEventListener('hashchange', aramayiIptalEt, { once: true });
    // Katalogda olmayan ilaç bütün ilaç listesinden seçilir
    const listedeAra = async (no, q) => {
      const bulunan = (await get('/api/titck/ara?aktif=1&q=' + encodeURIComponent(q)).catch(() => [])).filter((t) => !t.katalogda).slice(0, 10);
      if (!bulunan.length || !aramaGecerli(no, q)) return;
      sonuc.insertAdjacentHTML('beforeend', `<p class="ft-esle-not">Bütün ilaç listesinden:</p>${bulunan.map((t, i) => `<button class="satir" data-listeden="${i}" type="button"><div class="ad">${esc(t.ad)}<small>${esc(t.barkod)}</small></div><span class="rozet">Yeni</span></button>`).join('')}`);
      sonuc.querySelectorAll('[data-listeden]').forEach((b) => b.addEventListener('click', () => {
        aramayiIptalEt();
        girdi.value = '';
        sonuc.innerHTML = '';
        listeden(bulunan[Number(b.dataset.listeden)]);
      }));
    };
    const ara = async (metin) => {
      clearTimeout(zamanlayici);
      if (!gorunumBagli()) return;
      const q = metin.trim();
      if (surenArama?.no === aramaNo && surenArama.q === q) return;
      const no = ++aramaNo;
      if (q.length < 2) return (sonuc.innerHTML = '');
      surenArama = { no, q };
      try {
        const { satirlar: liste } = await katalogdaAra(q);
        if (!aramaGecerli(no, q)) return;
        const tam = liste.find((i) => i.barkod === q);
        if (tam) {
          aramayiIptalEt();
          girdi.value = '';
          sonuc.innerHTML = '';
          secildi(tam);
          return;
        }
        sonuc.innerHTML = liste.length
          ? liste
              .slice(0, 6)
              .map((i) => `<button class="satir" data-id="${i.id}" type="button"><div class="ad">${esc(i.ad)}<small>${tl(i.satis_fiyati)} · ${i.stok == null ? 'Sayım sürüyor' : `stok ${i.stok}`}</small></div><span class="rozet">${esc(rozet)}</span></button>`)
              .join('')
          : bos('Ürün bulunamadı');
        if (listeden) void listedeAra(no, q);
        sonuc.querySelectorAll('[data-id]').forEach((b) =>
          b.addEventListener('click', () => {
            aramayiIptalEt();
            girdi.value = '';
            sonuc.innerHTML = '';
            secildi(liste.find((i) => i.id === Number(b.dataset.id)));
          })
        );
      } catch (e) {
        if (!aramaGecerli(no, q)) return;
        sonuc.innerHTML = hataKutusu(e);
      } finally {
        if (surenArama?.no === no) surenArama = null;
      }
    };
    girdi.addEventListener('input', () => {
      aramayiIptalEt();
      if (girdi.value.trim().length < 2) {
        sonuc.innerHTML = '';
        return;
      }
      zamanlayici = setTimeout(() => ara(girdi.value), 250);
    });
    girdi.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        clearTimeout(zamanlayici);
        ara(girdi.value);
      }
    });

    const kamKutu = $('#ua-kutu', kapsayici);
    let sonOkunan = '';
    let sonZaman = 0;
    let aktifOturum = null;
    const oturumEtkin = (oturumNo) =>
      aktifOturum === oturumNo && kameraOturumu === oturumNo && kamKutu.isConnected;
    const kapat = () => {
      if (aktifOturum !== null && aktifOturum === kameraOturumu) {
        kamerayiKapat();
      }
      aktifOturum = null;
      kamKutu.hidden = true;
      kamKutu.innerHTML = '';
    };
    const kamBtn = $('#ua-kamera', kapsayici);
    if (kamBtn)
      kamBtn.addEventListener('click', async () => {
        if (aktifOturum !== null && aktifOturum === kameraOturumu) {
          kapat();
          return;
        }
        kamerayiKapat();
        const oturumNo = kameraOturumu;
        aktifOturum = oturumNo;
        kamKutu.hidden = false;
        let dur;
        try {
          dur = await kameraBaslat(kamKutu, async (metin) => {
            if (!oturumEtkin(oturumNo)) return;
            const simdi = Date.now();
            if (metin === sonOkunan && simdi - sonZaman < 2500) return;
            sonOkunan = metin;
            sonZaman = simdi;
            M.titre(40);
            try {
              const { ilac, ek } = await barkodCoz(metin, { satis });
              if (!oturumEtkin(oturumNo)) return;
              if (ilac) secildi(ilac, ek);
              else toast('Ürün bulunamadı');
            } catch (e) {
              if (!oturumEtkin(oturumNo)) return;
              toast(e.message);
            }
          });
        } catch {
          if (aktifOturum === oturumNo) {
            aktifOturum = null;
            kamKutu.hidden = true;
            kamKutu.innerHTML = '';
          }
          return;
        }
        if (!oturumEtkin(oturumNo)) {
          if (typeof dur === 'function') dur();
          if (aktifOturum === oturumNo) aktifOturum = null;
          return;
        }
        if (typeof dur === 'function') {
          kameraDur = dur;
        } else {
          aktifOturum = null;
        }
      });
  }

  // ---------- Akilli oneriler ----------
  async function oneriEkrani() {
    cerceve('Akıllı Öneriler', 'ozet', '<div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div>', { geri: true });
    const guncel = ekranGuncelligi($('main', uyg));
    let o;
    try {
      o = await get('/api/oneriler', { onbellek: true });
    } catch (e) {
      if (guncel()) cerceve('Akıllı Öneriler', 'ozet', hataKutusu(e), { geri: true });
      return;
    }
    if (!guncel()) return;
    const gs = o.gun_sonu;
    const fark = gs.dun_ciro > 0 ? Math.round(((gs.ciro - gs.dun_ciro) / gs.dun_ciro) * 100) : null;
    const durum = { bitti: ['Bitti', 'kirmizi'], yarin_biter: ['Yarın biter', 'kirmizi'], yakinda: ['Yakında', 'sari'] };
    cerceve(
      'Akıllı Öneriler',
      'ozet',
      `${cevrimdisiNot(o)}
      <div class="kart bg-yesil"><h2>Bugünün özeti</h2><div class="tutar">${tl(gs.ciro)}</div>
        <div class="fark">${gs.satis_adedi} satış${gs.kar != null ? ` · tahmini kâr ${tl(gs.kar)}` : ''}${fark === null ? '' : ` · ${fark >= 0 ? '▲' : '▼'} %${Math.abs(fark)} dünden`}</div>${maliyetiEksik(gs.maliyeti_eksik)}</div>
      ${gs.en_cok_satan ? `<p class="alt-yazi">En çok satan: <b>${esc(gs.en_cok_satan.ad)}</b> (${gs.en_cok_satan.adet} adet)</p>` : ''}
      ${baslik(`Stoğu bitiyor${o.bitmek_uzere_toplam > o.bitmek_uzere.length ? ` (${o.bitmek_uzere_toplam})` : ''}`)}
      ${
        o.bitmek_uzere.length
          ? listeKart(o.bitmek_uzere
              .map((b) => `<div class="satir"><div class="ad">${esc(b.ad)}<small>Stok ${b.stok} · günde ~${ondalik(b.gunluk_ortalama)} · önerilen sipariş ${b.onerilen_adet}</small></div><span class="rozet ${durum[b.durum][1]}">${durum[b.durum][0]}${b.durum === 'yakinda' ? ` · ${b.yetecek_gun} gün` : ''}</span></div>`)
              .join(''))
          : bos('Stoklar rahat görünüyor')
      }
      ${baslik('SKT için öneri')}
      ${
        o.skt_indirim.length
          ? listeKart(o.skt_indirim
              .map((x) =>
                x.tur === 'dolmus'
                  ? `<div class="satir"><div class="ad">${esc(x.ad)}<small>${x.parti_no ? 'Parti ' + esc(x.parti_no) : 'Partisiz'} · ${x.miktar} adet · SKT ${tarihKisa(x.skt)}</small></div><span class="rozet kirmizi">Süresi geçti</span></div>`
                  : `<div class="satir"><div class="ad">${esc(x.ad)}<small>${x.fazla} adet ${x.kalan_gun} gün içinde satılamayabilir${x.tahmini_zarar !== undefined ? ` · olası zarar ${tl(x.tahmini_zarar)}` : ''}</small></div>${
                      x.kampanya_var
                        ? '<span class="rozet yesil">Kampanya aktif</span>'
                        : yonetici() && !x.receteli && x.kalan_gun >= 7
                          ? `<button class="rozet sari" type="button" data-kampanya="${x.ilac_id}" data-yuzde="${x.onerilen_indirim}" data-skt="${esc(x.skt)}" data-ad="${esc(x.ad)}" style="cursor:pointer">Kampanya oluştur · %${x.onerilen_indirim}</button>`
                          : `<span class="rozet sari">%${x.onerilen_indirim} indirim</span>`
                    }</div>`
              )
              .join(''))
          : bos('Yaklaşan riskli parti yok')
      }
      ${o.olu_stok.adet ? `${baslik('Ölü stok')}<p class="alt-yazi">${o.olu_stok.adet} ürün ${o.olu_stok.gun} gündür satılmadı.${o.olu_stok.bagli_sermaye !== undefined ? ` Bağlı sermaye: <b>${tl(o.olu_stok.bagli_sermaye)}</b>` : ''}</p>${listeKart(o.olu_stok.ilk.map((u) => `<div class="satir"><div class="ad">${esc(u.ad)}<small>Stok ${u.stok}</small></div>${u.bagli_sermaye !== undefined ? `<b class="say">${tl(u.bagli_sermaye)}</b>` : ''}</div>`).join(''))}` : ''}
      ${yonetici() && o.bitmek_uzere.length ? `<div class="alt-eylem"><button class="hap siyah" id="o-siparis">Siparişe çevir (${o.bitmek_uzere.length} ürün)</button></div>` : ''}`,
      { geri: true }
    );
    const siparisDugme = $('#o-siparis');
    if (siparisDugme)
      siparisDugme.onclick = async () => {
        let tedarikciler;
        try {
          tedarikciler = await get('/api/tedarikciler');
        } catch (e) {
          return toast(hataMesaji(e));
        }
        if (!tedarikciler.length) return toast('Önce bir tedarikçi tanımlayın (bilgisayardan)');
        const perde = sayfaAc(`<h2 style="font-family:var(--font-baslik);margin:0 0 6px">Sipariş taslağı</h2>
          <p class="alt-yazi">${o.bitmek_uzere.length} ürün önerilen adetlerle siparişe eklenecek. Tedarikçiyi seçin:</p>
          ${tedarikciler.map((t) => `<button class="satir" data-ted="${t.id}"><div class="ad">${esc(t.firma_adi)}<small>${esc(t.yetkili || t.telefon || '')}</small></div><span class="rozet">Seç</span></button>`).join('')}
          <button class="hap" id="o-vazgec" style="width:100%;margin-top:12px">Vazgeç</button>`);
        $('#o-vazgec', perde).onclick = () => perde.remove();
        perde.querySelectorAll('[data-ted]').forEach(
          (b) =>
            (b.onclick = async () => {
              try {
                const r = await post('/api/siparisler', {
                  tedarikci_id: Number(b.dataset.ted),
                  notlar: 'Akıllı öneriden oluşturuldu',
                  kalemler: o.bitmek_uzere.map((x) => ({ ilac_id: x.ilac_id, istenen_adet: x.onerilen_adet }))
                });
                perde.remove();
                toast(`Sipariş #${r.id} oluşturuldu`);
                location.hash = '#/siparisler';
              } catch (e) {
                toast(hataMesaji(e));
              }
            })
        );
      };
    uyg.querySelectorAll('[data-kampanya]').forEach((b) =>
      b.addEventListener('click', async () => {
        if (!window.confirm('Kampanya, SKT’den 7 gün önce veya parti stoğu bitince sona erer. Oluşturulsun mu?')) return;
        b.disabled = true;
        try {
          const kampanya = await post('/api/kampanyalar/skt', {
            ilac_id: Number(b.dataset.kampanya), indirim_yuzdesi: Number(b.dataset.yuzde), skt: b.dataset.skt
          });
          const perde = sayfaAc(`<h2>Kampanya oluşturuldu</h2>
            <a class="hap" href="/?skt-etiketi=${kampanya.id}#etiketler">Raf etiketini önizle</a>
            <button class="hap" id="skt-kampanya-kapat">Tamam</button>`);
          $('#skt-kampanya-kapat', perde).onclick = () => {
            perde.remove();
            oneriEkrani();
          };
        } catch (e) {
          b.disabled = false;
          toast(hataMesaji(e));
        }
      })
    );
  }

  // Otomatik stok seçimi: kullanıcı seçene kadar kapalıdır, sonra bu cihazda (çıkış yapılsa da) hatırlanır
  const OTOMATIK_STOK = 'eczam:otomatik-stok';
  const otomatikStokSecili = () => M.yerel(OTOMATIK_STOK, false) === true;
  // Elle onaydaki "stoğa ekle" ayrıdır: kullanıcı faturayı görüp onayladığı için işaretli başlar, kaldırılırsa kaldırılmış kalır
  const ONAY_STOK = 'eczam:onay-stok';

  // ---------- Hizli satis ----------
  const sepet = new Map(); // ilac_id -> { ilac, adet, kutular? }; kutular: okutulan kutular, sayısı adedi geçmez
  let sepetOdeme = 'nakit';
  let sepetMusteri = null;
  let sepetIndirim = '';
  let indirimLimiti = null;
  let satisBekliyor = false;
  const ODEMELER = [['nakit', 'Nakit'], ['kredi_karti', 'Kart'], ['veresiye', 'Veresiye']];
  // Sepet başına tek kimlik: çevrimiçi deneme de kuyruktaki kayıt da bununla gider, sunucu ikinciyi yazmaz.
  // Sepet değişse de kimlik kalır; önceki deneme yazılmışsa sunucu bildirir, kararı eczacı verir.
  // belirsiz: gönderildi ama yanıtı gelmedi. kuyrukId: bekleyen kayıtlardan yeniden açılan satış.
  let deneme = {};
  let kampanyalar = [];
  // Tutarı kasa hesaplar (önizleme); yanıt gelene kadar ve bağlantı yokken aynı hesap telefonda yapılır (kampanya-hesap.js).
  let onizleme = null; // { anahtar, hesap }
  let onizlemeSayaci = 0;
  let onizlemeIstenen = null;
  let onizlemeZamanlayici = null;
  let onizlemeSonIstek = -Infinity;
  let gosterilenKurus = 0; // ekrandaki toplam; satışla birlikte aynen gider
  let degisenTutar = null; // { anahtar, eskiKurus }: sunucu ekrandaki tutarı kabul etmedi
  let ciddiOnay = null; // ciddi uyarının onaylandığı sepet ve müşteri
  const ciddiCiftler = new Map(); // bağlantı varken öğrenilen ciddi eşleşmeler; bağlantı yokken de sorulur
  // Okunamayan ya da sınırı aşan indirim satışa gitmez; toplama da yansımaz
  function gecerliIndirim() {
    const yuzde = window.SayiOku.oku(sepetIndirim);
    return yuzde > 0 && yuzde <= (indirimLimiti ?? 100) ? yuzde : 0;
  }
  const sepetIcerigi = () => [...sepet.values()].map((k) => `${k.ilac.id}:${k.adet}`).join();
  const tutarAnahtari = () => `${sepetIcerigi()}|${gecerliIndirim()}`;
  const onayAnahtari = () => `${sepetIcerigi()}|${sepetMusteri?.id ?? ''}`;
  const bagliMi = () => navigator.onLine && M.sunucuBagliMi();
  const sepetHesabi = () => (onizleme?.anahtar === tutarAnahtari() ? onizleme.hesap
    : window.KampanyaHesap.sepet([...sepet.values()], gecerliIndirim(), window.KampanyaHesap.gundekiler(kampanyalar, turkiyeGunu()).sabit));
  function onizlemeyiBirak() {
    clearTimeout(onizlemeZamanlayici);
    onizlemeSayaci += 1; // yoldaki eski yanıt yok sayılır
    onizleme = onizlemeIstenen = null;
  }
  function sepetiSifirla() {
    sepet.clear();
    sepetMusteri = null;
    sepetIndirim = '';
    deneme = {};
    onizlemeyiBirak();
    degisenTutar = ciddiOnay = null;
  }
  M.yarimIsler.push(() => sepet.size > 0);
  M.oturumTemizle.push(sepetiSifirla);
  const sepetBirakilsinMi = () => !deneme.belirsiz || window.confirm('Son denemenin yanıtı gelmedi; satış kaydedilmiş olabilir. Sepet boşaltılsın mı? Günün satışlarından kontrol edin.');

  // Okutulan kutu: ham karekodun tamamıdır. Ayırıcısı kaybolmuş kodda seri tahmindir ve başka kutununkiyle çakışabilir:
  // raf sayımındaki gibi serisiz sayılır, yalnız aynı kodun ikinci okunuşu engellenir.
  function okutulanKutu({ karekod: k, ham }) {
    const seri = k.seri_belirsiz ? null : k.seri_no;
    return { ham, seri_no: seri, parti_no: k.parti_no, skt: k.skt, kimlik: seri ? `${window.EczamGS1.gtinAnahtar(k.gtin)}|${seri}` : k.seri_no ? ham : null };
  }
  function kutuEngeli(ilac, ek, kutu) {
    if (ek.geri_cagirma) return `${ilac.ad}: ${kutu.parti_no} partisi geri çağrıldı. Satılamaz, kutuyu ayırın!`;
    if (ek.skt_gecmis) return `Bu kutunun son kullanma tarihi geçmiş (${tarihKisa(kutu.skt)}). Satılamaz.`;
    if (kutu.seri_no && ek.seri_durum === 'satis') return 'Bu kutu daha önce satılmış.';
    if (kutu.kimlik && [...sepet.values()].some((k) => k.kutular?.some((x) => x.kimlik === kutu.kimlik))) return 'Bu kutu sepette zaten var.';
    return '';
  }
  // Sepete alınmazsa false döner ve nedenini söyler
  function sepeteKoy(ilac, adet, ek) {
    const kutu = ek?.karekod ? okutulanKutu(ek) : null;
    const engel = kutu && kutuEngeli(ilac, ek, kutu);
    if (engel) {
      toast(engel);
      return false;
    }
    const k = sepet.get(ilac.id) || { ilac, adet: 0 };
    k.adet += adet;
    if (kutu) k.kutular = [...(k.kutular || []), kutu];
    sepet.set(ilac.id, k);
    return true;
  }
  // Bekleyen kaydın kutuları. okutulan_partiler okutulan her kutuyu, karekodlar yalnız serisi belli olanı taşır.
  function kayittakiKutular(govde, ilac, adet) {
    const { karekodCoz, gtinAnahtar } = window.EczamGS1;
    const kutular = (govde.karekodlar || []).map((ham) => ({ ham, karekod: karekodCoz(ham) }))
      .filter((x) => x.karekod && gtinAnahtar(x.karekod.gtin) === gtinAnahtar(ilac.barkod)).map(okutulanKutu);
    const eslesmeyen = [...kutular];
    for (const p of govde.okutulan_partiler || []) {
      if (Number(p.ilac_id) !== ilac.id) continue;
      const i = eslesmeyen.findIndex((x) => (x.parti_no || '') === p.parti_no);
      if (i >= 0) eslesmeyen.splice(i, 1);
      else kutular.push({ ham: null, seri_no: null, parti_no: p.parti_no, skt: p.skt || null, kimlik: null });
    }
    return kutular.slice(0, adet);
  }

  // Urun kartindan ("Sepete ekle") hizli satis sepetine ekleme
  window.EczamSepet = {
    ekle(ilac, adet = 1, ek = null) {
      if (satisBekliyor) return;
      if (!sepeteKoy(ilac, Math.max(1, Math.floor(Number(adet) || 1)), ek)) return;
      const sayac = [...sepet.values()].reduce((t, x) => t + x.adet, 0);
      if (location.hash === '#/hizli-satis') {
        toast(`${ilac.ad} eklendi`);
        sepetCiz();
      } else toast(`${ilac.ad} eklendi · sepette ${sayac} ürün`);
    },
    // Kabul edilmeyen çevrimdışı satış: aynı kimlikle açılır, tamamlanınca bekleyen kayıt silinir
    async kayittanAc(oge) {
      if (satisBekliyor) return;
      const satirlar = [];
      for (const k of oge.govde.kalemler) {
        const id = Number(k.ilac_id);
        const ilac = await get('/api/ilaclar/' + id).catch((e) => (e.cevrimdisi ? katalogUrunu(id) : null));
        if (!ilac) return toast('Ürünlerden biri artık kayıtlı değil; kayıt telefonda duruyor');
        satirlar.push({ ilac, adet: Number(k.adet), kutular: kayittakiKutular(oge.govde, ilac, Number(k.adet)) });
      }
      if (sepet.size && !window.confirm('Satış ekranındaki sepet boşaltılıp bu satışın ürünleri açılsın mı?')) return;
      if (!sepetBirakilsinMi()) return;
      sepetiSifirla();
      satirlar.forEach((k) => sepet.set(k.ilac.id, k));
      sepetOdeme = 'nakit';
      deneme = { id: oge.govde.yerel_aktarim_id, kuyrukId: oge.id };
      document.querySelectorAll('.perde').forEach((p) => p.remove());
      if (location.hash === '#/hizli-satis') sepetCiz();
      else location.hash = '#/hizli-satis';
    }
  };

  // Yanıtı gelmeyen denemeden sonra sepet değişti ve o deneme yazılmış: ikinci satış kendiliğinden yazılmaz
  function oncekiDenemeSayfasi({ satis, iptal }) {
    const perde = sayfaAc(`<h2>${iptal ? 'Önceki deneme iptal edilmiş' : 'Önceki deneme kaydedilmiş'}</h2>
      <div class="kart bg-krem"><div class="satir"><div class="ad">Fiş no #${Number(satis.id)}<small>${ODEME_ADI[satis.odeme_tipi] || ''}</small></div><b>${tl(satis.toplam_tutar)}</b></div>
        ${satis.kalemler.map((k) => `<div class="satir"><div class="ad">${esc(k.ad)}</div><b>${Number(k.adet)} adet</b></div>`).join('')}</div>
      <p class="alt-yazi">${iptal ? 'Bu satış yapıldıysa ayrı satış olarak yazın.' : 'Yanıtı gelmeyen deneme bu içerikle yazıldı, sepet sonradan değişti. Müşteri yalnız şimdiki sepeti aldıysa önceki satışı bilgisayardan iptal edin.'}</p>
      ${iptal ? '' : '<button type="button" class="hap" id="hs-onceki" style="width:100%">Önceki satış doğru, sepeti boşalt</button>'}
      <button type="button" class="hap siyah" id="hs-ayri" style="margin-top:10px">Bu sepeti ayrı satış olarak yaz</button>
      <button type="button" class="hap" id="hs-onceki-vazgec" style="width:100%;margin-top:10px">Vazgeç</button>`);
    $('#hs-onceki-vazgec', perde).onclick = () => perde.remove();
    const onceki = $('#hs-onceki', perde);
    if (onceki) onceki.onclick = async () => {
      if (deneme.kuyrukId) await kuyrukKaydiSil(deneme.kuyrukId).catch(() => {});
      sepetiSifirla();
      perde.remove();
      sepetCiz();
    };
    $('#hs-ayri', perde).onclick = () => {
      deneme = { kuyrukId: deneme.kuyrukId };
      perde.remove();
      $('#hs-tamamla')?.click();
    };
  }

  // Pencere açık kalırken sunucunun yanıtı gelebilir: içerik o anki duruma göre yeniden yazılır
  function kuyrukSayfasi(s) {
    const satir = (ad, kurus) => `<div class="satir"><div class="ad">${ad}</div><b>${tl(kurus / 100)}</b></div>`;
    const icerik = (yanit) => {
      const durum = kuyrukDurumu(s.id);
      if (durum?.ret) {
        const yeni = durum.yeniKurus;
        return `<h2>Bu satış kaydedilmedi</h2>
          <div class="hata-kutu" role="alert">${esc(durum.ret)}</div>
          ${satir(Number.isFinite(yeni) ? 'Eski tutar' : 'Satış tutarı', s.tutar_kurus)}${Number.isFinite(yeni) ? satir('Yeni tutar', yeni) : ''}
          <p class="alt-yazi">Kayıt telefonda duruyor. Parayı aldıysanız da buradan inceleyip düzeltin.</p>
          <button type="button" class="hap siyah" data-ret-ac style="width:100%">Şimdi incele</button>`;
      }
      const yazildi = !durum && yanit?.id;
      return `<h2>${yazildi ? 'Satış kaydedildi' : 'Satış kuyruğa alındı'}</h2>
        <div class="kart bg-yesil"><h2>Müşteriden alınacak nakit</h2><div class="tutar">${tl(s.tutar_kurus / 100)}</div>${yazildi ? `<div class="fark">Fiş no #${Number(yanit.id)}</div>` : ''}</div>
        ${s.kasa_kapali && !yazildi ? '<div class="hata-kutu" role="alert" style="margin-top:12px">Bugünün kasası kapatıldı; bu satış kapanışa girmeyecek</div>' : ''}
        ${yazildi ? '' : '<p class="alt-yazi">Satış kuyruğa alındı. Bağlantı gelene kadar satış tamamlanmış sayılmaz.</p>'}`;
    };
    const perde = sayfaAc(`<div data-kuyruk-satis>${icerik()}</div>`);
    const kutu = $('[data-kuyruk-satis]', perde);
    kutu.addEventListener('click', (e) => { if (e.target.closest('[data-ret-ac]')) perde.remove(); });
    const guncelle = (e) => {
      if (!perde.isConnected) return document.removeEventListener('eczam:kuyruk-yaniti', guncelle);
      if (e.detail.id === s.id) kutu.innerHTML = icerik(e.detail.yanit);
    };
    document.addEventListener('eczam:kuyruk-yaniti', guncelle);
  }

  // Ciddi uyarı: kayıtlı uyarılar okunur, satış ancak "evet" denince ve yalnız bu sepet ile müşteri için gönderilir
  function ciddiSor(uyari) {
    const anahtar = onayAnahtari();
    const perde = sayfaAc(`<h2>Kayıtlı ciddi uyarı var</h2>
      <div class="hata-kutu" role="alert">${uyariSatirlari(uyari).join('<br>')}</div>
      <p class="alt-yazi">Satış henüz yapılmadı. Bu uyarıya rağmen satılsın mı?</p>
      <button type="button" class="hap" id="hs-ciddi-hayir" style="width:100%">Hayır, sepete dön</button>
      <button type="button" class="hap siyah" id="hs-ciddi-evet" style="margin-top:10px">Evet, satışı tamamla</button>`);
    $('#hs-ciddi-hayir', perde).onclick = () => perde.remove();
    $('#hs-ciddi-evet', perde).onclick = () => {
      perde.remove();
      // Pencere açıkken kamera yeni ürün okutmuş olabilir: onay görülen sepet içindir
      if (onayAnahtari() !== anahtar) return toast('Sepet değişti; satışı yeniden tamamlayın');
      ciddiOnay = anahtar;
      $('#hs-tamamla')?.click();
    };
  }

  let ekAcik = false; // satışta "Diğer seçenekler" açık mı (sepet yeniden çizilince korunur)
  function hizliSatisEkrani() {
    ekAcik = Boolean(sepetIndirim);
    indirimLimiti = null;
    onizlemeyiBirak(); // ekrandan uzakken fiyat değişmiş olabilir
    cerceve(
      'Hızlı Satış',
      'satis',
      `<p class="alt-yazi" id="hs-kapanis" role="status" hidden></p>
       <div id="hs-ara"></div>
       <div id="hs-sepet"></div>
       <div id="hs-alt"></div>`,
      { geri: true }
    );
    urunAraKutusu($('#hs-ara'), (ilac, ek) => {
      if (satisBekliyor) return;
      if (!sepeteKoy(ilac, 1, ek)) return;
      if (ilac.stok != null && ilac.stok <= 0) toast(`${ilac.ad}: stokta yok görünüyor`);
      else toast(`${ilac.ad} eklendi`);
      sepetCiz();
    }, { satis: true });
    sepetCiz();
    kapanisUyarisi($('#hs-kapanis'));
    const ekran = $('#hs-alt');
    get('/api/ayarlar').then((ayar) => {
      if ($('#hs-alt') !== ekran) return;
      indirimLimiti = oturum.kullanici.rol === 'kasiyer' ? ayar.kasiyer_indirim_limiti : 100;
      sepetCiz();
    }).catch(() => {});
  }

  const kutuAdi = (x) => [x.seri_no && `Seri ${x.seri_no}`, x.parti_no && `Parti ${x.parti_no}`, x.skt && `SKT ${tarihKisa(x.skt)}`].filter(Boolean).join(' · ') || 'Karekodlu kutu';
  function kutuCikar(k) {
    const perde = sayfaAc(`<h2>Hangi kutu çıkarılsın?</h2><p class="alt-yazi">${esc(k.ilac.ad)}</p>
      ${k.kutular.map((x, i) => `<button type="button" class="satir" data-kutu="${i}"><div class="ad">${esc(kutuAdi(x))}</div><span class="rozet">Çıkar</span></button>`).join('')}
      <button type="button" class="hap" id="hs-kutu-vazgec" style="width:100%;margin-top:12px">Vazgeç</button>`);
    $('#hs-kutu-vazgec', perde).onclick = () => perde.remove();
    const kutular = [...k.kutular];
    perde.querySelectorAll('[data-kutu]').forEach((b) => (b.onclick = () => {
      perde.remove();
      const secilen = kutular[Number(b.dataset.kutu)];
      if (satisBekliyor || sepet.get(k.ilac.id) !== k || !k.kutular.includes(secilen)) return;
      k.kutular = k.kutular.filter((x) => x !== secilen);
      if (--k.adet <= 0) sepet.delete(k.ilac.id);
      sepetCiz();
    }));
  }

  function tutarHtml() {
    const hesap = sepetHesabi();
    const bagli = bagliMi();
    gosterilenKurus = Math.round(hesap.toplam_tutar * 100);
    return `<small>${bagli && onizleme?.anahtar === tutarAnahtari() ? 'Toplam' : 'Tahmini toplam'}</small><b class="tutar">${tl(hesap.toplam_tutar)}</b>
      ${hesap.kampanya_indirimi > 0 ? `<small>Kampanya indirimi: ${tl(hesap.kampanya_indirimi)}</small>` : ''}
      ${hesap.indirim_tutari > 0 ? `<small>İndirim: ${tl(hesap.indirim_tutari)}</small>` : ''}
      ${bagli ? '' : '<small>Bağlantı gelince denetlenecek</small>'}`;
  }
  // İndirim yazılırken yalnız tutar yenilenir; kutu yeniden çizilmez, yazı yarıda kalmaz
  function tutarCiz() {
    const yer = $('#hs-tutar');
    if (!yer) return;
    yer.innerHTML = tutarHtml();
    const not = $('#hs-degisen');
    if (degisenTutar && degisenTutar.anahtar !== tutarAnahtari()) degisenTutar = null;
    not.hidden = !degisenTutar || degisenTutar.eskiKurus === gosterilenKurus;
    not.textContent = not.hidden ? '' : `Tutar değişti: ${tl(degisenTutar.eskiKurus / 100)} yerine ${tl(gosterilenKurus / 100)}. Satış yapılmadı; yeni tutarla satmak için yeniden dokunun.`;
    onizlemeIste();
  }
  function onizlemeIste() {
    const anahtar = tutarAnahtari();
    if (satisBekliyor || !navigator.onLine || onizleme?.anahtar === anahtar || onizlemeIstenen === anahtar) return;
    clearTimeout(onizlemeZamanlayici);
    onizlemeIstenen = anahtar;
    const no = ++onizlemeSayaci;
    onizlemeZamanlayici = setTimeout(() => onizlemeSor(no, anahtar), Math.max(0, onizlemeSonIstek + 800 - performance.now()));
  }
  async function onizlemeSor(no, anahtar) {
    if (!$('#hs-tutar') || tutarAnahtari() !== anahtar) return void (onizlemeIstenen = null); // sıra beklerken sepet değişti
    onizlemeSonIstek = performance.now();
    const yanit = await post('/api/satislar/onizleme', {
      kalemler: [...sepet.values()].map((k) => ({ ilac_id: k.ilac.id, adet: k.adet })), indirim_yuzdesi: gecerliIndirim() || undefined
    }).catch(() => null);
    if (no !== onizlemeSayaci) return;
    onizlemeIstenen = null;
    // Satış gönderilirken ekrandaki tutar değişmez; yanıt gelmediyse telefonun hesabı kalır, kararı satışta sunucu verir
    if (satisBekliyor) return;
    if (yanit) onizleme = { anahtar, hesap: yanit };
    let fiyatDegisti = false;
    for (const { ilac_id: id, birim_fiyat: fiyat } of yanit?.kalemler || []) {
      const k = sepet.get(id);
      if (!k || k.ilac.satis_fiyati === fiyat) continue;
      k.ilac = { ...k.ilac, satis_fiyati: fiyat };
      fiyatDegisti = true;
    }
    if (fiyatDegisti) {
      const yaziyor = document.activeElement?.id === 'hs-indirim';
      sepetCiz();
      if (yaziyor) $('#hs-indirim')?.focus({ preventScroll: true });
    } else if (yanit) tutarCiz();
    else if ($('#hs-tutar')) $('#hs-tutar').innerHTML = tutarHtml();
  }

  function sepetCiz() {
    const kutu = $('#hs-sepet');
    const alt = $('#hs-alt');
    if (!kutu) return;
    const kalemler = [...sepet.values()];
    kutu.innerHTML = kalemler.length
      ? `<div class="kart bg-krem" style="padding:12px 16px">${kalemler
          .map(
            (k) => `<div class="satir"><div class="ad">${esc(k.ilac.ad)}<small>${tl(k.ilac.satis_fiyati)} × ${k.adet}${k.ilac.receteli ? ' · reçeteli' : ''}</small></div>
              <button class="yuvarlak" data-eksi="${k.ilac.id}" style="background:var(--beyaz)" aria-label="Azalt">−</button>
              <b>${k.adet}</b>
              <button class="yuvarlak" data-arti="${k.ilac.id}" style="background:var(--yesil)" aria-label="Artır">+</button></div>`
          )
          .join('')}</div>`
      : bos('Sepet boş. Ürün arayın ya da barkod okutun.');
    sepetUyarilari(kalemler);
    // Kampanyalar katalogla birlikte iner; ekran açıldıktan sonra gelen ya da değişen liste tutara yansır
    if (kalemler.length) katalogKampanyalari().then((liste) => {
      if (!liste || JSON.stringify(liste) === JSON.stringify(kampanyalar)) return;
      kampanyalar = liste;
      if (kutu.isConnected && !satisBekliyor) sepetCiz();
    });
    kutu.querySelectorAll('[data-arti]').forEach((b) => (b.onclick = () => ((sepet.get(Number(b.dataset.arti)).adet += 1), sepetCiz())));
    kutu.querySelectorAll('[data-eksi]').forEach(
      (b) =>
        (b.onclick = () => {
          const k = sepet.get(Number(b.dataset.eksi));
          // Her kutusu okutulmuş satırda hangi kutunun geri bırakıldığı bilinmeden seri çıkarılmaz
          if (k.adet > 1 && k.kutular?.length === k.adet && new Set(k.kutular.map(kutuAdi)).size > 1) return kutuCikar(k);
          if (--k.adet <= 0) sepet.delete(k.ilac.id);
          else if (k.kutular) k.kutular = k.kutular.slice(0, k.adet);
          sepetCiz();
        })
    );
    if (ciddiOnay !== onayAnahtari()) ciddiOnay = null;
    alt.classList.toggle('hs-dolu', kalemler.length > 0);
    alt.parentElement.classList.toggle('hs-seritli', kalemler.length > 0);
    alt.innerHTML = kalemler.length
      ? `${deneme.belirsiz ? '<div class="hata-kutu" id="hs-belirsiz" role="alert">Son denemenin yanıtı gelmedi; satış kaydedilmiş olabilir. Aynı sepeti yeniden gönderin: satış ikinci kez yazılmaz.</div>' : ''}
         <div class="cipler hs-odeme" role="group" aria-label="Ödeme">${ODEMELER.map(([k, a]) => `<button class="hap ${sepetOdeme === k ? 'secili' : ''}" data-odeme="${k}" aria-pressed="${sepetOdeme === k}">${a}</button>`).join('')}</div>
         <details class="kart liste-kart ek-secenek" id="hs-ek" ${ekAcik || (sepetOdeme === 'veresiye' && !sepetMusteri) ? 'open' : ''}>
           <summary><span>Diğer seçenekler</span><small>${sepetMusteri ? esc(sepetMusteri.ad_soyad) : sepetOdeme === 'veresiye' ? 'Veresiye için müşteri seçin' : 'Müşteri, indirim'}</small></summary>
           <div class="satir"><div class="ad">Müşteri<small>${sepetMusteri ? esc(sepetMusteri.ad_soyad) : 'Perakende'}</small></div>
             <button class="hap" id="hs-musteri" type="button">${sepetMusteri ? 'Değiştir' : 'Seç'}</button></div>
           ${Number.isFinite(indirimLimiti) ? `<label class="satir"><span class="ad">İndirim (%)</span><input id="hs-indirim" class="alan" type="text" inputmode="decimal" autocomplete="off" data-sayi="2" /></label>` : ''}
           <div class="satir"><button class="hap" id="hs-temizle" type="button">Sepeti boşalt</button></div>
         </details>
         <div class="alt-eylem hs-ode"><div class="hata-kutu" id="hs-degisen" role="alert" style="flex-basis:100%;margin:0" hidden></div><div id="hs-tutar" aria-live="polite"></div>
           <button class="hap siyah" id="hs-tamamla">Satışı tamamla</button></div>`
      : '';
    tutarCiz();
    M.toastYeri?.();
    alt.querySelectorAll('[data-odeme]').forEach(
      (b) =>
        (b.onclick = () => {
          sepetOdeme = b.dataset.odeme;
          sepetCiz();
        })
    );
    const ek = $('#hs-ek');
    if (ek) ek.ontoggle = () => { ekAcik = ek.open; };
    const mus = $('#hs-musteri');
    if (mus) mus.onclick = () => musteriSec((m) => ((sepetMusteri = m), sepetCiz()));
    const indirim = $('#hs-indirim');
    if (indirim) {
      // Özellik olarak yazılır: yarım yazı "kayıtlı değer" sayılıp başka okunmasın
      indirim.value = sepetIndirim;
      indirim.oninput = () => { sepetIndirim = indirim.value; tutarCiz(); };
    }
    const tem = $('#hs-temizle');
    if (tem)
      tem.onclick = () => {
        if (!sepetBirakilsinMi()) return;
        sepetiSifirla();
        sepetCiz();
      };
    const tam = $('#hs-tamamla');
    if (tam)
      tam.onclick = async () => {
        if (satisBekliyor) return;
        if (sepetOdeme === 'veresiye' && !sepetMusteri) return toast('Veresiye için müşteri seçin');
        const yuzde = window.SayiOku.oku(sepetIndirim);
        if (Number.isNaN(yuzde)) return toast('İndirim okunamadı; örnek: 5 ya da 7,5');
        if (!indirim && yuzde > 0) return toast('İndirimli satış için sunucu bağlantısı gerekir.');
        if (indirim && yuzde > indirimLimiti) return toast(`İndirim en fazla %${ondalik(indirimLimiti)} olabilir`);
        const uyari = ciddiOnay ? null : bilinenCiddi(kalemler);
        if (uyari) return ciddiSor(uyari);
        deneme.id ??= mobilIslemKimligi();
        const gorulen = { anahtar: tutarAnahtari(), eskiKurus: gosterilenKurus };
        const guncel = ekranGuncelligi(kutu);
        satisBekliyor = true;
        sepetCiz();
        // Karekod sayısı adedi geçemez; serisi olmayan kutunun tarihi parti satırında gider
        const okutulanlar = kalemler.flatMap((k) => (k.kutular || []).slice(0, k.adet).map((x) => ({ ...x, ilac_id: k.ilac.id })));
        try {
          const s = await mobilSatis({
            kalemler: kalemler.map((k) => ({ ilac_id: k.ilac.id, adet: k.adet, oneri: k.oneri ? 1 : undefined })),
            karekodlar: okutulanlar.filter((x) => x.seri_no).map((x) => x.ham),
            okutulan_partiler: okutulanlar.filter((x) => x.parti_no || (!x.seri_no && x.skt))
              .map((x) => ({ ilac_id: x.ilac_id, parti_no: x.parti_no || '', ...(!x.seri_no && x.skt ? { skt: x.skt } : {}) })),
            odeme_tipi: sepetOdeme,
            indirim_yuzdesi: yuzde || undefined,
            musteri_id: sepetMusteri ? sepetMusteri.id : undefined,
            yerel_aktarim_id: deneme.id,
            gosterilen_toplam_kurus: gorulen.eskiKurus,
            ciddi_etkilesim_onayi: ciddiOnay ? true : undefined
          }, kalemler, { gosterilenKurus: gorulen.eskiKurus, kuyrukId: deneme.kuyrukId });
          if (deneme.kuyrukId && !s.kuyrukta) await kuyrukKaydiSil(deneme.kuyrukId).catch(() => {});
          sepetiSifirla();
          if (!guncel()) return;
          if (s.kuyrukta) return kuyrukSayfasi(s);
          if (s.kasa_kapali) kapanisUyarisi($('#hs-kapanis'), true);
          M.titre(40);
          const perde = sayfaAc(`<h2 style="font-family:var(--font-baslik);font-size:var(--yazi-buyuk);margin:0 0 6px">Satış tamamlandı ✓</h2>
            <div class="kart bg-yesil"><h2>Toplam</h2><div class="tutar">${tl(s.toplam_tutar)}</div><div class="fark">Fiş no #${s.id}</div></div>
            ${s.kasa_kapali ? '<p class="alt-yazi">Bugünün kasası kapatıldı; bu işlem kapanışa girmedi</p>' : ''}
            ${(s.uyarilar || []).map((u) => `<div class="hata-kutu" style="background:var(--sari)">${esc(u.mesaj || u)}</div>`).join('')}
            <button class="hap" id="hs-not" style="margin-top:14px;width:100%">Hastaya kullanım notu gönder</button>
            <button class="hap siyah" id="hs-yeni" style="margin-top:10px">Yeni satış</button>`, { animasyon: false });
          $('#hs-yeni', perde).onclick = () => (perde.remove(), sepetCiz());
          $('#hs-not', perde).onclick = () => hastaNotu(s.id);
        } catch (e) {
          // Yanıt gelmediyse satış yazılmış olabilir; kesin ret geldiyse yazılmamıştır
          if (e.cevrimdisi || e.durum >= 500) deneme.belirsiz = true;
          else if ([400, 404, 409].includes(e.durum)) deneme.belirsiz = false;
          if (e.kod === 'satis_kayitli') {
            if (guncel()) oncekiDenemeSayfasi(e.data);
            return;
          }
          if (e.kod === 'ciddi_etkilesim') {
            M.titre([40, 60, 40]);
            if (guncel()) ciddiSor(ciddiler(e.data));
            return;
          }
          if (e.kod === 'tutar_degisti') {
            // Satış yazılmadı: sepet, kutular, müşteri ve indirim durur. Yeni tutar gösterilir, kendiliğinden gönderilmez.
            onizlemeyiBirak();
            onizleme = { anahtar: gorulen.anahtar, hesap: { toplam_tutar: e.data.yeni_tutar_kurus / 100 } };
            degisenTutar = gorulen;
            onizlemeSor(onizlemeSayaci, gorulen.anahtar); // satır fiyatları ve indirim dökümü
            M.titre([40, 60, 40]);
            return;
          }
          if (e.kod === 'tutar_yenilendi') {
            kampanyalar = await katalogKampanyalari() || [];
            onizlemeyiBirak();
          }
          if (e.cevrimdisi) {
            if (guncel()) toast('Sunucudan yanıt gelmedi; satış kaydedilmiş olabilir');
            return;
          }
          const ipucu = /reçete|recete/i.test(e.message) ? ' Reçeteli ürünler için bilgisayardaki satış ekranını kullanın.' : '';
          M.titre([40, 60, 40]);
          if (guncel()) toast(hataMesaji(e) + ipucu);
        } finally {
          satisBekliyor = false;
          sepetCiz();
        }
      };
    if (satisBekliyor) {
      [...kutu.querySelectorAll('button'), ...alt.querySelectorAll('input, button')].forEach((eleman) => { eleman.disabled = true; });
      if (tam) tam.textContent = 'Satış tamamlanıyor…';
    }
  }

  // Sepet: etkilesim / mukerrer madde uyarilari ve urun rehberinden satis onerileri
  // Adet değişince ürünler aynı kalır: son yanıt yeniden gösterilir. Art arda okutmada en çok 1,5 saniyede bir sorulur,
  // son sepet her zaman sorulur.
  let uyariSayaci = 0;
  let uyariSonucu = null; // { kutu, anahtar, yanit }
  let uyariZamanlayici = null;
  let uyariSonIstek = -Infinity;
  const uyariAnahtari = (kalemler) => `${sepetMusteri ? sepetMusteri.id : ''}:${kalemler.map((k) => k.ilac.id).join()}`;
  function sepetUyarilari(kalemler) {
    const kutu = $('#hs-sepet');
    if (!kutu) return;
    const anahtar = uyariAnahtari(kalemler);
    if (kalemler.length && uyariSonucu?.kutu === kutu && uyariSonucu.anahtar === anahtar) {
      if (uyariSonucu.yanit && !satisBekliyor) uyarilariGoster(kutu, uyariSonucu.yanit);
      return;
    }
    if (kalemler.length && satisBekliyor) return;
    clearTimeout(uyariZamanlayici);
    uyariSayaci += 1;
    uyariSonucu = kalemler.length ? { kutu, anahtar, yanit: null } : null;
    if (!kalemler.length) return;
    const kalan = uyariSonIstek + 1500 - performance.now();
    if (kalan > 0) uyariZamanlayici = setTimeout(() => uyarilariSor(kutu, kalemler), kalan);
    else uyarilariSor(kutu, kalemler);
  }
  // Sunucunun satışta onay istediği uyarılar (server/satisEtkilesimi.js); orta ve hafif düzey yalnız gösterilir
  function ciddiler(etk) {
    const ciddi = (liste) => liste.filter((x) => x.seviye === 'ciddi');
    const u = { etkilesimler: ciddi(etk.etkilesimler), mukerrer: [], alerji: etk.alerji, hasta: ciddi(etk.hasta) };
    return u.etkilesimler.length || u.alerji.length || u.hasta.length ? u : null;
  }
  // Göndermeden önce bilinen ciddi uyarı. Bilinmiyorsa bağlantı varken sunucu sorar, yokken satış gönderilince uyarı gelir.
  function bilinenCiddi(kalemler) {
    if (uyariSonucu?.yanit && uyariSonucu.anahtar === uyariAnahtari(kalemler)) return ciddiler(uyariSonucu.yanit.etk);
    if (bagliMi()) return null;
    const adlar = new Set(kalemler.map((k) => k.ilac.ad));
    return ciddiler({ etkilesimler: [...ciddiCiftler.values()].filter((e) => adlar.has(e.urun_a) && adlar.has(e.urun_b)), alerji: [], hasta: [] });
  }
  const uyariSatirlari = (etk) => [
    ...etk.etkilesimler.map((e) => `<b>${e.seviye === 'ciddi' ? 'Ciddi' : e.seviye === 'orta' ? 'Orta' : 'Hafif'} etkileşim:</b> ${esc(e.urun_a)} + ${esc(e.urun_b)}${e.aciklama ? ` — ${esc(e.aciklama)}` : ''}`),
    ...etk.mukerrer.map((m) => `<b>Aynı etken madde:</b> ${esc(m.urun_a)} ve ${esc(m.urun_b)} (${esc(m.madde)})`),
    ...etk.alerji.map((a) => `<b>Alerji notu:</b> ${esc(a.urun)} (${esc(a.madde)})`),
    ...etk.hasta.map((h) => `<b>Hasta uyarısı:</b> ${esc(h.urun)} — ${esc(h.mesaj)}`)
  ];
  async function uyarilariSor(kutu, kalemler) {
    if (!kutu.isConnected) return;
    uyariSonIstek = performance.now();
    const sayac = uyariSayaci;
    const ids = kalemler.map((k) => k.ilac.id);
    const [etk, oneri, skt] = await Promise.all([
      post('/api/etkilesimler/kontrol', { ilac_ids: ids, musteri_id: sepetMusteri ? sepetMusteri.id : null }).catch(() => null),
      post('/api/urun-rehberi/sepet', { ilac_ids: ids }).catch(() => []),
      post('/api/oneriler/sepet', { ilac_ids: ids }).catch(() => [])
    ]);
    if (sayac !== uyariSayaci) return;
    if (etk) {
      uyariSonucu.yanit = { etk, oneri, skt };
      const adlar = new Set(kalemler.map((k) => k.ilac.ad));
      for (const [cift, e] of ciddiCiftler) if (adlar.has(e.urun_a) && adlar.has(e.urun_b)) ciddiCiftler.delete(cift);
      for (const e of etk.etkilesimler) if (e.seviye === 'ciddi' && e.kaynak === 'sepet') ciddiCiftler.set(`${e.urun_a}|${e.urun_b}`, e);
    }
    else uyariSonucu = null; // yanıt gelmedi: sepet yeniden çizilince tekrar sorulur
    if (kutu.isConnected && !satisBekliyor) uyarilariGoster(kutu, { etk, oneri, skt });
  }
  function uyarilariGoster(kutu, { etk, oneri, skt }) {
    const tr = (t) => String(t || '').split('-').reverse().join('.');
    const sktHtml = skt
      .map((u) => [
        u.once_parti && `⏳ <b>${esc(u.ad)}</b>: önce SKT ${tr(u.once_parti.skt)} partiyi verin (${u.once_parti.kalan_gun} gün)`,
        u.gecmis_parti && `⚠️ <b>${esc(u.ad)}</b>: stokta yalnız tarihi geçmiş parti var (SKT ${tr(u.gecmis_parti.skt)}), satışa vermeyin`,
        u.indirim && !u.indirim.kampanya_var && `🏷️ Fazla stok: %${u.indirim.yuzde} indirimle ${tl(u.indirim.indirimli_fiyat)} önerilebilir`,
        u.cagrilan && `⛔ <b>${esc(u.ad)}</b>: <span>stokta yalnız geri çağrılan parti var. Ayırın, satmayın</span> (${esc(u.cagrilan.parti_no)})`,
        u.alternatif && `🔁 <span>Aynı etken madde yazılı:</span> <b>${esc(u.alternatif.ad)}</b> (SKT ${tr(u.alternatif.skt)}). <span>Doz ve biçimi karşılaştırın.</span> <button type="button" class="hap" data-karsilastir="${u.alternatif.ilac_id}" data-yerine="${u.ilac_id}">Karşılaştır</button>`
      ].filter(Boolean).join('<br>'))
      .filter(Boolean);
    const uyarilar = etk ? uyariSatirlari(etk) : [];
    const ciddi = etk && etk.etkilesimler.some((e) => e.seviye === 'ciddi');
    const oneriler = oneri.filter((u) => u.hastaya_sorun.length || u.oneriler.length);
    kutu.insertAdjacentHTML(
      'beforeend',
      `${sktHtml.length ? `<div class="hata-kutu" style="background:var(--sari);margin-top:10px">${sktHtml.join('<hr style="border:0;border-top:1px solid rgba(0,0,0,.1)">')}</div>` : ''}
       ${uyarilar.length ? `<div class="hata-kutu" style="background:${ciddi ? 'rgba(229,72,77,0.18)' : 'var(--sari)'};margin-top:10px">⚠️ ${uyarilar.join('<br>')}</div>` : ''}
       ${
         oneriler.length
           ? `<details class="kart liste-kart rehber-bolumler" style="margin-top:10px"><summary class="rehber-baslik" style="padding:12px 0;font-weight:800;cursor:pointer"><span>Satış önerileri</span> (${oneriler.length})</summary>${oneriler
               .map(
                 (u) => `<div style="padding-bottom:10px"><b>${esc(u.ad)}</b>${u.hastaya_sorun.length ? `<small class="rehber-alt">Hastaya sorun</small><ul class="rehber-liste">${u.hastaya_sorun.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
                   ${u.oneriler.length ? `<small class="rehber-alt">Birlikte önerin</small><div class="cipler">${u.oneriler.map((o) => o.urunler.map((x) => `<button type="button" class="hap" data-oneri="${x.id}">+ ${esc(x.ad)} · ${tl(x.satis_fiyati)}</button>`).join('')).join('')}</div>` : ''}</div>`
               )
               .join('')}</details>`
           : ''
       }`
    );
    kutu.querySelectorAll('[data-karsilastir]').forEach((b) => (b.onclick = async () => {
      try {
        await karsilastir(kutu, Number(b.dataset.yerine), Number(b.dataset.karsilastir));
      } catch (e) {
        toast(hataMesaji(e));
      }
    }));
    kutu.querySelectorAll('[data-oneri]').forEach((b) =>
      b.addEventListener('click', async () => {
        try {
          const ilac = await get(`/api/ilaclar/${b.dataset.oneri}`);
          if (satisBekliyor || !kutu.isConnected) return;
          const k = sepet.get(ilac.id);
          if (k) k.adet += 1;
          else sepet.set(ilac.id, { ilac, adet: 1, oneri: true });
          toast(`${ilac.ad} eklendi`);
          sepetCiz();
        } catch (e) {
          toast(hataMesaji(e));
        }
      })
    );
  }

  // Aynı etken madde yazılı ürün eşdeğer sayılmaz: değiştirmek ve ikisini de vermek ayrı seçimlerdir
  async function karsilastir(kutu, asilId, altId) {
    const [asil, alt, liste] = await Promise.all([...[asilId, altId].map((id) => get(`/api/ilaclar/${id}`)), get(`/api/ilaclar/${asilId}/muadiller`)]);
    const satilabilir = liste.find((x) => x.id === altId)?.satilabilir ?? 0;
    if (satisBekliyor || !kutu.isConnected) return;
    const urun = (baslik, i) => `<div class="kart"><small>${baslik}</small><div><b>${esc(i.ad)}</b></div>
      <div><span>Etken Madde</span>: ${esc(i.etken_madde || '—')}</div><div><span>Satış fiyatı</span>: ${tl(i.satis_fiyati)}</div>
      <div><span>Stok</span>: ${esc(i.stok ?? '—')}</div><div><span>Raf</span>: ${esc(i.raf_konumu || '—')}</div></div>`;
    const perde = sayfaAc(`<h2 style="font-family:var(--font-baslik);margin:0 0 10px">Doz ve biçimi karşılaştırın.</h2>
      ${urun('Sepetteki', asil)}${urun('Diğer ürün', alt)}
      <button type="button" class="hap siyah" data-secim="degistir" style="width:100%;margin-top:10px">Değiştir</button>
      <button type="button" class="hap" data-secim="ayrica" style="width:100%;margin-top:10px">Ayrıca ekle</button>`);
    perde.querySelectorAll('[data-secim]').forEach((b) => (b.onclick = () => {
      perde.remove();
      if (satisBekliyor || !kutu.isConnected) return;
      const degistir = b.dataset.secim === 'degistir';
      const eski = sepet.get(asilId);
      if (degistir && !eski) return;
      const k = sepet.get(alt.id);
      // Değiştirmede eski satırın adedi taşınır; kutu yetmiyorsa sepet olduğu gibi kalır
      const adet = (k?.adet || 0) + (degistir ? eski.adet : 1);
      if (degistir && adet > satilabilir) return toast(`${alt.ad}: satılabilir ${satilabilir} kutu var. Sepet değiştirilmedi.`);
      if (!degistir && alt.stok !== undefined && adet > alt.stok) return toast(`${alt.ad}: stokta ${alt.stok} adet var`);
      if (k) k.adet = adet;
      else sepet.set(alt.id, { ilac: alt, adet, oneri: true });
      // Eski ürünün okutulan kutuları satırıyla birlikte çıkar
      if (degistir) sepet.delete(asilId);
      toast(degistir && eski.kutular?.length ? 'Eski ürünün okutulan kutuları sepetten çıktı. Yeni kutuları okutun.' : `${alt.ad} eklendi`);
      sepetCiz();
    }));
  }

  // Satis sonrasi kullanim notu: musterinin numarasi varsa WhatsApp, yoksa paylasim menusu
  async function hastaNotu(satisId) {
    try {
      const n = await get(`/api/urun-rehberi/hasta-notu/${satisId}`);
      let tel = String(n.telefon || '').replace(/\D/g, '');
      if (/^0\d{10}$/.test(tel)) tel = '9' + tel;
      else if (/^5\d{9}$/.test(tel)) tel = '90' + tel;
      if (/^90\d{10}$/.test(tel)) return whatsAppAc(`https://wa.me/${tel}?text=${encodeURIComponent(n.metin)}`);
      if (paylasimVar()) await paylas({ text: n.metin });
      else {
        await M.metniKopyala(n.metin);
        toast('Kopyalandı; mesaja yapıştırabilirsiniz');
      }
    } catch (e) {
      if (e && e.name !== 'AbortError') toast(hataMesaji(e));
    }
  }

  // Yeni musteri ekleme (musteriler ekrani ve musteri secici ortak)
  function musteriEkle(sonra) {
    const perde = sayfaAc(`<h2 style="font-family:var(--font-baslik);margin:0 0 10px">Yeni müşteri</h2>
      <form id="ym-form">
        <label class="etiket" for="ym-ad">Ad soyad</label><input class="alan" id="ym-ad" maxlength="120" required autocomplete="off" />
        <label class="etiket" for="ym-tel" style="margin-top:12px">Telefon</label><input class="alan" id="ym-tel" type="tel" inputmode="tel" autocomplete="off" />
        <label class="satir" style="cursor:pointer;margin-top:8px"><input type="checkbox" id="ym-izin" style="width:22px;height:22px" /><div class="ad">Kampanya ve hatırlatma iletileri gönderilebilir<small>Müşteri onay verdiyse işaretleyin</small></div></label>
        <button class="hap siyah" type="submit" style="margin-top:8px">Kaydet</button>
        <button class="hap" type="button" id="ym-vazgec" style="width:100%;margin-top:10px">Vazgeç</button>
      </form>`);
    $('#ym-vazgec', perde).onclick = () => perde.remove();
    $('#ym-form', perde).addEventListener('submit', async (e) => {
      e.preventDefault();
      try {
        const m = await post('/api/musteriler', {
          ad_soyad: $('#ym-ad', perde).value,
          telefon: $('#ym-tel', perde).value.trim() || undefined,
          ileti_izni: $('#ym-izin', perde).checked
        });
        perde.remove();
        toast('Müşteri eklendi');
        sonra(m);
      } catch (err) {
        toast(hataMesaji(err));
      }
    });
  }

  // Musteri secici (satis ve diger ekranlar)
  function musteriSec(secildi) {
    const perde = sayfaAc(`<h2 style="font-family:var(--font-baslik);margin:0 0 10px">Müşteri seç</h2>
      <input class="alan" id="ms-ara" placeholder="Ad veya telefon" autocomplete="off" aria-label="Müşteri ara" />
      <div id="ms-liste" style="margin-top:8px"></div>
      <button class="hap" id="ms-yeni" style="width:100%;margin-top:12px">Yeni müşteri</button>`);
    $('#ms-yeni', perde).onclick = () => musteriEkle((m) => (perde.remove(), secildi(m)));
    const ara = $('#ms-ara', perde);
    const sonuc = $('#ms-liste', perde);
    let z;
    const yukle = async () => {
      const q = ara.value.trim();
      try {
        const liste = await get('/api/musteriler?' + new URLSearchParams({ q, limit: 8, secici: 1 }), { onbellek: true });
        if (!perde.isConnected || ara.value.trim() !== q) return;
        sonuc.innerHTML = liste.length
          ? liste.map((m) => `<button class="satir" data-id="${m.id}" type="button"><div class="ad">${esc(m.ad_soyad)}<small>${esc(m.telefon || '—')}</small></div></button>`).join('')
          : bos('Müşteri bulunamadı');
        sonuc.querySelectorAll('[data-id]').forEach(
          (b) =>
            (b.onclick = () => {
              secildi(liste.find((m) => m.id === Number(b.dataset.id)));
              perde.remove();
            })
        );
      } catch (e) {
        if (perde.isConnected && ara.value.trim() === q) sonuc.innerHTML = hataKutusu(e);
      }
    };
    ara.addEventListener('input', () => {
      sonuc.replaceChildren();
      clearTimeout(z);
      z = setTimeout(yukle, 250);
    });
    yukle();
  }

  // ---------- Musteriler ve veresiye ----------
  let musteriSekme = 'hepsi';
  let borcListesiniYenile = null; // açık duran borç listesi; tahsilattan sonra yeniden okunur
  async function musterilerEkrani() {
    cerceve(
      'Müşteriler',
      'ozet',
      `<input class="alan" id="m-ara" placeholder="Ad veya telefon ara" aria-label="Müşteri ara" autocomplete="off" />
       <div class="arac-satir"><div class="cipler">${[['hepsi', 'Tümü'], ['borclu', 'Veresiye borcu']].map(([k, a]) => `<button class="hap ${musteriSekme === k ? 'secili' : ''}" data-sekme="${k}">${a}</button>`).join('')}</div>
       ${musteriSekme === 'hepsi' ? '<select class="alan" id="m-sirala" aria-label="Müşteri sıralaması"><option value="ad">Ad (A–Z)</option><option value="ad_ters">Ad (Z–A)</option><option value="puan">Puana göre</option></select>' : ''}</div>
       <div id="m-liste" style="margin-top:10px"><div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div></div>
       <div id="m-sayfa" role="status"></div><button class="hap" id="m-devam" hidden>Daha fazla göster</button>
       <div class="alt-eylem"><button class="hap siyah" id="m-yeni">Yeni müşteri</button></div>`,
      { geri: true }
    );
    uyg.querySelectorAll('[data-sekme]').forEach((b) => (b.onclick = () => ((musteriSekme = b.dataset.sekme), musterilerEkrani())));
    $('#m-yeni').onclick = () => musteriEkle((m) => musteriKarti(m.id));
    const liste = $('#m-liste');
    const ara = $('#m-ara');
    const daha = $('#m-devam');
    const sayfa = $('#m-sayfa');
    const sekme = musteriSekme;
    let musteriler = [];
    let surum = '';
    let istek = 0;
    const ciz = async (devam = false) => {
      const no = ++istek;
      const q = ara.value.trim();
      daha.disabled = true;
      try {
        if (sekme === 'borclu') {
          // Aramayı sunucu yapar, liste sayfa sayfa gelir; toplam inen sayfanın değil, aramaya uyan bütün borçlularındır
          const params = new URLSearchParams({ q, limit: 100, offset: devam ? musteriler.length : 0, surum: devam ? surum : '' });
          const yanit = await get('/api/veresiye?' + params);
          if (no !== istek || !liste.isConnected) return;
          devam = devam && !yanit.yenilendi;
          surum = yanit.surum;
          musteriler = devam ? musteriler.concat(yanit.musteriler) : yanit.musteriler;
          liste.innerHTML =
            `${cevrimdisiNot(yanit)}<div class="kart"><h2>Toplam alacak</h2><div class="tutar">${tl(yanit.toplam_borc)}</div><div class="fark">${yanit.toplam} müşteri</div></div>` +
            (musteriler.length
              ? listeKart(musteriler.map((m) => `<button class="satir" data-id="${m.id}"><div class="ad">${esc(m.ad_soyad)}<small>${esc(m.telefon || '—')}${m.bekleyen_gun ? ` · ${m.bekleyen_gun} gündür bekliyor` : ''}</small></div><b class="say">${tl(m.bakiye)}</b></button>`).join(''))
              : bos(q ? 'Bu aramaya uyan borçlu yok' : 'Veresiye borcu olan müşteri yok'));
          sayfa.textContent = musteriler.length < yanit.toplam ? `${yanit.toplam} müşteriden ${musteriler.length} tanesi gösteriliyor` : '';
          daha.hidden = musteriler.length >= yanit.toplam || !yanit.musteriler.length;
        } else {
          const params = new URLSearchParams({ q, limit: 100, offset: devam ? musteriler.length : 0, surum: devam ? surum : '', sayfali: 1, sirala: $('#m-sirala').value });
          const m = await get('/api/musteriler?' + params, { onbellek: true });
          if (no !== istek || !liste.isConnected) return;
          devam = devam && !m.yenilendi;
          surum = m.surum;
          musteriler = devam ? musteriler.concat(m.satirlar) : m.satirlar;
          liste.innerHTML =
            cevrimdisiNot(m) +
            (musteriler.length
              ? listeKart(musteriler.map((x) => `<button class="satir" data-id="${x.id}"><div class="ad">${esc(x.ad_soyad)}<small>${esc(x.telefon || '—')}</small></div>${x.puan ? `<span class="rozet">${x.puan} puan</span>` : ''}</button>`).join(''))
              : q ? bos('Müşteri bulunamadı') : `<div class="bos"><p>Henüz müşteri yok</p><p class="alt-yazi">Aşağıdaki “Yeni müşteri” ile ekleyin.</p></div>`);
          sayfa.textContent = !m.toplam ? '' : musteriler.length < m.toplam ? `${m.toplam} müşteriden ${musteriler.length} tanesi gösteriliyor` : `${m.toplam} müşteri`;
          daha.hidden = musteriler.length >= m.toplam || !m.satirlar.length;
        }
        liste.querySelectorAll('[data-id]').forEach((b) => (b.onclick = () => musteriKarti(Number(b.dataset.id))));
      } catch (e) {
        if (no === istek && liste.isConnected) {
          if (devam) toast(hataMesaji(e));
          else {
            liste.innerHTML = `${hataKutusu(e)}<button type="button" class="hap" data-tekrar>Tekrar dene</button>`;
            $('[data-tekrar]', liste).onclick = () => ciz();
            daha.hidden = true;
            sayfa.textContent = '';
          }
        }
      } finally {
        if (no === istek) daha.disabled = false;
      }
    };
    let z;
    ara.addEventListener('input', () => {
      istek++;
      daha.disabled = true;
      clearTimeout(z);
      z = setTimeout(ciz, 250);
    });
    $('#m-sirala')?.addEventListener('change', () => {
      clearTimeout(z);
      ciz();
    });
    daha.onclick = () => ciz(true);
    borcListesiniYenile = sekme === 'borclu' ? () => liste.isConnected && ciz() : null;
    ciz();
  }

  const ODEME_SEKLI_TAHSILAT = { nakit: 'Nakit', kredi_karti: 'Kart', havale: 'Havale/EFT', cek_senet: 'Çek/senet' };
  const tutarSatiri = (etiket, deger) => `<div class="satir"><div class="ad">${etiket}</div><b>${deger}</b></div>`;

  // Onay penceresi: islem basarisiz olursa neden, pencerede okunana kadar kalir. engel: sunucunun reddedecegi islem bastan soylenir
  function onaySayfasi({ html, onayId, onayMetni, islem, basarili, engel }) {
    const perde = sayfaAc(`${html}
      <p class="hata-kutu" role="alert" id="${onayId}-mesaj" ${engel ? '' : 'hidden'}>${engel || ''}</p>
      <div style="display:grid;gap:10px;margin-top:16px"><button type="button" class="hap siyah" id="${onayId}-onayla" ${engel ? 'disabled' : ''}>${onayMetni}</button>
      <button type="button" class="hap" id="${onayId}-vazgec">Vazgeç</button></div>`);
    const onayla = $(`#${onayId}-onayla`, perde);
    const mesaj = $(`#${onayId}-mesaj`, perde);
    $(`#${onayId}-vazgec`, perde).onclick = () => perde.remove();
    onayla.onclick = async () => {
      onayla.disabled = true;
      mesaj.hidden = true;
      try {
        const r = await islem();
        perde.remove();
        basarili(r);
      } catch (e) {
        onayla.disabled = false;
        mesaj.textContent = hataMesaji(e);
        mesaj.hidden = false;
      }
    };
  }

  // Okunan tutar ve kalacak borc onaylanmadan tahsilat yazilmaz
  function tahsilatOnayi({ musteri, bakiye, tutar, odemeTipi, sonra }) {
    const kalan = (Math.round(bakiye * 100) - Math.round(tutar * 100)) / 100;
    onaySayfasi({
      onayId: 'th',
      onayMetni: 'Tahsilatı onayla',
      html: `<h2 style="font-family:var(--font-baslik);margin:0 0 4px">Tahsilatı onaylayın</h2>
        <p class="alt-yazi">${esc(musteri.ad_soyad)}</p>
        ${tutarSatiri('Okunan tutar', tl(tutar))}
        ${tutarSatiri('Ödeme şekli', ODEME_SEKLI_TAHSILAT[odemeTipi])}
        ${tutarSatiri('Şimdiki borç', tl(bakiye))}
        ${kalan >= 0 ? tutarSatiri('Kalacak borç', tl(kalan)) : tutarSatiri('Borçtan fazla', tl(-kalan))}`,
      engel: kalan < 0 ? 'Tahsilat borçtan fazla olamaz. Vazgeçip borç kadar ya da daha az bir tutar girin.' : '',
      islem: () => post(`/api/veresiye/${musteri.id}/tahsilat`, { tutar, odeme_tipi: odemeTipi }),
      basarili: (r) => {
        toast(`Tahsil edildi. Kalan borç: ${tl(r.bakiye)}`);
        sonra();
      }
    });
  }

  // Web'deki "Geri al" ile ayni uc: yetki, donem kilidi ve kapanmis kasa kurallari sunucudadir
  function geriAlOnayi(h, sonra) {
    onaySayfasi({
      onayId: 'tg',
      onayMetni: 'Tahsilatı geri al',
      html: `<h2 style="font-family:var(--font-baslik);margin:0 0 4px">${h.toplu ? 'Ortak hesap tahsilatı' : 'Bu tahsilat geri alınsın mı?'}</h2>
        ${h.toplu ? `<p class="alt-yazi">Bu ödeme ortak hesaptan alındı; bütün üyelerdeki payları birlikte geri alınır.</p>${tutarSatiri('Üye sayısı', h.toplu.adet)}` : ''}
        ${tutarSatiri('Tutar', tl(h.toplu ? h.toplu.tutar : h.tutar))}
        <p class="alt-yazi" style="margin-top:8px">Borç yeniden açılır; iki satır da hesapta görünür.</p>`,
      islem: () => post(`/api/veresiye/tahsilat/${h.id}/geri-al`, {}),
      basarili: (r) => {
        toast(`Tahsilat geri alındı. Güncel borç: ${tl(r.bakiye)}`);
        sonra();
      }
    });
  }

  function hareketSatiri(h) {
    const ad = h.ters_hareket_id ? (h.odeme_tipi === 'cek_senet' ? 'Çek/senet geri alma' : 'Tahsilat geri alma') : h.acilis_duzeltme ? (h.tip === 'borc' ? 'Açılış borcu artırıldı' : 'Açılış borcu azaltıldı') : h.tip === 'borc' ? 'Borç' : h.tip === 'iade' ? 'İade' : h.tip === 'nakit_iade' ? 'Nakit iade' : 'Tahsilat';
    const islem = h.geri_alinabilir
      ? `<button type="button" class="hap" data-geri-al="${h.id}" style="width:auto;flex:none;min-height:44px;padding:8px 12px;font-size:14px">Geri al</button>`
      : h.geri_alindi ? '<span class="rozet">Geri alındı</span>' : '';
    return `<div class="satir"><div class="ad">${ad}<small>${tarihKisa(h.tarih)}${h.odeme_tipi ? ' · ' + (ODEME_SEKLI_TAHSILAT[h.odeme_tipi] || esc(h.odeme_tipi)) : ''} · ${esc(h.aciklama || '')}</small></div><span class="rozet ${h.tip === 'borc' ? 'kirmizi' : h.tip === 'nakit_iade' ? '' : 'yesil'}">${tl(h.tutar)}</span>${islem}</div>`;
  }

  async function musteriKarti(id) {
    const perde = sayfaAc('<div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div>');
    try {
      const [m, v] = await Promise.all([get('/api/musteriler/' + id, { onbellek: true }), get('/api/veresiye/' + id, { onbellek: true }).catch(() => null)]);
      const saglik = [m.kronik_hastaliklar && 'Kronik: ' + m.kronik_hastaliklar, m.alerjiler && 'Alerji: ' + m.alerjiler, m.gebelik_durumu && m.gebelik_durumu !== 'yok' && 'Gebelik/emzirme'].filter(Boolean);
      const bakiye = v ? v.bakiye : 0;
      // Son 5 hareket; geri alinabilen en yeni tahsilat daha eskide kaldiysa o da eklenir
      const gosterilen = v ? v.hareketler.slice(0, 5) : [];
      const sonTahsilat = v?.hareketler.find((h) => h.geri_alinabilir);
      if (sonTahsilat && !gosterilen.includes(sonTahsilat)) gosterilen.push(sonTahsilat);
      $('.sayfa', perde).innerHTML = `<div class="tutamak"></div><button type="button" class="sayfa-kapat" aria-label="Kapat">×</button>
        <h2 style="font-family:var(--font-baslik);font-size:26px;margin:0 0 4px">${esc(m.ad_soyad)}</h2>
        <p class="alt-yazi" style="margin-bottom:12px">${m.telefon ? `<a href="tel:${esc(m.telefon)}" style="color:inherit;font-weight:700">${esc(m.telefon)}</a>` : 'Telefon yok'}</p>
        ${saglik.length ? `<div class="hata-kutu" style="background:var(--sari)">⚠ ${saglik.map(esc).join(' · ')}</div>` : ''}
        <div class="kart-ikili" style="margin-bottom:12px">
          <div class="kart ${bakiye > 0 ? 'bg-mercan' : 'bg-yesil'}"><h2>Veresiye</h2><div class="tutar" style="font-size:22px">${tl(bakiye)}</div></div>
          <div class="kart bg-sari"><h2>Puan</h2><div class="tutar">${m.puan ?? 0}</div></div>
        </div>
        ${gosterilen.length ? `<h3 style="font-family:var(--font-baslik);margin:10px 0 4px">Son hareketler</h3>${gosterilen.map(hareketSatiri).join('')}` : ''}
        <div style="display:grid;gap:10px;margin-top:16px">
          ${bakiye > 0 ? `<label>Tahsilat ödeme şekli<select id="mk-odeme"><option value="nakit">Nakit</option><option value="kredi_karti">Kart</option><option value="havale">Havale/EFT</option></select></label>
          <p class="alt-yazi" id="mk-kapanis" role="status" hidden></p>
          <button class="hap siyah" id="mk-tahsilat">Tahsilat al</button>` : ''}
          <button class="hap" id="mk-satis">Bu müşteriye satış yap</button>
        </div>`;
      kapanisUyarisi($('#mk-kapanis', perde));
      $('#mk-satis', perde).onclick = () => {
        sepetMusteri = { id: m.id, ad_soyad: m.ad_soyad };
        perde.remove();
        location.hash = '#/hizli-satis';
      };
      const yenile = () => {
        perde.remove();
        borcListesiniYenile?.();
        musteriKarti(id);
      };
      perde.querySelectorAll('[data-geri-al]').forEach((b) => (b.onclick = () => geriAlOnayi(v.hareketler.find((h) => h.id === Number(b.dataset.geriAl)), yenile)));
      const t = $('#mk-tahsilat', perde);
      if (t)
        t.onclick = () => {
          const girilen = window.prompt(`Tahsil edilen tutar (borç: ${tl(bakiye)}):`, window.SayiOku.yaz(bakiye));
          if (!girilen) return;
          const tutar = window.SayiOku.oku(girilen);
          if (!(tutar > 0)) return toast('Geçerli bir tutar girin');
          tahsilatOnayi({ musteri: m, bakiye, tutar, odemeTipi: $('#mk-odeme', perde).value, sonra: yenile });
        };
    } catch (e) {
      $('.sayfa', perde).innerHTML = `${hataKutusu(e)}<button class="hap" id="mk-kapat" style="width:100%;margin-top:12px">Kapat</button>`;
      $('#mk-kapat', perde).onclick = () => perde.remove();
    }
  }

  // ---------- Siparisler ----------
  const SIPARIS_DURUM = { beklemede: ['Beklemede', 'sari'], gonderildi: ['Gönderildi', 'sari'], teslim_alindi: ['Teslim alındı', 'yesil'], iptal: ['İptal', 'kirmizi'], kismi_teslim: ['Kısmi teslim', 'sari'] };
  let siparisSekme = 'acik';
  async function siparislerEkrani() {
    if (!yonetici()) return cerceve('Siparişler', 'urunler', hataKutusu({ message: 'Bu ekran eczacı ve yöneticiler içindir.' }), { geri: true });
    cerceve(
      'Siparişler',
      'urunler',
      `<div class="cipler">${[['acik', 'Açık'], ['tumu', 'Tümü']].map(([k, a]) => `<button class="hap ${siparisSekme === k ? 'secili' : ''}" data-sekme="${k}">${a}</button>`).join('')}</div>
       <div id="sp-liste"><div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div></div>`,
      { geri: true }
    );
    uyg.querySelectorAll('[data-sekme]').forEach((b) => (b.onclick = () => ((siparisSekme = b.dataset.sekme), siparislerEkrani())));
    const liste = $('#sp-liste');
    try {
      let s = await get('/api/siparisler', { onbellek: true });
      if (siparisSekme === 'acik') s = s.filter((x) => ['beklemede', 'gonderildi', 'kismi_teslim'].includes(x.durum));
      liste.innerHTML =
        cevrimdisiNot(s) +
        (s.length
          ? listeKart(s
              .slice(0, 40)
              .map((x) => {
                const d = SIPARIS_DURUM[x.durum] || [x.durum, ''];
                return `<button class="satir" data-id="${x.id}"><div class="ad">#${x.id} · ${esc(x.tedarikci_adi || '—')}<small>${tarihKisa(x.olusturma_tarihi)} · ${x.kalem_sayisi} kalem</small></div><span class="rozet ${d[1]}">${d[0]}</span></button>`;
              })
              .join(''))
          : bos('Sipariş yok'));
      liste.querySelectorAll('[data-id]').forEach((b) => (b.onclick = () => siparisKarti(Number(b.dataset.id))));
    } catch (e) {
      liste.innerHTML = hataKutusu(e);
    }
  }

  async function siparisKarti(id) {
    const perde = sayfaAc('<div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div>');
    try {
      const s = await get('/api/siparisler/' + id);
      const d = SIPARIS_DURUM[s.durum] || [s.durum, ''];
      const acik = ['beklemede', 'gonderildi', 'kismi_teslim'].includes(s.durum);
      $('.sayfa', perde).innerHTML = `<div class="tutamak"></div><button type="button" class="sayfa-kapat" aria-label="Kapat">×</button>
        <h2 style="font-family:var(--font-baslik);font-size:24px;margin:0 0 6px">Sipariş #${s.id}</h2>
        <p class="alt-yazi" style="margin-bottom:10px"><span class="rozet ${d[1]}">${d[0]}</span> ${tarihKisa(s.olusturma_tarihi)}${s.notlar ? ' · ' + esc(s.notlar) : ''}</p>
        ${s.kalemler.map((k) => `<div class="satir"><div class="ad">${esc(k.ilac_adi)}<small>${tl(k.tahmini_birim_fiyat)}${k.teslim_alinan > 0 ? ` · ${k.teslim_alinan} alındı · ${Math.max(0, k.istenen_adet - k.teslim_alinan)} kaldı` : ''}</small></div><span class="rozet">${k.istenen_adet} adet</span></div>`).join('')}
        <div style="display:grid;gap:10px;margin-top:16px">
          ${acik ? `<a class="hap siyah" style="text-align:center;text-decoration:none" href="#/mal-kabul?siparis=${s.id}">Mal kabul yap (teslim al)</a>` : ''}
          ${s.durum === 'beklemede' ? '<button class="hap" id="sp-gonder">Gönderildi olarak işaretle</button>' : ''}
        </div>`;
      const g = $('#sp-gonder', perde);
      if (g)
        g.onclick = async () => {
          try {
            await put(`/api/siparisler/${id}/durum`, { durum: 'gonderildi' });
            toast('Gönderildi olarak işaretlendi');
            perde.remove();
            siparislerEkrani();
          } catch (e) {
            toast(hataMesaji(e));
          }
        };
    } catch (e) {
      $('.sayfa', perde).innerHTML = `${hataKutusu(e)}<button class="hap" id="sp-kapat" style="width:100%;margin-top:12px">Kapat</button>`;
      $('#sp-kapat', perde).onclick = () => perde.remove();
    }
  }

  // ---------- Mal kabul ----------
  const kabulTaslaklari = new Map();
  let kabulGorunumu = null;
  M.ekranTemizle.push(() => { kabulGorunumu = null; });
  async function malKabulEkrani(sorgu) {
    if (!yonetici()) return cerceve('Mal Kabul', 'urunler', hataKutusu({ message: 'Bu ekran eczacı ve yöneticiler içindir.' }), { geri: true });
    const sid = Number(sorgu && sorgu.get('siparis')) || null;
    const geri = sid ? '#/siparisler' : '#/ozet';
    const { id, sube_id } = oturum.kullanici;
    const anahtar = `${id}:${sube_id}:${sid || ''}`;
    let kabul = kabulTaslaklari.get(anahtar);
    if (!kabul) {
      kabul = { siparis: null, kalemler: new Map(), fatura: '', gonderiliyor: false };
    }
    if (sid && !kabul.siparis) {
      cerceve('Mal Kabul', 'urunler', '<div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div>', { geri });
      const guncel = ekranGuncelligi($('main', uyg));
      try {
        const s = await get('/api/siparisler/' + sid);
        if (!guncel()) return;
        kabul.siparis = s;
        for (const k of s.kalemler) {
          const ilac = k.ilac_id ? { id: k.ilac_id, ad: k.ilac_adi, alis_fiyati: k.tahmini_birim_fiyat } : null;
          // Kismi teslimde yalniz kalan adet onerilir
          const kalan = k.istenen_adet - (k.teslim_alinan || 0);
          if (ilac && kalan > 0) kabul.kalemler.set(ilac.id, { ilac, adet: (kabul.kalemler.get(ilac.id)?.adet || 0) + kalan, skt: '', parti: '' });
        }
      } catch (e) {
        if (guncel()) cerceve('Mal Kabul', 'urunler', hataKutusu(e), { geri });
        return;
      }
    }
    kabulTaslaklari.set(anahtar, kabul);
    cerceve(
      'Mal Kabul',
      'urunler',
      `${kabul.siparis ? `<div class="hata-kutu" style="background:var(--yesil)">Sipariş #${kabul.siparis.id} teslim alınıyor. Gelen adetleri kontrol edin.</div>` : ''}
       <div id="mk-ara"></div><div id="mk-liste"></div><div id="mk-alt"></div>`,
      { geri }
    );
    const ekran = $('#mk-liste');
    const ciz = () => kabulCiz(kabul, ekran, geri, anahtar);
    kabulGorunumu = { kabul, ciz };
    urunAraKutusu($('#mk-ara'), (ilac) => {
      if (kabul.gonderiliyor || kabul.tamamlandi) return;
      const k = kabul.kalemler.get(ilac.id);
      if (k) k.adet += 1;
      else kabul.kalemler.set(ilac.id, { ilac, adet: 1, skt: '', parti: '' });
      ciz();
    });
    ciz();
  }

  // Kartında alışı olmayan ürünün fiyatı tahmin edilmez: girilir ya da bedelsiz olduğu seçilir
  const alisBilinir = (k) => Number(k.ilac.alis_fiyati) > 0;
  function kabulAlisi(k) {
    if (alisBilinir(k)) return Number(k.ilac.alis_fiyati);
    if (k.bedelsiz) return 0;
    const v = window.SayiOku.oku(k.alis, { basamak: 4 });
    return v > 0 ? v : null;
  }

  function kabulCiz(kabul, liste, geri, anahtar) {
    if (!liste.isConnected) return;
    const alt = $('#mk-alt');
    const ciz = () => {
      if (kabulGorunumu?.kabul === kabul) kabulGorunumu.ciz();
    };
    const kalemler = [...kabul.kalemler.values()];
    liste.innerHTML = kalemler.length
      ? kalemler
          .map(
            (k) => `<div class="kart bg-krem" style="padding:12px 16px" data-satir="${k.ilac.id}">
              <div class="satir" style="border-top:none;padding:0 0 8px"><div class="ad">${esc(k.ilac.ad)}</div>
                <button class="yuvarlak" data-eksi="${k.ilac.id}" style="background:var(--beyaz)" aria-label="Azalt">−</button>
                <b>${k.adet}</b>
                <button class="yuvarlak" data-arti="${k.ilac.id}" style="background:var(--yesil)" aria-label="Artır">+</button></div>
              <div class="mk-parti-skt">
                <input class="alan" data-parti="${k.ilac.id}" placeholder="Parti no" value="${esc(k.parti)}" style="padding:10px 14px" aria-label="Parti no" />
                <input class="alan" data-skt="${k.ilac.id}" type="date" value="${esc(k.skt)}" style="padding:10px 14px" aria-label="Son kullanma tarihi" />
              </div>${alisBilinir(k) ? '' : `<div class="mk-alis">
                <label class="etiket" for="mk-alis-${k.ilac.id}">Alış fiyatı</label>
                <input class="alan" id="mk-alis-${k.ilac.id}" data-alis="${k.ilac.id}" type="text" inputmode="decimal" data-sayi="4" autocomplete="off" placeholder="0,00 TL" value="${esc(k.bedelsiz ? '' : k.alis || '')}"${k.bedelsiz ? ' disabled' : ''} aria-describedby="mk-alis-hata-${k.ilac.id}" />
                <label class="satir mk-bedelsiz"><span class="ad">Bedelsiz</span><input type="checkbox" data-bedelsiz="${k.ilac.id}"${k.bedelsiz ? ' checked' : ''} /></label>
                <p class="hata-kutu" id="mk-alis-hata-${k.ilac.id}" role="alert" hidden>Alış fiyatını yazın ya da Bedelsiz’i seçin.</p></div>`}</div>`
          )
          .join('')
      : bos('Henüz ürün eklenmedi. Gelen ürünü okutun ya da arayın.');
    liste.querySelectorAll('[data-arti]').forEach((b) => (b.onclick = () => ((kabul.kalemler.get(Number(b.dataset.arti)).adet += 1), ciz())));
    liste.querySelectorAll('[data-eksi]').forEach(
      (b) =>
        (b.onclick = () => {
          const k = kabul.kalemler.get(Number(b.dataset.eksi));
          if (--k.adet <= 0) kabul.kalemler.delete(k.ilac.id);
          ciz();
        })
    );
    liste.querySelectorAll('[data-parti]').forEach((i) => i.addEventListener('input', () => (kabul.kalemler.get(Number(i.dataset.parti)).parti = i.value)));
    liste.querySelectorAll('[data-skt]').forEach((i) => i.addEventListener('input', () => (kabul.kalemler.get(Number(i.dataset.skt)).skt = i.value)));
    liste.querySelectorAll('[data-alis]').forEach((i) => i.addEventListener('input', () => {
      kabul.kalemler.get(Number(i.dataset.alis)).alis = i.value;
      i.removeAttribute('aria-invalid');
      $('#mk-alis-hata-' + i.dataset.alis, liste).hidden = true;
    }));
    liste.querySelectorAll('[data-bedelsiz]').forEach((i) => (i.onchange = () => { kabul.kalemler.get(Number(i.dataset.bedelsiz)).bedelsiz = i.checked; ciz(); }));
    const toplamAdet = kalemler.reduce((t, k) => t + k.adet, 0);
    alt.innerHTML = kalemler.length
      ? `<label class="etiket" for="mk-fatura" style="margin-top:6px">Fatura no (isteğe bağlı)</label>
         <input class="alan" id="mk-fatura" value="${esc(kabul.fatura)}" autocomplete="off" />
         <button class="hap" id="mk-iptal" style="margin-top:10px;width:100%">Vazgeç</button>
         <div class="alt-eylem"><button class="hap siyah" id="mk-kaydet">Stoğa gir (${kalemler.length} ürün · ${toplamAdet} adet)</button></div>`
      : '';
    M.toastYeri?.();
    const f = $('#mk-fatura');
    if (f) f.addEventListener('input', () => (kabul.fatura = f.value));
    const ip = $('#mk-iptal');
    if (ip)
      ip.onclick = () => {
        kabulTaslaklari.delete(anahtar);
        location.hash = geri;
      };
    const kayit = $('#mk-kaydet');
    if (kayit)
      kayit.onclick = async () => {
        if (kabul.gonderiliyor) return;
        const eksik = kalemler.filter((k) => kabulAlisi(k) === null).map((k) => $('#mk-alis-' + k.ilac.id, liste));
        if (eksik.length) {
          for (const i of eksik) {
            i.setAttribute('aria-invalid', 'true');
            $('#mk-alis-hata-' + i.dataset.alis, liste).hidden = false;
          }
          eksik[0].scrollIntoView({ block: 'center' });
          eksik[0].focus({ preventScroll: true });
          return;
        }
        kabul.gonderiliyor = true;
        ciz();
        try {
          const onaylar = {};
          const gonder = () => post('/api/mal-kabul', {
            ...onaylar,
            siparis_id: kabul.siparis ? kabul.siparis.id : undefined,
            fatura_no: kabul.fatura || undefined,
            alis_fiyati_guncelle: false,
            kalemler: kalemler.map((k) => ({ ilac_id: k.ilac.id, adet: k.adet, mf: 0, alis_fiyati: kabulAlisi(k), parti_no: k.parti || undefined, skt: k.skt || undefined }))
          });
          let r;
          while (!r) try {
            r = await gonder();
          } catch (e) {
            const onay = { skt_gecmis: 'skt_gecmis_onay', geri_cagirma: 'geri_cagirma_onay', faturasiz_kabul_var: 'faturasiz_kabul_onay', elle_borc_var: 'mukerrer_onay' }[e?.kod] || (e?.data?.mukerrer ? 'mukerrer_onay' : null);
            if (!onay || onaylar[onay] || !window.confirm(`${e.message} Yine de stoğa girilsin mi?`)) throw e;
            onaylar[onay] = true;
          }
          kabulTaslaklari.delete(anahtar);
          kabul.tamamlandi = true;
          kabul.kalemler.clear();
          kabul.fatura = '';
          if (kabulGorunumu?.kabul !== kabul) return;
          const perde = sayfaAc(`<h2 style="font-family:var(--font-baslik);font-size:26px;margin:0 0 6px">Stoğa girildi ✓</h2>
            <p class="alt-yazi">Mal kabul #${r.id} kaydedildi. ${toplamAdet} adet stoğa eklendi.</p>
            <button class="hap siyah" id="mk-tamam" style="margin-top:12px">Tamam</button>`);
          $('#mk-tamam', perde).onclick = () => (perde.remove(), (location.hash = geri));
        } catch (e) {
          if (kabulGorunumu?.kabul === kabul) toast(hataMesaji(e));
        } finally {
          kabul.gonderiliyor = false;
          ciz();
        }
      };
    if (kabul.gonderiliyor) {
      [...liste.querySelectorAll('input, button'), ...alt.querySelectorAll('input, button')].forEach((eleman) => { eleman.disabled = true; });
    }
  }

  // ---------- Gorevler (yapilacaklar) ----------
  const ONCELIK = { yuksek: ['Yüksek', 'kirmizi'], orta: ['Orta', 'sari'], dusuk: ['Düşük', 'yesil'] };
  async function gorevlerEkrani() {
    cerceve('Görevler', 'ozet', '<div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div>', { geri: true });
    const guncel = ekranGuncelligi($('main', uyg));
    let liste;
    try {
      liste = await get('/api/gorevler', { onbellek: true });
    } catch (e) {
      if (guncel()) cerceve('Görevler', 'ozet', hataKutusu(e), { geri: true });
      return;
    }
    if (!guncel()) return;
    const bekleyen = liste.filter((g) => g.durum === 'bekliyor');
    const biten = liste.filter((g) => g.durum === 'tamamlandi').slice(0, 5);
    const satir = (g) => `<div class="satir"><button class="yuvarlak" data-tamam="${g.id}" data-durum="${g.durum}" style="flex:none;background:${g.durum === 'tamamlandi' ? 'var(--yesil)' : 'var(--beyaz)'}" aria-label="${g.durum === 'tamamlandi' ? 'Geri al' : 'Tamamla'}">${g.durum === 'tamamlandi' ? '✓' : ''}</button>
      <div class="ad" style="${g.durum === 'tamamlandi' ? 'text-decoration:line-through;opacity:.6' : ''}">${esc(g.baslik)}<small>${g.atanan_adi ? esc(g.atanan_adi) : 'Herkes'}${g.aciklama ? ' · ' + esc(g.aciklama) : ''}</small></div>
      ${g.durum === 'bekliyor' ? `<span class="rozet ${(ONCELIK[g.oncelik] || ONCELIK.orta)[1]}">${(ONCELIK[g.oncelik] || ONCELIK.orta)[0]}</span>` : ''}</div>`;
    cerceve(
      'Görevler',
      'ozet',
      `${cevrimdisiNot(liste)}
       <div class="kart bg-krem" style="padding:8px 16px">${bekleyen.length ? bekleyen.map(satir).join('') : bos('Bekleyen görev yok')}</div>
       ${biten.length ? `${baslik('Son tamamlananlar')}<div class="kart bg-krem" style="padding:8px 16px">${biten.map(satir).join('')}</div>` : ''}
       <div class="alt-eylem"><button class="hap siyah" id="g-yeni">Yeni görev</button></div>`,
      { geri: true }
    );
    uyg.querySelectorAll('[data-tamam]').forEach(
      (b) =>
        (b.onclick = async () => {
          b.disabled = true;
          try {
            await put('/api/gorevler/' + b.dataset.tamam, { durum: b.dataset.durum === 'bekliyor' ? 'tamamlandi' : 'bekliyor' });
            gorevlerEkrani();
          } catch (e) {
            b.disabled = false;
            toast(hataMesaji(e));
          }
        })
    );
    $('#g-yeni').onclick = () => {
      const perde = sayfaAc(`<h2 style="font-family:var(--font-baslik);margin:0 0 10px">Yeni görev</h2>
        <form id="g-form">
          <label class="etiket" for="g-baslik">Başlık</label><input class="alan" id="g-baslik" maxlength="120" required autocomplete="off" />
          <label class="etiket" for="g-aciklama" style="margin-top:12px">Not (isteğe bağlı)</label><input class="alan" id="g-aciklama" autocomplete="off" />
          <div class="cipler" style="margin-top:12px" role="group" aria-label="Öncelik">${[['yuksek', 'Yüksek'], ['orta', 'Orta'], ['dusuk', 'Düşük']].map(([k, a]) => `<button type="button" class="hap ${k === 'orta' ? 'secili' : ''}" data-oncelik="${k}">${a}</button>`).join('')}</div>
          <button class="hap siyah" type="submit" style="margin-top:8px">Kaydet</button>
        </form>`);
      let oncelik = 'orta';
      perde.querySelectorAll('[data-oncelik]').forEach(
        (b) =>
          (b.onclick = () => {
            oncelik = b.dataset.oncelik;
            perde.querySelectorAll('[data-oncelik]').forEach((x) => x.classList.toggle('secili', x === b));
          })
      );
      $('#g-form', perde).addEventListener('submit', async (e) => {
        e.preventDefault();
        try {
          await post('/api/gorevler', { baslik: $('#g-baslik', perde).value, aciklama: $('#g-aciklama', perde).value || undefined, oncelik });
          perde.remove();
          toast('Görev eklendi');
          gorevlerEkrani();
        } catch (err) {
          toast(hataMesaji(err));
        }
      });
    };
  }

  // Bilgisayar ekranı bu sayfanın içinde açılır: oturum aynıdır, telefon uygulaması dış tarayıcıya geçmez.
  // Açılamazsa (oturum, bağlantı ya da uygulama izin vermezse) ne yapılacağı yazılır.
  function kasaKapanisiAc() {
    const perde = sayfaAc('<h2>Kasa kapanışı</h2><p id="kk-durum" role="status">Yükleniyor…</p><iframe id="kk-sayfa" title="Kasa kapanışı"></iframe>');
    $('.sayfa', perde).classList.add('kk-kutu');
    const ic = $('#kk-sayfa', perde);
    const durum = $('#kk-durum', perde);
    const olmadi = () => {
      clearTimeout(sure);
      ic.remove();
      durum.hidden = false;
      durum.textContent = 'Kasa kapanışı burada açılamadı. Bilgisayarda Eczam’ı açıp Kasa Kapanışı ekranından kapatın.';
    };
    const sure = setTimeout(olmadi, 15000);
    ic.onload = () => {
      let sayfa = null;
      try { sayfa = ic.contentDocument; } catch { /* Başka kaynağa düşmüş; aşağıda yol gösterilir. */ }
      if (sayfa?.URL === 'about:blank') return;
      // Giriş sayfası açık oturumu ana sayfaya geçirebilir; yalnız kasa kapanışı kabul edilir
      if (!sayfa?.querySelector('#page-title') || !sayfa.URL.endsWith('#kasa-kapanisi')) return olmadi();
      clearTimeout(sure);
      durum.hidden = true;
    };
    ic.src = '/#kasa-kapanisi';
    // Pencere kapanınca kasanın yeni durumu gösterilir
    const gozcu = new MutationObserver(() => {
      if (perde.isConnected) return;
      gozcu.disconnect();
      clearTimeout(sure);
      if (/^#\/kasa(\?|$)/.test(location.hash)) kasaEkrani();
    });
    gozcu.observe(document.body, { childList: true });
  }

  // Maliyeti girilmemiş satışın kârı bilinmez; kâra katılmaz, sayısı yazılır
  const maliyetiEksik = (adet) => (adet ? `<div class="fark">Maliyeti eksik ${Number(adet)} satış kâra katılmadı</div>` : '');

  // ---------- Gunun kasasi (salt okunur) ----------
  async function kasaEkrani() {
    cerceve('Günün Kasası', 'satis', '<div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div>', { geri: true });
    const guncel = ekranGuncelligi($('main', uyg));
    let k;
    try {
      k = await get('/api/kasa-kapanislari/ozet', { onbellek: true });
    } catch (e) {
      if (!guncel()) return;
      cerceve('Günün Kasası', 'satis', `${hataKutusu(e)}<button type="button" class="hap" data-tekrar>Tekrar dene</button>`, { geri: true });
      $('[data-tekrar]', uyg).onclick = kasaEkrani;
      return;
    }
    if (!guncel()) return;
    const kapanis = '<a class="hap" href="/#kasa-kapanisi" data-kapanis>Web kasa kapanışını aç</a>';
    const bagla = () => {
      const dugme = $('[data-kapanis]', uyg);
      if (dugme) dugme.onclick = (e) => { e.preventDefault(); kasaKapanisiAc(); };
    };
    if (k.kor) {
      const durum = k.zaten_kapatildi ? 'Kasa kapatıldı ✓' : 'Kasa henüz kapatılmadı';
      cerceve('Günün Kasası', 'satis', `${cevrimdisiNot(k)}
        <div class="kart bg-krem"><h2>Kör kasa kapanışı</h2><p>${durum}</p>${kapanis}</div>`, { geri: true });
      return bagla();
    }
    const satirlar = [
      ['Nakit (kasa giriş-çıkışı dahil)', k.nakit],
      ...(k.devir_nakit ? [[k.devir_nakit > 0 ? 'Önceki kapanıştan sonra kasaya giren nakit' : 'Önceki kapanıştan sonra kasadan çıkan nakit', k.devir_nakit, tarihKisa(k.devir_tarih)]] : []),
      ...(k.devir_acik_nakit ? [['Kapatılmayan günlerden devir', k.devir_acik_nakit, k.acik_gunler.map((g) => tarihKisa(g.tarih)).join(', ')]] : []),
      ...(k.devir_nakit || k.devir_acik_nakit ? [['Sayımda beklenen nakit', k.beklenen_nakit]] : []),
      ['Kart', k.kart], ['SGK', k.sgk], ['Veresiye satış', k.veresiye_satis ?? k.veresiye],
      ...(k.veresiye_borctan ? [['İadede borçtan düşülen', -k.veresiye_borctan]] : []),
      ...(k.veresiye_nakit_iade ? [['Müşteriye nakit iade', -k.veresiye_nakit_iade, 'Veresiye iadesinde verildi, nakit toplamından düşüldü']] : []),
      ...(k.hediye_ceki_nakit_iade ? [['İadede hediye çeki payı', -k.hediye_ceki_nakit_iade, 'Nakit verildi, nakit toplamından düşüldü']] : [])
    ];
    cerceve(
      'Günün Kasası',
      'satis',
      `${cevrimdisiNot(k)}
       <div class="kart bg-yesil"><h2>Günün cirosu</h2><div class="tutar">${tl(k.toplam)}</div>
         <div class="fark">${k.zaten_kapatildi ? 'Kasa kapatıldı ✓' : 'Kasa henüz kapatılmadı'}</div></div>
       <div class="kart bg-krem" style="padding:8px 16px">${satirlar.map(([a, v, alt]) => `<div class="satir"><div class="ad">${a}${alt ? `<small>${esc(alt)}</small>` : ''}</div><b class="say">${tl(v)}</b></div>`).join('')}
         ${k.tahsilat ? `<div class="satir"><div class="ad">Veresiye tahsilatı<small>${k.tahsilat_cek ? 'Yalnız nakit ve kartla alınan kısım kasa toplamına dahil' : k.tahsilat_havale ? 'Havale/EFT dışındaki kısım nakit/kart toplamına dahil' : 'Nakit/kart toplamına dahil'}</small></div><b class="say">${tl(k.tahsilat)}</b></div>` : ''}
         ${k.tahsilat_havale ? `<div class="satir"><div class="ad">Havale/EFT tahsilat<small>Bankaya gelir, kasaya girmez</small></div><b class="say">${tl(k.tahsilat_havale)}</b></div>` : ''}
         ${k.tahsilat_cek ? `<div class="satir"><div class="ad">Çek/senet tahsilat<small>Kasaya ve karta girmez</small></div><b class="say">${tl(k.tahsilat_cek)}</b></div>` : ''}
         ${k.iade ? `<div class="satir"><div class="ad">İadeler</div><b class="say">${tl(k.iade)}</b></div>` : ''}</div>
       ${k.eski_kapanis && !k.zaten_kapatildi ? `<p class="alt-yazi"><span>Son kapanış:</span> ${tarihKisa(k.eski_kapanis)} · <span>Daha eski günlerin nakdi devredilmez.</span></p>` : ''}
       ${kapanis}`,
      { geri: true }
    );
    bagla();
  }

  // ---------- Muhasebe ozeti (salt okunur, eczaci/yonetici) ----------
  let muhasebeDonem = 'ay';
  async function muhasebeEkrani() {
    if (!yonetici()) return cerceve('Muhasebe', 'satis', hataKutusu({ message: 'Bu ekran eczacı ve yöneticiler içindir.' }), { geri: true });
    cerceve('Muhasebe', 'satis', '<div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div>', { geri: true });
    const guncel = ekranGuncelligi($('main', uyg));
    const yerel = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
    const simdi = new Date();
    const bas = new Date(simdi);
    if (muhasebeDonem === 'hafta') bas.setDate(simdi.getDate() - ((simdi.getDay() + 6) % 7));
    else if (muhasebeDonem === 'ay') bas.setDate(1);
    let o;
    try {
      o = await get(`/api/muhasebe/ozet?baslangic=${yerel(bas)}&bitis=${yerel(simdi)}`, { onbellek: true });
    } catch (e) {
      if (guncel()) cerceve('Muhasebe', 'satis', hataKutusu(e), { geri: true });
      return;
    }
    if (!guncel()) return;
    const satir = (ad, v, renk) => `<div class="satir"><div class="ad">${ad}</div>${renk ? `<span class="rozet ${renk}">${tl(v)}</span>` : `<b class="say">${tl(v)}</b>`}</div>`;
    const sekme = (k, ad) => `<button class="hap${muhasebeDonem === k ? " secili" : ""}" data-donem="${k}">${ad}</button>`;
    cerceve(
      'Muhasebe',
      'satis',
      `${cevrimdisiNot(o)}
       <div style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px">${sekme('gun', 'Bugün')}${sekme('hafta', 'Bu hafta')}${sekme('ay', 'Bu ay')}</div>
       <div class="kart bg-yesil"><h2>Net hasılat (ciro)</h2><div class="tutar">${tl(o.net_hasilat)}</div>
         <div class="fark">${o.satis_adedi} satış · ${o.iade_adedi} iade</div></div>
       <div class="kart bg-mor"><h2>Net kâr</h2><div class="tutar">${tl(o.net_kar)}</div>
         <div class="fark">Brüt kâr ${tl(o.brut_kar)} · marj %${ondalik(o.brut_marj)}</div>${maliyetiEksik(o.maliyeti_eksik)}</div>
       <div class="kart bg-krem" style="padding:8px 16px">
         ${satir('Brüt hasılat', o.brut_hasilat)}${satir('Müşteri iadeleri', o.iade_tutari)}${satir('Satılan malın maliyeti', o.maliyet)}${satir('İşletme giderleri', o.isletme_giderleri)}
       </div>
       <h3 class="bolum-baslik">Alış ve borç</h3>
       <div class="kart bg-krem" style="padding:8px 16px">
         ${satir('Alış faturaları', o.alis_faturalari)}${satir('Alış iadeleri', o.alis_iadeleri)}${satir('Tedarikçi borcu', o.tedarikci_borcu)}${satir('Vadesi geçmiş borç', o.vadesi_gecmis_borc, o.vadesi_gecmis_borc > 0 ? 'kirmizi' : '')}${satir('Veresiye alacağı', o.veresiye_alacagi)}
       </div>
       <p class="alt-yazi">Ayrıntılı rapor, CSV ve PDF bilgisayardan alınır.</p>`,
      { geri: true }
    );
    document.querySelectorAll('[data-donem]').forEach((b) => {
      b.onclick = () => {
        muhasebeDonem = b.dataset.donem;
        muhasebeEkrani();
      };
    });
  }

  // ---------- Depo (tedarikci) cari ozeti (salt okunur, eczaci/yonetici) ----------
  async function depoCariEkrani(sorgu) {
    if (!yonetici()) return cerceve('Depo cari', 'ozet', hataKutusu({ message: 'Bu ekran eczacı ve yöneticiler içindir.' }), { geri: true });
    const tid = Number(sorgu && sorgu.get('id')) || null;
    cerceve('Depo cari', 'ozet', '<div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div>', { geri: true });
    // Çerçeve <main> öğesini yeniler; güncellik yeni öğeye bağlanır
    const guncel = ekranGuncelligi($('main', uyg));
    try {
      if (!tid) {
        const liste = await get('/api/tedarikciler');
        if (!guncel()) return;
        cerceve('Depo cari', 'ozet', liste.length
          ? `<p class="alt-yazi">Bakiyesini görmek istediğiniz depoyu seçin.</p>${liste.map((t) => `<a class="satir" style="text-decoration:none;color:inherit;min-height:44px" href="#/depo-cari?id=${Number(t.id)}"><div class="ad">${esc(t.firma_adi)}<small>${esc(t.yetkili || t.telefon || '')}</small></div><span class="rozet">Aç</span></a>`).join('')}`
          : '<p class="alt-yazi">Kayıtlı depo yok.</p>', { geri: true });
        return;
      }
      const veri = await get(`/api/tedarikciler/${tid}/cari`);
      if (!guncel()) return;
      cerceve('Depo cari', 'ozet', window.FaturaIslemleri.cariOzeti(veri, { esc, para: tl, tarih: tarihKisa }), { geri: '#/depo-cari' });
    } catch (e) {
      if (guncel()) cerceve('Depo cari', 'ozet', hataKutusu(e), { geri: true });
    }
  }

  // ---------- Iade ----------
  const ODEME_ADI = { nakit: 'Nakit', kredi_karti: 'Kart', sgk: 'SGK', veresiye: 'Veresiye', karma: 'Karma' };
  let iadeGunu = '';
  async function iadeEkrani() {
    if (!yonetici()) return cerceve('İade', 'satis', hataKutusu({ message: 'Bu ekran eczacı ve yöneticiler içindir.' }), { geri: true });
    cerceve(
      'İade',
      'satis',
      `<form id="ia-fis-form" style="margin-bottom:12px"><label class="etiket" for="ia-fis">Fiş numarası</label>
         <div style="display:flex;gap:10px"><input class="alan" id="ia-fis" inputmode="numeric" autocomplete="off" />
         <button class="hap siyah" type="submit" id="ia-fis-bul" style="width:auto;flex:none;padding:10px 16px">Satışı aç</button></div></form>
       <label class="etiket" for="ia-gun">Bir günün satışları</label><input class="alan" type="date" id="ia-gun" value="${esc(iadeGunu)}" />
       <p class="alt-yazi" id="ia-aciklama" style="margin-top:12px"></p>
       <p class="alt-yazi" id="ia-kapanis" role="status" hidden></p>
       <div id="ia-liste"><div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div></div>
       <button class="hap" type="button" id="ia-daha" style="width:100%;margin-top:10px" hidden>Daha fazla göster</button>`,
      { geri: true }
    );
    const kutu = $('#ia-liste');
    const daha = $('#ia-daha');
    const aciklama = $('#ia-aciklama');
    const guncel = ekranGuncelligi($('main', uyg));
    let istek = 0;
    let liste = [];
    let gorunen = 20;
    const ciz = () => {
      const satirlar = liste.slice(0, gorunen)
        .map((x) => `<button class="satir" data-id="${x.id}"><div class="ad">Satış #${x.id}<small>${esc(tarihSaat(x.tarih))} · ${esc(x.musteri_adi || 'Perakende')} · ${esc(ODEME_ADI[x.odeme_tipi] || x.odeme_tipi)}${x.iptal_tarihi ? ' · İptal' : ''}</small></div><b class="say">${tl(x.toplam_tutar)}</b></button>`)
        .join('');
      kutu.innerHTML = `${cevrimdisiNot(liste)}<div class="kart bg-krem" style="padding:8px 16px">${satirlar || bos(iadeGunu ? 'Bu günde satış yok' : 'Son 7 günde satış yok')}</div>`;
      // Sunucu bir sorguda en cok 500 satis verir
      if (liste.length >= 500 && gorunen >= liste.length) kutu.insertAdjacentHTML('beforeend', '<p class="alt-yazi">En yeni 500 satış gösteriliyor. Daha eskisi için gün seçin ya da fiş numarası yazın.</p>');
      daha.hidden = gorunen >= liste.length;
      kutu.querySelectorAll('[data-id]').forEach((b) => (b.onclick = () => iadeKarti(Number(b.dataset.id))));
    };
    const yukle = async () => {
      const no = ++istek;
      aciklama.textContent = iadeGunu ? 'Seçilen günün satışları. İade edilecek satışı seçin.' : 'Son 7 günün satışları. İade edilecek satışı seçin.';
      daha.hidden = true;
      const sorgu = iadeGunu
        ? { baslangic: iadeGunu, bitis: iadeGunu }
        : { baslangic: turkiyeGunu(Date.now() - 7 * 86400000) };
      try {
        const gelen = await get('/api/satislar?' + new URLSearchParams(sorgu), { onbellek: true });
        if (no !== istek || !guncel()) return;
        liste = gelen;
        gorunen = 20;
        ciz();
      } catch (e) {
        if (no === istek && guncel()) kutu.innerHTML = hataKutusu(e);
      }
    };
    daha.onclick = () => ((gorunen += 20), ciz());
    $('#ia-gun').onchange = (e) => ((iadeGunu = e.target.value), yukle());
    $('#ia-fis-form').onsubmit = (e) => {
      e.preventDefault();
      const no = /^#?\s*([1-9]\d{0,14})$/.exec($('#ia-fis').value.trim());
      if (!no) return toast('Fiş numarasını rakamla yazın');
      iadeKarti(Number(no[1]));
    };
    kapanisUyarisi($('#ia-kapanis'));
    yukle();
  }

  const cekNedeni = (cek) => esc(cek.neden === 'iptal' ? `${cek.kod} hediye çeki iptal edilmiş.` : `${cek.kod} hediye çekinin süresi ${cek.son_kullanma.split('-').reverse().join('.')} tarihinde doldu.`);
  // Bu iadede çeke dönecek pay: sunucudaki iadePayi ile aynı birikimli hesap
  function cekPayi(sat, toplam, alan = 'hediye_ceki_tutari') {
    if (!(sat[alan] > 0) || !(sat.toplam_tutar > 0)) return 0;
    const y2 = (n) => Math.round(n * 100) / 100;
    const onceki = (a) => sat.iadeler.reduce((t, i) => t + (i[a] || 0), 0);
    const hedef = Math.min(sat[alan], y2((onceki('toplam_tutar') + toplam) * (sat[alan] / sat.toplam_tutar)));
    return Math.max(0, y2(hedef - onceki(alan)));
  }
  // Bölünmüş ödemede bu iadenin nakit ve kart payı: sunucudaki iadeOdemePaylari ile aynı hesap
  function karmaPayi(sat, toplam) {
    const k = (n) => Math.round(n * 100);
    const { nakit, toplam: odenen, onceki_iade: onceki } = sat.karma;
    const cek = cekPayi(sat, toplam);
    const tutar = k(toplam) - k(cek) - Math.min(k(cekPayi(sat, toplam, 'sigorta_tutari')), k(toplam) - k(cek));
    const payi = (kurus) => (odenen ? Math.round(kurus * k(nakit) / k(odenen)) : 0);
    const nakitPay = payi(k(onceki) + tutar) - payi(k(onceki));
    return { nakit: nakitPay / 100, kart: (tutar - nakitPay) / 100 };
  }

  async function iadeKarti(satisId) {
    const perde = sayfaAc('<div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div>');
    const kapat = () => perde.remove();
    try {
      const sat = await get('/api/iadeler/satis/' + satisId);
      const secim = new Map(); // kalem id -> iade adedi
      // Karekodu okutularak satilmis kutu stoga donerken karekodu yeniden okutulur
      const karekodlu = sat.kalemler.some((k) => k.karekod_adet > 0 && k.iade_edilebilir_adet > 0);
      const form = { stoga: true, neden: '', karekodlar: '', okunmuyor: false, cek: sat.hediye_ceki && !sat.hediye_ceki.neden ? 'cek' : undefined };
      const ciz = () => {
        // Sunucudaki gibi birikimli kuruş hesabı: ekrandaki nakit, kaydedilen nakitle aynı olsun
        const onceki = sat.kalemler.reduce((t, k) => t + Math.round(k.iade_edilen_tutar * 100), 0);
        const kurus = Math.min(Math.max(0, Math.round(sat.toplam_tutar * 100) - onceki), sat.kalemler.reduce((t, k) => {
          const adet = secim.get(k.id) || 0;
          return t + (adet ? Math.max(0, Math.round(Math.round(k.satir_iade_tutari * 100) * (adet + k.iade_edilen_adet) / k.adet) - Math.round(k.iade_edilen_tutar * 100)) : 0);
        }, 0));
        const toplam = kurus / 100;
        const cek = sat.hediye_ceki;
        const cekP = cek ? cekPayi(sat, toplam) : 0;
        const karma = sat.karma && toplam > 0 ? karmaPayi(sat, toplam) : null;
        const borctan = sat.veresiye_borcu === undefined ? 0 : Math.min(kurus, Math.round(sat.veresiye_borcu * 100)) / 100;
        $('.sayfa', perde).innerHTML = `<div class="tutamak"></div><button type="button" class="sayfa-kapat" aria-label="Kapat">×</button>
          <h2 style="font-family:var(--font-baslik);font-size:24px;margin:0 0 4px">Satış #${sat.id} iadesi</h2>
          <p class="alt-yazi" style="margin-bottom:8px">${tl(sat.toplam_tutar)} · ${esc(ODEME_ADI[sat.odeme_tipi] || sat.odeme_tipi)}${sat.musteri_adi ? ' · ' + esc(sat.musteri_adi) : ''}</p>
          ${sat.kalemler
            .map((k) =>
              k.iade_edilebilir_adet > 0
                ? `<div class="satir"><div class="ad">${esc(k.ilac_adi)}<small>${tl(k.birim_iade_tutari)} × ${k.iade_edilebilir_adet} iade edilebilir</small></div>
                    <button class="yuvarlak" data-eksi="${k.id}" style="background:var(--beyaz)" aria-label="Azalt">−</button><b>${secim.get(k.id) || 0}</b>
                    <button class="yuvarlak" data-arti="${k.id}" style="background:var(--yesil)" aria-label="Artır">+</button></div>`
                : `<div class="satir"><div class="ad" style="opacity:.6">${esc(k.ilac_adi)}<small>Tamamı iade edilmiş</small></div></div>`
            )
            .join('')}
          <label class="satir" style="cursor:pointer"><input type="checkbox" id="ia-stok" ${form.stoga ? 'checked' : ''} style="width:22px;height:22px" /><div class="ad">Ürünleri stoğa geri al</div></label>
          ${
            karekodlu
              ? `<textarea class="alan" id="ia-karekod" rows="3" placeholder="Karekodlu kutuların karekodu (her satıra bir kutu)" aria-label="Karekodlar" autocomplete="off" spellcheck="false" style="margin-top:6px">${esc(form.karekodlar)}</textarea>
                 <p class="alt-yazi">Karekod okutulmazsa kutu "satılmış" kalır ve yeniden satılamaz.</p>
                 ${yonetici() ? `<label class="satir" style="cursor:pointer"><input type="checkbox" id="ia-karekodsuz" ${form.okunmuyor ? 'checked' : ''} style="width:22px;height:22px" /><div class="ad">Karekod okunmuyor<small>Okutmadan iade et; nedenini yazın</small></div></label>` : ''}`
              : ''
          }
          <input class="alan" id="ia-neden" placeholder="İade nedeni (isteğe bağlı)" aria-label="İade nedeni" autocomplete="off" style="margin-top:6px" value="${esc(form.neden)}" />
          ${$('#ia-kapanis')?.hidden === false ? '<p class="alt-yazi" style="margin-top:8px">Bugünün kasası kapatıldı; bu işlem kapanışa girmedi</p>' : ''}
          <div class="kart bg-mercan" style="margin-top:12px"><h2>İade tutarı</h2><div class="tutar">${tl(toplam)}</div>${sat.veresiye_borcu !== undefined && toplam > 0 ? `<p style="margin:6px 0 0">Borçtan düşülecek: ${tl(borctan)}</p><p style="margin:2px 0 0"><b>Müşteriye nakit verilecek: ${tl((kurus - Math.round(borctan * 100)) / 100)}</b></p>` : ''}${karma ? `<p style="margin:6px 0 0"><b>Müşteriye nakit verilecek: ${tl(karma.nakit)}</b></p><p style="margin:2px 0 0"><b>Karta iade edilecek: ${tl(karma.kart)}</b></p>` : ''}</div>
          ${cekP > 0 ? `<div class="kart bg-krem" id="ia-cek-secimi" role="radiogroup" aria-labelledby="ia-cek-baslik" style="margin-top:12px"><h2 id="ia-cek-baslik">Hediye çekiyle ödenen pay nasıl verilsin?</h2><div class="tutar">${tl(cekP)}</div>
            ${cek.neden ? `<p class="hata-kutu" role="note">${cekNedeni(cek)}</p>` : ''}
            ${[['cek', cek.neden ? 'Yeni hediye çeki' : 'Hediye çeki', cek.neden ? 'Son kullanma tarihi olmaz' : `${esc(cek.kod)} çekine geri yüklenir`], ['nakit', 'Nakit', 'Kasadan ödenir']]
              .map(([deger, ad, alt]) => `<label class="satir" style="cursor:pointer"><input type="radio" name="ia-cek" value="${deger}" ${form.cek === deger ? 'checked' : ''} style="width:22px;height:22px" /><div class="ad">${ad}<small>${alt}</small></div></label>`).join('')}</div>` : ''}
          <div style="display:grid;gap:10px;margin-top:12px"><button class="hap siyah" id="ia-onayla" ${toplam > 0 ? '' : 'disabled'}>İadeyi tamamla</button><button class="hap" id="ia-kapat">Vazgeç</button></div>`;
        $('#ia-kapat', perde).onclick = kapat;
        perde.querySelectorAll('[name="ia-cek"]').forEach((x) => (x.onchange = () => (form.cek = x.value)));
        // Adet dugmeleri ekrani yeniden cizer; yazilanlar kaybolmasin
        $('#ia-stok', perde).onchange = (e) => (form.stoga = e.target.checked);
        $('#ia-neden', perde).oninput = (e) => (form.neden = e.target.value);
        if ($('#ia-karekod', perde)) $('#ia-karekod', perde).oninput = (e) => (form.karekodlar = e.target.value);
        if ($('#ia-karekodsuz', perde)) $('#ia-karekodsuz', perde).onchange = (e) => (form.okunmuyor = e.target.checked);
        perde.querySelectorAll('[data-arti]').forEach((b) => (b.onclick = () => {
          const k = sat.kalemler.find((x) => x.id === Number(b.dataset.arti));
          if ((secim.get(k.id) || 0) < k.iade_edilebilir_adet) secim.set(k.id, (secim.get(k.id) || 0) + 1);
          ciz();
        }));
        perde.querySelectorAll('[data-eksi]').forEach((b) => (b.onclick = () => {
          const id = Number(b.dataset.eksi);
          if ((secim.get(id) || 0) > 0) secim.set(id, secim.get(id) - 1);
          ciz();
        }));
        $('#ia-onayla', perde).onclick = async (e) => {
          const stoga = $('#ia-stok', perde).checked;
          const neden = $('#ia-neden', perde).value.trim();
          if (cekP > 0 && !form.cek) return toast('Hediye çeki payının nasıl verileceğini seçin');
          e.target.disabled = true;
          try {
            const r = await post('/api/iadeler', {
              satis_id: sat.id,
              stoga_geri_al: stoga,
              neden: neden || undefined,
              hediye_ceki_iade: cekP > 0 ? form.cek : undefined,
              ...(karekodlu ? { karekodlar: form.karekodlar.split(/\r?\n/).map((x) => x.trim()).filter(Boolean), karekod_okunmuyor: form.okunmuyor || undefined } : {}),
              kalemler: [...secim].filter(([, adet]) => adet > 0).map(([satis_kalem_id, adet]) => ({ satis_kalem_id, adet }))
            });
            kapat();
            toast(`İade tamamlandı: ${tl(r.toplam_tutar)}${r.nakit_iade > 0 ? ` · Müşteriye nakit verin: ${tl(r.nakit_iade)}` : sat.karma ? ` · nakit ${tl(r.nakit_pay)}, kart ${tl(r.kart_pay)}` : ''}`);
            iadeEkrani();
            if (r.hediye_ceki_nakit > 0 || r.yeni_cek) {
              const kalan = Math.round((r.toplam_tutar - r.hediye_ceki_tutari - (r.sigorta_tutari || 0)) * 100) / 100;
              const son = sayfaAc(`${r.yeni_cek
                ? `<h2>Yeni hediye çeki</h2><div class="kart bg-yesil"><div class="tutar">${tl(r.yeni_cek.tutar)}</div><b style="font-size:22px;letter-spacing:1px">${esc(r.yeni_cek.kod)}</b></div><p class="alt-yazi">Kodu müşteriye verin. Çek, bilgisayarda Hediye Çekleri sayfasından yazdırılır.</p><p class="alt-yazi">Bu çekin son kullanma tarihi yoktur.</p>`
                : `<h2>Hediye çeki payı</h2><div class="kart bg-yesil"><h2>Müşteriye verilecek nakit</h2><div class="tutar">${tl(r.hediye_ceki_nakit)}</div></div>`}${kalan > 0 ? `<p class="alt-yazi">Ayrıca ${tl(kalan)} satıştaki ödeme türüyle geri verilir.</p>` : ''}<button type="button" class="hap siyah" id="ia-cek-tamam" style="width:100%;margin-top:12px">Tamam</button>`);
              $('#ia-cek-tamam', son).onclick = () => son.remove();
            }
          } catch (err) {
            e.target.disabled = false;
            toast(hataMesaji(err));
          }
        };
      };
      ciz();
    } catch (e) {
      $('.sayfa', perde).innerHTML = `${hataKutusu(e)}<button class="hap" id="ia-kapat" style="width:100%;margin-top:12px">Kapat</button>`;
      $('#ia-kapat', perde).onclick = kapat;
    }
  }

  // ---------- Fatura tara: sayfalari cek, karekodu oku, web paneline gonder ----------
  // Yapay zeka (bagliysa) faturayi okuyup kalemleri tabloya doker; ayrinti ve Excel web panelinde.
  let faturaTaslagi = null;
  let faturaAcilisNo = 0;
  let faturaBaglaninca = null;
  let faturaKalemBaglaninca = null;
  let acikFaturaKalemi = null;
  let faturaDeposu = null;
  const faturaKalemIstekleri = new Set();
  const arkaPlanKalemleri = new Map();
  const faturaSahibi = () => window.FaturaTaslak.sahip(oturum.kullanici);
  const faturaDeposuAc = () => {
    if (!faturaDeposu?.etkin()) {
      faturaDeposu?.kapat();
      faturaDeposu = window.FaturaTaslak.oturumAc(() => oturum.kullanici);
    }
    return faturaDeposu;
  };
  async function faturaOturumunuDogrula(depo) {
    if (navigator.onLine === false) throw new TypeError('Bağlantı bekleniyor');
    if (M.bagliKurulumMu?.() && !await M.sunucuErisiminiDogrula()) {
      throw Object.assign(new TypeError('Kayıtlı bilgisayara ulaşılamadı.'), { cevrimdisi: true });
    }
    const kim = faturaSahibi();
    let user;
    try { ({ user } = await get('/api/auth/me')); } catch (hata) {
      if (hata.durum === 401 && !oturum.kullanici) location.hash = '#/giris';
      throw hata;
    }
    if (!depo.etkin()) return false;
    if (window.FaturaTaslak.ayniSahip(kim, window.FaturaTaslak.sahip(user)) && ['admin', 'eczaci'].includes(user.rol)) return true;
    depo.kapat();
    M.oturumuKapat();
    location.hash = '#/giris';
    return false;
  }
  async function faturaTaslagiGorulebilir(depo) {
    if (navigator.onLine === false) return depo.etkin();
    try { return await faturaOturumunuDogrula(depo); } catch (hata) {
      return Boolean(hata.cevrimdisi && depo.etkin());
    }
  }
  async function bekleyenKalemleriEsitle() {
    const depo = faturaDeposu;
    if (!depo?.etkin() || navigator.onLine === false) return;
    const belgeler = await depo.belgeler().catch(() => []);
    for (const id of belgeler) {
      if (!depo.etkin() || acikFaturaKalemi === id || arkaPlanKalemleri.has(id)) continue;
      const iptal = new AbortController();
      faturaKalemIstekleri.add(iptal);
      const esitleme = (async () => {
        const kayit = await depo.oku(id);
        if (!kayit || acikFaturaKalemi === id || !await faturaOturumunuDogrula(depo)) return;
        await window.FaturaGonderim.kalemleriGonder(id, kayit.govde, kayit.anahtar, iptal.signal);
        await depo.kalemSil(id, kayit.anahtar);
        if (depo.etkin()) faturaTaslagi?.listeYenile?.();
      })().catch(() => {
        // Bağlantı kesintisinde ya da revizyon çakışmasında kalıcı kopya inceleme için saklanır.
      }).finally(() => {
        faturaKalemIstekleri.delete(iptal);
        if (arkaPlanKalemleri.get(id) === esitleme) arkaPlanKalemleri.delete(id);
      });
      arkaPlanKalemleri.set(id, esitleme);
      await esitleme;
    }
  }
  function faturaTaslaginiTemizle() {
    const onceki = faturaTaslagi;
    faturaTaslagi = null;
    if (onceki) {
      onceki.sayfalar = [];
      onceki.ozgunler = [];
      onceki.kaynaklar?.clear();
      onceki.qr = null;
      onceki.qrKaynak = null;
      onceki.uyarilar.clear();
      onceki.sayfaEkleniyor = false;
      onceki.dondurmeSayisi = 0;
      onceki.sonGonderim = null;
      onceki.gonderim?.abort();
      onceki.yenile = null;
    }
  }
  M.yarimIsler.push(() => Boolean(faturaTaslagi?.sayfalar.length));
  M.oturumTemizle.push(() => {
    const silme = faturaTaslagi && !faturaTaslagi.sonGonderim ? faturaDeposu?.gonderilmemisTaramayiSil().catch(() => {}) : null;
    faturaTaslaginiTemizle();
    faturaBaglaninca = null;
    faturaKalemBaglaninca = null;
    acikFaturaKalemi = null;
    for (const istek of faturaKalemIstekleri) istek.abort();
    arkaPlanKalemleri.clear();
    faturaDeposu?.kapat();
    faturaDeposu = null;
    document.querySelectorAll('.ft-kalem-pencere, .ft-gorucu').forEach((pencere) => pencere.remove());
    $('#ft-sayfalar')?.replaceChildren();
    $('#ft-son')?.replaceChildren();
    return silme;
  });
  window.addEventListener('online', () => {
    faturaBaglaninca?.();
    faturaKalemBaglaninca?.();
    bekleyenKalemleriEsitle();
  });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && faturaDeposu?.etkin() && (acikFaturaKalemi || (faturaTaslagi?.sayfalar.length && $('#ft-sayfalar')))) {
      faturaTaslagiGorulebilir(faturaDeposu);
    }
  });
  M.ekranTemizle.push(() => {
    acikFaturaKalemi = null;
    faturaKalemBaglaninca = null;
  });
  window.addEventListener('storage', (olay) => {
    if (olay.key !== 'eczanem:kullanici' || !oturum.kullanici || !faturaDeposu) return;
    let kullanici;
    try { kullanici = JSON.parse(olay.newValue || 'null'); } catch { kullanici = null; }
    if (window.FaturaTaslak.ayniSahip(faturaSahibi(), window.FaturaTaslak.sahip(kullanici))) return;
    faturaDeposu.kapat();
    oturum.kullanici = null;
    M.oturumTemizle.forEach((temizle) => temizle());
    location.hash = '#/giris';
  });
  const faturaBetikleri = new Map();
  function faturaBetigiYukle(adres, nesneAdi, hataMesaji, cevrimdisiMesaji) {
    if (window[nesneAdi]) return Promise.resolve(window[nesneAdi]);
    if (!faturaBetikleri.has(adres)) {
      faturaBetikleri.set(adres, new Promise((tamam, hata) => {
        const s = document.createElement('script');
        const basarisiz = () => {
          s.remove();
          faturaBetikleri.delete(adres);
          hata(new Error(navigator.onLine === false ? cevrimdisiMesaji : hataMesaji));
        };
        s.src = adres;
        s.onload = () => window[nesneAdi] ? tamam(window[nesneAdi]) : basarisiz();
        s.onerror = basarisiz;
        document.head.appendChild(s);
      }));
    }
    return faturaBetikleri.get(adres);
  }
  const faturaTaramaYukle = () => faturaBetigiYukle('/js/fatura-tarama.js', 'FaturaTarama', 'Belge kamerası yüklenemedi.',
    'Çevrimdışı durumda belge kamerası henüz indirilmedi. Bağlantı varken bir kez açın.');
  const faturaTaslagiYukle = () => faturaBetigiYukle('/mobil/fatura-taslak.js', 'FaturaTaslak', 'Fatura taslakları yüklenemedi.',
    'Fatura taslaklarını çevrimdışı kullanmak için Fatura Tara ekranını bağlantı varken açın.');
  let bekleyenFaturaIslemi;
  let arkaPlanTarama;
  let arkaPlandaBekleyen = false;
  // Arka planda mükerrer diye reddedilen paket: Fatura Tara açılınca mevcut fatura düğmesiyle söylenir
  let reddedilenMukerrer = null;
  function bekleyenFaturalariGonder() {
    if (bekleyenFaturaIslemi || !yonetici() || document.hidden || navigator.onLine === false) return;
    const kisi = oturum.kullanici;
    const ekranAcik = () => /^#\/fatura-tara(?:\?|$)/.test(location.hash);
    const istek = new AbortController();
    arkaPlanTarama = istek;
    faturaKalemIstekleri.add(istek);
    bekleyenFaturaIslemi = (async () => {
      await faturaTaslagiYukle();
      if (kisi !== oturum.kullanici) return;
      const depo = faturaDeposuAc();
      await bekleyenKalemleriEsitle();
      if (ekranAcik() || faturaTaslagi) return;
      const kayit = await depo.oku('tarama');
      const gonderim = kayit?.sonGonderim;
      arkaPlandaBekleyen = Boolean(gonderim);
      if (!gonderim || !await faturaOturumunuDogrula(depo) || ekranAcik() || faturaTaslagi) return;
      const yanit = await window.FaturaGonderim.gonder(gonderim.govde, gonderim.anahtar, { signal: istek.signal });
      const sonuc = await yanit.json().catch(() => null);
      if (yanit.ok && Number.isInteger(sonuc?.id) && sonuc.id > 0) {
        arkaPlandaBekleyen = false;
        await depo.taramayiTamamla(gonderim.anahtar);
        if (depo.etkin()) toast('Bekleyen fatura gönderildi');
      } else {
        const ret = window.FaturaIslemleri.gonderimHatasi(yanit.status, sonuc);
        // Sunucunun kesin reddi aralıklı denenmez; paket Fatura Tara açılınca gösterilir
        if (yanit.status < 500 && yanit.status !== 429) arkaPlandaBekleyen = false;
        if (!ret.faturaId) return;
        await depo.taramayiTamamla(gonderim.anahtar);
        reddedilenMukerrer = { ...ret, kim: kisi };
        if (depo.etkin()) toast(ret.metin);
      }
    })().catch(() => {
      // Sunucu onayı alınana kadar aynı kayıt ve gönderim kimliği saklanır.
    }).finally(() => {
      faturaKalemIstekleri.delete(istek);
      bekleyenFaturaIslemi = null;
      arkaPlanTarama = null;
      if (arkaPlandaBekleyen) faturaYoklama.planla();
    });
    return bekleyenFaturaIslemi;
  }
  M.oturumHazir?.push(bekleyenFaturalariGonder);
  // Wi-Fi açık kalıp yalnız bilgisayar kapanınca 'online' olayı gelmez: sırada gönderim varsa aralıklı yeniden denenir,
  // telefon ekranı yeniden görününce hemen denenir
  const faturaYoklama = gorunurYoklama({
    etkin: () => Boolean(oturum.kullanici) && (faturaTaslagi ? Boolean(faturaTaslagi.sonGonderim) : arkaPlandaBekleyen),
    bekle: (n) => Math.min(20000 * 2 ** Math.min(n, 4), 300000),
    calis: async () => {
      try {
        if (faturaTaslagi) await faturaBaglaninca?.();
        else await bekleyenFaturalariGonder();
      } finally { faturaYoklama.planla(); }
    }
  });
  // Android seçilen dosyayı ikinci kez okutmaz (NotReadableError): baytlar bir kez okunur, sonrası hep bu kopyadandır
  const dosyaKopyasi = async (d) => new File([await d.arrayBuffer()], d.name, { type: d.type, lastModified: d.lastModified });
  function blobBase64(blob) {
    return blob.arrayBuffer().then((tampon) => {
      const ham = new Uint8Array(tampon);
      let ikili = '';
      for (let i = 0; i < ham.length; i += 0x8000) ikili += String.fromCharCode.apply(null, ham.subarray(i, i + 0x8000));
      return btoa(ikili);
    });
  }
  // Özgün dosya kuralı: sunucu yalnız JPEG/PNG/WebP fotoğrafı özgün belge olarak saklar (en çok 3 dosya, toplam 10 MB)
  const FATURA_OZGUN_TURU = /^image\/(jpeg|png|webp)$/i;
  function faturaSayfasiDondur(dataUrl) {
    return new Promise((coz, reddet) => {
      const img = new Image();
      img.onload = () => {
        try {
          const w = img.naturalWidth || img.width;
          const h = img.naturalHeight || img.height;
          if (!w || !h) return reddet(new Error('Görsel boyutları okunamadı'));
          const c = document.createElement('canvas');
          c.width = h;
          c.height = w;
          const g = c.getContext('2d');
          if (!g) return reddet(new Error('Canvas bağlamı alınamadı'));
          g.fillStyle = '#fff';
          g.fillRect(0, 0, c.width, c.height);
          g.translate(h, 0);
          g.rotate(Math.PI / 2);
          g.drawImage(img, 0, 0, w, h);
          const donmus = c.toDataURL('image/jpeg', 0.85);
          if (!donmus || !donmus.startsWith('data:image/')) return reddet(new Error('Görsel döndürülemedi'));
          coz(donmus);
        } catch (err) {
          reddet(err);
        }
      };
      img.onerror = () => reddet(new Error('Görsel yüklenemedi'));
      img.src = dataUrl;
    });
  }
  // e-Fatura / e-Arsiv karekodu (GIB JSON'u) fotograftan okunmaya calisilir
  const faturaQrMu = (m) => /"(vkntckn|ettn|no)"\s*:/i.test(m || '');
  async function fotograftanQr(dataUrl) {
    if (!window.ZXing) return null;
    try {
      const ipucu = new Map([[ZXing.DecodeHintType.POSSIBLE_FORMATS, [ZXing.BarcodeFormat.QR_CODE]], [ZXing.DecodeHintType.TRY_HARDER, true]]);
      const r = await new ZXing.BrowserMultiFormatReader(ipucu).decodeFromImageUrl(dataUrl);
      const m = r && r.getText();
      return faturaQrMu(m) ? m : null;
    } catch {
      return null;
    }
  }

  // Taranan fatura goruntuleyicisi: tam ekran, sayfa degistir, buyut (genislik; scale() kullanilmaz), dondur
  function faturaSayfaUrl(f, sayfaNo) {
    const surum = encodeURIComponent(f.revizyon || f.guncelleme || f.olusturma || '');
    const u = encodeURIComponent(`${oturum.kullanici?.id || ''}-${oturum.kullanici?.sube_id || ''}`);
    return `/api/faturalar/${f.id}/sayfa/${sayfaNo}?v=${surum}&u=${u}`;
  }

  function faturaGoruntule(f, acici, kapsayici, baslangicSayfa = 1, yedekOdak) {
    if (!f) return;
    const yerelSayfalar = Array.isArray(f.sayfalar) ? f.sayfalar : null;
    if (yerelSayfalar && !yerelSayfalar.length) return;
    document.querySelector('.ft-gorucu')?.remove();
    const toplamSayfa = yerelSayfalar ? yerelSayfalar.length : Math.max(1, Number(f.sayfa_sayisi) || 1);
    let sayfa = Math.max(1, Math.min(toplamSayfa, Math.trunc(Number(baslangicSayfa) || 1)));
    let aci = 0;
    let buyuk = false;
    let denemeNo = 0;
    let aktifImg = null;
    const kok = document.createElement('dialog');
    kok.className = 'ft-gorucu';
    kok.setAttribute('aria-labelledby', 'ft-gorucu-baslik');
    kok.innerHTML = `
      <div class="ft-gorucu-ust"><b id="ft-gorucu-baslik">${esc(f.tedarikci_ad || 'Fatura')}${f.fatura_no ? ' · ' + esc(f.fatura_no) : ''}</b><button type="button" data-g="kapat" aria-label="Kapat" autofocus>✕</button></div>
      <div class="ft-gorucu-alan">
        <div class="ft-gorucu-hata" role="alert" hidden>
          <p></p>
          <button type="button" data-g="tekrar">Tekrar dene</button>
        </div>
      </div>
      <div class="ft-gorucu-alt">
        <button type="button" data-g="geri" aria-label="Önceki sayfa">◀</button>
        <span class="ft-gorucu-sayfa"></span>
        <button type="button" data-g="ileri" aria-label="Sonraki sayfa">▶</button>
        <button type="button" data-g="buyut" aria-label="Büyüt">🔍</button>
        <button type="button" data-g="dondur" aria-label="Döndür">⟳</button>
      </div>`;
    const alan = kok.querySelector('.ft-gorucu-alan');
    const hataKutu = kok.querySelector('.ft-gorucu-hata');
    const hataMetin = hataKutu.querySelector('p');
    const kapatBtn = kok.querySelector('[data-g=kapat]');
    const sayfaBilgi = kok.querySelector('.ft-gorucu-sayfa');
    const geriBtn = kok.querySelector('[data-g=geri]');
    const ileriBtn = kok.querySelector('[data-g=ileri]');
    const sayfaUrl = (sayfaNo, tekrar) => {
      if (yerelSayfalar) return yerelSayfalar[sayfaNo - 1] || '';
      const baz = faturaSayfaUrl(f, sayfaNo);
      return tekrar ? `${baz}&deneme=${++denemeNo}` : baz;
    };
    const hataGoster = (goster) => {
      if (!goster && hataKutu.contains(document.activeElement)) kapatBtn.focus();
      hataKutu.hidden = !goster;
      hataMetin.textContent = goster ? 'Sayfa yüklenemedi. Bağlantıyı kontrol edip tekrar deneyin.' : '';
    };
    const gorunumCiz = () => {
      if (aktifImg) {
        aktifImg.style.transform = aci ? `rotate(${aci}deg)` : '';
        aktifImg.classList.toggle('buyuk', buyuk);
      }
      sayfaBilgi.textContent = `Sayfa ${sayfa} / ${toplamSayfa}`;
      geriBtn.disabled = sayfa <= 1;
      ileriBtn.disabled = sayfa >= toplamSayfa;
    };
    const sayfaYukle = (tekrar = false) => {
      if (!kok.isConnected || !kok.open) return;
      hataGoster(false);
      if (aktifImg) {
        aktifImg.onload = null;
        aktifImg.onerror = null;
        aktifImg.remove();
      }
      const yeniImg = document.createElement('img');
      yeniImg.alt = 'Fatura sayfası';
      yeniImg.onload = () => {
        if (!kok.isConnected || !kok.open || yeniImg !== aktifImg) return;
        yeniImg.hidden = false;
        hataGoster(false);
      };
      yeniImg.onerror = () => {
        if (!kok.isConnected || !kok.open || yeniImg !== aktifImg) return;
        yeniImg.hidden = true;
        hataGoster(true);
      };
      aktifImg = yeniImg;
      alan.insertBefore(yeniImg, hataKutu);
      gorunumCiz();
      yeniImg.src = sayfaUrl(sayfa, tekrar);
    };
    kok.addEventListener('click', (e) => {
      const b = e.target.closest('[data-g]');
      if (!b) return;
      const g = b.dataset.g;
      if (g === 'kapat') return kok.close();
      if (g === 'geri') {
        if (sayfa <= 1) return;
        sayfa--;
        aci = 0;
        return sayfaYukle(false);
      }
      if (g === 'ileri') {
        if (sayfa >= toplamSayfa) return;
        sayfa++;
        aci = 0;
        return sayfaYukle(false);
      }
      if (g === 'tekrar') return sayfaYukle(true);
      if (g === 'buyut') {
        buyuk = !buyuk;
        return gorunumCiz();
      }
      if (g === 'dondur') {
        aci = (aci + 90) % 360;
        return gorunumCiz();
      }
    });
    kok.addEventListener('keydown', (e) => {
      if (e.key !== 'Tab') return;
      const dugmeler = [...kok.querySelectorAll('button:not(:disabled)')].filter((d) => !d.closest('[hidden]'));
      if (!dugmeler.length) return;
      const ilk = dugmeler[0];
      const son = dugmeler[dugmeler.length - 1];
      const aktif = document.activeElement;
      if (e.shiftKey) {
        if (aktif === ilk || aktif === kok || !kok.contains(aktif)) {
          e.preventDefault();
          son.focus();
        }
      } else if (aktif === son || !kok.contains(aktif)) {
        e.preventDefault();
        ilk.focus();
      }
    });
    kok.addEventListener('close', () => {
      if (aktifImg) {
        aktifImg.onload = null;
        aktifImg.onerror = null;
        aktifImg = null;
      }
      kok.remove();
      const hedef = acici?.isConnected && !acici.disabled
        ? acici
        : yedekOdak?.() || (yerelSayfalar
          ? kapsayici?.querySelector(`[data-onizle="${sayfa - 1}"]`) || kapsayici?.querySelector('[data-onizle]')
          : kapsayici?.querySelector(`[data-fatura="${f.id}"]`));
      hedef?.focus();
    }, { once: true });
    (kapsayici?.parentElement || document.body).appendChild(kok);
    kok.showModal();
    sayfaYukle(false);
    kapatBtn.focus();
  }

  async function faturaKalemleriniAc(fatura, dugme, kapsayici, onaySonrasi) {
    if (document.querySelector('dialog.ft-kalem-pencere[open]')) return;
    const FE = window.FaturaEslestirme;
    const depo = faturaDeposuAc();
    const adres = `/api/faturalar/${fatura.id}`;
    const pencere = document.createElement('dialog');
    pencere.className = 'ft-kalem-pencere';
    pencere.setAttribute('aria-labelledby', 'ft-kalem-baslik');
    pencere.innerHTML = `<div class="ft-kalem-pencere-ust">
        <h2 id="ft-kalem-baslik">${fatura.fatura_no ? `${esc(fatura.fatura_no)} fatura kalemleri` : 'Fatura kalemleri'}</h2>
        <button type="button" class="hap" autofocus>Kapat</button>
      </div>
      <label class="ft-kalem-filtre" hidden><input type="checkbox" /> Yalnız kontrol gerekenler</label>
      <p class="ft-kalem-bilgi" role="status">Kalemler yükleniyor…</p>
      <p class="ft-esle-durum" role="status"></p>
      <div class="ft-baslik-alan" hidden></div>
      <div class="ft-kalem-esitleme" hidden></div>
      <button type="button" class="hap ft-kalem-tekrar" hidden>Tekrar dene</button>
      <ul class="ft-kalem-liste" aria-label="Fatura kalemleri"></ul>
      <div class="ft-kalem-ekle-alan" hidden></div>
      <div class="ft-odeme-alan" hidden></div>
      <div class="ft-kalem-islem-alan" hidden></div>
      <div class="ft-kalem-onay-alan" hidden></div>`;
    const kapat = pencere.querySelector('.ft-kalem-pencere-ust button');
    const filtre = pencere.querySelector('input');
    const bilgi = pencere.querySelector('.ft-kalem-bilgi');
    const eslesmeDurumu = pencere.querySelector('.ft-esle-durum');
    const baslikAlan = pencere.querySelector('.ft-baslik-alan');
    const esitleme = pencere.querySelector('.ft-kalem-esitleme');
    const onayAlan = pencere.querySelector('.ft-kalem-onay-alan');
    const odemeAlan = pencere.querySelector('.ft-odeme-alan');
    const ekleAlan = pencere.querySelector('.ft-kalem-ekle-alan');
    const islemAlan = pencere.querySelector('.ft-kalem-islem-alan');
    const tekrar = pencere.querySelector('.ft-kalem-tekrar');
    const liste = pencere.querySelector('.ft-kalem-liste');
    let yukleniyor = false;
    let sonVeri = null;
    let bekleyen = null;
    let duzenlenebilir = false;
    let islem = 'bosta'; // 'bosta' | 'duzenle' | 'kaydediyor' | 'onay-kontrol' | 'onay-bekliyor' | 'onayliyor' | 'stoga-aliyor' | 'islem-yapiyor'
    const acikMi = () => depo.etkin() && pencere.isConnected && pencere.open;
    const istekSuruyor = () => islem === 'kaydediyor' || islem === 'onay-kontrol' || islem === 'onayliyor' || islem === 'stoga-aliyor' || islem === 'islem-yapiyor';

    const durumuUygula = () => {
      const mesgul = istekSuruyor();
      const duzenlemeEngelli = islem !== 'bosta' || Boolean(bekleyen);
      kapat.disabled = mesgul;
      filtre.disabled = islem === 'duzenle' || islem === 'kaydediyor';
      for (const b of pencere.querySelectorAll('[data-duzenle], [data-sil], [data-esle], [data-esle-kaldir], [data-baslik-ac]')) {
        b.disabled = duzenlemeEngelli;
      }
      for (const b of liste.querySelectorAll('[data-kalem-belge]')) b.disabled = mesgul;
      const ekleBtn = ekleAlan.querySelector('.ft-kalem-ekle-btn');
      if (ekleBtn) ekleBtn.disabled = duzenlemeEngelli;
      for (const b of pencere.querySelectorAll('.ft-kalem-form input, .ft-kalem-form button')) {
        b.disabled = islem === 'kaydediyor';
      }
      const onayBtn = onayAlan.querySelector('.ft-kalem-onayla');
      // Kilitli dönemdeki fatura onaylanamaz; nedeni düğmenin üstündeki notta yazar
      if (onayBtn) onayBtn.disabled = duzenlemeEngelli || Boolean(sonVeri?.donem_kilidi);
      const stogaBtn = onayAlan.querySelector('.ft-kalem-stoga-al');
      // Kilitli dönemde düğme kapalıdır; nedeni üstündeki notta yazar
      if (stogaBtn) stogaBtn.disabled = duzenlemeEngelli || sonVeri?.stok_bekleme_kodu === 'donem_kilidi';
      for (const b of islemAlan.querySelectorAll('button')) b.disabled = duzenlemeEngelli;
      const kontrolKutu = onayAlan.querySelector('.ft-kalem-kontrol');
      if (kontrolKutu && !kontrolKutu.hidden) {
        const kutular = [...kontrolKutu.querySelectorAll('[data-mobil-kontrol]')];
        for (const c of kutular) c.disabled = islem === 'onayliyor';
        const kesinBtn = kontrolKutu.querySelector('.ft-kalem-kontrol-onay');
        if (kesinBtn) kesinBtn.disabled = islem !== 'onay-bekliyor' || !kutular.every((c) => c.checked);
        const vazgecBtn = kontrolKutu.querySelector('.ft-kalem-kontrol-vazgec');
        if (vazgecBtn) vazgecBtn.disabled = islem === 'onayliyor';
      }
    };
    const durumAyarla = (yeni) => {
      islem = yeni;
      durumuUygula();
    };

    const filtreUygula = () => {
      let gorunen = 0;
      for (const kart of liste.children) {
        kart.hidden = filtre.checked && kart.dataset.kontrol !== '1';
        if (!kart.hidden) gorunen++;
      }
      bilgi.textContent = gorunen ? `${gorunen} kalem` : 'Kontrol gereken kalem yok.';
    };

    kapat.addEventListener('click', () => {
      if (istekSuruyor()) return;
      pencere.close();
    });
    pencere.addEventListener('cancel', (e) => {
      if (istekSuruyor()) e.preventDefault();
    });
    filtre.addEventListener('change', filtreUygula);
    pencere.addEventListener('close', () => {
      if (acikFaturaKalemi === fatura.id) acikFaturaKalemi = null;
      if (faturaKalemBaglaninca === bekleyeniGonder) faturaKalemBaglaninca = null;
      pencere.remove();
      (dugme.isConnected ? dugme : kapsayici.querySelector(`[data-ft-kalem="${fatura.id}"]`))?.focus();
    }, { once: true });

    const yukle = async (hazirVeri) => {
      if (yukleniyor || !acikMi()) return;
      const odakTekrarda = document.activeElement === tekrar;
      const filtreAcik = filtre.checked;
      yukleniyor = true;
      filtre.parentElement.hidden = true;
      onayAlan.hidden = true;
      onayAlan.replaceChildren();
      islemAlan.hidden = true;
      islemAlan.replaceChildren();
      ekleAlan.hidden = true;
      ekleAlan.replaceChildren();
      baslikAlan.hidden = true;
      baslikAlan.replaceChildren();
      eslesmeDurumu.textContent = '';
      liste.replaceChildren();
      tekrar.hidden = true;
      tekrar.disabled = true;
      bilgi.textContent = 'Kalemler yükleniyor…';
      if (odakTekrarda && !kapat.disabled) kapat.focus();
      try {
        const veri = hazirVeri ?? await get(adres);
        if (!acikMi()) return;
        sonVeri = veri;
        // Liste satırı bu arada eskimişse (başka cihazda onaylandı, stoğa alındı) ayrıntı açılınca o da yenilenir
        if (!hazirVeri && fatura.revizyon !== undefined && (veri.revizyon !== fatura.revizyon || Boolean(veri.mal_kabul_id) !== Boolean(fatura.mal_kabul_id))) {
          fatura = { ...fatura, revizyon: veri.revizyon, mal_kabul_id: veri.mal_kabul_id };
          onaySonrasi?.();
        }
        const birim = /^[A-Z]{3}$/.test(veri.para_birimi) ? veri.para_birimi : 'TRY';
        duzenlenebilir = FE.duzenlenebilirMi(veri);
        const secenek = { esc, ondalik, para: (n) => paraBirimli(n, birim), tarih: tarihKisa, duzenlenebilir };
        liste.innerHTML = veri.kalemler.map((kalem) => {
          const kaynaklar = veri.alan_kaynaklari?.kalemler?.[kalem.sira] || {};
          const sayfalar = [kaynaklar.urun_adi?.sayfa, ...Object.values(kaynaklar).map((kaynak) => kaynak.sayfa)];
          const kaynakSayfasi = sayfalar.find((s) => Number.isInteger(s) && s > 0 && s <= veri.sayfa_sayisi);
          const belgeSayfasi = veri.sayfa_sayisi > 0 ? (kaynakSayfasi || 1) : null;
          return window.FaturaKalemKart.kart(kalem, { ...secenek, belgeSayfasi, eslesme: FE.kartHtml(kalem, esc, duzenlenebilir) });
        }).join('');
        filtre.checked = filtreAcik;
        filtre.parentElement.hidden = !veri.kalemler.length;
        if (veri.kalemler.length) filtreUygula();
        else bilgi.textContent = 'Bu faturada henüz kalem yok.';
        onayAlaniniCiz(veri);
        // İade ve fiyat farkı faturası stoğa girmez; kilitli dönem orada da ayrıca yazılır
        const stokNedeni = window.FaturaIslemleri.stokNedeni(veri) || (veri.donem_kilidi && onayAlan.querySelector('.ft-kalem-onayla') ? veri.donem_kilidi : '');
        if (stokNedeni) {
          onayAlan.insertAdjacentHTML('afterbegin', `<div class="ft-kalem-uyari" data-stok-notu><p>${esc(stokNedeni)}</p>${veri.stok_bekleme_kodu === 'tedarikci_secin' ? '<button type="button" class="hap" data-stok-tedarikci>Tedarikçi seç</button>' : ''}${veri.stok_bekleme_kodu === 'birim_bos' ? '<p>Faturada birim yazmıyorsa miktarlar kutu mu?</p><button type="button" class="hap" data-stok-birim>Evet, hepsi kutu</button>' : ''}</div>`);
          onayAlan.querySelector('[data-stok-birim]')?.addEventListener('click', () => {
            if (islem === 'bosta') onaylaGonder(veri.onay_kontrol?.isaretlenen || [], 'bosta', { birim_kutu: true, stogaAl: true });
          });
          // Aynı onay ve stoğa alma yolundan geçer; tedarikçi orada sorulur
          onayAlan.querySelector('[data-stok-tedarikci]')?.addEventListener('click', () => {
            const sec = onayAlan.querySelector('.ft-stok-sec');
            if (sec) sec.checked = true;
            onayAlan.querySelector('.ft-kalem-stoga-al, .ft-kalem-onayla')?.click();
          });
        }
        if (veri.iptal_tarihi) odemeAlan.hidden = true; else odemeAlaniniCiz(veri);
        islemAlaniniCiz(veri);
        ekleAlaniniCiz(duzenlenebilir);
        baslikAlan.innerHTML = (duzenlenebilir ? '<button type="button" class="hap" data-baslik-ac>Fatura bilgilerini değiştir</button>' : '') + FE.uyarilarHtml(veri, esc);
        baslikAlan.hidden = !baslikAlan.innerHTML;
        durumuUygula();
        if (!pencere.contains(document.activeElement) && !kapat.disabled) kapat.focus();
      } catch (hata) {
        if (!acikMi()) return;
        bilgi.textContent = hataMesaji(hata);
        tekrar.hidden = false;
        tekrar.disabled = false;
        if (odakTekrarda || !pencere.contains(document.activeElement)) tekrar.focus();
      } finally {
        yukleniyor = false;
      }
    };

    // Eşleştirme ve başlık kaydı web ekranıyla aynı uçlara gider; çakışmada güncel fatura yeniden yüklenir.
    const kaydetVeYenile = async (kayitAdresi, govde, mesaj) => {
      const onayliydi = sonVeri?.durum === 'onaylandi';
      durumAyarla('islem-yapiyor');
      try {
        await put(kayitAdresi, { ...govde, revizyon: sonVeri?.revizyon });
      } catch (err) {
        if (err?.kod === 'revizyon_cakismasi') {
          await yukle();
          if (acikMi()) eslesmeDurumu.textContent = hataMesaji(err);
        }
        durumAyarla('bosta');
        throw err;
      }
      await yukle();
      durumAyarla('bosta');
      if (typeof onaySonrasi === 'function') onaySonrasi();
      if (acikMi()) eslesmeDurumu.textContent = mesaj() + (onayliydi && sonVeri?.durum !== 'onaylandi' ? ' Fatura değiştiği için yeniden onay bekliyor.' : '');
    };
    const eslesmeyiYaz = (sira, ilacId) => kaydetVeYenile(`${adres}/kalem/${sira}/ilac`, { ilac_id: ilacId }, () => {
      if (ilacId === null) return 'Eşleşme kaldırıldı; bu tedarikçi için unutuldu.';
      const kalan = FE.eslesmeyenler(sonVeri.kalemler).length;
      return kalan ? `Ürün bağlandı. ${kalan} satır daha eşleşmeyi bekliyor.` : 'Bütün satırlar bir ürüne bağlı.';
    });
    pencere.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-esle], [data-esle-kaldir], [data-baslik-ac]');
      if (!b || !sonVeri || islem !== 'bosta' || bekleyen) return;
      // Kayıttan sonra liste yeniden çizilir; odak küçük pencere kapandıktan sonra verilir.
      const odakla = (bul) => setTimeout(() => { if (acikMi()) (bul() || kapat).focus(); }, 0);
      if (b.hasAttribute('data-baslik-ac')) {
        FE.baslikAc({ pencere, acici: b, veri: sonVeri, guncelOku: () => sonVeri, esc, get, hataMesaji, kaydet: async (govde) => {
          await kaydetVeYenile(adres, govde, () => 'Fatura bilgileri kaydedildi.');
          odakla(() => baslikAlan.querySelector('[data-baslik-ac]'));
        } });
        return;
      }
      const sira = Number(b.dataset.esle ?? b.dataset.esleKaldir);
      const kalem = sonVeri.kalemler.find((k) => k.sira === sira);
      if (!kalem) return;
      if (b.dataset.esle) {
        FE.eslestirmeAc({ pencere, acici: b, fatura: sonVeri, kalem, esc, para: tl, get, post, kamerayiKapat, hataMesaji,
          urunAra: (kap, secildi, listeden) => urunAraKutusu(kap, secildi, { rozet: 'Seç', listeden }),
          kaydet: async (ilacId) => {
            await eslesmeyiYaz(sira, ilacId);
            odakla(() => liste.querySelector('.ft-esle-ac') || onayAlan.querySelector('.ft-kalem-stoga-al, .ft-kalem-onayla'));
          } });
        return;
      }
      try {
        await eslesmeyiYaz(sira, null);
        odakla(() => liste.querySelector(`[data-esle="${sira}"]`));
      } catch (err) {
        if (acikMi()) eslesmeDurumu.textContent = hataMesaji(err);
      }
    });

    // Sunucu tedarikçi sorduysa seçim penceresi açılır; pencere aynı işlemi seçimle yeniden dener
    const tedarikciSor = (err, gonder) => {
      if (err?.kod !== 'tedarikci_secin' || !err.data?.tedarikci || !acikMi()) return false;
      FE.tedarikciSecAc({ pencere, acici: onayAlan.querySelector('button:not([hidden])'), bilgi: err.data.tedarikci, esc, gonder, hataMesaji });
      return true;
    };

    // Peşin faturada paranın nereden çıktığı sorulur; seçim ya da vazgeçilirse null
    const pesinSoruMu = (err) => err?.kod === 'pesin_kaynak_sor' && acikMi();
    const pesinSor = (err) => FE.pesinKaynakAc({ pencere, acici: onayAlan.querySelector('button:not([hidden])'), bilgi: err.data, esc, para: tl });

    // Boş SKT karttan sessizce kopyalanmaz: kullanıcı seçer
    const sktBosSor = (err) => window.confirm(`${err.message} Tamam: karttaki tarih kullanılır. İptal: SKT’siz girilir.`);
    // Aynı numarayla elle borç yazılmışsa ikinci kez yazılmadan sorulur
    const elleBorcSor = (err) => window.confirm(`${err.message} Yine de işlensin mi?`);
    // ek: sorulara verilen yanıtlar { birim_kutu, tedarikci_secimi, skt_bos_onay, pesin_kaynak, mukerrer_onay }; stogaAl: onaylı faturada stok kutusu yoktur
    const onaylaGonder = async (kontrolOnay, hataDurumu, ek = {}) => {
      const { stogaAl, ...yanitlar } = ek;
      const yeniden = (yanit) => onaylaGonder(kontrolOnay, hataDurumu, { ...ek, ...yanit });
      durumAyarla('onayliyor');
      try {
        const otomatik_stok = Boolean(stogaAl || onayAlan.querySelector('.ft-stok-sec')?.checked);
        const sonuc = await put(`/api/faturalar/${fatura.id}`, { ...yanitlar, onayla: true, otomatik_stok, birim_sor: true, tedarikci_sor: true, skt_bos_sor: true, pesin_sor: true, mukerrer_sor: true, kontrol_onay: kontrolOnay, revizyon: sonVeri?.revizyon });
        if (sonuc?.mal_kabul_id) toast([`Stoğa ${sonuc.stok_adedi} adet eklendi`, sonuc.pesin_kasadan && 'Peşin ödeme kasadan düşüldü', window.FaturaIslemleri.fiyatKaldi(sonuc)].filter(Boolean).join('. '));
        else if (sonuc?.stok_bekleme_nedeni) toast('Stok bekliyor. ' + sonuc.stok_bekleme_nedeni);
        else toast('Fatura onaylandı');
        await yukle();
        if (typeof onaySonrasi === 'function') onaySonrasi();
        durumAyarla('bosta');
        if (acikMi() && !pencere.contains(document.activeElement)) (tekrar.hidden ? kapat : tekrar).focus();
      } catch (err) {
        durumAyarla(hataDurumu);
        if (err?.kod === 'birim_bos' && ek.birim_kutu === undefined && acikMi()) {
          const birim_kutu = await FE.birimSorAc({ pencere, acici: onayAlan.querySelector('button:not([hidden])'), bilgi: err.data, esc });
          return birim_kutu === null ? undefined : yeniden({ birim_kutu });
        }
        if (err?.kod === 'skt_bos' && ek.skt_bos_onay === undefined) return yeniden({ skt_bos_onay: sktBosSor(err) });
        if (pesinSoruMu(err) && ek.pesin_kaynak === undefined) {
          const kaynak = await pesinSor(err);
          return kaynak ? yeniden({ pesin_kaynak: kaynak }) : undefined;
        }
        if (err?.kod === 'elle_borc_var' && !ek.mukerrer_onay) return elleBorcSor(err) ? yeniden({ mukerrer_onay: true }) : undefined;
        // Seçim penceresinden gelen isteğin hatası o pencerede görünür
        if (ek.tedarikci_secimi && err?.kod !== 'revizyon_cakismasi') throw err;
        if (tedarikciSor(err, (secim) => yeniden({ tedarikci_secimi: secim }))) return;
        toast(hataMesaji(err));
        // Bildirim balonu açık pencerenin arkasında kalır; tek dokunuşla stoğa almanın hatası pencerede yazar
        if (stogaAl && acikMi() && err?.kod !== 'revizyon_cakismasi') stogaHatasiGoster(hataMesaji(err), err?.kod);
        if (err?.kod === 'revizyon_cakismasi') {
          await yukle();
          durumAyarla('bosta');
        }
      }
    };

    const odemeAlaniniCiz = (veri) => {
      const secili = ODEME_SEKLI[veri.odeme_sekli] ? veri.odeme_sekli : 'belirsiz';
      odemeAlan.innerHTML = `<div class="ft-odeme-baslik">Ödeme şekli</div>
        <div class="ft-odeme-secenekler" role="group" aria-label="Ödeme şekli">${Object.keys(ODEME_SEKLI)
          .map((k) => `<button type="button" class="hap${k === secili ? ' secili' : ''}" data-odeme="${k}" aria-pressed="${k === secili}">${esc(ODEME_SEKLI[k])}</button>`).join('')}</div>
        ${veri.odeme_sekli_dayanak ? `<p class="alt-yazi ft-odeme-dayanak">${esc(veri.odeme_sekli_dayanak)}</p>` : ''}
        ${veri.vade_tarihi ? `<p class="alt-yazi ft-odeme-dayanak">Vade: ${esc(tarihKisa(veri.vade_tarihi))}</p>` : ''}`;
      odemeAlan.hidden = false;
      odemeAlan.querySelectorAll('[data-odeme]').forEach((b) => b.addEventListener('click', async () => {
        const yeni = b.dataset.odeme;
        if (yeni === secili || istekSuruyor()) return;
        odemeAlan.querySelectorAll('button').forEach((x) => (x.disabled = true));
        try {
          const r = await put(`/api/faturalar/${fatura.id}/odeme-sekli`, { odeme_sekli: yeni, revizyon: sonVeri?.revizyon });
          if (!acikMi()) return;
          sonVeri = { ...sonVeri, ...r };
          toast('Ödeme şekli kaydedildi');
          odemeAlaniniCiz(sonVeri);
          if (typeof onaySonrasi === 'function') onaySonrasi();
        } catch (err) {
          toast(hataMesaji(err));
          if (!acikMi()) return;
          if (err?.kod === 'revizyon_cakismasi' || err?.durum === 409) await yukle();
          else odemeAlaniniCiz(sonVeri);
        }
      }));
    };

    // Stoğa alma isteği ağ zaman aşımıyla düşerse aynı anahtarla yeniden denenir; sunucu aynı sonucu döndürür
    let teslimIstekAnahtari = null;
    let faturasizKabulOnayi = false;
    let sktGecmisOnayi = false;
    let geriCagirmaOnayi = false;
    let elleBorcOnayi = false;
    let tedarikciSecimi = null;
    let alisDususuOnayi;
    let sktBosOnayi;
    let pesinKaynagi;
    let depoOnayi;

    // Cariye işle / iptal et / stok girişini geri al: onay penceresi ve sonuç mesajıyla
    const islemAlaniniCiz = (veri) => {
      const secenekler = window.FaturaIslemleri.islemler(veri, oturum.kullanici?.rol);
      if (!secenekler.length) return;
      islemAlan.innerHTML = secenekler.map((o) => `<button type="button" class="hap${o.tehlike ? ' kirmizi' : ''}" data-ft-islem="${esc(o.k)}">${esc(o.ad)}</button>`).join('');
      islemAlan.hidden = false;
      for (const b of islemAlan.querySelectorAll('[data-ft-islem]')) {
        b.addEventListener('click', () => {
          if (islem !== 'bosta') return;
          const o = secenekler.find((x) => x.k === b.dataset.ftIslem);
          if (o) islemOnayiAc(o, veri, b);
        });
      }
    };
    const islemOnayiAc = (o, veri, acici) => {
      const onay = document.createElement('dialog');
      onay.className = 'ft-kalem-pencere ft-islem-onay';
      onay.setAttribute('aria-labelledby', 'ft-islem-baslik');
      onay.innerHTML = `<h2 id="ft-islem-baslik">${esc(o.baslik)}</h2>
        <p>${esc(o.aciklama)}</p>
        ${o.gerekce ? '<label class="ft-kalem-alan ft-kalem-tam">Neden (en az 3 karakter)<textarea rows="3" maxlength="500" class="ft-islem-neden" required></textarea></label>' : ''}
        <p class="ft-islem-hata ft-kalem-uyari" role="alert" hidden></p>
        <div class="ft-kalem-form-dugmeler"><button type="button" class="hap ft-islem-vazgec">Vazgeç</button>
          <button type="button" class="hap siyah ft-islem-tamam">${esc(o.ad)}</button></div>`;
      const neden = onay.querySelector('.ft-islem-neden');
      const hata = onay.querySelector('.ft-islem-hata');
      const vazgec = onay.querySelector('.ft-islem-vazgec');
      const tamam = onay.querySelector('.ft-islem-tamam');
      let gonderiliyor = false;
      onay.addEventListener('cancel', (e) => { if (gonderiliyor) e.preventDefault(); });
      onay.addEventListener('close', () => { onay.remove(); (acici.isConnected ? acici : kapat).focus(); }, { once: true });
      vazgec.addEventListener('click', () => { if (!gonderiliyor) onay.close(); });
      tamam.addEventListener('click', async () => {
        if (gonderiliyor) return;
        const gerekce = neden ? neden.value.trim() : '';
        if (neden && gerekce.length < 3) {
          hata.textContent = 'Neden en az 3 karakter olmalı.';
          hata.hidden = false;
          neden.focus();
          return;
        }
        gonderiliyor = true;
        hata.hidden = true;
        tamam.disabled = vazgec.disabled = true;
        if (neden) neden.disabled = true;
        durumAyarla('islem-yapiyor');
        // Cariye işlerken peşin faturanın nasıl ödendiği sorulursa seçimle yeniden gönderir; vazgeçilirse null döner
        const gonder = async (ek) => {
          try {
            return await post(o.adres, { ...ek, ...(o.k === 'cari' ? { pesin_sor: true } : {}), revizyon: sonVeri?.revizyon });
          } catch (err) {
            if (err?.kod === 'elle_borc_var' && !ek.mukerrer_onay) return elleBorcSor(err) ? gonder({ ...ek, mukerrer_onay: true }) : null;
            if (!pesinSoruMu(err) || ek.pesin_kaynak) throw err;
            const pesin_kaynak = await pesinSor(err);
            return pesin_kaynak ? gonder({ ...ek, pesin_kaynak }) : null;
          }
        };
        const kasaNotu = (sonuc) => (sonuc.pesin_kasadan ? ['Peşin ödeme kasadan düşüldü'] : []);
        try {
          const sonuc = await gonder(o.gerekce ? { gerekce } : {});
          gonderiliyor = false;
          onay.close();
          if (!sonuc) return durumAyarla('bosta');
          toast([o.tamam, ...kasaNotu(sonuc), ...(sonuc?.uyarilar || [])].join(' · '));
          durumAyarla('bosta');
          await yukle();
          if (typeof onaySonrasi === 'function') onaySonrasi();
        } catch (err) {
          gonderiliyor = false;
          if (tedarikciSor(err, async (secim) => {
            const sonuc = await gonder({ tedarikci_secimi: secim });
            if (!sonuc) return;
            toast([o.tamam, ...kasaNotu(sonuc)].join(' · '));
            await yukle();
            if (typeof onaySonrasi === 'function') onaySonrasi();
          })) {
            durumAyarla('bosta');
            return onay.close();
          }
          hata.textContent = hataMesaji(err);
          hata.hidden = false;
          tamam.disabled = vazgec.disabled = false;
          if (neden) neden.disabled = false;
          durumAyarla('bosta');
          if (err?.kod === 'revizyon_cakismasi') { onay.close(); await yukle(); }
        }
      });
      pencere.appendChild(onay);
      onay.showModal();
      (neden || tamam).focus();
    };

    // Otomatik stok girişinde eski kalan alış fiyatları; yarıdan fazla düşen sorulur, istenmezse eski fiyat kalır
    const fiyatlariYaz = async (alis_dususu_onay) => {
      if (islem !== 'bosta') return;
      durumAyarla('islem-yapiyor');
      try {
        const { degisen } = await post('/api/mal-kabul/alis-fiyati-uygula', { fatura_id: fatura.id, alis_dususu_onay });
        toast(degisen.length ? `${degisen.length} ürünün alış fiyatı yazıldı` : 'Alış fiyatı değiştirilmedi');
        await yukle();
        durumAyarla('bosta');
      } catch (err) {
        durumAyarla('bosta');
        if (err?.kod === 'alis_dususu' && alis_dususu_onay === undefined) {
          return fiyatlariYaz(window.confirm(`${err.message} Tamam: yeni fiyat yazılır. İptal: eski fiyat kalır.`));
        }
        toast(hataMesaji(err));
      }
    };

    // Stoğa alma reddedilirse neden pencerenin içinde yazar (bildirim balonu açık pencerenin arkasında kalır).
    // Toplamlar tutmuyorsa düzeltildiği form tek dokunuşla açılır; denetim sunucuda kalır.
    const stogaHatasiGoster = (mesaj, kod) => {
      onayAlan.querySelector('[data-stoga-hata]')?.remove();
      const form = kod === 'fatura_toplam_uyusmazligi' && baslikAlan.querySelector('[data-baslik-ac]');
      onayAlan.insertAdjacentHTML('beforeend', `<div class="ft-kalem-uyari" data-stoga-hata role="alert"><p>${esc(mesaj)}</p>${form ? '<button type="button" class="hap" data-toplam-duzelt>Toplamı düzelt</button>' : ''}</div>`);
      const kutu = onayAlan.querySelector('[data-stoga-hata]');
      kutu.querySelector('[data-toplam-duzelt]')?.addEventListener('click', () => {
        form.click();
        pencere.querySelector('.ft-esle-pencere [name="kdv_haric"]')?.focus();
      });
      kutu.scrollIntoView({ block: 'nearest' });
    };

    const onayAlaniniCiz = (veri) => {
      onayAlan.replaceChildren();
      if (veri.mal_kabul_id) {
        const kalan = window.FaturaIslemleri.fiyatKaldi(veri);
        onayAlan.innerHTML = `<span class="ft-kalem-durum">✓ Stoğa alındı</span>${kalan ? `<div class="ft-kalem-uyari" data-fiyat-kaldi role="status"><p>${esc(kalan)}</p>
          <ul>${veri.alis_fiyati_bekleyen.map((k) => `<li>${esc(k.ad)}: ${esc(tl(k.eski))} → ${esc(tl(k.yeni))}</li>`).join('')}</ul>
          ${yonetici() ? '<button type="button" class="hap" data-fiyat-yaz>Yeni alış fiyatlarını yaz</button>' : ''}</div>` : ''}`;
        onayAlan.hidden = false;
        onayAlan.querySelector('[data-fiyat-yaz]')?.addEventListener('click', () => fiyatlariYaz());
        return;
      }
      if (veri.durum === 'onaylandi') {
        const stogaAlinabilir = veri.belge_tipi !== 'iade' && veri.belge_tipi !== 'fiyat_farki' && veri.kalemler.length > 0;
        onayAlan.innerHTML = stogaAlinabilir
          ? '<span class="ft-kalem-durum">✓ Onaylandı</span><button type="button" class="hap siyah ft-kalem-stoga-al">Stoğa al</button>'
          : '<span class="ft-kalem-durum">✓ Onaylandı</span>';
        onayAlan.hidden = false;
        const stogaBtn = onayAlan.querySelector('.ft-kalem-stoga-al');
        if (stogaBtn) {
          stogaBtn.addEventListener('click', async () => {
            if (islem !== 'bosta') return;
            durumAyarla('stoga-aliyor');
            try {
              const oniz = await get(`/api/faturalar/${fatura.id}/mal-kabul-onizleme`);
              if (!acikMi()) return;
              const satirlar = Array.isArray(oniz.satirlar) ? oniz.satirlar : [];
              const eslesmeyenler = satirlar.filter((s) => !s.ilac_id);
              if (!satirlar.length || eslesmeyenler.length) {
                // Bildirim balonu açık pencerenin arkasında kalır; mesaj pencerenin içinde durur
                eslesmeDurumu.textContent = eslesmeyenler.length ? FE.stokEngeliMetni(eslesmeyenler) : 'Stoğa alınacak satır yok';
                durumAyarla('bosta');
                if (eslesmeyenler.length) liste.querySelector('.ft-esle-ac')?.focus({ preventScroll: true });
                eslesmeDurumu.scrollIntoView({ block: 'nearest' });
                return;
              }
              // Koli/paket satırı kutu adedi yazılmadan stoğa girmez; telefonda da sorulur
              const koliEksik = satirlar.filter((s) => s.koli && !s.koli.kutu_adedi && !s.koli.kilitli);
              if (koliEksik.length) {
                durumAyarla('bosta');
                const yazildi = await FE.koliSorAc({ pencere, acici: stogaBtn, satirlar: koliEksik, esc, hataMesaji,
                  kaydet: (s, adet) => put('/api/mal-kabul/koli-carpani', { fatura_id: fatura.id, fatura_kalem_id: s.fatura_kalem_id, ilac_id: s.ilac_id, kutu_adedi: adet }) });
                if (yazildi && acikMi()) stogaBtn.click();
                return;
              }
              const gecersizAdet = satirlar.find((s) => !((Number(s.adet) || 0) + (Number(s.mf) || 0) > 0));
              if (gecersizAdet) {
                durumAyarla('bosta');
                stogaHatasiGoster(`${gecersizAdet.ad || 'Satır'} için adet veya mal fazlası sıfırdan büyük olmalı`);
                return;
              }
              // Okunamayan fiyat 0 sayılmaz; faturada yazan 0 (bedelsiz satır) olduğu gibi gider
              const fiyatsiz = satirlar.find((s) => Number(s.adet) > 0 && s.birim_fiyat_kdv_dahil == null);
              if (fiyatsiz) {
                eslesmeDurumu.textContent = `${fiyatsiz.ad || 'Satır'}: alış fiyatı faturada okunamadı. Bilgisayarda Mal Kabul ekranından fiyatı yazarak stoğa alın.`;
                eslesmeDurumu.scrollIntoView({ block: 'nearest' });
                durumAyarla('bosta');
                return;
              }
              const depo = oniz.fatura?.tedarikci?.eslesen;
              if (depo && depo.vkn_ile === false && depoOnayi !== depo.id
                && !window.confirm(`Fatura, “${depo.firma_adi}” tedarikçisiyle adla eşleşti, kontrol edin. Borç bu depoya yazılacak. Devam edilsin mi?`)) {
                durumAyarla('bosta');
                return;
              }
              depoOnayi = depo?.id;
              teslimIstekAnahtari ??= window.FaturaIslemleri.teslimAnahtari();
              const kabul = await post('/api/mal-kabul', {
                fatura_id: fatura.id,
                teslim_istek_anahtari: teslimIstekAnahtari,
                faturasiz_kabul_onay: faturasizKabulOnayi,
                skt_gecmis_onay: sktGecmisOnayi || undefined,
                geri_cagirma_onay: geriCagirmaOnayi || undefined,
                mukerrer_onay: elleBorcOnayi || undefined,
                tedarikci_id: depo?.id || null,
                tedarikci_secimi: tedarikciSecimi || undefined,
                alis_dususu_onay: alisDususuOnayi,
                skt_bos_sor: true,
                skt_bos_onay: sktBosOnayi,
                pesin_sor: true,
                pesin_kaynak: pesinKaynagi,
                fatura_no: oniz.fatura?.no || veri.fatura_no || null,
                fatura_tarihi: oniz.fatura?.tarih || veri.tarih || null,
                vade_tarihi: oniz.fatura?.vade || veri.vade_tarihi || null,
                siparis_id: oniz.siparis_id || veri.siparis_id || null,
                kalemler: satirlar.map((s) => ({
                  ilac_id: s.ilac_id,
                  adet: s.adet,
                  mf: s.mf || 0,
                  alis_fiyati: s.birim_fiyat_kdv_dahil || 0,
                  parti_no: s.parti_no || null,
                  skt: s.skt || null
                }))
              });
              teslimIstekAnahtari = null;
              tedarikciSecimi = null;
              alisDususuOnayi = sktBosOnayi = depoOnayi = pesinKaynagi = undefined;
              toast(['Fatura stoğa alındı', kabul?.pesin_kasadan && 'Peşin ödeme kasadan düşüldü'].filter(Boolean).join('. '));
              await yukle();
              if (kabul?.fiyat_onerileri?.length) eslesmeDurumu.textContent = `Alış fiyatı değişti: ${kabul.fiyat_onerileri.map((o) => `${o.ad} ${tl(o.eski_alis)} → ${tl(o.yeni_alis)}`).join(', ')}`;
              if (typeof onaySonrasi === 'function') onaySonrasi();
              durumAyarla('bosta');
              if (acikMi() && !pencere.contains(document.activeElement)) (tekrar.hidden ? kapat : tekrar).focus();
            } catch (err) {
              // Bağlantı koptuysa sonuç bilinmiyor: aynı anahtarla yeniden denenir. Sunucu yanıt verdiyse anahtar yenilenir.
              if (!err?.cevrimdisi) teslimIstekAnahtari = null;
              durumAyarla('bosta');
              if (tedarikciSor(err, async (secim) => { tedarikciSecimi = secim; setTimeout(() => stogaBtn.click()); })) return;
              if (pesinSoruMu(err) && pesinKaynagi === undefined) {
                pesinKaynagi = await pesinSor(err) || undefined;
                if (pesinKaynagi) stogaBtn.click();
                return;
              }
              // Kasa bu arada kapandıysa kaynak yeniden sorulur
              if (err?.kod === 'kasa_kapali') pesinKaynagi = undefined;
              if (err?.kod === 'skt_bos' && sktBosOnayi === undefined) {
                sktBosOnayi = sktBosSor(err);
                stogaBtn.click();
                return;
              }
              if (err?.kod === 'alis_dususu' && alisDususuOnayi === undefined) {
                alisDususuOnayi = window.confirm(`${err.message} Tamam: yeni fiyat yazılır. İptal: eski fiyat kalır.`);
                stogaBtn.click();
                return;
              }
              if (err?.kod === 'faturasiz_kabul_var' && !faturasizKabulOnayi) {
                faturasizKabulOnayi = window.confirm(`${err.message} Yine de stoğa alınsın mı?`);
                if (faturasizKabulOnayi) stogaBtn.click();
                return;
              }
              if (err?.kod === 'skt_gecmis' && !sktGecmisOnayi) {
                sktGecmisOnayi = window.confirm(`${err.message} Yine de stoğa alınsın mı?`);
                if (sktGecmisOnayi) stogaBtn.click();
                return;
              }
              if (err?.kod === 'geri_cagirma' && !geriCagirmaOnayi) {
                geriCagirmaOnayi = window.confirm(`${err.message} Yine de stoğa alınsın mı?`);
                if (geriCagirmaOnayi) stogaBtn.click();
                return;
              }
              if (err?.kod === 'elle_borc_var' && !elleBorcOnayi) {
                elleBorcOnayi = elleBorcSor(err);
                if (elleBorcOnayi) stogaBtn.click();
                return;
              }
              stogaHatasiGoster(hataMesaji(err), err?.kod);
            }
          });
        }
        return;
      }
      if (!veri.kalemler.length || veri.durum === 'okunuyor' || veri.durum === 'hata') {
        onayAlan.hidden = true;
        return;
      }
      onayAlan.innerHTML = '<button type="button" class="hap siyah ft-kalem-onayla">Faturayı onayla</button><div class="ft-kalem-kontrol" hidden></div>';
      if ((veri.belge_turu || veri.belge_tipi || 'alis') === 'alis' && !veri.mal_kabul_id) {
        onayAlan.insertAdjacentHTML('afterbegin', '<label class="ft-ocr-secim"><input class="ft-stok-sec" type="checkbox" /> Onayla ve stoğa ekle</label>');
        const stokKutusu = onayAlan.querySelector('.ft-stok-sec');
        const okunan = ['foto', 'xml'].includes(veri.kaynak);
        stokKutusu.checked = okunan && M.yerel(ONAY_STOK, true) !== false;
        if (okunan) stokKutusu.addEventListener('change', () => M.yerelYaz(ONAY_STOK, stokKutusu.checked));
      }
      onayAlan.hidden = false;
      const onayBtn = onayAlan.querySelector('.ft-kalem-onayla');
      const kontrolKutu = onayAlan.querySelector('.ft-kalem-kontrol');
      onayBtn.addEventListener('click', async () => {
        if (islem !== 'bosta') return;
        durumAyarla('onay-kontrol');
        try {
          const { maddeler = [] } = await get(`/api/faturalar/${fatura.id}/kontrol`);
          if (!acikMi()) return;
          const sorunlar = maddeler.filter((m) => m.sorun);
          if (!sorunlar.length) return await onaylaGonder([], 'bosta');
          kontrolKutu.innerHTML = `<p class="ft-kalem-uyari">Onaydan önce sorunlu maddeleri işaretleyin:</p>
            ${sorunlar.map((m) => {
              const detayMetin = Array.isArray(m.detay) ? m.detay.join('; ') : (m.detay || '');
              return `<label class="ft-kalem-kontrol-oge"><input type="checkbox" data-mobil-kontrol="${esc(m.kod)}" /> <span>${esc(m.sorun_baslik || m.baslik || m.kod)}${detayMetin ? ` · ${esc(detayMetin)}` : ''}</span></label>`;
            }).join('')}
            <div class="ft-kalem-form-dugmeler">
              <button type="button" class="hap ft-kalem-kontrol-onay" disabled>Sorunları onaylayıp faturayı onayla</button>
              <button type="button" class="hap ft-kalem-kontrol-vazgec">Vazgeç</button>
            </div>`;
          kontrolKutu.hidden = false;
          onayBtn.hidden = true;
          const kesinBtn = kontrolKutu.querySelector('.ft-kalem-kontrol-onay');
          const vazgecBtn = kontrolKutu.querySelector('.ft-kalem-kontrol-vazgec');
          const kutular = [...kontrolKutu.querySelectorAll('[data-mobil-kontrol]')];
          kutular.forEach((c) => c.addEventListener('change', durumuUygula));
          vazgecBtn.addEventListener('click', () => {
            if (islem !== 'onay-bekliyor') return;
            kontrolKutu.hidden = true;
            kontrolKutu.replaceChildren();
            onayBtn.hidden = false;
            durumAyarla('bosta');
            onayBtn.focus();
          });
          kesinBtn.addEventListener('click', () => {
            if (islem !== 'onay-bekliyor') return;
            onaylaGonder(kutular.map((c) => c.dataset.mobilKontrol), 'onay-bekliyor');
          });
          durumAyarla('onay-bekliyor');
          (kutular[0] || vazgecBtn).focus();
        } catch (err) {
          toast(hataMesaji(err));
          durumAyarla('bosta');
        }
      });
    };

    const kalemGovdesi = (kaynak) => ({
      id: kaynak.id,
      urun_adi: kaynak.urun_adi,
      barkod: kaynak.barkod,
      miktar: kaynak.miktar,
      mf: kaynak.mf,
      birim: kaynak.birim,
      birim_fiyat: kaynak.birim_fiyat,
      iskonto_orani: kaynak.iskonto_orani,
      kdv_orani: kaynak.kdv_orani,
      kdv_tutari: kaynak.kdv_tutari,
      tutar: kaynak.tutar,
      ilac_id: kaynak.ilac_kaynak === 'hafiza' ? null : (kaynak.ilac_id || null),
      parti_no: kaynak.parti_no,
      skt: kaynak.skt,
      psf: kaynak.psf
    });
    const kalemFormHtml = (kalem) => `<div class="ft-kalem-form-grid">
        <label class="ft-kalem-alan ft-kalem-tam"><span>Ürün adı</span><input name="urun_adi" type="text" required value="${esc(kalem.urun_adi || '')}" /></label>
        <label class="ft-kalem-alan ft-kalem-tam"><span>Barkod</span><input name="barkod" type="text" inputmode="numeric" value="${esc(kalem.barkod || '')}" /></label>
        <label class="ft-kalem-alan"><span>Miktar</span><input name="miktar" type="text" inputmode="decimal" data-sayi="2" data-eksi value="${esc(window.SayiOku.yaz(kalem.miktar))}" /></label>
        <label class="ft-kalem-alan"><span>MF</span><input name="mf" type="text" inputmode="decimal" data-sayi="2" data-eksi value="${esc(window.SayiOku.yaz(kalem.mf))}" /></label>
        <label class="ft-kalem-alan"><span>Birim fiyat</span><input name="birim_fiyat" type="text" inputmode="decimal" data-sayi="6" data-eksi value="${esc(window.SayiOku.yaz(kalem.birim_fiyat))}" /></label>
        <label class="ft-kalem-alan"><span>İskonto %</span><input name="iskonto_orani" type="text" inputmode="decimal" data-sayi="4" value="${esc(window.SayiOku.yaz(kalem.iskonto_orani))}" /></label>
        <label class="ft-kalem-alan"><span>KDV %</span><input name="kdv_orani" type="text" inputmode="decimal" data-sayi="2" data-eksi value="${esc(window.SayiOku.yaz(kalem.kdv_orani))}" /></label>
        <label class="ft-kalem-alan"><span>KDV tutarı</span><input name="kdv_tutari" type="text" inputmode="decimal" data-sayi="2" data-eksi value="${esc(window.SayiOku.yaz(kalem.kdv_tutari))}" /></label>
        <label class="ft-kalem-alan"><span>Tutar</span><input name="tutar" type="text" inputmode="decimal" data-sayi="2" data-eksi value="${esc(window.SayiOku.yaz(kalem.tutar))}" /></label>
        <label class="ft-kalem-alan"><span>Parti no</span><input name="parti_no" type="text" maxlength="100" value="${esc(kalem.parti_no || '')}" /></label>
        <label class="ft-kalem-alan"><span>SKT</span><input name="skt" type="date" value="${esc(kalem.skt || '')}" /></label>
      </div>
      <p class="ft-kalem-uyari" data-kalem-fark role="status" hidden></p>
      <div class="ft-kalem-form-dugmeler">
        <button type="submit" class="hap">Kaydet</button>
        <button type="button" class="hap" data-vazgec>Vazgeç</button>
      </div>`;
    // Sayı alanları Türkçe yazımdan okunur; okunamayan alan varsa kayıt yapılmaz (null döner)
    const formdanKalem = (form, taban = {}) => {
      const fd = new FormData(form);
      const sayilar = {};
      for (const girdi of form.querySelectorAll('[data-sayi]')) {
        const n = window.SayiOku.alan(girdi);
        if (Number.isNaN(n)) {
          toast(`Sayı okunamadı: ${girdi.previousElementSibling.textContent}`);
          girdi.focus();
          return null;
        }
        sayilar[girdi.name] = n === null ? '' : String(n);
      }
      return {
        ...taban,
        urun_adi: String(fd.get('urun_adi') || '').trim(),
        barkod: String(fd.get('barkod') || '').trim() || null,
        ...sayilar,
        parti_no: String(fd.get('parti_no') || '').trim() || null,
        skt: String(fd.get('skt') || '').trim() || null
      };
    };

    function bekleyeniCiz(metin, cakisma) {
      if (!acikMi()) return;
      esitleme.hidden = !bekleyen;
      esitleme.replaceChildren();
      if (!bekleyen) return;
      const cihaz = cakisma?.cihaz ?? bekleyen.govde;
      const sunucu = cakisma?.sunucu;
      const kartlar = window.FaturaKalemKart.revizyonKalemleri;
      esitleme.innerHTML = `
        <p role="status">${esc(metin)}</p>
        <details ${sunucu ? 'open' : ''}>
          <summary>Cihazdaki taslak (temel revizyon ${esc(cihaz.revizyon)})</summary>
          ${kartlar(cihaz.kalemler, esc)}
        </details>
        ${sunucu ? `<details open><summary>Sunucudaki revizyon ${esc(sunucu.revizyon)}</summary>${kartlar(sunucu.kalemler, esc)}</details>` : ''}
        ${sunucu
          ? (duzenlenebilir ? '<button type="button" class="hap" data-esitle>İncelediğim cihaz taslağını gönder</button>' : '')
          : '<button type="button" class="hap" data-esitle>Kalemleri yeniden gönder</button>'}
        <button type="button" class="hap" data-taslak-sil>${sunucu ? 'Sunucudaki sürümü kullan' : 'Kalem taslağını sil'}</button>`;
      esitleme.querySelector('[data-esitle]')?.addEventListener('click', () => {
        if (sunucu) kalemleriKaydet(cihaz.kalemler, 'Cihaz taslağı kaydedildi', sunucu.revizyon);
        else bekleyeniGonder();
      });
      esitleme.querySelector('[data-taslak-sil]').addEventListener('click', async () => {
        if (istekSuruyor()) return;
        durumAyarla('kaydediyor');
        try {
          await depo.kalemSil(fatura.id, bekleyen.anahtar);
          bekleyen = null;
          bekleyeniCiz('');
          await yukle(sunucu);
        } catch {
          if (acikMi()) toast('Cihazdaki kalem taslağı silinemedi.');
        } finally {
          durumAyarla('bosta');
          if (acikMi() && !pencere.contains(document.activeElement)) kapat.focus();
        }
      });
    }

    async function bekleyeniGonder(mesaj = 'Kalem taslağı eşzamanlandı', ilkGonderim = false) {
      if (!acikMi() || !bekleyen || istekSuruyor()) return;
      const kayit = bekleyen;
      const iptal = new AbortController();
      const geriDonus = islem;
      faturaKalemIstekleri.add(iptal);
      durumAyarla('kaydediyor');
      try {
        if (!await faturaOturumunuDogrula(depo) || !acikMi()) return;
        const sonuc = await window.FaturaTaslak.duzenlemeyiEsitle(kayit,
          (govde, anahtar) => window.FaturaGonderim.kalemleriGonder(fatura.id, govde, anahtar, iptal.signal),
          () => get(adres));
        if (sonuc.cakisma) {
          if (!acikMi()) return;
          await yukle(sonuc.cakisma.sunucu);
          bekleyeniCiz('Revizyon çakışması. Cihaz taslağını ve sunucudaki kalemleri karşılaştırın.', sonuc.cakisma);
          esitleme.querySelector('summary')?.focus();
          return;
        }
        await depo.kalemSil(fatura.id, kayit.anahtar);
        if (!acikMi()) {
          if (depo.etkin()) faturaTaslagi?.listeYenile?.();
          return;
        }
        bekleyen = null;
        bekleyeniCiz('');
        toast(mesaj);
        await yukle();
        if (acikMi()) onaySonrasi?.();
      } catch (hata) {
        if (!acikMi()) return;
        if (ilkGonderim && hata.durum >= 400 && hata.durum < 500 && ![401, 408, 409, 429].includes(hata.durum)) {
          try {
            await depo.kalemSil(fatura.id, kayit.anahtar);
            bekleyen = null;
            bekleyeniCiz('');
            toast(hataMesaji(hata));
            return;
          } catch { /* Kalıcı kopya varsa kullanıcı daha sonra yeniden deneyebilir. */ }
        }
        if (hata.durum === 401) {
          if (M.oturumBitti()) bekleyeniCiz('Kalem taslağı cihazda kayıtlı. Giriş yapınca yeniden gönderin.');
          return;
        }
        const baglanti = hata.cevrimdisi || hata instanceof TypeError || hata.name === 'AbortError';
        bekleyeniCiz(baglanti ? 'Kalem taslağı cihazda kayıtlı. Bağlantı bekleniyor.' : hataMesaji(hata));
        if (ilkGonderim) await yukle(sonVeri);
      } finally {
        faturaKalemIstekleri.delete(iptal);
        durumAyarla(!bekleyen && liste.querySelector('.ft-kalem-form') ? geriDonus : 'bosta');
        if (acikMi() && !pencere.contains(document.activeElement)) (tekrar.hidden ? kapat : tekrar).focus();
      }
    }

    async function kalemleriKaydet(kalemler, mesaj, revizyon = sonVeri?.revizyon) {
      if (!acikMi() || istekSuruyor() || !Number.isSafeInteger(revizyon)) return;
      const kayit = {
        govde: { kalemler, revizyon },
        anahtar: window.FaturaGonderim.anahtarOlustur(),
        faturaNo: fatura.fatura_no
      };
      const oncekiDurum = islem;
      durumAyarla('kaydediyor');
      try {
        await depo.kalemYaz(fatura.id, kayit, bekleyen?.anahtar ?? null);
        if (!acikMi()) return;
        bekleyen = kayit;
      } catch (hata) {
        if (acikMi()) toast(hata.name === 'Error' ? hata.message : 'Kalem taslağı cihaza kaydedilemedi. Depolama alanını kontrol edin.');
        return;
      } finally {
        durumAyarla(oncekiDurum);
      }
      await bekleyeniGonder(mesaj, true);
    }

    const ekleAlaniniCiz = (duzenlenebilir) => {
      ekleAlan.replaceChildren();
      if (!duzenlenebilir) {
        ekleAlan.hidden = true;
        return;
      }
      ekleAlan.innerHTML = '<button type="button" class="hap ft-kalem-ekle-btn">+ Satır ekle</button>';
      ekleAlan.hidden = false;
      const ekleBtn = ekleAlan.querySelector('.ft-kalem-ekle-btn');
      ekleBtn.addEventListener('click', () => {
        if (!sonVeri || islem !== 'bosta' || ekleAlan.querySelector('.ft-kalem-form')) return;
        ekleBtn.hidden = true;
        const form = document.createElement('form');
        form.className = 'ft-kalem-form';
        form.innerHTML = kalemFormHtml({ miktar: 1, mf: 0, kdv_orani: 10 });
        FE.kalemHesabiBagla(form, (n) => paraBirimli(n, sonVeri.para_birimi));
        form.querySelector('[data-vazgec]').addEventListener('click', () => {
          if (islem !== 'duzenle') return;
          form.remove();
          ekleBtn.hidden = false;
          durumAyarla('bosta');
          ekleBtn.focus();
        });
        form.addEventListener('submit', async (ev) => {
          ev.preventDefault();
          if (islem !== 'duzenle') return;
          const yeni = formdanKalem(form);
          if (!yeni) return;
          if (!yeni.urun_adi) return toast('Ürün adı gerekli');
          await kalemleriKaydet([...sonVeri.kalemler.map(kalemGovdesi), kalemGovdesi(yeni)], 'Satır eklendi');
        });
        ekleAlan.appendChild(form);
        durumAyarla('duzenle');
        form.querySelector('input')?.focus();
      });
    };

    liste.addEventListener('click', async (e) => {
      const belge = e.target.closest('[data-kalem-belge]');
      if (belge && sonVeri) {
        const sira = Number(belge.closest('[data-kalem-sira]').dataset.kalemSira);
        faturaGoruntule(sonVeri, belge, liste, Number(belge.dataset.kalemBelge),
          () => liste.querySelector(`[data-kalem-sira="${sira}"] [data-kalem-belge]:enabled`) || kapat);
        return;
      }
      const silBtn = e.target.closest('[data-sil]');
      if (silBtn && sonVeri && islem === 'bosta') {
        const sira = Number(silBtn.dataset.sil);
        const kalanlar = sonVeri.kalemler.filter((k) => k.sira !== sira).map(kalemGovdesi);
        await kalemleriKaydet(kalanlar, 'Satır silindi');
        return;
      }
      const btn = e.target.closest('[data-duzenle]');
      if (!btn || !sonVeri || islem !== 'bosta') return;
      const kart = btn.closest('.ft-kalem-kart');
      if (!kart || kart.querySelector('.ft-kalem-form')) return;
      const sira = Number(btn.dataset.duzenle);
      const kalem = sonVeri.kalemler.find((k) => k.sira === sira);
      if (!kalem) return;
      btn.hidden = true;
      const form = document.createElement('form');
      form.className = 'ft-kalem-form';
      form.innerHTML = kalemFormHtml(kalem);
      FE.kalemHesabiBagla(form, (n) => paraBirimli(n, sonVeri.para_birimi));
      form.querySelector('[data-vazgec]').addEventListener('click', () => {
        if (islem !== 'duzenle') return;
        form.remove();
        btn.hidden = false;
        durumAyarla('bosta');
        btn.focus();
      });
      form.addEventListener('submit', async (ev) => {
        ev.preventDefault();
        if (islem !== 'duzenle') return;
        const duz = formdanKalem(form, kalem);
        if (!duz) return;
        if (!duz.urun_adi) return toast('Ürün adı gerekli');
        const guncelKalemler = sonVeri.kalemler.map((k) => kalemGovdesi(k.sira === sira ? duz : k));
        await kalemleriKaydet(guncelKalemler, 'Kalem kaydedildi');
      });
      kart.appendChild(form);
      durumAyarla('duzenle');
      form.querySelector('input')?.focus();
    });

    tekrar.addEventListener('click', () => yukle());
    kapsayici.parentElement.appendChild(pencere);
    pencere.showModal();
    acikFaturaKalemi = fatura.id;
    await arkaPlanKalemleri.get(fatura.id);
    try { bekleyen = await depo.oku(fatura.id); } catch {
      if (acikMi()) toast('Cihazdaki kalem taslağı okunamadı.');
    }
    if (bekleyen && !await faturaTaslagiGorulebilir(depo)) {
      if (acikMi()) bekleyen = null;
    }
    if (!acikMi()) return;
    await yukle();
    if (bekleyen && acikMi()) {
      bekleyeniCiz('Kalem taslağı cihazda kayıtlı.');
      if (navigator.onLine !== false) await bekleyeniGonder();
    }
    if (acikMi()) faturaKalemBaglaninca = bekleyeniGonder;
  }

  async function odemeOzetiniCiz(kap) {
    if (!kap) return;
    let d;
    try { d = await get('/api/faturalar/odeme-takvimi?ozet=1'); } catch { return; }
    if (!kap.isConnected || !d) return;
    const y = d.yaklasan || {};
    const g = d.gecikmis || {};
    if (!(y.adet > 0) && !(g.adet > 0)) return;
    const satirlar = [...(g.kayitlar || []), ...(y.kayitlar || [])].slice(0, 5).map((k) => `<div class="satir ft-odeme-satir"><div class="ad">${esc(k.firma_adi || 'Fatura')}${k.belge_no ? ` · ${esc(k.belge_no)}` : ''}<small>${k.gecikmis ? 'Vadesi geçti' : 'Vade'} ${esc(tarihKisa(k.vade))}</small></div><span class="rozet ${k.gecikmis ? 'kirmizi' : 'sari'}">${esc(paraBirimli(k.kalan, k.para_birimi))}</span></div>`).join('');
    kap.innerHTML = `
      <div class="kart bg-krem liste-kart">
        ${g.adet > 0 ? `<div class="satir"><div class="ad">Gecikmiş<small>${esc(toplamMetni(g.toplamlar))}</small></div><span class="rozet kirmizi">${Number(g.adet)} fatura</span></div>` : ''}
        ${y.adet > 0 ? `<div class="satir"><div class="ad">${Number(y.gun) || 3} gün içinde<small>${esc(toplamMetni(y.toplamlar))}</small></div><span class="rozet sari">${Number(y.adet)} fatura</span></div>` : ''}
        ${satirlar}
      </div>`;
    kap.hidden = false;
  }

  async function faturaTaraEkrani(sorgu) {
    if (!yonetici()) return cerceve('Fatura Tara', 'ozet', hataKutusu({ message: 'Bu ekran eczacı ve yöneticiler içindir.' }), { geri: true });
    const acilisNo = ++faturaAcilisNo;
    const rotaEtkin = () => acilisNo === faturaAcilisNo && location.hash.replace(/^#\/?/, '').split('?')[0] === 'fatura-tara';
    let hazirlik;
    try {
      [hazirlik] = await Promise.all([
        faturaTaslagiYukle(),
        faturaBetigiYukle('/mobil/fatura-cevrimdisi.js', 'FaturaCevrimdisi', 'Çevrimdışı hazırlama ekranı yüklenemedi.', 'Çevrimdışı hazırlama ekranını bağlantı varken açın.')
      ]);
    } catch (hata) {
      if (rotaEtkin() && oturum.kullanici) return cerceve('Fatura Tara', 'ozet', hataKutusu(hata), { geri: true });
      return;
    }
    arkaPlanTarama?.abort();
    if (bekleyenFaturaIslemi) await bekleyenFaturaIslemi;
    if (!rotaEtkin() || !oturum.kullanici || !yonetici()) return;
    const { faturaHeicMi, faturaSayfasiHazirla, faturaKaliteYazisi, pdfSayfalari } = hazirlik;
    const depo = faturaDeposuAc();
    if (faturaTaslagi?.depo !== depo) {
      faturaTaslaginiTemizle();
      // kaynaklar: sayfa görüntüsü -> { ozgun (seçilen/çekilen dosya, değiştirilmez), ad, temel (düzenlenmemiş sayfa),
      // duzenleme ({ koseler, aci } | null), pdf }. Düzenlenmiş sayfanın özgün fotoğrafı ayrıca gönderilir.
      const yeni = { depo, sayfalar: [], ozgunler: [], kaynaklar: new Map(), qr: null, qrKaynak: null, uyarilar: new Map(), sayfaEkleniyor: false, dondurmeSayisi: 0, gonderiliyor: false, gonderim: null, sonGonderim: null, gonderimDurumu: null, izlenen: new Set(), adim: null, sonucGoruldu: false, yenile: null, reddedilen: null };
      faturaTaslagi = yeni;
      yeni.acilis = depo.oku('tarama').then((kayit) => {
        if (depo.etkin() && kayit) Object.assign(yeni, kayit);
      }).catch(() => { yeni.depolamaHatasi = true; });
    }
    const taslak = faturaTaslagi;
    const gecerliTaslak = () => taslak === faturaTaslagi && depo.etkin();
    await taslak.acilis;
    const gorulebilir = !taslak.sayfalar.length || await faturaTaslagiGorulebilir(depo);
    if (!gecerliTaslak() || !rotaEtkin()) return;
    if (!gorulebilir) return cerceve('Fatura Tara', 'ozet', hataKutusu({ message: 'Taslağı açmak için oturum doğrulanamadı.' }), { geri: true });
    // Görülmüş eski sonuç yeni faturaya karışmaz; süren gönderim ve okuma kalır
    if (taslak.sonucGoruldu && !taslak.gonderiliyor && !taslak.okunanFatura && !taslak.gonderimDurumu?.hata) {
      Object.assign(taslak, { gonderimDurumu: null, adim: null, sonucGoruldu: false });
      taslak.izlenen.clear();
    }
    kamerayiKapat();
    cerceve(
      'Fatura Tara',
      'ozet',
      `<p class="alt-yazi" id="ft-ipucu">Sayfayı düz ve aydınlık bir yerde çekin. Kalemleri bilgisayar okur.</p>
       <section id="ft-sonuc" class="kart ft-sonuc" aria-label="Gönderim durumu" hidden>
         <ol id="ft-adimlar" class="ft-adimlar" aria-hidden="true"></ol>
         <p id="ft-gonderim-durum" role="status" aria-live="polite" hidden></p>
         <progress id="ft-gonderim-ilerleme" class="ft-gonderim-ilerleme" max="100" aria-label="Fatura yükleme ilerlemesi" hidden></progress>
         <div id="ft-gonderim-hata" class="hata-kutu" role="alert" aria-live="assertive" aria-atomic="true" hidden>
           <p></p><button type="button" class="hap" id="ft-mevcut-fatura" hidden></button>
         </div>
         <div id="ft-son"></div>
       </section>
       <div id="ft-sayfalar" class="ft-serit"></div>
       <div id="ft-duzen"></div>
       <div id="ft-kalite" class="ft-kalite" role="status" hidden></div>
       <div id="ft-ozgun-durum" class="alt-yazi" role="status" hidden></div>
       <p id="ft-taslak-durum" class="alt-yazi" role="status" hidden></p>
       <div id="ft-qr"></div>
       <div class="kamera kapali" id="ft-kamera" hidden></div>
       <details class="kart liste-kart ek-secenek" id="ft-baska">
         <summary><span>Başka yolla ekle</span><small>Galeri, PDF</small></summary>
         <div class="ft-girisler">
           <label class="satir">${svg('galeri')}<span class="ad">Galeriden seç</span><input id="ft-galeri" type="file" accept="image/*" multiple hidden /></label>
           <label class="satir">${svg('siparis')}<span class="ad">PDF ekle</span><input id="ft-pdf" type="file" accept="application/pdf" hidden /></label>
           ${navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function' ? `<button class="satir" id="ft-kamera-ac" type="button">${svg('tara')}<span class="ad">Rehberli çekim<small>Kenar, netlik ve ışığı denetler</small></span></button>` : ''}
         </div>
       </details>
       <details class="kart liste-kart ek-secenek" id="ft-secenek">
         <summary><span>Diğer seçenekler</span></summary>
         <label class="satir"><span class="ad">Doğrulananları stoğa ekle<small>Mal fazlası dahil · Seçiminiz bu cihazda hatırlanır</small></span><input id="ft-otomatik-stok" type="checkbox" /></label>
         <label class="satir"><span class="ad">Yapay zekâ ile oku<small>Bu belgenin sayfaları dış hizmete gider</small></span><input id="ft-dis-okuma" type="checkbox" /></label>
         <label class="satir"><span class="ad">Telefonda oku<small>Daha yavaştır</small></span><input id="ft-yerel-ocr" type="checkbox" /></label>
         <div id="ft-cevrimdisi">
           <button class="hap" type="button" aria-describedby="ft-cevrimdisi-durum">Çevrimdışına hazırla</button>
           <p id="ft-cevrimdisi-durum" class="alt-yazi" role="status" aria-live="polite"></p>
           <progress class="ft-gonderim-ilerleme" aria-label="OCR dosyalarını indirme ilerlemesi" hidden></progress>
           <p class="hata-kutu" role="alert" hidden></p>
         </div>
       </details>
       <div class="alt-eylem ft-alt">
         <label class="hap siyah" id="ft-cek">${svg('kamera')}<span>Sayfa çek</span><input id="ft-foto" type="file" accept="image/*" capture="environment" hidden /></label>
         <button class="hap siyah" id="ft-gonder" type="button" hidden disabled>Gönder</button>
       </div>`,
      { geri: true }
    );
    window.FaturaCevrimdisi.bagla($('#ft-cevrimdisi'));
    const izgarasi = $('#ft-sayfalar');
    const duzen = $('#ft-duzen');
    const kalite = $('#ft-kalite');
    const fotoGirdi = $('#ft-foto');
    const galeriGirdi = $('#ft-galeri');
    const pdfGirdi = $('#ft-pdf');
    const qrKutusu = $('#ft-qr');
    const kameraKutusu = $('#ft-kamera');
    const stokSec = $('#ft-otomatik-stok');
    const yerelOcr = $('#ft-yerel-ocr');
    const disOkuma = $('#ft-dis-okuma');
    // Taslağın kendi seçimi cihazdakinden önce gelir. Kaldırılan işaret hep geçerlidir: taslak arkada yazılır, sayfa hemen
    // kapanırsa eski işaretli hali kalabilir; cihazdaki seçim ise o anda yazılmıştır.
    stokSec.checked = taslak.otomatikStok === undefined ? otomatikStokSecili() : taslak.otomatikStok && M.yerel(OTOMATIK_STOK, null) !== false;
    stokSec.addEventListener('change', () => {
      M.yerelYaz(OTOMATIK_STOK, stokSec.checked);
      if (taslak.sayfalar.length) taslagiSakla();
    });
    // Bir belge için aynı anda iki okuma tercihi gösterme.
    yerelOcr.addEventListener('change', () => {
      if (yerelOcr.checked) disOkuma.checked = false;
    });
    disOkuma.addEventListener('change', () => {
      if (disOkuma.checked) yerelOcr.checked = false;
    });
    const gonderBtn = $('#ft-gonder');
    const mevcutBtn = $('#ft-mevcut-fatura');
    mevcutBtn.addEventListener('click', () => {
      const id = taslak.gonderimDurumu?.faturaId;
      if (id && ekranEtkin()) faturaKalemleriniAc({ id, fatura_no: `Fatura #${id}` }, mevcutBtn, izgarasi, () => taslak.listeYenile?.());
    });
    const kameraAcBtn = $('#ft-kamera-ac');
    const ozgunDurum = $('#ft-ozgun-durum');
    const ekranEtkin = () => gecerliTaslak() && izgarasi.isConnected;
    const depolamaDurumu = () => {
      const alan = $('#ft-taslak-durum');
      if (!alan || !gecerliTaslak()) return;
      alan.textContent = taslak.depolamaHatasi
        ? taslak.sayfalar.length ? 'Taslak bu telefona kaydedilemedi. Yine de gönderebilirsiniz; uygulama kapanırsa sayfalar silinir.' : ''
        : taslak.sonGonderim ? 'Taslak cihazda kayıtlı. Bağlantı geldiğinde gönderim yeniden denenecek.'
          : taslak.sayfalar.length ? 'Taslak cihaza kaydedildi.' : '';
      alan.hidden = !alan.textContent;
    };
    async function taslagiSakla(tamamlananAnahtar) {
      if (!gecerliTaslak()) return false;
      try {
        if (taslak.sayfalar.length) taslak.otomatikStok = stokSec.checked;
        const { sayfalar, ozgunler, kaynaklar, qr, qrKaynak, uyarilar, sonGonderim, reddedilen, otomatikStok } = taslak;
        if (sayfalar.length) {
          taslak.saklanamadi = true;
          await depo.yaz('tarama', structuredClone({ sayfalar, ozgunler, kaynaklar, qr, qrKaynak, uyarilar, sonGonderim, reddedilen, otomatikStok }));
        } else if (tamamlananAnahtar && !taslak.saklanamadi) {
          await depo.taramayiTamamla(tamamlananAnahtar);
        } else {
          // Son hali saklanamamış taslağın eski kopyası da silinir; yoksa gönderilen fatura yeniden gönderilebilirdi
          await depo.sil('tarama');
        }
        taslak.saklanamadi = false;
        taslak.depolamaHatasi = false;
      } catch (hata) {
        taslak.depolamaHatasi = true;
        console.warn('Fatura taslağı saklanamadı:', hata?.name, hata?.message);
      }
      depolamaDurumu();
      return gecerliTaslak() && !taslak.depolamaHatasi;
    }
    const icerikDegisti = () => {
      taslak.sonGonderim = null;
      gonderimDurumu(null);
      return taslagiSakla();
    };
    // Bir sayfa görüntüsü yenisiyle değişince (döndürme, kırpma) bağlı kayıtlar yeni görüntüye taşınır
    const sayfaKayitlariniTasi = (eski, yeni, kaynak) => {
      const uyarilar = taslak.uyarilar.get(eski);
      if (uyarilar) taslak.uyarilar.set(yeni, uyarilar);
      if (kaynak) taslak.kaynaklar.set(yeni, kaynak);
      if (taslak.qrKaynak?.has(eski)) taslak.qrKaynak.add(yeni);
      for (const o of taslak.ozgunler) if (o.sayfalar.has(eski)) o.sayfalar.add(yeni);
      if (!taslak.sayfalar.includes(eski)) {
        taslak.uyarilar.delete(eski);
        taslak.kaynaklar.delete(eski);
        taslak.qrKaynak?.delete(eski);
        for (const o of taslak.ozgunler) o.sayfalar.delete(eski);
      }
    };
    // Mükerrer diye reddedilen paketin sayfaları, yeni sayfa eklenirken taslaktan çıkar: uyarı ve yeniden gönderme
    // görünür kalır, ama reddedilen sayfa yeni belgeye karışmaz
    const paketiCikar = (paket) => {
      const gidenler = new Set(paket);
      taslak.sayfalar = taslak.sayfalar.filter((sayfa) => !gidenler.has(sayfa));
      for (const sayfa of gidenler) {
        for (const o of taslak.ozgunler) o.sayfalar.delete(sayfa);
        taslak.uyarilar.delete(sayfa);
        taslak.kaynaklar.delete(sayfa);
        taslak.qrKaynak?.delete(sayfa);
      }
      taslak.ozgunler = taslak.ozgunler.filter((o) => o.sayfalar.size);
      if (!taslak.sayfalar.length || !taslak.qrKaynak?.size) {
        taslak.qr = null;
        taslak.qrKaynak = null;
      }
    };
    const reddedileniCikar = () => {
      if (!taslak.reddedilen) return;
      paketiCikar(taslak.reddedilen);
      taslak.reddedilen = null;
    };
    // Düzenlenmiş fotoğraf sayfalarının özgün dosyaları: hangisi saklanacak, hangisi sınır/tür yüzünden saklanamaz
    const ozgunPlani = () => {
      let adet = taslak.ozgunler.length;
      let boyut = taslak.ozgunler.reduce((t, o) => t + o.boyut, 0);
      const saklanacak = [];
      const satirlar = [];
      const gorulen = new Set();
      taslak.sayfalar.forEach((sayfa, i) => {
        const k = taslak.kaynaklar.get(sayfa);
        if (!k?.duzenleme || k.pdf) return;
        if (!k.ozgun) return satirlar.push(`Sayfa ${i + 1} düzenlendi; özgün dosyası yok, yalnız düzenlenmiş görüntü gönderilecek.`);
        if (gorulen.has(k.ozgun)) return satirlar.push(`Sayfa ${i + 1} düzenlendi; özgün fotoğrafı başka sayfayla birlikte saklanacak.`);
        if (!FATURA_OZGUN_TURU.test(k.ozgun.type || '')) {
          return satirlar.push(`Sayfa ${i + 1} düzenlendi; özgün ${faturaHeicMi(k.ozgun) ? 'HEIC/HEIF' : 'dosya'} biçimi sunucuda saklanamaz, yalnız düzenlenmiş görüntü gönderilecek.`);
        }
        if (adet >= 3 || boyut + k.ozgun.size > 10 * 1024 * 1024) {
          return satirlar.push(`Sayfa ${i + 1} düzenlendi; özgün fotoğraf saklanamayacak (en çok 3 dosya, toplam 10 MB), yalnız düzenlenmiş görüntü gönderilecek.`);
        }
        gorulen.add(k.ozgun);
        adet++;
        boyut += k.ozgun.size;
        saklanacak.push({ ad: k.ad || `sayfa-${i + 1}.jpg`, dosya: k.ozgun });
        satirlar.push(`Sayfa ${i + 1} düzenlendi (kırpma/döndürme); düzenlenmiş görüntü okunur, özgün fotoğraf değiştirilmeden ayrıca saklanır.`);
      });
      return { saklanacak, satirlar };
    };
    let seciliSayfa = 0;
    let qrKameraOturumu = null;
    const qrKamerayiKapat = () => {
      if (qrKameraOturumu !== null && qrKameraOturumu === kameraOturumu) {
        kamerayiKapat();
      }
      qrKameraOturumu = null;
      kameraKutusu.hidden = true;
      kameraKutusu.innerHTML = '';
    };
    const taslagiYenile = () => {
      if (!gecerliTaslak()) return;
      if (ekranEtkin()) sayfalarCiz();
      else taslak.yenile?.();
    };
    const kontrolleriGuncelle = () => {
      if (!ekranEtkin()) return;
      const sayfaKilitli = taslak.gonderiliyor || taslak.dondurmeSayisi > 0;
      const sonSayfa = taslak.sayfalar.length - 1;
      for (const dugme of izgarasi.querySelectorAll('button')) {
        dugme.disabled = sayfaKilitli;
      }
      const secim = duzen.querySelector('#ft-tasinacak');
      const onceye = duzen.querySelector('[data-sira="-1"]');
      const sonraya = duzen.querySelector('[data-sira="1"]');
      if (secim) secim.disabled = sayfaKilitli;
      if (onceye) onceye.disabled = sayfaKilitli || seciliSayfa === 0;
      if (sonraya) sonraya.disabled = sayfaKilitli || seciliSayfa === sonSayfa;
      for (const dugme of qrKutusu.querySelectorAll('button')) {
        dugme.disabled = taslak.gonderiliyor;
      }
      const adet = taslak.sayfalar.length;
      for (const girdi of [fotoGirdi, galeriGirdi, pdfGirdi, yerelOcr, disOkuma, stokSec, kameraAcBtn]) {
        if (girdi) girdi.disabled = taslak.gonderiliyor || taslak.sayfaEkleniyor || (girdi === kameraAcBtn && taslak.dondurmeSayisi > 0);
      }
      // Tek ana düğme: sayfa yokken "Sayfa çek", ilk sayfadan sonra "Gönder"; sonuç hazırken ana iş faturayı açmaktır
      const hazir = !adet && taslak.adim?.son === 'Hazır';
      const cek = $('#ft-cek');
      cek.classList.toggle('siyah', !adet && !hazir && !taslak.gonderiliyor);
      cek.classList.toggle('kapali', fotoGirdi.disabled);
      cek.hidden = taslak.gonderiliyor;
      $('span', cek).textContent = taslak.sayfaEkleniyor && !adet ? 'Sayfa hazırlanıyor…' : adet ? 'Sayfa ekle' : hazir || taslak.gonderimDurumu?.faturaId ? 'Yeni fatura çek' : 'Sayfa çek';
      gonderBtn.hidden = !adet && !taslak.gonderiliyor;
      $('#ft-ipucu').hidden = Boolean(adet || taslak.gonderimDurumu);
      gonderBtn.disabled = taslak.gonderiliyor || taslak.sayfaEkleniyor || !taslak.sayfalar.length || taslak.dondurmeSayisi > 0;
      gonderBtn.textContent = taslak.gonderiliyor ? 'İşleniyor…' : adet ? `Gönder (${adet} sayfa)` : 'Gönder';
    };
    const sayfalarCiz = () => {
      if (!ekranEtkin()) return;
      izgarasi.innerHTML = taslak.sayfalar
        .map(
          (u, i) =>
            `<div class="ft-sayfa"><button type="button" class="ft-onizle" data-onizle="${i}" aria-label="Sayfa ${i + 1} tam ekran incele"><img src="${u}" alt="Sayfa ${i + 1}" /></button><span>${i + 1}${taslak.kaynaklar.get(u)?.duzenleme ? ' ✎' : ''}</span><button type="button" class="ft-kirp" data-kirp="${i}" aria-label="Sayfa ${i + 1} kırp ve köşeleri ayarla" title="Kırp, köşeleri ayarla">${svg('kirp')}</button><button type="button" class="ft-dondur" data-dondur="${i}" aria-label="Sayfa ${i + 1} döndür" title="90° saat yönünde döndür">${svg('dondur')}</button><button type="button" class="ft-sil" data-sil="${i}" aria-label="Sayfa ${i + 1} sil" title="Sayfayı sil">${svg('kapat')}</button></div>`
        )
        .join('');
      izgarasi.querySelectorAll('[data-onizle]').forEach((b) =>
        b.addEventListener('click', () => {
          if (!ekranEtkin() || taslak.gonderiliyor || taslak.dondurmeSayisi > 0) return;
          const idx = Number(b.dataset.onizle);
          if (!taslak.sayfalar[idx]) return;
          faturaGoruntule({ tedarikci_ad: 'Fatura taslağı', sayfalar: [...taslak.sayfalar] }, b, izgarasi, idx + 1);
        })
      );
      izgarasi.querySelectorAll('[data-dondur]').forEach((b) =>
        b.addEventListener('click', async () => {
          if (!ekranEtkin() || taslak.gonderiliyor || taslak.dondurmeSayisi > 0) return;
          const idx = Number(b.dataset.dondur);
          const ozgun = taslak.sayfalar[idx];
          if (!ozgun) return;
          taslak.dondurmeSayisi++;
          kontrolleriGuncelle();
          try {
            const donmus = await faturaSayfasiDondur(ozgun);
            if (!gecerliTaslak() || taslak.sayfalar[idx] !== ozgun) return;
            taslak.sayfalar[idx] = donmus;
            // Döndürme de düzenlemedir: özgün fotoğraf ayrıca saklanır, açı sonraki kırpmada korunur
            const k = taslak.kaynaklar.get(ozgun);
            const kaynak = k ? { ...k, duzenleme: { koseler: k.duzenleme?.koseler || null, aci: ((k.duzenleme?.aci || 0) + 90) % 360 } } : null;
            if (kaynak && !kaynak.duzenleme.koseler && !kaynak.duzenleme.aci) kaynak.duzenleme = null;
            sayfaKayitlariniTasi(ozgun, donmus, kaynak);
            await icerikDegisti();
          } catch {
            if (gecerliTaslak()) toast('Sayfa döndürülemedi');
          } finally {
            taslak.dondurmeSayisi = Math.max(0, taslak.dondurmeSayisi - 1);
            taslagiYenile();
          }
        })
      );
      izgarasi.querySelectorAll('[data-sil]').forEach((b) =>
        b.addEventListener('click', () => {
          if (!ekranEtkin() || taslak.gonderiliyor || taslak.dondurmeSayisi > 0) return;
          const [silinen] = taslak.sayfalar.splice(Number(b.dataset.sil), 1);
          if (!taslak.sayfalar.includes(silinen)) {
            // Bütün sayfaları silinen PDF'in özgün dosyası da taslaktan çıkar
            for (const o of taslak.ozgunler) o.sayfalar.delete(silinen);
            taslak.ozgunler = taslak.ozgunler.filter((o) => o.sayfalar.size);
            taslak.uyarilar.delete(silinen);
            taslak.kaynaklar.delete(silinen);
            if (taslak.qrKaynak?.has(silinen)) {
              taslak.qrKaynak.delete(silinen);
              if (!taslak.qrKaynak.size) {
                taslak.qr = null;
                taslak.qrKaynak = null;
              }
            }
          }
          if (!taslak.sayfalar.length) {
            taslak.qr = null;
            taslak.qrKaynak = null;
            taslak.ozgunler = [];
            taslak.kaynaklar.clear();
          }
          icerikDegisti();
          sayfalarCiz();
        })
      );
      // Elle kırpma / köşe ayarı: düzenlenmemiş sayfadan (temel) yeniden üretilir, kalite tekrar ölçülür
      izgarasi.querySelectorAll('[data-kirp]').forEach((b) =>
        b.addEventListener('click', async () => {
          if (!ekranEtkin() || taslak.gonderiliyor || taslak.dondurmeSayisi > 0) return;
          const idx = Number(b.dataset.kirp);
          const once = taslak.sayfalar[idx];
          if (!once) return;
          const k = taslak.kaynaklar.get(once) || { ozgun: null, ad: '', temel: once, duzenleme: null };
          taslak.dondurmeSayisi++;
          kontrolleriGuncelle();
          try {
            const FT = await faturaTaramaYukle();
            const temel = k.temel || once;
            const oneri = await FT.analizEt(temel).then((s) => (s.belge && !s.belge.tamKare && !s.belge.eksikKoseler.length ? s.belge.koseler : null)).catch(() => null);
            if (!gecerliTaslak() || taslak.sayfalar[idx] !== once) return;
            const sonuc = await FT.duzenle(temel, { koseler: k.duzenleme?.koseler, aci: k.duzenleme?.aci || 0, oneri, baslik: `Sayfa ${idx + 1}: kırp ve döndür` });
            if (!sonuc || !gecerliTaslak() || taslak.sayfalar[idx] !== once) return;
            const duzenleme = sonuc.koseler || sonuc.aci ? sonuc : null;
            const yeni = duzenleme ? await FT.isle(temel, duzenleme) : temel;
            if (!gecerliTaslak() || taslak.sayfalar[idx] !== once) return;
            const analiz = await FT.analizEt(yeni).catch(() => null);
            if (!gecerliTaslak() || taslak.sayfalar[idx] !== once) return;
            taslak.sayfalar[idx] = yeni;
            sayfaKayitlariniTasi(once, yeni, { ...k, temel, duzenleme });
            if (analiz) {
              const kodlar = analiz.uyarilar.map((kod) => (kod === 'eksik-kose' && analiz.belge?.eksikKoseler?.length ? `eksik-kose:${analiz.belge.eksikKoseler.join(',')}` : kod));
              if (kodlar.length) taslak.uyarilar.set(yeni, kodlar);
              else taslak.uyarilar.delete(yeni);
            }
            await icerikDegisti();
          } catch (e) {
            if (gecerliTaslak()) toast(e.message || 'Sayfa düzenlenemedi');
          } finally {
            taslak.dondurmeSayisi = Math.max(0, taslak.dondurmeSayisi - 1);
            taslagiYenile();
          }
        })
      );
      const sonSayfa = taslak.sayfalar.length - 1;
      seciliSayfa = Math.max(0, Math.min(seciliSayfa, sonSayfa));
      duzen.innerHTML = sonSayfa < 1 ? '' : `
        <div class="ft-sira">
          <select id="ft-tasinacak" aria-label="Taşınacak sayfa">
            ${taslak.sayfalar.map((_, i) => `<option value="${i}">Sayfa ${i + 1}</option>`).join('')}
          </select>
          <button type="button" class="hap" data-sira="-1">Önceye taşı</button>
          <button type="button" class="hap" data-sira="1">Sonraya taşı</button>
        </div>`;
      if (sonSayfa >= 1) {
        const secim = duzen.querySelector('#ft-tasinacak');
        const onceye = duzen.querySelector('[data-sira="-1"]');
        const sonraya = duzen.querySelector('[data-sira="1"]');
        secim.value = String(seciliSayfa);
        secim.addEventListener('change', () => {
          seciliSayfa = Number(secim.value);
          kontrolleriGuncelle();
        });
        const tasi = (yon) => {
          const hedef = seciliSayfa + yon;
          if (!ekranEtkin() || taslak.gonderiliyor || taslak.dondurmeSayisi || hedef < 0 || hedef > sonSayfa) return;
          const [sayfa] = taslak.sayfalar.splice(seciliSayfa, 1);
          taslak.sayfalar.splice(hedef, 0, sayfa);
          seciliSayfa = hedef;
          icerikDegisti();
          sayfalarCiz();
          const dugme = duzen.querySelector(`[data-sira="${yon}"]`);
          (dugme.disabled ? duzen.querySelector('#ft-tasinacak') : dugme).focus();
        };
        onceye.addEventListener('click', () => tasi(-1));
        sonraya.addEventListener('click', () => tasi(1));
      }
      const kaliteSatirlari = taslak.sayfalar.flatMap((sayfa, i) => {
        const uyarilar = taslak.uyarilar.get(sayfa) || [];
        return uyarilar.map((uyari) => `<li>Sayfa ${i + 1}: ${esc(faturaKaliteYazisi(uyari))}</li>`);
      });
      kalite.hidden = !kaliteSatirlari.length;
      kalite.innerHTML = kaliteSatirlari.length ? `<ul>${kaliteSatirlari.join('')}</ul><p>Gerekirse sayfayı silip yeniden çekin ya da kırpın.</p>` : '';
      const { satirlar: ozgunSatirlari } = ozgunPlani();
      ozgunDurum.hidden = !ozgunSatirlari.length;
      ozgunDurum.innerHTML = ozgunSatirlari.length ? `<ul style="margin:8px 0 0;padding-inline-start:18px">${ozgunSatirlari.map((s) => `<li>${esc(s)}</li>`).join('')}</ul>` : '';
      if (qrKameraOturumu !== null && (taslak.qr || !taslak.sayfalar.length || taslak.gonderiliyor)) {
        qrKamerayiKapat();
      }
      qrKutusu.innerHTML = taslak.qr
        ? '<p class="alt-yazi">Fatura karekodu okundu: numara, tarih ve toplamlar ondan alınır.</p>'
        : taslak.sayfalar.length
          ? `<button class="hap" type="button" id="ft-qr-tara">${svg('tara')}<span>Karekodu da okut</span></button>`
          : '';
      const qrDugme = qrKutusu.querySelector('#ft-qr-tara');
      if (qrDugme)
        qrDugme.addEventListener('click', async () => {
          if (!ekranEtkin() || taslak.gonderiliyor || taslak.qr || !taslak.sayfalar.length) return;
          if (qrKameraOturumu !== null && qrKameraOturumu === kameraOturumu) return;
          kamerayiKapat();
          const oturumNo = kameraOturumu;
          qrKameraOturumu = oturumNo;
          kameraKutusu.hidden = false;
          const qrAktif = () =>
            qrKameraOturumu === oturumNo &&
            kameraOturumu === oturumNo &&
            ekranEtkin() &&
            !taslak.gonderiliyor &&
            !taslak.qr &&
            taslak.sayfalar.length > 0;
          let dur;
          try {
            dur = await kameraBaslat(kameraKutusu, (metin) => {
              if (!qrAktif()) return;
              if (!faturaQrMu(metin)) return toast('Bu bir e-Fatura karekodu değil');
              taslak.qr = metin;
              taslak.qrKaynak = null;
              qrKamerayiKapat();
              toast('Karekod okundu');
              icerikDegisti();
              sayfalarCiz();
            });
          } catch {
            if (qrKameraOturumu === oturumNo) qrKameraOturumu = null;
            return;
          }
          if (!qrAktif()) {
            if (typeof dur === 'function') dur();
            if (qrKameraOturumu === oturumNo) qrKameraOturumu = null;
            return;
          }
          if (typeof dur === 'function') {
            kameraDur = dur;
          } else {
            qrKameraOturumu = null;
          }
        });
      kontrolleriGuncelle();
    };
    taslak.yenile = () => {
      if (ekranEtkin()) sayfalarCiz();
    };
    const ekle = async (dosyalar) => {
      if (!gecerliTaslak() || taslak.gonderiliyor || taslak.sayfaEkleniyor || !dosyalar.length) return;
      taslak.sayfaEkleniyor = true;
      taslagiYenile();
      try {
        for (const secilen of [...dosyalar]) {
          if (!gecerliTaslak()) return;
          if (taslak.sayfalar.length >= 6) {
            toast('En fazla 6 sayfa');
            break;
          }
          try {
            const d = await dosyaKopyasi(secilen);
            const { gorsel, uyarilar } = await faturaSayfasiHazirla(d);
            if (!gecerliTaslak()) return;
            reddedileniCikar();
            if (taslak.sayfalar.length >= 6) {
              toast('En fazla 6 sayfa');
              break;
            }
            taslak.sayfalar.push(gorsel);
            taslak.kaynaklar.set(gorsel, { ozgun: d, ad: d.name, temel: gorsel, duzenleme: null });
            if (uyarilar.length) taslak.uyarilar.set(gorsel, uyarilar);
            await icerikDegisti();
            if (!gecerliTaslak()) return;
            if (!taslak.qr) {
              const qr = await fotograftanQr(gorsel);
              if (!gecerliTaslak()) return;
              if (qr && !taslak.qr && taslak.sayfalar.includes(gorsel)) {
                taslak.qr = qr;
                taslak.qrKaynak = new Set([gorsel]);
                await icerikDegisti();
              }
            }
          } catch (e) {
            if (gecerliTaslak()) toast(e?.name === 'HeicDesteklenmiyor' ? e.message : 'Fotoğraf okunamadı');
          }
        }
      } finally {
        taslak.sayfaEkleniyor = false;
        taslagiYenile();
      }
    };
    fotoGirdi.addEventListener('change', (e) => {
      const dosyalar = [...e.target.files];
      e.target.value = '';
      ekle(dosyalar);
    });
    galeriGirdi.addEventListener('change', (e) => {
      const dosyalar = [...e.target.files];
      e.target.value = '';
      ekle(dosyalar);
    });
    pdfGirdi.addEventListener('change', async (e) => {
      const secilen = e.target.files[0];
      e.target.value = '';
      if (!secilen || !gecerliTaslak() || taslak.gonderiliyor || taslak.sayfaEkleniyor) return;
      const kalan = 6 - taslak.sayfalar.length;
      if (kalan <= 0) return toast('En fazla 6 sayfa');
      taslak.sayfaEkleniyor = true;
      taslagiYenile();
      toast('PDF sayfaları hazırlanıyor…');
      try {
        const d = await dosyaKopyasi(secilen);
        const r = await pdfSayfalari(d, kalan);
        if (!gecerliTaslak()) return;
        reddedileniCikar();
        const eklenecek = r.sayfalar.slice(0, Math.max(0, 6 - taslak.sayfalar.length));
        taslak.sayfalar.push(...eklenecek);
        for (const s of eklenecek) taslak.kaynaklar.set(s, { ozgun: null, ad: d.name, temel: s, duzenleme: null, pdf: true });
        // Özgün PDF değiştirilmeden gönderilir; sunucu saklar ve metin katmanını okur (en çok 3 dosya, toplam 10 MB)
        const ozgunBoyut = taslak.ozgunler.reduce((t, o) => t + o.boyut, 0);
        let ozgunSaklanir = false;
        if (eklenecek.length && taslak.ozgunler.length < 3 && ozgunBoyut + d.size <= 10 * 1024 * 1024) {
          const veri = await blobBase64(d);
          if (!gecerliTaslak()) return;
          taslak.ozgunler.push({ ad: d.name, veri, boyut: d.size, sayfalar: new Set(eklenecek) });
          ozgunSaklanir = true;
        } else if (eklenecek.length) toast('Özgün PDF saklanamayacak (en çok 3 dosya, toplam 10 MB); yalnız sayfa görüntüleri gönderilecek');
        await icerikDegisti();
        if (!gecerliTaslak()) return;
        if (!eklenecek.length && r.toplam > 0) toast('En fazla 6 sayfa');
        else if (r.toplam > eklenecek.length) {
          toast(`PDF'in ilk ${eklenecek.length} sayfası eklendi (en fazla 6 sayfa)${ozgunSaklanir ? '; özgün PDF bütün sayfalarıyla saklanacak' : ''}`);
        }
      } catch (hata) {
        if (gecerliTaslak()) {
          toast(hata.name === 'PasswordException' ? 'PDF parola korumalı. Parolasız bir kopya seçin.' : 'PDF açılamadı');
        }
      } finally {
        taslak.sayfaEkleniyor = false;
        taslagiYenile();
      }
    });
    // Rehberli çekim: canlı kenar/bulanıklık/ışık yönlendirmesi, fener ve yakınlaştırma (cihaz destekliyorsa),
    // çok sayfa, çekim sonrası önizleme. Kamera açılamazsa "Sayfa çek" (telefonun kendi kamerası) yolu sürer.
    kameraAcBtn?.addEventListener('click', async () => {
      if (!ekranEtkin() || taslak.gonderiliyor || taslak.sayfaEkleniyor || taslak.dondurmeSayisi) return;
      const kalan = 6 - taslak.sayfalar.length;
      if (kalan <= 0) return toast('En fazla 6 sayfa');
      qrKamerayiKapat();
      taslak.sayfaEkleniyor = true;
      taslagiYenile();
      let FT = null;
      try {
        FT = await faturaTaramaYukle();
        if (!gecerliTaslak()) return;
        const cekilen = await FT.kameraOturumu({ enFazla: kalan, baslik: 'Fatura sayfası çek' });
        if (!gecerliTaslak()) return;
        if (cekilen.length) reddedileniCikar();
        for (const s of cekilen) {
          if (taslak.sayfalar.length >= 6) break;
          taslak.sayfalar.push(s.gorsel);
          taslak.kaynaklar.set(s.gorsel, { ozgun: s.ozgun, ad: s.ad, temel: s.temel, duzenleme: s.duzenleme });
          if (s.uyarilar?.length) taslak.uyarilar.set(s.gorsel, [...s.uyarilar]);
          await icerikDegisti();
          if (!gecerliTaslak()) return;
          if (!taslak.qr) {
            const qr = await fotograftanQr(s.gorsel);
            if (!gecerliTaslak()) return;
            if (qr && !taslak.qr) {
              taslak.qr = qr;
              taslak.qrKaynak = new Set([s.gorsel]);
              await icerikDegisti();
            }
          }
        }
        if (cekilen.length) toast(`${cekilen.length} sayfa eklendi`);
      } catch (e) {
        if (gecerliTaslak() && ekranEtkin()) {
          const mesaj = FT && e?.name && e.name !== 'Error' ? FT.kameraHataMesaji(e) : e?.message || 'Kamera açılamadı';
          taslak.sayfaEkleniyor = false;
          taslagiYenile();
          kalite.hidden = false;
          kalite.innerHTML = `<p id="ft-kamera-hata">${esc(mesaj)}</p><p>“Sayfa çek” ile telefonun kendi kamerasını ya da galeriyi kullanabilirsiniz.</p>`;
          return;
        }
      } finally {
        if (taslak.sayfaEkleniyor) {
          taslak.sayfaEkleniyor = false;
          taslagiYenile();
        }
      }
    });
    // Adımlar yalnız gerçekten olanı gösterir: gönderme bitmeden okuma, okuma bitmeden sonuç işaretlenmez
    function adimlariCiz() {
      const kutusu = $('#ft-adimlar');
      const a = taslak.adim;
      kutusu.hidden = !a;
      if (!a) return;
      const adlar = [a.telefonda ? 'Telefonda oku' : 'Gönder', a.telefonda ? 'Gönder' : 'Oku', a.son || 'Hazır'];
      kutusu.innerHTML = adlar.map((ad, i) => {
        const sinif = i + 1 < a.no || a.bitti ? 'bitti' : i + 1 === a.no ? 'simdi' : '';
        const hata = i + 1 === a.no && a.hata;
        return `<li class="${hata ? 'hatali' : sinif}"><i>${hata ? svg('uyari') : sinif === 'bitti' ? svg('onay') : ''}</i><span>${ad}</span></li>`;
      }).join('');
    }
    function gonderimCiz() {
      if (!gecerliTaslak()) return;
      const yazi = $('#ft-gonderim-durum');
      const cubuk = $('#ft-gonderim-ilerleme');
      if (!yazi || !cubuk) return;
      const durum = taslak.gonderimDurumu;
      const hata = $('#ft-gonderim-hata');
      const metin = durum?.metin || '';
      $('#ft-sonuc').hidden = !durum && !$('#ft-son').childElementCount;
      if (durum && !taslak.gonderiliyor) taslak.sonucGoruldu = true;
      adimlariCiz();
      kontrolleriGuncelle();
      yazi.hidden = !durum || Boolean(durum.hata);
      if (yazi.textContent !== (durum?.hata ? '' : metin)) yazi.textContent = durum?.hata ? '' : metin;
      hata.hidden = !durum?.hata;
      const hataMetni = durum?.hata ? metin : '';
      if (hata.querySelector('p').textContent !== hataMetni) hata.querySelector('p').textContent = hataMetni;
      const mevcut = hata.querySelector('button');
      mevcut.hidden = !durum?.faturaId;
      mevcut.textContent = durum?.faturaId ? `Mevcut faturayı aç (#${durum.faturaId})` : '';
      cubuk.hidden = !durum?.yukleme;
      if (Number.isFinite(durum?.yuzde)) cubuk.value = durum.yuzde;
      else cubuk.removeAttribute('value');
      const dugme = $('#ft-gonder');
      if (dugme && taslak.gonderiliyor) {
        dugme.textContent = taslak.gonderim ? 'Gönderiliyor…' : 'İşleniyor…';
      }
    }
    function gonderimDurumu(metin, yukleme = false, yuzde = null, hata = false, faturaId = null) {
      if (!gecerliTaslak()) return;
      taslak.gonderimDurumu = metin ? { metin, yukleme, yuzde, hata, faturaId } : null;
      if (!metin) taslak.adim = null;
      else if (hata && taslak.adim) taslak.adim.hata = true;
      gonderimCiz();
    }
    const okunduMu = (f) => ['okundu', 'kontrol', 'onaylandi'].includes(f.durum);
    const taslagiBosalt = () => {
      taslak.sayfalar = [];
      taslak.ozgunler = [];
      taslak.kaynaklar.clear();
      taslak.qr = null;
      taslak.qrKaynak = null;
      taslak.uyarilar.clear();
      taslak.sonGonderim = null;
      taslak.reddedilen = null;
      taslak.otomatikStok = undefined;
    };
    async function taraVeGonder(otomatik = false) {
      if (!gecerliTaslak() || (!otomatik && !ekranEtkin()) || taslak.gonderiliyor || taslak.sayfaEkleniyor || taslak.dondurmeSayisi || !taslak.sayfalar.length) return;
      const onceki = taslak.sonGonderim;
      if (otomatik && (!onceki || navigator.onLine === false)) return;
      const stok = otomatik ? Boolean(onceki.govde.otomatik_stok) : stokSec.checked;
      const yerel = otomatik ? onceki.yerel : yerelOcr.checked;
      // Belge bazında dış aktarım onayı (Paket 18): yalnız yerel okuma seçilmediyse ve kutu işaretliyse
      const disOnay = !yerel && (otomatik ? Boolean(onceki.govde.dis_aktarim_onayi) : disOkuma.checked);
      let gonderildi = false;
      taslak.gonderiliyor = true;
      taslak.adim = { no: 1, telefonda: yerel };
      gonderimDurumu('Fatura hazırlanıyor…');
      sayfalarCiz();
      try {
        const plan = ozgunPlani();
        const ayniIcerik = onceki && Boolean(onceki.govde.otomatik_stok) === stok && onceki.yerel === yerel && Boolean(onceki.govde.dis_aktarim_onayi) === disOnay && onceki.govde.qr === taslak.qr
          && (onceki.govde.ozgun_belgeler?.length || 0) === taslak.ozgunler.length + plan.saklanacak.length
          && onceki.govde.sayfalar.length === taslak.sayfalar.length
          && onceki.govde.sayfalar.every((sayfa, i) => sayfa === taslak.sayfalar[i]);
        let gonderim = onceki;
        if (!ayniIcerik) {
          const govde = { sayfalar: [...taslak.sayfalar], qr: taslak.qr };
          // Özgün belgeler: PDF'ler ve düzenlenmiş (kırpılmış/döndürülmüş) fotoğrafların değiştirilmemiş dosyaları
          const ozgunler = taslak.ozgunler.map(({ ad, veri }) => ({ ad, veri }));
          for (const o of plan.saklanacak) {
            const veri = await blobBase64(o.dosya);
            if (!gecerliTaslak()) return;
            ozgunler.push({ ad: o.ad, veri });
          }
          if (ozgunler.length) govde.ozgun_belgeler = ozgunler;
          if (stok) govde.otomatik_stok = true;
          if (disOnay) govde.dis_aktarim_onayi = true;
          if (yerel) {
            const bildir = (metin) => gonderimDurumu(metin);
            if (typeof window.FaturaOCR.okuAyrintili === 'function') {
              const okuma = await window.FaturaOCR.okuAyrintili(govde.sayfalar, bildir);
              govde.ocr_metin = okuma.metin;
              if (okuma.konumlar?.length) govde.ocr_konumlar = okuma.konumlar;
              if (okuma.motor) govde.ocr_motor = okuma.motor;
            } else {
              govde.ocr_metin = await window.FaturaOCR.oku(govde.sayfalar, bildir);
            }
            if (!gecerliTaslak()) return;
            if (!govde.ocr_metin?.trim()) throw new Error('Fotoğraflardan metin okunamadı. Sayfaları kontrol edin veya yerel okumayı kapatın.');
            if (govde.ocr_metin.length > 200000) throw new Error('Okunan metin çok uzun. Sayfaları kontrol edip her faturayı ayrı gönderin.');
            govde.okuma = 'yerel';
          }
          gonderim = { govde, anahtar: window.FaturaGonderim.anahtarOlustur(), yerel };
        }
        if (!gecerliTaslak()) return;
        taslak.sonGonderim = gonderim;
        // Saklanamayan taslak gönderimi durdurmaz; aynı anahtar bellekte kalır, tekrar denenince ikinci fatura oluşmaz
        await taslagiSakla();
        if (!gecerliTaslak()) return;
        if (!await faturaOturumunuDogrula(depo)) return;
        const kontrol = new AbortController();
        taslak.gonderim = kontrol;
        if (yerel) taslak.adim.no = 2;
        gonderimDurumu('Fatura sayfaları yükleniyor…', true);
        const res = await window.FaturaGonderim.gonder(gonderim.govde, gonderim.anahtar, {
          signal: kontrol.signal,
          ilerleme: (yuzde) => gonderimDurumu('Fatura sayfaları yükleniyor…', true, yuzde),
          yuklendi: () => gonderimDurumu('Sunucu yanıtı bekleniyor…')
        });
        if (!gecerliTaslak()) return;
        if (res.status === 401) {
          if (M.oturumBitti()) throw new Error('Oturum sona erdi');
          return;
        }
        const d = await res.json().catch(() => null);
        if (!gecerliTaslak()) return;
        if (!res.ok) {
          const hata = window.FaturaIslemleri.gonderimHatasi(res.status, d);
          if (d?.kod === 'kesin_mukerrer' && hata.faturaId && gonderim.govde.sayfalar.length === 1) {
            // Tek sayfa sunucuda kayıtlı: taslak silinir. Çok sayfada çekilenler kaybolmasın diye taslak kalır
            taslagiBosalt();
            await taslagiSakla(gonderim.anahtar);
            sayfalarCiz();
          } else if (res.status < 500 && res.status !== 429) {
            taslak.sonGonderim = null;
            taslak.reddedilen = hata.faturaId ? [...gonderim.govde.sayfalar] : null;
            await taslagiSakla();
          }
          throw Object.assign(new Error(hata.metin), { faturaId: hata.faturaId });
        }
        if (!Number.isInteger(d?.id) || d.id < 1) throw new Error('Gönderim doğrulanamadı. Aynı taslakla tekrar deneyin.');
        taslagiBosalt();
        await taslagiSakla(gonderim.anahtar);
        if (!gecerliTaslak()) return;
        gonderildi = true;
        taslak.izlenen.add(d.id);
        taslak.sonucGoruldu = false;
        // Okuma bilgisayarda sürüyor: sonuç gelmeden okundu denmez, liste yoklaması bitince yazı güncellenir
        if (d.durum === 'okunuyor') {
          taslak.okunanFatura = d.id;
          taslak.adim = { no: 2 };
          taslak.okunuyorMetni = `Fatura #${d.id} bilgisayara gönderildi, ${d.sunucuda_okunuyor ? 'bilgisayarda okunuyor' : 'okunuyor'}. Beklemeniz gerekmez; sonuç Faturalar sekmesinde de görünür.`;
          gonderimDurumu(taslak.okunuyorMetni);
        } else {
          taslak.adim = { no: 3, bitti: true, telefonda: yerel, son: okunduMu(d) ? 'Hazır' : d.durum === 'bekliyor' ? 'Elle girilecek' : 'Gönderildi' };
          gonderimDurumu(`Fatura #${d.id} bilgisayara gönderildi. ${d.durum === 'bekliyor' ? 'Okunamadı; kalemleri bilgisayarda elle girin.' : 'Kalemleri Faturalar sekmesinden kontrol edebilirsiniz.'}`);
        }
        if (ekranEtkin()) disOkuma.checked = false;
        if (d.mal_kabul_id) {
          toast([`Stoğa ${d.stok_adedi} adet eklendi · Mal kabul #${d.mal_kabul_id}`, window.FaturaIslemleri.fiyatKaldi(d)].filter(Boolean).join('. '));
        } else if (d.stok_bekleme_nedeni) {
          toast('Stok bekliyor. ' + d.stok_bekleme_nedeni);
        } else if (d.okuyan === 'pdf-metin') {
          toast('Gönderildi; PDF’den okunan kalemleri bilgisayarda kontrol edin');
        } else if (d.okuyan === 'yerel-ocr') {
          toast('Gönderildi; bu cihazda okunan kalemleri bilgisayarda kontrol edin');
        } else if (d.sunucuda_okunuyor && ekranEtkin() && !d.dis_aktarim_onayi_gerekli) {
          // Adımlar ekranda yazıyor; aynı şey bir de bildirimle söylenmez
        } else if (d.sunucuda_okunuyor) {
          toast(d.dis_aktarim_onayi_gerekli ? 'Gönderildi; belge yapay zekâya gönderilmedi, bilgisayarda okunuyor' : 'Gönderildi; fatura bilgisayarda okunuyor');
        } else if (d.durum === 'okunuyor') {
          toast('Gönderildi; yapay zeka okuyor');
        } else if (d.dis_aktarim_onayi_gerekli) {
          toast('Gönderildi; belge yapay zekâya gönderilmedi. Bilgisayarda “Yerel OCR ile oku” düğmesine basın ya da onay verin');
        } else {
          toast('Gönderildi; kalemleri bilgisayarda girin');
        }
      } catch (err) {
        if (gecerliTaslak()) {
          const mesaj = err.cevrimdisi || err.name === 'AbortError' || err instanceof TypeError ? 'Gönderilemedi: bağlantıyı kontrol edip tekrar deneyin.' : err.message || 'Fatura gönderilemedi. Tekrar deneyin.';
          gonderimDurumu(mesaj, false, null, true, err.faturaId || null);
          if (ekranEtkin()) $('#ft-gonderim-hata').scrollIntoView({ block: 'nearest' });
          else if (err.faturaId) toast(mesaj); // bağlantı gelince başka sayfadayken gönderildi
        }
      } finally {
        taslak.gonderim = null;
        taslak.gonderiliyor = false;
        if (gecerliTaslak()) {
          if (gonderildi) {
            for (const alan of ['#ft-dis-okuma', '#ft-yerel-ocr']) {
              const kutu = $(alan);
              if (kutu) kutu.checked = false;
            }
            const stokKutusu = $('#ft-otomatik-stok');
            if (stokKutusu) stokKutusu.checked = otomatikStokSecili();
            taslak.yenile?.();
            taslak.listeYenile?.();
          } else {
            taslagiYenile();
            if (taslak.sonGonderim) faturaYoklama.planla();
          }
        }
      }
    }
    if (taslak.sonGonderim) {
      stokSec.checked = Boolean(taslak.sonGonderim.govde.otomatik_stok);
      yerelOcr.checked = taslak.sonGonderim.yerel;
      disOkuma.checked = Boolean(taslak.sonGonderim.govde.dis_aktarim_onayi);
    }
    const BULANIK_SORUSU = 'Fotoğraf bulanık, büyük olasılıkla okunamayacak. Yine de gönderilsin mi? İptal derseniz sayfayı silip yeniden çekebilirsiniz.';
    gonderBtn.addEventListener('click', () => {
      // Okunamayacak kadar bulanık sayfa bilgisayara gitmeden sorulur; küçük uyarı yazısı gözden kaçıyordu
      const bulanik = taslak.sayfalar.some((sayfa) => {
        const u = taslak.uyarilar.get(sayfa) || [];
        return u.includes('bulanik') && !u.includes('dusuk-cozunurluk'); // küçük görselde netlik ölçüsü güvenilir değildir
      });
      if (bulanik && !window.confirm(window.EczamDil?.t(BULANIK_SORUSU) || BULANIK_SORUSU)) return;
      taraVeGonder();
    });
    faturaBaglaninca = () => taraVeGonder(true);
    if (reddedilenMukerrer && reddedilenMukerrer.kim === oturum.kullanici) {
      gonderimDurumu(reddedilenMukerrer.metin, false, null, true, reddedilenMukerrer.faturaId);
      reddedilenMukerrer = null;
    }
    sayfalarCiz();
    gonderimCiz();
    depolamaDurumu();
    // Faturaları yapay zekâ okuyorsa (anahtar bağlıysa varsayılan) belge başına kutu gösterilmez
    get('/api/faturalar/yz-izni').then((d) => {
      if (!ekranEtkin() || !d?.yapay_zeka || !d?.kalici_izin?.acik || $('#ft-yz-kalici')) return;
      disOkuma.checked = false;
      const etiket = disOkuma.closest('label');
      etiket.style.display = 'none';
      etiket.insertAdjacentHTML('afterend', `<div class="satir" id="ft-yz-kalici"><div class="ad">Yapay zekâ okur<small>${d.kalici_izin.dogrudan ? 'Fotoğraf olduğu gibi yapay zekâ hizmetine gider' : 'Kişisel bilgiler karartılıp yapay zekâ hizmetine gider'}</small></div></div>`);
    }).catch(() => {});

    const kutu = $('#ft-son');
    const listeEtkin = () => kutu.isConnected && gecerliTaslak();
    const eksikTaslaklariCiz = async (liste, bekleyenBelgeler) => {
      const kalan = [...bekleyenBelgeler].filter((id) => !liste.some((f) => f.id === id));
      const kayitlar = await Promise.all(kalan.map(async (id) => ({ id, kayit: await depo.oku(id).catch(() => null) })));
      if (!listeEtkin()) return;
      for (const { id, kayit } of kayitlar) {
        if (!kayit || kutu.querySelector(`[data-ft-kalem="${id}"]`)) continue;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'hap';
        btn.dataset.ftKalem = id;
        btn.textContent = `${kayit.faturaNo || 'Fatura #' + id} · Cihazdaki kalem taslağı`;
        btn.addEventListener('click', () => faturaKalemleriniAc({ id, fatura_no: kayit.faturaNo }, btn, kutu, sonCiz));
        kutu.appendChild(btn);
      }
      gonderimCiz();
    };
    // Okunan fatura varken liste 4 sn'de bir, sonra giderek seyrek sorulur (10 dk sonra dakikada bir);
    // sekme gorunmezken sorulmaz, gorununce tek tazeleme hemen yapilir.
    // Okuma takılı kalırsa bir saat sonra sorulmaz; yeni gönderim ya da ekranı yeniden açmak süreyi başlatır.
    const YOKLAMA_SURESI = 60 * 60 * 1000;
    let yoklamaSonu = Date.now() + YOKLAMA_SURESI;
    let okunuyor = false;
    faturaBekleme?.durdur();
    const bekleme = gorunurYoklama({
      canli: listeEtkin,
      etkin: () => okunuyor && Date.now() < yoklamaSonu,
      bekle: (n) => (n < 3 ? 4000 : n < 8 ? 10000 : n < 20 ? 30000 : 60000),
      calis: () => sonCiz()
    });
    faturaBekleme = bekleme;
    const donunce = () => {
      if (!listeEtkin()) return document.removeEventListener('visibilitychange', donunce);
      // Okunan fatura varken yoklama zaten tazeler; iki kez sorulmaz
      if (!document.hidden && !okunuyor) sonCiz();
    };
    document.addEventListener('visibilitychange', donunce);
    const sonCiz = async () => {
      if (!listeEtkin()) return;
      try {
        const liste = (await get('/api/faturalar?limit=10')).slice(0, 10);
        // Liste belge tarihine göre sıralıdır: eski tarihli fatura okununca ilk 10'dan düşer, sonucu ayrıca sorulur
        for (const id of taslak.izlenen) {
          if (liste.some((f) => f.id === id)) continue;
          const f = await get(`/api/faturalar/${id}`).catch(() => null);
          if (f?.id === id && f.durum) liste.unshift({ ...f, kalem_sayisi: f.kalemler?.length || 0 });
        }
        const bekleyenBelgeler = new Set(await depo.belgeler().catch(() => []));
        if (!listeEtkin()) return;
        // Burada yalnız süren iş durur: gönderilen, okunan ve taslağı bekleyen fatura. Bütün liste Faturalar sekmesindedir.
        for (const f of liste) if (f.durum === 'okunuyor') taslak.izlenen.add(f.id);
        const izlenen = liste.filter((f) => taslak.izlenen.has(f.id) || bekleyenBelgeler.has(f.id)).sort((a, b) => b.id - a.id);
        const sorulacak = window.FaturaIslemleri.nedenSorulacaklar(izlenen);
        const nedenler = sorulacak.length ? await get('/api/faturalar/stok-nedenleri?idler=' + sorulacak.join(',')).catch(() => ({})) : {};
        if (!listeEtkin()) return;
        kutu.innerHTML = izlenen
                .map((f) => window.FaturaIslemleri.listeSatiri({ ...f, ...nedenler[f.id] }, {
                  esc, tl, para: paraBirimli, tarih: tarihKisa, sayfaUrl: faturaSayfaUrl, odemeRozeti, bekleyen: bekleyenBelgeler.has(f.id)
                }))
                .join('');
        kutu.querySelectorAll('[data-ft-asli]').forEach((el) => {
          el.addEventListener('click', () => faturaKalemleriniAc({ id: Number(el.dataset.ftAsli), fatura_no: `Fatura #${el.dataset.ftAsli}` }, el, kutu, sonCiz));
        });
        // Kucuk resme dokununca fatura buyuk acilir
        kutu.querySelectorAll('[data-fatura]').forEach((el) => {
          const fatura = liste.find((f) => f.id === Number(el.dataset.fatura));
          const ac = () => faturaGoruntule(fatura, el, kutu);
          el.addEventListener('click', ac);
          el.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), ac()));
        });
        kutu.querySelectorAll('[data-ft-kalem]').forEach((el) => {
          const fatura = liste.find((f) => f.id === Number(el.dataset.ftKalem));
          if (okunduMu(fatura) && fatura === izlenen[0]) el.classList.add('siyah');
          el.addEventListener('click', () => faturaKalemleriniAc(fatura, el, kutu, sonCiz));
        });
        okunuyor = liste.some((f) => f.durum === 'okunuyor');
        bekleme.planla();
        const okunan = taslak.okunanFatura && liste.find((f) => f.id === taslak.okunanFatura);
        // Bilgisayarda bellek azsa okuma sıradadır; neden beklendiği yazılır
        if (okunan?.durum === 'okunuyor') gonderimDurumu(okunan.okuma_notu || taslak.okunuyorMetni);
        if (okunan && okunan.durum !== 'okunuyor') {
          taslak.okunanFatura = null;
          taslak.adim = { no: 3, bitti: true, son: 'Hazır' };
          const asil = window.FaturaIslemleri.mukerrerFaturaId(okunan);
          const okundu = okunduMu(okunan);
          if (asil || !okundu || !okunan.kalem_sayisi) taslak.adim = { no: 3, son: asil ? 'Mükerrer' : 'Okunamadı' };
          if (asil) gonderimDurumu(`Bu belge daha önce yüklenmiş (Fatura #${asil}).`, false, null, true, asil);
          else if (okundu && !okunan.kalem_sayisi) gonderimDurumu(`Fatura #${okunan.id} bilgisayara gönderildi; ürün satırları okunamadı. Sayfayı yeniden çekip gönderin ya da kalemleri bilgisayarda elle girin.`, false, null, true);
          else if (okundu) gonderimDurumu(`Fatura #${okunan.id} bilgisayara gönderildi ve okundu: ${okunan.kalem_sayisi} kalem. Bilgileri belgeyle karşılaştırın.`);
          else gonderimDurumu(okunan.okuma_notu || 'Fatura okunamadı. Sayfayı yeniden çekip gönderin ya da kalemleri bilgisayarda elle girin.', false, null, true);
        }
        await eksikTaslaklariCiz(liste, bekleyenBelgeler);
      } catch (err) {
        if (listeEtkin()) {
          kutu.innerHTML = taslak.izlenen.size ? hataKutusu(err) : '';
          await eksikTaslaklariCiz([], await depo.belgeler().catch(() => []));
        }
      }
    };
    taslak.listeYenile = () => {
      yoklamaSonu = Date.now() + YOKLAMA_SURESI;
      bekleme.sifirla();
      return sonCiz();
    };
    sonCiz();
    // Bildirime dokunus: ilgili faturanin kalemleri bir kez acilir (adres sadelesir)
    const acilacak = Number(sorgu?.get('fatura'));
    if (Number.isSafeInteger(acilacak) && acilacak > 0) {
      history.replaceState(null, '', '#/fatura-tara');
      faturaKalemleriniAc({ id: acilacak, fatura_no: `Fatura #${acilacak}` }, izgarasi, izgarasi, sonCiz);
    }
    faturaBaglaninca();
    bekleyenKalemleriEsitle();
  }

  // ---------- Ilac bitis hatirlatmalari: WhatsApp'tan tek dokunusla ----------
  const waNumara = (tel) => {
    let d = String(tel || '').replace(/\D/g, '');
    if (/^0\d{10}$/.test(d)) d = '9' + d;
    else if (/^5\d{9}$/.test(d)) d = '90' + d;
    return /^90\d{10}$/.test(d) ? d : null;
  };
  async function hatirlatmaEkrani() {
    cerceve('İlaç Hatırlatmaları', 'ozet', '<div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div>', { geri: true });
    const guncel = ekranGuncelligi($('main', uyg));
    let liste;
    try {
      liste = await get('/api/hatirlatmalar/ilac-bitis?gun=7');
    } catch (e) {
      if (guncel()) cerceve('İlaç Hatırlatmaları', 'ozet', hataKutusu(e), { geri: true });
      return;
    }
    if (!guncel()) return;
    const bekleyen = liste.filter((r) => !r.hatirlatildi);
    cerceve(
      'İlaç Hatırlatmaları',
      'ozet',
      `<p class="alt-yazi">İlacı 7 gün içinde bitecek hastalar${bekleyen.length ? ` · ${bekleyen.length} hasta bekliyor` : ''}</p>
       ${
         liste.length
           ? listeKart(
               liste
                 .map(
                   (r, i) => `<div class="satir"><div class="ad">${esc(r.ad_soyad)}<small>${esc(r.ilac_adi)} · ${r.kalan_gun < 0 ? `${-r.kalan_gun} gün önce bitti` : r.kalan_gun === 0 ? 'bugün bitiyor' : `${r.kalan_gun} gün kaldı`}</small></div>${
                     r.hatirlatildi ? '<span class="rozet yesil">Hatırlatıldı</span>' : waNumara(r.telefon) ? `<button class="hap" type="button" data-wa="${i}">WhatsApp</button>` : '<span class="rozet">Telefon yok</span>'
                   }</div>`
                 )
                 .join('')
             )
           : bos('Bu hafta biten ilaç yok')
       }`,
      { geri: true }
    );
    uyg.querySelectorAll('[data-wa]').forEach((b) =>
      b.addEventListener('click', async () => {
        const r = liste[Number(b.dataset.wa)];
        const tarih = String(r.bitis_tarihi).split('-').reverse().join('.');
        const mesaj = `Merhaba ${r.ad_soyad.split(' ')[0]}, eczanemizden aldığınız ilacınız ${tarih} tarihinde ${r.kalan_gun < 0 ? 'bitmiş olabilir' : 'bitiyor'}. Yenilemek isterseniz eczanemiz hazır. Sağlıklı günler dileriz.`;
        if (!await whatsAppAc(`https://wa.me/${waNumara(r.telefon)}?text=${encodeURIComponent(mesaj)}`)) return;
        try {
          await post('/api/hatirlatmalar/ilac-bitis/gonder', { musteri_id: r.musteri_id, ilac_id: r.ilac_id, kanal: 'whatsapp', mesaj });
          b.outerHTML = '<span class="rozet yesil">Hatırlatıldı</span>';
        } catch (e) {
          toast(hataMesaji(e));
        }
      })
    );
  }

  // ---------- Gun sonu ozeti (ciro, kar, kasa, en cok satanlar, dikkat edilecekler) ----------
  async function gunSonuEkrani() {
    if (!yonetici()) return cerceve('Gün Sonu', 'ozet', hataKutusu({ message: 'Bu ekran eczacı ve yöneticiler içindir.' }), { geri: true });
    cerceve('Gün Sonu', 'ozet', '<div class="yukleniyor" role="status"><span>Yükleniyor…</span><i></i><i></i><i></i><i></i></div>', { geri: true });
    const guncel = ekranGuncelligi($('main', uyg));
    let d;
    try {
      d = await get('/api/gun-sonu/onizleme');
    } catch (e) {
      if (guncel()) cerceve('Gün Sonu', 'ozet', hataKutusu(e), { geri: true });
      return;
    }
    if (!guncel()) return;
    const o = d.ozet;
    const fark = o.dun_ciro ? Math.round(((o.net_hasilat - o.dun_ciro) / o.dun_ciro) * 100) : null;
    const metin = `🌙 ${o.sube || 'Eczane'} gün sonu ${tarihKisa(o.tarih)}\nCiro: ${tl(o.net_hasilat)} (${o.satis_adedi} satış)${fark !== null ? ` · düne göre ${fark > 0 ? '+' : ''}%${fark}` : ''}\nBrüt kâr: ${tl(o.brut_kar)} · Net kâr: ${tl(o.net_kar)}${o.maliyeti_eksik ? ` (maliyeti eksik ${o.maliyeti_eksik} satış kâra katılmadı)` : ''}\nKasa: nakit (giriş-çıkış hariç) ${tl(o.kasa.nakit)}, kart ${tl(o.kasa.kart)}, veresiye ${tl(o.kasa.veresiye)}${o.kasa.veresiye_nakit_iade ? ' (iadede verilen nakit dahil)' : ''}${o.kasa.tahsilat_havale ? `, havale/EFT tahsilat ${tl(o.kasa.tahsilat_havale)}` : ''}${o.kasa.tahsilat_cek ? `, çek/senet tahsilat ${tl(o.kasa.tahsilat_cek)}` : ''}\n${o.en_cok_satanlar.length ? `En çok satan: ${o.en_cok_satanlar.slice(0, 3).map((x) => `${x.ad} (${x.adet})`).join(', ')}\n` : ''}${o.dikkat.length ? `Dikkat: ${o.dikkat.map((x) => `${x.baslik} ${x.sayi}`).join(', ')}` : ''}`;
    cerceve(
      'Gün Sonu',
      'ozet',
      `<div class="kart bg-yesil"><h2>Bugünkü ciro</h2><div class="tutar">${tl(o.net_hasilat)}</div><div class="fark">${o.satis_adedi} satış${fark !== null ? ` · düne göre ${fark > 0 ? '+' : ''}%${fark}` : ''}</div></div>
       <div class="kart bg-mor" style="margin-top:10px"><h2>Kâr</h2><div class="tutar">${tl(o.net_kar)}</div><div class="fark">Brüt ${tl(o.brut_kar)} · %${ondalik(o.brut_marj)} marj · gider ${tl(o.giderler)}</div>${maliyetiEksik(o.maliyeti_eksik)}</div>
       ${baslik('Kasa')}
       ${listeKart([['Nakit (kasa giriş-çıkışı hariç)', o.kasa.nakit], ['Kart', o.kasa.kart], ['SGK', o.kasa.sgk], [o.kasa.veresiye_nakit_iade ? 'Veresiye (iadede verilen nakit dahil)' : 'Veresiye', o.kasa.veresiye], ['Tahsilat', o.kasa.tahsilat], ...(o.kasa.tahsilat_havale ? [['Tahsilatın havale/EFT kısmı', o.kasa.tahsilat_havale]] : []), ...(o.kasa.tahsilat_cek ? [['Tahsilatın çek/senet kısmı', o.kasa.tahsilat_cek]] : [])].map(([a, t]) => `<div class="satir"><div class="ad">${a}</div><b>${tl(t)}</b></div>`).join(''))}
       ${o.en_cok_satanlar.length ? baslik('En çok satanlar') + listeKart(o.en_cok_satanlar.map((x) => `<div class="satir"><div class="ad">${esc(x.ad)}<small>${tl(x.tutar)}</small></div><span class="rozet">${x.adet} adet</span></div>`).join('')) : ''}
       ${o.dikkat.length ? baslik('Dikkat') + listeKart(o.dikkat.map((x) => `<div class="satir"><div class="ad">${esc(x.baslik)}</div><span class="rozet ${x.seviye === 'danger' ? 'kirmizi' : 'sari'}">${x.sayi}</span></div>`).join('')) : ''}
       <div class="alt-eylem"><button class="hap siyah" id="gs-paylas">Özeti paylaş</button></div>`,
      { geri: true }
    );
    $('#gs-paylas').onclick = async () => {
      try {
        const whatsApp = () => whatsAppAc(`https://wa.me/?text=${encodeURIComponent(metin)}`);
        if (paylasimVar()) await paylas({ text: metin }, whatsApp);
        else whatsApp();
      } catch (e) {
        if (e && e.name !== 'AbortError') toast('Paylaşılamadı');
      }
    };
  }

  // Faturalar sekmesi (faturalar.js) aynı ayrıntı penceresini ve görüntüleyiciyi açar
  Object.assign(M, {
    faturaGoruntule, faturaSayfaUrl, faturaParaBirimli: paraBirimli, odemeOzetiniCiz,
    async faturaAyrintisi(fatura, dugme, kapsayici, sonra, acildi) {
      await faturaTaslagiYukle();
      if (!kapsayici.isConnected) return;
      const surer = faturaKalemleriniAc(fatura, dugme, kapsayici, sonra);
      acildi();
      await surer;
    }
  });

  return {
    hatirlatma: hatirlatmaEkrani,
    'gun-sonu': gunSonuEkrani,
    'fatura-tara': faturaTaraEkrani,
    'depo-cari': depoCariEkrani,
    oneri: oneriEkrani,
    'hizli-satis': () => hizliSatisEkrani(),
    musteriler: musterilerEkrani,
    siparisler: siparislerEkrani,
    'mal-kabul': malKabulEkrani,
    gorevler: gorevlerEkrani,
    kasa: kasaEkrani,
    muhasebe: muhasebeEkrani,
    iade: iadeEkrani
  };
};
