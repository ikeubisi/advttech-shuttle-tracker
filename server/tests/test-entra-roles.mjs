import assert from "node:assert/strict";
import { resolveCompanyRole } from "../src/routes/auth.js";

assert.equal(resolveCompanyRole(["Shuttle.Driver"]), "driver");
assert.equal(resolveCompanyRole(["Shuttle.Passenger"]), "passenger");
assert.equal(resolveCompanyRole(["Shuttle.Admin"]), null);
assert.equal(resolveCompanyRole([]), null);
assert.equal(resolveCompanyRole(null), null);
assert.equal(resolveCompanyRole("Shuttle.Driver"), null);

assert.equal(
  resolveCompanyRole(["Shuttle.Driver", "Shuttle.Passenger"]),
  null
);

console.log("PASS: Driver and passenger role mapping");
console.log("PASS: Admin access rejected");
console.log("PASS: Missing and invalid roles rejected");
console.log("PASS: Conflicting roles rejected");