# AICH FLOW

Speak anywhere on Windows, and the text is typed for you.

Hold **Alt+F9**, talk, let go. Your words are pasted where your cursor is. It works in any app where you can paste, and it handles Bangla, English, and both mixed in one sentence.

![The label while you speak: Starting, Listening with moving bars and a timer, Writing, Pasted](docs/label.gif)

## New in 0.4

**You always see what it's doing.** A small label follows your mouse pointer, with soft fades between its states. It never blocks a click or takes the cursor away from your typing.

![The four states of the label: Listening, I can't hear you, Writing, Pasted](docs/label-states.png)

| The label says | What it means |
|---|---|
| **Listening** | Speak. The bars move with your voice, and the timer runs. |
| **I can't hear you** | You tapped to start, but no voice arrives. It counts down, then stops by itself. |
| **Writing** | Your recording is saved and being turned into text. |
| **Pasted** | Done. The label fades away. |

If something goes wrong, the label says what, and what to do. For example, it names the microphone that isn't connected.

**It starts almost at once.** The app stays ready in the background, and the microphone stays open for 2 minutes after each use. Measured on a 2-core PC with 8 GB of memory:

| Press | Time until it listens |
|---|---|
| Before 0.4, on a busy PC | about 4 seconds |
| First press after a break | about 0.5 seconds, longer when the PC is very busy |
| Next presses within 2 minutes | under 0.02 seconds |

**It no longer stops by mistake.** On a slow start, an old status could end a new recording. Now every message carries the number of its recording.

**It cleans up after itself.** Recordings are deleted after 14 days, and your text stays. You choose 7, 14, 30 days or forever in Settings.

## The dashboard

Status, cost, searchable history, settings and health checks in one window. The pictures use sample data.

![The dashboard overview: status, minutes and cost, last result and history](docs/dashboard.png)

![The settings page: API key, microphone, language, hotkey, longest recording, how long to keep recordings](docs/settings.png)

## What else it does

- **Hold or tap.** Hold the key while you talk, or tap once to start and tap again to stop.
- **Saves first, sends second.** Your audio is on your PC before anything is sent. If the internet fails, press Retry later.
- **Works on slow internet.** Audio is compressed about 9 times before upload, and a dropped upload is sent again.
- **Costs nothing for silence.** A recording with no voice in it is never sent.

## Install

There is no public download yet. Build the installer first, see [Build it yourself](#build-it-yourself).

1. Run `AICH-FLOW-Setup-x.x.exe`. The installer isn't signed, so Windows may warn you: choose **More info**, then **Run anyway**.
2. Pick a folder and paste your own [ElevenLabs](https://elevenlabs.io) API key. It needs Speech to Text permission.
3. Hold Alt+F9, wait for "Listening", and talk.

To update, run the newer installer. Your key, settings and history are kept.

**Needs:** Windows 10 or 11, a microphone, and an ElevenLabs account with balance.

**Cost:** ElevenLabs charged $0.22 per hour of audio when last checked (September 2026), plus $0.05 per hour if you use keyterms. The app itself is free.

## Your privacy

- Your API key, history and recordings stay on your PC, in the install folder. Recordings are deleted after 14 days, or when you choose in Settings. The text stays.
- The microphone stays ready for 2 minutes after each use, and Windows shows it as in use. That waiting sound is never saved or sent.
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

## License

[MIT](LICENSE). You may use, change and share this code. Keep the copyright line. The programs it works with keep their own licenses.

Created by [Towhid](https://www.linkedin.com/in/towhidul-islam01).
