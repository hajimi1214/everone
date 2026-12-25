const DEEP_PRESSURE = 600;

function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((first, second) => first - second);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function valueOffset(variable, index, recordIndex = 0) {
  if (!variable?.shape?.length || variable.shape.length < 2) return index;
  const rowLength = variable.shape.slice(1).reduce((product, value) => product * value, 1);
  return recordIndex * rowLength + index;
}

function numeric(variable, index, recordIndex = 0) {
  if (!variable || !Array.isArray(variable.values) && !ArrayBuffer.isView(variable.values)) return null;
  const value = Number(variable.values[valueOffset(variable, index, recordIndex)]);
  if (!Number.isFinite(value) || Math.abs(value) >= 1e30) return null;
  const fillValues = [variable.attributes?._FillValue, variable.attributes?.missing_value].flat().filter(value => typeof value === 'number');
  return fillValues.some(fill => Object.is(fill, value)) ? null : value;
}

function character(variable, index, recordIndex = 0) {
  const values = variable?.values;
  if (typeof values === 'string') return values[index] ?? '';
  if (Array.isArray(values) || ArrayBuffer.isView(values)) {
    const value = values[valueOffset(variable, index, recordIndex)];
    return typeof value === 'string' ? value : Number.isFinite(value) ? String.fromCharCode(value) : '';
  }
  return '';
}

function parameterIndex(variables, dimensions, expectedName, recordIndex) {
  const parameter = variables.PARAMETER;
  const modes = variables.PARAMETER_DATA_MODE;
  if (!parameter) throw new TypeError('Argo parameter names are missing.');
  const parameterCount = parameter.shape.at(-2);
  const width = parameter.shape.at(-1);
  if (!Number.isSafeInteger(parameterCount) || width !== dimensions.STRING16) throw new RangeError('Argo parameter-name dimensions are malformed.');
  for (let index = 0; index < parameterCount; index += 1) {
    const parameterOffset = index * width;
    const name = Array.from({ length: width }, (_unused, characterIndex) => character(parameter, parameterOffset + characterIndex, recordIndex)).join('').replaceAll('\0', ' ').trim();
    if (name === expectedName) return { index, mode: modes ? character(modes, index, recordIndex) : null, modeSource: modes ? 'PARAMETER_DATA_MODE' : 'profile DATA_MODE' };
  }
  throw new RangeError('The profile does not contain parameter ' + expectedName + '.');
}

function profileText(variables, name, recordIndex = 0) {
  if (!variables[name]) throw new TypeError('Argo profile variable ' + name + ' is missing.');
  const variable = variables[name];
  const width = variable.shape.length > 1 ? variable.shape.slice(1).reduce((product, value) => product * value, 1) : 1;
  return Array.from({ length: width }, (_unused, position) => character(variable, position, recordIndex)).join('').replaceAll('\0', ' ').trim();
}

export function analyzeProfile(parsed, requestedCycle) {
  if (!parsed || !parsed.dimensions || !parsed.variables) throw new TypeError('Expected one checked Argo GDAC profile.');
  const { variables, dimensions } = parsed;
  const expectedLength = dimensions.N_LEVELS;
  const profileCount = dimensions.N_PROF;
  if (!Number.isSafeInteger(expectedLength) || expectedLength < 1 || !Number.isSafeInteger(profileCount) || profileCount < 1) throw new RangeError('Profile dimensions are invalid.');
  const recordIndex = Array.from({ length: profileCount }, (_unused, index) => index).find(index => Number(variables.CYCLE_NUMBER?.values[index]) === requestedCycle && profileText(variables, 'DATA_MODE', index) === 'D');
  if (recordIndex === undefined) throw new RangeError('No delayed-mode profile with the requested cycle identifier exists in this file.');
  const dataMode = profileText(variables, 'DATA_MODE', recordIndex);
  const salinityParameter = parameterIndex(variables, dimensions, 'PSAL', recordIndex);
  const salinityMode = salinityParameter.mode ?? dataMode;
  if (dataMode !== 'D' || salinityMode !== 'D') throw new RangeError('Only a delayed-mode D profile is accepted.');
  const levels = Array.from({ length: expectedLength }, (_unused, index) => {
    const pressure = numeric(variables.PRES, index, recordIndex);
    const pressureAdjusted = numeric(variables.PRES_ADJUSTED, index, recordIndex);
    const psal = numeric(variables.PSAL, index, recordIndex);
    const psalAdjusted = numeric(variables.PSAL_ADJUSTED, index, recordIndex);
    const adjustedError = numeric(variables.PSAL_ADJUSTED_ERROR, index, recordIndex);
    const level = { index, pressure, pressureAdjusted, pressureQC: character(variables.PRES_QC, index, recordIndex), pressureAdjustedQC: character(variables.PRES_ADJUSTED_QC, index, recordIndex), psal, psalAdjusted, psalQC: character(variables.PSAL_QC, index, recordIndex), psalAdjustedQC: character(variables.PSAL_ADJUSTED_QC, index, recordIndex), adjustedError };
    level.delta = psal !== null && psalAdjusted !== null ? psalAdjusted - psal : null;
    level.deep = pressure !== null && pressure >= DEEP_PRESSURE;
    level.adjustedQC1 = level.psalAdjustedQC === '1' && psal !== null && psalAdjusted !== null;
    return level;
  });
  const deepLevels = levels.filter(level => level.deep);
  const qualified = deepLevels.filter(level => level.adjustedQC1 && Number.isFinite(level.delta));
  const usableErrors = qualified.map(level => level.adjustedError).filter(value => value !== null);
  const salinityQCCounts = Object.fromEntries([...new Set(deepLevels.map(level => level.psalAdjustedQC).filter(Boolean))].sort().map(flag => [flag, deepLevels.filter(level => level.psalAdjustedQC === flag).length]));
  const position = { latitude: numeric(variables.LATITUDE, 0), longitude: numeric(variables.LONGITUDE, 0) };
  const julianDay = numeric(variables.JULD, 0);
  return {
    cycle: requestedCycle,
    mode: dataMode,
    salinityMode,
    salinityModeSource: salinityParameter.modeSource,
    recordIndex,
    dateUtc: julianDay === null ? null : new Date(Date.UTC(1950, 0, 1) + julianDay * 86400000).toISOString(),
    position,
    levelCount: levels.length,
    deepPressureDbar: DEEP_PRESSURE,
    levels,
    deepLevelCount: deepLevels.length,
    adjustedSalinityQCCounts: salinityQCCounts,
    eligibleCount: qualified.length,
    medianAdjustment: median(qualified.map(level => level.delta)),
    medianAdjustedError: median(usableErrors)
  };
}

export function compareProfileSummaries(profiles) {
  if (!Array.isArray(profiles) || profiles.length !== 3 || profiles.some(profile => !profile || !Number.isSafeInteger(profile.cycle))) throw new TypeError('Expected the three archived profile cycles.');
  return [...profiles].sort((first, second) => first.cycle - second.cycle).map((profile, index, sorted) => {
    const previous = sorted[index - 1];
    return { cycle: profile.cycle, eligibleCount: profile.eligibleCount, medianAdjustment: profile.medianAdjustment, medianAdjustedError: profile.medianAdjustedError, changeFromPreviousCycle: previous && profile.medianAdjustment !== null && previous.medianAdjustment !== null ? profile.medianAdjustment - previous.medianAdjustment : null };
  });
}
