# How it works

```mermaid
flowchart TD
    A([You press Alt+F9]) --> B["voice-hotkey.ahk<br/>hold or tap?"]
    B -->|start| C["toggle.mjs start<br/>creates the lock"]
    C --> D["Hidden recorder + ffmpeg<br/>saves audio as it arrives<br/>reports twice a second"]
    D -->|"release, or press again"| E["toggle.mjs stop<br/>saves a .wav"]
    E --> F{Any voice?}
    F -->|no| G["Marked as silent<br/>nothing sent, no cost"]
    F -->|yes| H["Compress, then send<br/>to ElevenLabs"]
    H -->|text| I([Pasted at your cursor])
    H -->|3 failed tries| J["Kept in history<br/>with a Retry button"]
    D -.->|live status| K["dashboard.mjs<br/>127.0.0.1 only"]
```

## The states

The hotkey script is always in one state: `idle`, `starting`, `recording` or `stopping`. If the recorder ends by itself (time limit, unplugged mic, crash), the script notices within seconds, saves the audio and goes back to `idle`.

A press shorter than 350 ms is a tap. Anything longer is a hold.

## Commands

| Command | What it does | Exit code |
|---|---|---|
| `start` | Begin recording | 0 started, 4 already recording, 1 error |
| `stop` | End it and save the audio | 0 saved, 3 no audio, 5 nothing was recording |
| `transcribe <id>` | Turn a saved recording into text | 0 done, 1 failed |
| `recover` | Tidy up after a crash | 0 idle, 4 still recording |
| `--setup <key> [auto\|bn\|en]` | First-time setup | 0 or 1 |
| `--doctor` | Check everything is ready | 0 or 1 |

Run them as `node app\toggle.mjs <command>`.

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
- Recordings are kept until you delete them, at about 115 MB per hour
- No automatic updates
- The installer isn't signed
