import { createField, matchChargeContinuations, measureField, relaxationCertificate, setParameters, splitPeriodicSegment, stepField, unwrapPeriodicStep } from './engine.mjs';

const canvas = document.getElementById('canvas');
const context = canvas.getContext('2d', { alpha: false });
const phaseCanvas = document.createElement('canvas');
const phaseContext = phaseCanvas.getContext('2d', { alpha: false });
const coupling = document.getElementById('coupling');
const disorder = document.getElementById('disorder');
const pauseButton = document.getElementById('pause');
const fieldCaption = document.getElementById('field-caption');
const status = document.getElementById('page-status');
const positiveCount = document.getElementById('positive-count');
const negativeCount = document.getElementById('negative-count');
const totalCharge = document.getElementById('total-charge');
const coherenceReadout = document.getElementById('coherence');
const coherenceBar = document.getElementById('coherence-bar');
const edgeTension = document.getElementById('edge-tension');
const relaxationStatus = document.getElementById('relaxation-status');
const branchStatus = document.getElementById('branch-status');
const simTime = document.getElementById('sim-time');
const couplingReadout = document.getElementById('coupling-readout');
const disorderReadout = document.getElementById('disorder-readout');
const linkedCount = document.getElementById('linked-count');
const bornCount = document.getElementById('born-count');
const lostCount = document.getElementById('lost-count');
const ambiguousCount = document.getElementById('ambiguous-count');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
let seed = 137;
let field = createField({ seed });
let paused = reducedMotion.matches;
let lastFrame = 0;
let nextTrackId = 1;
let priorDefects = [];
let tracks = [];
let trackingStats = { linked: 0, born: 0, lost: 0, ambiguous: 0 };

function chargedLocations(measurements) {
  const locations = [];
  for (let y = 0; y < field.rows; y += 1) {
    for (let x = 0; x < field.columns; x += 1) {
      const charge = measurements.charges[y * field.columns + x];
      if (charge !== 0) locations.push({ x, y, charge });
    }
  }
  return locations;
}

function startTracks(measurements) {
  priorDefects = chargedLocations(measurements);
  tracks = priorDefects.map(defect => ({ ...defect, id: nextTrackId++, unwrappedX: defect.x, unwrappedY: defect.y,
    history: [{ x: defect.x + 0.5, y: defect.y + 0.5 }] }));
  trackingStats = { linked: 0, born: 0, lost: 0, ambiguous: 0 };
}

function rememberDefects(measurements) {
  const currentDefects = chargedLocations(measurements);
  const result = matchChargeContinuations(priorDefects, currentDefects, { columns: field.columns, rows: field.rows, maxDistance: 2.5 });
  const matchedCurrent = new Set();
  const currentTracks = new Array(currentDefects.length);
  for (const match of result.matches) {
    const oldTrack = tracks[match.previousIndex];
    const nextDefect = currentDefects[match.currentIndex];
    matchedCurrent.add(match.currentIndex);
    const unwrappedX = unwrapPeriodicStep(oldTrack.unwrappedX, oldTrack.x, nextDefect.x, field.columns);
    const unwrappedY = unwrapPeriodicStep(oldTrack.unwrappedY, oldTrack.y, nextDefect.y, field.rows);
    const history = [...oldTrack.history, { x: unwrappedX + 0.5, y: unwrappedY + 0.5 }].slice(-16);
    currentTracks[match.currentIndex] = { ...oldTrack, ...nextDefect, unwrappedX, unwrappedY, history };
  }
  for (let index = 0; index < currentDefects.length; index += 1) {
    if (!matchedCurrent.has(index)) {
      const defect = currentDefects[index];
      currentTracks[index] = { ...defect, id: nextTrackId++, unwrappedX: defect.x, unwrappedY: defect.y,
        history: [{ x: defect.x + 0.5, y: defect.y + 0.5 }] };
    }
  }
  priorDefects = currentDefects;
  tracks = currentTracks;
  trackingStats = { linked: result.matches.length, born: result.born.length, lost: result.lost.length,
    ambiguous: result.ambiguousPrevious.length + result.ambiguousCurrent.length };
}

