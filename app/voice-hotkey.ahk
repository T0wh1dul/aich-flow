#Requires AutoHotkey v2.0
#SingleInstance Force
#NoTrayIcon
ListLines False   ; no debug history: everything the user needs is in the dashboard
KeyHistory 0

; AICH FLOW (app edition). Lives in <install>\app\ next to toggle.mjs and dashboard.mjs.
; Settings, history, status and health checks are all in the dashboard; this script only does
; the hotkey, the tooltips and the paste.

AppDir       := A_ScriptDir
RootDir      := AppDir . "\.."
ToggleScript := AppDir . "\toggle.mjs"
Dashboard    := AppDir . "\dashboard.mjs"
ConfigFile   := AppDir . "\config.json"
DataDir      := AppDir . "\data"
ResultFile   := DataDir . "\last-result.txt"
SettingsFile := DataDir . "\hotkey.txt"
AliveFile    := DataDir . "\hotkey-alive.txt"

; Prefer the Node that ships with the app, then a normal install, then PATH.
NodePath := "node"
if FileExist(A_ProgramFiles . "\nodejs\node.exe")
    NodePath := A_ProgramFiles . "\nodejs\node.exe"
if FileExist(RootDir . "\runtime\node.exe")
    NodePath := RootDir . "\runtime\node.exe"

global State := "idle"         ; idle, starting, recording, stopping
global keyDown := false        ; our key is being held right now
global seenPhysical := false
global startedByThisPress := false
global latched := false        ; started by a quick tap, so the NEXT press stops it
global stopWanted := false
global stopReason := "hotkey"
global pasteAfter := true
global recordingSince := 0
global staleChecks := 0
global Jobs := []              ; transcriptions running in the background
global downTime := 0
global CurrentKey := ""        ; always used together with Alt
global TAP_THRESHOLD := 350    ; ms. A press shorter than this is a "tap", longer is a "hold"

DirCreate(DataDir)
global RecorderFile := DataDir . "\recorder.txt"
global StoppedFile  := DataDir . "\stopped.txt"
global JobsDir      := DataDir . "\jobs"

BuildCmd(script, extra := "") {
    global NodePath
    return '"' . NodePath . '" "' . script . '"' . (extra != "" ? " " . extra : "")
}

OpenDashboard(*) {
    global Dashboard
    Run(BuildCmd(Dashboard), , "Hide")
}

ReadLines(file) {
    try return StrSplit(StrReplace(FileRead(file, "UTF-8"), "`r"), "`n")
    return []
}

Tip(text, ms := 0) {
    ToolTip(text)
    SetTimer(ClearTip, ms ? -ms : 0)
}
ClearTip() {
    global State
    if (State = "idle")
        ToolTip()
}

; ---------------------------------------------------------------------------
; Recording. Two styles on the same key:
;   HOLD: hold the key while speaking, release to finish.
;   TAP:  quick press starts it and it keeps recording; the NEXT press (tap or hold) finishes.
;
; State is the only truth: idle > starting > recording > stopping > idle.
; It always says "start" or "stop" to the engine, never "toggle", so the two can't swap meaning.
; The hotkey functions return at once and the slow work runs from timers: AutoHotkey drops key
; events while the same hotkey is still busy, which used to lose releases.
; ---------------------------------------------------------------------------
RecordDown(*) {
    global State, keyDown, seenPhysical, startedByThisPress, latched, stopWanted, downTime, CurrentKey
    if (keyDown)
        return ; Windows repeats a held key; only the first press counts
    keyDown := true
    seenPhysical := GetKeyState(CurrentKey, "P")
    downTime := A_TickCount
    startedByThisPress := (State = "idle")
    if (startedByThisPress) {
        State := "starting"
        latched := false
        stopWanted := false
        Tip("🎙 Getting the microphone ready...")
        SetTimer(DoStart, -1)
    } else if (State = "stopping") {
        Tip("One moment, saving the last recording...")
    }
}

RecordUp(*) {
    global State, keyDown, startedByThisPress, latched, stopWanted, downTime, TAP_THRESHOLD
    if (!keyDown)
        return
    keyDown := false
    if (State != "starting" && State != "recording")
        return
    if (startedByThisPress && A_TickCount - downTime < TAP_THRESHOLD) {
        latched := true
        return
    }
    if (State = "starting")
        stopWanted := true ; finish as soon as the start has gone through
    else
        RequestStop("hotkey", true)
}

DoStart() {
    global State, latched, stopWanted, ToggleScript, ResultFile, recordingSince, staleChecks
    code := RunWait(BuildCmd(ToggleScript, "start"), , "Hide")
    if (code != 0 && code != 4) {
        State := "idle"
        lines := ReadLines(ResultFile)
        Tip("Could not start: " . (lines.Length >= 3 ? lines[3] : "open the dashboard for details"), 5000)
        return
    }
    if (code = 4)
        latched := true ; one was already running: take it over, the next press stops it
    recordingSince := A_TickCount
    staleChecks := 0
    State := "recording"
    if (stopWanted)
        RequestStop("hotkey", true)
}

