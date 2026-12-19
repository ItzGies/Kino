# Kino: research notes and design

## 1. What was there to build on

**MGU Store** (robertnisipeanu/mgu-store) installs components on the MGU over root SSH once, then from GitHub
sources: apps (`apps/`, Node 8 in BMW's OAP runtime) and tools (`native/`, systemd units run by `mgu-deploy`, with
`requires`, a `check`, rollback). It brings `mgu-render` (a GPU renderer apps draw through, with a **video layer**:
a player writes I420 frames to `/dev/shm/mgu-video-<name>` and the app places it, op 19), `mgu-python` (Python 3.12),
`mgu-uplink` (internet for the car) and an app-privacy layer.

**RideTube** (JustAnotherPU/ridetube) is a complete video player on that stack, and it already solved the hard parts:

| Piece | What it does |
|---|---|
| `apps/jap_ridetube` | The UI: rail, shelves of 16:9 tiles, player overlay, parked/driving logic, steering wheel keys, cluster/HUD "now playing", phone remote page |
| `jap-ridetube-d` (`ytd.js`, Node 8, root) | Control socket for the app; **audio through BMW's own MediaPlayer over SOME/IP** (`playFile`, `setTime`, ticks), so the sound is a real car source (volume knob, ducking for calls and navigation); the clock that paces the video |
| `ytdec` (C++, Intel Media SDK) | Hardware H.264/VP9 decode on the Apollo Lake GPU into the renderer's video file, paced by the audio clock |
| `ytfetch.py` | yt-dlp, then DASH → Annex-B + an index (MGYI) for ytdec, a RAM window, hole-punching |

So the video and audio paths on the car exist and are proven on a real X5 (G05). What is YouTube-specific is where
the media comes from (yt-dlp, separate audio and video DASH streams) and the browse pages (InnerTube).

