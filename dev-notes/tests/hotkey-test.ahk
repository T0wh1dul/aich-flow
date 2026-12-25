; Tests the hotkey script and the label. Don't run it directly: hotkey-test.mjs makes a safe copy first and runs it there.
OnError((e, m) => (L("ERROR " . e.Message . " | " . e.Extra . " | " . e.File . ":" . e.Line), ExitApp(9), 1))
global Pastes := 0, LastText := ""
#Include voice-hotkey.ahk
L(m) => FileAppend(m . "`n", A_ScriptDir . "\test.log", "UTF-8-RAW")
Check(name, ok) => L((ok ? "PASS " : "FAIL ") . name . "  [" . State . ", label: " . Label.text . "]")
WaitFor(test, ms := 8000) {
    t := A_TickCount
    while (!test() && A_TickCount - t < ms)
        Sleep(20)
    return test()
}
Says(text) => () => Label.text = text
Hold(ms) {      ; a real held key: Windows sends "down" again every 33 ms
    t := A_TickCount
    while (A_TickCount - t < ms) {
        RecordDown()
        Sleep(33)
    }
    RecordUp()
}
Tap() {
    RecordDown()
    Sleep(70)
    RecordUp()
}
; The label as a picture, on grey, to look at. Drawn without the pointer, so nothing of the screen is in it.
Shot(name) {
    Sleep(350)
    w := Ceil(Label.w), h := Ceil(Label.h), all := Round(Label.MAX_W * Label.s)
    DllCall("gdiplus\GdipCreateBitmapFromScan0", "Int", w, "Int", h, "Int", all * 4, "Int", 0xE200B, "Ptr", Label.bits, "Ptr*", &b := 0)
    id := Buffer(16)
    DllCall("ole32\CLSIDFromString", "Str", "{557CF406-1A04-11D3-9A73-0000F81EF32E}", "Ptr", id)
    DllCall("gdiplus\GdipSaveImageToFile", "Ptr", b, "Str", A_ScriptDir . "\" . name . ".png", "Ptr", id, "Ptr", 0)
    DllCall("gdiplus\GdipDisposeImage", "Ptr", b)
}

RecordDown()
Check("the label shows at once", Label.showing && Label.text = "Starting")
Check("the microphone comes up", WaitFor(Says("Listening")))
Sleep(1200)
Shot("1-listening")
front := WinExist("A")
Check("the label never takes the focus", front != Label.win.Hwnd)
RecordUp()
Check("letting go stops it", State = "idle" && Label.text = "Writing")
Shot("2-writing")
Check("the text is pasted once", WaitFor(() => Pastes = 1) && LastText = "টেস্ট OK")
Label.Done("Pasted")
Shot("3-pasted")
Check("the label goes away by itself", WaitFor(() => !Label.showing, 2500))

Hold(1500)
Check("a held key with repeats stops on release", State = "idle")
Check("its text is pasted", WaitFor(() => Pastes = 2))
t := A_TickCount
Tap()
Check("a tap keeps recording", WaitFor(Says("Listening")) && State = "recording" && latched)
Sleep(1500)
Check("still recording later", State = "recording")
RecordDown()
Check("the next press stops it at once", State = "idle")
Sleep(600)
RecordUp()
Check("letting go of that press changes nothing", State = "idle")
Tap()
Check("starts again while the last one is being written", State = "recording")
Sleep(700)
Hold(500)
Check("a longer press also stops it", State = "idle")
Check("all texts are pasted, none lost", WaitFor(() => Pastes = 4) && Waiting.Count = 0)
Hold(400)
Check("a very short hold does not get stuck", State = "idle" && WaitFor(() => Waiting.Count = 0))

n := Pastes
Tap()
Check("the longest time (4 s) ends it by itself", WaitFor(() => State = "idle", 9000))
Check("that text is not pasted into a random window", WaitFor(() => Waiting.Count = 0) && Pastes = n)
Tap()
Check("the next press starts, not reversed", State = "recording" && WaitFor(Says("Listening")))
ProcessClose(Engine.pid)
Check("if the engine dies, the app says so", WaitFor(() => State = "idle" && InStr(Label.text, "starting again"), 3000))
Shot("4-message")
Tap()
Check("and works again on the next press", WaitFor(Says("Listening"), 12000) && State = "recording")
Tap()
WaitFor(() => Waiting.Count = 0)
Label.Listening(6, 0, 4)
Shot("5-quiet")
L("DONE")
ExitApp()
