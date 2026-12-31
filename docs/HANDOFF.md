# Handoff notes

What a new session (or a new contributor) needs to know that is not obvious from the code: what was learned on the
car, the decisions behind the app, and how work is shared between the iDrive 7 and iDrive 8 versions. Read this,
then [DESIGN.md](DESIGN.md), [DEVELOPMENT.md](DEVELOPMENT.md) and the [CHANGELOG](../CHANGELOG.md).

This repository is public: nothing secret goes in here (no keys, no VINs, no addon links with tokens, no debrid
accounts). This file can be deleted once its content has moved into the other docs.

## Where things stand (31 December 2026)

- On main: app 0.11.9, kn-kino-d 0.1.29, kn-tube-d 0.1.6, kn-ffmpeg 6.1.4, installed from the MGU Store as a repo tree
  (`ItzGies/Kino`, branch `main`). CI (`.github/workflows/prebuilt.yml`) builds the programs, tests what
  changed and commits them (the release steps: [CLAUDE.md](../CLAUDE.md)). Work goes to `main`; as few branches as possible.
- Confirmed on the iDrive 7 car: everything up to 0.11.0 (movies, YouTube mode, Stremio sync, Skip intro).
- iDrive 8 (`kn_kino8`), on a friend's car with 0.11.3 (27 Dec 2026): the app draws, films and YouTube have sound
  through DynamicMediaPlayerTempMedia. No picture and no phone page there; fixed in 0.11.5 (the user: "seems to
  work", 27 Dec) and 0.11.4 (not yet confirmed).
- Parked: **Live TV** (channels from Stremio addons, iDrive 7 first), until the owner decides whether he wants it for
  free-to-stream channels. Known: BMW's player takes a file that is filled while it plays but reads 8-9 MB ahead; AAC in
  32 kB slots makes that 6 s, and filled 10 s ahead it played without a gap (Settings > Diagnostics, Live sound test).
  Left to do: HLS in kn-ffmpeg, a live mode in kinofetch.py, a Live tab shown only when an addon offers channels.
- Waiting for word from a car: the Stremio sync of 0.11.7 and 0.11.8 (ticks, profiles, progress from the TV), Skip intro
  from 0.11.6, the iDrive 8 phone page (0.11.4), an iDrive 8 install with no other source (31 Dec), its icon (0.11.9).

## Decisions (and why)

- **No torrent playback.** A torrent engine on the head unit would write gigabytes to its flash and upload from the
  car's connection. Streams must be direct http(s) links (a debrid-configured addon, or one for your own media server).
- **No built-in stream addon, no scraper sites** (such as Flixtor). Kino ships only Cinemeta and OpenSubtitles; the user
  adds stream addons themselves. The docs speak of "direct-link addons" in general and name no piracy tools.
- **Driving:** the picture only while parked; the sound plays on with a podcast view. "Video while driving" stays
  RideTube's opt-in (passengers, a car coded for video in motion, a disclaimer). Do not weaken this.
- **Secrets:** debrid links carry tokens, so the source goes to kinofetch on stdin, never on the command line, in a
  file or in the log; FFmpeg's messages are redacted. Never ask for GitHub tokens or keys in a chat.
- **Its own app:** Kino has moved far from RideTube (see the README's "Kino and RideTube"); RideTube's code is used
  under the GPL and its author is credited. RideTube's author asks that it never be sold; Kino keeps that.
- **Screen brightness: dropped.** See "Car facts" for what was found.

## Car facts (iDrive 7 MGU)

- Program loader `/lib/ld-linux-x86-64.so.2` (no `/lib64`), glibc 2.27: native programs are built on Ubuntu 18.04 and
  linked with `--dynamic-linker=/lib/ld-linux-x86-64.so.2` (CI checks it).
- The system resolver answers no internet names: kinofetch resolves through the uplink's lease
  (`/run/mgu-uplink/lease.json`) and a local bridge proxy for FFmpeg; the Store's proxy arrives as `RT_PROXY`.
- SSH: only over the ENET cable (link-local `169.254.x.x`), not over the phone hotspot, where port 22 is filtered (the
  Store's web page on port 8470 is reachable there). The root tool (idrive7-8-ssh-root) keeps the connection info and
  the key under `data/enrollments/<VIN>/` on the laptop (`connect.txt` has the address). The key is the tool's shared
  default root key. The head unit's host key can change (a software update): clear the old `known_hosts` entry.
- SOME/IP: Kino uses `/usr/lib/someip.node` with the firmware catalog `/etc/oap/someip/someip-interfaces.json` and the
  firmware's generator (see `Audio` in `ytd.js`). Instance names matter: a service can have several (Front, FondL...).
- Screen brightness: no sysfs backlight. `displaycontrol_hu` (display-controller.service) drives the screen over APIX.
  Its SOME/IP interface `de.bmw.infotainment.lifecycle.monitor.Monitor` (service 0xFA61, instance `Front` = 128) has
  the field `offsetBrightness` (Int8, get/set/notify): it is the iDrive "Brightness at night" slider (0 = middle,
  negative = darker). Setting it works, but in daylight it changes nothing visible: the screen is already at its own
  maximum. A night-only boost would be possible; not built.

## iDrive 7 and iDrive 8: one repository, shared where possible

Goal: an improvement made for one car also reaches the other.

- Both versions live in this repository. Proposed layout:
  - `shared/` (or keep in `native/kn-kino-d` while it is the only user): the car-independent parts. The Stremio addon
    layer, stream ranking, sound language detection, quality heights and posters (`kino.js`), the fetcher
    (`kinofetch.py`), `kn-ffmpeg` and their tests.
  - `idrive7/`: what is specific to the MGU (the app in `apps/kn_kino`, the kit, ytdec, the MediaPlayer link in
    `ytd.js`).
  - `idrive8/`: what is specific to iDrive 8.
- First check what the iDrive 8 head unit can run (CPU, libc, program loader, Python, Node, how apps are drawn and how
  sound is played) before deciding how much is shared. The shared parts only stay shared if both cars can run them.
  Done from BeeMTube2's findings: [IDRIVE8.md](IDRIVE8.md) has the answers, a refined layout (one service for both
  cars, the sound picked at start) and a read-only check for an iDrive 8 car.
- Rule for every change: the commit and the CHANGELOG entry say whether the other car needs it too. Changes still to be
  brought over are listed under "To port" in the CHANGELOG and removed when done. Ask a session to "check the
  changelog for anything not yet ported" to catch up.
- Tests for shared code run against both cars' settings in CI.

## Working habits that worked

- The car is reached through the user's laptop: give exact commands to paste, read-only first; anything that changes
  the car is announced and reversible.
- Preview the app on the simulated head unit (`kit/tools/preview_kino.js`) and send the pictures; test with
  `kit/tools/test_kino_ui.js`, `native/kn-kino-d/test/test_kino.js` and `test_kinofetch.py` before pushing.
- Version bumps: the app in `apps/kn_kino/app.json`; the service in `native/kn-kino-d/component.json` and `VERSION` in
  `ytd.js`, and `mgu-repo.json`'s minimum when the app needs the new service.

## Open: stutter on the iDrive 7 car (22 Dec 2026)

Since app 0.5.1+ / service 0.1.8+ (the picture helper kept running, then the iDrive 8 steps) the owner sees more
stutter while playing, with **no loading sign** (so not the stream). First suspect: `thumb.js --serve`, kept running
and fetching several pictures at once, taking the CPU from ytdec. To read when SSH is back (read-only):

    cd /var/opt/kn-kino-d/log; f=$(ls -t | head -1); grep -hE "buffering|restream|catch-up|roll at|head -> full|thumb|stall|fault" "$f" | tail -60

and `top -b -n 1 | head -20` while it stutters. kn-kino-d 0.1.12 already holds it (one picture at a time while a film plays, no warm-up, nice 10): if the stutter
stays, look further (the log and top above).

## YouTube mode

Kino is getting a YouTube mode (RideTube's service as kn-tube-d): plan, steps and how it stays in step with
ItzGies/iDrive8-RideTube in docs/YOUTUBE.md.
