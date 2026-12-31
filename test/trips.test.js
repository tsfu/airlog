"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const { TestApp } = require("./harness.js");

const BOS_LHR = {
  departureIATA: "BOS (Logan International Airport)",
  arrivalIATA: "LHR",
  departureCity: "Boston",
  arrivalCity: "London",
  takeOffTime: "2024-09-24T19:40",
  landingTime: "2024-09-25T06:50",
  flightNumber: "ba 238",
  airline: "British Airways (BA/BAW)",
  aircraft: "Boeing 777-200 (B772/772)",
  tailNumber: " G-VIIA ",
  seatClass: "Economy",
  seatNumber: "32B",
};

describe("add trip", () => {
  test("form submit normalizes input, computes duration/distance, persists and renders", async () => {
    const app = await TestApp.create();
    await app.submitTripForm(BOS_LHR);

    assert.deepEqual(app.alerts, []);
    assert.deepEqual(app.trips, [
      {
        departureIATA: "BOS",
        arrivalIATA: "LHR",
        departureCity: "Boston",
        arrivalCity: "London",
        takeOffTime: "2024-09-24T19:40",
        landingTime: "2024-09-25T06:50",
        duration: "6h 10min",
        distance: "5239.45km",
        flightNumber: "BA238",
        airline: "BAW",
        aircraft: "772",
        tailNumber: "G-VIIA",
        seatClass: "Economy",
        seatNumber: "32B",
        id: "BOSLHR202409241940",
      },
    ]);
    assert.deepEqual(app.storedTrips, app.trips);
    assert.equal(app.tableRows.length, 1);
    assert.equal(app.tableRows[0].id, "BOSLHR202409241940");
    assert.deepEqual(app.routeIds, ["point-BOS", "point-LHR", "route-BOS-LHR"]);
    assert.equal(app.$("#addTripModal").state.visible, false, "modal closes after submit");
  });

  test("unknown airline and aircraft codes are stored as empty", async () => {
    const app = await TestApp.create();
    await app.submitTripForm({ ...BOS_LHR, airline: "Nope Air (NO/XQZ)", aircraft: "Paper plane" });
    assert.equal(app.trips[0].airline, "");
    assert.equal(app.trips[0].aircraft, "");
    const row = app.tableRows[0];
    assert.equal(row.cells[0].getAttribute("data-tooltip"), "Unknown Airline");
    assert.match(row.cells[6].innerHTML, /unknown/);
  });

  test("an invalid airport alerts and adds nothing", async () => {
    const app = await TestApp.create();
    await app.submitTripForm({ ...BOS_LHR, arrivalIATA: "ZZZ" });
    assert.equal(app.trips.length, 0);
    assert.equal(app.tableRows.length, 0);
    assert.equal(app.alerts.length, 1);
    assert.match(app.alerts[0], /Cannot add trip: airport not found/);
  });

  test("the same flight added twice gets a unique id", async () => {
    const app = await TestApp.create();
    await app.submitTripForm(BOS_LHR);
    await app.submitTripForm(BOS_LHR);
    assert.deepEqual(
      app.trips.map((t) => t.id),
      ["BOSLHR202409241940", "BOSLHR2024092419401"]
    );
    assert.deepEqual(app.routeIds, ["point-BOS", "point-LHR", "route-BOS-LHR"]);
  });

  test("typing an airport code fills the city", async () => {
    const app = await TestApp.create();
    app.setFields({ departureIATA: "hkg" });
    app.$("#departureIATA").trigger("keyup");
    assert.equal(app.$("#departureCity").val(), "Hong Kong");
  });
});

