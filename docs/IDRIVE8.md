# Kino on iDrive 8: the plan

How the iDrive 8 version is built, following [HANDOFF.md](HANDOFF.md)'s sharing plan ("one repository, shared where
possible"). Written December 2026, before any iDrive 8 code. The facts below come from
[BeeMTube2](https://github.com/waliworld/iDrive8-RideTube) (Waliworld's iDrive 8 port of RideTube, confirmed on a
G87 M2 and a G80 M3) and the [MGU Store](https://github.com/robertnisipeanu/mgu-store)'s docs; none is measured on a
car for Kino yet.

## What the iDrive 8 head unit runs

| | iDrive 7 (Kino today) | iDrive 8 | For Kino |
|---|---|---|---|
| Processor, libc, loader | x86-64, glibc 2.27, `/lib/ld-linux-x86-64.so.2`, no `/lib64` | the same (confirmed on a car, below) | ytdec, kn-ffmpeg and kinofetch.py run unchanged |
| Python | mgu-python 3.12 | the same | kinofetch.py shared |
| Node | Node 8 (apps, the daemon); jap-node22 for thumbnails | the same; jap-node22 from BeeMTube2's own source, not JustAnotherPU's | Kino ships jap-node22 for iDrive 8 itself (MIT, as BeeMTube2 does) |
| Picture | ytdec into mgu-render's video layer | the same; mgu-render 0.6.10+ | shared. Only the older ytdec (RideTube 0.3.9's) is confirmed there; Kino's newer one is not |
| Sound | MediaPlayer `OapGenericMedia`, `playFile` | **no `OapGenericMedia`**: BMW's dynamic media player (`DynamicMediaPlayerTempMedia`, an item with `FILE_SIZE`, `ITEM_ID`, `FILE_NAME`, started by `setCurrentItemPositionAndTime`) | **the per-car part of the service** |
| App package | an OAP package built by `kit/tools/build.py` | a **source package** (`mgu-app.json`) the head unit links against an installed app's oap-sdk; an OAP package installs, shows its tile and never starts | the app is built twice from one folder |
| Screen, input | the controller and touch, the HMI speller | 2880 x 764 app area, touch, its own keyboard (`kit/runtime/keyboard.js`) | an ID8 layout in the kit, keyboard search |
| SSH, network | ENET cable; mgu-uplink | the same tools | the same |

## Measured on a car (December 2026)

A G-series iDrive 8 (firmware `22w38`), from the Store's Save logs, before kn-check8's report worked:

