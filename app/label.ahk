#Requires AutoHotkey v2.0
; The small label next to the mouse pointer. Windows' own tooltips flicker and can't animate, so this is drawn with GDI+
; on a see-through window. It never takes a click or the keyboard focus. The timer runs only while the label is visible.
class Label {
    static win := 0, dc := 0, bits := 0, g := 0, font := 0, small := 0, format := 0, timer := 0, s := 1
    static kind := "", text := "", sub := "", hideAt := 0, showing := false, placed := false
    static alpha := 0.0, w := 0.0, h := 0.0, x := 0.0, y := 0.0, loud := 0.0, wanted := 0.0
    static MAX_W := 440, MAX_H := 120   ; before scaling to the screen's DPI
    static BACK := 0xF526215C, INK := 0xFFEEEDFE, SOFT := 0xFFCECBF6, BAR := 0xFFAFA9EC, WARN := 0xFFFAC775

    static Init() {
        this.s := A_ScreenDPI / 96
        DllCall("LoadLibrary", "Str", "gdiplus", "Ptr")
        input := Buffer(24, 0)
        NumPut("UInt", 1, input)
        DllCall("gdiplus\GdiplusStartup", "Ptr*", &token := 0, "Ptr", input, "Ptr", 0)
        this.win := Gui("-Caption +AlwaysOnTop +ToolWindow +E0x08080020") ; layered, click-through, never active
        info := Buffer(40, 0)
        NumPut("UInt", 40, "Int", Round(this.MAX_W * this.s), "Int", -Round(this.MAX_H * this.s), "UShort", 1, "UShort", 32, info)
        this.dc := DllCall("CreateCompatibleDC", "Ptr", 0, "Ptr")
        bitmap := DllCall("CreateDIBSection", "Ptr", this.dc, "Ptr", info, "UInt", 0, "Ptr*", &bits := 0, "Ptr", 0, "UInt", 0, "Ptr")
        this.bits := bits
        DllCall("SelectObject", "Ptr", this.dc, "Ptr", bitmap)
        DllCall("gdiplus\GdipCreateFromHDC", "Ptr", this.dc, "Ptr*", &g := 0)
        this.g := g
        DllCall("gdiplus\GdipSetSmoothingMode", "Ptr", g, "Int", 4)
        DllCall("gdiplus\GdipSetTextRenderingHint", "Ptr", g, "Int", 3)
        DllCall("gdiplus\GdipCreateFontFamilyFromName", "Str", "Segoe UI", "Ptr", 0, "Ptr*", &family := 0)
        DllCall("gdiplus\GdipCreateFont", "Ptr", family, "Float", 14 * this.s, "Int", 0, "Int", 2, "Ptr*", &font := 0)
        DllCall("gdiplus\GdipCreateFont", "Ptr", family, "Float", 12.5 * this.s, "Int", 0, "Int", 2, "Ptr*", &small := 0)
        this.font := font
        this.small := small
        DllCall("gdiplus\GdipCreateStringFormat", "Int", 0, "UShort", 0, "Ptr*", &format := 0)
        this.format := format
        this.timer := ObjBindMethod(this, "Frame")
    }

