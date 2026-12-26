'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const context = {self: {}};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../v3/data/ui/sections.js'), 'utf8'), context, {
  filename: 'v3/data/ui/sections.js'
});

const normalize = context.self.sections.normalize;
const defaults = {size: true, regexp: false};
const plain = value => JSON.parse(JSON.stringify(value));
const markup = fs.readFileSync(path.join(__dirname, '../v3/data/ui/index.html'), 'utf8');

test('uses defaults when no section state has been stored', () => {
  assert.deepEqual(plain(normalize(undefined, defaults)), {
    state: {size: true, regexp: false},
    overrides: {}
  });
});

test('applies stored open and closed choices to known sections', () => {
  assert.deepEqual(plain(normalize({size: false, regexp: true}, defaults)), {
    state: {size: false, regexp: true},
    overrides: {size: false, regexp: true}
  });
});

test('ignores malformed and unknown stored entries', () => {
  const stored = JSON.parse('{"size": false, "regexp": "yes", "unknown": true, "__proto__": false}');
  assert.deepEqual(plain(normalize(stored, defaults)), {
    state: {size: false, regexp: false},
    overrides: {size: false}
  });
  assert.deepEqual(plain(normalize(['size'], defaults)), {
    state: {size: true, regexp: false},
    overrides: {}
  });
});

test('every section toggle has the marker used by the UI script', () => {
  const buttons = markup.match(/<button[^>]*class="section-toggle"[^>]*>/g) || [];
  assert.equal(buttons.length, 12);
  for (const button of buttons) {
    assert.match(button, /data-section-toggle/);
  }
});
