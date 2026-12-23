(function () {
  const DURUM = {
    eslesiyor: ['Eşleşiyor', 'ok'],
    its_fazla: ['İTS fazla', 'warn'],
    sistem_fazla: ['Sistem fazla', 'danger'],
    tanimsiz: ['Sistemde yok', 'muted']
  };
  const ISLEM_ROZET = { giris: 'ok', satis: 'muted', iade: 'warn' };

  // Kaydedilen alanın eski düğümü taslak izlemesinden çıkar; yeni değişiklikler yeniden izlenir.
  function alanKaydedildi(alan) {
    const yeni = alan.cloneNode(true);
    if (alan.type === 'checkbox') yeni.defaultChecked = alan.checked;
    else yeni.defaultValue = alan.value;
    alan.replaceWith(yeni);
  }

  async function sabahCiz(hedef, user, kosuId) {
    hedef.innerHTML = `
      <section class="card" id="its-sabah" aria-label="Sabah stok kontrolü">
        <h3>Her sabah İTS stok kontrolü</h3>
        <p>Canlı İTS sorgusu yapılmaz. Stok eşitleme sekmesinde kaydettiğiniz son İTS listesi,
          bu şubenin güncel sistem stoğuyla karşılaştırılır. Eski liste güncel İTS stoğunu göstermez.</p>
        <p>İTS kullanıcı bilgisi bu yerel karşılaştırmada kullanılmaz. İTS bildirimi gönderilmez ve stok değiştirilmez.</p>
        <p id="its-sabah-kaynak"></p>
          <p id="its-sabah-liste-uyari" class="badge warn" role="alert" hidden></p>
        <p id="its-sabah-saat-bilgi"></p>
        <form id="its-sabah-form">
          <label><input type="checkbox" id="its-sabah-acik"> Günlük kontrol açık</label>
          <label for="its-sabah-saat">Kontrol saati (sunucunun yerel saati)</label>
          <input type="time" id="its-sabah-saat" required style="width:12rem;max-width:100%">
          <p>Varsayılan saat 07:30. Bilgisayar kapalıysa açılışta kaçırılan son kontrol bir kez yapılır.
            Her şubede günde en fazla bir kontrol yapılır; başarısız kontrol aynı gün yinelenmez.</p>
          <button type="submit" id="its-sabah-kaydet">Ayarı kaydet</button>
        </form>
        <p id="its-sabah-mesaj" role="status" aria-live="polite"></p>
        <p><a href="#its?sekme=esitleme">Stok eşitlemeye git ve listeyi kaydet</a></p>
        <button type="button" class="secondary" id="its-sabah-yenile">Geçmişi yenile</button>
        <button type="button" class="secondary" id="its-sabah-yeniden" title="Hatayla biten bugünkü kontrolü yeniden dener">Hatalı kontrolü yeniden dene</button>
        <div id="its-sabah-gecmis-alani" hidden><label for="its-sabah-gecmis">Kontrol geçmişi (son 60 kontrol)</label>
        <select id="its-sabah-gecmis" data-sayfa-gecisi style="width:auto;max-width:100%"></select></div>
        <div id="its-sabah-sonuc" aria-live="polite"></div>
      </section>`;
    const root = hedef.querySelector('#its-sabah');
    const bul = (s) => root.querySelector(s);
    const mesaj = bul('#its-sabah-mesaj');
    const esc = UI.esc;
    const durumAdi = { tamam: 'Tamamlandı', hata: 'Kontrol yapılamadı', suruyor: 'Kontrol sürüyor' };
    const farkAdi = { yeni: 'Yeni', devam: 'Devam ediyor', kapandi: 'Kapandı' };
    // Bağlantılar yalnız uygulamanın mevcut çözüm ekranlarına gider.
    const linkler = new Set(['#kamu-baglanti', '#mal-kabul', '#emanetler', '#transferler', '#iadeler', '#its?sekme=esitleme']);
    let secili;
    let sira = 0;
    async function detay(id, sayfa = 1) {
      const istek = ++sira;
      const sonuc = bul('#its-sabah-sonuc');
      sonuc.textContent = 'Yükleniyor…';
      if (!id) { sonuc.textContent = 'Henüz kontrol yapılmadı.'; return; }
      try {
        const v = await Api.get(`/api/its/sabah/${encodeURIComponent(id)}?sayfa=${encodeURIComponent(sayfa)}`);
        if (!root.isConnected || istek !== sira) return;
        const k = v.kosu;
        if (k.durum !== 'tamam') {
          sonuc.textContent = `${durumAdi[k.durum] || 'Kontrol yapılamadı'}${k.neden ? ': ' + k.neden : ''}`;
          return;
        }
        const grup = (kontrollu) => {
          const satirlar = v.satirlar.filter((s) => Boolean(s.kontrollu) === kontrollu);
          if (!satirlar.length) return '';
          return `<h4>${kontrollu ? 'Kontrollü ilaçlar (kırmızı / yeşil reçete)' : 'Diğer ürünler'}</h4>
            <ul style="padding-left:20px;overflow-wrap:anywhere">${satirlar.map((s) => `<li style="margin-bottom:16px">
              <b>${esc(s.ilac_adi)}</b> · ${esc(s.gtin)}<br>
              ${esc(farkAdi[s.durum] || s.durum)} · ${esc(s.yas)} gün · İlk görülme: ${esc(s.ilk_gun)}<br>
              Listedeki adet: ${esc(s.its_adet)} · Sistem: ${esc(s.sistem_adet)} · Fark: ${esc(s.fark)}<br>
              Olası neden: ${esc(s.neden)}. <a href="${esc(linkler.has(s.link) ? s.link : '#its?sekme=esitleme')}">İlgili kaydı incele</a>
            </li>`).join('')}</ul>`;
        };
        sonuc.innerHTML = `<h4>${esc(k.gun)} kontrolü</h4>
            ${k.liste_uyarisi ? `<p class="badge warn" role="alert">${esc(k.liste_uyarisi)}</p>` : ''}
          <p>Liste kayıt zamanı: ${esc(k.liste_tarihi)}. Yaş, farkın ilk görüldüğü kontrol gününden hesaplanır.
            Olası nedenler yerel kayıt ipuçlarıdır; kesin neden değildir.</p>
          <dl><dt>Karşılaştırılan ürün</dt><dd>${esc(k.toplam)}</dd>
            <dt>Açık fark</dt><dd>${esc(k.yeni + k.devam)}</dd>
            <dt>Yeni</dt><dd>${esc(k.yeni)}</dd><dt>Devam eden</dt><dd>${esc(k.devam)}</dd>
            <dt>Kapanan</dt><dd>${esc(k.kapandi)}</dd></dl>
          ${grup(true)}${grup(false)}
          ${!k.yeni && !k.devam && !k.kapandi ? '<p>Kaydedilmiş liste ile sistem stoğu arasında fark bulunmadı. Canlı İTS stoğu doğrulanmadı.</p>' : ''}
          <p>Sayfa ${esc(v.sayfa)} / ${esc(v.sayfa_sayisi)} · Sayfada en fazla 100 fark</p>
          <div class="toolbar"><button type="button" class="secondary" id="its-sabah-onceki">Önceki sayfa</button>
            <button type="button" class="secondary" id="its-sabah-sonraki">Sonraki sayfa</button></div>`;
        bul('#its-sabah-onceki').disabled = v.sayfa <= 1;
        bul('#its-sabah-sonraki').disabled = v.sayfa >= v.sayfa_sayisi;
        const sayfayiAc = async (yeniSayfa, odak) => {
          await detay(id, yeniSayfa);
          const dugme = bul(odak);
          if (dugme && !dugme.disabled) dugme.focus();
          else bul('#its-sabah-gecmis').focus();
        };
        bul('#its-sabah-onceki').onclick = () => sayfayiAc(sayfa - 1, '#its-sabah-onceki');
        bul('#its-sabah-sonraki').onclick = () => sayfayiAc(sayfa + 1, '#its-sabah-sonraki');
      } catch (err) {
        if (istek === sira) sonuc.textContent = 'Kontrol okunamadı: ' + err.message;
      }
    }
    async function yenile() {
      const v = await Api.get('/api/its/sabah');
      if (!root.isConnected) return;
      bul('#its-sabah-acik').checked = v.ayar.acik;
      bul('#its-sabah-acik').defaultChecked = v.ayar.acik;
      bul('#its-sabah-saat').value = v.ayar.saat;
      bul('#its-sabah-saat').defaultValue = v.ayar.saat;
      bul('#its-sabah-kaynak').textContent = v.ayar.liste_tarihi ? 'Son liste kayıt zamanı: ' + v.ayar.liste_tarihi : 'Kaydedilmiş İTS listesi yok. Kontrol için önce liste kaydedin.';
        bul('#its-sabah-liste-uyari').hidden = !v.ayar.liste_uyarisi;
        bul('#its-sabah-liste-uyari').textContent = v.ayar.liste_uyarisi;
      bul('#its-sabah-saat-bilgi').textContent = 'Sunucunun yerel saati: ' + v.sunucu_saati;
      const sec = bul('#its-sabah-gecmis');
        bul('#its-sabah-gecmis-alani').hidden = !v.kosular.length;
      sec.innerHTML = v.kosular.map((k) => `<option value="${esc(k.id)}">${esc(k.gun)} · ${esc(durumAdi[k.durum] || k.durum)}</option>`).join('');
      secili = v.kosular.some((k) => String(k.id) === String(secili || kosuId)) ? String(secili || kosuId) : String(v.kosular[0]?.id || '');
      sec.value = secili;
      await detay(secili);
    }
    const yonetici = user?.rol === 'admin';
    for (const el of bul('#its-sabah-form').elements) el.disabled = !yonetici;
    if (!yonetici) mesaj.textContent = 'Günlük kontrolü yalnızca yönetici açabilir ve saatini değiştirebilir.';
    bul('#its-sabah-form').addEventListener('submit', UI.kilitli(async (e) => {
      e.preventDefault();
      const dugme = bul('#its-sabah-kaydet');
      dugme.disabled = true;
      const kayit = { acik: bul('#its-sabah-acik').checked, saat: bul('#its-sabah-saat').value };
      try {
        await Api.put('/api/its/sabah/ayar', kayit);
        if (bul('#its-sabah-acik').checked === kayit.acik) alanKaydedildi(bul('#its-sabah-acik'));
        if (bul('#its-sabah-saat').value === kayit.saat) alanKaydedildi(bul('#its-sabah-saat'));
        mesaj.textContent = 'Bu şubenin günlük kontrol ayarı kaydedildi.';
      } catch (err) { mesaj.textContent = err.message; }
      finally { dugme.disabled = !yonetici; }
    }));
    bul('#its-sabah-gecmis').addEventListener('change', (e) => { secili = e.target.value; void detay(secili); });
    bul('#its-sabah-yenile').addEventListener('click', () => yenile().catch((err) => { mesaj.textContent = err.message; }));
    bul('#its-sabah-yeniden').addEventListener('click', UI.kilitli(async (e) => {
      const dugme = e.currentTarget;
      dugme.disabled = true;
      try {
        const v = await Api.post('/api/its/sabah/yeniden-dene', {});
        mesaj.textContent = 'Kontrol yeniden çalıştırıldı.';
        secili = String(v.kosu_id);
        await yenile();
      } catch (err) { mesaj.textContent = err.message; }
      finally { dugme.disabled = false; }
    }));
    try { await yenile(); } catch (err) { mesaj.textContent = 'Kontrol geçmişi okunamadı: ' + err.message; }
  }

  function indir(ad, satirlar, kolonlar) {
    const csv = [kolonlar.map((k) => k[1]).join(';')]
      .concat(satirlar.map((s) => kolonlar.map((k) => String(s[k[0]] ?? '').replace(/;/g, ',')).join(';')))
      .join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' }));
    a.download = ad;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  const view = {
    async render(container, { user, sorgu = new URLSearchParams() } = {}) {
      const yerel = (d) => new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
      const bugun = new Date();
      let sekme = ['sabah', 'esitleme'].includes(sorgu.get('sekme')) ? sorgu.get('sekme') : 'defter';
      let sonKarsilastirma = [];

      container.innerHTML = `
        <div class="card" style="margin-bottom:16px">
          <p class="form-ipucu" style="margin:0">Bu ekran İTS'ye <b>bildirim göndermez</b>. Okuttuğunuz karekodların kayıtlarını tutar, İTS ekranına girmeniz için dosya hazırlar ve İTS'den aldığınız stok listesini sistem stoğuyla karşılaştırır.</p>
        </div>
        <div class="toolbar" id="its-sekmeler">
          <button class="secondary" data-sekme="defter">Hareket defteri</button>
          <button class="secondary" data-sekme="esitleme">Stok eşitleme</button>
          <button class="secondary" data-sekme="sabah">Sabah stok kontrolü</button>
        </div>
        <div id="its-icerik"></div>`;

      const defterCiz = (hedef) => {
        hedef.innerHTML = `
          <div class="toolbar">
            <input id="its-bas" style="width:auto" type="date" aria-label="${UI.esc(WebDil.t('Başlangıç tarihi'))}" value="${UI.esc(yerel(new Date(bugun.getFullYear(), bugun.getMonth(), 1)))}" />
            <input id="its-bit" style="width:auto" type="date" aria-label="${UI.esc(WebDil.t('Bitiş tarihi'))}" value="${UI.esc(yerel(bugun))}" />
            <select id="its-tip" aria-label="${UI.esc(WebDil.t('İşlem tipi'))}" style="width:auto"><option value="">Tüm işlemler</option><option value="giris">Giriş</option><option value="satis">Satış</option><option value="iade">İade</option></select>
            <input id="its-seri" style="width:auto" placeholder="Seri no" aria-label="${UI.esc(WebDil.t('Seri no'))}" />
            <button id="its-ara" class="secondary">Göster</button>
            <div class="spacer"></div>
            <a id="its-csv" style="text-decoration:none" download><button type="button" class="secondary">CSV</button></a>
            <a id="its-pdf" style="text-decoration:none" download><button type="button" class="secondary">PDF</button></a>
          </div>
          <div class="stat-row" id="its-ozet"></div>
          <div class="card"><table>
            <thead><tr><th>Tarih</th><th>İşlem</th><th>Ürün</th><th>Seri no</th><th>Parti</th><th>SKT</th><th>Belge</th></tr></thead>
            <tbody id="its-tbody"></tbody></table></div>`;
        const sorgu = () => {
          const p = new URLSearchParams({ baslangic: document.getElementById('its-bas').value, bitis: document.getElementById('its-bit').value });
          const tip = document.getElementById('its-tip').value;
          const seri = document.getElementById('its-seri').value.trim();
          if (tip) p.set('tip', tip);
          if (seri) p.set('seri_no', seri);
          return p.toString();
        };
        const yenile = async () => {
          document.getElementById('its-csv').href = `/api/its/hareketler?${sorgu()}&format=csv`;
          document.getElementById('its-pdf').href = `/api/its/hareketler?${sorgu()}&format=pdf`;
          try {
            const v = await Api.get(`/api/its/hareketler?${sorgu()}`);
            document.getElementById('its-ozet').innerHTML = `
              <div class="stat-tile c-mint"><div class="label">Giriş</div><div class="value">${UI.esc(v.sayim.giris)}</div></div>
              <div class="stat-tile c-lilac"><div class="label">Satış</div><div class="value">${UI.esc(v.sayim.satis)}</div></div>
              <div class="stat-tile c-amber"><div class="label">İade</div><div class="value">${UI.esc(v.sayim.iade)}</div></div>`;
            document.getElementById('its-tbody').innerHTML = v.satirlar.length
              ? v.satirlar
                  .map(
                    (s) => `<tr><td>${UI.esc(UI.tarih(s.tarih))}</td><td><span class="badge ${UI.esc(ISLEM_ROZET[s.tip])}">${UI.esc(s.islem)}</span></td><td>${UI.esc(s.ilac_adi || s.gtin)}</td>
                      <td>${UI.esc(s.seri_no)}</td><td>${UI.esc(s.parti_no || '-')}</td><td>${UI.esc(UI.tarih(s.skt))}</td><td>${UI.esc(s.belge || '-')}</td></tr>`
                  )
                  .join('')
              : '<tr><td colspan="7" class="empty-state">Kayıt yok. Satışta veya mal kabulde karekod okutunca burada görünür.</td></tr>';
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        };
        document.getElementById('its-ara').addEventListener('click', yenile);
        return yenile();
      };

      const esitlemeCiz = (hedef) => {
        hedef.innerHTML = `
          <div class="card">
            <h3>İTS stok listesi ile karşılaştır</h3>
            <p class="form-ipucu">İTS ekranından indirdiğiniz stok listesini (CSV / metin) yükleyin ya da yapıştırın. İlk kolon GTIN/barkod, varsa ikinci kolon adet olmalı; adet yoksa her satır bir kutu sayılır.</p>
            <input id="its-dosya" type="file" accept=".csv,.txt,text/csv,text/plain" aria-label="${UI.esc(WebDil.t('İTS stok dosyası'))}" />
            <textarea id="its-metin" rows="6" placeholder="GTIN;Adet&#10;08699504010012;12" aria-label="${UI.esc(WebDil.t('İTS stok listesi'))}"></textarea>
            <div class="modal-actions"><button id="its-karsilastir">Karşılaştır</button>
              <button type="button" class="secondary" id="its-liste-kaydet">Sabah kontrolü için listeyi kaydet</button></div>
            <p id="its-liste-durum" role="status"></p>
          </div>
          <div class="stat-row" id="its-es-ozet"></div>
          <div id="its-es-sonuc"></div>`;
        const kaydet = hedef.querySelector('#its-liste-kaydet');
        kaydet.hidden = user?.rol !== 'admin';
        kaydet.addEventListener('click', UI.kilitli(async () => {
          kaydet.disabled = true;
          const durum = hedef.querySelector('#its-liste-durum');
          durum.textContent = '';
          const metin = hedef.querySelector('#its-metin').value;
          try {
            await Api.post('/api/its/sabah/liste', { metin });
            if (hedef.querySelector('#its-metin').value === metin) {
              alanKaydedildi(hedef.querySelector('#its-metin'));
              hedef.querySelector('#its-dosya').value = '';
            }
            durum.textContent = 'Bu şubenin sabah kontrolü için liste kaydedildi. Yeni liste yükleyene kadar bu liste kullanılacak.';
          } catch (err) {
            durum.textContent = err.message;
          } finally {
            kaydet.disabled = false;
          }
        }));
        document.getElementById('its-dosya').addEventListener('change', async (e) => {
          const f = e.target.files[0];
          if (f) document.getElementById('its-metin').value = await f.text();
        });
        document.getElementById('its-karsilastir').addEventListener('click', UI.kilitli(async () => {
          try {
            const v = await Api.post('/api/its/karsilastir', { metin: document.getElementById('its-metin').value });
            sonKarsilastirma = v.satirlar;
            const o = v.ozet;
            document.getElementById('its-es-ozet').innerHTML = `
              <div class="stat-tile c-mint"><div class="label">Eşleşen</div><div class="value">${UI.esc(o.eslesen)}</div></div>
              <div class="stat-tile c-amber"><div class="label">İTS fazla</div><div class="value">${UI.esc(o.its_fazla)}</div></div>
              <div class="stat-tile c-rose"><div class="label">Sistem fazla</div><div class="value">${UI.esc(o.sistem_fazla)}</div></div>
              <div class="stat-tile"><div class="label">Sistemde yok</div><div class="value">${UI.esc(o.tanimsiz)}</div></div>`;
            document.getElementById('its-es-sonuc').innerHTML = `
              <div class="toolbar"><div class="spacer"></div><button type="button" class="secondary" id="its-fark-indir">Farkları CSV indir</button></div>
              <div class="card"><table>
                <thead><tr><th>Ürün</th><th>GTIN</th><th class="num">İTS</th><th class="num">Sistem</th><th class="num">Fark</th><th>Durum</th></tr></thead>
                <tbody>${v.satirlar
                  .map(
                    (s) => `<tr><td>${UI.esc(s.ilac_adi)}</td><td>${UI.esc(s.gtin)}</td><td class="num">${UI.esc(s.its_adet)}</td><td class="num">${UI.esc(s.sistem_adet)}</td>
                      <td class="num">${s.fark > 0 ? '+' : ''}${UI.esc(s.fark)}</td><td><span class="badge ${UI.esc(DURUM[s.durum][1])}">${UI.esc(DURUM[s.durum][0])}</span></td></tr>`
                  )
                  .join('')}</tbody></table></div>
              ${o.gecersiz_satir ? `<p class="form-ipucu">${UI.esc(o.gecersiz_satir)} satır geçersiz olduğu için atlandı.</p>` : ''}`;
            document.getElementById('its-fark-indir').addEventListener('click', () =>
              indir(
                'its-stok-farklari.csv',
                sonKarsilastirma.filter((s) => s.durum !== 'eslesiyor').map((s) => ({ ...s, durum: DURUM[s.durum][0] })),
                [['ilac_adi', 'Ürün'], ['gtin', 'GTIN'], ['its_adet', 'İTS adet'], ['sistem_adet', 'Sistem adet'], ['fark', 'Fark'], ['durum', 'Durum']]
              )
            );
          } catch (err) {
            UI.toast(err.message, 'error');
          }
        }));
      };

      const goster = async () => {
        document.querySelectorAll('#its-sekmeler button').forEach((b) => b.classList.toggle('active', b.dataset.sekme === sekme));
        const hedef = document.getElementById('its-icerik');
        if (sekme === 'defter') await defterCiz(hedef);
        else if (sekme === 'sabah') await sabahCiz(hedef, user, sorgu.get('kosu'));
        else esitlemeCiz(hedef);
      };
      document.getElementById('its-sekmeler').addEventListener('click', (e) => {
        const b = e.target.closest('button[data-sekme]');
        if (!b) return;
        sekme = b.dataset.sekme;
        goster();
      });
      await goster();
    }
  };

  Views.its = view;
})();
