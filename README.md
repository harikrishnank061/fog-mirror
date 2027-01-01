# HK MIST

**An interactive fog mirror for the browser.** Turn on your camera, fog the glass with a mouth movement, a breath, or a tap, then draw and wipe through the mist. Built as a client-side creative coding experience.

[Try the live experience](https://fog-mirror-delta.vercel.app/)

## Features

- Mirrored camera feed with procedural fog, evaporation, and water droplets.
- Fog near a tracked mouth when it opens. Microphone breath can add fog independently. **Fog glass** and **Space** work even when sensing is unavailable.
- Mouse, touch, and hand pinch drawing; palm or fist wiping; colored markers.
- PNG capture, responsive controls, live sensing status, and in-app help.
- Camera and microphone are processed in the browser. The app does not upload media. MediaPipe code and models load from jsDelivr when tracking starts.

## Run locally

There is no package install or build step. Browsers restrict camera access on `file://` pages, so serve the folder locally:

```bash
python -m http.server 8000
```

Open [http://localhost:8000](http://localhost:8000), select **Enter the mirror**, and allow camera access. The microphone is optional. HTTPS is required outside localhost.

## Controls

| Input | Action |
| --- | --- |
| Open your mouth | Add a puff near your tracked mouth |
| Breathe near the microphone | Add fog from the breath signal |
| Tap or hold **Fog glass**, or press **Space** | Add fog manually |
| Drag on the glass | Erase fog or draw with the selected marker |
| Shift-drag or right-drag | Wipe a wider area |
| Pinch thumb and index finger | Draw with hand tracking |
| Swipe with an open palm or fist | Wipe with hand tracking |
| Select a swatch or press **P** | Change marker color or choose eraser |
| **Reset** or **C** | Reset fog, ink, and droplets |
| **Fade** or **E** | Toggle evaporation |
| **+ Drop** or **R** | Add a droplet |
| **Capture** or **S** | Save a PNG |
| **Help** | Show the control guide |
| **D** | Toggle diagnostics |
| **Exit** or **Esc** | Stop media tracks and leave the mirror |

## Architecture

```text
index.html                 Landing, stage, controls, status, help
styles.css                 Responsive visual system and stage layout
app.js                     Media lifecycle, sensing, interaction, canvas effects
assets/brand/hk-mark.png   Project brand mark supplied by HK
tests/uat.py               Browser acceptance checks with fake media devices
```

The app starts the camera on a button click. One canvas stores fog opacity and another stores colored ink. A blurred, tinted camera image is masked by the fog canvas, then composited over the sharp mirrored image. Drawing removes fog opacity or paints ink. Droplets clear narrow trails.

Face Mesh and Hands load in the background after the mirror opens. Face landmarks estimate lip opening relative to mouth width; an open transition adds an immediate puff. Web Audio estimates breath against a changing noise floor. Mouth, microphone, and manual controls work independently. Hand landmarks use the same mirrored cover mapping as the camera image. The pen and cursor move together toward each pinch sample on every rendered frame, with a brief grace period for missed detections. Tracking uses reduced camera frames and adapts its pace to rendering performance. If tracking or the CDN fails, manual fog and pointer drawing still work.

All rendering and sensing run in the browser. There is no backend, account, analytics, or media upload endpoint.

## Acceptance testing

Serve the app on port `8766`, install Playwright for Python, and run:

```bash
python -m http.server 8766
# In another terminal:
python -m pip install playwright
python tests/uat.py
node --check app.js
```

The test uses installed Chrome with fake camera and microphone devices. It checks desktop and mobile layouts, camera entry and exit, tap fog, reset, help, fade, droplets, a simulated mouth-open landmark event, pinch-to-stroke alignment, and manual use when the model CDN is blocked. A human device check is also useful because camera position, lighting, permissions, and room noise vary.

## Deployment

This static site is served from the repository root on Vercel, with no build command or environment variables. Pushes to `main` deploy through the connected Vercel project.

## Notes

- Face and hand tracking require the MediaPipe CDN. Their first load can take a moment.
- Mouth opening is a visual interaction. Microphone breath detection is heuristic and can respond to other airflow or noise.
- The app caps canvas pixel density and sends reduced frames to tracking to limit work on slower devices.
