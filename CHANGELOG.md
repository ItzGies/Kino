# Changelog

## To port

Changes made for one car that the other car still needs (see docs/HANDOFF.md). Remove a line once it is done.

- iDrive 8: everything up to Kino app 0.5.1 / kn-kino-d 0.1.8 (the iDrive 8 version does not exist yet). 0.1.8's
  picture helper is shared code; 0.5.1's known-ids cache is in the iDrive 7 app's model.

## 0.1.0 (Kino app 0.1.0, kn-kino-d 0.1.0, kn-ffmpeg 6.0.1)

First version, forked from RideTube (app 0.7.4, jap-ridetube-d 0.5.15; its history: docs/ridetube/CHANGELOG.md).

- Movies, Series, Library, My series and Addons on the rail; search across the addons' catalogs.
- Stremio addons: Cinemeta and OpenSubtitles v3 built in; more added from the phone page, ordered and removed on the car.
- Streams ranked for the car (H.264 up to the quality setting; HEVC, 4K, HDR, 10-bit, remux, torrents left out); a file
  the car cannot decode moves on to the next stream.
- kinofetch.py: one http(s) MKV/MP4 through FFmpeg into ytdec's index and Annex-B, the sound as AAC in rolling files
  for the car's MediaPlayer; resume, far seeks and dropped links handled.
- Up next for series episodes; subtitles from addons.
- Removed: the YouTube account, feeds, comments, Ask/Gemini, SponsorBlock, downloads, yt-dlp, the log relay.
- Not yet run on a car.

## kn-kino-d 0.1.1

- Addon requests follow https redirects: Cinemeta's Movies and Series catalogs answer with a redirect to its CDN, so
  those pages said the addons were not reachable while search worked.

## kn-kino-d 0.1.2

- FFmpeg reaches the internet through a small proxy inside the fetcher: names are looked up with the uplink's DNS
  servers (the head unit's own resolver answers no internet names) and the Store's proxy setting is honoured. Plays
  failed with "net: probe: <url>: Input/output error".
- A failed open now says more: FFmpeg's last two lines and the proxy's own reason.

## kn-kino-d 0.1.3

- The picture no longer breaks up into blocks: frames were checked for repeats by their display time, which drops
  every B-frame (shown earlier than the frame decoded before it). They are checked by their decoding time now. The
  tests use a movie with B-frames.

## kn-kino-d 0.1.4: faster starts

- Playback starts once 8 s of sound is in (was 30 s): a 1080p episode needs a few MB before it plays, not 20-30 MB.
- A link that redirects (a debrid "resolve" link) is followed once; FFmpeg's probe and the playback go straight to the
  file instead of resolving it twice.
- FFmpeg reads at most 2 MB to learn the streams (was 5 MB).
- A slow stream addon no longer holds the play: 1.5 s after the first addon answers with something playable.
- While an episode plays, the next one's streams are looked up, so Up next starts sooner.
- The player shows "Preparing" at once; the log says how long the addons, the link, the probe and the first sound took.

## Kino app 0.2.0: its own look, Next episode

- A look of its own: a blue-black night, a warm coral accent, teal focus, gold ratings; a new mark and rail icons
  (clapperboard, screen, bookmark); tiles with the rating in gold, a Series badge and a slimmer progress bar; shelf
  titles with a coral bar; rounded-square player controls round a coral Play.
- Movies and Series open on a featured title: its picture, the rating, and Play (or Episodes for a series).
- Next episode: from where an episode's credits start (a chapter named so, else the last 12 %, 3 min at most) a coral
  Next episode button shows over the picture, also while the controls are hidden, and in the driving view; a press
  plays the next episode at once.
- Episode lists count episodes; Series shows no YouTube channel row.
- kit/tools/preview_kino.js draws the screens to PNG files from a demo service.

## Kino app 0.2.1: tidier menus

- Settings has its own place at the bottom of the rail (a cog) and opens straight away; the Search page no longer has
  a Menu tile.
- The settings list is shorter: Repeat and Zoom are left to the player's buttons, and the labels say less.
- The player has no On phone button (it made a YouTube link); Subtitles sits at the top right.
- The car's own menu loses RideTube's Results, History, Library, Sign in, Health check and Send logs entries.
- RideTube's YouTube app tests are replaced by kit/tools/test_kino_ui.js, which CI now runs.

## Kino app 0.3.0, kn-kino-d 0.1.5: a look of its own, a quality list

- The left icon rail is gone. A top bar holds the Kino mark, the pages as words (the open one underlined in coral),
  and Search, Now playing and Settings at the right; the pages use the whole width.
- Movies and series show as tall posters (seven to a shelf); episodes and Continue watching keep wide pictures.
- Movies and Series open on the featured title over its own picture, spread across the top of the page and darkened
  so the text reads.
- The player's Quality opens a list of the heights this title's streams actually offer (Auto, 1080p, 720p...), with
  the one you set ticked and the one playing marked; a pick starts the video again at the same second. The button
  shows the height playing.
- kn-kino-d: posters (200x300, thumb.js --poster) from the addon or Stremio's image service; a `qualities` event with
  the heights the streams offer and the one playing.
- The software drawing path now honours clips (previews and the fallback without the GPU).

## Kino app 0.3.1: a new mark

- A new, minimal mark: a stem and a rounded diamond outline that read as a K, with a play mark inside the diamond (a
  nod to Stremio's diamond). Coral in the app's top bar and messages; white line art for the car's app tile icon
  (apps/kn_kino/icon.svg, icon.png).
- README: why Kino is now its own app rather than a RideTube variant.

## Kino app 0.4.0, kn-kino-d 0.1.6: sound language

- Streams' labels are read for their language (flags, names such as FRENCH or DUTCH, release tags such as VFF, ENG,
  MULTi). A new **Sound language** setting (Original, or a language) ranks them: the language asked first, multi-
  language files next, other dubs last; Original prefers untagged and multi-language streams.
- The player has an **Audio** button: it shows the language heard and lists the ones this title's streams and file
  offer; a pick plays the title again from the same second, on the same file when it has that track.
- kinofetch.py: a file's sound tracks are matched by language properly (dut/nld, ger/deu, spa, por and other
  three-letter tags never matched before), Original plays the file's default track, and the tracks are reported.

