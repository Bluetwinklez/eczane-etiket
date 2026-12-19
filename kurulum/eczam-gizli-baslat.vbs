' Eczam sunucusunu pencere acmadan baslatir (Windows acilisinda kullanilir)
' Tek ornek: sunucu zaten calisiyorsa (kilit dosyasi acik) ikinci bir surec acmaz.
Set kabuk = CreateObject("WScript.Shell")
Set dosyalar = CreateObject("Scripting.FileSystemObject")
klasor = dosyalar.GetParentFolderName(WScript.ScriptFullName)
kilit = dosyalar.GetParentFolderName(klasor) & "\web\data\sunucu.kilit"
On Error Resume Next
If dosyalar.FileExists(kilit) Then
  Set f = dosyalar.OpenTextFile(kilit, 8, False)
  If Err.Number <> 0 Then WScript.Quit 0
  f.Close
End If
On Error GoTo 0
kabuk.Run """" & klasor & "\eczam-sunucu.bat""", 0, False
