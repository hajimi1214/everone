import assert from 'node:assert/strict';
import test from 'node:test';
import { DAYS, EDITIONS, EVENT } from '../public/fourdays/records.mjs';

test('Four Days Too Soon keeps the two clocks separate', () => {
  assert.equal(EVENT.localDate, '1918-11-11');
  assert.equal(EVENT.parisTime, '11:00');
  assert.equal(EVENT.easternTime, '06:00');
  assert.deepEqual(DAYS.map((day) => day.date), [
    '1918-11-07', '1918-11-08', '1918-11-09', '1918-11-10', '1918-11-11'
  ]);
  assert.equal(EDITIONS.length, 4);
  assert.equal(EDITIONS.filter((edition) => edition.date === '1918-11-07').length, 2);
  assert.equal(EDITIONS.find((edition) => edition.id === 'war-over').kind, 'premature');
  assert.equal(EDITIONS.find((edition) => edition.id === 'peace').date, EVENT.localDate);
});

test('every exhibit card has a stable source locator and declared boundary', () => {
  for (const edition of EDITIONS) {
    assert.match(edition.url, /^https:\/\/www\.loc\.gov\/resource\//);
    assert.ok(edition.locator.length > 5);
    assert.ok(edition.note.length > 30);
    assert.ok(edition.headline.length > 2);
    assert.ok(edition.chineseHeadline.length > 1);
  }
});