## Kino app 0.5.0, kn-kino-d 0.1.7: faster pages, one Library

- Library and My series are one page: Continue watching, My series (posters that open the episodes) and Watched.
  The top bar loses its My series entry; Movies loses its Library shelf (Continue watching already shows it).
- Movies and Series open at once: the service keeps the last shelves on disk and shows them straight away (also after
  a restart), then refreshes them in the background when they are older than 15 minutes.
- Series is asked for together with Movies at start, so its page is already filled when you open it.
- The first posters of the first shelves are fetched ahead, behind what the screen asks for; the picture cache holds
  320 pictures (was 150, too few once posters came), so posters are not fetched over and over.
- Resting on a tile for 0.7 s (was 1 s) looks its streams up ahead (this was not done for Kino before: a press now
  starts without that wait); on a series, its episodes. Nothing is resolved or downloaded ahead.
- The same addon request asked twice at once is sent once.

## Kino app 0.5.1, kn-kino-d 0.1.8: pictures without a process each

- kn-kino-d: posters and thumbnails go through one `thumb.js --serve` helper kept running, instead of a new Node.js
  process per picture (a few hundred milliseconds each on the head unit). It stops after a minute without work,
  starts again when the proxy setting changes, and the one-per-picture way is kept as a fallback. Several pictures
  are fetched at once through it.
- App: whether a picture is still wanted is checked against a set of the lists' ids worked out once per change, not
  the whole list rebuilt and searched for every waiting tile on every frame.

## kn-kino-d 0.1.9: the iDrive 7 sound in a module of its own

- The iDrive 7 sound (BMW's MediaPlayer over SOME/IP: the descriptions, connect, `playFile`, `setTime`, release) moved
  from `ytd.js` to `audio7.js`, unchanged, so the daemon can pick the car's sound at start once there is an iDrive 8
  one (docs/IDRIVE8.md). Nothing changes on the car; the tests pass as before.
- Other car: iDrive 8 needs it (it is the base of its sound module); nothing to port by hand.

## App 0.5.2: the kit can build Kino for iDrive 8 (step 2 of docs/IDRIVE8.md)

- The kit gains BeeMTube2's iDrive 8 support (Waliworld, MIT): `kit/id8/` (the entry module the head unit links
  against its oap-sdk, and its SDK shim), `kit/runtime/sdk.js` (the SDK through one module on both cars),
  `kit/runtime/keyboard.js` (the on-screen keyboard), the iDrive 8 paths of `display.js`, `mgu.js`, `renderd.js`,
  `sheet.js`, `signals.js`, `parked.js`, and `build.py --hmi ID8`, which makes a source package (`mgu-app.json`) the
  head unit builds. Taken as BeeMTube2's changes since its iDrive 8 work began, applied onto Kino's newer kit; three
  hunks by hand. Left out: its finger callbacks and drag-direction lock (they would change touch on iDrive 7).