- Linux 4.14 (Apollo Lake), 4 cores, 7.5 GB RAM (about 3.9 GB free with the car's own programs running).
- `/var/opt`: 33 GB free. `/` (and `/var`): **63 MB free**: nothing of Kino's goes there.
- MainApp: `oap-mainapp21` runs the apps (`/usr/bin/node ... /usr/lib/oap-mainapp21/src/main.js`).
- Node 8 at `/usr/bin/node` (BeeMTube2's `ytd.js` runs on it); mgu-python 1.0.3 runs (BeeMTube2's `ytfetch.py`);
  jap-node22 22.23.4 installed (from BeeMTube2's source); mgu-deploy 0.8.51; mgu-render 0.8.3.
- BeeMTube2 0.9.0 with jap-ridetube-d 8.0.0 installed and running.
- kn-check8 0.1.1's report (same car, same day):
  - glibc 2.27, `/lib/ld-linux-x86-64.so.2`, no `/lib64`: **kn-ffmpeg runs** (it needs only GLIBC 2.27).
  - ytdec's libraries all there, under the names it asks for: `/usr/lib/libmfxhw64.so`, `libva.so.1`,
    `libva-drm.so.1`, a libstdc++ with GLIBCXX 3.4.21 and CXXABI 1.3.9; `/dev/dri/renderD128`. **ytdec should load
    unchanged** (what is left is how it decodes there, which BeeMTube2's picture on these cars suggests is fine).
  - Node v8.16.2, jap-node22 v22.23.4, Python 3.12.15, `/usr/lib/someip.node`: all as on iDrive 7.
  - Dynamic players: `DynamicMediaPlayer`, `...Interrupt`, `...Media`, `...Overlay`, `...TempLumMedia`,
    `...TempMedia`. `OapGenericMedia` appears once in the SOME/IP description, not as an instance BeeMTube2 found.
  - Sound card `apl_mgu` (SmartXbar), playback PCMs 0 and 1: room for BeeMTube2's own player (DirectRoute).
  - Swap 3 GB; 4.7 GB free counting the cache.
- BeeMTube2 **plays with sound** on this car. Its Settings > Diagnostics (photographed after a play, 22 Dec):
  - **The way it kept** (found by trying, 2 plays): `dyn:DynamicMediaPlayerTempMedia`, BMW's item with the
    **file path**, a start position, the audio focus as its own app, timer 0, **times in ms**.
  - **The order that plays:** `getAudioFocus(<app id>, <client name>, 0)` -> OK and a token; `connectionState`
    CS_CONNECTING -> CS_CONNECTED; `currentAudioFocus` HAS_FOCUS; `createPlaylist` with one item (`FILE_SIZE`,
    `ITEM_ID`, `FILE_NAME` = the m4a's path; pos 1) -> OK, list 1/1; `startedPosition(1, 0)` -> PLAYS;
    `currentItemTime {elapsed, total}` in ms after that.
  - **The head's switch** (`audio.head.m4a` -> `audio.m4a`, 3 s in) works. Once the player answered OK to a
    playlist and left its list empty (list 0/0) yet said PLAYS; the next playlist, the whole file 0.4 s later, was
    listed 1/1. BeeMTube2 goes on when the player says it plays. Kino's `audio8` also asks a roll once more when the
    player does not take it.
  - **The file has to be readable by BMW's media programs:** they run as other users (`mediaengine` 4103,
    `mediaapp` 4100, group 4150). Every folder on the way must let others in (BeeMTube2: cache 0711, the video's
    folder 0711) and the file must be 0644. Kino's service already makes `/var/opt/kn-kino-d/cache` 0711; the
    rolling files and their folders must be checked against this.
  - BMW's own player (`MediaPlayerImpl`, read from an app on the car) maps its sources Entertainment, Interrupt,
    Overlay, EntertainmentTemp and EntertainmentTempLum to the dynamic instances; a playlist item's id comes from
    BMW's own generator, ours from BeeMTube2's (`sdkread.js`).

- So: everything but the sound is shared as it is. The iDrive 8 work is the kit, the layout, the sound module and
  the packaging.

## Layout (refines HANDOFF.md's)

- **One service for both cars.** `native/kn-kino-d` stays the only service, with `mguHmi: ["ID7", "ID8"]`, and picks
  the sound at start: `audio7.js` (0.1.9: the MediaPlayer code moved out of `ytd.js`, unchanged) or `audio8/` (from
  BeeMTube2: `sound.js`, `sdkread.js`, `ytalsa.py`, and `ytaud` for its own ALSA player). BeeMTube2's daemon already
  chooses by the MainApp folder it finds (`oap-mainapp` vs `oap-mainapp21`). A Store tool ships files from its own
  folder only, so a top-level `shared/` would need copying; it is not needed while one service serves both cars.
- **ytdec is shared**, not iDrive 7's (same unit, same Media SDK).
- **One app folder.** `apps/kn_kino` built as today for iDrive 7 and with `--hmi ID8` as a source package for
  iDrive 8 (a `kn_kino8` entry). BeeMTube2 builds both cars from one folder the same way.
- kn-ffmpeg: `mguHmi` gains `ID8` once `check.sh` passes on an iDrive 8 car.

## Order of work

1. **Done (kn-kino-d 0.1.9):** the iDrive 7 sound in `audio7.js`, nothing changed. Tried on the iDrive 7 car under
   its branch number 0.1.8 (no change seen); main had its own 0.1.8 by then, so 0.1.9 on the car is the sure check.
2. **Done (app 0.5.2, branch `idrive8-kit`; tried on the iDrive 7 car as 0.5.1, no change seen; the same doubt): the
   kit:** bring in BeeMTube2's `kit/id8/` (`sdk.js`, `boot.js`), `kit/runtime/sdk.js`, `keyboard.js`,
   `build.py --hmi ID8` (`ID8_PROXIES`) and its tests (`test_mgu8.js`, `test_node8.js`, `mgu8_harness.js`). Kino's
   `canvas`, `sheet`, `renderd`, `mgu` and `display` differ from BeeMTube2's: a merge, not a copy.
3. **Done (app 0.5.3, branch `idrive8-layout`): the app at 2880 x 764** (the kit's wider page, 10 posters / 5 pictures a
   row, the on-screen keyboard, the decoder at 16:9 as tall as the area; previews with `KINO_HMI=ID8`). Was: the rail, poster rows, the featured backdrop, the player, the podcast view, search with
   the keyboard. Previewed with `preview_kino.js` for ID8; `test_kino_ui.js` for both.
4. **Done (kn-kino-d 0.1.10, branch `idrive8-sound`): the iDrive 8 sound:** `audio8/` (BeeMTube2's `Audio`, `sound.js`,
   `sdkread.js` behind audio7.js's interface), loaded on MainApp-21 only; the known way first, the 150 s wait at
   start, Kino's names (`kn_kino…`, `Kino`, logging id `KNB8` for the item id's B8). Tested end to end on a stand-in
   iDrive 8 (`KINO_CAR=8 node test/test_kino.js`), which found two races in the switch to the whole audio (fixed for
   both cars). Left: BeeMTube2's ALSA player (off), and the car itself.
5. **Done (branch `idrive8-package`): packaging:** `kn_kino8` in `mgu-repo.json` as a repo-tree source package
   (`apps/kn_kino8`, made by `tools/stage_kino8.py`, kept by CI), the tools offered on ID8, jap-node22 from BeeMTube2's
   source (README). Was: `mguHmi` on the service and kn-ffmpeg, jap-node22 for iDrive 8, the `kn_kino8` entry, the
   shared tests run against a fake iDrive 7 MediaPlayer and a fake iDrive 8 dynamic player.
6. **On an iDrive 8 car:** DESIGN.md §6, then the roll switches and the processor while playing.

## The wait at the start (0.1.11)

BeeMTube2 waits 150 s after the head unit starts before it asks the car's SOME/IP (Store apps went missing at some
starts otherwise; not proven). Kino waits until its app has connected - the app manager has then done its start and
launched ours - and at least 30 s after the start; without the app, 150 s. On the measured car the app manager
started at 12.8 s and the Store's app drew at 37 s. If Store apps ever go missing after a start with Kino installed,
this is the first thing to put back (`audio8: { appFloorS: 150 }`).

## Risks

- **Rolling audio.** On iDrive 8 the switch from the head to the whole file is confirmed (M2, M3), but once per
  video. Kino switches every 4-5 minutes, and there each switch is a new item and a seek. Measure how it sounds;
  make `streamAheadMs` longer on iDrive 8 to switch less. If it is still bad, BeeMTube2's own player (`ytaud` +
  `ytalsa.py` into the car's audio router) needs no files at all, but it is confirmed on no car.
- **Installing from the repo tree.** A build-script app is untried on iDrive 8. Plan A: CI commits the built source
  package for `kn_kino8` (as it commits the prebuilt programs) and `mgu-repo.json` lists that folder. Plan B: a
  release catalog (BeeMTube2's `tools/release.py` already lays one out for both cars).
- **ytdec**: Kino's (upstream's newer one) has run on iDrive 8 only in BeeMTube2's Beta 6/7, which no car has
  confirmed.

## The first check on an iDrive 8 car (read-only)

With no terminal: the Store tool **Kino check** (`native/kn-check8` in `docs/archive/kn-check8.patch`, for `git am`; its branch is gone) prints the same
report to its log; Settings > Save logs, then the phone page's Logs, gives the file (its README has the steps).

With root SSH over the ENET cable, the same by hand. Changes nothing; the output has no VIN.

```sh
{
echo "## unit"; uname -m; ldd --version | head -1
ls -l /lib/ld-linux-x86-64.so.2; ls -d /lib64 2>&1
grep -E '^(NAME|VERSION)=' /etc/os-release
echo "## mainapp"; ls -d /usr/lib/oap-mainapp* 2>&1
echo "## installed"; ls /var/opt
echo "## space"; df -h /var/opt /dev/shm | cat; free -m
echo "## players"; grep -o '"DynamicMediaPlayer[A-Za-z0-9]*"' /etc/oap/someip/someip-interfaces.json | sort -u
echo "## beemtube"; cat /var/opt/jap-ridetube-d/state/sound.json 2>&1
} > /tmp/kino-id8-check.txt 2>&1; cat /tmp/kino-id8-check.txt
```

The last line, where BeeMTube2 plays on that car, is the way to sound it kept there: Kino's iDrive 8 sound starts
from it.

## Credit

The iDrive 8 kit and sound come from BeeMTube2 (GPL-3.0-or-later, the kit MIT), Waliworld's work on top of
JustAnotherPU's RideTube. Credited in the README and THIRD_PARTY_LICENSES when they come in.
