(function bootstrapUnifiedDemo(window, document) {
  "use strict";

  var root = document.documentElement;
  var appRoot = document.getElementById("app");
  if (!window.location.hash || /^#\/?$/.test(window.location.hash)) {
    window.history.replaceState(null, "", "#/client2/chat/copper-decision");
  }
  var mode = getMode(window.location.hash);
  var assetVersion = String(Date.now());

  function withVersion(path) {
    return String(path || "").indexOf("?") >= 0 ? path : path + "?v=" + assetVersion;
  }

  var manifests = {
    client: {
      styles: ["assets/css/client/app.css?v=20260916-search-dialog-5", "assets/css/client/responsive.css?v=20260916-search-dialog-5"],
      scripts: ["src/client/fixture.js?v=20260916-search-dialog-5", "src/client/app.js?v=20260916-search-dialog-5"]
    },
    client2: {
      styles: ["assets/css/client2/app.css", "assets/css/client2/responsive.css", "assets/css/client2/evidence.css", "assets/css/client2/calculation.css", "assets/css/client2/entry.css", "assets/css/client2/process.css"],
      scripts: ["src/client2/fixture.js", "src/client2/evidence.js", "src/client2/calculation.js", "assets/vendor/client2/pdf-lib.min.js", "assets/vendor/client2/fontkit.umd.min.js", "src/client2/report-export.js", "src/client2/app.js"]
    },
    ops: {
      styles: [
        "assets/css/ops/base.css",
        "assets/css/ops/shell.css",
        "assets/css/ops/components.css",
        "assets/css/ops/pages.css",
        "assets/css/ops/documents.css",
        "assets/css/ops/responsive.css"
      ],
      scripts: [
        "assets/vendor/echarts.min.js",
        "src/ops/namespace.js",
        "src/ops/supply-chain-seed.js",
        "src/ops/seed.js",
        "src/ops/store.js",
        "src/ops/selectors.js",
        "src/ops/router.js",
        "src/ops/dom.js",
        "src/ops/overlay.js",
        "src/ops/preview.js",
        "src/ops/directory-tree.js",
        "src/ops/charts.js",
        "src/ops/actions.js",
        "src/ops/file-processing.js",
        "src/ops/knowledge-context.js",
        "src/ops/knowledge.js",
        "src/ops/documents.js",
        "src/ops/data-access.js",
        "src/ops/rag.js",
        "src/ops/models.js",
        "src/ops/api-access.js",
        "src/ops/consumption.js",
        "src/ops/app.js"
      ]
    }
  };

  function getMode(hash) {
    if (/^#\/client2(?:\/|$)/.test(hash || "")) return "client2";
    return /^#\/?(?:knowledge|local-documents|enterprise-connections|external-information|models|retrieval-config|retrieval-test|api-access|consumption)(?:[/?]|$)/.test(hash || "") ? "ops" : "client";
  }

  function updateModeAttribute(nextMode) {
    root.dataset.demoMode = nextMode === "client2" ? "client" : nextMode;
    root.dataset.clientEntry = nextMode === "client2" ? "2" : "1";
  }

  function loadStyle(path) {
    return new Promise(function appendStyle(resolve, reject) {
      var link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = withVersion(path);
      link.dataset.demoStyle = mode;
      link.onload = resolve;
      link.onerror = function onError() { reject(new Error("无法加载样式：" + path)); };
      document.head.appendChild(link);
    });
  }

  function loadScript(path) {
    return new Promise(function appendScript(resolve, reject) {
      var script = document.createElement("script");
      script.src = withVersion(path);
      script.dataset.demoScript = mode;
      script.onload = resolve;
      script.onerror = function onError() { reject(new Error("无法加载脚本：" + path)); };
      document.body.appendChild(script);
    });
  }

  function escapeHtml(value) {
    return String(value == null ? "" : value)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#039;");
  }

  function showLoadError(error) {
    var message = error && error.message ? error.message : String(error);
    appRoot.innerHTML = '<main class="boot-error" role="alert"><h1>演示加载失败</h1><p>请通过本地 HTTP 服务打开页面，然后刷新重试。</p><code>' + escapeHtml(message) + "</code></main>";
  }

  function reloadForModeChange(event) {
    var nextMode = getMode(window.location.hash);
    if (nextMode !== mode) {
      if (event && event.stopImmediatePropagation) event.stopImmediatePropagation();
      window.location.reload();
    }
  }

  function start() {
    updateModeAttribute(mode);
    var manifest = manifests[mode];
    var styleQueue = manifest.styles.reduce(function chain(previous, path) {
      return previous.then(function load() { return loadStyle(path); });
    }, Promise.resolve());
    return styleQueue.then(function loadScripts() {
      return manifest.scripts.reduce(function chain(previous, path) {
        return previous.then(function load() { return loadScript(path); });
      }, Promise.resolve());
    });
  }

  // Expose the manifest for smoke tests and future adapters. The runtime is
  // still framework-free and does not require a build step.
  window.DataIntelligenceDemo = {
    mode: mode,
    manifests: manifests,
    getMode: getMode
  };
  window.addEventListener("hashchange", reloadForModeChange);
  start().catch(showLoadError);
})(window, document);
