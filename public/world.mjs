import { sunPosition } from './engine/solar.mjs';
import { shadowPolygon } from './engine/geometry.mjs';

const SVG_NS = 'http://www.w3.org/2000/svg';
const UNIT = 16;
const COS = Math.sqrt(3) / 2;
const SIN = 0.5;
const INK = '#334d42';
const ACCENT = '#267f70';
const FONT = '"PingFang SC", "Microsoft YaHei", system-ui, sans-serif';
const KINDS = { building: '建筑', tree: '树冠', sail: '遮阳帆', zone: '使用区域' };
const EXPOSURE_COLORS = ['#527f91', '#8db5ab', '#ded7a6', '#e6ae7b', '#cd7459'];
let viewSequence = 0;

function clamp(value, minimum, maximum) {
  return Math.max(minimum, Math.min(maximum, value));
}

function project(x, z, height = 0) {
  return { x: (x - z) * COS * UNIT, y: (x + z) * SIN * UNIT - height * UNIT };
}

function corners(rectangle, height = 0, inset = 0) {
  const halfWidth = Math.max(0, rectangle.width / 2 - inset);
  const halfDepth = Math.max(0, rectangle.depth / 2 - inset);
  return [
    project(rectangle.x - halfWidth, rectangle.z - halfDepth, height),
    project(rectangle.x + halfWidth, rectangle.z - halfDepth, height),
    project(rectangle.x + halfWidth, rectangle.z + halfDepth, height),
    project(rectangle.x - halfWidth, rectangle.z + halfDepth, height),
  ];
}

function polygonPath(points) {
  return points.length ? `M${points.map(point => `${point.x.toFixed(2)},${point.y.toFixed(2)}`).join('L')}Z` : '';
}

function ellipsePath(object, height = object.height, scale = 1, offsetX = 0, offsetZ = 0) {
  return polygonPath(Array.from({ length: 64 }, (_, index) => {
    const angle = index / 64 * Math.PI * 2;
    return project(
      object.x + offsetX + Math.cos(angle) * object.width / 2 * scale,
      object.z + offsetZ + Math.sin(angle) * object.depth / 2 * scale,
      height,
    );
  }));
}