- `app.json` has an `id8` entry: `kn_kino8`, its own Store id, not listed in `mgu-repo.json` yet (step 5).
- Tests: `test_keyboard.js`, `test_node8.js` (now Kino's service files too) and `test_mgu8.js` (Kino's iDrive 8
  package linked by the MGU Store's own linker, then opened in a stand-in head unit in every way the car may send its
  events: all pass). CI builds and tests both cars.
- iDrive 7: the package differs only in the kit's JavaScript (the screens, texts, pictures and manifest are as in
  0.5.1); `test_kino_ui.js` passes as before. To confirm on the car: it opens, draws, scrolls and plays as 0.5.1.
- Other car: this is the iDrive 8 work itself; the layout for its 2880 x 764 screen is step 3.

## kn-kino-d 0.1.10: the iDrive 8 sound (step 4 of docs/IDRIVE8.md); two races in the switch to the whole audio

- `audio8/`: BeeMTube2's iDrive 8 sound (Waliworld, GPL-3.0-or-later: jap-ridetube-d 8.0.0's `Audio` and its helpers,
  `sound.js`, `sdkread.js`) behind the daemon's interface (`audio8/index.js`), loaded only on a head unit with
  MainApp-21 (`/usr/lib/oap-mainapp21`; `MGU_KN_AUDIO=7|8` for the tests). A play first asks the way the G-series
  iDrive 8 kept (DynamicMediaPlayerTempMedia, BMW's item with the file's path, started by position, ms); the others
  stay behind "No sound?". Nothing is asked of the car until it has been up 150 s (BeeMTube2: a car's Store apps went
  missing otherwise). No head-up list on iDrive 8. A roll the player does not take is asked once more; a roll with no
  live connection (after a seek) is a play of its own. BeeMTube2's ALSA player is left off (not built; no car needs it).
- Kino's names in `sound.js` (two settings, their defaults BeeMTube2's): the car finds our app as `kn_kino…` and is
  given the name `Kino` with the audio focus. The iDrive 8 app's logging id is `KNB8`: it gives the playlist item's
  id the byte B8, as BeeMTube2's `RTB8` does on the car that played (and stays out of BMW's own `O`+hex ids).
- Both cars: the whole `audio.m4a` coming while a roll switched, or while the file restarted on a new connection (a
  roll after a seek), was noted and never switched to (the player ran past its roll and waited), or started a
  second switch on top of the restart. It now switches once the roll or the restart is done. Found on the iDrive 8
  stand-in, where a roll takes a moment; possible on a slow iDrive 7.
- Tests: `test_kino.js` with `KINO_CAR=8` (the whole end to end on a stand-in iDrive 8 set up as that car: rolls,
  the seek far ahead, sound language, the end) and BeeMTube2's `test/id8/test_sound.js` (35) and `test_sdkread.js`
  on `audio8/`: all pass, in CI too. iDrive 7 as before.
- Other car: iDrive 7 gets the race fixes (confirm a film plays to its end and a seek far ahead plays on).
## App 0.5.3: Kino's pages on iDrive 8's screen (step 3 of docs/IDRIVE8.md)

- The page is the kit's (`PAGE`: 1600 x 520, iDrive 8 2080 x 520), not a fixed 1600: on iDrive 8 the backdrop, the top
  bar (Search and Settings at the right edge) and the shelves use the whole 2880-wide area. Tiles a row come from the
  width: 7 posters or 4 pictures on iDrive 7 as before, 10 or 5 on iDrive 8.
- Typing (Search, Find a channel) on iDrive 8 opens the kit's on-screen keyboard (the HMI has no speller for apps
  there); iDrive 7 keeps the HMI's speller.
- The decoder's size on iDrive 8: a 16:9 frame as tall as the area (2880 x 764 is wider than ytdec's 2048), as
  BeeMTube2 asks there.
- Going back: Kino's top bar stays on every page (a tab always leads out; the player has Close), so the kit's own
  iDrive 8 back button is not needed.
- `kino_stage.js` with `KINO_HMI=ID8` runs the iDrive 8 build on a 2880 x 960 renderer (`preview_kino.js` writes its
  screens); `screenShot()` draws the whole screen with the HMI around it.
- iDrive 7: every tap target of Movies, Series, an episode list and the Library at the same place as in 0.5.2 (71
  compared); `test_kino_ui.js` passes. Nothing to see change there.

## kn-kino-d 0.1.11: iDrive 8, the car's sound from when the app opens, not 2.5 minutes after the start

- BeeMTube2 keeps away from the car's SOME/IP for 150 s after the head unit starts: a car's Store apps went missing
  at some starts when its service asked in the same seconds as the app manager and the Store's start step (its notes:
  not proven the cause). Kino now ends that wait when its app connects (the app manager has started, registered the
  apps and launched ours: that window is over), from 30 s after the start at the earliest; without the app, 150 s
  as before. The sound is made ready at that moment, so a play does not wait for it.
