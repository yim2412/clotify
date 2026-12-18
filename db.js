/* 휴대폰 안 기록(IndexedDB). 화면과 서비스 워커가 같이 쓴다. */
(function (root) {
  const DB_NAME = "clotify";
  const DB_VERSION = 1;

  function open() {
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains("items")) {
          const s = db.createObjectStore("items", { keyPath: "id" });
          s.createIndex("end", "end");
          s.createIndex("group", "group");
        }
        if (!db.objectStoreNames.contains("meta")) db.createObjectStore("meta");
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  function run(storeName, mode, fn) {
    return open().then((db) => new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let result;
      Promise.resolve(fn(store)).then((r) => { result = r; });
      tx.oncomplete = () => { db.close(); resolve(result); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    }));
  }

  function reqP(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  const ClotifyDB = {
    /** 같은 id 가 다시 오면(PC 가 재전송) 내용은 새것으로, 읽음 표시는 그대로 둔다. */
    put(item) {
      return run("items", "readwrite", (s) => reqP(s.get(item.id)).then((old) => {
        item.read = old ? !!old.read : false;
        item.received = old ? old.received : Date.now();
        return reqP(s.put(item));
      }));
    },
    get(id) { return run("items", "readonly", (s) => reqP(s.get(id))); },
    all() {
      return run("items", "readonly", (s) => reqP(s.getAll()))
        .then((xs) => xs.sort((a, b) => b.end - a.end || b.received - a.received));
    },
    byGroup(group) { return run("items", "readonly", (s) => reqP(s.index("group").getAll(group))); },
    markRead(id) {
      return run("items", "readwrite", (s) => reqP(s.get(id)).then((x) => {
        if (x && !x.read) { x.read = true; return reqP(s.put(x)); }
      }));
    },
    markAllRead() {
      return run("items", "readwrite", (s) => reqP(s.getAll()).then((xs) =>
        Promise.all(xs.filter((x) => !x.read).map((x) => { x.read = true; return reqP(s.put(x)); }))));
    },
    clear() { return run("items", "readwrite", (s) => reqP(s.clear())); },
    getMeta(key) { return run("meta", "readonly", (s) => reqP(s.get(key))); },
    setMeta(key, value) { return run("meta", "readwrite", (s) => reqP(s.put(value, key))); },
  };
  root.ClotifyDB = ClotifyDB;
})(self);
