// Run: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { acceptServer, parseAllowed, toOrigin } from "./api-origin.ts";

const dev = { dev: true, allowed: [] };
const prod = { dev: false, allowed: parseAllowed("https://api.puente.mx, https://staging.puente.mx") };

test("toOrigin keeps only plain http(s) origins and normalizes them", () => {
  assert.equal(toOrigin("http://localhost:8000"), "http://localhost:8000");
  assert.equal(toOrigin("https://API.Puente.mx/"), "https://api.puente.mx");
  assert.equal(toOrigin("https://api.puente.mx:443"), "https://api.puente.mx");
  assert.equal(toOrigin("http://192.168.0.57:8000"), "http://192.168.0.57:8000");
});

test("toOrigin rejects anything that is not just an origin", () => {
  for (const bad of [
    "",
    null,
    undefined,
    "192.168.0.57:8000", // no scheme
    "javascript:alert(1)",
    "ftp://api.puente.mx",
    "https://api.puente.mx/v1", // path
    "https://api.puente.mx/?x=1", // query
    "https://api.puente.mx/#x", // fragment
    "https://user:pass@api.puente.mx", // credentials
    "https://api.puente.mx@evil.example", // looks like the real host, is evil.example
    "not a url",
  ]) {
    assert.equal(toOrigin(bad as string | null | undefined), null, String(bad));
  }
});

test("parseAllowed drops invalid and non-https entries", () => {
  assert.deepEqual(parseAllowed("https://a.mx, http://b.mx, nonsense, https://c.mx/path, https://d.mx/"), ["https://a.mx", "https://d.mx"]);
  assert.deepEqual(parseAllowed(undefined), []);
  assert.deepEqual(parseAllowed(""), []);
});

test("development accepts any http(s) origin", () => {
  assert.equal(acceptServer("https://abc123.ngrok-free.app", dev), "https://abc123.ngrok-free.app");
  assert.equal(acceptServer("http://192.168.0.57:8000", dev), "http://192.168.0.57:8000");
  assert.equal(acceptServer("javascript:alert(1)", dev), null);
});

test("production accepts only listed https origins", () => {
  assert.equal(acceptServer("https://api.puente.mx", prod), "https://api.puente.mx");
  assert.equal(acceptServer("https://api.puente.mx/", prod), "https://api.puente.mx");
  assert.equal(acceptServer("https://staging.puente.mx", prod), "https://staging.puente.mx");
  assert.equal(acceptServer("https://evil.example", prod), null);
  assert.equal(acceptServer("https://api.puente.mx.evil.example", prod), null);
  assert.equal(acceptServer("https://api.puente.mx@evil.example", prod), null);
  assert.equal(acceptServer("http://api.puente.mx", prod), null); // not https
  assert.equal(acceptServer("http://localhost:8000", prod), null);
});

test("production with an empty allow-list accepts nothing from outside", () => {
  assert.equal(acceptServer("https://api.puente.mx", { dev: false, allowed: [] }), null);
});
