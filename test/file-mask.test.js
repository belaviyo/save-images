'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

// guess() derives the name via URL, which a bare vm context lacks
const context = {self: {}, URL};
vm.createContext(context);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../v3/data/utils.js'), 'utf8'), context, {
  filename: 'v3/data/utils.js'
});

const guess = context.self.utils.guess;
const image = dir => ({src: `https://example.test/${dir}/cat.png`, type: 'image/png'});

test('counts repeated names across calls that share indices', () => {
  const indices = {};
  const filenames = ['a', 'b', 'c'].map(dir => guess(image(dir), '[name]_[index][extension]', true, indices).filename);

  assert.deepEqual(filenames, ['cat_1.png', 'cat-2_2.png', 'cat-3_3.png']);
});

test('counts each name on its own', () => {
  const indices = {};
  guess(image('a'), '[name][extension]', true, indices);
  const dog = {src: 'https://example.test/a/dog.png', type: 'image/png'};

  assert.equal(guess(dog, '[name]_[index][extension]', true, indices).filename, 'dog_1.png');
});

test('starts fresh without shared indices', () => {
  guess(image('a'), '[name][extension]');

  assert.equal(guess(image('b'), '[name][extension]').filename, 'cat.png');
});
