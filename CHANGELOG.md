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
