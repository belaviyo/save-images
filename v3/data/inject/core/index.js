/* global InZIP */
'use strict';

const args = new URLSearchParams(location.search);
const ui = document.getElementById('ui');
const gallery = document.getElementById('gallery');
self.isFirefox = navigator.userAgent.includes('Firefox');

const abortError = () => {
  const e = new Error('Download cancelled');
  e.name = 'AbortError';
  return e;
};
const isAbortError = e => e && e.name === 'AbortError';

let active = null;

const cancelDownloads = async ids => {
  ids = (ids || []).filter(id => typeof id === 'number' && isNaN(id) === false);
  if (ids.length === 0) {
    return;
  }
  if (chrome.downloads && chrome.downloads.cancel) {
    await Promise.allSettled(ids.map(id => Promise.resolve().then(() => chrome.downloads.cancel(id))));
    return;
  }
  try {
    await runtime.sendMessage({
      cmd: 'cancel-downloads',
      ids
    }, 'worker');
  }
  catch (e) {}
};

self.cancel = () => {
  if (!active) {
    return false;
  }
  active.controller.abort();
  cancelDownloads([...active.downloads]);
  return true;
};

class ZIP {
  constructor() {
    this.indices = {};
  }
  async perform(request, signal) {
    const zip = new InZIP();
    let url;
    try {
      // Leading directory
      const parent = request.parent;
      await zip.open();

      // write README.txt
      if (request.readme) {
        const content = `Downloaded by "${chrome.runtime.getManifest().name}" extension

Page: ${args.get('href')}
Date: ${new Date().toLocaleString()}

Name, Link
----------
${request.images.map(e => e.filename + ', ' + e.src).join('\n')}
`;
        await zip.add([parent, 'README.txt'], new TextEncoder().encode(content));
      }

      await perform(request, async (filename, image) => {
        if (signal && signal.aborted) {
          throw abortError();
        }
        let content;
        try {
          content = await get(image, 'ab', signal);
        }
        catch (e) {
          if (isAbortError(e)) {
            throw e;
          }
          content = await new Blob([image.src + '\n\nCannot download image; ' + e.message]).arrayBuffer();
          filename += '.txt';
        }
        if (signal && signal.aborted) {
          throw abortError();
        }
        const u = new Uint8Array(content);
        return zip.add([parent, filename], u);
      }, signal);

      if (signal && signal.aborted) {
        return null;
      }

      const blob = await zip.blob();
      if (signal && signal.aborted) {
        return null;
      }
      this.indices = {};

      url = URL.createObjectURL(blob);
      const id = await nd({
        url,
        filename: request.filename,
        conflictAction: 'uniquify',
        saveAs: request.saveAs
      });
      if (signal && signal.aborted) {
        await cancelDownloads([id]);
        URL.revokeObjectURL(url);
        url = null;
        return null;
      }

      // the caller keeps the blob URL alive until the download is over
      return {id, url, size: blob.size};
    }
    catch (e) {
      if (isAbortError(e)) {
        return null;
      }
      if (url) {
        URL.revokeObjectURL(url);
      }
      diagnostics.add({
        mode: 'zip',
        error: e.message || String(e)
      });
      notify(e);
      return null;
    }
    finally {
      try {
        zip.delete();
      }
      catch (e) {}
    }
  }
}

const runtime = {
  sendMessage(message, origin, options) {
    if (!origin) {
      throw Error('origin is required');
    }
    if (self.isFirefox) {
      return chrome.runtime.sendMessage(message);
    }
    if (origin === 'worker') {
      return chrome.runtime.sendMessage(message);
    }
    return chrome.tabs.sendMessage(runtime.tabId, message, options);
  }
};
/* set by guard.js after the worker verifies this frame */
runtime.tabId = Number(self.verifiedTabId);

/* the host page can remove or reparent this frame; it must not leave the
   tab-wide rule behind */
addEventListener('pagehide', e => {
  if (e.persisted === false) {
    try {
      chrome.runtime.sendMessage({
        cmd: 'remove-session-rules',
        token: location.hash.slice(1)
      }, () => void chrome.runtime.lastError);
    }
    catch (err) {}
  }
});

const notify = e => runtime.sendMessage({
  cmd: 'notify',
  message: e.message || e
}, 'worker');
self.toast = (msg, timeout = 5000, type = 'info') => {
  document.getElementById('toast').notify(msg, type, timeout);
};

const button = self.button = {
  badge(text) {
    runtime.sendMessage({
      cmd: 'set-badge',
      text
    }, 'worker');
  }
};

