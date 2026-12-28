# Park Once

A phone web app that answers one question: where should I park the car, or camp with an RV, so I can do the rest by bike or on foot?

The app itself is in `docs/`. It is plain HTML, CSS and JavaScript with no build step.

- `docs/cities/` holds two files per city: the scored spots and a simple background map.
- `docs/score.js` is how the "What matters" sliders change a score.
- `docs/style.css` has every colour at the top.
- `docs/index.html` tags each style and script with a fingerprint, so browsers never mix old and new files. Run `python3 tools/version.py` last, before every commit that touches `docs/`.
- `docs/us.js` is the US map. Its scores come from `docs/cities/best.json`: run `python3 tools/best.py` whenever city files change. State lines are the US Census Bureau's, packaged by [us-atlas](https://github.com/topojson/us-atlas).
- `docs/feedback.js` is the "Have you been here?" ratings and problem reports. Answers go to a Cloud Firestore database, and `firebase/firestore.rules` says what it accepts. The web key in that file is meant to be public.
- `docs/cities/index.json` is the city list the app searches.
- `tools/` builds the city files. Add a line to `tools/cities.csv`, cut the city out of OpenStreetMap data (`python tools/batch.py WORK boxes` writes the cutting list for `osmium extract`, four cities at a time to save memory. For many cities, cut a region first and the cities from that), then run `python tools/batch.py WORK 2` and `python tools/index.py`.
- `tools/scoring/` finds the downtown and scores every lot and campground. `tools/fixes/` holds corrections, each with its source. A fix can also name the core (`core_name`) or keep the search for it close to the center (`core_reach`, in meters) when a mall would otherwise pass for downtown. Nashville and St. Pete were built before `batch.py`, so don't rebuild them without adding their corrections first.

Location is used only on your own phone. The app never sends it, but showing the map around you loads street names (OpenFreeMap) and aerial pictures (USGS) for that area. A rating holds only the spot, the answer and the time.

## Data

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the Open Database License, partly by way of [Overture Maps](https://overturemaps.org/). Elevation is from [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/). Maps are drawn with [Leaflet](https://leafletjs.com/).

Costs marked "probably" are guesses. Always check the signs before you leave the car.