- Measured on the G-series iDrive 8 (22 Dec, the Store's logs): the app manager started at 12.8 s, the HMI was up at
  about 16 s and the Store's own app drew at about 37 s.
- Tests: `test/id8/test_settle.js` (no app: 150 s; the app at 60 s: at once; the app at 10 s: at 30 s; a unit up
  long ago: no wait) and `test_kino.js` with `KINO_CAR=8` now starts at 60 s with the 150 s rule (only the app's hello
  lets it play). The test starts the daemon as the service does (not awaited).
- Other car: none (iDrive 7 has no such wait).
## Kino for iDrive 8 in the Store (step 5 of docs/IDRIVE8.md)

- `mgu-repo.json` lists `kn_kino8`, the iDrive 8 app (`mguHmi: ["ID8"]`, needs kn-kino-d 0.1.11, mgu-render 0.6.11,
  mgu-deploy 0.7.16): a repo-tree source package in `apps/kn_kino8` (`mgu-app.json`, the entry module `src/boot.js`
  and the staged tree in `package/`), which the head unit links against an installed app's oap-sdk. It is made from
  `apps/kn_kino` by `build.py --hmi ID8` and `tools/stage_kino8.py`; the `prebuilt` workflow makes and commits it again
  when the app or the kit change. The committed folder links with the MGU Store's own linker (4 modules, no SDK asked
  for by name).
- kn-kino-d and kn-ffmpeg are offered on iDrive 8 too (`mguHmi: ["ID7", "ID8"]`): no file changes, so nothing is
  installed again on an iDrive 7.
