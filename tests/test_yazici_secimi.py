import ctypes
import os
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

from eczane_etiket import label_pdf


@pytest.mark.parametrize("hata_kodu", [0, 31, 32])
def test_windows_secili_yazici_basarisizsa_varsayilana_dusmez(monkeypatch, hata_kodu):
    shell_execute = MagicMock(return_value=hata_kodu)
    fake_windll = SimpleNamespace(shell32=SimpleNamespace(ShellExecuteW=shell_execute))
    startfile_mock = MagicMock()

    monkeypatch.setattr(label_pdf.platform, "system", lambda: "Windows")
    monkeypatch.setattr(ctypes, "windll", fake_windll, raising=False)
    monkeypatch.setattr(os, "startfile", startfile_mock, raising=False)

    ok, err = label_pdf.print_pdf("etiket.pdf", printer_name="Zebra ZD220")

    assert ok is False
    assert isinstance(err, str)
    assert "Zebra ZD220" in err
    assert str(hata_kodu) in err
    shell_execute.assert_called_once_with(None, "printto", "etiket.pdf", '"Zebra ZD220"', None, 0)
    startfile_mock.assert_not_called()


def test_windows_secili_yazici_basarili(monkeypatch):
    shell_execute = MagicMock(return_value=42)
    fake_windll = SimpleNamespace(shell32=SimpleNamespace(ShellExecuteW=shell_execute))
    startfile_mock = MagicMock()

    monkeypatch.setattr(label_pdf.platform, "system", lambda: "Windows")
    monkeypatch.setattr(ctypes, "windll", fake_windll, raising=False)
    monkeypatch.setattr(os, "startfile", startfile_mock, raising=False)

    ok, err = label_pdf.print_pdf("etiket.pdf", printer_name="Zebra ZD220")

    assert ok is True
    assert err is None
    shell_execute.assert_called_once_with(None, "printto", "etiket.pdf", '"Zebra ZD220"', None, 0)
    startfile_mock.assert_not_called()


@pytest.mark.parametrize("printer_name", [None, ""])
def test_windows_yazici_secilmemisse_startfile_kullanilir(monkeypatch, printer_name):
    shell_execute = MagicMock(return_value=42)
    fake_windll = SimpleNamespace(shell32=SimpleNamespace(ShellExecuteW=shell_execute))
    startfile_mock = MagicMock()

    monkeypatch.setattr(label_pdf.platform, "system", lambda: "Windows")
    monkeypatch.setattr(ctypes, "windll", fake_windll, raising=False)
    monkeypatch.setattr(os, "startfile", startfile_mock, raising=False)

    ok, err = label_pdf.print_pdf("etiket.pdf", printer_name=printer_name)

    assert ok is True
    assert err is None
    startfile_mock.assert_called_once_with("etiket.pdf", "print")
    shell_execute.assert_not_called()
