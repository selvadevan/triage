/*
 * Triage storage adapter: a generic REST backend.
 *
 * This is the one to copy and adapt. Load it before the page's own script:
 *
 *   <script src="adapters/rest.js"></script>
 *
 * in the <head> of index.html. The page script lives at the end of <body>,
 * so anything in <head> runs first.
 *
 * It expects a server exposing:
 *
 *   GET    /api/triage              -> { tasks, threads, settings }
 *   PUT    /api/triage/tasks/:id    <- a task object
 *   DELETE /api/triage/tasks/:id
 *   PUT    /api/triage/threads/:id  <- a thread object
 *   PUT    /api/triage/settings     <- a settings object
 *
 * Nothing about Triage requires those exact routes. Change them to whatever
 * your backend already speaks; only the five method names below matter.
 */
(function () {
  "use strict";

  var BASE = "/api/triage";

  function request(method, path, body) {
    var opts = {
      method: method,
      headers: { "Accept": "application/json" },
      credentials: "same-origin"
    };
    if (body !== undefined) {
      opts.headers["Content-Type"] = "application/json";
      opts.body = JSON.stringify(body);
    }
    return fetch(BASE + path, opts).then(function (res) {
      if (!res.ok) {
        // Reject with something a human can read: Triage puts this
        // message straight into the error banner.
        throw new Error("the server returned " + res.status + " " + res.statusText);
      }
      return res.status === 204 ? null : res.json();
    });
  }

  window.TRIAGE_STORE = {

    load: function () {
      return request("GET", "").then(function (v) {
        return {
          tasks: Array.isArray(v && v.tasks) ? v.tasks : [],
          threads: Array.isArray(v && v.threads) ? v.threads : [],
          settings: (v && v.settings) || {}
        };
      });
    },

    saveTask: function (task) {
      return request("PUT", "/tasks/" + encodeURIComponent(task.id), task);
    },

    deleteTask: function (id) {
      return request("DELETE", "/tasks/" + encodeURIComponent(id));
    },

    saveThread: function (thread) {
      return request("PUT", "/threads/" + encodeURIComponent(thread.id), thread);
    },

    saveSettings: function (settings) {
      return request("PUT", "/settings", settings);
    },

    /*
     * Optional. Delete this method if your backend has no push channel —
     * Triage checks for it and carries on without it.
     *
     * Polling is shown here because it works anywhere. A websocket or an
     * EventSource is better if you have one: call onChange(state) with the
     * same shape load() returns, whenever the data changes elsewhere.
     */
    subscribe: function (onChange) {
      var POLL_MS = 60000;
      setInterval(function () {
        request("GET", "")
          .then(function (v) { if (v) onChange(v); })
          .catch(function () { /* a failed poll is not worth interrupting anyone over */ });
      }, POLL_MS);
    }
  };
})();
