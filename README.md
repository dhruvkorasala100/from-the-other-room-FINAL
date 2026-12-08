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
- Turning the page is a calm handover: the old place drifts down over 3 s, and 1.2 s in, once it is quieter, the new place begins rising softly over 2.5 s. Fades follow perceived loudness and ease in and out at both ends. If the same page only drops out for a moment, it just dips and comes back.
- Each scene is a one-minute loop with its signature moments in the first 15 seconds. At the end of each minute it fades almost to silence and rises again, like a breath, so you can hear it begin anew. Playback is about 3 dB below full volume.
- Tap the screen once to turn sound on (phones block web audio until the first tap).
- The button in the top-right corner switches between cameras: front and back (and other lenses) on a phone, built-in or external on a laptop.
- Recognition uses [MindAR](https://github.com/hiukim/mind-ar-js)'s image detector on its own, without 3D tracking.
- `targets/spreads.mind` holds 30 images: each spread and its left and right page from the digital artwork and from photos of the printed book (`*_print*.jpg`), plus each printed spread seen steeply from the left, from the right, tilted back and tipped forward (`*_print_side_*`, `*_print_tilt_back`, `*_print_tilt_forward`).
- Lighting correction (`lighting.js`): each camera frame can also be looked at with its brightness and contrast evened out, or evened out patch by patch (for glare spots and shadows). The app tries the way that worked last, plus one other way per check, so every check stays quick.
- Mirrored webcams: if pages keep turning up only in a mirrored view, the app un-flips every frame from then on.
- Zoomed windows: when the pop-up sofa and glare leave only the outer corners of a spread visible, magnified left and right windows of the frame let the corners be recognised.
- The sofa: it is the same on every page, so it never starts a page, but leaning in close to it keeps the current place playing (up to 20 s without the page itself being recognised).
- Tested on 768 views (192 without the sofa, and 192 each with a full-size, 75% and higher-placed sofa at the fold) with no wrong pages; everything passes except when the sofa fills the whole camera view, which the sofa hold covers. Conditions: tilts up to about 65 degrees in every direction, rotated and upside down, near and far, one page or a corner, very dark, overexposed, warm and cool lamplight, glare, hand shadow, fog, grain, blur, mirrored, and with the pop-up sofa at the fold.
- A page starts its sound once it is recognised in 2 of the last 4 camera checks (so softer pages that are recognised only now and then still start), and can drop out of view for 1.5 s before the sound fades.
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
