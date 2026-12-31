"use strict";

const { describe, test, before } = require("node:test");
const assert = require("node:assert/strict");
const { TestApp } = require("./harness.js");

let app;
const fn = (name) => app.eval(name);

before(async () => {
  app = await TestApp.create();
});

describe("normalizers and validators", () => {
  test("normalizeIATACode trims, upper-cases and keeps 3 letters", () => {
    const f = fn("normalizeIATACode");
    assert.equal(f(" bos "), "BOS");
    assert.equal(f("LHR (Heathrow)"), "LHR");
    assert.equal(f(null), "");
  });

  test("normalizeFlightNumber removes spaces and upper-cases", () => {
    const f = fn("normalizeFlightNumber");
    assert.equal(f(" ba 1 "), "BA1");
    assert.equal(f(undefined), "");
  });

  test("normalizeDateTimeInput accepts a space separator and adds seconds", () => {
    const f = fn("normalizeDateTimeInput");
    assert.equal(f("2024-01-02 10:30"), "2024-01-02T10:30:00");
    assert.equal(f("2024-01-02T10:30"), "2024-01-02T10:30:00");
    assert.equal(f("2024-01-02T10:30:15"), "2024-01-02T10:30:15");
  });

  test("isValidDateTimeInput", () => {
    const f = fn("isValidDateTimeInput");
    assert.equal(f("2024-02-29T10:30"), true);
    assert.equal(f("2023-02-29T10:30"), false);
    assert.equal(f("not a date"), false);
    assert.equal(f(""), false);
  });

  test("isValidDurationText and isValidDistanceText", () => {
    const dur = fn("isValidDurationText");
    assert.equal(dur("6h 10min"), true);
    assert.equal(dur("6h 60min"), false);
    assert.equal(dur("6:10"), false);
    const dist = fn("isValidDistanceText");
    assert.equal(dist("5239.45km"), true);
    assert.equal(dist("5239 km"), true);
    assert.equal(dist("5239 mi"), false);
  });

  test("minutesToDurationText handles zero and negative values", () => {
    const f = fn("minutesToDurationText");
    assert.equal(f(370), "6h 10min");
    assert.equal(f(0), "0h 0min");
    assert.equal(f(-65), "-1h 5min");
  });

  test("duplicate keys normalize inputs and ignore seconds", () => {
    const f = fn("getTripDuplicateKeyFromValues");
    assert.equal(
      f("bos", "lhr", "2024-09-24T19:40:00", "ba 238", "2024-09-25T06:50"),
      "2024-09-24T19:40|2024-09-25T06:50|BOS|LHR|BA238"
    );
    assert.equal(f("BOS", "LHR", "2024-09-24T19:40", ""), "2024-09-24T19:40||BOS|LHR|--");
  });
});

describe("distance and duration", () => {
  test("haversineDistance matches a known great-circle distance", () => {
    // London -> Paris city centres, ~343.5 km
    const km = fn("haversineDistance")(51.5074, -0.1278, 48.8566, 2.3522);
    assert.ok(Math.abs(km - 343.5) < 1, "got " + km);
  });

  test("getDistance returns km text with 2 decimals and is symmetric", () => {
    const getDistance = fn("getDistance");
    assert.match(getDistance("BOS", "LHR"), /^\d+\.\d{2}km$/);
    assert.equal(getDistance("BOS", "LHR"), getDistance("LHR", "BOS"));
    const km = parseFloat(getDistance("JFK", "LAX"));
    assert.ok(km > 3900 && km < 4000, "JFK-LAX " + km);
  });

  test("getDuration uses each airport's timezone", async () => {
    const getDuration = fn("getDuration");
    assert.equal(await getDuration("2024-09-24T19:40", "2024-09-25T06:50", "BOS", "LHR"), "6h 10min");
    assert.equal(await getDuration("2024-07-21T11:34", "2024-07-21T15:17", "JFK", "LAX"), "6h 43min");
  });

  test("getDuration handles landing 'before' takeoff across the date line", async () => {
    const getDuration = fn("getDuration");
    // HKG 12:00 (UTC+8) -> SFO 08:30 same day (UTC-7) = 11h 30min
    assert.equal(await getDuration("2024-06-01T12:00", "2024-06-01T08:30", "HKG", "SFO"), "11h 30min");
  });

  test("getDuration accounts for a DST change during the flight", async () => {
    const getDuration = fn("getDuration");
    // US clocks go forward at 02:00 on 2024-03-10. JFK 01:00 EST (06:00Z) -> LAX 06:00 PDT (13:00Z) = 7h
    assert.equal(await getDuration("2024-03-10T01:00", "2024-03-10T06:00", "JFK", "LAX"), "7h 0min");
  });

  test("getDuration rejects invalid datetimes and unknown timezones", async () => {
    const getDuration = fn("getDuration");
    await assert.rejects(getDuration("bad", "2024-01-01T10:00", "BOS", "LHR"), /Invalid takeoff\/landing/);
    await assert.rejects(getDuration("2024-01-01T10:00", "2024-01-01T12:00", "BOS", "ZZZ"), /not found/);
  });

  test("getArrivalDateTime adds a duration in the departure zone and converts to arrival local time", async () => {
    const getArrival = fn("getArrivalDateTime");
    assert.equal(await getArrival("BOS", "LHR", "2024-09-24T19:40", "6:10"), "2024-09-25T06:50");
    assert.equal(await getArrival("HKG", "SFO", "2024-06-01T12:00", "11:30:00"), "2024-06-01T08:30");
  });
});

