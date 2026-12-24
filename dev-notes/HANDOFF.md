# AICH FLOW: handoff notes

Last updated: 24 December 2026. This is the one file to keep current. No private information goes here.

## Where things stand

- **Version 0.3.2** is the latest. The code here is the same as the installed copy.
- Everything up to 0.3.2 is on GitHub. The repository is **Private**.
- No GitHub Release yet, so the installer isn't on GitHub.
- No license has been chosen.

| What | Where |
|---|---|
| Source to edit | This repository (`app/`, `assets/`, `installer/`, `scripts/`) |
| Installed app | `%LOCALAPPDATA%\AICH FLOW\` |
| Settings and history | `app\config.json` and `app\data\` inside the installed app |
| Activity log | `app\data\events.log` inside the installed app |
| Backups | `backup-before-0.3\`, `backup-before-0.3.1\` and `backup-before-0.3.2\` inside the installed app |
| Built installer | `%USERPROFILE%\Downloads\AICH FLOW\AICH-FLOW-Setup-0.3.2.exe` |
| Second copy of the source | `%USERPROFILE%\Downloads\AICH FLOW\app-src\`. Don't edit it; it will drift. |

## Open items

1. **Use another microphone when the chosen one is missing.** Since 0.3.1 the app says the mic isn't connected and names it. It doesn't switch or offer another connected mic yet.
2. **11 old recordings have no text yet.** The audio is safe. In History, tick "only not transcribed" and press Retry. Two of them are the same 10 minutes, recorded twice by the old double-start bug.
3. **Watch the upload fix from 0.3.2.** Dropped uploads took 21 to 52 seconds to show up. Small files now get a quick first try. After a few days, look for "no answer in" in events.log: many of those followed by a normal success means the limit is too short, and a try that did reach ElevenLabs may be billed twice.
4. **Very short presses.** On 23 Dec at 14:09 a press ended before the mic was ready and saved nothing. The app behaves correctly, but the message could be clearer.
5. **Pick a license, make a Release, and decide if the repository goes public.** See the private notes first.

## Ideas not built yet

Most useful first:

1. Delete audio older than X days (about 115 MB per hour of speech is kept)
2. Tell the user when a new version is out
3. Microphone test with a live level meter
4. Cancel a recording with Esc
5. Start and stop sounds
6. Usage chart and a monthly budget alert
7. Export history to text or CSV
8. Fix words the engine often gets wrong
9. Choose another transcription engine in Settings
10. Sign the installer
11. Smaller installer, using ffmpeg's "essentials" build
12. Team edition, then a Mac version

## Decisions, and why

| Decision | Why |
|---|---|
| Keep ElevenLabs Scribe v2 | It works well with mixed Bangla and English |
| AssemblyAI is the backup choice | It was cheaper and listed Bangla when checked in September 2026. We never tested it. Compare on the same real recordings first. |
| Alt+F9 by default | Alt+Space belongs to Windows, and the Fn key never reaches Windows |
| Both hold and tap on one key | The owner uses both. Under 350 ms is a tap. |
| Separate `start` and `stop` commands | A toggle worked in reverse when two parts disagreed |
| AutoHotkey, Node and a local web page | Small, and it reuses working code. Electron or Tauri would mean rewriting the parts that were hardest to get right. |
| Everything in one dashboard | The owner didn't want a separate log window or debug window |
| Recorder pipes audio through Node | Killing ffmpeg while it writes the file loses audio |
| Send Opus at 32 kbps | About 9 times smaller. 3 of 109 words changed across 4 recordings. |
| Silence limit of 0.0025 on the loudest moments | The quietest real speech in a sample of 243 recordings measured 0.0038 |
| Keyterms are empty by default | They add $0.05 per hour |
| Purple talk bubble logo | The owner picked it from five designs |

## How we got here

- **20 Sept 2026:** Started as a command line voice tool. Added a hotkey and automatic paste. First tried Alt+Space, then moved to Alt+F9. Fixed lost audio, pop-up windows and broken Bangla text. Added tap mode.
- **29 Sept:** Researched cost and other engines. Made a version that works from any folder, a trial dashboard, then the installable app. Named it AICH FLOW. Version 0.1.
- **30 Sept:** New logo. Version 0.2.
- **October:** Heavy daily use. The bugs fixed in 0.3 left their traces in the history.
- **23 Dec:** Version 0.3. Fixed the false "Recording" status, the reversed hotkey, holds that didn't stop, slow uploads and lost recordings. Made this repository.
- **24 Dec:** Version 0.3.1. Clear message when the microphone isn't connected.
- **24 Dec:** Version 0.3.2. Dropped uploads retry sooner.

CHANGELOG.md has the causes and fixes. docs/LEARNINGS.md has the lessons.

## How to change it safely

1. Edit the source here, not in the installed app.
2. Copy `app/` to a temporary folder to test. In the copy, change the dashboard port (47822) and use another hotkey, such as F11 in `data\hotkey.txt`. Otherwise it fights with the installed app.
3. In the copy, replace `Send("^v")` in `PasteText()` so a test never pastes into a real window.
4. Use `dev-notes/tests/mock-api.mjs` so nothing is sent or billed.
5. Check the scripts:
   - `node --check app\toggle.mjs` and `node --check app\dashboard.mjs`
   - `AutoHotkey64.exe /ErrorStdOut /Validate app\voice-hotkey.ahk`
6. Raise the version in **three** places: `AppVersion` in `installer\AICH-FLOW.iss`, and `VERSION` plus the page footer in `app\dashboard.mjs`. Add it to CHANGELOG.md.
7. Never change `AppId` in the installer. It is what makes a new version update the old one.
8. Build with `scripts\build.ps1`.
9. Before installing, make sure nobody is mid-recording (no `app\data\audio\.lock.json`) and back up `config.json` and `transcripts.jsonl`.

Don't test the installer in a second folder on a PC that already has the app. Both copies share the same `AppId`, so the test takes over the real shortcuts and uninstall entry.

### What was tested for 0.3.2

With the fake server: a normal upload, no answer on the first try (small and long recording), a cut-off first try, no internet (small and long), and a wrong key. Then all of `tests/hotkey-test.ahk`.

### What was tested for 0.3.1

Missing microphone with a long hold, a short hold and a tap (`tests/missing-mic-test.ahk`), then all of `tests/hotkey-test.ahk`. The fake tap in that test now lets go from a timer. Before, it waited for the start command and looked like a hold.

The installed app's hotkey script stopped at 11:14:30 on 24 Dec while the first test was running. The cause is unknown. After testing, check the installed app is still running.

### What was tested for 0.3

Two starts at once, start while recording, stop when idle, internet down, wrong API key, recorder killed mid-recording, time limit reached, hold with key repeat, tap then tap, tap then hold, a very short hold, Alt released first, a leftover lock file, a bad recording id, and updating over 0.2 with the key and history kept.

`tests/hotkey-test.ahk` covers the hotkey part. Timing tests fail when the PC is busy, so don't build the installer at the same time.

## How the owner likes to work

- Writes in Bangla, English, or both. Replies should always be in **simple, short English**.
- Writes by voice with this app, so names can come out wrong. "Age Flow" and "edge floor" mean AICH FLOW.
- Wants to see a plan or a few options for big changes, then picks one.
- Wants one place for each thing, not many files.
- No long dashes in anything written for him.
- Wants to be asked before a commit or push.