const closing = (badge, remove = true) => {
  button.badge(badge === 'done' ? '✓' : '');
  runtime.sendMessage({
    cmd: 'stop-collector',
    remove
  }, 'page');

  if (remove) {
    runtime.sendMessage({
      cmd: 'remove-session-rules',
      token: location.hash.slice(1)
    }, 'worker');
  }
};

window.to = {
  gallery: () => {
    gallery.dataset.loading = true;
    document.body.dataset.mode = 'gallery';
    gallery.src = '/data/gallery/index.html' + location.search;
  },
  ui: () => {
    document.body.dataset.mode = 'ui';
    gallery.src = 'about:blank';
  }
};

/* save diagnostics; only recorded when "debug-save" is enabled in the options page */
let report = null;
const diagnostics = {
  start: request => {
    report = {
      version: chrome.runtime.getManifest().version,
      userAgent: navigator.userAgent,
      date: new Date().toISOString(),
      mode: request.directory ? 'directory' : (request.zip ? 'zip' : 'separate'),
      images: request.images.length,
      filenames: request.images.map(o => o.filename),
      frameIds: request.images.map(o => o.frameId),
      downloads: []
    };
  },
  add: entry => {
    if (report) {
      report.downloads.push(entry);
    }
  },
  save: () => new Promise(resolve => {
    if (report === null) {
      return resolve();
    }
    try {
      console.info('[save-images] last save', report);
      chrome.storage.local.set({'save-diagnostics': report}, resolve);
    }
    catch (e) {
      resolve();
    }
  })
};

/* native download */
const nd = async (options, filename = 'images.zip') => {
  if (chrome.downloads) {
    try {
      const id = await chrome.downloads.download(options);
      return id;
    }
    catch (e) {
      options.filename = filename;
      const id = await chrome.downloads.download(options);

      return id;
    }
  }
  else {
    const r = await runtime.sendMessage({
      cmd: 'native-download',
      options,
      filename
    }, 'worker');
    if (r && r.error) {
      throw Error(r.error);
    }
    return r;
  }
};

/* search a download item; the callback form works on both Chrome and Firefox */
const search = id => new Promise(resolve => {
  try {
    chrome.downloads.search({id}, items => resolve(items && items[0]));
  }
  catch (e) {
    resolve();
  }
});

/* wait for a download to reach a terminal state (complete or interrupted) */
const waitOne = id => new Promise(resolve => {
  let done = false;
  let interval;
  let timeout;

  const finish = item => {
    if (done) {
      return;
    }
    done = true;
    clearInterval(interval);
    clearTimeout(timeout);
    if (chrome.downloads && chrome.downloads.onChanged) {
      try {
        chrome.downloads.onChanged.removeListener(onChanged);
      }
      catch (e) {}
    }
    resolve(item || {id, state: 'unknown'});
  };

  const poll = () => search(id).then(item => {
    if (!item || item.state !== 'in_progress') {
      finish(item);
    }
  });

  const onChanged = delta => {
    if (delta.id === id && delta.state && delta.state.current !== 'in_progress') {
      poll();
    }
  };

  interval = setInterval(poll, 1000);
  // safety net for downloads that never report a terminal state
  timeout = setTimeout(() => finish(), 10 * 60 * 1000);

  if (chrome.downloads && chrome.downloads.onChanged) {
    try {
      chrome.downloads.onChanged.addListener(onChanged);
    }
    catch (e) {}
  }
  poll();
});

/* downloads are created by the worker when the downloads API is not available in this frame */
const waitForDownloads = async ids => {
  ids = (ids || []).filter(id => typeof id === 'number' && isNaN(id) === false);
  if (ids.length === 0) {
    return [];
  }
  if (chrome.downloads && chrome.downloads.onChanged) {
    return Promise.all(ids.map(waitOne));
  }
  try {
    const r = await runtime.sendMessage({
      cmd: 'wait-downloads',
      ids
    }, 'worker');
    return (r && r.results) || [];
  }
  catch (e) {
    return [];
  }
};

/* get content from frame if failed get from extension's context */
const get = async (o, type = 'ab', signal) => {
  if (signal && signal.aborted) {
    throw abortError();
  }
  let href = o.src;

  // skip datauri
  if (!href || href.startsWith('data:') === false) {
    const options = typeof o.frameId === 'number' ? {frameId: o.frameId} : undefined;
    href = await runtime.sendMessage({
      cmd: 'download-image',
      frameId: o.frameId,
      src: o.src,
      referer: o.page,
      capture: false,
      type: navigator.userAgent.includes('Firefox') ? 'datauri' : 'blob' // Firefox does not accept blob://
    }, 'page', options);
    if (signal && signal.aborted) {
      throw abortError();
    }
    if (href.error) {
      throw Error(href.error);
    }
  }

  if (type === 'ab') {
    try {
      const r = await fetch(href, signal ? {signal} : undefined);
      const o = await r.arrayBuffer();
      URL.revokeObjectURL(href);
      return o;
    }
    catch (e) {
      if (isAbortError(e) || (signal && signal.aborted)) {
        throw abortError();
      }
      const r = await fetch(o.src, signal ? {signal} : undefined);
      return r.arrayBuffer();
    }
  }
  else {
    return href || o.src;
  }
};

