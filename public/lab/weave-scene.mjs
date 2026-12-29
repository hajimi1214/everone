const VERTEX_SOURCE = `
attribute vec3 aPosition;
attribute vec3 aNormal;
attribute vec4 aDetail;
uniform mat4 uMatrix;
varying vec3 vPosition;
varying vec3 vNormal;
varying vec4 vDetail;
void main() {
  vPosition = aPosition;
  vNormal = aNormal;
  vDetail = aDetail;
  gl_Position = uMatrix * vec4(aPosition, 1.0);
}`;

const FRAGMENT_SOURCE = `
precision mediump float;
uniform vec3 uEye;
uniform vec2 uExtent;
uniform float uShadow;
varying vec3 vPosition;
varying vec3 vNormal;
varying vec4 vDetail;
void main() {
  if (uShadow > 0.5) {
    vec2 offset = abs(vPosition.xz - vec2(0.16, 0.20)) - uExtent;
    float outside = length(max(offset, 0.0));
    float alpha = 0.115 * exp(-outside * outside * 3.8);
    alpha *= 1.0 - smoothstep(0.8, 1.6, outside);
    gl_FragColor = vec4(vec3(0.17, 0.21, 0.25) * alpha, alpha);
    return;
  }
  vec3 normal = normalize(vNormal);
  vec3 light = normalize(vec3(-0.65, 1.4, 0.55));
  vec3 view = normalize(uEye - vPosition);
  vec3 halfVector = normalize(light + view);
  float cobalt = vDetail.x;
  vec3 base = mix(vec3(0.92, 0.90, 0.84), vec3(0.13, 0.29, 0.72), cobalt);
  float marker = smoothstep(0.74, 0.91, abs(vDetail.y)) * vDetail.z;
  base = mix(base, vec3(0.95, 0.39, 0.12), marker * 0.94);
  float diffuse = max(dot(normal, light), 0.0);
  float sky = 0.5 + 0.5 * normal.y;
  float occlusion = mix(0.76, 1.0, vDetail.w);
  float fiber = 0.985 + 0.015 * sin(vDetail.y * 105.0);
  float sheen = pow(max(dot(normal, halfVector), 0.0), 48.0);
  float grazing = pow(1.0 - max(dot(normal, view), 0.0), 3.0);
  vec3 linear = pow(base, vec3(2.2)) * (0.34 + 0.33 * sky + 0.50 * diffuse) * occlusion * fiber;
  linear += vec3(0.16, 0.19, 0.24) * sheen * (0.28 + 0.72 * cobalt);
  linear += pow(base, vec3(2.2)) * grazing * 0.065;
  gl_FragColor = vec4(pow(max(linear, 0.0), vec3(1.0 / 2.2)), 1.0);
}`;

const STRIDE = 10;
const SECTION_STEPS = 12;
const LENGTH_STEPS = 12;
const HALF_WIDTH = 0.345;
const HALF_THICKNESS = 0.065;
const RISE = 0.215;
const DEFAULT_YAW = -0.55;
const DEFAULT_ELEVATION = 0.88;

function readDraft(input) {
  if (!input || typeof input !== 'object') throw new TypeError('需要织物格点。');
  const { columns, rows } = input;
  if (![columns, rows].every((dimension) => Number.isInteger(dimension) && dimension >= 1 && dimension <= 32)) {
    throw new RangeError('交织场景列数与行数须为 1–32。');
  }
  const size = columns * rows;
  if ((!Array.isArray(input.cells) && !ArrayBuffer.isView(input.cells)) || input.cells.length !== size) {
    throw new TypeError('cells 须为逐行排列的完整二值数组。');
  }
  const cells = Array.from(input.cells);
  if (!cells.every((cell) => cell === 0 || cell === 1)) throw new TypeError('每个交点必须为 0 或 1。');
  const changed = input.changed === undefined ? [] : input.changed;
  if (!Array.isArray(changed) || !Array.from(changed).every((index) => Number.isInteger(index) && index >= 0 && index < size)) {
    throw new RangeError('changed 须为 cells 中有效索引的数组。');
  }
  return { columns, rows, cells, changed: new Set(changed) };
}

