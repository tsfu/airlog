"use strict";

const { describe, test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { TestApp, ROOT } = require("./harness.js");

describe("reference data loading", () => {
  let app;
  before(async () => {
    app = await TestApp.create();
  });

  test("loads without errors", () => {
    assert.deepEqual(app.errors, []);
  });

  test("airports are keyed by IATA with numeric coordinates", () => {
    const airports = app.eval("airportDataMap");
    assert.ok(airports.size > 9000, "expected 9000+ airports, got " + airports.size);
    for (const [key, airport] of airports) {
      assert.match(String(key), /^[A-Z0-9]{3}$/, "bad airport key " + key);
      assert.equal(airport.iata, key);
      assert.ok(Number.isFinite(parseFloat(airport.latitude)), key + " latitude");
      assert.ok(Number.isFinite(parseFloat(airport.longitude)), key + " longitude");
    }
  });

  test("well-known airports resolve to the right city and country", () => {
    const airports = app.eval("airportDataMap");
    assert.equal(airports.get("BOS").city, "Boston");
    assert.equal(airports.get("BOS").country_code, "US");
    assert.equal(airports.get("LHR").country_code, "GB");
    assert.equal(airports.get("HKG").country_code, "HK");
  });

  test("airlines are keyed by ICAO and entries without ICAO are dropped", () => {
    const airlines = app.eval("airlineDataMap");
    const raw = JSON.parse(fs.readFileSync(path.join(ROOT, "data/airlines.json"), "utf8"));
    assert.ok(airlines.size > 5000);
    assert.equal(app.eval('[...airlineDataMap.values()].filter(a => !a.icao).length'), 0);
    assert.ok(raw.some((a) => !a.icao), "fixture should contain entries without ICAO");
    for (const [key, airline] of airlines) {
      assert.equal(airline.icao, key);
    }
  });

  test("well-known airlines resolve to their current names", () => {
    const name = (icao) => app.eval("airlineDataMap").get(icao).name;
    assert.equal(name("DAL"), "Delta Air Lines");
    assert.equal(name("UAL"), "United Airlines");
    assert.equal(name("BAW"), "British Airways");
  });

  test("duplicate ICAO codes prefer the active airline", () => {
    const airlines = app.eval("airlineDataMap");
    assert.equal(airlines.get("JAL").name, "Japan Airlines");
    assert.equal(airlines.get("SWR").name, "Swiss International Air Lines");
  });

  test("aircraft are keyed by IATA designator", () => {
    const aircraft = app.eval("aircraftDataMap");
    assert.ok(aircraft.size > 200);
    assert.equal(aircraft.get("388").icao_code, "A388");
    assert.equal(aircraft.get("77W").icao_code, "B77W");
    for (const [key, entry] of aircraft) {
      assert.equal(entry.iata_code, key);
      assert.ok(entry.icao_code, key + " has no ICAO code");
    }
  });

  test("sample trips only use codes that exist in the reference data", () => {
    const sample = JSON.parse(fs.readFileSync(path.join(ROOT, "data/sample_trips.json"), "utf8"));
    const airports = app.eval("airportDataMap");
    const airlines = app.eval("airlineDataMap");
    const aircraft = app.eval("aircraftDataMap");
    sample.forEach((trip) => {
      assert.ok(airports.has(trip.departureIATA), trip.departureIATA);
      assert.ok(airports.has(trip.arrivalIATA), trip.arrivalIATA);
      assert.ok(airlines.has(trip.airline), trip.airline);
      assert.ok(aircraft.has(trip.aircraft), trip.aircraft);
    });
  });

  test("autocomplete options are built for airports, airlines and aircraft", () => {
    const count = (id) => app.$(id).state.children.length;
    assert.equal(count("#airportIATA"), app.eval("airportDataMap.size"));
    assert.equal(count("#airlineIATA"), app.eval("airlineDataMap.size"));
    assert.equal(count("#aircraftICAO"), app.eval("aircraftDataMap.size"));
    const bos = app.$("#airportIATA").state.children.find((o) => o.value.startsWith("BOS "));
    assert.match(bos.value, /^BOS \(.+\)$/);
  });

  test("optionToCode extracts the code from autocomplete option strings", () => {
    const optionToCode = app.eval("optionToCode");
    assert.equal(optionToCode("Delta Air Lines (DL/DAL)"), "DAL");
    assert.equal(optionToCode("Airbus A380-800 (A388/388)"), "388");
    assert.equal(optionToCode("dal"), "DAL");
    assert.equal(optionToCode(""), "");
  });
});
