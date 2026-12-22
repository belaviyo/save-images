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

const numbered = (images, pattern) => Array.from(context.self.utils.numbered(images, pattern));

const cat = {src: 'https://example.test/photos/cat.png', type: 'image/png', alt: 'Kitty', order: 3};
const dog = {src: 'https://example.test/photos/dog.jpeg', type: 'image/jpeg', alt: 'Rex', order: 7};

test('pads the number to the width of the last one and keeps each guessed extension', () => {
  assert.deepEqual(numbered([cat, dog], 'trip-[#=9]-[name][extension]'), ['trip-09-cat.png', 'trip-10-dog.jpeg']);
});

test('supports the main panel placeholders', () => {
  assert.deepEqual(numbered([cat], '[alt]_[order][extension]'), ['Kitty_3.png']);
});

test('applies other keywords without a number placeholder', () => {
  assert.deepEqual(numbered([cat, dog], '[name]'), ['cat', 'dog']);
});

test('accepts the extension keyword case-insensitively', () => {
  assert.deepEqual(numbered([cat], '[name][EXTENSION]'), ['cat.png']);
});

test('numbers duplicate names and supports the index keyword', () => {
  const duplicate = {src: 'https://example.test/other/cat.png', type: 'image/png', order: 1};
  assert.deepEqual(numbered([cat, duplicate], '[name]_[index][extension]'), ['cat_1.png', 'cat-2_2.png']);
});

test('sanitizes characters that are not valid in file names', () => {
  assert.deepEqual(numbered([cat], 'a/b:[#=1][extension]'), ['a_b-1.png']);
});
