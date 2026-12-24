<p align="center">
  <img src="docs/media/kino/hero.png" alt="Kino: movies, series and YouTube on your BMW's iDrive screen" width="100%">
</p>

<p align="center">
  <img alt="Version" src="https://img.shields.io/badge/Kino-0.11.0-ff6a3d?style=flat-square">
  <img alt="iDrive 7" src="https://img.shields.io/badge/iDrive_7-works-ff6a3d?style=flat-square">
  <img alt="iDrive 8" src="https://img.shields.io/badge/iDrive_8-in_testing-43d3c0?style=flat-square">
  <a href="https://github.com/robertnisipeanu/mgu-store"><img alt="MGU Store" src="https://img.shields.io/badge/install-MGU_Store-26304a?style=flat-square"></a>
  <a href="LICENSE"><img alt="License" src="https://img.shields.io/badge/license-GPL--3.0-26304a?style=flat-square"></a>
</p>

<p align="center">
  <b>Movies and series from Stremio addons, and YouTube, on the BMW iDrive head unit (MGU), played by the car itself.</b><br>
  An unofficial app that grew out of <a href="https://github.com/JustAnotherPU/ridetube">RideTube</a>, installed through the
  <a href="https://github.com/robertnisipeanu/mgu-store">MGU Store</a>.
</p>

<p align="center">
  <a href="#screens">Screens</a> ·
  <a href="#what-it-does">What it does</a> ·
  <a href="#install">Install</a> ·
  <a href="#stream-addons-you-need-a-direct-link-addon">Stream addons</a> ·
  <a href="#what-plays">What plays</a> ·
  <a href="#settings">Settings</a> ·
  <a href="#credits-and-license">Credits</a>
</p>

> [!IMPORTANT]
> **Movies and series need a stream addon that gives direct video links.** Out of the box Kino shows Cinemeta's
> catalogs (posters, episodes, search) but has nothing to play. See
> [Stream addons](#stream-addons-you-need-a-direct-link-addon). YouTube works without one.

> [!WARNING]
> **Experimental and unofficial.** Kino is not affiliated with BMW, Stremio, YouTube or RideTube's author. It speaks
> the public Stremio addon protocol; which addons you add, and what they link to, is your responsibility.
> By default the picture shows only while the car is parked. While driving the sound plays on through the car's
> speakers, and a sound-only view replaces the picture.

## Screens

<table>
  <tr>
    <td width="50%"><img src="docs/media/kino/movies.png" alt="Movies: a featured title and shelves"><br><sub><b>Movies</b> · a featured title, Continue watching, your addons' shelves</sub></td>
    <td width="50%"><img src="docs/media/kino/series.png" alt="Series"><br><sub><b>Series</b> · featured series and popular shelves</sub></td>
  </tr>
  <tr>
    <td><img src="docs/media/kino/seasons.png" alt="A series by season"><br><sub><b>A series</b> · Up next, season tabs, how many you've watched</sub></td>
    <td><img src="docs/media/kino/player.png" alt="The player"><br><sub><b>The player</b> · sound language, quality, subtitles, and when it ends</sub></td>
  </tr>
  <tr>
    <td><img src="docs/media/kino/paused.png" alt="The pause screen"><br><sub><b>Paused</b> · the title, time left and when it would end</sub></td>
    <td><img src="docs/media/kino/youtube.png" alt="YouTube mode"><br><sub><b>YouTube</b> · one tap in the top bar switches mode</sub></td>
  </tr>
  <tr>
    <td><img src="docs/media/kino/youtube-player.png" alt="The YouTube player"><br><sub><b>YouTube player</b> · with Sound only to save data</sub></td>
    <td><img src="docs/media/kino/sound-only.png" alt="Sound only"><br><sub><b>Sound only / driving</b> · big buttons, Up next</sub></td>
  </tr>
</table>

<sub>Screens drawn by the app's own renderer in the test setup, with placeholder artwork instead of real posters.</sub>

## What it does

### Movies & Series

- **Movies and Series** pages with a rotating featured title and your addons' shelves (Cinemeta's Popular and
  Featured built in).
