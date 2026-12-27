# Park Once

A phone web app that answers one question: where should I park the car, or camp with an RV, so I can do the rest by bike or on foot?

The app itself is in `docs/`. It is plain HTML, CSS and JavaScript with no build step.

- `docs/cities/` holds two files per city: the scored spots and a simple background map.
- `docs/score.js` is how the "What matters" sliders change a score.
- `docs/style.css` has every colour at the top.
- `tools/get.py` downloads map data for a city, and `tools/city.py` turns scored spots into the app's files.

Location is used only on your own phone and is never sent anywhere.

## Data

Map data © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), under the Open Database License, partly by way of [Overture Maps](https://overturemaps.org/). Elevation is from [Terrain Tiles on AWS](https://registry.opendata.aws/terrain-tiles/). Maps are drawn with [Leaflet](https://leafletjs.com/).

Costs marked "probably" are guesses. Always check the signs before you leave the car.
