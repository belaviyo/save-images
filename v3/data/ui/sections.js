/* Copyright (C) 2014-2025 Joe Ertaba
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.

 * Home: https://webextension.org/listing/save-images.html
 * GitHub: https://github.com/belaviyo/save-images/
 */

'use strict';

self.sections = (() => {
  const KEY = 'ui-sections';

  let starting = false;
  let initialized = false;
  let defaults = {};
  let overrides = {};

  const normalize = (stored, defaults) => {
    const state = {...defaults};
    const overrides = {};

    if (stored && typeof stored === 'object' && !Array.isArray(stored)) {
      for (const [id, value] of Object.entries(stored)) {
        if (Object.hasOwn(defaults, id) && typeof value === 'boolean') {
          state[id] = value;
          overrides[id] = value;
        }
      }
    }

    return {state, overrides};
  };

  const sectionOf = button => button.closest('fieldset[data-section]');

  const setOpen = (section, open) => {
    const button = section.querySelector(':scope > legend [data-section-toggle]');
    const content = button ? document.getElementById(button.getAttribute('aria-controls')) : null;

    if (!button || !content) {
      return;
    }

    section.dataset.state = open ? 'open' : 'closed';
    button.setAttribute('aria-expanded', String(open));
    content.hidden = !open;
  };

  const isModified = control => {
    if (control.hasAttribute('data-indicator-ignore')) {
      return false;
    }

    if (control.type === 'checkbox' || control.type === 'radio') {
      return control.checked !== control.defaultChecked;
    }

    if (control.tagName === 'SELECT') {
      return [...control.options].some(option => option.selected !== option.defaultSelected);
    }

    const fallback = control.dataset.defaultValue ?? control.defaultValue ?? '';
    return control.value !== fallback;
  };

  const refresh = () => {
    for (const badge of document.querySelectorAll('[data-section-badge]')) {
      const section = badge.closest('fieldset[data-section]');
      if (!section) {
        continue;
      }

      const controls = [...section.querySelectorAll('.section-content input, .section-content select, .section-content textarea')]
        .filter(control => control.closest('fieldset[data-section]') === section);
      badge.hidden = !controls.some(isModified);
    }
  };

  const init = () => {
    if (initialized || starting) {
      return;
    }
    starting = true;

    const list = [...document.querySelectorAll('fieldset[data-section]')];
    for (const section of list) {
      const button = section.querySelector(':scope > legend [data-section-toggle]');
      const content = button ? document.getElementById(button.getAttribute('aria-controls')) : null;

      if (!button || !content) {
        continue;
      }

      const open = section.dataset.sectionDefault !== 'closed';
      defaults[section.dataset.section] = open;
      setOpen(section, open);
    }

    const ready = result => {
      overrides = result.overrides;
      for (const section of list) {
        if (Object.hasOwn(result.state, section.dataset.section)) {
          setOpen(section, result.state[section.dataset.section]);
        }
      }

      initialized = true;
      document.body.classList.remove('sections-loading');
      refresh();
    };

    try {
      chrome.storage.local.get({[KEY]: {}}, prefs => {
        let result = {state: defaults, overrides: {}};
        try {
          result = normalize(prefs[KEY], defaults);
        }
        catch (e) {
          console.error(e);
        }
        ready(result);
      });
    }
    catch (e) {
      console.error(e);
      ready({state: defaults, overrides: {}});
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('click', e => {
      let button = e.target.closest('[data-section-toggle]');
      if (!button) {
        const legend = e.target.closest('legend');
        if (!legend || !legend.parentElement.matches('fieldset[data-section]') ||
            e.target.closest('a, input, select, button, label')) {
          return;
        }
        button = legend.querySelector('[data-section-toggle]');
        if (!button) {
          return;
        }
      }

      const section = sectionOf(button);
      if (!section || !initialized) {
        return;
      }

      const open = button.getAttribute('aria-expanded') !== 'true';
      overrides[section.dataset.section] = open;
      setOpen(section, open);
      chrome.storage.local.set({[KEY]: overrides});
    });

    document.addEventListener('input', refresh);
    document.addEventListener('change', refresh);
    document.addEventListener('settingschange', refresh);
    document.addEventListener('DOMContentLoaded', init);
  }

  return {KEY, normalize, refresh};
})();