function buildMesh(draft) {
  const { columns, rows, cells, changed } = draft;
  const vertices = [];
  const extentX = columns / 2 + 1.65;
  const extentZ = rows / 2 + 1.65;
  const shadowCorners = [[-extentX, -0.48, -extentZ], [extentX, -0.48, -extentZ], [extentX, -0.48, extentZ], [-extentX, -0.48, extentZ]];
  for (const corner of [0, 1, 2, 0, 2, 3]) vertices.push(...shadowCorners[corner], 0, 1, 0, 0, 0, 0, 1);

  function addStrand(warp, fixed) {
    const count = warp ? rows : columns;
    const fixedCenter = fixed - ((warp ? columns : rows) - 1) / 2;
    const signs = Array.from({ length: count }, (unused, index) => {
      const cell = cells[warp ? index * columns + fixed : fixed * columns + index];
      return (cell === 1 ? 1 : -1) * (warp ? 1 : -1);
    });
    function profile(along) {
      const bounded = Math.max(0, Math.min(count - 1, along));
      const lower = Math.floor(bounded);
      const upper = Math.min(count - 1, lower + 1);
      const fraction = bounded - lower;
      const blend = fraction * fraction * (3 - 2 * fraction);
      const slope = bounded === along ? 6 * fraction * (1 - fraction) * (signs[upper] - signs[lower]) * RISE : 0;
      return [RISE * (signs[lower] + (signs[upper] - signs[lower]) * blend), slope];
    }
    function section(along, sectionIndex) {
      const angle = sectionIndex * Math.PI * 2 / SECTION_STEPS;
      const across = Math.cos(angle);
      const vertical = Math.sin(angle);
      const [height, slope] = profile(along);
      const longitudinal = along - (count - 1) / 2;
      const position = warp
        ? [fixedCenter + HALF_WIDTH * across, height + HALF_THICKNESS * vertical, longitudinal]
        : [longitudinal, height + HALF_THICKNESS * vertical, fixedCenter + HALF_WIDTH * across];
      const normalAcross = across / HALF_WIDTH;
      const normalUp = vertical / HALF_THICKNESS;
      const normalAlong = -slope * normalUp;
      const normalLength = Math.hypot(normalAcross, normalUp, normalAlong);
      const normal = warp
        ? [normalAcross / normalLength, normalUp / normalLength, normalAlong / normalLength]
        : [normalAlong / normalLength, normalUp / normalLength, normalAcross / normalLength];
      const nearest = Math.max(0, Math.min(count - 1, Math.round(along)));
      const cellIndex = warp ? nearest * columns + fixed : fixed * columns + nearest;
      const accent = changed.has(cellIndex) && Math.abs(along - nearest) <= 0.40 ? 1 : 0;
      const over = Math.max(0, Math.min(1, (height / RISE + 1) / 2));
      return [...position, ...normal, warp ? 0 : 1, across, accent, over];
    }
    const beginning = -0.64;
    const end = count - 1 + 0.64;
    const steps = Math.ceil((end - beginning) * LENGTH_STEPS);
    let previous = Array.from({ length: SECTION_STEPS }, (unused, index) => section(beginning, index));
    for (let step = 1; step <= steps; step += 1) {
      const along = beginning + (end - beginning) * step / steps;
      const next = Array.from({ length: SECTION_STEPS }, (unused, index) => section(along, index));
      for (let side = 0; side < SECTION_STEPS; side += 1) {
        const neighbor = (side + 1) % SECTION_STEPS;
        vertices.push(...previous[side], ...next[side], ...next[neighbor], ...previous[side], ...next[neighbor], ...previous[neighbor]);
      }
      previous = next;
    }
    for (const [along, direction] of [[beginning, -1], [end, 1]]) {
      const [height] = profile(along);
      const longitudinal = along - (count - 1) / 2;
      const position = warp ? [fixedCenter, height, longitudinal] : [longitudinal, height, fixedCenter];
      const normal = warp ? [0, 0, direction] : [direction, 0, 0];
      const center = [...position, ...normal, warp ? 0 : 1, 0, 0, 0.55];
      for (let side = 0; side < SECTION_STEPS; side += 1) {
        const first = section(along, side);
        const second = section(along, (side + 1) % SECTION_STEPS);
        first.splice(3, 3, ...normal);
        second.splice(3, 3, ...normal);
        vertices.push(...center, ...first, ...second);
      }
    }
  }
  for (let column = 0; column < columns; column += 1) addStrand(true, column);
  for (let row = 0; row < rows; row += 1) addStrand(false, row);
  return new Float32Array(vertices);
}

