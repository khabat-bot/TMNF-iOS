// TMNF iOS add-on bridge (main thread).
// window.__tmnfFiles.install(url, name, kind, overridePath), .remove(id),
// .list() -> Promise of a JSON string. The work runs in addon_worker.js,
// because OPFS writes are only allowed in a worker on iOS.

(function () {
  if (window.__tmnfFiles) return;

  var pending = {};
  var nextId = 1;
  var worker = null;
  var failed = false;

  function ensureWorker() {
    if (worker || failed) return worker;
    try {
      var source = window.__tmnfAddonWorkerSource;
      if (!source) {
        failed = true;
        return null;
      }
      var url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
      worker = new Worker(url);
      worker.onmessage = function (ev) {
        var msg = ev.data || {};
        var done = pending[msg.id];
        if (!done) return;
        delete pending[msg.id];
        done(String(msg.result || ''));
      };
      worker.onerror = function () {
        for (var id in pending) {
          var done = pending[id];
          delete pending[id];
          done(JSON.stringify({ ok: false, message: 'The add-on helper stopped. Try again.' }));
        }
        try { worker.terminate(); } catch (e) {}
        worker = null;
      };
    } catch (e) {
      failed = true;
      worker = null;
    }
    return worker;
  }

  function call(op, args) {
    return new Promise(function (resolve) {
      var w = ensureWorker();
      if (!w) {
        resolve(JSON.stringify({ ok: false, message: 'Could not start the add-on helper.' }));
        return;
      }
      var id = nextId++;
      pending[id] = resolve;
      w.postMessage({ id: id, op: op, args: args || {} });
    });
  }

  window.__tmnfFiles = {
    install: function (url, name, kind, overridePath) {
      return call('install', { url: url, name: name, kind: kind, overridePath: overridePath });
    },
    remove: function (id) {
      return call('remove', { id: id });
    },
    list: function () {
      return call('list', {});
    }
  };
})();