function hslToRgb(hue, saturation, lightness) {
  const chroma = (1 - Math.abs(2 * lightness - 1)) * saturation;
  const x = chroma * (1 - Math.abs((hue * 6) % 2 - 1));
  const m = lightness - chroma * 0.5;
  let red = 0;
  let green = 0;
  let blue = 0;
  if (hue < 1 / 6) [red, green] = [chroma, x];
  else if (hue < 2 / 6) [red, green] = [x, chroma];
  else if (hue < 3 / 6) [green, blue] = [chroma, x];
  else if (hue < 4 / 6) [green, blue] = [x, chroma];
  else if (hue < 5 / 6) [red, blue] = [x, chroma];
  else [red, blue] = [chroma, x];
  return [Math.round((red + m) * 255), Math.round((green + m) * 255), Math.round((blue + m) * 255)];
}

function render() {
  const { columns, rows, phases } = field;
  phaseCanvas.width = columns;
  phaseCanvas.height = rows;
  const image = phaseContext.createImageData(columns, rows);
  const measurements = measureField(field);
  const scaleX = canvas.width / columns;
  const scaleY = canvas.height / rows;
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      const index = y * columns + x;
      const angle = phases[index];
      const phase = ((angle / (Math.PI * 2)) % 1 + 1) % 1;
      const [red, green, blue] = hslToRgb(phase, 0.73, 0.30 + Math.abs(Math.sin(angle * 0.5)) * 0.12);
      const pixel = index * 4;
      image.data[pixel] = red;
      image.data[pixel + 1] = green;
      image.data[pixel + 2] = blue;
      image.data[pixel + 3] = 255;
    }
  }
  phaseContext.putImageData(image, 0, 0);
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(phaseCanvas, 0, 0, canvas.width, canvas.height);
  context.save();
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  const displayScale = canvas.clientWidth / canvas.width;
  context.font = '700 ' + (9 / displayScale) + 'px ui-sans-serif,system-ui,sans-serif';
  context.lineWidth = 2 / displayScale;
  for (const track of tracks) {
    if (track.history.length < 2) continue;
    context.strokeStyle = track.charge > 0 ? 'rgba(255,243,196,.8)' : 'rgba(248,203,234,.82)';
    for (let index = 1; index < track.history.length; index += 1) {
      const segments = splitPeriodicSegment(track.history[index - 1], track.history[index], columns, rows);
      for (const segment of segments) {
        context.beginPath();
        context.moveTo(segment.from.x * scaleX, segment.from.y * scaleY);
        context.lineTo(segment.to.x * scaleX, segment.to.y * scaleY);
        context.stroke();
      }
    }
  }
  for (let y = 0; y < rows; y += 1) {
    for (let x = 0; x < columns; x += 1) {
      const charge = measurements.charges[y * columns + x];
      if (charge === 0) continue;
      context.lineWidth = 1 / displayScale;
      context.strokeStyle = 'rgba(14,17,21,.9)';
      context.fillStyle = charge > 0 ? '#fff3c4' : '#f8cbea';
      const centerX = (x + 0.5) * scaleX;
      const centerY = (y + 0.5) * scaleY;
      context.beginPath();
      context.arc(centerX, centerY, 3.4 / displayScale, 0, Math.PI * 2);
      context.fill();
      context.stroke();
      context.fillStyle = '#161921';
      context.fillText(charge > 0 ? '+' : '−', centerX, centerY);
    }
  }
  context.restore();
  positiveCount.textContent = String(measurements.positive);
  negativeCount.textContent = String(measurements.negative);
  totalCharge.textContent = String(measurements.totalCharge);
  coherenceReadout.textContent = measurements.coherence.toFixed(2);
  coherenceBar.value = measurements.coherence;
  edgeTension.textContent = measurements.edgeTension.toFixed(3);
  const certificate = relaxationCertificate(field);
  const bound = certificate.guaranteedEdgeTensionDecrease;
  const sign = bound < 0 ? '−' : '+';
  relaxationStatus.textContent = !certificate.applicable
    ? '状态含非有限值：暂不出具单步张力界'
    : bound > 0
      ? '下一 Euler 子步张力下降至少约 ' + sign + Math.abs(bound).toFixed(7)
      : bound < 0
        ? '下一 Euler 子步变化下界约 ' + sign + Math.abs(bound).toFixed(7) + '；负界不证明必然上升'
        : '下一 Euler 子步张力变化下界为 0';
  branchStatus.textContent = !certificate.applicable
    ? '状态非有限：无法证明下一步绕数稳定'
    : certificate.windingStableForNextStep
      ? '下一子步绕数离切口的数值余量充足；最小值约 ' + certificate.minimumBranchSafety.toExponential(2) + ' rad'
      : '下一子步绕数稳定性未知；切口余量 ' + certificate.minimumBranchSafety.toExponential(2) + ' rad，不等于已发生变化';
  linkedCount.textContent = String(trackingStats.linked);
  bornCount.textContent = String(trackingStats.born);
  lostCount.textContent = String(trackingStats.lost);
  ambiguousCount.textContent = String(trackingStats.ambiguous);
  simTime.textContent = field.time.toFixed(2);
}

