/* global SayfaIsleri */
// Veri tasima sihirbazi: baska eczane programlarindan alinan Excel / CSV / DBF / yedek dosyalarini
// analiz eder, tur ve sutun eslesmesini gosterir, onizleme ile kac kaydin eklenecegini soyler ve aktarir.
(function () {
  const ALAN_ADI = {
    ad: 'Ürün adı', barkod: 'Barkod', satis_fiyati: 'Satış fiyatı (PSF)', alis_fiyati: 'Alış fiyatı', stok: 'Stok adedi', kategori: 'Kategori', uretici: 'Üretici / firma',
    etken_madde: 'Etken madde', receteli: 'Reçeteli mi', recete_turu: 'Reçete türü', kritik_stok: 'Kritik stok', skt: 'SKT', raf_konumu: 'Raf yeri', parti_no: 'Parti no',
    ad_soyad: 'Ad soyad', soyad: 'Soyad', tc_no: 'TC kimlik no', telefon: 'Telefon', email: 'E-posta', adres: 'Adres', dogum_tarihi: 'Doğum tarihi', saglik_notu: 'Not / sağlık notu',
    bakiye: 'Bakiye (devir)', alacak: 'Alacak / ödenen (bakiyeden düşülür)', firma_adi: 'Firma adı', vergi_no: 'Vergi no', yetkili: 'Yetkili', vade_gun: 'Vade (gün)'
  };
  const TUR = { urun: '💊 Ürün / stok', musteri: '👤 Müşteri / hasta', tedarikci: '🏭 Tedarikçi / depo', atla: '— Aktarma —' };
  let durum = { token: null, tablolar: [], alanlar: null, uyarilar: [] };
  const AKTARIM_ANAHTARI = 'eczam:veri-tasima:son-aktarim';
  let bekleyenAktarim = null;
  const bekleyenGeriAlmalar = new Set();

  const alanSecenek = (tur, secili) =>
    `<option value="">—</option>${(durum.alanlar[tur] || [])
      .filter((a) => !(tur === 'musteri' && a === 'ad'))
      .map((a) => `<option value="${a}" ${secili === a ? 'selected' : ''}>${UI.esc(ALAN_ADI[a] || a)}</option>`)
      .join('')}`;

  function pencereAc(container, html) {
    const modal = SayfaIsleri.pencereAc(container, html);
    modal.dataset.sayfadaSakla = '';
    return modal;
  }

  function onayPenceresi(container, baslik, mesaj, onayMetni = 'Onayla', tehlikeli = false) {
    return new Promise((resolve) => {
      const bitir = (sonuc) => {
        kapanis.disconnect();
        if (m.isConnected) UI.closeModal(m);
        resolve(sonuc);
      };
      const m = pencereAc(container, `<h3>${UI.esc(baslik)}</h3>
        <p>${UI.esc(mesaj)}</p>
        <div class="modal-actions">
          <button class="secondary" data-action="vazgec">Vazgeç</button>
          <button class="${tehlikeli ? 'danger' : ''}" data-action="onay">${UI.esc(onayMetni)}</button>
        </div>`);
      const kapanis = new MutationObserver(() => {
        if (m.isConnected) kapanis.observe(m.parentNode, { childList: true });
        else bitir(false);
      });
      if (!m.isConnected) return bitir(false);
      kapanis.observe(document.body, { childList: true });
      kapanis.observe(m.parentNode, { childList: true });
      m.querySelector('[data-action="vazgec"]').addEventListener('click', () => bitir(false));
      m.querySelector('[data-action="onay"]').addEventListener('click', () => bitir(true));
      m.addEventListener('click', (e) => {
        if (e.target === m) bitir(false);
      });
    });
  }

  function karsilastirmaHtml(k, baslik = 'Karşılaştırma özeti') {
    if (!k || !k.dosya || !k.yazilan) return '';
    const satirlar = [
      ['Ürün sayısı', k.dosya.urun_sayisi, k.yazilan.urun_sayisi, k.fark?.urun_sayisi, false],
      ['Toplam stok adedi', k.dosya.toplam_stok, k.yazilan.toplam_stok, k.fark?.toplam_stok, false],
      ['Stok değeri (alış)', k.dosya.stok_degeri, k.yazilan.stok_degeri, k.fark?.stok_degeri, true],
      ['Müşteri sayısı', k.dosya.musteri_sayisi, k.yazilan.musteri_sayisi, k.fark?.musteri_sayisi, false],
      ['Toplam veresiye bakiyesi', k.dosya.toplam_veresiye_bakiyesi, k.yazilan.toplam_veresiye_bakiyesi, k.fark?.toplam_veresiye_bakiyesi, true],
      ['Tedarikçi sayısı', k.dosya.tedarikci_sayisi, k.yazilan.tedarikci_sayisi, k.fark?.tedarikci_sayisi, false],
      ['Toplam tedarikçi bakiyesi', k.dosya.tedarikci_bakiyesi, k.yazilan.tedarikci_bakiyesi, k.fark?.tedarikci_bakiyesi, true]
    ].filter(([, d, y]) => Number(d || 0) !== 0 || Number(y || 0) !== 0);
    if (!satirlar.length && !(k.fark_satirlari && k.fark_satirlari.length)) return '';
    const bicim = (v, para) => (para ? UI.tl(v || 0) : Number(v || 0).toLocaleString('tr-TR'));
    const farklar = Array.isArray(k.fark_satirlari) ? k.fark_satirlari : [];
    return `<div style="margin-top:12px">
      <h4 style="margin:0 0 6px">${UI.esc(baslik)}</h4>
      ${
        satirlar.length
          ? `<div class="tablo-kaydir"><table><thead><tr><th>Kalem</th><th class="num">Dosyada</th><th class="num">Yazılan</th><th class="num">Fark</th></tr></thead><tbody>
              ${satirlar
                .map(([ad, d, y, f, para]) => {
                  const farkVar = Math.abs(Number(f || 0)) > 0.001;
                  return `<tr><td>${UI.esc(ad)}</td><td class="num">${bicim(d, para)}</td><td class="num">${bicim(y, para)}</td><td class="num" style="${farkVar ? 'color:var(--warning);font-weight:600' : ''}">${bicim(f || 0, para)}</td></tr>`;
                })
                .join('')}
            </tbody></table></div>`
          : ''
      }
      ${
        farklar.length
          ? `<details style="margin-top:8px"><summary><b>Farkı oluşturan satırlar (${(k.fark_satir_sayisi || farklar.length).toLocaleString('tr-TR')})</b></summary>
              <div class="tablo-kaydir" style="margin-top:6px;max-height:220px;overflow:auto"><table><thead><tr><th>Satır</th><th>Durum</th><th>Neden</th></tr></thead><tbody>
                ${farklar
                  .slice(0, 50)
                  .map(
                    (fs) => `<tr><td class="num">${UI.esc(fs.satir)}</td><td><span class="badge ${fs.durum === 'hatali' ? 'danger' : 'warn'}">${fs.durum === 'hatali' ? 'Hatalı' : 'Atlandı'}</span></td><td>${UI.esc(fs.neden)}</td></tr>`
                  )
                  .join('')}
              </tbody></table></div>
            </details>`
          : ''
      }
    </div>`;
  }

  function sayiyaEk(n) {
    const abs = Math.abs(Number(n));
    const son = abs % 10;
    const sonIki = abs % 100;
    if (son === 0) {
      if (sonIki === 0) return "'ü";
      if (sonIki === 20 || sonIki === 50) return "'si";
      if (sonIki === 40 || sonIki === 60 || sonIki === 90) return "'ı";
      if (sonIki === 70 || sonIki === 80) return "'i";
      return "'u";
    }
    if (son === 1 || son === 5 || son === 8) return "'i";
    if (son === 2 || son === 7) return "'si";
    if (son === 3 || son === 4) return "'ü";
    if (son === 6) return "'sı";
    return "'u";
  }

  function tabloKarti(t) {
    const tur = t.secilen_tur || t.tur;
    const es = t.secilen_eslestirme || t.eslestirme;
    return `<div class="card" data-tablo="${t.id}" style="margin-bottom:12px">
      <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <b style="flex:1 1 260px">${UI.esc(t.kaynak)} <span class="form-ipucu">· ${t.satir_sayisi.toLocaleString('tr-TR')} satır</span></b>
        <select data-tur style="width:auto">${Object.entries(TUR).map(([k, e]) => `<option value="${k}" ${tur === k ? 'selected' : ''}>${e}</option>`).join('')}</select>
      </div>
      ${t.kesme_uyarisi ? `<div class="form-ipucu" style="color:var(--warning)">⚠ ${UI.esc(t.kesme_uyarisi)}</div>` : ''}
      ${t.hareket_uyarisi ? `<div class="form-ipucu vt-hareket-uyari" style="color:var(--warning)">⚠ ${UI.esc(t.hareket_uyarisi)}</div>` : ''}
      ${
        tur === 'atla'
          ? '<p class="form-ipucu">Bu tablo aktarılmayacak.</p>'
          : `<div class="form-ipucu" data-onizleme-uyari hidden style="color:var(--warning);background:var(--warning-soft);padding:6px 10px;border-radius:var(--radius-sm);margin-top:8px"></div>
            <div class="tablo-kaydir" style="margin-top:8px"><table class="vt-tablo"><thead><tr>${t.basliklar
              .map((b, i) => `<th><div class="form-ipucu" style="font-weight:600">${UI.esc(b)}</div><select data-kolon="${i}" class="${es[i] ? 'vt-esli' : ''}">${alanSecenek(tur, es[i])}</select></th>`)
              .join('')}</tr></thead>
            <tbody>${t.ornek
              .map((s, si) => `<tr data-satir="${si + 2}">${s.map((h, hi) => `<td data-kolon-hucre="${hi}">${UI.esc(h === null ? '' : String(h).slice(0, 40))}</td>`).join('')}</tr>`)
              .join('')}</tbody></table></div>
            <div class="toolbar" style="margin:6px 0">
              <div class="form-ipucu" data-onizleme></div>
              <div class="spacer"></div>
              <span class="form-ipucu" data-profil>${t.profil_adi ? UI.esc(t.profil_adi) : ''}</span>
              <button class="secondary" data-profil-kaydet>Profili kaydet</button>
            </div>`
      }
    </div>`;
  }

  async function onizle(container, t) {
    const kart = container.querySelector(`[data-tablo="${t.id}"]`);
    const kutu = kart && kart.querySelector('[data-onizleme]');
    const uyariKutu = kart && kart.querySelector('[data-onizleme-uyari]');
    const tur = t.secilen_tur || t.tur;
    if (!kutu || tur === 'atla') return;
    kutu.textContent = 'Hesaplanıyor…';
    if (uyariKutu) {
      uyariKutu.hidden = true;
      uyariKutu.innerHTML = '';
    }
    kart.querySelectorAll('tbody tr[data-satir]').forEach((tr) => {
      tr.style.background = '';
      tr.removeAttribute('title');
      tr.querySelectorAll('td[data-kolon-hucre]').forEach((td) => {
        td.style.color = '';
        td.style.fontWeight = '';
        td.removeAttribute('title');
      });
    });
    const es = t.secilen_eslestirme || t.eslestirme;
    try {
      const r = await SayfaIsleri.istek(container, () =>
        Api.post('/api/veri-tasima/onizle', { token: durum.token, id: t.id, tur, eslestirme: es, ...secenekler(container) })
      );
      kutu.innerHTML = `Kuru çalıştırma: <b>${r.eklendi.toLocaleString('tr-TR')}</b> yeni, <b>${r.guncellendi.toLocaleString('tr-TR')}</b> güncellenecek${r.atlandi ? `, ${r.atlandi.toLocaleString('tr-TR')} atlanacak` : ''}${r.hatali ? `, <span style="color:var(--danger)"><b>${r.hatali.toLocaleString('tr-TR')}</b> hatalı</span>` : ''}.${r.onceki_aktarim ? ` <span style="color:var(--warning)">⚠ Bu dosya daha önce (${UI.tarih(r.onceki_aktarim.zaman)}) aktarılmış.</span>` : ''}`;
      const uyarilar = Array.isArray(r.uyarilar) ? r.uyarilar : [];
      if (uyariKutu && r.onizleme_uyarili_satir > 0) {
        const ozetMetin = `${r.onizleme_incelenen.toLocaleString('tr-TR')} satırdan ${r.onizleme_uyarili_satir.toLocaleString('tr-TR')}${sayiyaEk(r.onizleme_uyarili_satir)} uyarılı`;
        const ilkler = uyarilar
          .slice(0, 5)
          .map((u) => `Satır ${u.satir} (${UI.esc(ALAN_ADI[u.alan] || u.alan)}): "${UI.esc(String(u.ham || '').slice(0, 30))}" — ${UI.esc(u.neden)}`)
          .join('<br>');
        const kalan = uyarilar.length > 5 ? `<br>… ve ${(uyarilar.length - 5).toLocaleString('tr-TR')} uyarı daha` : '';
        uyariKutu.innerHTML = `<b>⚠ ${ozetMetin}</b>${ilkler ? `<div style="margin-top:4px">${ilkler}${kalan}</div>` : ''}`;
        uyariKutu.hidden = false;
      }
      // Ornek tablodaki uyarili satirlari ve ilgili hucreleri isaretle
      const alanKolon = {};
      for (const [ci, alan] of Object.entries(es || {})) if (alan) alanKolon[alan] = ci;
      const satirUyarilari = new Map();
      for (const u of uyarilar) {
        if (!satirUyarilari.has(u.satir)) satirUyarilari.set(u.satir, []);
        satirUyarilari.get(u.satir).push(u);
      }
      for (const [satirNo, liste] of satirUyarilari) {
        const tr = kart.querySelector(`tbody tr[data-satir="${satirNo}"]`);
        if (!tr) continue;
        tr.style.background = 'var(--warning-soft)';
        tr.title = liste.map((u) => `${ALAN_ADI[u.alan] || u.alan}: ${u.neden}`).join(' | ');
        for (const u of liste) {
          const ci = alanKolon[u.alan];
          const td = ci !== undefined ? tr.querySelector(`td[data-kolon-hucre="${ci}"]`) : null;
          if (td) {
            td.style.color = 'var(--warning)';
            td.style.fontWeight = '600';
            td.title = u.neden;
          }
        }
      }
    } catch (err) {
      kutu.innerHTML = `<span style="color:var(--danger)">${UI.esc(err.message)}</span>`;
    }
  }
  const secenekler = (c) => ({
    stok_uzerine_yaz: (c.querySelector('#vt-stok') || {}).value !== 'ekle',
    fiyat_guncelle: Boolean((c.querySelector('#vt-fiyat') || {}).checked)
  });

  // Sunucunun onerdigi otomatik secimi uygula: secilmeyen tablolar "aktarma"
  function otomatikUygula(otomatik) {
    durum.otomatik = otomatik || [];
    const secili = new Map(durum.otomatik.map((o) => [o.id, o]));
    for (const t of durum.tablolar) {
      const o = secili.get(t.id);
      if (o) {
        t.secilen_tur = o.tur;
        t.secilen_eslestirme = { ...o.eslestirme };
      } else t.secilen_tur = 'atla';
    }
  }

  const SEBEP_ROZET = {
    klasor_yok: ['warn', 'Klasör yok'],
    izin_yok: ['danger', 'İzin yok'],
    klasor_okunamadi: ['danger', 'Okunamadı'],
    dosya_yok: ['warn', 'Dosya yok'],
    dosya_cok_buyuk: ['warn', 'Boyut sınırı'],
    dosya_siniri: ['warn', 'Dosya sınırı'],
    program_klasoru_yok: ['warn', 'Klasör bulunamadı'],
    sql_servisi_yok: ['warn', 'SQL servisi yok'],
    baglanti_reddedildi: ['danger', 'Bağlantı reddedildi'],
    zaman_asimi: ['danger', 'Zaman aşımı'],
    veritabani_yok: ['warn', 'Veritabanı yok'],
    bos_veritabani: ['warn', 'Boş veritabanı'],
    tablo_esigi_altinda: ['warn', 'Eşik altında'],
    powershell_hatasi: ['danger', 'Tarama hatası']
  };

  function taramaSebepleriHtml(sebepler, acik) {
    const liste = Array.isArray(sebepler) ? sebepler : [];
    if (!liste.length) return '';
    return `<details id="vt-tarama-sebepleri" ${acik ? 'open' : ''} style="margin-top:10px;border-left:3px solid var(--warning);padding-left:10px">
      <summary style="cursor:pointer"><b>Tarama nedenleri ve atlanan kaynaklar (${liste.length})</b></summary>
      <ul style="list-style:none;margin:8px 0 0;padding:0;display:flex;flex-direction:column;gap:6px">
        ${liste
          .map((s) => {
            const [sinif, etiket] = SEBEP_ROZET[s.kod] || ['warn', 'Atlandı'];
            return `<li data-sebep-kod="${UI.esc(s.kod || '')}" style="display:flex;flex-wrap:wrap;gap:6px;align-items:baseline;overflow-wrap:anywhere;word-break:break-word">
              <span class="badge ${sinif}">${UI.esc(etiket)}</span>
              ${s.hedef ? `<b>${UI.esc(s.hedef)}:</b>` : ''}
              <span class="form-ipucu" style="margin:0">${UI.esc(s.neden || '')}</span>
            </li>`;
          })
          .join('')}
      </ul>
    </details>`;
  }

  async function yerelTara(container) {
    const kutu = container.querySelector('#vt-yerel');
    kutu.innerHTML = '<div class="form-ipucu">🔎 Bilgisayar taranıyor (program klasörleri, SQL Server, Access)… bu 1 dakika sürebilir.</div>';
    let r;
    try {
      r = await Api.get('/api/veri-tasima/yerel/tara');
    } catch (err) {
      kutu.innerHTML = `<div class="form-ipucu" style="color:var(--danger)">${UI.esc(err.message)}</div>`;
      return false;
    }
    if (!r.destek) {
      kutu.innerHTML = `<div class="form-ipucu">${UI.esc(r.neden)}</div>`;
      return;
    }
    const TUR_AD = { sqlserver: '🗄️ SQL Server veritabanı', access: '🗃️ Access veritabanı', dosya: '📄 Veri dosyası' };
    const boyut = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.ceil(b / 1024)} KB`);
    // Varsayilan secim: veritabanlari + okunabilir veri dosyalarinin ilk 10'u
    let dosyaSayisi = 0;
    const onSecili = (k) => k.okunur && (k.tur !== 'dosya' || (dosyaSayisi++ < 10 && !/\.(txt|json)$/i.test(k.ad)));
    const sebepler = Array.isArray(r.sebepler) ? r.sebepler : [];
    const onemliSebep = sebepler.some((s) => s.kod !== 'klasor_yok');
    kutu.innerHTML = `
      <div style="margin-top:12px">${
        r.programlar.length
          ? `<b>Bulunan eczane programları:</b> ${r.programlar.map((p) => `<span class="badge ok">${UI.esc(p.ad)}${p.surum ? ' ' + UI.esc(p.surum) : ''}</span>`).join(' ')}`
          : '<b>Bilinen bir eczane programı klasörü bulunamadı.</b> Aşağıdan dosya yükleyebilirsiniz.'
      }</div>
      ${
        r.kaynaklar.length
          ? `<div class="tablo-kaydir" style="margin-top:8px;max-height:320px;overflow:auto"><table><thead><tr><th></th><th>Kaynak</th><th>Tür</th><th>Ayrıntı</th></tr></thead><tbody>
            ${r.kaynaklar
              .map(
                (k) => `<tr style="${k.okunur ? '' : 'opacity:.55'}"><td><input type="checkbox" class="vt-kaynak" value="${k.id}" ${k.okunur ? '' : 'disabled'} ${onSecili(k) ? 'checked' : ''} style="width:auto" /></td>
                  <td><b>${UI.esc(k.ad)}</b>${k.program ? `<br><small class="form-ipucu">${UI.esc(k.program)}</small>` : ''}</td><td>${TUR_AD[k.tur]}</td>
                  <td><small class="form-ipucu">${
                    k.tur === 'sqlserver'
                      ? `${k.tablo_sayisi} tablo; işe yarar: ${k.aday_tablolar.map((a) => `${UI.esc(a.tablo)} (${a.satir.toLocaleString('tr-TR')})`).join(', ')}`
                      : k.okunur
                        ? `${boyut(k.boyut || 0)} · ${UI.tarih(k.degisme)}`
                        : UI.esc(k.neden || '')
                  }</small></td></tr>`
              )
              .join('')}</tbody></table></div>
            <div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap"><button id="vt-yerel-oku">Seçilenleri oku ve otomatik eşleştir</button></div>`
          : '<p class="form-ipucu">Okunabilecek veri kaynağı bulunamadı. Eski programdan listeleri Excel\'e aktarıp aşağıdan yükleyin.</p>'
      }
      ${taramaSebepleriHtml(sebepler, !r.kaynaklar.length || onemliSebep)}`;
    const oku = kutu.querySelector('#vt-yerel-oku');
    if (oku)
      oku.addEventListener('click', async () => {
        const kaynaklar = [...kutu.querySelectorAll('.vt-kaynak:checked')].map((c) => c.value);
        if (!kaynaklar.length) return UI.toast('En az bir kaynak seçin', 'error');
        oku.disabled = true;
        oku.textContent = 'Okunuyor…';
        try {
          const v = await Api.post('/api/veri-tasima/yerel/oku', { kaynaklar, token: durum.token });
          durum.token = v.token;
          durum.tablolar.push(...v.tablolar);
          durum.uyarilar.push(...v.uyarilar);
          otomatikUygula(v.otomatik);
          ciz(container);
          if (container.getRootNode() === document) container.querySelector('#vt-govde').scrollIntoView({ behavior: 'smooth' });
        } catch (err) {
          UI.toast(err.message, 'error');
        }
        oku.disabled = false;
        oku.textContent = 'Seçilenleri oku ve otomatik eşleştir';
      });
  }

  async function dosyalariYukle(container, dosyalar) {
    const durumKutu = container.querySelector('#vt-durum');
    for (const [i, d] of [...dosyalar].entries()) {
      durumKutu.textContent = `Okunuyor: ${d.name} (${i + 1}/${dosyalar.length})…`;
      try {
        const adres = `/api/veri-tasima/analiz?ad=${encodeURIComponent(d.name)}${durum.token ? `&token=${durum.token}` : ''}`;
        const res = await SayfaIsleri.istek(container, () => fetch(adres, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: d
        }));
        const v = await res.json();
        if (!res.ok) throw new Error(v.error || 'Dosya okunamadı');
        durum.token = v.token;
        durum.tablolar.push(...v.tablolar);
        durum.uyarilar.push(...v.uyarilar);
        durum.otomatik = v.otomatik || [];
      } catch (err) {
        durum.uyarilar.push(`${d.name}: ${err.message}`);
      }
    }
    durumKutu.textContent = '';
    if (durum.otomatik && durum.otomatik.length) otomatikUygula(durum.otomatik);
    ciz(container);
  }

  function aktarimiIzle(container, is) {
    return SayfaIsleri.izle(container, () => aktarimSonucunuBekle(container, is));
  }

  async function aktarimSonucunuBekle(container, is) {
    const govde = container.querySelector('#vt-govde');
    const dosya = container.querySelector('#vt-dosya');
    dosya.disabled = true;
    govde.innerHTML = `<div class="card">
      <h3>Veri aktarımı</h3><progress id="vt-ilerleme" aria-label="Aktarım ilerlemesi"></progress>
      <p id="vt-ilerleme-yazi" role="status"></p>
      <button id="vt-aktarim-tekrar" hidden>Durumu tekrar kontrol et</button>
    </div>`;
    const cubuk = govde.querySelector('#vt-ilerleme');
    const yazi = govde.querySelector('#vt-ilerleme-yazi');
    const tekrar = govde.querySelector('#vt-aktarim-tekrar');
    tekrar.addEventListener('click', () => aktarimiIzle(container, is));
    try {
      if (is.veri) {
        try {
          await Api.post('/api/veri-tasima/aktarim', { ...is.veri, is_id: is.id });
          is.veri = null;
        } catch (err) {
          if (err.status === 409 && err.data && err.data.kod === 'cift_aktarim') {
            const onceki = err.data.onceki_aktarim || {};
            const devam = await onayPenceresi(
              container,
              'Aynı dosya daha önce aktarılmış',
              `"${onceki.dosya_adi || 'Bu dosya'}" daha önce ${onceki.zaman ? UI.tarih(onceki.zaman) : ''} tarihinde aktarılmış. Yine de aktarmak istiyor musunuz?`,
              'Yine de aktar',
              true
            );
            if (!devam) {
              bekleyenAktarim = null;
              sessionStorage.removeItem(AKTARIM_ANAHTARI);
              dosya.disabled = false;
              ciz(container);
              return;
            }
            const yeniId = Array.from(crypto.getRandomValues(new Uint8Array(18)), (n) => n.toString(16).padStart(2, '0')).join('');
            is.id = yeniId;
            is.veri = { ...is.veri, yine_de_aktar: true };
            sessionStorage.setItem(AKTARIM_ANAHTARI, yeniId);
            await SayfaIsleri.istek(container, () => Api.post('/api/veri-tasima/aktarim', { ...is.veri, is_id: is.id }));
            is.veri = null;
          } else {
            throw err;
          }
        }
      }
      while (cubuk.isConnected) {
        const r = await SayfaIsleri.istek(container, () => Api.get('/api/veri-tasima/aktarim/' + is.id));
        if (!cubuk.isConnected) return;
        cubuk.max = Math.max(1, r.toplam);
        cubuk.value = r.islenen;
        yazi.textContent = `${r.islenen.toLocaleString('tr-TR')} / ${r.toplam.toLocaleString('tr-TR')} satır işlendi`;
        if (r.durum === 'tamamlandi' || r.durum === 'kesildi') {
          bekleyenAktarim = null;
          sessionStorage.removeItem(AKTARIM_ANAHTARI);
          dosya.disabled = false;
          sonucGoster(container, r.sonuclar, r.durum, r.duzenleme, is.id, r.karsilastirma, r.yedek_dosyasi);
          durum = { ...durum, tablolar: [], uyarilar: [], token: null };
          ciz(container);
          await gecmisiYukle(container);
          return r.durum === 'tamamlandi' && !r.sonuclar.some((s) => s.hata);
        }
        // Saniyede bir; sekme arkadayken 5 sn (istek bütçesi), öne gelince hemen güncel durum
        await SayfaIsleri.yoklamaBekle(1000);
      }
    } catch (err) {
      yazi.textContent = err.message;
      tekrar.hidden = false;
      if (err.status && [400, 403, 404, 409, 500].includes(err.status)) {
        const kapat = document.createElement('button');
        kapat.className = 'secondary';
        kapat.textContent = 'Dosya seçimine dön';
        kapat.addEventListener('click', () => {
          bekleyenAktarim = null;
          sessionStorage.removeItem(AKTARIM_ANAHTARI);
          dosya.disabled = false;
          ciz(container);
        });
        tekrar.after(kapat);
      }
    }
    return false;
  }

  async function kuruRaporGoster(container, islemler) {
    try {
      const r = await Api.post('/api/veri-tasima/kuru-calistir', { token: durum.token, islemler, ...secenekler(container) });
      const hataliSatirlar = (r.tablolar || []).flatMap((t) =>
        (t.hatali_satirlar || []).map((h) => ({ kaynak: t.kaynak, ...h }))
      );
      const m = pencereAc(container, `<h3 class="modal-genis">Kuru çalıştırma raporu (değişiklik yapılmadı)</h3>
        ${
          r.onceki_aktarim
            ? `<div class="card" style="border-left:4px solid var(--warning);margin-bottom:10px">⚠ Bu dosya daha önce <b>${UI.tarih(r.onceki_aktarim.zaman)}</b> tarihinde aktarılmış (${UI.esc(r.onceki_aktarim.dosya_adi)}).</div>`
            : ''
        }
        <div class="tablo-kaydir"><table><thead><tr><th>Tür</th><th class="num">Eklenecek</th><th class="num">Güncellenecek</th><th class="num">Atlanacak</th><th class="num">Hatalı</th></tr></thead><tbody>
        ${Object.entries(r.turler || {})
          .map(
            ([tur, s]) =>
              `<tr><td>${TUR[tur] || UI.esc(tur)}</td><td class="num">${s.eklendi.toLocaleString('tr-TR')}</td><td class="num">${s.guncellendi.toLocaleString('tr-TR')}</td><td class="num">${s.atlandi.toLocaleString('tr-TR')}</td><td class="num" style="${s.hatali ? 'color:var(--danger);font-weight:600' : ''}">${s.hatali.toLocaleString('tr-TR')}</td></tr>`
          )
          .join('')}
        </tbody></table></div>
        ${
          hataliSatirlar.length
            ? `<h4 style="margin:12px 0 6px">Hatalı / uyarılı satırlar (${hataliSatirlar.length})</h4>
               <div class="tablo-kaydir" style="max-height:200px;overflow:auto"><table><thead><tr><th>Tablo</th><th class="num">Satır</th><th>Alan</th><th>Neden</th></tr></thead><tbody>
                 ${hataliSatirlar
                   .slice(0, 50)
                   .map(
                     (h) => `<tr><td>${UI.esc(h.kaynak)}</td><td class="num">${UI.esc(h.satir)}</td><td>${UI.esc(ALAN_ADI[h.alan] || h.alan)}</td><td>${UI.esc(h.neden)}</td></tr>`
                   )
                   .join('')}
               </tbody></table></div>`
            : ''
        }
        ${karsilastirmaHtml(r.karsilastirma, 'Tahmini karşılaştırma özeti')}
        <div class="modal-actions"><button data-action="kapat">Kapat</button></div>`);
      m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
    } catch (err) {
      UI.toast(err.message, 'error');
    }
  }

  function ciz(container) {
    const govde = container.querySelector('#vt-govde');
    govde.innerHTML = `
      ${durum.uyarilar.length ? `<div class="card" style="border-left:4px solid var(--warning);margin-bottom:12px">${durum.uyarilar.map((u) => `<div>• ${UI.esc(u)}</div>`).join('')}</div>` : ''}
      ${
        durum.tablolar.length
          ? `<div class="card" style="margin-bottom:12px;display:flex;gap:14px;flex-wrap:wrap;align-items:center">
              <b style="flex:1">${durum.tablolar.length} tablo bulundu. Türünü ve sütunlarını kontrol edin; yanlış eşleşen sütunu değiştirin.</b>
              <label style="margin:0">Stok <select id="vt-stok" style="width:auto"><option value="yaz">Dosyadaki stok olsun (üzerine yaz)</option><option value="ekle">Mevcut stoğa ekle</option></select></label>
              <label style="margin:0"><input type="checkbox" id="vt-fiyat" style="width:auto" checked /> Mevcut ürünlerin fiyatlarını güncelle</label>
              <label style="margin:0"><input type="checkbox" id="vt-duzenle" style="width:auto" /> TİTCK ile kataloğu ayrıca düzenle (geri alma kapsamı dışında)</label>
              <button class="secondary" id="vt-kuru">🔍 Kuru çalıştırma</button>
              <button id="vt-aktar">⬇ Seçilenleri aktar</button>
            </div>
            ${
              durum.otomatik && durum.otomatik.length
                ? `<div class="card" style="margin-bottom:12px;border-left:4px solid var(--success)">⚡ <b>Otomatik seçildi:</b> ${durum.otomatik.map((o) => `${TUR[o.tur]} ← <i>${UI.esc(o.kaynak)}</i> (${o.satir.toLocaleString('tr-TR')} satır)`).join(' · ')}. Diğer tablolar "Aktarma" olarak işaretlendi; isterseniz değiştirin.</div>`
                : ''
            }
            ${durum.tablolar.map(tabloKarti).join('')}`
          : ''
      }`;
    for (const t of durum.tablolar) onizle(container, t);
    govde.querySelectorAll('[data-tablo]').forEach((kart) => {
      const t = durum.tablolar.find((x) => x.id === Number(kart.dataset.tablo));
      const profilDugme = kart.querySelector('[data-profil-kaydet]');
      profilDugme?.addEventListener('click', async () => {
        const ad = await UI.sor('Eşleştirme profili adı', { varsayilan: t.profil_adi || '' });
        if (!ad?.trim()) return;
        profilDugme.disabled = true;
        try {
          const tur = t.secilen_tur || t.tur;
          const eslestirme = t.secilen_eslestirme || t.eslestirme;
          const p = await Api.post('/api/veri-tasima/profil', { token: durum.token, id: t.id, ad, tur, eslestirme });
          t.profil_adi = p.ad;
          t.oneriler[tur] = { ...eslestirme };
          kart.querySelector('[data-profil]').textContent = p.ad;
          UI.toast('Eşleştirme profili kaydedildi', 'success');
        } catch (err) {
          UI.toast(err.message, 'error');
        } finally {
          profilDugme.disabled = false;
        }
      });
      kart.querySelector('[data-tur]').addEventListener('change', (e) => {
        t.secilen_tur = e.target.value;
        // Tur degisince o turun onerilen eslesmesi kullanilir
        t.secilen_eslestirme = e.target.value === 'atla' ? {} : { ...t.oneriler[e.target.value] };
        ciz(container);
      });
      kart.querySelectorAll('[data-kolon]').forEach((sel) =>
        sel.addEventListener('change', () => {
          const es = { ...(t.secilen_eslestirme || t.eslestirme) };
          // Ayni alan iki sutuna verilemez
          for (const k of Object.keys(es)) if (es[k] === sel.value) delete es[k];
          if (sel.value) es[sel.dataset.kolon] = sel.value;
          else delete es[sel.dataset.kolon];
          t.secilen_eslestirme = es;
          kart.querySelectorAll('[data-kolon]').forEach((s2) => {
            s2.value = es[s2.dataset.kolon] || '';
            s2.classList.toggle('vt-esli', Boolean(es[s2.dataset.kolon]));
          });
          onizle(container, t);
        })
      );
    });
    const tekrar = () => durum.tablolar.forEach((t) => onizle(container, t));
    const stokSec = govde.querySelector('#vt-stok');
    if (stokSec) stokSec.addEventListener('change', tekrar);
    const fiyat = govde.querySelector('#vt-fiyat');
    if (fiyat) fiyat.addEventListener('change', tekrar);
    const seciliIslemler = () =>
      durum.tablolar
        .filter((t) => (t.secilen_tur || t.tur) !== 'atla')
        .map((t) => ({ id: t.id, tur: t.secilen_tur || t.tur, eslestirme: t.secilen_eslestirme || t.eslestirme }));
    const kuruDugme = govde.querySelector('#vt-kuru');
    if (kuruDugme)
      kuruDugme.addEventListener('click', async () => {
        const islemler = seciliIslemler();
        if (!islemler.length) return UI.toast('Aktarılacak tablo yok', 'error');
        kuruDugme.disabled = true;
        try {
          await SayfaIsleri.izle(container, () => kuruRaporGoster(container, islemler), false);
        } finally {
          kuruDugme.disabled = false;
        }
      });
    const aktar = govde.querySelector('#vt-aktar');
    if (aktar)
      aktar.addEventListener('click', async () => {
        const islemler = seciliIslemler();
        if (!islemler.length) return UI.toast('Aktarılacak tablo yok', 'error');
        const onay = await onayPenceresi(
          container,
          'Veri aktarımını başlat',
          `${islemler.length} tablo aktarılacak. Aktarımdan önce otomatik güvenlik yedeği alınır; yedek alınamazsa aktarım başlamaz. Devam edilsin mi?`,
          'Aktarımı başlat',
          false
        );
        if (!onay) return;
        const id = Array.from(crypto.getRandomValues(new Uint8Array(18)), (n) => n.toString(16).padStart(2, '0')).join('');
        bekleyenAktarim = { id, veri: { token: durum.token, islemler, ...secenekler(container), duzenle: Boolean((container.querySelector('#vt-duzenle') || {}).checked) } };
        sessionStorage.setItem(AKTARIM_ANAHTARI, id);
        aktarimiIzle(container, bekleyenAktarim);
      });
  }

  function sonucGoster(container, sonuclar, durumKod, duzenleme, isId, karsilastirma, yedekDosyasi) {
    const baslik = durumKod === 'kesildi' ? 'Aktarım kesildi' : sonuclar.some((s) => s.hata) ? 'Aktarım hatalarla tamamlandı' : 'Aktarım tamamlandı';
    const m = pencereAc(container, `<h3 class="modal-genis">${baslik}</h3>
      ${durumKod === 'kesildi' ? '<p>Tablo sonuçlarını ve kaydedilen verileri kontrol edin.</p>' : ''}
      ${yedekDosyasi ? `<p class="form-ipucu">🛡️ Aktarım öncesi otomatik yedek alındı: <b>${UI.esc(yedekDosyasi)}</b></p>` : ''}
      <div class="tablo-kaydir"><table><thead><tr><th>Tablo</th><th>Tür</th><th class="num">Yeni</th><th class="num">Güncellenen</th><th class="num">Atlanan</th><th>Ek</th></tr></thead><tbody>
      ${sonuclar
        .map((s, idx) => {
          const hataSayisi = s.hata_sayisi ?? s.hatalar?.length ?? 0;
          const indirBaglanti =
            hataSayisi && isId
              ? `<br><a href="/api/veri-tasima/aktarim/${encodeURIComponent(isId)}/hatalar.csv?tablo=${idx}" download="aktarim-hatalari.csv">Tümünü indir (${hataSayisi.toLocaleString('tr-TR')} hata kaydı, CSV)</a>`
              : '';
          return `<tr><td>${UI.esc(s.kaynak)}</td><td>${TUR[s.tur]}</td>${
            s.hata
              ? `<td colspan="4" style="color:var(--danger)">${UI.esc(s.hata)}</td>`
              : `<td class="num">${s.eklendi}</td><td class="num">${s.guncellendi}</td><td class="num">${s.atlandi}</td>
                <td>${s.stok_girisi ? `Stok farkı (net): ${s.stok_girisi > 0 ? '+' : ''}${s.stok_girisi} adet` : ''}${s.bakiye_aktarilan ? `Devir bakiyesi: ${UI.tl(s.bakiye_aktarilan)}` : ''}${s.kesme_uyarisi ? `<br><small style="color:var(--warning)">⚠ ${UI.esc(s.kesme_uyarisi)}</small>` : ''}${hataSayisi ? `<br><small style="color:var(--warning)">${(s.hatalar || []).slice(0, 5).map(UI.esc).join('<br>')}</small>${indirBaglanti}` : ''}</td>`
          }</tr>`;
        })
        .join('')}</tbody></table></div>
      ${karsilastirmaHtml(karsilastirma)}
      ${
        duzenleme
          ? `<p class="form-ipucu" style="margin-top:10px">🧹 Düzenleme: ${duzenleme.titck_tamamlanan} ürünün bilgisi TİTCK listesinden tamamlandı (${duzenleme.recete_turu} reçete türü, ${duzenleme.kategori} kategori), ${duzenleme.ad_duzeltilen} ürün adı temizlendi.${duzenleme.titck_yuklu ? '' : ' TİTCK listesi yüklü değil; İlaç Kartı sayfasından indirip "Düzenle"yi tekrar çalıştırırsanız etken madde, firma ve reçete türü de tamamlanır.'}</p>`
          : ''
      }
      <div class="modal-actions"><button data-action="kapat">Tamam</button></div>`);
    m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
  }

  function geriAlmaSonucGoster(container, sonuc) {
    const korunanlar = Array.isArray(sonuc.korunanlar) ? sonuc.korunanlar : [];
    const m = pencereAc(container, `<h3 class="modal-genis">${korunanlar.length ? 'Aktarım kısmen geri alındı' : 'Aktarım geri alındı'}</h3>
      <p><b>${sonuc.silinen}</b> yeni kayıt silindi, <b>${sonuc.eski_haline_donen}</b> güncellenen kayıt eski değerine döndürüldü${korunanlar.length ? `, <b>${sonuc.korunan_sayisi}</b> kayıt korundu` : ''}.</p>
      ${
        korunanlar.length
          ? `<div class="tablo-kaydir" style="max-height:240px;overflow:auto"><table><thead><tr><th>Tablo</th><th>Kayıt</th><th>Neden korundu</th></tr></thead><tbody>
              ${korunanlar
                .map((k) => `<tr><td>${UI.esc(k.tablo)}</td><td>${UI.esc(k.ad || k.kayit_id)}</td><td>${UI.esc(k.neden)}</td></tr>`)
                .join('')}
            </tbody></table></div>`
          : ''
      }
      <div class="modal-actions"><button data-action="kapat">Tamam</button></div>`);
    m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
  }

  const DURUM_ROZET = {
    tamamlandi: ['ok', 'Tamamlandı'],
    geri_alindi: ['warn', 'Geri alındı'],
    kismi_geri_alindi: ['warn', 'Kısmi geri alındı'],
    hatali: ['danger', 'Hatalı']
  };

  function sayilarMetni(sayilar) {
    if (!sayilar || typeof sayilar !== 'object') return '—';
    const parcalar = [];
    for (const [tur, s] of Object.entries(sayilar)) {
      if (!s || typeof s !== 'object') continue;
      const ad = { urun: 'Ürün', musteri: 'Müşteri', tedarikci: 'Tedarikçi' }[tur] || tur;
      parcalar.push(`${ad}: +${s.eklendi || 0} / ↻${s.guncellendi || 0}`);
    }
    return parcalar.length ? parcalar.join(' · ') : '—';
  }

  async function gecmisiYukle(container) {
    const kutu = container.querySelector('#vt-gecmis');
    if (!kutu) return;
    try {
      const { aktarimlar } = await SayfaIsleri.istek(container, () => Api.get('/api/veri-tasima/aktarimlar'));
      if (!kutu.isConnected) return;
      if (!aktarimlar || !aktarimlar.length) {
        kutu.innerHTML = `<div class="card" style="margin-top:12px"><h3 style="margin-top:0">Geçmiş aktarımlar</h3><p class="form-ipucu">Henüz kaydedilmiş bir aktarım yok.</p></div>`;
        return;
      }
      kutu.innerHTML = `<div class="card" style="margin-top:12px">
        <h3 style="margin-top:0">Geçmiş aktarımlar</h3>
        <div class="tablo-kaydir"><table><thead><tr><th>Tarih</th><th>Dosya</th><th>Sayılar</th><th>Durum</th><th>İşlem</th></tr></thead><tbody>
        ${aktarimlar
          .map((a) => {
            const [sinif, etiket] = DURUM_ROZET[a.durum] || ['', a.durum];
            return `<tr>
              <td>${UI.tarih(a.zaman)}</td>
              <td><b>${UI.esc(a.dosya_adi)}</b>${a.kullanici_adi ? `<br><small class="form-ipucu">${UI.esc(a.kullanici_adi)}</small>` : ''}</td>
              <td><small>${UI.esc(sayilarMetni(a.sayilar))}</small></td>
              <td><span class="badge ${sinif}">${UI.esc(etiket)}</span></td>
              <td style="white-space:nowrap">
                ${a.karsilastirma ? `<button class="secondary" data-gecmis-ozet="${a.id}">Özet</button> ` : ''}
                ${a.geri_alinabilir ? `<button class="danger" data-geri-al="${a.id}">Geri al</button>` : '<span class="form-ipucu">—</span>'}
              </td>
            </tr>`;
          })
          .join('')}
        </tbody></table></div>
      </div>`;
      kutu.querySelectorAll('[data-gecmis-ozet]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const a = aktarimlar.find((x) => x.id === Number(btn.dataset.gecmisOzet));
          if (!a) return;
          const m = pencereAc(container, `<h3 class="modal-genis">Aktarım özeti — ${UI.esc(a.dosya_adi)}</h3>
            <p class="form-ipucu">Tarih: ${UI.tarih(a.zaman)}${a.yedek_dosyasi ? ` · Yedek: ${UI.esc(a.yedek_dosyasi)}` : ''}</p>
            ${karsilastirmaHtml(a.karsilastirma)}
            <div class="modal-actions"><button data-action="kapat">Kapat</button></div>`);
          m.querySelector('[data-action="kapat"]').addEventListener('click', () => UI.closeModal(m));
        });
      });
      kutu.querySelectorAll('[data-geri-al]').forEach((btn) => {
        btn.addEventListener('click', async () => {
          const a = aktarimlar.find((x) => x.id === Number(btn.dataset.geriAl));
          if (!a || bekleyenGeriAlmalar.has(a.id)) return;
          bekleyenGeriAlmalar.add(a.id);
          btn.disabled = true;
          try {
            const onay = await onayPenceresi(
              container,
              'Aktarımı geri al',
              `"${a.dosya_adi}" aktarımı geri alınacak: yeni eklenen kayıtlar silinir, güncellenen kayıtlar eski değerine döner. Satış yapılan, değişen veya mali hareketi olan kayıtlar korunur. Devam edilsin mi?`,
              'Evet, geri al',
              true
            );
            if (!onay) return;
            await SayfaIsleri.izle(container, async () => {
              const r = await Api.post(`/api/veri-tasima/aktarimlar/${a.id}/geri-al`, {});
              geriAlmaSonucGoster(container, r);
              await gecmisiYukle(container);
            }, false);
          } catch (err) {
            UI.toast(err.message, 'error');
          } finally {
            bekleyenGeriAlmalar.delete(a.id);
            btn.disabled = false;
          }
        });
      });
    } catch {
      // Yonetici yetkisi yoksa veya gecici hata varsa sessiz gec
    }
  }

  const view = {
    async render(container) {
      SayfaIsleri.taslak(container, () => durum.tablolar.length > 0 || Boolean(bekleyenAktarim));
      if (!durum.alanlar) durum.alanlar = (await Api.get('/api/veri-tasima/alanlar')).alanlar;
      container.innerHTML = `
        <div class="card" style="margin-bottom:12px;border-left:4px solid var(--btn-bg)">
          <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap"><div style="flex:1;min-width:240px"><b>🔎 Bu bilgisayardaki eczane programından otomatik al</b><div class="form-ipucu">Bilgisayardaki eski eczane programlarının klasörlerini, SQL Server ve Access veritabanlarını bulur; ürün, stok, hasta ve depo tablolarını kendisi seçip eşleştirir. Eski programdaki verilere dokunmaz, yalnızca okur. Eczam'ın eczane bilgisayarında çalışıyor olması gerekir.</div></div>
          <button id="vt-yerel-tara">Bilgisayarı tara</button></div>
          <div id="vt-yerel"></div>
        </div>
        <div class="card" style="margin-bottom:12px">
          <h3 style="margin-top:0">…ya da dosya yükleyin</h3>
          <p>Eski eczane programınızdan ya da Excel listelerinizden <b>ürün/stok</b>, <b>müşteri/hasta (veresiye bakiyesiyle)</b> ve <b>tedarikçi/depo (borç bakiyesiyle)</b> bilgilerini tekrar yazmadan aktarın. Dosyanın türü ve sütunları otomatik tanınır; aynı kayıt barkod, TC, telefon, vergi no ya da adla eşleşir, tekrar aktarımda kopya oluşmaz.</p>
          <label class="vt-birak" id="vt-birak">
            <input type="file" id="vt-dosya" multiple hidden accept=".xlsx,.xlsm,.xls,.csv,.txt,.dbf,.zip,.json,.sql,.db,.sqlite,.s3db,.htm,.html" />
            <b>📂 Dosyaları buraya sürükleyin ya da tıklayıp seçin</b>
            <span class="form-ipucu">Excel (.xlsx, eski .xls), CSV/TXT, dBase (.dbf), SQLite yedeği (.db), SQL dökümü (.sql), JSON ve bunları içeren .zip · birden fazla dosya seçilebilir</span>
          </label>
          <div id="vt-durum" class="form-ipucu" style="margin-top:8px"></div>
          <details style="margin-top:10px"><summary><b>Eski programdan dosya nasıl alınır?</b></summary>
            <ol class="form-ipucu" style="margin:8px 0 0 18px;padding:0;line-height:1.7">
              <li>Eski programda <b>stok / ilaç listesi</b>, <b>hasta / müşteri (cari) listesi</b> ve <b>depo / firma listesi</b> ekranlarını açın.</li>
              <li>Listeyi tümüyle gösterip <b>Excel'e aktar</b> (ya da Yazdır → Excel / Dosyaya kaydet) ile kaydedin. Hangi sütunların geldiği önemli değil; burada eşleştirilir.</li>
              <li>Programın klasöründeki <b>.dbf</b> dosyaları ya da yedek klasöründeki <b>.db / .sql / .zip</b> yedekleri de doğrudan yüklenebilir.</li>
              <li>SQL Server (.bak), Access (.mdb) ve Firebird (.fdb) yedekleri doğrudan okunamaz; bu durumda listeleri Excel'e aktarın ya da programın destek hattından "Excel/CSV dışa aktarım" isteyin.</li>
            </ol></details>
        </div>
        <div id="vt-govde"></div>
        <div id="vt-gecmis"></div>`;
      container.querySelector('#vt-yerel-tara').addEventListener('click', () => SayfaIsleri.izle(container, () => yerelTara(container)));
      const girdi = container.querySelector('#vt-dosya');
      const birak = container.querySelector('#vt-birak');
      const yukle = (dosyalar) => SayfaIsleri.izle(container, () => dosyalariYukle(container, dosyalar), false);
      girdi.addEventListener('change', () => girdi.files.length && yukle(girdi.files).then(() => (girdi.value = '')));
      birak.addEventListener('dragover', (e) => {
        e.preventDefault();
        birak.classList.add('uzerinde');
      });
      birak.addEventListener('dragleave', () => birak.classList.remove('uzerinde'));
      birak.addEventListener('drop', (e) => {
        e.preventDefault();
        birak.classList.remove('uzerinde');
        if (!girdi.disabled && e.dataTransfer.files.length) yukle(e.dataTransfer.files);
      });
      const isId = sessionStorage.getItem(AKTARIM_ANAHTARI);
      if (bekleyenAktarim || isId) aktarimiIzle(container, bekleyenAktarim || { id: isId });
      else ciz(container);
      gecmisiYukle(container);
    }
  };
  Views.veriTasima = view;
})();
