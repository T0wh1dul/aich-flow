# AICH FLOW: handoff notes

Last updated: 25 December 2026. This is the one file to keep current. No private information goes here.

## Where things stand

- **Version 0.4.1** is the latest. The code here is the same as the installed copy.
- The installed app started clean on 25 December 2026: empty history, empty log, no recordings. Settings and the API key were kept.
- Everything up to 0.4.1 is on GitHub. The repository is **Private**.
- No GitHub Release yet, so the installer isn't on GitHub.
- No license has been chosen.

| What | Where |
|---|---|
| Source to edit | This repository (`app/`, `assets/`, `installer/`, `scripts/`) |
| Installed app | `%LOCALAPPDATA%\AICH FLOW\` |
| Settings and history | `app\config.json` and `app\data\` inside the installed app |
| Activity log | `app\data\events.log` inside the installed app |
| Backup | `backup-before-0.4.1\` inside the installed app |
| Text from before 0.4 | `old-text-before-0.4.jsonl` inside the installed app. The old recordings and logs were deleted on 25 December 2026, at the owner's request. |
| Built installer | `%USERPROFILE%\Downloads\AICH FLOW\AICH-FLOW-Setup-0.4.1.exe` |
| Second copy of the source | `%USERPROFILE%\Downloads\AICH FLOW\app-src\`. Don't edit it; it will drift. |

## Open items

1. **Use another microphone when the chosen one is missing.** Since 0.3.1 the app says the mic isn't connected and names it. It doesn't switch or offer another connected mic yet.
2. **Check the 14-day clean-up from 0.4.1.** The first real deletion is due around 8 January 2027. Look for "deleted ... recordings" in events.log.
3. **Watch the upload fix from 0.3.2.** Dropped uploads took 21 to 52 seconds to show up. Small files now get a quick first try. After a few days, look for "no answer in" in events.log: many of those followed by a normal success means the limit is too short, and a try that did reach ElevenLabs may be billed twice.
4. **Watch 0.4 for a few days.** In events.log, look at "microphone ready in", "opening it again" and "audio none". Ask the owner if 2 minutes, 10 seconds and 20 seconds feel right.
5. **Pick a license, make a Release, and decide if the repository goes public.** See the private notes first.
6. **Security check and bug check on 0.4, around 4 January 2027.** The owner asked for both after 10 days of normal use. Read events.log first, and look for slow "microphone ready in" times: one cold start took 5.9 seconds on 25 December.

## What the old data taught us (30 Sept to 25 Dec 2026)

Kept here because the data itself is being cleared.

- 1,141 recordings on 27 days, 12.1 hours of speech. About 1.4 GB, almost all of it uncompressed audio.
- Half were shorter than 23 seconds, 90% shorter than 85 seconds. 63 were over 2 minutes.
- Nearly all were Bangla mixed with English. With language on "auto", 9 of 1,109 were labelled as something else, such as Hindi or Tamil.
- 32 were silent. 11 never became text, mostly from the old double-start and lost-upload bugs.
- Quiet speech measured 0.0038 and up, and the empty room below 0.0025.
- Uploads: 2 to 5 seconds is normal for a short one. A dropped one took 21 to 52 seconds to show up.
- 25 Dec, the worst day: 19 of 45 presses recorded nothing. 11 were the old-status bug, 3 were too short, and 5 were a slow or silent microphone.

## Ideas not built yet

Most useful first:

1. Tell the user when a new version is out
2. Microphone test with a live level meter
3. Cancel a recording with Esc
4. Start and stop sounds
5. Usage chart and a monthly budget alert
6. Export history to text or CSV
7. Fix words the engine often gets wrong
8. Choose another transcription engine in Settings
9. Sign the installer
10. Smaller installer, using ffmpeg's "essentials" build
11. Team edition, then a Mac version

## Decisions, and why

| Decision | Why |
|---|---|
| Keep ElevenLabs Scribe v2 | It works well with mixed Bangla and English |
| AssemblyAI is the backup choice | It was cheaper and listed Bangla when checked in September 2026. We never tested it. Compare on the same real recordings first. |
| Alt+F9 by default | Alt+Space belongs to Windows, and the Fn key never reaches Windows |
| Both hold and tap on one key | The owner uses both. Under 350 ms is a tap. |
| Separate `start` and `stop` messages, each with the recording's number | A toggle worked in reverse, and later an old status stopped new recordings |
| One engine that keeps running, over a named pipe | Starting Node twice per press took about 3 seconds on the owner's busy PC (2 cores, 8 GB) |
| Microphone stays ready for 2 minutes | The owner chose it. 57% of presses came within 2 minutes of the last one. |
| Silence rules only after a tap: 10 s, then 20 s | He pauses while speaking: 10 of 120 recordings had a pause over 6 s, 2 over 10 s. While he holds the key, he decides. |
| AutoHotkey, Node and a local web page | Small, and it reuses working code. Electron or Tauri would mean rewriting the parts that were hardest to get right. |
| Everything in one dashboard | The owner didn't want a separate log window or debug window |
| Recorder pipes audio through Node | Killing ffmpeg while it writes the file loses audio |
| Send Opus at 32 kbps | About 9 times smaller. 3 of 109 words changed across 4 recordings. |
| Silence limit of 0.0025 on the loudest moments | The quietest real speech in a sample of 243 recordings measured 0.0038 |
| Keyterms are empty by default | They add $0.05 per hour |
| Recordings kept 14 days, text forever | The owner chose it. Audio was 1.4 GB in three months, the text about 1 MB. Audio without text is never deleted. |
| Purple talk bubble logo | The owner picked it from five designs |

## How we got here

- **20 Sept 2026:** Started as a command line voice tool. Added a hotkey and automatic paste. First tried Alt+Space, then moved to Alt+F9. Fixed lost audio, pop-up windows and broken Bangla text. Added tap mode.
- **29 Sept:** Researched cost and other engines. Made a version that works from any folder, a trial dashboard, then the installable app. Named it AICH FLOW. Version 0.1.
- **30 Sept:** New logo. Version 0.2.
- **October:** Heavy daily use. The bugs fixed in 0.3 left their traces in the history.
- **23 Dec:** Version 0.3. Fixed the false "Recording" status, the reversed hotkey, holds that didn't stop, slow uploads and lost recordings. Made this repository.
- **24 Dec:** Version 0.3.1. Clear message when the microphone isn't connected.
- **24 Dec:** Version 0.3.2. Dropped uploads retry sooner.
- **25 Dec:** Version 0.4. Rebuilt how the hotkey and recorder talk after 19 of 45 presses recorded nothing in one day. New label.
- **25 Dec, later:** Version 0.4.1. Recordings are deleted after 14 days, with a choice in Settings.

CHANGELOG.md has the causes and fixes. docs/LEARNINGS.md has the lessons.

## How to change it safely

1. Edit the source here, not in the installed app.
2. Run both test files. They make their own safe copies: scripted microphone, fake ElevenLabs, no paste, no clipboard, Alt+F11. Use the installed app's `runtime` folder, and a new empty work folder each time.
   - `node dev-notes\tests\engine-test.mjs app <work folder> <runtime>\ffmpeg.exe` (about a minute)
   - `node dev-notes\tests\hotkey-test.mjs app <work folder> <runtime>` (about 20 seconds). It also saves pictures of the label.
3. To test the dashboard, copy `app/` and change its port (47822) in the copy.
4. Check the scripts: `node --check` on each .mjs, and `AutoHotkey64.exe /ErrorStdOut /Validate app\voice-hotkey.ahk`
5. Run the timing case alone or on a quiet PC. The owner's PC has 2 cores, so heavy work beside it gives false failures.
6. Raise the version in **three** places: `AppVersion` in `installer\AICH-FLOW.iss`, and `VERSION` plus the page footer in `app\dashboard.mjs`. Add it to CHANGELOG.md.
7. Never change `AppId` in the installer. It is what makes a new version update the old one.
8. Build with `scripts\build.ps1`.
9. Before installing, make sure nobody is mid-recording (the first line of `app\data\recorder.txt` is `ended`, and no `.raw` file in `app\data\audio`) and back up `config.json` and `transcripts.jsonl`.

Don't test the installer in a second folder on a PC that already has the app. Both copies share the same `AppId`, so the test takes over the real shortcuts and uninstall entry.

### What was tested for 0.4.1

All of 0.4 again, plus the clean-up: never while recording, only audio with a finished history entry, "forever", and the Settings choice. Don't press Save in a copy of the dashboard: it rewrites the real start-at-login shortcut.

### What was tested for 0.4

Engine: start with the mic ready, slow start, too short, stop and start in the same moment, missing, unplugged and stuck microphone, time limit, no internet, no key, crash and recovery, leaving mid-recording, and all silence rules. Hotkey: hold, tap, short hold, fast repeats, time limit, engine killed, label states. Real microphone: 531 ms for the first press, then 1 to 16 ms.

### What was tested for 0.3.2

With the fake server: a normal upload, no answer on the first try (small and long recording), a cut-off first try, no internet (small and long), and a wrong key. Then all of `tests/hotkey-test.ahk`.

### What was tested for 0.3.1

Missing microphone with a long hold, a short hold and a tap , then all of `tests/hotkey-test.ahk`. The fake tap in that test now lets go from a timer. Before, it waited for the start command and looked like a hold.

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
