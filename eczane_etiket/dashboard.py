"""Eczane Yönetici Dashboard & Özet Gösterge Paneli.

- KPI Özet Kartları: bugünkü hasta sayısı (kayıtlarda gerçek fiyat varsa günlük ciro), bugün basılan etiket sayısı, kritik stok & SKT uyarıları.
- Grafikli Trendler: CanvasChart ile entegre Bar ve Çizgi grafikler.
- Responsive Düzen: Geniş ekranda 4 sütun, tablet/dar ekranda 2 sütun veya tek sütun.
- Renkli Durum Etiketleri: Kritik (kırmızı), SKT yakın (sarı), normal (yeşil).
- Son İşlemler tablosu.
"""

import datetime as _dt
import tkinter as tk
from tkinter import ttk
from typing import Optional

from . import profiles, stats, theme
from .charts import CanvasChart


class DashboardView(ttk.Frame):
    def __init__(self, master: tk.Misc, **kwargs):
        super().__init__(master, **kwargs)
        self.cards_frame = None
        self.card_widgets = []
        self.chart_widget: Optional[CanvasChart] = None
        self.recent_tree: Optional[ttk.Treeview] = None
        self.insights_frame: Optional[ttk.Frame] = None
        self.top_drugs_frame: Optional[ttk.Frame] = None
        self.attention_tree: Optional[ttk.Treeview] = None
        self.chart_metric_var = tk.StringVar(value="counts")  # "counts" veya "turnover"

        self._build_ui()
        self.refresh()

    def _build_ui(self):
        # 1. Üst Başlık ve Yenileme Butonu
        header_bar = ttk.Frame(self)
        header_bar.pack(fill="x", pady=(0, 10))

        title_lbl = ttk.Label(
            header_bar,
            text="📊 Eczane Özet Gösterge Paneli",
            font=(theme.FONT_FAMILY, 14, "bold"),
            foreground=theme.okunur_vurgu(theme.PRIMARY, theme.BG_APP),
        )
        title_lbl.pack(side="left")

        btn_box = ttk.Frame(header_bar)
        btn_box.pack(side="right")

        self.last_update_lbl = ttk.Label(
            btn_box,
            text="",
            style="Status.TLabel",
            font=(theme.FONT_FAMILY, 8),
        )
        self.last_update_lbl.pack(side="left", padx=(0, 10))

        ttk.Button(
            btn_box,
            text="📑 Gün Sonu Özeti",
            command=self._generate_z_report,
        ).pack(side="left", padx=(0, 4))

        ttk.Button(
            btn_box,
            text="🩺 Tanı",
            command=self._show_diagnostics,
        ).pack(side="left", padx=(0, 4))

        ttk.Button(
            btn_box,
            text="🔄 Yenile",
            style="Primary.TButton",
            command=self.refresh,
        ).pack(side="left")

        # 2. Responsive KPI Kartları Konteyneri
        self.cards_container = ttk.Frame(self)
        self.cards_container.pack(fill="x", pady=(0, 14))
        self.cards_container.bind("<Configure>", self._on_container_resize)

        self._create_summary_cards()

        # 3. Grafik ve Son İşlemler (2 Sütunlu veya Dikey Bölüm)
        content_split = ttk.Frame(self)
        content_split.pack(fill="both", expand=True)

        # Sol/Üst: Grafik Bölümü
        chart_card = ttk.Frame(content_split, style="Card.TFrame", padding=12)
        chart_card.pack(side="left", fill="both", expand=True, padx=(0, 6))

        chart_header = ttk.Frame(chart_card, style="Card.TFrame")
        chart_header.pack(fill="x", pady=(0, 6))
        ttk.Label(
            chart_header,
            style="Card.TLabel",
            text="📈 Haftalık Trend Analizi",
            font=(theme.FONT_FAMILY, 11, "bold"),
            foreground=theme.okunur_vurgu(theme.PRIMARY, theme.BG_CARD),
        ).pack(side="left")

        metric_selector = ttk.Frame(chart_header, style="Card.TFrame")
        metric_selector.pack(side="right")
        ttk.Radiobutton(
            metric_selector,
            style="Card.TRadiobutton",
            text="Etiket Sayısı",
            value="counts",
            variable=self.chart_metric_var,
            command=self._update_chart,
        ).pack(side="left", padx=(0, 6))
        # Ciro seçeneği yalnızca kayıtlarda gerçek fiyat varken gösterilir (refresh içinde).
        self.turnover_radio = ttk.Radiobutton(
            metric_selector,
            style="Card.TRadiobutton",
            text="Ciro (TL)",
            value="turnover",
            variable=self.chart_metric_var,
            command=self._update_chart,
        )

        self.chart_widget = CanvasChart(chart_card, height=170, style="Card.TFrame")
        self.chart_widget.pack(fill="both", expand=True)

        # Sağ/Alt: Son İşlemler Tablosu
        recent_card = ttk.Frame(content_split, style="Card.TFrame", padding=12)
        recent_card.pack(side="left", fill="both", expand=True, padx=(6, 0))

        ttk.Label(
            recent_card,
            style="Card.TLabel",
            text="🕒 Son İşlemler (Canlı Akış)",
            font=(theme.FONT_FAMILY, 11, "bold"),
            foreground=theme.okunur_vurgu(theme.PRIMARY, theme.BG_CARD),
        ).pack(anchor="w", pady=(0, 6))

        cols = ("time", "patient", "drug", "price", "status")
        self.recent_tree = ttk.Treeview(recent_card, columns=cols, show="headings", height=6)
        for col, heading, w in zip(
            cols,
            ("Zaman", "Hasta", "İlaç", "Tutar", "Durum"),
            (75, 110, 130, 70, 75),
        ):
            self.recent_tree.heading(col, text=heading)
            self.recent_tree.column(col, width=w)

        # Durum Etiketi Renkleri (Badges)
        self.recent_tree.tag_configure("success", background="#ecfdf5", foreground="#065f46")
        self.recent_tree.tag_configure("warning", background="#fffbeb", foreground="#92400e")
        self.recent_tree.tag_configure("danger", background="#fef2f2", foreground="#991b1b")

        recent_scroll = ttk.Scrollbar(recent_card, orient="vertical", command=self.recent_tree.yview)
        self.recent_tree.configure(yscrollcommand=recent_scroll.set)
        self.recent_tree.pack(side="left", fill="both", expand=True)
        recent_scroll.pack(side="right", fill="y")

        # 4. Öngörüler ve En Çok Basılan İlaçlar
        insight_row = ttk.Frame(self)
        insight_row.pack(fill="x", pady=(12, 0))

        insight_card = ttk.Frame(insight_row, style="Card.TFrame", padding=12)
        insight_card.pack(side="left", fill="both", expand=True, padx=(0, 6))
        ttk.Label(
            insight_card,
            style="Card.TLabel",
            text="💡 Öngörüler ve Uyarılar",
            font=(theme.FONT_FAMILY, 11, "bold"),
            foreground=theme.okunur_vurgu(theme.PRIMARY, theme.BG_CARD),
        ).pack(anchor="w", pady=(0, 6))
        self.insights_frame = ttk.Frame(insight_card, style="Card.TFrame")
        self.insights_frame.pack(fill="x")

        drugs_card = ttk.Frame(insight_row, style="Card.TFrame", padding=12)
        drugs_card.pack(side="left", fill="both", expand=True, padx=(6, 0))
        ttk.Label(
            drugs_card,
            style="Card.TLabel",
            text="🏆 En Çok Basılan İlaçlar",
            font=(theme.FONT_FAMILY, 11, "bold"),
            foreground=theme.okunur_vurgu(theme.PRIMARY, theme.BG_CARD),
        ).pack(anchor="w", pady=(0, 6))
        self.top_drugs_frame = ttk.Frame(drugs_card, style="Card.TFrame")
        self.top_drugs_frame.pack(fill="x")

        # 5. Dikkat Gerektiren Stoklar (SKT geçen / yaklaşan / düşük stok)
        attention_card = ttk.Frame(self, style="Card.TFrame", padding=12)
        attention_card.pack(fill="x", pady=(12, 0))
        ttk.Label(
            attention_card,
            style="Card.TLabel",
            text="⚠️ Dikkat Gerektiren Stoklar",
            font=(theme.FONT_FAMILY, 11, "bold"),
            foreground=theme.okunur_vurgu(theme.PRIMARY, theme.BG_CARD),
        ).pack(anchor="w", pady=(0, 6))
        att_cols = ("kind", "name", "detail", "qty")
        self.attention_tree = ttk.Treeview(attention_card, columns=att_cols, show="headings", height=4)
        for col, heading, width in zip(att_cols, ("Durum", "Ürün", "Ayrıntı", "Miktar"), (110, 260, 220, 70)):
            self.attention_tree.heading(col, text=heading)
            self.attention_tree.column(col, width=width, anchor="w")
        self.attention_tree.tag_configure("expired", background="#fef2f2", foreground="#991b1b")
        self.attention_tree.tag_configure("expiring", background="#fffbeb", foreground="#92400e")
        self.attention_tree.tag_configure("low", background="#eff6ff", foreground="#1e40af")
        self.attention_tree.pack(fill="x")

    def _create_summary_cards(self):
        self.card_data_holders = []

        # 4 Kart Tanımı: (İkon, Başlık, Varsayılan Değer, Alt Başlık, Renk)
        specs = [
            ("👥", "BUGÜNKÜ HASTA", "0 kişi", "Bugün etiket basılan hasta", "#059669"),
            ("🏷️", "BUGÜN BASILAN", "0 Adet", "Toplam etiket sayısı", "#2563eb"),
            ("⚠️", "KRİTİK STOK / SKT", "0 / 0", "Kritik & süresi yaklaşanlar", "#dc2626"),
            ("🏥", "AKTİF PROFİL", "Eczanem", "Sistem kayıtlı ilaç", "#7c3aed"),
        ]

        for icon, title, val, subtitle, accent_color in specs:
            card = ttk.Frame(self.cards_container, style="Card.TFrame", padding=12)

            top_line = ttk.Frame(card, style="Card.TFrame")
            top_line.pack(fill="x")
            ttk.Label(
                top_line,
                style="Card.TLabel",
                text=icon,
                font=(theme.FONT_FAMILY, 14),
            ).pack(side="left", padx=(0, 6))

            title_lbl = ttk.Label(
                top_line,
                style="Card.TLabel",
                text=title,
                font=(theme.FONT_FAMILY, 8, "bold"),
                foreground=theme.okunur_vurgu(theme.TEXT_MUTED, theme.BG_CARD),
            )
            title_lbl.pack(side="left")

            val_lbl = ttk.Label(
                card,
                style="Card.TLabel",
                text=val,
                font=(theme.FONT_FAMILY, 15, "bold"),
                foreground=theme.okunur_vurgu(accent_color, theme.BG_CARD),
            )
            val_lbl.pack(anchor="w", pady=(4, 2))

            sub_lbl = ttk.Label(
                card,
                text=subtitle,
                style="Muted.TLabel",
                font=(theme.FONT_FAMILY, 8),
            )
            sub_lbl.pack(anchor="w")

            self.card_widgets.append(card)
            self.card_data_holders.append({"val": val_lbl, "sub": sub_lbl, "title": title_lbl, "accent": accent_color})

    def _on_container_resize(self, event):
        """Responsive Grid: Ekran genişliğine göre 4 sütun, 2 sütun veya 1 sütun yapar."""
        w = event.width
        for c in self.card_widgets:
            c.grid_forget()

        if w >= 820:
            # 4 Sütun Yan Yana
            for i, c in enumerate(self.card_widgets):
                c.grid(row=0, column=i, sticky="nsew", padx=4, pady=4)
                self.cards_container.grid_columnconfigure(i, weight=1)
        elif w >= 480:
            # 2x2 Grid (Tablet Modu)
            for i, c in enumerate(self.card_widgets):
                row = i // 2
                col = i % 2
                c.grid(row=row, column=col, sticky="nsew", padx=4, pady=4)
                self.cards_container.grid_columnconfigure(col, weight=1)
            self.cards_container.grid_columnconfigure(2, weight=0)
            self.cards_container.grid_columnconfigure(3, weight=0)
        else:
            # 1 Sütun (Mobil / Dar Ekran)
            for i, c in enumerate(self.card_widgets):
                c.grid(row=i, column=0, sticky="nsew", padx=4, pady=3)
            self.cards_container.grid_columnconfigure(0, weight=1)

    def refresh(self):
        s = stats.summary(days=7)
        now_str = _dt.datetime.now().strftime("%H:%M:%S")
        self.last_update_lbl.config(text=f"Son güncelleme: {now_str}")

        # 1. Kart Değerlerini Güncelle
        today_turnover = s.get("today_turnover", 0.0)
        today_count = s.get("today_count", 0)
        stock_al = s.get("stock_alerts", {})
        expired = stock_al.get("expired_count", 0)
        expiring = stock_al.get("expiring_soon_count", 0)
        low = stock_al.get("low_stock_count", 0)
        total_items = stock_al.get("total_stock_items", 0)

        active_prof = profiles.get_active_profile()
        prof_name = active_prof.get("name") or "Eczanem"

        # Program fiyat tutmaz: ciro yalnızca kayıtlarda gerçek fiyat varsa gösterilir,
        # yoksa ilk kart bugünkü hasta sayısını verir (uydurma tutar gösterilmez).
        has_prices = bool(s.get("has_prices"))
        first = self.card_data_holders[0]
        if has_prices:
            first["title"].config(text="GÜNLÜK CİRO")
            first["val"].config(text=f"₺ {today_turnover:,.2f}")
            first["sub"].config(text=self._turnover_subtitle(today_count, today_turnover, s.get("yesterday_turnover", 0.0)))
            if not self.turnover_radio.winfo_manager():
                self.turnover_radio.pack(side="left")
        else:
            first["title"].config(text="BUGÜNKÜ HASTA")
            first["val"].config(text=f"{s.get('today_patients', 0)} kişi")
            first["sub"].config(text="Bugün etiket basılan hasta")
            self.turnover_radio.pack_forget()
            self.chart_metric_var.set("counts")
        if self.recent_tree:
            # Fiyat yokken boş "Tutar" sütunu yer kaplamasın
            shown = ("time", "patient", "drug", "price", "status") if has_prices else ("time", "patient", "drug", "status")
            self.recent_tree.configure(displaycolumns=shown)

        self.card_data_holders[1]["val"].config(text=f"{today_count} Adet")
        self.card_data_holders[1]["sub"].config(text=self._count_subtitle(s))

        crit_text = f"{expired + low} Kritik / {expiring} Yakın"
        self.card_data_holders[2]["val"].config(text=crit_text)
        self.card_data_holders[2]["sub"].config(text=f"{expired} SKT geçti, {low} düşük stok")

        self.card_data_holders[3]["val"].config(text=prof_name[:16])
        self.card_data_holders[3]["sub"].config(text=f"{total_items} stok kalemi tanımlı")

        # 2. Grafiği Güncelle
        self._update_chart(s)

        # 2b. Öngörüler ve en çok basılan ilaçlar
        self._render_insights(s.get("insights", []))
        self._render_top_drugs(s.get("top_drugs", [])[:5])
        self._render_attention(s.get("attention_items", []))

        # 3. Son İşlemler Tablosunu Güncelle
        if self.recent_tree:
            self.recent_tree.delete(*self.recent_tree.get_children())
            recents = s.get("recent_transactions", [])
            for r in recents:
                price_str = f"₺ {r['price']:,.2f}" if r.get("price") else "—"
                time_str = r.get("display_time", "")[-5:] or "--:--"
                self.recent_tree.insert(
                    "",
                    "end",
                    values=(
                        time_str,
                        r.get("patient_name", "-"),
                        r.get("drug_name", "-"),
                        price_str,
                        r.get("status", "Tamamlandı"),
                    ),
                    tags=("success",),
                )

    # ---- Öngörü ve kart metinleri (saf metin üretimi; arayüzden bağımsız test edilebilir) ----
    @staticmethod
    def _delta_text(change: Optional[float]) -> str:
        if change is None:
            return ""
        arrow = "▲" if change >= 0 else "▼"
        return f"{arrow} %{abs(change):.0f}"

    @classmethod
    def _turnover_subtitle(cls, today_count: int, today_turnover: float, yesterday: float) -> str:
        base = f"Bugünkü {today_count} işlem toplamı"
        if yesterday:
            change = (today_turnover - yesterday) / yesterday * 100
            return f"{base} · dün {cls._delta_text(change)}"
        return base

    @classmethod
    def _count_subtitle(cls, s: dict) -> str:
        cmp_ = s.get("comparison") or {}
        delta = cls._delta_text(cmp_.get("count_change_pct"))
        base = f"Toplam kayıtlı: {s.get('total', 0)}"
        return f"{base} · hafta {delta}" if delta else base

    _LEVEL_STYLE = {
        "good": ("✅", "#065f46"),
        "warn": ("⚠️", "#991b1b"),
        "info": ("ℹ️", "#1e40af"),
    }

    def _render_insights(self, insights: list):
        if not self.insights_frame:
            return
        for child in self.insights_frame.winfo_children():
            child.destroy()
        for item in insights:
            icon, color = self._LEVEL_STYLE.get(item.get("level"), self._LEVEL_STYLE["info"])
            row = ttk.Frame(self.insights_frame, style="Card.TFrame")
            row.pack(fill="x", pady=2)
            ttk.Label(row, text=icon, style="Card.TLabel", font=(theme.FONT_FAMILY, 10)).pack(side="left", padx=(0, 6))
            ttk.Label(
                row,
                text=item.get("text", ""),
                style="Card.TLabel",
                foreground=theme.okunur_vurgu(color, theme.BG_CARD),
                font=(theme.FONT_FAMILY, 9),
                wraplength=380,
                justify="left",
            ).pack(side="left", fill="x", expand=True)

    _ATTENTION_LABELS = {"expired": "SKT geçti", "expiring": "SKT yaklaşıyor", "low": "Düşük stok"}

    def _render_attention(self, items: list):
        if not self.attention_tree:
            return
        self.attention_tree.delete(*self.attention_tree.get_children())
        if not items:
            self.attention_tree.insert("", "end", values=("✅ Temiz", "Dikkat gerektiren stok kalemi yok", "", ""))
            return
        for it in items:
            self.attention_tree.insert(
                "",
                "end",
                values=(self._ATTENTION_LABELS.get(it["kind"], it["kind"]), it["name"], it["detail"], it["quantity"]),
                tags=(it["kind"],),
            )

    def _render_top_drugs(self, top_drugs: list):
        if not self.top_drugs_frame:
            return
        for child in self.top_drugs_frame.winfo_children():
            child.destroy()
        if not top_drugs:
            ttk.Label(self.top_drugs_frame, text="Henüz kayıt yok.", style="Muted.TLabel").pack(anchor="w")
            return
        peak = max(count for _, count in top_drugs) or 1
        ttk.Style(self).configure("Drug.Horizontal.TProgressbar", background=theme.PRIMARY, troughcolor="#e5e7eb")
        for rank, (name, count) in enumerate(top_drugs, start=1):
            row = ttk.Frame(self.top_drugs_frame, style="Card.TFrame")
            row.pack(fill="x", pady=2)
            ttk.Label(row, text=f"{rank}.", style="Card.TLabel", width=3, font=(theme.FONT_FAMILY, 9, "bold")).pack(side="left")
            ttk.Label(row, text=str(name)[:26], style="Card.TLabel", font=(theme.FONT_FAMILY, 9), width=26).pack(side="left")
            bar = ttk.Progressbar(row, length=110, maximum=peak, value=count, style="Drug.Horizontal.TProgressbar")
            bar.pack(side="left", padx=6)
            ttk.Label(row, text=f"{count} adet", style="Muted.TLabel", font=(theme.FONT_FAMILY, 8)).pack(side="left")

    def _update_chart(self, s: Optional[dict] = None):
        if not self.chart_widget:
            return
        if s is None:
            s = stats.summary(days=7)

        metric = self.chart_metric_var.get()
        if metric == "turnover":
            data = s.get("turnover_by_day", [])
            self.chart_widget.set_data(data, title="Haftalık Ciro Trendi (TL)", unit="TL")
        else:
            data = s.get("by_day", [])
            self.chart_widget.set_data(data, title="Haftalık Etiket Basım Sayısı", unit="adet")

    def _generate_z_report(self):
        from .z_report import build_z_report_pdf
        import tempfile, os
        active_prof = profiles.get_active_profile()
        tmp_fd, tmp_path = tempfile.mkstemp(suffix="_gun_sonu.pdf")
        os.close(tmp_fd)
        try:
            build_z_report_pdf(tmp_path, active_prof)
            try:
                os.startfile(tmp_path)
            except Exception:
                import subprocess
                subprocess.Popen(["xdg-open", tmp_path])
        except Exception as e:
            from tkinter import messagebox
            messagebox.showerror("Hata", f"Gün sonu özeti oluşturulamadı: {e}")

    def _show_diagnostics(self):
        from .diagnostics import generate_diagnostic_summary_text
        report = generate_diagnostic_summary_text()
        top = tk.Toplevel(self)
        top.title("🩺 Eczane İstasyonu Sistem Teşhisi")
        top.geometry("520x360")
        top.configure(bg=theme.BG_CARD)
        card = ttk.Frame(top, style="Card.TFrame", padding=14)
        card.pack(fill="both", expand=True)
        txt = tk.Text(card, font=("Consolas", 9), bg=theme.BG_CARD, fg=theme.TEXT_PRIMARY)
        txt.pack(fill="both", expand=True)
        txt.insert("1.0", report)
        txt.configure(state="disabled")
        ttk.Button(card, text="Kapat", command=top.destroy).pack(pady=(10, 0))


