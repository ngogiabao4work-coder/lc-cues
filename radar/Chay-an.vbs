' Mo LC Radar an cua so den. Tat app bang nut "Tat app" trong Radar.
' Muon xem loi khi app khong mo duoc: chay Chay-LC-Radar.bat nhu cu.
Set sh = CreateObject("WScript.Shell")
Set fs = CreateObject("Scripting.FileSystemObject")
sh.CurrentDirectory = fs.GetParentFolderName(WScript.ScriptFullName)
sh.Environment("PROCESS")("LCR_HIDDEN") = "1"
sh.Run "cmd /c Chay-LC-Radar.bat", 0, False
