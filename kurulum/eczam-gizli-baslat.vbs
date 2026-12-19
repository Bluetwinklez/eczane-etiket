' Eczam sunucusunu pencere acmadan baslatir (Windows acilisinda kullanilir)
' Tek ornek: sunucu zaten calisiyorsa (kilit dosyasi acik) ikinci bir surec acmaz.
' "bekle" bagimsiz degiskeni (guncelleme sonrasi): kilit hala tutuluyorsa en cok 60 sn bekler, sonra vazgecer.
Set kabuk = CreateObject("WScript.Shell")
Set dosyalar = CreateObject("Scripting.FileSystemObject")
klasor = dosyalar.GetParentFolderName(WScript.ScriptFullName)
kilit = dosyalar.GetParentFolderName(klasor) & "\web\data\sunucu.kilit"
bekle = False
If WScript.Arguments.Count > 0 Then bekle = (LCase(WScript.Arguments(0)) = "bekle")
deneme = 0
Do While KilitTutuluyor()
  If Not bekle Or deneme >= 60 Then WScript.Quit 0
  WScript.Sleep 1000
  deneme = deneme + 1
Loop
kabuk.Run """" & klasor & "\eczam-sunucu.bat""", 0, False

Function KilitTutuluyor()
  KilitTutuluyor = False
  If Not dosyalar.FileExists(kilit) Then Exit Function
  On Error Resume Next
  Set f = dosyalar.OpenTextFile(kilit, 8, False)
  If Err.Number <> 0 Then
    KilitTutuluyor = True
  Else
    f.Close
  End If
  Err.Clear
  On Error GoTo 0
End Function
