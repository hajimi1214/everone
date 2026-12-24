# 拾光 / Aperture

Open public/aperture/index.html in the portfolio. 拾光 is not another light-curve viewer. It lets a person change the finite collection of pixels in one real Kepler target-pixel excerpt, then compares the same recorded event under the changed aperture. A second table shows the shallowest and deepest relative drops obtainable from the same number of eligible pixels. The instrument makes source selection visible; it does not turn a selected drop into a planet claim.

## The witness

The page carries a small derived excerpt from NASA Kepler / STScI MAST target pixel file kplr006922244-2010078095331_lpd-targ.fits.gz: KIC 6922244 / Kepler-8, Quarter 4. The source URL, compressed and uncompressed SHA-256 values, FITS time metadata, pixel coordinates, aperture bits and extraction rule are in public/aperture/kepler8-excerpt.json. The checked-in excerpt contains contiguous source rows whose finite TIME falls in BKJD 354–358; the extractor is research/aperture/extract-kepler.py. The original FITS is not committed.

For this edition, the event window is BKJD 357.085–357.165. The two reference windows are 356.7–357.04 and 357.22–357.55. Every aperture uses the same complete cohort: finite time, QUALITY = 0, and finite values in every collected pixel. The current derived excerpt yields 4 event rows, 30 reference rows, 186 accepted common rows, 24 collected pixels and 8 pixels in the pipeline aperture. No interpolation, detrending, centroid fit or error model is added.

The core engine in public/aperture/photometry.mjs validates the full dataset and windows before calculating. analyzeAperture() sums selected pixels and preserves signed loss, including a negative relative loss. frontier() gives deterministic min/max ratio witnesses for every eligible pixel count using a bounded finite fractional optimization; the result is a data extremum, not a confidence interval or uncertainty estimate. Tests compare every small frontier against exhaustive subset enumeration.

## Limits

FLUX is a calibrated TPF field in electrons per second; QUALITY = 0 is a processing flag, not proof of astrophysical truth. The page does not rule out background eclipsing binaries, blending, systematics or all other contamination. TPF pixels are finite detector samples; they do not provide a unique source decomposition. The selected Kepler-8 literature system result is not recreated by this page. No planet radius, mass, orbit fit, atmosphere, habitability or detection probability is calculated. The event shape is only the shape supported by this excerpt and cadence; missing or coarse samples are not recovered.

Sources: NASA/STScI Kepler target-pixel archive (https://archive.stsci.edu/missions/kepler/target_pixel_files/0069/006922244/kplr006922244-2010078095331_lpd-targ.fits.gz), STScI Kepler data products (https://archive.stsci.edu/kepler/data_products.html), Lightkurve target-pixel aperture tutorial (https://lightkurve.github.io/lightkurve/tutorials/1-getting-started/plotting-target-pixel-files.html), Kepler-8 system validation (https://iopscience.iop.org/article/10.3847/1538-3881/abac55).

