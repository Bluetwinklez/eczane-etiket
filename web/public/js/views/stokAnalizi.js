/* global SayfaIsleri */
// Stok Analizi: hangi urun cok gidiyor, hangisi gitmiyor, hangisi bitecek; SKT takibi ve Excel.
(function () {
  const esc = (s) => UI.esc(s == null ? '' : s);
  const ROZET = {
    cok_satan: 'ok', satmayan: 'muted', bitecek: 'warn', tukendi: 'danger', yavas: 'muted',
    skt_riskli: 'warn', miadi_gecmis: 'danger', yukselen: 'ok', dusen: 'warn', gecen_yil_yuksek: 'warn'
  };
  const SUZGECLER = [
    ['', 'Tümü'],
    ['cok_satan', 'Çok satan'],
    ['yukselen', 'Satışı artan'],
    ['dusen', 'Satışı düşen'],
    ['bitecek', 'Bitecek / tükenen'],
    ['satmayan', 'Satmayan'],
    ['yavas', 'Yavaş giden'],
    ['skt_riskli', 'SKT riski'],
    ['miadi_gecmis', 'Miadı geçmiş'],
    ['gecen_yil_yuksek', 'Geçen yıl daha çok']
  ];
  let d = null;
  let durum;

  // Uzun liste pilotu: SANAL_ESIK'ten uzun ürün/SKT tablosunda yalnız görünen satırlar (± tampon) DOM'da
  // durur; boşluk satırları kaydırma boyunu korur. aria-rowcount/aria-rowindex ekran okuyucuya gerçek
  // satır sayısını ve sırayı bildirir. Odaktaki satır silinmez; yazdırmada bütün satırlar çizilir.
  const SANAL_ESIK = 60;
  const SANAL_TAMPON = 8;
  const SANAL_ILK = 30;
  let sanal = null;

  function sanalSira(i) {
    return sanal ? ` aria-rowindex="${i + 2}" data-sanal="${i}"` : '';
  }

  function sanalBaslat(satirlar, sutun, satirHtml) {
    sanalBirak();
    if (satirlar.length <= SANAL_ESIK) return satirlar.map((s, i) => satirHtml(s, i)).join('');
    sanal = { satirlar, sutun, satirHtml, bas: 0, bit: Math.min(SANAL_ILK, satirlar.length), h: 0, tbody: null, kare: 0 };
    const bosluk = (ad) => `<tr class="sa-bosluk" data-bosluk="${ad}" aria-hidden="true"><td colspan="${sutun}" style="padding:0;border:0;height:0"></td></tr>`;
    return bosluk('ust') + satirlar.slice(0, sanal.bit).map((s, i) => satirHtml(s, i)).join('') + bosluk('alt');
  }

  function sanalBirak() {
    if (!sanal) return;
    cancelAnimationFrame(sanal.kare);
    document.removeEventListener('scroll', sanal.dinle, true);
    window.removeEventListener('resize', sanal.dinle);
    window.removeEventListener('beforeprint', sanal.yazdirOnce);
    window.removeEventListener('afterprint', sanal.dinle);
    sanal = null;
  }

  // innerHTML yazıldıktan sonra tabloya bağlanır.
  function sanalBagla(kok) {
    if (!sanal || sanal.tbody) return;
    const s = sanal;
    s.tbody = kok.querySelector('#sa-icerik tbody');
    s.tbody.closest('table').setAttribute('aria-rowcount', String(s.satirlar.length + 1));
    s.tbody.closest('table').querySelector('thead tr').setAttribute('aria-rowindex', '1');
    s.ust = s.tbody.querySelector('[data-bosluk="ust"] td');
    s.alt = s.tbody.querySelector('[data-bosluk="alt"] td');
    const satirlar = s.tbody.querySelectorAll('tr[data-sanal]');
    s.h = Math.max(20, (satirlar[satirlar.length - 1].getBoundingClientRect().bottom - satirlar[0].getBoundingClientRect().top) / satirlar.length || 0);
    s.dinle = () => {
      if (s.kare) return;
      s.kare = requestAnimationFrame(() => {
        s.kare = 0;
        sanalGuncelle(s);
      });
    };
    s.yazdirOnce = () => sanalPencere(s, 0, s.satirlar.length);
    // Tab/Shift+Tab pencere kenarındaki satıra gelince pencere hemen genişler: kaydırma güncellemesi
    // (requestAnimationFrame) gecikse ya da tuşa hızlı basılsa da odak tablodan dışarı kaçmaz.
    s.tbody.addEventListener('focusin', (e) => {
      const tr = e.target.closest?.('tr[data-sanal]');
      if (!tr || s !== sanal) return;
      const i = Number(tr.dataset.sanal);
      const bas = i <= s.bas ? Math.max(0, s.bas - SANAL_TAMPON) : s.bas;
      const bit = i >= s.bit - 1 ? Math.min(s.satirlar.length, s.bit + SANAL_TAMPON) : s.bit;
      if (bas !== s.bas || bit !== s.bit) sanalPencere(s, bas, bit);
    });
    document.addEventListener('scroll', s.dinle, { capture: true, passive: true });
    window.addEventListener('resize', s.dinle);
    window.addEventListener('beforeprint', s.yazdirOnce);
    window.addEventListener('afterprint', s.dinle);
    sanalGuncelle(s);
  }

  function sanalGuncelle(s) {
    if (s !== sanal) return;
    if (!s.tbody.isConnected) return sanalBirak();
    if (!s.tbody.offsetParent) return; // saklı sayfa
    const n = s.satirlar.length;
    const ust = s.tbody.getBoundingClientRect().top;
    let bas = Math.max(0, Math.min(n, Math.floor(-ust / s.h) - SANAL_TAMPON));
    let bit = Math.max(bas, Math.min(n, Math.ceil((window.innerHeight - ust) / s.h) + SANAL_TAMPON));
    // Klavye odağındaki satır pencereden çıkarılmaz (yakınsa pencere ona kadar genişler).
    const odak = document.activeElement?.closest?.('tr[data-sanal]');
    if (odak && s.tbody.contains(odak)) {
      const i = Number(odak.dataset.sanal);
      if (i < bas && bit - i <= 200) bas = i;
      if (i >= bit && i + 1 - bas <= 200) bit = i + 1;
    }
    if (bas !== s.bas || bit !== s.bit) sanalPencere(s, bas, bit);
  }

  function sanalPencere(s, bas, bit) {
    const satirHtml = (i) => s.satirHtml(s.satirlar[i], i);
    const aralik = (a, b) => Array.from({ length: Math.max(0, b - a) }, (_, k) => satirHtml(a + k)).join('');
    const ustSatir = s.ust.parentElement;
    const altSatir = s.alt.parentElement;
    const odak = document.activeElement?.closest?.('tr[data-sanal]');
    if (odak && s.tbody.contains(odak) && (Number(odak.dataset.sanal) < bas || Number(odak.dataset.sanal) >= bit)) {
      // Uzak satırdaki odak belgeye düşmesin: tablo kutusu odağı alır, Tab oradan devam eder.
      const kutu = s.tbody.closest('.tablo-kaydir');
      kutu.tabIndex = -1;
      kutu.focus({ preventScroll: true });
    }
    if (bit <= s.bas || bas >= s.bit) {
      for (const tr of s.tbody.querySelectorAll('tr[data-sanal]')) tr.remove();
      ustSatir.insertAdjacentHTML('afterend', aralik(bas, bit));
    } else {
      for (const tr of s.tbody.querySelectorAll('tr[data-sanal]')) {
        const i = Number(tr.dataset.sanal);
        if (i < bas || i >= bit) tr.remove();
      }
      if (bas < s.bas) ustSatir.insertAdjacentHTML('afterend', aralik(bas, s.bas));
      if (bit > s.bit) altSatir.insertAdjacentHTML('beforebegin', aralik(s.bit, bit));
    }
    s.bas = bas;
    s.bit = bit;
    s.ust.style.height = `${bas * s.h}px`;
    s.alt.style.height = `${(s.satirlar.length - bit) * s.h}px`;
  }

  function kart(ad, deger, alt, suz) {
    const secili = suz != null && durum.suzgec === suz && durum.sekme === 'urun';
    const govde = `<small class="form-ipucu">${ad}</small><h2 style="margin:4px 0 0">${deger}</h2>${alt ? `<small class="form-ipucu">${alt}</small>` : ''}`;
    return suz == null
      ? `<div class="card" style="margin:0;padding:14px">${govde}</div>`
      : `<button type="button" class="card secondary" data-suz="${suz}" aria-pressed="${secili}" style="margin:0;padding:14px;text-align:left;border-radius:var(--radius-lg);font-weight:400${secili ? ';outline:2px solid var(--primary)' : ''}">${govde}</button>`;
  }

  function urunTablosu(kok) {
    const uyan = d.urunler;
    const sira = durum.siralar.urun;
    const baslik = (k, e) => `<th><button type="button" class="fa-sirala" data-sira="${k}" aria-pressed="${sira === k}">${e}${sira === k ? ' ▼' : ''}</button></th>`;
    kok.querySelector('#sa-icerik').innerHTML = `
      <div class="toolbar" style="margin:0 0 10px;flex-wrap:wrap">
        ${SUZGECLER.map(([k, e]) => `<button type="button" class="${durum.suzgec === k ? '' : 'secondary'}" data-suz="${k}" aria-pressed="${durum.suzgec === k}">${e}</button>`).join('')}
        ${d.siparis_idleri.length ? '<button type="button" class="secondary" id="sa-siparis" title="Satış hızına göre bu listedeki ürünlerden taslak sipariş">Sipariş önerisi</button>' : ''}
      </div>
      ${
        uyan.length
          ? `<div class="tablo-kaydir"><table><thead><tr>${baslik('ad', 'Ürün')}<th>Durum</th><th>ABC</th>${baslik('stok', 'Stok')}${baslik('stok_degeri', 'Stok değeri')}${baslik('adet', `Satış (${d.ozet.gun} gün)`)}${baslik('ciro', 'Ciro')}${baslik('yetecek_gun', 'Kaç gün yeter')}${baslik('satilmayan_gun', 'Son satış')}<th>En yakın SKT</th>${baslik('skt_risk_deger', 'SKT riski')}</tr></thead><tbody>
          ${sanalBaslat(uyan, 11, (u, i) => `<tr${sanalSira(i)}><td><button type="button" class="fa-sirala" data-kart="${u.id}" title="İlaç kartını aç" style="text-align:left">${esc(u.ad)}</button>${u.kategori ? `<br><small class="form-ipucu">${esc(u.kategori)}</small>` : ''}</td>
              <td>${u.etiketler.map((e) => `<span class="badge ${ROZET[e]}">${esc(d.etiket_adlari[e])}</span>`).join(' ')}</td>
              <td>${u.abc}</td><td>${u.stok}</td><td>${UI.tl(u.stok_degeri)}</td>
              <td>${u.adet}${u.gecen_yil_adet ? ` <small class="form-ipucu" title="Geçen yıl aynı dönemde ${u.gecen_yil_adet} kutu">· geçen yıl ${u.gecen_yil_adet}</small>` : ''}${u.degisim !== null ? ` <small class="form-ipucu" title="Önceki ${d.ozet.gun} günde ${u.onceki_adet}">${u.degisim > 0 ? '▲' : u.degisim < 0 ? '▼' : '='} %${Math.abs(u.degisim)}</small>` : u.adet && !u.onceki_adet ? ' <small class="form-ipucu">yeni</small>' : ''}</td>
              <td>${UI.tl(u.ciro)}</td>
              <td>${u.yetecek_gun === null ? (u.stok > 0 ? '<small class="form-ipucu">satış yok</small>' : '—') : `${u.yetecek_gun} gün`}</td>
              <td>${u.son_satis ? `${UI.tarih(u.son_satis)}<br><small class="form-ipucu">${u.satilmayan_gun} gün önce</small>` : '<small class="form-ipucu">hiç satılmadı</small>'}</td>
              <td>${u.en_yakin_skt ? UI.tarih(u.en_yakin_skt) : '—'}</td>
              <td>${u.skt_risk_adet ? `${u.skt_risk_adet} adet<br><small class="form-ipucu">${UI.tl(u.skt_risk_deger)}</small>` : '—'}</td></tr>`
          )}</tbody></table></div>`
          : '<div class="empty-state">Bu süzgece uyan ürün yok.</div>'
      }`;
  }

  function sktTablosu(kok) {
    kok.querySelector('#sa-icerik').innerHTML = d.skt.length
      ? `<p class="form-ipucu" style="margin-top:0">Miadı geçmiş ya da ${d.esikler.skt_ufuk} gün içinde dolacak partiler. "Satılır" sütunu, son ${d.ozet.gun} günün satış hızıyla ve en yakın SKT'li parti önce verilerek (FEFO) miat dolmadan kaç kutunun satılabileceğini tahmin eder.</p>
        <div class="tablo-kaydir"><table><thead><tr><th>Ürün</th><th>Parti</th><th>SKT</th><th>Kalan</th><th>Miktar</th><th>Satılır</th><th>Riskli</th><th>Riskli tutar</th><th>Öneri</th></tr></thead><tbody>
        ${sanalBaslat(d.skt, 9, (p, i) => `<tr${sanalSira(i)}><td><button type="button" class="fa-sirala" data-kart="${p.ilac_id}" title="İlaç kartını aç" style="text-align:left">${esc(p.ad)}</button></td><td>${esc(p.parti_no || '—')}</td><td>${UI.tarih(p.skt)}</td>
            <td style="white-space:nowrap"><span class="badge ${p.kalan_gun < 0 ? 'danger' : p.kalan_gun <= 90 ? 'warn' : 'muted'}">${p.kalan_gun < 0 ? `${-p.kalan_gun} gün geçti` : `${p.kalan_gun} gün`}</span></td>
            <td>${p.miktar}</td><td>${p.satilabilir}</td><td>${p.risk ? `<b>${p.risk}</b>` : '0'}</td><td>${p.risk ? UI.tl(p.risk_deger) : '—'}</td><td><small>${esc(p.oneri)}</small></td></tr>`
        )}</tbody></table></div>
        <p class="form-ipucu"><a href="#depo-iade">Depoya iade</a> · <a href="#transferler">Şube transferi</a> · <a href="#kampanyalar">Kampanya</a> · <a href="#kalite">İmha tutanağı</a></p>`
      : `<div class="empty-state">Miadı geçmiş ya da ${d.esikler.skt_ufuk} gün içinde dolacak parti yok.</div>`;
  }

  // Alis fiyati girilmemis urunun satisi kara katilmaz
  const eksik = (n) => (n ? `<br><small class="form-ipucu">${n} ürünün maliyeti eksik</small>` : '');

  // Kategori ve tedarikci (urunun en son alindigi depo) bazinda toplamlar
  function grupTablosu(kok) {
    const tablo = (baslik, liste, ad) => `<h4 style="margin:4px 0 6px">${baslik}</h4>
      <div class="tablo-kaydir"><table><thead><tr><th>${ad}</th><th>Ürün</th><th>Satış (${d.ozet.gun} gün)</th><th>Ciro</th><th>Brüt kâr</th><th>Stok değeri</th><th>Satmayan</th><th>Bitecek</th><th>SKT riski</th></tr></thead><tbody>
      ${liste
        .map(
          (g) => `<tr><td>${esc(g.ad)}</td><td>${g.urun}</td><td>${g.adet}</td><td>${UI.tl(g.ciro)}</td><td>${UI.tl(g.kar)}${eksik(g.maliyeti_eksik)}</td><td>${UI.tl(g.stok_degeri)}</td>
            <td>${g.satmayan ? `${g.satmayan}<br><small class="form-ipucu">${UI.tl(g.satmayan_deger)}</small>` : '—'}</td><td>${g.bitecek || '—'}</td><td>${g.skt_risk_deger ? UI.tl(g.skt_risk_deger) : '—'}</td></tr>`
        )
        .join('')}</tbody></table></div>`;
    kok.querySelector('#sa-icerik').innerHTML = `${tablo('Kategoriye göre', d.kategoriler, 'Kategori')}
      <div style="height:14px"></div>${tablo('Tedarikçiye göre', d.tedarikciler, 'Tedarikçi')}
      <p class="form-ipucu">Tedarikçi: ürünün bu şubede en son mal kabulle alındığı depo. Alım kaydı olmayan ürünler ayrı satırda.</p>`;
  }

  function ciz(kok) {
    const o = d.ozet;
    kok.querySelector('#sa-kartlar').innerHTML = [
      kart('Stok değeri (alış)', UI.tl(o.stok_degeri), `${o.urun} ürün`),
      kart(`Ciro · ${o.gun} gün`, UI.tl(o.ciro), `Brüt kâr ${UI.tl(o.kar)}${o.maliyeti_eksik ? ` · ${o.maliyeti_eksik} ürünün maliyeti eksik` : ''}`),
      kart('Çok satan', o.cok_satan, `İlk 10 ürün cironun ${UI.yuzde(o.ilk10_pay)}'i`, 'cok_satan'),
      kart('Bitecek / tükenen', o.bitecek, `${d.esikler.bitecek} günden az yetenler`, 'bitecek'),
      kart('Satmayan', o.satmayan, `Bağlı para ${UI.tl(o.satmayan_deger)}`, 'satmayan'),
      kart('Yavaş giden', o.yavas, `${d.esikler.yavas} günden uzun yetenler`, 'yavas'),
      kart('SKT riski', o.skt_riskli, `Riskli tutar ${UI.tl(o.skt_risk_deger)}`, 'skt_riskli'),
      kart('Miadı geçmiş', o.miadi_gecmis, 'Satıştan çekilmeli', 'miadi_gecmis'),
      kart('Geçen yıl daha çok', o.gecen_yil_yuksek, `Geçen yıl bu dönemde ${o.gecen_yil_satilan} kutu`, 'gecen_yil_yuksek')
    ].join('');
    kok.querySelectorAll('[data-sekme]').forEach((b) => {
      const s = b.dataset.sekme === durum.sekme;
      b.className = s ? '' : 'secondary';
      b.setAttribute('aria-pressed', String(s));
    });
    kok.querySelector('#sa-excel').href = `/api/stok-analizi/excel?gun=${durum.gun}`;
    sanalBirak();
    if (durum.sekme === 'skt') sktTablosu(kok);
    else if (durum.sekme === 'grup') grupTablosu(kok);
    else urunTablosu(kok);
    sanalBagla(kok);
    kok.querySelector('#sa-sayi').textContent = durum.sekme === 'grup'
      ? `Kategori ${d.kategoriler.length} / ${d.grup_toplamlari.kategoriler} · Tedarikçi ${d.tedarikciler.length} / ${d.grup_toplamlari.tedarikciler}`
      : `${(d.urunler || d.skt).length} / ${d.toplam}`;
    kok.querySelector('#sa-devam').disabled = durum.offset >= d.toplam;
  }

  let yuklemeNo = 0;
  async function yukle(kok, devam = false) {
    const icerik = kok.querySelector('#sa-icerik');
    if (!icerik?.isConnected) return;
    const no = ++yuklemeNo;
    const baslangic = devam ? durum.offset : 0;
    const sekme = durum.sekme;
    const params = new URLSearchParams({
      gun: durum.gun, sekme, q: durum.aramalar[sekme], sirala: durum.siralar[sekme],
      suzgec: durum.suzgec, limit: 100, offset: baslangic, surum: devam ? d.surum : ''
    });
    const daha = kok.querySelector('#sa-devam');
    daha.disabled = true;
    icerik.querySelector('#sa-siparis')?.setAttribute('disabled', '');
    if (!d) icerik.innerHTML = '<div class="empty-state">Hesaplanıyor…</div>';
    try {
      const gelen = await Api.get('/api/stok-analizi?' + params);
      if (no !== yuklemeNo || !icerik.isConnected) return;
      devam = devam && !gelen.yenilendi;
      if (devam) {
        for (const alan of ['urunler', 'skt', 'kategoriler', 'tedarikciler']) {
          if (gelen[alan]) gelen[alan] = d[alan].concat(gelen[alan]);
        }
      }
      d = gelen;
      durum.offset = (devam ? baslangic : 0) + 100;
      ciz(kok);
    } catch (err) {
      if (no !== yuklemeNo || !icerik.isConnected) return;
      if (!d) icerik.innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
      else UI.toast(err.message, 'error');
      if (devam) {
        daha.disabled = false;
        icerik.querySelector('#sa-siparis')?.removeAttribute('disabled');
      }
    }
  }

  const view = {
    async render(container) {
      sanalBirak();
      d = null;
      durum = { gun: 30, suzgec: '', sekme: 'urun', offset: 0,
        aramalar: { urun: '', skt: '', grup: '' }, siralar: { urun: 'adet', skt: '', grup: '' } };
      const aramalar = durum.aramalar;
      SayfaIsleri.taslak(container, () => Object.values(aramalar).some(Boolean));
      container.innerHTML = `
        <div class="card">
          <div class="toolbar" style="margin:0;flex-wrap:wrap">
            <label for="sa-gun" style="margin:0">Dönem</label>
            <select id="sa-gun" style="width:auto">${[30, 60, 90, 180, 365].map((g) => `<option value="${g}">Son ${g} gün</option>`).join('')}</select>
            <button type="button" data-sekme="urun">Ürünler</button>
            <button type="button" class="secondary" data-sekme="skt">SKT takibi</button>
            <button type="button" class="secondary" data-sekme="grup">Kategori / Tedarikçi</button>
            <span style="flex:1"></span>
            <a class="dugme secondary" id="sa-excel" href="/api/stok-analizi/excel?gun=30" download>Excel'e aktar</a>
          </div>
          <p class="form-ipucu" style="margin:8px 0 0">Satış hızı seçilen dönemin net satışından (stoğa alınan iadeler düşülür) hesaplanır. "Kaç gün yeter" ve SKT tahminleri geçmiş hıza dayanır; kesin değildir.</p>
        </div>
        <div id="sa-kartlar" class="kpi-satir" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:8px;margin-bottom:12px"></div>
        <div class="toolbar">
          <input type="search" id="sa-ara" placeholder="Ürün ya da barkod ara" aria-label="Listede ara" style="flex:1;min-width:180px">
          <select id="sa-sirala" aria-label="Sıralama" hidden>
            <option value="">Varsayılan sıralama</option><option value="ad">Ad (A–Z)</option><option value="ad_ters">Ad (Z–A)</option>
          </select>
        </div>
        <div class="card" id="sa-icerik"></div>
        <div class="toolbar"><span id="sa-sayi" role="status"></span>
          <button class="secondary" id="sa-devam" type="button" disabled>Daha fazla göster</button>
        </div>`;
      let zaman;
      const ara = container.querySelector('#sa-ara');
      const sirala = container.querySelector('#sa-sirala');
      const yenile = (devam = false) => {
        clearTimeout(zaman);
        return yukle(container, devam);
      };
      function sekmeyeGec(sekme) {
        if (durum.sekme !== sekme) {
          durum.sekme = sekme;
          ara.value = aramalar[sekme];
          ara.placeholder = sekme === 'urun' ? 'Ürün ya da barkod ara' : sekme === 'skt' ? 'Ürün, barkod ya da parti ara' : 'Kategori ya da tedarikçi ara';
        }
        sirala.hidden = sekme === 'urun';
        sirala.value = durum.siralar[sekme];
        yenile();
      }
      container.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b || !d) return;
        if (b.dataset.suz != null) {
          durum.suzgec = b.dataset.suz;
          sekmeyeGec('urun');
        } else if (b.dataset.sekme) {
          sekmeyeGec(b.dataset.sekme);
        } else if (b.dataset.sira) {
          durum.siralar.urun = b.dataset.sira;
          sekmeyeGec('urun');
        } else if (b.id === 'sa-devam') {
          yenile(true);
        } else if (b.dataset.kart) window.IlacKartiAc(Number(b.dataset.kart));
        else if (b.id === 'sa-siparis') {
          // Siparisler ekranindaki otomatik siparis penceresi bu urunlerle acilir (depo secimi, adet ve taslak orada)
          const ids = durum.suzgec === 'bitecek' && !durum.aramalar.urun.trim() ? [] : d.siparis_idleri;
          try {
            sessionStorage.setItem('eczam:stok-siparis', JSON.stringify({ gun: durum.gun, ids }));
          } catch {
            return UI.toast('Tarayıcı geçici belleği kapalı; Siparişler → Otomatik sipariş ile devam edin.', 'error');
          }
          location.hash = '#siparisler';
        }
      });
      container.querySelector('#sa-gun').addEventListener('change', (e) => {
        durum.gun = Number(e.target.value);
        container.querySelector('#sa-excel').href = `/api/stok-analizi/excel?gun=${durum.gun}`;
        yenile();
      });
      sirala.addEventListener('change', () => {
        durum.siralar[durum.sekme] = sirala.value;
        yenile();
      });
      ara.addEventListener('input', () => {
        aramalar[durum.sekme] = ara.value;
        yuklemeNo++;
        container.querySelector('#sa-devam').disabled = true;
        container.querySelector('#sa-siparis')?.setAttribute('disabled', '');
        clearTimeout(zaman);
        zaman = setTimeout(yenile, 250);
      });
      await yukle(container);
    }
  };

  Views.stokAnalizi = view;
})();
