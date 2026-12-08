# From the Other Room — page audio

A web AR companion for the artist's book *From the Other Room*. Point a camera at a spread and its sound scene plays. Turn the page and the sound fades and the next place begins.

| Spread | Target image | Audio |
|---|---|---|
| 01 Rice Fields at Dawn | `targets/ricefields.jpg` | `audio/ricefields.mp3` |
| 02 The Reservoir, Mississippi | `targets/reservoir.jpg` | `audio/reservoir.mp3` |
| 03 Ganesh Temple and Home, Flushing | `targets/ganeshtemple.jpg` | `audio/ganeshtemple.mp3` |

## How it works

- Open the link and the camera starts. Show a spread to the camera and its sound fades in; turn the page and it fades out and the next place begins.
- Each page remembers where its sound was. Coming back to a page resumes it from there (a second and a half earlier, so nothing is lost in the fade).
- Turning the page crossfades: the new place rises over 3 s while the last one eases away over 2.5 s, on smooth equal-power curves. If a page comes back while it is still fading out, it rises again in place.
- Each scene is a one-minute loop with its signature moments in the first 15 seconds. It eases down gently (about 8 dB) into each loop point and back up, so a repeat never feels like a restart. Playback is about 3 dB below full volume.
- Tap the screen once to turn sound on (phones block web audio until the first tap).
- The button in the top-right corner switches between cameras: front and back (and other lenses) on a phone, built-in or external on a laptop.
- Recognition uses [MindAR](https://github.com/hiukim/mind-ar-js)'s image detector on its own, without 3D tracking, so pages are recognised at an angle (top or bottom tilted away, from either side), rotated or upside down, close up, in warm or dim light, and with the pop-up sofa at the fold. If nothing is found, it also tries a mirrored copy of the frame, for webcams that flip the picture.
- `targets/spreads.mind` holds 9 images: each full spread plus its left and right page, so one page in view is enough.
- A page has to be recognised twice in a row before its sound starts, and can drop out of view for 1.5 s before the sound fades.
- Everything is self-hosted (MindAR 1.2.5 in `vendor/`), so it works without any CDN.

## Using it

1. Open the GitHub Pages link on your phone (the camera needs https): https://dhruvkorasala100.github.io/from-the-other-room-FINAL/
2. Turn the ringer on and the volume up, allow the camera, and tap the screen once.
3. Show a spread to the camera.

## Running it locally

```
python3 -m http.server 8000
```

Then open http://localhost:8000. A phone needs https, so test on the Pages link.

## Changing a target

Replace the images in `targets/` (the spread at 1200 × 600 and its two pages at 800 × 800, straight-on), then run `python tools/compile.py` to rebuild `targets/spreads.mind`.

Sounds: field recordings from Pixabay (Pixabay Content License), plus the artist's own recordings.
