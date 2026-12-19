# Changelog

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
