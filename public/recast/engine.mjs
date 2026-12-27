import { SCORE } from './score.mjs';

function validFirstCast(firstCast) {
  return firstCast === 'A' || firstCast === 'B';
}

export function createState(firstCast = 'A') {
  if (!validFirstCast(firstCast)) throw new TypeError('先由 A 或 B 扮演来者。');
  return { firstCast, pass: 0, cueIndex: -1, phase: 'intro', marks: { stop: null, yield: null } };
}

export function copyMarks(marks = { stop: null, yield: null }) {
  if (!marks || typeof marks !== 'object' || Array.isArray(marks)) throw new TypeError('站位标记无效。');
  for (const kind of ['stop', 'yield']) {
    if (marks[kind] !== null && !SCORE.stage[kind].some((option) => option.id === marks[kind])) {
      throw new TypeError('站位标记无效。');
    }
  }
  return { stop: marks.stop, yield: marks.yield };
}

export function chooseMark(state, kind, id) {
  if (!['stop', 'yield'].includes(kind) || state.pass !== 0 || state.phase !== 'playing'
    || state.cueIndex !== (kind === 'stop' ? 0 : 1) || !SCORE.stage[kind].some((option) => option.id === id)) return state;
  return { ...state, marks: { ...state.marks, [kind]: id } };
}

export function castForRole(state, role) {
  if (!validFirstCast(state.firstCast) || !SCORE.roles.some(({ id }) => id === role)) {
    throw new TypeError('角色分配无效。');
  }
  const firstCast = state.pass === 0 ? state.firstCast : state.firstCast === 'A' ? 'B' : 'A';
  return role === 'arrive' ? firstCast : firstCast === 'A' ? 'B' : 'A';
}

export function advance(state) {
  if (state.phase === 'intro') return { ...state, phase: 'playing', cueIndex: 0 };
  if (state.phase === 'playing' && state.cueIndex < 2 && state.marks[state.cueIndex === 0 ? 'stop' : 'yield'] === null) return state;
  if (state.phase === 'playing' && state.cueIndex < SCORE.cues.length - 1) {
    return { ...state, cueIndex: state.cueIndex + 1 };
  }
  if (state.phase === 'playing') {
    return { ...state, phase: state.pass === 0 ? 'swap' : 'ending' };
  }
  return state;
}

export function switchPass(state) {
  if (state.phase !== 'swap' || state.pass !== 0) return state;
  return { ...state, pass: 1, cueIndex: -1, phase: 'intro' };
}

export function rewind(state) {
  if (state.phase === 'playing') {
    if (state.cueIndex > 0) return { ...state, cueIndex: state.cueIndex - 1 };
    return { ...state, cueIndex: -1, phase: 'intro' };
  }
  if (state.phase === 'swap' || state.phase === 'ending') {
    return { ...state, phase: 'playing', cueIndex: SCORE.cues.length - 1 };
  }
  if (state.phase === 'intro' && state.pass === 1) {
    return { ...state, pass: 0, phase: 'swap', cueIndex: SCORE.cues.length - 1 };
  }
  return state;
}
