# kn-check8: Kino check (read-only)

A small Store tool that tells what a head unit can run, for Kino's iDrive 8 version (docs/IDRIVE8.md on the
`idrive8-step1` branch), with no terminal. Once installed it runs `report.sh` once (and at each start) and prints a
report to its own journal: the processor, the C library and program loader, Node and mgu-python, the libraries the
video decoder ytdec needs (Intel's media SDK, libva, libstdc++ with GLIBCXX 3.4.21 and CXXABI 1.3.9), BMW's dynamic
media players, the sound devices, what is installed, and BeeMTube2's sound route if it is there.

It changes nothing, starts nothing and sends nothing. The report has no VIN and no addresses.

## On the car

1. In the Store: **Sources**, add `ItzGies/Kino` (or open it), channel **Branch** `idrive8-check`.
2. Install (or update to 0.1.1) **Kino check (read-only)** from Head-unit tools. Wait about a minute.
3. Within a few minutes, **Settings > Save logs**, until it says `Logs saved`. (The archive keeps the last 20,000
   lines of the journal since the head unit started; the report is written at install and at each start.)
4. On a phone joined to the car (Settings > **Phone access**), open the phone page, **Logs**, and download the newest
   archive. Send that file. The report's lines start with `KINO-CHECK`.
5. Uninstall Kino check.

Also useful: a photo of the Store's **Settings > System information** (head unit, firmware, renderer).

## Reading it

`zcat mgu-logs-*.txt.gz | grep KINO-CHECK`

## Why 0.1.1

0.1.0 ran on an iDrive 8 but its report reached no journal: the head unit sends a unit's output nowhere unless
the unit says `StandardOutput=journal`, as the Store's own units do. The Store's Save logs keeps only its own units'
journals and the journal of the current start (`journal.log`), so the report lands in the latter.
