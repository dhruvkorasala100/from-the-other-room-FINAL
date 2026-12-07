# From the Other Room — page audio

A web AR companion for the artist's book *From the Other Room*. Point a phone at a spread and its sound scene plays. Turn the page and the sound fades and the next place begins.

| Spread | Target image | Audio |
|---|---|---|
| 01 Rice Fields at Dawn | `targets/ricefields.jpg` | `audio/ricefields.mp3` |
| 02 The Reservoir, Mississippi | `targets/reservoir.jpg` | `audio/reservoir.mp3` |
| 03 Ganesh Temple and Home, Flushing | `targets/ganeshtemple.jpg` | `audio/ganeshtemple.mp3` |

## How it works

- [MindAR](https://github.com/hiukim/mind-ar-js) image tracking recognises each spread from `targets/spreads.mind`.
- When a spread is found its 30-second scene fades in from the beginning and loops while the page stays open.
- When the page leaves view, the sound waits 1.2 s (so a shaky hand doesn't cut it), then fades out over 1.5 s. Coming back to the page restarts its scene.
- The small buttons at the bottom play a scene by hand, as a backup if tracking struggles in the room.
- Everything is self-hosted (MindAR 1.2.5, three.js 0.160 in `vendor/`), so it works without any CDN.

## Using it

1. Open the GitHub Pages link on your phone (the camera needs https).
2. Turn your ringer on and the volume up, then tap **Begin** and allow the camera.
3. Hold the phone so the whole spread is in view. Landscape works best.

## Running it locally

```
python3 -m http.server 8000
```

Then open http://localhost:8000. A phone needs https, so test on the Pages link.

## Changing a target

Replace the image in `targets/` (about 1200 × 600, straight-on), then run `python tools/compile.py` to rebuild `targets/spreads.mind`.

Sounds: field recordings from Pixabay (Pixabay Content License), plus the artist's own recordings.
