/* global SayfaIsleri */
(function () {
  const STOK_FILTRELERI = [
    ['', 'Tümü', 'toplam', 'mavi'],
    ['kritik', 'Kritik Stok', 'kritik', 'tehlike'],
    ['miadi_yaklasan', 'Miadı Yaklaşan', 'miadi_yaklasan', 'uyari'],
    ['miadi_dolmus', 'Miadı Dolmuş', 'miadi_dolmus', 'tehlike'],
    ['soguk_raf', 'Soğuk Raf', 'soguk_raf', 'mavi'],
    ['stok_disi', 'Stok Dışı', 'stok_disi', 'notr']
  ];

  function stokKartlari(ozet) {
    const kart = (baslik, alan, ton, alt = '') => `<article class="stat-tile operasyon-kpi" data-ton="${ton}">
      <h3 class="label">${baslik}</h3><strong class="value">${ozet ? ozet[alan].toLocaleString('tr-TR') : '—'}</strong>${alt ? `<small>${alt}</small>` : ''}
    </article>`;
    return [
      kart('Toplam Ürün Çeşidi', 'toplam', 'mavi', ozet ? `${ozet.kutu.toLocaleString('tr-TR')} kutu${ozet.stok_degeri === undefined ? '' : ` · Alış değeri ${UI.tl(ozet.stok_degeri)}`}` : ''),
      kart('Kritik Stok', 'kritik', 'tehlike', ozet ? `${ozet.stok_disi.toLocaleString('tr-TR')} ürün stok dışı` : ''),
      kart('Miadı Yaklaşan', 'miadi_yaklasan', 'uyari', '90 gün içinde miadı dolacak partisi olan ürünler'),
      kart('Miadı Dolmuş', 'miadi_dolmus', 'tehlike', 'Miadı geçmiş partisi bulunan ürünler')
    ].join('');
  }

  function yazmaYetkisiVar(ctx) {
    return ctx.user.rol === 'admin' || ctx.user.rol === 'eczaci';
  }

  function satirHtml(ilac, ctx) {
    const durum = [
      ilac.stok <= 0 ? '<span class="badge muted">Stok dışı</span>' : '',
      ilac.stok <= ilac.kritik_stok ? '<span class="badge danger">Kritik stok</span>' : '',
      ilac.miadi_dolmus ? '<span class="badge danger">Miadı dolmuş</span>' : '',
      ilac.miadi_yaklasan ? '<span class="badge warn">Miadı yakın</span>' : ''
    ].filter(Boolean).join(' ') || '<span class="badge ok">Normal</span>';
    // Sik kullanilan iki islem satirda durur; digerleri "Ürün işlemleri" menusunde (satir kalabalik olmasin)
    const yazma = yazmaYetkisiVar(ctx);
    const aksiyonlar = `
        <button class="secondary" data-action="kart" data-id="${ilac.id}">Kart</button>
        ${yazma ? `<button class="secondary" data-action="stok-ekle" data-id="${ilac.id}">${WebDil.t('Stok ekle')}</button>
        <button class="secondary" data-action="duzenle" data-id="${ilac.id}">Düzenle</button>` : ''}
        <details class="satir-menu">
          <summary class="dugme secondary" aria-label="${UI.esc(ilac.ad)}: ürün işlemleri">Ürün işlemleri ▾</summary>
          <div class="satir-menu-liste" role="menu">
            <button class="secondary" role="menuitem" data-action="partiler" data-id="${ilac.id}">Partiler</button>
            <button class="secondary" role="menuitem" data-action="fiyat-gecmisi" data-id="${ilac.id}">Fiyat Geçmişi</button>
            <button class="secondary" role="menuitem" data-action="stok-hareketleri" data-id="${ilac.id}">Stok Geçmişi</button>
            ${yazma && ctx.user.rol === 'admin' ? `<button class="danger" role="menuitem" data-action="sil" data-id="${ilac.id}">Sil</button>` : ''}
          </div>
        </details>`;

    return `
      <tr class="${ilac.miadi_dolmus || ilac.stok <= ilac.kritik_stok ? 'stok-kritik' : ilac.miadi_yaklasan ? 'stok-uyari' : ''}">
        <td><strong>${UI.esc(ilac.ad)}</strong>${ilac.etken_madde || ilac.kategori ? `<small class="operasyon-meta">${[ilac.etken_madde, ilac.kategori].filter(Boolean).map(UI.esc).join(' · ')}</small>` : ''} ${ilac.urun_tipi && ilac.urun_tipi !== 'ilac' ? `<span class="badge tip-${ilac.urun_tipi}">${UI.URUN_TIPLERI[ilac.urun_tipi] || ilac.urun_tipi}</span>` : ''} ${ilac.recete_turu ? `<span class="badge recete-${ilac.recete_turu}">${UI.RECETE_TURLERI[ilac.recete_turu]} reçete</span>` : ilac.receteli ? '<span class="badge muted">Reçeteli</span>' : ''}</td>
        <td class="num">${UI.esc(ilac.barkod || '—')}</td>
        <td class="num"><strong>${ilac.stok}</strong> / ${ilac.kritik_stok}</td>
        <td class="num nowrap">${UI.tarih(ilac.en_yakin_skt)}${ilac.aktif_parti_sayisi > 1 ? ` <span class="badge muted" title="Elde stoğu olan parti sayısı">${ilac.aktif_parti_sayisi} parti</span>` : ''}</td>
        <td>${ilac.raf_konumu ? `<span class="badge ${ilac.soguk_raf ? 'operasyon-mavi' : 'muted'}">${UI.esc(ilac.raf_konumu)}</span>`
          : ilac.soguk_raf ? '<span class="badge operasyon-mavi">Soğuk zincir</span>' : '—'}</td>
        ${yazma ? `<td class="num">${UI.tl(ilac.alis_fiyati)}</td>` : ''}
        <td class="num">${UI.tl(ilac.satis_fiyati)}</td>
        <td>${durum}</td>
        <td class="actions-col">${aksiyonlar}</td>
      </tr>
    `;
  }

  function formHtml(ilac) {
    const i = ilac || {};
    return `
      <h3>${ilac ? 'İlaç Düzenle' : 'Yeni İlaç Ekle'}</h3>
      <form id="ilac-form">
        <div class="form-grid">
          <div><label>Ad</label><input name="ad" required value="${UI.esc(i.ad || '')}" /></div>
          <div><label>Barkod</label><input name="barkod" value="${UI.esc(i.barkod || '')}" /></div>
          <div>
            <label>Ürün Tipi</label>
            <select name="urun_tipi">
              ${Object.entries(UI.URUN_TIPLERI).map(([v, l]) => `<option value="${v}" ${(i.urun_tipi || 'ilac') === v ? 'selected' : ''}>${l}</option>`).join('')}
            </select>
          </div>
          <div><label>Kategori</label><input name="kategori" value="${UI.esc(i.kategori || '')}" /></div>
          <div>
            <label>Reçete Türü</label>
            <select name="recete_turu" title="Kırmızı/yeşil reçeteli ilaçlar kontrollü ilaç defterine girer">
              <option value="">Normal (beyaz / reçetesiz)</option>
              ${['kirmizi', 'yesil', 'mor', 'turuncu'].map((t) => `<option value="${t}" ${i.recete_turu === t ? 'selected' : ''}>${UI.RECETE_TURLERI[t]} reçete</option>`).join('')}
            </select>
          </div>
          <div><label>Bir Kutu Kaç Gün Yeter?</label><input name="kutu_gun" type="number" min="1" max="365" value="${i.kutu_gun ?? ''}" placeholder="Kronik ilaçlar için (boş = takip yok)" title="Bitiş hatırlatması için" /></div>
          <div><label>Etken Madde</label><input name="etken_madde" value="${UI.esc(i.etken_madde || '')}" placeholder="örn. amoksisilin, klavulanik asit" title="Etkileşim kontrolü için; birden fazlaysa virgülle ayırın" /></div>
          <div><label>Üretici</label><input name="uretici" value="${UI.esc(i.uretici || '')}" /></div>
          <div><label>Alış Fiyatı</label><input name="alis_fiyati" type="text" inputmode="decimal" data-sayi-alan="2" data-nokta step="0.01" min="0" value="${i.alis_fiyati ?? ''}" /></div>
          <div><label>Satış Fiyatı</label><input name="satis_fiyati" type="text" inputmode="decimal" data-sayi-alan="2" data-nokta step="0.01" min="0" required value="${i.satis_fiyati ?? ''}" /></div>
          <div><label>Kritik Stok Sınırı</label><input name="kritik_stok" type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="0" value="${i.kritik_stok ?? 10}" /></div>
          <div><label>Varsayılan SKT</label><input name="skt" type="date" value="${UI.esc(i.skt || '')}" title="SKT girilmeyen stok girişlerinde kullanılır" /></div>
          <div><label>Raf Konumu</label><input name="raf_konumu" value="${UI.esc(i.raf_konumu || '')}" placeholder="örn. A3, Buzdolabı" maxlength="40" /></div>
          <div>
            <label>Gebelik / Emzirme</label>
            <select name="gebelik_uyari">
              <option value="">Uyarı yok</option>
              <option value="dikkat" ${i.gebelik_uyari === 'dikkat' ? 'selected' : ''}>Dikkatli kullanılmalı</option>
              <option value="kontrendike" ${i.gebelik_uyari === 'kontrendike' ? 'selected' : ''}>Kontrendike</option>
            </select>
          </div>
          <div><label>En Küçük Kullanım Yaşı</label><input name="min_yas" type="number" min="0" max="99" value="${i.min_yas ?? ''}" placeholder="Boş = sınır yok" /></div>
          ${!ilac ? '<div><label>Başlangıç Stoku</label><input name="stok" type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="0" value="0" /></div><div><label>Parti / Lot No</label><input name="parti_no" placeholder="opsiyonel" /></div>' : ''}
        </div>
        <div><label><input type="checkbox" name="receteli" style="width:auto" ${i.receteli ? 'checked' : ''} /> Reçeteli ilaç</label></div>
        <div><label><input type="checkbox" name="yasli_uyari" style="width:auto" ${i.yasli_uyari ? 'checked' : ''} /> 65 yaş üstünde dikkat gerektirir (kasada uyarı)</label></div>
        <div><label><input type="checkbox" name="hizli_tus" style="width:auto" ${i.hizli_tus ? 'checked' : ''} /> Kasada hızlı tuş olarak göster</label></div>
        <div class="modal-actions">
          <button type="button" class="secondary" data-action="kapat">Vazgeç</button>
          <button type="submit">Kaydet</button>
        </div>
      </form>
    `;
  }

  function formVerisiTopla(form) {
    const fd = new FormData(form);
    return {
      ad: fd.get('ad'),
      barkod: fd.get('barkod') || null,
      kategori: fd.get('kategori') || null,
      uretici: fd.get('uretici') || null,
      alis_fiyati: Number(fd.get('alis_fiyati')) || 0,
      satis_fiyati: Number(fd.get('satis_fiyati')) || 0,
      kritik_stok: fd.get('kritik_stok') === '' ? null : Number(fd.get('kritik_stok')),
      skt: fd.get('skt') || null,
      stok: fd.has('stok') ? Number(fd.get('stok')) || 0 : undefined,
      parti_no: fd.has('parti_no') ? fd.get('parti_no') || null : undefined,
      receteli: form.querySelector('[name="receteli"]').checked,
      urun_tipi: fd.get('urun_tipi'),
      etken_madde: fd.get('etken_madde') || null,
      kutu_gun: fd.get('kutu_gun') === '' ? null : Number(fd.get('kutu_gun')),
      recete_turu: fd.get('recete_turu') || null,
      raf_konumu: fd.get('raf_konumu') || null,
      gebelik_uyari: fd.get('gebelik_uyari') || null,
      min_yas: fd.get('min_yas') === '' ? null : Number(fd.get('min_yas')),
      yasli_uyari: form.querySelector('[name="yasli_uyari"]').checked,
      hizli_tus: form.querySelector('[name="hizli_tus"]').checked
    };
  }

  // Form açıldığındaki değerler sunucuya "onceki" olarak gider: bu arada başka sekme ya da kullanıcı
  // kaydettiyse eski form onun değişikliğini sessizce geri yazmaz (409 KAYIT_DEGISTI).
  const CAKISMA_ALANLARI = ['ad', 'barkod', 'kategori', 'uretici', 'alis_fiyati', 'satis_fiyati', 'kritik_stok', 'skt', 'urun_tipi', 'etken_madde', 'kutu_gun', 'recete_turu',
    'receteli', 'raf_konumu', 'gebelik_uyari', 'min_yas', 'yasli_uyari', 'hizli_tus'];
  const oncekiDegerler = (ilac) => Object.fromEntries(CAKISMA_ALANLARI.filter((a) => Object.hasOwn(ilac, a)).map((a) => [a, ilac[a] ?? null]));
  function formuBagla(modal, ilac, onKaydedildi) {
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    const onceki = ilac ? oncekiDegerler(ilac) : null;
    modal.querySelector('#ilac-form').addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const form = e.target;
      const veri = formVerisiTopla(form);
      // Boş alış fiyatı 0 olarak kaydedilir ve kâr hesabını bozar: sormadan yazılmaz
      if (form.elements.alis_fiyati.value.trim() === '' && !(await UI.onay('Alış fiyatı boş. 0,00 TL olarak kaydedilirse kâr hesabı yanlış çıkar.',
        { baslik: 'Alış fiyatı girilmedi', onayMetni: '0 olarak kaydet' }))) return;
      try {
        if (ilac) {
          await Api.put(`/api/ilaclar/${ilac.id}`, { ...veri, onceki });
          UI.toast('İlaç güncellendi', 'success');
          SayfaIsleri.yayinla({ tur: 'ilac', id: ilac.id });
        } else {
          await Api.post('/api/ilaclar', veri);
          UI.toast('İlaç eklendi', 'success');
          SayfaIsleri.yayinla({ tur: 'ilac' });
        }
        UI.closeModal(modal);
        onKaydedildi();
      } catch (err) {
        if (ilac && err.status === 409 && err.data?.kod === 'KAYIT_DEGISTI') {
          await UI.kayitCakismasi(form, ilac, err.data);
          Object.assign(onceki, oncekiDegerler(ilac));
          onKaydedildi();
          return;
        }
        UI.toast(err.message, 'error');
      }
    }));
  }

  // Listeden hızlı stok girişi: Stok Hareketleri sayfasındaki girişle aynı uç
  function stokEkleModali(ilac, onKaydedildi) {
    const modal = UI.openModal(`
      <h3>${WebDil.t('Stok ekle')} — ${UI.esc(ilac.ad)}</h3>
      <form id="stok-ekle-form">
        <div class="form-grid">
          <div><label>${WebDil.t('Adet')}<input name="adet" type="text" inputmode="numeric" role="spinbutton" data-sayi-alan="0" min="1" step="1" required /></label></div>
          <div><label>${WebDil.t('Parti No')}<input name="parti_no" maxlength="50" /></label></div>
          <div><label>SKT<input name="skt" type="date" /></label></div>
          <div><label>${WebDil.t('Açıklama')}<input name="aciklama" maxlength="200" /></label></div>
        </div>
        <div class="modal-actions"><button type="button" class="secondary" data-action="kapat">${WebDil.t('Vazgeç')}</button><button type="submit">${WebDil.t('Kaydet')}</button></div>
      </form>`, { ilkOdak: '[name="adet"]' });
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    modal.querySelector('form').addEventListener('submit', UI.kilitli(async (e) => {
      const fd = new FormData(e.target);
      try {
        if (!(await UI.stokHareketi(ilac.id, {
          tip: 'giris', adet: Number(fd.get('adet')), aciklama: fd.get('aciklama') || null,
          parti_no: fd.get('parti_no') || null, skt: fd.get('skt') || null
        }))) return;
        UI.toast(WebDil.t('Stok hareketi kaydedildi'), 'success');
        UI.closeModal(modal);
        SayfaIsleri.yayinla({ tur: 'ilac', id: ilac.id });
        onKaydedildi();
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }

  async function fiyatGecmisiGoster(id) {
    const gecmis = await Api.get(`/api/ilaclar/${id}/fiyat-gecmisi`);
    const satirlar = gecmis.length
      ? gecmis.map((g) => `<tr><td>${UI.tarih(g.tarih)}</td><td class="num">${UI.tl(g.eski_fiyat)}</td><td class="num">${UI.tl(g.yeni_fiyat)}</td></tr>`).join('')
      : '<tr><td colspan="3" class="empty-state">Fiyat değişikliği kaydı yok</td></tr>';

    const modal = UI.openModal(`
      <h3>Fiyat Geçmişi</h3>
      <table><thead><tr><th>Tarih</th><th class="num">Eski Fiyat</th><th class="num">Yeni Fiyat</th></tr></thead>
      <tbody>${satirlar}</tbody></table>
      <div class="modal-actions"><button class="secondary" data-action="kapat">Kapat</button></div>
    `);
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
  }

  function partiSktRozeti(skt) {
    if (!skt) return '<span class="badge muted">SKT yok</span>';
    const gun = Math.ceil((new Date(skt) - new Date()) / (1000 * 60 * 60 * 24));
    if (gun < 0) return '<span class="badge danger">SKT geçti</span>';
    if (gun <= 30) return `<span class="badge warn">${gun} gün</span>`;
    if (gun <= 180) return `<span class="badge muted">${gun} gün</span>`;
    return '<span class="badge ok">Uzun</span>';
  }

  async function partileriGoster(ilac, ctx, onDegisti) {
    const partiler = await Api.get(`/api/ilaclar/${ilac.id}/partiler`);
    const yazabilir = yazmaYetkisiVar(ctx);
    const satirlar = partiler.length
      ? partiler
          .map(
            (p, idx) => `<tr>
              <td>${UI.esc(p.parti_no || '-')} ${idx === 0 ? '<span class="badge ok" title="Satışta ilk bu partiden düşülür">Sıradaki</span>' : ''}</td>
              <td>${UI.tarih(p.skt)} ${partiSktRozeti(p.skt)}</td>
              <td class="num">${p.miktar} / ${p.giris_miktari}</td>
              <td>${UI.esc(p.kaynak || '-')}</td>
              <td>${UI.tarih(p.giris_tarihi)}</td>
              ${yazabilir ? `<td><button class="secondary" data-parti-cikis="${p.id}" data-miktar="${p.miktar}">Çıkış/İmha</button></td>` : ''}
            </tr>`
          )
          .join('')
      : `<tr><td colspan="${yazabilir ? 6 : 5}" class="empty-state">Elde stoğu olan parti yok</td></tr>`;

    const modal = UI.openModal(`
      <h3 class="modal-genis">Partiler — ${UI.esc(ilac.ad)}</h3>
      <p class="form-ipucu">Karekodu okutulan kutu kendi partisinden düşülür; okutulmayanlar SKT'si en yakın partiden (FEFO).</p>
      <table>
        <thead><tr><th>Parti No</th><th>SKT</th><th class="num">Kalan / Giriş</th><th>Kaynak</th><th>Giriş Tarihi</th>${yazabilir ? '<th></th>' : ''}</tr></thead>
        <tbody>${satirlar}</tbody>
      </table>
      <div class="modal-actions"><button class="secondary" data-action="kapat">Kapat</button></div>
    `);
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    modal.querySelectorAll('[data-parti-cikis]').forEach((btn) => {
      btn.addEventListener('click', UI.kilitli(async () => {
        const azami = Number(btn.dataset.miktar);
        const girdi = await UI.sor(WebDil.t('Bu partiden kaç adet çıkış yapılsın? (en fazla {azami})', { azami }), { varsayilan: String(azami) });
        if (girdi === null) return;
        const adet = SayiAlani.sorulan(girdi, 0);
        if (adet === null) return;
        if (!Number.isInteger(adet) || adet <= 0 || adet > azami) {
          UI.toast('Geçersiz adet', 'error');
          return;
        }
        try {
          await Api.post(`/api/ilaclar/${ilac.id}/stok`, {
            tip: 'cikis',
            adet,
            parti_id: Number(btn.dataset.partiCikis),
            aciklama: 'Parti çıkışı / imha'
          });
          UI.toast('Parti çıkışı kaydedildi', 'success');
          UI.closeModal(modal);
          onDegisti();
          partileriGoster(ilac, ctx, onDegisti);
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
    });
  }

  const ISLEM_ROZETI = {
    yeni: '<span class="badge ok">Yeni</span>',
    guncelle: '<span class="badge warn">Güncellenecek</span>',
    ayni: '<span class="badge muted">Değişiklik yok</span>',
    hata: '<span class="badge danger">Hata</span>'
  };

  function iceAktarModali(onUygulandi) {
    let csv = '';
    const modal = UI.openModal(`
      <h3 class="modal-genis">CSV ile Ürün İçe Aktar</h3>
      <p class="form-ipucu">Excel'de listeyi "CSV (noktalı virgülle ayrılmış)" olarak kaydedip seçin. Barkodu kayıtlı ürünler güncellenir (boş hücreler mevcut değeri silmez), diğerleri yeni ürün olarak eklenir. Stok miktarı içe aktarılmaz; stok girişi Mal Kabul ile yapılır.
        <a href="/api/ilaclar/ice-aktar/sablon" download>Örnek şablonu indir</a></p>
      <input type="file" id="ia-dosya" accept=".csv,text/csv,.txt" />
      <div id="ia-sonuc" style="margin-top:10px"></div>
      <div class="modal-actions">
        <button class="secondary" data-action="kapat">Vazgeç</button>
        <button data-action="uygula" disabled>İçe Aktar</button>
      </div>
    `);
    const uygulaBtn = modal.querySelector('[data-action="uygula"]');
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    modal.querySelector('#ia-dosya').addEventListener('change', UI.kilitli(async (e) => {
      const dosya = e.target.files[0];
      if (!dosya) return;
      // Excel bazen Windows-1254 kaydeder; UTF-8 bozuksa Turkce kodlamayla tekrar oku
      const tampon = await dosya.arrayBuffer();
      csv = new TextDecoder('utf-8').decode(tampon);
      if (csv.includes('�')) csv = new TextDecoder('windows-1254').decode(tampon);
      try {
        const r = await Api.post('/api/ilaclar/ice-aktar', { csv, onizleme: true });
        const o = r.ozet;
        const sifirFiyat = r.satirlar.filter((s) => s.uyarilar.length).length;
        modal.querySelector('#ia-sonuc').innerHTML = `
          <p><b>${o.yeni}</b> yeni · <b>${o.guncelle}</b> güncellenecek · ${o.ayni} değişiklik yok · <b style="color:var(--danger)">${o.hata}</b> hatalı satır</p>
          ${sifirFiyat ? `<p style="color:var(--warning)">${WebDil.t('Satış fiyatı 0 olan satır: {n}. Aktarmadan önce fiyatları kontrol edin.', { n: sifirFiyat })}</p>` : ''}
          <p class="form-ipucu">Tanınan sütunlar: ${r.taninan_sutunlar.join(', ')}</p>
          <div class="tablo-kaydir" style="max-height:320px;overflow-y:auto">
            <table><thead><tr><th>Satır</th><th>İşlem</th><th>Ürün</th><th>Barkod</th><th>Ayrıntı</th></tr></thead>
            <tbody>${r.satirlar
              .map(
                (s) => `<tr><td>${s.satir}</td><td>${ISLEM_ROZETI[s.islem]}</td><td>${UI.esc(s.ad)}</td><td>${UI.esc(s.barkod || '-')}</td>
                  <td>${s.hatalar.length ? `<span style="color:var(--danger)">${UI.esc(s.hatalar.join('; '))}</span>` : UI.esc(s.degisen.join(', '))}${s.uyarilar.map((u) => ` <span class="badge warn">${UI.esc(WebDil.t(u))}</span>`).join('')}</td></tr>`
              )
              .join('')}</tbody></table>
          </div>`;
        uygulaBtn.disabled = o.hata > 0 || o.yeni + o.guncelle === 0;
        if (o.hata) UI.toast('Hatalı satırları düzeltip dosyayı tekrar seçin', 'error');
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
    uygulaBtn.addEventListener('click', UI.kilitli(async () => {
      try {
        const r = await Api.post('/api/ilaclar/ice-aktar', { csv });
        UI.toast(`${r.ozet.yeni} ürün eklendi, ${r.ozet.guncelle} ürün güncellendi`, 'success');
        UI.closeModal(modal);
        onUygulandi();
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }

  async function topluFiyatModali(container, onUygulandi) {
    const kategoriler = await Api.get('/api/ilaclar/filtreler');
    const modal = SayfaIsleri.pencereAc(container, `
      <h3 class="modal-genis">Toplu Fiyat Güncelleme</h3>
      <form id="tf-form" class="form-grid">
        <div>
          <label>Hangi Ürünler</label>
          <select name="hedef">
            <option value="tumu|">Tüm ürünler</option>
            <option value="receteli|">Reçeteli ilaçlar</option>
            <option value="recetesiz|">Reçetesiz ürünler</option>
            <optgroup label="Ürün tipi">${Object.entries(UI.URUN_TIPLERI).map(([v, l]) => `<option value="urun_tipi|${v}">${l}</option>`).join('')}</optgroup>
            <optgroup label="Kategori">${kategoriler.map((k) => `<option value="kategori|${UI.esc(k)}">${UI.esc(k)}</option>`).join('')}</optgroup>
          </select>
        </div>
        <div><label>Değişim (%)</label><input name="yuzde" type="text" inputmode="decimal" data-sayi-alan="1" step="0.1" value="10" title="Zam için pozitif, indirim için negatif" /></div>
        <div>
          <label>Hangi Fiyat</label>
          <select name="alan"><option value="satis">Satış fiyatı</option><option value="alis">Alış fiyatı</option><option value="ikisi">İkisi birden</option></select>
        </div>
        <div>
          <label>Satış Fiyatı Yuvarlama</label>
          <select name="yuvarlama"><option value="kurus">Kuruş (12,34)</option><option value="yarim">0,50'ye (12,50)</option><option value="lira">Tam lira (12,00)</option><option value="doksan">,90 ile biten (11,90)</option></select>
        </div>
      </form>
      <div id="tf-onizleme"></div>
      <div class="modal-actions">
        <button class="secondary" data-action="kapat">Vazgeç</button>
        <button class="secondary" data-action="onizle">Önizle</button>
        <button data-action="uygula" disabled>Uygula</button>
      </div>
    `);
    const form = modal.querySelector('#tf-form');
    const govde = (onizleme) => {
      const [tip, deger] = form.hedef.value.split('|');
      return { hedef: { tip, deger }, yuzde: Number(form.yuzde.value), alan: form.alan.value, yuvarlama: form.yuvarlama.value, onizleme };
    };
    const uygulaBtn = modal.querySelector('[data-action="uygula"]');
    form.addEventListener('input', () => (uygulaBtn.disabled = true));
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
    modal.querySelector('[data-action="onizle"]').addEventListener('click', UI.kilitli(async () => {
      try {
        const r = await Api.post('/api/ilaclar/toplu-fiyat', govde(true));
        const zararina = r.degisiklikler.filter((d) => d.zararina).length;
        modal.querySelector('#tf-onizleme').innerHTML = `
          <p class="form-ipucu">${r.urun_sayisi} ürün güncellenecek.${zararina ? ` <b style="color:var(--danger)">${zararina} üründe satış fiyatı alışın altına düşüyor!</b>` : ''}</p>
          <div class="tablo-kaydir" style="max-height:320px;overflow-y:auto">
            <table><thead><tr><th>Ürün</th><th class="num">Satış (eski → yeni)</th><th class="num">Alış (eski → yeni)</th></tr></thead>
            <tbody>${r.degisiklikler
              .map(
                (d) => `<tr${d.zararina ? ' style="color:var(--danger)"' : ''}><td>${UI.esc(d.ad)}</td>
                  <td class="num">${UI.tl(d.eski_satis)} → <b>${UI.tl(d.yeni_satis)}</b></td>
                  <td class="num">${UI.tl(d.eski_alis)} → ${UI.tl(d.yeni_alis)}</td></tr>`
              )
              .join('')}</tbody></table>
          </div>`;
        uygulaBtn.disabled = r.urun_sayisi === 0;
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
    // Uygulandıktan sonra pencere sonucu ve "Geri al" düğmesini gösterir
    const sonucGoster = (r) => {
      delete modal.dataset.yazildi;
      form.hidden = true;
      uygulaBtn.remove();
      modal.querySelector('[data-action="onizle"]').remove();
      modal.querySelector('[data-action="kapat"]').textContent = WebDil.t('Kapat');
      const alislar = r.degisiklikler.filter((d) => d.yeni_alis !== d.eski_alis).map((d) => ({ id: d.id, eski: d.eski_alis, yeni: d.yeni_alis }));
      const sonuc = modal.querySelector('#tf-onizleme');
      sonuc.innerHTML = `<p class="form-ipucu" role="status">${UI.esc(WebDil.t('{n} ürünün fiyatı güncellendi.', { n: r.urun_sayisi }))}</p>`;
      if (!r.kayitlar.length && !alislar.length) return;
      sonuc.insertAdjacentHTML('beforeend', `<button type="button" class="secondary" id="tf-geri-al">${WebDil.t('Geri al')}</button>`);
      sonuc.querySelector('#tf-geri-al').addEventListener('click', UI.kilitli(async () => {
        try {
          const g = await Api.post('/api/fiyat-listesi/geri-al', { kayitlar: r.kayitlar, alislar });
          const ozet = WebDil.t('{n} ürün eski fiyatına döndü', { n: g.geri_alinan.length })
            + (g.atlanan ? `. ${WebDil.t('{n} ürünün fiyatı sonradan değiştiği için dokunulmadı', { n: g.atlanan })}` : '');
          sonuc.innerHTML = `<p class="form-ipucu" role="status">${UI.esc(ozet)}</p>`;
          UI.toast(ozet, 'success');
          onUygulandi();
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));
    };
    uygulaBtn.addEventListener('click', UI.kilitli(async () => {
      if (!(await UI.onay('Fiyatlar güncellenecek. Emin misiniz?', { tehlikeli: true }))) return;
      try {
        const r = await Api.post('/api/ilaclar/toplu-fiyat', govde(false));
        UI.toast(`${r.urun_sayisi} ürünün fiyatı güncellendi`, 'success');
        sonucGoster(r);
        onUygulandi();
      } catch (err) {
        UI.toast(err.message, 'error');
      }
    }));
  }

  const HAREKET_ROZETI = {
    giris: '<span class="badge ok">Giriş</span>',
    cikis: '<span class="badge danger">Çıkış</span>'
  };

  async function stokHareketleriGoster(id, ad) {
    const hareketler = await Api.get(`/api/ilaclar/${id}/hareketler`);
    const satirlar = hareketler.length
      ? hareketler
          .map(
            (h) =>
              `<tr><td>${UI.tarih(h.tarih)}</td><td>${HAREKET_ROZETI[h.tip] || h.tip}</td><td class="num">${h.adet}</td><td>${UI.esc(h.aciklama || '-')}</td></tr>`
          )
          .join('')
      : '<tr><td colspan="4" class="empty-state">Stok hareketi kaydı yok</td></tr>';

    const modal = UI.openModal(`
      <h3>Stok Geçmişi — ${UI.esc(ad)}</h3>
      <table><thead><tr><th>Tarih</th><th>Tip</th><th class="num">Adet</th><th>Açıklama</th></tr></thead>
      <tbody>${satirlar}</tbody></table>
      <div class="modal-actions"><button class="secondary" data-action="kapat">Kapat</button></div>
    `);
    modal.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(modal));
  }

  const view = {
    async render(container, ctx) {
      const yazma = yazmaYetkisiVar(ctx);
      const ilkFiltre = ctx.sorgu?.get('filtre');
      let stokFiltre = STOK_FILTRELERI.some(([deger]) => deger === ilkFiltre) ? ilkFiltre : '';
      let mevcutListe = [];
      container.innerHTML = `
        <section id="stok-ozet-kartlari" class="stat-row operasyon-kpiler" aria-label="Stok özeti">${stokKartlari(null)}</section>
        <section class="card stok-filtreler" aria-label="Stok filtreleri">
          <div class="toolbar">
            <input id="ilac-ara" type="search" aria-label="Stok içinde ara" placeholder="Ürün, barkod, etken madde veya raf ara…" />
            <select id="stok-kategori" aria-label="Kategori"><option value="">Tüm kategoriler</option></select>
            <select id="stok-raf" aria-label="Raf"><option value="">Tüm raflar</option></select>
            <select id="ilac-tip-filtre" aria-label="${WebDil.t('Ürün Tipi')}">
              <option value="">Tüm ürün tipleri</option>
              ${Object.entries(UI.URUN_TIPLERI).map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}
            </select>
            <select id="ilac-sirala" aria-label="Sıralama">
              <option value="oncelik">Öncelikli uyarılar</option><option value="skt">Miat (yakından uzağa)</option>
              <option value="ad">Ad (A–Z)</option><option value="ad_ters">Ad (Z–A)</option>
              <option value="stok">Stok (azdan çoğa)</option><option value="stok_ters">Stok (çoktan aza)</option>
              <option value="fiyat">Fiyat (düşükten yükseğe)</option><option value="fiyat_ters">Fiyat (yüksekten düşüğe)</option>
            </select>
          </div>
          <div class="stok-hap-satiri"><div class="stok-haplar" role="group" aria-label="Hızlı durum filtreleri">
            ${STOK_FILTRELERI.map(([deger, ad, , ton]) => `<button type="button" class="secondary stok-hap" data-stok-filtre="${deger}" data-ton="${ton}"
              aria-pressed="${stokFiltre === deger}">${ad} <span class="stok-sayac">—</span></button>`).join('')}
          </div>
          ${yazma ? `<details class="satir-menu islem-menu" id="stok-diger" data-kaydirirken-konumla><summary>Liste işlemleri</summary><div class="satir-menu-liste">
            <a class="dugme secondary" href="#stok">Stok Hareketleri</a>
            <button type="button" class="secondary" id="toplu-fiyat-btn">Toplu Fiyat</button>
            <button type="button" class="secondary" id="ice-aktar-btn">CSV İçe Aktar</button>
            <a class="dugme secondary" href="/api/ilaclar/disa-aktar" download>CSV Dışa Aktar</a>
          </div></details><button type="button" id="yeni-ilac-btn" hidden>+ Yeni Ürün</button>` : '<a class="dugme secondary" href="#stok">Stok Hareketleri</a>'}</div>
        </section>
        <section class="card operasyon-panel stok-liste" aria-label="Stok ve miat tablosu">
          <div class="operasyon-tablo-kapsayici">
            <table class="ilac-tablo operasyon-tablo">
              <thead><tr><th>İlaç / Ürün Adı</th><th class="num">Barkod</th><th class="num">Stok / Min</th><th class="num">Miat (SKT)</th>
                <th>Raf</th>${yazma ? '<th class="num">Alış</th>' : ''}<th class="num">Satış</th><th>Durum</th><th>İşlemler</th></tr></thead>
              <tbody id="ilac-tbody"><tr><td colspan="${yazma ? 9 : 8}" class="empty-state">Yükleniyor…</td></tr></tbody>
            </table>
          </div>
          <div class="stok-liste-alt">
            <span id="ilac-sayfa" role="status"></span>
            <button id="ilac-sonra" class="secondary" disabled>Daha fazla göster</button>
          </div>
        </section>
        <section class="card" id="ilac-rehber" aria-labelledby="ilac-rehber-baslik" hidden>
          <h3 id="ilac-rehber-baslik">${WebDil.t('Bütün ilaç listesinde')}</h3>
          <p class="form-ipucu">${WebDil.t('Eczanenizde kayıtlı olmayan ürünler. Fiyat, yüklediğiniz fiyat listesinde varsa görünür.')}</p>
          <div id="ilac-rehber-liste" class="fa-us-liste"></div>
        </section>
      `;

      let istek = 0;
      let offset = 0;
      let surum = '';
      const daha = container.querySelector('#ilac-sonra');
      const kategori = container.querySelector('#stok-kategori');
      const raf = container.querySelector('#stok-raf');
      const haplar = Array.from(container.querySelectorAll('[data-stok-filtre]'));
      const secenekleriYukle = async (secim, yol) => {
        try {
          const degerler = await Api.kisaSureli(yol);
          if (!secim.isConnected || !Array.isArray(degerler)) return;
          for (const deger of degerler) secim.add(new Option(deger, deger));
        } catch (err) {
          if (secim.isConnected) UI.toast(err.message, 'error');
        }
      };
      void secenekleriYukle(kategori, '/api/ilaclar/filtreler');
      void secenekleriYukle(raf, '/api/ilaclar/filtreler?alan=raf_konumu');

      const yenile = async (q, devam = false) => {
        const numara = ++istek;
        const baslangic = devam ? offset : 0;
        const oncekiDurum = daha.disabled;
        daha.disabled = true;
        // Arama kutusuna karekod okutulursa icindeki barkodla ara
        if (q && UI.karekodaBenziyor(q)) {
          try {
            q = (await UI.karekodSorgula(q)).karekod.barkod;
          } catch {
            /* cozulemezse oldugu gibi ara */
          }
        }
        if (numara !== istek || !daha.isConnected) return;
        const params = new URLSearchParams({ limit: '100', offset: baslangic, surum: devam ? surum : '', stok_ozeti: '1',
          sirala: container.querySelector('#ilac-sirala').value });
        if (q) params.set('q', q);
        if (stokFiltre) params.set('filtre', stokFiltre);
        if (kategori.value) params.set('kategori', kategori.value);
        if (raf.value) params.set('raf_konumu', raf.value);
        const tip = document.getElementById('ilac-tip-filtre').value;
        if (tip) params.set('urun_tipi', tip);
        let veri;
        try {
          veri = await Api.get('/api/ilaclar/ara?' + params);
        } catch (err) {
          if (numara === istek && devam) daha.disabled = oncekiDurum;
          throw err;
        }
        if (numara !== istek || !daha.isConnected) return;
        const { satirlar, toplam, stok_ozeti: ozet } = veri;
        devam = devam && !veri.yenilendi;
        surum = veri.surum;
        offset = (devam ? baslangic : 0) + satirlar.length;
        mevcutListe = devam ? mevcutListe.concat(satirlar) : satirlar;
        daha.disabled = offset >= toplam || !satirlar.length;
        container.querySelector('#ilac-sayfa').textContent = `${offset} / ${toplam}`;
        container.querySelector('#stok-ozet-kartlari').innerHTML = stokKartlari(ozet);
        haplar.forEach((dugme, i) => {
          const sayi = ozet?.[STOK_FILTRELERI[i][2]];
          dugme.querySelector('.stok-sayac').textContent = sayi?.toLocaleString('tr-TR') ?? '—';
        });
        const tbody = document.getElementById('ilac-tbody');
        const html = satirlar.length
          ? satirlar.map((i) => satirHtml(i, ctx)).join('')
          : `<tr><td colspan="${yazma ? 9 : 8}" class="empty-state">Kayıt bulunamadı</td></tr>`;
        if (!devam) tbody.innerHTML = html;
        else if (satirlar.length) tbody.insertAdjacentHTML('beforeend', html);
        if (!devam) await rehberCiz(q, numara);
      };

      // Katalogda olmayan ilaç da aynı kutudan bulunur
      const rehber = container.querySelector('#ilac-rehber');
      const rehberCiz = async (q, numara) => {
        const bulunan = q.length < 2 ? [] : (await Api.get('/api/titck/ara?aktif=1&q=' + encodeURIComponent(q)).catch(() => [])).filter((t) => !t.katalogda).slice(0, 20);
        if (numara !== istek || !rehber.isConnected) return;
        rehber.hidden = !bulunan.length;
        rehber.querySelector('#ilac-rehber-liste').innerHTML = bulunan.map((t) => {
          const ic = `<span>${UI.esc(t.ad)}</span><small class="form-ipucu">${UI.esc(t.barkod)}${t.satis_fiyati ? ` · ${UI.tl(t.satis_fiyati)}` : ''}</small>`;
          return yazma ? `<button type="button" class="secondary" data-rehber="${UI.esc(t.barkod)}" data-ad="${UI.esc(t.ad)}" data-fiyat="${t.satis_fiyati ?? ''}">${ic}</button>` : `<div class="satir">${ic}</div>`;
        }).join('');
      };
      rehber.addEventListener('click', UI.kilitli(async (e) => {
        const b = e.target.closest('[data-rehber]');
        if (!b) return;
        const girdi = await UI.sor(`${b.dataset.ad}\n${WebDil.t('Satış fiyatı (TL):')}`, { varsayilan: b.dataset.fiyat.replace('.', ',') });
        if (girdi === null) return;
        const satis_fiyati = SayiAlani.sorulan(girdi);
        if (satis_fiyati === null) return;
        try {
          await Api.post('/api/titck/urune-ekle', { barkod: b.dataset.rehber, satis_fiyati });
          UI.toast(WebDil.t('Kataloğa eklendi'), 'success');
          SayfaIsleri.yayinla({ tur: 'ilac' });
          await yenile(container.querySelector('#ilac-ara').value);
        } catch (err) {
          UI.toast(err.message, 'error');
        }
      }));

      const filtrele = (devam = false) => {
        clearTimeout(aramaTimer);
        return yenile(container.querySelector('#ilac-ara').value, devam).catch(err => UI.toast(err.message, 'error'));
      };
      let aramaTimer;
      // Başka sekmede ürün kaydedilince bu sekmedeki liste de güncel fiyatı gösterir
      SayfaIsleri.sekmeDinle(container, (ileti) => {
        if (ileti.tur === 'ilac' && daha.isConnected) filtrele();
      });
      container.querySelector('#ilac-sirala').onchange = () => filtrele();
      kategori.onchange = raf.onchange = () => filtrele();
      haplar.forEach((dugme) => {
        dugme.onclick = () => {
          stokFiltre = dugme.dataset.stokFiltre;
          haplar.forEach((hap) => hap.setAttribute('aria-pressed', String(hap === dugme)));
          filtrele();
        };
      });
      daha.onclick = () => filtrele(true);
      document.getElementById('ilac-tip-filtre').addEventListener('change', () => filtrele());
      document.getElementById('ilac-ara').addEventListener('input', () => {
        istek++;
        daha.disabled = true;
        clearTimeout(aramaTimer);
        aramaTimer = setTimeout(filtrele, 250);
      });

      if (yazmaYetkisiVar(ctx)) {
        document.getElementById('ice-aktar-btn').addEventListener('click', () =>
          iceAktarModali(() => yenile(document.getElementById('ilac-ara').value))
        );
        document.getElementById('toplu-fiyat-btn').addEventListener('click', () => {
          SayfaIsleri.izle(container, () => topluFiyatModali(container, () => yenile(container.querySelector('#ilac-ara').value)), false)
            .catch((err) => UI.toast(err.message, 'error'));
        });
        document.getElementById('yeni-ilac-btn').addEventListener('click', () => {
          const modal = UI.openModal(formHtml(null));
          formuBagla(modal, null, () => yenile(document.getElementById('ilac-ara').value));
        });
      }

      container.addEventListener('click', UI.kilitli(async (e) => {
        const btn = e.target.closest('button[data-action]');
        if (!btn) return;
        const id = Number(btn.dataset.id);
        const ilac = mevcutListe.find((i) => i.id === id);

        if (btn.dataset.action === 'kart') {
          window.IlacKartiAc(id);
        } else if (btn.dataset.action === 'stok-ekle') {
          stokEkleModali(ilac, () => yenile(document.getElementById('ilac-ara').value));
        } else if (btn.dataset.action === 'duzenle') {
          const modal = UI.openModal(formHtml(ilac));
          formuBagla(modal, ilac, () => yenile(document.getElementById('ilac-ara').value));
        } else if (btn.dataset.action === 'partiler') {
          partileriGoster(ilac, ctx, () => yenile(document.getElementById('ilac-ara').value));
        } else if (btn.dataset.action === 'fiyat-gecmisi') {
          fiyatGecmisiGoster(id);
        } else if (btn.dataset.action === 'stok-hareketleri') {
          stokHareketleriGoster(id, ilac.ad);
        } else if (btn.dataset.action === 'sil') {
          if (!(await UI.confirmSil(`"${ilac.ad}" silinsin mi?`))) return;
          try {
            await Api.del(`/api/ilaclar/${id}`);
            UI.toast('İlaç silindi', 'success');
            yenile(document.getElementById('ilac-ara').value);
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }
      }));

      const seed = UI.aramaSeedOku();
      if (seed) document.getElementById('ilac-ara').value = seed;
      await yenile(seed);
    }
  };

  Views.ilaclar = view;
})();