RequestStop(reason, paste) {
    global State, stopReason, pasteAfter
    if (State != "recording")
        return
    State := "stopping"
    stopReason := reason
    pasteAfter := paste
    SetTimer(DoStop, -1)
}

DoStop() {
    global State, stopReason, pasteAfter, ToggleScript, StoppedFile, Jobs
    paste := pasteAfter
    Tip("Saving...")
    code := RunWait(BuildCmd(ToggleScript, "stop " . stopReason), , "Hide")
    State := "idle"
    lines := ReadLines(StoppedFile)
    if (lines.Length >= 3 && lines[1] = "no-mic") {
        Tip("⚠ " . lines[3], 7000)
        return
    }
    if (code != 0 || lines.Length < 2 || lines[1] != "ok") {
        Tip(code = 3 ? "No sound arrived from the microphone" : "Nothing was recorded. Open the dashboard for details", 3500)
        return
    }
    Run(BuildCmd(ToggleScript, "transcribe " . lines[2]), , "Hide", &pid)
    Jobs.Push({ id: lines[2], pid: pid, paste: paste })
    Tip("Transcribing...")
}

; Every 150 ms: missed key releases and finished transcriptions.
Tick() {
    global State, keyDown, seenPhysical, CurrentKey, Jobs, JobsDir
    if (keyDown && seenPhysical && !GetKeyState(CurrentKey, "P"))
        RecordUp()
    i := 1
    while (i <= Jobs.Length) {
        job := Jobs[i]
        if ProcessExist(job.pid) {
            i++
            continue
        }
        Jobs.RemoveAt(i)
        FinishJob(job)
    }
}

FinishJob(job) {
    global JobsDir
    file := JobsDir . "\" . job.id . ".txt"
    status := "error", text := ""
    try {
        parts := StrSplit(FileRead(file, "UTF-8"), "`n", , 2)
        status := parts[1]
        text := parts.Length > 1 ? parts[2] : ""
        FileDelete(file)
    }
    if (status = "ok") {
        A_Clipboard := text
        if (job.paste)
            PasteText()
        Tip(job.paste ? "✔ Pasted" : "✔ Text saved. It is on the clipboard and in the dashboard", job.paste ? 800 : 5000)
    } else if (status = "silence") {
        Tip("Heard no voice. Details are in the dashboard", 3500)
    } else {
        Tip("Not transcribed, but the recording is saved. Press Retry in the dashboard", 6000)
    }
}

PasteText() {
    Send("^v")
}

; Every second while recording: is it REALLY recording? The recorder refreshes its file twice a second.
Watch() {
    global State, RecorderFile, latched, recordingSince, staleChecks, CurrentKey
    if (State != "recording")
        return
    lines := ReadLines(RecorderFile)
    if (lines.Length < 4)
        return
    old := 99
    try old := DateDiff(A_Now, FileGetTime(RecorderFile, "M"), "Seconds")
    staleChecks := old > 6 ? staleChecks + 1 : 0
    if (lines[1] = "ended" || (staleChecks >= 3 && A_TickCount - recordingSince > 6000)) {
        why := lines[1] = "ended" && lines.Length >= 5 ? lines[5] : "recorder-gone"
        Tip(why = "limit" ? "Longest recording time reached" : why = "mic-missing" ? "Your microphone isn't connected" : "The microphone stopped sending sound")
        RequestStop(why, false)
        return
    }
    if (lines[1] = "starting") {
        Tip("🎙 Getting the microphone ready...")
        return
    }
    secs := Integer(Float(lines[3]))
    clock := Format("{}:{:02}", secs // 60, Mod(secs, 60))
    how := latched ? "press Alt+" . CurrentKey . " to stop" : "release to stop"
    if (secs >= 5 && Float(lines[4]) < 0.0025)
        Tip("⚠ Recording " . clock . " but hearing no voice. Check the microphone. (" . how . ")")
    else
        Tip("🎙 Speak now · " . clock . " · " . how)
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

; Leaving (or updating) in the middle of a recording: save the audio first.
SaveOnExit(*) {
    global State, ToggleScript
    if (State = "starting" || State = "recording")
        RunWait(BuildCmd(ToggleScript, "stop exit"), , "Hide")
}
OnExit(SaveOnExit)

; Tidy up after a crash or a power cut before the hotkey goes live. Exit code 4 = still recording: take it over.
if (RunWait(BuildCmd(ToggleScript, "recover"), , "Hide") = 4) {
    State := "recording"
    latched := true
    recordingSince := A_TickCount
}

Heartbeat()
SetTimer(Heartbeat, 3000)
SetTimer(Tick, 150)
SetTimer(Watch, 1000)

if !FileExist(ConfigFile) {
    OpenDashboard() ; first run: the dashboard opens on Settings to ask for the API key
} else {
    TrayTip("AICH FLOW is running", "Hold Alt+" . CurrentKey . " to record, or tap it to start and tap again to stop. Double-click the tray icon for the dashboard.")
}
