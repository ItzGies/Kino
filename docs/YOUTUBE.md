# YouTube in Kino

Kino gets a second mode next to Movies & Series: YouTube, in Kino's look, on both cars. The YouTube side is the
RideTube service of [ItzGies/iDrive8-RideTube](https://github.com/ItzGies/iDrive8-RideTube) (jap-ridetube-d 8.1.0:
BeeMTube2 plus the fuller search - every result, more as you scroll, a creator's whole channel).

## Shape

- **Two services, one app.** `kn-kino-d` (movies and series) stays as it is. `native/kn-tube-d` is the fork's
  service under its own name. The Kino app switches between them; its YouTube pages are a file of their own, so the
  movie pages are not touched.
- **Not one merged service.** Kino's service left RideTube at 0.5.15 and has moved far from it; the fork's took
  RideTube's later playback and its own iDrive 8 sound. Merging the two would be weeks of work and would put movie
  playback at risk.
- **Its own name** (`kn-tube-d`, `/run/kn-tube-d/ctl.sock`, `/var/opt/kn-tube-d`, `/run/kn-tube-media`), so it can
  be installed beside a RideTube from the fork's own Store source without the two fighting over one service.
- **One decoder.** The fork's ytdec is Kino's but for the name of its video channel; kn-tube-d ships Kino's
  (`mgu-video-kino`), so both services draw on the one video layer the Kino app shows.

## The sound, per car

- **iDrive 8:** the fork's own sound class (ytd.js `Audio`, with sound.js and sdkread.js), kept whole: it plays on the
  cars tried (an M2 and M3, and the G-series this project measured). It is the same class as kn-kino-d's
  `audio8/audio.js`. `sound.js` is kn-kino-d's `audio8/sound.js` (the fork's with the app's name and package as
  settings: `dynClientName: 'Kino'`, `appRe: /^kn_kino/`).
- **iDrive 7:** the fork kept the MediaPlayer code of RideTube 0.3.9 inside its class; Kino's `audio7.js` is RideTube
  0.5.15's, played on the iDrive 7 car for months. So on iDrive 7 the service runs `audio7.js` (the same file as
  kn-kino-d's) behind `sound7.js`, which gives it the methods and fields the fork's daemon calls. Picked when the head
  unit has no `/usr/lib/oap-mainapp21`; `MGU_KN_AUDIO=7|8` or `MGU_KN_SOUND7=0|1` choose by hand (tests).

## Steps

1. **The service in, both cars** (this branch): copied as it is (2018d27), then renamed; `sound7.js`; tests run with
   both sound classes; built and committed by the prebuilt workflow (ytdlp.pyz from yt-dlp's pinned release, ytaud,
   Kino's ytdec); listed in `mgu-repo.json` but needed by nothing yet.
2. **Only one plays** (done: kn-kino-d 0.1.13, kn-tube-d 0.1.1). `handover.js`, the same file in both services:
   each listens on `/run/<name>/peer.sock` (root only; the control socket takes one client, the app, and a second
   would drop it). At the start of a play (with the stop of what played before; 0.1.13 asked before each file given to the car, and that wait raced the roll to audio.m4a) a service asks the other to yield: the other stops what it plays
   (its place kept, as for any stop; its app hears idle) and lets go of the sound, then answers; no answer in 8 s
   and it plays anyway, said in the log. The sweeps of source 1046 (at the start, and after a failed disconnect)
   drop nothing while the other holds the sound. A service alone (the other not installed) goes on as before.
   iDrive 8: kn-tube-d's start no longer keeps away 150 s when the app has connected: as kn-kino-d, until 30 s of
   uptime then (settleLeft), 150 s without the app.
3. **YouTube pages in the Kino app** (done: app 0.6.0). The app keeps two connections of the same kind (yt.js
   Model): one to kn-kino-d, one to kn-tube-d (`/run/kn-tube-d/ctl.sock`). The top bar's switch (YouTube /
   Movies & Series, kept in the setting `mode`) changes which one the pages draw from; RideTube's pages were still
   in Kino's app under the movie ones, so YouTube gets them in Kino's look: Home (featured video, shelves),
   Subscriptions (channels A-Z, search channels, latest), Library (Watch later, History, Liked videos, Playlists),
   Search (the creators found as a row of channels, then every result, more asked as the page nears its end:
   cap `more`), a channel (its shelves, then every video, more as it scrolls), the TV sign-in, the player. Movie-only
   parts stay off for YouTube (Audio language, Next episode; Up next plays the list's next video as RideTube does).
   Now playing shows while either service plays, and switches to its mode. The Store installs kn-tube-d with the app.
4. **Cars**: the iDrive 7 car first, then the iDrive 8 car (Store logs and the app's Diagnostics page).

## Keeping in step with the fork

`tools/tube_diff.py <checkout of ItzGies/iDrive8-RideTube>` reads the fork's service with the renames applied and
prints what differs from `native/kn-tube-d` (Kino's own files left out). After the copy only `ytd.js` (16 lines:
names, version, the sound pick), `component.json`, `check.sh`, the unit and the test differ. A fork change to its
`sound.js` goes into `native/kn-kino-d/audio8/sound.js` and is copied to kn-tube-d (one file for both).

## Risks

- Both services playing at once (step 2 is for that).
- Two services on the car's SOME/IP at an iDrive 8's start (the reason the fork waits): kn-tube-d keeps the wait.
- YouTube changes: yt-dlp is updated on the car by the service (ytdlpTick), and fixes in the fork have to be taken
  here too (tube_diff.py).
- iDrive 7 with the fork's daemon flow is new on a car: its playback flow is RideTube's later one, the sound Kino's.