- README: iDrive 8 install (jap-node22 from BeeMTube2's source for now).
- Other car: none (iDrive 7 unchanged).

## App 0.5.4, kn-kino-d 0.1.12: touch-ups (the player's mark, Kino's colours, recent searches, two-line titles, pictures held while a film plays)

### The player's mark

- The player (and the podcast view) drew a clapperboard in the HMI's home button corner on iDrive 7: RideTube put
  its Home tab's icon there, and Kino's first tab (Movies) has a clapperboard. It is Kino's mark now; a tap there
  still goes to the car's home screen.
- iDrive 8 has no HMI column at the left: the home and back stand-ins are no longer drawn there (they showed as a
  clapperboard over the player's own back button and a stray arrow).
- Other car: both (one change for each).

### Kino's colours in the kit's sheets

- The keyboard and Settings sheets took the kit's default theme (M Tricolour: a red highlight on near-black). The kit
  has a `kino` theme now (Kino's coral `#ff6a3d`, its night blue-greys), and an app names its theme in app.json
  (`"theme"`, passed to the runtime by build.py; a user's theme setting still goes first). Both cars.

### Recent searches on the iDrive 8 keyboard

- The last searches show as chips under the field; a press runs one. While driving the keyboard opens with its keys
  locked (grey, "Typing works only while parked") and the chips still work. iDrive 7 keeps the HMI's speller.

### Two-line poster titles

- A poster's title takes up to two lines (cut in the second), the rating and year under it; poster rows are 26 px
  taller for it. Both cars.

### Pictures held while a film plays (kn-kino-d 0.1.12)

- For the stutter seen on the iDrive 7 car without a loading sign: while a film plays (not paused) the pictures go one
  at a time instead of three at once, and the poster warm-up waits; the picture helper (`thumb.js --serve`, which
  decodes JPEGs in JavaScript) runs at nice 10 always, so ytdec and the fetcher go first. Whether this was the cause
  is still to be seen on the car (HANDOFF.md).
- Other car: both.

### A spinner while the stream catches up

- The daemon says when a play is waiting for the stream (its state's `buffering`); the app now keeps it and shows a
  coral arc going round: over the picture on a dark disc while the controls are hidden, round the pause button while
  they show (and in the windowed player). Both cars.

### Next episode and Up next

- Next episode on an episode with no credits mark or chapters (a sitcom, say) shows at 4% of the length from the end,
  at least 45 s and at most 90 s (was 2 to 6 minutes, which on a 22-minute episode came during the last scene).
- After a film ends nothing plays by itself: Up next only follows an episode, and only to an episode. (Films never had
  the Next episode button.) Both cars.

### Library touches

- Continue watching: a part-watched title shows "N min left" where the length was.
- A title watched to the end has a teal tick in its top right corner (episode lists, shelves).
- Movies and Series on their way show grey shapes where the featured title and the first shelf will be, instead of
  "Loading…".
- The featured title turns through the first shelf's top five every 8 s while the page is at its top and the
  featured title is not the focused one; the next one's picture is asked ahead. Both cars.
- Not done: "Ends at" in the player. The head unit's clock runs in UTC and Kino has no time zone to show local time.

## kn-tube-d 0.1.0: the YouTube service (step 1 of docs/YOUTUBE.md)

- ItzGies/iDrive8-RideTube's RideTube service (jap-ridetube-d 8.1.0: BeeMTube2 with the fuller search) is in
  `native/kn-tube-d`, with its AAC decoder `native/ytaud`, under its own name so it can sit beside a RideTube.
- iDrive 8: its own sound, kept whole (the class kn-kino-d's audio8 came from). iDrive 7: Kino's `audio7.js`, the
  MediaPlayer code played on the iDrive 7 car, behind `sound7.js` (the fork's class there still has RideTube 0.3.9's).
- The prebuilt workflow packs yt-dlp's pinned release for the car (ytdlp.pyz), builds ytaud, copies Kino's ytdec and
  runs the service's tests with both sound classes; listed in mgu-repo.json, needed by nothing yet (step 3 adds the
  app's YouTube mode). `tools/tube_diff.py` shows what the fork changed since the copy.

## Only one plays (step 2 of docs/YOUTUBE.md): kn-kino-d 0.1.13, kn-tube-d 0.1.1

- `handover.js` (the same file in both services, checked by the build): before either service gives the car a file,
  the other stops and lets go of the sound; a start's sweep of old connections leaves the other's alone. Each service
  has a private socket for this (`/run/<name>/peer.sock`), since the control socket takes only the app.
- kn-tube-d on iDrive 8: the start waits until the app has connected and the unit has been up 30 s, not 150 s
  (kn-kino-d's 0.1.11 rule).

## Kino 0.6.0: YouTube mode (step 3 of docs/YOUTUBE.md)

- A YouTube switch at the top right: the same pages on the YouTube service (kn-tube-d) - Home with the featured
  video, Subscriptions with your channels, Library (Watch later, History, Liked videos, Playlists), Search with the
  creators it found and more results as you scroll, a channel's every video, the TV sign-in. Movies & Series is one
  press back. Now playing shows while either plays and takes you to it.
- For YouTube the movie-only buttons are gone (Audio language, Next episode); Up next plays the next video of the list.
- Fixed (on main since 0.5.4): after a row of posters, wide tiles (Continue watching, episodes) were drawn as tall
  posters.
- The Store installs kn-tube-d 0.1.1 and kn-kino-d 0.1.13 with the app (both cars).

## kn-kino-d 0.1.14, kn-tube-d 0.1.2: the stuck picture

- 0.1.13 asked the other service to let go of the sound inside startAudio, which also runs on far seeks and at the
  roll from the first audio chunk to the full file. The wait it added there raced the roll: on the car the picture
  stuck on a frame (no player clock), a seek showed the frame but did not play on. Seen once on GitHub too (a test
  film stuck "buffering" at 5.5 s). Now the other service is asked once, at a play's start, together with the stop of
  what played before; seeks and the roll are as in 0.1.12. The tests check that a far seek does not ask again.

## Kino 0.6.1, kn-kino-d 0.1.15: Diagnostics

- Settings (top right) opens a Kino card first: both services (running, their versions), the YouTube account, Now
  playing, the app's version; buttons Sign in to / Sign out of YouTube, Diagnostics and Settings.
- Diagnostics: pages of text to read or photograph, no SSH needed - the app's line, then each service's own: the
  movie service (new `diag` answer) says what plays, when the car's player last ticked, whether the picture decoder
  runs, the sound connection, the hand-over, the decoder's and its own last log lines (tokens and ids removed as in a
  log report); the YouTube service its own page. Refresh asks both again.

## Kino 0.7.0: batch 1 of the design and comfort ideas

- A clock in the top bar and "Ends at 21:47" in the player: Settings > Time zone (off by default; the head unit's
  clock is UTC and its Node 8 has no zone data, so apps/kn_kino/tz.js has the zones and their summer-time rules for
  Europe, the US and Australia; kit/tools/test_tz.js checks the changes).
- On start: "Continue <title>" - the last thing left part-way in the last week, a movie or a YouTube video; one press
  plays it. Setting: On start: offer to continue what you watched last.
- Paused a while: a pause screen (the title, its line, the time left and when it would end) instead of a frozen frame
  with buttons; any touch brings the controls back.
- YouTube mode's accent is red (pages and sheets); Movies & Series keeps the coral.
- The featured picture's colour tints the page under the banner.

## Kino 0.8.0, kn-kino-d 0.1.16, kn-ffmpeg 6.1.3: batch 2

- Movie sound (Settings): As it is, Steady volume (default) or Steady volume + dialogue boost. kinofetch adds an audio
  filter where it already turns the film's sound into AAC (a compressor and a limiter with no lookahead; the boost
  adds a high-pass and a lift where voices are). kn-ffmpeg 6.1.3 is FFmpeg 6.1.2 with those four filters; an FFmpeg
  without them gives the sound as it is. YouTube is left as it is (YouTube levels its videos itself).
- Steering wheel in a film or an episode: a tap skips 10 s back or on (it used to start another title); where the
  Next episode button shows, next takes it; held, it seeks as before. YouTube keeps RideTube's next / previous video.
- YouTube: Sound only (the player's button where movies have Audio): the audio view, no picture decoded, the stream
  at 360p; Show the video brings it back.

## Kino 0.9.0, kn-tube-d 0.1.3: batch 3

- Series by season: Up next (the episode after the last one watched), the seasons as tabs with how many of each were
  watched, then the picked season's episodes; it opens at Up next's season. (A page row type `chips` for the tabs.)
- The next episode is looked up ahead once the Next episode button would show (the stream lookup is kept 10 min by
  the service), so it starts sooner. Not a download: the movie service has no downloads (YouTube's were left out of
  Kino); getting episodes onto the car on Wi-Fi beforehand needs that first.
- YouTube on iDrive 7: the instrument cluster and head-up display list the video playing (kn-kino-d's hudList, given
  to the player before each file). iDrive 8 is left as the fork plays it, until a car shows what its cluster lists.
- 0.9.1: the Sound only view says Sound only (it said "Podcast mode · driving" when parked).

## Kino 0.10.0, kn-kino-d 0.1.17, kn-tube-d 0.1.4: the small batch

- Trailer: a button beside Play on the featured movie or series, shown when the movie service finds a trailer
  (Cinemeta's trailerStreams / trailers: a YouTube id; `trailer` command, cap `trailer`) and the YouTube service runs;
  it plays in YouTube mode.
- New episodes: a series you had caught up on that has had an episode since (the last episode played here finished,
  the next one out after the day it was watched; `fresh` command, cap `fresh`). Offered on start once per episode,
  before Continue, and listed first in Library.
- Short on time?: chips on Library (15, 30, 45 min, 1 hour) open a page of what fits: what is left of things started,
  each series' next episode (`fresh`'s `next`), then titles or videos whose length fits, longest first. Episodes now
  carry the series' runtime ("22 min") as their length.
- YouTube: Phone in the top bar opens the phone page (on as it opens): paste a YouTube link on the phone and it plays.
- Data meter: both fetchers count the bytes they download (kinofetch.py in its bridge, ytfetch.py in its ranged
  reads; `{"ev":"bytes","n"}`), each service keeps the month's total in state/usage.json (usage.js, one file for
  both, CI compares) and answers `usage`; the Settings card shows "Data this month" (in place of Now playing) and
  Diagnostics a line per service.

## Kino 0.11.0, kn-kino-d 0.1.18, kn-ffmpeg 6.1.4: Stremio sync, Skip intro

- Stremio: link a Stremio account with its own "link a device" sign-in (a code and a QR code of link.stremio.com,
  approved on a phone; Kino never sees a password). The movie service (stremio.js) keeps the key in
  state/stremio.json and syncs when the app opens, every 10 minutes and 15 s after a play stops: the account's library
  (datastoreGet) is merged into positions.json - newer progress wins either way, items not watched in 180 days left
  out - and Kino's newer progress is sent back (datastorePut) on the account's own item, with _mtime = when it was
  watched; the watched-episodes field is never touched. The account's addons replace Kino's list (on by default; a
  button switches back). Commands stremio, stremio_link, stremio_cancel, stremio_unlink, stremio_sync,
  stremio_addons; event stremio; cap stremio. App: a Stremio page from the Settings card and the Addons page.
- Skip intro: a pill during an episode's intro that jumps to its end (and the steering wheel's next). From a chapter
  the file names so (intro, opening, title sequence...), else learned: kinofetch.py --fingerprint (episodes played from
  their start) measures 6 frequency bands every 0.1 s of the first 6 minutes in a branch of the same FFmpeg (nothing
  more downloaded; fp.bin, {"ev":"fp"}), intro.js finds the longest stretch that sounds alike in an earlier episode
  of the series (from 25 s, never silence, edges where it is alike frame by frame), kept in state/kino-intros.json;
  event intro, cap intro. Only ever pressed, never skipped by itself.
- kn-ffmpeg 6.1.4: the filters for that (asplit, bandpass, astats, ametadata, amerge, asetpts) and the pcm_s16le
  encoder for its null output. An older kn-ffmpeg just measures nothing.

## Kino 0.11.1, kn-kino-d 0.1.19: the Live sound test (the first step to Live TV, iDrive 7)

- Live TV will come from Stremio addons (`tv` / `channel` catalogs), iDrive 7 first; iDrive 8 is on hold. BMW's player
  takes whole files and a live channel has nothing ahead to fetch, so rolls would switch every 20 s or so.
- kinofetch.py's `LiveSound` is another way: one MP4 that says from the start it is 4 hours long, every AAC frame in a
  slot of 1024 bytes (the index is known before the sound is), filled a little ahead of playback; the rest is a hole.
- Diagnostics > Live sound test (`live_test`, cap `live_test`, livetest.js; parked only, not on iDrive 8): plays such a
  file for 160 s, filled 30, 20, 12 and 6 s ahead, and says whether the player took it, stalled or stopped, and how far
  ahead of its clock it reads (/proc/<pid>/fdinfo). No internet. A play, a stop or a second press ends it.
- Not yet run on a car. If the player does not take the file: short rolls instead, further behind the broadcast.
- Other car: nothing to port until Live TV itself works on iDrive 7.

## Kino 0.11.2, kn-kino-d 0.1.20: the Live sound test, second round

- The first round on the car (iDrive 7): the player took the 4 h file that is filled while it plays, its clock ran to the
  end with no stall, but it read 148 s (about 7 MB) ahead all the time and played silence where nothing was filled yet:
  only the first part was heard. The read-ahead looks like a number of bytes, not of seconds (this round shows which).
- So the test now plays 6 kinds of file with more bytes a second, 12 s each - AAC in slots of 4, 8, 16 and 32 kB, WAV at
  48 kHz / 16 bit and 96 kHz / 24 bit - and measures how far ahead of its clock the player reads each. Then the AAC and
  the WAV with the shortest read-ahead play 45 s, filled only that far and 4 s ahead, as a live channel would be.
- A file the player refuses is passed over. The files stay under 2 GB, so a live channel changes file every 20 min to 3 h.

## Kino 0.11.3, kn-kino-d 0.1.21: no film played since 0.11.0 (the stream addon was gone)

- The Stremio sync (0.11.0) replaced Kino's addon list with the account's, so a stream addon added in the car was lost
  unless the account had it too; turning the account's addons off did not bring it back. Now the account's addons come
  after Kino's own, are marked, and only those go again (addons off, unlinked, dropped by the account). A list that was
  already replaced cannot be restored: add the stream addon again on the Addons page.
- A title without a stream: the player shows an error that says why (no stream addon, no answer, nothing found, only
  torrents, nothing the car decodes); it stayed at "Preparing 0 %". An empty answer is not kept for 10 minutes any more,
  and without internet (just after the car's start) the addons are asked again twice.
- With the head unit's clock wrong the addon requests failed: kinofetch.py had no `request`.
- Diagnostics names the addons and which give streams.
- The Live sound test's second round on the car: the player reads about 8 to 9 MB ahead, a number of bytes. AAC in
  32 kB slots: 6.0 s ahead, filled 10 s ahead it played 45 s with no gap. Live TV uses that one.

## Kino 0.11.4, kn-kino-d 0.1.22, kn-tube-d 0.1.5: the phone page on iDrive 8

- On an iDrive 8 car the phone page did not start: "the control socket is open to every app". The services looked for
  the app as `kn_kino` (it is `kn_kino8` there), or not at all, so they never locked their socket to it. applock.js (the
  same file in both) tries the registry's uid: the app must come back through the locked socket within 20 s, else the
  socket is opened again and nothing is lost but the phone page. A proven uid is kept in state/app-uid8.json.
- Diagnostics: a "Phone page" line (whether it can start, the networks with an address).
- Addons page: Add an addon is there with the Stremio account's addons on too; the account's are marked and are only
  moved, Kino's own can be removed.
- The reasons for no stream are translated.

## Kino 0.11.5, kn-kino-d 0.1.23, kn-tube-d 0.1.6: the picture on iDrive 8

- iDrive 8: films and YouTube played with sound and "The picture needs the GPU renderer (mgu-render)" in the place of
  the picture, while the renderer drew the app's pages. The player looked for a renderer that speaks mgu-render/1; on
  iDrive 8 the kit speaks IterioDev's dialect with it, which has videos too. Tested against the kit's own renderer
  client (kit/tools/test_kino_video8.js), not yet seen on a car.
- iDrive 8: a play right after another could stay silent: the car was still closing the connection before and took the
  new focus back with it. The focus is asked for again then, at once.
- Posters that came as WebP (18 of the first 40 in Cinemeta's Popular movies) stayed empty: the picture helper read
  JPEG only. It reads both now (libwebp's decoder, vendor/webp-wasm).

## Kino 0.11.6, kn-kino-d 0.1.26: an episode stopped around Skip intro

- An episode played from its start could stop, the player then saying "Pick a video on Home or Search", often just
  after Skip intro. The service compares the episode's sound with earlier ones to learn where the intro is, and that
  code called a helper it was never given: an internal error, which stops what plays. It has it now, and an error in
  that code can no longer stop an episode.
- For the same reason no intro was ever learned from the sound (only files with named chapters had the button). It is
  now: from the second episode of a series that is played from its start.
- Tested through the whole service with two episodes that share their music (test_kino.js), for both cars.
- A film waiting for its next piece of sound could wait for ever: the fetcher makes that piece once it knows the place,
  and nothing told it while waiting. Seen in the tests on a slow machine (their clock is 10x); unlikely on a car, which
  fetches much further ahead.
- A film could stop for a moment (in the tests: for good) 7 s after its start: a second piece of sound that came
  together with the first was forgotten.

## Kino 0.11.7, kn-kino-d 0.1.28: Stremio stays linked, and the TV reaches the car

- The account was dropped by any error with "auth" or "session" in its text, and could be lost when the car's power went
  while its file was being written (at every sync). Now only Stremio's own "Session does not exist", said twice, signs
  the car out; the key's file is written only when the account changes, and is on the disk before it replaces the old one.
- A sync that fails is made again after 15 s, 30 s, 1, 2 and 5 minutes (it waited for the 10-minute one: a car that had
  no internet yet when Kino opened). Kino also syncs when it comes to the front and the last sync is a minute old.
- An episode finished on the TV: Stremio then waits at the next episode, at its first millisecond and often with no
  length. Kino left that out; it now shows in Continue watching.
- A film paused in the car and stopped hours later counted as watched at that moment, and won over what was watched on
  the TV since. It keeps the time it was really played.
- Times are compared by Stremio's clock (its answers' Date), so a car clock that is off no longer hides the TV's progress.
- Continue watching shows one episode per series, the one watched last, as Stremio does; of several episodes watched in
  the car only the last one is sent.
- On a fast link a film could stop at 7 s, waiting for sound that had already come: the second piece of sound was
  dropped when it came before the film had started. (0.1.26 fixed a rarer form of the same.)

## Kino 0.11.8, kn-kino-d 0.1.29: Stremio's watched episodes and profiles

- Episodes watched in Stremio are ticked in Kino's episode list, and count for Up next and "4 of 22 watched". One
  finished in the car is ticked in Stremio, which then waits at the next one. (state.watched, watched.js: checked against
  stremio-core's own example. A field that cannot be read is left as it is.)
- Profiles of a Stremio account (Stremio Supporters) each have their own library; Kino always read the account's own.
  The Stremio page lists them to pick from. One with a PIN cannot be opened yet.
- A play that never got going (under 10 s) no longer takes the place of the progress there was, here or in Stremio.
- Diagnostics: the Stremio line says for the newest titles of the account what became of them (taken, had it, the
  car's is newer ...).
- Still open: on the user's car an episode at 12 min left in Stremio showed no progress in Kino, right after a good
  sync. The profiles or the play that never got going would explain it; not confirmed.

## Node.js 22 in Kino's own source (31 December 2026)

- `jap-node22`, which both services need, is in this repository now (native/jap-node22), for iDrive 7 and iDrive 8. On
  iDrive 8 the Store could not install Kino without another app's source: mgu-apps' one is for iDrive 7 only. The same id
  and version as theirs, so it is not installed twice. Without its debug info and gzipped (GitHub takes no file over
  100 MB); the car unpacks it at the install and checks its sha256.
- kit/tools/test_requires.py: everything an app here requires must be here or in the Store's own sources, per iDrive.

## Kino 0.11.9: the same icon on iDrive 8

- iDrive 8 showed a drawn "KN" in the menu and the Store: the build looked for the icon under the iDrive 8 app's own id.
  It has Kino's icon now, the same file as iDrive 7. Nothing else changed.

## Development: faster CI, CLAUDE.md (31 December 2026)

- prebuilt.yml: the parts run side by side, and only those whose files changed since the last run that passed
  (tools/ci_plan.py). ytdec and FFmpeg are built, and committed, only when their own files change. Nothing changes on
  the car.
- CLAUDE.md: the layout, the rules, which test for what, and the release steps, for a new session.
