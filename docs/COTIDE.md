# 错峰 · Peak Offset

## What it does

错峰 / Peak Offset is a local evidence instrument for one NOAA tide-gauge interval. It puts measured water level, harmonic tide prediction, and their sample-by-sample difference on the same UTC clock. A movable window recomputes all three maxima from the included records; a second cursor exposes the selected row's subtraction. The work is intentionally narrower than a tide or inundation dashboard: it makes peak identity and timing the question.

## Recorded witness

The checked-in public snapshot is `public/cotide/data.json`: NOAA CO-OPS station 9414290, San Francisco, from 2023-01-04 00:00Z through 2023-01-06 23:54Z. Both products use metres and MLLW; observations and six-minute predictions align at all 720 timestamps, with no gaps or duplicates. `q=v` appears on all observation rows. One row (2023-01-05 19:12Z) retains the nonzero observation flags `0,0,1,0`; the interface does not silently filter it.

Across the complete interval, observed water reaches 2.350 m at 2023-01-05 17:54Z. The largest observed-minus-predicted residual is 0.580 m at 03:42Z that day, 14 h 12 min earlier. At the observed maximum, the tide prediction is 1.901 m and the arithmetic residual is 0.449 m. These are separate extrema of a measured series, a model series, and their difference, not interchangeable descriptions of one event.

An initially derived witness field said 0.056 m even though its same-row source strings were 1.104 m and 0.524 m. The public witness is corrected to 0.580 m; `tests/cotide.test.mjs` checks the sample-derived maximum against its stored witness field so this decimal-place error cannot recur silently.

## Method and boundaries

`public/cotide/extrema.mjs` validates the complete finite sample sequence before selecting an inclusive UTC window. It requires strictly increasing timestamps and finite observed, predicted, and sigma values. It computes `observedM - predictionM` per retained row, then scans in time order so ties keep their earliest sample. It does not smooth, interpolate, filter the one flagged row, derive tide constituents, or estimate a residual error bar.

CO-OPS `s` is the standard deviation of the one-second observations used to produce a minute water-level value; it is not uncertainty of the difference shown here. `q=v` identifies verified observations. The raw flag tuple is retained without turning its rate-of-change mark into a claim that the value is invalid. The Data.gov verified-six-minute catalogue labels the observation dataset public/CC0 while also carrying a generic preliminary-data note; the displayed row-level `q=v` and catalogue wording are not silently conflated. The prediction API snapshot is attributed to NOAA/NOS/CO-OPS without implying NOAA endorsement or extending that catalogue's licence statement to the predictions.

Subtraction leaves a residual. It does not isolate pure storm surge or identify contributions from wind, pressure, runoff, estuary dynamics, or model error. No flood alert, return level, future forecast, causation or engineering suitability is inferred. NOAA already publishes water-level and inundation tools; this work does not claim a new tidal model or replace those services.

## Sources

Full response fields, quality, licence, prior-art, and snapshot notes: [research/cotide/RESEARCH.md](../research/cotide/RESEARCH.md).

- NOAA CO-OPS observed `water_level` API, station 9414290, UTC, metric, MLLW: <https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?begin_date=20230104%2000%3A00&end_date=20230106%2023%3A54&station=9414290&product=water_level&datum=MLLW&time_zone=gmt&units=metric&format=json>
- NOAA CO-OPS six-minute tide-prediction API: <https://api.tidesandcurrents.noaa.gov/api/prod/datagetter?begin_date=20230104%2000%3A00&end_date=20230106%2023%3A54&station=9414290&product=predictions&datum=MLLW&time_zone=gmt&units=metric&format=json&interval=6>
- CO-OPS API response fields and quality flags: <https://api.tidesandcurrents.noaa.gov/api/prod/responseHelp.html>
- CO-OPS API documentation: <https://api.tidesandcurrents.noaa.gov/api/prod/>
- NOAA water-level station page: <https://tidesandcurrents.noaa.gov/waterlevels.html?id=9414290>
- NOAA Coastal Inundation Dashboard: <https://tidesandcurrents.noaa.gov/inundationdb/>
- Data.gov verified six-minute observation catalogue: <https://catalog.data.gov/dataset/water-level-verified-six-minute>
- NOAA/NWS CNRFC overview of the Dec 2022–Jan 2023 storms: <https://www.cnrfc.noaa.gov/storm_summaries/dec2022Jan2023storms.php>