const progress = value => {
  ui.contentWindow.progress(value);
  try {
    gallery.contentWindow.progress(value);
  }
  catch (e) {}
  // a detached gallery runs in its own tab and only learns the progress by message
  try {
    const p = runtime.sendMessage({
      cmd: 'progress',
      download: true,
      value,
      tabId: runtime.tabId
    }, 'worker');
    if (p && typeof p.catch === 'function') {
      p.catch(() => {});
    }
  }
  catch (e) {}
};

const downloadState = busy => {
  try {
    gallery.contentWindow.downloadState(busy);
  }
  catch (e) {}
  try {
    const p = runtime.sendMessage({
      cmd: 'save-state',
      busy,
      tabId: runtime.tabId
    }, 'worker');
    if (p && typeof p.catch === 'function') {
      p.catch(() => {});
    }
  }
  catch (e) {}
};

const delay = (ms, signal) => new Promise(resolve => {
  if (signal && signal.aborted) {
    return resolve();
  }
  let timer;
  const done = () => {
    clearTimeout(timer);
    if (signal) {
      signal.removeEventListener('abort', done);
    }
    resolve();
  };
  timer = setTimeout(done, ms);
  if (signal) {
    signal.addEventListener('abort', done, {once: true});
  }
});

const perform = async (request, one, signal) => {
  const indices = {};
  const results = [];

  const prefs = await chrome.storage.local.get({
    'download-delay': 100,
    'download-number': 5
  });

  for (let n = 0; n < request.images.length; n += prefs['download-number']) {
    if (signal && signal.aborted) {
      break;
    }
    button.badge((n / request.images.length * 100).toFixed(0) + '%');
    progress(request.images.length - n);

    const settled = await Promise.allSettled([...new Array(prefs['download-number'])].map(async (d, i) => {
      const image = request.images[i + n];
      if (!image || (signal && signal.aborted)) {
        return;
      }
      // filename
      let filename = image.filename || Math.random().toString(36).substring(2, 15);
      indices[filename] = indices[filename] || 0;
      indices[filename] += 1;
      if (indices[filename] > 1) {
        if (/\.([^.]{1,6})$/.test(filename)) {
          filename = filename.replace(/\.([^.]{1,6})$/, (a, b) => ` (${indices[filename] - 1}).${b}`);
        }
        else {
          filename += ` (${indices[filename] - 1})`;
        }
      }
      try {
        return await one(filename, image);
      }
      catch (e) {
        if (isAbortError(e)) {
          throw e;
        }
        const error = e instanceof Error ? e : Error(e && e.message ? e.message : String(e));
        error.filename = error.filename || filename;
        throw error;
      }
    }));

    for (const r of settled) {
      if (r.status === 'fulfilled') {
        if (r.value !== undefined) {
          results.push(r.value);
        }
      }
      else if (isAbortError(r.reason)) {
        // cancellation is not a download failure
      }
      // one broken image must not cancel the remaining downloads
      else {
        console.warn('Download failed', r.reason);
        diagnostics.add({
          filename: r.reason && r.reason.filename,
          error: r.reason && (r.reason.message || String(r.reason))
        });
      }
    }

    if (signal && signal.aborted) {
      break;
    }
    await delay(prefs['download-delay'], signal);
  }
  progress(0);
  button.badge('');

  return results;
};

self.stopping = () => {
  button.badge('');
  runtime.sendMessage({
    cmd: 'stop-collector',
    remove: false,
    response: true
  }, 'worker');
};

