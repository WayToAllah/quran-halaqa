import { test } from 'node:test';
import assert from 'node:assert/strict';
import { accept, available, destination, initial, invitationNumber } from './model.ts';

test('route each account to its own entry point', () => {
  const demo = initial();
  demo.accounts.push({ id: 'new', name: 'مريم', mail: 'new@example.test' });
  assert.equal(destination(demo, 'new'), 'start');
  assert.equal(destination(demo, 'ahmed'), 'isha');
  assert.equal(destination(demo, 'omar'), 'choose');
  assert.deepEqual(
    available(demo, 'omar').map((c) => c.id),
    ['fajr', 'asr', 'maghrib'],
  );
});

test('last used circle is per account and must still be accessible', () => {
  const demo = initial();
  demo.recent.omar = 'maghrib';
  assert.equal(destination(demo, 'omar'), 'maghrib');
  assert.equal(destination(demo, 'ahmed'), 'isha');
  demo.circles.find((c) => c.id === 'maghrib').teachers = [];
  assert.equal(destination(demo, 'omar'), 'choose');
});

test('pending circles are invisible until activation, including to invitees', () => {
  const demo = initial();
  demo.circles = [demo.circles[0]];
  demo.circles[0].pending = true;
  assert.equal(destination(demo, 'admin'), 'waiting');
  assert.equal(destination(demo, 'omar'), 'start');
  assert.deepEqual(available(demo, 'admin'), []);
  assert.equal(accept(demo, 'ahmed', '246810'), demo);
});

test('joining adds the invited circle only, keeps existing roles and consumes the code once', () => {
  const demo = initial();
  demo.accounts.push({ id: 'new', name: 'مريم', mail: 'new@example.test' });
  const code = invitationNumber(' ٢٤٦ ٨١٠ ');
  assert.equal(code, '246810');
  const joined = accept(demo, 'ahmed', code);
  assert.deepEqual(
    available(joined, 'ahmed').map((c) => c.id),
    ['fajr', 'isha'],
  );
  assert.equal(joined.circles[0].manager, 'admin');
  assert.equal(joined.invitations[0].usedBy, 'ahmed');
  assert.equal(accept(joined, 'new', code), joined);
  assert.deepEqual(available(joined, 'new'), []);
  assert.deepEqual(initial(), { ...demo, accounts: demo.accounts.slice(0, 3) });
});

test('invalid attempts do not consume a valid invitation', () => {
  const demo = initial();
  assert.equal(accept(demo, 'ahmed', '999999'), demo);
  for (const user of ['omar', 'admin', 'missing']) {
    assert.equal(accept(demo, user, '246810'), demo);
  }
  assert.equal(demo.invitations[0].usedBy, undefined);
});
