/*
 * Triage storage adapter: a Claude artifact's database.
 *
 * Triage was originally built as a Claude artifact, and this adapter is that
 * original storage layer, extracted. It gives you cross-device sync with live
 * updates and no server of your own to run.
 *
 * To use it:
 *
 *   1. Publish index.html as a Claude artifact, with this file loaded first:
 *        <script src="adapters/claude-artifact.js"></script>
 *      in the <head>. (As a single-file artifact, paste this IIFE into a
 *      <script> block in the <head> instead.)
 *
 *   2. Declare the database capability on the artifact:
 *        capabilities: { db: { rules: [{ path: "", read: "admin", write: "admin" }] },
 *                        user: {} }
 *      Those rules keep the task list readable only by you and anyone you
 *      make an editor, even if you later share the page for viewing.
 *
 * Outside a Claude artifact `window.claude` does not exist, this file installs
 * nothing, and Triage falls back to localStorage on its own.
 *
 * Collections used: `tasks`, `threads`, and the document `config/settings`.
 */
(function () {
  "use strict";

  if (typeof window === "undefined" ||
      !window.claude ||
      typeof window.claude.use !== "function") {
    return; // not running inside a Claude artifact; leave TRIAGE_STORE unset
  }

  var dbPromise = null;
  function db() {
    if (!dbPromise) {
      dbPromise = Promise.resolve(window.claude.use("db")).then(function (d) {
        if (!d) throw new Error("the artifact database is unavailable (are you signed in?)");
        return d;
      });
    }
    return dbPromise;
  }

  /* The host may hand back plain objects, Firestore-style snapshots, or a
     map keyed by id. Normalise all three rather than guessing. */
  function toList(snap) {
    if (!snap) return [];
    if (Array.isArray(snap)) {
      return snap.map(function (d) {
        if (d && typeof d.data === "function") {
          var v = d.data() || {}; v.id = d.id || v.id; return v;
        }
        if (d && d.data && typeof d.data === "object") {
          var o = Object.assign({}, d.data); o.id = d.id || o.id; return o;
        }
        return d;
      }).filter(Boolean);
    }
    if (Array.isArray(snap.docs)) return toList(snap.docs);
    if (typeof snap === "object") {
      return Object.keys(snap).map(function (k) {
        var v = snap[k];
        if (!v || typeof v !== "object") return null;
        var o = Object.assign({}, v);
        if (o.id == null) o.id = k;
        return o;
      }).filter(Boolean);
    }
    return [];
  }

  function toDoc(snap) {
    if (!snap) return null;
    if (typeof snap.data === "function") return snap.data() || null;
    if (snap.data && typeof snap.data === "object") return snap.data;
    return typeof snap === "object" ? snap : null;
  }

  function collection(d, name) {
    return typeof d.collection === "function" ? d.collection(name) : null;
  }

  function docRef(d, path) {
    var parts = path.split("/");
    if (typeof d.collection === "function" && parts.length === 2) {
      try { return d.collection(parts[0]).doc(parts[1]); } catch (e) { /* fall through */ }
    }
    if (typeof d.doc === "function") return d.doc(path);
    return null;
  }

  function readAll(d) {
    function once(name) {
      var c = collection(d, name);
      if (!c || typeof c.get !== "function") return Promise.resolve([]);
      return Promise.resolve(c.get()).then(toList).catch(function () { return []; });
    }
    var settingsRef = docRef(d, "config/settings");
    var settings = settingsRef && typeof settingsRef.get === "function"
      ? Promise.resolve(settingsRef.get()).then(toDoc).catch(function () { return null; })
      : Promise.resolve(null);

    return Promise.all([once("tasks"), once("threads"), settings])
      .then(function (r) {
        return { tasks: r[0], threads: r[1], settings: r[2] || {} };
      });
  }

  window.TRIAGE_STORE = {

    load: function () {
      return db().then(readAll);
    },

    saveTask: function (task) {
      return db().then(function (d) {
        var r = docRef(d, "tasks/" + task.id);
        if (!r) throw new Error("the database did not provide a document reference");
        return r.set(task);
      });
    },

    deleteTask: function (id) {
      return db().then(function (d) {
        var r = docRef(d, "tasks/" + id);
        if (!r) throw new Error("the database did not provide a document reference");
        return r.delete();
      });
    },

    saveThread: function (thread) {
      return db().then(function (d) {
        var r = docRef(d, "threads/" + thread.id);
        if (!r) throw new Error("the database did not provide a document reference");
        return r.set(thread);
      });
    },

    saveSettings: function (settings) {
      return db().then(function (d) {
        var r = docRef(d, "config/settings");
        if (!r) throw new Error("the database did not provide a document reference");
        return r.set(settings);
      });
    },

    /* Live updates: the same list open on a phone and a laptop stay in step. */
    subscribe: function (onChange) {
      db().then(function (d) {
        var state = { tasks: [], threads: [], settings: {} };
        var seeded = false;

        function push() { if (seeded) onChange(state); }

        var ct = collection(d, "tasks");
        if (ct && typeof ct.onSnapshot === "function") {
          ct.onSnapshot(function (snap) { state.tasks = toList(snap); push(); },
                        function () {});
        }
        var cth = collection(d, "threads");
        if (cth && typeof cth.onSnapshot === "function") {
          cth.onSnapshot(function (snap) { state.threads = toList(snap); push(); },
                         function () {});
        }
        var sr = docRef(d, "config/settings");
        if (sr && typeof sr.onSnapshot === "function") {
          sr.onSnapshot(function (snap) { state.settings = toDoc(snap) || {}; push(); },
                        function () {});
        }

        // Don't push a half-empty state over the data load() just returned.
        setTimeout(function () { seeded = true; }, 1000);
      }).catch(function () { /* no live updates; saves still work */ });
    }
  };
})();
