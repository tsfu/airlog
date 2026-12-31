"use strict";

const { describe, test, before } = require("node:test");
const assert = require("node:assert/strict");
const { TestApp, plain } = require("./harness.js");

const TRIPS = [
  {
    departureIATA: "BOS", arrivalIATA: "LHR", takeOffTime: "2024-09-24T19:40", landingTime: "2024-09-25T06:50",
    duration: "6h 10min", distance: "5000.00km", airline: "BAW", aircraft: "772",
  },
  {
    departureIATA: "LHR", arrivalIATA: "BOS", takeOffTime: "2024-10-02T10:00", landingTime: "2024-10-02T12:00",
    duration: "7h 0min", distance: "5000.00km", airline: "BAW", aircraft: "772",
  },
  {
    departureIATA: "JFK", arrivalIATA: "LAX", takeOffTime: "2024-07-21T11:34", landingTime: "2024-07-21T17:34",
    duration: "6h 0min", distance: "4000.00km", airline: "DAL", aircraft: "",
  },
];

async function appWithTrips() {
  const app = await TestApp.create();
  await app.importJson(JSON.stringify(TRIPS));
  assert.equal(app.trips.length, TRIPS.length);
  return app;
}

describe("stats calculations", () => {
  let app;
  const call = (name, ...args) => plain(app.eval(name)(...args));

  before(async () => {
    app = await appWithTrips();
  });

  test("totals", () => {
    assert.equal(call("getFlightsTotal"), 3);
    assert.equal(call("getDistanceTotal"), "14000.00");
    assert.deepEqual(call("getAirTimeTotal"), { hours: "19", mins: "10", daysText: "", weeksText: "" });
  });

  test("a return trip counts as the same route", () => {
    assert.deepEqual(call("getRoutesRanking"), [
      { route: "BOS-LHR", count: 2 },
      { route: "JFK-LAX", count: 1 },
    ]);
  });

  test("airport, airline and aircraft rankings", () => {
    assert.deepEqual(call("getAirportsRanking").slice(0, 2), [
      { airport: "BOS", count: 2 },
      { airport: "LHR", count: 2 },
    ]);
    assert.deepEqual(call("getAirlinesRanking"), [
      { airline: "BAW", count: 2 },
      { airline: "DAL", count: 1 },
    ]);
    assert.deepEqual(call("getAircraftsRanking"), [{ aircraft: "772", count: 2 }], "unknown aircraft is skipped");
  });

  test("country, airline and aircraft sets", () => {
    assert.deepEqual([...app.eval("getCountriesSet")()].sort(), ["GB", "US"]);
    assert.equal(app.eval("getAirlinesSet")().size, 2);
    assert.equal(app.eval("getAircraftsSet")().size, 1);
  });

  test("longest and shortest flights by duration and distance", () => {
    const byDuration = call("getDurationRanking");
    assert.equal(byDuration[0].departureIATA + "-" + byDuration[0].arrivalIATA, "LHR-BOS");
    assert.equal(byDuration.at(-1).departureIATA, "JFK");
    const byDistance = call("getDistanceRanking");
    assert.equal(byDistance.at(-1).departureIATA, "JFK");
  });

  test("text parsers and helpers", () => {
    assert.equal(call("durationTextToMins", "6h 10min"), 370);
    assert.ok(Number.isNaN(app.eval("durationTextToMins")("soon")));
    assert.equal(call("distanceTextToKm", "5239.45km"), 5239.45);
    assert.ok(Number.isNaN(app.eval("distanceTextToKm")("far")));
    assert.equal(call("getAlternativeDistance", 40075).earth, "1.00");
    assert.equal(call("getTimeText", 1, "day"), " day ");
    assert.equal(call("getTimeText", 2, "day"), " days ");
  });

  test("long air time is also shown in days and weeks", async () => {
    const big = await TestApp.create();
    await big.importJson(
      JSON.stringify([
        { ...TRIPS[0], duration: "200h 5min" },
        { ...TRIPS[1], duration: "190h 0min" },
      ])
    );
    const total = plain(big.eval("getAirTimeTotal")());
    assert.equal(total.hours, "390");
    assert.equal(total.daysText, "16 days 6 hours 5 min");
    assert.equal(total.weeksText, "2 weeks 2 days 6 hours 5 min");
  });
});

describe("stats page rendering", () => {
  test("shows the empty state when there are no trips", async () => {
    const app = await TestApp.create();
    assert.equal(app.$(".no-stats").state.visible, true);
    assert.equal(app.$(".stats-card").state.visible, false);
  });

  test("fills the cards from the trips", async () => {
    const app = await appWithTrips();
    assert.deepEqual(app.errors, []);
    assert.equal(app.$(".stats-card").state.visible, true);
    assert.equal(app.$("#totalFlight").text(), 3);
    assert.equal(app.$("#totalCountries").text(), 2);
    assert.equal(app.$("#topRoute").text(), "BOS-LHR");
    assert.equal(app.$("#topRouteCount").text(), "2 times");
    assert.equal(app.$("#topAirline").text(), "British Airways - BA/BAW");
    assert.equal(app.$("#slowRoute").text(), "LHR-BOS");
    assert.equal(app.$("#quickRoute").text(), "JFK-LAX");
  });

  test("codes missing from the reference data don't break the table or stats", async () => {
    const app = await appWithTrips();
    app.eval('airlineDataMap.delete("BAW"); aircraftDataMap.delete("772"); airportDataMap.delete("LHR");');
    assert.doesNotThrow(() => app.eval("loadStats")());
    const trip = app.eval("trips")[0];
    const row = app.rowFor(trip.id);
    assert.doesNotThrow(() => app.eval("populateRow")(trip, row));
    assert.equal(row.cells[0].getAttribute("data-tooltip"), "Unknown Airline");
    assert.match(row.cells[6].innerHTML, /unknown/);
  });
});