function applyParameters() {
  const current = setParameters(field, { coupling: Number(coupling.value), disorder: Number(disorder.value) });
  couplingReadout.textContent = current.coupling.toFixed(2);
  disorderReadout.textContent = current.disorder.toFixed(2);
  render();
}

function loop(timestamp) {
  if (!paused && timestamp - lastFrame >= 65) {
    stepField(field, 2);
    rememberDefects(measureField(field));
    render();
    lastFrame = timestamp;
  }
  requestAnimationFrame(loop);
}

function resetField() {
  seed = (seed + 1) >>> 0;
  field = createField({ coupling: Number(coupling.value), disorder: Number(disorder.value), seed });
  startTracks(measureField(field));
  fieldCaption.textContent = '初态已重织，频率样本和初相一并换种；绕数仍逐格计算。';
  status.textContent = '新种子 ' + seed + '；每格使用四邻居，净绕数应保持为零。';
  render();
}

function introduceTwist(x, y) {
  const halfSeparation = Math.max(5, field.columns * 0.065);
  const centerX = Math.min(field.columns - 1, Math.max(0, x));
  const centerY = Math.min(field.rows - 1, Math.max(0, y));
  for (let row = 0; row < field.rows; row += 1) {
    const deltaY = row - centerY - field.rows * Math.round((row - centerY) / field.rows);
    for (let column = 0; column < field.columns; column += 1) {
      const deltaPositiveX = column - (centerX + halfSeparation)
        - field.columns * Math.round((column - (centerX + halfSeparation)) / field.columns);
      const deltaNegativeX = column - (centerX - halfSeparation)
        - field.columns * Math.round((column - (centerX - halfSeparation)) / field.columns);
      const positiveAngle = Math.atan2(deltaY, deltaPositiveX);
      const negativeAngle = Math.atan2(deltaY, deltaNegativeX);
      const index = row * field.columns + column;
      const change = positiveAngle - negativeAngle;
      field.phases[index] = Math.atan2(Math.sin(field.phases[index] + change), Math.cos(field.phases[index] + change));
    }
  }
  fieldCaption.textContent = '触点附近的相位已扭曲；正负绕数可能成对生灭或迁移。';
  const measurements = measureField(field);
  rememberDefects(measurements);
  status.textContent = '新增局部相位扭曲；净绕数重新核算为 ' + measurements.totalCharge + '。';
  render();
}

coupling.addEventListener('input', applyParameters);
disorder.addEventListener('input', applyParameters);
pauseButton.addEventListener('click', () => {
  paused = !paused;
  pauseButton.textContent = paused ? '继续涌动' : '暂停涌动';
  pauseButton.setAttribute('aria-pressed', String(paused));
  status.textContent = paused ? '场已暂停；所有读数对应当前这一个有限状态。' : '场继续演化，净绕数仍沿周期方格逐格求和。';
});
document.getElementById('reset').addEventListener('click', resetField);
document.getElementById('disturb').addEventListener('click', () => {
  introduceTwist(field.columns * 0.5, field.rows * 0.5);
});
canvas.addEventListener('click', event => {
  const bounds = canvas.getBoundingClientRect();
  introduceTwist((event.clientX - bounds.left) / bounds.width * field.columns,
    (event.clientY - bounds.top) / bounds.height * field.rows);
});
document.addEventListener('visibilitychange', () => {
  lastFrame = performance.now();
});

if (reducedMotion.matches) {
  pauseButton.textContent = '继续涌动';
  pauseButton.setAttribute('aria-pressed', 'true');
  status.textContent = '已尊重减少动态效果的系统偏好；可显式继续。';
}
startTracks(measureField(field));
render();
requestAnimationFrame(loop);
