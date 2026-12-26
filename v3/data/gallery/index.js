/* Copyright (C) 2014-2025 Joe Ertaba
 *
 * This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at http://mozilla.org/MPL/2.0/.

 * Home: https://webextension.org/listing/save-images.html
 * GitHub: https://github.com/belaviyo/save-images/
 */

'use strict';

// localization
[...document.querySelectorAll('[data-i18n]')].forEach(e => {
  const value = e.dataset.i18nValue || 'textContent';
  e[value] = chrome.i18n.getMessage(e.dataset.i18n);
});
[...document.querySelectorAll('[data-i18n-title]')].forEach(e => {
  e.title = chrome.i18n.getMessage(e.dataset.i18nTitle) || e.title;
});

const args = new URLSearchParams(location.search);
const tabId = Number(args.get('tabId'));
self.isFirefox = navigator.userAgent.includes('Firefox');

const t = document.getElementById('entry');
const body = document.getElementById('body');
const download = document.querySelector('[data-cmd=download]');
const rename = document.querySelector('[data-cmd=rename]');
const copy = document.querySelector('[data-cmd=copy]');
const progress = document.getElementById('progress');

let resp;

self.progress = value => {
  progress.value = progress.max - value;
};

let saving = false;
const updateButtons = () => {
  const n = document.querySelectorAll('.entry :checked').length;
  copy.disabled = rename.disabled = saving || n === 0;
  download.disabled = saving ? false : n === 0;
  if (saving) {
    download.dataset.cmd = 'cancel';
    download.value = chrome.i18n.getMessage('ui_cancel') || 'Cancel';
    download.title = download.value;
  }
  else {
    download.dataset.cmd = 'download';
    download.value = `Download (${n})`;
    download.title = chrome.i18n.getMessage('gallery_download') || 'Download selected images';
  }
};
self.downloadState = busy => {
  saving = Boolean(busy);
  updateButtons();
  if (!saving) {
    progress.dataset.visible = false;
  }
};

const send = fn => new Promise((resolve, reject) => {
  let settled = false;
  const finish = (value, error) => {
    if (settled) {
      return;
    }
    settled = true;
    if (error) {
      reject(error);
    }
    else {
      resolve(value);
    }
  };
  try {
    const p = fn(value => {
      const error = chrome.runtime.lastError;
      if (error) {
        finish(null, Error(error.message));
      }
      else {
        finish(value);
      }
    });
    if (p && typeof p.then === 'function') {
      p.then(value => finish(value), error => finish(null, error));
    }
  }
  catch (e) {
    finish(null, e);
  }
});

const resolveZip = () => {
  if (window.top !== window) {
    try {
      const ui = window.parent.ui.contentWindow;
      if (ui && typeof ui.resolveZip === 'function') {
        return Promise.resolve(Boolean(ui.resolveZip()));
      }
    }
    catch (e) {}
    return Promise.resolve(true);
  }
  const read = r => {
    if (typeof r === 'boolean') {
      return r;
    }
    if (r && typeof r.zip === 'boolean') {
      return r.zip;
    }
    throw Error('Cannot resolve download mode');
  };
  const viaWorker = () => send(cb => chrome.runtime.sendMessage({
    cmd: 'gallery-resolve-zip',
    tabId
  }, cb)).then(read);
  if (chrome.tabs && chrome.tabs.sendMessage) {
    return send(cb => chrome.tabs.sendMessage(tabId, {
      cmd: 'resolve-zip',
      tabId
    }, cb)).then(read).catch(viaWorker);
  }
  return viaWorker();
};

const cancelSave = () => {
  const isDetached = window.top === window;
  if (!isDetached) {
    if (parent && typeof parent.cancel === 'function') {
      return Promise.resolve(Boolean(parent.cancel()));
    }
    return Promise.resolve(false);
  }
  const viaWorker = () => send(cb => chrome.runtime.sendMessage({
    cmd: 'gallery-cancel',
    tabId
  }, cb)).then(r => {
    if (r && typeof r === 'object' && r.error) {
      throw Error(r.error);
    }
    return Boolean(r);
  });
  if (chrome.tabs && chrome.tabs.sendMessage) {
    return send(cb => chrome.tabs.sendMessage(tabId, {
      cmd: 'cancel-save',
      tabId
    }, cb)).then(r => Boolean(r)).catch(viaWorker);
  }
  return viaWorker();
};

