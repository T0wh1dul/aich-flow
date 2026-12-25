# What we learned

Mistakes we made while building this, and the rule each one taught us.

## Keeping state right

**1. Don't toggle. Say what you mean.**
One command that flips between start and stop breaks as soon as two parts disagree. Send `start` or `stop`.

**2. A file that exists doesn't prove something is running.**
A lock file stays behind after a crash or a time limit. Ask for a fresh sign of life instead: our recorder updates its status twice a second, and silence for 6 seconds means it's gone.

**3. "Check, then create" is a race.**
Two starts 4 ms apart both saw no lock, and both recorded. Create the lock in one step that fails if it already exists (`flag: 'wx'` in Node).

**4. A status without a name on it will be read as somebody else's.**
A new recording was stopped because the status file still said "ended" from the one before. It only happened when the PC was slow, so our tests passed. Put the recording's number in every message, and test a slow start on purpose.

## Hotkeys on Windows

**5. A held key sends "pressed" again and again.**
Our test pressed the key once, so it passed while real use failed. Test the way a real finger behaves.

**6. AutoHotkey drops events while the same hotkey is still busy.**
Return at once and do slow work from a timer, or you'll miss the key release.

**7. Some keys aren't yours.**
Windows uses Alt+Space for the window menu. Most Fn keys never reach Windows at all.

**8. Don't start a program for every key press.**
Starting Node took 0.1 seconds on a quiet PC and 1.4 on a busy one, twice per press. Keep one running and send it a message.

## Recording

**9. Never let ffmpeg write the file if you're going to kill it.**
Audio it hasn't written yet is lost. Read its output and save every piece as it arrives.

**10. Microphones need time to wake up.**
Ours takes about a second. Show "Speak now" when sound really arrives, not when the key is pressed.

**11. Average loudness is a bad test for silence.**
Pauses pull it down. Look at the loudest moments, and set the limit from real recordings.

## Network

**12. Save first, send second.**
Then a failed upload costs a retry, not the recording.

**13. Measure before you blame the internet.**
"fetch failed" looked like a dropped connection. In fact the upload was slow and our file was 9 times bigger than it needed to be. After compressing, 3 of 109 words changed across 4 test recordings.

**14. Retry only what can recover.**
A timeout is worth another try. A wrong API key isn't.

## Node and Windows

**15. Programs started by double-click don't see a new PATH** until you sign out and in. Look in the known install folders too.

**16. `process.exit()` can crash Node on Windows** while files or connections are closing. Set `process.exitCode` and let it finish.

**17. Every child process needs `windowsHide: true`,** or a black window pops up.

**18. Say UTF-8 everywhere.**
`clip.exe` and default file reads both broke Bangla text.

## Finding bugs

**19. Keep a log from day one.**
We found the worst bug by comparing recording lengths with clock times in the history. A simple log would have shown it at once.

**20. Test the failures too.**
No internet, a killed recorder, the time limit, two starts at once. These tests also caught two new mistakes in the fix itself.
