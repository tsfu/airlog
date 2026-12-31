// Loads the real browser scripts (utils.js, table.js, stats.js, main.js) into a Node vm context
// with small fakes for the DOM, jQuery, Cesium, storage and GeoTZ, so app logic runs unmodified.
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const crypto = require("node:crypto");

const ROOT = path.resolve(__dirname, "..");
const CACHE_DIR = path.join(__dirname, ".cache");
const APP_SCRIPTS = ["utils.js", "table.js", "stats.js", "main.js"];
// Third-party libs the app scripts need, matched against <script src> in index.html.
const VENDOR_LIBS = ["luxon", "papaparse"];
const REQUIRED_FORM_FIELDS = ["#departureIATA", "#arrivalIATA", "#takeOffTime", "#landingTime"];
// Class selectors that match several id/attribute selectors used by the app, as in index.html.
const SELECTOR_GROUPS = {
  ".tab-content": ["#cesiumContainer", "#travel-log", "#travel-stats", "#radar-view"],
  ".tab-link": ["globe", "trips", "stats", "radar"].map((r) => '.tab-link[href="#' + r + '"]'),
};

// Real GeoTZ downloads timezone data at runtime; tests use this fixed table instead.
const AIRPORT_TIMEZONES = {
  AMS: "Europe/Amsterdam",
  ANC: "America/Anchorage",
  ATL: "America/New_York",
  BKK: "Asia/Bangkok",
  BOS: "America/New_York",
  CDG: "Europe/Paris",
  CTU: "Asia/Shanghai",
  DFW: "America/Chicago",
  DOH: "Asia/Qatar",
  DPS: "Asia/Makassar",
  DXB: "Asia/Dubai",
  EWR: "America/New_York",
  FAI: "America/Anchorage",
  FLL: "America/New_York",
  FRA: "Europe/Berlin",
  HKG: "Asia/Hong_Kong",
  ICN: "Asia/Seoul",
  JFK: "America/New_York",
  LAX: "America/Los_Angeles",
  LHR: "Europe/London",
  MAD: "Europe/Madrid",
  MEX: "America/Mexico_City",
  MIA: "America/New_York",
  MIG: "Asia/Shanghai",
  MSY: "America/Chicago",
  NRT: "Asia/Tokyo",
  PEK: "Asia/Shanghai",
  PHL: "America/New_York",
  PVG: "Asia/Shanghai",
  SEA: "America/Los_Angeles",
  SFO: "America/Los_Angeles",
  SHA: "Asia/Shanghai",
  SIN: "Asia/Singapore",
  SYD: "Australia/Sydney",
  XIY: "Asia/Shanghai",
  XNN: "Asia/Shanghai",
  YYZ: "America/Toronto",
};

// ---------------------------------------------------------------------------
// Script loading
// ---------------------------------------------------------------------------

function findVendorTag(html, name) {
  const tags = html.match(/<script\b[^>]*>/g) || [];
  const tag = tags.find((t) => /\bsrc="/.test(t) && t.toLowerCase().includes(name));
  if (!tag) {
    throw new Error("No <script> tag for " + name + " in index.html");
  }
  return {
    src: tag.match(/\bsrc="([^"]+)"/)[1],
    integrity: (tag.match(/\bintegrity="([^"]+)"/) || [])[1],
  };
}

function checkIntegrity(buffer, integrity, src) {
  const dash = integrity.indexOf("-");
  const algo = integrity.slice(0, dash);
  const expected = integrity.slice(dash + 1);
  const actual = crypto.createHash(algo).update(buffer).digest("base64");
  if (actual !== expected) {
    throw new Error("SRI mismatch for " + src + " (expected " + integrity + ")");
  }
}

// Downloads the exact CDN file index.html uses (cached in test/.cache) and checks its SRI hash.
async function loadVendorScript(name) {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const { src, integrity } = findVendorTag(html, name);
  if (!integrity) {
    throw new Error("Missing integrity attribute for " + src);
  }
  const cacheName =
    crypto.createHash("sha1").update(src).digest("hex").slice(0, 12) + "-" + path.basename(src);
  const cacheFile = path.join(CACHE_DIR, cacheName);

  let buffer;
  if (fs.existsSync(cacheFile)) {
    buffer = fs.readFileSync(cacheFile);
  } else {
    const res = await fetch(src);
    if (!res.ok) {
      throw new Error("Download failed (" + res.status + "): " + src);
    }
    buffer = Buffer.from(await res.arrayBuffer());
    checkIntegrity(buffer, integrity, src);
    fs.mkdirSync(CACHE_DIR, { recursive: true });
    fs.writeFileSync(cacheFile, buffer);
  }
  checkIntegrity(buffer, integrity, src);
  return new vm.Script(buffer.toString("utf8"), { filename: src });
}