const sendSave = payload => {
  const isDetached = window.top === window;
  if (!isDetached && parent && typeof parent.save === 'function') {
    const p = parent.save(payload);
    if (p && typeof p.catch === 'function') {
      p.catch(e => {
        self.downloadState(false);
        notify(e.message || String(e));
      });
    }
  }
  else if (isDetached) {
    // detached: forward to host tab's core.save via direct or worker proxy
    if (chrome.tabs && chrome.tabs.sendMessage) {
      try {
        const p = chrome.tabs.sendMessage(tabId, payload);
        if (p && typeof p.catch === 'function') {
          p.then(r => {
            if (r && r.error) {
              self.downloadState(false);
              notify(r.error);
            }
          }).catch(async e => {
            // direct failed - try worker proxy as fallback
            if (chrome.runtime && chrome.runtime.sendMessage) {
              try {
                const r = await chrome.runtime.sendMessage({
                  cmd: 'gallery-save',
                  tabId,
                  request: payload
                });
                if (r && r.error) {
                  self.downloadState(false);
                  notify(r.error);
                }
              }
              catch (err) {
                self.downloadState(false);
                notify(err.message || String(err));
              }
            }
            else {
              self.downloadState(false);
              notify(e.message || String(e));
            }
          });
        }
      }
      catch (e) {
        if (chrome.runtime && chrome.runtime.sendMessage) {
          chrome.runtime.sendMessage({
            cmd: 'gallery-save',
            tabId,
            request: payload
          }).catch(err => {
            self.downloadState(false);
            notify(err.message || String(err));
          });
        }
        else {
          self.downloadState(false);
          notify(e.message || String(e));
        }
      }
    }
    else if (chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({
        cmd: 'gallery-save',
        tabId,
        request: payload
      }).then(r => {
        if (r && r.error) {
          self.downloadState(false);
          notify(r.error);
        }
      }).catch(e => {
        self.downloadState(false);
        notify(e.message || String(e));
      });
    }
    else {
      self.downloadState(false);
      notify('Cannot download from detached view: extension APIs unavailable');
    }
  }
  else {
    self.downloadState(false);
    notify('Cannot download: parent not available');
  }
};

chrome.runtime.onMessage.addListener((request, sender) => {
  // the collector reports its scan with the same command; only download progress drives this bar
  if (request.cmd === 'progress' && !request.download) {
    return;
  }
  const isDetached = window.top === window;
  if (request.cmd === 'progress') {
    // detached galleries only accept download progress targeted at their host tab
    if (!isDetached || request.tabId !== tabId) {
      return;
    }
    if (sender.tab && sender.tab.id !== tabId) {
      return;
    }
    self.progress(request.value);
    return;
  }
  if (request.cmd === 'save-state') {
    if (!isDetached || request.tabId !== tabId) {
      return;
    }
    if (sender.tab && sender.tab.id !== tabId) {
      return;
    }
    self.downloadState(request.busy);
    return;
  }
  if (self.isFirefox) { // on Firefox only accept proxied requests from worker
    if (sender.tab) {
      return;
    }
  }
  else { // on Chrome only accept from same tab
    if (sender.tab) {
      if (sender.tab.id !== tabId) {
        return;
      }
    }
    else {
      return;
    }
  }
});

const notify = msg => {
  try {
    if (window.top !== window && parent && typeof parent.toast === 'function') {
      parent.toast(msg);
      return;
    }
    throw Error('no parent toast');
  }
  catch (e) {
    const t = document.title;
    document.title = msg;
    setTimeout(() => document.title = t, 750);
  }
};

function humanFileSize(bytes) {
  const thresh = 1024;
  if (Math.abs(bytes) < thresh) {
    return bytes.toFixed(1) + ' B';
  }
  const units = ['KiB', 'MiB', 'GiB', 'TiB', 'PiB', 'EiB', 'ZiB', 'YiB'];
  let u = -1;
  do {
    bytes /= thresh;
    ++u;
  }
  while (Math.abs(bytes) >= thresh && u < units.length - 1);
  return bytes.toFixed(1) + ' ' + units[u];
}

