# 18. Offer Text-area-only recognition as an opt-in mode

Date: 2026-12-10

## Status

Accepted. Partly supersedes ADR 12, which rejected a global "Only drawn areas" mode.

## Context

ADR 12 lets a user limit recognition to Text areas on each Screenshot, and it reads every Screenshot without Text
areas whole. It rejected a global mode because every Screenshot nobody had drawn on would drop out of Search.

Some vaults are full of full-screen captures where reading the whole Screenshot brings more noise to Search than
it brings useful words. Their users would rather mark the few Screenshots worth finding than clean up after all
the others. For them, losing undrawn Screenshots from Search is the point, not a side effect.

## Decision

Add **Text-area-only recognition**, a synced vault setting next to the Indexed folders. It is off by default and
shown only while Image text recognition is on. While it is on:

- Only text inside Text areas is recognized. A Screenshot without Text areas gets no Image text section. In a
  Screenshot sequence, a Frame without Text areas contributes no text, even when other Frames have some.
- Switching the mode on or off changes nothing by itself. It opens the preview of **Index embedded images**, and
  sections are removed or read only when the user runs the command, so the vault never sees a silent burst of
  edits (ADR 10).
- Single edits apply right away, as a changed Text area already does: removing a Screenshot's last Text area
  removes its section right after saving, drawing the first one recognizes it, and a pasted Screenshot or an
  Outside edit without Text areas creates no section.
- A Pending recognition record for a Screenshot without Text areas is removed, because nothing is waiting to be read.
- The editor warns that Search won't find the Screenshot while it, or the current Frame, has no Text areas.

The Recognition version stays the same, because the mode doesn't change how text is read.

## Considered options

- **Keep ADR 12 as it stands, so a Screenshot is opted in only by drawing on it.** Vaults full of noisy captures
  keep their noise unless every Screenshot gets a Text area. Rejected for those vaults; the default still behaves
  this way.
- **A per-device setting, like "Index on this device".** Two Indexing devices with different values would keep
  adding and removing each other's sections. Rejected.
- **Leave an empty Image text section under undrawn Screenshots.** It clutters the note and suggests something was
  read. Rejected.
- **Clean up or read again as soon as the mode is switched.** Every Embedding note in the Indexed folders would
  change at once. Rejected for the same reason as in ADR 10.

## Consequences

- With the mode on, Screenshots without Text areas can't be found through their text. The setting's description
  and the editor warning say so.
- An Indexing device on an older build doesn't know the mode and adds whole-Screenshot sections back. Every
  Indexing device in a shared vault needs a build that knows it; devices with indexing off are unaffected.
- After switching the mode, Image text sections disagree with the setting until **Index embedded images** runs.
