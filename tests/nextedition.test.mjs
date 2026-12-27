import assert from 'node:assert/strict';
import test from 'node:test';
import { STORY } from '../public/nextedition/story.mjs';

test('Next Edition is a finished two-view story across eight fixed moments', () => {
  assert.equal(STORY.moments.length, 8);
  assert.equal(STORY.moments.map((moment) => moment.id).join(','), 'drying,roster,bench,proof,two-pages,insert,shutdown,morning');
  assert.ok(STORY.moments.every((moment) => moment.pages.length === 2));
  assert.ok(STORY.moments.every((moment) => moment.pages[0].person !== moment.pages[1].person));
  assert.equal(new Set(STORY.moments.flatMap((moment) => moment.pages.map((page) => page.id))).size, 16);
  assert.deepEqual(STORY.moments.map((moment) => moment.time), [
    '19:20', '20:00', '20:35', '21:10', '21:45', '22:20', '23:05', '次日 06:40'
  ]);
});

test('every page and coda contain authored prose; exported source can be fully read', () => {
  const paragraphs = [
    ...STORY.prologue,
    ...STORY.moments.flatMap((moment) => moment.pages.flatMap((page) => page.paragraphs)),
    ...STORY.epilogue
  ];
  assert.ok(paragraphs.length >= 70);
  assert.ok(paragraphs.every((paragraph) => typeof paragraph === 'string' && paragraph.trim().length > 0));
  assert.ok(paragraphs.join('').length > 5000);
  assert.match(STORY.colophon, /原创虚构/);
});