**Stremio** is an open addon protocol over HTTP/JSON: an addon has a `manifest.json` (resources, types, id prefixes,
catalogs), then `/catalog/{type}/{id}[/{extra}].json`, `/meta/{type}/{id}.json` (a series' `videos`),
`/stream/{type}/{id}.json` and `/subtitles/{type}/{id}.json`. Cinemeta (`v3-cinemeta.strem.io`) gives IMDb-keyed
catalogs and metadata; stream addons answer with `url` (a direct link), `infoHash` (a torrent), `ytId` or
`externalUrl`, plus `behaviorHints` (filename, size, proxy headers).

## 2. The decision: fork RideTube, swap the source

A "Stremio for iDrive" needs exactly RideTube's car side plus a different front: catalogs instead of feeds, and a
**movie file** instead of YouTube's DASH pair. Writing a new player would redo SOME/IP audio, GPU decode, the clock,
the parked rules and the UI kit for nothing. Kino keeps all of that and changes:

1. **The browse source** (`kino.js`): Stremio addons answer the app's existing commands in the shapes the app already
   draws. Movies = `feed home`, Series = `feed subs`, a series = a playlist of episodes, Up next = `related`.
   Items keep 11-character ids (a hash of the Stremio id), so the app, the cache layout and `positions.json` work as
   they are.
2. **The fetcher** (`kinofetch.py` instead of `ytfetch.py`): one http(s) file in, ytdec's index + Annex-B and car
   audio out, through FFmpeg.
3. **Audio rolls** in the daemon: see 4.

## 3. Problems a movie file poses, and the answers

| Problem | Answer |
|---|---|
| Containers: MKV and MP4, both common | FFmpeg demuxes either from ranged HTTP (it reconnects on its own) and writes MPEG-TS to a pipe; the fetcher demuxes that (PAT/PMT/PES), so one parser handles every container |
| Video codec: the GPU path is H.264 (and VP9) only | Copy H.264 as is (`h264_mp4toannexb`); refuse HEVC/AV1/10-bit/>1080p before downloading (stream titles) and after probing (`unsupported:` → the next stream) |
| Audio codecs: AC-3, E-AC-3, DTS... the car's player may not take | Re-encode to AAC-LC 48 kHz stereo on the car (FFmpeg's native encoder: a few % of a core) |
| **The car's MediaPlayer plays only complete files**, and a movie's audio is interleaved with its video (no separate audio stream to fetch first, as RideTube does) | **Rolling audio**: the fetcher keeps the AAC frames and rewrites `audio.head.m4a` (by rename: the player keeps its old file) whenever playback nears the end of the last one; the daemon switches files at the clock (RideTube's head → full switch, repeated). Every file starts at 0 with silent AAC frames (6 bytes each) up to where real sound starts, so the player's clock is the movie's clock and seeks need no offset. `audio.m4a` once the file is fetched to its end |
| Where to seek | A seek inside what is fetched: as RideTube. Far ahead or before the roll's real sound: the file again from there (FFmpeg `-ss`), the player waits until the new roll holds the place |
| Bandwidth and flash | One read of the file, paced by playback (6 min ahead); hole-punched behind; RAM when it fits 256 MB, else flash, as RideTube |
| Torrents | Not played (flash wear, upload, CPU on the head unit); direct links only |
| Links with tokens (debrid) | The link reaches the fetcher on its stdin, never a file or the log; FFmpeg/ffprobe messages are redacted |
| HTTPS verification | FFmpeg runs with `-tls_verify 1` against mgu-python's CA bundle |
| Glibc 2.27 on the unit | `kn-ffmpeg`: a minimal FFmpeg 6.1.2 (LGPL parts, OpenSSL linked in, ~10 MB each) built on Ubuntu 18.04 by the `prebuilt` workflow; the fetcher tests run against it there |

## 4. Rolling audio in detail

```
fetcher (kinofetch.py)                          daemon (ytd.js + kino.js)                 car MediaPlayer
  ffmpeg -ss S -i URL -> TS -> video.h264 + index.bin  ------------------------------->  (ytdec reads them)
  AAC frames -> audio.raw
  30 s of sound in:  audio.head.m4a [0..S+30s]  -- audio_head{ms, from_ms} -->  play: playFile(head) ---> plays
  pos lines <------------------------------------------- feedPos(clock) <------------------ ticks
  pos >= last end - 90 s:  rewrite head [0..fetched] -- audio_head -->  onHeadMore: within 25 s of the
                                                                        playing file's end -> switchHead:
                                                                        playFile(head) + setTime(clock) ---> plays on
  EOF: audio.m4a [0..end] ------------------------------ audio_ready -->  switchToFull (RideTube's)
```

A roll keeps two minutes of real sound behind playback (quick seeks back) and silence before that. With the window
6 minutes ahead, a switch happens about every 4-5 minutes. If a roll is late (slow link), the player reaches the end
of its file, the daemon holds (buffering, as RideTube's head wait) and plays on when the next roll holds the place.

Tested on a computer (`test/test_kino.js`): a 100 s movie played at 10x through a simulated MediaPlayer switches
twice (`audio: roll at 22000 (file to 30016 -> 60032)`, then at 52039), takes `audio.m4a` at the end and ends; a
seek from the start to 80 s restarts the fetch at 78 s and plays on from the new roll.

## 5. Driving

The ask was "it should work while driving". Kino works while driving the way RideTube does: the app and the sound go
on (the MediaPlayer source, the volume knob, calls and navigation prompts duck it as any car audio), the picture is
replaced by a podcast view while the car moves, and comes back when it stops. RideTube's "Video while driving" setting
is kept unchanged: off by default, for a car coded for video in motion where only passengers see the screen, behind a
disclaimer, taking effect only once parked. Kino adds no way around that.

## 6. What to measure on the car first

1. `kn-ffmpeg`'s `check` and `kinofetch.py check` (FFmpeg runs, makes the silent frame).
2. `kinofetch.py probe <a direct link>` as root over SSH: playable or why not.
3. A play: the log's `audio: roll at ...` lines and whether the switch is heard; tune `rollSwitchMs` (25 s) and
   `streamAheadMs` (6 min: longer = fewer switches, more RAM/flash).
4. CPU while playing 1080p with AC-3 → AAC (`top`): ytdec ~15 %, FFmpeg's AAC encode expected a few %.
5. Whether the car's MediaPlayer accepts the m4a with a long silent prefix (it is a plain AAC-LC MP4 like RideTube's).
