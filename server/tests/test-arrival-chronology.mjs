import assert from "node:assert/strict";
import { processStopArrival } from "../src/services/process-stop-arrival.js";

const now = Date.now();

const stop = {
  id: 2,
  route_id: 1,
  lat: -26.094,
  lng: 28.071
};

const trip = {
  id: 7,
  shuttle_id: 1,
  driver_id: 10,
  origin_stop_id: 1,
  destination_stop_id: 2,
  started_at: new Date(now - 60000),
  ended_at: null
};

function makeClient(previousOffset, currentOffset) {
  let inserted = 0;

  const gps = offset => ({
    lat: stop.lat,
    lng: stop.lng,
    accuracy: 5,
    updatedAt: new Date(now - offset)
  });

  return {
    get inserted() {
      return inserted;
    },

    async query(sql, params) {
      if (sql.includes("FROM trips t")) {
        return { rows: [trip], rowCount: 1 };
      }

      if (sql.includes("FROM shuttles")) {
        return {
          rows: [{ id: 1, route_id: 1, driver_id: 10 }],
          rowCount: 1
        };
      }

      if (sql.includes("FROM shuttle_stop_visits")) {
        if (sql.includes("completed_at IS NOT NULL")) {
          return {
            rows: [{
              stop_id: 1,
              departed_at: new Date(now - 10000),
              completed_at: new Date(now - 10000)
            }],
            rowCount: 1
          };
        }

        return { rows: [], rowCount: 0 };
      }

      if (sql.includes("FROM locations l")) {
        return {
          rows: [gps(currentOffset), gps(previousOffset)],
          rowCount: 2
        };
      }

      if (sql.includes("FROM stops")) {
        return { rows: [stop], rowCount: 1 };
      }

      if (sql.includes("INSERT INTO shuttle_stop_visits")) {
        inserted++;

        return {
          rows: [{
            id: 20,
            shuttle_id: params[0],
            stop_id: params[1],
            arrived_at: params[2],
            trip_id: params[3]
          }],
          rowCount: 1
        };
      }

      throw new Error(`Unexpected SQL: ${sql}`);
    }
  };
}

const before = makeClient(20000, 14000);
const first = await processStopArrival(before, 1);

assert.equal(first.arrived, false);
assert.match(first.reason, /after previous departure/i);
assert.equal(before.inserted, 0);

console.log("PASS: Both pre-departure GPS readings rejected");

const mixed = makeClient(14000, 2000);
const second = await processStopArrival(mixed, 1);

assert.equal(second.arrived, false);
assert.equal(mixed.inserted, 0);

console.log("PASS: Mixed pre-departure and post-departure GPS rejected");

const boundary = makeClient(10000, 2000);
const third = await processStopArrival(boundary, 1);

assert.equal(third.arrived, false);
assert.equal(boundary.inserted, 0);

console.log("PASS: GPS timestamp equal to departure rejected");

const valid = makeClient(8000, 1000);
const fourth = await processStopArrival(valid, 1);

assert.equal(fourth.arrived, true);
assert.equal(valid.inserted, 1);
assert.equal(fourth.visit.visit.trip_id, 7);

console.log("PASS: Valid post-departure arrival accepted");
console.log("PASS: Destination visit linked to active trip");

console.log("ALL ARRIVAL CHRONOLOGY TESTS PASSED");