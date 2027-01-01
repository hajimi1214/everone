import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {inflateSync} from 'node:zlib';
import test from 'node:test';
import * as project from '../public/floatkeeper/full-project.mjs';
import * as targetTrace from '../public/floatkeeper/target-trace.mjs';
import * as adacadPreflight from '../public/floatkeeper/adacad-preflight.mjs';
import * as weavepointPreflight from '../public/floatkeeper/weavepoint-preflight.mjs';
import * as protectedRegions from '../public/floatkeeper/protected-regions.mjs';
import * as handoffPackage from '../public/floatkeeper/handoff-package.mjs';
import * as handoffRecord from '../public/floatkeeper/handoff-record.mjs';
import * as threeWayRecord from '../public/floatkeeper/three-way-record.mjs';
import * as handoffReview from '../public/floatkeeper/handoff-review.mjs';
import {applyHandoffPickPatch} from '../public/floatkeeper/handoff-patch.mjs';
import * as fullPackage from '../public/floatkeeper/full-package.mjs';
import * as candidatePackage from '../public/floatkeeper/candidate-package.mjs';
import * as bitmapWif from '../public/floatkeeper/bitmap-wif.mjs';
import * as bitmapPng from '../public/floatkeeper/bitmap-png.mjs';
import {createTextWeaveDraft} from '../public/floatkeeper/text-to-weave.mjs';
import {scanWholeDraft} from '../public/floatkeeper/whole-analysis.mjs';
import {createPeriodDiagnosticRecord, verifyPeriodDiagnosticRecord} from '../public/floatkeeper/period-diagnostic.mjs';
import {readShaftOrderTrialPackage} from '../public/floatkeeper/shaft-order-trial-package.mjs';
import {ADACAD_RECOVERY_LIMITS, createAdaCadRecoveredWif, createAdaCadRecoveryPackage,
  estimateAdaCadRecoveryPackageBytes, inspectAdaCadRestoration, readAdaCadDraftRecovery, readAdaCadRecoveryPackage,
  readAdaCadShare} from '../public/floatkeeper/adacad-recovery.mjs';
import * as bitmapAudit from '../public/floatkeeper/bitmap-audit.mjs';
import * as bitmapAuditRecord from '../public/floatkeeper/bitmap-audit-record.mjs';
import * as actionNormalizationRecord from '../public/floatkeeper/action-normalization-record.mjs';
import * as pickReader from '../public/floatkeeper/pick-reader.mjs';
import * as workspaceModule from '../public/floatkeeper/workspace.mjs';
import * as sampleAttribution from '../public/floatkeeper/sample-attribution.mjs';
import * as fullReview from '../public/floatkeeper/full-review.mjs';
import * as projectRecovery from '../public/floatkeeper/project-recovery.mjs';
import * as megadoHandoff from '../public/floatkeeper/megado-handoff.mjs';
import * as megadoHeddles from '../public/floatkeeper/megado-heddles.mjs';
import * as megadoWorksheet from '../public/floatkeeper/megado-worksheet.mjs';
import * as megadoThreading from '../public/floatkeeper/megado-threading-worksheet.mjs';
import {MAX_SHAFTS_AND_TREADLES, normalizeExplicitEmptyActions, parseWholeWif, parseWholeWifForSequenceRecord, readRawWifSections, replacePickSequence, replaceThreading, replaceTreadling} from '../public/floatkeeper/whole-wif.mjs';
import {compareWholeDraft} from '../public/floatkeeper/whole-analysis.mjs';
import {exportOrderedShaftWif} from '../public/floatkeeper/shaft-reduction-export.mjs';
import {createPickSheet} from '../public/floatkeeper/pick-sheet.mjs';
import {reduceWholeDraftShafts} from '../public/floatkeeper/shaft-reduction.mjs';
import {optimizeReducedShaftFloats} from '../public/floatkeeper/shaft-reduction-float.mjs';
import {readWifColors} from '../public/floatkeeper/source-colors.mjs';
import {createTabbyPlan} from '../public/floatkeeper/tabby-sequence.mjs';
import * as candidateChangePages from '../public/floatkeeper/candidate-change-pages.mjs';
import * as threadingImpact from '../public/floatkeeper/threading-impact.mjs';
import {createWarpWindingPlanner} from '../public/floatkeeper/warp-winding.mjs';
import {createWarpWindingSheet} from '../public/floatkeeper/warp-winding-sheet.mjs';
import {createReadingIdentity} from '../public/floatkeeper/reading-bookmark.mjs';
import {createReadingProgress, parseReadingProgress, serializeReadingProgress} from '../public/floatkeeper/reading-progress.mjs';
import * as sequenceRecord from '../public/floatkeeper/sequence-record.mjs';
import * as sequenceHandoffPackage from '../public/floatkeeper/sequence-handoff-package.mjs';

const moduleUrl = new URL('../public/floatkeeper/full-ui.mjs', import.meta.url);
const html = readFileSync(new URL('../public/floatkeeper/full.html', import.meta.url), 'utf8');
const source = readFileSync(moduleUrl, 'utf8');
let workerHandler;
const previousSelf = Object.getOwnPropertyDescriptor(globalThis, 'self');
try {
  globalThis.self = {addEventListener(_type, handler) { workerHandler = handler; }};
  await import('../public/floatkeeper/full-worker.mjs');
} finally {
  if (previousSelf) Object.defineProperty(globalThis, 'self', previousSelf);
  else delete globalThis.self;
}

function makeWif(name, size = 24) {
  const entries = Array.from({length: size}, (_unused, index) => (index + 1) + '=' + (index % 2 + 1));
  return ['[WIF]', 'Version=1.1', 'Source Program=' + name, '[CONTENTS]', 'WEAVING=yes',
    'WARP=yes', 'WEFT=yes', 'THREADING=yes', 'TIEUP=yes', 'TREADLING=yes', 'NOTES=yes',
    '[WEAVING]', 'Shafts=2', 'Treadles=2', 'Rising Shed=yes', '[WARP]', 'Threads=' + size,
    '[WEFT]', 'Threads=' + size, '[THREADING]', ...entries, '[TIEUP]', '1=1', '2=2',
    '[TREADLING]', ...entries, '[NOTES]', '1=retain this source note', ''].join('\n');
}

function makeBindFloatsCounterexampleWif() {
  return ['[WIF]', 'Version=1.1', '[CONTENTS]', 'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes',
    'TIEUP=yes', 'TREADLING=yes', '[WEAVING]', 'Shafts=3', 'Treadles=3', 'Rising Shed=yes', '[WARP]',
    'Threads=3', '[WEFT]', 'Threads=3', '[THREADING]', '1=1', '2=2', '3=3', '[TIEUP]',
    '1=1', '2=2', '3=3', '[TREADLING]', '1=2,3', '2=1,3', '3=0', ''].join('\n');
}

function replaceWifPick(sourceWif, row, treadles) {
  const parsed = parseWholeWif(sourceWif);
  const actions = parsed.treadling.map((action, index) => index === row ? treadles : action);
  return replaceTreadling(sourceWif, actions);
}

function makeLiftplanWif(name = 'Budgeted liftplan', size = 8) {
  return ['[WIF]', 'Version=1.1', 'Source Program=' + name, '[CONTENTS]', 'WEAVING=yes',
    'WARP=yes', 'WEFT=yes', 'THREADING=yes', 'LIFTPLAN=yes', 'NOTES=yes', '[WEAVING]',
    'Shafts=2', 'Treadles=0', 'Rising Shed=yes', '[WARP]', 'Threads=' + size,
    '[WEFT]', 'Threads=' + size, '[THREADING]',
    ...Array.from({length: size}, (_unused, index) => (index + 1) + '=' + (index % 2 + 1)),
    '[LIFTPLAN]', ...Array.from({length: size}, (_unused, index) => (index + 1) + '=1'),
    '[NOTES]', '1=keep the source text', ''].join('\n');
}

function makeLargeLiftplanWif(size = 512) {
  const allShafts = Array.from({length: 256}, (_unused, index) => index + 1).join(',');
  const threading = Array.from({length: size}, (_unused, index) => (index + 1) + '=' + allShafts);
  const liftplan = Array.from({length: size}, (_unused, index) => (index + 1) + '='
    + (index % 2 === 0 ? allShafts : ''));
  return ['[WIF]', 'Version=1.1', 'Source Program=Full-size structured liftplan', '[CONTENTS]',
    'WEAVING=yes', 'WARP=yes', 'WEFT=yes', 'THREADING=yes', 'LIFTPLAN=yes', '[WEAVING]',
    'Shafts=256', 'Treadles=0', 'Rising Shed=yes', '[WARP]', 'Threads=' + size, '[WEFT]', 'Threads=' + size,
    '[THREADING]', ...threading, '[LIFTPLAN]', ...liftplan, ''].join('\n');
}

function withConsistentLiftplan(sourceWif) {
  const parsed = parseWholeWif(sourceWif);
  return sourceWif.replace('TREADLING=yes', 'TREADLING=yes\nLIFTPLAN=yes')
    + '[LIFTPLAN]\n' + parsed.effectiveLiftplan.map((selection, row) => (row + 1) + '='
      + (selection.length ? selection.join(',') : '0')).join('\n') + '\n';
}

class Element {
  constructor(tagName, document) {
    this.tagName = tagName;
    this.ownerDocument = document;
    this.children = [];
    this.attributes = new Map();
    this.listeners = new Map();
    this.dataset = {};
    this.style = {};
    this.disabled = false;
    this.hidden = false;
    this.checked = false;
    this.content = '';
    this.currentValue = '';
    this.style = {};
    const classes = new Set();
    this.classList = {
      toggle(name, enabled) { if (enabled) classes.add(name); else classes.delete(name); },
      contains(name) { return classes.has(name); }
    };
  }

  get value() { return this.currentValue; }
  set value(value) { this.currentValue = String(value); }
  get options() { return this.children; }
  get lastElementChild() { return this.children.at(-1) ?? null; }
  get textContent() { return this.content + this.children.map(child => child.textContent).join(''); }
  set textContent(value) { this.replaceChildren(); this.content = String(value); }
  setAttribute(name, value) { this.attributes.set(name, String(value)); }
  getAttribute(name) { return this.attributes.get(name) ?? null; }
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(handler);
  }
  dispatch(type, properties = {}) {
    const event = {target: this, currentTarget: this, defaultPrevented: false,
      preventDefault() { this.defaultPrevented = true; }, ...properties};
    for (const handler of this.listeners.get(type) ?? []) handler(event);
    return event;
  }
  append(...children) {
    for (const child of children) { child.parentNode = this; this.children.push(child); }
  }
  replaceChildren(...children) { this.children = []; this.append(...children); }
  add(option) { this.append(option); }
  focus() { this.ownerDocument.activeElement = this; }
  showModal() { this.open = true; }
  close() { this.open = false; this.dispatch('close'); }
  reportValidity() { return true; }
  remove() {
    if (this.parentNode) this.parentNode.children = this.parentNode.children.filter(child => child !== this);
    this.parentNode = null;
  }
  click() {
    if (this.disabled) return;
    if (this.tagName === 'a') {
      const blob = this.ownerDocument.blobs.get(this.href);
      assert.ok(blob instanceof Blob, 'download link must reference a generated Blob');
      this.ownerDocument.downloads.push({name: this.download, blob});
    }
    this.dispatch('click');
  }
  getBoundingClientRect() { return {left: 0, top: 0, width: 640, height: 400}; }
  getContext(type) {
    assert.equal(type, '2d');
    this.context ??= Object.fromEntries(['setTransform', 'clearRect', 'putImageData', 'drawImage',
      'fillText', 'setLineDash', 'strokeRect', 'fillRect', 'beginPath', 'moveTo', 'lineTo', 'stroke']
      .map(name => [name, () => {}]));
    this.context.font ??= '10px sans-serif';
    this.context.measureText = text => ({width: Array.from(text).length
      * Number(this.context.font.match(/^(\d+)px/u)?.[1] ?? 10) * 0.5});
    this.context.createImageData = (width, height) => ({data: new Uint8ClampedArray(width * height * 4)});
    const textRows = this.context.textRows ??= [];
    this.context.fillText = (value, _left, baseline) => {
      if (value && this.context.fillStyle === '#000000') textRows.push(Math.floor(baseline));
    };
    this.context.getImageData = (_left, _top, width, height) => {
      if (this.context.bitmapPixels) return {data: new Uint8ClampedArray(this.context.bitmapPixels)};
      const data = new Uint8ClampedArray(width * height * 4);
      if (textRows.length) {
        data.fill(255);
        for (const row of textRows) for (let column = 0; column < Math.min(8, width); column += 1) {
          const pixel = (row * width + column) * 4;
          data.fill(0, pixel, pixel + 3);
        }
      }
      return {data};
    };
    this.context.drawCommands ??= [];
    this.context.fillRect = (...rectangle) => {
      this.context.drawCommands.push({kind: 'fill', color: this.context.fillStyle, rectangle});
    };
    this.context.strokeRect = (...rectangle) => {
      this.context.drawCommands.push({kind: 'stroke', color: this.context.strokeStyle, rectangle});
    };
    this.context.putImageData = image => {
      this.context.lastImage = new Uint8ClampedArray(image.data);
      this.ownerDocument.rasters.push(new Uint8ClampedArray(image.data));
    };
    this.context.drawImage = (image, ...rectangle) => {
      if (image.bitmapPixels) this.context.bitmapPixels = new Uint8ClampedArray(image.bitmapPixels);
      this.context.lastDrawnImage = image; this.context.lastDrawRectangle = rectangle;
    };
    return this.context;
  }
}

function attributes(text) {
  return new Map([...text.matchAll(/([\w:-]+)(?:="([^"]*)")?/gu)].map(match => [match[1], match[2] ?? '']));
}

function fakeIndexedDb() {
  let record = null;
  return {open() {
    const request = {};
    queueMicrotask(() => {
      const database = {close() {}, createObjectStore() {}, transaction(_storeName, mode) {
        const transaction = {error: null, objectStore() {
          return {
            get() {
              const result = {onsuccess: null};
              queueMicrotask(() => { result.result = record; result.onsuccess?.(); queueMicrotask(() => transaction.oncomplete?.()); });
              return result;
            },
            put(value) { assert.equal(mode, 'readwrite'); record = structuredClone(value); },
            delete() { assert.equal(mode, 'readwrite'); record = null; }
          };
        }};
        return transaction;
      }};
      request.result = database;
      request.onupgradeneeded?.();
      request.onsuccess?.();
    });
    return request;
  }};
}

function createUI(localEntries = new Map(), {fetchSample = async () => { throw new Error('unexpected sample request'); }, indexedDB = fakeIndexedDb(), hash = ''} = {}) {
  const elements = new Map();
  const frames = new Map();
  let nextFrame = 0;
  const document = {
    downloads: [], blobs: new Map(), rasters: [],
    getElementById(id) { return elements.get(id) ?? null; },
    createElement(tagName) { return new Element(tagName, document); },
    addEventListener() {}
  };
  document.body = document.createElement('body');
  for (const match of html.matchAll(/<([a-z][\w-]*)\b([^>]*)>/gu)) {
    const values = attributes(match[2]);
    if (!values.has('id')) continue;
    const element = document.createElement(match[1]);
    for (const [name, value] of values) element.setAttribute(name, value);
    for (const name of ['disabled', 'hidden', 'checked']) element[name] = values.has(name);
    element.value = values.get('value') ?? '';
    elements.set(values.get('id'), element);
  }
  for (const match of html.matchAll(/<select\b[^>]*\bid="([^"]+)"[^>]*>([\s\S]*?)<\/select>/gu)) {
    const select = elements.get(match[1]);
    for (const option of match[2].matchAll(/<option\b([^>]*)>([^<]*)<\/option>/gu)) {
      const element = document.createElement('option');
      element.value = attributes(option[1]).get('value') ?? option[2];
      element.textContent = option[2];
      select.add(element);
    }
    select.value = select.options[0]?.value ?? '';
  }
  const window = new Element('window', document);
  window.location = {hash};
  window.localStorage = {
    getItem(key) { return localEntries.get(key) ?? null; },
    setItem(key, value) { localEntries.set(key, String(value)); },
    removeItem(key) { localEntries.delete(key); }
  };
  window.devicePixelRatio = 1;
  window.candidateChangePages = candidateChangePages;
  window.periodDiagnostic = {createPeriodDiagnosticRecord, verifyPeriodDiagnosticRecord};
  window.threadingImpact = threadingImpact;
  window.sequenceRecord = sequenceRecord;
  window.sequenceHandoffPackage = sequenceHandoffPackage;
  window.warpWinding = {createWarpWindingPlanner, createWarpWindingSheet};
  window.bitmapPng = bitmapPng;
  window.createTextWeaveDraft = input => createTextWeaveDraft(input, {canvasFactory: () => document.createElement('canvas')});
  window.adacadRecovery = {ADACAD_RECOVERY_LIMITS, createAdaCadRecoveredWif, createAdaCadRecoveryPackage,
    estimateAdaCadRecoveryPackageBytes, inspectAdaCadRestoration, readAdaCadDraftRecovery, readAdaCadRecoveryPackage, readAdaCadShare};
  window.readingProgress = {parseReadingProgress};
  window.indexedDB = indexedDB;
  const timers = new Map();
  let nextTimer = 0;
  const schedule = (callback, delay) => { const id = ++nextTimer; timers.set(id, {callback, delay}); return id; };
  const cancel = id => timers.delete(id);
  class LocalWorker {
    postMessage(payload) {
      const previous = Object.getOwnPropertyDescriptor(globalThis, 'self');
      globalThis.self = {postMessage: response => {
        const data = structuredClone(response);
        queueMicrotask(() => { if (!this.terminated) this.onmessage?.({data}); });
      }};
      try { workerHandler({data: structuredClone(payload)}); }
      finally {
        if (previous) Object.defineProperty(globalThis, 'self', previous);
        else delete globalThis.self;
      }
    }
    terminate() { this.terminated = true; }
  }
  class LocalURL extends URL {
    static createObjectURL(blob) {
      const url = 'blob:floatkeeper-' + document.blobs.size;
      document.blobs.set(url, blob);
      return url;
    }
    static revokeObjectURL(url) { document.blobs.delete(url); }
  }
  const importLine = /^import \{([^}]+)\} from '\.\/full-project\.mjs';\r?\n/u;
  assert.match(source, importLine);
  const script = source.replace(importLine, 'const {$1} = project;\n')
    .replace("import {createBinaryBitmapPng} from './bitmap-png.mjs';", 'const {createBinaryBitmapPng} = window.bitmapPng;')
    .replace(/^import \{([^}]+)\} from '\.\/target-trace\.mjs';\r?\n/mu, 'const {$1} = targetTrace;\n')
    .replace(/^import \{([^}]+)\} from '\.\/adacad-preflight\.mjs';\r?\n/mu, 'const {$1} = adacadPreflight;\n')
    .replace(/^import \{([^}]+)\} from '\.\/weavepoint-preflight\.mjs';\r?\n/mu, 'const {$1} = weavepointPreflight;\n')
    .replace(/^import \{([^}]+)\} from '\.\/protected-regions\.mjs';\r?\n/mu, 'const {$1} = protectedRegions;\n')
    .replace(/^import \{([^}]+)\} from '\.\/handoff-package\.mjs';\r?\n/mu, 'const {$1} = handoffPackage;\n')
    .replace(/^import \{([^}]+)\} from '\.\/handoff-record\.mjs';\r?\n/mu, 'const {$1} = handoffRecord;\n')
    .replace(/^import \{([^}]+)\} from '\.\/three-way-record\.mjs';\r?\n/mu, 'const {$1} = threeWayRecord;\n')
    .replace("import {handoffColorSummary, formatHandoffColor} from './handoff-review.mjs';",
      'const {handoffColorSummary, formatHandoffColor} = handoffReview;')
    .replace(/^import \{([^}]+)\} from '\.\/full-package\.mjs';\r?\n/mu, 'const {$1} = fullPackage;\n')
    .replace(/^import \{([^}]+)\} from '\.\/candidate-package\.mjs';\r?\n/mu, 'const {$1} = candidatePackage;\n')
    .replace(/^import \{([^}]+)\} from '\.\/bitmap-wif\.mjs';\r?\n/mu, 'const {$1} = bitmapWif;\n')
    .replace(/^import \{([^}]+)\} from '\.\/bitmap-audit\.mjs';\r?\n/mu, 'const {$1} = bitmapAudit;\n')
    .replace(/^import \{([^}]+)\} from '\.\/bitmap-audit-record\.mjs';\r?\n/mu, 'const {$1} = bitmapAuditRecord;\n')
    .replace(/^import \{([^}]+)\} from '\.\/action-normalization-record\.mjs';\r?\n/mu, 'const {$1} = actionNormalizationRecord;\n')
    .replace(/^import \{([^}]+)\} from '\.\/sequence-record\.mjs';\r?\n/mu, 'const {$1} = window.sequenceRecord;\n')
    .replace(/^import \{([^}]+)\} from '\.\/sequence-handoff-package\.mjs';\r?\n/mu, 'const {$1} = window.sequenceHandoffPackage;\n')
    .replace(/^import \{([^}]+)\} from '\.\/pick-reader\.mjs';\r?\n/mu, 'const {$1} = pickReaderModule;\n')
    .replace("import {parseReadingProgress} from './reading-progress.mjs';", 'const {parseReadingProgress} = window.readingProgress;')
    .replace(/^import \{([^}]+)\} from '\.\/workspace\.mjs';\r?\n/mu, 'const {$1} = workspaceModule;\n')
    .replace(/^import \{([^}]+)\} from '\.\/sample-attribution\.mjs';\r?\n/mu, 'const {$1} = sampleAttribution;\n')
    .replace(/^import \{([^}]+)\} from '\.\/full-review\.mjs';\r?\n/mu, 'const {$1} = fullReview;\n')
    .replace(/^import \{([^}]+)\} from '\.\/project-recovery\.mjs';\r?\n/mu, 'const {$1} = projectRecovery;\n')
    .replace(/^import \{([^}]+)\} from '\.\/megado-handoff\.mjs';\r?\n/mu, 'const {$1} = megadoHandoff;\n')
    .replace(/^import \{([^}]+)\} from '\.\/megado-heddles\.mjs';\r?\n/mu, 'const {$1} = megadoHeddles;\n')
    .replace(/^import \{([^}]+)\} from '\.\/megado-worksheet\.mjs';\r?\n/mu, 'const {$1} = megadoWorksheet;\n')
    .replace(/^import \{([^}]+)\} from '\.\/megado-threading-worksheet\.mjs';\r?\n/mu, 'const {$1} = megadoThreading;\n')
    .replace(/^import \{([^}]+)\} from '\.\/whole-wif\.mjs';\r?\n/mu, 'const {$1} = {...wholeWif, MAX_WIF_BYTES: 8 * 1024 * 1024};\n')
    .replace("import {createTextWeaveDraft} from './text-to-weave.mjs';", 'const {createTextWeaveDraft} = window;')
    .replace("import {ADACAD_RECOVERY_LIMITS, createAdaCadRecoveredWif, createAdaCadRecoveryPackage, estimateAdaCadRecoveryPackageBytes, inspectAdaCadRestoration, readAdaCadDraftRecovery, readAdaCadRecoveryPackage, readAdaCadShare} from './adacad-recovery.mjs';",
      'const {ADACAD_RECOVERY_LIMITS, createAdaCadRecoveredWif, createAdaCadRecoveryPackage, estimateAdaCadRecoveryPackageBytes, inspectAdaCadRestoration, readAdaCadDraftRecovery, readAdaCadRecoveryPackage, readAdaCadShare} = window.adacadRecovery;')
    .replace("import {paginateCandidateChanges, CANDIDATE_CHANGE_PAGE_SIZE} from './candidate-change-pages.mjs';", 'const {paginateCandidateChanges, CANDIDATE_CHANGE_PAGE_SIZE} = window.candidateChangePages;')
    .replace("import {createPeriodDiagnosticRecord} from './period-diagnostic.mjs';", 'const {createPeriodDiagnosticRecord} = window.periodDiagnostic;')
    .replace("import {compareThreadingImpact, createThreadingImpactHtml} from './threading-impact.mjs';", 'const {compareThreadingImpact, createThreadingImpactHtml} = window.threadingImpact;')
    .replace("import {createWarpWindingPlanner} from './warp-winding.mjs';", 'const {createWarpWindingPlanner} = window.warpWinding;')
    .replace("import {createWarpWindingSheet} from './warp-winding-sheet.mjs';", 'const {createWarpWindingSheet} = window.warpWinding;')
    .replaceAll('import.meta.url', 'moduleUrl');
  new Function('project', 'targetTrace', 'adacadPreflight', 'weavepointPreflight', 'protectedRegions', 'handoffPackage', 'handoffRecord', 'handoffReview', 'fullPackage', 'candidatePackage', 'pickReaderModule', 'workspaceModule', 'sampleAttribution', 'fullReview', 'projectRecovery', 'megadoHandoff', 'megadoHeddles', 'megadoWorksheet', 'megadoThreading', 'wholeWif', 'bitmapWif', 'bitmapAudit', 'bitmapAuditRecord', 'actionNormalizationRecord', 'document', 'window', 'Worker', 'Option', 'URL',
    'requestAnimationFrame', 'cancelAnimationFrame', 'setTimeout', 'clearTimeout', 'ResizeObserver', 'moduleUrl', 'fetch',
    '"use strict";\n' + script)(project, targetTrace, adacadPreflight, weavepointPreflight, protectedRegions, handoffPackage, handoffRecord, handoffReview, fullPackage, candidatePackage, pickReader, workspaceModule, sampleAttribution, fullReview, projectRecovery, megadoHandoff, megadoHeddles, megadoWorksheet, megadoThreading, {normalizeExplicitEmptyActions, MAX_SHAFTS_AND_TREADLES, parseWholeWif, parseWholeWifForSequenceRecord, readRawWifSections}, bitmapWif, bitmapAudit, bitmapAuditRecord, actionNormalizationRecord, document, window, LocalWorker,
    function Option(text, value) {
      const element = document.createElement('option'); element.textContent = text; element.value = value; return element;
    }, LocalURL, callback => { frames.set(++nextFrame, callback); return nextFrame; },
    id => frames.delete(id), schedule, cancel, undefined, moduleUrl.href, fetchSample);

  const get = id => { const element = elements.get(id); assert.ok(element, 'missing HTML element #' + id); return element; };
  async function settle() {
    await new Promise(resolve => setImmediate(resolve));
    const callbacks = [...frames.values()];
    frames.clear();
    for (const callback of callbacks) callback();
  }
  async function click(id) {
    assert.equal(get(id).disabled, false, '#' + id + ' must be enabled');
    get(id).click();
    await settle();
  }
  return {
    get, click, downloads: document.downloads, rasters: document.rasters, localEntries,
    async flushRecovery() {
      for (const [id, timer] of [...timers]) if (timer.delay === 400) { timers.delete(id); timer.callback(); }
      for (let attempt = 0; attempt < 12; attempt += 1) await new Promise(resolve => setImmediate(resolve));
    },
    async read() {
      await click('open-pick-reader');
      for (let attempt = 0; attempt < 100 && !get('pick-reader').open; attempt += 1) {
        await new Promise(resolve => setTimeout(resolve, 5));
      }
      assert.equal(get('pick-reader').open, true, get('task-status').textContent);
    },
    async open(name, text, input = 'source-file') {
      const bytes = typeof text === 'string' ? new TextEncoder().encode(text) : new Uint8Array(text);
      get(input).files = [{name, size: bytes.byteLength,
        async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); }}];
      assert.equal(get(input).disabled, false);
      get(input).dispatch('change');
      await settle();
    },
    async dispatch(id, type, properties) { const event = get(id).dispatch(type, properties); await settle(); return event; },
    async downloadUnconfirmed(id) {
      const count = document.downloads.length;
      await click(id);
      assert.equal(document.downloads.length, count + 1, get('task-status').textContent);
      return document.downloads.at(-1).blob.text();
    },
    async download(id) {
      const text = await this.downloadUnconfirmed(id);
      if (id === 'download-project' || id === 'replace-save') await click('confirm-project-export');
      return text;
    },
    beforeUnload() { return window.dispatch('beforeunload'); }
  };
}

async function downloadAfterAsyncAction(ui, id, asBytes = false, confirmProjectExport = true) {
  const count = ui.downloads.length;
  assert.equal(ui.get(id).disabled, false);
  ui.get(id).click();
  for (let attempt = 0; attempt < 100 && ui.downloads.length === count; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.equal(ui.downloads.length, count + 1, ui.get('task-status').textContent);
  const result = asBytes ? Buffer.from(await ui.downloads.at(-1).blob.arrayBuffer()) : await ui.downloads.at(-1).blob.text();
  if (id === 'download-project-package' && confirmProjectExport) await ui.click('confirm-project-export');
  return result;
}

async function waitForUI(ui, predicate) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    if (predicate()) return;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.ok(predicate(), ui.get('task-status').textContent);
}

const openSampleWif = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');

test('repeat discovery takes real WIF to both seam scans without modifying it', async () => {
  const diamond = readFileSync(new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url), 'utf8');
  const ui = createUI();
  await ui.open('diamond.wif', diamond);
  for (const id of ['warp-face-limit', 'warp-back-limit', 'weft-face-limit', 'weft-back-limit']) {
    ui.get(id).value = '2';
    await ui.dispatch(id, 'input');
  }
  await ui.click('repeat-discover');
  assert.match(ui.get('repeat-discovery-status').textContent, /梭序：6 梭一循环，4 遍完整；经线：6 根一循环，5 遍完整/u);
  assert.equal(ui.get('repeat-seam-last').value, '');
  await ui.click('repeat-discovery-picks');
  assert.match(ui.get('repeat-seam-status').textContent, /第 1–6 梭.*经面 10、经背 5 段超限/u);
  await ui.click('repeat-discovery-ends');
  assert.match(ui.get('repeat-seam-status').textContent, /4 条完整周期接缝；纬面 32、纬背 16 段超限/u);
  assert.ok(ui.get('repeat-seam-column').options[0].textContent.endsWith('经线 6/7 接缝 · 3 格'));
  assert.equal(ui.get('repeat-seam-tail').textContent, '定位接缝左侧经线');
  await ui.click('repeat-seam-tail');
  assert.match(ui.get('task-status').textContent, /当前稿第 1 梭、第 6 根经线/u);
  assert.equal(await ui.download('download-current'), diamond);
  await ui.open('pankratz.wif', openSampleWif);
  assert.equal(ui.get('repeat-discovery').hidden, true);
  assert.equal(ui.get('repeat-seam-last').value, '');
});

test('colorway workbench previews, downloads, and reopens donor colors with the original drawdown and loom', async () => {
  const donor = readFileSync(new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url), 'utf8');
  const ui = createUI();
  await ui.open('pankratz-herringbone.wif', openSampleWif);
  ui.get('colorway-axis').value = 'weft';
  await ui.open('weavedraft-diamond-liftplan.wif', donor, 'colorway-donor');
  await ui.dispatch('colorway-donor', 'change');
  await waitForUI(ui, () => !ui.get('colorway-download').disabled);
  assert.match(ui.get('colorway-status').textContent, /纬梭 × 1 遍（24 项颜色变化）.*1,152 个交点与全部穿综、踏法／提综.*相同/u);
  assert.equal(ui.get('colorway-before').width, 48);
  assert.equal(ui.get('colorway-after').width, 48);
  const output = await ui.downloadUnconfirmed('colorway-download');
  const original = parseWholeWif(openSampleWif);
  const result = parseWholeWif(output);
  for (const key of ['cells', 'threading', 'tieup', 'treadling', 'liftplan']) assert.deepEqual(result[key], original[key]);
  await ui.open('pankratz-herringbone-colorway.wif', output);
  await waitForUI(ui, () => ui.get('source-name').textContent === 'pankratz-herringbone-colorway.wif');
  assert.deepEqual(readWifColors(output).weft, readWifColors(donor).weft);
  assert.match(ui.get('source-color-status').textContent, /原稿配色不完整/u);
  assert.equal(ui.get('source-meta').textContent.includes('48 根经线 × 24 梭'), true);
});

test('direct color editor cumulatively previews RGB segments, downloads and reopens the WIF', async () => {
  const ui = createUI();
  await ui.open('pankratz-herringbone.wif', openSampleWif);
  ui.get('colorway-paint-axis').value = 'weft';
  ui.get('colorway-paint-start').value = '3';
  ui.get('colorway-paint-end').value = '6';
  ui.get('colorway-paint-rgb').value = '#e03131';
  await ui.click('colorway-paint-preview');
  await waitForUI(ui, () => !ui.get('colorway-paint-download').disabled);
  assert.match(ui.get('colorway-paint-status').textContent, /第 3–6 纬梭 → #e03131.*累计 1 段/);
  ui.get('colorway-paint-start').value = '9';
  ui.get('colorway-paint-end').value = '12';
  ui.get('colorway-paint-rgb').value = '#2852a0';
  await ui.click('colorway-paint-preview');
  await waitForUI(ui, () => /累计 2 段/.test(ui.get('colorway-paint-status').textContent));
  await ui.click('colorway-paint-undo');
  await waitForUI(ui, () => /仍保留 1 段/.test(ui.get('colorway-paint-status').textContent));
  const undone = readWifColors(await ui.downloadUnconfirmed('colorway-paint-download'));
  assert.deepEqual(undone.weft.slice(2, 6), Array(4).fill([224, 49, 49]));
  assert.deepEqual(undone.weft.slice(8, 12), [null, null, null, null]);
  await ui.click('colorway-paint-preview');
  await waitForUI(ui, () => /累计 2 段/.test(ui.get('colorway-paint-status').textContent));
  const output = await ui.downloadUnconfirmed('colorway-paint-download');
  const colors = readWifColors(output);
  assert.deepEqual(colors.weft.slice(2, 6), Array(4).fill([224, 49, 49]));
  assert.deepEqual(colors.weft.slice(8, 12), Array(4).fill([40, 82, 160]));
  assert.deepEqual(colors.weft.slice(6, 8), [null, null]);
  await ui.click('colorway-paint-clear');
  assert.match(ui.get('colorway-paint-status').textContent, /已清空全部未采用 RGB 色段/);
  assert.equal(ui.get('colorway-paint-result').hidden, true);
  assert.equal(ui.get('colorway-paint-download').disabled, true);
  await ui.open('pankratz-herringbone-manual-colors.wif', output);
  await waitForUI(ui, () => ui.get('source-name').textContent === 'pankratz-herringbone-manual-colors.wif');
  assert.match(ui.get('source-color-status').textContent, /原稿配色不完整/);
  assert.equal(readRawWifSections(output).get('WEFT')?.includes('Threads=24'), true);
});

test('the portal RGB link opens the public draft and preselects the directly usable color panel', async () => {
  const sampleUrl = new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url);
  const sampleWif = readFileSync(sampleUrl, 'utf8');
  const ui = createUI(new Map(), {hash: '#manual-rgb', fetchSample: async url => {
    assert.equal(url.href, sampleUrl.href);
    return new Response(sampleWif);
  }});
  await waitForUI(ui, () => ui.get('source-name').textContent === 'weavedraft-diamond-liftplan.wif'
    && ui.get('workspace-content').dataset.view === 'deliver');
  assert.equal(ui.get('colorway-panel').open, true);
  assert.equal(ui.get('colorway-manual-panel').open, true);
  assert.equal(ui.get('colorway-paint-axis').value, 'weft');
  assert.equal(ui.get('colorway-paint-start').value, '1');
  assert.equal(ui.get('colorway-paint-end').value, '24');
  assert.equal(ui.get('colorway-paint-preview').disabled, false);
});

test('repeat-seam workbench scans selected Pankratz picks against both warp-face limits', async () => {
  const ui = createUI();
  await ui.open('pankratz-herringbone.wif', openSampleWif);
  ui.get('warp-face-limit').value = '2';
  ui.get('warp-back-limit').value = '3';
  await ui.dispatch('warp-face-limit', 'input');
  await ui.dispatch('warp-back-limit', 'input');
  ui.get('repeat-seam-first').value = '3';
  ui.get('repeat-seam-last').value = '8';
  await ui.dispatch('repeat-seam-first', 'input');
  await ui.dispatch('repeat-seam-last', 'input');
  await ui.click('repeat-seam-scan');
  assert.match(ui.get('repeat-seam-status').textContent, /第 3–8 梭 → 下一遍第 3 梭/u);
  assert.match(ui.get('repeat-seam-status').textContent, /当前稿：/u);
  assert.match(ui.get('repeat-seam-status').textContent, /经面 12、经背 12 段超限/u);
  assert.match(ui.get('repeat-seam-status').textContent, /其中 24 段两侧分开不超限/u);
  assert.equal(ui.get('repeat-seam-evidence').hidden, false);
  assert.equal(ui.get('repeat-seam-column').options.length, 24);
  await ui.click('repeat-seam-tail');
  assert.equal(ui.get('workspace-content').dataset.view, 'inspect');
  assert.match(ui.get('task-status').textContent, /当前稿第 8 梭/u);
});

test('repeat-seam workbench checks each complete periodic warp-block join in the full source', async () => {
  const ui = createUI();
  await ui.open('pankratz-herringbone.wif', openSampleWif);
  ui.get('weft-face-limit').value = '1';
  ui.get('weft-back-limit').value = '1';
  await ui.dispatch('weft-face-limit', 'input');
  await ui.dispatch('weft-back-limit', 'input');
  ui.get('repeat-seam-direction').value = 'warp-block';
  await ui.dispatch('repeat-seam-direction', 'change');
  assert.equal(ui.get('repeat-seam-title').textContent, '重复经线段 · 检查单元间纬向浮线');
  ui.get('repeat-seam-first').value = '1';
  ui.get('repeat-seam-last').value = '9';
  await ui.dispatch('repeat-seam-first', 'input');
  await ui.dispatch('repeat-seam-last', 'input');
  await ui.click('repeat-seam-scan');
  assert.match(ui.get('task-status').textContent, /重复段接缝检查已完成/u, ui.get('task-status').textContent);
  assert.match(ui.get('repeat-seam-status').textContent, /按 9 根经线为一周期，找到 4 条完整周期接缝/u);
  assert.match(ui.get('repeat-seam-status').textContent, /纬面 24、纬背 24 段超限/u);
  assert.equal(ui.get('repeat-seam-evidence').hidden, false);
  await ui.click('repeat-seam-tail');
  assert.equal(ui.get('workspace-content').dataset.view, 'inspect');
  assert.match(ui.get('task-status').textContent, /当前稿第 [0-9]+ 梭、第 [0-9]+ 根经线/u);
});

test('the whole-draft workbench imports and saves a 1024-square WIF', async () => {
  const source = makeLargeLiftplanWif(1024);
  assert.ok(new TextEncoder().encode(source).byteLength > 512 * 1024);
  assert.ok(new TextEncoder().encode(source).byteLength <= 8 * 1024 * 1024);
  const ui = createUI();
  await ui.open('full-size-liftplan.wif', source);
  assert.match(ui.get('source-meta').textContent, /1024 根经线 × 1024 梭/u);
  assert.equal(ui.get('source-action-audit-list').children.length, 48);
  assert.match(ui.get('source-action-audit-page-status').textContent, /显示 1–48 /u);
  await ui.click('source-action-audit-next');
  assert.match(ui.get('source-action-audit-list').textContent, /第 98 梭/u);
  assert.match(ui.get('source-action-audit-page-status').textContent, /显示 49–96 /u);
  assert.ok(ui.get('bad-line').options.length <= 4, 'large drafts must not materialize hundreds of problem-line options');
  assert.equal(await ui.download('download-current'), source);
  const saved = JSON.parse(await ui.download('download-project'));
  assert.equal(saved.source, source);
  assert.equal(saved.originalSource, source);
});

test('bitmap import previews the chosen threshold and orientation, then opens a verified editable WIF', async () => {
  const previousDecoder = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  let closedBitmaps = 0;
  Object.defineProperty(globalThis, 'createImageBitmap', {configurable: true, value: async () => ({width: 2, height: 2,
    bitmapPixels: Uint8ClampedArray.from([0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255, 0, 0, 0, 255]),
    close() { closedBitmaps += 1; }})});
  try {
    const protectedUi = createUI();
    await protectedUi.open('existing.wif', openSampleWif);
    protectedUi.get('float-limit').value = '4';
    await protectedUi.dispatch('float-limit', 'input');
    const drop = await protectedUi.dispatch('source-dropzone', 'drop', {dataTransfer: {files: [{
      name: 'pixels.PNG', type: '', size: 3
    }]}});
    assert.equal(drop.defaultPrevented, true);
    await waitForUI(protectedUi, () => !protectedUi.get('bitmap-draft-controls').hidden);
    assert.deepEqual([...protectedUi.get('bitmap-preview').context.lastImage.filter((_value, index) => index % 4 === 0)],
      [0, 255, 255, 0]);
    assert.match(protectedUi.get('bitmap-status').textContent, /2 经 × 2 梭/u);
    assert.match(protectedUi.get('bitmap-status').textContent, /黑格 2/u);
    await protectedUi.click('bitmap-tc2-download');
    const tiffDownload = protectedUi.downloads.at(-1);
    assert.equal(tiffDownload.name, 'pixels-tc2.tif');
    assert.equal(tiffDownload.blob.type, 'image/tiff');
    assert.deepEqual([...new Uint8Array(await tiffDownload.blob.arrayBuffer()).slice(0, 4)], [0x49, 0x49, 42, 0]);
    const packageBytes = await downloadAfterAsyncAction(protectedUi, 'bitmap-tc2-package-download', true);
    const packageDownload = protectedUi.downloads.at(-1);
    assert.equal(packageDownload.name, 'pixels-tc2-handoff.zip');
    const packageEntries = handoffPackage.readStoredEntries(new Uint8Array(packageBytes),
      ['tc2-pattern.tif', 'drawdown.json', 'README.txt', 'tc2-review.html', 'manifest.json']);
    assert.deepEqual(JSON.parse(new TextDecoder().decode(packageEntries.get('drawdown.json'))).cells, ['10', '01']);
    assert.match(new TextDecoder().decode(packageEntries.get('manifest.json')), /everday-floatkeeper-tc2-handoff/u);
    assert.match(new TextDecoder().decode(packageEntries.get('tc2-review.html')), /TC2 格网复核/u);
    assert.equal(await protectedUi.download('download-current'), openSampleWif);
    assert.equal(closedBitmaps, 1);
    await protectedUi.click('bitmap-open');
    assert.equal(protectedUi.get('replace-panel').hidden, false);
    await protectedUi.click('replace-cancel');
    assert.equal(await protectedUi.download('download-current'), openSampleWif);

    const ui = createUI();
    await ui.open('pixels.png', new Uint8Array([1, 2, 3]), 'bitmap-file');
    await waitForUI(ui, () => !ui.get('bitmap-draft-controls').hidden);
    assert.equal(ui.get('bitmap-resample-source-panel').hidden, true);
    ui.get('drawdown-shaft-capacity').value = '1';
    await ui.dispatch('drawdown-shaft-capacity', 'input');
    assert.match(ui.get('bitmap-status').textContent, /精确需要 2 片综/u);
    assert.match(ui.get('bitmap-status').textContent, /高于你填写的机台上限 1/u);
    assert.equal(ui.get('bitmap-open').disabled, false, 'the capacity warning does not silently block a separate WIF export');
    ui.get('bitmap-mirror').checked = true;
    await ui.dispatch('bitmap-mirror', 'change');
    assert.equal(ui.get('bitmap-png-download').hidden, false);
    assert.equal(ui.get('bitmap-png-download').disabled, false);
    await ui.click('bitmap-png-download');
    const pngDownload = ui.downloads.at(-1);
    assert.equal(pngDownload.name, 'pixels-ada-import.png');
    assert.equal(pngDownload.blob.type, 'image/png');
    assert.deepEqual(new Uint8Array(await pngDownload.blob.arrayBuffer()),
      bitmapPng.createBinaryBitmapPng({columns: 2, rows: 2, cells: [0, 1, 1, 0]}));
    await ui.click('bitmap-open');
    await waitForUI(ui, () => ui.get('source-name').textContent === 'pixels-bitmap.wif'
      && !ui.get('download-current').disabled);
    assert.equal(ui.get('reduction-shafts').value, '1', 'the entered loom limit carries into the rethread comparison');
    const importedWif = await ui.download('download-current');
    const parsed = parseWholeWif(importedWif);
    assert.equal(parsed.shafts, 2, 'a declared 1-shaft limit does not alter the source-equivalent drawdown');
    assert.deepEqual(parsed.cells, [0, 1, 1, 0]);
    assert.match(importedWif, /mirror horizontal=true/u);
    assert.match(importedWif, /Grayscale threshold=128/u);
    await ui.click('reduce-shafts');
    assert.match(ui.get('reduction-status').textContent, /新稿 1 综（上限 1）：精确最少改/u);
    assert.equal(await ui.download('download-current'), importedWif);
    await ui.click('bitmap-audit-run');
    await waitForUI(ui, () => ui.get('bitmap-audit-status').textContent.includes('逐格一致'));
    assert.match(ui.get('bitmap-audit-status').textContent, /逐格一致/u);
    const auditRecordText = await downloadAfterAsyncAction(ui, 'bitmap-audit-download');
    const auditRecord = JSON.parse(auditRecordText);
    assert.equal(auditRecord.format, 'everday-floatkeeper-bitmap-roundtrip');
    assert.equal(auditRecord.reference.columns, 2);
    const receiver = createUI();
    await receiver.open('roundtrip.wif', importedWif);
    await receiver.open('audit.json', auditRecordText, 'bitmap-audit-file');
    await receiver.click('bitmap-audit-run');
    await waitForUI(receiver, () => receiver.get('bitmap-audit-status').textContent.includes('逐格一致'));
    assert.match(receiver.get('bitmap-audit-status').textContent, /逐格一致/u);
    assert.match(receiver.get('bitmap-audit-status').textContent, /SHA-256 与记录一致/u);
    const differentWif = bitmapWif.createBitmapWif({columns: 2, rows: 2, cells: [0, 0, 0, 1]}).source;
    await receiver.open('different-return.wif', differentWif, 'bitmap-audit-wif');
    await waitForUI(receiver, () => receiver.get('bitmap-audit-status').textContent.includes('SHA-256 与记录不同'));
    assert.match(receiver.get('bitmap-audit-status').textContent, /SHA-256 与记录不同/u);
    assert.match(receiver.get('bitmap-audit-status').textContent, /所选文件的新重算结果/u);
    assert.equal(await receiver.download('download-current'), importedWif);
    await ui.open('different-return.wif', differentWif);
    await ui.click('bitmap-audit-run');
    await waitForUI(ui, () => ui.get('bitmap-audit-status').textContent.includes('逐格不一致'));
    assert.match(ui.get('bitmap-audit-status').textContent, /逐格不一致/u);
    assert.match(ui.get('bitmap-audit-status').textContent, /基准 1 → 回读 0/u);
    assert.equal(ui.get('bitmap-audit-preview').hidden, false);
    assert.ok(ui.get('bitmap-audit-expected').context.drawCommands.some(command => command.color === '#bc5934'));
    assert.equal(ui.get('bitmap-draft-controls').hidden, true);
  } finally {
    if (previousDecoder) Object.defineProperty(globalThis, 'createImageBitmap', previousDecoder);
    else delete globalThis.createImageBitmap;
  }
});

test('a TC2 handoff ZIP revalidates TIFF bytes and restores only the drawdown preview', async () => {
  const ui = createUI();
  await ui.open('existing.wif', openSampleWif);
  await ui.click('workspace-deliver');
  const current = await ui.download('download-current');
  const conversion = {threshold: 128, invert: false, mirrorHorizontal: false, flipVertical: false,
    orientation: 'original', resampling: {sourceColumns: 3, sourceRows: 2,
      outputColumns: 3, outputRows: 2, method: 'area-majority'}};
  const archive = await bitmapWif.createTc2HandoffPackage({sourceName: 'tc2-demo', columns: 3, rows: 2,
    cells: [1, 0, 1, 0, 1, 0], conversion});
  await ui.open('tc2-demo.zip', archive);
  await waitForUI(ui, () => !ui.get('download-current').disabled && !ui.get('bitmap-draft-controls').hidden);
  assert.equal(ui.get('source-name').textContent, 'existing.wif');
  assert.equal(await ui.download('download-current'), current);
  assert.equal(ui.get('bitmap-draft-controls').hidden, false);
  assert.equal(ui.get('bitmap-preview').width, 3);
  assert.equal(ui.get('bitmap-preview').height, 2);
  assert.match(ui.get('drawdown-text-status').textContent, /manifest、SHA-256、TIFF 与格网一致、人工复核页一致/u);
  assert.match(ui.get('drawdown-text-status').textContent, /阈值 128.*方向 original.*area-majority/u);
  assert.match(ui.get('task-status').textContent, /完整 WIF 与工程未改变/u);
  assert.deepEqual([...ui.get('bitmap-preview').context.lastImage.filter((_value, index) => index % 4 === 0)],
    [0, 255, 0, 255, 0, 255]);
  assert.equal(ui.get('bitmap-tc2-package-download').disabled, false);
  const repackedBytes = await downloadAfterAsyncAction(ui, 'bitmap-tc2-package-download', true);
  const repacked = await bitmapWif.readTc2HandoffPackage(repackedBytes);
  assert.deepEqual(repacked.drawdown.conversion, conversion);
  ui.get('drawdown-text-orientation').value = 'rotate-180';
  await ui.dispatch('drawdown-text-orientation', 'change');
  const changedPreviewPackage = await downloadAfterAsyncAction(ui, 'bitmap-tc2-package-download', true);
  const changedPreview = await bitmapWif.readTc2HandoffPackage(changedPreviewPackage);
  assert.equal(changedPreview.drawdown.conversion, null, 'editing direction must discard the original source transform claim');
  assert.deepEqual([...changedPreview.drawdown.cells], [0, 1, 0, 1, 0, 1]);
});

test('an explicit issue matrix enters the existing exact two-axis repair workflow without stale-input adoption', async () => {
  const ui = createUI();
  await ui.open('existing.wif', openSampleWif);
  ui.get('drawdown-text-value').value = '0 1 1 1 0 1 0 0 1';
  await ui.dispatch('drawdown-text-value', 'input');
  await ui.click('drawdown-text-preview');
  assert.match(ui.get('drawdown-text-status').textContent, /3 经 × 3 梭/u);
  assert.deepEqual([...ui.get('bitmap-preview').context.lastImage.filter((_value, index) => index % 4 === 0)],
    [255, 0, 0, 0, 255, 0, 255, 255, 0]);
  ui.get('drawdown-text-value').value = '1 1 1';
  await ui.dispatch('drawdown-text-value', 'input');
  assert.equal(ui.get('bitmap-open').disabled, true);
  assert.equal(await ui.download('download-current'), openSampleWif);

  ui.get('drawdown-text-value').value = '0 1 1 1 0 1 0 0 1';
  await ui.dispatch('drawdown-text-value', 'input');
  await ui.click('drawdown-text-preview');
  await ui.click('bitmap-open');
  await waitForUI(ui, () => ui.get('source-name').textContent === '文本矩阵-matrix.wif');
  const imported = await ui.download('download-current');
  assert.deepEqual(parseWholeWif(imported).cells, [0, 1, 1, 1, 0, 1, 0, 0, 1]);
  ui.get('float-limit').value = '2';
  await ui.dispatch('float-limit', 'input');
  await ui.click('analyze');
  await waitForUI(ui, () => ui.get('task-status').textContent.includes('限制 2 格'));
  assert.equal(ui.get('violation-count').textContent, '1');
  assert.equal(ui.get('longest-warp').textContent, '3 格');
  await ui.click('workspace-repair');
  await ui.click('solve-sequence');
  await waitForUI(ui, () => !ui.get('accept-candidate').disabled);
  assert.match(ui.get('candidate-details').textContent, /罚分 1 → 0/u);
  assert.equal(ui.get('sequence-minimum').textContent, '0');
  assert.equal(ui.get('sequence-edits').textContent, '1');
  assert.equal(ui.get('workspace-undo').disabled, true);
  assert.match(ui.get('source-meta').textContent, /候选预览，尚未采用/u);
});

test('direct bitmap import applies a chosen quarter-turn before WIF round-trip', async () => {
  const previousDecoder = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  Object.defineProperty(globalThis, 'createImageBitmap', {configurable: true, value: async () => ({width: 3, height: 2,
    bitmapPixels: Uint8ClampedArray.from([0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255,
      255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255, 255]), close() {}})});
  try {
    const ui = createUI();
    await ui.open('rotated.png', new Uint8Array([1]), 'bitmap-file');
    await waitForUI(ui, () => !ui.get('bitmap-draft-controls').hidden);
    ui.get('drawdown-text-orientation').value = 'rotate-90-clockwise';
    await ui.dispatch('drawdown-text-orientation', 'change');
    assert.equal(ui.get('bitmap-preview').width, 2);
    assert.equal(ui.get('bitmap-preview').height, 3);
    assert.deepEqual([...ui.get('bitmap-preview').context.lastImage.filter((_value, index) => index % 4 === 0)],
      [255, 0, 255, 255, 255, 255]);
    await ui.click('bitmap-open');
    await waitForUI(ui, () => ui.get('source-name').textContent === 'rotated-bitmap.wif');
    const imported = await ui.download('download-current');
    const parsed = parseWholeWif(imported);
    assert.deepEqual([parsed.columns, parsed.rows, parsed.cells], [2, 3, [0, 1, 0, 0, 0, 0]]);
    assert.match(imported, /Binary-grid orientation=rotate-90-clockwise/u);
  } finally {
    if (previousDecoder) Object.defineProperty(globalThis, 'createImageBitmap', previousDecoder);
    else delete globalThis.createImageBitmap;
  }
});

test('a portable image baseline keeps its mirror setting for a read-only CAD WIF return check', async () => {
  const original = parseWholeWifForSequenceRecord(openSampleWif);
  const bitmapPixels = Uint8ClampedArray.from(original.cells.flatMap(cell => cell ? [0, 0, 0, 255] : [255, 255, 255, 255]));
  const previousDecoder = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  Object.defineProperty(globalThis, 'createImageBitmap', {configurable: true, value: async () => ({
    width: original.columns, height: original.rows, bitmapPixels, close() {}
  })});
  try {
    const author = createUI();
    await author.open('image-start.png', new Uint8Array([1]), 'bitmap-file');
    await waitForUI(author, () => !author.get('bitmap-draft-controls').hidden);
    author.get('bitmap-mirror').checked = true;
    await author.dispatch('bitmap-mirror', 'change');
    await author.click('bitmap-use-reference');
    assert.equal(author.get('bitmap-reference-download').disabled, false);
    assert.match(author.get('bitmap-audit-reference').textContent, /水平镜像/u);
    const referenceText = await author.download('bitmap-reference-download');
    const reference = JSON.parse(referenceText);
    assert.equal(reference.reference.conversion.mirrorHorizontal, true);
    assert.equal(Object.hasOwn(reference, 'audit'), false);
    assert.equal(Object.hasOwn(reference, 'currentWifSha256'), false);
    assert.equal(referenceText.includes(openSampleWif), false);

    const receiver = createUI();
    const originalWorkbenchName = receiver.get('source-name').textContent;
    await receiver.open('image-reference.json', referenceText, 'bitmap-audit-file');
    assert.match(receiver.get('task-status').textContent, /可复用二值基准.*转换设置.*不含原图或 WIF/u);
    assert.equal(receiver.get('bitmap-audit-reference').textContent.includes('水平镜像'), true);
    assert.equal(receiver.get('bitmap-audit-wif').disabled, false);
    await receiver.open('adaCAD-return.wif', openSampleWif, 'bitmap-audit-wif');
    await waitForUI(receiver, () => !receiver.get('bitmap-audit-download').disabled);
    assert.match(receiver.get('bitmap-audit-status').textContent, /水平镜像.*可以逐格对齐/u);
    assert.notEqual(receiver.get('bitmap-audit-status').textContent.includes('原方向逐格一致'), true);
    assert.equal(receiver.get('bitmap-audit-hypothesis').value, 'identity');
    receiver.get('bitmap-audit-hypothesis').value = 'horizontal';
    await receiver.dispatch('bitmap-audit-hypothesis', 'change');
    assert.match(receiver.get('bitmap-audit-cell').textContent, /此格一致；全稿 0 处差异.*基准原坐标：第 1 梭／第 48 经/u);
    assert.equal(receiver.get('bitmap-audit-next').disabled, true);
    assert.match(receiver.get('bitmap-audit-status').textContent, /原方向逐格不一致/u);
    assert.equal(receiver.get('source-name').textContent, originalWorkbenchName);
  } finally {
    if (previousDecoder) Object.defineProperty(globalThis, 'createImageBitmap', previousDecoder);
    else delete globalThis.createImageBitmap;
  }
});

test('bitmap import targets a declared loom grid with area-majority and records the resampling witness', async () => {
  const previousDecoder = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  Object.defineProperty(globalThis, 'createImageBitmap', {configurable: true, value: async () => ({width: 2, height: 2,
    bitmapPixels: Uint8ClampedArray.from([0, 0, 0, 255, 255, 255, 255, 255, 255, 255, 255, 255,
      255, 255, 255, 255]), close() {}})});
  try {
    const ui = createUI();
    await ui.open('target-size.png', new Uint8Array([1]), 'bitmap-file');
    await waitForUI(ui, () => !ui.get('bitmap-draft-controls').hidden);
    ui.get('drawdown-resample-mode').value = 'custom';
    await ui.dispatch('drawdown-resample-mode', 'change');
    ui.get('drawdown-resample-columns').value = '1';
    ui.get('drawdown-resample-rows').value = '1';
    ui.get('drawdown-resample-method').value = 'area-majority';
    await ui.dispatch('drawdown-resample-method', 'input');
    assert.equal(ui.get('bitmap-resample-source-panel').hidden, false);
    assert.equal(ui.get('bitmap-resample-source-preview').width, 2);
    assert.equal(ui.get('bitmap-resample-source-preview').height, 2);
    assert.deepEqual([...ui.get('bitmap-resample-source-preview').context.lastImage.filter((_value, index) => index % 4 === 0)],
      [0, 255, 255, 255]);
    assert.equal(ui.get('bitmap-preview').width, 1);
    assert.equal(ui.get('bitmap-preview').height, 1);
    assert.deepEqual([...ui.get('bitmap-preview').context.lastImage], [255, 255, 255, 255]);
    await ui.click('bitmap-open');
    await waitForUI(ui, () => ui.get('source-name').textContent === 'target-size-bitmap.wif');
    const imported = await ui.download('download-current');
    const parsed = parseWholeWif(imported);
    assert.deepEqual([parsed.columns, parsed.rows, parsed.cells], [1, 1, [0]]);
    assert.match(imported, /Resampling=area-majority; oriented input=2x2; output=1x1/u);
    await ui.click('bitmap-audit-run');
    await waitForUI(ui, () => ui.get('bitmap-audit-status').textContent.includes('逐格一致'));
    const record = JSON.parse(await downloadAfterAsyncAction(ui, 'bitmap-audit-download'));
    assert.equal(record.version, 3);
    assert.deepEqual(record.reference.conversion.resampling, {sourceColumns: 2, sourceRows: 2,
      outputColumns: 1, outputRows: 1, method: 'area-majority'});
  } finally {
    if (previousDecoder) Object.defineProperty(globalThis, 'createImageBitmap', previousDecoder);
    else delete globalThis.createImageBitmap;
  }
});

test('matrix import previews and exports an explicit quarter-turn with swapped dimensions', async () => {
  const ui = createUI();
  await ui.open('existing.wif', openSampleWif);
  ui.get('drawdown-text-columns').value = '3';
  ui.get('drawdown-text-value').value = '1 0 0\n0 0 0';
  await ui.dispatch('drawdown-text-value', 'input');
  await ui.click('drawdown-text-preview');
  ui.get('drawdown-text-orientation').value = 'rotate-90-clockwise';
  await ui.dispatch('drawdown-text-orientation', 'change');
  assert.equal(ui.get('bitmap-preview').width, 2);
  assert.equal(ui.get('bitmap-preview').height, 3);
  assert.match(ui.get('bitmap-status').textContent, /2 经 × 3 梭/u);
  assert.deepEqual([...ui.get('bitmap-preview').context.lastImage.filter((_value, index) => index % 4 === 0)],
    [255, 0, 255, 255, 255, 255]);
  assert.equal(ui.get('bitmap-open').disabled, false);
  await ui.click('bitmap-open');
  await waitForUI(ui, () => ui.get('source-name').textContent === '文本矩阵-matrix.wif');
  const generated = await ui.download('download-current');
  const parsed = parseWholeWif(generated);
  assert.deepEqual([parsed.columns, parsed.rows, parsed.cells], [2, 3, [0, 1, 0, 0, 0, 0]]);
  assert.match(generated, /Source Program=EVERDAY Lab binary drawdown text-matrix-rotate-90-clockwise/u);
});

test('a published draft can be audited directly from a bitmap and replayed without opening an editable WIF', async () => {
  const original = parseWholeWif(openSampleWif);
  const previousDecoder = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  const bitmapPixels = Uint8ClampedArray.from(original.cells.flatMap(bit => bit ? [0, 0, 0, 255] : [255, 255, 255, 255]));
  Object.defineProperty(globalThis, 'createImageBitmap', {configurable: true, value: async () => ({
    width: original.columns, height: original.rows, bitmapPixels, close() {}
  })});
  const returnedPicks = original.treadling.map((pick, row) => row === 0 ? [3] : pick);
  const returned = String.fromCharCode(65279) + replaceTreadling(openSampleWif, returnedPicks);
  const digest = text => createHash('sha256').update(text).digest('hex');
  try {
    const ui = createUI();
    await ui.open('herringbone.png', new Uint8Array([1, 2, 3]), 'bitmap-file');
    await ui.click('bitmap-use-reference');
    assert.equal(ui.get('bitmap-audit-run').disabled, true);
    await ui.open('cad-return.wif', returned, 'bitmap-audit-wif');
    await waitForUI(ui, () => !ui.get('bitmap-audit-download').disabled);
    assert.equal(ui.get('download-current').disabled, true);
    assert.match(ui.get('bitmap-audit-target').textContent, /只读文件.*cad-return[.]wif/u);
    assert.match(ui.get('bitmap-audit-status').textContent, /原方向逐格不一致：48 处/u);
    assert.ok(ui.get('bitmap-audit-cell').textContent.includes('第 1 / 48 处差异'));
    await ui.click('bitmap-audit-next');
    assert.ok(ui.get('bitmap-audit-cell').textContent.includes('第 2 / 48 处差异'));
    ui.get('bitmap-audit-row').value = '1';
    ui.get('bitmap-audit-column').value = '48';
    await ui.dispatch('bitmap-audit-locate', 'submit');
    assert.ok(ui.get('bitmap-audit-cell').textContent.includes('第 48 / 48 处差异'));
    assert.equal(ui.get('bitmap-audit-next').disabled, true);
    await ui.click('bitmap-audit-prev');
    assert.ok(ui.get('bitmap-audit-cell').textContent.includes('第 47 / 48 处差异'));
    const recordText = await ui.download('bitmap-audit-download');
    const record = JSON.parse(recordText);
    assert.equal(record.currentWifSha256, digest(returned));
    assert.equal(record.audit.identityMismatchCount, 48);

    await ui.click('bitmap-reconcile-run');
    await waitForUI(ui, () => !ui.get('bitmap-reconcile-download').disabled);
    assert.match(ui.get('bitmap-reconcile-status').textContent, /48 处差异已归零，改动 1 梭/u);
    assert.equal(ui.get('bitmap-reconcile-floats').hidden, false);
    const beforeAnalysis = scanWholeDraft({columns: original.columns, rows: original.rows,
      cells: parseWholeWif(returned).cells}, 3);
    const afterAnalysis = scanWholeDraft({columns: original.columns, rows: original.rows, cells: original.cells}, 3);
    assert.equal(ui.get('bitmap-reconcile-before-violations').textContent, String(beforeAnalysis.violationCount));
    assert.equal(ui.get('bitmap-reconcile-after-violations').textContent, String(afterAnalysis.violationCount));
    assert.match(ui.get('bitmap-reconcile-status').textContent,
      new RegExp('同一 F=3 扫描，超限段 ' + beforeAnalysis.violationCount + ' → ' + afterAnalysis.violationCount, 'u'));
    const reconciled = await ui.download('bitmap-reconcile-download');
    assert.deepEqual(parseWholeWif(reconciled).cells, original.cells);
    assert.equal(ui.get('download-current').disabled, true, 'the corrected side copy never becomes the current WIF');
    await ui.open('corrected.wif', reconciled, 'bitmap-audit-wif');
    await waitForUI(ui, () => /原方向逐格一致/.test(ui.get('bitmap-audit-status').textContent));
    assert.equal(ui.get('bitmap-reconcile').hidden, true);
    assert.equal(ui.get('bitmap-reconcile-download').disabled, true, 'a previous candidate cannot be exported for a new target');

    const receiver = createUI();
    assert.equal(receiver.get('bitmap-audit').hidden, true);
    await receiver.open('audit.json', recordText, 'bitmap-audit-file');
    assert.equal(receiver.get('bitmap-audit').hidden, false);
    assert.equal(receiver.get('bitmap-audit-download').disabled, true);
    await receiver.open('same-return.wif', returned, 'bitmap-audit-wif');
    await waitForUI(receiver, () => !receiver.get('bitmap-audit-download').disabled);
    assert.match(receiver.get('bitmap-audit-status').textContent, /SHA-256 与记录一致/u);
    assert.equal(receiver.get('download-current').disabled, true);

    await receiver.open('original.wif', openSampleWif);
    await receiver.open('cad-return.wif', returned, 'bitmap-audit-wif');
    await waitForUI(receiver, () => !receiver.get('bitmap-audit-download').disabled);
    await receiver.click('bitmap-audit-run');
    await waitForUI(receiver, () => !receiver.get('bitmap-audit-download').disabled);
    assert.match(receiver.get('bitmap-audit-target').textContent, /工作台当前稿.*original[.]wif/u);
    assert.match(receiver.get('bitmap-audit-status').textContent, /原方向逐格一致：1152 个/u);
    assert.equal(JSON.parse(await receiver.download('bitmap-audit-download')).currentWifSha256, digest(openSampleWif));
    assert.equal(await receiver.download('download-current'), openSampleWif);
  } finally {
    if (previousDecoder) Object.defineProperty(globalThis, 'createImageBitmap', previousDecoder);
    else delete globalThis.createImageBitmap;
  }
});

test('a blocked reference can explicitly retry with two original treadles and export an exact side copy', async () => {
  const original = parseWholeWif(openSampleWif);
  const referenceSource = replaceTreadling(openSampleWif, original.treadling.map((pick, row) => row === 0 ? [1, 2] : pick));
  const reference = parseWholeWif(referenceSource);
  const matrix = Array.from({length: reference.rows}, (_entry, row) =>
    reference.cells.slice(row * reference.columns, (row + 1) * reference.columns).join(' ')).join('\n');
  const ui = createUI();
  await ui.open('herringbone.wif', openSampleWif);
  ui.get('drawdown-text-columns').value = String(reference.columns);
  ui.get('drawdown-text-value').value = matrix;
  await ui.dispatch('drawdown-text-value', 'input');
  await ui.click('drawdown-text-preview');
  await ui.click('bitmap-use-reference');
  await ui.open('herringbone-return.wif', openSampleWif, 'bitmap-audit-wif');
  await waitForUI(ui, () => !ui.get('bitmap-reconcile-run').disabled);
  assert.equal(ui.get('bitmap-reconcile-pair-option').hidden, true);
  await ui.click('bitmap-reconcile-run');
  await waitForUI(ui, () => !ui.get('bitmap-reconcile-pairs').disabled);
  assert.match(ui.get('bitmap-reconcile-status').textContent, /1 梭无法用原穿综/u);
  assert.equal(ui.get('bitmap-reconcile-download').disabled, true);
  await ui.click('bitmap-reconcile-pairs');
  await waitForUI(ui, () => !ui.get('bitmap-reconcile-download').disabled);
  assert.match(ui.get('bitmap-reconcile-status').textContent, /12 处差异已归零，改动 1 梭.*1 梭使用原稿未用过的双踏组合/u);
  assert.equal(ui.get('bitmap-reconcile-witnesses').children[0].textContent, '第 1 梭：踏板 1 + 2');
  const corrected = parseWholeWif(await ui.download('bitmap-reconcile-download'));
  assert.deepEqual(corrected.cells, reference.cells);
  assert.deepEqual(corrected.tieup, original.tieup);
  assert.equal(await ui.download('download-current'), openSampleWif);
});

test('an exact mirrored WIF/reference mismatch cannot be mis-repaired as weaving edits', async () => {
  const original = parseWholeWif(openSampleWif);
  const previousDecoder = Object.getOwnPropertyDescriptor(globalThis, 'createImageBitmap');
  const bitmapPixels = Uint8ClampedArray.from(original.cells.flatMap(bit => bit ? [0, 0, 0, 255] : [255, 255, 255, 255]));
  Object.defineProperty(globalThis, 'createImageBitmap', {configurable: true, value: async () => ({
    width: original.columns, height: original.rows, bitmapPixels, close() {}
  })});
  try {
    const ui = createUI();
    await ui.open('herringbone.png', new Uint8Array([1, 2, 3]), 'bitmap-file');
    ui.get('bitmap-mirror').checked = true;
    await ui.dispatch('bitmap-mirror', 'change');
    assert.equal(ui.get('bitmap-use-reference').disabled, false, ui.get('bitmap-status').textContent);
    await ui.click('bitmap-use-reference');
    await ui.open('original.wif', openSampleWif, 'bitmap-audit-wif');
    await waitForUI(ui, () => !/尚未选择/u.test(ui.get('bitmap-audit-target').textContent));
    assert.ok(ui.get('bitmap-audit').hidden === false, ui.get('task-status').textContent);
    assert.match(ui.get('bitmap-audit-status').textContent, /水平镜像.*下可以逐格对齐/u, ui.get('task-status').textContent);
    assert.equal(ui.get('bitmap-reconcile').hidden, true);
    assert.equal(ui.get('bitmap-reconcile-run').disabled, true);
  } finally {
    if (previousDecoder) Object.defineProperty(globalThis, 'createImageBitmap', previousDecoder);
    else delete globalThis.createImageBitmap;
  }
});

test('open licensed sample uses the real file workflow and supports explicit edits, adoption and saved handoff', async () => {
  const requests = [];
  const ui = createUI(new Map(), {fetchSample: async url => { requests.push(url.href); return new Response(openSampleWif); }});
  await ui.click('open-sample');
  assert.equal(requests.length, 1);
  assert.ok(requests[0].endsWith('/floatkeeper/samples/pankratz-herringbone.wif'));
  assert.equal(ui.get('source-name').textContent, 'pankratz-herringbone.wif');
  assert.equal(ui.get('violation-count').textContent, '0');
  assert.equal(ui.beforeUnload().defaultPrevented, false);
  const untouched = JSON.parse(await ui.download('download-project'));
  assert.equal(untouched.source, openSampleWif);
  ui.get('pick-treadles').value = '3';
  await ui.click('preview-pick');
  assert.equal(JSON.parse(await ui.download('download-project')).source, openSampleWif);
  await ui.click('accept-candidate');
  const adopted = JSON.parse(await ui.download('download-project'));
  assert.equal(adopted.originalSource, openSampleWif);
  assert.notEqual(adopted.source, openSampleWif);
  assert.deepEqual(parseWholeWif(adopted.source).treadling[0], [3]);
  assert.match(adopted.source, /Design parameters by Elizabeth Pankratz/u);
  await ui.click('undo-adoption');
  assert.equal(await ui.download('download-current'), openSampleWif);
});

test('the portal opens its weaveDraft diamond sample at F=2 for inspection, repair, adoption and export', async () => {
  const sampleUrl = new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url);
  const sampleWif = readFileSync(sampleUrl, 'utf8');
  const ui = createUI(new Map(), {hash: '#sample-diamond', fetchSample: async url => {
    assert.equal(url.href, sampleUrl.href);
    return new Response(sampleWif);
  }});
  await waitForUI(ui, () => !ui.get('download-current').disabled);
  assert.equal(ui.get('source-name').textContent, 'weavedraft-diamond-liftplan.wif', ui.get('task-status').textContent);
  assert.equal(ui.get('sample-provenance-weavedraft').hidden, false);
  assert.equal(ui.get('float-limit').value, '2');
  assert.equal(ui.get('violation-count').textContent, '213');
  assert.equal(ui.get('workspace-content').dataset.view, 'inspect');
  assert.equal(ui.get('workspace-title').ownerDocument.activeElement, ui.get('workspace-title'));

  await ui.click('repair');
  assert.match(ui.get('candidate-summary').textContent, /已改 8 梭、改 45 格、剩余 137 段/u);
  const candidateWif = await ui.download('download-candidate');
  const before = parseWholeWif(sampleWif);
  const candidate = parseWholeWif(candidateWif);
  assert.equal(candidate.mode, 'liftplan');
  const drawdown = ({columns, rows, cells}) => ({columns, rows, cells});
  const comparison = compareWholeDraft(drawdown(before), drawdown(candidate), 2);
  assert.equal(comparison.before.violationCount, 213);
  assert.equal(comparison.after.violationCount, 137);
  assert.equal(comparison.changedCellCount, 45);
  assert.equal(comparison.changedRowCount, 8);
  assert.deepEqual(parseWholeWif(await ui.download('download-current')).cells, before.cells);

  await ui.click('accept-candidate');
  assert.equal(ui.get('violation-count').textContent, '137');
  assert.deepEqual(parseWholeWif(await ui.download('download-current')).cells, candidate.cells);
  await ui.click('undo-adoption');
  assert.equal(ui.get('violation-count').textContent, '213');
  assert.deepEqual(parseWholeWif(await ui.download('download-current')).cells, before.cells);
});

test('an unavailable portal sample leaves ordinary WIF import available at its default cap', async () => {
  const ui = createUI(new Map(), {hash: '#sample-diamond', fetchSample: async () => new Response(null, {status: 404})});
  await waitForUI(ui, () => /站开放样稿|本站 WIF 样稿暂不可用/u.test(ui.get('task-status').textContent) && !ui.get('source-file').disabled);
  assert.match(ui.get('task-status').textContent, /本站 WIF 样稿暂不可用/u);
  const sample = readFileSync(new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url), 'utf8');
  await ui.open('manual.wif', sample);
  assert.equal(ui.get('float-limit').value, '3');
  assert.equal(ui.get('violation-count').textContent, '0');
});

test('the workbench next step recomputes a changed limit before suggesting repair or export', async () => {
  const sample = readFileSync(new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url), 'utf8');
  const ui = createUI(new Map(), {fetchSample: async () => new Response(sample)});
  assert.equal(ui.get('workspace-next').hidden, true);
  await ui.click('open-weavedraft-sample');
  assert.match(ui.get('workspace-next-text').textContent, /发现 213 段/u);
  await ui.click('workspace-next-action');
  assert.equal(ui.get('workspace-content').dataset.view, 'repair');
  await ui.click('workspace-inspect');
  ui.get('float-limit').value = '3';
  await ui.dispatch('float-limit', 'input');
  assert.equal(ui.get('workspace-next-action').textContent, '按新上限分析');
  await ui.click('workspace-next-action');
  assert.match(ui.get('workspace-next-text').textContent, /没有超限浮线/u);
  await ui.click('workspace-next-action');
  assert.equal(ui.get('workspace-content').dataset.view, 'deliver');
  assert.equal(await ui.download('download-current'), sample);
});

test('the guided public WIF route solves and distinguishes candidate and current exports', async () => {
  const sample = readFileSync(new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url), 'utf8');
  const ui = createUI(new Map(), {fetchSample: async () => new Response(sample)});
  await ui.click('open-weavedraft-sample');
  await ui.click('workspace-next-secondary');
  assert.equal(ui.get('workspace-content').dataset.view, 'protect');
  await ui.click('workspace-next-action');
  assert.equal(ui.get('sequence-action-domain').value, 'per-pick-original-shaft-subsets');
  assert.match(ui.get('workspace-next-text').textContent, /第 1–24 梭.*原有综片任意组合/u);
  await ui.click('workspace-next-action');
  await waitForUI(ui, () => ui.get('workspace-content').dataset.view === 'compare' && !ui.get('workspace-next-action').disabled);
  assert.match(ui.get('workspace-next-text').textContent, /213 → 0 段，改变 155 个交点/u);
  const candidate = await ui.download('workspace-next-action');
  assert.notEqual(candidate, sample);
  assert.equal(await ui.download('download-current'), sample);

  await ui.click('workspace-next-secondary');
  assert.equal(ui.get('workspace-content').dataset.view, 'deliver');
  assert.equal(await ui.download('workspace-next-action'), candidate);
  assert.equal(ui.get('workspace-next-secondary').textContent, '保存工程 JSON');
  const project = JSON.parse(await ui.downloadUnconfirmed('workspace-next-secondary'));
  assert.equal(project.source, candidate);
  assert.equal(project.originalSource, sample);
});

test('manual repeat editing preserves verified full-draft copies through preview, adoption and undo', async () => {
  const sampleWif = readFileSync(new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url), 'utf8');
  const ui = createUI(new Map(), {fetchSample: async () => new Response(sampleWif)});
  await ui.click('open-weavedraft-sample');
  ui.get('pick-treadles').value = '1,2,4';
  ui.get('pick-repeat-period').value = '6';
  await ui.click('preview-pick');
  await waitForUI(ui, () => ui.get('candidate-summary').textContent.length > 0);
  assert.match(ui.get('candidate-summary').textContent, /已改 4 梭、改 20 格/u);
  const before = parseWholeWif(sampleWif);
  const candidateWif = await ui.download('download-candidate');
  const candidate = parseWholeWif(candidateWif);
  assert.deepEqual(candidate.liftplan[0], [1, 2, 4]);
  for (const row of [6, 12, 18]) assert.deepEqual(candidate.liftplan[row], [1, 2, 4]);
  for (const row of [1, 2, 3, 7, 8, 9, 13, 14, 15, 19, 20, 21]) {
    assert.deepEqual(candidate.liftplan[row], before.liftplan[row]);
  }
  assert.deepEqual(parseWholeWif(await ui.download('download-current')).cells, before.cells);
  await ui.click('accept-candidate');
  assert.deepEqual(parseWholeWif(await ui.download('download-current')).cells, candidate.cells);
  await ui.click('undo-adoption');
  assert.deepEqual(parseWholeWif(await ui.download('download-current')).cells, before.cells);
});

test('Turkey-Foot opens directly into a 48-pick tabby handoff without changing its 24-pick source', async () => {
  const sampleUrl = new URL('../public/floatkeeper/samples/atwater-turkey-foot.wif', import.meta.url);
  const sampleWif = readFileSync(sampleUrl, 'utf8');
  const ui = createUI(new Map(), {fetchSample: async url => {
    assert.equal(url.href, sampleUrl.href);
    return new Response(sampleWif);
  }});
  await ui.click('open-atwater-sample');
  assert.equal(ui.get('workspace-content').dataset.view, 'deliver');
  assert.equal(ui.get('tabby-sample-guide').hidden, false);
  assert.equal(ui.get('tabby-result').hidden, true);
  await ui.click('tabby-build');
  assert.match(ui.get('tabby-summary').textContent, /原稿 24 梭，插入 24 梭，扩展为 48 梭/u);
  const expanded = await ui.download('tabby-download-wif');
  const actual = parseWholeWif(expanded);
  const pattern = parseWholeWif(sampleWif);
  assert.equal(actual.rows, 48);
  assert.equal(actual.columns, 24);
  assert.deepEqual(actual.treadling.filter((_pick, index) => index % 2), pattern.treadling);
  assert.deepEqual(actual.treadling.filter((_pick, index) => !(index % 2)),
    Array.from({length: 24}, (_unused, index) => [5 + index % 2]));
  assert.equal(await ui.download('download-current'), sampleWif);
});

test('tabby expansion reads explicit liftplan actions, exports a printable read-only sequence, and leaves the WIF untouched', async () => {
  const sampleUrl = new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url);
  const sampleWif = readFileSync(sampleUrl, 'utf8');
  const ui = createUI(new Map(), {fetchSample: async () => new Response(sampleWif)});
  await ui.click('open-weavedraft-sample');
  ui.get('tabby-placement').value = '';
  ui.get('tabby-cadence').value = '';
  ui.get('tabby-every').value = '2';
  ui.get('tabby-action-first').value = '1';
  ui.get('tabby-action-second').value = '2';
  await ui.click('tabby-build');
  assert.match(ui.get('tabby-summary').textContent, /原稿 24 梭，插入 22 梭，扩展为 46 梭；F=2 下有 \d+ 个超长段/u);
  assert.equal(ui.get('tabby-preview-rows').children.length, 46);
  assert.equal(ui.get('source-name').textContent, 'weavedraft-diamond-liftplan.wif');
  const project = JSON.parse(await ui.download('download-project'));
  assert.equal(project.source, sampleWif);
  const record = JSON.parse(await ui.download('tabby-download-json'));
  assert.equal(record.format, 'everone-floatkeeper-tabby-plan');
  assert.equal(record.placement, 'after');
  assert.equal(record.cadence, 'pair');
  assert.equal(record.totalRows, 46);
  assert.equal(record.rows.filter(row => row.kind === 'tabby').length, 22);
  const html = await ui.download('tabby-download-html');
  assert.match(html, /Tabby 扩展梭序/u);
  assert.match(html, /每组一对：每满 2 个原稿梭后补 2 梭/u);
  assert.match(html, /原稿第 24 梭/u);
  assert.match(html, /default-src 'none'/u);
  assert.equal(parseWholeWif(sampleWif).rows, 24);
});

test('warp winding preview keeps WIF color order, bout navigation, per-end totals, and a standalone download', async () => {
  const source = readFileSync(new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url), 'utf8');
  const ui = createUI();
  await ui.open('weavedraft-diamond-liftplan.wif', source);
  ui.get('warp-winding').open = true;
  await ui.dispatch('warp-winding', 'toggle');
  assert.match(ui.get('warp-winding-status').textContent, /30 根经线 · 2 束/u);
  ui.get('warp-winding-width').value = '8';
  ui.get('warp-winding-order').value = 'descending';
  ui.get('warp-winding-length').value = '2.75';
  await ui.dispatch('warp-winding-length', 'input');
  assert.ok(ui.get('warp-winding-position').textContent.includes('第 1 / 4 束 · 经线 30→23'));
  assert.ok(ui.get('warp-winding-yarns').textContent.includes('槽 2 · #961414 · 30 根 / 82.5 米'));
  await ui.click('warp-winding-next');
  assert.ok(ui.get('warp-winding-position').textContent.includes('第 2 / 4 束 · 经线 22→15'));
  await ui.click('warp-winding-prev');
  const sheet = await downloadAfterAsyncAction(ui, 'download-warp-winding');
  assert.ok(sheet.includes('源稿文件名：<strong>weavedraft-diamond-liftplan.wif</strong>'));
  assert.ok(sheet.includes('源 WIF 文本 SHA-256：<code>' + createHash('sha256').update(source).digest('hex') + '</code>'));
  assert.match(sheet, /第 1 束 · WIF 经线 30 → 23 · 8 根/u);
  assert.ok(sheet.includes('每根假定长度：<strong>2.75 米</strong>'));
  assert.equal(sheet.includes('<script'), false);
  assert.equal(sheet.includes('http://'), false);
  assert.equal(sheet.includes('https://'), false);
  assert.equal(await ui.download('download-current'), source);
  await ui.open('pankratz-herringbone.wif', openSampleWif);
  await ui.dispatch('warp-winding-width', 'input');
  assert.match(ui.get('warp-winding-status').textContent, /48 根色号未知/u);
  assert.ok(ui.get('warp-winding-yarns').textContent.includes('色号未知 · 48 根 / 132 米'));
  assert.equal(ui.get('warp-winding').open, true);
});

test('tabby WIF export creates a separate full-height draft and preserves all source picks and colors', async () => {
  const sampleWif = readFileSync(new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url), 'utf8');
  const ui = createUI(new Map(), {fetchSample: async () => new Response(sampleWif)});
  await ui.click('open-weavedraft-sample');
  ui.get('tabby-placement').value = 'after';
  ui.get('tabby-cadence').value = 'pair';
  ui.get('tabby-every').value = '2';
  ui.get('tabby-action-first').value = '1';
  ui.get('tabby-action-second').value = '2';
  await ui.click('tabby-build');
  ui.get('tabby-color-a').value = '1';
  ui.get('tabby-color-b').value = '2';
  const savedProject = JSON.parse(await ui.download('download-project'));
  const expandedWif = await downloadAfterAsyncAction(ui, 'tabby-download-wif');
  const original = parseWholeWif(sampleWif);
  const expanded = parseWholeWif(expandedWif);
  const colors = readWifColors(expandedWif);
  const plan = createTabbyPlan(sampleWif, {every: 2, placement: 'after', cadence: 'pair', firstAction: [1], secondAction: [2], order: 'first-second', limit: 2});
  assert.equal(savedProject.source, sampleWif);
  assert.equal(ui.get('source-name').textContent, 'weavedraft-diamond-liftplan.wif');
  assert.equal(expanded.mode, 'liftplan');
  assert.equal(expanded.rows, 46);
  assert.equal(expanded.columns, original.columns);
  assert.equal(expanded.risingShed, original.risingShed);
  assert.deepEqual(expanded.threading, original.threading);
  assert.deepEqual(expanded.cells, plan.cells);
  for (const [expandedIndex, row] of plan.rows.entries()) {
    if (row.kind !== 'pattern') continue;
    assert.deepEqual(expanded.liftplan[expandedIndex], original.liftplan[row.sourceRow]);
  }
  assert.deepEqual(colors.weft[2], [255, 255, 255]);
  assert.deepEqual(colors.weft[3], [150, 20, 20]);
  assert.match(expandedWif, /LIFTPLAN=yes/u);
  const downloadCount = ui.downloads.length;
  ui.get('tabby-color-a').value = '999';
  ui.get('tabby-color-b').value = '1000';
  await ui.click('tabby-download-wif');
  assert.equal(ui.downloads.length, downloadCount);
  assert.match(ui.get('task-status').textContent, /调色板/u);
  assert.equal(parseWholeWif(sampleWif).rows, 24);
});

test('tabby defaults to alternating picks and hands off the previewed cadence', async () => {
  const sampleWif = readFileSync(new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url), 'utf8');
  const ui = createUI(new Map(), {fetchSample: async () => new Response(sampleWif)});
  await ui.click('open-weavedraft-sample');
  const cadence = ui.get('tabby-cadence');
  assert.equal(cadence.value, 'alternating');
  ui.get('tabby-placement').value = 'after';
  ui.get('tabby-every').value = '2';
  ui.get('tabby-order').value = 'second-first';
  ui.get('tabby-action-first').value = '1';
  ui.get('tabby-action-second').value = '2';
  await ui.click('tabby-build');

  const rule = /交替单梭：每满 2 个原稿梭后补 1 梭，从 Tabby B 开始.*末梭后不插/u;
  assert.match(ui.get('tabby-summary').textContent, rule);
  const rows = ui.get('tabby-preview-rows').children;
  assert.deepEqual([2, 5, 8].map(index => rows[index].children[1].textContent), ['新增 Tabby B', '新增 Tabby A', '新增 Tabby B']);
  const record = JSON.parse(await ui.download('tabby-download-json'));
  assert.equal(record.cadence, 'alternating');
  assert.deepEqual(record.rows.slice(-2).map(row => row.sourceRow), [22, 23]);
  const html = await ui.download('tabby-download-html');
  assert.match(html, rule);
  assert.ok(html.includes('<td>新增 Tabby B</td>'));
  const wif = parseWholeWif(await downloadAfterAsyncAction(ui, 'tabby-download-wif'));
  assert.equal(wif.rows, 35);
  assert.deepEqual([2, 5, 8].map(index => wif.liftplan[index]), [[2], [1], [2]]);

  cadence.value = 'pair';
  await ui.dispatch('tabby-cadence', 'change');
  assert.equal(ui.get('tabby-result').hidden, true);
  assert.equal(ui.get('tabby-download-wif').disabled, true);
});

test('tabby defaults to group-before placement and hands off first and final partial groups', async () => {
  const ui = createUI();
  await ui.open('tabby-placement.wif', makeLiftplanWif('Tabby placement', 5));
  const placement = ui.get('tabby-placement');
  assert.equal(placement.value, 'before');
  ui.get('tabby-every').value = '2';
  ui.get('tabby-order').value = 'second-first';
  ui.get('tabby-action-first').value = '1';
  ui.get('tabby-action-second').value = '2';
  await ui.click('tabby-build');

  const rule = /每组（2 个原稿梭）前补 1 梭.*首组与末尾不足一组也补，末梭后不插/u;
  assert.match(ui.get('tabby-summary').textContent, rule);
  const sources = ui.get('tabby-preview-rows').children.map(row => row.children[1].textContent);
  assert.deepEqual(sources, ['新增 Tabby B', '原稿第 1 梭', '原稿第 2 梭', '新增 Tabby A',
    '原稿第 3 梭', '原稿第 4 梭', '新增 Tabby B', '原稿第 5 梭']);
  const record = JSON.parse(await ui.download('tabby-download-json'));
  assert.equal(record.placement, 'before');
  assert.deepEqual(record.rows.map(row => row.sourceRow), [null, 0, 1, null, 2, 3, null, 4]);
  assert.deepEqual(record.tabbyStructure, {
    validPlainWeave: true, nonAlternatingPairsA: [], nonAlternatingPairsB: [], sameStateEnds: []
  });
  const advisory = ui.get('tabby-structure').textContent;
  assert.match(advisory, /符合平纹交替.*不验证实织布面/u);
  const html = await ui.download('tabby-download-html');
  assert.match(html, rule);
  assert.ok(html.includes(advisory));
  const wif = parseWholeWif(await downloadAfterAsyncAction(ui, 'tabby-download-wif'));
  assert.deepEqual(wif.liftplan, [[2], [1], [1], [1], [1], [1], [2], [1]]);

  placement.value = 'after';
  await ui.dispatch('tabby-placement', 'change');
  assert.equal(ui.get('tabby-result').hidden, true);
  for (const format of ['wif', 'html', 'json']) assert.equal(ui.get('tabby-download-' + format).disabled, true);
});

test('tabby reports non-plain crossing witnesses without blocking handoffs', async () => {
  const ui = createUI();
  const wif = makeLiftplanWif('Non-plain tabby', 5).replace('[THREADING]\n1=1\n2=2', '[THREADING]\n1=1\n2=1');
  await ui.open('non-plain-tabby.wif', wif);
  ui.get('tabby-action-first').value = '1';
  ui.get('tabby-action-second').value = '1,2';
  await ui.click('tabby-build');

  const advisory = ui.get('tabby-structure').textContent;
  assert.match(advisory, /未构成平纹：A 梭有 2 对相邻经端同态（首处第 1–2 经端）；B 梭有 4 对/u);
  assert.match(advisory, /A\/B 在 4 根经端上同态（首处第 1 经端）。仍可按这些动作扩展和导出。只检查稿上交点，不验证实织布面/u);
  assert.ok((await ui.download('tabby-download-html')).includes(advisory));
  const record = JSON.parse(await ui.download('tabby-download-json'));
  assert.deepEqual(record.tabbyStructure, {
    validPlainWeave: false, nonAlternatingPairsA: [1, 2], nonAlternatingPairsB: [1, 2, 3, 4], sameStateEnds: [1, 2, 3, 5]
  });
  const exported = parseWholeWif(await downloadAfterAsyncAction(ui, 'tabby-download-wif'));
  assert.deepEqual(exported.liftplan[2], [1, 2]);
});

test('WeavePoint preflight distinguishes dual WIF mode selection from single-representation files', async () => {
  const ui = createUI();
  const dual = withConsistentLiftplan(makeWif('WeavePoint dual', 4));
  await ui.open('dual.wif', dual);
  assert.equal(ui.get('weavepoint-handoff').hidden, false);
  assert.match(ui.get('weavepoint-handoff-summary').textContent, /同时含一致/u);
  assert.equal(ui.get('weavepoint-mode').value, '');
  assert.equal(ui.get('weavepoint-preservation').value, '');
  assert.match(ui.get('weavepoint-mode-readout').textContent, /没有默认推断/u);
  ui.get('weavepoint-mode').value = 'liftplan';
  await ui.dispatch('weavepoint-mode', 'change');
  assert.match(ui.get('weavepoint-mode-readout').textContent, /Liftplan/u);
  ui.get('weavepoint-preservation').value = 'both';
  await ui.dispatch('weavepoint-preservation', 'change');
  assert.match(ui.get('weavepoint-handoff-save').textContent, /Save in both Tie-up and Liftplan format/u);
  await ui.open('both.wif', dual, 'handoff-file');
  assert.match(ui.get('weavepoint-handoff-save').textContent, /实际回导 WIF 含：两种表示/u);
  assert.match(ui.get('weavepoint-handoff-save').textContent, /两者相符/u);
  ui.get('weavepoint-preservation').value = 'current';
  await ui.dispatch('weavepoint-preservation', 'change');
  assert.match(ui.get('weavepoint-handoff-save').textContent, /两者不符/u);
  await ui.open('single.wif', makeWif('WeavePoint single', 4));
  assert.match(ui.get('weavepoint-handoff-summary').textContent, /只有 TIEUP\/TREADLING/u);
  assert.equal(ui.get('weavepoint-mode-label').hidden, true);
});

test('candidate review exposes a binary structure fingerprint without pretending to score pattern quality', async () => {
  const ui = createUI();
  const source = makeWif('Pattern fingerprint', 6);
  await ui.open('pattern-fingerprint.wif', source);
  ui.get('pick-treadles').value = '2';
  await ui.click('preview-pick');
  assert.equal(ui.get('candidate-pattern').hidden, false);
  assert.match(ui.get('candidate-pattern').textContent, /二值结构指纹：完整梭行型 2 → 2 种、经线历史 2 → 2 种/u);
  assert.match(ui.get('candidate-pattern').textContent, /逐梭未变 5\/6/u);
  assert.match(ui.get('candidate-pattern').textContent, /不是花样识别、审美评分或成布预测/u);
  const report = JSON.parse(await downloadAfterAsyncAction(ui, 'download-candidate-report'));
  assert.equal(report.format, 'everone-floatkeeper-candidate-review');
  assert.equal(report.comparison.changedPicks, 1);
  assert.equal(report.actions.length, 1);
  assert.equal(typeof report.identity.currentWifSha256, 'string');
  assert.doesNotMatch(JSON.stringify(report), /\[WIF\]|source=/u);
  const sheet = await downloadAfterAsyncAction(ui, 'download-candidate-sheet');
  assert.match(sheet, /未采用候选审阅清单/u);
  assert.match(sheet, /原稿 → 未采用候选/u);
  assert.match(sheet, /交接稿身份/u);
  assert.match(sheet, /[0-9a-f]{64}/u);
  assert.match(sheet, /同坐标组织图/u);
  assert.match(sheet, /data:image\/png;base64,iVBORw0KGgo/u);
  assert.match(sheet, /暗色表示经线在上/u);
  assert.doesNotMatch(sheet, /\[WIF\]|Pattern fingerprint/u);
  const bundle = await candidatePackage.readCandidatePackage(
    await downloadAfterAsyncAction(ui, 'download-candidate-package', true));
  assert.equal(bundle.currentWif, source);
  assert.notEqual(bundle.candidateWif, source);
  assert.match(bundle.reviewText, /everone-floatkeeper-candidate-review/u);
  assert.match(bundle.reviewHtml, /未采用候选审阅清单/u);
  assert.equal(bundle.manifest.version, 2);
  assert.equal((bundle.reviewHtml.match(/data:image\/png;base64,/gu) ?? []).length, 2);
  assert.match(bundle.reviewHtml, /两图使用相同网格比例/u);
  const candidateWif = await ui.download('download-candidate');
  assert.equal(parseWholeWif(candidateWif).cells.length, 6 * 6);
  assert.equal(await ui.download('download-current'), source);
  assert.equal(ui.get('candidate-panel').hidden, false);
  assert.equal(ui.beforeUnload().defaultPrevented, false);
});

test('action audit locates explicit and missing zero actions without guessing a repair', async () => {
  const lineBreak = String.fromCharCode(10);
  const explicit = makeWif('Explicit empty action', 4).replace('1=1' + lineBreak + '2=2' + lineBreak + '[TREADLING]', '1=1' + lineBreak + '2= ; unfinished' + lineBreak + '[TREADLING]');
  const ui = createUI();
  await ui.open('explicit-empty.wif', explicit);
  assert.equal(ui.get('source-action-audit').hidden, false);
  assert.match(ui.get('source-action-audit-summary').textContent, /发现 1 条/u);
  assert.match(ui.get('source-action-audit-list').textContent, /TIEUP.*第 2 踏板：显式空值.*第 2、4 梭引用/u);
  assert.equal(ui.get('tieup-repair').hidden, false);
  assert.match(ui.get('tieup-empty-treadle').options[0].textContent, /显式空值/u);
  ui.get('source-action-audit-list').children[0].children[1].click();
  assert.equal(ui.get('tieup-empty-treadle').value, '2');
  assert.deepEqual(parseWholeWif(await ui.download('download-current')).tieup[1], []);

  const missing = makeWif('Missing empty action', 4).replace('1=1' + lineBreak + '2=2' + lineBreak + '[TREADLING]', '1=1' + lineBreak + '[TREADLING]');
  await ui.open('missing-empty.wif', missing);
  assert.equal(ui.get('source-action-audit').hidden, false);
  assert.match(ui.get('source-action-audit-list').textContent, /TIEUP.*第 2 踏板：缺失项（按零动作）.*第 2、4 梭引用/u);
  assert.match(ui.get('tieup-empty-treadle').options[0].textContent, /缺失，按零动作/u);
  assert.equal(await ui.download('download-current'), missing);
  const normalized = await ui.download('normalize-empty-actions');
  assert.deepEqual(parseWholeWif(normalized).tieup[1], []);
  assert.match(normalized, /\[TIEUP\][\s\S]*2=0\r?\n\[TREADLING\]/u);
  assert.equal(await ui.download('download-current'), missing);
});

test('threading impact card compares one observed warp threading without changing the WIF', async () => {
  const ui = createUI();
  const source = makeWif('Threading impact', 4);
  await ui.open('threading-impact.wif', source);
  ui.get('threading-impact-column').value = '1';
  ui.get('threading-impact-observed').value = '2';
  await ui.click('threading-impact-preview');
  await waitForUI(ui, () => ui.get('threading-impact-summary').textContent.length > 0);
  assert.match(ui.get('threading-impact-summary').textContent, new RegExp('4 / 4 梭'));
  assert.equal(ui.get('threading-impact-download').disabled, false);
  const card = await ui.download('threading-impact-download');
  assert.match(card, /单根经线影响核对卡/u);
  assert.match(card, /WIF SHA-256/u);
  assert.doesNotMatch(card, /Version=1.1|THREADING/u);
  assert.equal(await ui.download('download-current'), source);
});

test('four-class threshold profile compares the current draft and an unadopted candidate without changing the repair F', async () => {
  const ui = createUI();
  await ui.open('threshold-profile.wif', makeWif('Threshold profile', 6));
  for (const id of ['warp-face-limit', 'warp-back-limit', 'weft-face-limit', 'weft-back-limit']) ui.get(id).value = '1';
  await ui.click('analyze-profile');
  assert.match(ui.get('profile-status').textContent, /经面 F=1/u);
  assert.match(ui.get('task-status').textContent, /没有改变工程或求解器/u);
  assert.equal(ui.get('float-limit').value, '3');
  const report = JSON.parse(await downloadAfterAsyncAction(ui, 'download-profile'));
  assert.equal(report.format, 'everone-floatkeeper-float-profile');
  assert.deepEqual(report.profile.limits, {warpFace: 1, warpBack: 1, weftFace: 1, weftBack: 1});
  assert.equal(typeof report.scope.currentWif.sha256, 'string');
  assert.doesNotMatch(JSON.stringify(report), /Threshold profile|source=|Dropped source|\[WIF\]/u);
  ui.get('pick-treadles').value = '2'; await ui.click('preview-pick');
  await ui.click('analyze-profile');
  assert.match(ui.get('profile-status').textContent, /候选：/u);
  assert.equal(ui.get('float-limit').value, '3');
  assert.equal(ui.get('candidate-panel').hidden, false);
});

test('dropping a WIF into the source area uses the same transactional loader as the file picker', async () => {
  const ui = createUI();
  const source = makeWif('Dropped source', 6);
  const bytes = new TextEncoder().encode(source);
  await ui.dispatch('source-dropzone', 'drop', {dataTransfer: {files: [{name: 'dropped.wif', size: bytes.byteLength,
    async arrayBuffer() { return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength); }}]}});
  assert.equal(ui.get('source-name').textContent, 'dropped.wif');
  assert.equal(await ui.download('download-current'), source);
  assert.equal(ui.get('source-dropzone').classList.contains('is-dragging'), false);
});

test('v5 project restores the previous adopted WIF for one-step undo without becoming dirty', async () => {
  const ui = createUI();
  const source = makeWif('Persistent undo');
  await ui.open('persistent-undo.wif', source);
  await adoptFirstPick(ui);
  const adopted = await ui.download('download-current');
  ui.get('detail-row').value = '2'; await ui.dispatch('detail-locate', 'submit');
  await ui.click('lock-pick');
  const projectText = await ui.download('download-project');
  const saved = JSON.parse(projectText);
  assert.equal(saved.version, 5);
  assert.equal(saved.previousSource, source);
  assert.match(ui.get('workspace-state').textContent, /无未导出的工程更改/u);

  const reopened = createUI();
  await reopened.open('persistent-undo-project.json', projectText);
  assert.equal(await reopened.download('download-current'), adopted);
  assert.equal(reopened.get('undo-adoption').disabled, false);
  assert.equal(reopened.beforeUnload().defaultPrevented, false);
  assert.equal(reopened.get('locked-picks').children.length, 1);
  await reopened.click('undo-adoption');
  assert.equal(await reopened.download('download-current'), source);
  assert.equal(reopened.get('locked-picks').children.length, 1);
  const consumed = JSON.parse(await reopened.download('download-project'));
  assert.equal(consumed.version, 5);
  assert.equal(consumed.previousSource, null);
});

test('sample replacement honors unsaved work and request or parse failures retain both draft versions', async () => {
  let response = () => new Response(openSampleWif);
  const ui = createUI(new Map(), {fetchSample: async () => response()});
  const privateSource = makeWif('Private source');
  await ui.open('private.wif', privateSource);
  ui.get('pick-treadles').value = '2';
  await ui.click('preview-pick');
  await ui.click('accept-candidate');
  await ui.click('open-sample');
  assert.equal(ui.get('replace-panel').hidden, false);
  assert.equal(ui.get('open-sample').disabled, true);
  assert.equal(ui.get('source-name').textContent, 'private.wif');
  await ui.click('replace-cancel');
  const before = await ui.download('download-project');
  for (const brokenResponse of [() => new Response('Not found', {status: 404}), () => new Response('not a WIF')]) {
    response = brokenResponse;
    await ui.click('open-sample');
    assert.match(ui.get('task-status').textContent, /当前已载入稿保持不变/u);
    assert.equal(ui.get('source-name').textContent, 'private.wif');
    assert.equal(ui.get('open-sample').disabled, false);
    assert.equal(await ui.download('download-project'), before);
  }
});

test('cancelling a sample request prevents a late response from replacing the current draft', async () => {
  let resolveRequest;
  const ui = createUI(new Map(), {fetchSample: () => new Promise(resolve => { resolveRequest = resolve; })});
  const currentSource = makeWif('Retained');
  await ui.open('retained.wif', currentSource);
  await ui.click('open-sample');
  assert.equal(ui.get('open-sample').disabled, true);
  await ui.click('cancel-task');
  resolveRequest(new Response(openSampleWif));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(await ui.download('download-current'), currentSource);
  assert.equal(ui.get('source-name').textContent, 'retained.wif');
});

test('reading desk shows adopted full-draft actions, declared positions and a bounded cursor without editing the project', async () => {
  assert.match(html, /id="sheet-order-forward"[^>]*>已确认综 1 在近侧 · 填正序/u);
  assert.match(html, /id="sheet-order-reverse"[^>]*>已确认综 1 在远侧 · 填倒序/u);
  assert.match(html, /id="export-shaft-order-trials"[^>]*>打包综 1 近侧／远侧两种 WIF 假设/u);
  assert.match(html, /AdaCAD.*Issue #11.*综 1 在最远侧/u);
  assert.match(html, /源编号确实按 1 到 N/u);
  const ui = createUI();
  assert.equal(ui.get('open-pick-reader').disabled, true);
  const sourceWif = makeWif('Reading source', 6);
  await ui.open('reading.wif', sourceWif);
  assert.equal(ui.get('export-shaft-order-trials').disabled, false);
  const trialBytes = await downloadAfterAsyncAction(ui, 'export-shaft-order-trials', true);
  const orderTrials = await readShaftOrderTrialPackage(trialBytes);
  assert.deepEqual(orderTrials.report.assumptions.map(entry => entry.sourceShaftOrder), [[1, 2], [2, 1]]);
  assert.deepEqual(parseWholeWifForSequenceRecord(orderTrials.nearWif).cells, parseWholeWifForSequenceRecord(sourceWif).cells);
  assert.deepEqual(parseWholeWifForSequenceRecord(orderTrials.farWif).cells, parseWholeWifForSequenceRecord(sourceWif).cells);
  assert.equal(await ui.download('download-current'), sourceWif);
  ui.get('pick-treadles').value = '2';
  await ui.click('preview-pick');
  await ui.click('sheet-order-reverse');
  const dirty = ui.beforeUnload().defaultPrevented;
  await ui.read();
  assert.equal(ui.get('reader-pick').textContent, '1');
  assert.equal(ui.get('reader-total').textContent, '/ 6 梭');
  assert.equal(ui.get('reader-affected').textContent, '2');
  assert.equal(ui.get('reader-original').textContent, '对应原 WIF 综号：1');
  assert.equal(ui.get('reader-previous').disabled, true);
  await ui.click('reader-next');
  assert.equal(ui.get('reader-affected').textContent, '1');
  assert.equal(ui.localEntries.size, 0);
  ui.get('reader-position').value = '6';
  await ui.click('reader-go');
  assert.equal(ui.get('reader-next').disabled, true);
  ui.get('reader-position').value = '0';
  await ui.click('reader-go');
  assert.equal(ui.get('reader-pick').textContent, '6');
  assert.match(ui.get('reader-status').textContent, /当前阅读梭位未变/u);
  await ui.click('reader-close');
  assert.equal(await ui.download('download-current'), sourceWif);
  assert.equal(ui.beforeUnload().defaultPrevented, dirty);
});

test('portal direct-tie deep link offers a visible sample entry before the hidden workbench panel', async () => {
  const sample = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');
  const sampleBytes = new TextEncoder().encode(sample);
  const linked = createUI(new Map(), {hash: '#direct-tie-order', fetchSample: async () => ({ok: true,
    arrayBuffer: async () => sampleBytes.buffer.slice(sampleBytes.byteOffset, sampleBytes.byteOffset + sampleBytes.byteLength)})});
  assert.equal(linked.get('direct-tie-order').open, true);
  assert.equal(linked.get('direct-tie-sample-note').hidden, false);
  assert.equal(linked.get('open-direct-tie-sample-entry').hidden, false);
  assert.equal(linked.get('open-direct-tie-sample-entry').disabled, false);
  assert.equal(linked.get('open-direct-tie-sample').disabled, false);
  assert.equal(linked.get('sheet-shaft-order').value, '');
  assert.equal(linked.get('export-shaft-order-trials').disabled, true);
  await linked.click('open-direct-tie-sample-entry');
  await waitForUI(linked, () => linked.get('source-name').textContent === 'pankratz-herringbone.wif');
  assert.equal(linked.get('direct-tie-sample-note').hidden, true);
  assert.equal(linked.get('open-direct-tie-sample-entry').hidden, true);
  assert.equal(linked.get('direct-tie-order').open, true);
  assert.equal(linked.get('sheet-shaft-order').value, '');
  assert.equal(linked.get('export-shaft-order-trials').disabled, false);
});

test('reading desk keeps explicit field progress separate from the reading cursor', async () => {
  const ui = createUI();
  const sourceWif = makeWif('Explicit field progress', 4);
  await ui.open('progress.wif', sourceWif);
  await ui.read();
  assert.match(ui.get('reader-progress-summary').textContent, /尚未登记/u);
  assert.equal(ui.get('reader-progress-register').disabled, false);
  await ui.click('reader-next');
  assert.equal(ui.get('reader-pick').textContent, '2');
  assert.equal(ui.get('reader-progress-register').disabled, true, 'browsing ahead must not skip the unregistered first pick');
  await ui.click('reader-previous');
  const heldEnter = ui.get('reader-progress-register').dispatch('keydown', {key: 'Enter', repeat: true});
  assert.equal(heldEnter.defaultPrevented, true);
  await ui.click('reader-progress-register');
  assert.match(ui.get('reader-progress-summary').textContent, /已登记连续完成 1 梭/u);
  assert.equal(ui.get('reader-pick').textContent, '2');
  assert.match(ui.get('reader-progress-summary').textContent, /下一梭为第 2 梭/u);
  assert.equal(ui.get('reader-progress-register').disabled, false);
  const progress = await ui.download('reader-progress-download');
  const record = JSON.parse(progress);
  assert.equal(record.format, 'everone-floatkeeper-reading-progress');
  assert.equal(record.completedThrough, 1);
  assert.equal(record.nextPick, 1);
  assert.equal(record.adopted, undefined);
  const progressPackageBytes = await downloadAfterAsyncAction(ui, 'reader-progress-download-package', true);
  const progressPackage = await handoffPackage.readReadingProgressPackage(progressPackageBytes);
  assert.equal(progressPackage.currentWif, sourceWif);
  assert.equal(JSON.parse(progressPackage.progressText).completedThrough, 1);
  assert.match(progressPackage.remainingHtml, /data-pick="2" data-state="next"/u);
  const receiver = createUI();
  await receiver.open('progress-package.zip', progressPackageBytes);
  await waitForUI(receiver, () => !receiver.get('task-status').textContent.startsWith('正在本机读取'));
  assert.match(receiver.get('task-status').textContent, /现场续织包/u,
    receiver.get('task-status').textContent + ' · ' + receiver.get('source-name').textContent);
  await receiver.read();
  assert.equal(receiver.get('reader-pick').textContent, '2');
  assert.match(receiver.get('reader-progress-summary').textContent, /已登记连续完成 1 梭/u);
  const sheetDownloadCount = ui.downloads.length;
  ui.get('reader-progress-download-sheet').click();
  await waitForUI(ui, () => ui.downloads.length === sheetDownloadCount + 1);
  const continuationSheet = await ui.downloads.at(-1).blob.text();
  assert.match(continuationSheet, /现场续织清单/u);
  assert.match(continuationSheet, /data-pick="2" data-state="next"/u);
  assert.doesNotMatch(continuationSheet, /\[WIF\]|Version=1.1|THREADING|TREADLING/u);
  await ui.open('progress.json', progress, 'reader-progress-file');
  assert.equal(ui.get('reader-pick').textContent, '2');
  assert.match(ui.get('reader-status').textContent, /未自动跳转待读梭/u);
  await ui.click('reader-progress-undo');
  assert.match(ui.get('reader-progress-summary').textContent, /尚未登记/u);
  assert.equal(ui.get('reader-pick').textContent, '1');
  const otherWif = makeWif('Other progress identity', 4);
  const other = createUI();
  await other.open('other.wif', otherWif);
  await other.read();
  await other.click('reader-progress-register');
  const mismatched = await other.download('reader-progress-download');
  await ui.open('wrong.json', mismatched, 'reader-progress-file');
  assert.match(ui.get('reader-status').textContent, /未载入现场进度/u);
  assert.match(ui.get('reader-progress-summary').textContent, /尚未登记/u);
  for (let pick = 1; pick <= 4; pick += 1) await ui.click('reader-progress-register');
  assert.equal(ui.get('reader-pick').textContent, '4');
  assert.match(ui.get('reader-progress-summary').textContent, /已登记连续完成第 1–4 梭/u);
  assert.equal(ui.get('reader-progress-register').disabled, true);
  assert.equal(ui.get('reader-progress-download-package').disabled, true);
});

test('opening an older field package preserves this browser’s progress until an explicit choice', async () => {
  const localEntries = new Map();
  const sender = createUI(localEntries);
  await sender.open('pankratz.wif', openSampleWif);
  await sender.read();
  sender.get('reader-progress-remember').checked = true;
  await sender.dispatch('reader-progress-remember', 'change');
  await sender.click('reader-progress-register');
  const older = await downloadAfterAsyncAction(sender, 'reader-progress-download-package', true);
  await sender.click('reader-progress-register');
  const key = [...localEntries.keys()].find(entry => entry.startsWith('everday.floatkeeper.reading-progress.v1:'));
  const current = localEntries.get(key);
  assert.equal(JSON.parse(current).completedThrough, 2);

  for (const usePackage of [false, true]) {
    const receiver = createUI(localEntries);
    await receiver.open('earlier-progress.zip', older);
    await waitForUI(receiver, () => !receiver.get('task-status').textContent.startsWith('正在本机读取'));
    await receiver.read();
    assert.equal(receiver.get('reader-progress-package-choice').hidden, false);
    assert.match(receiver.get('reader-progress-package-summary').textContent, /当前 2 梭，续织包 1 梭/u);
    assert.equal(receiver.get('reader-progress-register').disabled, true);
    assert.equal(localEntries.get(key), current, 'opening the older package must not write progress');
    await receiver.click(usePackage ? 'reader-progress-use-package' : 'reader-progress-keep-local');
    assert.equal(receiver.get('reader-progress-package-choice').hidden, true);
    assert.equal(receiver.get('reader-pick').textContent, usePackage ? '2' : '3');
    assert.equal(JSON.parse(localEntries.get(key)).completedThrough, usePackage ? 1 : 2);
  }
});

test('field progress is opt-in persistent per WIF identity and can be cleared without clearing this session', async () => {
  const localEntries = new Map();
  const ui = createUI(localEntries);
  await ui.open('persistent-progress.wif', openSampleWif);
  await ui.read();
  ui.get('reader-progress-remember').checked = true;
  await ui.dispatch('reader-progress-remember', 'change');
  await ui.click('reader-progress-register');
  await ui.click('reader-progress-register');
  const stored = [...localEntries].find(([key]) => key.startsWith('everday.floatkeeper.reading-progress.v1:'))?.[1];
  assert.ok(stored);
  assert.equal(JSON.parse(stored).completedThrough, 2);
  assert.doesNotMatch(stored, /Design parameters by Elizabeth/u);
  await ui.click('reader-close');

  const reopened = createUI(localEntries);
  await reopened.open('persistent-progress.wif', openSampleWif);
  await reopened.read();
  assert.equal(reopened.get('reader-progress-remember').checked, true);
  assert.equal(reopened.get('reader-pick').textContent, '3');
  assert.match(reopened.get('reader-progress-summary').textContent, /已登记连续完成 2 梭/u);
  reopened.get('reader-progress-remember').checked = false;
  await reopened.dispatch('reader-progress-remember', 'change');
  assert.equal([...localEntries.keys()].some(key => key.startsWith('everday.floatkeeper.reading-progress.v1:')), false);
  assert.match(reopened.get('reader-progress-summary').textContent, /已登记连续完成 2 梭/u);
});

test('field progress never auto-applies a malformed local record', async () => {
  const localEntries = new Map();
  const ui = createUI(localEntries);
  await ui.open('invalid-persistent-progress.wif', openSampleWif);
  await ui.read();
  ui.get('reader-progress-remember').checked = true;
  await ui.dispatch('reader-progress-remember', 'change');
  const key = [...localEntries.keys()].find(entry => entry.startsWith('everday.floatkeeper.reading-progress.v1:'));
  localEntries.set(key, '{bad json');

  const reopened = createUI(localEntries);
  await reopened.open('invalid-persistent-progress.wif', openSampleWif);
  await reopened.read();
  assert.equal(reopened.get('reader-progress-remember').checked, false);
  assert.equal(reopened.get('reader-pick').textContent, '1');
  assert.match(reopened.get('reader-progress-summary').textContent, /尚未登记/u);
  assert.match(reopened.get('reader-status').textContent, /本机现场进度不可读取.*未套用/u);
  reopened.get('reader-progress-remember').checked = true;
  await reopened.dispatch('reader-progress-remember', 'change');
  assert.equal(reopened.get('reader-progress-remember').checked, true);
  assert.equal(JSON.parse(localEntries.get(key)).completedThrough, 0);
});

test('concurrent field-progress tabs never overwrite a newer saved prefix', async () => {
  const localEntries = new Map();
  const first = createUI(localEntries);
  await first.open('concurrent-progress.wif', openSampleWif);
  await first.read();
  first.get('reader-progress-remember').checked = true;
  await first.dispatch('reader-progress-remember', 'change');

  const second = createUI(localEntries);
  await second.open('concurrent-progress.wif', openSampleWif);
  await second.read();
  assert.equal(second.get('reader-progress-remember').checked, true);
  await first.click('reader-progress-register');
  await first.click('reader-progress-register');
  const key = [...localEntries.keys()].find(entry => entry.startsWith('everday.floatkeeper.reading-progress.v1:'));
  assert.equal(JSON.parse(localEntries.get(key)).completedThrough, 2);

  await second.click('reader-progress-register');
  assert.equal(second.get('reader-progress-remember').checked, false);
  assert.match(second.get('reader-status').textContent, /已在另一页面改变.*没有覆盖/u);
  assert.equal(JSON.parse(localEntries.get(key)).completedThrough, 2);
});

test('persisted previous-version progress can be verified after the reading page is recreated', async () => {
  const localEntries = new Map();
  const previousSource = makeWif('Persisted previous version', 6);
  const field = createUI(localEntries);
  await field.open('previous.wif', previousSource);
  await field.read();
  field.get('reader-progress-remember').checked = true;
  await field.dispatch('reader-progress-remember', 'change');
  await field.click('reader-progress-register');
  await field.click('reader-progress-register');
  await field.click('reader-close');

  const previous = parseWholeWif(previousSource);
  const later = previous.treadling.map((pick, row) => row === 2 ? [2] : pick);
  const currentSource = replaceTreadling(previousSource, later);
  const continuationProject = project.createFullProject({source: currentSource, originalSource: previousSource,
    previousSource, limit: 3, startPick: 0, endPick: 5, maxChanges: 8, lockedPicks: [0, 1]});
  const reopened = createUI(localEntries);
  await reopened.open('edited-project.json', JSON.stringify(continuationProject));
  await reopened.read();
  assert.equal(reopened.get('reader-progress-check-previous').hidden, false);
  await reopened.click('reader-progress-check-previous');
  await waitForUI(reopened, () => !reopened.get('reader-progress-apply-continuation').disabled);
  assert.match(reopened.get('reader-progress-continuation-summary').textContent, /第 1–2 梭未变/u);
  assert.match(reopened.get('reader-progress-summary').textContent, /尚未登记/u);
  await reopened.click('reader-progress-apply-continuation');
  assert.equal(reopened.get('reader-pick').textContent, '3');
  assert.match(reopened.get('reader-progress-summary').textContent, /已登记连续完成 2 梭/u);
});

test('field progress protects woven picks and continues only across a verified downstream action edit', async () => {
  const ui = createUI();
  const previousSource = makeWif('Mid-weave previous', 6);
  await ui.open('mid-weave.wif', previousSource);
  await ui.read();
  await ui.click('reader-progress-register');
  await ui.click('reader-progress-register');
  const savedProgress = await ui.download('reader-progress-download');
  await ui.click('reader-progress-protect');
  assert.equal(ui.get('pick-reader').open, false);
  assert.match(ui.get('locked-summary').textContent, /已保护 2 梭/u);

  const prior = parseWholeWif(previousSource);
  const picks = prior.treadling.map((pick, row) => row === 2 ? [2] : pick);
  const currentSource = replaceTreadling(previousSource, picks);
  const continuationProject = project.createFullProject({source: currentSource, originalSource: previousSource,
    previousSource, limit: 3, startPick: 0, endPick: 5, maxChanges: 8, lockedPicks: [0, 1]});
  const resumedUi = createUI();
  await resumedUi.open('mid-weave-project.json', JSON.stringify(continuationProject));
  await resumedUi.read();
  await resumedUi.open('previous-progress.json', savedProgress, 'reader-progress-file');
  await waitForUI(resumedUi, () => resumedUi.get('reader-progress-continuation-summary').textContent.length > 0);
  assert.equal(resumedUi.get('reader-progress-apply-continuation').disabled, false);
  assert.match(resumedUi.get('reader-progress-continuation-summary').textContent, /第 1–2 梭未变/u);
  assert.match(resumedUi.get('reader-progress-summary').textContent, /尚未登记/u);
  await resumedUi.click('reader-progress-apply-continuation');
  assert.equal(resumedUi.get('reader-pick').textContent, '3');
  assert.match(resumedUi.get('reader-progress-summary').textContent, /已登记连续完成 2 梭/u);
  const resumed = JSON.parse(await resumedUi.download('reader-progress-download'));
  assert.equal(resumed.completedThrough, 2);
  assert.notEqual(resumed.identity.wifSha256, JSON.parse(savedProgress).identity.wifSha256);
});

test('field progress continues after one rethread only when the registered prefix drawdown is unchanged', async () => {
  const line = String.fromCharCode(10);
  const previousSource = makeWif('Single-end mid-weave repair', 4)
    .replace('[TREADLING]' + line + '1=1' + line + '2=2' + line + '3=1' + line + '4=2',
      '[TREADLING]' + line + '1=1,2' + line + '2=1,2' + line + '3=1' + line + '4=2');
  const previous = parseWholeWif(previousSource);
  assert.deepEqual(previous.cells.slice(0, 8), [1, 1, 1, 1, 1, 1, 1, 1]);
  const repairedSource = previousSource.replace('[THREADING]' + line + '1=1' + line + '2=2' + line + '3=1' + line + '4=2',
    '[THREADING]' + line + '1=1' + line + '2=2' + line + '3=2' + line + '4=2');
  const currentProject = project.createFullProject({source: repairedSource, originalSource: repairedSource,
    limit: 3, startPick: 0, endPick: 3, maxChanges: 8, lockedPicks: []});
  const identity = await createReadingIdentity(previousSource, createPickSheet(previousSource));
  const progress = serializeReadingProgress(createReadingProgress({wifSha256: identity.wifSha256,
    columns: identity.columns, rows: identity.rows, risingShed: identity.risingShed, shaftOrder: identity.shaftOrder}, 2));
  const ui = createUI();
  await ui.open('repaired-project.json', JSON.stringify(currentProject));
  await ui.read();
  await ui.open('before-repair.wif', previousSource, 'reader-threading-repair-file');
  assert.match(ui.get('reader-threading-repair-source-status').textContent, /修正前 WIF/u);
  await ui.open('woven-prefix.json', progress, 'reader-progress-file');
  await waitForUI(ui, () => !ui.get('reader-progress-threading-repair').hidden
    || ui.get('reader-status').dataset.tone === 'error');
  assert.equal(ui.get('reader-status').dataset.tone, 'normal', ui.get('reader-status').textContent);
  assert.match(ui.get('reader-progress-threading-repair-summary').textContent, /第 3 根经线：原 WIF 综片 1 → 修正 WIF 综片 2/u);
  assert.match(ui.get('reader-progress-threading-repair-summary').textContent, /待织梭：3、4/u);
  assert.match(ui.get('reader-progress-summary').textContent, /尚未登记任何已织梭/u);
  assert.equal(ui.get('reader-progress-apply-threading-repair').disabled, false);
  const handoffBytes = await downloadAfterAsyncAction(ui, 'reader-progress-download-threading-package', true);
  const handoff = await handoffPackage.readThreadingRepairPackage(handoffBytes);
  assert.equal(handoff.previousWif, previousSource);
  assert.equal(handoff.currentWif, repairedSource);
  assert.equal(JSON.parse(handoff.progressText).completedThrough, 2);

  const receiver = createUI();
  await receiver.open('threading-repair-handoff.zip', handoffBytes);
  await waitForUI(receiver, () => !receiver.get('task-status').textContent.startsWith('正在本机读取'));
  await receiver.read();
  await waitForUI(receiver, () => !receiver.get('reader-progress-threading-repair').hidden);
  assert.match(receiver.get('reader-progress-threading-repair-summary').textContent, /此设备当前登记 0 梭/u);
  assert.equal(receiver.get('reader-progress-summary').textContent, '尚未登记任何已织梭；下一梭为第 1 梭。');
  await receiver.click('reader-progress-apply-threading-repair');
  assert.equal(receiver.get('reader-pick').textContent, '3');
  assert.match(receiver.get('reader-progress-summary').textContent, /已登记连续完成 2 梭/u);

  await ui.click('reader-progress-apply-threading-repair');
  assert.equal(ui.get('reader-progress-threading-repair').hidden, true);
  assert.equal(ui.get('reader-pick').textContent, '3');
  assert.match(ui.get('reader-progress-summary').textContent, /已登记连续完成 2 梭/u);
  const rebound = JSON.parse(await ui.download('reader-progress-download'));
  assert.equal(rebound.completedThrough, 2);
  assert.equal(rebound.identity.wifSha256,
    (await createReadingIdentity(repairedSource, createPickSheet(repairedSource))).wifSha256);

  const alteredPrefixSource = previousSource.replace('[TREADLING]' + line + '1=1,2' + line + '2=1,2',
    '[TREADLING]' + line + '1=1' + line + '2=1,2').replace('[THREADING]' + line + '1=1' + line + '2=2'
      + line + '3=1' + line + '4=2', '[THREADING]' + line + '1=1' + line + '2=2' + line + '3=2' + line + '4=2');
  const {verifyReadingProgressThreadingRepair} = await import('../public/floatkeeper/reading-progress.mjs');
  const invalidIdentity = await createReadingIdentity(alteredPrefixSource, createPickSheet(alteredPrefixSource));
  await assert.rejects(verifyReadingProgressThreadingRepair(progress, previousSource, alteredPrefixSource, {
    wifSha256: invalidIdentity.wifSha256, columns: invalidIdentity.columns, rows: invalidIdentity.rows,
    risingShed: invalidIdentity.risingShed, shaftOrder: invalidIdentity.shaftOrder
  }), /已登记前/u);
});

test('one-end correction starts from the live Pankratz registration and reopens with its declared shaft order', async () => {
  const ui = createUI();
  await ui.open('pankratz.wif', openSampleWif);
  await ui.click('sheet-order-reverse');
  await ui.read();
  assert.equal(ui.get('reader-threading-draft-check').disabled, true);
  await ui.click('reader-progress-register');
  ui.get('reader-threading-draft-shafts').value = '2';
  await ui.click('reader-threading-draft-check');
  await waitForUI(ui, () => !ui.get('reader-threading-draft-result').hidden);
  assert.match(ui.get('reader-threading-draft-summary').textContent, /前 1 梭的全部交点不变。后续 12 梭/u);
  assert.equal(ui.get('reader-threading-draft-picks').textContent, '2、4、6、8、10、12、14、16、18、20、22、24');
  const revised = await ui.download('reader-threading-draft-wif');
  assert.equal(revised, openSampleWif.replace(/(\[THREADING\]\r?\n)1=1/u, (_match, header) => header + '1=2'));
  const archive = await downloadAfterAsyncAction(ui, 'reader-threading-draft-zip', true);
  const handoff = await handoffPackage.readThreadingRepairPackage(archive);
  assert.equal(handoff.previousWif, openSampleWif);
  assert.equal(handoff.currentWif, revised);
  assert.deepEqual(JSON.parse(handoff.progressText).identity.shaftOrder, [4, 3, 2, 1]);

  await ui.click('reader-progress-register');
  assert.equal(ui.get('reader-threading-draft-zip').disabled, true);
  await ui.click('reader-threading-draft-check');
  await waitForUI(ui, () => ui.get('reader-threading-draft-status').dataset.tone === 'error');
  assert.match(ui.get('reader-threading-draft-status').textContent, /第 2 梭、第 1 根经线交点发生变化/u);
  assert.equal(ui.get('reader-threading-draft-wif').disabled, true);
  await ui.click('reader-close');
  assert.equal(await ui.download('download-current'), openSampleWif);

  const receiver = createUI();
  await receiver.open('repair.zip', archive);
  await waitForUI(receiver, () => !receiver.get('open-pick-reader').disabled);
  assert.equal(receiver.get('sheet-shaft-order').value, '4, 3, 2, 1');
  await receiver.read();
  await waitForUI(receiver, () => !receiver.get('reader-progress-threading-repair').hidden);
  assert.match(receiver.get('reader-progress-summary').textContent, /尚未登记/u);
  await receiver.click('reader-progress-apply-threading-repair');
  assert.equal(receiver.get('reader-pick').textContent, '2');
  assert.match(receiver.get('reader-progress-summary').textContent, /已登记连续完成 1 梭/u);
});

test('a verified single-end copy keeps one-step undo through project save and reopen', async () => {
  const ui = createUI();
  await ui.open('pankratz.wif', openSampleWif);
  await ui.click('lock-pick');
  await ui.click('sheet-order-reverse');
  const prepare = async () => {
    await ui.read();
    if (ui.get('reader-pick').textContent === '1') await ui.click('reader-progress-register');
    ui.get('reader-threading-draft-shafts').value = '2';
    await ui.click('reader-threading-draft-check');
    await waitForUI(ui, () => !ui.get('reader-threading-draft-open').disabled);
    await ui.click('reader-threading-draft-open');
    await waitForUI(ui, () => !ui.get('replace-panel').hidden);
    assert.equal(ui.get('pick-reader').open, false);
  };
  await prepare();
  assert.match(ui.get('replace-details').textContent, /一步撤销/u);
  await ui.click('replace-cancel');
  assert.equal(await ui.download('download-current'), openSampleWif);
  await prepare();
  const oldExport = JSON.parse(await ui.downloadUnconfirmed('replace-save'));
  assert.equal(oldExport.source, openSampleWif);
  assert.deepEqual(oldExport.lockedPicks, [0]);
  assert.equal(ui.get('source-name').textContent, 'pankratz.wif');
  assert.equal(ui.get('replace-panel').hidden, false);
  await ui.click('confirm-project-export');
  assert.equal(ui.get('sheet-shaft-order').value, '4, 3, 2, 1');
  assert.equal(ui.get('undo-adoption').disabled, false);
  const newExport = JSON.parse(await ui.download('download-project'));
  assert.equal(newExport.version, 9);
  assert.notEqual(newExport.source, openSampleWif);
  assert.equal(newExport.source, newExport.originalSource);
  assert.equal(Object.hasOwn(newExport, 'previousSource'), false);
  assert.deepEqual(newExport.threadingUndo, {previousSource: openSampleWif, prefixRows: 1});
  assert.deepEqual(newExport.lockedPicks, [0]);

  const projectArchive = await fullPackage.createFullProjectPackage({projectText: JSON.stringify(newExport),
    sheetHtml: '<!doctype html><html><meta charset="utf-8"><title>repair project</title></html>'});
  const reopenedArchive = await fullPackage.readFullProjectPackage(projectArchive);
  assert.equal(JSON.parse(reopenedArchive.projectText).version, 9);
  const reopened = createUI();
  await reopened.open('repair-project.zip', projectArchive);
  await waitForUI(reopened, () => !reopened.get('open-pick-reader').disabled);
  assert.equal(reopened.get('undo-adoption').disabled, false);
  reopened.get('checkpoint-name').value = '保留修正稿';
  await reopened.click('checkpoint-save');
  await reopened.click('undo-adoption');
  assert.match(reopened.get('replace-details').textContent, /命名快照.*请先下载当前工程/u);
  await reopened.click('replace-cancel');
  await reopened.click('undo-adoption');
  const backup = JSON.parse(await reopened.downloadUnconfirmed('replace-save'));
  assert.equal(backup.version, 9);
  assert.deepEqual(backup.checkpoints, [{name: '保留修正稿', source: newExport.source}]);
  await reopened.click('confirm-project-export');
  assert.equal(await reopened.download('download-current'), openSampleWif);
  const undoneExport = JSON.parse(await reopened.download('download-project'));
  assert.equal(undoneExport.source, openSampleWif);
  assert.equal(undoneExport.originalSource, openSampleWif);
  assert.equal(undoneExport.previousSource, null);
  assert.equal(Object.hasOwn(undoneExport, 'threadingUndo'), false);
  assert.equal(Object.hasOwn(undoneExport, 'checkpoints'), false);
  assert.deepEqual(undoneExport.lockedPicks, [0]);

  await ui.read();
  await waitForUI(ui, () => !ui.get('reader-progress-threading-repair').hidden);
  assert.match(ui.get('reader-progress-summary').textContent, /尚未登记/u);
  await ui.click('reader-close');
  await ui.read();
  await waitForUI(ui, () => !ui.get('reader-progress-threading-repair').hidden);
  await ui.click('reader-progress-apply-threading-repair');
  assert.equal(ui.get('reader-pick').textContent, '2');
  await ui.click('reader-close');
  await ui.read();
  assert.equal(ui.get('reader-progress-threading-repair').hidden, true);
  assert.match(ui.get('reader-progress-summary').textContent, /已登记连续完成 1 梭/u);
});

test('a single-end copy cannot open in the workbench across a protected crossing', async () => {
  const ui = createUI();
  await ui.open('pankratz.wif', openSampleWif);
  ui.get('line-number').value = '2';
  await ui.dispatch('line-number', 'input');
  await ui.click('lock-pick');
  await ui.read();
  await ui.click('reader-progress-register');
  ui.get('reader-threading-draft-shafts').value = '2';
  await ui.click('reader-threading-draft-check');
  await waitForUI(ui, () => !ui.get('reader-threading-draft-open').disabled);
  await ui.click('reader-threading-draft-open');
  await waitForUI(ui, () => ui.get('reader-threading-draft-status').dataset.tone === 'error');
  assert.match(ui.get('reader-threading-draft-status').textContent, /保护梭/u);
  assert.equal(ui.get('replace-panel').hidden, true);
  assert.equal(ui.get('pick-reader').open, true);
  assert.match(ui.get('reader-progress-summary').textContent, /已登记连续完成 1 梭/u);
  await ui.click('reader-close');
  assert.equal(await ui.download('download-current'), openSampleWif);
});

test('an unresolved threading package decision blocks a second one-end correction', async () => {
  const previousWif = openSampleWif;
  const currentWif = replaceThreading(previousWif, 1, [2]);
  const identity = await createReadingIdentity(previousWif, createPickSheet(previousWif));
  const progressText = serializeReadingProgress(createReadingProgress({wifSha256: identity.wifSha256,
    columns: identity.columns, rows: identity.rows, risingShed: identity.risingShed, shaftOrder: identity.shaftOrder}, 1));
  const archive = await handoffPackage.createThreadingRepairPackage({previousWif, currentWif, progressText});
  const localIdentity = await createReadingIdentity(currentWif, createPickSheet(currentWif));
  const localProgress = serializeReadingProgress(createReadingProgress({wifSha256: localIdentity.wifSha256,
    columns: localIdentity.columns, rows: localIdentity.rows, risingShed: localIdentity.risingShed,
    shaftOrder: localIdentity.shaftOrder}, 1));
  const storageKey = 'everday.floatkeeper.reading-progress.v1:' + localIdentity.wifSha256 + ':'
    + localIdentity.columns + ':' + localIdentity.rows + ':' + localIdentity.shafts + ':'
    + (localIdentity.risingShed ? 'rising' : 'sinking') + ':' + (localIdentity.shaftOrder?.join(',') ?? 'source');
  const localEntries = new Map([[storageKey, localProgress]]);
  const ui = createUI(localEntries);
  await ui.open('repair.zip', archive);
  await waitForUI(ui, () => !ui.get('open-pick-reader').disabled);
  await ui.read();
  await waitForUI(ui, () => !ui.get('reader-progress-threading-repair').hidden);
  assert.match(ui.get('reader-progress-summary').textContent, /已登记连续完成 1 梭/u);
  assert.equal(ui.get('reader-threading-draft-check').disabled, true);
  assert.equal(ui.get('reader-threading-draft-open').disabled, true);
  assert.match(ui.get('reader-threading-draft-prefix').textContent, /请先明确处理现有修前／后登记续接/u);
  await ui.click('reader-progress-keep-current-threading');
  assert.equal(ui.get('reader-threading-draft-check').disabled, false);
  await ui.click('reader-close');
  assert.equal(ui.localEntries.get(storageKey), localProgress);
});

test('Pankratz draft can return to workbench, edit a later pick and continue in the same tab without importing a file', async () => {
  const ui = createUI();
  await ui.open('pankratz.wif', openSampleWif);
  await ui.read();
  await ui.click('reader-progress-register');
  await ui.click('reader-progress-register');
  await ui.click('reader-close');
  await ui.click('sheet-order-reverse');
  await ui.read();
  assert.match(ui.get('reader-progress-summary').textContent, /尚未登记/u);
  await ui.click('reader-close');
  await ui.click('sheet-order-clear');
  await ui.read();
  assert.match(ui.get('reader-progress-summary').textContent, /已登记连续完成 2 梭/u);
  assert.equal(ui.get('reader-pick').textContent, '3');
  assert.equal(ui.localEntries.size, 0);
  await ui.click('reader-progress-protect');
  ui.get('pick-treadles').value = '1,2';
  await ui.click('preview-pick');
  await ui.click('accept-candidate');
  const adopted = await ui.download('download-current');
  const before = parseWholeWif(openSampleWif).treadling;
  const after = parseWholeWif(adopted).treadling;
  assert.deepEqual(after, before.map((pick, row) => row === 2 ? [1, 2] : pick));
  await ui.read();
  assert.equal(ui.get('reader-progress-check-previous').hidden, false);
  await ui.click('reader-progress-check-previous');
  await waitForUI(ui, () => !ui.get('reader-progress-apply-continuation').disabled);
  assert.match(ui.get('reader-progress-summary').textContent, /尚未登记/u);
  await ui.click('reader-progress-apply-continuation');
  assert.equal(ui.get('reader-pick').textContent, '3');
  await ui.click('reader-mode-treadles');
  const sheet = await downloadAfterAsyncAction(ui, 'reader-progress-download-remaining');
  assert.match(sheet, /data-pick="3" data-state="next"/u);
  assert.doesNotMatch(sheet, /data-pick="[12]"/u);
  assert.match(sheet, /1 \+ 2/u);
  await ui.click('reader-close');
  assert.equal(await ui.download('download-current'), adopted);
});

test('optional original treadle reading preserves actions, shaft context and bookmarks across both WIF representations', async () => {
  for (const mode of ['tieup', 'both']) {
    for (const risingShed of [true, false]) {
      const ui = createUI();
      const base = makeWif('Original treadle reading', 6).replace('Treadles=2', 'Treadles=3')
        .replace('[TIEUP]\n1=1\n2=2\n', '[TIEUP]\n1=1\n2=2\n3=0\n')
        .replace('[TREADLING]\n1=1\n2=2\n3=1\n4=2\n5=1\n6=2\n',
          '[TREADLING]\n1=2,1\n2=0\n3=3\n4=2\n5=1\n6=2\n')
        .replace('Rising Shed=yes', 'Rising Shed=' + (risingShed ? 'yes' : 'no'));
      const sourceWif = mode === 'both' ? withConsistentLiftplan(base) : base;
      const action = risingShed ? '抬起' : '沉下';
      await ui.open('original-treadles.wif', sourceWif);
      const dirty = ui.beforeUnload().defaultPrevented;
      await ui.read();
      assert.equal(ui.get('reader-action').textContent, action + '原 WIF 综片');
      ui.get('reader-remember').checked = true;
      await ui.dispatch('reader-remember', 'change');
      const stored = [...ui.localEntries];
      const bookmark = await ui.download('reader-download');
      await ui.click('reader-mode-treadles');
      assert.equal(ui.get('reader-pick').textContent, '1');
      assert.equal(ui.get('reader-action').textContent, '踩原 WIF 踏板');
      assert.equal(ui.get('reader-affected').textContent, '2 + 1');
      assert.equal(ui.get('reader-original').hidden, false);
      assert.equal(ui.get('reader-original').textContent, '对应受动综片 · ' + action + '原 WIF 综号：1, 2');
      assert.deepEqual(ui.get('reader-shafts').children.map(cell => cell.dataset.active), ['true', 'true', 'false']);
      assert.deepEqual(ui.get('reader-shafts').children.map(cell => cell.children[0].textContent),
        ['WIF 踏', 'WIF 踏', 'WIF 踏']);
      assert.deepEqual([...ui.localEntries], stored);
      assert.equal(await ui.download('reader-download'), bookmark);
      assert.equal(ui.get('reader-after').textContent, '第 2 梭 · 不踩踏板');
      await ui.click('reader-next');
      assert.equal(ui.get('reader-affected').textContent, '不踩踏板');
      assert.equal(ui.get('reader-before').textContent, '第 1 梭 · 同时踩 2 + 1');
      assert.equal(ui.get('reader-after').textContent, '第 3 梭 · 踩 3');
      await ui.click('reader-next');
      assert.equal(ui.get('reader-affected').textContent, '3');
      assert.equal(ui.get('reader-original').textContent, '对应受动综片 · ' + action + '原 WIF 综号：无综片' + action);
      assert.deepEqual(ui.get('reader-shafts').children.map(cell => cell.dataset.active), ['false', 'false', 'true']);
      await ui.click('reader-close');
      await ui.read();
      assert.equal(ui.get('reader-action').textContent, action + '原 WIF 综片');
      await ui.click('reader-close');
      await ui.click('sheet-order-reverse');
      await ui.read();
      await ui.click('reader-mode-treadles');
      assert.equal(ui.get('reader-affected').textContent, '2 + 1');
      ui.get('reader-position').value = '4';
      await ui.click('reader-go');
      assert.equal(ui.get('reader-affected').textContent, '2');
      assert.equal(ui.get('reader-original').hidden, false);
      assert.equal(ui.get('reader-original').textContent,
        '对应受动综片 · ' + action + '原 WIF 综号：2；用户声明机台综位：1');
      await ui.click('reader-mode-shafts');
      assert.equal(ui.get('reader-pick').textContent, '4');
      assert.equal(ui.get('reader-affected').textContent, '1');
      await ui.click('reader-close');
      assert.equal(await ui.download('download-current'), sourceWif);
      assert.equal(ui.beforeUnload().defaultPrevented, dirty);
    }
  }
});

test('liftplan-only reading disables original treadles without inferring them from shaft numbers', async () => {
  const ui = createUI();
  const sourceWif = makeLiftplanWif('No original treadling', 4).replace('Treadles=0', 'Treadles=2');
  await ui.open('liftplan-only.wif', sourceWif);
  await ui.read();
  assert.equal(ui.get('reader-mode-treadles').disabled, true);
  assert.match(ui.get('reader-mode-help').textContent, /没有原踏板动作/u);
  await ui.dispatch('reader-mode-treadles', 'click');
  assert.equal(ui.get('reader-action').textContent, '抬起原 WIF 综片');
  assert.equal(ui.get('reader-affected').textContent, '1');
  assert.equal(ui.get('reader-pick').textContent, '1');
  await ui.click('reader-close');
  assert.equal(await ui.download('download-current'), sourceWif);
});

test('reading cursor remembers only by explicit choice and resumes the same WIF despite filename changes', async () => {
  const entries = new Map();
  const original = makeWif('Same content', 6);
  const first = createUI(entries);
  await first.open('first-name.wif', original);
  await first.read();
  await first.click('reader-next');
  first.get('reader-remember').checked = true;
  await first.dispatch('reader-remember', 'change');
  assert.equal(entries.size, 1);
  const stored = JSON.parse([...entries.values()][0]);
  assert.equal(stored.pick, 2);
  assert.equal(JSON.stringify(stored).includes('Same content'), false);
  await first.click('reader-close');
  const second = createUI(entries);
  await second.open('renamed.wif', original);
  await second.read();
  assert.equal(second.get('reader-pick').textContent, '1');
  assert.equal(second.get('reader-resume').hidden, false);
  await second.click('reader-resume');
  assert.equal(second.get('reader-pick').textContent, '2');
  assert.equal(second.get('reader-remember').checked, true);
  await second.click('reader-next');
  assert.equal(JSON.parse([...entries.values()][0]).pick, 3);
});

test('independent reading positions survive switching between multiple WIF projects', async () => {
  const entries = new Map();
  const firstWif = makeWif('First draft', 6);
  const secondWif = makeWif('Second draft', 6).replace('[TREADLING]\n1=1', '[TREADLING]\n1=2');
  const rememberAt = async (name, source, pick) => {
    const ui = createUI(entries);
    await ui.open(name, source);
    await ui.read();
    for (let current = 1; current < pick; current += 1) await ui.click('reader-next');
    ui.get('reader-remember').checked = true;
    await ui.dispatch('reader-remember', 'change');
    await ui.click('reader-close');
  };
  await rememberAt('first.wif', firstWif, 4);
  await rememberAt('second.wif', secondWif, 2);
  assert.equal(entries.size, 2);

  for (const [name, source, expected] of [['renamed-first.wif', firstWif, '4'],
    ['renamed-second.wif', secondWif, '2']]) {
    const ui = createUI(entries);
    await ui.open(name, source);
    await ui.read();
    assert.equal(ui.get('reader-resume').hidden, false);
    assert.match(ui.get('reader-resume').textContent, new RegExp('第 ' + expected + ' 梭', 'u'));
    await ui.click('reader-resume');
    assert.equal(ui.get('reader-pick').textContent, expected);
  }
});

test('bookmark file restores a cursor but wrong WIF or shaft declaration preserves its current position', async () => {
  const ui = createUI();
  const original = makeWif('Original', 6);
  await ui.open('same-name.wif', original);
  await ui.read();
  await ui.click('reader-next');
  const bookmark = await ui.download('reader-download');
  await ui.click('reader-next');
  await ui.open('cursor.json', bookmark, 'reader-file');
  assert.equal(ui.get('reader-pick').textContent, '2');
  await ui.click('reader-close');
  await ui.click('sheet-order-reverse');
  await ui.read();
  await ui.click('reader-next');
  await ui.click('reader-next');
  await ui.open('cursor.json', bookmark, 'reader-file');
  assert.equal(ui.get('reader-pick').textContent, '3');
  assert.match(ui.get('reader-status').textContent, /未恢复书签/u);
  await ui.click('reader-close');
  await ui.open('same-name.wif', makeWif('Different WIF', 6));
  await ui.read();
  await ui.open('cursor.json', bookmark, 'reader-file');
  assert.equal(ui.get('reader-pick').textContent, '1');
  assert.match(ui.get('reader-status').textContent, /未恢复书签/u);
});

test('the previous single-bookmark format migrates only for its matching WIF', async () => {
  const entries = new Map();
  const source = makeWif('Legacy bookmark', 6);
  const writer = createUI();
  await writer.open('old-name.wif', source);
  await writer.read();
  await writer.click('reader-next');
  const legacy = await writer.download('reader-download');
  entries.set('everday.floatkeeper.reading-bookmark.v1', legacy);
  const ui = createUI(entries);
  await ui.open('renamed.wif', source);
  await ui.read();
  assert.equal(ui.get('reader-resume').hidden, false);
  await ui.click('reader-resume');
  assert.equal(ui.get('reader-pick').textContent, '2');
  assert.equal(entries.has('everday.floatkeeper.reading-bookmark.v1'), false);
  assert.equal(entries.size, 1);
  const [bookmarkKey] = entries.keys();
  const concurrent = new Map([['everday.floatkeeper.reading-bookmark.v1', legacy]]);
  const opening = createUI(concurrent);
  await opening.open('renamed.wif', source);
  await opening.read();
  const secondWriter = createUI();
  await secondWriter.open('same-content.wif', source);
  await secondWriter.read();
  await secondWriter.click('reader-next'); await secondWriter.click('reader-next');
  const newer = await secondWriter.download('reader-download');
  concurrent.set(bookmarkKey, newer);
  await opening.click('reader-resume');
  assert.equal(opening.get('reader-pick').textContent, '2');
  assert.equal(concurrent.get(bookmarkKey), newer);
  assert.match(opening.get('reader-status').textContent, /未覆盖另一份位置/u);
});

test('storage failure or another tab changing the bookmark never stops reading or overwrites the other cursor', async () => {
  const blocked = createUI({get() { throw new Error('blocked'); }, set() { throw new Error('blocked'); }});
  await blocked.open('reading.wif', makeWif('Blocked storage', 4));
  await blocked.read();
  assert.match(blocked.get('reader-status').textContent, /存储不可用/u);
  blocked.get('reader-remember').checked = true;
  await blocked.dispatch('reader-remember', 'change');
  assert.equal(blocked.get('reader-remember').checked, false);
  await blocked.click('reader-next');
  assert.equal(JSON.parse(await blocked.download('reader-download')).pick, 2);
  const ui = createUI();
  await ui.open('reading.wif', makeWif('Conflicting storage', 4));
  await ui.read();
  ui.get('reader-remember').checked = true;
  await ui.dispatch('reader-remember', 'change');
  const key = [...ui.localEntries.keys()][0];
  ui.localEntries.set(key, 'another session');
  await ui.click('reader-next');
  assert.equal(ui.get('reader-pick').textContent, '2');
  assert.equal(ui.get('reader-remember').checked, false);
  assert.equal(ui.localEntries.get(key), 'another session');
  assert.match(ui.get('reader-status').textContent, /未覆盖另一份位置/u);
});

test('sinking empty picks remain visible and held or input-targeted keys do not advance the cursor', async () => {
  const ui = createUI();
  const sinking = makeWif('Sinking empty pick', 4).replace('Rising Shed=yes', 'Rising Shed=no')
    .replace('[TREADLING]\n1=1', '[TREADLING]\n1=0');
  await ui.open('sinking.wif', sinking);
  await ui.read();
  assert.match(ui.get('reader-action').textContent, /沉下/u);
  assert.equal(ui.get('reader-affected').textContent, '空动作 · 无综片沉下');
  await ui.dispatch('reader-stage', 'keydown', {key: 'ArrowRight', repeat: true});
  assert.equal(ui.get('reader-pick').textContent, '1');
  await ui.dispatch('reader-stage', 'keydown', {key: ' ', target: ui.get('reader-position')});
  assert.equal(ui.get('reader-pick').textContent, '1');
  await ui.dispatch('reader-stage', 'keydown', {key: ' '});
  assert.equal(ui.get('reader-pick').textContent, '2');
  await ui.dispatch('reader-stage', 'keydown', {key: 'ArrowLeft'});
  assert.equal(ui.get('reader-pick').textContent, '1');
});

function storedZipEntries(bytes) {
  const entries = new Map();
  let offset = 0;
  while (bytes.readUInt32LE(offset) === 0x04034b50) {
    assert.equal(bytes.readUInt16LE(offset + 8), 0);
    const size = bytes.readUInt32LE(offset + 18);
    const nameLength = bytes.readUInt16LE(offset + 26);
    const extraLength = bytes.readUInt16LE(offset + 28);
    const name = bytes.subarray(offset + 30, offset + 30 + nameLength).toString('utf8');
    const start = offset + 30 + nameLength + extraLength;
    entries.set(name, bytes.subarray(start, start + size));
    offset = start + size;
  }
  return entries;
}

async function openPackage(ui, name, bytes) {
  await ui.open(name, bytes);
  for (let attempt = 0; attempt < 100 && !ui.get('cancel-task').hidden; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.equal(ui.get('cancel-task').hidden, true, 'package import must finish or fail');
}

async function exportCandidatePackage(ui) {
  const archive = await downloadAfterAsyncAction(ui, 'download-candidate-package', true);
  return {archive, bundle: await candidatePackage.readCandidatePackage(archive)};
}

async function adoptFirstPick(ui) {
  ui.get('pick-treadles').value = '2';
  await ui.click('preview-pick');
  assert.equal(ui.get('candidate-panel').hidden, false);
  await ui.click('accept-candidate');
  assert.equal(ui.get('candidate-panel').hidden, true);
  assert.equal(ui.get('undo-adoption').disabled, false);
}

test('candidate review ZIP restores the unadopted comparison and protected scope before adoption and undo', async () => {
  const ui = createUI();
  const currentWif = makeWif('Candidate review scope', 6);
  await ui.open('candidate-scope.wif', currentWif);
  for (const [id, value] of [['float-limit', '4'], ['start-pick', '2'], ['end-pick', '5']]) {
    ui.get(id).value = value; await ui.dispatch(id, 'input');
  }
  ui.get('detail-row').value = '5'; await ui.dispatch('detail-locate', 'submit');
  await ui.click('lock-pick');
  ui.get('region-start-row').value = '3'; ui.get('region-end-row').value = '4';
  ui.get('region-start-column').value = '2'; ui.get('region-end-column').value = '3';
  await ui.dispatch('region-form', 'submit');
  ui.get('detail-row').value = '2'; await ui.dispatch('detail-locate', 'submit');
  ui.get('pick-treadles').value = '1'; await ui.click('preview-pick');
  const {archive, bundle} = await exportCandidatePackage(ui);
  const report = JSON.parse(bundle.reviewText);
  assert.equal(bundle.currentWif, currentWif);
  assert.notEqual(bundle.candidateWif, currentWif);
  assert.deepEqual(report.scope, {floatLimit: 4, editablePicks: {start: 1, end: 4, zeroBasedInclusive: true},
    lockedPicks: [4], protectedRegions: [{startRow: 2, endRow: 3, startColumn: 1, endColumn: 2}]});

  const reopened = createUI();
  await openPackage(reopened, 'candidate-review.zip', archive);
  assert.equal(reopened.get('workspace-content').dataset.view, 'compare');
  assert.equal(reopened.get('candidate-panel').hidden, false);
  assert.equal(reopened.get('view-candidate').getAttribute('aria-pressed'), 'true');
  assert.equal(reopened.get('accept-candidate').disabled, false);
  assert.equal(reopened.get('undo-adoption').disabled, true);
  assert.equal(await reopened.download('download-current'), currentWif);
  assert.equal(await reopened.download('download-original'), currentWif);
  assert.equal(await reopened.download('download-candidate'), bundle.candidateWif);
  assert.deepEqual(['float-limit', 'start-pick', 'end-pick'].map(id => reopened.get(id).value), ['4', '2', '5']);
  assert.equal(reopened.get('locked-picks').children.length, 1);
  assert.match(reopened.get('region-status').textContent, /1 块、4 个交点/u);
  const regenerated = JSON.parse(await downloadAfterAsyncAction(reopened, 'download-candidate-report'));
  for (const key of ['scope', 'comparison', 'actions', 'patternFingerprint']) {
    assert.deepEqual(regenerated[key], report[key]);
  }
  const restored = JSON.parse(await reopened.download('download-project'));
  assert.equal(restored.source, currentWif);
  assert.equal(restored.originalSource, currentWif);
  assert.equal(restored.previousSource, null);
  assert.equal(restored.limit, 4); assert.equal(restored.startPick, 1); assert.equal(restored.endPick, 4);
  assert.deepEqual(restored.lockedPicks, report.scope.lockedPicks);
  assert.deepEqual(restored.protectedRegions, report.scope.protectedRegions);
  await reopened.click('view-current');
  assert.equal(reopened.get('view-current').getAttribute('aria-pressed'), 'true');
  await reopened.click('view-candidate');
  assert.equal(await reopened.download('download-current'), currentWif);
  await reopened.click('accept-candidate');
  assert.equal(await reopened.download('download-current'), bundle.candidateWif);
  assert.equal(await reopened.download('download-original'), currentWif);
  assert.equal(reopened.get('candidate-panel').hidden, true);
  assert.equal(reopened.get('undo-adoption').disabled, false);
  assert.equal(reopened.beforeUnload().defaultPrevented, true);
  await reopened.click('undo-adoption');
  assert.equal(await reopened.download('download-current'), currentWif);
  assert.equal(reopened.get('undo-adoption').disabled, true);
  assert.equal(reopened.get('locked-picks').children.length, 1);
  assert.deepEqual(JSON.parse(await reopened.download('download-project')).protectedRegions, report.scope.protectedRegions);
});

test('candidate review ZIP rejects a rehashed false metric while preserving the existing project and candidate', async () => {
  const sender = createUI();
  await sender.open('incoming.wif', makeWif('Incoming candidate review', 4));
  sender.get('pick-treadles').value = '2'; await sender.click('preview-pick');
  const {bundle} = await exportCandidatePackage(sender);
  const report = JSON.parse(bundle.reviewText);
  report.comparison.changedCellCount += 1;
  const invalid = await candidatePackage.createCandidatePackage({...bundle, reviewText: JSON.stringify(report)});
  const verifiedBytes = await candidatePackage.readCandidatePackage(invalid);
  assert.deepEqual(JSON.parse(verifiedBytes.reviewText), report);

  const ui = createUI(); const original = makeWif('Keep existing candidate', 6);
  await ui.open('keep-candidate.wif', original);
  await adoptFirstPick(ui);
  ui.get('detail-row').value = '3'; await ui.dispatch('detail-locate', 'submit');
  await ui.click('lock-pick');
  const saved = JSON.parse(await ui.download('download-project'));
  ui.get('max-changes').value = '3'; await ui.dispatch('max-changes', 'input');
  ui.get('detail-row').value = '2'; await ui.dispatch('detail-locate', 'submit');
  ui.get('pick-treadles').value = '1'; await ui.click('preview-pick');
  const candidateWif = await ui.download('download-candidate');
  const summary = ui.get('candidate-summary').textContent;
  await openPackage(ui, 'false-metric.zip', invalid);
  assert.equal(ui.get('task-status').dataset.tone, 'error');
  assert.equal(ui.get('replace-panel').hidden, true);
  assert.equal(ui.get('source-name').textContent, 'keep-candidate.wif');
  assert.equal(await ui.download('download-current'), saved.source);
  assert.equal(await ui.download('download-original'), original);
  assert.equal(await ui.download('download-candidate'), candidateWif);
  assert.equal(ui.get('candidate-summary').textContent, summary);
  assert.equal(ui.get('view-candidate').getAttribute('aria-pressed'), 'true');
  assert.equal(ui.get('undo-adoption').disabled, false);
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  assert.deepEqual(JSON.parse(await ui.download('download-project')), {...saved, maxChanges: 3});
});

test('candidate review ZIP replacement can cancel or save before confirmation without losing the incoming candidate', async () => {
  const sender = createUI();
  await sender.open('incoming.wif', makeWif('Incoming comparison', 6));
  sender.get('pick-treadles').value = '2'; await sender.click('preview-pick');
  const {archive, bundle} = await exportCandidatePackage(sender);
  const ui = createUI(); const original = makeWif('Existing unsaved comparison', 4);
  await ui.open('existing.wif', original);
  await adoptFirstPick(ui);
  const current = await ui.download('download-current');
  ui.get('pick-treadles').value = '1'; await ui.click('preview-pick');
  const candidate = await ui.download('download-candidate');
  await openPackage(ui, 'incoming-candidate.zip', archive);
  assert.equal(ui.get('replace-panel').hidden, false);
  assert.equal(ui.get('source-name').textContent, 'existing.wif');
  await ui.click('replace-cancel');
  assert.equal(await ui.download('download-current'), current);
  assert.equal(await ui.download('download-candidate'), candidate);
  assert.equal(ui.get('undo-adoption').disabled, false);
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  await openPackage(ui, 'incoming-candidate.zip', archive);
  const preserved = JSON.parse(await ui.downloadUnconfirmed('replace-save'));
  assert.equal(preserved.source, current);
  assert.equal(preserved.originalSource, original);
  assert.equal(preserved.previousSource, original);
  assert.equal(ui.get('replace-panel').hidden, false);
  assert.equal(ui.get('source-name').textContent, 'existing.wif');
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  await ui.click('confirm-project-export');
  assert.equal(ui.get('replace-panel').hidden, true);
  assert.equal(ui.get('replace-panel').hidden, true);
  assert.equal(ui.get('source-name').textContent, 'incoming-candidate.zip');
  assert.equal(ui.get('workspace-content').dataset.view, 'compare');
  assert.equal(ui.get('view-candidate').getAttribute('aria-pressed'), 'true');
  assert.equal(ui.get('candidate-panel').hidden, false);
  assert.equal(ui.get('accept-candidate').disabled, false);
  assert.equal(await ui.download('download-current'), bundle.currentWif);
  assert.equal(await ui.download('download-original'), bundle.currentWif);
  assert.equal(await ui.download('download-candidate'), bundle.candidateWif);
  assert.equal(ui.get('undo-adoption').disabled, true);
});

test('candidate review ZIP reopens native liftplan and consistent dual drafts with regenerated reports', async () => {
  for (const [mode, currentWif] of [['liftplan', makeLiftplanWif('Native review', 4)],
    ['both', withConsistentLiftplan(makeWif('Dual review', 4))]]) {
    const ui = createUI();
    await ui.open(mode + '.wif', currentWif);
    ui.get('pick-treadles').value = '2'; await ui.click('preview-pick');
    const {archive, bundle} = await exportCandidatePackage(ui);
    const report = JSON.parse(bundle.reviewText);
    assert.equal(report.identity.mode, mode);
    const reopened = createUI();
    await openPackage(reopened, mode + '-candidate.zip', archive);
    assert.equal(reopened.get('candidate-panel').hidden, false);
    assert.equal(reopened.get('view-candidate').getAttribute('aria-pressed'), 'true');
    assert.equal(await reopened.download('download-current'), currentWif);
    assert.equal(await reopened.download('download-candidate'), bundle.candidateWif);
    const regenerated = JSON.parse(await downloadAfterAsyncAction(reopened, 'download-candidate-report'));
    assert.deepEqual(regenerated.identity, report.identity);
    assert.deepEqual(regenerated.actions, report.actions);
    assert.deepEqual(regenerated.comparison, report.comparison);
    await reopened.click('accept-candidate');
    const adopted = await reopened.download('download-current');
    assert.equal(adopted, bundle.candidateWif);
    assert.equal(parseWholeWif(adopted).mode, mode);
  }
});

test('pick-sheet downloads use the complete adopted draft, never a preview or the editable interval', async () => {
  const ui = createUI();
  assert.equal(ui.get('download-pick-sheet').disabled, true);
  const original = makeWif('Private source identity', 6);
  await ui.open('private-source.wif', original);
  ui.get('start-pick').value = '2';
  await ui.dispatch('start-pick', 'input');
  ui.get('end-pick').value = '3';
  await ui.dispatch('end-pick', 'input');
  const before = await ui.download('download-pick-sheet');
  assert.equal((before.match(/data-pick="[0-9]+"/gu) ?? []).length, 6);
  assert.equal(before.includes('Private source identity'), false);
  assert.equal(before.includes('private-source.wif'), false);
  ui.get('pick-treadles').value = '2';
  await ui.click('preview-pick');
  assert.equal(await ui.download('download-pick-sheet'), before);
  assert.equal(ui.get('candidate-panel').hidden, false);
  await ui.click('accept-candidate');
  const adopted = await ui.download('download-current');
  const after = await ui.download('download-pick-sheet');
  assert.notEqual(after, before);
  assert.equal(await ui.download('download-current'), adopted);
  assert.equal(await ui.download('download-original'), original);
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  assert.match(ui.get('task-status').textContent, /全部 6 梭及 6 根经线/u);
});

test('one local ZIP pairs the adopted complete WIF with its mapped sheet without saving or adopting a preview', async () => {
  const ui = createUI();
  assert.equal(ui.get('download-handoff-package').disabled, true);
  const original = makeWif('Private WIF identity', 6);
  await ui.open('private-input.wif', original);
  await adoptFirstPick(ui);
  const current = await ui.download('download-current');
  assert.notEqual(current, original);
  ui.get('start-pick').value = '2';
  await ui.dispatch('start-pick', 'input');
  ui.get('end-pick').value = '3';
  await ui.dispatch('end-pick', 'input');
  await ui.click('sheet-order-reverse');
  const sheet = await ui.download('download-pick-sheet');
  ui.get('pick-treadles').value = '1';
  await ui.click('preview-pick');
  const archive = await downloadAfterAsyncAction(ui, 'download-handoff-package', true);
  assert.equal(ui.downloads.at(-1).blob.type, 'application/zip');
  assert.match(ui.downloads.at(-1).name, /-handoff\.zip$/u);
  const entries = storedZipEntries(archive);
  assert.deepEqual([...entries.keys()], ['current.wif', 'pick-sheet.html', 'manifest.json']);
  assert.equal(entries.get('current.wif').toString('utf8'), current);
  assert.equal(entries.get('pick-sheet.html').toString('utf8'), sheet);
  assert.equal((sheet.match(/data-pick="[0-9]+"/gu) ?? []).length, 6);
  const manifest = JSON.parse(entries.get('manifest.json').toString('utf8'));
  assert.deepEqual(manifest.shaftOrder, [2, 1]);
  assert.equal(manifest.risingShed, true);
  assert.equal(entries.get('manifest.json').includes('Private WIF identity'), false);
  assert.equal(ui.get('candidate-panel').hidden, false);
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  assert.match(ui.get('task-status').textContent, /ZIP 不含工程/u);
  assert.equal(await ui.download('download-current'), current);
  assert.equal(await ui.download('download-original'), original);
  const count = ui.downloads.length;
  ui.get('sheet-shaft-order').value = '2,2';
  await ui.click('download-handoff-package');
  assert.equal(ui.downloads.length, count);
  assert.match(ui.get('task-status').textContent, /完整置换/u);
});

test('reopening a handoff ZIP restores its WIF, declared shaft positions and float limit, but no project history', async () => {
  const ui = createUI();
  const original = makeWif('Roundtrip source', 6);
  await ui.open('roundtrip.wif', original);
  await adoptFirstPick(ui);
  const adopted = await ui.download('download-current');
  await ui.click('lock-pick');
  ui.get('float-limit').value = '5';
  await ui.dispatch('float-limit', 'input');
  await ui.click('sheet-order-reverse');
  const sheet = await ui.download('download-pick-sheet');
  const archive = await downloadAfterAsyncAction(ui, 'download-handoff-package', true);
  const reopened = createUI();
  await openPackage(reopened, 'roundtrip-handoff.zip', archive);
  assert.equal(await reopened.download('download-current'), adopted);
  assert.equal(await reopened.download('download-original'), adopted);
  assert.equal(await reopened.download('download-pick-sheet'), sheet);
  assert.equal(reopened.get('sheet-shaft-order').value, '2, 1');
  assert.equal(reopened.get('float-limit').value, '5');
  assert.equal(reopened.get('undo-adoption').disabled, true);
  assert.equal(reopened.beforeUnload().defaultPrevented, false);
  const saved = JSON.parse(await reopened.download('download-project'));
  assert.equal(saved.source, adopted);
  assert.equal(saved.originalSource, adopted);
  assert.deepEqual(saved.lockedPicks, []);
  assert.deepEqual(saved.protectedRegions ?? [], []);
  assert.equal(saved.limit, 5);
  assert.equal(Object.hasOwn(saved, 'shaftOrder'), false);
  assert.equal(ui.beforeUnload().defaultPrevented, true);
});

test('full project ZIP resumes original, adopted draft, settings, protection and one-step undo', async () => {
  const ui = createUI();
  assert.equal(ui.get('download-project-package').disabled, true);
  const original = makeWif('Complete repair project', 6);
  await ui.open('complete.wif', original);
  await adoptFirstPick(ui);
  const current = await ui.download('download-current');
  ui.get('detail-row').value = '2'; await ui.dispatch('detail-locate', 'submit');
  await ui.click('lock-pick');
  ui.get('region-start-row').value = '3'; ui.get('region-end-row').value = '4';
  ui.get('region-start-column').value = '2'; ui.get('region-end-column').value = '3';
  await ui.dispatch('region-form', 'submit');
  for (const [id, value] of [['float-limit', '5'], ['start-pick', '2'], ['end-pick', '5'], ['max-changes', '3']]) {
    ui.get(id).value = value; await ui.dispatch(id, 'input');
  }
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  const archive = await downloadAfterAsyncAction(ui, 'download-project-package', true, false);
  assert.equal(ui.downloads.at(-1).blob.type, 'application/zip');
  assert.match(ui.downloads.at(-1).name, /-project-package\.zip$/u);
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  assert.equal(ui.get('project-export-confirmation').hidden, false);
  await ui.click('confirm-project-export');
  assert.equal(ui.beforeUnload().defaultPrevented, false);
  const bundle = await fullPackage.readFullProjectPackage(archive);
  const saved = project.readFullProject(bundle.projectText);
  assert.deepEqual(saved, {format: 'everday-full-weave', version: 5, source: current, originalSource: original,
    previousSource: original, limit: 5, startPick: 1, endPick: 4, maxChanges: 3, lockedPicks: [1],
    protectedRegions: [{startRow: 2, endRow: 3, startColumn: 1, endColumn: 2}]});
  assert.notEqual(current, original);
  assert.equal(bundle.projectText, await ui.download('download-project'));
  assert.equal(bundle.sheetHtml, createPickSheet(current, 5).html);
  assert.notEqual(bundle.sheetHtml, createPickSheet(original, 5).html);

  const reopened = createUI();
  await openPackage(reopened, 'complete-project-package.zip', archive);
  assert.equal(await reopened.download('download-original'), original);
  assert.equal(await reopened.download('download-current'), current);
  assert.equal(reopened.downloads.at(-1).name, 'complete-current.wif');
  assert.equal(reopened.get('undo-adoption').disabled, false);
  assert.equal(reopened.beforeUnload().defaultPrevented, false);
  assert.match(reopened.get('task-status').textContent, /包内阅读单不执行.*重新生成/u);
  assert.deepEqual(['float-limit', 'start-pick', 'end-pick', 'max-changes'].map(id => reopened.get(id).value),
    ['5', '2', '5', '3']);
  assert.equal(reopened.get('locked-picks').children.length, 1);
  assert.match(reopened.get('region-status').textContent, /1 块、4 个交点/u);
  assert.deepEqual(JSON.parse(await reopened.download('download-project')), saved);
  assert.equal(await reopened.download('download-pick-sheet'), bundle.sheetHtml);
  await reopened.click('undo-adoption');
  assert.equal(await reopened.download('download-current'), original);
  assert.equal(reopened.get('undo-adoption').disabled, true);
  assert.equal(reopened.beforeUnload().defaultPrevented, true);
  assert.deepEqual(JSON.parse(await reopened.download('download-project')), {...saved, source: original, previousSource: null});
  reopened.get('detail-row').value = '2'; await reopened.dispatch('detail-locate', 'submit');
  assert.equal(reopened.get('lock-pick').getAttribute('aria-pressed'), 'true');
  assert.equal(reopened.get('pick-treadles').disabled, true);
  reopened.get('detail-row').value = '3'; await reopened.dispatch('detail-locate', 'submit');
  reopened.get('pick-treadles').value = '2'; await reopened.click('preview-pick');
  assert.match(reopened.get('task-status').textContent, /保护/u);
  assert.equal(reopened.get('candidate-panel').hidden, true);
  assert.equal(await reopened.download('download-current'), original);
});

test('full project ZIP rejects corruption and invalid history before preserving unsaved replacement choices', async () => {
  const ui = createUI();
  const original = makeWif('Keep complete project', 6);
  await ui.open('keep-project.wif', original);
  await adoptFirstPick(ui);
  const current = await ui.download('download-current');
  ui.get('detail-row').value = '2'; await ui.dispatch('detail-locate', 'submit');
  await ui.click('lock-pick');
  ui.get('max-changes').value = '3'; await ui.dispatch('max-changes', 'input');
  const incoming = makeWif('Incoming complete project', 4);
  const incomingProject = project.createFullProject({source: incoming, originalSource: incoming, previousSource: null,
    limit: 4, startPick: 1, endPick: 3, maxChanges: 2, lockedPicks: [], protectedRegions: []});
  const options = {projectText: JSON.stringify(incomingProject),
    sheetHtml: '<script>document.getElementById("source-name").textContent="EXECUTED_PACKAGE_SHEET";throw new Error("EXECUTED_PACKAGE_SHEET")</script>'};
  const archive = await fullPackage.createFullProjectPackage(options);
  const corrupt = new Uint8Array(archive); corrupt[corrupt.length - 1] ^= 1;
  const invalidHistory = await fullPackage.createFullProjectPackage({...options,
    projectText: JSON.stringify({...incomingProject, previousSource: '[INVALID]'})});
  for (const bytes of [corrupt, invalidHistory]) {
    await openPackage(ui, 'invalid-project.zip', bytes);
    assert.equal(ui.get('task-status').dataset.tone, 'error');
    assert.equal(ui.get('replace-panel').hidden, true);
    assert.equal(ui.get('source-name').textContent, 'keep-project.wif');
    assert.equal(await ui.download('download-current'), current);
    assert.equal(await ui.download('download-original'), original);
    assert.equal(ui.get('locked-picks').children.length, 1);
    assert.equal(ui.get('max-changes').value, '3');
    assert.equal(ui.get('undo-adoption').disabled, false);
    assert.equal(ui.beforeUnload().defaultPrevented, true);
  }
  await openPackage(ui, 'incoming-project.zip', archive);
  assert.equal(ui.get('replace-panel').hidden, false);
  assert.equal(ui.get('source-name').textContent, 'keep-project.wif');
  assert.equal(ui.get('download-project-package').disabled, true);
  await ui.click('replace-cancel');
  assert.equal(await ui.download('download-current'), current);
  assert.equal(ui.get('locked-picks').children.length, 1);
  assert.equal(ui.get('undo-adoption').disabled, false);
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  await openPackage(ui, 'incoming-project.zip', archive);
  const preserved = JSON.parse(await ui.downloadUnconfirmed('replace-save'));
  assert.equal(preserved.source, current);
  assert.equal(preserved.originalSource, original);
  assert.equal(preserved.previousSource, original);
  assert.deepEqual(preserved.lockedPicks, [1]);
  assert.equal(preserved.maxChanges, 3);
  assert.equal(ui.get('replace-panel').hidden, false);
  assert.equal(ui.get('source-name').textContent, 'keep-project.wif');
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  await ui.click('confirm-project-export');
  assert.equal(ui.get('replace-panel').hidden, true);
  assert.equal(ui.get('source-name').textContent, 'incoming-project.zip');
  assert.deepEqual(JSON.parse(await ui.download('download-project')), incomingProject);
  assert.equal(await ui.download('download-pick-sheet'), createPickSheet(incoming, 4).html);
  assert.equal(ui.get('undo-adoption').disabled, true);
  assert.equal(ui.beforeUnload().defaultPrevented, false);
});

test('corrupt packages, invalid WIFs and mismatched loom declarations preserve the current draft and unsaved work', async () => {
  const ui = createUI();
  const original = makeWif('Keep this original', 6);
  await ui.open('keep.wif', original);
  await adoptFirstPick(ui);
  const current = await ui.download('download-current');
  await ui.click('sheet-order-reverse');
  const options = {currentWif: original, sheetHtml: '<script>throw new Error("never execute package HTML")</script>',
    risingShed: true, shaftOrder: [2, 1]};
  const corrupt = await handoffPackage.createHandoffPackage(options);
  corrupt[corrupt.length - 1] ^= 1;
  const cases = [corrupt,
    await handoffPackage.createHandoffPackage({...options, currentWif: '[INVALID]'}),
    await handoffPackage.createHandoffPackage({...options, risingShed: false}),
    await handoffPackage.createHandoffPackage({...options, shaftOrder: [1]})];
  for (const archive of cases) {
    await openPackage(ui, 'bad.zip', archive);
    assert.equal(ui.get('replace-panel').hidden, true);
    assert.equal(ui.get('task-status').dataset.tone, 'error');
    assert.equal(await ui.download('download-current'), current);
    assert.equal(await ui.download('download-original'), original);
    assert.equal(ui.get('sheet-shaft-order').value, '2, 1');
    assert.equal(ui.get('undo-adoption').disabled, false);
    assert.equal(ui.beforeUnload().defaultPrevented, true);
  }
});

test('legacy ZIP replacement stays transactional and makes its missing settings explicit', async () => {
  const ui = createUI();
  const original = makeWif('Previous repair', 6);
  const incoming = makeWif('Another draft', 4);
  await ui.open('keep.wif', original);
  await adoptFirstPick(ui);
  const current = await ui.download('download-current');
  await ui.click('sheet-order-forward');
  const archive = await handoffPackage.createHandoffPackage({currentWif: incoming,
    sheetHtml: '<p>Unused detached HTML</p>', risingShed: true, shaftOrder: [2, 1]});
  await openPackage(ui, 'legacy.zip', archive);
  assert.equal(ui.get('replace-panel').hidden, false);
  assert.match(ui.get('replace-details').textContent, /旧包未记录浮长上限.*默认 F=3/u);
  assert.equal(await ui.download('download-original'), original);
  await ui.click('replace-cancel');
  assert.equal(await ui.download('download-current'), current);
  assert.equal(ui.get('sheet-shaft-order').value, '1, 2');
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  await openPackage(ui, 'legacy.zip', archive);
  await ui.click('replace-confirm');
  assert.equal(await ui.download('download-current'), incoming);
  assert.equal(ui.get('sheet-shaft-order').value, '2, 1');
  assert.equal(ui.get('float-limit').value, '3');
  assert.match(ui.get('task-status').textContent, /未执行包内 HTML.*新起点/u);
  assert.equal(ui.get('undo-adoption').disabled, true);
});

test('returned WIF is checked without adopting it, and changing the current source invalidates the result', async () => {
  const ui = createUI();
  const source = makeWif('not copied to the report');
  const returned = source.replace('[TREADLING]\n1=1', '[TREADLING]\n1=2');
  assert.equal(ui.get('handoff-file').disabled, true);
  await ui.open('base.wif', source);
  ui.get('pick-treadles').value = '2';
  await ui.click('preview-pick');
  assert.equal(ui.get('workspace-content').dataset.view, 'compare');
  await ui.open('returned.wif', returned, 'handoff-file');
  assert.match(ui.get('handoff-summary').textContent, /24 个交点不同，涉及 1 梭/u);
  assert.match(ui.get('handoff-color-summary').textContent, /未知（当前／回导）24／24/u);
  assert.match(ui.get('handoff-float-heading').textContent, /F = 3/u);
  assert.equal(ui.get('handoff-float-rows').children.length, 6);
  assert.deepEqual(ui.get('handoff-float-rows').children[0].children.map(cell => cell.textContent), ['超长浮线段', '0', '0']);
  assert.equal(ui.get('adopt-handoff').disabled, false);
  const record = JSON.parse(await downloadAfterAsyncAction(ui, 'download-handoff-record'));
  assert.equal(record.format, 'everone-floatkeeper-handoff-review');
  assert.equal(record.comparison.changedCells, 24);
  assert.equal(record.comparison.changedRows[0].row, 0);
  assert.equal(typeof record.identity.currentWifSha256, 'string');
  assert.doesNotMatch(JSON.stringify(record), /not copied to the report|returned\.wif|<script|pick-sheet/iu);
  const candidate = await ui.download('download-candidate');
  await ui.click('workspace-deliver');
  assert.equal(ui.get('workspace-content').dataset.view, 'deliver');
  await ui.open('handoff-review.json', JSON.stringify(record), 'verify-handoff-record-file');
  for (let attempt = 0; attempt < 100 && !ui.get('cancel-task').hidden; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.match(ui.get('handoff-record-status').textContent, /核对通过/u);
  assert.equal(ui.get('workspace-content').dataset.view, 'deliver');
  assert.equal(await ui.download('download-current'), source);
  assert.equal(await ui.download('download-candidate'), candidate);
  const altered = structuredClone(record); altered.comparison.changedCells += 1;
  await ui.open('altered-handoff-review.json', JSON.stringify(altered), 'verify-handoff-record-file');
  for (let attempt = 0; attempt < 100 && !ui.get('cancel-task').hidden; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.match(ui.get('handoff-record-status').textContent, /核对未通过.*完整复算不一致/u);
  assert.equal(ui.get('workspace-content').dataset.view, 'deliver');
  assert.equal(await ui.download('download-current'), source);
  assert.equal(await ui.download('download-candidate'), candidate);
  assert.equal(ui.get('candidate-panel').hidden, false);
  const firstDifference = ui.get('handoff-rows').children[0];
  assert.equal(firstDifference.children[2].textContent, '1–24');
  firstDifference.lastElementChild.lastElementChild.click();
  assert.equal(ui.get('view-current').getAttribute('aria-pressed'), 'true');
  await ui.open('invalid.wif', '[INVALID]', 'handoff-file');
  assert.match(ui.get('handoff-status').textContent, /上次成功核对/u);
  assert.doesNotMatch(await ui.download('download-handoff'), /not copied to the report|returned\.wif|<script/iu);
  await ui.click('accept-candidate');
  assert.equal(ui.get('handoff-results').hidden, true);
  assert.equal(ui.get('download-handoff').disabled, true);
  assert.equal(await ui.download('download-current'), returned);
  await ui.download('download-project');
  await ui.open('returned.wif', source, 'handoff-file');
  assert.match(ui.get('handoff-summary').textContent, /24 个交点不同，涉及 1 梭/u);
  assert.equal(ui.get('adopt-handoff').disabled, false);
  await ui.click('adopt-handoff');
  assert.equal(ui.get('source-name').textContent, 'base.wif');
  assert.equal(ui.get('download-handoff').disabled, true);
  assert.equal(ui.get('undo-adoption').disabled, false);
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  assert.equal(await ui.download('download-current'), source);
  assert.equal(await ui.download('download-original'), source);
  const savedProject = JSON.parse(await ui.download('download-project'));
  assert.equal(savedProject.source, source);
  assert.equal(savedProject.originalSource, source);
  assert.equal(ui.beforeUnload().defaultPrevented, false);
  await ui.click('undo-adoption');
  assert.equal(await ui.download('download-current'), returned);
  assert.equal(await ui.download('download-original'), source);
  await ui.click('review');
  const reopened = createUI();
  await reopened.open('adopted.json', await ui.download('download-project'));
  assert.equal(await reopened.download('download-current'), returned);
  assert.equal(await reopened.download('download-original'), source);
});

test('same-crossing CAD color change appears as a per-warp warning without changing adoption state', async () => {
  const ui = createUI();
  const current = makeWif('Thread-color handoff', 6)
    .replace('WARP=yes', 'WARP=yes\nWARP COLORS=yes\nCOLOR PALETTE=yes\nCOLOR TABLE=yes')
    .replace('[WARP]\nThreads=6', '[WARP]\nThreads=6\nColor=1')
    .replace('[WEFT]\nThreads=6', '[WEFT]\nThreads=6\nColor=2')
    + '[WARP COLORS]\n3=1\n[COLOR PALETTE]\nEntries=2\nRange=0,255\n[COLOR TABLE]\n1=12,34,56\n2=210,180,90\n';
  const returned = current.replace('[WARP COLORS]\n3=1', '[WARP COLORS]\n3=2');
  assert.deepEqual(readWifColors(current).warp[2], [12, 34, 56]);
  assert.deepEqual(readWifColors(returned).warp[2], [210, 180, 90]);
  await ui.open('thread-color-current.wif', current);
  await ui.open('thread-color-returned.wif', returned, 'handoff-file');
  assert.match(ui.get('handoff-summary').textContent, /全部交点按原坐标相同/u,
    ui.get('task-status').textContent + ' / ' + ui.get('handoff-status').textContent);
  assert.match(ui.get('handoff-color-summary').textContent, /经线色差 1/u);
  assert.equal(ui.get('handoff-color-rows').children.length, 1);
  assert.match(ui.get('handoff-color-rows').children[0].children[0].textContent, /第 3 根经线/u);
  assert.equal(ui.get('handoff-color-details').hidden, false);
  assert.equal(ui.get('adopt-handoff').disabled, false);
  assert.equal(ui.get('handoff-structure').children.some(item => item.textContent.includes('颜色')), false);
  assert.equal(await ui.download('download-current'), current);
  const record = JSON.parse(await downloadAfterAsyncAction(ui, 'download-handoff-record'));
  assert.equal(record.comparison.colorComparison.counts.warp.changed, 1);
  assert.equal(record.comparison.colorComparison.entries[0].index, 2);
  await ui.open('thread-color-review.json', JSON.stringify(record), 'verify-handoff-record-file');
  for (let attempt = 0; attempt < 100 && !ui.get('cancel-task').hidden; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.match(ui.get('handoff-record-status').textContent, /核对通过/u);
  assert.equal(await ui.download('download-current'), current);
});

test('safe missing-Entries copy leaves both WIFs unchanged and restores same-position RGB only', async () => {
  const ui = createUI();
  const current = readFileSync(new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url), 'utf8');
  const returned = current.replace('Entries=2\n', '');
  await ui.open('color-source.wif', current);
  await ui.open('broken-palette-return.wif', returned, 'handoff-file');
  assert.match(ui.get('handoff-summary').textContent, /全部交点按原坐标相同/u,
    ui.get('task-status').textContent + ' / ' + ui.get('handoff-status').textContent);
  assert.match(ui.get('handoff-color-summary').textContent, /未知（当前／回导）0／30/u);
  assert.equal(ui.get('repair-handoff-palette-entries').disabled, false,
    ui.get('handoff-palette-repair-summary').textContent + ' / ' + ui.get('task-status').textContent);
  await ui.click('repair-handoff-palette-entries');
  for (let attempt = 0; attempt < 100 && ui.get('handoff-palette-repair-status').textContent.includes('仅识别到'); attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  const status = ui.get('task-status').textContent;
  assert.equal(ui.get('handoff-palette-repair-summary').textContent.includes('Entries=2'), true,
    ui.get('handoff-palette-repair-summary').textContent + ' / ' + ui.get('handoff-palette-repair-status').textContent);
  assert.match(ui.get('handoff-palette-repair-status').textContent, /修补结果尚未另存/u);
  assert.equal(await ui.download('download-current'), current);
  assert.match(ui.get('handoff-summary').textContent, /全部交点按原坐标相同/u);
  const repaired = await downloadAfterAsyncAction(ui, 'download-handoff-palette-entries');
  assert.match(repaired, /\[COLOR PALETTE\]\nEntries=2\nRange=0,255/u);
  assert.equal(repaired.replace('Entries=2\n', ''), returned);
  await ui.open('palette-copy.wif', repaired, 'handoff-file');
  assert.match(ui.get('handoff-summary').textContent, /全部交点按原坐标相同/u);
  assert.match(ui.get('handoff-color-summary').textContent, /逐线 RGB 均可解析/u, ui.get('handoff-color-summary').textContent);
  assert.equal(ui.get('download-handoff-palette-entries').hidden, true);
  assert.equal(await ui.download('download-current'), current);
});

test('round-trip workbench exposes per-end spacing and thickness changes without changing the current WIF', async () => {
  const ui = createUI();
  const current = makeWif('thread settings', 6)
    .replace('WARP=yes', 'WARP=yes\nWARP SPACING=yes\nWEFT THICKNESS ZOOM=yes')
    .replace('[WARP]\nThreads=6', '[WARP]\nThreads=6\nUnits=Inches\nSpacing=1')
    .replace('[WEFT]\nThreads=6', '[WEFT]\nThreads=6\nThickness Zoom=100')
    + '[WARP SPACING]\n2=0.5\n[WEFT THICKNESS ZOOM]\n3=120\n';
  const returned = current.replace('Units=Inches', 'Units=Centimeters').replace('Spacing=1', 'Spacing=2.54')
    .replace('2=0.5', '2=1.27').replace('3=120', '3=130');
  await ui.open('settings-current.wif', current);
  await ui.open('settings-returned.wif', returned, 'handoff-file');
  assert.equal(ui.get('handoff-summary').dataset.match, 'true');
  assert.match(ui.get('handoff-structure').children.find(item => item.textContent.includes('逐线间距')).textContent,
    /设置存在变化/u);
  assert.match(ui.get('handoff-status').textContent, /仅对照当前已采用稿，不含预览候选/u);
  const report = await ui.download('download-handoff');
  assert.match(report, /WIF 声明的默认值/u);
  assert.match(report, /Inches.*Centimeters/u);
  assert.match(report, /第 3 梭/u);
  assert.equal(await ui.download('download-current'), current);
});

test('three-way handoff keeps independent edits, merges CAD-only picks and requires full recheck before adoption', async () => {
  const ui = createUI();
  const base = makeWif('Common weave base', 4);
  const local = replaceWifPick(base, 0, [2]);
  const returned = replaceWifPick(base, 3, [1]);
  const expected = applyHandoffPickPatch(local, returned, [3]).source;
  await ui.open('local-edits.wif', local);
  await ui.open('device-return.wif', returned, 'handoff-file');
  assert.equal(ui.get('handoff-three-way').hidden, false);
  await ui.open('common-base.wif', base, 'handoff-merge-base-file');
  await waitForUI(ui, () => !ui.get('handoff-merge-review').hidden);
  assert.match(ui.get('handoff-merge-summary').textContent, /仅本机改 1.*仅 CAD 改 1/u);
  assert.match(ui.get('handoff-merge-summary').textContent, /结果冲突 0/u);
  assert.equal(ui.get('handoff-merge-adopt').disabled, true);
  await ui.click('handoff-merge-preview');
  await waitForUI(ui, () => !ui.get('handoff-merge-preview-results').hidden);
  assert.match(ui.get('handoff-merge-result-summary').textContent, /CAD-only 1 梭/u);
  assert.match(ui.get('handoff-merge-result-summary').textContent, /自动纳入 CAD-only 1 梭/u);
  assert.equal(ui.get('handoff-merge-adopt').disabled, false);
  const record = JSON.parse(await downloadAfterAsyncAction(ui, 'download-handoff-merge-record'));
  assert.equal(record.format, 'everone-floatkeeper-three-way-merge-record');
  assert.equal(record.containsWifText, false);
  assert.equal(record.status, 'reviewed-unadopted-candidate');
  assert.match(record.base.sha256, /^[0-9a-f]{64}$/u);
  assert.match(record.local.sha256, /^[0-9a-f]{64}$/u);
  assert.match(record.returned.sha256, /^[0-9a-f]{64}$/u);
  assert.match(record.candidate.sha256, /^[0-9a-f]{64}$/u);
  assert.equal(record.metrics.local.longestWarp, 2);
  assert.equal(record.metrics.returned.longestWarp, 2);
  assert.deepEqual(record.automaticallyImportedRows, [4]);
  assert.deepEqual(record.selectedRows, [4]);
  assert.equal(JSON.stringify(record).includes(base), false);
  assert.equal(JSON.stringify(record).includes(returned), false);
  const packageBytes = await downloadAfterAsyncAction(ui, 'download-handoff-merge-package', true);
  const packageResult = await handoffPackage.readThreeWayMergePackage(new Uint8Array(packageBytes));
  assert.equal(packageResult.baseWif, base);
  assert.equal(packageResult.localWif, local);
  assert.equal(packageResult.returnedWif, returned);
  assert.equal(packageResult.mergedWif, expected);
  await ui.open('merge-record.json', JSON.stringify(record), 'verify-handoff-merge-record-file');
  await waitForUI(ui, () => ui.get('handoff-merge-preview-status').textContent.includes('核验通过'));
  const altered = {...record, metrics: {...record.metrics,
    merged: {...record.metrics.merged, violationCount: record.metrics.merged.violationCount + 1}}};
  await ui.open('tampered-merge-record.json', JSON.stringify(altered), 'verify-handoff-merge-record-file');
  await waitForUI(ui, () => ui.get('handoff-merge-preview-status').textContent.includes('核验未通过'));
  assert.equal(await ui.download('download-current'), local);
  await ui.click('handoff-merge-adopt');
  assert.equal(await ui.download('download-current'), expected);
  assert.equal(ui.get('undo-adoption').disabled, false);
  assert.equal(ui.get('handoff-three-way').hidden, true);
  await ui.click('undo-adoption');
  assert.equal(await ui.download('download-current'), local);
});

test('three-way CAD treadle mapping shows real edits and keeps local tie-up and protected picks on adoption', async () => {
  const ui = createUI();
  const base = makeWif('Treadle mapping base', 4).replace('Treadles=2', 'Treadles=3')
    .replace('[TIEUP]\n1=1\n2=2\n', '[TIEUP]\n1=1\n2=2\n3=1,2\n');
  const local = replaceWifPick(base, 0, [2]);
  const returned = replaceTreadling(base, [[3], [2], [3], [3]])
    .replace('[TIEUP]\n1=1\n2=2\n3=1,2\n', '[TIEUP]\n1=2\n2=1,2\n3=1\n');
  await ui.open('local.wif', local);
  await ui.open('cad.wif', returned, 'handoff-file');
  await ui.open('base.wif', base, 'handoff-merge-base-file');
  await waitForUI(ui, () => !ui.get('handoff-merge-review').hidden);
  const mapping = ui.get('handoff-merge-treadle-map');
  assert.equal(mapping.hidden, false);
  assert.equal(ui.get('handoff-merge-mapping').hidden, true);
  assert.equal(ui.get('handoff-merge-mapping-edit').hidden, true);
  assert.equal(mapping.open, false);
  assert.deepEqual(ui.get('handoff-merge-treadle-map-rows').children.map(row => row.children.map(cell => cell.textContent)),
    [['1', '2'], ['2', '3'], ['3', '1']]);
  assert.match(ui.get('handoff-merge-summary').textContent, /仅本机改 1.*仅 CAD 改 2.*审阅与候选沿用本机踏板号和系综/u);
  const reviewRows = ui.get('handoff-merge-conflict-rows').children;
  assert.match(reviewRows[1].children[3].textContent, /踏板 \[2\] → 踏板 \[3\]/u);
  assert.equal(ui.get('handoff-merge-adopt').disabled, true);

  await ui.click('handoff-merge-preview');
  assert.equal(ui.get('handoff-merge-adopt').disabled, false);
  assert.equal(await ui.download('download-current'), local);
  ui.get('detail-row').value = '2'; await ui.dispatch('detail-locate', 'submit');
  await ui.click('lock-pick');
  assert.equal(ui.get('handoff-merge-adopt').disabled, true);
  await ui.click('handoff-merge-preview');
  assert.match(ui.get('handoff-merge-result-summary').textContent, /本机保护梭跳过 1 梭/u);
  await ui.click('handoff-merge-adopt');
  assert.equal(ui.get('replace-panel').hidden, false);
  await ui.click('replace-cancel');
  assert.equal(await ui.download('download-current'), local);
  await ui.click('handoff-merge-adopt');
  await ui.click('replace-confirm');
  assert.equal(await ui.download('download-current'), replaceWifPick(local, 3, [1]));
  assert.deepEqual(JSON.parse(await ui.download('download-project')).lockedPicks, [1]);
  assert.equal(mapping.hidden, true);
  assert.equal(ui.get('handoff-merge-treadle-map-rows').children.length, 0);
});

test('duplicate tie-up treadles require explicit bijection and bind preview and replay without changing the source', async () => {
  const ui = createUI();
  const base = makeWif('Duplicate tie-up treadles', 4).replace('Treadles=2', 'Treadles=3')
    .replace('[TIEUP]\n1=1\n2=2\n', '[TIEUP]\n1=1\n2=2\n3=1\n');
  const local = replaceWifPick(base, 0, [2]);
  const returned = replaceTreadling(base, [[3], [2], [1], [1]])
    .replace('[TIEUP]\n1=1\n2=2\n3=1\n', '[TIEUP]\n1=2\n2=1\n3=1\n');
  await ui.open('local.wif', local);
  ui.get('detail-row').value = '2'; await ui.dispatch('detail-locate', 'submit');
  await ui.click('lock-pick');
  await ui.open('cad.wif', returned, 'handoff-file');
  await ui.open('base.wif', base, 'handoff-merge-base-file');
  await waitForUI(ui, () => !ui.get('handoff-merge-mapping').hidden);
  const mappingRows = () => ui.get('handoff-merge-mapping-rows').children;
  const selection = index => mappingRows()[index].children[1].children[0];
  const choose = (index, id) => {
    const input = selection(index); input.value = String(id); input.dispatch('input');
  };
  const confirm = ui.get('handoff-merge-mapping-confirm');
  assert.deepEqual(mappingRows().map(row => row.children[0].textContent), ['1', '2', '3']);
  assert.match(mappingRows()[0].children[1].textContent, /2 · 唯一匹配/u);
  for (const index of [1, 2]) {
    assert.equal(selection(index).tagName, 'input');
    assert.equal(selection(index).getAttribute('inputmode'), 'numeric');
    assert.match(mappingRows()[index].children[1].textContent, /可填 1、3/u);
    assert.equal(selection(index).value, '');
  }
  assert.equal(confirm.disabled, true);
  assert.equal(ui.get('handoff-merge-review').hidden, true);
  choose(1, 2);
  assert.equal(selection(1).getAttribute('aria-invalid'), 'true');
  assert.equal(confirm.disabled, true);
  choose(1, 3); choose(2, 3);
  assert.equal(confirm.disabled, true);
  assert.match(ui.get('handoff-merge-mapping-status').textContent, /踏板号有重复/u);
  choose(2, 1);
  await ui.click('handoff-merge-mapping-confirm');
  assert.equal(ui.get('handoff-merge-mapping').hidden, true);
  assert.match(ui.get('handoff-merge-summary').textContent, /仅本机改 1.*仅 CAD 改 2.*操作者确认.*相同织面不代表动作编号相同/u);
  assert.match(ui.get('handoff-merge-treadle-map-summary').textContent, /操作者已确认/u);
  const reviewRows = () => ui.get('handoff-merge-conflict-rows').children;
  assert.match(reviewRows()[2].children[3].textContent, /踏板 \[1\] → 踏板 \[2\]/u);
  await ui.click('handoff-merge-preview');
  assert.match(ui.get('handoff-merge-result-summary').textContent, /本机保护梭跳过 1 梭/u);
  const record = JSON.parse(await downloadAfterAsyncAction(ui, 'download-handoff-merge-record'));
  assert.deepEqual(record.returnedTreadleMap, [2, 3, 1]);
  const archive = await downloadAfterAsyncAction(ui, 'download-handoff-merge-package', true);
  const bundle = await handoffPackage.readThreeWayMergePackage(new Uint8Array(archive));
  assert.deepEqual([bundle.baseWif, bundle.localWif, bundle.returnedWif], [base, local, returned]);
  assert.equal(bundle.mergedWif, replaceWifPick(local, 2, [2]));
  await ui.open('record.json', JSON.stringify(record), 'verify-handoff-merge-record-file');
  await waitForUI(ui, () => ui.get('handoff-merge-preview-status').textContent.includes('核验通过'));

  await ui.click('handoff-merge-mapping-edit');
  assert.equal(ui.get('handoff-merge-preview-results').hidden, true);
  assert.equal(ui.get('download-handoff-merge-record').disabled, true);
  assert.equal(ui.get('handoff-merge-adopt').disabled, true);
  assert.equal(selection(1).value, '3');
  choose(1, 1); choose(2, 3);
  await ui.click('handoff-merge-mapping-confirm');
  assert.match(reviewRows()[0].children[3].textContent, /0 格.*踏板 \[1\] → 踏板 \[3\]/u);
  await ui.click('handoff-merge-preview');
  await ui.open('old-record.json', JSON.stringify(record), 'verify-handoff-merge-record-file');
  await waitForUI(ui, () => ui.get('handoff-merge-preview-status').textContent.includes('踏板对号与当前审阅不一致'));
  assert.equal(await ui.download('download-current'), local);

  await ui.open('indexed-cad.wif', base, 'handoff-file');
  assert.equal(ui.get('handoff-merge-review').hidden, true);
  assert.equal(ui.get('handoff-merge-adopt').disabled, true);
  await ui.open('base.wif', base, 'handoff-merge-base-file');
  assert.equal(ui.get('handoff-merge-review').hidden, false);
  assert.equal(ui.get('handoff-merge-mapping').hidden, true);
  assert.equal(ui.get('handoff-merge-treadle-map').hidden, true);
  assert.equal(mappingRows().length, 0);

  await ui.open('cad.wif', returned, 'handoff-file');
  await ui.open('base.wif', base, 'handoff-merge-base-file');
  assert.equal(selection(1).value, '');
  assert.equal(selection(2).value, '');
  choose(1, 3); choose(2, 1);
  await ui.click('handoff-merge-mapping-confirm');
  await ui.click('handoff-merge-preview');
  await ui.click('handoff-merge-adopt');
  await ui.click('replace-confirm');
  assert.equal(await ui.download('download-current'), bundle.mergedWif);
});

test('three-way handoff requires explicit one-pick insertion mapping and preserves the inserted CAD pick', async () => {
  const ui = createUI();
  const base = makeWif('Sequence base', 4);
  const local = replaceWifPick(base, 0, [2]);
  const returned = makeWif('CAD inserted sequence', 4)
    .replace('[WEFT]\nThreads=4', '[WEFT]\nThreads=5')
    .replace('[TREADLING]\n1=1\n2=2\n3=1\n4=2', '[TREADLING]\n1=1\n2=2\n3=0\n4=1\n5=1');
  await ui.open('insert-local.wif', local);
  await ui.open('insert-return.wif', returned, 'handoff-file');
  await ui.open('insert-base.wif', base, 'handoff-merge-base-file');
  assert.equal(ui.get('handoff-merge-alignment').hidden, false);
  assert.equal(ui.get('handoff-merge-review').hidden, true);
  assert.match(ui.get('task-status').textContent, /没有猜测插入位置/u);
  const insertion = ui.get('handoff-merge-inserted-pick');
  assert.equal(Boolean(insertion.disabled), false);
  assert.equal(insertion.options.length, 6);
  insertion.value = '2';
  await ui.dispatch('handoff-merge-inserted-pick', 'change');
  await ui.click('handoff-merge-align-confirm');
  await waitForUI(ui, () => !ui.get('handoff-merge-review').hidden);
  assert.match(ui.get('handoff-merge-summary').textContent, /新增梭：CAD 第 3 梭/u);
  await ui.click('handoff-merge-preview');
  await waitForUI(ui, () => !ui.get('handoff-merge-preview-results').hidden);
  const archive = await downloadAfterAsyncAction(ui, 'download-handoff-merge-package', true);
  const packageResult = await handoffPackage.readThreeWayMergePackage(new Uint8Array(archive));
  const parsed = parseWholeWif(packageResult.mergedWif);
  assert.equal(parsed.rows, 5);
  assert.deepEqual(parsed.treadling, [[2], [2], [], [1], [1]]);
  assert.equal(packageResult.record.formatVersion, 5);
  assert.deepEqual(packageResult.record.alignment, {kind: 'one-returned-insertion', returnedInsertedPick: 3,
    basePicks: 4, returnedPicks: 5});
  assert.equal(await ui.download('download-current'), local);
  const receiver = createUI();
  await receiver.open('insert-local-receiver.wif', local);
  await receiver.open('insert-merge-receiver.zip', await downloadAfterAsyncAction(ui, 'download-handoff-merge-package', true),
    'open-handoff-merge-package-file');
  await waitForUI(receiver, () => receiver.get('candidate-panel').hidden === false);
  await receiver.click('accept-candidate');
  assert.equal(parseWholeWif(await receiver.download('download-current')).rows, 5);
  await receiver.click('undo-adoption');
  assert.equal(await receiver.download('download-current'), local);
  await ui.click('handoff-merge-adopt');
  const adopted = parseWholeWif(await ui.download('download-current'));
  assert.equal(adopted.rows, 5, ui.get('task-status').textContent);
  assert.equal(ui.get('undo-adoption').disabled, false);
  const structuralProject = JSON.parse(await ui.download('download-project'));
  assert.equal(structuralProject.version, 10);
  assert.equal(structuralProject.originalSource, packageResult.mergedWif);
  assert.equal(structuralProject.structuralPreviousSource, local);
  assert.deepEqual(structuralProject.structuralPreviousPickChange, {kind: 'insertion', pick: 2});
  await ui.click('undo-adoption');
  assert.equal(await ui.download('download-current'), local);
  assert.equal(ui.get('undo-adoption').disabled, true);
});

test('three-way workbench maps a confirmed CAD deletion through project reopen and structural undo', async () => {
  const ui = createUI();
  const base = makeWif('Sequence deletion base', 4);
  const local = replaceWifPick(base, 0, [2]);
  const baseActions = parseWholeWif(base).treadling.map(pick => [...pick]);
  const returnedActions = baseActions.filter((_pick, row) => row !== 2);
  returnedActions[2] = [1];
  const returned = replacePickSequence(base, returnedActions);
  await ui.open('delete-local.wif', local);
  await ui.open('delete-return.wif', returned, 'handoff-file');
  await ui.open('delete-base.wif', base, 'handoff-merge-base-file');
  assert.equal(ui.get('handoff-merge-alignment').hidden, false);
  assert.match(ui.get('task-status').textContent, /少一梭/u);
  const selection = ui.get('handoff-merge-inserted-pick');
  assert.equal(Boolean(selection.disabled), false);
  selection.value = '2';
  await ui.dispatch('handoff-merge-inserted-pick', 'change');
  await ui.click('handoff-merge-align-confirm');
  await waitForUI(ui, () => !ui.get('handoff-merge-review').hidden);
  assert.match(ui.get('handoff-merge-summary').textContent, /删除梭：基线第 3 梭/u);
  await ui.click('handoff-merge-preview');
  await waitForUI(ui, () => !ui.get('handoff-merge-preview-results').hidden);
  const archive = await downloadAfterAsyncAction(ui, 'download-handoff-merge-package', true);
  const pkg = await handoffPackage.readThreeWayMergePackage(new Uint8Array(archive));
  assert.equal(pkg.record.formatVersion, 6);
  assert.deepEqual(pkg.record.alignment, {kind: 'one-returned-deletion', baseDeletedPick: 3,
    basePicks: 4, returnedPicks: 3});
  assert.equal(parseWholeWif(pkg.mergedWif).rows, 3);
  const receiver = createUI();
  await receiver.open('delete-local-receiver.wif', local);
  await receiver.open('delete-merge-receiver.zip', archive, 'open-handoff-merge-package-file');
  await waitForUI(receiver, () => receiver.get('candidate-panel').hidden === false);
  assert.match(receiver.get('candidate-summary').textContent, /已改/u);
  await receiver.click('accept-candidate');
  assert.equal(parseWholeWif(await receiver.download('download-current')).rows, 3, receiver.get('task-status').textContent);
  const receivedProject = JSON.parse(await receiver.download('download-project'));
  assert.equal(receivedProject.version, 10);
  assert.deepEqual(receivedProject.structuralPreviousPickChange, {kind: 'deletion', pick: 2});
  await receiver.click('undo-adoption');
  assert.equal(await receiver.download('download-current'), local);
  await ui.click('handoff-merge-adopt');
  assert.equal(parseWholeWif(await ui.download('download-current')).rows, 3);
  const record = JSON.parse(await ui.download('download-project'));
  assert.equal(record.version, 10);
  assert.deepEqual(record.structuralPreviousPickChange, {kind: 'deletion', pick: 2});
  const reopened = createUI();
  await reopened.open('structural-project.json', JSON.stringify(record));
  assert.equal(reopened.get('undo-adoption').disabled, false);
  await reopened.click('undo-adoption');
  assert.equal(await reopened.download('download-current'), local);
});

test('three-way workbench surfaces CAD-only and divergent non-action section changes', async () => {
  const ui = createUI();
  const base = makeWif('Section changes', 4);
  const local = base.replace('Threads=4\n[THREADING]', 'Threads=4 ; local spacing note\n[THREADING]')
    .replace('1=retain this source note', '1=local source note');
  const returned = base.replace('Source Program=Section changes', 'Source Program=CAD return')
    .replace('1=retain this source note', '1=CAD source note');
  await ui.open('section-local.wif', local);
  await ui.open('section-returned.wif', returned, 'handoff-file');
  await ui.open('section-base.wif', base, 'handoff-merge-base-file');
  await waitForUI(ui, () => !ui.get('handoff-merge-review').hidden);
  const sourceStatus = ui.get('handoff-merge-source-status').textContent;
  assert.match(sourceStatus, /CAD 独有 \[WIF\]/u);
  assert.match(sourceStatus, /双方不同 \[NOTES\]/u);
  assert.match(sourceStatus, /本机独有 \[WEFT\]/u);
  assert.match(sourceStatus, /不会隐式带入 CAD 文本/u);
  const notesLabel = ui.get('handoff-merge-sections').children.find(label => label.textContent.includes('[NOTES]'));
  assert.ok(notesLabel);
  assert.equal(notesLabel.children[0].checked, false);
  const notesPreview = ui.get('handoff-merge-sections').children.find(control => control.tagName === 'details');
  assert.ok(notesPreview);
  notesPreview.open = true;
  notesPreview.dispatch('toggle');
  assert.match(notesPreview.textContent, /本机当前稿/u);
  assert.match(notesPreview.textContent, /CAD 回导稿/u);
  assert.match(notesPreview.textContent, /1=local source note/u);
  assert.match(notesPreview.textContent, /1=CAD source note/u);
  notesLabel.children[0].checked = true;
  notesLabel.children[0].dispatch('change');
  assert.match(ui.get('handoff-merge-preview-status').textContent, /旧候选作废/u);
  await ui.click('handoff-merge-preview');
  await waitForUI(ui, () => !ui.get('handoff-merge-preview-results').hidden);
  const packageBytes = await downloadAfterAsyncAction(ui, 'download-handoff-merge-package', true);
  const packageResult = await handoffPackage.readThreeWayMergePackage(new Uint8Array(packageBytes));
  assert.equal(packageResult.mergedWif, local.replace('1=local source note', '1=CAD source note'));
  assert.equal(packageResult.record.formatVersion, 4);
  assert.deepEqual(packageResult.record.selectedReturnedSections, ['NOTES']);
  assert.deepEqual(packageResult.record.sourceSectionChanges, {localOnly: ['WEFT'], returnedOnly: ['WIF'],
    converged: [], divergent: ['NOTES']});
});

test('three-way workbench composes disjoint same-pick actions and records the exact merged selectors', async () => {
  const ui = createUI();
  const base = makeWif('Composed weave base', 4);
  const local = replaceWifPick(base, 0, [1, 2]);
  const returned = replaceWifPick(base, 0, []);
  const expected = replaceWifPick(local, 0, [2]);
  await ui.open('composed-local.wif', local);
  await ui.open('composed-return.wif', returned, 'handoff-file');
  await ui.open('composed-base.wif', base, 'handoff-merge-base-file');
  await waitForUI(ui, () => !ui.get('handoff-merge-review').hidden);
  assert.match(ui.get('handoff-merge-summary').textContent, /自动汇合 1/u);
  assert.match(ui.get('handoff-merge-conflict-rows').children[0].children[5].textContent, /自动汇合 踏板 \[2\]/u);
  await ui.click('handoff-merge-preview');
  await waitForUI(ui, () => !ui.get('handoff-merge-preview-results').hidden);
  assert.match(ui.get('handoff-merge-result-summary').textContent, /自动汇合独立动作差集 1 梭/u);
  const record = JSON.parse(await downloadAfterAsyncAction(ui, 'download-handoff-merge-record'));
  assert.equal(record.formatVersion, 4);
  assert.deepEqual(record.automaticallyComposedRows, [1]);
  assert.equal(record.classifications[0].kind, 'composed');
  assert.deepEqual(record.classifications[0].composedActions, [2]);
  const archive = await downloadAfterAsyncAction(ui, 'download-handoff-merge-package', true);
  assert.equal((await handoffPackage.readThreeWayMergePackage(new Uint8Array(archive))).mergedWif, expected);
  await ui.click('handoff-merge-adopt');
  assert.equal(await ui.download('download-current'), expected);
  await ui.click('undo-adoption');
  assert.equal(await ui.download('download-current'), local);
});

test('received three-way ZIP replays into an unadopted candidate and rejects a mismatched local branch', async () => {
  const base = makeWif('Received base', 4);
  const local = replaceWifPick(base, 0, [2]);
  const returned = replaceWifPick(base, 0, []);
  const merged = applyHandoffPickPatch(local, returned, [0]).source;
  const {record} = await threeWayRecord.createThreeWayMergeRecord({baseWif: base, localWif: local,
    returnedWif: returned, returnedConflictRows: [0]});
  const archive = await handoffPackage.createThreeWayMergePackage({baseWif: base, localWif: local,
    returnedWif: returned, recordText: JSON.stringify(record)});
  const ui = createUI();
  await ui.open('local-origin.wif', local);
  await ui.open('reviewed-merge.zip', archive, 'open-handoff-merge-package-file');
  await waitForUI(ui, () => !ui.get('candidate-panel').hidden);
  assert.equal(await ui.download('download-current'), local);
  assert.match(ui.get('candidate-details').textContent, /外部候选已由两份完整 WIF/u);
  assert.equal(ui.get('accept-candidate').disabled, false);
  await ui.click('accept-candidate');
  assert.equal(await ui.download('download-current'), merged);
  await ui.click('undo-adoption');
  assert.equal(await ui.download('download-current'), local);

  const mismatchedUi = createUI();
  const otherLocal = replaceWifPick(base, 2, [2]);
  await mismatchedUi.open('different-local.wif', otherLocal);
  await mismatchedUi.open('same-package.zip', archive, 'open-handoff-merge-package-file');
  await waitForUI(mismatchedUi, () => mismatchedUi.get('task-status').textContent.includes('本机分支字节不一致'));
  assert.equal(await mismatchedUi.download('download-current'), otherLocal);

  const protectedUi = createUI();
  await protectedUi.open('protected-local.wif', local);
  await protectedUi.click('lock-pick');
  await protectedUi.open('locked-candidate.zip', archive, 'open-handoff-merge-package-file');
  await waitForUI(protectedUi, () => protectedUi.get('task-status').textContent.includes('保护的第 1 梭'));
  assert.equal(protectedUi.get('candidate-panel').hidden, true);
  assert.equal(await protectedUi.download('download-current'), local);
});

test('three-way conflict retains local by default, invalidates stale preview and adopts an explicit CAD choice', async () => {
  const ui = createUI();
  const base = makeWif('Conflict weave base', 4);
  const local = replaceWifPick(base, 0, [2]);
  const returned = replaceWifPick(base, 0, []);
  await ui.open('conflicting-local.wif', local);
  await ui.open('conflicting-return.wif', returned, 'handoff-file');
  await ui.open('conflict-base.wif', base, 'handoff-merge-base-file');
  await waitForUI(ui, () => !ui.get('handoff-merge-review').hidden);
  assert.match(ui.get('handoff-merge-summary').textContent, /冲突 1/u);
  assert.equal(ui.get('handoff-merge-conflict-rows').children.length, 1);
  const conflictChoice = ui.get('handoff-merge-conflict-rows').children[0].children[5].children[0].children[0];
  assert.equal(conflictChoice.checked, false);
  await ui.click('handoff-merge-preview');
  await waitForUI(ui, () => !ui.get('handoff-merge-preview-results').hidden);
  assert.match(ui.get('handoff-merge-result-summary').textContent, /冲突保留本机 1 梭/u);
  const localDefault = await ui.download('download-current');
  assert.equal(localDefault, local);
  conflictChoice.checked = true;
  conflictChoice.dispatch('change');
  assert.equal(ui.get('handoff-merge-preview-results').hidden, true);
  assert.match(ui.get('handoff-merge-preview-status').textContent, /旧合并预览作废/u);
  await ui.click('handoff-merge-preview');
  await waitForUI(ui, () => !ui.get('handoff-merge-preview-results').hidden);
  assert.match(ui.get('handoff-merge-result-summary').textContent, /显式采用 CAD 冲突 1 梭/u);
  await ui.click('handoff-merge-adopt');
  const expected = applyHandoffPickPatch(local, returned, [0]).source;
  assert.equal(await ui.download('download-current'), expected);
});

test('three-way review pages independent changes even when there are no conflicts', async () => {
  const ui = createUI();
  const base = makeWif('Paged changes', 30);
  let local = base;
  for (let row = 0; row < 27; row += 1) local = replaceWifPick(local, row, [row % 2 ? 1 : 2]);
  await ui.open('local.wif', local);
  await ui.open('cad.wif', base, 'handoff-file');
  await ui.open('base.wif', base, 'handoff-merge-base-file');
  await waitForUI(ui, () => !ui.get('handoff-merge-review').hidden);
  assert.equal(ui.get('handoff-merge-next').disabled, false, ui.get('handoff-merge-page').textContent);
  assert.match(ui.get('handoff-merge-page').textContent, /1–24.*27 个改动梭 · 0 个冲突/u);
  await ui.click('handoff-merge-next');
  assert.match(ui.get('handoff-merge-page').textContent, /25–27.*27 个改动梭/u);
  assert.equal(ui.get('handoff-merge-next').disabled, true);
});

test('large color-change list pages complete same-crossing evidence by yarn direction', async () => {
  const ui = createUI();
  const size = 68;
  const current = makeWif('Paged colors', size)
    .replace('WARP=yes', 'WARP=yes\nCOLOR PALETTE=yes\nCOLOR TABLE=yes')
    .replace('[WARP]\nThreads=' + size, '[WARP]\nThreads=' + size + '\nColor=1')
    .replace('[WEFT]\nThreads=' + size, '[WEFT]\nThreads=' + size + '\nColor=1')
    + '[COLOR PALETTE]\nEntries=2\nRange=0,255\n[COLOR TABLE]\n1=12,34,56\n2=210,180,90\n';
  const returned = current.replace('[WARP]\nThreads=' + size + '\nColor=1',
    '[WARP]\nThreads=' + size + '\nColor=2');
  await ui.open('color-source.wif', current);
  await ui.open('color-return.wif', returned, 'handoff-file');
  assert.equal(ui.get('handoff-summary').dataset.match, 'true');
  assert.equal(ui.get('handoff-color-rows').children.length, 24);
  assert.ok(ui.get('handoff-color-page').textContent.includes('显示 1–24 / 68'));
  assert.equal(ui.get('handoff-color-next').disabled, false);
  await ui.click('handoff-color-next');
  assert.ok(ui.get('handoff-color-page').textContent.includes('显示 25–48 / 68'));
  ui.get('handoff-color-filter').value = 'unknown';
  await ui.dispatch('handoff-color-filter', 'change');
  assert.equal(ui.get('handoff-color-rows').children.length, 0);
  assert.match(ui.get('handoff-color-page').textContent, /此筛选没有记录/u);
  ui.get('handoff-color-filter').value = 'changed';
  await ui.dispatch('handoff-color-filter', 'change');
  assert.equal(ui.get('handoff-color-rows').children.length, 24);
  assert.match(ui.get('handoff-color-rows').children[0].children[0].textContent, /第 1 根经线/u);
  assert.equal(await ui.download('download-current'), current);
});

test('same-size CAD returns expose an exact same-coordinate two-grid preview without changing the adopted WIF', async () => {
  const ui = createUI();
  const source = makeWif('Read-only WIF comparison', 24);
  const returned = source.replace('[TREADLING]\n1=1', '[TREADLING]\n1=2');
  await ui.open('workshop.wif', source);
  await ui.open('cad-return.wif', returned, 'handoff-file');
  assert.equal(ui.get('handoff-visual').hidden, false);
  assert.equal(ui.get('adopt-handoff').disabled, false);
  assert.equal(await ui.download('download-current'), source);
  const change = ui.get('handoff-rows').children[0];
  assert.equal(change.lastElementChild.lastElementChild.textContent, '并排查看');
  const count = ui.downloads.length;
  change.lastElementChild.lastElementChild.click();
  assert.equal(ui.get('handoff-visual').hidden, false);
  assert.match(ui.get('handoff-visual-position').textContent, /梭 1–16，经线 1–16/u);
  assert.match(ui.get('handoff-current-grid').getAttribute('aria-label'), /琥珀框标出第 1 梭、第 1 根经线/u);
  assert.match(ui.get('handoff-returned-grid').getAttribute('aria-label'), /琥珀框标出第 1 梭、第 1 根经线/u);
  const current = ui.get('handoff-current-grid').context.drawCommands.slice(-257);
  const roundTrip = ui.get('handoff-returned-grid').context.drawCommands.slice(-257);
  assert.equal(current.filter(command => command.kind === 'fill').length, 256);
  assert.equal(roundTrip.filter(command => command.kind === 'fill').length, 256);
  assert.equal(current.filter(command => command.kind === 'stroke').length, 1);
  assert.equal(roundTrip.filter(command => command.kind === 'stroke').length, 1);
  assert.notDeepEqual(current.filter(command => command.kind === 'fill').map(command => command.color),
    roundTrip.filter(command => command.kind === 'fill').map(command => command.color));
  assert.equal(ui.downloads.length, count);
  assert.equal(await ui.download('download-current'), source);
  assert.equal(ui.beforeUnload().defaultPrevented, false);
});

test('selected CAD return picks are previewed before adoption without replacing unselected rows or current-file notes', async () => {
  const ui = createUI();
  const source = makeWif('Selective return', 24);
  const returned = source.replace('[TREADLING]\n1=1', '[TREADLING]\n1=2')
    .replace('1=keep the source text', '1=CAD note');
  await ui.open('selective-source.wif', source);
  await ui.open('cad-return.wif', returned, 'handoff-file');
  const checkbox = ui.get('handoff-rows').children[0].children[0].children[0];
  checkbox.checked = true;
  checkbox.dispatch('change');
  await ui.click('preview-handoff-picks');
  assert.equal(ui.get('workspace-content').dataset.view, 'compare');
  assert.equal(await ui.download('download-current'), source);
  assert.match(ui.get('candidate-details').textContent, /仅复制所选 CAD 回导梭/u);
  await ui.click('accept-candidate');
  const adopted = await ui.download('download-current');
  assert.equal(adopted, source.replace('[TREADLING]\n1=1', '[TREADLING]\n1=2'));
  assert.doesNotMatch(adopted, /CAD note/u);
  assert.equal(await ui.download('download-original'), source);
  assert.equal(ui.get('undo-adoption').disabled, false);
});

test('declared returned-WIF shaft normalization restores coordinates without editing the adopted draft', async () => {
  const ui = createUI();
  const source = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');
  const returned = exportOrderedShaftWif(source, [2, 1, 3, 4]).source;
  await ui.open('declared-current.wif', source);
  await ui.open('declared-return.wif', returned, 'handoff-file');
  assert.match(ui.get('handoff-summary').textContent, /全部交点按原坐标相同/u);
  assert.equal(ui.get('handoff-shaft-normalizer').hidden, false);
  assert.equal(ui.get('handoff-structure').children.find(item => /原编号穿综/u.test(item.textContent)).dataset.match, 'false');
  assert.match(ui.get('handoff-shaft-suggestion').textContent, /唯一综号对应/u);
  assert.equal(ui.get('handoff-shaft-order').value, '');
  assert.equal(ui.get('fill-handoff-shaft-order').disabled, false);
  ui.get('handoff-shaft-order').value = '2,2';
  await ui.click('normalize-handoff-shafts');
  assert.match(ui.get('task-status').textContent, /完整置换/u);
  assert.equal(await ui.download('download-current'), source);
  await ui.click('fill-handoff-shaft-order');
  assert.equal(ui.get('handoff-shaft-order').value, '2,1,3,4');
  assert.equal(ui.get('download-normalized-handoff').hidden, true);
  await ui.click('normalize-handoff-shafts');
  assert.match(ui.get('handoff-summary').textContent, /全部交点按原坐标相同/u);
  assert.equal(ui.get('handoff-structure').children.find(item => /原编号穿综/u.test(item.textContent)).dataset.match, 'true');
  assert.equal(ui.get('handoff-structure').children.find(item => /原编号系综/u.test(item.textContent)).dataset.match, 'true');
  assert.equal(ui.get('preview-handoff-picks').disabled, true);
  assert.equal(await ui.download('download-current'), source);
  assert.match(ui.get('task-status').textContent, /显式映射重排/u);
  assert.equal(ui.get('fill-handoff-shaft-order').hidden, true);
  const normalized = await ui.download('download-normalized-handoff');
  assert.match(normalized, /current-draft shaft-number order: 2,1,3,4/u);
  assert.match(await ui.download('download-handoff'), /回导归一副本（不是原始回导文件）/u);
  const record = await downloadAfterAsyncAction(ui, 'download-handoff-record');
  const reviewPackage = await downloadAfterAsyncAction(ui, 'download-handoff-review-package', true);
  const packageUi = createUI();
  await packageUi.open('handoff-review.zip', reviewPackage);
  await waitForUI(packageUi, () => !packageUi.get('task-status').textContent.includes('正在本机读取'));
  assert.match(packageUi.get('handoff-summary').textContent, /全部交点按原坐标相同/u, packageUi.get('task-status').textContent);
  assert.match(packageUi.get('handoff-record-status').textContent, /复核包中的 JSON/u);
  assert.equal(packageUi.get('handoff-shaft-normalizer').hidden, true);
  assert.equal(packageUi.get('download-normalized-handoff').hidden, true);
  const recipient = createUI();
  await recipient.open('declared-current.wif', source);
  await recipient.open('normalized-return.wif', normalized, 'handoff-file');
  await recipient.open('handoff-review.json', record, 'verify-handoff-record-file');
  for (let attempt = 0; attempt < 100 && !recipient.get('cancel-task').hidden; attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.match(recipient.get('handoff-record-status').textContent, /核对通过/u);
  await ui.click('normalize-handoff-shafts');
  assert.equal(await ui.download('download-normalized-handoff'), normalized);
  await ui.open('declared-return.wif', returned, 'handoff-file');
  assert.equal(ui.get('download-normalized-handoff').hidden, true);
  assert.equal(ui.get('handoff-structure').children.find(item => /原编号穿综/u.test(item.textContent)).dataset.match, 'false');
});

test('selective Pankratz return preserves unsaved settings, then persists and undoes across project reopen', async () => {
  const original = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');
  const model = parseWholeWif(original);
  const changedPicks = model.treadling.map(pick => [...pick]);
  changedPicks[0] = [1, 2];
  const returned = replaceTreadling(original, changedPicks);
  const ui = createUI();
  await ui.open('pankratz-herringbone.wif', original);
  ui.get('float-limit').value = 4;
  await ui.dispatch('float-limit', 'input');
  for (const id of ['warp-face-limit', 'warp-back-limit', 'weft-face-limit', 'weft-back-limit']) ui.get(id).value = '2';
  ui.get('handoff-use-profile').checked = true;
  await ui.open('pankratz-cad-return.wif', returned, 'handoff-file');
  const checkbox = ui.get('handoff-rows').children[0].children[0].children[0];
  checkbox.checked = true;
  checkbox.dispatch('change');
  await ui.click('preview-handoff-picks');
  assert.match(ui.get('candidate-summary').textContent, /改 12 格、剩余 0 段/u);
  assert.match(ui.get('candidate-summary').textContent, /四类上限另计：0 → 21 段超限/u);
  assert.equal(ui.get('candidate-profile').hidden, false);
  assert.equal(await ui.download('download-current'), original);
  assert.equal(await ui.download('download-candidate'), returned);
  const report = JSON.parse(await downloadAfterAsyncAction(ui, 'download-candidate-report'));
  assert.equal(report.version, 3);
  assert.deepEqual(report.scope.floatProfile, {warpFace: 2, warpBack: 2, weftFace: 2, weftBack: 2});
  assert.equal(report.comparison.floatProfile.before.violationCount, 0);
  assert.equal(report.comparison.floatProfile.after.violationCount, 21);
  assert.deepEqual(report.comparison.floatProfile.after.counts,
    {warpFace: 12, warpBack: 0, weftFace: 0, weftBack: 9});
  const sheet = await downloadAfterAsyncAction(ui, 'download-candidate-sheet');
  assert.match(sheet, /四类浮长上限复核/u);
  assert.match(sheet, /<td>超限 12 段/u);
  const archive = await downloadAfterAsyncAction(ui, 'download-candidate-package', true);
  const packageData = await candidatePackage.readCandidatePackage(archive);
  assert.equal(JSON.parse(packageData.reviewText).version, 3);
  assert.match(packageData.reviewHtml, /四类浮长上限复核/u);
  const tampered = JSON.parse(packageData.reviewText);
  tampered.comparison.floatProfile.after.counts.warpFace += 1;
  const falseEvidence = await candidatePackage.createCandidatePackage({...packageData,
    reviewText: JSON.stringify(tampered)});
  const protectedReceiver = createUI();
  const protectedSource = makeWif('Preserved after false profile', 8);
  await protectedReceiver.open('preserved.wif', protectedSource);
  await openPackage(protectedReceiver, 'false-four-class-candidate.zip', falseEvidence);
  assert.equal(await protectedReceiver.download('download-current'), protectedSource);
  assert.equal(protectedReceiver.get('candidate-panel').hidden, true);
  assert.match(protectedReceiver.get('task-status').textContent, /comparison\.floatProfile.*复算不一致/u);
  const recipient = createUI();
  await openPackage(recipient, 'pankratz-cad-review.zip', archive);
  assert.equal(recipient.get('candidate-panel').hidden, false);
  assert.match(recipient.get('candidate-summary').textContent, /四类上限另计：0 → 21 段超限/u);
  const reproduced = JSON.parse(await downloadAfterAsyncAction(recipient, 'download-candidate-report'));
  assert.deepEqual(reproduced.comparison.floatProfile, report.comparison.floatProfile);
  assert.equal(await recipient.download('download-current'), original);
  await ui.click('accept-candidate');
  assert.equal(ui.get('replace-panel').hidden, true);
  assert.equal(await ui.download('download-current'), returned);
  assert.equal(ui.get('float-limit').value, '4');
  const savedText = await ui.download('download-project');
  const savedProject = project.readFullProject(JSON.parse(savedText));
  assert.equal(savedProject.source, returned);
  assert.equal(savedProject.previousSource, original);

  const reopened = createUI();
  await reopened.open('pankratz-selected-project.json', savedText);
  assert.equal(await reopened.download('download-current'), returned);
  assert.equal(await reopened.download('download-original'), original);
  assert.equal(reopened.get('undo-adoption').disabled, false);
  await reopened.click('undo-adoption');
  assert.equal(await reopened.download('download-current'), original);
  assert.equal(reopened.get('undo-adoption').disabled, true);
});

test('shaft-position reading sheets apply only an explicit complete order, without editing the WIF or project', async () => {
  const ui = createUI();
  assert.equal(ui.get('sheet-shaft-order').disabled, true);
  const original = makeWif('Source physical positions are unknown', 6);
  await ui.open('positions.wif', original);
  const base = await ui.download('download-pick-sheet');
  await ui.click('sheet-order-reverse');
  assert.equal(ui.get('sheet-shaft-order').value, '2, 1');
  assert.match(ui.get('sheet-order-readout').textContent, /位置 1＝WIF 2；位置 2＝WIF 1/u);
  const mapped = await ui.download('download-pick-sheet');
  assert.notEqual(mapped, base);
  assert.match(mapped, /data-pick="1"[^>]*data-positions="2"/u);
  assert.match(mapped, /data-pick="2"[^>]*data-positions="1"/u);
  assert.equal(await ui.download('download-current'), original);
  assert.equal(ui.beforeUnload().defaultPrevented, false);
  assert.equal(JSON.parse(await ui.download('download-project')).shaftOrder, undefined);
  const count = ui.downloads.length;
  ui.get('sheet-shaft-order').value = '2,2';
  await ui.dispatch('sheet-shaft-order', 'input');
  await ui.click('download-pick-sheet');
  assert.equal(ui.downloads.length, count);
  assert.equal(ui.get('sheet-order-readout').dataset.valid, 'false');
  assert.match(ui.get('task-status').textContent, /完整置换/u);
  await ui.click('sheet-order-clear');
  assert.equal(await ui.download('download-pick-sheet'), base);
  await ui.click('sheet-order-reverse');
  await ui.open('same-positions.wif', original);
  assert.equal(ui.get('sheet-shaft-order').value, '');
  await ui.click('sheet-order-reverse');
  await adoptFirstPick(ui);
  assert.equal(ui.get('sheet-shaft-order').value, '');
  await ui.click('sheet-order-reverse');
  await ui.click('undo-adoption');
  assert.equal(ui.get('sheet-shaft-order').value, '');
});

test('declared physical order exports a separately remapped WIF while the adopted current draft stays byte-identical', async () => {
  const ui = createUI();
  const source = makeWif('Physical shaft-order WIF adaptation', 8);
  await ui.open('physical-order.wif', source);
  assert.equal(ui.get('export-shaft-order-wif').disabled, true);
  await ui.click('sheet-order-reverse');
  assert.equal(ui.get('export-shaft-order-wif').disabled, false);
  await ui.click('export-shaft-order-wif');
  assert.match(ui.get('task-status').textContent, /目标 CAD 顺序和实际综位仍须自行核对/u);
  const output = await ui.downloads.at(-1).blob.text();
  const before = parseWholeWif(source);
  const after = parseWholeWif(output);
  assert.deepEqual(after.threading, before.threading.map(shaft => before.shafts + 1 - shaft));
  assert.deepEqual(after.effectiveLiftplan, before.effectiveLiftplan.map(pick => pick
    .map(shaft => before.shafts + 1 - shaft).sort((left, right) => left - right)));
  assert.deepEqual(after.cells, before.cells);
  assert.match(output, /Source WIF shaft order: 2,1/u);
  assert.equal(await ui.download('download-current'), source);
  assert.equal(ui.beforeUnload().defaultPrevented, false);
  const count = ui.downloads.length;
  ui.get('sheet-shaft-order').value = '8,8,6,5,4,3,2,1';
  await ui.dispatch('sheet-shaft-order', 'input');
  assert.equal(ui.get('export-shaft-order-wif').disabled, true);
  assert.equal(ui.downloads.length, count);
});

test('different-size handoff scans remain exportable but cannot be adopted as a coordinate-aligned draft', async () => {
  const ui = createUI();
  await ui.open('base.wif', makeWif('Base'));
  await ui.open('wider.wif', makeWif('Wider', 20), 'handoff-file');
  assert.match(ui.get('handoff-summary').textContent, /尺寸不同/u);
  assert.equal(ui.get('adopt-handoff').disabled, true);
  assert.equal(ui.get('download-handoff').disabled, false);
  assert.equal(await ui.download('download-current'), makeWif('Base'));
});

test('adopted four-class repair carries its limits through CAD review rescan and package reopening', async () => {
  const sender = createUI();
  await sender.open('pankratz.wif', openSampleWif);
  for (const [id, value] of [['warp-face-limit', 1], ['warp-back-limit', 2],
    ['weft-face-limit', 2], ['weft-back-limit', 2]]) sender.get(id).value = String(value);
  await sender.click('solve-sequence-profile');
  await sender.click('accept-candidate');
  const adopted = await sender.download('download-current');
  assert.notEqual(adopted, openSampleWif);
  assert.equal(sender.get('handoff-use-profile').checked, true);
  await sender.open('simulated-return.wif', openSampleWif, 'handoff-file');
  assert.match(sender.get('handoff-profile-verdict').textContent, /当前稿 全部达标 → 回导稿 [1-9][0-9]* 段超限/u);
  assert.equal(sender.get('handoff-float-rows').children.at(-1).textContent, '达到本次 F 上限是是');
  assert.match(sender.get('handoff-profile-rows').children[0].textContent, /首段起点：第 [1-9]/u);
  sender.get('handoff-use-profile').checked = false;
  await sender.dispatch('handoff-use-profile', 'change');
  assert.equal(sender.get('handoff-rescan').hidden, false);
  assert.match(sender.get('handoff-profile-settings').textContent, /上次实际判据/u);
  await sender.click('handoff-rescan');
  assert.equal(sender.get('handoff-profile-result').hidden, true);
  sender.get('handoff-use-profile').checked = true;
  await sender.dispatch('handoff-use-profile', 'change');
  await sender.click('handoff-rescan');
  const archive = await downloadAfterAsyncAction(sender, 'download-handoff-review-package', true);
  const receiver = createUI();
  await receiver.open('review.zip', archive);
  await waitForUI(receiver, () => !receiver.get('handoff-profile-result').hidden);
  assert.equal(receiver.get('workspace-content').dataset.view, 'deliver');
  assert.equal(receiver.get('handoff-use-profile').checked, true);
  assert.equal(receiver.get('handoff-profile-verdict').textContent, sender.get('handoff-profile-verdict').textContent);
  assert.equal(await receiver.download('download-current'), adopted);
});

test('the CAD review threshold witness jumps to its paired local grid without changing the source', async () => {
  const ui = createUI();
  await ui.open('pankratz.wif', openSampleWif);
  for (const [id, value] of [['warp-face-limit', 1], ['warp-back-limit', 2],
    ['weft-face-limit', 2], ['weft-back-limit', 2]]) ui.get(id).value = String(value);
  await ui.click('workspace-repair');
  await ui.click('solve-sequence-profile');
  await ui.click('accept-candidate');
  const repaired = await ui.download('download-current');
  await ui.open('returned.wif', openSampleWif, 'handoff-file');
  const locate = ui.get('handoff-profile-rows').children.flatMap(row => row.children)
    .flatMap(cell => cell.children).find(element => element.textContent === '定位首段');
  assert.ok(locate);
  assert.match(locate.getAttribute('aria-label'), /回导稿经面/u);
  locate.click();
  assert.equal(ui.get('workspace-content').dataset.view, 'deliver');
  assert.equal(ui.get('handoff-visual').hidden, false);
  assert.match(ui.get('handoff-visual-position').textContent, /标记第 4 梭、第 1 根经线（回导稿经面首段起点）/u);
  assert.match(ui.get('handoff-current-grid').getAttribute('aria-label'), /琥珀框标出第 4 梭、第 1 根经线/u);
  assert.match(ui.get('handoff-returned-grid').getAttribute('aria-label'), /第 4 梭、第 1 根经线/u);
  assert.equal(await ui.download('download-current'), repaired);
});

test('reversed CAD drawdown gets a read-only orientation clue without making transformed adoption possible', async () => {
  const ui = createUI();
  const source = makeWif('Orientation warning', 24);
  const reversed = source.replace(/(\[TREADLING\]\n)([\s\S]*?)(\n\[NOTES\])/u,
    (_match, header, body, ending) => header + body.split('\n').reverse()
      .map((line, index) => (index + 1) + '=' + line.slice(line.indexOf('=') + 1)).join('\n') + ending);
  await ui.open('orientation-source.wif', source);
  await ui.open('orientation-return.wif', reversed, 'handoff-file');
  assert.match(ui.get('handoff-summary').textContent, /576 个交点不同/u);
  assert.equal(ui.get('handoff-orientation').textContent.includes('最低 0 / 576 个不同交点'), true);
  assert.equal(ui.get('handoff-orientation-rows').children.length, 8);
  assert.equal(ui.get('handoff-orientation-rows').children[1].textContent, '回导梭序倒置0');
  assert.match(ui.get('handoff-orientation').textContent, /不改变原坐标核对或采用条件/u);
  assert.equal(ui.get('adopt-handoff').disabled, false);
  await ui.click('adopt-handoff');
  assert.equal(ui.get('handoff-results').hidden, true);
  assert.equal(ui.get('handoff-orientation').textContent, '');
  assert.equal(ui.get('handoff-orientation-rows').children.length, 0);
});

test('adopting a reviewed WIF asks to preserve existing unsaved work before replacing anything', async () => {
  const ui = createUI();
  const source = makeWif('Unexported original');
  const returned = source.replace('[TREADLING]\n1=1', '[TREADLING]\n1=2');
  await ui.open('base.wif', source);
  await adoptFirstPick(ui);
  await ui.click('lock-pick');
  await ui.open('returned.wif', returned, 'handoff-file');
  await ui.click('adopt-handoff');
  assert.equal(ui.get('replace-panel').hidden, false);
  assert.equal(ui.get('source-name').textContent, 'base.wif');
  await ui.click('replace-cancel');
  assert.equal(ui.get('replace-panel').hidden, true);
  assert.equal(ui.get('lock-pick').getAttribute('aria-pressed'), 'true');
  assert.match(ui.get('source-meta').textContent, /当前为已编辑稿/u);
  assert.equal(await ui.download('download-current'), source.replace('[TREADLING]\n1=1', '[TREADLING]\n1=2'));
  await ui.click('adopt-handoff');
  assert.equal(ui.get('replace-panel').hidden, false);
  await ui.click('replace-save');
  assert.equal(ui.get('replace-panel').hidden, false);
  await ui.click('replace-confirm');
  assert.equal(await ui.download('download-current'), returned);
  assert.equal(await ui.download('download-original'), source);
  assert.equal(ui.get('lock-pick').getAttribute('aria-pressed'), 'true');
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  const saved = JSON.parse(await ui.download('download-project'));
  assert.equal(saved.source, returned);
  assert.equal(saved.originalSource, source);
  assert.equal(ui.beforeUnload().defaultPrevented, false);
});

test('canceling a validated replacement preserves adopted WIF, original, protection and working undo until explicit confirmation', async () => {
  const ui = createUI();
  const original = makeWif('Draft A');
  const replacement = makeWif('Draft B', 20);
  const edited = original.replace('[TREADLING]\n1=1', '[TREADLING]\n1=2');
  await ui.open('draft-a.wif', original);
  await adoptFirstPick(ui);
  await ui.click('lock-pick');
  assert.equal(await ui.download('download-current'), edited);
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  await ui.open('draft-b.wif', replacement);
  assert.equal(ui.get('replace-panel').hidden, false);
  assert.equal(ui.get('source-name').textContent, 'draft-a.wif');
  await ui.click('replace-cancel');
  assert.equal(ui.get('replace-panel').hidden, true);
  assert.equal(ui.get('source-name').textContent, 'draft-a.wif');
  assert.equal(ui.get('lock-pick').getAttribute('aria-pressed'), 'true');
  assert.equal(ui.get('undo-adoption').disabled, false);
  assert.equal(await ui.download('download-current'), edited);
  assert.equal(await ui.download('download-original'), original);
  await ui.click('undo-adoption');
  assert.match(ui.get('task-status').textContent, /撤销会改变 24 个已保护梭交点/u);
  assert.equal(await ui.download('download-current'), edited);
  ui.get('locked-picks').children[0].click();
  await ui.click('lock-pick');
  await ui.click('undo-adoption');
  assert.equal(await ui.download('download-current'), original);
  assert.equal(ui.get('lock-pick').getAttribute('aria-pressed'), 'false');
  await ui.open('draft-b.wif', replacement);
  assert.equal(ui.get('replace-panel').hidden, false);
  await ui.click('replace-confirm');
  assert.equal(ui.get('replace-panel').hidden, true);
  assert.equal(ui.get('source-name').textContent, 'draft-b.wif');
  assert.equal(ui.get('undo-adoption').disabled, true);
  assert.equal(ui.get('locked-picks').children.length, 0);
  assert.equal(await ui.download('download-current'), replacement);
  assert.equal(await ui.download('download-original'), replacement);
  assert.equal(ui.beforeUnload().defaultPrevented, false);
});

test('cancelled project downloads keep leave and replacement protection until the exact file is confirmed', async () => {
  const ui = createUI();
  const original = makeWif('Draft A');
  const replacement = makeWif('Draft B');
  await ui.open('draft-a.wif', original);
  await adoptFirstPick(ui);
  await ui.click('lock-pick');
  const notConfirmed = JSON.parse(await ui.downloadUnconfirmed('download-project'));
  assert.equal(notConfirmed.lockedPicks.length, 1);
  assert.equal(ui.get('project-export-confirmation').hidden, false);
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  await ui.open('draft-b.wif', replacement);
  assert.equal(ui.get('replace-panel').hidden, false);
  assert.equal(ui.get('source-name').textContent, 'draft-a.wif');
  await ui.click('replace-cancel');
  await ui.click('dismiss-project-export');
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  assert.equal(ui.get('project-export-confirmation').hidden, true);
  await ui.open('draft-b.wif', replacement);
  assert.equal(ui.get('replace-panel').hidden, false);
  assert.equal(ui.get('replace-save').disabled, false, ui.get('task-status').textContent + ' / ' + ui.get('replace-details').textContent);
  const saved = JSON.parse(await ui.downloadUnconfirmed('replace-save'));
  assert.equal(saved.format, 'everday-full-weave');
  assert.equal(ui.get('replace-panel').hidden, false);
  assert.equal(ui.get('source-name').textContent, 'draft-a.wif');
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  await ui.click('confirm-project-export');
  assert.equal(ui.get('replace-panel').hidden, true);
  assert.equal(ui.get('source-name').textContent, 'draft-b.wif');
  assert.equal(ui.beforeUnload().defaultPrevented, false);
  ui.get('float-limit').value = '4';
  await ui.dispatch('float-limit', 'input');
  const archive = await downloadAfterAsyncAction(ui, 'download-project-package', true, false);
  assert.equal((await fullPackage.readFullProjectPackage(archive)).projectText.includes('"limit": 4'), true);
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  await ui.click('confirm-project-export');
  assert.equal(ui.beforeUnload().defaultPrevented, false);
});

test('save-before-replace waits for explicit file confirmation before applying the pending source', async () => {
  const ui = createUI();
  const original = makeWif('Draft A');
  const replacement = makeWif('Draft B');
  await ui.open('draft-a.wif', original);
  await adoptFirstPick(ui);
  await ui.click('lock-pick');
  ui.get('float-limit').value = '4';
  await ui.dispatch('float-limit', 'input');
  await ui.open('draft-b.wif', replacement);
  assert.equal(ui.get('replace-panel').hidden, false);
  const saved = JSON.parse(await ui.downloadUnconfirmed('replace-save'));
  assert.equal(saved.format, 'everday-full-weave');
  assert.equal(saved.version, 5);
  assert.equal(saved.source, original.replace('[TREADLING]\n1=1', '[TREADLING]\n1=2'));
  assert.equal(saved.originalSource, original);
  assert.deepEqual(saved.lockedPicks, [0]);
  assert.equal(saved.limit, 4);
  assert.equal(ui.downloads.at(-1).name, 'draft-a-project.json');
  assert.equal(ui.get('replace-panel').hidden, false);
  assert.equal(ui.get('source-name').textContent, 'draft-a.wif');
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  await ui.click('confirm-project-export');
  assert.equal(ui.get('replace-panel').hidden, true);
  assert.equal(ui.get('source-name').textContent, 'draft-b.wif');
  assert.equal(ui.beforeUnload().defaultPrevented, false);
  assert.equal(await ui.download('download-current'), replacement);
});

test('failed WIF and project imports never offer replacement or discard unexported work', async () => {
  const ui = createUI();
  const original = makeWif('Draft A');
  await ui.open('draft-a.wif', original);
  await adoptFirstPick(ui);
  await ui.click('lock-pick');
  for (const [name, text] of [['invalid.wif', original.replace('Version=1.1', 'Version=1.2')],
    ['invalid.json', '{'], ['invalid-project.json', JSON.stringify({format: 'everday-full-weave', version: 2})]]) {
    await ui.open(name, text);
    assert.equal(ui.get('task-status').dataset.tone, 'error');
    assert.equal(ui.get('replace-panel').hidden, true);
    assert.equal(ui.get('source-name').textContent, 'draft-a.wif');
    assert.equal(ui.get('lock-pick').getAttribute('aria-pressed'), 'true');
    assert.equal(ui.get('undo-adoption').disabled, false);
  }
  assert.equal(await ui.download('download-current'), original.replace('[TREADLING]\n1=1', '[TREADLING]\n1=2'));
  assert.equal(await ui.download('download-original'), original);
  assert.equal(ui.beforeUnload().defaultPrevented, true);
});

test('numeric location and shifted arrows synchronize both two-dimensional candidate views', async () => {
  const ui = createUI();
  await ui.open('draft-a.wif', makeWif('Draft A'));
  ui.get('pick-treadles').value = '2';
  await ui.click('preview-pick');
  assert.equal(ui.get('detail-candidate-panel').hidden, false);
  ui.get('detail-row').value = '5';
  ui.get('detail-column').value = '6';
  await ui.dispatch('detail-locate', 'submit');
  const assertLocation = (row, column) => {
    assert.equal(ui.get('detail-row').value, String(row));
    assert.equal(ui.get('detail-column').value, String(column));
    for (const id of ['detail-current', 'detail-candidate']) {
      assert.ok(ui.get(id).getAttribute('aria-label').includes('选中第 ' + row + ' 梭、第 ' + column + ' 根经线'));
    }
    assert.ok(ui.get('selection-readout').textContent.startsWith('第 ' + row + ' 梭 · 第 ' + column + ' 根经线'));
  };
  assertLocation(5, 6);
  await ui.dispatch('detail-current', 'keydown', {key: 'ArrowRight', shiftKey: true});
  assertLocation(5, 14);
  await ui.dispatch('detail-candidate', 'keydown', {key: 'ArrowDown', shiftKey: true});
  assertLocation(13, 14);
  assert.equal(ui.beforeUnload().defaultPrevented, false);
});

test('source colours render the selected face without changing the WIF, score or project-export state', async () => {
  const ui = createUI();
  const source = makeWif('Coloured source', 6)
    .replace('NOTES=yes', 'NOTES=yes\nCOLOR PALETTE=yes\nCOLOR TABLE=yes')
    .replace('[WARP]\nThreads=6', '[WARP]\nThreads=6\nColor=1')
    .replace('[WEFT]\nThreads=6', '[WEFT]\nThreads=6\nColor=2')
    + '[COLOR PALETTE]\nEntries=2\nRange=0,255\n[COLOR TABLE]\n1=3,33,63\n2=233,203,173\n';
  await ui.open('colour.wif', source);
  ui.get('detail-overlays').checked = false;
  await ui.dispatch('detail-overlays', 'change');
  assert.equal(ui.get('color-mode').value, 'source');
  assert.equal(ui.get('warp-color-value').textContent, '#03213f');
  assert.equal(ui.get('weft-color-value').textContent, '#e9cbad');
  assert.deepEqual([...ui.rasters.at(-1).slice(0, 8)], [3, 33, 63, 255, 233, 203, 173, 255]);
  const diagnostic = ui.get('violation-count').textContent;
  await ui.click('face-back');
  assert.deepEqual([...ui.rasters.at(-1).slice(0, 8)], [233, 203, 173, 255, 3, 33, 63, 255]);
  ui.get('color-mode').value = 'structure';
  await ui.dispatch('color-mode', 'change');
  assert.equal(ui.get('color-readout').hidden, true);
  assert.deepEqual([...ui.rasters.at(-1).slice(0, 8)], [241, 235, 220, 255, 40, 73, 106, 255]);
  assert.equal(ui.get('violation-count').textContent, diagnostic);
  assert.equal(ui.beforeUnload().defaultPrevented, false);
  assert.equal(await ui.download('download-current'), source);
});

test('multi-shaft source context survives manual adoption, protection and project reopening', async () => {
  const ui = createUI();
  const original = makeWif('Multi-shaft source', 6).replace('[THREADING]\n1=1', '[THREADING]\n1=2,1');
  const edited = original.replace('[TREADLING]\n1=1', '[TREADLING]\n1=2');
  await ui.open('multi.wif', original);
  assert.match(ui.get('source-parse-status').textContent, /穿入多片综/u);
  assert.equal(ui.get('source-parse-status').hidden, false);
  assert.match(ui.get('selection-readout').textContent, /来源综号 2 \+ 1/u);
  ui.get('pick-treadles').value = '2';
  await ui.click('preview-pick');
  assert.match(ui.get('detail-readout').textContent, /当前经上.*候选经上/u);
  await ui.click('accept-candidate');
  assert.equal(ui.get('workspace-content').dataset.view, 'deliver');
  await ui.click('workspace-inspect');
  await ui.click('lock-pick');
  const saved = await ui.download('download-project');
  const reopened = createUI();
  await reopened.open('multi-project.json', saved);
  assert.match(reopened.get('selection-readout').textContent, /来源综号 2 \+ 1/u);
  assert.equal(reopened.get('lock-pick').getAttribute('aria-pressed'), 'true');
  assert.equal(await reopened.download('download-original'), original);
  assert.equal(await reopened.download('download-current'), edited);
  assert.equal(reopened.beforeUnload().defaultPrevented, false);
});

test('number keys stage treadle and shaft selections without changing the adopted draft', async () => {
  const ui = createUI();
  await ui.open('pankratz-herringbone.wif', openSampleWif);
  const group = ui.get('pick-action-keys');
  const [first, second, third] = group.children;
  assert.equal(group.hidden, false);
  assert.equal(first.getAttribute('aria-label'), '踏板 1');
  assert.equal(first.getAttribute('aria-pressed'), 'true');
  const input = ui.get('pick-treadles');
  input.value = '1，3'; await ui.dispatch('pick-treadles', 'input');
  assert.equal(third.getAttribute('aria-pressed'), 'true');
  third.click(); second.click();
  assert.equal(input.value, '1,2');
  assert.equal(second.getAttribute('aria-pressed'), 'true');
  assert.equal(ui.get('candidate-panel').hidden, true);
  assert.equal(await ui.download('download-current'), openSampleWif);
  await ui.click('preview-pick');
  const candidate = await ui.download('download-candidate');
  assert.equal(candidate, replaceWifPick(openSampleWif, 0, [1, 2]));
  assert.equal(await ui.download('download-current'), openSampleWif);
  await ui.click('lock-pick');
  assert.equal(second.disabled, true);
  const lockedAction = input.value;
  second.click();
  assert.equal(input.value, lockedAction);
  assert.equal(ui.get('preview-pick').disabled, true);

  const lifting = createUI();
  await lifting.open('table-loom.wif', makeLiftplanWif());
  const [shaft] = lifting.get('pick-action-keys').children;
  assert.equal(shaft.getAttribute('aria-label'), '综片 1');
  shaft.click();
  assert.equal(lifting.get('pick-treadles').value, '');
  assert.equal(shaft.getAttribute('aria-pressed'), 'false');
});

test('long threading and liftplan lists stay compact without losing editable source numbers', async () => {
  const ui = createUI();
  const threading = [64, 13, 61, 8, 58, 5, 55, 2, 52];
  const longPick = Array.from({length: 64}, (_unused, index) => (index * 17) % 64 + 1);
  const source = makeLiftplanWif('Long action lists', 4)
    .replace('Shafts=2', 'Shafts=64')
    .replace('[THREADING]\n1=1\n2=2', '[THREADING]\n1=' + threading.join(',') + '\n2=64')
    .replace('[LIFTPLAN]\n1=1\n2=1', '[LIFTPLAN]\n1=' + longPick.join(',') + '\n2=7,3');
  await ui.open('long-actions.wif', source);

  const selection = ui.get('selection-readout');
  const context = ui.get('pick-edit-context');
  const details = ui.get('selection-number-details');
  const values = ui.get('selection-number-values');
  const actionInput = ui.get('pick-treadles');
  const select = async (row, column) => {
    ui.get('detail-row').value = String(row);
    ui.get('detail-column').value = String(column);
    await ui.dispatch('detail-locate', 'submit');
  };

  assert.match(selection.textContent, /共 9 个/u);
  assert.match(selection.textContent, /共 64 个/u);
  assert.match(context.textContent, /共 64 个/u);
  assert.ok(!selection.textContent.includes(threading.join(' + ')));
  assert.ok(!selection.textContent.includes(longPick.join(' + ')));
  assert.ok(!context.textContent.includes(longPick.join(' + ')));
  assert.equal(details.tagName, 'details');
  assert.equal(details.hidden, false);
  assert.ok(values.textContent.includes(threading.join(' + ')));
  assert.ok(values.textContent.includes(longPick.join(' + ')));
  assert.equal(actionInput.value, longPick.join(','));
  assert.equal(ui.get('pick-action-keys').hidden, true);

  await select(2, 1);
  assert.equal(details.hidden, false, 'long threading alone should expose the disclosure');
  await select(1, 2);
  assert.equal(details.hidden, false, 'long liftplan alone should expose the disclosure');
  assert.equal(actionInput.value, longPick.join(','));

  const editedPick = longPick.filter(shaft => shaft !== 64).join(',');
  actionInput.value = editedPick;
  await ui.click('preview-pick');
  assert.equal(ui.get('detail-candidate-panel').hidden, false, ui.get('task-status').textContent);
  const candidateRows = ui.get('candidate-changes').children;
  const candidateAction = candidateRows.flatMap(row => row.children).find(cell => cell.children.some(child => child.tagName === 'details'));
  assert.ok(candidateAction);
  assert.match(candidateAction.textContent, /核对完整编号/u);
  assert.ok(candidateAction.textContent.includes(longPick.join(' + ')));
  assert.ok(candidateAction.textContent.includes(editedPick.split(',').join(' + ')));
  assert.equal(await ui.download('download-candidate'),
    source.replace('[LIFTPLAN]\n1=' + longPick.join(','), '[LIFTPLAN]\n1=' + editedPick));

  await select(2, 2);
  assert.match(selection.textContent, /来源综号 64；受动综片 7 \+ 3/u);
  assert.match(context.textContent, /当前受动综片 7 \+ 3/u);
  assert.equal(actionInput.value, '7,3');
  assert.equal(details.hidden, true);
});

test('opens and round-trips partially completed WIF action rows without mistaking them for completed weaving', async () => {
  const ui = createUI();
  const zeroActions = makeWif('Partial draft', 6)
    .replace('[TIEUP]\n1=1\n2=2', '[TIEUP]\n1=1\n2=0')
    .replace('[TREADLING]\n1=1', '[TREADLING]\n1=0');
  const source = withConsistentLiftplan(zeroActions)
    .replace('[TIEUP]\n1=1\n2=0', '[TIEUP]\n1=1\n2=')
    .replace('[TREADLING]\n1=0', '[TREADLING]\n1=')
    .replace('[LIFTPLAN]\n1=0', '[LIFTPLAN]\n1=');
  await ui.open('partial-draft.wif', source);
  assert.equal(ui.get('source-parse-status').hidden, false);
  assert.equal(ui.get('normalize-empty-actions').disabled, false);
  assert.match(ui.get('source-parse-status').textContent, /可能来自未完成的织稿/u);
  assert.match(ui.get('source-parse-status').textContent, /\[TIEUP\] 1 个显式空行/u);
  assert.match(ui.get('source-parse-status').textContent, /\[TIEUP\].*编号 2/u);
  assert.match(ui.get('source-parse-status').textContent, /空系综踏板 2 被第 2 梭、第 4 梭、第 6 梭引用/u);
  assert.match(ui.get('source-parse-status').textContent, /\[TREADLING\] 1 个显式空行/u);
  assert.match(ui.get('source-parse-status').textContent, /\[LIFTPLAN\] 1 个显式空行/u);
  assert.equal(await ui.download('download-current'), source);
  const interoperable = await ui.download('normalize-empty-actions');
  assert.notEqual(interoperable, source);
  assert.equal(parseWholeWif(interoperable).cells.join(''), parseWholeWif(source).cells.join(''));
  assert.match(interoperable, /\[TIEUP\][\s\S]*?2=0/u);
  assert.match(interoperable, /\[TREADLING\][\s\S]*?1=0/u);
  assert.match(interoperable, /\[LIFTPLAN\][\s\S]*?1=0/u);
  const normalizationReport = JSON.parse(await downloadAfterAsyncAction(ui, 'download-action-normalization-report'));
  assert.equal(normalizationReport.format, 'everone-floatkeeper-action-normalization');
  assert.deepEqual(normalizationReport.sections.TIEUP.zeroedRows, [2]);
  assert.equal(normalizationReport.semantic.unchanged, true);
  assert.equal(typeof normalizationReport.sourceWifSha256, 'string');
  assert.equal(typeof normalizationReport.normalizedWifSha256, 'string');
  assert.doesNotMatch(JSON.stringify(normalizationReport), /\[WIF\]|Version=1\.1/u);
  assert.equal(ui.get('source-name').textContent, 'partial-draft.wif');
  assert.equal(await ui.download('download-current'), source);
});

test('a collaborator can independently replay the action-normalization record with two WIFs', async () => {
  const ui = createUI();
  const complete = makeWif('Normalization replay', 6);
  const source = complete.replace('[TIEUP]\n1=1\n2=2', '[TIEUP]\n1=1');
  const normalized = normalizeExplicitEmptyActions(source);
  const record = await actionNormalizationRecord.createActionNormalizationRecord({sourceWif: source, normalizedWif: normalized});
  await ui.open('actual-project.wif', complete);
  const currentBefore = await ui.download('download-current');
  await ui.open('source.wif', source, 'action-normalization-source-file');
  await ui.open('normalized.wif', normalized, 'action-normalization-output-file');
  await ui.open('normalization.json', JSON.stringify(record), 'action-normalization-record-file');
  assert.equal(ui.get('verify-action-normalization').disabled, false);
  await ui.click('verify-action-normalization');
  await waitForUI(ui, () => ui.get('action-normalization-verify-status').textContent.includes('复核通过'));
  assert.match(ui.get('action-normalization-verify-status').textContent, /重新解析后交点与全部动作表示保持一致/u);
  assert.equal(await ui.download('download-current'), currentBefore);

  await ui.open('wrong-normalized.wif', source, 'action-normalization-output-file');
  await ui.click('verify-action-normalization');
  await waitForUI(ui, () => ui.get('action-normalization-verify-status').textContent.includes('复核未通过'));
  assert.match(ui.get('action-normalization-verify-status').textContent, /没有采用文件或更改当前工程/u);
  assert.equal(await ui.download('download-current'), currentBefore);

  const archive = await actionNormalizationRecord.createActionNormalizationPackage({sourceWif: source, normalizedWif: normalized});
  await ui.open('normalization.zip', archive, 'action-normalization-package-file');
  await waitForUI(ui, () => ui.get('action-normalization-verify-status').textContent.includes('ZIP 复核通过'));
  assert.match(ui.get('action-normalization-verify-status').textContent, /manifest、三份文件指纹/u);
  assert.equal(await ui.download('download-current'), currentBefore);
});

test('explicitly fills a referenced empty tie-up, previews all downstream picks and adopts a synchronized WIF', async () => {
  const ui = createUI();
  const source = withConsistentLiftplan(makeWif('Incomplete tie-up', 6)
    .replace('[TIEUP]\n1=1\n2=2', '[TIEUP]\n1=1\n2='));
  await ui.open('incomplete-tieup.wif', source);
  assert.equal(ui.get('tieup-repair').hidden, false);
  assert.equal(ui.get('tieup-empty-treadle').value, '2');
  assert.match(ui.get('tieup-edit-impact').textContent, /第 2 梭、第 4 梭、第 6 梭/u);
  ui.get('tieup-edit-shafts').value = '1';
  await ui.click('preview-tieup-edit');
  assert.match(ui.get('candidate-summary').textContent, /已改 3 梭/u);
  assert.match(ui.get('tieup-change-summary').textContent, /踏板 2：空系综 → 综片 1/u);
  assert.match(ui.get('current-action-heading').textContent, /原受动综片/u);
  assert.equal(ui.get('download-candidate-report').disabled, false);
  assert.equal(ui.get('download-candidate-package').disabled, false);
  const tieupReport = JSON.parse(await downloadAfterAsyncAction(ui, 'download-candidate-report'));
  assert.equal(tieupReport.version, 2);
  assert.deepEqual(tieupReport.actions, []);
  assert.deepEqual(tieupReport.tieupChanges, [{treadle: 2, before: [], after: [1]}]);
  const tieupPackage = await candidatePackage.readCandidatePackage(await downloadAfterAsyncAction(ui, 'download-candidate-package', true));
  assert.match(tieupPackage.reviewText, /tieupChanges/u);
  assert.equal(await ui.download('download-current'), source);
  const candidateSource = await ui.download('download-candidate');
  const candidate = parseWholeWif(candidateSource);
  assert.deepEqual(candidate.tieup[1], [1]);
  assert.deepEqual(candidate.liftplan, candidate.effectiveLiftplan);
  assert.deepEqual(ui.get('source-parse-status').hidden, false);
  await ui.click('accept-candidate');
  assert.deepEqual(parseWholeWif(await ui.download('download-current')).tieup[1], [1]);
  assert.equal(await ui.download('download-original'), source);
  assert.equal(ui.get('tieup-repair').hidden, true);
});

test('full-WIF private CAD sections remain byte-preserved with a visible opaque-data warning', async () => {
  const ui = createUI();
  const privateRaw = '[PRIVATE WEAVER_X CAD CACHE]\nDraftState=source-only\n';
  const source = makeWif('Private-section source', 6) + privateRaw;
  await ui.open('private-section.wif', source);
  assert.equal(ui.get('source-private-status').hidden, false);
  assert.match(ui.get('source-private-status').textContent, /不解释或同步/u);
  ui.get('pick-treadles').value = '2';
  await ui.click('preview-pick');
  await ui.click('accept-candidate');
  assert.ok((await ui.download('download-current')).includes(privateRaw));
  assert.match(ui.get('source-private-status').textContent, /目标 CAD 检查/u);
});

test('shows a compatibility warning for real-style WIFs that omit all action CONTENTS flags', async () => {
  const ui = createUI();
  const source = makeWif('Omitted action directory', 6).replace('TIEUP=yes\nTREADLING=yes\n', '');
  await ui.open('omitted-action-directory.wif', source);
  assert.match(ui.get('source-parse-status').textContent, /未声明动作节.*兼容读取/u);
  assert.equal(ui.get('source-parse-status').hidden, false);
  assert.match(ui.get('source-meta').textContent, /2 踏板/u);
});

test('cumulative review excludes pending candidates, survives project reopening and expires on settings or undo', async () => {
  const ui = createUI();
  await ui.open('cumulative.wif', makeWif('Cumulative', 6));
  await adoptFirstPick(ui);
  ui.get('detail-row').value = '2';
  await ui.dispatch('detail-locate', 'submit');
  ui.get('pick-treadles').value = '1';
  await ui.click('preview-pick');
  await ui.click('accept-candidate');
  await ui.click('review');
  assert.equal(ui.get('review-results').hidden, false);
  assert.equal(ui.get('review-rows').children.length, 2);
  assert.match(ui.get('review-summary').textContent, /改变 2 梭、12 格/u);
  assert.equal(ui.get('download-review-record').disabled, false);
  const reopened = createUI();
  await reopened.open('cumulative.json', await ui.download('download-project'));
  await reopened.click('review');
  assert.equal(reopened.get('review-rows').children.length, 2);
  ui.get('detail-row').value = '3';
  await ui.dispatch('detail-locate', 'submit');
  ui.get('pick-treadles').value = '2';
  await ui.click('preview-pick');
  await ui.click('review');
  assert.equal(ui.get('review-rows').children.length, 2);
  assert.match(await ui.download('download-review'), /累计修订 2 梭/u);
  const recordText = await downloadAfterAsyncAction(ui, 'download-review-record');
  const record = JSON.parse(recordText);
  assert.equal(record.format, 'everone-floatkeeper-revision-record');
  assert.equal(record.rows.length, 2);
  assert.match(record.identity.originalWifSha256, /^[0-9a-f]{64}$/u);
  assert.match(record.identity.currentWifSha256, /^[0-9a-f]{64}$/u);
  assert.equal(JSON.stringify(record).includes('Cumulative'), false);
  assert.equal(JSON.stringify(record).includes('retain this source note'), false);
  await reopened.open('revision-record.json', recordText, 'verify-review-record-file');
  for (let attempt = 0; attempt < 100 && reopened.get('revision-record-status').textContent.startsWith('正在'); attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.match(reopened.get('revision-record-status').textContent, /核验通过：6 经 × 6 梭 · 2 梭变化 · 12 格/u);
  const incorrectRecord = JSON.parse(recordText); incorrectRecord.rows[0].changedCells += 1;
  await reopened.open('incorrect-record.json', JSON.stringify(incorrectRecord), 'verify-review-record-file');
  for (let attempt = 0; attempt < 100 && reopened.get('revision-record-status').textContent.startsWith('正在'); attempt += 1) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.match(reopened.get('revision-record-status').textContent, /核验未通过/u);
  await ui.click('undo-adoption');
  assert.equal(ui.get('review-results').hidden, true);
  assert.equal(ui.get('download-review').disabled, true);
  assert.equal(ui.get('download-review-record').disabled, true);
  await ui.click('review');
  assert.equal(ui.get('review-rows').children.length, 1);
  ui.get('float-limit').value = '4';
  await ui.dispatch('float-limit', 'input');
  assert.equal(ui.get('review-results').hidden, true);
  assert.equal(ui.get('download-review').disabled, true);
  assert.equal(ui.get('download-review-record').disabled, true);
  await ui.click('review');
  await ui.download('download-review');
  assert.equal(ui.beforeUnload().defaultPrevented, true);
});

test('AdaCAD project delivery exports the adopted draft and can reopen without exposing a pending edit', async () => {
  const ui = createUI();
  assert.equal(ui.get('download-adacad-project').disabled, true);
  const source = makeWif('Original working draft', 6);
  await ui.open('current.wif', source);
  const originalAda = await ui.download('download-adacad-project');
  ui.get('pick-treadles').value = '2';
  await ui.click('preview-pick');
  assert.equal(ui.get('candidate-panel').hidden, false);
  assert.equal(await ui.download('download-adacad-project'), originalAda);
  await ui.click('accept-candidate');
  const adoptedWif = await ui.download('download-current');
  const adoptedAda = await ui.download('download-adacad-project');
  assert.notEqual(adoptedAda, originalAda);
  const sparseProject = JSON.parse(adoptedAda);
  assert.equal(Object.hasOwn(sparseProject.draft_nodes[0].compressed_draft, 'compressed_drawdown'), false);
  assert.match(ui.get('adacad-project-status').textContent, /只保存完整 Loom，未重复保存压缩交点图/u);
  assert.doesNotMatch(ui.get('adacad-project-status').textContent, /0.00 MiB/u);
  const sparseSize = Buffer.byteLength(adoptedAda);
  ui.get('adacad-project-include-drawdown').checked = true;
  const compatibleAda = JSON.parse(await ui.download('download-adacad-project'));
  assert.equal(Object.hasOwn(compatibleAda.draft_nodes[0].compressed_draft, 'compressed_drawdown'), true);
  assert.ok(Buffer.byteLength(JSON.stringify(compatibleAda)) > sparseSize);
  ui.get('adacad-project-include-drawdown').checked = false;
  assert.equal(adoptedAda.includes('retain this source note'), false);
  assert.match(ui.get('task-status').textContent, /仅含已采用的当前稿/u);
  const receiver = createUI();
  await receiver.open('edited.ada', adoptedAda, 'adacad-recovery-file');
  const recoveredWif = await receiver.download('adacad-recovery-download');
  assert.match(receiver.get('adacad-recovery-caption').textContent, /由完整 Loom 重建/u);
  const adopted = parseWholeWifForSequenceRecord(adoptedWif);
  const recovered = parseWholeWifForSequenceRecord(recoveredWif);
  assert.deepEqual(recovered.cells, adopted.cells);
  assert.deepEqual(recovered.threading, adopted.threading);
  assert.deepEqual(recovered.treadling, adopted.treadling);
  assert.equal(readWifColors(recoveredWif).available, false);
  assert.equal(await ui.download('download-original'), source);

  const count = ui.downloads.length;
  await ui.open('source.ada', originalAda, 'adacad-destination-file');
  await waitForUI(ui, () => ui.downloads.length > count);
  assert.match(ui.get('task-status').textContent, /保留原 1 个节点和 0 项运算/u);
  const result = JSON.parse(await ui.downloads.at(-1).blob.text());
  const initial = JSON.parse(originalAda);
  assert.deepEqual(result.draft_nodes[0], initial.draft_nodes[0]);
  assert.notEqual(result.draft_nodes[1].node_id, initial.draft_nodes[0].node_id);
  assert.deepEqual(result.draft_nodes[1].loom, JSON.parse(adoptedAda).draft_nodes[0].loom);
  assert.equal(await ui.download('download-current'), adoptedWif);
});

test('a selected sinking-shed float goes through exact preview, adoption, and original-preserving export', async () => {
  const ui = createUI();
  const source = makeWif('Sinking target', 6).replace('Rising Shed=yes', 'Rising Shed=no')
    .replace('[TREADLING]\n1=1\n2=2\n3=1\n4=2\n5=1\n6=2', '[TREADLING]\n1=1\n2=1\n3=1\n4=1\n5=1\n6=1');
  await ui.open('sinking.wif', source);
  assert.equal(ui.get('repair').disabled, false);
  assert.equal(ui.get('adacad-handoff').hidden, false);
  assert.match(ui.get('adacad-handoff-summary').textContent, /AdaCAD 5\.1\.9（7ad1d2d）/u);
  assert.match(ui.get('adacad-handoff-findings').textContent, /Firebase Storage/u);
  assert.match(ui.get('adacad-handoff-findings').textContent, /方向往返未经验证/u);
  const exchange = parseWholeWif(await ui.download('download-adacad-structure'));
  assert.deepEqual(exchange.cells, parseWholeWif(source).cells);
  assert.equal(exchange.risingShed, true);
  assert.match(ui.get('task-status').textContent, /由沉综转换为升综.*当前稿不变/u);
  assert.equal(await ui.download('download-current'), source);
  await ui.click('axis-warp');
  ui.get('line-violations').children[0].children[0].click();
  await ui.dispatch('canvas-scale', 'change');
  assert.equal(ui.get('face-back').getAttribute('aria-pressed'), 'true');
  assert.match(ui.get('target-trace-readout').textContent, /背面经浮.*连续 6 格/u);
  await ui.click('search-target');
  assert.equal(ui.get('task-status').dataset.tone, 'normal', ui.get('task-status').textContent);
  assert.equal(ui.get('target-results').hidden, false);
  assert.match(ui.get('target-options').textContent, /最长剩余 3 格（原段不再超长）/u);
  const targetRow = ui.get('detail-row').value;
  const targetColumn = ui.get('detail-column').value;
  ui.get('detail-column').value = targetColumn === '6' ? '1' : '6';
  await ui.dispatch('detail-locate', 'submit');
  assert.equal(ui.get('target-results').hidden, true);
  ui.get('detail-row').value = targetRow;
  ui.get('detail-column').value = targetColumn;
  await ui.dispatch('detail-locate', 'submit');
  await ui.click('search-target');
  assert.equal(ui.get('target-results').hidden, false);
  assert.equal(await ui.download('download-current'), source);
  const targetPick = Number(/预览第 (\d+) 梭/u.exec(ui.get('target-options').children[0].lastElementChild.textContent)[1]);
  ui.get('target-options').children[0].lastElementChild.click();
  await ui.dispatch('canvas-scale', 'change');
  assert.match(ui.get('candidate-details').textContent, /这段最长剩余 3 格/u);
  assert.equal(ui.get('detail-row').value, String(targetPick));
  assert.equal(ui.get('detail-column').value, '1');
  assert.equal(ui.get('target-trace-readout').hidden, false);
  assert.match(ui.get('target-trace-readout').textContent, /当前同面最长 6 格 → 候选 3 格（2 段/u);
  assert.match(ui.get('detail-candidate').getAttribute('aria-label'), /同面最长剩余 3 格/u);
  await ui.click('accept-candidate');
  assert.match(ui.get('target-trace-readout').textContent, /当前同面最长 3 格/u);
  assert.doesNotMatch(ui.get('target-trace-readout').textContent, /→ 候选/u);
  await ui.click('face-front');
  assert.match(ui.get('target-trace-readout').textContent, /当前显示另一面/u);
  ui.get('detail-overlays').checked = false;
  await ui.dispatch('detail-overlays', 'change');
  assert.match(ui.get('target-trace-readout').textContent, /标注已关闭，跟踪数值保留/u);
  assert.equal(ui.get('target-results').hidden, true);
  assert.equal(ui.get('search-target').disabled, true);
  const revised = source.replace('[TREADLING]\n' + Array.from({length:6}, (_unused, row) => (row + 1) + '=1').join('\n'),
    '[TREADLING]\n' + Array.from({length:6}, (_unused, row) => (row + 1) + '=' + (row + 1 === targetPick ? 2 : 1)).join('\n'));
  assert.equal(await ui.download('download-current'), revised);
  assert.equal(await ui.download('download-original'), source);
  await ui.click('undo-adoption');
  assert.equal(await ui.download('download-current'), source);
});

test('a long selected float discloses continuation outside the local chart instead of a false endpoint', async () => {
  const ui = createUI();
  const original = makeWif('Long float', 48);
  const source = original.replace(/(\[TREADLING\]\n)([\s\S]*?)(\[NOTES\])/u, (_match, header, _picks, next) =>
    header + Array.from({length: 48}, (_unused, row) => (row + 1) + '=1').join('\n') + '\n' + next);
  await ui.open('long-float.wif', source);
  await ui.click('axis-warp');
  ui.get('line-violations').children[0].children[0].click();
  await ui.dispatch('canvas-scale', 'change');
  assert.match(ui.get('target-trace-readout').textContent, /连续 48 格/u);
  assert.match(ui.get('target-trace-readout').textContent, /向窗口外延续.*不是断点/u);
  assert.equal(await ui.download('download-current'), source);
});

test('liftplan export converts only the adopted draft without clearing project protection or applying preview', async () => {
  const ui = createUI();
  const source = makeWif('Liftplan handoff', 6);
  await ui.open('handoff.wif', source);
  await adoptFirstPick(ui);
  const current = source.replace('[TREADLING]\n1=1', '[TREADLING]\n1=2');
  ui.get('pick-treadles').value = '1';
  await ui.click('preview-pick');
  const output = await ui.download('download-liftplan');
  assert.equal(ui.downloads.at(-1).name, 'handoff-liftplan.wif');
  const model = parseWholeWif(output);
  assert.equal(model.mode, 'liftplan');
  assert.equal(model.treadles, 0);
  assert.deepEqual(model.cells, parseWholeWif(current).cells);
  assert.equal(ui.get('candidate-panel').hidden, false);
  assert.equal(await ui.download('download-current'), current);
  assert.equal(await ui.download('download-original'), source);
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  const reopened = createUI();
  await reopened.open('handoff-liftplan.wif', output);
  assert.match(reopened.get('source-meta').textContent, /原生提综/u);
});

test('new float evidence remains locatable before adoption and survives cumulative project replay', async () => {
  const ui = createUI();
  const original = makeWif('Float ledger', 8);
  await ui.open('float-ledger.wif', original);
  ui.get('pick-treadles').value = '';
  await ui.click('preview-pick');
  assert.equal(ui.get('candidate-float-ledger').hidden, false);
  assert.match(ui.get('candidate-float-summary').textContent, /新出现 1 段/u);
  assert.match(ui.get('candidate-float-count').textContent, /1 组罚分增加/u);
  const change = ui.get('candidate-float-rows').children[0];
  assert.equal(change.dataset.worse, 'true');
  assert.match(change.textContent, /正面纬浮.*无超长段.*1–8（8格）/u);
  change.lastElementChild.children[0].click();
  await ui.dispatch('canvas-scale', 'change');
  assert.match(ui.get('source-meta').textContent, /候选预览，尚未采用/u);
  assert.equal(ui.get('face-front').getAttribute('aria-pressed'), 'true');
  assert.match(ui.get('target-trace-readout').textContent, /正面纬浮.*连续 8 格/u);
  assert.equal(await ui.download('download-current'), original);
  await ui.click('accept-candidate');
  assert.equal(ui.get('candidate-float-ledger').hidden, true);
  await ui.click('review');
  assert.equal(ui.get('review-float-ledger').hidden, false);
  assert.match(ui.get('review-float-summary').textContent, /新出现 1 段/u);
  const report = await ui.download('download-review');
  assert.match(report, /浮线变化与局部代价/u);
  assert.match(report, /正面纬浮/u);
  const projectText = await ui.download('download-project');
  const reopened = createUI();
  await reopened.open('float-ledger.json', projectText);
  await reopened.click('review');
  assert.equal(reopened.get('review-float-summary').textContent, ui.get('review-float-summary').textContent);
  const currentRow = reopened.get('review-float-rows').children[0];
  currentRow.lastElementChild.children[0].click();
  await reopened.dispatch('canvas-scale', 'change');
  assert.match(reopened.get('source-meta').textContent, /当前为已编辑稿/u);
  await ui.click('undo-adoption');
  assert.equal(ui.get('review-float-ledger').hidden, true);
});

test('float evidence shows bounded pages and filter changes do not replace the draft or hide total counts', async () => {
  const ui = createUI();
  const source = makeWif('Many floats', 64).replace(/(\[TREADLING\]\n)([\s\S]*?)(\[NOTES\])/u,
    (_match, header, _picks, next) => header + Array.from({length: 64}, (_unused, row) => (row + 1) + '=1').join('\n') + '\n' + next);
  await ui.open('many.wif', source);
  ui.get('detail-row').value = '32';
  await ui.dispatch('detail-locate', 'submit');
  ui.get('pick-treadles').value = '2';
  await ui.click('preview-pick');
  assert.equal(ui.get('candidate-float-rows').children.length, 25);
  assert.match(ui.get('candidate-float-summary').textContent, /分合有变 64 组/u);
  await ui.click('candidate-float-more');
  assert.equal(ui.get('candidate-float-rows').children.length, 50);
  ui.get('candidate-float-filter').value = 'worsened';
  await ui.dispatch('candidate-float-filter', 'change');
  assert.equal(ui.get('candidate-float-rows').children.length, 0);
  assert.match(ui.get('candidate-float-count').textContent, /0 \/ 0 组/u);
  assert.match(ui.get('candidate-float-summary').textContent, /分合有变 64 组/u);
  assert.equal(await ui.download('download-current'), source);
});

test('local motif protection permits changes outside the block in the same pick and resumes from a project', async () => {
  const ui = createUI();
  const source = makeWif('Keep motif', 6);
  await ui.open('motif.wif', source);
  await ui.dispatch('region-form', 'submit');
  assert.match(ui.get('region-status').textContent, /1 块、1 个交点/u);
  assert.equal(ui.get('pick-treadles').disabled, false);
  ui.get('pick-treadles').value = '2';
  await ui.click('preview-pick');
  assert.match(ui.get('task-status').textContent, /保护/u);
  assert.equal(ui.get('candidate-panel').hidden, true);
  assert.equal(await ui.download('download-current'), source);
  ui.get('pick-treadles').value = '1,2';
  await ui.click('preview-pick');
  assert.equal(ui.get('candidate-panel').hidden, false);
  assert.equal(ui.get('protect-region').disabled, true);
  await ui.click('accept-candidate');
  const revised = parseWholeWif(await ui.download('download-current'));
  const original = parseWholeWif(source);
  assert.equal(revised.cells[0], original.cells[0]);
  assert.notEqual(revised.cells[1], original.cells[1]);
  const text = await ui.download('download-project');
  const saved = JSON.parse(text);
  assert.equal(saved.version, 5);
  assert.deepEqual(saved.protectedRegions, [{startRow: 0, endRow: 0, startColumn: 0, endColumn: 0}]);
  const reopened = createUI();
  await reopened.open('motif-project.json', text);
  assert.match(reopened.get('region-status').textContent, /1 块、1 个交点/u);
  assert.match(reopened.get('detail-readout').textContent, /保护块内/u);
  assert.equal(await reopened.download('download-original'), source);
  reopened.get('pick-treadles').value = '2';
  await reopened.click('preview-pick');
  assert.match(reopened.get('task-status').textContent, /保护/u);
  assert.equal(await reopened.download('download-current'), await ui.download('download-current'));
});

test('repeated motif preview is opt-in, batch protection survives projects and duplicate matches stay disabled', async () => {
  const ui = createUI();
  assert.equal(ui.get('find-motifs').disabled, true);
  const sourceWif = makeWif('Repeated blocks', 6);
  await ui.open('repeat.wif', sourceWif);
  ui.get('region-end-row').value = '2'; ui.get('region-end-column').value = '2';
  await ui.click('find-motifs');
  assert.match(ui.get('motif-status').textContent, /共 13 处/u);
  assert.equal(ui.get('protect-motifs').disabled, true);
  assert.equal(ui.beforeUnload().defaultPrevented, false);
  assert.equal(ui.get('protected-regions').children.length, 0);
  await ui.click('motif-select-page');
  assert.match(ui.get('motif-status').textContent, /已勾选 13 块/u);
  assert.equal(ui.beforeUnload().defaultPrevented, false);
  await ui.click('protect-motifs');
  assert.match(ui.get('region-status').textContent, /13 块、36 个交点/u);
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  assert.equal(await ui.download('download-current'), sourceWif);
  assert.equal(ui.get('motif-select-page').disabled, true);
  assert.equal(ui.get('motif-matches').children[0].children[0].children[0].disabled, true);
  const saved = await ui.download('download-project');
  assert.equal(JSON.parse(saved).protectedRegions.length, 13);
  const reopened = createUI(); await reopened.open('repeat.json', saved);
  assert.match(reopened.get('region-status').textContent, /13 块、36 个交点/u);
  assert.equal(reopened.get('motif-results').hidden, true);
  reopened.get('pick-treadles').value = '2'; await reopened.click('preview-pick');
  assert.match(reopened.get('task-status').textContent, /保护/u);
  assert.equal(await reopened.download('download-current'), sourceWif);
});

test('visible motif matches crop exact main-canvas cells into proportional keyboard-readable previews', async () => {
  const ui = createUI();
  const sourceWif = makeWif('Motif cell preview', 6);
  await ui.open('motif-preview.wif', sourceWif);
  const fullRaster = ui.rasters.find(image => image.length === 6 * 6 * 4);
  assert.ok(fullRaster);
  ui.get('region-end-row').value = '2'; ui.get('region-end-column').value = '3';
  await ui.click('find-motifs');
  assert.ok(ui.get('motif-matches').children.length > 0 && ui.get('motif-matches').children.length <= 24);
  const item = ui.get('motif-matches').children[0];
  const frame = item.children[2];
  const canvas = frame.children[0];
  assert.equal(frame.getAttribute('role'), 'img');
  assert.equal(frame.tabIndex, 0);
  assert.equal(frame.getAttribute('aria-keyshortcuts').includes('ArrowRight'), true);
  assert.match(frame.getAttribute('aria-label'), /第 1–2 梭 × 第 1–3 根经线/u);
  assert.match(frame.getAttribute('aria-label'), /行从上向下为梭，列从左向右为经线/u);
  assert.equal(canvas.width, 3); assert.equal(canvas.height, 2);
  assert.equal(canvas.style.width, '15px'); assert.equal(canvas.style.height, '10px');
  assert.equal(canvas.getAttribute('aria-hidden'), 'true');
  const expected = [];
  for (let row = 0; row < 2; row += 1) {
    for (let column = 0; column < 3; column += 1) {
      const pixel = (row * 6 + column) * 4;
      expected.push(...fullRaster.slice(pixel, pixel + 4));
    }
  }
  assert.deepEqual([...canvas.context.lastImage], expected);
  const right = frame.dispatch('keydown', {key: 'ArrowRight'});
  const down = frame.dispatch('keydown', {key: 'ArrowDown', shiftKey: true});
  assert.equal(right.defaultPrevented, true); assert.equal(frame.scrollLeft, 5);
  assert.equal(down.defaultPrevented, true); assert.equal(frame.scrollTop, 40);
  assert.equal(item.children[0].children[0].checked, false);
  assert.equal(ui.get('protected-regions').children.length, 0);
  assert.equal(ui.beforeUnload().defaultPrevented, false);
  assert.equal(await ui.download('download-current'), sourceWif);
});

test('color-aware motif choices are explicit, stale on mode changes and unavailable for incomplete WIF colors', async () => {
  const ui = createUI();
  const sourceWif = makeWif('Color-scoped motifs', 6)
    .replace('NOTES=yes', 'NOTES=yes\nCOLOR PALETTE=yes\nCOLOR TABLE=yes\nWARP COLORS=yes\nWEFT COLORS=yes')
    .replace('[WARP]\nThreads=6', '[WARP]\nThreads=6\nColor=1')
    .replace('[WEFT]\nThreads=6', '[WEFT]\nThreads=6\nColor=1')
    + '[COLOR PALETTE]\nEntries=3\nRange=0,255\n[COLOR TABLE]\n1=200,30,40\n2=20,40,200\n3=20,200,40\n'
    + '[WARP COLORS]\n2=2\n4=2\n6=3\n[WEFT COLORS]\n2=2\n4=2\n6=3\n';
  await ui.open('color-repeat.wif', sourceWif);
  assert.equal(ui.get('motif-match-colors').disabled, false);
  assert.equal(ui.get('motif-match-colors').checked, false);
  ui.get('region-end-row').value = '2'; ui.get('region-end-column').value = '2';
  await ui.click('find-motifs');
  assert.match(ui.get('motif-status').textContent, /共 13 处/u);
  assert.match(ui.get('motif-status').textContent, /不比较色序/u);
  await ui.click('motif-select-page');
  ui.get('motif-match-colors').checked = true;
  await ui.dispatch('motif-match-colors', 'change');
  assert.equal(ui.get('motif-results').hidden, true);
  assert.equal(ui.get('protect-motifs').disabled, true);
  assert.equal(ui.beforeUnload().defaultPrevented, false);
  await ui.click('find-motifs');
  assert.match(ui.get('motif-status').textContent, /共 4 处/u);
  assert.match(ui.get('motif-status').textContent, /RGB 色序/u);
  await ui.click('motif-select-page'); await ui.click('protect-motifs');
  assert.match(ui.get('region-status').textContent, /4 块、16 个交点/u);
  assert.equal(await ui.download('download-current'), sourceWif);
  const projectText = await ui.download('download-project');
  const reopened = createUI(); await reopened.open('same.json', projectText);
  assert.match(reopened.get('region-status').textContent, /4 块、16 个交点/u);
  assert.equal(reopened.get('motif-match-colors').checked, false);
  const unknown = createUI(); await unknown.open('missing-rgb.wif', makeWif('Unknown colors', 6));
  assert.equal(unknown.get('motif-match-colors').disabled, true);
  assert.match(unknown.get('motif-color-note').textContent, /未知颜色/u);
  await unknown.click('find-motifs');
  assert.match(unknown.get('motif-status').textContent, /共 18 处/u);
});

test('canvas drag selection previews an inclusive block before explicit protection and pointer cancellation keeps the draft', async () => {
  const ui = createUI();
  const sourceWif = makeWif('Drag-select protection', 6);
  await ui.open('drag.wif', sourceWif);
  await ui.click('region-drag-toggle');
  assert.equal(ui.get('region-drag-toggle').getAttribute('aria-pressed'), 'true');
  assert.equal(ui.get('full-grid').classList.contains('region-selecting'), true);
  await ui.dispatch('full-grid', 'pointerdown', {button: 0, pointerId: 11, clientX: 160, clientY: 28});
  await ui.dispatch('full-grid', 'pointermove', {pointerId: 11, clientX: 360, clientY: 170});
  await ui.dispatch('full-grid', 'pointercancel', {pointerId: 11});
  assert.equal(ui.get('region-start-row').value, '1');
  assert.equal(ui.get('region-end-row').value, '1');
  assert.match(ui.get('region-status').textContent, /0 块、0 个交点/u);
  assert.equal(ui.beforeUnload().defaultPrevented, false);
  await ui.dispatch('full-grid', 'pointerdown', {button: 0, pointerId: 13, clientX: 160, clientY: 28});
  await ui.dispatch('full-grid', 'pointerup', {pointerId: 13, clientX: 160, clientY: 28});
  await ui.dispatch('full-grid', 'pointerdown', {button: 0, pointerId: 14, clientX: 220, clientY: 60});
  await ui.dispatch('full-grid', 'pointermove', {pointerId: 14, clientX: 360, clientY: 170});
  await ui.dispatch('full-grid', 'pointercancel', {pointerId: 14});
  assert.deepEqual(['region-start-row', 'region-end-row', 'region-start-column', 'region-end-column']
    .map(id => ui.get(id).value), ['1', '1', '1', '1']);
  assert.equal(ui.beforeUnload().defaultPrevented, false);
  await ui.dispatch('detail-current', 'pointerdown', {button: 0, pointerId: 12, clientX: 340, clientY: 190});
  await ui.dispatch('detail-current', 'pointermove', {pointerId: 12, clientX: 142, clientY: 48});
  await ui.dispatch('detail-current', 'pointerup', {pointerId: 12, clientX: 142, clientY: 48});
  assert.deepEqual(['region-start-row', 'region-end-row', 'region-start-column', 'region-end-column']
    .map(id => ui.get(id).value), ['1', '3', '1', '4']);
  assert.match(ui.get('task-status').textContent, /尚未保护/u);
  assert.match(ui.get('region-status').textContent, /0 块、0 个交点/u);
  assert.equal(ui.beforeUnload().defaultPrevented, false);
  await ui.dispatch('region-form', 'submit');
  assert.match(ui.get('region-status').textContent, /1 块、12 个交点/u);
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  assert.equal(await ui.download('download-current'), sourceWif);
});

test('motif pages retain explicit choices, enforce the shared 64-block cap and invalidate after template or draft edits', async () => {
  const ui = createUI(); await ui.open('many.wif', makeWif('Many blocks', 24));
  await ui.click('find-motifs');
  assert.match(ui.get('motif-status').textContent, /共 288 处/u);
  await ui.click('motif-select-page'); await ui.click('motif-next'); await ui.click('motif-select-page');
  await ui.click('motif-next');
  assert.equal(ui.get('motif-select-page').disabled, true);
  for (let index = 0; index < 16; index += 1) {
    const checkbox = ui.get('motif-matches').children[index].children[0].children[0];
    checkbox.checked = true; checkbox.dispatch('change');
  }
  assert.match(ui.get('motif-status').textContent, /已勾选 64 块/u);
  assert.equal(ui.get('motif-matches').children[16].children[0].children[0].disabled, true);
  await ui.click('motif-previous'); await ui.click('motif-previous');
  assert.equal(ui.get('motif-matches').children[0].children[0].children[0].checked, true);
  await ui.click('protect-motifs');
  assert.match(ui.get('region-status').textContent, /64 块、64 个交点/u);
  ui.get('region-end-row').value = '2'; await ui.dispatch('region-end-row', 'input');
  assert.equal(ui.get('motif-results').hidden, true);
  assert.equal(ui.get('protect-motifs').disabled, true);
  assert.match(ui.get('motif-status').textContent, /重新查找/u);
  await ui.click('find-motifs');
  ui.get('detail-row').value = '24'; ui.get('detail-column').value = '1'; await ui.dispatch('detail-locate', 'submit');
  ui.get('pick-treadles').value = '1'; await ui.click('preview-pick');
  await ui.click('accept-candidate');
  assert.equal(ui.get('motif-results').hidden, true);
  assert.match(ui.get('region-status').textContent, /64 块、64 个交点/u);
});

test('protection unions overlap, keeps invalid edits separate and clears stale candidates when released', async () => {
  const ui = createUI();
  const source = makeWif('Overlapping blocks', 6);
  await ui.open('overlap.wif', source);
  ui.get('region-end-row').value = '2'; ui.get('region-end-column').value = '2';
  await ui.dispatch('region-form', 'submit');
  ui.get('region-start-row').value = '2'; ui.get('region-start-column').value = '2';
  ui.get('region-end-row').value = '3'; ui.get('region-end-column').value = '3';
  await ui.dispatch('region-form', 'submit');
  assert.match(ui.get('region-status').textContent, /2 块、7 个交点/u);
  await ui.dispatch('region-form', 'submit');
  assert.equal(ui.get('protected-regions').children.length, 2);
  ui.get('region-end-row').value = '99';
  await ui.dispatch('region-form', 'submit');
  assert.equal(ui.get('protected-regions').children.length, 2);
  assert.equal(await ui.download('download-current'), source);
  ui.get('protected-regions').children[0].children[2].click();
  await ui.dispatch('canvas-scale', 'change');
  assert.match(ui.get('region-status').textContent, /1 块、4 个交点/u);
  ui.get('protected-regions').children[0].children[2].click();
  await ui.dispatch('canvas-scale', 'change');
  ui.get('pick-treadles').value = '2';
  await ui.click('preview-pick');
  assert.equal(ui.get('candidate-panel').hidden, false);
  await ui.click('view-current');
  await ui.click('region-window');
  await ui.dispatch('region-form', 'submit');
  assert.match(ui.get('region-status').textContent, /1 块、36 个交点/u);
  assert.equal(ui.get('candidate-panel').hidden, true);
  assert.equal(JSON.parse(await ui.download('download-project')).protectedRegions.length, 1);
});

test('undo and reviewed return adoption cannot silently change newly protected crossings', async () => {
  const ui = createUI();
  const source = makeWif('Protected history', 6);
  await ui.open('history.wif', source);
  await adoptFirstPick(ui);
  const current = await ui.download('download-current');
  await ui.dispatch('region-form', 'submit');
  await ui.click('undo-adoption');
  assert.match(ui.get('task-status').textContent, /撤销会改变 1 个保护交点/u);
  assert.equal(await ui.download('download-current'), current);
  await ui.open('returned-original.wif', source, 'handoff-file');
  await ui.click('adopt-handoff');
  assert.match(ui.get('task-status').textContent, /采用回导稿会改变 1 个保护交点/u);
  assert.equal(ui.get('replace-panel').hidden, true);
  assert.equal(await ui.download('download-current'), current);
  ui.get('protected-regions').children[0].children[2].click();
  await ui.dispatch('canvas-scale', 'change');
  await ui.click('undo-adoption');
  assert.equal(await ui.download('download-current'), source);
});

test('locked picks protect reviewed return adoption and undo before any replacement prompt', async () => {
  const source = makeWif('Locked pick protection');
  const returned = source.replace('[TREADLING]\n1=1', '[TREADLING]\n1=2');
  const saved = createUI();
  await saved.open('locked.wif', source);
  await saved.click('lock-pick');
  await saved.download('download-project');
  await saved.open('returned.wif', returned, 'handoff-file');
  await saved.click('adopt-handoff');
  assert.match(saved.get('task-status').textContent, /会改变 24 个已保护梭交点，首处为第 1 梭、第 1 根经线/u);
  assert.equal(saved.get('replace-panel').hidden, true);
  assert.equal(await saved.download('download-current'), source);
  saved.get('locked-picks').children[0].click();
  await saved.click('lock-pick');
  await saved.download('download-project');
  await saved.click('adopt-handoff');
  assert.equal(await saved.download('download-current'), returned);

  const unsaved = createUI();
  await unsaved.open('locked.wif', source);
  await unsaved.click('lock-pick');
  await unsaved.open('returned.wif', returned, 'handoff-file');
  await unsaved.click('adopt-handoff');
  assert.match(unsaved.get('task-status').textContent, /已保护梭交点/u);
  assert.equal(unsaved.get('replace-panel').hidden, true);
  assert.equal(await unsaved.download('download-current'), source);

  const undo = createUI();
  await undo.open('locked.wif', source);
  await adoptFirstPick(undo);
  await undo.click('lock-pick');
  const current = await undo.download('download-current');
  await undo.click('undo-adoption');
  assert.match(undo.get('task-status').textContent, /撤销会改变 24 个已保护梭交点/u);
  assert.equal(await undo.download('download-current'), current);
});

test('a coordinate-matching return with a new loom structure cannot leave an unsavable original/current project', async () => {
  const ui = createUI();
  const source = makeWif('Changed representation', 6);
  const returned = source.replace('TIEUP=yes\nTREADLING=yes', 'LIFTPLAN=yes')
    .replace('[TIEUP]\n1=1\n2=2\n[TREADLING]', '[LIFTPLAN]');
  assert.deepEqual(parseWholeWif(returned).cells, parseWholeWif(source).cells);
  await ui.open('source.wif', source);
  await ui.open('returned-liftplan.wif', returned, 'handoff-file');
  await ui.click('adopt-handoff');
  assert.match(ui.get('task-status').textContent, /表示模式须一致/u);
  assert.equal(await ui.download('download-current'), source);
  assert.equal(await ui.download('download-original'), source);
  assert.equal(ui.get('replace-panel').hidden, true);
  assert.equal(JSON.parse(await ui.download('download-project')).source, source);
});

test('whole-sequence preview explains its independent scope and survives adoption, save and undo', async () => {
  const ui = createUI();
  const source = makeWif('Sequence work', 8).replace(/(\[TREADLING\]\n)([\s\S]*?)(\[NOTES\])/u,
    (_match, header, _actions, next) => header + Array.from({length: 8}, (_unused, row) => (row + 1) + '=1').join('\n') + '\n' + next);
  await ui.open('sequence.wif', source);
  ui.get('max-changes').value = '0'; await ui.dispatch('max-changes', 'input');
  assert.equal(ui.get('repair').disabled, true);
  assert.equal(ui.get('solve-sequence').disabled, false);
  await ui.click('solve-sequence');
  assert.equal(ui.get('sequence-evidence').hidden, false);
  assert.equal(ui.get('sequence-minimum').textContent, '0');
  assert.equal(ui.get('sequence-edits').textContent, '16');
  assert.match(ui.get('sequence-conclusion').textContent, /达到最低罚分 0.*改格最少/u);
  assert.match(ui.get('sequence-scope').textContent, /第 1–8 梭可变，区外固定/u);
  assert.match(ui.get('candidate-details').textContent, /当前有限行模式序列/u);
  const certificateText = await downloadAfterAsyncAction(ui, 'download-sequence-report');
  const certificate = JSON.parse(certificateText);
  assert.equal(certificate.format, 'everday-floatkeeper-sequence-certificate');
  assert.equal(certificate.result.minimumPenalty, 0);
  assert.equal(certificate.result.minimumChangedCrossings, 16);
  assert.equal(certificate.result.protectedChangedCrossings, 0);
  assert.equal(certificate.scope.states, 2 ** 3);
  assert.match(certificate.input.sha256, /^[0-9a-f]{64}$/u);
  assert.match(certificate.candidate.sha256, /^[0-9a-f]{64}$/u);
  assert.equal(certificateText.includes(source), false);
  assert.equal(certificateText.includes('sequence.wif'), false);
  assert.equal(await ui.download('download-current'), source);
  await ui.click('accept-candidate');
  assert.equal(ui.get('sequence-evidence').hidden, true);
  const text = await ui.download('download-project');
  assert.equal(JSON.parse(text).maxChanges, 0);
  assert.equal(JSON.parse(text).originalSource, source);
  await ui.click('undo-adoption');
  assert.equal(await ui.download('download-current'), source);
});

test('strict whole-sequence repair solves both axes jointly or produces no infeasible candidate', async () => {
  const source = makeBindFloatsCounterexampleWif();
  const ui = createUI();
  await ui.open('issue-25-bind-floats.wif', source);
  ui.get('float-limit').value = '2'; await ui.dispatch('float-limit', 'input');
  assert.equal(ui.get('solve-sequence-strict').disabled, false);
  await ui.click('solve-sequence-strict');
  assert.equal(ui.get('sequence-minimum').textContent, '0');
  assert.match(ui.get('task-status').textContent, /严格双向整段搜索已找到零罚分候选/u);
  const candidate = parseWholeWif(await ui.download('download-candidate'));
  assert.deepEqual(candidate.cells, [0, 1, 1, 1, 0, 1, 1, 0, 0]);
  const certificate = JSON.parse(await downloadAfterAsyncAction(ui, 'download-sequence-report'));
  assert.deepEqual(certificate.scope.feasibility, {requireZeroPenalty: true, satisfied: true,
    interpretation: 'Zero means no over-F warp or weft runs anywhere in the scanned full draft; otherwise the exact minimum remains within the stated action domain and protections.'});
  assert.equal(await ui.download('download-current'), source);

  const protectedUi = createUI();
  await protectedUi.open('protected-issue-25.wif', source);
  protectedUi.get('float-limit').value = '2'; await protectedUi.dispatch('float-limit', 'input');
  protectedUi.get('region-start-row').value = '1'; protectedUi.get('region-end-row').value = '3';
  protectedUi.get('region-start-column').value = '1'; protectedUi.get('region-end-column').value = '3';
  await protectedUi.dispatch('region-form', 'submit');
  await protectedUi.click('solve-sequence-strict');
  assert.match(protectedUi.get('task-status').textContent, /严格双向 F=2 在本次动作域、选区与保护条件下不可行/u);
  assert.equal(protectedUi.get('candidate-panel').hidden, true);
  assert.equal(await protectedUi.download('download-current'), source);
});

test('unchecking a solved pick requires rescanning before candidate export or adoption', async () => {
  const source = readFileSync(new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url), 'utf8');
  const ui = createUI(new Map(), {fetchSample: async () => new Response(source)});
  await ui.click('open-weavedraft-sample');
  ui.get('sequence-action-domain').value = 'per-pick-original-shaft-subsets';
  await ui.dispatch('sequence-action-domain', 'change');
  await ui.click('solve-sequence-strict');
  const full = await ui.download('download-candidate');
  assert.equal(ui.get('sequence-evidence').hidden, false);
  const checkbox = ui.get('candidate-changes').children[0].children.at(-1).children[0].children[0];
  checkbox.checked = false;
  checkbox.dispatch('change');
  assert.equal(ui.get('accept-candidate').disabled, true);
  assert.equal(ui.get('download-candidate').disabled, true);
  assert.equal(ui.get('download-sequence-report').disabled, true);
  await ui.click('candidate-pick-selection-preview');
  assert.match(ui.get('candidate-summary').textContent, /已改 11 梭、改 \d+ 格、剩余 [1-9]\d* 段/u);
  assert.equal(ui.get('sequence-evidence').hidden, true);
  assert.notEqual(await ui.download('download-candidate'), full);
  assert.equal(await ui.download('download-current'), source);
  await ui.click('candidate-pick-selection-back');
  assert.equal(await ui.download('download-candidate'), full);
  assert.equal(ui.get('sequence-evidence').hidden, false);
});

test('profile-bound strict repair previews four independent limits and replays a version-7 handoff', async () => {
  const source = makeLiftplanWif('Four-profile repair', 8);
  const sender = createUI();
  await sender.open('profile-liftplan.wif', source);
  sender.get('warp-face-limit').value = '1';
  sender.get('warp-back-limit').value = '1';
  sender.get('weft-face-limit').value = '1';
  sender.get('weft-back-limit').value = '1';
  sender.get('sequence-action-domain').value = 'per-pick-original-shaft-subsets';
  await sender.dispatch('sequence-action-domain', 'change');
  await sender.click('open-profile-controls');
  assert.equal(sender.get('float-profile-controls').open, true);
  assert.equal(sender.get('solve-sequence-profile').hidden, false);
  await sender.click('solve-sequence-profile');
  assert.equal(sender.get('sequence-evidence').hidden, false);
  assert.equal(sender.get('sequence-edits').textContent, '32');
  assert.equal(sender.get('candidate-profile').hidden, false);
  assert.equal(sender.get('candidate-profile-rows').children.length, 4);
  assert.equal(await sender.download('download-current'), source);

  const record = JSON.parse(await downloadAfterAsyncAction(sender, 'download-sequence-report'));
  assert.equal(record.version, 7);
  assert.deepEqual(record.scope.floatProfile, {warpFace: 1, warpBack: 1, weftFace: 1, weftBack: 1});
  assert.equal(record.result.candidateProfile.violationCount, 0);
  assert.equal(record.result.minimumPenalty, 0);
  assert.equal(record.result.minimumChangedCrossings, 32);

  const archive = await downloadAfterAsyncAction(sender, 'download-sequence-package', true);
  const receiver = createUI();
  await receiver.open('profile-base.wif', source);
  await receiver.open('profile-handoff.zip', archive, 'sequence-package-file');
  await waitForUI(receiver, () => !receiver.get('candidate-panel').hidden);
  assert.match(receiver.get('task-status').textContent, /完整重放/u);
  assert.equal(receiver.get('candidate-profile').hidden, false);
  assert.equal(await receiver.download('download-current'), source);

  const capped = createUI();
  const treadleSource = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');
  await capped.open('pankratz-capped-herringbone.wif', treadleSource);
  for (const [id, value] of [['warp-face-limit', 1], ['warp-back-limit', 2],
    ['weft-face-limit', 2], ['weft-back-limit', 2]]) capped.get(id).value = String(value);
  capped.get('profile-max-changed-cells').value = '575';
  await capped.dispatch('open-profile-controls');
  await capped.dispatch('profile-max-changed-cells', 'input');
  assert.equal(capped.get('profile-budget-panel').hidden, false);
  assert.match(capped.get('profile-budget-status').textContent, /最多净改 575/u);
  await capped.click('solve-sequence-profile');
  assert.equal(capped.get('candidate-panel').hidden, true);
  assert.match(capped.get('task-status').textContent, /至少需改 576 格，超过当前硬改格上限/u);
  assert.equal(await capped.download('download-current'), treadleSource);
});

test('published weaveDraft WIF completes an actual four-limit workbench repair', async () => {
  const source = readFileSync(new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url), 'utf8');
  const ui = createUI();
  await ui.open('weavedraft-diamond-liftplan.wif', source);
  for (const id of ['warp-face-limit', 'warp-back-limit', 'weft-face-limit', 'weft-back-limit']) {
    ui.get(id).value = '2';
  }
  ui.get('sequence-action-domain').value = 'per-pick-original-shaft-subsets';
  await ui.dispatch('sequence-action-domain', 'change');
  await ui.click('solve-sequence-profile');
  assert.equal(ui.get('sequence-evidence').hidden, false);
  assert.equal(ui.get('candidate-profile').hidden, false);
  assert.equal(ui.get('candidate-profile-rows').children.length, 4);
  assert.equal(await ui.download('download-current'), source);
  const candidate = parseWholeWif(await ui.download('download-candidate'));
  assert.equal(candidate.columns, 30);
  assert.equal(candidate.rows, 24);
  assert.equal(ui.get('candidate-profile-rows').children.every(row => row.children[3].textContent.endsWith('→ 0 段')), true);
});

test('published 48-by-24 herringbone WIF solves four float faces without changing its weave structure', async () => {
  const source = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');
  const before = parseWholeWifForSequenceRecord(source);
  const ui = createUI();
  await ui.open('pankratz-herringbone.wif', source);
  for (const [id, value] of [['warp-face-limit', 1], ['warp-back-limit', 2],
    ['weft-face-limit', 2], ['weft-back-limit', 2]]) ui.get(id).value = String(value);
  await ui.click('open-profile-controls');
  assert.equal(ui.get('solve-sequence-profile').hidden, false);
  await ui.click('solve-sequence-profile');
  assert.equal(ui.get('candidate-profile').hidden, false);
  assert.equal(ui.get('candidate-profile-rows').children.every(row => row.children[3].textContent.endsWith('→ 0 段')), true);
  assert.equal(await ui.download('download-current'), source);
  const candidateText = await ui.download('download-candidate');
  const candidate = parseWholeWifForSequenceRecord(candidateText);
  assert.equal(candidate.mode, 'tieup');
  assert.equal(candidate.columns, 48);
  assert.equal(candidate.rows, 24);
  assert.equal(ui.get('candidate-plain-warning').hidden, false);
  assert.match(ui.get('candidate-plain-warning').textContent, /按 2 梭重复.*不代表保留斜纹/u);
  assert.deepEqual(candidate.threading, before.threading);
  assert.deepEqual(candidate.tieup, before.tieup);
  assert.equal(candidate.treadling.length, before.treadling.length);
  assert.equal(ui.get('sequence-minimum').textContent, '0');
  assert.equal(ui.get('sequence-edits').textContent, '576');
  const record = JSON.parse(await downloadAfterAsyncAction(ui, 'download-sequence-report'));
  assert.equal(record.version, 7);
  assert.equal(record.scope.columns, 48);
  assert.equal(record.scope.rows, 24);
  assert.deepEqual(record.scope.floatProfile, {warpFace: 1, warpBack: 2, weftFace: 2, weftBack: 2});
  assert.equal(record.result.candidateProfile.violationCount, 0);
  assert.equal(record.result.changedPicks, 18);
  assert.equal(record.result.minimumChangedCrossings, 576);
  const archive = await downloadAfterAsyncAction(ui, 'download-sequence-package', true);
  const receiver = createUI();
  await receiver.open('pankratz-replay-base.wif', source);
  await receiver.open('pankratz-replay-profile.zip', archive, 'sequence-package-file');
  await waitForUI(receiver, () => !receiver.get('candidate-panel').hidden);
  assert.match(receiver.get('task-status').textContent, /完整重放/u);
  assert.equal(receiver.get('candidate-profile').hidden, false);
  assert.equal(await receiver.download('download-current'), source);
});

test('strict repair can refuse a float-perfect two-pick collapse when it breaks the source four-pick cycle', async () => {
  const source = readFileSync(new URL('../public/floatkeeper/samples/pankratz-herringbone.wif', import.meta.url), 'utf8');
  const ui = createUI();
  await ui.open('pankratz-period-guard.wif', source);
  for (const [id, value] of [['warp-face-limit', 1], ['warp-back-limit', 2],
    ['weft-face-limit', 2], ['weft-back-limit', 2]]) ui.get(id).value = String(value);
  assert.equal(ui.get('profile-preserve-period').disabled, false);
  assert.match(ui.get('profile-preserve-period-help').textContent, /4 梭循环/u);
  ui.get('profile-preserve-period').checked = true;
  await ui.dispatch('profile-preserve-period', 'change');
  await ui.click('solve-sequence-profile');
  assert.equal(ui.get('candidate-panel').hidden, true);
  assert.match(ui.get('task-status').textContent, /最低罚分仍为 132.*最接近的周期候选至少改 288 格；剩余超限段：经面 132 段/u);
  assert.equal(ui.get('period-nearest-panel').hidden, false);
  assert.equal(ui.get('period-nearest-spans').children.length, 24);
  ui.get('period-nearest-spans').children[0].children[0].click();
  assert.match(ui.get('task-status').textContent, /最近周期候选假设位置.*当前原稿.*不证明原稿此处超限/u);
  const diagnosticText = await downloadAfterAsyncAction(ui, 'period-nearest-download');
  const diagnostic = JSON.parse(diagnosticText);
  assert.equal(diagnostic.format, 'everone-floatkeeper-period-diagnostic');
  assert.equal(diagnostic.result.minimumPenalty, 132);
  assert.equal(diagnostic.result.spans.length, 24);
  assert.equal(diagnosticText.includes(source), false);
  assert.equal((await verifyPeriodDiagnosticRecord({source, recordText: diagnosticText})).verified, true);
  ui.get('weft-face-limit').value = '3';
  await ui.dispatch('weft-face-limit', 'input');
  assert.equal(ui.get('period-nearest-panel').hidden, true);
  assert.equal(await ui.download('download-current'), source);
});

test('local text-to-weave uses separate WIF structure drafts, then opens through the existing verified WIF flow', async () => {
  const fillWif = readFileSync(new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url), 'utf8');
  const backgroundWif = makeLiftplanWif('private background source', 8);
  const ui = createUI();
  await ui.open('source-structure.wif', fillWif);
  assert.equal(ui.get('text-weave-fill-current').disabled, false);
  await ui.click('text-weave-fill-current');
  const bytes = new TextEncoder().encode(backgroundWif);
  ui.get('text-weave-background-file').files = [{name: 'background.wif', size: bytes.length,
    arrayBuffer: async () => bytes.buffer}];
  await ui.dispatch('text-weave-background-file', 'change');
  await waitForUI(ui, () => ui.get('text-weave-background-source').textContent.includes('background.wif'));
  ui.get('text-weave-value').value = 'WEAVE 2048\n你好';
  ui.get('text-weave-ends').value = '24';
  ui.get('text-weave-font-size').value = '12';
  await ui.click('text-weave-preview');
  assert.equal(ui.get('text-weave-previews').hidden, false);
  assert.equal(ui.get('text-weave-draft-preview').width, 24);
  assert.match(ui.get('text-weave-status').textContent, /自动换行.*文字本身不进入 WIF/u);
  assert.equal(ui.get('bitmap-open').disabled, false);
  assert.equal(await ui.download('download-current'), fillWif);
  ui.get('text-weave-threshold').value = '150';
  await ui.dispatch('text-weave-threshold', 'input');
  assert.equal(ui.get('bitmap-open').disabled, true);
  await ui.click('text-weave-preview');
  const maskPixels = ui.get('text-weave-mask-preview').context.lastImage;
  const fill = parseWholeWif(fillWif);
  const background = parseWholeWif(backgroundWif);
  await ui.click('bitmap-open');
  await waitForUI(ui, () => ui.get('source-name').textContent === '文字组织-matrix.wif');
  const output = await ui.download('download-current');
  const parsed = parseWholeWif(output);
  assert.equal(parsed.columns, 24);
  assert.equal(parsed.rows, ui.get('text-weave-draft-preview').height);
  let letterCells = 0;
  const expected = Uint8Array.from({length: parsed.cells.length}, (_unused, index) => {
    const inText = maskPixels[4 * index] < 128;
    if (inText) letterCells += 1;
    const structure = inText ? fill : background;
    const row = Math.floor(index / parsed.columns) % structure.rows;
    const column = (index % parsed.columns) % structure.columns;
    return structure.cells[row * structure.columns + column];
  });
  assert.ok(letterCells > 0 && letterCells < parsed.cells.length);
  assert.deepEqual(Uint8Array.from(parsed.cells), expected);
  assert.equal(output.includes('WEAVE 2048'), false);
  assert.equal(output.includes('private background source'), false);
  assert.equal(output.includes('local-text-to-weave'), true);
});

test('local AdaCAD rescue opens one complete saved seed drawdown without restoring its operation graph', async () => {
  const project = {version: '5.1.9', type: 'mixer', nodes: [{node_id: 101}, {node_id: 202}], draft_nodes: [
    {node_id: 101, draft_id: 101, gen_name: 'original seed', compressed_draft: {
      warps: 3, wefts: 2, compressed_drawdown: [1, 0, 0, 1, 1, 0]}},
    {node_id: 202, draft_id: 202, gen_name: 'compressed seed', compressed_draft: {
      warps: 2, wefts: 2, super_compressed_drawdown: [190]}},
    {node_id: 202, draft_id: 202, gen_name: 'derived operation', compressed_draft: null}
  ], materials: [{id: 4, color: '#bd2600'}, {id: 7, color: '#f4dfa0'}],
  ops: [{node_id: 202, name: 'woven image'}], tree: [{node_id: 101}, {node_id: 202}]};
  Object.assign(project.draft_nodes[1], {loom: {threading: [0, 2], tieup: [[false, true], [false, false], [true, false]],
    treadling: [[0], [1]]}, loom_settings: {type: 'frame', frames: 3, treadles: 2}});
  Object.assign(project.draft_nodes[1].compressed_draft, {colShuttleMapping: [4, 7], rowShuttleMapping: [7, 4]});
  const bytes = new TextEncoder().encode(JSON.stringify(project));
  const ui = createUI(new Map(), {hash: '#adacad-recovery'});
  assert.equal(ui.get('adacad-recovery').open, true);
  ui.get('source-file').files = [{name: 'project.ada', size: bytes.length,
    arrayBuffer: async () => bytes.buffer}];
  assert.match(ui.get('source-file').getAttribute('accept'), /[.]ada/u);
  await ui.dispatch('source-file', 'change');
  await waitForUI(ui, () => ui.get('adacad-recovery-draft').options.length === 2);
  assert.equal(ui.get('adacad-recovery-open').disabled, false);
  assert.equal(ui.get('adacad-recovery-preview').hidden, false);
  assert.equal(ui.get('adacad-recovery-grid').width, 3);
  assert.match(ui.get('adacad-recovery-caption').textContent, /3 经 × 2 梭/u);
  assert.match(ui.get('adacad-recovery-draft-info').textContent, /未导出 1 个空白稿格／运算图节点/u);
  ui.get('adacad-recovery-search').value = '202';
  await ui.dispatch('adacad-recovery-search', 'input');
  assert.equal(ui.get('adacad-recovery-draft').options.length, 1);
  assert.equal(ui.get('adacad-recovery-draft').value, '1');
  assert.equal(ui.get('adacad-recovery-grid').width, 2);
  assert.match(ui.get('adacad-recovery-draft-info').textContent, /匹配 1 份/u);
  ui.get('adacad-recovery-search').value = '88 x 44';
  await ui.dispatch('adacad-recovery-search', 'input');
  assert.equal(ui.get('adacad-recovery-draft').options.length, 0);
  assert.equal(ui.get('adacad-recovery-draft').disabled, true);
  assert.equal(ui.get('adacad-recovery-open').disabled, true);
  assert.equal(ui.get('adacad-recovery-png').disabled, true);
  assert.equal(ui.get('adacad-recovery-package').disabled, true);
  assert.match(ui.get('adacad-recovery-draft-info').textContent, /没有匹配/u);
  ui.get('adacad-recovery-search').value = '3 x 2';
  await ui.dispatch('adacad-recovery-search', 'input');
  assert.equal(ui.get('adacad-recovery-grid').width, 3);
  ui.get('adacad-recovery-search').value = '';
  await ui.dispatch('adacad-recovery-search', 'input');
  assert.equal(ui.get('adacad-recovery-draft').options.length, 2);
  assert.equal(ui.get('adacad-recovery-draft').value, '0');
  ui.get('adacad-recovery-draft').value = '1';
  await ui.dispatch('adacad-recovery-draft', 'change');
  assert.equal(ui.get('adacad-recovery-grid').width, 2);
  assert.match(ui.get('adacad-recovery-caption').textContent, /compressed seed · 2 经 × 2 梭/u);
  assert.match(ui.get('adacad-recovery-export-info').textContent, /保留已存穿综与系综、踏法/u);
  assert.ok(ui.get('adacad-recovery-export-info').textContent.includes('3 综 / 2 踏'));
  assert.match(ui.get('adacad-recovery-export-info').textContent, /保留已存经纬 RGB 色序/u);
  await ui.click('adacad-recovery-open');
  await waitForUI(ui, () => ui.get('source-name').textContent === 'adacad-recovered-node-202.wif');
  const output = await ui.download('download-current');
  const recovered = parseWholeWifForSequenceRecord(output);
  assert.equal(recovered.columns, 2);
  assert.equal(recovered.rows, 2);
  assert.deepEqual([...recovered.cells], [1, 0, 0, 1]);
  assert.deepEqual(recovered.threading, [3, 1]);
  assert.deepEqual(recovered.treadling, [[1], [2]]);
  assert.deepEqual(readWifColors(output).warp, [[244, 223, 160], [189, 38, 0]]);
  assert.deepEqual(readWifColors(output).weft, [[244, 223, 160], [189, 38, 0]]);
  assert.equal(output.includes('woven image'), false);
});

test('AdaCAD recovery ZIP exports every name-filtered PNG without changing the source or workbench', async () => {
  const ui = createUI();
  const project = {version: '5.1.9', nodes: [{node_id: 101}, {node_id: 202}], draft_nodes: [
    {node_id: 101, draft_id: 101, gen_name: 'original seed', compressed_draft: {
      warps: 3, wefts: 2, compressed_drawdown: [1, 0, 0, 1, 1, 0]}},
    {node_id: 202, draft_id: 202, gen_name: 'compressed seed', compressed_draft: {
      warps: 2, wefts: 2, super_compressed_drawdown: [190]}}
  ], ops: [{node_id: 202, name: 'must not enter the recovery package'}]};
  await ui.open('current.wif', openSampleWif);
  await ui.open('project.ada', JSON.stringify(project), 'adacad-recovery-file');
  assert.equal(ui.get('adacad-recovery-package').disabled, false);
  ui.get('adacad-recovery-search').value = 'compressed';
  await ui.dispatch('adacad-recovery-search', 'input');
  assert.equal(ui.get('adacad-recovery-package').disabled, false);
  assert.match(ui.get('adacad-recovery-package-info').textContent, /1 份稿格/u);
  const archive = await downloadAfterAsyncAction(ui, 'adacad-recovery-package', true);
  const eocd = archive.length - 22;
  const central = archive.readUInt32LE(eocd + 16);
  const manifestCentral = archive.indexOf(Buffer.from('manifest.json'), central) - 46;
  const manifestLocal = archive.readUInt32LE(manifestCentral + 42);
  const manifestStart = manifestLocal + 30 + archive.readUInt16LE(manifestLocal + 26);
  const manifest = JSON.parse(archive.toString('utf8', manifestStart,
    manifestStart + archive.readUInt32LE(manifestCentral + 24)));
  const entries = handoffPackage.readStoredEntries(new Uint8Array(archive),
    ['README.txt', ...manifest.items.map(item => item.file), 'manifest.json'], null, manifest.items.length + 2);
  assert.equal(manifest.count, 1);
  assert.equal(manifest.items[0].name, 'compressed seed');
  assert.equal(manifest.items[0].nodeId, 202);
  assert.deepEqual([...entries.keys()], ['README.txt', manifest.items[0].file, 'manifest.json']);
  assert.equal(Buffer.from(entries.get('manifest.json')).toString().includes('must not enter the recovery package'), false);
  assert.equal(await ui.download('download-current'), openSampleWif);
  await ui.open('saved-drafts.zip', archive, 'adacad-recovery-package-file');
  await waitForUI(ui, () => /已校验 PNG 交接 ZIP|PNG 交接 ZIP 未读取/u.test(ui.get('adacad-recovery-status').textContent));
  assert.match(ui.get('adacad-recovery-status').textContent, /已校验 PNG 交接 ZIP/u);
  assert.match(ui.get('adacad-recovery-caption').textContent, /compressed seed · 2 经 × 2 梭/u);
  await ui.click('adacad-recovery-open');
  await waitForUI(ui, () => ui.get('source-name').textContent === 'adacad-recovered-node-202.wif');
  const reopened = parseWholeWifForSequenceRecord(await ui.download('download-current'));
  assert.deepEqual([...reopened.cells], [0, 1, 1, 0]);
  const damaged = Buffer.from(archive);
  damaged[50] ^= 255;
  await ui.open('damaged.zip', damaged, 'adacad-recovery-package-file');
  await waitForUI(ui, () => /PNG 交接 ZIP 未读取/u.test(ui.get('adacad-recovery-status').textContent));
  assert.equal(ui.get('source-name').textContent, 'adacad-recovered-node-202.wif');
  assert.match(ui.get('adacad-recovery-caption').textContent, /compressed seed · 2 经 × 2 梭/u);
});

test('AdaCAD recovery exports exact PNG for a saved draft that exceeds the WIF shaft limit', async () => {
  const columns = 513;
  const rows = 10;
  const cells = Array.from({length: columns * rows}, (_unused, index) =>
    (index % columns >> Math.floor(index / columns)) & 1);
  const ui = createUI();
  await ui.open('current.wif', openSampleWif);
  await ui.open('local.ada', JSON.stringify({version: '5.1.9', draft_nodes: [{node_id: 203,
    compressed_draft: {warps: columns, wefts: rows, compressed_drawdown: cells}}]}), 'adacad-recovery-file');
  await waitForUI(ui, () => !ui.get('adacad-recovery-png').disabled);
  assert.equal(ui.get('adacad-recovery-open').disabled, true);
  assert.equal(ui.get('adacad-recovery-download').disabled, true);
  assert.match(ui.get('adacad-recovery-export-info').textContent, /513 综.*512 综上限/u);
  const png = await downloadAfterAsyncAction(ui, 'adacad-recovery-png', true);
  assert.equal(png.readUInt32BE(16), columns);
  assert.equal(png.readUInt32BE(20), rows);
  assert.equal(png.subarray(37, 41).toString('ascii'), 'IDAT');
  const pixels = inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)));
  for (let row = 0; row < rows; row += 1) {
    const offset = row * (columns + 1);
    assert.equal(pixels[offset], 0);
    assert.deepEqual(pixels.subarray(offset + 1, offset + 1 + columns),
      Buffer.from(cells.slice(row * columns, (row + 1) * columns).map(cell => cell ? 0 : 255)));
  }
  assert.equal(await ui.download('download-current'), openSampleWif);
});

test('AdaCAD share link with no saved draft reports the missing payload without changing the workbench', async () => {
  const requested = [];
  const fetchShare = async (url, options) => {
    const address = String(url);
    requested.push({address, options});
    const record = address.includes('/shared/') ? {public: false} : {ada: {
      version: '5.1.9', type: 'mixer', materials: [], notes: [], workspace: {}, zoom: {}
    }};
    return new Response(JSON.stringify(record), {status: 200, headers: {'content-type': 'application/json'}});
  };
  const ui = createUI(new Map(), {fetchSample: fetchShare});
  await ui.open('current.wif', openSampleWif);
  ui.get('adacad-recovery').open = true;
  ui.get('adacad-recovery-share-url').value = 'https://adacad.org/?share=99256730';
  await ui.click('adacad-recovery-share-read');
  await waitForUI(ui, () => /没有可恢复的已保存稿格/u.test(ui.get('adacad-recovery-status').textContent));
  assert.match(ui.get('adacad-recovery-status').textContent, /分享 #99256730.*缺少 nodes、draft_nodes、ops.*没有可恢复/u);
  assert.match(ui.get('adacad-recovery-draft-info').textContent, /不会从链接 ID.*猜补/u);
  assert.equal(ui.get('adacad-recovery-open').disabled, true);
  assert.equal(ui.get('adacad-recovery-download').disabled, true);
  assert.equal(ui.get('adacad-recovery-png').disabled, true);
  assert.equal(await ui.download('download-current'), openSampleWif);
  assert.deepEqual(requested.map(item => item.address), [
    'https://adacad-beta-fa4dc-default-rtdb.firebaseio.com/shared/99256730.json',
    'https://adacad-beta-fa4dc-default-rtdb.firebaseio.com/filedata/99256730.json'
  ]);
  assert.equal(requested.every(item => item.options.credentials === 'omit'), true);
});

test('a local AdaCAD file superseding a slow share read restores the share control and keeps the newer result', async () => {
  let resolveMetadata;
  const metadataGate = new Promise(resolve => { resolveMetadata = resolve; });
  const fetchShare = async url => String(url).includes('/shared/') ? metadataGate
    : new Response(JSON.stringify({ada: {version: '5.1.9', type: 'mixer', materials: [], notes: [], workspace: {}, zoom: {}}}), {status: 200});
  const ui = createUI(new Map(), {fetchSample: fetchShare});
  await ui.open('current.wif', openSampleWif);
  ui.get('adacad-recovery').open = true;
  ui.get('adacad-recovery-share-url').value = 'https://adacad.org/?share=73';
  await ui.click('adacad-recovery-share-read');
  assert.equal(ui.get('adacad-recovery-share-read').disabled, true);
  const project = {version: '5.1.9', draft_nodes: [{node_id: 91, compressed_draft: {
    warps: 2, wefts: 1, compressed_drawdown: [1, 0]
  }}]};
  await ui.open('local.ada', JSON.stringify(project), 'adacad-recovery-file');
  await waitForUI(ui, () => !ui.get('adacad-recovery-draft').disabled);
  assert.equal(ui.get('adacad-recovery-share-read').disabled, false);
  resolveMetadata(new Response(JSON.stringify({public: false}), {status: 200}));
  await new Promise(resolve => setImmediate(resolve));
  await new Promise(resolve => setImmediate(resolve));
  assert.match(ui.get('adacad-recovery-status').textContent, /本机已完整读取 JSON/u);
  assert.equal(await ui.download('download-current'), openSampleWif);
});

test('AdaCAD saved cells can be compared directly to a binary reference without changing the open WIF', async () => {
  const ui = createUI();
  await ui.open('herringbone.wif', openSampleWif);
  ui.get('drawdown-text-value').value = '1 0 0\n1 1 0';
  await ui.click('drawdown-text-preview');
  await ui.click('bitmap-use-reference');
  await ui.click('bitmap-audit-ada');
  assert.equal(ui.get('adacad-recovery').open, true);
  const project = {version: '5.1.9', draft_nodes: [
    {node_id: 21, gen_name: 'saved mirror', compressed_draft: {
      warps: 3, wefts: 2, compressed_drawdown: [0, 0, 1, 0, 1, 1]}},
    {node_id: 22, gen_name: 'different size', compressed_draft: {
      warps: 2, wefts: 2, compressed_drawdown: [0, 0, 1, 1]}}
  ]};
  await ui.open('private-project.ada', JSON.stringify(project), 'adacad-recovery-file');
  await waitForUI(ui, () => !ui.get('adacad-recovery-audit').disabled);
  await ui.click('adacad-recovery-audit');
  assert.match(ui.get('bitmap-audit-target').textContent, /AdaCAD 已保存稿格.*saved mirror.*节点 21/u);
  assert.match(ui.get('bitmap-audit-status').textContent, /4 处不同.*“水平镜像、垂直翻转 \+ 反色”下/u);
  assert.equal(ui.get('bitmap-audit-figure').hidden, false);
  assert.equal(ui.get('bitmap-audit-download').disabled, true, 'a WIF digest record cannot attest .ada');
  ui.get('adacad-recovery-draft').value = '1';
  await ui.dispatch('adacad-recovery-draft', 'change');
  await ui.click('adacad-recovery-audit');
  assert.match(ui.get('bitmap-audit-status').textContent, /尺寸不一致.*选中稿格为 2 经 × 2 梭/u);
  assert.equal(ui.get('bitmap-audit-figure').hidden, true);
  assert.equal(await ui.download('download-current'), openSampleWif);
});

test('a collaborator can replay a strict two-axis certificate into an unadopted candidate', async () => {
  const source = makeBindFloatsCounterexampleWif();
  const author = createUI();
  await author.open('issue-25.wif', source);
  author.get('float-limit').value = '2'; await author.dispatch('float-limit', 'input');
  await author.click('analyze');
  await author.click('workspace-repair');
  await author.click('solve-sequence-strict');
  const certificateText = await downloadAfterAsyncAction(author, 'download-sequence-report');
  const certificate = JSON.parse(certificateText);
  assert.equal(certificate.scope.feasibility.requireZeroPenalty, true);
  const archive = await downloadAfterAsyncAction(author, 'download-sequence-package', true);
  const replayedPackage = await sequenceHandoffPackage.readSequenceHandoffPackage(new Uint8Array(archive));
  assert.equal(replayedPackage.verified, true);
  assert.equal(replayedPackage.sourceWif, source);

  const receiver = createUI();
  await receiver.open('same-issue-25.wif', source);
  await receiver.open('strict-certificate.json', certificateText, 'sequence-record-file');
  await waitForUI(receiver, () => !receiver.get('candidate-panel').hidden
    && receiver.get('sequence-record-status').textContent.includes('重放通过'));
  await receiver.open('strict-sequence-handoff.zip', archive, 'sequence-package-file');
  await waitForUI(receiver, () => receiver.get('sequence-record-status').textContent.includes('ZIP 通过'));
  assert.equal(receiver.get('candidate-summary').hidden, false);
  assert.equal(parseWholeWif(await receiver.download('download-candidate')).cells.length, 9);
  assert.equal(await receiver.download('download-current'), source);
  await receiver.click('accept-candidate');
  assert.equal(parseWholeWif(await receiver.download('download-current')).cells.length, 9);

  const tampered = structuredClone(certificate);
  tampered.result.minimumPenalty = 1;
  const rejected = createUI();
  await rejected.open('same-issue-25.wif', source);
  await rejected.open('tampered-strict-certificate.json', JSON.stringify(tampered), 'sequence-record-file');
  await waitForUI(rejected, () => rejected.get('sequence-record-status').textContent.includes('重放未通过'));
  assert.equal(rejected.get('candidate-panel').hidden, true);
  assert.equal(await rejected.download('download-current'), source);
});

test('native liftplan sequence closes preview, source-bound certificate, adoption, project reopening and undo without inventing treadles', async () => {
  const ui = createUI();
  const source = makeWif('Native sequence', 8).replace('TIEUP=yes\nTREADLING=yes', 'LIFTPLAN=yes')
    .replace('[TIEUP]\n1=1\n2=2\n[TREADLING]', '[LIFTPLAN]')
    .replace(/(\[LIFTPLAN\]\n)([\s\S]*?)(\[NOTES\])/u,
      (_match, header, _actions, next) => header
        + Array.from({length: 8}, (_unused, row) => (row + 1) + '=1,2').join('\n') + '\n' + next);
  await ui.open('native-sequence.wif', source);
  ui.get('max-changes').value = '0'; await ui.dispatch('max-changes', 'input');
  assert.equal(ui.get('repair').disabled, true);
  assert.equal(ui.get('solve-sequence').disabled, false);
  assert.match(ui.get('sequence-eligibility').textContent, /增／删一片原编号综/u);
  await ui.click('solve-sequence');
  assert.equal(ui.get('sequence-minimum').textContent, '0');
  assert.equal(ui.get('sequence-edits').textContent, '32');
  assert.match(ui.get('sequence-domain').textContent, /本次原生提综域/u);
  assert.match(ui.get('sequence-scope').textContent, /峰值可达状态/u);
  assert.match(ui.get('candidate-details').textContent, /不是任意提综集合/u);
  const certificateText = await downloadAfterAsyncAction(ui, 'download-sequence-report');
  const certificate = JSON.parse(certificateText);
  assert.equal(certificate.format, 'everday-floatkeeper-sequence-record');
  assert.equal(certificate.version, 2);
  assert.equal(certificate.scope.mode, 'liftplan');
  assert.equal(certificate.scope.actionDomain, 'per-pick-single-shaft-toggle');
  assert.equal(certificate.scope.maxTogglesPerPick, 1);
  assert.equal(certificate.scope.rowDomainCounts.length, 8);
  assert.ok(certificate.scope.rowDomainCounts.every(count => count === 3));
  assert.equal(certificate.scope.statesMeaning, 'peak reachable frontier size');
  assert.equal(certificate.result.minimumPenalty, 0);
  assert.equal(certificate.result.minimumChangedCrossings, 32);
  assert.equal(certificateText.includes('Native sequence'), false);
  assert.equal(certificateText.includes(source), false);
  assert.equal(await ui.download('download-current'), source);
  await ui.click('accept-candidate');
  const current = await ui.download('download-current');
  const parsed = parseWholeWif(current);
  assert.equal(parsed.mode, 'liftplan');
  assert.deepEqual(parsed.threading, parseWholeWif(source).threading);
  const projectText = await ui.download('download-project');
  const reopened = createUI();
  await reopened.open('native-project.json', projectText);
  assert.equal(await reopened.download('download-current'), current);
  assert.equal(await reopened.download('download-original'), source);
  await ui.click('undo-adoption');
  assert.equal(await ui.download('download-current'), source);
});

test('real weaveDraft liftplan strict search widens to exact original-shaft subsets and exports a v6 replay record', async () => {
  const source = readFileSync(new URL('../public/floatkeeper/samples/weavedraft-diamond-liftplan.wif', import.meta.url), 'utf8');
  const ui = createUI();
  await ui.open('weavedraft-diamond-liftplan.wif', source);
  ui.get('float-limit').value = '2'; await ui.dispatch('float-limit', 'input');
  await ui.click('analyze'); await ui.click('workspace-repair');
  assert.equal(ui.get('sequence-action-domain').value, 'per-pick-single-shaft-toggle');
  ui.get('sequence-action-domain').value = 'per-pick-original-shaft-subsets';
  await ui.dispatch('sequence-action-domain', 'change');
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  const projectText = await ui.download('download-project');
  assert.equal(JSON.parse(projectText).version, 11);
  const projectZip = await downloadAfterAsyncAction(ui, 'download-project-package', true);
  assert.equal((await fullPackage.readFullProjectPackage(new Uint8Array(projectZip))).projectText, projectText);
  const reopened = createUI();
  await reopened.open('subset-domain-project.json', projectText);
  assert.equal(reopened.get('sequence-action-domain').value, 'per-pick-original-shaft-subsets');
  assert.match(reopened.get('sequence-eligibility').textContent, /任意子集.*12 片综/u);
  await reopened.click('solve-sequence-strict');
  assert.match(reopened.get('task-status').textContent, /零罚分候选/u);
  assert.equal(reopened.get('sequence-minimum').textContent, '0');
  assert.match(reopened.get('sequence-domain').textContent, /任意子集/u);
  const recordText = await downloadAfterAsyncAction(reopened, 'download-sequence-report');
  const record = JSON.parse(recordText);
  assert.equal(record.version, 6);
  assert.equal(record.scope.actionDomain, 'per-pick-original-shaft-subsets');
  assert.equal(record.result.minimumPenalty, 0);
  assert.equal(await reopened.download('download-current'), source);
  const replay = await sequenceRecord.verifySequenceRecord({source, recordText});
  assert.equal(replay.sequence.domain, 'per-pick-original-shaft-subsets');
  assert.equal(replay.afterPenalty, 0);
  await reopened.open('same-source-as-new-project.wif', source);
  assert.equal(reopened.get('sequence-action-domain').value, 'per-pick-single-shaft-toggle');
});

test('multi-round repair previews a full candidate, then saves, reopens and undoes the adopted WIF', async () => {
  const ui = createUI();
  const source = makeWif('Multi-round task', 64).replace(/(\[TREADLING\]\n)([\s\S]*?)(\[NOTES\])/u,
    (_match, header, _actions, next) => header + Array.from({length: 64}, (_unused, row) => (row + 1) + '=1').join('\n') + '\n' + next);
  await ui.open('full-draft.wif', source);
  ui.get('float-limit').value = '1'; await ui.dispatch('float-limit', 'input');
  ui.get('max-changes').value = '0'; await ui.dispatch('max-changes', 'input');
  assert.equal(ui.get('allow-plain-weave').checked, false);
  ui.get('allow-plain-weave').checked = true; await ui.dispatch('allow-plain-weave', 'change');
  assert.equal(ui.get('repair').disabled, true);
  assert.equal(ui.get('improve-draft').disabled, false);
  await ui.click('improve-draft');
  assert.equal(ui.get('iterative-result').hidden, false);
  assert.equal(ui.get('sequence-evidence').hidden, true);
  assert.ok(ui.get('iterative-trajectory').children.length > 2);
  assert.match(ui.get('iterative-penalty').textContent, /→ 0$/u);
  assert.equal(ui.get('candidate-plain-warning').hidden, false);
  assert.equal(ui.get('iterative-guard-warning').hidden, true);
  assert.match(ui.get('candidate-details').textContent, /不是最优证明/u);
  assert.equal(await ui.download('download-current'), source);
  await ui.click('accept-candidate');
  const candidate = await ui.download('download-current');
  assert.equal(ui.get('candidate-plain-warning').hidden, true);
  assert.notEqual(candidate, source);
  assert.deepEqual(parseWholeWif(candidate).threading, parseWholeWif(source).threading);
  assert.deepEqual(parseWholeWif(candidate).tieup, parseWholeWif(source).tieup);
  const projectText = await ui.download('download-project');
  const reopened = createUI(); await reopened.open('repair-project.json', projectText);
  assert.equal(await reopened.download('download-current'), candidate);
  assert.equal(await reopened.download('download-original'), source);
  await ui.click('undo-adoption');
  assert.equal(await ui.download('download-current'), source);
});

test('a completed repair checkpoint can be compared without adopting, then a chosen round can be adopted', async () => {
  const ui = createUI();
  const source = makeWif('Checkpoint choice', 64).replace(/(\[TREADLING\]\n)([\s\S]*?)(\[NOTES\])/u,
    (_match, header, _actions, next) => header + Array.from({length: 64}, (_unused, row) => (row + 1) + '=1').join('\n') + '\n' + next);
  await ui.open('checkpoint-choice.wif', source);
  ui.get('float-limit').value = '1'; await ui.dispatch('float-limit', 'input');
  ui.get('max-changes').value = '0'; await ui.dispatch('max-changes', 'input');
  ui.get('allow-plain-weave').checked = true; await ui.dispatch('allow-plain-weave', 'change');
  await ui.click('improve-draft');
  const select = ui.get('repair-round-choice');
  assert.ok(select.options.length > 3);
  select.value = '1'; await ui.dispatch('repair-round-choice', 'change');
  assert.match(ui.get('repair-round-summary').textContent, /尚未预览/u);
  assert.equal(await ui.download('download-current'), source);
  await ui.click('preview-repair-round');
  assert.match(ui.get('repair-round-summary').textContent, /当前预览：第 1 轮/u, ui.get('task-status').textContent);
  assert.match(ui.get('iterative-stop').textContent, /已回看第 1 轮/u, ui.get('task-status').textContent);
  assert.equal(await ui.download('download-current'), source);
  select.value = String(select.options.length - 1); await ui.dispatch('repair-round-choice', 'change');
  await ui.click('preview-repair-round');
  assert.ok(ui.get('repair-round-summary').textContent.includes('当前预览：第 '));
  assert.equal(ui.get('accept-candidate').disabled, false);
  await ui.click('accept-candidate');
  const adopted = await ui.download('download-current');
  assert.notEqual(adopted, source);
  assert.deepEqual(parseWholeWif(adopted).threading, parseWholeWif(source).threading);
  assert.deepEqual(parseWholeWif(adopted).tieup, parseWholeWif(source).tieup);
});

test('multi-round repair guards a deliberate flattening and reruns only after explicit override', async () => {
  const ui = createUI();
  const source = makeWif('Guard patterned picks', 64).replace(/(\[TREADLING\]\n)([\s\S]*?)(\[NOTES\])/u,
    (_match, header, _actions, next) => header + Array.from({length: 64}, (_unused, row) => (row + 1) + '=1').join('\n') + '\n' + next);
  await ui.open('guarded-pattern.wif', source);
  ui.get('float-limit').value = '1'; await ui.dispatch('float-limit', 'input');
  await ui.click('improve-draft');
  assert.match(ui.get('iterative-stop').textContent, /会让两向最大浮长都降至 1/u);
  assert.equal(ui.get('iterative-guard-warning').hidden, false);
  assert.equal(ui.get('candidate-plain-warning').hidden, true);
  assert.ok(Number(ui.get('iterative-penalty').textContent.split(' → ')[1]) > 0);
  assert.equal(await ui.download('download-current'), source);
  ui.get('allow-plain-weave').checked = true; await ui.dispatch('allow-plain-weave', 'change');
  assert.equal(ui.get('candidate-panel').hidden, true);
  await ui.click('improve-draft');
  assert.equal(ui.get('iterative-guard-warning').hidden, true);
  assert.equal(ui.get('candidate-plain-warning').hidden, false);
  assert.match(ui.get('iterative-penalty').textContent, /→ 0$/u);
  assert.equal(await ui.download('download-current'), source);
});

test('multi-round repair respects a fully protected draft without making a global infeasibility claim', async () => {
  const ui = createUI();
  const source = makeWif('Protected multi-round', 8).replace(/(\[TREADLING\]\n)([\s\S]*?)(\[NOTES\])/u,
    (_match, header, _actions, next) => header + Array.from({length: 8}, (_unused, row) => (row + 1) + '=1').join('\n') + '\n' + next);
  await ui.open('protected.wif', source);
  await ui.click('region-window'); await ui.dispatch('region-form', 'submit');
  await ui.click('improve-draft');
  assert.equal(ui.get('iterative-result').hidden, false);
  assert.match(ui.get('iterative-penalty').textContent, /^40 → 40$/u);
  assert.equal(ui.get('accept-candidate').disabled, true);
  assert.equal(ui.get('sequence-evidence').hidden, true);
  assert.equal(await ui.download('download-current'), source);
});

test('a fully protected sequence reports a domain-specific nonzero minimum without changing or adopting the draft', async () => {
  const ui = createUI();
  const source = makeWif('Protected sequence', 8).replace(/(\[TREADLING\]\n)([\s\S]*?)(\[NOTES\])/u,
    (_match, header, _actions, next) => header + Array.from({length: 8}, (_unused, row) => (row + 1) + '=1').join('\n') + '\n' + next);
  await ui.open('protected-sequence.wif', source);
  await ui.click('region-window'); await ui.dispatch('region-form', 'submit');
  await ui.click('solve-sequence');
  assert.equal(ui.get('sequence-evidence').hidden, false);
  assert.equal(ui.get('sequence-minimum').textContent, '40');
  assert.equal(ui.get('sequence-edits').textContent, '0');
  assert.match(ui.get('sequence-conclusion').textContent, /保护约束内，不存在全部浮长达到 F=3/u);
  assert.equal(ui.get('accept-candidate').disabled, true);
  const certificate = JSON.parse(await downloadAfterAsyncAction(ui, 'download-sequence-report'));
  assert.equal(certificate.result.minimumPenalty, 40);
  assert.equal(certificate.result.minimumChangedCrossings, 0);
  assert.equal(certificate.scope.protectedRegions.length, 1);
  assert.equal(await ui.download('download-current'), source);
  ui.get('protected-regions').children[0].children[2].click();
  await ui.dispatch('canvas-scale', 'change');
  assert.equal(ui.get('sequence-evidence').hidden, true);
});

test('the native-liftplan-only crossing budget constrains exact search and persists with the full project', async () => {
  const ui = createUI();
  await ui.open('budgeted.wif', makeLiftplanWif());
  const budget = ui.get('sequence-budget');
  assert.equal(ui.get('sequence-budget-panel').hidden, false, ui.get('task-status').textContent + ' ' + ui.get('source-meta').textContent);
  assert.equal(budget.disabled, false);
  budget.value = '0'; await ui.dispatch('sequence-budget', 'input');
  assert.equal(ui.get('solve-sequence').disabled, false);
  assert.match(ui.get('sequence-budget-status').textContent, /最多净改 0 \/ 64 格/u);
  await ui.click('solve-sequence');
  assert.equal(ui.get('sequence-minimum').textContent, '40');
  assert.equal(ui.get('sequence-edits').textContent, '0');
  assert.match(ui.get('sequence-conclusion').textContent, /最多改 0 个交点/u);
  const record = JSON.parse(await downloadAfterAsyncAction(ui, 'download-sequence-report'));
  assert.equal(record.version, 4);
  assert.equal(record.scope.maxChangedCells, 0);
  assert.equal(record.scope.budgetConstrained, true);
  assert.equal(record.result.minimumChangedCrossings, 0);
  assert.deepEqual(record.budgetFrontier.points, [{changedCells: 0, minimumPenalty: 40}]);
  assert.equal(record.scope.peakLabels, 2);
  assert.equal(ui.get('sequence-tradeoff').hidden, false);
  assert.equal(ui.get('sequence-tradeoff-choice').disabled, true);
  const project = JSON.parse(await ui.download('download-project'));
  assert.equal(project.version, 5);
  assert.equal(project.maxChangedCells, 0);
  const reopened = createUI(); await reopened.open('budgeted-project.json', JSON.stringify(project));
  assert.equal(reopened.get('sequence-budget').value, '0');
  assert.equal(reopened.get('sequence-budget-panel').hidden, false);

  reopened.get('sequence-budget').value = '16'; await reopened.dispatch('sequence-budget', 'input');
  await reopened.click('solve-sequence');
  assert.equal(reopened.get('sequence-minimum').textContent, '18');
  assert.equal(reopened.get('sequence-edits').textContent, '8');
  assert.match(reopened.get('sequence-conclusion').textContent, /最多改 16 个交点/u);
  const finiteProject = JSON.parse(await reopened.download('download-project'));
  assert.equal(finiteProject.maxChangedCells, 16);

  reopened.get('sequence-budget').value = '74113'; await reopened.dispatch('sequence-budget', 'input');
  assert.equal(reopened.get('solve-sequence').disabled, true);
  assert.match(reopened.get('sequence-budget-status').textContent, /0–64/u);

  const treadling = createUI(); await treadling.open('ordinary-tieup.wif', makeWif('No per-crossing liftplan cap', 6));
  assert.equal(treadling.get('sequence-budget-panel').hidden, true);
  assert.equal(treadling.get('sequence-tradeoff').hidden, true);
});

test('exact crossing-budget breakpoints are inspectable without pretending to preview other drafts', async () => {
  const ui = createUI(); const sourceWif = makeLiftplanWif();
  await ui.open('tradeoff.wif', sourceWif);
  ui.get('sequence-budget').value = '16'; await ui.dispatch('sequence-budget', 'input');
  await ui.click('solve-sequence');
  const record = JSON.parse(await downloadAfterAsyncAction(ui, 'download-sequence-report'));
  const points = record.budgetFrontier.points;
  assert.equal(record.budgetFrontier.completeToChangedCells, 16);
  assert.ok(points.length > 1);
  assert.equal(points.at(-1).changedCells, 8);
  assert.equal(ui.get('sequence-tradeoff-choice').value, String(points.length - 1));
  assert.match(ui.get('sequence-tradeoff-readout').textContent, /最多改 8–16 格：最低罚分 18/u);
  const candidateSummary = ui.get('candidate-summary').textContent;
  await ui.click('sequence-tradeoff-previous');
  assert.equal(ui.get('candidate-summary').textContent, candidateSummary);
  assert.match(ui.get('sequence-tradeoff-readout').textContent, /不是这个断点的图样/u);
  assert.equal(await ui.download('download-current'), sourceWif);
  assert.equal(ui.get('sequence-budget').value, '16');
  await ui.click('sequence-tradeoff-next');
  assert.equal(ui.get('sequence-tradeoff-next').disabled, true);
  ui.get('sequence-tradeoff-choice').value = '0'; await ui.dispatch('sequence-tradeoff-choice', 'input');
  assert.equal(ui.get('sequence-tradeoff-previous').disabled, true);
  assert.match(ui.get('sequence-tradeoff-choice').getAttribute('aria-valuetext'), /最多改 0 格，最低罚分 40/u);
  await ui.click('sequence-tradeoff-use');
  assert.equal(ui.get('sequence-budget').value, '0');
  assert.equal(ui.get('workspace-content').dataset.view, 'repair');
  assert.equal(ui.get('candidate-panel').hidden, true);
  assert.equal(ui.get('sequence-tradeoff').hidden, true);
  assert.match(ui.get('task-status').textContent, /候选已清除，当前 WIF 未改/u);
  assert.equal(await ui.download('download-current'), sourceWif);
  await ui.click('solve-sequence');
  assert.equal(ui.get('sequence-minimum').textContent, '40');
  assert.equal(ui.get('sequence-edits').textContent, '0');
  const project = JSON.parse(await ui.download('download-project'));
  assert.equal(project.maxChangedCells, 0);
  assert.equal(Object.hasOwn(project, 'budgetFrontier'), false);
  assert.equal(project.source, sourceWif);
});

test('shaft reduction stays separate from repair and can download or stage an independent new project', async () => {
  const ui = createUI(); const sourceWif = makeLiftplanWif('Reduction source', 4);
  await ui.open('reduction.wif', sourceWif);
  assert.equal(ui.get('shaft-reduction-panel').hidden, false);
  ui.get('reduction-shafts').value = '2'; await ui.dispatch('reduction-shafts', 'change');
  await ui.click('reduce-shafts');
  assert.match(ui.get('reduction-status').textContent, /精确最少改/u);
  assert.match(ui.get('reduction-floats').textContent, /F=3/u);
  assert.equal(ui.get('reduce-shafts-float').disabled, false);
  assert.equal(ui.get('reduction-allow-plain-weave').disabled, false);
  ui.get('reduction-allow-plain-weave').checked = true;
  await ui.dispatch('reduction-allow-plain-weave', 'change');
  assert.match(ui.get('task-status').textContent, /允许纯平纹/u);
  await ui.click('reduce-shafts-float');
  assert.match(ui.get('reduction-float-cost').textContent, /当前 F 的超长段为零/u);
  assert.match(ui.get('reduction-structure').textContent, /组织结构指纹/u);
  assert.equal(ui.get('reduction-status').textContent.includes('按当前 F 重选'), true);
  const reduction = reduceWholeDraftShafts(sourceWif, 2);
  const expectedFloat = optimizeReducedShaftFloats(sourceWif, reduction, 3, {lockedPicks: [], protectedRegions: []});
  const floatWif = await ui.download('download-reduction');
  assert.deepEqual(parseWholeWif(floatWif).cells, expectedFloat.cells);
  await ui.click('reduction-float-base');
  assert.match(ui.get('reduction-status').textContent, /精确最少改/u);
  assert.equal(ui.get('candidate-panel').hidden, true);
  const reduced = await ui.download('download-reduction');
  assert.deepEqual(parseWholeWif(reduced).cells, parseWholeWif(sourceWif).cells);
  await ui.click('reduce-shafts-float');
  await ui.click('open-reduction');
  assert.equal(ui.get('replace-panel').hidden, false);
  assert.match(ui.get('replace-details').textContent, /独立新工程/u);
  await ui.click('replace-confirm');
  assert.equal(ui.get('source-name').textContent, 'reduction-2shafts-rethreaded.wif');
  assert.equal(await ui.download('download-current'), floatWif);
  assert.match(ui.get('source-meta').textContent, /2 综/u);
});

test('rethread plain-weave choice is cleared when a different WIF is opened', async () => {
  const ui = createUI(); const first = makeLiftplanWif('First source', 4); const second = makeLiftplanWif('Second source', 4);
  await ui.open('first.wif', first);
  ui.get('reduction-allow-plain-weave').checked = true;
  await ui.dispatch('reduction-allow-plain-weave', 'change');
  assert.equal(ui.get('reduction-allow-plain-weave').checked, true);
  await ui.open('second.wif', second);
  assert.equal(ui.get('reduction-allow-plain-weave').checked, false);
});

test('opening a generated rethread project stays unsaved until its project is exported', async () => {
  const ui = createUI(); await ui.open('source.wif', makeLiftplanWif('Generated rethread', 8));
  ui.get('reduction-shafts').value = '2'; await ui.dispatch('reduction-shafts', 'change');
  await ui.click('reduce-shafts'); await ui.click('open-reduction'); await ui.click('replace-confirm');
  assert.equal(ui.downloads.length, 0);
  assert.match(ui.get('workspace-state').textContent, /工程有未导出更改/u);
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  const generated = await ui.download('download-current');
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  await ui.open('other.wif', makeWif('Next input', 8));
  assert.equal(ui.get('replace-panel').hidden, false);
  await ui.click('replace-cancel');
  assert.equal(await ui.download('download-current'), generated);
  await ui.download('download-project');
  assert.equal(ui.beforeUnload().defaultPrevented, false);
  await ui.open('other.wif', makeWif('Next input', 8));
  assert.equal(ui.get('replace-panel').hidden, true);
  assert.equal(ui.get('source-name').textContent, 'other.wif');
});

test('consistent dual WIF edits retain both representations through review, saved project, handoff and undo', async () => {
  const sourceWif = withConsistentLiftplan(makeWif('Dual source', 8));
  const ui = createUI(); await ui.open('dual.wif', sourceWif);
  assert.equal(ui.get('source-mechanism').hidden, false);
  assert.match(ui.get('source-mechanism').textContent, /按原系综同步更新提综/u);
  assert.equal(ui.get('preview-pick').disabled, false);
  assert.equal(ui.get('solve-sequence').disabled, false);
  assert.equal(ui.get('sequence-budget-panel').hidden, true);
  assert.match(ui.get('sequence-eligibility').textContent, /不删掉任一表示/u);
  await ui.click('lock-pick');
  assert.equal(ui.get('preview-pick').disabled, true);
  await ui.click('lock-pick');
  ui.get('pick-treadles').value = '2'; await ui.click('preview-pick');
  assert.equal(ui.get('candidate-panel').hidden, false);
  assert.equal(await ui.download('download-current'), sourceWif);
  await ui.click('accept-candidate');
  const adopted = await ui.download('download-current'); const model = parseWholeWif(adopted);
  assert.equal(model.mode, 'both');
  assert.deepEqual(model.treadling[0], [2]); assert.deepEqual(model.liftplan[0], [2]);
  assert.match(adopted, /retain this source note/u);
  assert.equal(await ui.download('download-original'), sourceWif);
  await ui.click('review');
  assert.equal(ui.get('review').disabled, false);
  assert.match(await ui.download('download-review'), /双表示模式.*提综按原系综同步/u);
  const saved = await ui.download('download-project'); const reopened = createUI();
  await reopened.open('dual-project.json', saved);
  assert.equal(await reopened.download('download-current'), adopted);
  assert.equal(await reopened.download('download-original'), sourceWif);
  await reopened.open('returned.wif', adopted, 'handoff-file');
  assert.match(reopened.get('handoff-summary').textContent, /全部交点按原坐标相同/u);
  const invalid = adopted.replace('[LIFTPLAN]\n1=2', '[LIFTPLAN]\n1=1');
  await reopened.open('conflicting.wif', invalid);
  assert.match(reopened.get('task-status').textContent, /不一致/u);
  assert.equal(await reopened.download('download-current'), adopted);
  await ui.click('undo-adoption');
  assert.equal(await ui.download('download-current'), sourceWif);
});

test('rethread local and whole-draft canvases show the displayed F candidate, not the least-edit draft', async () => {
  const ui = createUI(); const sourceWif = makeLiftplanWif('Actual displayed reduction', 4);
  await ui.open('displayed.wif', sourceWif);
  ui.get('reduction-shafts').value = '2'; await ui.dispatch('reduction-shafts', 'change');
  await ui.click('reduce-shafts');
  const base = reduceWholeDraftShafts(sourceWif, 2);
  const expected = optimizeReducedShaftFloats(sourceWif, base, 3, {allowPlainWeave: false});
  assert.equal(expected.status, 'optimal');
  assert.notDeepEqual(expected.cells, base.cells);
  ui.get('reduction-after').context.drawCommands = [];
  await ui.click('reduce-shafts-float');
  const fills = ui.get('reduction-after').context.drawCommands.filter(command => command.kind === 'fill');
  assert.deepEqual(fills.map(command => command.color), expected.cells.map(value => value ? '#284d67' : '#f0e9db'));
  ui.get('reduction-overview-changes').checked = false;
  await ui.dispatch('reduction-overview-changes', 'change');
  const pixels = ui.get('reduction-overview-after').context.lastDrawnImage.context.lastImage;
  assert.deepEqual([...pixels], expected.cells.flatMap(value => value ? [40, 77, 103, 255] : [240, 233, 219, 255]));
  await ui.dispatch('reduction-overview-after', 'keydown', {key: 'ArrowDown'});
  const location = ui.get('reduction-readout').textContent.split('：')[0];
  await ui.click('reduction-float-base');
  assert.equal(ui.get('reduction-readout').textContent.split('：')[0], location);
  const originalPixels = ui.get('reduction-overview-after').context.lastDrawnImage.context.lastImage;
  assert.deepEqual([...originalPixels], base.cells.flatMap(value => value ? [40, 77, 103, 255] : [240, 233, 219, 255]));
  assert.equal(await ui.download('download-current'), sourceWif);
});

test('whole-draft rethread navigation sends exact edge windows for explicit protection and recomputation', async () => {
  const ui = createUI(); const sourceWif = makeLiftplanWif('Protect from comparison', 24);
  await ui.open('protect-window.wif', sourceWif);
  ui.get('reduction-shafts').value = '2'; await ui.dispatch('reduction-shafts', 'change');
  await ui.click('reduce-shafts');
  const map = ui.get('reduction-overview-after').context; const [left, top, width, height] = map.lastDrawRectangle;
  const firstLocation = ui.get('reduction-readout').textContent;
  await ui.dispatch('reduction-overview-after', 'click', {clientX: 0, clientY: 0});
  assert.equal(ui.get('reduction-readout').textContent, firstLocation);
  await ui.dispatch('reduction-overview-after', 'click', {clientX: left + width * 23.5 / 24, clientY: top + height * 23.5 / 24});
  assert.match(ui.get('reduction-readout').textContent, /第 24 梭、第 24 根经线/u);
  assert.equal(ui.get('reduction-pick').value, '23');
  assert.match(ui.get('reduction-range').textContent, /第 9–24 梭，第 9–24 根经线/u);
  await ui.click('reduction-protect-window');
  assert.equal(ui.get('workspace-content').dataset.view, 'protect');
  assert.match(ui.get('task-status').textContent, /尚未添加保护/u);
  assert.equal(ui.get('region-start-row').value, '9');
  assert.equal(ui.get('region-end-row').value, '24');
  assert.equal(ui.get('region-start-column').value, '9');
  assert.equal(ui.get('region-end-column').value, '24');
  assert.deepEqual(JSON.parse(await ui.download('download-project')).protectedRegions ?? [], []);
  await ui.dispatch('region-form', 'submit');
  assert.equal(ui.get('reduction-results').hidden, true);
  const saved = JSON.parse(await ui.download('download-project'));
  assert.deepEqual(saved.protectedRegions, [{startRow: 8, endRow: 23, startColumn: 8, endColumn: 23}]);
  assert.equal(saved.source, sourceWif);
  await ui.click('workspace-repair'); await ui.click('reduce-shafts');
  assert.match(ui.get('reduction-window-impact').textContent, /已有硬保护/u);
  const reduced = parseWholeWif(await ui.download('download-reduction'));
  const original = parseWholeWif(sourceWif);
  for (let row = 8; row < 24; row += 1) for (let column = 8; column < 24; column += 1) {
    const index = row * 24 + column; assert.equal(reduced.cells[index], original.cells[index]);
  }
  assert.equal(await ui.download('download-current'), sourceWif);
});

test('treadle reduction stays separate from rethreading and exports an unchanged-drawdown WIF', async () => {
  const ui = createUI();
  const sourceWif = makeWif('Treadle reduction source', 8);
  await ui.open('treadle-source.wif', sourceWif);
  assert.equal(ui.get('treadle-reduction-panel').hidden, false);
  ui.get('treadle-limit').value = '2';
  ui.get('treadle-press-limit').value = '1';
  await ui.dispatch('treadle-press-limit', 'change');
  await ui.click('reduce-treadles');
  assert.match(ui.get('treadle-reduction-status').textContent, /找到 2 个新踏板/u);
  assert.equal(ui.get('treadle-tieup-rows').children.length, 2);
  assert.equal(ui.get('treadle-pick-rows').children.length, 8);
  const exported = await ui.download('download-treadle-wif');
  const sourceModel = parseWholeWif(sourceWif);
  const exportedModel = parseWholeWif(exported);
  assert.deepEqual(exportedModel.cells, sourceModel.cells);
  assert.deepEqual(exportedModel.threading, sourceModel.threading);
  assert.equal(exportedModel.treadles, 2);
  assert.equal(ui.get('workspace-undo').disabled, true);
  await ui.open('next-treadle-source.wif', makeWif('Next source', 8));
  assert.equal(ui.get('treadle-reduction-results').hidden, true);
  assert.equal(ui.get('treadle-limit').disabled, false);
});

test('treadle reduction exports a matching print sheet for the same generated WIF', async () => {
  const ui = createUI();
  const sourceWif = makeWif('Treadle print source', 8);
  await ui.open('treadle-print.wif', sourceWif);
  ui.get('treadle-limit').value = '2';
  ui.get('treadle-press-limit').value = '1';
  await ui.dispatch('treadle-press-limit', 'change');
  await ui.click('reduce-treadles');
  assert.equal(ui.get('download-treadle-sheet').disabled, false);
  const before = parseWholeWif(sourceWif);
  const printSheet = await ui.download('download-treadle-sheet');
  assert.match(printSheet, /踏板系综对照/u);
  assert.match(printSheet, /同时踩的 WIF 踏板号/u);
  assert.match(printSheet, /完整原 WIF 穿综/u);
  assert.equal((printSheet.match(/<tr data-pick=/gu) ?? []).length, before.rows);
  assert.equal((printSheet.match(/<tr data-end=/gu) ?? []).length, before.columns);
  assert.equal(ui.get('task-status').textContent.includes('当前稿、工程及撤销历史未改'), true);
});

test('treadle handoff ZIP binds the configuration WIF and loom-side sheet with file hashes', async () => {
  const ui = createUI();
  const sourceWif = makeWif('Packaged treadle source', 8);
  await ui.open('treadle-package.wif', sourceWif);
  ui.get('treadle-limit').value = '2';
  ui.get('treadle-press-limit').value = '1';
  await ui.dispatch('treadle-press-limit', 'change');
  await ui.click('reduce-treadles');
  const archive = await downloadAfterAsyncAction(ui, 'download-treadle-package', true, false);
  const bundle = await handoffPackage.readHandoffPackage(archive);
  const generated = parseWholeWif(bundle.currentWif);
  const original = parseWholeWif(sourceWif);
  assert.equal(generated.treadles, 2);
  assert.deepEqual(generated.cells, original.cells);
  assert.match(bundle.sheetHtml, /踏板系综对照/u);
  assert.match(bundle.sheetHtml, /完整原 WIF 穿综/u);
  assert.equal(bundle.risingShed, original.risingShed);
  assert.equal(bundle.manifest.shaftOrder, null);
  assert.equal(bundle.manifest.floatLimit, 3);
  assert.equal(bundle.treadlePlan.kind, 'fixed-threading-treadle-plan');
  assert.equal(bundle.treadlePlan.maxTreadles, 2);
  assert.equal(bundle.treadlePlan.maxPressed, 1);
  assert.equal(bundle.treadlePlan.actualTreadles, 2);
  assert.equal(bundle.treadlePlan.generatedWifSha256, bundle.manifest.files['current.wif'].sha256);
  assert.match(ui.get('task-status').textContent, /SHA-256 清单/u);
  assert.equal(ui.get('workspace-undo').disabled, true);
});

test('open Pankratz draft survives configuration delivery, source verification and regenerated print handoff', async () => {
  const sender = createUI();
  await sender.open('pankratz.wif', openSampleWif);
  sender.get('treadle-limit').value = '8'; sender.get('treadle-press-limit').value = '2';
  await sender.dispatch('treadle-press-limit', 'change');
  await sender.click('reduce-treadles');
  assert.match(sender.get('treadle-reduction-status').textContent, /找到 4 个新踏板（上限 8）.*证明踏板数最少/u);
  const archive = await downloadAfterAsyncAction(sender, 'download-treadle-package', true, false);
  const bundle = await handoffPackage.readHandoffPackage(archive);
  const receiver = createUI();
  await receiver.open('pankratz-treadle-handoff.zip', archive);
  await waitForUI(receiver, () => !receiver.get('treadle-delivery').hidden);
  assert.match(receiver.get('task-status').textContent, /这是踏板配置交付包/u);
  assert.match(receiver.get('treadle-delivery-summary').textContent, /没有重新求解或声称踏板数最少/u);
  assert.match(receiver.get('treadle-delivery-verification').textContent, /原稿尚未核对/u);
  assert.equal(receiver.get('delivery-pick-rows').children.length, 24);
  assert.equal(receiver.get('delivery-tieup-rows').children.length, 4);
  assert.equal(receiver.get('treadle-source-hash').textContent, bundle.treadlePlan.sourceWifSha256);
  assert.equal(receiver.get('treadle-reduction-results').hidden, true);
  await receiver.open('same-structure-different-bytes.wif', openSampleWif + '\n', 'verify-treadle-source-file');
  await waitForUI(receiver, () => !receiver.get('verify-treadle-source-file').disabled);
  assert.match(receiver.get('treadle-delivery-verification').textContent, /未通过原稿核对/u);
  assert.equal(await receiver.download('download-current'), bundle.currentWif);
  await receiver.open('pankratz.wif', openSampleWif, 'verify-treadle-source-file');
  await waitForUI(receiver, () => !receiver.get('verify-treadle-source-file').disabled);
  assert.match(receiver.get('treadle-delivery-verification').textContent, /原稿核对通过.*1152 个交点/u);
  const sheet = await downloadAfterAsyncAction(receiver, 'download-delivery-sheet');
  assert.match(sheet, /同时踩的 WIF 踏板号/u);
  assert.equal((sheet.match(/<tr data-pick=/gu) ?? []).length, 24);
  const repacked = await handoffPackage.readHandoffPackage(
    await downloadAfterAsyncAction(receiver, 'download-delivery-package', true, false));
  assert.equal(repacked.currentWif, bundle.currentWif);
  assert.deepEqual(repacked.treadlePlan, bundle.treadlePlan);
  const model = parseWholeWif(bundle.currentWif);
  receiver.get('pick-treadles').value = model.treadling[0].includes(1) ? '2' : '1';
  await receiver.click('preview-pick'); await receiver.click('accept-candidate');
  assert.match(receiver.get('treadle-delivery-summary').textContent, /当前 WIF 已改变/u);
  assert.equal(receiver.get('download-delivery-package').disabled, true);
  await receiver.click('undo-adoption');
  assert.equal(receiver.get('download-delivery-package').disabled, false);
  assert.match(receiver.get('treadle-delivery-verification').textContent, /原稿核对通过/u);
});

test('complete project saves the treadle record and original WIF through edits, reopen and undo', async () => {
  const sourceWif = makeWif('Durable treadle source', 8);
  const sender = createUI();
  await sender.open('durable-source.wif', sourceWif);
  sender.get('treadle-limit').value = '2'; sender.get('treadle-press-limit').value = '1';
  await sender.dispatch('treadle-press-limit', 'change'); await sender.click('reduce-treadles');
  const handoff = await handoffPackage.readHandoffPackage(
    await downloadAfterAsyncAction(sender, 'download-treadle-package', true, false));
  const receiver = createUI();
  await receiver.open('durable-handoff.zip', await handoffPackage.createHandoffPackage({
    currentWif: handoff.currentWif, sheetHtml: handoff.sheetHtml, shaftOrder: handoff.shaftOrder,
    risingShed: handoff.risingShed, floatLimit: handoff.floatLimit, treadlePlan: handoff.treadlePlan}));
  await waitForUI(receiver, () => !receiver.get('treadle-delivery').hidden);
  await receiver.open('durable-source.wif', sourceWif, 'verify-treadle-source-file');
  await waitForUI(receiver, () => receiver.get('treadle-delivery-verification').textContent.includes('原稿核对通过'));
  const firstProject = JSON.parse(await receiver.download('download-project'));
  assert.equal(firstProject.version, 7);
  assert.deepEqual(firstProject.treadlePlan, handoff.treadlePlan);
  assert.equal(firstProject.treadleSourceWif, sourceWif);
  assert.equal(firstProject.originalSource, handoff.currentWif);
  const reopened = createUI();
  await reopened.open('durable-project.json', JSON.stringify(firstProject));
  await waitForUI(reopened, () => !reopened.get('treadle-delivery').hidden);
  assert.match(reopened.get('task-status').textContent, /完整工程已恢复踏板配置来源记录/u);
  assert.match(reopened.get('treadle-delivery-verification').textContent, /原稿核对通过/u);
  const tamperedProject = {...firstProject, treadleSourceWif: sourceWif + String.fromCharCode(10)};
  const rejected = createUI();
  await rejected.open('wrong-source-project.json', JSON.stringify(tamperedProject));
  await waitForUI(rejected, () => /sourceWifSha256/u.test(rejected.get('task-status').textContent));
  assert.equal(rejected.get('download-current').disabled, true);
  const generated = parseWholeWif(handoff.currentWif);
  reopened.get('pick-treadles').value = generated.treadling[0].includes(1) ? '2' : '1';
  await reopened.click('preview-pick'); await reopened.click('accept-candidate');
  assert.equal(reopened.get('download-delivery-package').disabled, true);
  const editedProject = JSON.parse(await reopened.download('download-project'));
  assert.equal(editedProject.version, 7);
  assert.deepEqual(editedProject.treadlePlan, handoff.treadlePlan);
  assert.equal(editedProject.treadleSourceWif, sourceWif);
  assert.equal(editedProject.originalSource, handoff.currentWif);
  const editedReopen = createUI();
  await editedReopen.open('edited-project.json', JSON.stringify(editedProject));
  await waitForUI(editedReopen, () => !editedReopen.get('treadle-delivery').hidden);
  assert.match(editedReopen.get('treadle-delivery-summary').textContent, /当前 WIF 已改变/u);
  assert.equal(editedReopen.get('download-delivery-package').disabled, true);
  assert.equal(await editedReopen.download('download-original'), handoff.currentWif);
  await editedReopen.click('undo-adoption');
  assert.equal(editedReopen.get('download-delivery-package').disabled, false);
  assert.match(editedReopen.get('treadle-delivery-verification').textContent, /原稿核对通过/u);
});

test('false treadle delivery metadata never replaces the loaded draft or its verified context', async () => {
  const sender = createUI();
  await sender.open('pankratz.wif', openSampleWif);
  sender.get('treadle-limit').value = '4'; sender.get('treadle-press-limit').value = '2';
  await sender.dispatch('treadle-press-limit', 'change'); await sender.click('reduce-treadles');
  const archive = await downloadAfterAsyncAction(sender, 'download-treadle-package', true, false);
  const bundle = await handoffPackage.readHandoffPackage(archive);
  const forged = await handoffPackage.createHandoffPackage({...bundle,
    treadlePlan: {...bundle.treadlePlan, actualTreadles: 3}});
  const ui = createUI();
  await ui.open('valid.zip', archive);
  await waitForUI(ui, () => !ui.get('treadle-delivery').hidden);
  await ui.open('invalid.zip', forged);
  await waitForUI(ui, () => /保持不变/u.test(ui.get('task-status').textContent));
  assert.equal(ui.get('source-name').textContent, 'valid.zip');
  assert.match(ui.get('treadle-delivery-summary').textContent, /已恢复 4 踏配置/u);
  assert.equal(await ui.download('download-current'), bundle.currentWif);
  assert.equal(ui.get('replace-panel').hidden, true);
});

test('named checkpoints compare, survive a project reopen and restore with one-step undo', async () => {
  const source = makeWif('Named checkpoint source', 6);
  const ui = createUI();
  await ui.open('checkpoint.wif', source);
  ui.get('checkpoint-name').value = '织前基准';
  await ui.click('checkpoint-save');
  assert.equal(ui.get('checkpoint-select').children.length, 1);
  ui.get('pick-treadles').value = '2';
  await ui.click('preview-pick');
  await ui.click('accept-candidate');
  assert.notEqual(await ui.download('download-current'), source);
  await ui.click('checkpoint-compare');
  await waitForUI(ui, () => /交点不同/u.test(ui.get('checkpoint-status').textContent));
  assert.match(ui.get('checkpoint-status').textContent, /交点不同/u);
  const projectText = await ui.download('download-project');
  const reopened = createUI();
  await reopened.open('checkpoint-project.json', projectText);
  assert.equal(reopened.get('checkpoint-select').children.length, 1);
  assert.equal(reopened.get('checkpoint-select').options[0].textContent, '织前基准');
  await reopened.click('checkpoint-restore');
  await waitForUI(reopened, () => reopened.get('task-status').textContent.includes('已恢复版本'));
  assert.equal(await reopened.download('download-current'), source);
  assert.equal(reopened.get('undo-adoption').disabled, false);
  await reopened.click('undo-adoption');
  assert.notEqual(await reopened.download('download-current'), source);
});

test('adopting a reviewed WIF keeps named checkpoints inside the saved project', async () => {
  const source = makeWif('Checkpoint handoff source', 6);
  const returned = source.replace('[TREADLING]\n1=1', '[TREADLING]\n1=2');
  const ui = createUI();
  await ui.open('checkpoint-handoff.wif', source);
  ui.get('checkpoint-name').value = 'pre-CAD';
  await ui.click('checkpoint-save');
  await ui.download('download-project');
  await ui.open('returned.wif', returned, 'handoff-file');
  await ui.click('adopt-handoff');
  const projectText = await ui.download('download-project');
  assert.equal(JSON.parse(projectText).version, 8);
  assert.deepEqual(JSON.parse(projectText).checkpoints, [{name: 'pre-CAD', source}]);
  const reopened = createUI();
  await reopened.open('returned-project.json', projectText);
  assert.equal(reopened.get('checkpoint-select').children.length, 1);
  assert.equal(reopened.get('checkpoint-select').options[0].textContent, 'pre-CAD');
});

test('exporting a named checkpoint writes its exact independent WIF without changing the current project', async () => {
  const source = makeWif('Checkpoint WIF copy', 6);
  const ui = createUI();
  await ui.open('loom-copy.wif', source);
  assert.equal(ui.get('checkpoint-export').disabled, true);
  ui.get('checkpoint-name').value = 'Before / loom';
  await ui.click('checkpoint-save');
  ui.get('pick-treadles').value = '2';
  await ui.click('preview-pick');
  await ui.click('accept-candidate');
  const current = await ui.download('download-current');
  assert.notEqual(current, source);
  const exported = await ui.download('checkpoint-export');
  assert.equal(exported, source);
  assert.equal(ui.downloads.at(-1).name, 'loom-copy-snapshot-01-Before-loom.wif');
  assert.equal(await ui.download('download-current'), current);
  assert.equal(ui.get('checkpoint-select').children.length, 1);
  assert.equal(ui.beforeUnload().defaultPrevented, true);
  assert.match(ui.get('task-status').textContent, /当前稿、快照、工程保存状态与撤销均未改变/u);
});

test('opt-in local recovery restores the complete draft and refuses a stale cross-tab deletion', async () => {
  const indexedDB = fakeIndexedDb();
  const store = projectRecovery.createProjectRecoveryStore(indexedDB);
  const ui = createUI(new Map(), {indexedDB});
  await waitForUI(ui, () => ui.get('recovery-toggle').disabled === false);
  assert.equal(ui.get('recovery-toggle').textContent, '启用本机恢复');
  await ui.open('recovery-source.wif', openSampleWif);
  await ui.click('recovery-toggle');
  let record;
  for (let attempt = 0; attempt < 100; attempt += 1) {
    record = await store.read();
    if (record) break;
    await new Promise(resolve => setTimeout(resolve, 5));
  }
  assert.ok(record);
  assert.equal(project.readFullProject(JSON.parse(record.projectText)).source, openSampleWif);
  assert.equal(record.name, 'recovery-source.wif');

  ui.get('float-limit').value = '5';
  await ui.dispatch('float-limit', 'input');
  await ui.flushRecovery();
  record = await store.read();
  assert.equal(project.readFullProject(JSON.parse(record.projectText)).limit, 5);

  const restored = createUI(new Map(), {indexedDB});
  await waitForUI(restored, () => restored.get('recovery-open').hidden === false);
  await restored.click('recovery-open');
  assert.equal(restored.get('source-name').textContent, 'recovery-source.wif');
  assert.match(restored.get('source-meta').textContent, /48 根经线 × 24 梭/u);
  assert.equal(restored.beforeUnload().defaultPrevented, true, 'restored work remains explicitly unsaved');

  const replacement = await store.write(record.version, {name: '另一标签的新版本', projectText: record.projectText});
  await restored.click('recovery-delete');
  await restored.click('recovery-delete-confirm');
  const finalRecord = await store.read();
  assert.equal(finalRecord.version, replacement.version);
  assert.equal(finalRecord.name, '另一标签的新版本');
  assert.match(restored.get('recovery-status').textContent, /副本已变更/u);
});

test('Megado 16-shaft preflight converts the real WIF, exports its safe filename and binds a JSON report', async () => {
  const ui = createUI();
  await ui.open('pankratz-herringbone.wif', openSampleWif);
  ui.get('megado-capacity').value = '16';
  await ui.dispatch('megado-capacity', 'input');
  ui.get('megado-filename').value = 'Pankratz01.wif';
  await ui.dispatch('megado-filename', 'input');
  await ui.click('megado-check');
  assert.match(ui.get('megado-summary').textContent, /可另存独立 LIFTPLAN WIF/u);
  assert.equal(ui.get('megado-download-wif').disabled, false);
  const wif = await ui.downloadUnconfirmed('megado-download-wif');
  const converted = parseWholeWif(wif);
  assert.equal(converted.mode, 'liftplan');
  assert.equal(converted.columns, 48);
  assert.equal(converted.rows, 24);
  assert.deepEqual(converted.cells, parseWholeWif(openSampleWif).cells);
  assert.equal(ui.downloads.at(-1).name, 'Pankratz01.wif');
  const reportText = await downloadAfterAsyncAction(ui, 'megado-download-report');
  const report = JSON.parse(reportText);
  assert.equal(report.schema, 'everday-floatkeeper-megado-handoff');
  assert.equal(report.target.shaftCapacity, 16);
  assert.equal(report.source.mode, 'tieup');
  assert.equal(report.output.filename, 'Pankratz01.wif');
  assert.equal(report.output.format, 'WIF 1.1 / LIFTPLAN');
  assert.equal(report.output.sha256.length, 64);
  assert.equal(report.source.sha256, await (async () => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(openSampleWif))),
    byte => byte.toString(16).padStart(2, '0')).join(''))());
  assert.equal(reportText.includes(openSampleWif), false);
  assert.equal(ui.downloads.at(-1).name, 'Pankratz01_handoff.json');
  assert.equal(JSON.parse(await ui.downloadUnconfirmed('download-project')).source, openSampleWif,
    'Megado exports must not mutate the source project');
});

test('Megado preflight blocks undocumented filenames without making a compatibility claim', async () => {
  const ui = createUI();
  await ui.open('pankratz-herringbone.wif', openSampleWif);
  ui.get('megado-capacity').value = '32';
  await ui.dispatch('megado-capacity', 'input');
  ui.get('megado-filename').value = 'Pankratz-01.wif';
  await ui.dispatch('megado-filename', 'input');
  await ui.click('megado-check');
  assert.match(ui.get('megado-summary').textContent, /预检未通过/u);
  assert.equal(ui.get('megado-download-wif').disabled, true);
  assert.match(ui.get('megado-blockers').textContent, /ASCII/u);
  assert.match(ui.get('megado-warnings').textContent, /兼容性或机台验证/u);
});

test('Megado stock preflight needs an explicit physical shaft order and reports heddle-by-heddle shortfalls', async () => {
  const ui = createUI();
  await ui.open('pankratz-herringbone.wif', openSampleWif);
  ui.get('megado-capacity').value = '16';
  await ui.dispatch('megado-capacity', 'input');
  ui.get('megado-filename').value = 'Pankratz01.wif';
  await ui.dispatch('megado-filename', 'input');
  await ui.click('megado-check');
  await ui.click('megado-stock-build');
  assert.match(ui.get('megado-stock-summary').textContent, /在上方声明/u, ui.get('task-status').textContent
    + ' / ' + ui.get('megado-stock-summary').textContent + ' / ' + ui.get('megado-stock-results').hidden);
  assert.equal(ui.get('megado-stock-compare').disabled, true);

  ui.get('megado-stock-positions').value = '2,4,8,16';
  await ui.dispatch('megado-stock-positions', 'input');
  await ui.click('megado-stock-build');
  const rows = ui.get('megado-stock-rows').children;
  assert.equal(rows.length, 16);
  assert.deepEqual(rows.slice(0, 4).map(row => [row.children[0].textContent, row.children[1].textContent,
    row.children[2].textContent]), [['1', '本稿不使用', '0 根'], ['2', 'WIF 1', '12 根'],
    ['3', '本稿不使用', '0 根'], ['4', 'WIF 2', '12 根']]);
  assert.equal(rows[7].children[1].textContent, 'WIF 3');
  assert.equal(rows[15].children[1].textContent, 'WIF 4');

  ui.get('megado-stock-reserve').value = '1';
  await ui.dispatch('megado-stock-reserve', 'input');
  await ui.click('megado-stock-build');
  const currentRows = ui.get('megado-stock-rows').children;
  for (const [position, amount] of [[2, 12], [4, 10], [8, 15], [16, 12]]) {
    const input = currentRows[position - 1].children[3].children[0];
    input.value = String(amount);
    input.dispatch('input');
  }
  await ui.click('megado-stock-compare');
  assert.match(ui.get('megado-stock-summary').textContent, /短缺 5 根/u);
  assert.deepEqual(ui.get('megado-stock-rows').children.slice(0, 4).map(row => row.children[5].textContent),
    ['0 根', '1 根', '0 根', '3 根']);

  const reportText = await downloadAfterAsyncAction(ui, 'megado-download-report');
  const report = JSON.parse(reportText);
  assert.equal(report.heddleInventory.result.status, 'shortage');
  assert.equal(report.heddleInventory.result.totalShortfall, 5);
  assert.deepEqual(report.heddleInventory.shaftPositions, [2, 4, 8, 16]);
  assert.equal(report.heddleInventory.reservePerShaft, 1);
  assert.equal(report.heddleInventory.result.records[0].required, 0);
  assert.equal(report.heddleInventory.result.records[0].installed, null);
  assert.equal(report.source.sha256.length, 64);
  assert.equal(reportText.includes(openSampleWif), false);
  assert.equal(Object.hasOwn(report.heddleInventory, 'source'), false);

  const worksheet = await downloadAfterAsyncAction(ui, 'megado-stock-print');
  assert.equal(ui.downloads.at(-1).name, 'Pankratz01_heddle-stock.html');
  assert.match(worksheet, /Megado 综丝库存清点/u);
  assert.match(worksheet, /<th>2<\/th><td>WIF 1/u);
  assert.match(worksheet, /<th>16<\/th><td>WIF 4/u);
  assert.match(worksheet, new RegExp(report.source.sha256, 'u'));
  assert.match(worksheet, new RegExp(report.output.sha256, 'u'));
  assert.match(worksheet, /短缺合计 5 根/u);
  assert.match(worksheet, /仅用于清点，不改写 WIF 综号或控制器设置/u);
  ui.get('megado-threading-segment').value = '13';
  await ui.dispatch('megado-threading-segment', 'input');
  ui.get('warp-winding-width').value = '10';
  await ui.dispatch('warp-winding-width', 'input');
  ui.get('warp-winding-order').value = 'descending';
  await ui.dispatch('warp-winding-order', 'input');
  ui.get('warp-winding-length').value = '2.5';
  await ui.dispatch('warp-winding-length', 'input');
  const packageBytes = await downloadAfterAsyncAction(ui, 'megado-download-package', true);
  assert.match(ui.get('task-status').textContent, /目标 WIF、逐梭阅读单、色序分束单、分段穿综单/u);
  const bundle = await handoffPackage.readHandoffPackage(packageBytes);
  assert.deepEqual(Object.keys(bundle.manifest.files), ['Pankratz01.wif', 'pick-sheet.html', 'heddle-stock.html', 'threading-check.html', 'warp-winding.html']);
  assert.match(bundle.currentWif, /\[LIFTPLAN\]/u);
  assert.match(bundle.heddleStockHtml, /短缺合计 5 根/u);
  assert.match(bundle.threadingHtml, /第 1 段 · 经线 1–13 · 共 13 根/u);
  assert.match(bundle.threadingHtml, /第 4 段 · 经线 40–48 · 共 9 根/u);
  assert.match(bundle.warpWindingHtml, /分束整经单/u);
  assert.match(bundle.warpWindingHtml, /WIF 编号降序/u);
  assert.match(bundle.warpWindingHtml, /每根假定长度：<strong>2\.5 米<\/strong>/u);
  assert.match(bundle.warpWindingHtml, new RegExp('源 WIF 文本 SHA-256：<code>'
    + createHash('sha256').update(bundle.currentWif).digest('hex') + '<\/code>', 'u'));
  assert.match(bundle.heddleStockHtml, /未知/u);
  assert.equal(bundle.manifest.floatLimit, 3);
  assert.doesNotMatch(worksheet, /<script/u);
  assert.doesNotMatch(worksheet, new RegExp(openSampleWif.slice(0, 48), 'u'));
});