function loadAppScript(file) {
  let code = fs.readFileSync(path.join(ROOT, file), "utf8");
  if (file === "main.js") {
    // Expose the startup promise so tests can wait for data loading to finish.
    const entry = /^init\(\);\s*$/m;
    if (!entry.test(code)) {
      throw new Error("main.js no longer ends with `init();` - update test/harness.js");
    }
    code = code.replace(entry, "globalThis.__initPromise = init();");
  }
  return new vm.Script(code, { filename: path.join(ROOT, file) });
}

let scriptsPromise = null;
function loadScripts() {
  if (!scriptsPromise) {
    scriptsPromise = (async () => ({
      vendor: await Promise.all(VENDOR_LIBS.map(loadVendorScript)),
      app: APP_SCRIPTS.map(loadAppScript),
    }))();
  }
  return scriptsPromise;
}

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

class FakeClassList {
  constructor() {
    this.names = new Set();
  }
  add(...names) {
    names.forEach((n) => this.names.add(n));
  }
  remove(...names) {
    names.forEach((n) => this.names.delete(n));
  }
  contains(name) {
    return this.names.has(name);
  }
}

class FakeElement {
  constructor(tag = "div") {
    this.tagName = tag.toUpperCase();
    this.attributes = {};
    this.classList = new FakeClassList();
    this.dataset = {};
    this.style = {};
    this.children = [];
    this.innerHTML = "";
    this.textContent = "";
    this.value = "";
    this.parentElement = null;
  }
  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }
  getAttribute(name) {
    return name in this.attributes ? this.attributes[name] : null;
  }
  removeAttribute(name) {
    delete this.attributes[name];
  }
  appendChild(child) {
    this.children.push(child);
    child.parentElement = this;
    return child;
  }
  addEventListener() {}
  remove() {}
  click() {
    this.clicked = true;
  }
}

class FakeRow extends FakeElement {
  constructor(table) {
    super("tr");
    this.table = table;
    this.cells = [];
    this.id = "";
    this.parentElement = table;
  }
  insertCell(index) {
    const cell = new FakeElement("td");
    cell.parentElement = this;
    this.cells.splice(index, 0, cell);
    return cell;
  }
  get rowIndex() {
    return this.table.rows.indexOf(this);
  }
}

// One object stands in for both #travelLogTable and #travelTbody; rows[0] is the header row.
class FakeTable extends FakeElement {
  constructor() {
    super("table");
    this.rows = [new FakeRow(this)];
  }
  insertRow(index = -1) {
    const row = new FakeRow(this);
    if (index < 0) {
      this.rows.push(row);
    } else {
      this.rows.splice(index, 0, row);
    }
    return row;
  }
  deleteRow(index) {
    this.rows.splice(index, 1);
  }
  get bodyRows() {
    return this.rows.slice(1);
  }
}

class FakeEntities {
  constructor() {
    this.byId = new Map();
  }
  add(entity) {
    this.byId.set(entity.id, entity);
    return entity;
  }
  removeById(id) {
    return this.byId.delete(id);
  }
  removeAll() {
    this.byId.clear();
  }
}

function createCesium() {
  return {
    Ion: {},
    Viewer: class {
      constructor() {
        this.entities = new FakeEntities();
        this.baseLayerPicker = {
          viewModel: { imageryProviderViewModels: [], terrainProviderViewModels: [] },
        };
      }
    },
    Cartesian3: { fromDegrees: (lon, lat) => ({ lon, lat }) },
    Cartesian2: class {
      constructor(x, y) {
        this.x = x;
        this.y = y;
      }
    },
    Color: { WHITE: "white", fromCssColorString: (css) => css },
    LabelStyle: { FILL_AND_OUTLINE: 0 },
    VerticalOrigin: { BOTTOM: 0 },
    DistanceDisplayCondition: class {},
  };
}

class FakeStorage {
  constructor(seed = {}) {
    this.map = new Map(Object.entries(seed));
  }
  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null;
  }
  setItem(key, value) {
    this.map.set(key, String(value));
  }
  removeItem(key) {
    this.map.delete(key);
  }
  clear() {
    this.map.clear();
  }
}