describe("edit trip", () => {
  test("changing the arrival airport recomputes fields, row, routes and storage", async () => {
    const app = await TestApp.create();
    await app.submitTripForm(BOS_LHR);
    const id = app.trips[0].id;

    await app.editTrip(id, { arrivalIATA: "CDG", arrivalCity: "Paris", landingTime: "2024-09-25T07:50" });

    assert.deepEqual(app.alerts, []);
    const trip = app.trips[0];
    assert.equal(trip.id, id, "id is kept");
    assert.equal(trip.arrivalIATA, "CDG");
    assert.equal(trip.duration, "6h 10min");
    assert.notEqual(trip.distance, "5239.45km");
    assert.equal(trip.airline, "BAW", "unchanged fields are kept");
    assert.deepEqual(app.storedTrips, app.trips);
    assert.match(app.rowFor(id).cells[3].innerHTML, /CDG/);
    assert.deepEqual(app.routeIds, ["point-BOS", "point-CDG", "route-BOS-CDG"]);
    assert.equal(app.$("#updateTripButton").attr("hidden"), "hidden", "form returns to add mode");
  });

  test("an invalid airport alerts and leaves the trip unchanged", async () => {
    const app = await TestApp.create();
    await app.submitTripForm(BOS_LHR);
    const before = app.trips;

    await app.editTrip(before[0].id, { arrivalIATA: "ZZZ" });

    assert.equal(app.alerts.length, 1);
    assert.match(app.alerts[0], /Airport not found/);
    assert.deepEqual(app.trips, before);
    assert.deepEqual(app.storedTrips, before);
  });
});

describe("delete trip", () => {
  test("removes the trip from memory, storage, table and globe", async () => {
    const app = await TestApp.create();
    await app.submitTripForm(BOS_LHR);
    await app.submitTripForm({ ...BOS_LHR, departureIATA: "JFK", takeOffTime: "2024-10-01T18:00", landingTime: "2024-10-02T06:00" });
    const [first, second] = app.trips;

    await app.deleteTrip(first.id);

    assert.deepEqual(app.trips.map((t) => t.id), [second.id]);
    assert.deepEqual(app.storedTrips.map((t) => t.id), [second.id]);
    assert.deepEqual(app.tableRows.map((r) => r.id), [second.id]);
    assert.deepEqual(app.routeIds, ["point-JFK", "point-LHR", "route-JFK-LHR"]);
    assert.equal(app.eval("getTripById")(first.id), null);
  });
});

describe("storage", () => {
  test("trips survive a reload", async () => {
    const first = await TestApp.create();
    await first.submitTripForm(BOS_LHR);
    const saved = first.localStorage.getItem("tripsStorage");

    const reloaded = await TestApp.create({ storage: { tripsStorage: saved } });
    assert.deepEqual(reloaded.trips, first.trips);
    assert.equal(reloaded.tableRows.length, 1);
    assert.deepEqual(reloaded.routeIds, first.routeIds);
  });

  test("invalid stored trips are skipped on load", async () => {
    const good = (await (async () => {
      const a = await TestApp.create();
      await a.submitTripForm(BOS_LHR);
      return a.trips[0];
    })());
    const bad = { ...good, id: "BAD", departureIATA: "ZZZ" };
    const app = await TestApp.create({ storage: { tripsStorage: JSON.stringify([good, bad]) } });
    assert.deepEqual(app.trips.map((t) => t.id), [good.id]);
    assert.deepEqual(app.storedTrips.map((t) => t.id), [good.id], "storage is rewritten without the bad row");
  });

  test("corrupted storage is cleared instead of breaking startup", async () => {
    const app = await TestApp.create({ storage: { tripsStorage: "{not json" } });
    assert.deepEqual(app.trips, []);
    assert.equal(app.localStorage.getItem("tripsStorage"), null);
  });
});

describe("tab routing", () => {
  const active = (app) =>
    ["#cesiumContainer", "#travel-log", "#travel-stats", "#radar-view"].filter((id) => app.$(id).hasClass("active"));

  test("the URL hash picks the tab on load", async () => {
    const app = await TestApp.create({ hash: "#stats" });
    assert.deepEqual(active(app), ["#travel-stats"]);
    assert.ok(app.$('.tab-link[href="#stats"]').hasClass("active"));
  });

  test("an empty or unknown hash opens Trips", async () => {
    assert.deepEqual(active(await TestApp.create()), ["#travel-log"]);
    assert.deepEqual(active(await TestApp.create({ hash: "#nope" })), ["#travel-log"]);
    assert.deepEqual(active(await TestApp.create({ hash: "#constructor" })), ["#travel-log"]);
  });

  test("hashchange switches tabs and starts Radar on first open", async () => {
    const app = await TestApp.create();
    let radarInits = 0;
    app.context.initRadarTab = () => radarInits++;
    app.context.location.hash = "#radar";
    app.env.windowHandlers.hashchange();
    assert.deepEqual(active(app), ["#radar-view"]);
    assert.ok(!app.$('.tab-link[href="#trips"]').hasClass("active"));
    assert.equal(radarInits, 1);
  });
});