function multiply(first, second) {
  const result = new Float32Array(16);
  for (let column = 0; column < 4; column += 1) {
    for (let row = 0; row < 4; row += 1) {
      let value = 0;
      for (let inner = 0; inner < 4; inner += 1) value += first[inner * 4 + row] * second[column * 4 + inner];
      result[column * 4 + row] = value;
    }
  }
  return result;
}

function camera(draft, aspect, top, yaw, elevation) {
  const depth = top ? [0, 1, 0] : [Math.cos(elevation) * Math.sin(yaw), Math.sin(elevation), Math.cos(elevation) * Math.cos(yaw)];
  const right = top ? [1, 0, 0] : [Math.cos(yaw), 0, -Math.sin(yaw)];
  const up = [depth[1] * right[2] - depth[2] * right[1], depth[2] * right[0] - depth[0] * right[2], depth[0] * right[1] - depth[1] * right[0]];
  const halfWidth = draft.columns / 2 + 0.55;
  const halfLength = draft.rows / 2 + 0.55;
  const tangent = Math.tan(30 * Math.PI / 360);
  let distance = 1;
  for (const horizontal of [-halfWidth, halfWidth]) {
    for (const longitudinal of [-halfLength, halfLength]) {
      for (const height of [-0.5, 0.4]) {
        const point = [horizontal, height, longitudinal];
        const screenX = point.reduce((sum, value, index) => sum + value * right[index], 0);
        const screenY = point.reduce((sum, value, index) => sum + value * up[index], 0);
        const screenZ = point.reduce((sum, value, index) => sum + value * depth[index], 0);
        distance = Math.max(distance, screenZ + Math.max(Math.abs(screenX) / (tangent * aspect), Math.abs(screenY) / tangent) * 1.13);
      }
    }
  }
  const eye = depth.map((value) => value * distance);
  const view = new Float32Array([right[0], up[0], depth[0], 0, right[1], up[1], depth[1], 0, right[2], up[2], depth[2], 0, 0, 0, -distance, 1]);
  const near = 0.1;
  const far = distance + Math.hypot(halfWidth, halfLength) * 4 + 10;
  let projection;
  if (top) {
    const vertical = Math.max(halfLength, halfWidth / aspect) * 1.10;
    projection = new Float32Array([1 / (vertical * aspect), 0, 0, 0, 0, 1 / vertical, 0, 0, 0, 0, -2 / (far - near), 0, 0, 0, -(far + near) / (far - near), 1]);
  } else {
    projection = new Float32Array([1 / (tangent * aspect), 0, 0, 0, 0, 1 / tangent, 0, 0, 0, 0, -(far + near) / (far - near), -1, 0, 0, -2 * far * near / (far - near), 0]);
  }
  return { eye, matrix: multiply(projection, view) };
}

