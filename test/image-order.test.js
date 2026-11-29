'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const context = {self: {}};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../v3/data/utils.js'), 'utf8'), context, {
  filename: 'v3/data/utils.js'
});

const orderImages = context.self.utils.order;
const names = images => Array.from(images, img => img.name);

test('assigns dense order across frames when discovery positions contain gaps', () => {
  const images = [
    {name: 'B1', frameId: 2, position: 0},
    {name: 'A1', frameId: 0, position: 0},
    {name: 'A3', frameId: 0, position: 2},
    {name: 'B2', frameId: 2, position: 1}
  ];

  const ordered = orderImages(images);

  assert.deepEqual(names(ordered), ['A1', 'A3', 'B1', 'B2']);
  assert.deepEqual(Array.from(ordered, img => img.order), [0, 1, 2, 3]);
  assert.deepEqual(names(images), ['B1', 'A1', 'A3', 'B2']);
});

test('restores discovery order within a single frame', () => {
  const images = [
    {name: '3', frameId: 0, position: 2},
    {name: '1', frameId: 0, position: 0},
    {name: '2', frameId: 0, position: 1}
  ];

  assert.deepEqual(names(orderImages(images)), ['1', '2', '3']);
});

test('sorts non-contiguous frame IDs numerically instead of by arrival', () => {
  const images = [
    {name: 'large', frameId: 4294967297, position: 0},
    {name: 'top', frameId: 0, position: 0},
    {name: 'child', frameId: 5, position: 0}
  ];

  assert.deepEqual(names(orderImages(images)), ['top', 'child', 'large']);
});

test('places images without frame metadata after numbered frames', () => {
  const images = [
    {name: 'unknown', position: 0},
    {name: 'top', frameId: 0, position: 0}
  ];

  assert.deepEqual(names(orderImages(images)), ['top', 'unknown']);
});

test('handles an empty image list', () => {
  assert.deepEqual(Array.from(orderImages([])), []);
});
