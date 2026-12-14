import assert from 'node:assert/strict';
import test from 'node:test';
import { cloneScene, sampleScene } from '../public/presets.mjs';
import {
  exportProject,
  parseProject,
  saveProject,
  validateProject
} from '../public/project.mjs';

function validFixture() {
  return cloneScene(sampleScene);
}

test('default preset satisfies the project schema', () => {
  assert.deepEqual(validateProject(sampleScene), []);
});

test('exported project parses back without changing the scene', () => {
  const scene = validFixture();

  assert.deepEqual(parseProject(exportProject(scene)), scene);
});

test('rejected import leaves the current scenario unchanged', () => {
  const currentScene = validFixture();
  const beforeImport = cloneScene(currentScene);
  const invalidScene = cloneScene(currentScene);
  invalidScene.zones[1].x = 0;
  const document = JSON.stringify({ format: 'commonshade', formatVersion: 1, scene: invalidScene });

  assert.throws(() => parseProject(document), /scene\.zones\[1\]/);
  assert.deepEqual(currentScene, beforeImport);
});

test('invalid project save leaves the existing local copy intact', () => {
  const scene = validFixture();
  const invalidScene = cloneScene(scene);
  invalidScene.zones[0].label = '   ';
  const storage = {
    value: null,
    getItem() {
      return this.value;
    },
    setItem(_key, value) {
      this.value = value;
    }
  };
  const previousStorage = globalThis.localStorage;

  try {
    globalThis.localStorage = storage;
    saveProject(scene);
    const savedBeforeFailure = storage.value;

    assert.throws(() => saveProject(invalidScene), /scene\.zones\[0\]\.label/);
    assert.equal(storage.value, savedBeforeFailure);
  } finally {
    if (previousStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = previousStorage;
  }
});
