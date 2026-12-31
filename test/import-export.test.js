"use strict";

const { describe, test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { TestApp, ROOT } = require("./harness.js");

const trip = (overrides = {}) => ({
  departureIATA: "BOS",
  arrivalIATA: "LHR",
  takeOffTime: "2024-09-24T19:40",
  landingTime: "2024-09-25T06:50",
  flightNumber: "BA238",
  airline: "BAW",
  aircraft: "772",
  ...overrides,
});

const FR24_HEADER =
  "Date,Flight number,From,To,Dep time,Arr time,Duration,Airline,Aircraft,Registration,Seat number,Seat type,Flight class,Flight reason,Note,Dep_id,Arr_id,Airline_id,Aircraft_id";
const FR24_BOS_LHR =
  '2024-09-24,BA238,"Boston / Boston Logan International (BOS/KBOS)","London / London Heathrow (LHR/EGLL)",19:40:00,06:50:00,06:10:00,"British Airways (BA/BAW)","Boeing 777-236ER (B772)",G-VIIA,32B,1,2,1,,1,2,3,4';

describe("JSON import", () => {
  test("imports valid rows and reports invalid and duplicate ones", async () => {
    const app = await TestApp.create();
    const rows = [
      trip(),
      trip({ departureIATA: "JFK", takeOffTime: "2024-10-01T18:00", landingTime: "2024-10-02T06:00" }),
      trip({ landingTime: "" }),
      trip({ arrivalIATA: "ZZZ" }),
      trip({ takeOffTime: "2024-13-40T99:99" }),
      "not an object",
      trip({ flightNumber: "ba 238" }),
    ];
    const input = await app.importJson(JSON.stringify(rows));

    assert.equal(app.env.confirms.length, 1);
    const preview = app.env.confirms[0];
    assert.match(preview, /Total rows: 7/);
    assert.match(preview, /Ready to import: 2/);
    assert.match(preview, /Invalid rows: 4/);
    assert.match(preview, /Duplicate rows: 1/);
    assert.match(preview, /Row 3: missing landingTime/);
    assert.match(preview, /Row 4: invalid airport IATA code/);
    assert.match(preview, /Row 5: invalid takeoff\/landing datetime/);
    assert.match(preview, /Row 6: entry is not a valid object/);
    assert.match(preview, /Row 7: duplicate flight/);

    assert.deepEqual(app.trips.map((t) => t.id), ["BOSLHR202409241940", "JFKLHR202410011800"]);
    assert.deepEqual(app.storedTrips, app.trips);
    assert.equal(app.tableRows.length, 2);
    assert.equal(input.value, "", "file input is reset so the same file can be picked again");
  });

  test("fills cities, keeps valid duration/distance and recomputes invalid ones", async () => {
    const app = await TestApp.create();
    await app.importJson(
      JSON.stringify([
        trip({ duration: "9h 99min", distance: "far" }),
        trip({ arrivalIATA: "CDG", landingTime: "2024-09-25T07:50", duration: "1h 0min", distance: "1.00km" }),
      ])
    );
    const [first, second] = app.trips;
    assert.equal(first.departureCity, "Boston");
    assert.equal(first.duration, "6h 10min");
    assert.equal(first.distance, "5239.45km");
    assert.equal(second.duration, "1h 0min", "a well-formed duration is trusted as given");
    assert.equal(second.distance, "1.00km");
  });

  test("rows already in the log are reported as duplicates", async () => {
    const app = await TestApp.create();
    await app.importJson(JSON.stringify([trip()]));
    await app.importJson(JSON.stringify([trip()]));
    assert.equal(app.trips.length, 1);
    assert.match(app.alerts.at(-1), /Ready to import: 0[\s\S]*Duplicate rows: 1/);
  });

  test("cancelling the preview imports nothing", async () => {
    const app = await TestApp.create();
    app.confirmAnswer = false;
    await app.importJson(JSON.stringify([trip()]));
    assert.equal(app.trips.length, 0);
    assert.equal(app.localStorage.getItem("tripsStorage"), null);
  });

  test("non-array and malformed JSON are rejected with a message", async () => {
    const app = await TestApp.create();
    await app.importJson(JSON.stringify(trip()));
    await app.importJson("{oops");
    assert.equal(app.trips.length, 0);
    assert.match(app.alerts[0], /Invalid JSON format/);
    assert.match(app.alerts[1], /Error importing JSON file/);
  });
});

describe("myFlightRadar24 CSV import", () => {
  test("imports a row with landing time, duration, airline, aircraft and seat class derived", async () => {
    const app = await TestApp.create();
    await app.importFR24(FR24_HEADER + "\n" + FR24_BOS_LHR + "\n");

    assert.deepEqual(app.errors, []);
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
        seatClass: "Business",
        seatNumber: "32B",
        id: "BOSLHR202409241940",
      },
    ]);
    assert.deepEqual(app.storedTrips, app.trips);
    assert.deepEqual(app.routeIds, ["point-BOS", "point-LHR", "route-BOS-LHR"]);
  });

  test("reports unknown airports, bad durations and duplicates in the preview", async () => {
    const app = await TestApp.create();
    const csv = [
      FR24_HEADER,
      FR24_BOS_LHR,
      FR24_BOS_LHR.replace("(LHR/EGLL)", "(ZZZ/ZZZZ)"),
      FR24_BOS_LHR.replace("06:10:00", "soon"),
      FR24_BOS_LHR,
    ].join("\n");
    await app.importFR24(csv);

    const preview = app.env.confirms[0];
    assert.match(preview, /Total rows: 4/);
    assert.match(preview, /Ready to import: 1/);
    assert.match(preview, /Invalid rows: 2/);
    assert.match(preview, /Duplicate rows: 1/);
    assert.match(preview, /Row 3: airport IATA not found for arrival \(ZZZ\)/);
    assert.match(preview, /Row 4: invalid duration format/);
    assert.match(preview, /Row 5: duplicate flight/);
    assert.equal(app.trips.length, 1);
  });
});

describe("export", () => {
  test("with no trips it warns and downloads nothing", async () => {
    const app = await TestApp.create();
    assert.equal(await app.exportJson(), null);
    assert.match(app.alerts[0], /don't have trips/);
  });

  test("exports stored trips, and the file imports back unchanged", async () => {
    const app = await TestApp.create();
    await app.importJson(
      JSON.stringify([
        trip({ seatClass: "Economy", seatNumber: "1A", tailNumber: "G-AAAA" }),
        trip({ departureIATA: "HKG", arrivalIATA: "SFO", takeOffTime: "2024-06-01T12:00", landingTime: "2024-06-01T08:30", airline: "CPA", aircraft: "77W" }),
      ])
    );
    const exported = await app.exportJson();
    assert.deepEqual(exported, app.storedTrips);

    const fresh = await TestApp.create();
    await fresh.importJson(JSON.stringify(exported));
    assert.deepEqual(fresh.trips, app.trips);
  });
});

describe("demo trips", () => {
  test("load every sample trip without errors", async () => {
    const app = await TestApp.create();
    await app.eval("demo")();
    const sample = JSON.parse(fs.readFileSync(path.join(ROOT, "data/sample_trips.json"), "utf8"));
    assert.deepEqual(app.errors, []);
    assert.equal(app.trips.length, sample.length);
    assert.equal(app.storedTrips.length, sample.length);
    assert.equal(app.$("#demoButton:parent").state.visible, false, "demo button hides once trips exist");
  });
});
