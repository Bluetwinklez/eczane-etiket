"""Kargo etiketi penceresi: gönderen (hatırlanır), alıcı, paket sayısı, uyarılar; PDF açılır ya da kaydedilir."""

import os
import tempfile
import tkinter as tk
from tkinter import filedialog, messagebox, ttk

from . import cargo_label as K
from . import theme


def open_cargo_dialog(parent, profile=None, alici_adi: str = ""):
    profile = profile if isinstance(profile, dict) else {}
    kayitli = K.gonderen_oku()
    top = tk.Toplevel(parent)
    top.title("Kargo Etiketi")
    top.transient(parent)
    top.resizable(False, False)
    kart = ttk.Frame(top, style="Card.TFrame", padding=14)
    kart.pack(fill="both", expand=True)

    alanlar = {}

    def satir(baslik, anahtar, deger="", genislik=44):
        ttk.Label(kart, text=baslik, style="Card.TLabel").grid(row=len(alanlar) + 1, column=0, sticky="w", pady=2, padx=(0, 8))
        var = tk.StringVar(value=deger)
        ttk.Entry(kart, textvariable=var, width=genislik).grid(row=len(alanlar) + 1, column=1, sticky="we", pady=2)
        alanlar[anahtar] = var
        return var

    ttk.Label(kart, text="📦 Kargo gönderi etiketi", font=(theme.FONT_FAMILY, 12, "bold"), style="Card.TLabel").grid(row=0, column=0, columnspan=2, sticky="w", pady=(0, 8))
    satir("Gönderen adı", "g_ad", kayitli.get("ad") or profile.get("name") or "")
    satir("Gönderen adresi", "g_adres", kayitli.get("adres") or "")
    satir("Gönderen telefonu", "g_tel", kayitli.get("telefon") or profile.get("phone") or "")
    satir("Alıcı adı", "a_ad", alici_adi)
    satir("Alıcı adresi", "a_adres")
    satir("İlçe", "a_ilce", genislik=24)
    satir("İl", "a_il", genislik=24)
    satir("Alıcı telefonu", "a_tel", genislik=24)
    satir("Gönderi no (boşsa üretilir)", "no", genislik=24)
    satir("Not (isteğe bağlı)", "not")
    r = len(alanlar) + 1
    ttk.Label(kart, text="Paket sayısı", style="Card.TLabel").grid(row=r, column=0, sticky="w", pady=2)
    paket = tk.StringVar(value="1")
    ttk.Spinbox(kart, from_=1, to=99, textvariable=paket, width=6).grid(row=r, column=1, sticky="w", pady=2)
    soguk = tk.BooleanVar(value=False)
    kirilir = tk.BooleanVar(value=False)
    ttk.Checkbutton(kart, text="Soğuk zincir (+2 / +8 °C)", variable=soguk).grid(row=r + 1, column=1, sticky="w")
    ttk.Checkbutton(kart, text="Kırılır", variable=kirilir).grid(row=r + 2, column=1, sticky="w")
    ttk.Label(kart, text="Boyut", style="Card.TLabel").grid(row=r + 3, column=0, sticky="w", pady=2)
    boyut = tk.StringVar(value="10x15")
    kutu = ttk.Frame(kart, style="Card.TFrame")
    kutu.grid(row=r + 3, column=1, sticky="w")
    ttk.Radiobutton(kutu, text="10x15 cm termal", value="10x15", variable=boyut).pack(side="left")
    ttk.Radiobutton(kutu, text="A4 (kesip yapıştır)", value="a4", variable=boyut).pack(side="left", padx=(8, 0))
    ttk.Label(kart, text="Kargo firmasının barkodunun yerine geçmez; pakete ek bilgi etiketi olarak yapıştırın.", style="Card.TLabel", wraplength=420).grid(row=r + 4, column=0, columnspan=2, sticky="w", pady=(8, 4))

    def uret(yol):
        gonderen = {"ad": alanlar["g_ad"].get(), "adres": alanlar["g_adres"].get(), "telefon": alanlar["g_tel"].get()}
        alici = {"ad": alanlar["a_ad"].get(), "adres": alanlar["a_adres"].get(), "ilce": alanlar["a_ilce"].get(), "il": alanlar["a_il"].get(), "telefon": alanlar["a_tel"].get()}
        K.build_cargo_label_pdf(yol, gonderen, alici, paket=paket.get(), gonderi_no=alanlar["no"].get(), boyut=boyut.get(), soguk_zincir=soguk.get(), kirilir=kirilir.get(), notlar=alanlar["not"].get())
        K.gonderen_kaydet(gonderen)

    def ac():
        fd, yol = tempfile.mkstemp(suffix="_kargo.pdf")
        os.close(fd)
        try:
            uret(yol)
        except K.KargoHatasi as e:
            messagebox.showerror("Kargo etiketi", str(e), parent=top)
            return
        except Exception as e:  # PDF yazilamadi
            messagebox.showerror("Kargo etiketi", f"Etiket oluşturulamadı: {e}", parent=top)
            return
        try:
            os.startfile(yol)
        except Exception:
            import subprocess
            subprocess.Popen(["xdg-open", yol])

    def kaydet():
        yol = filedialog.asksaveasfilename(parent=top, defaultextension=".pdf", filetypes=[("PDF", "*.pdf")], initialfile="kargo-etiketi.pdf")
        if not yol:
            return
        try:
            uret(yol)
        except K.KargoHatasi as e:
            messagebox.showerror("Kargo etiketi", str(e), parent=top)
            return
        except Exception as e:
            messagebox.showerror("Kargo etiketi", f"Etiket kaydedilemedi: {e}", parent=top)
            return
        messagebox.showinfo("Kargo etiketi", "Etiket kaydedildi.", parent=top)

    dugmeler = ttk.Frame(kart, style="Card.TFrame")
    dugmeler.grid(row=r + 5, column=0, columnspan=2, sticky="e", pady=(8, 0))
    ttk.Button(dugmeler, text="Kapat", command=top.destroy).pack(side="right")
    ttk.Button(dugmeler, text="PDF Kaydet", command=kaydet).pack(side="right", padx=6)
    ttk.Button(dugmeler, text="Önizle / Yazdır", style="Accent.TButton", command=ac).pack(side="right")
    top.bind("<Escape>", lambda e: top.destroy())
    return top