    ; ---- What it can say ----
    static Starting() => this.Set("bars", "Starting", "", 0, 0)
    static Listening(seconds, level, stopsIn) {
        ; Loudness in decibels fits what we hear: quiet speech (0.0025) is 0, loud speech (0.08) is 1.
        loud := level > 0.0025 ? Min(1, (20 * Log(level) + 52) / 30) : 0
        if (stopsIn >= 0)
            this.Set("quiet", "I can't hear you", "stops in " . stopsIn . " s", 0, 0)
        else
            this.Set("bars", "Listening", Format("{}:{:02}", Integer(seconds) // 60, Mod(Integer(seconds), 60)), loud, 0)
    }
    static Writing() => this.Set("spin", "Writing", "", 0, 0)
    static Done(text) => this.Set("tick", text, "", 0, 900)
    static Message(text, ms) => this.Set("note", text, "", 0, ms)

    static Set(kind, text, sub, loud, ms) {
        this.kind := kind
        this.text := text
        this.sub := sub
        this.wanted := loud
        this.hideAt := ms ? A_TickCount + ms : 0
        if (!this.showing) {
            this.showing := true
            if (this.alpha <= 0)
                this.w := 0 ; coming from hidden: start at the right size and place, don't slide in
            SetTimer(this.timer, 33)
        }
    }

    ; ---- Drawing, about 30 times a second ----
    static Frame() {
        if (this.hideAt && A_TickCount > this.hideAt)
            this.showing := false
        this.alpha := this.showing ? Min(1, this.alpha + 0.2) : this.alpha - 0.14
        if (this.alpha <= 0) {
            this.alpha := 0
            SetTimer(this.timer, 0)
            this.win.Hide()
            return
        }
        this.loud += (this.wanted - this.loud) * (this.wanted > this.loud ? 0.5 : 0.18)
        this.Draw()
        this.Place()
    }

    static Draw() {
        s := this.s
        icon := this.kind = "note" ? 0 : 34 * s
        pad := 15 * s
        size := this.Measure(this.text, this.font, this.MAX_W * s - icon - 2 * pad)
        subW := this.sub = "" ? 0 : this.Measure(this.sub, this.small, 200 * s).w + 6 * s
        toW := Min(this.MAX_W * s, icon + size.w + subW + 2 * pad)
        toH := Min(this.MAX_H * s, Max(36 * s, size.h + 16 * s))
        if (!this.w) {
            this.w := toW
            this.h := toH
        }
        this.w += (toW - this.w) * 0.4
        this.h += (toH - this.h) * 0.4
        w := this.w, h := this.h
        DllCall("gdiplus\GdipGraphicsClear", "Ptr", this.g, "UInt", 0)
        this.Round(0.5, 0.5, w - 1, h - 1, Min(h / 2, 18 * s), this.BACK)
        mid := h / 2
        if (this.kind = "bars" || this.kind = "quiet")
            this.Bars(pad, mid)
        else if (this.kind = "spin")
            this.Spinner(pad + 9 * s, mid)
        else if (this.kind = "tick")
            this.Check(pad + 2 * s, mid)
        this.Write(this.text, this.font, this.kind = "quiet" ? this.WARN : this.INK, pad + icon, (h - size.h) / 2, size.w + 2, size.h + 2)
        if (subW) {
            subH := this.Measure(this.sub, this.small, 200 * s).h
            this.Write(this.sub, this.small, this.SOFT, pad + icon + size.w + 6 * s, (h - subH) / 2 + 0.5 * s, subW + 4, subH + 2)
        }
    }

    static Bars(x, mid) {
        s := this.s, t := A_TickCount / 1000
        speeds := [9.1, 12.3, 10.7, 13.9, 8.3]
        shape := [0.55, 0.85, 1, 0.8, 0.5]
        loop 5 {
            wave := 0.62 + 0.38 * Sin(t * speeds[A_Index] + A_Index * 1.7)
            high := (3.5 + 17 * this.loud * shape[A_Index] * wave) * s
            this.Round(x + (A_Index - 1) * 5.2 * s, mid - high / 2, 3 * s, high, 1.5 * s, this.kind = "quiet" ? this.WARN : this.BAR)
        }
    }
    static Spinner(cx, cy) {
        s := this.s, r := 7 * s
        this.Arc(cx, cy, r, 0, 360, 0xFF534AB7)
        this.Arc(cx, cy, r, Mod(A_TickCount * 0.45, 360), 100, this.SOFT)
    }
    static Arc(cx, cy, r, from, sweep, color) {
        pen := this.Pen(color)
        DllCall("gdiplus\GdipDrawArc", "Ptr", this.g, "Ptr", pen, "Float", cx - r, "Float", cy - r, "Float", 2 * r, "Float", 2 * r, "Float", from, "Float", sweep)
        DllCall("gdiplus\GdipDeletePen", "Ptr", pen)
    }
    static Check(x, mid) {
        s := this.s, pen := this.Pen(this.SOFT)
        DllCall("gdiplus\GdipDrawLine", "Ptr", this.g, "Ptr", pen, "Float", x, "Float", mid + 0.5 * s, "Float", x + 5 * s, "Float", mid + 5 * s)
        DllCall("gdiplus\GdipDrawLine", "Ptr", this.g, "Ptr", pen, "Float", x + 5 * s, "Float", mid + 5 * s, "Float", x + 14 * s, "Float", mid - 5 * s)
        DllCall("gdiplus\GdipDeletePen", "Ptr", pen)
    }
    static Pen(color) {
        DllCall("gdiplus\GdipCreatePen1", "UInt", color, "Float", 2.2 * this.s, "Int", 2, "Ptr*", &pen := 0)
        DllCall("gdiplus\GdipSetPenLineCap197819", "Ptr", pen, "Int", 2, "Int", 2, "Int", 0)
        return pen
    }
    static Round(x, y, w, h, r, color) {
        d := Min(2 * r, w, h)
        DllCall("gdiplus\GdipCreateSolidFill", "UInt", color, "Ptr*", &brush := 0)
        DllCall("gdiplus\GdipCreatePath", "Int", 0, "Ptr*", &path := 0)
        for c in [[x, y, 180], [x + w - d, y, 270], [x + w - d, y + h - d, 0], [x, y + h - d, 90]]
            DllCall("gdiplus\GdipAddPathArc", "Ptr", path, "Float", c[1], "Float", c[2], "Float", d, "Float", d, "Float", c[3], "Float", 90)
        DllCall("gdiplus\GdipClosePathFigure", "Ptr", path)
        DllCall("gdiplus\GdipFillPath", "Ptr", this.g, "Ptr", brush, "Ptr", path)
        DllCall("gdiplus\GdipDeletePath", "Ptr", path)
        DllCall("gdiplus\GdipDeleteBrush", "Ptr", brush)
    }
    static Rect(x, y, w, h) {
        r := Buffer(16)
        NumPut("Float", x, "Float", y, "Float", w, "Float", h, r)
        return r
    }
    static Measure(text, font, maxW) {
        out := Buffer(16, 0)
        DllCall("gdiplus\GdipMeasureString", "Ptr", this.g, "Str", text, "Int", -1, "Ptr", font, "Ptr", this.Rect(0, 0, maxW, this.MAX_H * this.s), "Ptr", this.format, "Ptr", out, "Ptr", 0, "Ptr", 0)
        return { w: NumGet(out, 8, "Float"), h: NumGet(out, 12, "Float") }
    }
    static Write(text, font, color, x, y, w, h) {
        DllCall("gdiplus\GdipCreateSolidFill", "UInt", color, "Ptr*", &brush := 0)
        DllCall("gdiplus\GdipDrawString", "Ptr", this.g, "Str", text, "Int", -1, "Ptr", font, "Ptr", this.Rect(x, y, w, h), "Ptr", this.format, "Ptr", brush)
        DllCall("gdiplus\GdipDeleteBrush", "Ptr", brush)
    }

    ; Follows the pointer softly and stays on the screen the pointer is on.
    static Place() {
        s := this.s
        point := Buffer(8, 0)
        DllCall("GetCursorPos", "Ptr", point)
        mx := NumGet(point, 0, "Int"), my := NumGet(point, 4, "Int")
        info := Buffer(40, 0)
        NumPut("UInt", 40, info)
        DllCall("GetMonitorInfo", "Ptr", DllCall("MonitorFromPoint", "Int64", NumGet(point, 0, "Int64"), "UInt", 2, "Ptr"), "Ptr", info)
        toX := Min(mx + 18 * s, NumGet(info, 28, "Int") - this.w - 8 * s)
        toY := my + 22 * s
        if (toY + this.h > NumGet(info, 32, "Int") - 8 * s)
            toY := my - this.h - 14 * s
        first := !this.placed || this.alpha <= 0.2
        this.placed := true
        this.x := first ? toX : this.x + (toX - this.x) * 0.35
        this.y := first ? toY : this.y + (toY - this.y) * 0.35
        at := Buffer(8), size := Buffer(8), zero := Buffer(8, 0)
        NumPut("Int", Round(this.x), "Int", Round(this.y), at)
        NumPut("Int", Min(Ceil(this.w), Round(this.MAX_W * s)), "Int", Min(Ceil(this.h), Round(this.MAX_H * s)), size)
        DllCall("UpdateLayeredWindow", "Ptr", this.win.Hwnd, "Ptr", 0, "Ptr", at, "Ptr", size, "Ptr", this.dc, "Ptr", zero,
            "UInt", 0, "UInt*", 0x01000000 | Round(this.alpha * 255) << 16, "UInt", 2)
        if !DllCall("IsWindowVisible", "Ptr", this.win.Hwnd)
            DllCall("ShowWindow", "Ptr", this.win.Hwnd, "Int", 8) ; show without activating
    }
}