function readRepoFile(url) {
  return fs.readFileSync(path.join(ROOT, url.replace(/^\.\//, "")), "utf8");
}

// Minimal jQuery: one persistent wrapper per selector that records values, attributes, classes,
// visibility and event handlers. Elements come from env.element(selector).
function createJQuery(env) {
  const wrappers = new Map();

  function makeWrapper(selector, getElement) {
    const state = { attrs: {}, props: {}, classes: new Set(), handlers: {}, children: [] };
    const w = {
      selector,
      state,
      length: 1,
      get 0() {
        return getElement();
      },
      val(...args) {
        if (args.length) {
          env.fields[selector] = args[0];
          return w;
        }
        return env.fields[selector] ?? "";
      },
      on(events, handler) {
        events.split(/\s+/).forEach((e) => {
          state.handlers[e] = handler;
        });
        return w;
      },
      keyup(handler) {
        return w.on("keyup", handler);
      },
      trigger(event) {
        const handler = state.handlers[event];
        if (handler) {
          env.lastHandlerResult = handler.call(getElement(), { preventDefault() {} });
        }
        return w;
      },
      attr(name, ...value) {
        if (value.length) {
          state.attrs[name] = value[0];
          return w;
        }
        return state.attrs[name];
      },
      removeAttr(name) {
        delete state.attrs[name];
        return w;
      },
      prop(name, ...value) {
        if (value.length) {
          state.props[name] = value[0];
          return w;
        }
        return state.props[name];
      },
      text(...value) {
        if (value.length) {
          state.text = value[0];
          return w;
        }
        return state.text ?? "";
      },
      show() {
        state.visible = true;
        return w;
      },
      hide() {
        state.visible = false;
        return w;
      },
      toggle(visible) {
        state.visible = visible;
        return w;
      },
      addClass(name) {
        state.classes.add(name);
        (SELECTOR_GROUPS[selector] || []).forEach((member) => $(member).addClass(name));
        return w;
      },
      removeClass(name) {
        state.classes.delete(name);
        (SELECTOR_GROUPS[selector] || []).forEach((member) => $(member).removeClass(name));
        return w;
      },
      toggleClass(name, on) {
        if (on) state.classes.add(name);
        else state.classes.delete(name);
        return w;
      },
      hasClass(name) {
        return state.classes.has(name);
      },
      append(child) {
        state.children.push(child);
        return w;
      },
      empty() {
        state.children = [];
        return w;
      },
      parent() {
        return $(selector + ":parent");
      },
      each() {
        return w;
      },
    };
    return w;
  }

  function $(arg) {
    if (typeof arg === "function") {
      env.readyCallbacks.push(arg);
      return undefined;
    }
    if (typeof arg !== "string") {
      return makeWrapper(null, () => arg);
    }
    if (!wrappers.has(arg)) {
      wrappers.set(arg, makeWrapper(arg, () => env.element(arg)));
    }
    return wrappers.get(arg);
  }

  $.fn = {};
  $.ajax = function ({ url, success, error }) {
    queueMicrotask(() => {
      try {
        const text = readRepoFile(url);
        success(url.endsWith(".json") ? JSON.parse(text) : text);
      } catch (err) {
        error(err);
      }
    });
  };
  return $;
}

// ---------------------------------------------------------------------------
// Test app
// ---------------------------------------------------------------------------

// JSON round trip: strips vm-realm prototypes so assert.deepStrictEqual works.
function plain(value) {
  return value === undefined ? undefined : JSON.parse(JSON.stringify(value));
}

class TestApp {
  // options.storage: initial localStorage entries; options.hash: initial URL hash (e.g. "#stats").
  static async create(options = {}) {
    const scripts = await loadScripts();
    const app = new TestApp(options);
    scripts.vendor.forEach((s) => s.runInContext(app.context));
    // Define $ after PapaParse so its jQuery plugin hook is skipped, as with the real load order.
    app.context.$ = app.context.jQuery = app.$;
    scripts.app.forEach((s) => s.runInContext(app.context));
    await app.context.__initPromise;
    app.env.readyCallbacks.splice(0).forEach((cb) => cb());
    return app;
  }

  constructor(options) {
    const env = {
      fields: {},
      alerts: [],
      confirms: [],
      confirmAnswer: true,
      warnings: [],
      errors: [],
      readyCallbacks: [],
      windowHandlers: {},
      reads: [],
      lastBlob: null,
      lastHandlerResult: undefined,
      table: new FakeTable(),
      elements: new Map(),
    };
    env.element = (selector) => {
      if (selector === "#travelLogTable" || selector === "#travelTbody") {
        return env.table;
      }
      if (selector === "#tripForm") {
        return {
          reset() {
            Object.keys(env.fields).forEach((k) => delete env.fields[k]);
          },
          checkValidity() {
            return REQUIRED_FORM_FIELDS.every((k) => String(env.fields[k] ?? "").trim() !== "");
          },
        };
      }
      if (!env.elements.has(selector)) {
        env.elements.set(selector, new FakeElement());
      }
      return env.elements.get(selector);
    };
    this.env = env;
    this.$ = createJQuery(env);
    // The real page starts with the Update button hidden and the Trips tab active.
    this.$("#updateTripButton").attr("hidden", "hidden");
    this.$("#travel-log").addClass("active");

    const localStorage = new FakeStorage(options.storage);
    this.localStorage = localStorage;

    class TestURL extends URL {}
    TestURL.createObjectURL = (blob) => {
      env.lastBlob = blob;
      return "blob:airlog-test";
    };
    TestURL.revokeObjectURL = () => {};

    const context = {
      console: {
        log() {},
        info() {},
        warn: (...args) => env.warnings.push(args.map(String).join(" ")),
        error: (...args) => env.errors.push(args.map(String).join(" ")),
      },
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      queueMicrotask,
      structuredClone,
      Blob,
      URL: TestURL,
      localStorage,
      sessionStorage: new FakeStorage(),
      location: { hash: options.hash || "" },
      document: {
        head: new FakeElement("head"),
        createElement: (tag) => new FakeElement(tag),
        querySelector: () => null,
        addEventListener() {},
      },
      matchMedia: () => ({ matches: false, addEventListener() {} }),
      addEventListener: (type, handler) => {
        env.windowHandlers[type] = handler;
      },
      alert: (message) => env.alerts.push(String(message)),
      confirm: (message) => {
        env.confirms.push(String(message));
        return env.confirmAnswer;
      },
      fetch: async (url) => {
        if (/^https?:/i.test(url)) {
          throw new Error("Network is disabled in tests: " + url);
        }
        const text = readRepoFile(url);
        return { ok: true, status: 200, json: async () => JSON.parse(text), text: async () => text };
      },
      FileReader: class {
        readAsText(file) {
          this.result = file.text;
          env.reads.push(Promise.resolve(this.onload && this.onload({ target: this })));
        }
      },
      GeoTZ: {
        find: async (lat, lon) => {
          const airports = this.eval("airportDataMap");
          for (const [iata, tz] of Object.entries(AIRPORT_TIMEZONES)) {
            const a = airports.get(iata);
            if (a && parseFloat(a.latitude) === lat && parseFloat(a.longitude) === lon) {
              return [tz];
            }
          }
          return [];
        },
      },
      Cesium: createCesium(),
    };
    context.window = context;
    this.context = vm.createContext(context);
  }

  eval(code) {
    return vm.runInContext(code, this.context);
  }

  get trips() {
    return plain(this.eval("trips"));
  }

  get storedTrips() {
    return JSON.parse(this.localStorage.getItem("tripsStorage") || "[]");
  }

  get tableRows() {
    return this.env.table.bodyRows;
  }

  get routeIds() {
    return [...this.eval("viewer").entities.byId.keys()].sort();
  }

  get alerts() {
    return this.env.alerts;
  }

  get errors() {
    return this.env.errors;
  }

  set confirmAnswer(answer) {
    this.env.confirmAnswer = answer;
  }

  setFields(fields) {
    Object.entries(fields).forEach(([id, value]) => {
      this.env.fields["#" + id] = value;
    });
  }

  rowFor(tripId) {
    return this.tableRows.find((row) => row.id === tripId);
  }

  // Fills the trip form and submits it, like a user clicking Add Trip -> Submit.
  async submitTripForm(fields) {
    this.$("#addTripButton").trigger("click");
    this.setFields(fields);
    this.$("#tripForm").trigger("submit");
    await this.env.lastHandlerResult;
  }

  // Clicks the row's edit button, changes the given fields, then submits the form.
  async editTrip(tripId, fields) {
    const row = this.rowFor(tripId);
    if (!row) {
      throw new Error("No table row for trip " + tripId);
    }
    row.cells[8].children[0].onclick();
    this.setFields(fields);
    this.$("#tripForm").trigger("submit");
    await this.env.lastHandlerResult;
  }

  async deleteTrip(tripId) {
    const row = this.rowFor(tripId);
    if (!row) {
      throw new Error("No table row for trip " + tripId);
    }
    await row.cells[8].children[1].onclick();
  }

  async importFile(inputSelector, text) {
    const input = { value: "C:\\fakepath\\upload" };
    const handler = this.$(inputSelector).state.handlers.change;
    handler.call(input, { target: { files: [{ text }] } });
    await Promise.all(this.env.reads.splice(0));
    return input;
  }

  importJson(text) {
    return this.importFile("#json-input", text);
  }

  importFR24(csvText) {
    return this.importFile("#csv-input", csvText);
  }

  // Runs the Export button handler and returns the parsed JSON it would download.
  async exportJson() {
    this.env.lastBlob = null;
    await this.eval("exportToJSON")();
    return this.env.lastBlob ? JSON.parse(await this.env.lastBlob.text()) : null;
  }
}

module.exports = { TestApp, plain, AIRPORT_TIMEZONES, ROOT };
