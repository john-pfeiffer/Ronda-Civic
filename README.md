# Ronda Civic

An interactive photo of Jordan, Lieu and Cannon. Open `index.html` through any web server.

| Do this | And this happens |
|---|---|
| Move the mouse, or tap / drag a finger | Their eyes follow you |
| Shake it back and forth fast | They go cross-eyed |
| Draw circles | The photo spins with you and stays where you stop |
| Scroll, pinch, or press `+` / `-` | Their irises grow or shrink; past the point where the iris fills the eye, the whole eye grows |
| Click or tap an eye | It goes black |
| Black out all six | The screen shudders and fades, the video plays, `DSCF1479` flashes, then it turns into a photocopy with the logo and the Spotify / Apple Music links on tape |

`0` puts the zoom and rotation back.

## Run it locally

```bash
python3 -m http.server 8000
```

Then open `http://localhost:8000/`. It has to be served (opening the file directly will not load the images).

## Putting it on Vercel

Import the repository and leave the settings alone (framework preset: Other, no build command, no output directory). It is a plain static site. `.vercelignore` keeps the large original files out of the deployment, so only the page and `assets/` go live.

## Things to change

- **Album links:** the `CONFIG` block at the top of `main.js`. The two links currently open a search for the band on each service; replace them with the album's own pages.
- **How far the zoom goes, how big the eyes get:** the constants just under `CONFIG`.

## Files

- `index.html`, `style.css`, `main.js`: the page.
- `assets/`: web-sized files the page loads. Generated; do not edit by hand.
- `tools/build_assets.py`: makes `assets/` from the originals in this folder (the photo, the three iris images, the logo, the tape scan, `DSCF1479.jpeg`, `IMG_7321.mov`). It also holds the hand-traced outline of each eye.

To rebuild after changing an original:

```bash
pip install pillow numpy scipy
```

```bash
python3 tools/build_assets.py
```

The video step needs `ffmpeg`. The `.mov` is HEVC, which most browsers will not play, so the page uses an H.264 copy.