def scrollable_dashboard(parent):
    """Dashboard'u dikey kaydırılabilir bir kap içinde kurar; (kap, dashboard) döner.

    Küçük ekranda alttaki "Dikkat Gerektiren Stoklar" tablosu kesilmesin diye kullanılır.
    """
    kap = ttk.Frame(parent)
    canvas = tk.Canvas(kap, bg=theme.BG_APP, highlightthickness=0)
    scroll = ttk.Scrollbar(kap, orient="vertical", command=canvas.yview)
    canvas.configure(yscrollcommand=scroll.set)
    scroll.pack(side="right", fill="y")
    canvas.pack(side="left", fill="both", expand=True)

    dash = DashboardView(canvas, padding=14)
    window = canvas.create_window(0, 0, window=dash, anchor="nw")
    dash.bind("<Configure>", lambda e: canvas.configure(scrollregion=canvas.bbox("all")))
    canvas.bind("<Configure>", lambda e: canvas.itemconfigure(window, width=e.width))

    def _wheel(event):
        if dash.winfo_height() > canvas.winfo_height():
            step = -1 if (getattr(event, "delta", 0) > 0 or getattr(event, "num", 0) == 4) else 1
            canvas.yview_scroll(step, "units")

    for sequence in ("<MouseWheel>", "<Button-4>", "<Button-5>"):
        canvas.bind(sequence, _wheel)
        dash.bind(sequence, _wheel)
    kap.canvas = canvas
    kap.dashboard = dash
    return kap, dash


def open_dashboard_dialog(parent):
    """Ana ekrandan bağımsız veya modal Dashboard penceresi açar."""
    top = tk.Toplevel(parent)
    top.title("📊 Eczane Dashboard & Performans Paneli")
    # Pencere ekrana sığdığı kadar yüksek açılır; küçük ekranda alt kısım kesilmesin.
    height = max(560, min(860, top.winfo_screenheight() - 90))
    top.geometry(f"940x{height}+20+10")
    top.minsize(780, 520)
    top.configure(bg=theme.BG_APP)

    # Kapat düğmesi her zaman görünür kalsın diye önce alt çubuk yerleştirilir.
    bottom_bar = ttk.Frame(top, padding=(14, 6, 14, 10))
    bottom_bar.pack(side="bottom", fill="x")
    ttk.Button(bottom_bar, text="Kapat", command=top.destroy).pack(side="right")

    kap, dash = scrollable_dashboard(top)
    kap.pack(side="left", fill="both", expand=True)
    top.dashboard_view = dash
    top.dashboard_canvas = kap.canvas
    return top
