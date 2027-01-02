/* global module */
(function () {
  const SAYFA_BOYU = 20;
  const SAYI = new Intl.NumberFormat('tr-TR', { maximumFractionDigits: 2 });
  const PARA = new Intl.NumberFormat('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const GECMIS_ETIKETI = 'Gerçekleşmiş geçmiş alış maliyeti';
  const BOS = '<p class="empty-state" role="status">Seçilen kapsamda grafik için yeterli veri yok.</p>';
  const tarih = (gun) => gun ? gun.split('-').reverse().join('.') : '—';
  const para = (deger, kod) => Number.isFinite(deger) ? PARA.format(deger) + ' ' + (kod === 'TRY' ? 'TL' : kod) : 'Veri yetersiz';
  const sorguYolu = (yol, filtre) => yol + '?' + new URLSearchParams(filtre);
  const pozitifId = (id) => Number.isSafeInteger(Number(id)) && Number(id) > 0;
  const faturaYolu = (id) => '#faturalar?fatura=' + Number(id);

  function gunKaydir(gun, adet) {
    const d = new Date(gun + 'T00:00:00Z');
    d.setUTCDate(d.getUTCDate() + adet);
    return d.toISOString().slice(0, 10);
  }

  function donemler(bas, bit, gunluk) {
    const liste = [];
    for (let ilk = bas; ilk <= bit;) {
      const sonrakiAy = gunKaydir(ilk.slice(0, 7) + '-01', 32).slice(0, 7) + '-01';
      const aySonu = gunKaydir(sonrakiAy, -1);
      const son = gunluk ? ilk : aySonu < bit ? aySonu : bit;
      liste.push({ bas: ilk, bit: son });
      ilk = gunKaydir(son, 1);
    }
    return liste;
  }

  // Kart ve seri Faturalar ekranıyla aynı kesinleşmiş alış alanını kullanır.
  function netAlisNoktalari(ozet, filtre) {
    return (ozet.kesinlesmis_alis?.para_birimleri || []).filter((g) => g.adet > 0).map((g) => ({
      kod: g.para_birimi, deger: g.toplam, kdv: g.kdv, filtre, eskiKabul: g.mal_kabul_adet || 0, adet: g.adet
    }));
  }

  function grafikNoktalari(noktalar) {
    return noktalar.filter((n) => Number.isFinite(n.deger));
  }

  function alisFiyatNoktalari(grup, { bas, bit, depo } = {}) {
    return grafikNoktalari((grup.noktalar || [])
      .filter((n) => (!bas || n.tarih >= bas) && (!bit || n.tarih <= bit) && (!depo || n.depo === depo))
      .map((n) => ({ ...n, etiket: tarih(n.tarih) + ' · ' + n.depo, deger: n.birim_maliyet })));
  }

  function aralikMetni({ bas, bit }) {
    return bas === bit ? tarih(bas) : tarih(bas) + ' – ' + tarih(bit);
  }

  function bolum(alan, baslik, aciklama) {
    const bol = alan.appendChild(document.createElement('section'));
    bol.className = 'card';
    bol.innerHTML = '<h3>' + UI.esc(baslik) + '</h3>' + (aciklama ? '<p class="form-ipucu">' + UI.esc(aciklama) + '</p>' : '');
    return bol;
  }

  function grafikCiz(alan, baslik, noktalar, bicim, ac, aciklama) {
    const bol = bolum(alan, baslik, aciklama);
    const veri = grafikNoktalari(noktalar);
    if (!veri.length) {
      bol.insertAdjacentHTML('beforeend', BOS);
      return;
    }
    const eksi = veri.some((n) => n.deger < 0);
    const olcek = veri.reduce((en, n) => Math.max(en, Math.abs(n.deger)), 0) || 1;
    const liste = bol.appendChild(document.createElement('ul'));
    liste.setAttribute('aria-label', baslik);
    liste.style.cssText = 'list-style:none;padding:0;display:grid;gap:6px';
    const sayfaBar = bol.appendChild(document.createElement('div'));
    sayfaBar.className = 'toolbar';
    sayfaBar.hidden = veri.length <= SAYFA_BOYU;
    sayfaBar.innerHTML = '<button type="button" class="secondary">Önceki</button><span role="status"></span><button type="button" class="secondary">Sonraki</button>';
    const [onceki, durum, sonraki] = sayfaBar.children;
    const sonSayfa = Math.ceil(veri.length / SAYFA_BOYU) - 1;
    let sayfa = 0;
    const sayfayiCiz = () => {
      const gorunen = veri.slice(sayfa * SAYFA_BOYU, (sayfa + 1) * SAYFA_BOYU);
      liste.innerHTML = gorunen.map((n, i) => {
        const genislik = Math.abs(n.deger) / olcek * (eksi ? 50 : 100);
        const bosluk = n.deger < 0 ? 50 - genislik : eksi ? 50 : 0;
        const yazi = UI.esc(bicim(n.deger));
        const icerik = `<span>${UI.esc(n.etiket)}</span><b>${yazi}</b>
          <span aria-hidden="true" style="display:block;flex-basis:100%"><span style="display:block;margin-inline-start:${bosluk}%;width:${genislik}%;height:5px;background:var(--primary);border-radius:4px"></span></span>`;
        const stil = 'display:flex;flex-wrap:wrap;justify-content:space-between;gap:4px 12px;width:100%;min-height:44px;text-align:start;white-space:normal;overflow-wrap:anywhere';
        return '<li>' + (n.yol
          ? `<a class="dugme secondary" style="${stil}" href="${UI.esc(n.yol)}">${icerik}</a>`
          : `<button type="button" class="secondary" style="${stil}" data-grafik-nokta="${i}">${icerik}</button>`) + '</li>';
      }).join('');
      liste.querySelectorAll('[data-grafik-nokta]').forEach((b) => {
        b.addEventListener('click', () => ac(gorunen[Number(b.dataset.grafikNokta)]));
      });
      onceki.disabled = sayfa === 0;
      sonraki.disabled = sayfa === sonSayfa;
      durum.textContent = (sayfa + 1) + ' / ' + (sonSayfa + 1) + ' sayfa';
    };
    onceki.addEventListener('click', () => {
      sayfa--;
      sayfayiCiz();
      if (onceki.disabled) sonraki.focus();
    });
    sonraki.addEventListener('click', () => {
      sayfa++;
      sayfayiCiz();
      if (sonraki.disabled) onceki.focus();
    });
    sayfayiCiz();
  }

  function belgeListesi(kayitlar) {
    return kayitlar.length ? '<ul>' + kayitlar.map((k) => '<li>' + k + '</li>').join('') + '</ul>' : BOS;
  }

  function faturaLinki(id, yazi) {
    return `<a href="${faturaYolu(id)}">${UI.esc(yazi || ('Fatura #' + id))}</a>`;
  }

  async function donemBelgeleri(ayrinti, nokta) {
    const { filtre, kod, eskiKabul } = nokta;
    const acilan = bolum(ayrinti, 'Onaylı faturalar · ' + aralikMetni(filtre) + ' · ' + kod, filtre.tedarikci);
    acilan.innerHTML += '<p role="status">Belgeler yükleniyor…</p>';
    try {
      const liste = await Api.get(sorguYolu('/api/faturalar', filtre));
      if (!acilan.isConnected) return;
      const faturalar = liste.filter((f) => f.durum === 'onaylandi' && f.tarih >= filtre.bas && f.tarih <= filtre.bit
        && f.para_birimi?.trim().toLocaleUpperCase('en-US') === kod);
      acilan.querySelector('[role="status"]').remove();
      acilan.insertAdjacentHTML('beforeend', belgeListesi(faturalar.map((f) => faturaLinki(f.id, f.fatura_no)
        + ' · ' + UI.esc(f.tedarikci_ad || 'Tedarikçi belirtilmemiş') + ' · ' + UI.esc(tarih(f.tarih)))));
      if (liste.length === 500) acilan.insertAdjacentHTML('beforeend', '<p class="form-ipucu">Liste son 500 faturayla sınırlı. Daha dar bir dönem seçebilirsiniz.</p>');
      if (eskiKabul) acilan.insertAdjacentHTML('beforeend', `<p><a href="#mal-kabul">${eskiKabul} eski mal kabul kaydı toplamda yer alıyor</a>.</p>`);
    } catch (err) {
      if (acilan.isConnected) acilan.querySelector('[role="status"]').textContent = err.message;
    }
  }

  async function donemCiz(alan, f, ayrinti) {
    const filtre = { bas: f.bas, bit: f.bit };
    if (f.tedarikci) filtre.tedarikci = f.tedarikci;
    const araliklar = donemler(f.bas, f.bit, f.periyot === 'gunluk').map((a) => ({ ...filtre, ...a }));
    const ozet = (a) => Api.get(sorguYolu('/api/faturalar/ozet', a));
    const toplam = await ozet(filtre);
    if (!alan.isConnected) return;
    const net = netAlisNoktalari(toplam, filtre);
    const kart = bolum(alan, 'KDV dahil net alış', aralikMetni(filtre) + ' · ' + (f.tedarikci || 'Tüm tedarikçiler'));
    if (!net.length) kart.insertAdjacentHTML('beforeend', BOS);
    const tutarlar = kart.appendChild(document.createElement('div'));
    tutarlar.className = 'stat-row';
    for (const n of net) {
      const kutu = tutarlar.appendChild(document.createElement('div'));
      kutu.className = 'stat-tile';
      const etiket = kutu.appendChild(document.createElement('div'));
      etiket.className = 'label';
      etiket.textContent = n.kod;
      const b = kutu.appendChild(document.createElement('button'));
      b.type = 'button';
      b.className = 'secondary value';
      b.dataset.netAlis = n.kod;
      b.textContent = para(n.deger, n.kod);
      b.addEventListener('click', () => ayrinti((a) => donemBelgeleri(a, n)));
    }
    if (toplam.kesinlesmis_alis?.kontrol_bekliyor) {
      kart.insertAdjacentHTML('beforeend', '<p class="form-ipucu">Bu dönemde kontrol bekleyen veya eksik belgeler var. Tutarı bilinmeyen değerler grafiğe girmez.</p>');
    }
    if (!net.length) return;
    const seri = [];
    if (araliklar.length === 1) seri.push(...net);
    else {
      for (let i = 0; i < araliklar.length && alan.isConnected; i += 3) {
        const parca = araliklar.slice(i, i + 3);
        const ozetler = await Promise.all(parca.map(ozet));
        seri.push(...ozetler.flatMap((s, j) => netAlisNoktalari(s, parca[j])));
      }
    }
    if (!alan.isConnected) return;
    for (const { kod } of net) {
      const noktalar = seri.filter((n) => n.kod === kod).map((n) => ({ ...n, etiket: aralikMetni(n.filtre) }));
      const not = 'Veri kesimi ' + tarih(f.bit) + ' · ' + kod + ' · Kesinleşmiş net alış';
      grafikCiz(alan, 'Net alış grafiği · ' + kod, noktalar, (n) => para(n, kod),
        (n) => ayrinti((a) => donemBelgeleri(a, n)), not);
      grafikCiz(alan, 'KDV grafiği · ' + kod, noktalar.map((n) => ({ ...n, deger: n.kdv })), (n) => para(n, kod),
        (n) => ayrinti((a) => donemBelgeleri(a, n)), not);
    }
    if (pozitifId(f.tedarikciId)) {
      const uygunluk = bolum(alan, 'Geçmiş fiyat uygunluğu', aralikMetni(filtre) + ' · KDV dahil');
      const metin = uygunluk.appendChild(document.createElement('p'));
      metin.setAttribute('role', 'status');
      metin.textContent = 'Eşdeğer alışlar karşılaştırılıyor…';
      try {
        const d = await Api.get(sorguYolu('/api/tedarikciler/' + Number(f.tedarikciId) + '/fiyat-uygunlugu', { bas: f.bas, bit: f.bit }));
        metin.textContent = d.yeterli_veri
          ? `${d.kiyasli_urun} karşılaştırılabilir ürünün ${d.en_ucuz_oldugu_urun} tanesinde en düşük ortalama maliyet.`
          : `${d.kiyasli_urun} karşılaştırılabilir ürün var. Değerlendirme için en az ${d.en_az_kiyas} ürün gerekir.`;
      } catch (err) {
        metin.textContent = err.message;
      }
    }
  }

  function kapsamMetni(g) {
    const vergi = { kdv_dahil: 'KDV dahil', kdv_haric: 'KDV hariç', eski_kayit: 'Vergi bazı bilinmiyor' }[g.vergi_bazi];
    const oran = g.vergi_bazi === 'kdv_dahil' && Number.isFinite(g.kdv_orani) ? ' %' + SAYI.format(g.kdv_orani) : '';
    return [g.ambalaj, g.birim, g.para_birimi, vergi ? vergi + oran : null].filter(Boolean).join(' · ');
  }

  async function eskiKabulAc(alan, nokta) {
    const bol = bolum(alan, 'Mal kabul #' + nokta.baglanti.mal_kabul_id, tarih(nokta.tarih));
    try {
      const k = await Api.get('/api/mal-kabul/' + Number(nokta.baglanti.mal_kabul_id));
      if (!bol.isConnected) return;
      const satirlar = nokta.baglanti.kalem_id ? k.kalemler.filter((s) => s.id === nokta.baglanti.kalem_id) : k.kalemler;
      bol.insertAdjacentHTML('beforeend', belgeListesi(satirlar.map((s) =>
        UI.esc(s.ilac_adi) + ' · ' + SAYI.format(s.adet) + ' adet · ' + SAYI.format(s.mf) + ' bedelsiz')));
    } catch (err) {
      if (bol.isConnected) bol.insertAdjacentHTML('beforeend', '<p role="alert">' + UI.esc(err.message) + '</p>');
    }
  }

  async function dagilimCiz(alan, f, ayrinti) {
    const { rapor } = await Api.get(sorguYolu('/api/aylik-rapor/alis', { suzgec: 'ozel', bas: f.bas, bit: f.bit, canli: '1' }));
    if (!alan.isConnected) return;
    const kodlar = new Set(rapor.c_tedarikci.map((t) => t.para_birimi));
    if (!kodlar.size) alan.insertAdjacentHTML('beforeend', BOS);
    for (const kod of kodlar) {
      const liste = rapor.c_tedarikci.filter((t) => t.para_birimi === kod);
      for (const [alanAdi, baslik] of [['toplam', 'Net alış dağılımı'], ['odeme', 'Ödemeler'], ['kalan_borc', 'Dönem sonu borç']]) {
        const veri = liste.filter((t) => alanAdi === 'toplam' ? t.belge_adedi > 0 : t.tedarikci_id)
          .map((t) => ({ ...t, etiket: t.tedarikci, deger: t[alanAdi] }));
        grafikCiz(alan, baslik + ' · ' + kod, veri, (n) => para(n, kod), (n) => ayrinti((a) => {
          const bol = bolum(a, n.tedarikci + ' · ' + baslik, aralikMetni(rapor.donem));
          if (alanAdi !== 'toplam') {
            bol.insertAdjacentHTML('beforeend',
              `<a href="#tedarikciler?q=${encodeURIComponent(n.tedarikci)}">Tedarikçinin cari hesabına git</a>`);
            return;
          }
          bol.insertAdjacentHTML('beforeend', belgeListesi(n.belgeler.map((b) => b.kaynak === 'fatura'
            ? faturaLinki(b.id) : `<button type="button" class="secondary" data-kabul="${Number(b.id)}">Mal kabul #${Number(b.id)}</button>`)));
          bol.querySelectorAll('[data-kabul]').forEach((b) => b.addEventListener('click', () => {
            ayrinti((hedef) => eskiKabulAc(hedef, { baglanti: { mal_kabul_id: Number(b.dataset.kabul) } }));
          }));
        }), aralikMetni(rapor.donem) + ' · Veri kesimi ' + tarih(rapor.donem.referans_gun));
      }
    }
  }

  function fiyatGrafigi(alan, grup, filtre, ayrinti, baslik) {
    const veri = alisFiyatNoktalari(grup, filtre);
    const noktalar = [...veri].reverse().map((n) => ({
      ...n, yol: pozitifId(n.baglanti?.fatura_id) ? faturaYolu(n.baglanti.fatura_id) : null
    }));
    grafikCiz(alan, baslik, noktalar, (n) => para(n, grup.para_birimi),
      (n) => ayrinti((a) => eskiKabulAc(a, n)),
      kapsamMetni(grup) + ' · Son kayıt ' + tarih(veri.at(-1)?.tarih));
    if (veri.length === 1) alan.insertAdjacentHTML('beforeend', '<p class="form-ipucu">Değişimi ölçmek için en az iki alış gerekir.</p>');
  }

  async function fiyatCiz(alan, f, ayrinti) {
    const filtre = { bas: f.bas, bit: f.bit };
    const yol = '/api/faturalar/alis-gecmisi/';
    const [gecmis, kiyas] = await Promise.all([
      Api.get(sorguYolu(yol + 'urun/' + f.urun, { vergi: f.vergi })),
      Api.get(sorguYolu(yol + 'depo-kiyasi', { ...filtre, ilac_id: f.urun, vergi: f.vergi, limit: 500 }))
    ]);
    if (!alan.isConnected) return;
    const govde = bolum(alan, GECMIS_ETIKETI, gecmis.ad + ' · ' + aralikMetni(filtre));
    const gruplar = gecmis.gruplar.filter((g) => alisFiyatNoktalari(g, filtre).length);
    if (!gruplar.length) {
      govde.insertAdjacentHTML('beforeend', BOS);
      return;
    }
    const etiket = govde.appendChild(document.createElement('label'));
    etiket.textContent = 'Ürün kapsamı ';
    const sec = etiket.appendChild(document.createElement('select'));
    gruplar.forEach((g, i) => sec.add(new Option(kapsamMetni(g), i)));
    etiket.hidden = gruplar.length === 1;
    const grafikler = govde.appendChild(document.createElement('div'));
    const grupCiz = () => {
      const grup = gruplar[Number(sec.value)];
      grafikler.replaceChildren();
      const depoEtiket = grafikler.appendChild(document.createElement('label'));
      depoEtiket.textContent = 'Fiyat geçmişinde depo ';
      const depo = depoEtiket.appendChild(document.createElement('select'));
      depo.add(new Option('Tüm depolar', ''));
      const adlar = new Set(alisFiyatNoktalari(grup, filtre).map((n) => n.depo));
      for (const ad of adlar) depo.add(new Option(ad, ad));
      const gecmisAlan = grafikler.appendChild(document.createElement('div'));
      const gecmisiCiz = () => {
        gecmisAlan.replaceChildren();
        fiyatGrafigi(gecmisAlan, grup, { ...filtre, depo: depo.value }, ayrinti, 'Birim maliyet geçmişi');
      };
      depo.addEventListener('change', gecmisiCiz);
      gecmisiCiz();
      const alis = kiyas.urunler.find((u) => u.anahtar === grup.anahtar);
      if (!alis || alis.depolar.length < 2) {
        const not = !alis && kiyas.toplam_sayfa > 1 ? 'Bu ürün kapsamı sunucunun kıyas sınırının dışında.'
          : 'Depo kıyası için iki depodan eşdeğer alış gerekir.';
        grafikler.insertAdjacentHTML('beforeend', '<p class="form-ipucu">' + not + '</p>');
        return;
      }
      const noktalar = alis.depolar.map((d) => ({
        etiket: d.depo + ' · son alış ' + tarih(d.son_tarih), deger: d.ortalama, tarih: d.son_tarih, baglanti: d.son_baglanti,
        yol: pozitifId(d.son_baglanti?.fatura_id) ? faturaYolu(d.son_baglanti.fatura_id) : null
      }));
      grafikCiz(grafikler, 'Depo başına ağırlıklı ortalama', noktalar, (n) => para(n, grup.para_birimi),
        (n) => ayrinti((a) => eskiKabulAc(a, n)),
        kapsamMetni(grup) + ' · Son kayıt ' + tarih(alis.veri_tarihi) + ' · Noktalar son alış belgesini açar.');
    };
    sec.addEventListener('change', grupCiz);
    grupCiz();
  }

  async function stokCiz(alan, f, ayrinti) {
    const d = await Api.get(sorguYolu('/api/raporlar/alis-stok-analizi/urun/' + f.urun, { gun: f.gun }));
    if (!alan.isConnected) return;
    const kapsami = d.ad + ' · Son ' + d.gun + ' gün · Veri kesimi ' + tarih(d.bugun);
    const detay = (n) => ayrinti((a) => {
      const bol = bolum(a, n.etiket + ' · ' + d.ad, 'Kaynak listesi en çok ' + d.kaynaklar.sinir + ' kayıt gösterir.');
      const kayitlar = d.kaynaklar[n.kaynak];
      const satirlar = kayitlar.map((k) => {
        if (pozitifId(k.baglanti?.fatura_id)) return faturaLinki(k.baglanti.fatura_id, k.belge_no) + ' · ' + UI.esc(tarih(k.tarih));
        const ad = k.parti_no || (k.satis_id ? 'Satış #' + k.satis_id : k.belge_no || k.depo || 'İşlem');
        const adet = k.adet ?? k.miktar ?? k.ucretli_adet;
        return UI.esc(ad) + (k.tarih ? ' · ' + UI.esc(tarih(k.tarih)) : '') + (Number.isFinite(adet) ? ' · ' + SAYI.format(adet) + ' adet' : '');
      });
      bol.insertAdjacentHTML('beforeend', belgeListesi(satirlar));
    });
    grafikCiz(alan, 'Alış, satış ve stok adedi', [
      { etiket: 'Alınan', deger: d.alis.alim ? d.alis.gelen_adet : null, kaynak: 'alislar' },
      { etiket: 'Net satılan', deger: d.satis.gelir === null ? null : d.satis.net_satilan_adet, kaynak: 'satislar' },
      { etiket: 'Kalan stok', deger: d.stok.kalan, kaynak: 'stok_partileri' }
    ], (n) => SAYI.format(n) + ' adet', detay, kapsami);
    grafikCiz(alan, 'Gerçekleşen gelir ve maliyet', [
      { etiket: 'Satış geliri', deger: d.satis.gelir, kaynak: 'satislar' },
      { etiket: 'Satılan ürün maliyeti', deger: d.satis.satilan_urun_maliyeti, kaynak: 'satislar' },
      { etiket: 'Brüt kâr', deger: d.satis.brut_kar, kaynak: 'satislar' },
      { etiket: 'Kalan stok maliyeti', deger: d.stok.stok_maliyeti, kaynak: 'stok_partileri' }
    ], (n) => para(n, 'TRY'), detay, kapsami);
    for (const b of d.belirsizlik) alan.insertAdjacentHTML('beforeend', '<p class="form-ipucu">' + UI.esc(b.mesaj) + '</p>');
  }

  async function degisimCiz(alan, f, ayrinti) {
    const d = await Api.get(sorguYolu('/api/aylik-rapor/harcama-degisimi', { ay: f.ay }));
    if (!alan.isConnected) return;
    const ac = (n) => ayrinti((a) => {
      const bol = bolum(a, n.etiket, n.aciklama);
      bol.insertAdjacentHTML('beforeend', belgeListesi([d.onceki_ay, f.ay].map((ay) =>
        `<a href="#raporlar?tip=alis-ozeti&amp;canli=1&amp;ay=${encodeURIComponent(ay)}">${UI.esc(ay)} alış özeti ve belgeleri</a>`)));
    });
    const kapsam = d.onceki_ay + ' → ' + f.ay + (d.ay_tamamlanmadi ? ' · Devam eden ay' : '');
    if (!d.para_birimleri.length) alan.insertAdjacentHTML('beforeend', BOS);
    else for (const p of d.para_birimleri) {
      const bicim = (n) => para(n, p.para_birimi);
      grafikCiz(alan, 'İki dönem net alış · ' + p.para_birimi, [
        { etiket: d.onceki_ay, deger: p.onceki_belge ? p.onceki_toplam : null },
        { etiket: f.ay, deger: p.guncel_belge ? p.guncel_toplam : null }
      ], bicim, ac, kapsam);
      const noktalar = p.hesaplanabilir ? p.bilesenler.filter((b) => b.tutar !== 0).map((b) => ({
        etiket: b.ad, deger: b.tutar, aciklama: b.aciklama
      })) : [];
      if (p.aciklanamayan?.tutar) noktalar.push({ etiket: 'Açıklanamayan fark', deger: p.aciklanamayan.tutar });
      grafikCiz(alan, 'Harcama değişiminin nedenleri · ' + p.para_birimi, noktalar, bicim, ac, p.neden || kapsam);
    }
  }

  function ciz(container, { admin, sorgu } = {}) {
    const bugun = UI.bugun();
    const tedarikci = sorgu?.get('tedarikci') || '';
    container.innerHTML = `
      <form class="toolbar">
        <label>Grafik <select name="tur" aria-label="Grafik"><option value="donem">Dönem ve tedarikçi alışları</option>
          <option value="fiyat">Ürün fiyat geçmişi ve depo kıyası</option><option value="stok">Ürün stok ve kârlılığı</option>
          ${admin ? '<option value="dagilim">Tedarikçi dağılımı, borç ve ödemeler</option><option value="degisim">Aylık harcama değişimi</option>' : ''}</select></label>
        <label data-mod="donem">Tedarikçi <input name="tedarikci" list="fg-tedarikciler" maxlength="200" value="${UI.esc(tedarikci)}" placeholder="Tüm tedarikçiler"></label><datalist id="fg-tedarikciler"></datalist>
        <div data-mod="donem" class="form-actions"><label>Görünüm <select name="periyot"><option value="aylik">Aylık</option><option value="gunluk">Günlük</option></select></label>
          <button type="button" class="secondary" data-yil>Bu yıl</button></div>
        <label data-mod="donem fiyat dagilim">Başlangıç <input type="date" name="bas" value="${UI.esc(sorgu?.get('bas') || bugun.slice(0, 7) + '-01')}" max="${bugun}"></label>
        <label data-mod="donem fiyat dagilim">Bitiş <input type="date" name="bit" value="${UI.esc(sorgu?.get('bit') || bugun)}" max="${bugun}"></label>
        <div data-mod="fiyat stok" class="form-actions" hidden><label>Ürün adı veya barkod <input type="search" name="arama" maxlength="60"></label>
          <button type="button" name="ara" class="secondary">Ürün ara</button>
          <label>Ürün <select name="urun" aria-label="Ürün"><option value="">Ürün seçin</option></select></label>
          <span data-urun-durum role="status"></span></div>
        <label data-mod="fiyat" hidden>Vergi bazı <select name="vergi"><option value="dahil">KDV dahil</option><option value="haric">KDV hariç</option></select></label>
        <label data-mod="stok" hidden>Dönem <select name="gun">${[30, 90, 180, 365].map((g) => '<option value="' + g + '">Son ' + g + ' gün</option>').join('')}</select></label>
        <label data-mod="degisim" hidden>Ay <input type="month" name="ay" value="${bugun.slice(0, 7)}" max="${bugun.slice(0, 7)}"></label>
        <button type="submit">Grafiği göster</button>
      </form>
      <p data-yukleme role="status"></p><div data-grafikler></div><div data-grafik-ayrinti></div>`;
    const form = container.querySelector('form');
    const alan = container.querySelector('[data-grafikler]');
    const detay = container.querySelector('[data-grafik-ayrinti]');
    const durum = container.querySelector('[data-yukleme]');
    const modlar = { donem: donemCiz, fiyat: fiyatCiz, stok: stokCiz, dagilim: dagilimCiz, degisim: degisimCiz };
    const ayrinti = (goster) => {
      const donus = detay.contains(document.activeElement) ? detay.donus : document.activeElement;
      const kapat = document.createElement('button');
      kapat.type = 'button';
      kapat.className = 'secondary';
      kapat.textContent = 'Kayıtları kapat';
      kapat.addEventListener('click', () => {
        detay.replaceChildren();
        if (donus?.isConnected) donus.focus();
      });
      const hedef = document.createElement('div');
      hedef.tabIndex = -1;
      detay.replaceChildren(kapat, hedef);
      detay.donus = donus;
      goster(hedef);
      hedef.focus();
    };
    let aramaIstegi = 0;
    const urunAra = async () => {
      const sira = ++aramaIstegi;
      const urunDurum = container.querySelector('[data-urun-durum]');
      form.elements.urun.replaceChildren(new Option('Ürün seçin', ''));
      const q = form.elements.arama.value.trim();
      if (q.length < 2) { urunDurum.textContent = 'En az iki karakter girin.'; return; }
      urunDurum.textContent = 'Ürünler aranıyor…';
      try {
        const liste = await Api.get(sorguYolu('/api/faturalar/yardim/urun-ara', { q }));
        if (sira !== aramaIstegi || !form.isConnected) return;
        for (const u of liste) form.elements.urun.add(new Option(u.ad + (u.barkod ? ' · ' + u.barkod : ''), u.id));
        if (liste.length === 1) form.elements.urun.value = liste[0].id;
        urunDurum.textContent = liste.length ? liste.length + ' ürün bulundu.' : 'Ürün bulunamadı.';
      } catch (err) {
        if (sira === aramaIstegi) urunDurum.textContent = err.message;
      }
    };
    form.elements.ara.addEventListener('click', urunAra);
    form.elements.arama.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); urunAra(); }
    });
    form.elements.tur.addEventListener('change', () => {
      for (const e of form.querySelectorAll('[data-mod]')) {
        const gorunur = e.dataset.mod.split(' ').includes(form.elements.tur.value);
        e.hidden = !gorunur;
        for (const input of e.querySelectorAll('input, select, button')) input.disabled = !gorunur;
      }
      alan.replaceChildren();
      detay.replaceChildren();
      durum.textContent = '';
      if (form.elements.tur.value === 'donem') form.requestSubmit();
    });
    form.querySelector('[data-yil]').addEventListener('click', () => {
      form.elements.bas.value = bugun.slice(0, 4) + '-01-01';
      form.elements.bit.value = bugun;
      form.elements.periyot.value = 'aylik';
      form.requestSubmit();
    });
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = Object.fromEntries(new FormData(form));
      if (f.tedarikci && f.tedarikci.trim() === tedarikci) f.tedarikciId = sorgu?.get('tedarikci_id');
      const hedef = document.createElement('div');
      alan.replaceChildren(hedef);
      detay.replaceChildren();
      if (f.tur === 'donem' || f.tur === 'fiyat' || f.tur === 'dagilim') {
        const sinir = f.periyot === 'gunluk' ? 14 : f.tur === 'fiyat' ? 731 : 366;
        if (!f.bas || !f.bit || f.bas > f.bit || f.bit > gunKaydir(f.bas, sinir - 1) || f.bit > bugun) {
          durum.textContent = 'Geçerli bir dönem seçin. Bu görünüm en çok ' + sinir + ' günü kapsar.';
          return;
        }
      }
      if ((f.tur === 'fiyat' || f.tur === 'stok') && !pozitifId(f.urun)) {
        durum.textContent = 'Arama sonuçlarından bir ürün seçin.';
        return;
      }
      if (f.tur === 'degisim' && !f.ay) { durum.textContent = 'Bir ay seçin.'; return; }
      durum.textContent = 'Grafik verileri yükleniyor…';
      try {
        await modlar[f.tur](hedef, f, ayrinti);
        if (hedef.isConnected) durum.textContent = '';
      } catch (err) {
        if (hedef.isConnected) durum.textContent = err.message;
      }
    });
    Api.get('/api/faturalar/yardim/tedarikciler').then((liste) => {
      if (!form.isConnected) return;
      const adlar = new Set(liste.map((t) => t.ad).filter(Boolean));
      for (const ad of adlar) form.querySelector('datalist').appendChild(new Option(ad, ad));
    }).catch(() => {});
    form.elements.tur.dispatchEvent(new Event('change'));
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = { netAlisNoktalari, alisFiyatNoktalari, donemler, grafikNoktalari, GECMIS_ETIKETI, BOS };
  } else {
    window.FaturaAnalizleri = { ciz };
  }
})();
