import { analyzePlan, comparePlans, optimizePlan } from './engine/analysis.mjs';
import { compareDates } from './engine/calendar.mjs';
import { compareResolutions } from './engine/resolution.mjs';
import { compareTemporalSensitivity } from './engine/temporal-sensitivity.mjs';
import { compareOptimizerSensitivity } from './engine/optimizer-sensitivity.mjs';
import { optimizeWithShadeFloor } from './engine/floor.mjs';
import { compareAvailableOccupancyWindows } from './engine/availability-windows.mjs';
import { compareFacilityRemovalEffects } from './engine/marginal.mjs';
import { compareZonePattern } from './engine/zone-pattern.mjs';
import { compareZoneContinuity } from './engine/zone-continuity.mjs';

self.onmessage = (event) => {
  const { requestId, type, payload } = event.data ?? {};
  try {
    let result;
    if (type === 'analyze') result = analyzePlan(payload.scene, payload.options);
    else if (type === 'compare') result = comparePlans(payload.scene, payload.options);
    else if (type === 'optimize') result = optimizePlan(payload.scene, payload.options);
    else if (type === 'calendar') result = compareDates(payload.scene, payload.dates, payload.options);
    else if (type === 'resolution') result = compareResolutions(payload.scene, {
      minimumShadeFraction: payload.minimumShadeFraction
    });
    else if (type === 'temporalSensitivity') result = compareTemporalSensitivity(payload.scene);
    else if (type === 'optimizerSensitivity') result = compareOptimizerSensitivity(payload.scene, payload.options);
    else if (type === 'floor') result = optimizeWithShadeFloor(payload.scene, payload.options);
    else if (type === 'occupancyWindows') result = compareAvailableOccupancyWindows(payload.scene, payload.options);
    else if (type === 'facilityRemoval') result = compareFacilityRemovalEffects(payload.scene, payload.options);
    else if (type === 'zonePattern') result = compareZonePattern(payload.scene, payload.zoneId);
    else if (type === 'zoneContinuity') result = compareZoneContinuity(payload.scene, payload.zoneId, payload.options);
    else throw new Error(`未知计算任务：${type}`);
    self.postMessage({ requestId, ok: true, result });
  } catch (error) {
    self.postMessage({ requestId, ok: false, error: { code: error.code ?? 'ANALYSIS_ERROR', message: error.message } });
  }
};