describe("myFlightRadar24 field parsers", () => {
  test("parseFR24Duration", () => {
    const f = fn("parseFR24Duration");
    assert.deepEqual({ ...f("7:05") }, { hours: 7, minutes: 5, seconds: 0, raw: "7:05" });
    assert.equal(f("07:05:30").seconds, 30);
    assert.equal(f("7:60"), null);
    assert.equal(f("abc"), null);
  });

  test("parseDateForFR24 keeps the ISO date part", () => {
    const f = fn("parseDateForFR24");
    assert.equal(f("2024-03-05"), "2024-03-05");
    assert.equal(f("2024-03-05 00:00:00"), "2024-03-05");
    assert.equal(f("garbage"), "");
  });

  test("seatClassFR24 maps FR24 class numbers", () => {
    const f = fn("seatClassFR24");
    assert.equal(f("1"), "Economy");
    assert.equal(f("2"), "Business");
    assert.equal(f("3"), "First");
    assert.equal(f("4"), "Economy+");
    assert.equal(f("5"), "Private");
    assert.equal(f(""), "");
  });

  test("aircraftICAO2IATA finds the IATA designator", () => {
    const f = fn("aircraftICAO2IATA");
    assert.equal(f("A388"), "388");
    assert.equal(f("ZZZZ"), "");
  });
});

describe("globe helpers", () => {
  test("normalizeRouteKey is direction independent", () => {
    const f = fn("normalizeRouteKey");
    assert.equal(f("LHR", "BOS"), "BOS-LHR");
    assert.equal(f("BOS", "LHR"), "BOS-LHR");
  });

  test("route weight and point size grow with frequency", () => {
    const weight = fn("getRouteWeight");
    assert.deepEqual([1, 2, 3, 4, 5].map(weight), [1, 2, 3, 3, 4]);
    const size = fn("getPointSize");
    assert.deepEqual([1, 4, 10, 11].map(size), [6, 7, 8, 9]);
  });
});

describe("flight lookup helpers", () => {
  test("daysFromToday", () => {
    const f = fn("daysFromToday");
    const today = new Date();
    const iso = (d) =>
      d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
    assert.equal(f(iso(today)), 0);
    const tomorrow = new Date(today);
    tomorrow.setDate(today.getDate() + 1);
    assert.equal(f(iso(tomorrow)), 1);
    assert.ok(Number.isNaN(f("nope")));
  });

  test("resolveAirlineValue prefers ICAO, then IATA, then the flight number prefix", () => {
    const f = fn("resolveAirlineValue");
    assert.equal(f({ airlineICAO: "DAL" }, "DL1"), "Delta Air Lines (DL/DAL)");
    assert.equal(f({ airlineIATA: "DL" }, "XX1"), "Delta Air Lines (DL/DAL)");
    assert.equal(f({}, "UAL123"), "United Airlines (UA/UAL)");
    assert.equal(f({ airlineName: "Mystery Air" }, ""), "Mystery Air");
  });

  test("findAircraftOptionByModel matches names loosely", () => {
    const f = fn("findAircraftOptionByModel");
    assert.equal(f("airbus a380-800"), "Airbus A380-800 (A388/388)");
    assert.equal(f("Not A Plane"), "");
  });
});
