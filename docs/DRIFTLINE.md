# 漂盐 / Driftline

Driftline is scoped as an offline, local instrument for reading Argo profile quality and salinity adjustment. This note defines one fixed case; it is not evidence that a verified implementation or a new drift-correction method exists. The intended question is narrow: how does one float's salinity record move from an adjustment that can be shown to observations that are rejected by delayed-mode quality control?

## 固定数据切片

- Use only Argo WMO **3901907**, cycles **010, 050, and 120**. Do not silently add nearby cycles, other floats, or gridded products to this case.
- The source files are the Argo GDAC profile files [D3901907_010.nc](https://data-argo.ifremer.fr/dac/coriolis/3901907/profiles/D3901907_010.nc), [D3901907_050.nc](https://data-argo.ifremer.fr/dac/coriolis/3901907/profiles/D3901907_050.nc), and [D3901907_120.nc](https://data-argo.ifremer.fr/dac/coriolis/3901907/profiles/D3901907_120.nc). The GDAC and Argo documentation describe the profile files, variables, data modes, and quality flags ([GDAC access](https://argo.ucsd.edu/data/data-from-gdacs/), [profile-file guide](https://argo.ucsd.edu/data/how-to-use-argo-files/)).
- Live GDAC files may be updated. Before treating any value as a result, capture retrieval time, byte length, SHA-256, file metadata, and a citable Argo GDAC snapshot DOI. Follow the Argo Program's [acknowledgement and citation guidance](https://argo.ucsd.edu/data/acknowledging-argo/); do not invent a license or imply Argo endorsement. Suggested acknowledgement: “These data were collected and made freely available by the International Argo Program and the national programs that contribute to it.” Append the applicable month-keyed GDAC DOI as directed there; the general Argo GDAC DOI is [10.17882/42182](https://doi.org/10.17882/42182).

## 字段与质量语义

For each matched salinity observation, the displayed transform is exactly:

`ΔS_adjustment = PSAL_ADJUSTED - PSAL`

`PSAL` is the stored original practical-salinity value; `PSAL_ADJUSTED` is its adjusted counterpart. This difference is a processing adjustment, not a second independent measurement, a comparison with seawater truth, or a trend in the ocean. Wong et al.'s `ΔS_Argo-refCTD` is a different quantity: it compares Argo with reference CTD data. Keep the two definitions distinct.

Argo data modes describe processing state, not a quality verdict. In core profile files, `DATA_MODE='R'` means no adjusted data are available and the raw parameter is used; `DATA_MODE='A'` means real-time adjusted data are available; `DATA_MODE='D'` means delayed-mode adjusted data are available. For A/D, the corresponding adjusted parameter is the appropriate adjusted value; D-mode expert review does not guarantee every value is good. `PARAMETER_DATA_MODE` is used where the Argo schema supplies per-parameter modes, notably BGC files; it is not a substitute for the core-profile `DATA_MODE` ([Argo file guide](https://argo.ucsd.edu/data/how-to-use-argo-files/), [B-Argo schema](https://oneargo.github.io/argo-format-user-manual/07-format-bargo.html)). Match records by WMO, cycle, direction, timestamp, and pressure; if R and D records represent the same cycle, treat them as alternate processing states of one profile, not independent replicates. The [Argo profile-format manual](https://oneargo.github.io/argo-format-user-manual/03-format-profil.html) and [Data FAQ](https://argo.ucsd.edu/data/data-faq/) define the applicable fields.

`PSAL_ADJUSTED_QC` is salinity-observation quality metadata and must be kept distinct from the profile-level `PROFILE_QC`. Argo defines QC `1` as good and `2` as probably good. QC `3` is bad/potentially correctable in real time; in delayed mode it means an adjustment was applied but the value may still be bad. QC `4` is bad and not adjustable ([official QC table](https://argo.ucsd.edu/data/how-to-use-argo-files/), [Argo reference tables](https://oneargo.github.io/argo-format-user-manual/09-tables-reference.html)). Show QC `4` values as rejected, preserve their provenance, and exclude them from valid-level medians—never turn a fill value into zero or silently omit the rejection. A D-mode record can still contain rejected salinity.

`PSAL_ADJUSTED_ERROR` is the Argo-provided uncertainty on adjusted values ([format definition](https://oneargo.github.io/argo-format-user-manual/03-format-profil.html)). It is **not automatically a confidence interval**, and this document does not define its coverage or probability distribution. Do not label it a CI, divide by it to claim a significance score, or treat it as uncertainty of a difference between cycles.

## 复算结果（固定归档）

The page now reproduces these values from the three checked-in NetCDF bytes. The source files are still live GDAC products captured on 2026-12-24 UTC; the values are bound to the SHA-256 records in public/driftline/data.json, not to whatever the GDAC may return later.

The filter is delayed-mode profile DATA_MODE = D, finite raw and adjusted values, PSAL_ADJUSTED_QC = 1, and PRES >= 600 dbar; Core-Argo uses the profile-level mode here and does not provide a separate PARAMETER_DATA_MODE variable in these files. The statistic is the median over retained levels.

| Cycle | Valid deep levels | Median PSAL_ADJUSTED - PSAL | Median PSAL_ADJUSTED_ERROR | Status |
| --- | ---: | ---: | ---: | --- |
| 010 | 62 | −0.000523 | 0.010 | Reproduced from the archived file; all 62 retained levels have QC 1. |
| 050 | 62 | −0.003330 | 0.010 | Reproduced from the archived file; all 62 retained levels have QC 1. |
| 120 | 0 | Not applicable | Not applicable | 63 deep levels are QC 4; the page keeps them visibly rejected and emits no valid median. |

The 600 dbar cutoff is consistent with Wong et al.'s published analysis, which excludes shallower levels to reduce conductivity-cell thermal-inertia effects. It does not prove that the selected levels are physically comparable or justify a time trend. The change from cycle 010 to 050 is a change in the profile-level adjustment median (−0.002808 PSU), not a measured change in seawater and not a confidence test.

## 先例与已有发现

- Wong, A. P. S. et al. (2023), [“Argo salinity: bias and uncertainty evaluation”](https://essd.copernicus.org/articles/15/383/2023/), estimates adjustable raw-salinity bias from delayed-mode adjustments and evaluates delayed-mode data against reference CTDs. It reports that profiles with adjustable salty drift peaked in 2017–2018 at about **17% of the annual profile count**. The reference-CTD comparison covered only about 20% of delayed-mode profiles available at the time, a major limit on generalization.
- Liu et al. (2024), [“‘Salty Drift’ of Argo Floats Affects the Gridded Ocean Salinity Products”](https://doi.org/10.1029/2023JC020871), compares seven gridded products and reports a post-2015 rise in global-mean salinity in most products (except SIO) and higher disagreement between products. This is global product context, not a result derived from WMO 3901907.
- The OGS [DMQC Cookbook, WMO 3901907 case](https://argo.ogs.it/pub/82152.pdf#page=78) describes this Western Mediterranean float's 120-cycle drift case: it reports adjusted-salinity QC `1` for cycles 1–96 and QC `4` for cycles 97–120; it also says the real-time files were assigned salinity QC `3` while the float remained active. A separate Euro-Argo [MOCCA delayed-mode report](https://www.euro-argo.eu/content/download/137889/file/D4.3.1%20Report%20on%20Delayed-Mode%20processing%20on%20the%20MOCCA%20fleet_v1.0_withAnnexe.pdf#page=28) reports QC `2` (not `1`) for cycles 1–96, while also reporting QC `4` for cycles 97–120. These sources therefore disagree on the earlier-cycle label; the data vintage and flag source need reconciliation, not silent merging. This conflict directly affects a strict QC `1` filter and the cycle 010/050 cohort. Both sources identify the late cycles as rejected. The OGS case reports a negative proposed adjustment series with magnitudes beyond 0.1; this is strong existing analysis of the exact float, not a discovery by Driftline. The archived cycle-120 file independently agrees with the late-cycle rejection (`63` deep levels, all adjusted QC `4`); that agreement does not resolve the earlier-cycle QC 1 versus QC 2 disagreement or turn the OGS correction series into a page-derived result.

General Argo viewers and APIs already exist, including [Argovis](https://argovis.colorado.edu/about) and the tools listed by the [Argo Program](https://argo.ucsd.edu/data/data-visualizations/). Driftline should not claim to replace them or to invent delayed-mode quality control. Its proposed narrow value is an offline, source-bound reading of this three-cycle adjustment/rejection case.

## 范围与复现条件

- Keep the first instrument on WMO 3901907 cycles 010/050/120. Show raw and adjusted salinity, the exact signed adjustment, pressure, core-profile `DATA_MODE`, per-level QC, and the supplied adjusted-error field. Cycle 120 must remain visibly rejected wherever its salinity QC is `4`; it is not a valid comparison median.
- Reproduce the provisional cycle 010/050 numbers from the archived raw NetCDF files, record SHA-256 and retrieval metadata, verify the selected profile's `DATA_MODE`, and document the exact valid-level cohort. Check `PARAMETER_DATA_MODE` only for formats where the Argo schema provides it. If the raw bytes or filtering produce different values, replace the provisional figures rather than tuning the prose to preserve them.
- This slice cannot establish a global salinity trend, explain a gridded product, attribute all within-float change to sensor malfunction, estimate an ocean-wide bias, or infer steric sea level. Cycles are measurements along a moving float trajectory; changing water masses and locations remain relevant. No temperature, salinity, climate, or instrument diagnosis beyond the cited case is inferred.
- Do not call the provisional error field a confidence interval, do not present the correction as a measured change in seawater, and do not claim that QC `1` means perfect truth. Any broader physical interpretation would require the cited delayed-mode reference method and independent reproduction, beyond this fixed slice.

The page is intended to work offline from its cited, fingerprinted source snapshot; citations are documentation links, not runtime dependencies.
