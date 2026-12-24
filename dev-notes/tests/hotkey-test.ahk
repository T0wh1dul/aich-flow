; Tests the hotkey logic. Run it from a COPY of app\ (see "How to change it safely" in HANDOFF.md), never the installed app.
; The copy needs: mock-api.mjs switched on, mode.txt = ok, "max_recording_seconds": 7 in config.json,
; F11 in data\hotkey.txt, QUIET_LEVEL = 0 in toggle.mjs (a quiet room must still reach the fake API),
; and no real paste in PasteText(). Results go to test.log. A working microphone is required.
#Include voice-hotkey.ahk
clip := A_Clipboard
L(m) => FileAppend(m . "`n", A_ScriptDir . "\test.log", "UTF-8")
OnExit((r, c) => L("EXIT reason=" . r))
WaitFor(want, ms) {
    global State
    t := A_TickCount
    while (State != want && A_TickCount - t < ms)
        Sleep(50)
    return State = want
}
Check(name, ok) => L((ok ? "PASS " : "FAIL ") . name . "  [state " . State . "]")
Hold(ms) {      ; a real held key: Windows sends "down" again every 33 ms
    t := A_TickCount
    RecordDown()
    while (A_TickCount - t < ms) {
        Sleep(33)
        RecordDown()
    }
    RecordUp()
}
Tap() {       ; let go from a timer: a plain Sleep waits for the start command, and then a tap looks like a hold
    RecordDown()
    SetTimer(RecordUp, -70)
    Sleep(150)
}
Hold(2500)
Check("hold with key repeat stops on release", State = "stopping" || State = "idle")
Check("back to idle", WaitFor("idle", 6000))
Tap()
Check("tap starts", WaitFor("recording", 5000))
Sleep(2000)
Check("still recording after 2 s", State = "recording")
Tap()
Check("second tap stops", WaitFor("idle", 6000))
Tap()
Check("starts again at once", WaitFor("recording", 5000))
Hold(600)
Check("a hold also stops a tap recording", WaitFor("idle", 6000))
Hold(370)
Sleep(300)
Check("very short hold does not get stuck", WaitFor("idle", 8000))
Tap()
WaitFor("recording", 5000)
Check("time limit resets the app by itself", WaitFor("idle", 16000))
Tap()
Check("next press after the limit starts, not reversed", WaitFor("recording", 5000))
Sleep(1000)
Tap()
WaitFor("idle", 6000)
t := A_TickCount
while (Jobs.Length && A_TickCount - t < 8000)
    Sleep(100)
Check("all transcriptions finished", Jobs.Length = 0)
A_Clipboard := clip
L("DONE")
ExitApp()
