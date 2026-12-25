#Requires AutoHotkey v2.0
#SingleInstance Force
#NoTrayIcon
ListLines False   ; no debug history: everything the user needs is in the dashboard
KeyHistory 0

; AICH FLOW (app edition). Lives in <install>\app\ next to toggle.mjs and dashboard.mjs.
; Settings, history, status and health checks are all in the dashboard; this script only does
; the hotkey, the label next to the mouse pointer and the paste. engine.mjs records and transcribes.
#Include label.ahk

AppDir       := A_ScriptDir
RootDir      := AppDir . "\.."
EngineScript := AppDir . "\engine.mjs"
Dashboard    := AppDir . "\dashboard.mjs"
ConfigFile   := AppDir . "\config.json"
DataDir      := AppDir . "\data"
SettingsFile := DataDir . "\hotkey.txt"
AliveFile    := DataDir . "\hotkey-alive.txt"

; Prefer the Node that ships with the app, then a normal install, then PATH.
NodePath := "node"
if FileExist(A_ProgramFiles . "\nodejs\node.exe")
    NodePath := A_ProgramFiles . "\nodejs\node.exe"
if FileExist(RootDir . "\runtime\node.exe")
    NodePath := RootDir . "\runtime\node.exe"

global State := "idle"         ; idle or recording. Changed only by a key press or by a message about the current recording
global Current := 0            ; number of the newest recording. Every message to and from the engine carries it
global keyDown := false        ; our key is being held right now
global seenPhysical := false
global startedByThisPress := false
global downTime := 0
global latched := false        ; started by a quick tap, so the NEXT press stops it
global Waiting := Map()        ; recordings being turned into text: number > paste it or not
global CurrentKey := ""        ; always used together with Alt
global TAP_THRESHOLD := 350    ; ms. A press shorter than this is a "tap", longer is a "hold"

DirCreate(DataDir)

BuildCmd(script, extra := "") {
    global NodePath
    return '"' . NodePath . '" "' . script . '"' . (extra != "" ? " " . extra : "")
}

OpenDashboard(*) {
    global Dashboard
    Run(BuildCmd(Dashboard), , "Hide")
}

; ---------------------------------------------------------------------------
; The engine stays running, so a press doesn't wait for a program to start. We talk to it over a named pipe
; (the messages are listed at the top of engine.mjs). If it ever dies, it is started again.
; ---------------------------------------------------------------------------
class Engine {
    static name := "", pipe := 0, pid := 0, startedAt := 0, unsent := "", rx := Buffer(0)

    static Start() {
        global EngineScript
        this.name := "aich-flow-" . ProcessExist() . "-" . A_TickCount
        this.startedAt := A_TickCount
        Run(BuildCmd(EngineScript, this.name), , "Hide", &pid)
        this.pid := pid
    }

    ; Sent at once, or as soon as the engine is there.
    static Send(line) {
        this.unsent .= line . "`n"
        this.Flush()
    }

    static Flush() {
        if (!this.pipe || this.unsent = "")
            return
        size := StrPut(this.unsent, "UTF-8") - 1
        data := Buffer(size + 1)
        StrPut(this.unsent, data, "UTF-8")
        if DllCall("WriteFile", "Ptr", this.pipe, "Ptr", data, "UInt", size, "UInt*", &done := 0, "Ptr", 0)
            this.unsent := ""
        else
            this.Lost()
    }

    static Pump() {
        if (!this.pipe && !this.Connect())
            return
        loop {
            if !DllCall("PeekNamedPipe", "Ptr", this.pipe, "Ptr", 0, "UInt", 0, "Ptr", 0, "UInt*", &size := 0, "Ptr", 0)
                return this.Lost()
            if (!size)
                return
            old := this.rx.Size
            this.rx.Size := old + size
            if !DllCall("ReadFile", "Ptr", this.pipe, "Ptr", this.rx.Ptr + old, "UInt", size, "UInt*", &got := 0, "Ptr", 0)
                return this.Lost()
            this.rx.Size := old + got
            this.TakeLines(old)
        }
    }

