# Event-linked waveform check v1

## Verdict

**Source check PASS; product-value check FAIL / unproven.** For the reviewed USGS M7.8 event `us6000jllz`, two exact, gap-free 120-second windows at EarthScope `IU.ANMO.00.BHZ` show a robust increase in raw-count amplitude after the event. This establishes a reproducible event-time-linked contrast at one teleseismic station. It does not identify a P/S phase, prove event causation at the window boundary, or justify a normalized-vector/missingness interaction.

## Exact comparison

USGS ComCat gives reviewed origin `2023-02-06T01:17:34.342Z`, `mww 7.8`, depth 10 km, at 37.2256° N, 37.0143° E. The channel metadata identify Albuquerque station ANMO at 34.94591° N, 106.4572° W, vertical BHZ, 40 Hz; spherical epicentral distance computed from these published coordinates is 100.2507°.

| Window, UTC | Relation to origin | Returned coverage | Samples and gaps | MAD (counts) | p95 absolute deviation (counts) |
| --- | --- | --- | --- | ---: | ---: |
| Baseline 01:15:00–01:17:00 | ends 34.342 s before origin | 01:15:00.019538–01:16:59.994538 | 4,800; one continuous block; no missing slots; exactly 25 ms cadence | 656.5 | 1,405.5 |
| Post-event 01:33:00–01:35:00 | begins 15 min 25.658 s after origin | 01:33:00.019538–01:34:59.994538 | 4,800; five blocks; no missing slots; adjacent timestamps 24.999–25.001 ms | 1,241.0 | 4,166.0 |

Each statistic is centered on its own window's sample median (941.5 and 1,055 counts). The median absolute deviation rises **1.89× (+89%)**; the 95th percentile of absolute deviations rises **2.96× (+196%)**. For reference only, `1.4826 × MAD` rises 973.3→1,839.9 counts. These are raw instrument counts; the returned response metadata identify a Streckeisen STS-6A, three response stages, and sensitivity `1.98475×10^9 counts/(m/s)` at 0.02 Hz. No response removal, filtering, or physical-velocity conversion was performed.

The supported wording is **“amplitude became larger in this post-origin window than in this pre-origin baseline.”** No arrival-phase pick/travel-time result was obtained, so do not label the change a P, S, or other phase. The long station distance and unexamined path/model also preclude treating origin timing alone as a phase assignment.

## Incremental value and limits

EarthScope `timeseriesplot` already plots a selected channel in raw or earth units and supports scale/filter controls. Event-linked Wilber 3 already offers station selection, waveform preview, record sections and waveform downloads. EarthScope MUSTANG also has network-channel noise spectrograms and power relative to daily medians/noise models, although those daily PDF/PSD products are not this two-minute event-window statistic. The MAD comparison adds a reproducible number to an inspected waveform; **this check does not demonstrate that a normalized-vector interaction is a distinct or useful product**, and the selected windows contain no gaps with which to test a missingness display. Do not integrate this quake idea on this evidence alone.

## Provenance and license

- USGS event JSON: <https://earthquake.usgs.gov/fdsnws/event/1/query?format=geojson&eventid=us6000jllz>; [event page](https://earthquake.usgs.gov/earthquakes/eventpage/us6000jllz).
- Station response metadata (FDSN StationXML 1.1, `level=response`): <https://service.earthscope.org/fdsnws/station/1/query?net=IU&sta=ANMO&loc=00&cha=BHZ&starttime=2023-02-06T01%3A15%3A00&endtime=2023-02-06T01%3A35%3A00&level=response&format=xml>.
- Exact baseline GeoCSV request: <https://service.earthscope.org/fdsnws/dataselect/1/query?net=IU&sta=ANMO&loc=00&cha=BHZ&starttime=2023-02-06T01%3A15%3A00&endtime=2023-02-06T01%3A17%3A00&format=geocsv&nodata=404> (161,572 bytes).
- Exact signal GeoCSV request: <https://service.earthscope.org/fdsnws/dataselect/1/query?net=IU&sta=ANMO&loc=00&cha=BHZ&starttime=2023-02-06T01%3A33%3A00&endtime=2023-02-06T01%3A35%3A00&format=geocsv&nodata=404> (165,160 bytes). GeoCSV headers declare 40 Hz and 4,800 samples in each window.
- [FDSN IU network registration](https://www.fdsn.org/networks/detail/IU/) and [IU DOI metadata](https://api.datacite.org/dois/10.7914/SN/IU) identify the network as Global Seismograph Network (GSN–IRIS/USGS; DOI `10.7914/SN/IU`; owner Albuquerque Seismological Laboratory/USGS); neither record declares a network license. EarthScope's [open-data license and citation policy](https://docs.earthscope.org/sponsored-open-data/#data-license-and-citation) says records with no owner-declared license are distributed under CC BY 4.0 and asks users to cite both network owners and NSF NGF/EarthScope. Attribute both if reusing this public record.
- Competitor scope: [EarthScope timeseriesplot v1](https://service.earthscope.org/irisws/timeseriesplot/1/), [Wilber 3 page for this event](https://ngf.earthscope.org/wilber3/find_stations/us6000jllz), and [MUSTANG noise-spectrogram v1](https://service.earthscope.org/mustang/noise-spectrogram/1/). These are currently documented interfaces; EarthScope's legacy travel-time service was retired **2026-08-27**, with TauP/ObsPy named as successors ([retirement notice](https://www.earthscope.org/news/retirement-of-the-irisws-traveltime-and-distaz-web-services/)).

No raw waveform or other files are saved. Download scope is 2 minutes per comparison window; no continuous-feed polling or additional station search was used.
