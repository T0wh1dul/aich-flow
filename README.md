# AICH FLOW

Speak anywhere on Windows, and the text is typed for you.

Hold **Alt+F9**, talk, let go. Your words are pasted where your cursor is. It works in any app, and it handles Bangla, English, and both mixed in one sentence.

![The AICH FLOW dashboard, with sample data](docs/dashboard.png)

## What it does

- **Hold or tap.** Hold the key while you talk, or tap once to start and tap again to stop.
- **Tells you when to talk.** A small label by your mouse pointer shows bars that move with your voice, and warns you if the mic hears nothing.
- **Dashboard.** Status, cost, searchable history, settings and health checks in one window.
- **Never loses a recording.** Audio is saved before anything is sent. If the internet fails, press Retry later.
- **Works on slow internet.** Audio is compressed about 9 times before upload.

## Install

1. Download `AICH-FLOW-Setup-x.x.exe` from the **Releases** page and run it. The installer isn't signed, so Windows may warn you: choose **More info**, then **Run anyway**.
2. Pick a folder and paste your own [ElevenLabs](https://elevenlabs.io) API key. It needs Speech to Text permission.
3. Hold Alt+F9, wait for "Listening", and talk.

To update, run the newer installer. Your key, settings and history are kept.

**Needs:** Windows 10 or 11, a microphone, and an ElevenLabs account with balance.

**Cost:** ElevenLabs charged $0.22 per hour of audio when last checked (September 2026), plus $0.05 per hour if you use keyterms. The app itself is free.

## Your privacy

- Your API key, history and recordings stay on your PC, in the install folder. Recordings are deleted after 14 days, or when you choose in Settings. The text stays.
- The microphone stays ready for 2 minutes after each use, so the next press starts at once. That waiting sound is never saved or sent.
- Audio goes to ElevenLabs to be turned into text, and nowhere else.
- The dashboard runs on your own PC only (`127.0.0.1`) and never shows the full key.

## Build it yourself

```powershell
winget install OpenJS.NodeJS.LTS Gyan.FFmpeg AutoHotkey.AutoHotkey JRSoftware.InnoSetup
powershell -ExecutionPolicy Bypass -File scripts\build.ps1
```

The installer appears in `dist\`. To run without building:

```powershell
node app\toggle.mjs --setup YOUR_API_KEY auto
start app\voice-hotkey.ahk
```

## What's in here

| Folder | What it is |
|---|---|
| `app/voice-hotkey.ahk` | The hotkey and paste (AutoHotkey v2) |
| `app/engine.mjs` | Records and transcribes; keeps running so a press starts at once (Node, no packages) |
| `app/core.mjs`, `app/toggle.mjs` | Shared code, and the commands used by setup and the dashboard |
| `app/label.ahk` | The small label next to the mouse pointer |
| `app/dashboard.mjs` | The dashboard (a small local server and one page) |
| `installer/` | The Inno Setup script |
| `docs/` | [How it works](docs/HOW-IT-WORKS.md) and [what we learned](docs/LEARNINGS.md) |
| `dev-notes/` | Working notes for continuing development. Not needed to use the app. |

See [CHANGELOG.md](CHANGELOG.md) for every version.

Uses [ffmpeg](https://ffmpeg.org), [AutoHotkey](https://www.autohotkey.com), [Node.js](https://nodejs.org) and [ElevenLabs Scribe](https://elevenlabs.io). See [THIRD-PARTY.md](THIRD-PARTY.md).

Created by [Towhid](https://www.linkedin.com/in/towhidul-islam01).