    ; Works on bytes, because a Bangla letter can arrive in two pieces.
    static TakeLines(from) {
        begin := 0
        lines := []
        loop this.rx.Size - from {
            at := from + A_Index - 1
            if (NumGet(this.rx, at, "UChar") = 10) {
                lines.Push(StrGet(this.rx.Ptr + begin, at - begin, "UTF-8"))
                begin := at + 1
            }
        }
        if (begin) {
            left := Buffer(this.rx.Size - begin)
            DllCall("RtlMoveMemory", "Ptr", left, "Ptr", this.rx.Ptr + begin, "UPtr", left.Size)
            this.rx := left
        }
        for line in lines
            OnMessageLine(line)
    }

    static Connect() {
        h := DllCall("CreateFile", "Str", "\\.\pipe\" . this.name, "UInt", 0xC0000000, "UInt", 0, "Ptr", 0, "UInt", 3, "UInt", 0, "Ptr", 0, "Ptr")
        if (h = -1) {
            if (!ProcessExist(this.pid) && A_TickCount - this.startedAt > 3000)
                this.Start()
            return false
        }
        this.pipe := h
        this.rx := Buffer(0)
        this.Flush()
        return true
    }

    static Lost() {
        global State, Waiting
        this.Close()
        this.unsent := ""
        if (State = "recording" || Waiting.Count) {
            State := "idle"
            Waiting.Clear()
            Label.Message("The recorder stopped and is starting again. What you said so far is kept in the dashboard.", 6000)
        }
    }

    static Close() {
        if (this.pipe)
            DllCall("CloseHandle", "Ptr", this.pipe)
        this.pipe := 0
    }
}

; ---------------------------------------------------------------------------
; Recording. Two styles on the same key:
;   HOLD: hold the key while speaking, release to finish.
;   TAP:  quick press starts it and it keeps recording; the NEXT press finishes.
; ---------------------------------------------------------------------------
RecordDown(*) {
    global State, keyDown, seenPhysical, startedByThisPress, latched, downTime, CurrentKey, Current
    if (keyDown)
        return ; Windows repeats a held key; only the first press counts
    keyDown := true
    seenPhysical := GetKeyState(CurrentKey, "P")
    downTime := A_TickCount
    startedByThisPress := (State = "idle")
    if (!startedByThisPress)
        return StopRecording()
    State := "recording"
    latched := false
    Current += 1
    Engine.Send("start " . Current)
    Label.Starting()
}

RecordUp(*) {
    global State, keyDown, startedByThisPress, latched, downTime, TAP_THRESHOLD, Current
    if (!keyDown)
        return
    keyDown := false
    if (State != "recording" || !startedByThisPress)
        return
    if (A_TickCount - downTime < TAP_THRESHOLD) {
        latched := true
        Engine.Send("latched " . Current)
    } else
        StopRecording()
}

StopRecording() {
    global State, Current, Waiting
    State := "idle"
    Waiting[Current] := true
    Engine.Send("stop " . Current)
    Label.Writing()
}

OnMessageLine(line) {
    global State, Current, Waiting, latched, CurrentKey
    p := StrSplit(line, " ", , 5)
    n := Integer(p[2])
    mine := (n = Current && State = "recording")
    if (p[1] = "live") {
        if (mine)
            Label.Listening(0, 0, -1)
    } else if (p[1] = "level") {
        if (mine)
            Label.Listening(Float(p[3]), Float(p[4]), Integer(p[5]))
    } else if (p[1] = "ended") {
        if (mine)
            State := "idle" ; it ended by itself
        else if (!Waiting.Has(n))
            return
        if (p[4] != "ok") {
            if Waiting.Has(n)
                Waiting.Delete(n)
            if (State = "idle")
                Label.Message(p.Length >= 5 ? p[5] : "Nothing was recorded.", 7000)
        } else if (mine) {
            Waiting[n] := false ; nobody pressed the key, so the text isn't pasted into whatever window is open now
            Label.Writing()
        }
    } else if (p[1] = "text") {
        paste := Waiting.Has(n) ? Waiting.Delete(n) : false
        text := SubStr(line, StrLen(p[1] . p[2] . p[3]) + 4)
        ShowText(p[3], StrReplace(text, Chr(0x1E), "`n"), paste)
    }
}

ShowText(status, text, paste) {
    global State, Waiting
    if (status = "ok") {
        A_Clipboard := text
        if (paste)
            PasteText()
    }
    if (State != "idle")
        return ; the label belongs to the recording that is running now
    if (status = "ok" && Waiting.Count)
        Label.Writing()
    else if (status = "ok" && paste)
        Label.Done("Pasted")
    else if (status = "ok")
        Label.Message("Recording stopped by itself. Your text is on the clipboard and in the dashboard.", 6000)
    else if (status = "silence")
        Label.Message("I heard no voice, so nothing was written.", 4000)
    else
        Label.Message("Not written yet, but your recording is safe. Press Retry in the dashboard.", 6000)
}

PasteText() {
    Send("^v")
}

Tick() {
    global keyDown, seenPhysical, CurrentKey
    if (keyDown && seenPhysical && !GetKeyState(CurrentKey, "P"))
        RecordUp() ; a release Windows didn't tell us about
    Engine.Pump()
}

; ---------------------------------------------------------------------------
; Hotkey: read from data\hotkey.txt (the dashboard writes it). Checked every few
; seconds, so a change in Settings applies without restarting anything.
; ---------------------------------------------------------------------------
ReadKey() {
    global SettingsFile
    try {
        k := Trim(FileRead(SettingsFile, "UTF-8"))
        if (k != "")
            return k
    }
    return "F9"
}

RegisterHotkeys(keyBase) {
    global CurrentKey, State
    if (keyBase = CurrentKey || State != "idle")
        return
    old := CurrentKey
    if (old != "") {
        try Hotkey("!" . old, , "Off")
        try Hotkey("!" . old . " Up", , "Off")
    }
    try {
        Hotkey("!" . keyBase, RecordDown, "On")
        Hotkey("!" . keyBase . " Up", RecordUp, "On")
        CurrentKey := keyBase
    } catch {
        ; bad key name: fall back to the previous key (or F9) so the hotkey never stops working
        fallback := old != "" ? old : "F9"
        Hotkey("!" . fallback, RecordDown, "On")
        Hotkey("!" . fallback . " Up", RecordUp, "On")
        CurrentKey := fallback
    }
}

Heartbeat() {
    ; Tells the dashboard this script is alive, and which key is really active.
    global AliveFile, CurrentKey
    RegisterHotkeys(ReadKey())
    try {
        f := FileOpen(AliveFile, "w", "UTF-8")
        f.Write(A_Now . "`n" . CurrentKey)
        f.Close()
    }
}

; ---- Tray: double-click opens the dashboard ----
A_IconHidden := false
A_TrayMenu.Delete()
A_TrayMenu.Add("Open dashboard", OpenDashboard)
A_TrayMenu.Add()
A_TrayMenu.Add("Exit", (*) => ExitApp())
A_TrayMenu.Default := "Open dashboard"
A_IconTip := "AICH FLOW"
if FileExist(AppDir . "\aich-flow.ico")
    TraySetIcon(AppDir . "\aich-flow.ico")

; When this script ends, the pipe closes by itself and the engine saves a recording that is still running.
Engine.Start()
Label.Init()

Heartbeat()
SetTimer(Heartbeat, 3000)
SetTimer(Tick, 40)

if !FileExist(ConfigFile) {
    OpenDashboard() ; first run: the dashboard opens on Settings to ask for the API key
} else {
    TrayTip("AICH FLOW is running", "Hold Alt+" . CurrentKey . " to record, or tap it to start and tap again to stop. Double-click the tray icon for the dashboard.")
}
