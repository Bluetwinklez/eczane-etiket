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
  const SIRALAR = {
    ad: (a, b) => a.ad.localeCompare(b.ad, 'tr'),
    adet: (a, b) => b.adet - a.adet,
    stok: (a, b) => b.stok - a.stok,
    stok_degeri: (a, b) => b.stok_degeri - a.stok_degeri,
    ciro: (a, b) => b.ciro - a.ciro,
    yetecek_gun: (a, b) => (a.yetecek_gun ?? Infinity) - (b.yetecek_gun ?? Infinity),
    satilmayan_gun: (a, b) => (b.satilmayan_gun ?? Infinity) - (a.satilmayan_gun ?? Infinity),
    skt_risk_deger: (a, b) => b.skt_risk_deger - a.skt_risk_deger
  };
  const GOSTER = 300;
  let d = null;
  let durum = { gun: 30, suzgec: '', q: '', sira: 'adet', sekme: 'urun' };

  function etiketBelirle(gorunum) {
    if (gorunum === 'bitecek') return (u) => u.etiketler.includes('bitecek') || u.etiketler.includes('tukendi');
    return gorunum ? (u) => u.etiketler.includes(gorunum) : () => true;
  }

  function kart(ad, deger, alt, suz) {
    const secili = suz != null && durum.suzgec === suz && durum.sekme === 'urun';
    const govde = `<small class="form-ipucu">${ad}</small><h2 style="margin:4px 0 0">${deger}</h2>${alt ? `<small class="form-ipucu">${alt}</small>` : ''}`;
    return suz == null
      ? `<div class="card" style="margin:0;padding:14px">${govde}</div>`
      : `<button type="button" class="card secondary" data-suz="${suz}" aria-pressed="${secili}" style="margin:0;padding:14px;text-align:left;border-radius:var(--radius-lg);font-weight:400${secili ? ';outline:2px solid var(--primary)' : ''}">${govde}</button>`;
  }

  function urunTablosu(kok) {
    const q = durum.q.toLocaleLowerCase('tr-TR');
    const uyan = d.urunler.filter(etiketBelirle(durum.suzgec)).filter((u) => !q || `${u.ad} ${u.barkod || ''}`.toLocaleLowerCase('tr-TR').includes(q));
    uyan.sort(SIRALAR[durum.sira] || SIRALAR.adet);
    durum.uyan = uyan;
    const baslik = (k, e) => `<th><button type="button" class="fa-sirala" data-sira="${k}" aria-pressed="${durum.sira === k}">${e}${durum.sira === k ? ' ▼' : ''}</button></th>`;
    kok.querySelector('#sa-icerik').innerHTML = `
      <div class="toolbar" style="margin:0 0 10px;flex-wrap:wrap">
        ${SUZGECLER.map(([k, e]) => `<button type="button" class="${durum.suzgec === k ? '' : 'secondary'}" data-suz="${k}" aria-pressed="${durum.suzgec === k}">${e}</button>`).join('')}
        <input type="search" id="sa-ara" placeholder="Ürün ya da barkod ara" aria-label="Ürün ara" value="${esc(durum.q)}" style="flex:1;min-width:180px" />
        ${uyan.some((u) => u.gunluk > 0) ? '<button type="button" class="secondary" id="sa-siparis" title="Satış hızına göre bu listedeki ürünlerden taslak sipariş">🛒 Sipariş önerisi</button>' : ''}
      </div>
      ${
        uyan.length
          ? `<div class="tablo-kaydir"><table><thead><tr>${baslik('ad', 'Ürün')}<th>Durum</th><th>ABC</th>${baslik('stok', 'Stok')}${baslik('stok_degeri', 'Stok değeri')}${baslik('adet', `Satış (${d.ozet.gun} gün)`)}${baslik('ciro', 'Ciro')}${baslik('yetecek_gun', 'Kaç gün yeter')}${baslik('satilmayan_gun', 'Son satış')}<th>En yakın SKT</th>${baslik('skt_risk_deger', 'SKT riski')}</tr></thead><tbody>
          ${uyan
            .slice(0, GOSTER)
            .map(
              (u) => `<tr><td><button type="button" class="fa-sirala" data-kart="${u.id}" title="İlaç kartını aç" style="text-align:left">${esc(u.ad)}</button>${u.kategori ? `<br><small class="form-ipucu">${esc(u.kategori)}</small>` : ''}</td>
              <td>${u.etiketler.map((e) => `<span class="badge ${ROZET[e]}">${esc(d.etiket_adlari[e])}</span>`).join(' ')}</td>
              <td>${u.abc}</td><td>${u.stok}</td><td>${UI.tl(u.stok_degeri)}</td>
              <td>${u.adet}${u.gecen_yil_adet ? ` <small class="form-ipucu" title="Geçen yıl aynı dönemde ${u.gecen_yil_adet} kutu">· geçen yıl ${u.gecen_yil_adet}</small>` : ''}${u.degisim !== null ? ` <small class="form-ipucu" title="Önceki ${d.ozet.gun} günde ${u.onceki_adet}">${u.degisim > 0 ? '▲' : u.degisim < 0 ? '▼' : '='} %${Math.abs(u.degisim)}</small>` : u.adet && !u.onceki_adet ? ' <small class="form-ipucu">yeni</small>' : ''}</td>
              <td>${UI.tl(u.ciro)}</td>
              <td>${u.yetecek_gun === null ? (u.stok > 0 ? '<small class="form-ipucu">satış yok</small>' : '—') : `${u.yetecek_gun} gün`}</td>
              <td>${u.son_satis ? `${UI.tarih(u.son_satis)}<br><small class="form-ipucu">${u.satilmayan_gun} gün önce</small>` : '<small class="form-ipucu">hiç satılmadı</small>'}</td>
              <td>${u.en_yakin_skt ? UI.tarih(u.en_yakin_skt) : '—'}</td>
              <td>${u.skt_risk_adet ? `${u.skt_risk_adet} adet<br><small class="form-ipucu">${UI.tl(u.skt_risk_deger)}</small>` : '—'}</td></tr>`
            )
            .join('')}</tbody></table></div>
          ${uyan.length > GOSTER ? `<p class="form-ipucu">İlk ${GOSTER} ürün gösteriliyor; ${uyan.length - GOSTER} ürün daha var. Aramayı daraltın ya da Excel'e aktarın.</p>` : ''}`
          : '<div class="empty-state">Bu süzgece uyan ürün yok.</div>'
      }`;
  }

  function sktTablosu(kok) {
    kok.querySelector('#sa-icerik').innerHTML = d.skt.length
      ? `<p class="form-ipucu" style="margin-top:0">Miadı geçmiş ya da ${d.esikler.skt_ufuk} gün içinde dolacak partiler. "Satılır" sütunu, son ${d.ozet.gun} günün satış hızıyla ve en yakın SKT'li parti önce verilerek (FEFO) miat dolmadan kaç kutunun satılabileceğini tahmin eder.</p>
        <div class="tablo-kaydir"><table><thead><tr><th>Ürün</th><th>Parti</th><th>SKT</th><th>Kalan</th><th>Miktar</th><th>Satılır</th><th>Riskli</th><th>Riskli tutar</th><th>Öneri</th></tr></thead><tbody>
        ${d.skt
          .map(
            (p) => `<tr><td><button type="button" class="fa-sirala" data-kart="${p.ilac_id}" title="İlaç kartını aç" style="text-align:left">${esc(p.ad)}</button></td><td>${esc(p.parti_no || '—')}</td><td>${UI.tarih(p.skt)}</td>
            <td style="white-space:nowrap"><span class="badge ${p.kalan_gun < 0 ? 'danger' : p.kalan_gun <= 90 ? 'warn' : 'muted'}">${p.kalan_gun < 0 ? `${-p.kalan_gun} gün geçti` : `${p.kalan_gun} gün`}</span></td>
            <td>${p.miktar}</td><td>${p.satilabilir}</td><td>${p.risk ? `<b>${p.risk}</b>` : '0'}</td><td>${p.risk ? UI.tl(p.risk_deger) : '—'}</td><td><small>${esc(p.oneri)}</small></td></tr>`
          )
          .join('')}</tbody></table></div>
        <p class="form-ipucu"><a href="#depo-iade">Depoya iade</a> · <a href="#transferler">Şube transferi</a> · <a href="#kampanyalar">Kampanya</a> · <a href="#kalite">İmha tutanağı</a></p>`
      : `<div class="empty-state">Miadı geçmiş ya da ${d.esikler.skt_ufuk} gün içinde dolacak parti yok.</div>`;
  }

  // Kategori ve tedarikci (urunun en son alindigi depo) bazinda toplamlar
  function grupTablosu(kok) {
    const tablo = (baslik, liste, ad) => `<h4 style="margin:4px 0 6px">${baslik}</h4>
      <div class="tablo-kaydir"><table><thead><tr><th>${ad}</th><th>Ürün</th><th>Satış (${d.ozet.gun} gün)</th><th>Ciro</th><th>Brüt kâr</th><th>Stok değeri</th><th>Satmayan</th><th>Bitecek</th><th>SKT riski</th></tr></thead><tbody>
      ${liste
        .map(
          (g) => `<tr><td>${esc(g.ad)}</td><td>${g.urun}</td><td>${g.adet}</td><td>${UI.tl(g.ciro)}</td><td>${UI.tl(g.kar)}</td><td>${UI.tl(g.stok_degeri)}</td>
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
      kart(`Ciro · ${o.gun} gün`, UI.tl(o.ciro), `Brüt kâr ${UI.tl(o.kar)}`),
      kart('Çok satan', o.cok_satan, `İlk 10 ürün cironun %${o.ilk10_pay}'i`, 'cok_satan'),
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
    if (durum.sekme === 'skt') sktTablosu(kok);
    else if (durum.sekme === 'grup') grupTablosu(kok);
    else urunTablosu(kok);
  }

  let yuklemeNo = 0;
  async function yukle(kok) {
    const no = ++yuklemeNo;
    kok.querySelector('#sa-icerik').innerHTML = '<div class="empty-state">Hesaplanıyor…</div>';
    let gelen;
    try {
      gelen = await Api.get(`/api/stok-analizi?gun=${durum.gun}`);
      // Donem bu arada yeniden degistiyse eski cevap yenisinin ustune cizilmez
      if (no !== yuklemeNo) return;
      d = gelen;
    } catch (err) {
      if (no !== yuklemeNo) return;
      kok.querySelector('#sa-icerik').innerHTML = `<div class="empty-state">${esc(err.message)}</div>`;
      return;
    }
    ciz(kok);
  }

  const view = {
    async render(container) {
      durum = { gun: 30, suzgec: '', q: '', sira: 'adet', sekme: 'urun' };
      container.innerHTML = `
        <div class="card">
          <div class="toolbar" style="margin:0;flex-wrap:wrap">
            <label for="sa-gun" style="margin:0">Dönem</label>
            <select id="sa-gun">${[30, 60, 90, 180, 365].map((g) => `<option value="${g}">Son ${g} gün</option>`).join('')}</select>
            <button type="button" data-sekme="urun">Ürünler</button>
            <button type="button" class="secondary" data-sekme="skt">SKT takibi</button>
            <button type="button" class="secondary" data-sekme="grup">Kategori / Tedarikçi</button>
            <span style="flex:1"></span>
            <a class="dugme" id="sa-excel" href="/api/stok-analizi/excel?gun=30" download>⬇ Excel'e aktar</a>
          </div>
          <p class="form-ipucu" style="margin:8px 0 0">Satış hızı seçilen dönemin net satışından (stoğa alınan iadeler düşülür) hesaplanır. "Kaç gün yeter" ve SKT tahminleri geçmiş hıza dayanır; kesin değildir.</p>
        </div>
        <div id="sa-kartlar" class="kpi-satir" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:10px;margin-bottom:14px"></div>
        <div class="card" id="sa-icerik"></div>`;
      container.addEventListener('click', (e) => {
        const b = e.target.closest('button');
        if (!b || !d) return;
        if (b.dataset.suz != null) {
          durum.suzgec = b.dataset.suz;
          durum.sekme = 'urun';
          ciz(container);
        } else if (b.dataset.sekme) {
          // Bekleyen arama iptal edilir ama yazilan metin kaybolmaz: hemen uygulanir
          clearTimeout(zaman);
          const ara = container.querySelector('#sa-ara');
          if (ara) durum.q = ara.value.trim();
          durum.sekme = b.dataset.sekme;
          ciz(container);
        } else if (b.dataset.sira) {
          durum.sira = b.dataset.sira;
          ciz(container);
        } else if (b.dataset.kart) window.IlacKartiAc(Number(b.dataset.kart));
        else if (b.id === 'sa-siparis') {
          // Siparisler ekranindaki otomatik siparis penceresi bu urunlerle acilir (depo secimi, adet ve taslak orada)
          const ids = durum.suzgec === 'bitecek' && !durum.q ? [] : durum.uyan.filter((u) => u.gunluk > 0).slice(0, 500).map((u) => u.id);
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
        yukle(container);
      });
      let zaman;
      container.addEventListener('input', (e) => {
        if (e.target.id !== 'sa-ara') return;
        clearTimeout(zaman);
        zaman = setTimeout(() => {
          durum.q = e.target.value.trim();
          // Bu arada baska sekmeye gecildiyse urun tablosu o sekmenin ustune cizilmez
          if (durum.sekme !== 'urun') return;
          urunTablosu(container);
          const ara = container.querySelector('#sa-ara');
          if (!ara) return;
          ara.focus();
          ara.setSelectionRange(ara.value.length, ara.value.length);
        }, 250);
      });
      await yukle(container);
    }
  };

  Views.stokAnalizi = view;
})();
