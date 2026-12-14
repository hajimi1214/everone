# EVERONE

Build a work that earns its existence. Prefer a small, useful experiment over process or feature count.

Current work: **共荫 / Commonshade**, a local-first, participatory shade design instrument. It connects solar geometry to where people spend time, exposing the distribution of direct sunlight instead of implying that shaded area alone equals human benefit.

- Use native browser ES modules and a dependency-free Node static server. No build step.
- Keep solar geometry, exposure integration and optimization independent of the interface.
- Report direct-sun exposure and model assumptions honestly. Do not infer temperature, UV dose, health safety or engineering suitability.
- Use metres; x points east, z points south, height points up. Times are local civil hours at an explicit fixed UTC offset.
- Preserve user scenarios on import failure. Validate the entire scenario before replacing or saving it. Export a separate file.
- Keep UI text in Chinese, with concise English supporting labels where useful.
- Do not add services, paid APIs, analytics, accounts or external runtime assets without a concrete need.
- Validate physical invariants and core interactions proportionately. Do not let repeated testing become the work.
- Commit and push after meaningful progress. Keep `docs/JOURNAL.md` concise enough to resume from.

Read `docs/CONTRACT.md` before changing interfaces. Delegate bounded work with disjoint file ownership when helpful.
