# Breath on Glass

A bathroom mirror powered by your webcam, with procedural fog and water effects.

- **Open your mouth and breathe** toward the microphone to create fog near your reflection.
- **Pinch** your thumb and index finger together and draw on the fog. Your face shows through wherever you draw.
- **Make a fist** and swipe to wipe a wide patch clear, like using your sleeve.

It's one file: `index.html`. There's no build step, no npm and no framework.

## Run it

Browsers only allow camera and microphone access on `https` or `localhost`. Double-clicking the file (`file://`) won't work. From this folder, run:

```bash
python3 -m http.server 8000
```

Then open <http://localhost:8000> and click the button. You need an internet connection the first time. The hand and face tracking code and models download from a CDN.

## Controls

| Input | What it does |
|---|---|
| Open your mouth and breathe at the mic | Fogs the glass near your mouth while your face is tracked |
| Hold **Space** | Fogs without breathing (good for silent demos) |
| Hold `fog` button | On-screen fogging without keyboard or mic |
| Mouse / Touch drag | Draw directly on the glass (`Shift + drag` or right-drag to wipe) |
| **P** or color swatches | Cycle between fog eraser and glowing marker colors |
| Pinch (thumb + index) | Draws on the fog (supports up to 2 hands simultaneously) |
| Open Palm or Fist swipe | Wipes/rubs a wide area clean (like wiping glass with your flat hand) |
| **E** or `evap` button | Toggles gradual, procedural mist fading |
| **R** or `drip` button | Spawns a gravity water droplet running down the glass |
| **C** or `reset` button | Restores the lightly misted starting mirror and clears marker ink |
| **S** or shutter button | Saves a PNG photo |
| **D** | Shows live readouts (mic, mouth, face tracking, fog trigger, hands, fps) |
| **Esc** or `back` button | Back to the start screen (turns camera and mic off) |
| `brush` slider | Sets the erase radius, 7 to 38 px |

## Privacy

Everything happens in your browser tab. No video frames, audio or data are sent anywhere. The only network traffic is downloading the MediaPipe code and model files.

## How it works, in simple terms

The screen is built from three layers, redrawn every frame:

1. **The camera**, flipped left to right so it acts like a real mirror.
2. **The fog map.** This is a hidden canvas that remembers only *how foggy each spot is*. You never see it directly. Breathing adds soft white blobs to it. Drawing and wiping *subtract* from it.
3. **The frost.** This is the camera picture again, but blurred, brightened and tinted white. The fog map decides where it shows. Where there's fog the frost is visible. Where you've wiped it away you see the sharp camera underneath.

Erasing never paints anything. It only removes fog, so the clear spots are your real face coming through.

### Sensing your breath

The microphone is listened to continuously and its loudness is measured. The app keeps a running estimate of background noise (the "floor") and uses a rough frequency balance to favor airflow over low pitched sounds. Automatic fog requires both a tracked open mouth and a breath signal above the noise floor. This is a heuristic, so microphone placement and room noise can affect it. Browser noise suppression is switched off because it can remove breath sounds. Hold **Space** or the on-screen `fog` button when the microphone is unavailable or a silent demo is needed.

### Sensing your hand

MediaPipe Hands reports 21 points on your hand each frame.

- **Pinch** is the thumb-to-fingertip distance divided by the size of your hand. That way it works the same near or far from the camera. Two thresholds (0.22 to start, 0.38 to stop) stop it flickering on and off.
- **Fist** means all four fingertips are curled closer to the wrist than their middle joints.
- Drawing needs your index finger straight when the pen goes down. This stops a fist, where the thumb rests on the index finger, from also counting as a pinch.
- The line is smoothed twice, so it looks like pen strokes rather than shaky tracking.
- Wiping lays down one soft clear stamp for every bit of distance your hand moves, not per frame. A fast hand and a slow hand therefore clear the same amount.

### Finding your mouth

MediaPipe Face Mesh runs every 3rd processed camera frame. It locates the lips and compares their opening with mouth width, so the signal adjusts to face distance. Separate opening and closing thresholds prevent flicker. The fog centre follows the mouth smoothly. If face tracking is lost for half a second, automatic fog stops and manual fog returns toward the middle of the screen.

### Fog and water effects

The mirror starts with a light mist. Breath adds expanding, soft plumes; evaporation fades the fog when no breath is being applied. Droplets follow animated paths and clear narrow trails. These are procedural visual effects, not a physical simulation. Their animation uses elapsed time so it runs at a similar speed across different frame rates.

## Technologies used

- **HTML, CSS and plain JavaScript.** One file, with strict mode on so mistakes show up as errors.
- **Canvas 2D.** `destination-out` erases fog, `destination-in` masks the frost, and `ctx.filter` blurs.
- **MediaPipe Hands** (`@mediapipe/hands@0.4.1675469240`) for hand landmarks.
- **MediaPipe Face Mesh** (`@mediapipe/face_mesh@0.4.1633559619`) for lip and face landmarks.
- **`getUserMedia`** for the camera and microphone.
- **Web Audio API** (`AnalyserNode`) for measuring breath loudness.
- **`requestAnimationFrame`** for the one loop that feeds MediaPipe and draws.

The MediaPipe versions are pinned on purpose. Unpinned versions pull a broken build.

## Troubleshooting

- **"Camera access was refused":** click the camera icon in the address bar, allow it, and press the button again.
- **Camera works but breathing does nothing:** open your mouth toward the camera, then press **D** and check `face`, `mouth`, `mic`, and `fog`. Hold **Space** as a fallback.
- **The screen fogs by itself:** check the `mouth` and `mic` readouts. A fan or other broadband noise may be interpreted as breath while your mouth is open.
- **Safari:** it works, but it doesn't support `ctx.filter`, so the blur uses a cheaper fallback and looks a bit softer.