- **Search** across every addon catalog that can search, movies and series together.
- **Library**: Continue watching (with time left), My series and Watched.
- **Series by season**: Up next, season tabs, watched episodes ticked. During the credits a **Next episode** button
  appears, and the next episode's stream is looked up ahead so it starts quickly.
- **Streams** from your stream addons, ranked for the car (see [What plays](#what-plays)). The player has **Quality**
  and **Audio** buttons that switch at the same second.
- **Subtitles** from a subtitles addon (OpenSubtitles v3 built in), in the car's language.
- **Movie sound**: *Steady* evens out quiet speech and loud scenes (on by default); *Dialogue* also makes voices clearer.
- **Trailer** on the featured movie or series, played on the YouTube side.
- **New episodes**: a series you caught up on tells you when a new episode is out, on start and at the top of Library.
- **Stremio sync**: link your Stremio account (a code you approve on your phone; Kino never sees your password).
  Continue watching follows you between the car and Stremio on your TV, phone or computer, and Kino uses your
  Stremio addons.
- **Skip intro**: during an episode's intro, a button (or the steering wheel's next) jumps past it. Kino reads an
  "Intro" chapter when the file has one, or learns the intro by comparing the sound with earlier episodes.

### YouTube

- Home, Subscriptions, Library (Watch later, History, Liked, Playlists), channels and search with every result as you scroll.
- Sign in with a code on your phone (YouTube's TV sign-in).
- **Sound only**: drops to low quality and shows the audio view, to save data on a phone hotspot.
- **Send from your phone**: Phone in the top bar shows a QR code; paste a YouTube link on the phone and it plays.
- The title in the instrument cluster on iDrive 7.

### In the car

- **Only one plays**: starting a movie stops YouTube and the other way round.
- **Continue** card on start, offering what you watched last.
- **Clock and "Ends at"** in your time zone (the head unit only knows UTC; pick a city in Settings).
- **Pause screen** with the title, time left and when it would end.
- **Short on time?** Library shows what fits in 15 minutes to an hour: what's left of things you started, next
  episodes, and titles or videos of that length.
- **Data meter**: the Settings card shows how much data Kino downloaded this month.
- **Steering wheel**: next/previous skips 10 s in a movie; during the credits, next plays the next episode.
- **Diagnostics** page in Settings (both services' status and last log lines), so a problem can be reported without SSH.
- **Driving**: the sound plays on and the picture comes back when you stop.
- **Eleven languages** for the app: English, Nederlands, Français, Deutsch, Español, Italiano, Português, Polski,
  Русский, 한국어, 中文.

Everything runs on the car, over its own internet connection (the Store's `mgu-uplink`).

## Install

The repository is an MGU Store **repo tree** (`mgu-repo.json`): the head unit builds the app itself against the BMW
SDK already on it, and installs the services from programs built by the `prebuilt` workflow (Actions tab).

### iDrive 7

1. MGU Store → Sources → Add source → `JustAnotherPU/mgu-apps` → Releases. It has `jap-node22`, the Node.js the
   services run on. Skip this if RideTube is installed.
2. Sources → Add source → `ItzGies/Kino` → **Branch** → `main`.
3. Store → **Kino** → Install. It brings `kn-kino-d`, `kn-tube-d` and `kn-ffmpeg`. Restart the head unit if the Store asks.
4. Open Kino. Movies, Series and YouTube work straight away. To play movies and series, add a direct-link stream
   addon ([below](#stream-addons-you-need-a-direct-link-addon)).

### iDrive 8 (in testing)

Kino's iDrive 8 version is its own app (`kn_kino8`: touch only, an on-screen keyboard) on the same services. Its
sound goes through BMW's media player the way [BeeMTube2](https://github.com/waliworld/iDrive8-RideTube) found on
G-series cars. Not yet confirmed on a car; please report what you see (Settings → Diagnostics).

1. Node.js 22 for iDrive 8: Sources → Add source → `waliworld/iDrive8-RideTube` → Releases. Skip this if BeeMTube2
   is installed.
2. Sources → Add source → `ItzGies/Kino` → **Branch** → `main`.
3. Store → **Kino** (the iDrive 8 one) → Install. Restart the head unit if the Store asks.

<details>
<summary><b>Requirements</b></summary>

- BMW with iDrive 7 (MGU, `ID7`) or iDrive 8 (MGU21, `ID8`), the [MGU Store](https://github.com/robertnisipeanu/mgu-store) installed.
- Internet through the Store's uplink (phone hotspot, Wi-Fi, LTE stick).
- From the Store's sources: `mgu-render` 0.6.11+, `mgu-deploy` 0.7.0, `mgu-python` 1.0.2, `mgu-inputgate` 1.0.0;
  from `JustAnotherPU/mgu-apps`: `jap-node22`. Kino adds `kn-ffmpeg` (a minimal FFmpeg 6.1.2, about 20 MB on `/var/opt`).

</details>

## Stream addons: you need a direct-link addon

Kino speaks the [Stremio addon protocol](https://github.com/Stremio/stremio-addon-sdk/blob/master/docs/protocol.md).

| Addon kind | Gives | Built in |
|---|---|---|
| Catalog / metadata (Cinemeta) | posters, descriptions, seasons and episodes, search | yes |
| Subtitles (OpenSubtitles v3) | SRT subtitles in the car's language | yes |
| **Stream** | the actual video links | **no: you add one** |

A stream addon only works in Kino when it answers with **direct `http(s)` links to video files**. Kino cannot play
torrents: a torrent engine on the head unit would write gigabytes to its flash and upload from the car's connection.

- ✅ **Works:** an addon set up with a debrid service (Real-Debrid, AllDebrid, Premiumize, TorBox, …), which turns
  each result into a direct link; or an addon for your own media server that hands out http(s) links.
- ❌ **Does not work:** an addon that only gives torrents/magnets, or only "watch on website" links.

**Quick test:** open `<addon>/stream/movie/tt0111161.json` in a browser. Streams with `"url": "https://..."` work in
Kino; streams with only `"infoHash"` do not.

**To add one:** on the car, Addons → Add an addon → scan the QR code with a phone on the car's hotspot → paste the
addon's `.../manifest.json` link (`stremio://` links work too). Addons are asked in the order shown; press one to move
it up, press it again to remove it.

## What plays

The head unit decodes video in hardware, and only H.264. Kino checks every file before it plays and moves on to the
next stream when one doesn't fit. In practice a **1080p or 720p WEB-DL x264** release plays; a **2160p, HDR, x265 or
REMUX** release is skipped, usually before anything is downloaded.

<details>
<summary><b>The full list</b></summary>

| | Plays | Does not play |
|---|---|---|
| Video codec | **H.264 / AVC** (x264) | HEVC / H.265 / x265, AV1, VP9, MPEG-2, VC-1 |
| Bit depth, colour | 8-bit 4:2:0 (High, Main, Baseline profiles) | 10-bit (Hi10P), 4:2:2 / 4:4:4, HDR10, HDR10+, Dolby Vision |
| Resolution | **up to 1080p**: 1080p, 720p, 576p, 480p, 360p | 1440p, 2160p / 4K, 3D (SBS) |
| Container | MKV, MP4 / MOV, MPEG-TS, AVI | HLS (`.m3u8`), DASH (`.mpd`), ISO / disc images, RAR |
| Sound | AAC, AC-3, E-AC-3, DTS, TrueHD, Opus, MP3, FLAC, Vorbis, PCM: turned into stereo AAC on the car | - |
| Subtitles | SRT and WebVTT from a subtitles addon | Subtitles inside the file (PGS, ASS) |
| Link | `http://` or `https://` to the file itself (redirects followed) | torrents / magnets (`infoHash`), "external" links that open a website |

**Which resolution:** the **Stream quality** setting. Auto takes 720p on Wi-Fi and 480p on phone data; you can force
1080p, 720p, 480p or 360p. Among the streams that fit, the one nearest to (and not above) that height wins, with
H.264 and WEB-DL/BluRay sources first. A 1080p episode needs a steady 5-10 Mbit/s.

**Sound language:** many addons put a stream's language in its label (flags such as 🇬🇧 🇫🇷, words such as FRENCH,
DUTCH, VFF, MULTi). The **Sound language** setting puts streams in that language first and, in a file with several
sound tracks, plays that track. Original prefers untagged and multi-language streams over dubs.

</details>

## Settings

Settings is the cog in the top bar: a card with both services' versions, the YouTube account, Diagnostics and the
full settings list.

| Setting | Values |
|---|---|
| Language | Auto (the car's) or one of eleven |
| Time zone | Off (default) or a city: turns on the clock and "Ends at" |
| Fill the screen | Off (black side bars) / on (crops the video) |
| Stream quality | Auto (720p on Wi-Fi, 480p on phone data), 1080p, 720p, 480p, 360p |
| Sound language | Original (default) or one of nine languages |
| Movie sound | As it is, Steady volume (default), Steady volume + dialogue boost |
| On start: offer to continue | On (default) / off |
| Repeat | Off (default) / on |
| Subtitles | On / off (in the car's language) |
| Video while driving | Off by default; only for passengers in a car coded for video in motion, at your own risk |
| Use the MGU Store's proxy | Off / on |
| Parked: pause when the 12 V battery is under | 60, 65 (default), 70 % or never |

## Known limits

- Tested on one iDrive 7 car. The iDrive 8 version is waiting for its first car test.
- The car's player only plays whole files, so a movie's sound is handed over in **rolls** of a few minutes. Each
  switch can be heard as a very short break (a few milliseconds on the test car).
- A seek far ahead starts the file again from there: a few seconds of buffering.
- The 6 minutes ahead go to flash when they don't fit the 256 MB memory budget (high bitrates), as in RideTube.
- Subtitles are matched by title, not by file hash, so they can be off for some releases.
- Stremio sync uses the same API as Stremio's own apps, which isn't officially documented: if Stremio changes it, the
  sync stops and the rest of Kino works on. Episodes you tick as watched in Stremio aren't read yet.
- Skip intro learns from the second episode you watch from its start; the first one gives it nothing to compare with.
- The data meter counts what Kino downloads, not the rest of the car's traffic, and goes by the head unit's clock.
- No downloads for movies and series yet.

## Kino and RideTube

Kino started as a fork of RideTube and still runs on its foundations: the app kit, the playback engine that feeds the
car's own media player, the GPU video decoder (ytdec) and the phone page. The movies and series side has since been
rewritten: the Stremio addon layer, a fetcher built on FFmpeg that plays MKV and MP4 with rolling sound, its own
screens and its own look. The YouTube mode is the RideTube service of
[ItzGies/iDrive8-RideTube](https://github.com/ItzGies/iDrive8-RideTube) under its own name (`kn-tube-d`), shown in
Kino's look.

Kino installs side by side with RideTube, under its own name and ids (`kn_kino`, `kn-kino-d`, `kn-tube-d`, `kn-ffmpeg`).

<details>
<summary><b>For developers</b></summary>

- [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md): building, the test setup, the CI workflow
- [docs/DESIGN.md](docs/DESIGN.md): the look and the screens
- [docs/YOUTUBE.md](docs/YOUTUBE.md): how the YouTube mode is put together
- [docs/IDRIVE8.md](docs/IDRIVE8.md): the iDrive 8 version
- [docs/HANDOFF.md](docs/HANDOFF.md): where things stand
- [CHANGELOG.md](CHANGELOG.md): every version

</details>

## Credits and license

GPL-3.0-or-later. Kino is built on **RideTube** by JustAnotherPU and its contributors (the app kit, the playback
engine, ytdec, the phone page): see the RideTube README and [THIRD_PARTY_LICENSES](THIRD_PARTY_LICENSES). The iDrive 8
parts and the YouTube service come from **[BeeMTube2](https://github.com/waliworld/iDrive8-RideTube)** by Waliworld,
through [ItzGies/iDrive8-RideTube](https://github.com/ItzGies/iDrive8-RideTube). RideTube's author asks that it not be
sold or bundled in a paid product; Kino keeps that wish.