let last;
document.addEventListener('click', e => {
  const {target} = e;
  const cmd = target.dataset.cmd;

  // select list by shift+click
  if (target.type === 'checkbox' && e.shiftKey && last) {
    const entries = [...document.querySelectorAll('.entry')];
    const i = entries.indexOf(target.closest('.entry'));
    const j = entries.indexOf(last.closest('.entry'));
    for (let k = Math.min(i, j) + 1; k < Math.max(i, j); k += 1) {
      entries[k].querySelector('input[type=checkbox]').checked = true;
    }
  }

  // data URL is not allowed in a new browser tab (chrome)
  if (target.href && target.href.startsWith('data:')) {
    if (navigator.userAgent.indexOf('Firefox') === -1) {
      e.preventDefault();
      fetch(target.href)
        .then(res => res.blob())
        .then(blob => {
          const url = URL.createObjectURL(blob);
          target.href = url;
          target.click();
        });
    }
  }

  if (cmd === 'cancel') {
    cancelSave().then(ok => {
      if (ok === false) {
        self.downloadState(false);
      }
    }).catch(e => {
      self.downloadState(false);
      notify(e.message || String(e));
    });
    last = target;
    return;
  }
  if (cmd === 'rename') {
    const pattern = document.getElementById('pattern').value;
    const labels = [...document.querySelectorAll('.entry :checked')].map(e => e.closest('label'));
    const names = utils.numbered(labels.map(label => label.info), pattern);
    labels.forEach((label, i) => {
      const input = label.querySelector('input[type=text]');
      input.value = names[i];
      input.dispatchEvent(new Event('input'));
    });
  }
  else if (cmd === 'select-all') {
    [...document.querySelectorAll('.entry')].forEach(e => e.querySelector('input[type=checkbox]').checked = true);
    document.dispatchEvent(new Event('change'));
  }
  else if (cmd === 'select-none') {
    [...document.querySelectorAll('.entry')].forEach(e => e.querySelector('input[type=checkbox]').checked = false);
    document.dispatchEvent(new Event('change'));
  }
  else if (cmd === 'download' || cmd === 'copy') {
    const isDetached = window.top === window;
    if (!isDetached && parent && typeof parent.stopping === 'function') {
      parent.stopping();
    }
    else if (isDetached) {
      // detached: stop collector in host tab via direct or worker proxy
      if (chrome.tabs && chrome.tabs.sendMessage) {
        try {
          const p = chrome.tabs.sendMessage(tabId, {
            cmd: 'stop-collector',
            remove: false,
            response: true,
            tabId
          });
          if (p && typeof p.catch === 'function') {
            p.catch(() => {});
          }
        }
        catch (e) {}
      }
      if (chrome.runtime && chrome.runtime.sendMessage) {
        try {
          const p = chrome.runtime.sendMessage({
            cmd: 'gallery-stop',
            tabId
          });
          if (p && typeof p.catch === 'function') {
            p.catch(() => {});
          }
        }
        catch (e) {}
      }
    }

    const images = [...document.querySelectorAll('.entry :checked')].map(i => {
      const div = i.closest('label');
      const info = div.info;
      const input = div.querySelector('input[type=text]');
      // in gallery mode we use the name as it is
      const filename = input.value;
      return Object.assign(info, {
        filename,
        head: true // make sure content-disposition is not being used to rename the file
      });
    });
    if (cmd === 'download') {
      progress.dataset.visible = true;
      progress.max = images.length;

      resolveZip().then(zip => {
        self.downloadState(true);
        sendSave({
          cmd: 'save-images',
          custom: resp.custom,
          parent: resp.parent,
          filename: resp.filename,
          images,
          saveAs: resp.saveAs,
          zip,
          tabId
        });
      }).catch(e => {
        self.downloadState(false);
        notify(e.message || String(e));
      });
    }
    else {
      const links = images.map(o => o.src);
      const message = links.length + ` link${links.length === 1 ? '' : 's'} copied to the clipboard`;
      utils.copy(links.join('\n')).then(() => {
        notify(message);
      }, e => {
        notify(e.message || String(e));
      });
    }
  }
  else if (cmd === 'window') {
    if (chrome.tabs && chrome.tabs.create) {
      chrome.tabs.create({
        url: location.href
      });
    }
    else if (chrome.runtime && chrome.runtime.sendMessage) {
      // Firefox embedded iframe has no chrome.tabs
      try {
        const p = chrome.runtime.sendMessage({
          cmd: 'open-gallery',
          url: location.href
        });
        if (p && typeof p.catch === 'function') {
          p.catch(e => notify(e.message || String(e)));
        }
      }
      catch (e) {
        notify(e.message || String(e));
      }
    }
    else {
      window.open(location.href, '_blank');
    }
  }
  else if (cmd === 'close') {
    if (window.top === window) {
      window.close();
    }
    else if (parent && parent.to && typeof parent.to.ui === 'function') {
      parent.to.ui();
    }
  }
  last = target;
});