function timeLabel(hour) {
  const minutes = Math.round(hour * 60);
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

function measureText(text, fontSize) {
  return Array.from(String(text)).reduce((width, character) => width + (/[^\u0000-\u00ff]/.test(character) ? fontSize : fontSize * 0.57), 0);
}

function exposureColor(hours) {
  const position = clamp(hours / 14, 0, 1) * (EXPOSURE_COLORS.length - 1);
  const index = Math.min(Math.floor(position), EXPOSURE_COLORS.length - 2);
  const fraction = position - index;
  const first = EXPOSURE_COLORS[index];
  const second = EXPOSURE_COLORS[index + 1];
  const channels = [1, 3, 5].map(offset => Math.round(
    parseInt(first.slice(offset, offset + 2), 16) * (1 - fraction)
      + parseInt(second.slice(offset, offset + 2), 16) * fraction,
  ));
  return `rgb(${channels.join(',')})`;
}

function routeColor(transmission) {
  const shaded = [38, 127, 112];
  const sunlit = [226, 137, 65];
  const channels = shaded.map((channel, index) => Math.round(channel * (1 - transmission) + sunlit[index] * transmission));
  return `rgb(${channels.join(',')})`;
}

function boundsOf(points) {
  const horizontal = points.map(point => point.x);
  const vertical = points.map(point => point.y);
  return {
    x: Math.min(...horizontal), y: Math.min(...vertical),
    width: Math.max(...horizontal) - Math.min(...horizontal),
    height: Math.max(...vertical) - Math.min(...vertical),
  };
}

function overlapArea(first, second, padding = 0) {
  const width = Math.max(0, Math.min(first.x + first.width, second.x + second.width + padding) - Math.max(first.x, second.x - padding));
  const height = Math.max(0, Math.min(first.y + first.height, second.y + second.height + padding) - Math.max(first.y, second.y - padding));
  return width * height;
}

export function createWorldView(svg, { onSelect = () => {}, onMove = () => {}, onPlace = () => {}, onRoutePoint = () => {}, onRouteCursor = () => {}, onRouteCancel = () => {}, readOnly = false } = {}) {
  if (!svg || svg.namespaceURI !== SVG_NS || svg.localName !== 'svg') {
    throw new TypeError('createWorldView 需要一个 SVG 元素');
  }

  const document = svg.ownerDocument;
  const window = document.defaultView;
  const prefix = `commonshade-${++viewSequence}`;
  const identifiers = Object.fromEntries(['ground', 'paper', 'tree', 'treeAdded', 'roof', 'sail', 'shadow', 'cardShadow', 'exposure'].map(name => [name, `${prefix}-${name}`]));
  const originalAttributes = new Map(['viewBox', 'preserveAspectRatio', 'role', 'aria-label', 'aria-describedby', 'tabindex'].map(name => [name, svg.getAttribute(name)]));
  const originalStyles = new Map(['touch-action', 'user-select', 'cursor'].map(name => [name, { value: svg.style.getPropertyValue(name), priority: svg.style.getPropertyPriority(name) }]));
  const originalChildren = [...svg.childNodes];
  const requestFrame = window?.requestAnimationFrame?.bind(window) ?? (callback => setTimeout(callback, 16));
  const cancelFrame = window?.cancelAnimationFrame?.bind(window) ?? clearTimeout;
  let state = null;
  let viewport = null;
  let press = null;
  let pendingFrame = null;
  let destroyed = false;
  let placementPoint = null;
  let placementLayer = null;
  let annotationScale = 1;
  let screenWidth = 0;
  let screenHeight = 0;

  function routePicking() {
    return !readOnly && state?.layer === 'shadows' && (state?.route?.pick === 'start' || state?.route?.pick === 'end');
  }

  function routePickEnabled() {
    return routePicking() && !state.route.disabled;
  }

  function viewCursor() {
    if (routePicking()) return state.route.disabled ? 'wait' : 'crosshair';
    return press?.moved && press.draggable ? 'grabbing' : state?.placing ? 'crosshair' : 'default';
  }

  function validRoutePoint(point) {
    return point && Number.isFinite(point.x) && Number.isFinite(point.z) && insideGround(point);
  }

  function routeVisible() {
    return state?.layer === 'shadows' && Boolean(validRoutePoint(state.route?.start) || validRoutePoint(state.route?.end)
      || routePicking() && validRoutePoint(state.route?.cursor));
  }

  function element(name, attributes = {}, children = []) {
    const node = document.createElementNS(SVG_NS, name);
    for (const [key, value] of Object.entries(attributes)) {
      if (value !== undefined && value !== null) node.setAttribute(key, String(value));
    }
    for (const child of children) {
      if (child !== undefined && child !== null) node.append(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  }

  function text(content, x, y, attributes = {}) {
    return element('text', { x, y, fill: INK, 'font-size': 12, 'pointer-events': 'none', ...attributes }, [String(content)]);
  }

  function path(points, attributes = {}) {
    return element('path', { d: polygonPath(points), ...attributes });
  }

  function line(start, end, attributes = {}) {
    return element('line', { x1: start.x, y1: start.y, x2: end.x, y2: end.y, ...attributes });
  }

  function gradient(name, stops, attributes = {}) {
    return element('linearGradient', { id: identifiers[name], x1: '0%', y1: '0%', x2: '75%', y2: '100%', ...attributes }, stops.map(([offset, color]) => element('stop', { offset, 'stop-color': color })));
  }

  const description = element('desc', { id: `${prefix}-description` }, [
    readOnly
      ? '等轴测场地模型，单位为米。东向右下，南向左下，北向右上。点击或聚焦设施和使用区域查看详情；此场地为只读演示。'
      : '等轴测场地模型，单位为米。东向右下，南向左下，北向右上。点击设施或使用区域查看详情；使用区域与新增设施可拖动，也可聚焦后按方向键移动，Shift 加大步长。既有设施固定，可通过表单编辑。',
  ]);
  const definitions = element('defs', {}, [
    gradient('paper', [['0%', '#fffef9'], ['100%', '#f4f4eb']]),
    gradient('roof', [['0%', '#fffffb'], ['100%', '#eeeee3']]),
    gradient('tree', [['0%', '#cbd9ab'], ['46%', '#abc18f'], ['100%', '#89a877']]),
    gradient('treeAdded', [['0%', '#c4d9b2'], ['46%', '#9dbe9b'], ['100%', '#78a387']]),
    gradient('sail', [['0%', '#fbf2d9'], ['48%', '#f2e0b8'], ['100%', '#d6bf90']]),
    gradient('exposure', EXPOSURE_COLORS.map((color, index) => [`${index / (EXPOSURE_COLORS.length - 1) * 100}%`, color]), { x2: '100%', y2: '0%' }),
    element('filter', { id: identifiers.shadow, x: '-20%', y: '-20%', width: '140%', height: '140%', 'color-interpolation-filters': 'sRGB' }, [
      element('feGaussianBlur', { stdDeviation: 0.9 }),
    ]),
    element('filter', { id: identifiers.cardShadow, x: '-30%', y: '-40%', width: '160%', height: '190%', 'color-interpolation-filters': 'sRGB' }, [
      element('feDropShadow', { dx: 0, dy: 2, stdDeviation: 3, 'flood-color': '#2f493b', 'flood-opacity': 0.1 }),
    ]),
    element('clipPath', { id: identifiers.ground, clipPathUnits: 'userSpaceOnUse' }),
  ]);
  const root = element('g', { id: `${prefix}-scene`, 'font-family': FONT, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
  svg.replaceChildren(description, definitions, root);
  svg.setAttribute('role', 'group');
  svg.setAttribute('aria-label', '共荫 · 可交互场地模型');
  svg.setAttribute('aria-describedby', `${prefix}-description`);
  svg.setAttribute('tabindex', '0');
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.style.setProperty('touch-action', 'none');
  svg.style.setProperty('user-select', 'none');

  function entityGroup(entity, title, draggable = false) {
    const group = element('g', {
      'data-entity-id': entity.id,
      'data-draggable': draggable && !routePicking(),
      cursor: routePicking() ? 'not-allowed' : press?.moved && press?.draggable ? 'grabbing' : draggable ? 'grab' : 'pointer',
      role: 'button', tabindex: routePicking() ? -1 : 0,
      'aria-label': title,
      'aria-pressed': state.selectedId === entity.id,
      'aria-disabled': routePicking() ? true : undefined,
    }, [element('title', {}, [title])]);
    group.style.setProperty('outline', 'none');
    return group;
  }

  function movementDescription(added) {
    if (readOnly) return '，位置只读';
    return added ? '，可拖动' : '，固定设施';
  }

  function renderGround(scene, ground, sun) {
    const groundGroup = element('g', { 'aria-hidden': 'true', 'data-layer': 'ground' });
    groundGroup.append(path(ground.map(point => ({ x: point.x + 2, y: point.y + 15 })), {
      fill: '#3b5746', opacity: 0.065, filter: `url(#${identifiers.shadow})`,
    }));
    const lowered = ground.map(point => ({ x: point.x, y: point.y + 9 }));
    groundGroup.append(
      path([ground[1], ground[2], lowered[2], lowered[1]], { fill: '#d9ddcf', stroke: '#c9d0c0', 'stroke-width': 0.65 }),
      path([ground[2], ground[3], lowered[3], lowered[2]], { fill: '#e4e6da', stroke: '#c9d0c0', 'stroke-width': 0.65 }),
      path(ground, { fill: `url(#${identifiers.paper})`, stroke: '#c9d1c1', 'stroke-width': 1.1 }),
    );
    if (sun.up <= 0) groundGroup.append(path(ground, { fill: '#d1dee3', opacity: 0.18 }));
    const grid = element('g', { 'clip-path': `url(#${identifiers.ground})`, fill: 'none', stroke: '#9ea997', 'stroke-width': 0.6 });
    const spacing = Math.max(2, Math.ceil(Math.max(scene.bounds.width, scene.bounds.depth) / 70 / 2) * 2);
    for (let x = spacing; x < scene.bounds.width; x += spacing) {
      grid.append(line(project(x, 0), project(x, scene.bounds.depth), { opacity: x % 10 === 0 ? 0.29 : 0.14 }));
    }
    for (let z = spacing; z < scene.bounds.depth; z += spacing) {
      grid.append(line(project(0, z), project(scene.bounds.width, z), { opacity: z % 10 === 0 ? 0.29 : 0.14 }));
    }
    groundGroup.append(grid);
    const inset = Math.min(0.45, scene.bounds.width / 8, scene.bounds.depth / 8);
    groundGroup.append(path(corners({ x: scene.bounds.width / 2, z: scene.bounds.depth / 2, width: scene.bounds.width, depth: scene.bounds.depth }, 0, inset), { fill: 'none', stroke: '#a9b39f', 'stroke-width': 0.55, opacity: 0.4 }));
    root.append(groundGroup);
  }

  function renderExposure(scene, comparison, baseline) {
    const grid = (baseline ? comparison?.baseline : comparison?.proposal)?.grid;
    if (!grid?.values || !Number.isFinite(grid.cellSize) || grid.cellSize <= 0) return false;
    const layer = element('g', { 'data-layer': 'exposure', 'aria-hidden': 'true', 'clip-path': `url(#${identifiers.ground})` });
    const rows = Math.min(grid.rows, Math.ceil(scene.bounds.depth / grid.cellSize));
    const cols = Math.min(grid.cols, Math.ceil(scene.bounds.width / grid.cellSize));
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < cols; column += 1) {
        const hours = grid.values[row * grid.cols + column];
        if (!Number.isFinite(hours)) continue;
        const left = column * grid.cellSize;
        const top = row * grid.cellSize;
        const right = Math.min(left + grid.cellSize, scene.bounds.width);
        const bottom = Math.min(top + grid.cellSize, scene.bounds.depth);
        layer.append(path([project(left, top), project(right, top), project(right, bottom), project(left, bottom)], {
          fill: exposureColor(hours), 'fill-opacity': 0.8,
          stroke: '#fffdf5', 'stroke-opacity': 0.18, 'stroke-width': 0.5,
        }));
      }
    }
    root.append(layer);
    return true;
  }

  function renderShadows(objects, sun, exposure) {
    if (sun.up <= 0) return;
    const layer = element('g', { 'data-layer': 'shadows', 'aria-hidden': 'true', 'clip-path': `url(#${identifiers.ground})`, 'pointer-events': 'none' });
    for (const object of objects) {
      const polygon = shadowPolygon(object, sun);
      if (!polygon?.length) continue;
      const opacity = (1 - clamp(object.transmission ?? 0, 0, 1)) * (exposure ? 0.12 : 0.26);
      layer.append(path(polygon.map(point => project(point.x, point.z)), {
        fill: '#475d57', opacity, filter: `url(#${identifiers.shadow})`,
      }));
    }
    root.append(layer);
  }

  function renderZone(zone) {
    const selected = state.selectedId === zone.id;
    const title = `${zone.label}，${zone.people} 人，${timeLabel(zone.start)} 至 ${timeLabel(zone.end)}，${zone.width} × ${zone.depth} 米${movementDescription(true)}`;
    const group = entityGroup(zone, title, !readOnly);
    const points = corners(zone);
    group.append(path(points, { fill: zone.color, 'fill-opacity': selected ? 0.18 : 0.09, stroke: zone.color, 'stroke-width': selected ? 2.3 : 1.2 }));
    group.append(path(points, { fill: 'none', stroke: zone.color, 'stroke-width': 3.5, class: 'cs-hover', opacity: 0, 'pointer-events': 'none' }));
    for (let index = 0; index < points.length; index += 1) {
      const point = points[index];
      const previous = points[(index + points.length - 1) % points.length];
      const next = points[(index + 1) % points.length];
      const reach = target => {
        const fraction = Math.min(0.2, 9 / Math.hypot(target.x - point.x, target.y - point.y));
        return { x: point.x + (target.x - point.x) * fraction, y: point.y + (target.y - point.y) * fraction };
      };
      group.append(element('path', { d: `M${reach(previous).x},${reach(previous).y}L${point.x},${point.y}L${reach(next).x},${reach(next).y}`, fill: 'none', stroke: zone.color, 'stroke-width': 2.5 }));
    }
    return group;
  }

  function routeProfile(route) {
    const result = route.result;
    if (route.disabled || result?.status !== 'ready' || !validRoutePoint(route.start) || !validRoutePoint(route.end)) return null;
    const length = Math.hypot(route.end.x - route.start.x, route.end.z - route.start.z);
    const tolerance = Math.max(1, length) * 1e-9;
    if (length <= 1e-6 || !Number.isFinite(result.lengthMetres) || Math.abs(result.lengthMetres - length) > tolerance) return null;
    for (const endpoint of ['start', 'end']) {
      if (result.route?.[endpoint]?.x !== route[endpoint].x || result.route?.[endpoint]?.z !== route[endpoint].z) return null;
    }
    if (result.context?.hour !== state.hour
      || ['latitude', 'longitude', 'utcOffset', 'date'].some(key => result.context?.site?.[key] !== state.scene.site[key])) return null;
    if (!Array.isArray(result.samples) || !result.samples.length || result.samples.length > 2048) return null;
    let previous = 0;
    for (const sample of result.samples) {
      if (!sample || !Number.isFinite(sample.fromMetres) || !Number.isFinite(sample.toMetres)
        || Math.abs(sample.fromMetres - previous) > tolerance || sample.toMetres <= sample.fromMetres
        || sample.toMetres > length + tolerance
        || ['baselineTransmission', 'proposalTransmission'].some(key => !Number.isFinite(sample[key]) || sample[key] < 0 || sample[key] > 1)) return null;
      previous = sample.toMetres;
    }
    return Math.abs(previous - length) <= tolerance ? result : null;
  }

  function renderRoute() {
    if (!routeVisible()) return;
    const { route, baseline } = state;
    const scale = annotationScale;
    const profile = routeProfile(route);
    const layer = element('g', { 'data-layer': 'route', 'aria-hidden': 'true', 'pointer-events': 'none' });
    if (validRoutePoint(route.start) && validRoutePoint(route.end)) {
      const start = project(route.start.x, route.start.z);
      const end = project(route.end.x, route.end.z);
      layer.append(line(start, end, { stroke: '#fffef9', 'stroke-width': 7 * scale, 'stroke-opacity': 0.9 }));
      if (profile) {
        const pointAt = metres => project(
          route.start.x + (route.end.x - route.start.x) * metres / profile.lengthMetres,
          route.start.z + (route.end.z - route.start.z) * metres / profile.lengthMetres,
        );
        profile.samples.forEach((sample, index) => layer.append(line(pointAt(sample.fromMetres), pointAt(sample.toMetres), {
          'data-route-segment': index,
          stroke: routeColor(baseline ? sample.baselineTransmission : sample.proposalTransmission),
          'stroke-width': 4 * scale, 'stroke-linecap': 'butt',
        })));
      } else {
        layer.append(line(start, end, { stroke: '#71817d', 'stroke-width': 3 * scale, 'stroke-dasharray': `${6 * scale} ${5 * scale}` }));
      }
    }
    for (const [endpoint, label] of [['start', '起'], ['end', '终']]) {
      if (!validRoutePoint(route[endpoint])) continue;
      const point = project(route[endpoint].x, route[endpoint].z);
      layer.append(element('g', { 'data-route-point': endpoint }, [
        element('circle', {
          cx: point.x, cy: point.y, r: 9 * scale, fill: '#fffef9', stroke: '#61766f', 'stroke-width': 1.5 * scale,
          'stroke-dasharray': profile ? undefined : `${2.5 * scale} ${2 * scale}`,
        }),
        text(label, point.x, point.y + 3.5 * scale, { 'font-size': 10 * scale, 'font-weight': 600, 'text-anchor': 'middle' }),
      ]));
    }
    root.append(layer);
  }

  function renderRouteCursor() {
    if (!routePicking() || !validRoutePoint(state.route.cursor)) return;
    const { route } = state;
    const point = project(route.cursor.x, route.cursor.z);
    const scale = annotationScale;
    root.append(element('g', { 'data-layer': 'route-cursor', 'aria-hidden': 'true', 'pointer-events': 'none' }, [
      element('circle', { 'data-route-cursor': route.pick, cx: point.x, cy: point.y, r: 11 * scale, fill: '#fffef9', 'fill-opacity': 0.92, stroke: '#365f52', 'stroke-width': 2 * scale, 'stroke-dasharray': `${3 * scale} ${2 * scale}` }),
      line({ x: point.x - 6 * scale, y: point.y }, { x: point.x + 6 * scale, y: point.y }, { stroke: '#365f52', 'stroke-width': 1.4 * scale }),
      line({ x: point.x, y: point.y - 6 * scale }, { x: point.x, y: point.y + 6 * scale }, { stroke: '#365f52', 'stroke-width': 1.4 * scale }),
      text(route.pick === 'start' ? '地面起点光标' : '地面终点光标', point.x + 13 * scale, point.y - 9 * scale, { 'font-size': 10 * scale, 'font-weight': 600, stroke: '#fffef9', 'stroke-width': 3 * scale, 'paint-order': 'stroke fill' })
    ]));
  }

  function addHighlight(group, object, outline) {
    const selected = state.selectedId === object.id;
    if (selected || object.added) {
      const footprint = object.kind === 'tree' ? ellipsePath(object, 0, 1.04) : polygonPath(corners(object, 0, -0.13));
      group.append(element('path', {
        d: footprint, fill: 'none', stroke: ACCENT, 'stroke-width': selected ? 1.8 : 0.9,
        'stroke-dasharray': selected ? '5 3' : '3 4', opacity: selected ? 0.8 : 0.45, 'pointer-events': 'none',
      }));
    }
    group.append(element('path', { d: outline, fill: 'none', stroke: ACCENT, 'stroke-width': selected ? 2.6 : 2, class: selected ? undefined : 'cs-hover', opacity: selected ? 1 : 0, 'pointer-events': 'none' }));
  }

  function renderBuilding(object) {
    const base = corners(object);
    const roof = corners(object, object.height);
    const group = entityGroup(object, `${object.added ? '新增' : '既有'}建筑，${object.width} × ${object.depth} 米，高 ${object.height} 米${movementDescription(object.added === true)}`, object.added === true && !readOnly);
    group.append(
      path([base[1], base[2], roof[2], roof[1]], { fill: '#d8dcd2', stroke: '#b9c3b5', 'stroke-width': 0.8 }),
      path([base[2], base[3], roof[3], roof[2]], { fill: '#e9e9df', stroke: '#c1c8bb', 'stroke-width': 0.8 }),
    );
    const courses = Math.min(4, Math.floor(object.height / 2.8));
    for (let course = 1; course <= courses; course += 1) {
      const points = corners(object, object.height * course / (courses + 1));
      group.append(line(points[1], points[2], { stroke: '#bac3b5', 'stroke-width': 0.65, opacity: 0.55 }));
      group.append(line(points[2], points[3], { stroke: '#c4cbbd', 'stroke-width': 0.65, opacity: 0.65 }));
    }
    group.append(path(roof, { fill: `url(#${identifiers.roof})`, stroke: '#b8c3b0', 'stroke-width': 0.9 }));
    if (object.width > 1.5 && object.depth > 1.5) {
      group.append(path(corners(object, object.height, 0.28), { fill: 'none', stroke: '#d5dacb', 'stroke-width': 0.8 }));
      group.append(line(roof[3], roof[2], { stroke: '#fffef8', 'stroke-width': 1.4 }));
    }
    addHighlight(group, object, polygonPath([roof[0], roof[1], base[1], base[2], base[3], roof[3]]));
    return group;
  }

  function renderTree(object, index) {
    const transmission = Number.isFinite(object.transmission) ? object.transmission : 0.15;
    const group = entityGroup(object, `${object.added ? '新增' : '既有'}树冠，冠幅 ${object.width} × ${object.depth} 米，冠面高 ${object.height} 米，透射率 ${Math.round(transmission * 100)}%${movementDescription(object.added === true)}`, object.added === true && !readOnly);
    const foot = project(object.x, object.z);
    const trunkTop = project(object.x, object.z, Math.max(0, object.height - 0.28));
    const thickness = Math.min(0.45, object.height * 0.16);
    group.append(
      element('path', { d: ellipsePath({ ...object, width: 0.7, depth: 0.7 }, 0), fill: '#5b6e50', opacity: 0.16 }),
      line(foot, trunkTop, { stroke: '#8b8162', 'stroke-width': clamp(object.width * 0.55, 2.2, 5) }),
      line({ x: foot.x - 0.7, y: foot.y - 1 }, { x: trunkTop.x - 0.7, y: trunkTop.y }, { stroke: '#c4b99b', 'stroke-width': 1 }),
    );
    const crown = element('g', { opacity: routeVisible() ? 0.5 : undefined });
    crown.append(
      element('path', { d: ellipsePath(object, object.height - thickness), fill: object.added ? '#6d9379' : '#7c966c', stroke: object.added ? '#73997f' : '#8a9f75', 'stroke-width': 0.7 }),
      element('path', { d: ellipsePath(object), fill: `url(#${object.added ? identifiers.treeAdded : identifiers.tree})`, stroke: object.added ? '#7a9f82' : '#92aa7e', 'stroke-width': 0.75 }),
    );
    const clipId = `${prefix}-crown-${index}`;
    group.append(element('clipPath', { id: clipId, clipPathUnits: 'userSpaceOnUse' }, [element('path', { d: ellipsePath(object, object.height, 0.96) })]));
    const texture = element('g', { 'clip-path': `url(#${clipId})`, 'pointer-events': 'none' });
    const lobes = [
      [-0.16, -0.13, 0.57, '#dbe5bd', 0.36],
      [0.17, -0.13, 0.5, '#c1d3a6', 0.35],
      [-0.13, 0.19, 0.5, '#afc79b', 0.3],
      [0.18, 0.16, 0.49, '#8cae82', 0.22],
    ];
    for (const [offsetX, offsetZ, scale, fill, opacity] of lobes) {
      texture.append(element('path', { d: ellipsePath(object, object.height, scale, object.width * offsetX, object.depth * offsetZ), fill, opacity }));
    }
    texture.append(element('path', { d: ellipsePath(object, object.height, 0.73, -object.width * 0.035, -object.depth * 0.035), fill: 'none', stroke: '#f1f4db', 'stroke-width': 0.8, opacity: 0.32 }));
    crown.append(texture);
    group.append(crown);
    addHighlight(group, object, ellipsePath(object));
    return group;
  }

  function renderSail(object) {
    const group = entityGroup(object, `${object.added ? '新增' : '既有'}遮阳帆，${object.width} × ${object.depth} 米，高 ${object.height} 米，透射率 ${Math.round(object.transmission * 100)}%${movementDescription(object.added === true)}`, object.added === true && !readOnly);
    const ground = corners(object);
    const roof = corners(object, object.height);
    for (let index = 0; index < ground.length; index += 1) {
      group.append(line(ground[index], roof[index], { stroke: '#929886', 'stroke-width': 1.7 }));
      group.append(element('circle', { cx: ground[index].x, cy: ground[index].y, r: 2, fill: '#929886', opacity: 0.6 }));
    }
    group.append(
      path(roof.map(point => ({ x: point.x, y: point.y + 2.1 })), { fill: '#ae9d7a', opacity: 0.5 }),
      path(roof, { fill: `url(#${identifiers.sail})`, stroke: '#b9a580', 'stroke-width': 0.9 }),
      path([roof[0], roof[1], roof[2]], { fill: '#fff9e8', opacity: 0.28 }),
      line(roof[0], roof[2], { stroke: '#c3b08a', 'stroke-width': 0.7, opacity: 0.65 }),
      line(roof[0], roof[3], { stroke: '#fff9e9', 'stroke-width': 1.3 }),
    );
    for (const point of roof) group.append(element('circle', { cx: point.x, cy: point.y, r: 1.8, fill: '#fdf9eb', stroke: '#ad9c7a', 'stroke-width': 0.7 }));
    addHighlight(group, object, polygonPath(roof));
    return group;
  }

  function renderAddedMarker(object) {
    const point = object.kind === 'tree'
      ? project(object.x + object.width * 0.28, object.z - object.depth * 0.24, object.height)
      : corners(object, object.height)[1];
    return element('g', { 'data-entity-id': object.id, 'aria-hidden': 'true' }, [
      element('circle', { cx: point.x, cy: point.y, r: 7, fill: '#fffef8', stroke: '#90afa1', 'stroke-width': 0.8 }),
      line({ x: point.x - 2.5, y: point.y }, { x: point.x + 2.5, y: point.y }, { stroke: ACCENT, 'stroke-width': 1.3 }),
      line({ x: point.x, y: point.y - 2.5 }, { x: point.x, y: point.y + 2.5 }, { stroke: ACCENT, 'stroke-width': 1.3 }),
    ]);
  }

  function renderLabels(scene, objects) {
    const scale = annotationScale;
    const compact = readOnly && screenWidth > 0 && screenWidth <= 360;
    const layer = element('g', { 'data-layer': 'labels' });
    const occupied = [];
    const obstacles = objects.map(object => boundsOf([...corners(object), ...corners(object, object.height)]));
    const labelArea = { x: viewport.x + 14 * scale, y: viewport.y + 60 * scale, width: viewport.width - 28 * scale, height: viewport.height - (compact ? 115 : screenWidth < 600 ? 145 : 125) * scale };
    const zones = [...scene.zones].sort((first, second) => (first.id === state.selectedId ? -1 : second.id === state.selectedId ? 1 : first.x + first.z - second.x - second.z));
    for (const zone of zones) {
      const anchor = project(zone.x, zone.z);
      const bottom = project(zone.x + zone.width / 2, zone.z + zone.depth / 2);
      const meta = `${zone.people} 人  ·  ${timeLabel(zone.start)}–${timeLabel(zone.end)}`;
      const width = (compact ? Math.max(72, measureText(zone.label, 13) + 32) : Math.max(150, measureText(zone.label, 13) + 38, measureText(meta, 10.5) + 28)) * scale;
      const height = (compact ? 28 : 48) * scale;
      const positions = [
        { x: bottom.x - width / 2, y: bottom.y + 11 * scale },
        { x: anchor.x + 28 * scale, y: anchor.y - height / 2 },
        { x: anchor.x - width - 28 * scale, y: anchor.y - height / 2 },
        { x: anchor.x - width / 2, y: anchor.y - height - 22 * scale },
        { x: bottom.x + 20 * scale, y: bottom.y + 12 * scale },
        { x: bottom.x - width - 20 * scale, y: bottom.y + 12 * scale },
        { x: anchor.x - width / 2, y: bottom.y + 68 * scale },
      ];
      if (compact) {
        for (const vertical of [0, 0.5, 1]) {
          for (const horizontal of [0, 0.5, 1]) {
            positions.push({
              x: labelArea.x + (labelArea.width - width) * horizontal,
              y: labelArea.y + (labelArea.height - height) * vertical,
            });
          }
        }
      }
      const candidates = positions.map(candidate => ({
        x: clamp(candidate.x, labelArea.x, Math.max(labelArea.x, labelArea.x + labelArea.width - width)),
        y: clamp(candidate.y, labelArea.y, Math.max(labelArea.y, labelArea.y + labelArea.height - height)),
        width, height,
      }));
      const score = candidate => occupied.reduce((total, box) => total + overlapArea(candidate, box, (compact ? 5 : 9) * scale) * (compact ? 100 : 12), 0)
        + obstacles.reduce((total, box) => total + overlapArea(candidate, box, 3 * scale) * 1.3, 0)
        + Math.hypot(candidate.x + width / 2 - anchor.x, candidate.y + height / 2 - anchor.y) * 3;
      const box = candidates.reduce((best, candidate) => score(candidate) < score(best) ? candidate : best, candidates[0]);
      occupied.push(box);
      const connection = { x: clamp(anchor.x, box.x + 10 * scale, box.x + width - 10 * scale), y: clamp(anchor.y, box.y + 8 * scale, box.y + height - 8 * scale) };
      const group = element('g', {
        'data-entity-id': zone.id,
        'data-draggable': !readOnly && !routePicking(),
        'aria-hidden': 'true',
        cursor: routePicking() ? 'not-allowed' : press?.moved && press?.draggable ? 'grabbing' : readOnly ? 'pointer' : 'grab',
      });
      group.append(
        line(anchor, connection, { stroke: zone.color, 'stroke-width': 0.9, opacity: 0.65, 'pointer-events': 'none' }),
        element('circle', { cx: anchor.x, cy: anchor.y, r: 2.3, fill: '#fffdf5', stroke: zone.color, 'stroke-width': 1.2, 'pointer-events': 'none' }),
        element('rect', { x: box.x, y: box.y, width, height, rx: 7 * scale, fill: '#fffef9', 'fill-opacity': 0.97, stroke: state.selectedId === zone.id ? zone.color : '#d8dfd1', 'stroke-width': (state.selectedId === zone.id ? 1.5 : 0.8) * scale, filter: `url(#${identifiers.cardShadow})` }),
        element('rect', { x: box.x + 11 * scale, y: box.y + (compact ? 8 : 11) * scale, width: 3 * scale, height: (compact ? 12 : 25) * scale, rx: 1.5 * scale, fill: zone.color }),
        text(zone.label, box.x + 22 * scale, box.y + (compact ? 18 : 20) * scale, { 'font-size': 13 * scale, 'font-weight': 600 }),
      );
      if (!compact) group.append(text(meta, box.x + 22 * scale, box.y + 36 * scale, { 'font-size': 10.5 * scale, fill: '#71806f', 'font-variant-numeric': 'tabular-nums' }));
      layer.append(group);
    }
    const selected = objects.find(object => object.id === state.selectedId);
    if (selected) {
      const anchor = project(selected.x, selected.z, selected.height);
      const label = `${selected.added ? '新增' : '既有'}${KINDS[selected.kind]}`;
      const meta = readOnly ? '位置只读' : selected.added ? '拖动调整位置' : '固定设施';
      const width = Math.max(120, measureText(label, 12) + 34) * scale;
      const top = boundsOf(corners(selected, selected.height)).y - 51 * scale;
      const left = clamp(anchor.x - width / 2, viewport.x + 14, viewport.x + viewport.width - width - 14);
      const group = element('g', { 'data-entity-id': selected.id, 'aria-hidden': 'true' });
      group.append(
        line({ x: anchor.x, y: top + 43 * scale }, anchor, { stroke: ACCENT, 'stroke-width': 0.8, opacity: 0.5 }),
        element('rect', { x: left, y: top, width, height: 42 * scale, rx: 7 * scale, fill: '#fffef9', stroke: '#8aafa0', 'stroke-width': 0.9 * scale, filter: `url(#${identifiers.cardShadow})` }),
        text(label, left + width / 2, top + 17 * scale, { 'font-size': 12 * scale, 'font-weight': 600, 'text-anchor': 'middle', fill: ACCENT }),
        text(meta, left + width / 2, top + 32 * scale, { 'font-size': 10 * scale, fill: '#7b8977', 'text-anchor': 'middle' }),
      );
      layer.append(group);
    }
    root.append(layer);
  }

  function renderFurniture(scene, sun, hasExposure) {
    const scale = annotationScale;
    const layer = element('g', { 'data-layer': 'annotations', 'aria-hidden': 'true', 'pointer-events': 'none' });
    const left = viewport.x + 20 * scale;
    const top = viewport.y + 24 * scale;
    layer.append(
      text(state.baseline ? '原有场地' : '共荫 · 场地提案', left, top, { 'font-size': 15, 'font-weight': 600, 'letter-spacing': 1.5 }),
      text(`${scene.bounds.width} × ${scene.bounds.depth} m  /  ${state.baseline ? 'BASELINE' : 'SITE MODEL'}`, left, top + 20 * scale, { 'font-size': 10, fill: '#87917e', 'letter-spacing': 1.3 }),
    );
    const sunX = viewport.x + viewport.width - 25 * scale;
    const sunY = top - 4 * scale;
    if (sun.up > 0) {
      layer.append(element('circle', { cx: sunX, cy: sunY, r: 6 * scale, fill: '#e4c782', 'fill-opacity': 0.3, stroke: '#b9a674', 'stroke-width': scale }));
      for (let index = 0; index < 8; index += 1) {
        const angle = index / 8 * Math.PI * 2;
        layer.append(line({ x: sunX + Math.cos(angle) * 9 * scale, y: sunY + Math.sin(angle) * 9 * scale }, { x: sunX + Math.cos(angle) * 12 * scale, y: sunY + Math.sin(angle) * 12 * scale }, { stroke: '#b6a576', 'stroke-width': 0.8 * scale }));
      }
    } else {
      layer.append(element('path', { d: `M3,-8A8,8 0 1,0 7,5A8,8 0 0,1 3,-8`, transform: `translate(${sunX} ${sunY}) scale(${scale})`, fill: '#aab9b9' }));
    }
    layer.append(
      text(timeLabel(state.hour), sunX - 22 * scale, top, { 'font-size': 16, 'text-anchor': 'end', 'font-variant-numeric': 'tabular-nums', fill: '#61725f' }),
      text(sun.up > 0 ? `太阳高度 ${Math.round(sun.altitude)}°` : '太阳位于地平线下', sunX + 12 * scale, top + 20 * scale, { 'font-size': 10, 'text-anchor': 'end', fill: '#87917e' }),
    );
    const bottom = viewport.y + viewport.height - 20 * scale;
    const scaleLength = Math.min(10, Math.max(1, Math.floor(scene.bounds.width / 3)));
    const scaleStart = { x: left, y: bottom - 24 * scale };
    const scaleEnd = { x: left + scaleLength * UNIT, y: scaleStart.y };
    layer.append(
      line(scaleStart, scaleEnd, { stroke: '#667c64', 'stroke-width': 1.4 }),
      line(scaleStart, { x: scaleStart.x, y: scaleStart.y - 5 * scale }, { stroke: '#667c64', 'stroke-width': 1.1 }),
      line(scaleEnd, { x: scaleEnd.x, y: scaleEnd.y - 5 * scale }, { stroke: '#667c64', 'stroke-width': 1.1 }),
      text('0', scaleStart.x, scaleStart.y + 15 * scale, { 'font-size': 10, fill: '#819078' }),
      text(`${scaleLength} m`, scaleEnd.x, scaleEnd.y + 15 * scale, { 'font-size': 10, fill: '#819078', 'text-anchor': 'end' }),
    );
    const compass = { x: viewport.x + viewport.width - 52 * scale, y: bottom - 25 * scale };
    const north = { x: compass.x + 21 * COS * scale, y: compass.y - 21 * SIN * scale };
    layer.append(
      line({ x: compass.x - 13 * COS * scale, y: compass.y + 13 * SIN * scale }, north, { stroke: '#789071', 'stroke-width': 1.1 }),
      path([north, { x: north.x - 8 * scale, y: north.y + scale }, { x: north.x - 3 * scale, y: north.y + 6 * scale }], { fill: '#647d60' }),
      element('circle', { cx: compass.x, cy: compass.y, r: 2.4 * scale, fill: '#f9faf1', stroke: '#90a086', 'stroke-width': 0.8 }),
      text('北 N', north.x + 6 * scale, north.y - 5 * scale, { 'font-size': 11, fill: '#6d8367' }),
      text('等轴测 / 米', compass.x, bottom + 4 * scale, { 'font-size': 9, 'text-anchor': 'middle', fill: '#95a08c' }),
    );
    if (state.layer === 'exposure') {
      const width = Math.min(200 * scale, viewport.width * 0.34);
      const x = viewport.x + viewport.width / 2 - width / 2;
      layer.append(
        text(hasExposure ? (screenWidth < 600 ? '直晒等效时长' : '直晒等效时长 · 06:00–20:00') : '暴露分布计算中…', x + width / 2, bottom - 39 * scale, { 'font-size': 10.5, 'text-anchor': 'middle', fill: '#71816b' }),
        element('rect', { x, y: bottom - 28 * scale, width, height: 7 * scale, rx: 3.5 * scale, fill: `url(#${identifiers.exposure})`, opacity: hasExposure ? 1 : 0.35 }),
        text('0', x, bottom - 7 * scale, { 'font-size': 9.5, fill: '#87917e' }),
        text('7', x + width / 2, bottom - 7 * scale, { 'font-size': 9.5, 'text-anchor': 'middle', fill: '#87917e' }),
        text('14 小时', x + width, bottom - 7 * scale, { 'font-size': 9.5, 'text-anchor': 'end', fill: '#87917e' }),
      );
    } else {
      const hint = routePicking()
        ? state.route.disabled ? '日照尺更新中…' : screenWidth < 600 ? '方向键移动 · Enter 确认 · Esc 取消'
          : '点地面或用方向键移动光标 · Shift 2 米 · Enter 确认 · Esc 取消'
        : state.placing
        ? `点击地面，放置${KINDS[state.placing] ?? '设施'}`
        : readOnly ? '点击查看场地要素' : '点击查看 · 拖动新增设施';
      layer.append(text(hint, viewport.x + viewport.width / 2, bottom - 13 * scale, { 'font-size': 11, 'text-anchor': 'middle', fill: '#889580' }));
    }
    for (const label of layer.querySelectorAll('text')) label.setAttribute('font-size', Number(label.getAttribute('font-size')) * scale);
    root.append(layer);
  }

  function updatePlacement(point = placementPoint) {
    placementPoint = point;
    if (!placementLayer) return;
    placementLayer.replaceChildren();
    if (routePicking() || !state?.placing || !point || !insideGround(point) || press) return;
    const center = project(point.x, point.z);
    const marker = { x: point.x, z: point.z, width: 1.4, depth: 1.4, height: 0 };
    placementLayer.append(
      element('path', { d: ellipsePath(marker), fill: '#f8fff6', 'fill-opacity': 0.8, stroke: ACCENT, 'stroke-width': 1.2 }),
      line(project(point.x - 0.95, point.z), project(point.x + 0.95, point.z), { stroke: ACCENT, 'stroke-width': 1 }),
      line(project(point.x, point.z - 0.95), project(point.x, point.z + 0.95), { stroke: ACCENT, 'stroke-width': 1 }),
      text(`放置${KINDS[state.placing] ?? '设施'}`, center.x, center.y - 22 * annotationScale, { 'font-size': 11 * annotationScale, 'text-anchor': 'middle', 'font-weight': 600, fill: ACCENT, stroke: '#fffef8', 'stroke-width': 4 * annotationScale, 'paint-order': 'stroke fill' }),
    );
  }

  function render(nextState) {
    if (destroyed) return;
    const focusedId = root.contains(document.activeElement)
      ? document.activeElement.closest?.('[data-entity-id]')?.getAttribute('data-entity-id')
      : null;
    state = { hour: 14, layer: 'shadows', baseline: false, placing: null, ...nextState };
    const { scene, hour, comparison, baseline } = state;
    if (readOnly) state.placing = null;
    if (press && (press.routePick || routePicking())
      && (press.routePick !== state.route?.pick || !routePickEnabled())) finishPress();
    const objects = scene.objects.filter(object => !baseline || !object.added);
    // Hidden interventions still reserve height so comparisons keep the same camera.
    const roofReserve = Math.max(6, ...scene.objects.map(object => object.height));
    viewport = {
      x: -scene.bounds.depth * COS * UNIT - 92,
      y: -roofReserve * UNIT - 90,
      width: (scene.bounds.width + scene.bounds.depth) * COS * UNIT + 184,
      height: (scene.bounds.width + scene.bounds.depth) * SIN * UNIT + roofReserve * UNIT + 224,
    };
    svg.setAttribute('viewBox', `${viewport.x} ${viewport.y} ${viewport.width} ${viewport.height}`);
    const rectangle = svg.getBoundingClientRect();
    screenWidth = rectangle.width;
    screenHeight = rectangle.height;
    const screenScale = Math.min(screenWidth / viewport.width, screenHeight / viewport.height);
    annotationScale = screenScale > 0 ? clamp(1 / screenScale, 1, 4.5) : 1;
    svg.style.setProperty('cursor', viewCursor());
    root.setAttribute('data-dragging', Boolean(press?.moved && press?.draggable));
    const ground = [project(0, 0), project(scene.bounds.width, 0), project(scene.bounds.width, scene.bounds.depth), project(0, scene.bounds.depth)];
    definitions.querySelector(`#${identifiers.ground}`).replaceChildren(path(ground));
    root.replaceChildren();
    const sun = sunPosition(scene.site, hour);
    renderGround(scene, ground, sun);
    const hasExposure = state.layer === 'exposure' && renderExposure(scene, comparison, baseline);
    renderShadows(objects, sun, state.layer === 'exposure');
    const zones = element('g', { 'data-layer': 'zones', 'clip-path': `url(#${identifiers.ground})` });
    for (const zone of scene.zones) zones.append(renderZone(zone));
    root.append(zones);
    renderRoute();
    const facilities = element('g', { 'data-layer': 'objects' });
    const sorted = [...objects].sort((first, second) => first.x + first.z - second.x - second.z || String(first.id).localeCompare(String(second.id)));
    sorted.forEach((object, index) => {
      const group = object.kind === 'tree' ? renderTree(object, index) : object.kind === 'sail' ? renderSail(object) : renderBuilding(object);
      if (object.added) group.append(renderAddedMarker(object));
      facilities.append(group);
    });
    root.append(facilities);
    renderLabels(scene, objects);
    renderFurniture(scene, sun, hasExposure);
    placementLayer = element('g', { 'data-layer': 'placement', 'aria-hidden': 'true', 'pointer-events': 'none' });
    root.append(placementLayer);
    updatePlacement();
    renderRouteCursor();
    if (press?.entityId && !objects.some(object => object.id === press.entityId) && !scene.zones.some(zone => zone.id === press.entityId)) finishPress();
    if (press?.draggable
      && !scene.zones.some(zone => zone.id === press.entityId)
      && !objects.some(object => object.id === press.entityId && object.added)) finishPress();
    if (focusedId) {
      const focused = [...root.querySelectorAll('[tabindex="0"]')].find(node => node.getAttribute('data-entity-id') === focusedId);
      (focused ?? svg).focus?.({ preventScroll: true });
    }
  }

  function screenToWorld(clientX, clientY) {
    if (!viewport) return null;
    const matrix = svg.getScreenCTM?.();
    let screenX;
    let screenY;
    if (matrix) {
      const determinant = matrix.a * matrix.d - matrix.b * matrix.c;
      if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) return null;
      const offsetX = clientX - matrix.e;
      const offsetY = clientY - matrix.f;
      screenX = (matrix.d * offsetX - matrix.c * offsetY) / determinant;
      screenY = (-matrix.b * offsetX + matrix.a * offsetY) / determinant;
    } else {
      const rectangle = svg.getBoundingClientRect();
      const scale = Math.min(rectangle.width / viewport.width, rectangle.height / viewport.height);
      if (!Number.isFinite(scale) || scale <= 0) return null;
      screenX = viewport.x + (clientX - rectangle.left - (rectangle.width - viewport.width * scale) / 2) / scale;
      screenY = viewport.y + (clientY - rectangle.top - (rectangle.height - viewport.height * scale) / 2) / scale;
    }
    return { x: (screenY / (SIN * UNIT) + screenX / (COS * UNIT)) / 2, z: (screenY / (SIN * UNIT) - screenX / (COS * UNIT)) / 2 };
  }

  function insideGround(point) {
    return point && state && point.x >= 0 && point.z >= 0 && point.x <= state.scene.bounds.width && point.z <= state.scene.bounds.depth;
  }

  function targetId(event) {
    const target = event.target?.closest?.('[data-entity-id]');
    return target && root.contains(target) ? target.getAttribute('data-entity-id') : null;
  }

  function nonEntityGround(event, point) {
    if (!insideGround(point)) return false;
    const target = document.elementFromPoint?.(event.clientX, event.clientY) ?? event.target;
    return Boolean(target && (target === svg || root.contains(target)) && !target.closest?.('[data-entity-id]'));
  }

  function showHover(event, visible) {
    const entityId = targetId(event);
    if (entityId === null) return;
    const target = [...root.querySelectorAll('[role="button"]')].find(node => node.getAttribute('data-entity-id') === entityId);
    if (!target) return;
    for (const highlight of target.querySelectorAll('.cs-hover')) highlight.setAttribute('opacity', visible ? '1' : '0');
  }

  function sameEntityTransition(event) {
    const related = event.relatedTarget?.closest?.('[data-entity-id]');
    return related && root.contains(related) && related.getAttribute('data-entity-id') === targetId(event);
  }

  function boundedCenter(object, x, z) {
    return {
      x: clamp(x, object.width / 2, state.scene.bounds.width - object.width / 2),
      z: clamp(z, object.depth / 2, state.scene.bounds.depth - object.depth / 2),
    };
  }

  function deliverMove() {
    pendingFrame = null;
    if (readOnly || routePicking() || !press?.draggable || !press.moved || !press.pending) return;
    const { x, z } = press.pending;
    if (press.delivered?.x === x && press.delivered?.z === z) return;
    press.delivered = { x, z };
    onMove(press.entityId, x, z);
  }

  function updateDrag(event, immediate = false) {
    if (!press || press.pointerId !== event.pointerId) return;
    if (!press.moved && Math.hypot(event.clientX - press.clientX, event.clientY - press.clientY) >= 4) press.moved = true;
    if (routePicking() || !press.draggable || !press.moved) return;
    const point = screenToWorld(event.clientX, event.clientY);
    if (!point) return;
    press.pending = boundedCenter(press.object, press.object.x + point.x - press.start.x, press.object.z + point.z - press.start.z);
    svg.style.setProperty('cursor', 'grabbing');
    root.setAttribute('data-dragging', 'true');
    for (const group of root.querySelectorAll('[data-draggable="true"]')) group.setAttribute('cursor', 'grabbing');
    if (immediate) {
      if (pendingFrame !== null) cancelFrame(pendingFrame);
      deliverMove();
    } else if (pendingFrame === null) pendingFrame = requestFrame(deliverMove);
  }

  function finishPress() {
    const previous = press;
    press = null;
    root.removeAttribute('data-dragging');
    for (const group of root.querySelectorAll('[data-draggable="true"]')) group.setAttribute('cursor', 'grab');
    if (pendingFrame !== null) cancelFrame(pendingFrame);
    pendingFrame = null;
    if (previous && svg.hasPointerCapture?.(previous.pointerId)) svg.releasePointerCapture(previous.pointerId);
    if (!destroyed) svg.style.setProperty('cursor', viewCursor());
  }

  function pointerDown(event) {
    if (!state || event.button !== 0 || event.isPrimary === false || press) return;
    const picking = routePicking();
    if (picking) {
      event.preventDefault();
      if (!routePickEnabled()) return;
    }
    const point = screenToWorld(event.clientX, event.clientY);
    if (!point) return;
    const entityId = targetId(event);
    if (picking && (entityId !== null || !nonEntityGround(event, point))) return;
    const zone = state.scene.zones.find(candidate => candidate.id === entityId);
    const object = zone ?? state.scene.objects.find(candidate => candidate.id === entityId && (!state.baseline || !candidate.added));
    press = {
      pointerId: event.pointerId, clientX: event.clientX, clientY: event.clientY,
      start: point, entityId, object: object ? { ...object } : null,
      draggable: !picking && !readOnly && Boolean(zone || object?.added === true), moved: false, ground: insideGround(point),
      placing: picking ? null : state.placing, routePick: picking ? state.route.pick : null,
    };
    try { svg.setPointerCapture(event.pointerId); } catch {}
    event.preventDefault();
    updatePlacement(null);
    if (picking) {
      svg.focus?.({ preventScroll: true });
      return;
    }
    if (entityId !== null) {
      onSelect(entityId);
      const focused = [...root.querySelectorAll('[tabindex="0"]')].find(node => node.getAttribute('data-entity-id') === entityId);
      focused?.focus?.({ preventScroll: true });
    } else svg.focus?.({ preventScroll: true });
  }

  function pointerMove(event) {
    if (press) {
      updateDrag(event);
      if (press?.draggable) event.preventDefault();
    } else if (!routePicking() && state?.placing) updatePlacement(screenToWorld(event.clientX, event.clientY));
  }

  function pointerUp(event) {
    if (!press || press.pointerId !== event.pointerId) return;
    updateDrag(event, true);
    const previous = press;
    const point = screenToWorld(event.clientX, event.clientY);
    const groundRelease = previous?.routePick && nonEntityGround(event, point);
    finishPress();
    if (!previous || previous.entityId !== null || previous.moved) return;
    if (previous.routePick) {
      if (routePickEnabled() && previous.routePick === state.route.pick && previous.ground && groundRelease
        && event.button === 0 && event.isPrimary !== false) onRoutePoint({ x: point.x, z: point.z });
      return;
    }
    if (routePicking()) return;
    if (!readOnly && previous.placing && previous.placing === state.placing && previous.ground && insideGround(point)) {
      onPlace(previous.placing, clamp(point.x, 0, state.scene.bounds.width), clamp(point.z, 0, state.scene.bounds.depth));
    } else if (!previous.placing) onSelect(null);
  }

  function pointerCancel(event) {
    if (press?.pointerId === event.pointerId) finishPress();
    updatePlacement(null);
  }

  function pointerLeave() {
    if (!press) updatePlacement(null);
  }

  function keyDown(event) {
    if (!state || event.altKey || event.ctrlKey || event.metaKey) return;
    if (routePicking()) {
      if (event.key === 'Escape') {
        finishPress();
        event.preventDefault();
        onRouteCancel();
        svg.focus?.({ preventScroll: true });
      } else if (['Enter', ' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
        event.preventDefault();
        if (!routePickEnabled() || event.target !== svg) return;
        if (event.key === 'Enter') {
          if (validRoutePoint(state.route.cursor)) onRoutePoint({ x: state.route.cursor.x, z: state.route.cursor.z });
          svg.focus?.({ preventScroll: true });
          return;
        }
        if (event.key === ' ') return;
        const origin = state.route.cursor ?? (state.route.pick === 'end' ? state.route.start : null)
          ?? { x: state.scene.bounds.width / 2, z: state.scene.bounds.depth / 2 };
        const step = event.shiftKey ? 2 : 0.5;
        const movement = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
        if (movement) onRouteCursor({
          x: clamp(origin.x + movement[0] * step, 0, state.scene.bounds.width),
          z: clamp(origin.z + movement[1] * step, 0, state.scene.bounds.depth)
        });
      }
      return;
    }
    const entityId = targetId(event);
    if (event.key === 'Escape') {
      finishPress();
      onSelect(null);
      svg.focus?.({ preventScroll: true });
      event.preventDefault();
      return;
    }
    if ((event.key === 'Enter' || event.key === ' ') && entityId !== null) {
      onSelect(entityId);
      event.preventDefault();
      return;
    }
    const directions = { ArrowLeft: [-1, 1], ArrowRight: [1, -1], ArrowUp: [-1, -1], ArrowDown: [1, 1] };
    const direction = directions[event.key];
    if (!direction || entityId === null) return;
    if (readOnly) return;
    const zone = state.scene.zones.find(candidate => candidate.id === entityId);
    const object = zone ?? (state.baseline ? null : state.scene.objects.find(candidate => candidate.id === entityId && candidate.added));
    if (!object) return;
    const step = event.shiftKey ? 2 : 0.5;
    const point = boundedCenter(object, object.x + direction[0] * step, object.z + direction[1] * step);
    event.preventDefault();
    onSelect(entityId);
    onMove(entityId, point.x, point.z);
  }

  const listeners = {
    pointerdown: pointerDown, pointermove: pointerMove, pointerup: pointerUp,
    pointercancel: pointerCancel, lostpointercapture: pointerCancel,
    pointerleave: pointerLeave, pointerover: event => showHover(event, true),
    pointerout: event => {
      if (sameEntityTransition(event)) return;
      showHover(event, false);
    },
    focusin: event => showHover(event, true),
    focusout: event => {
      if (sameEntityTransition(event)) return;
      showHover(event, false);
    },
    keydown: keyDown,
  };
  for (const [name, handler] of Object.entries(listeners)) svg.addEventListener(name, handler);

  const resizeObserver = window?.ResizeObserver ? new window.ResizeObserver(() => {
    if (destroyed || !state) return;
    const rectangle = svg.getBoundingClientRect();
    if (Math.abs(rectangle.width - screenWidth) > 0.5 || Math.abs(rectangle.height - screenHeight) > 0.5) render(state);
  }) : null;
  resizeObserver?.observe(svg);

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    resizeObserver?.disconnect();
    finishPress();
    for (const [name, handler] of Object.entries(listeners)) svg.removeEventListener(name, handler);
    description.remove();
    definitions.remove();
    root.remove();
    for (const [name, value] of originalAttributes) {
      if (value === null) svg.removeAttribute(name);
      else svg.setAttribute(name, value);
    }
    for (const [name, { value, priority }] of originalStyles) {
      if (value) svg.style.setProperty(name, value, priority);
      else svg.style.removeProperty(name);
    }
    svg.replaceChildren(...originalChildren);
    state = null;
    placementLayer = null;
    placementPoint = null;
  }

  return { render, destroy };
}