export function createWeaveScene(canvas, { onUnavailable } = {}) {
  if (!canvas || typeof canvas.getContext !== 'function') throw new TypeError('需要一个 canvas 元素。');
  const document = canvas.ownerDocument;
  const window = document.defaultView;
  let disposed = false;
  let unavailable = false;
  let visible = true;
  let dirty = false;
  let frame = null;
  let draft = null;
  let view = 'perspective';
  let yaw = DEFAULT_YAW;
  let elevation = DEFAULT_ELEVATION;
  let pointer = null;
  let gl = null;
  let program = null;
  let buffer = null;
  let vertexCount = 0;
  let locations = null;
  const shaders = [];
  const previousCursor = canvas.style.cursor;
  const previousTouchAction = canvas.style.touchAction;
  const previousDrag = canvas.style.userSelect;
  canvas.style.cursor = 'grab';
  canvas.style.touchAction = 'none';
  canvas.style.userSelect = 'none';

  function cancelFrame() {
    if (frame !== null) window.cancelAnimationFrame(frame);
    frame = null;
  }
  function fail(error) {
    if (unavailable || disposed) return;
    unavailable = true;
    cancelFrame();
    canvas.style.cursor = previousCursor;
    canvas.style.touchAction = previousTouchAction;
    if (typeof onUnavailable === 'function') onUnavailable(error);
  }
  function compile(type, source) {
    const shader = gl.createShader(type);
    if (!shader) throw new Error('无法创建 WebGL 着色器。');
    shaders.push(shader);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) || 'WebGL 着色器编译失败。');
    return shader;
  }
  try {
    gl = canvas.getContext('webgl', { alpha: true, antialias: true, depth: true, premultipliedAlpha: true, powerPreference: 'low-power' });
    if (!gl || gl.isContextLost()) throw new Error('此设备无法创建 WebGL 织物视图。');
    program = gl.createProgram();
    if (!program) throw new Error('无法创建 WebGL 程序。');
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX_SOURCE));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAGMENT_SOURCE));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program) || 'WebGL 程序链接失败。');
    locations = {
      position: gl.getAttribLocation(program, 'aPosition'), normal: gl.getAttribLocation(program, 'aNormal'), detail: gl.getAttribLocation(program, 'aDetail'),
      matrix: gl.getUniformLocation(program, 'uMatrix'), eye: gl.getUniformLocation(program, 'uEye'), extent: gl.getUniformLocation(program, 'uExtent'), shadow: gl.getUniformLocation(program, 'uShadow'),
    };
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
  } catch (error) {
    fail(error);
  } finally {
    if (gl && !gl.isContextLost()) for (const shader of shaders) gl.deleteShader(shader);
  }

  function draw() {
    frame = null;
    if (disposed || unavailable || !dirty || !visible || document.hidden || !draft || !buffer) return;
    if (gl.isContextLost()) { fail(new Error('WebGL 上下文已丢失。')); return; }
    const bounds = canvas.getBoundingClientRect();
    if (bounds.width <= 0 || bounds.height <= 0) return;
    const ratio = Math.min(1.6, window.devicePixelRatio || 1);
    const width = Math.max(1, Math.round(bounds.width * ratio));
    const height = Math.max(1, Math.round(bounds.height * ratio));
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    const { eye, matrix } = camera(draft, width / height, view === 'top', yaw, elevation);
    gl.viewport(0, 0, width, height);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    for (const [location, size, offset] of [[locations.position, 3, 0], [locations.normal, 3, 3], [locations.detail, 4, 6]]) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, size, gl.FLOAT, false, STRIDE * 4, offset * 4);
    }
    gl.uniformMatrix4fv(locations.matrix, false, matrix);
    gl.uniform3fv(locations.eye, eye);
    gl.uniform2f(locations.extent, draft.columns / 2 - 0.05, draft.rows / 2 - 0.05);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.uniform1f(locations.shadow, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 6);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.uniform1f(locations.shadow, 0);
    gl.drawArrays(gl.TRIANGLES, 6, vertexCount - 6);
    dirty = false;
  }
  function schedule() {
    dirty = true;
    if (!disposed && !unavailable && visible && !document.hidden && frame === null) frame = window.requestAnimationFrame(draw);
  }
  function endPointer(event) {
    if (!pointer || (event && event.pointerId !== pointer.id)) return;
    const pointerId = pointer.id;
    pointer = null;
    if (canvas.hasPointerCapture?.(pointerId)) canvas.releasePointerCapture(pointerId);
    canvas.style.cursor = view === 'top' ? 'default' : 'grab';
  }
  function pointerDown(event) {
    if (disposed || unavailable || pointer || view === 'top' || !event.isPrimary || (event.pointerType === 'mouse' && event.button !== 0)) return;
    pointer = { id: event.pointerId, horizontal: event.clientX, vertical: event.clientY };
    canvas.setPointerCapture(event.pointerId);
    canvas.style.cursor = 'grabbing';
  }
  function pointerMove(event) {
    if (!pointer || pointer.id !== event.pointerId || disposed || unavailable) return;
    yaw -= (event.clientX - pointer.horizontal) * 0.008;
    elevation = Math.max(0.27, Math.min(1.43, elevation + (event.clientY - pointer.vertical) * 0.006));
    pointer.horizontal = event.clientX;
    pointer.vertical = event.clientY;
    schedule();
  }
  function contextLost(event) {
    event.preventDefault();
    fail(new Error('WebGL 上下文丢失，请使用二维织纹视图。'));
  }
  function visibilityChanged() {
    if (document.hidden) cancelFrame();
    else if (dirty) schedule();
  }
  canvas.addEventListener('webglcontextlost', contextLost, false);
  canvas.addEventListener('pointerdown', pointerDown);
  canvas.addEventListener('pointermove', pointerMove);
  canvas.addEventListener('pointerup', endPointer);
  canvas.addEventListener('pointercancel', endPointer);
  canvas.addEventListener('lostpointercapture', endPointer);
  document.addEventListener('visibilitychange', visibilityChanged);
  window.addEventListener('resize', schedule);
  const resizeObserver = typeof window.ResizeObserver === 'function' ? new window.ResizeObserver(schedule) : null;
  resizeObserver?.observe(canvas);
  const intersectionObserver = typeof window.IntersectionObserver === 'function' ? new window.IntersectionObserver((entries) => {
    visible = entries[entries.length - 1].isIntersecting;
    if (!visible) cancelFrame();
    else if (dirty) schedule();
  }) : null;
  intersectionObserver?.observe(canvas);

  return {
    setDraft(input) {
      if (disposed) return;
      const next = readDraft(input);
      if (unavailable) { draft = next; return; }
      const mesh = buildMesh(next);
      const nextBuffer = gl.createBuffer();
      if (!nextBuffer) { fail(new Error('无法分配织物几何缓冲区。')); return; }
      gl.bindBuffer(gl.ARRAY_BUFFER, nextBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, mesh, gl.STATIC_DRAW);
      if (gl.getError() !== gl.NO_ERROR) {
        gl.deleteBuffer(nextBuffer);
        fail(new Error('WebGL 织物几何上传失败。'));
        return;
      }
      if (buffer) gl.deleteBuffer(buffer);
      buffer = nextBuffer;
      vertexCount = mesh.length / STRIDE;
      draft = next;
      schedule();
    },
    setView(next) {
      if (disposed) return;
      if (next !== 'perspective' && next !== 'top') throw new TypeError('视角须为 perspective 或 top。');
      endPointer();
      view = next;
      yaw = DEFAULT_YAW;
      elevation = DEFAULT_ELEVATION;
      canvas.style.cursor = unavailable ? previousCursor : next === 'top' ? 'default' : 'grab';
      canvas.style.touchAction = unavailable ? previousTouchAction : next === 'top' ? 'pan-y' : 'none';
      schedule();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelFrame();
      endPointer();
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      canvas.removeEventListener('webglcontextlost', contextLost, false);
      canvas.removeEventListener('pointerdown', pointerDown);
      canvas.removeEventListener('pointermove', pointerMove);
      canvas.removeEventListener('pointerup', endPointer);
      canvas.removeEventListener('pointercancel', endPointer);
      canvas.removeEventListener('lostpointercapture', endPointer);
      document.removeEventListener('visibilitychange', visibilityChanged);
      window.removeEventListener('resize', schedule);
      if (gl && !gl.isContextLost()) {
        if (buffer) gl.deleteBuffer(buffer);
        if (program) gl.deleteProgram(program);
      }
      canvas.style.cursor = previousCursor;
      canvas.style.touchAction = previousTouchAction;
      canvas.style.userSelect = previousDrag;
      buffer = null;
      program = null;
      draft = null;
    },
  };
}