document.addEventListener('change', updateButtons);
// make sure the user-defined name is used for the filename
document.addEventListener('input', e => {
  e.target.dataset.modified = e.target.value ? true : false;
});

{
  const init = r => {
    resp = r;
    // natural order by name: numbers compare by value, so 0001 < 20 < 120
    const {compare} = new Intl.Collator(undefined, {numeric: true, sensitivity: 'base'});
    Object.values(resp.images).sort((a, b) => compare(a.filename, b.filename)).forEach(obj => {
      const clone = document.importNode(t.content, true);
      const img = clone.querySelector('img');
      img.src = obj.src;
      clone.querySelector('label').info = obj;
      img.alt = clone.querySelector('input[type=text]').value = obj.filename;

      const a = clone.querySelector('a');
      let title = obj.size ? humanFileSize(obj.size) : 'no size';
      if (obj.width && obj.height) {
        title += ' (' + obj.width + '✕' + obj.height + ')';
      }
      else {
        img.onload = () => {
          a.textContent += ' (' + img.naturalWidth + '✕' + img.naturalHeight + ')';
          // set image size for the "ui" view
          if (window.top !== window && window.parent && window.parent.ui && window.parent.ui.contentWindow && typeof window.parent.ui.contentWindow.meta === 'function') {
            try {
              window.parent.ui.contentWindow.meta(obj.src, {
                width: img.naturalWidth,
                height: img.naturalHeight
              });
            }
            catch (e) {}
          }
          else if (window.top === window) {
            // detached: forward dimensions to host tab's ui via tabs/runtime proxy
            const metaPayload = {
              cmd: 'gallery-meta',
              tabId,
              src: obj.src,
              width: img.naturalWidth,
              height: img.naturalHeight
            };
            if (chrome.tabs && chrome.tabs.sendMessage) {
              try {
                const p = chrome.tabs.sendMessage(tabId, metaPayload);
                if (p && typeof p.catch === 'function') {
                  p.catch(() => {});
                }
              }
              catch (e) {}
            }
            if (chrome.runtime && chrome.runtime.sendMessage) {
              try {
                const p = chrome.runtime.sendMessage(metaPayload);
                if (p && typeof p.catch === 'function') {
                  p.catch(() => {});
                }
              }
              catch (e) {}
            }
          }
        };
      }
      a.textContent = title;
      a.href = obj.src;

      body.appendChild(clone);
    });
    document.dispatchEvent(new Event('change'));
  };
  if (window.top === window) {
    document.body.dataset.top = true;

    if (chrome.tabs && chrome.tabs.sendMessage) {
      try {
        chrome.tabs.sendMessage(tabId, {
          cmd: 'build'
        }, init);
      }
      catch (e) {
        // fallback to worker proxy if tabs API is unavailable or throws
        if (chrome.runtime && chrome.runtime.sendMessage) {
          chrome.runtime.sendMessage({
            cmd: 'gallery-build',
            tabId
          }).then(r => {
            if (r && r.error) {
              notify(r.error);
            }
            else if (r) {
              init(r);
            }
          }).catch(err => notify(err.message || String(err)));
        }
      }
    }
    else if (chrome.runtime && chrome.runtime.sendMessage) {
      chrome.runtime.sendMessage({
        cmd: 'gallery-build',
        tabId
      }).then(r => {
        if (r && r.error) {
          notify(r.error);
        }
        else if (r) {
          init(r);
        }
      }).catch(err => notify(err.message || String(err)));
    }
  }
  else {
    const resp = window.parent.ui.contentWindow.build();
    init(resp);
  }
}

// pattern
{
  const e = document.getElementById('pattern');
  chrome.storage.local.get({
    'gallery-pattern': 'image-[#=1][extension]'
  }).then(prefs => e.value = prefs['gallery-pattern'] || 'image-[#=1][extension]');

  e.onchange = () => chrome.storage.local.set({
    'gallery-pattern': e.value
  });
}

// solid preview background for transparent images
{
  const e = document.getElementById('background');
  const values = ['transparent', 'white', 'black', 'gray'];
  chrome.storage.local.get({
    'gallery-background': 'transparent'
  }).then(prefs => {
    const value = values.includes(prefs['gallery-background']) ? prefs['gallery-background'] : 'transparent';
    e.value = value;
    document.body.dataset.bg = value;
  });

  e.onchange = () => {
    document.body.dataset.bg = e.value;
    chrome.storage.local.set({
      'gallery-background': e.value
    });
  };
}
