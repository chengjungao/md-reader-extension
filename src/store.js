/**
 * 拾光 Markdown 阅读器 —— 存储层
 * ------------------------------------------------------------------
 * IndexedDB 结构：
 *   kv    : 无 keyPath，存 prefs / rootHandle / 树快照 / 上次阅读位置
 *   files : keyPath=path，存每个 md 的文本快照（断权限也能读）
 *
 * 关键点：FileSystemFileHandle / FileSystemDirectoryHandle 可以被
 * structured clone，所以「重新打开浏览器后还记得上次的文件夹」靠
 * 把 handle 直接存进 IndexedDB 实现（配 queryPermission 判断）。
 */
(function (global) {
  'use strict';

  var DB_NAME = 'md-reader-db';
  var DB_VERSION = 1;
  var dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv');
        if (!db.objectStoreNames.contains('files')) db.createObjectStore('files', { keyPath: 'path' });
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
      req.onblocked = function () { reject(new Error('IndexedDB 被其他标签页占用，请关闭后重试')); };
    });
    return dbPromise;
  }

  function withStore(name, mode, fn) {
    return openDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var t = db.transaction(name, mode);
        var store = t.objectStore(name);
        var result;
        try {
          result = fn(store);
        } catch (err) {
          reject(err);
          return;
        }
        t.oncomplete = function () { resolve(result); };
        t.onerror = function () { reject(t.error); };
        t.onabort = function () { reject(t.error || new Error('事务被中止')); };
      });
    });
  }

  function reqToPromise(req) {
    return new Promise(function (resolve, reject) {
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  var Store = {
    /* ---------------- kv ---------------- */
    get: function (key) {
      return withStore('kv', 'readonly', function (s) { return reqToPromise(s.get(key)); });
    },

    set: function (key, value) {
      return withStore('kv', 'readwrite', function (s) { s.put(value, key); });
    },

    del: function (key) {
      return withStore('kv', 'readwrite', function (s) { s.delete(key); });
    },

    /* ---------------- files ---------------- */
    putFiles: function (records) {
      if (!records || !records.length) return Promise.resolve();
      return withStore('files', 'readwrite', function (s) {
        records.forEach(function (r) { s.put(r); });
      });
    },

    putFile: function (rec) {
      return withStore('files', 'readwrite', function (s) { s.put(rec); });
    },

    getFile: function (path) {
      return withStore('files', 'readonly', function (s) { return reqToPromise(s.get(path)); });
    },

    getAllFiles: function () {
      return withStore('files', 'readonly', function (s) { return reqToPromise(s.getAll()); });
    },

    clearFiles: function () {
      return withStore('files', 'readwrite', function (s) { s.clear(); });
    },

    /* ---------------- 组合操作 ---------------- */
    saveWorkspace: function (payload) {
      return Store.set('workspace', payload);
    },

    getWorkspace: function () {
      return Store.get('workspace');
    },

    clearWorkspace: async function () {
      await Store.del('workspace');
      await Store.clearFiles();
    },

    estimate: async function () {
      try {
        if (!navigator.storage || !navigator.storage.estimate) return null;
        return await navigator.storage.estimate();
      } catch (e) {
        return null;
      }
    },

    /* ---------------- 句柄工具 ---------------- */
    async permState(handle) {
      if (!handle) return 'denied';
      try {
        return await handle.queryPermission({ mode: 'read' });
      } catch (e) {
        return 'denied';
      }
    },

    async requestPerm(handle) {
      if (!handle) return 'denied';
      try {
        return await handle.requestPermission({ mode: 'read' });
      } catch (e) {
        return 'denied';
      }
    },

    /** 从根句柄按路径取子目录句柄，用于解析相对图片路径 */
    async resolveDir(rootHandle, dirPath) {
      if (!rootHandle) return null;
      var segments = String(dirPath || '').split('/').filter(Boolean);
      var cur = rootHandle;
      for (var i = 0; i < segments.length; i++) {
        try {
          cur = await cur.getDirectoryHandle(segments[i]);
        } catch (e) {
          return null;
        }
      }
      return cur;
    },

    async readFileByPath(rootHandle, filePath) {
      var idx = filePath.lastIndexOf('/');
      var dirPath = idx === -1 ? '' : filePath.slice(0, idx);
      var name = idx === -1 ? filePath : filePath.slice(idx + 1);
      var dir = await Store.resolveDir(rootHandle, dirPath);
      if (!dir) return null;
      try {
        var fh = await dir.getFileHandle(name);
        return await fh.getFile();
      } catch (e) {
        return null;
      }
    }
  };

  global.Store = Store;
})(typeof globalThis !== 'undefined' ? globalThis : this);
