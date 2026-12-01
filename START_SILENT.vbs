' JHCIS Drug Stock - Silent Launcher
' Runs the Node.js server without a console window.
' The server opens the browser by itself once it is ready (server.js --open).
Option Explicit

Dim WshShell, fso, currentDir, nodeBin, serverScript, updaterScript
Dim skipUpdate, arg, lockFile, lockObj, lf
Set WshShell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")

skipUpdate = False
For Each arg In WScript.Arguments
    If LCase(arg) = "--skip-update" Then skipUpdate = True
Next

' Single-instance launch guard (prevents double-click from opening 2 browser tabs)
lockFile = WshShell.ExpandEnvironmentStrings("%TEMP%") & "\jhcis_drugstore_launch.lock"
On Error Resume Next
If fso.FileExists(lockFile) Then
    Set lockObj = fso.GetFile(lockFile)
    If Abs(DateDiff("s", Now, lockObj.DateLastModified)) < 30 Then
        WScript.Quit 0
    End If
End If
Set lf = fso.CreateTextFile(lockFile, True)
If Err.Number = 0 Then
    lf.Write CStr(Now)
    lf.Close
End If
Err.Clear
On Error GoTo 0

currentDir = fso.GetParentFolderName(WScript.ScriptFullName)
WshShell.CurrentDirectory = currentDir

nodeBin = currentDir & "\bin\node.exe"
If Not fso.FileExists(nodeBin) Then
    nodeBin = "node"
End If

If Not skipUpdate Then
    updaterScript = currentDir & "\backend\src\updater-cli.js"
    If fso.FileExists(updaterScript) Then
        WshShell.Run """" & nodeBin & """ """ & updaterScript & """ --on-launch", 0, True
    End If
End If

On Error Resume Next
If fso.FileExists(lockFile) Then fso.DeleteFile lockFile, True
On Error GoTo 0

serverScript = currentDir & "\backend\src\server.js"

WshShell.Run """" & nodeBin & """ """ & serverScript & """ --open", 0, False
