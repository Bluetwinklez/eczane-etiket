// ==UserScript==
// @name         Medula Otomatik Reçete Aktarıcı
// @namespace    https://github.com/Bluetwinklez/eczane-etiket
// @version      1.2
// @description  Medula Eczane reçetelerini tek tıkla Eczane İlaç Etiketi Programına, fatura ve ödeme sayfalarını Eczam'a aktarır.
// @author       Eczane Etiket
// @match        https://medula.sgk.gov.tr/*
// @match        https://medeczane.sgk.gov.tr/*
// @grant        none
// ==/UserScript==

(function () {
    'use strict';

    const SURUM = "1.2";
    const web = null /* WEB_PAIR */;
    const izinliAdres = () => ["https://medeczane.sgk.gov.tr", "https://medula.sgk.gov.tr"].includes(location.origin);

    async function sendToLabelApp() {
        if (!["https://medeczane.sgk.gov.tr", "https://medula.sgk.gov.tr"].includes(location.origin)) return;
        const key = "__BRIDGE_KEY__";
        if (!/^[a-f0-9]{64}$/.test(key)) return alert("Eczane Etiket içinden Tampermonkey Kodu düğmesiyle eşleştirilmiş betiği kopyalayın.");
        const text = document.body ? document.body.innerText : '';
        if (!text || text.length < 20) {
            alert("Sayfa içeriği okunamadı.");
            return;
        }

        async function send(label, url, headers, body) {
            try {
                const response = await fetch(url, { method: "POST", headers, body, credentials: "omit", redirect: "error" });
                return label + (response.ok ? ": aktarıldı" : response.status === 403 ? ": eşleştirme geçersiz, betiği yeniden kopyalayın" : ": reddedildi (" + response.status + ")");
            } catch {
                return label + ": ulaşılamadı";
            }
        }
        const jobs = [send("Masaüstü", "http://127.0.0.1:18888/medula",
            {"Content-Type": "text/plain; charset=utf-8", "X-Medula-Key": key}, text)];
        if (web) jobs.push(send("Web kasası", web.url, {"Content-Type":"application/json", "X-Medula-Key":web.key}, JSON.stringify({metin:text, betik:SURUM})));
        const results = await Promise.all(jobs);
        showNotification(results.join(" · "), results.every(r => r.endsWith("aktarıldı")) ? "#16a34a" : "#9a3412");
    }

    // ---- Fatura, kesinti, ek fatura ve katılım payı sayfası ----
    // Yalnız başlığı tanınan tablolar ile izinli etiketler gönderilir. Şifre, gizli alan, çerez, hasta adı ve kimlik numarası okunmaz.
    const kucult = (s) => String(s || "").toLocaleLowerCase("tr").replace(/ı/g, "i").replace(/ğ/g, "g").replace(/ü/g, "u").replace(/ş/g, "s").replace(/ö/g, "o").replace(/ç/g, "c").replace(/â/g, "a").replace(/[^a-z0-9]+/g, " ").trim();
    const IZINLI = /\b(donem|donemi|grup|grubu|dokum|evrak|fatura|recete (no|numarasi|sayisi|adedi|tutari|toplami|grubu)|tutar|tutari|toplam|toplami|brut|indirim|indirimi|katilim payi|hizmet bedeli|kdv|odenecek|odenen|kesinti|kesilen|aciklama|aciklamasi|neden|nedeni|gerekce|gerekcesi|tur|turu|tipi|tarih|tarihi|yatirilan|yatirilmasi)\b/;
    const KISISEL = /\b(hasta|sigortali|hak sahibi|ad|adi|soyad|soyadi|isim|unvan|tc|tckn|t c|kimlik|dogum|telefon|tel|gsm|adres|yakinlik|karne|doktor|hekim|tabip|eposta|e posta|mail|sifre|parola|kullanici)\b/;
    const izinli = (b) => { const k = kucult(b); return IZINLI.test(k) && (!KISISEL.test(k) || /katilim payi|grup adi/.test(k)); };
    // Eczam'daki web/server/medulaSozluk.js ile aynı liste: tanınmayan başlıktan yalnız bu sözcükler gider
    const SOZLUK = new Set("a ac adedi adet adi ait alan alim alinan ana ara aralik arasi avans b barkod bas basi baslangic bedel bedeli bekleyen belge beyan bilgi bilgileri bilgisi bin birim bitis borc brut bu c cari cesit cins cikis d dahil dahili degeri detay devir dis diger dogum doktor dokum donem donemi donemler donus durum durumu e eczane ek eksi emanet emekli evrak fark farki fatura faturasi fazla fis fiyat fiyati geri gelen genel gereken giden giris gonderim gore grubu grup gun gunu hak hakedis hasta hareket hekim hesap hizmet iade iadesi icra id ilac ilaci ilk imza indirim indirimi iptal islem itiraz kabul kalan kamu kan kapsam karekod kart katilim katki kayit kdv kesilen kesin kesinti kimlik kisi kod kodu kontrol kullanim kurum kutu liste listesi mahsup malzeme matrah miktar miktari muayene mustahaklik neden nedeni net no not numara numarasi odeme odemesi odenecek odenen odenmesi odenmis onceki oran orani pay payi prim protokol r rapor recete receteleri ref referans ret sayi sayisi sebep sebebi seri sgk sicil sigortali sira son sonuc soyad soyadi sozlesme sube suresi sut t takip taksit tarih tarihi tc teblig teshis tescil teslim tesis tibbi tip tipi tl toplam toplami tur turu tutar tutari ucret ucreti urun ust vade vergi versiyon yatan yatirilan yatirilmasi yeni yil yili yurt yurtdisi zaman aciklama aciklamasi gerekce gerekcesi unvan".split(" "));
    const sozlukBasligi = (h) => { const s = kucult(h).split(" ").filter(Boolean).slice(0, 12); return s.some((x) => SOZLUK.has(x)) ? s.map((x) => SOZLUK.has(x) ? x : "").filter(Boolean).join(" ") : ""; };
    const maskele = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 300)
        .replace(/(^|\D)\d{11}(?!\d)/g, "$1***********")
        .replace(/(hasta(?:n[ıi]n)?(?:\s+ad[ıi](?:\s+soyad[ıi])?)?\s*[:-]\s*|hasta\s+ad[ıi](?:\s+soyad[ıi])?\s+)[^\s\d,;.]+(?:\s+[^\s\d,;.]+){0,3}/gi, "$1***");
    // Hücredeki görünen metin; açılır kutuda yalnız seçili seçenek. Yazı kutusu değerleri okunmaz.
    function hucreMetni(el) {
        const kopya = el.cloneNode(true);
        const secili = [...el.querySelectorAll("select")].map((s) => s.selectedOptions[0]?.textContent || "");
        kopya.querySelectorAll("select").forEach((s, i) => s.replaceWith(" " + secili[i] + " "));
        kopya.querySelectorAll("script,style,input,textarea,button,noscript").forEach((x) => x.remove());
        return kopya.textContent.replace(/\s+/g, " ").trim();
    }
    // Aynı kökendeki çerçeveler de okunur; başka kökendeki çerçeveye tarayıcı zaten izin vermez
    function belgeler(kok = document, derinlik = 0) {
        const liste = [kok];
        if (derinlik > 4) return liste;
        for (const c of kok.querySelectorAll("iframe,frame")) {
            try { if (c.contentDocument?.body && c.getClientRects().length) liste.push(...belgeler(c.contentDocument, derinlik + 1)); } catch { /* başka köken */ }
        }
        return liste;
    }
    const satirlariOku = (tablo) => [...tablo.rows].map((tr) => [...tr.cells].flatMap((c) => [hucreMetni(c), ...Array(Math.min(Math.max(c.colSpan || 1, 1), 60) - 1).fill("")]));
    const baslikBul = (satirlar) => satirlar.slice(0, 15).findIndex((s) => s.filter((h) => h.length <= 80 && !/[,.]\d{2}$/.test(h) && izinli(h)).length >= 2);
    const SAYISAL = /^(?=.*\d)[\d.,:\/ +()₺TL-]*$/;
    const KOD = /^(?=(?:.*\d){2})[A-Z0-9][A-Z0-9.\/-]{2,29}$/;
    // "1-50 / 312", "312 kayıttan 1 - 50 arası", "Toplam 312 kayıt": yalnız sayılar alınır; aralık satır sayısını tutmuyorsa sayfalama sayılmaz
    function sayfalamaBul(doks, satirSayisi) {
        let toplamli = null;
        for (const d of doks) {
            for (const ham of String(d.body?.innerText || "").split("\n")) {
                if (ham.length > 200 || !/\d/.test(ham)) continue;
                const m = kucult(ham.replace(/(\d)\.(?=\d{3}(?!\d))/g, "$1").replace(/\s*[-–]\s*/g, " ile "));
                let x;
                let g = null;
                if ((x = /(?:^| )(\d{1,6}) ile (\d{1,6}) (?:arasi |kayit |kayitlar )*(?:of |toplam |toplamda )?(\d{1,6})(?: |$)/.exec(m))) g = { bas: +x[1], bit: +x[2], toplam: +x[3] };
                else if ((x = /(?:^| )(?:toplam )?(\d{1,6}) (?:kayit|kayittan|kaydin|kayitin|satir|satirdan) (?:icinden |arasindan )?(\d{1,6}) ile (\d{1,6})(?: |$)/.exec(m))) g = { bas: +x[2], bit: +x[3], toplam: +x[1] };
                else if ((x = /(?:^| )toplam (?:kayit|satir)(?: sayisi| adedi)? (\d{1,6})(?: |$)|(?:^| )toplam (\d{1,6}) (?:adet )?(?:kayit|satir)/.exec(m))) toplamli ??= +(x[1] || x[2]);
                if (g && g.bas <= g.bit && g.bit <= g.toplam && g.bit - g.bas + 1 === satirSayisi) return g;
            }
        }
        return toplamli && toplamli >= satirSayisi ? { bas: null, bit: null, toplam: toplamli } : null;
    }
    const toplamSatiri = (s) => s.some((h) => /^(genel |ara )?toplam(i|lar)?$/.test(kucult(h)));

    // zorla: hiçbir başlık tanınmadığında kullanıcı onayıyla; başlıktan yalnız sözlükteki sözcükler, hücreden yalnız sayı, tarih ve kod gider
    function sayfaTopla(zorla = false) {
        const alanlar = [];
        const tablolar = [];
        const doks = belgeler();
        const alanEkle = (etiket, deger) => {
            const e = String(etiket || "").replace(/\s*:\s*$/, "").trim();
            if (e && e.length <= 80 && deger && izinli(e) && alanlar.length < 100) alanlar.push({ etiket: maskele(e), deger: maskele(deger) });
        };
        for (const d of doks) {
            const ham = [];
            for (const tablo of d.querySelectorAll("table")) {
                if (tablo.querySelector("table") || !tablo.getClientRects().length) continue;
                const satirlar = satirlariOku(tablo);
                if (!satirlar.length) continue;
                const once = ham.at(-1);
                // Kaydırılan listede başlık ayrı, satırlar ayrı tablodadır
                if (once && once.satirlar.length <= 2 && baslikBul(once.satirlar) === once.satirlar.length - 1 && satirlar[0].length === once.satirlar.at(-1).length && baslikBul(satirlar) < 0) once.satirlar.push(...satirlar);
                else ham.push({ tablo, satirlar });
            }
            for (const { tablo, satirlar } of ham) {
                if (zorla) { bilinmeyenTablo(satirlar, tablolar); continue; }
                if (satirlar.every((s) => s.length % 2 === 0 && s.length <= 6 && s.every((h, i) => i % 2 || !h || /:$/.test(h) || izinli(h) || (h.length <= 40 && KISISEL.test(kucult(h))))) && !tablo.querySelector("thead")) {
                    for (const s of satirlar) for (let i = 0; i < s.length; i += 2) alanEkle(s[i], s[i + 1]);
                    if (satirlar.every((s) => s.length === 2)) continue;
                }
                const b = baslikBul(satirlar);
                if (b < 0) continue;
                const veri = satirlar.slice(b).filter((s) => s.some(Boolean));
                const durum = veri[0].map((h) => (izinli(h) ? "acik" : KISISEL.test(kucult(h)) ? "gizli" : "sayi"));
                // Tanınmayan sütunun yalnız sayı, tarih ve kod değerleri gider; ad olabilecek metin gitmez
                tablolar.push({ baslik: maskele(tablo.caption?.textContent), satirlar: veri.map((s, n) => s.map((h, i) => {
                    if (durum[i] === "gizli" || (n && durum[i] === undefined)) return n ? "" : "Hasta";
                    if (n && durum[i] === "sayi" && !/^(genel |ara )?toplam$/.test(kucult(h)) && !/^[\d.,:\/ +()₺TL-]*$/.test(h)) return "";
                    return maskele(h);
                })) });
            }
            for (const l of d.querySelectorAll("label")) {
                const k = l.control;
                if (k && k.tagName === "SELECT") alanEkle(l.textContent, k.selectedOptions[0]?.textContent);
            }
        }
        const baslik = doks.flatMap((d) => [d.title, ...[...d.querySelectorAll("h1,h2,h3,legend")].slice(0, 10).map((h) => h.textContent)])
            .filter((b) => izinli(b)).map(zorla ? sozlukBasligi : maskele).join(" ").slice(0, 300);
        const enUzun = tablolar.reduce((x, t) => (t.satirlar.length > (x?.satirlar.length || 0) ? t : x), null);
        const sayfalama = enUzun && sayfalamaBul(doks, enUzun.satirlar.slice(1).filter((s) => !toplamSatiri(s)).length);
        return { baslik, alanlar: zorla ? [] : alanlar, tablolar, ...(zorla && { elle: true }), ...(sayfalama && { sayfalama }) };
    }
    function bilinmeyenTablo(satirlar, tablolar) {
        const b = satirlar.slice(0, 15).findIndex((s, i) => s.filter(Boolean).length >= 3 && !s.some((h) => /^[\d.,\/ -]+$/.test(h)) && satirlar.slice(i + 1, i + 6).some((x) => x.length === s.length && x.some((h) => /\d/.test(h))));
        if (b < 0) return;
        const gizli = satirlar[b].map((h) => KISISEL.test(kucult(h)));
        tablolar.push({ baslik: "", satirlar: [satirlar[b].map((h, i) => gizli[i] ? "Hasta" : ("Sütun " + (i + 1) + " " + sozlukBasligi(h)).trim()),
            ...satirlar.slice(b + 1).filter((s) => s.some(Boolean)).map((s) => gizli.map((g, i) => { const h = maskele(s[i]); return !g && (SAYISAL.test(h) || KOD.test(h) || toplamSatiri([h])) ? h : ""; }))] });
    }

    // Sunucu giriş yapılmamış isteği 256 KB ile sınırlar: uzun liste başlığı yinelenen parçalara bölünür, Eczam birleştirir
    const boy = (x) => new TextEncoder().encode(JSON.stringify(x)).length;
    function parcala(sayfa, sinir = 200000) {
        // Eczam bir tabloda en çok 5000 satır okur
        if (boy(sayfa) <= sinir && sayfa.tablolar.every((t) => t.satirlar.length <= 4000)) return [sayfa];
        const parcalar = [];
        let bu = { ...sayfa, tablolar: [] };
        let dolu = boy(bu);
        const kapat = () => { parcalar.push(bu); bu = { baslik: "", alanlar: [], tablolar: [], ...(sayfa.elle && { elle: true }) }; dolu = 200; };
        for (const t of sayfa.tablolar) {
            let parca = null;
            for (const s of t.satirlar.slice(1)) {
                const n = boy(s) + 2;
                if (parca && (dolu + n > sinir || parca.satirlar.length > 4000)) { kapat(); parca = null; }
                if (!parca) {
                    const devam = bu.tablolar.length === 0 && parcalar.length > 0 && parcalar.at(-1).tablolar.at(-1)?.kaynak === t;
                    parca = { baslik: t.baslik, satirlar: [t.satirlar[0]], kaynak: t, ...(devam && { devam: true }) };
                    bu.tablolar.push(parca);
                    dolu += boy(t.satirlar[0]) + 400;
                }
                parca.satirlar.push(s);
                dolu += n;
            }
        }
        kapat();
        for (const p of parcalar) for (const t of p.tablolar) delete t.kaynak;
        return parcalar;
    }

    const HATALAR = {
        eslesme: "Eczam eşleştirmesinin süresi dolmuş ya da yenilenmiş. Eczam'da yeni bağlantı oluşturup betiği yeniden kopyalayın.",
        kullanici: "Eşleştirmeyi yapan Eczam kullanıcısı artık bu işi yapamıyor. Eczam'da yeniden eşleştirin.",
        taninmadi: "Sayfa tanınmadı: fatura, kesinti ya da ödeme tablosu bulunamadı.",
        uzun: "Liste çok uzun. Dönemi daraltıp yeniden deneyin.",
        dolu: "Eczam'da bekleyen sayfa çok fazla. Önce bekleyenleri aktarın ya da listeden kaldırın."
    };
    const hataMetni = (durum, kod) => HATALAR[kod] || (durum === 404 ? "Bu adreste Eczam bulunamadı (" + new URL(web.url).host + "). Betiği yeniden kopyalayın." : durum === 413 ? HATALAR.uzun : durum === 429 ? "Eczam çok sık istek aldı. Bir dakika sonra yeniden deneyin." : "Eczam sayfayı kabul etmedi (" + durum + ")");
    // Yanıt hiç okunamadıysa: adreste bir program var mı, yoksa hiçbir şey yok mu?
    async function ulasilamadiMetni() {
        const adres = new URL(web.url).host;
        try {
            await fetch(new URL("/", web.url).href, { mode: "no-cors", credentials: "omit", cache: "no-store" });
            return "Bu adreste (" + adres + ") yanıt veren program Eczam değil ya da isteği kabul etmedi. Betikteki adres yanlış olabilir; Eczam'dan yeniden kopyalayın.";
        } catch {
            return "Eczam'a ulaşılamadı (" + adres + "). Eczam kapalı, adresi değişmiş ya da tarayıcı güvenlik sertifikasını kabul etmemiş olabilir. Bu adresi yeni sekmede açıp deneyin.";
        }
    }
    async function yolla(govde) {
        const r = await fetch(web.url, { method: "POST", headers: { "Content-Type": "application/json", "X-Medula-Key": web.key }, body: JSON.stringify(govde), credentials: "omit", redirect: "error" });
        let veri = {};
        try { veri = await r.json(); } catch { /* eski Eczam sürümü boş yanıt verir */ }
        return { durum: r.status, tamam: r.ok, ...veri };
    }
    const bosMu = (s) => !s.tablolar.length && !s.alanlar.length;
    const bekle = (ms) => new Promise((r) => setTimeout(r, ms));
    let gonderiliyor = false;
    async function faturaSayfasiGonder() {
        if (!izinliAdres() || !web || gonderiliyor) return;
        gonderiliyor = true;
        try {
            let sayfa = sayfaTopla();
            // Tablo sayfa açıldıktan sonra yüklenebilir: birkaç saniye beklenir
            for (let i = 0; bosMu(sayfa) && i < 10; i++) {
                if (!i) showNotification("Tablonun yüklenmesi bekleniyor…", "#1e40af");
                await bekle(500);
                sayfa = sayfaTopla();
            }
            if (bosMu(sayfa)) {
                sayfa = sayfaTopla(true);
                if (bosMu(sayfa)) return showNotification("Bu sayfada fatura, kesinti ya da ödeme tablosu bulunamadı.", "#9a3412");
                if (!confirm("Sayfanın başlıkları tanınmadı. Yalnız sayılar, tarihler ve kodlar gönderilsin mi? Sütunların ne olduğunu Eczam'da siz seçersiniz.")) return;
            }
            const parcalar = parcala(sayfa);
            if (parcalar.length > 40) return showNotification(HATALAR.uzun, "#9a3412");
            const kimlik = [...crypto.getRandomValues(new Uint8Array(16))].map((x) => x.toString(16).padStart(2, "0")).join("");
            let r;
            for (let i = 0; i < parcalar.length; i++) {
                if (parcalar.length > 1) showNotification("Uzun liste gönderiliyor: " + (i + 1) + " / " + parcalar.length, "#1e40af");
                r = await yolla({ sayfa: parcalar[i], betik: SURUM, ...(parcalar.length > 1 && { parca: { kimlik, no: i + 1, adet: parcalar.length } }) });
                if (!r.tamam) return showNotification(hataMetni(r.durum, r.kod), "#9a3412");
            }
            const g = sayfa.sayfalama;
            const kalan = g?.bas && g.toplam > g.bit - g.bas + 1;
            showNotification([r.durum === 200 ? "Bu sayfa zaten Eczam'da bekliyor." : "Sayfa Eczam'a gönderildi. SGK Alacakları ekranında kontrol edip onaylayın.",
                g?.bas ? "Bu sayfada " + g.bas + "-" + g.bit + " / " + g.toplam + "." : "", kalan ? "Kalan sayfaları da açıp gönderin." : "",
                r.beklenen_betik && r.beklenen_betik !== SURUM ? "Bu betik eski (" + SURUM + "); Eczam " + r.beklenen_betik + " sürümünü bekliyor, yeniden kopyalayın." : ""].filter(Boolean).join(" "), "#15803d");
        } catch {
            showNotification(await ulasilamadiMetni(), "#9a3412");
        } finally {
            gonderiliyor = false;
        }
    }

    function showNotification(msg, color) {
        document.getElementById("medula-eczam-bildirim")?.remove();
        const toast = document.createElement("div");
        toast.id = "medula-eczam-bildirim";
        toast.setAttribute("role", "status");
        toast.style.maxWidth = "420px";
        toast.innerText = msg;
        toast.style.position = "fixed";
        toast.style.top = "20px";
        toast.style.right = "20px";
        toast.style.zIndex = "1000000";
        toast.style.backgroundColor = color;
        toast.style.color = "#ffffff";
        toast.style.padding = "12px 20px";
        toast.style.borderRadius = "8px";
        toast.style.boxShadow = "0 4px 12px rgba(0,0,0,0.3)";
        toast.style.fontSize = "14px";
        toast.style.fontWeight = "bold";
        document.body.appendChild(toast);
        setTimeout(() => toast.remove(), Math.max(4000, msg.length * 80));
    }

    // Fatura düğmesi tek çerçevede görünür: en üstteki sayfada; o sayfa çerçeve takımıysa (frameset) en büyük çerçevede
    function dugmeCercevesi() {
        let ust = window;
        try { while (ust.parent !== ust && ust.parent.document) ust = ust.parent; } catch { /* üst sayfa başka kökende */ }
        if (ust.document.body?.tagName !== "FRAMESET") return ust === window;
        const alan = (d) => { const e = d.defaultView.frameElement; return e.clientWidth * e.clientHeight; };
        const cerceveler = belgeler(ust.document).filter((d) => d.body.tagName !== "FRAMESET");
        return cerceveler.sort((a, b) => alan(b) - alan(a))[0] === document;
    }

    // Medula sayfasına yüzen buton ekle
    function dugmeleriEkle() {
        faturaDugmesi();
        if (document.getElementById("btn-medula-etiket-aktar")) return;
        const btn = document.createElement("button");
        btn.id = "btn-medula-etiket-aktar";
        btn.innerHTML = "🏷️ <b>Etiket Yazdır</b>";
        btn.title = "Reçetedeki ilaçları Eczane Etiket Programına aktar";
        btn.style.position = "fixed";
        btn.style.bottom = "24px";
        btn.style.right = "24px";
        btn.style.zIndex = "999999";
        btn.style.padding = "12px 22px";
        btn.style.backgroundColor = "#2563eb";
        btn.style.color = "#ffffff";
        btn.style.border = "2px solid #ffffff";
        btn.style.borderRadius = "30px";
        btn.style.boxShadow = "0 6px 16px rgba(37,99,235,0.4)";
        btn.style.fontSize = "14px";
        btn.style.cursor = "pointer";
        btn.style.fontWeight = "bold";
        btn.style.fontFamily = "sans-serif";
        btn.onclick = sendToLabelApp;
        document.body.appendChild(btn);
    }

    // Çerçeveler ayrı ayrı yüklenir: en büyük çerçeve sonradan değişirse düğme eskisinden kalkar, yenisine gelir
    function faturaDugmesi() {
        const eski = document.getElementById("btn-medula-fatura-aktar");
        if (!web || !izinliAdres() || !dugmeCercevesi()) return eski?.remove();
        if (eski) return;
        const fatura = document.createElement("button");
        fatura.id = "btn-medula-fatura-aktar";
        fatura.type = "button";
        fatura.textContent = "Fatura/ödeme sayfasını Eczam'a gönder";
        fatura.title = "Bu sayfadaki fatura, kesinti ya da ödeme tablosunu Eczam'a gönderir. Kayıt Eczam'da onayınızdan sonra yapılır.";
        Object.assign(fatura.style, { position: "fixed", bottom: "84px", right: "24px", zIndex: "999999", padding: "10px 18px", backgroundColor: "#115e59", color: "#ffffff", border: "2px solid #ffffff", borderRadius: "30px", fontSize: "14px", fontWeight: "bold", fontFamily: "sans-serif", cursor: "pointer" });
        fatura.onclick = faturaSayfasiGonder;
        document.body.appendChild(fatura);
    }
    // Betik sayfa yüklendikten sonra da çalışabilir; Medula sayfa gövdesini yenilerse düğme geri gelir
    if (document.readyState === "complete") dugmeleriEkle();
    else window.addEventListener("load", dugmeleriEkle);
    setInterval(() => { if (document.readyState === "complete" && document.body) dugmeleriEkle(); }, 3000);
})();
