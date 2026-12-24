; Shows the right message when the microphone is missing. Same copy as hotkey-test.ahk, but put a made-up microphone
; in config.json: "device": "audio=Not Plugged In", "device_name": "Not Plugged In". Results go to miss.log.
#Include voice-hotkey.ahk
L(m) => FileAppend(m . "`n", A_ScriptDir . "\miss.log", "UTF-8")
Case1(name, ms) {
    global State
    RecordDown()
    Sleep(ms)
    RecordUp()
    t := A_TickCount
    seen := ""
    while (A_TickCount - t < 6000) {
        try {
            x := WinGetText("ahk_class tooltips_class32 ahk_pid " . ProcessExist())
        } catch {
            x := ""
        }
        try x := ControlGetText(WinExist("ahk_class tooltips_class32 ahk_pid " . ProcessExist()))
        if (x != "" && !InStr(seen, x))
            seen .= " | " . x
        Sleep(40)
    }
    L((InStr(seen, "isn't connected. Plug it in") && State = "idle" ? "PASS " : "FAIL ") . name . " [" . State . "]" . seen)
}
Case1("hold 2.5 s", 2500)
Case1("hold 0.8 s", 800)
Case1("tap", 70)
L("DONE")
ExitApp()