self.save = async (request, remove = true) => {
  // Save Images
  if (request.cmd !== 'save-images') {
    console.error('unknown command');
    return;
  }
  if (active) {
    throw Error('A save is already in progress');
  }

  const task = {
    controller: new AbortController(),
    downloads: new Set()
  };
  active = task;
  const signal = task.controller.signal;
  downloadState(true);

  let debug = false;
  report = null;
  try {
    const prefs = await chrome.storage.local.get({
      'debug-save': false
    });
    debug = prefs['debug-save'] === true;
  }
  catch (e) {}
  if (debug) {
    try {
      diagnostics.start(request);
    }
    catch (e) {}
  }

  try {
    // save to directory
    if (request.directory) {
      try {
        const r = await runtime.sendMessage({
          cmd: 'create-directory',
          name: 'README.txt',
          readme: request.readme,
          content: `Downloaded by "${chrome.runtime.getManifest().name}" extension

Page: ${args.get('href')}
Date: ${new Date().toLocaleString()}

Name, Link
----------
${request.images.map(e => e.filename + ', ' + e.src).join('\n')}
    `
        }, 'page', {frameId: 0});
        if (r.error) {
          throw Error(r.error);
        }

        await perform(request, async (filename, image) => {
          if (signal.aborted) {
            throw abortError();
          }
          const href = await get(image, false, signal);
          if (signal.aborted) {
            throw abortError();
          }
          runtime.sendMessage({
            cmd: 'image-to-directory',
            href,
            filename
          }, 'page', {frameId: 0});
        }, signal);
        closing(signal.aborted ? '' : 'done', remove);
      }
      catch (e) {
        if (isAbortError(e)) {
          closing('', remove);
        }
        else {
          console.error(e);
          self.toast(e.message, 10000, 'error');
          ui.contentWindow.release();
        }
      }
    }
    // save to IndexedDB
    else if (request.zip) {
      const z = new ZIP();
      const r = await z.perform(request, signal);
      if (r) {
        task.downloads.add(r.id);
        // keep the panel and the blob URL alive until the archive is written
        const items = await waitForDownloads([r.id]);
        if (debug) {
          items.forEach(item => diagnostics.add(Object.assign({
            size: r.size
          }, item)));
        }
        URL.revokeObjectURL(r.url);
      }
      closing(signal.aborted ? '' : 'done', remove);
    }
    // save using download manager
    else {
      const downloads = (await perform(request, async (filename, image) => {
        if (signal.aborted) {
          throw abortError();
        }
        const path = request.filename.split('/');
        path.pop();
        path.push(filename);

        const id = await nd({
          url: image.src,
          filename: path.join('/'),
          conflictAction: 'uniquify',
          saveAs: false
        }, filename);
        if (signal.aborted) {
          await cancelDownloads([id]);
          throw abortError();
        }
        task.downloads.add(id);

        return {id, filename};
      }, signal)).filter(o => o && typeof o.id === 'number');

      const items = await waitForDownloads(downloads.map(o => o.id));
      if (debug) {
        items.forEach((item, i) => diagnostics.add(Object.assign({
          filename: downloads[i] && downloads[i].filename
        }, item)));
      }
      closing(signal.aborted ? '' : 'done', remove);
    }
  }
  finally {
    if (active === task) {
      active = null;
    }
    downloadState(false);
    if (debug) {
      await diagnostics.save();
    }
  }
};

// handle save-images and cancel-save forwarded from detached gallery tab
chrome.runtime.onMessage.addListener((request, sender, response) => {
  if (request.cmd !== 'save-images' && request.cmd !== 'cancel-save') {
    return;
  }
  const payload = request;
  // only accept if targeting this host tab
  if (request.tabId && request.tabId !== runtime.tabId) {
    return;
  }
  // prevent random page scripts from triggering saves:
  // tabs.sendMessage from extension pages has sender.url starting with extension scheme,
  // while page origin would have http(s) url; accept extension-originated or worker-proxied messages.
  const senderUrl = sender.url || (sender.tab && sender.tab.url) || '';
  // If sender has no url property (worker proxy), accept.
  // If senderUrl exists and is not extension scheme, ignore to avoid abuse from web pages.
  if (senderUrl && !/^(moz-extension|chrome-extension):/.test(senderUrl)) {
    return;
  }
  if (request.cmd === 'cancel-save') {
    const cancelled = self.cancel();
    try {
      if (response) {
        response(cancelled);
      }
    }
    catch (e) {}
    return;
  }
  self.stopping();
  self.save(payload).then(() => {
    try {
      if (response) {
        response(true);
      }
    }
    catch (e) {}
  }).catch(e => {
    try {
      if (response) {
        response({error: e.message});
      }
    }
    catch (err) {}
  });
  return true;
});

ui.addEventListener('load', () => {
  ui.dataset.loading = false;
  // Load gallery when UI is ready
  gallery.src = '/data/gallery/index.html' + location.search;
});
gallery.addEventListener('load', () => gallery.dataset.loading = false);

const start = () => {
  button.badge('');
  document.body.dataset.loading = false;
  setTimeout(() => {
    ui.src = '/data/ui/index.html' + location.search;
  }, 100);
};

// scripts are loaded after validation, so the load event may already have fired
if (document.readyState === 'complete') {
  start();
}
else {
  addEventListener('load', start, {once: true});
}
