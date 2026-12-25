# How it works

```mermaid
flowchart TD
    A([You press Alt+F9]) --> B["voice-hotkey.ahk<br/>hold or tap?"]
    B -->|"start 7"| C["engine.mjs, always running<br/>opens the microphone, or uses it if it is still open"]
    C -->|"live 7, level 7"| L["label.ahk<br/>Listening, with moving bars"]
    B -->|"stop 7"| E["engine.mjs<br/>saves a .wav"]
    E --> F{Any voice?}
    F -->|no| G["Marked as silent<br/>nothing sent, no cost"]
    F -->|yes| H["Compress, then send<br/>to ElevenLabs"]
    H -->|"text 7"| I([Pasted at your cursor])
    H -->|every try failed| J["Kept in history<br/>with a Retry button"]
    C -.->|status file| K["dashboard.mjs<br/>127.0.0.1 only"]
```

## The states

The hotkey script is either `idle` or `recording`. Only a key press, or a message about the current recording, can change that.

The script and the engine talk over a named pipe. Every recording has a number, and every message carries it. The messages are listed at the top of `engine.mjs`. If the engine dies, the script starts it again, and the audio so far is recovered. If the script goes away, the engine saves the recording and ends.

A press shorter than 350 ms is a tap. Anything longer is a hold.

## The microphone

It stays open for 2 minutes after each recording, so the next one starts at once. Windows shows it as in use. During that time only the last 0.3 seconds of sound is kept, in memory. It is saved only if a recording starts. Set `"mic_standby_seconds"` in `config.json` to change the time (0 turns it off).

After a tap, a recording ends by itself after 10 seconds without any voice, or 20 seconds after you stop speaking. The text then goes to the clipboard and the dashboard, not into the open window.

## Cleaning up

Two minutes after it starts, and then once a day, the engine deletes recordings older than `keep_audio_days` (14 by default, 0 keeps them all). It waits if something is being recorded or transcribed. It only deletes audio that the history lists as done, so a failed or unknown recording is always kept.

## The programs

| File | What it does |
|---|---|
| `voice-hotkey.ahk` | The hotkey and the paste. Starts the engine. |
| `label.ahk` | The label next to the mouse pointer |
| `engine.mjs` | Records and transcribes |
| `core.mjs` | Shared code: settings, history, audio files, transcription |
| `toggle.mjs` | Commands: `transcribe <id>`, `--setup`, `--doctor`, `--list-devices`, `--set-device`, `--test-file`, `--test-key` |
| `dashboard.mjs` | The dashboard |

## Files it makes (never commit these)

| File | What it holds |
|---|---|
| `app/config.json` | Your API key, mic and language |
| `app/data/transcripts.jsonl` | History. The last line for an id wins, so a retry replaces a failure. |
| `app/data/audio/` | Your recordings |
| `app/data/recorder.txt` | Live recording status |
| `app/data/events.log` | Activity log |

## Known limits

- Windows only
- Recordings take about 115 MB per hour of speech until they are deleted
- No automatic updates
- The installer isn't signed
