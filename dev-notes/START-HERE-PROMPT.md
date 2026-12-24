# Prompt for a new chat

Open a new Claude Code chat in this repository folder and paste this:

```text
We are continuing work on AICH FLOW, my Windows voice typing app.

Before you change anything:
1. Read dev-notes/HANDOFF.md in full.
2. If it exists, read dev-notes/LOCAL-ONLY.md. It is private: never commit it or quote it in a public file.
3. Read docs/LEARNINGS.md, docs/HOW-IT-WORKS.md and CHANGELOG.md.
4. Check the real state yourself: git status, git log, the installed version, and the last 30 lines of the app's events.log. If the notes and the real state disagree, trust the real state and tell me.

Then tell me in simple English, in under 10 lines: what version I am running, what is still open, and what you suggest we do first. Wait for my answer before you change code.

While we work:
- Reply in simple English, even when I write in Bangla.
- Test on a copy, never on my installed app. Tests must not paste text or send real audio.
- Never print my API key or put it in a file.
- Ask before you commit, push, or publish.
- At the end of each session, update dev-notes/HANDOFF.md so the next chat can continue.
```
