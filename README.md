# ISS live view

A single-page, real-time 3D view looking down on the International Space Station as it orbits Earth. Everything on screen is driven by live data: the station's position, the clouds below it, day and night, the aurora, and the weather under the station.

Open `index.html` in a desktop browser (Chrome, Edge, Safari or Firefox) with an internet connection. It is a single self-contained file (about 13 MB, because the NASA station model is built in); no server is needed, and all data is fetched directly from the sources below.

## Rendering

- Linear HDR pipeline (three.js r187, WebGL 2): half-float render target with 4× MSAA, bloom on the brightest highlights (sun glint, city lights), AgX tone mapping.
- Physically based atmosphere: single scattering with Rayleigh, Mie and ozone, computed per pixel. It gives the blue haze over the ground, the glowing limb, and the reddened sunlight near the terminator.
- NASA's ISS model (NASA-3D-Resources, IGOAL) with PBR materials and self-shadowing. Its solar-array joints (alpha) and gimbals (beta) turn the wings to face the sun. Earthshine and a reflection environment light it from below.
- A floating origin keeps the station in metre-scale precision at true size. The logarithmic depth buffer is rescaled so surfaces a millimetre apart don't flicker.
- Detailed Cupola interior: the 80 cm top window and six trapezoidal side windows with bolted frames and seals, glass that tints the view and reflects the interior, shutter cranks, handrails, window labels, the Robotic Workstation (two laptops, control panel, hand controllers), a tethered camera, cables, stowage and LED lamps. Sunlight falls through the windows in sharp patches. On the night side the view brightens, the way your eyes adjust.
- **Quality** button (Low / Medium / High) sets resolution, bloom, shadow resolution and atmosphere sample counts. The choice is remembered.

## Building from source

The editable source is in `src/` (`src/main.js`, `src/index.html`, `src/assets/iss.glb`).

```
npm install
npm run build     # writes dist/index.html and copies it to ./index.html
npm run dev       # live-reload development server
```

`tools/prepare-model.mjs` rebuilds `src/assets/iss.glb` from NASA's full model (96 MB) with gltf-transform. It converts the model to metres in the station frame, drops handrail and detail parts, compresses textures to 512 px WebP, and applies meshopt compression.

## Features

- **Live orbit:** SGP4 propagation of the latest NORAD two-line elements, with the ground track for the past 50 and next 95 minutes, altitude, speed and countdown to the next orbital sunrise or sunset.
- **Smooth clouds:** cloud images are upsampled with a bicubic filter. When you're close, swirled fractal detail at about 2–15 km roughens the cloud edges so they look natural rather than blocky; cloud cores and clear sky are left as observed.
- **Live Earth:** geostationary infrared clouds (GOES-East, GOES-West, Himawari-9, about 25–35 minutes old) and daytime true-colour clouds from GOES GeoColor over the Americas and Pacific. Europe, Africa and India use the day's VIIRS satellite pass.
- **Sharp patch around the station:** high-resolution imagery loads around the station and follows it, down to about 300 m per pixel. Terrain comes from Esri World Imagery or NASA Blue Marble.
- **Day and night:** a real-time terminator with twilight colours, sun glint, city lights, airglow on the limb, and moonlight from the Moon's actual position and phase. The Moon itself appears in the sky at true size and distance.
- **Aurora:** NOAA's 30-minute OVATION aurora forecast, drawn as glowing layers 100–260 km above the night side.
- **Lightning (simulated):** flashes appear only inside the coldest live storm tops. The storms are real, but the flash timing is invented.
- **Weather below:** current conditions under the station, from Open-Meteo.
- **Next stop:** the next major city or landmark along the station's path, with a countdown, which side it passes on, and day or night there.
- **Station model:** a 3D ISS whose solar arrays track the sun. It can be shown at true scale (×1) or enlarged up to ×50,000.
- **Immersion mode (world tour):** press **I** to hide all panels and lines and go full screen. Press **I** or **Esc** to leave. Immersion mode works as an automatic tour:
  - It plays the Synth drift channel, and puts back your previous music when you leave.
  - Between stops it rotates through three cameras, all at true scale:
    - **Orbit cam:** a 3/4 view looking down from 5–10 miles away, slowly circling the station (45 s).
    - **Overhead cam:** straight down from 5–10 miles above, held steady with the direction of travel at the top of the screen (35 s).
    - **Cupola cam:** inside the station's seven-window observation dome, built at true scale. The view looks down through the 80 cm center window and out through the six side windows to the curved horizon, with slow head movement that you can steer by dragging. If a stop comes up while you're in the Cupola, the view turns toward it so you watch the scan through the windows (50 s).
    - **Flyby cam:** fixed points in space 5–10 miles off the station's path, alternating just above and just below it. The station streaks past at 17,000 mph while a telephoto lens tracks and zooms (about 38 s, three passes).
  - In immersion, two extra-sharp Esri patches load. One is about 10° across at about 300–350 m per pixel, following the station. The other is a city zoom of about 1.2° at about 30–40 m per pixel, around each scanned stop. Over these patches, VIIRS imagery contributes only its clouds, so the sharp ground shows through clear sky.
  - As a city or landmark approaches, the camera swings round to keep it in frame behind the station. A sci-fi scanner then locks on, showing a radar sweep on the ground and a typed-out readout of coordinates, range, closest approach, live surface weather and solar time.
- **Music:** press **M** to play or pause. There are three channels:
  - Holst's *The Planets*, *The Blue Danube* and *Clair de Lune*, performed by US military bands (public domain).
  - A generative synth composed live in the browser.
  - A generated drone with Cassini recordings of Saturn's radio emissions.
- **Units:** metric or imperial.

## Controls

| Input | Action |
| --- | --- |
| Drag | Tilt and rotate the camera around the station |
| Scroll or pinch | Camera height, from 100 m to 30,000 km |
| Double-click | Back to the straight-down view |
| I | Immersion mode on or off |
| Esc | Leave immersion mode |
| M | Play or pause music |

## Data sources and credits

| What | Source | Notes |
| --- | --- | --- |
| Orbit (TLE) | wheretheiss.at, CelesTrak | NORAD elements; built-in fallback |
| Clouds and satellite imagery | NASA GIBS: GOES, Himawari, VIIRS NOAA-20, Blue Marble, Black Marble | NASA/NOAA/JMA |
| Terrain close-up | Esri World Imagery | Esri, Maxar, Earthstar Geographics; subject to Esri's terms of use |
| Aurora | NOAA SWPC OVATION | |
| Weather | Open-Meteo | |
| Place names | BigDataCloud reverse geocoding (free client API) | |
| Music | Wikimedia Commons | US Air Force Band and US Marine Band recordings (works of the US government, public domain); NASA/JPL/University of Iowa Saturn radio recordings (public domain) |
| Station model | NASA-3D-Resources: International Space Station (IGOAL) | NASA; reduced for the web |
| Libraries | three.js r187, satellite.js 5.0.0 | Bundled with Vite |

## Notes

- The page must be opened directly in a browser or served from a host such as GitHub Pages. Sandboxed previews that block outside network requests can't load the live data.
- The first view takes about 15–20 seconds to load. After that, the sharp patch reloads every minute or few as the station moves, using roughly 5–15 MB each time.
