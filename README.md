# Kino

**Movies and series from Stremio addons on the BMW iDrive 7 head unit (MGU), played by the car itself.**
An experimental, unofficial fork of [RideTube](https://github.com/JustAnotherPU/ridetube), installed through the
[MGU Store](https://github.com/robertnisipeanu/mgu-store).

> [!IMPORTANT]
> **Kino needs a stream addon that gives direct video links.** Out of the box it shows Cinemeta's catalogs (posters,
> episodes, search) but has nothing to play. See [Stream addons](#stream-addons-you-need-a-direct-link-addon).

> [!WARNING]
> **Experimental and unofficial.** Kino is not affiliated with Stremio, BMW or RideTube's author.
> It speaks the public Stremio addon protocol; which addons you add, and what they link to, is your responsibility.
> Use it safely: by default the picture shows only while the car is parked. While driving, the sound plays on through
> the car's speakers (a podcast view replaces the picture).

## Kino and RideTube

Kino started as a fork of RideTube, and it still runs on RideTube's foundations: the app kit, the playback engine that
feeds the car's own media player, the GPU video decoder (ytdec) and the phone page. Everything you see and use has
since been replaced or rewritten for movies and series: the Stremio addon layer, a new fetcher built on FFmpeg that
plays MKV and MP4 files with rolling sound, its own screens (top bar, posters, featured titles, a quality list, Next
episode during the credits), its own look and mark, and none of RideTube's YouTube features (no account, comments,
SponsorBlock or downloads).

We think it has moved far enough from the original that it deserves to be its own app rather than a RideTube
variant: it installs side by side with RideTube, under its own name and ids (`kn_kino`, `kn-kino-d`, `kn-ffmpeg`).
RideTube's code is used under its GPL-3.0 license and its author is credited below; all credit for that foundation
goes to them.

## What it does

| | |
|---|---|
| Movies | The movie catalogs of your addons as shelves (Cinemeta's Popular and Featured built in) |
| Series | The series catalogs; a series opens on its episodes, in order (specials last) |
| Search | Every addon catalog that can search, movies and series together |
| Library | One page: Continue watching, My series (the series you watch, to pick the next episode) and Watched |
| Next episode | During the credits a Next episode button shows; after the episode, the next one starts after a countdown |
| Streams | Asked from your stream addon(s), ranked for the car: H.264 up to the quality setting (see [What plays](#what-plays)) |
| Subtitles | From a subtitles addon (OpenSubtitles v3 built in), in the car's language |
| Addons | A page on the car lists them (press: up one place; press again: remove). Add one by pasting its link on the phone page |
| Driving | The sound plays on; the picture comes back when you stop. "Video while driving" stays RideTube's opt-in (passengers, video-in-motion coding, a disclaimer) |

Everything runs on the car, over the car's own internet connection (the Store's `mgu-uplink`).

## What plays

The head unit decodes video in hardware, and only H.264. Kino checks every file before it plays and moves on to the
next stream when one does not fit.

| | Plays | Does not play |
|---|---|---|
| Video codec | **H.264 / AVC** (x264) | HEVC / H.265 / x265, AV1, VP9, MPEG-2, VC-1 |
| Bit depth, colour | 8-bit 4:2:0 (High, Main, Baseline profiles) | 10-bit (Hi10P), 4:2:2 / 4:4:4, HDR10, HDR10+, Dolby Vision |
| Resolution | **up to 1080p** (1920 x 1080): 1080p, 720p, 576p, 480p, 360p | 1440p, 2160p / 4K, 3D (SBS) |
| Container | MKV, MP4 / MOV, MPEG-TS, AVI | HLS (`.m3u8`), DASH (`.mpd`), ISO / disc images, RAR |
| Sound | AAC, AC-3 (Dolby Digital), E-AC-3 (DD+), DTS, TrueHD, Opus, MP3, FLAC, Vorbis, PCM: turned into stereo AAC on the car | - |
| Subtitles | SRT and WebVTT from a subtitles addon | Subtitles inside the file (PGS, ASS) |
| Link | `http://` or `https://` to the file itself (redirects followed) | torrents / magnets (`infoHash`), YouTube, "external" links that open a website |

Which resolution Kino picks: the **Stream quality** setting. Auto takes 720p on Wi-Fi and 480p on phone data; you can
force 1080p, 720p, 480p or 360p. While a title plays, the player's **Quality** button lists only the heights its
streams offer and shows the one playing; a pick restarts at the same second. Among the streams that fit, the one nearest to (and not above) that height wins,
with H.264 and WEB-DL/BluRay sources first. A 1080p episode needs a steady connection of roughly 5-10 Mbit/s.

**Sound language.** Many stream addons say a stream's language in its label (flags such as 🇬🇧 🇫🇷, words such as
FRENCH, GERMAN, DUTCH, VFF, MULTi). Kino reads these. The **Sound language** setting (Original by default, or English,
Nederlands, Français, Deutsch, Español, Italiano, Português, Polski, Русский) puts streams in that language first and,
in a file with several sound tracks, plays that track; Original prefers untagged and multi-language streams over dubs
and plays the file's default track. While a title plays, the player's **Audio** button lists the languages its streams
and its file offer and switches at the same second (on the same file when it already has that track).

In practice, a **1080p or 720p WEB-DL x264** release plays; a **2160p, HDR, x265 or REMUX** release is skipped. Many
addons label their streams this way, so the unplayable ones are left out before anything is downloaded.

## Stream addons: you need a direct-link addon

Kino speaks the [Stremio addon protocol](https://github.com/Stremio/stremio-addon-sdk/blob/master/docs/protocol.md).
Addons have different jobs:

| Addon kind | Gives | Built in |
|---|---|---|
| Catalog / metadata (Cinemeta) | posters, descriptions, seasons and episodes, search | yes |
| Subtitles (OpenSubtitles v3) | SRT subtitles in the car's language | yes |
| **Stream** | the actual video links | **no: you add one** |

A stream addon only works in Kino when it answers with **direct `http(s)` links to video files**. Kino cannot play
torrent streams: a torrent engine on the head unit would write gigabytes to its flash and upload from the car's
connection. So:

- **Works:** an addon configured with a debrid service (Real-Debrid, AllDebrid, Premiumize, TorBox, ...), which turns
  each result into a direct link; or an addon for your own media server or files that hands out http(s) links.
- **Does not work:** an addon that only gives torrents/magnets (no debrid configured), or only "watch on website" links.

A quick test: open the addon's stream answer in a browser
(`<addon>/stream/movie/tt0111161.json`). If the streams have a `"url": "https://..."`, Kino can use them; if they only
have `"infoHash"`, it cannot.

To add one: on the car, Addons -> Add an addon -> scan the QR code with a phone on the car's hotspot -> paste the
addon's `.../manifest.json` link (an addon's configure page gives it; `stremio://` links work too). Addons are asked in
the order shown; press one to move it up, press it again to remove it. Which addons you use, and what they link to, is
your responsibility.

## Requirements

- BMW with iDrive 7 (MGU, `ID7`) or iDrive 8 (MGU21, `ID8`: in testing, see below), the
  [MGU Store](https://github.com/robertnisipeanu/mgu-store) installed.
- Internet through the Store's uplink (phone hotspot, Wi-Fi, LTE stick).
- From the Store's sources: `mgu-render` 0.6.11+, `mgu-deploy` 0.7.0, `mgu-python` 1.0.2, `mgu-inputgate` 1.0.0;
  from `JustAnotherPU/mgu-apps`: `jap-node22`. Kino adds `kn-ffmpeg` (a minimal FFmpeg 6.1.2, ~20 MB on `/var/opt`).

## Install

The repository is a Store **repo tree** (`mgu-repo.json`): the head unit builds the app itself, against the BMW SDK
already on it, and installs the two tools from programs committed by the `prebuilt` workflow (Actions tab).

1. In the MGU Store: Sources -> Add source -> `JustAnotherPU/mgu-apps` -> Releases (it has `jap-node22`, the Node.js
   the service runs on; skip if RideTube is installed).
2. Sources -> Add source -> `ItzGies/Kino` -> **Branch** -> `main`.
3. Store -> **Kino** -> Install. It brings `kn-kino-d` and `kn-ffmpeg`. Restart the head unit if the Store asks.
4. Open Kino. Movies and Series show Cinemeta's catalogs at once. To play anything, add a direct-link stream addon
   (see [above](#stream-addons-you-need-a-direct-link-addon)).

### iDrive 8 (in testing)

Kino's iDrive 8 version is its own app, **Kino** (`kn_kino8`, touch only, an on-screen keyboard), on the same
service. Its sound goes through BMW's dynamic media player the way BeeMTube2 found on a G-series; nothing of the car is
asked until Kino is open and the head unit has been up 30 s. Not yet confirmed on a car: please report what you see.

1. Node.js 22 for iDrive 8: Sources -> Add source -> `waliworld/iDrive8-RideTube` -> Releases (BeeMTube2's source
   lists `jap-node22` for iDrive 8; skip if BeeMTube2 is installed).
2. Sources -> Add source -> `ItzGies/Kino` -> **Branch** -> `main` (or the branch you are asked to test).
3. Store -> **Kino** (the iDrive 8 one) -> Install: it brings `kn-kino-d`, `kn-ffmpeg` and the GPU renderer. Restart the
   head unit if the Store asks.

## Settings

| Setting | Values |
|---|---|
| Language | Auto (the car's) or one of eleven |
| Stream quality | Auto (720p on Wi-Fi, 480p on phone data), 1080p, 720p, 480p, 360p: the stream nearest under it wins |
| Sound language | Original (default) or one of nine languages: streams labelled in it first, its track in the file |
| Subtitles | On / off (the car's language) |
| Video while driving | Off by default; only for passengers in a car coded for video in motion, at your own risk |
| Use the MGU Store's proxy | Off / on (the proxy set in the Store) |
| Parked: pause when the 12 V battery is under | 60, 65, 70 % or never |

Settings is the cog at the bottom of the rail. Repeat and Zoom are on the player itself.

## Known limits

- Tested on one iDrive 7 car: catalogs, search, playback and episodes back to back work. The car-side
  pieces (ytdec, the MediaPlayer link, the renderer) are RideTube's.
- The car's player plays only whole files, and a movie's sound comes interleaved with its picture, so the sound is
  handed over in **rolls** of a few minutes: a new file every few minutes, switched at the clock. Each switch can be heard as a very short break (a few milliseconds on the test car).
- A seek far ahead (or behind the last two minutes) starts the file again from there: a few seconds of buffering.
- The window ahead (6 min) goes to flash when it does not fit the 256 MB RAM budget (high bitrates), as RideTube does.
- Subtitles are matched by title, not by file hash: they can be off for some releases.

## Credits and license

GPL-3.0-or-later. Kino is built on RideTube by JustAnotherPU and its contributors (the app kit, the daemon's
playback engine, ytdec, the phone page): see the RideTube README and [THIRD_PARTY_LICENSES](THIRD_PARTY_LICENSES).
The iDrive 8 parts of the kit come from [BeeMTube2](https://github.com/waliworld/iDrive8-RideTube) by Waliworld.
RideTube's author asks that it not be sold or bundled in a paid product; Kino keeps that wish.
