# Changelog

## 0.4.1 (2026-12-25)

### Added

- Recordings are deleted after 14 days, so they don't fill the disk. Settings has 7, 14, 30 days or forever. The text always stays, and audio that has no text yet is never deleted.

## 0.4 (2026-12-25)

### Fixed

| Problem | Cause | Fix |
|---|---|---|
| Presses that recorded nothing: 11 of 45 on one busy day | The app checked a status file once a second. If a recording started slowly, the file still said "ended" from the one before, and the app stopped the new one | The hotkey and the recorder talk directly, and every message carries the number of its recording |
| Recording started about 4 seconds after the press on a busy PC | Every press started Node twice, then opened the microphone | One engine keeps running, and the microphone stays ready for 2 minutes after each use |
| A slow or stuck microphone lost the press | The app gave up after 8 seconds | It opens the microphone once more before giving up |

### Added

- A new label next to the mouse pointer: bars that move with your voice, a timer, and soft fades. It never blocks a click or takes the keyboard.
- After a tap, silence ends the recording: 10 seconds if you never spoke, 20 seconds after you stop speaking. Holding the key never stops for silence.
- The third of a second before a press is included while the microphone is ready, so the first word isn't cut

## 0.3.2 (2026-12-24)

### Fixed

| Problem | Cause | Fix |
|---|---|---|
| Now and then a short dictation took 24 to 68 seconds to appear | The upload was cut off, and Windows took 20 to 50 seconds to report it | Recordings up to about 2 minutes get one extra, quick first try (about 10 to 35 seconds, by size). The three patient tries still follow. |

## 0.3.1 (2026-12-24)

### Fixed

| Problem | Cause | Fix |
|---|---|---|
| With the microphone unplugged, the app only said "No sound arrived from the microphone" | "Windows can't find this microphone" and "the microphone stopped" were treated as the same thing | It now says your microphone isn't connected, names it, and tells you what to do |

## 0.3 (2026-12-23)

### Fixed

| Problem | Cause | Fix |
|---|---|---|
| Dashboard said "Recording" when nothing was recording | It only checked that a lock file existed. A recording that hit its time limit left the file behind, and the app looked busy for 16 hours. | Status comes from the recorder itself, which reports twice a second |
| The hotkey worked in reverse | One command flipped between start and stop. One mismatch swapped them. | Separate `start` and `stop` commands |
| Holding the key, then letting go, didn't stop it | Windows repeats a held key, and every repeat reset the timer, so a hold looked like a tap | Repeats are ignored |
| "fetch failed" | Uncompressed audio was too big for a slow upload | Audio is compressed about 9 times before sending |
| A failed recording was lost | No retry, and no record that it failed | 3 tries, then a Retry button in the history |
| Two recordings could start at once | Both checked for the lock before either made it | Only one start can create the lock |
| Quiet speech could be thrown away as silence | It used average loudness, so pauses pulled it down | It uses the loudest moments |
| Minimised dashboard could lose its connection | Browsers slow down hidden windows, and the server gave up after 60 seconds | It waits 3 minutes |

### Added

- "Speak now" tooltip with a timer
- Warning when the mic hears no voice
- Retry button, and a filter for recordings that aren't text yet
- Activity log in the Health tab
- Audio is recovered after a crash, or if you exit mid-recording
- If the mic stops sending sound, the app notices and resets itself

## 0.2 (2026-09-30)

- New logo in the app, tray, shortcuts and installer

## 0.1 (2026-09-29)

- First version: hold or tap hotkey, dashboard, settings, health checks and installer
