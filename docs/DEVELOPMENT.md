# Developer notes (Kino)

Kino is a fork of RideTube: [DESIGN.md](DESIGN.md) says what changed and why. [HANDOFF.md](HANDOFF.md) has what was learned on the car, the decisions behind the app and the plan for iDrive 8. Before a release, set `REPO` in
`tools/release.py` to your fork, `BUILT` in `native/kn-kino-d/ytd.js` to the release day, and pin `kn-ffmpeg`.

Paths and commands below are from the repository root.

## Layout

| Path | |
|---|---|
| `apps/kn_kino` | the app (Node 8, the iDrive's own app runtime) |
| `kit/` | the idrive7-apps app kit, trimmed to the modules RideTube uses |
| `native/kn-kino-d` | the service on the car: `ytd.js` (RideTube's player), `kino.js` (Stremio addons, audio rolls), `kinofetch.py` (the fetcher), thumbnails |
| `native/kn-ffmpeg` | the static FFmpeg the fetcher runs |
| `native/ytdec` | the H.264 decoder that draws into the renderer's video layer |
| `native/mgu-render-id7-touch` | Full-width touch, the optional Store tool that gives apps the screen's left edge |
| `tools/release.py` | lays out the Store catalog (`catalog.json` and its assets) |

## Installing from GitHub (repo tree)

`mgu-repo.json` lists the app (built on the head unit by `kit/tools/build.py`) and the two tools. Their programs
(`native/kn-kino-d/prebuilt/ytdec`, `native/kn-ffmpeg/prebuilt/ffmpeg`, `ffprobe`) are committed by
`.github/workflows/prebuilt.yml`, which builds them on Ubuntu 18.04 and runs the tests first. Run it once from the
Actions tab after the first push; it runs again by itself when their sources change on `main`.

`kit/tools/test_kino_ui.js` tests the built app on the stubbed head unit against `kino_stage.js`'s demo service (the
rail, the featured title, a series opening on its episodes, Settings, Addons, Next episode); CI builds the app with a
stand-in `oap-sdk` to run it. RideTube's YouTube app suite is gone.

## Build and test on a computer

```sh
node kit/tools/test_runtime.js && node kit/tools/test_life.js && node kit/tools/test_parked.js \
  && node kit/tools/test_qr.js
(cd native/kn-kino-d && python3 -I test/test_kinofetch.py && node test/test_kino.js && node test/test_proxy.js)
(cd native/ytdec && make test && make target)     # make target needs Docker
tools/check_node8.sh     # the car runs ytd.js and the app on Node 8: node --check in the node:8 image (Docker)
```

A release needs an `oap-sdk` folder extracted from a BMW app you own (`node kit/tools/extract_sdk.js
<javascript/app.js of a BMW app>`; never commit it), then:

```sh
python3 kit/tools/build.py kn_kino && node kit/tools/test_kino_ui.js
export MGU_STORE=<a clone of the MGU Store>
(cd native/kn-kino-d && ./build.sh)
sh native/kn-ffmpeg/build-ffmpeg.sh native/kn-ffmpeg/prebuilt   # on Ubuntu 18.04 for the car (the prebuilt workflow does it)      # jap-node22 is built in github.com/JustAnotherPU/mgu-apps
python3 tools/release.py      # dist/release/ (with mgu-apps' jap-node22, sha256-pinned): upload every file to a GitHub release tagged "catalog"
```

The tests need Node 18 or newer, Python 3 and ffmpeg/ffprobe (with libx264, to make the test movie).

## Translations

The app's menus come in the languages listed in the [README](../README.md). To add one:

1. Copy `kit/runtime/locales/fr.json` to `kit/runtime/locales/<code>.json`, where `<code>` is the two-letter
   language code (`sv` for Swedish, `pl` for Polish). Keep the keys, which are the English text, and translate
   the values.
2. Keep every `{placeholder}` as it is. A key with `|` in it is a plural: write the singular and the plural form,
   separated by `|`.
3. Keep the rail names (Home, Subs, Later, Playlists, History) short: each has about 90 pixels.
4. Add the language to the Language setting in `apps/kn_kino/app.json`: its code and its own name
   (`["sv", "Svenska"]`).
5. Run `node kit/tools/test_runtime.js`. It checks that every string has a row, that the placeholders match and
   that the fonts have every letter.

Auto and the car's menu for RideTube pick up the new language by themselves. A language that needs more than
two plural forms, or letters outside the Latin fonts, takes a little more work in the code: say so in the pull
request and I will help.
