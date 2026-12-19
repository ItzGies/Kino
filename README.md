# Kino

**Movies and series from Stremio addons on the BMW iDrive 7 head unit (MGU), played by the car itself.**
An experimental, unofficial fork of [RideTube](https://github.com/JustAnotherPU/ridetube), installed through the
[MGU Store](https://github.com/robertnisipeanu/mgu-store).

> [!WARNING]
> **Experimental, unofficial, not yet run on a car.** Kino is not affiliated with Stremio, BMW or RideTube's author.
> It speaks the public Stremio addon protocol; which addons you add, and what they link to, is your responsibility.
> Use it safely: by default the picture shows only while the car is parked. While driving, the sound plays on through
> the car's speakers (a podcast view replaces the picture).

## What it does

| | |
|---|---|
| Movies | The movie catalogs of your addons as shelves (Cinemeta's Popular and Featured built in) |
| Series | The series catalogs; a series opens on its episodes, in order (specials last) |
| Search | Every addon catalog that can search, movies and series together |
| Library / My series | What you played on this car; the series you watch, to pick the next episode |
| Up next | The next episode starts after the countdown; the steering wheel's next button skips ahead |
| Streams | Asked from your stream addons, ranked for the car: H.264 up to the quality setting (1080p, 720p, 480p, 360p) |
| Subtitles | From a subtitles addon (OpenSubtitles v3 built in), in the car's language |
| Addons | A page on the car lists them (press: up one place; press again: remove). Add one by pasting its link on the phone page |
| Driving | The sound plays on; the picture comes back when you stop. "Video while driving" stays RideTube's opt-in (passengers, video-in-motion coding, a disclaimer) |

Everything runs on the car, over the car's own internet connection (the Store's `mgu-uplink`).

## What plays, what does not

The car decodes **H.264, 8-bit, up to 1080p** in hardware. Kino therefore plays **direct http(s) links** to MKV or MP4
files that hold H.264 video, with any common audio (AAC, AC-3, E-AC-3, DTS, Opus... are turned into AAC on the car).

- Left out before trying: HEVC/x265, AV1, VP9, 10-bit, HDR/Dolby Vision, 4K, remuxes, 3D.
- A file that turns out unplayable (its label lied) is skipped: the next stream is tried by itself.
- **Torrent streams (`infoHash`) are not played.** A torrent engine on the head unit would write gigabytes to its flash
  and use its upload. Stream addons that hand out direct links (for example a debrid service configured in Torrentio or
  similar) work.
- YouTube trailers and "external" links are ignored.

## Requirements

- BMW with iDrive 7 (MGU, `ID7`), root SSH, the [MGU Store](https://github.com/robertnisipeanu/mgu-store) installed.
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
4. Open Kino. Movies and Series show Cinemeta's catalogs at once. To play anything, add a stream addon: Addons ->
   Add an addon -> scan the QR code with a phone on the car's hotspot -> paste the addon's `.../manifest.json` link.

## Settings

| Setting | Values |
|---|---|
| Stream quality | Auto (720p on Wi-Fi, 480p on phone data), 1080p, 720p, 480p, 360p: the stream nearest under it wins |
| Subtitles | On / off (the car's language) |
| Video while driving | Off by default; RideTube's conditions and disclaimer apply unchanged |
| Fill the screen | Off (black bars) / on (cropped) |
| Parked: pause when the 12 V battery is under | 60, 65, 70 % or never |

## Known limits

- **Not yet tested on a car.** The fetcher, the daemon's audio rolls and the addon layer pass their tests on a computer
  against real FFmpeg and a simulated BMW MediaPlayer (`native/kn-kino-d/test/`). The car-side pieces (ytdec, the
  MediaPlayer link, the renderer) are RideTube's, unchanged except ytdec's file name.
- The car's player plays only whole files, and a movie's sound comes interleaved with its picture, so the sound is
  handed over in **rolls** of a few minutes: a new file every few minutes, switched at the clock. RideTube saw that
  such a switch "may be heard as a short break"; expect one each roll until it is measured and tuned (`rollSwitchMs`,
  `streamAheadMs` in `ytd.js`).
- A seek far ahead (or behind the last two minutes) starts the file again from there: a few seconds of buffering.
- The window ahead (6 min) goes to flash when it does not fit the 256 MB RAM budget (high bitrates), as RideTube does.
- Subtitles are matched by title, not by file hash: they can be off for some releases.
- The new screens' text is English in every language for now (translations welcome).

## Credits and license

GPL-3.0-or-later. Kino is built on RideTube by JustAnotherPU and its contributors (the app kit, the daemon's
playback engine, ytdec, the phone page): see the RideTube README and [THIRD_PARTY_LICENSES](THIRD_PARTY_LICENSES).
RideTube's author asks that it not be sold or bundled in a paid product; Kino keeps that wish.
