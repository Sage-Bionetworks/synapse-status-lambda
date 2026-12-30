import { afterEach, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { handler } from "../lambda/statuspage_updater.mjs";

const REPO_URL = "https://repo.test/status";
const WEBSITE_URL = "https://website.test";

Object.assign(process.env, {
  REPO_STATUS_ENDPOINT: REPO_URL,
  WEBSITE_URL_ENDPOINT: WEBSITE_URL,
  STATUS_PAGE_IO_API_KEY: "key",
  STATUS_PAGE_IO_PAGE_ID: "page",
  STATUS_PAGE_IO_REPO_COMPONENT_ID: "repo",
  STATUS_PAGE_IO_WEBSITE_COMPONENT_ID: "website",
});

beforeEach(() => {
  mock.method(console, "log", () => {});
  mock.method(console, "error", () => {});
});
afterEach(() => mock.restoreAll());

// Replaces fetch, and returns an object that collects the status sent to each component.
function stubFetch({ repoBody = '{"status":"READ_WRITE"}', websiteCode = 200, failing = [] } = {}) {
  const updates = {};
  mock.method(globalThis, "fetch", async (url, options = {}) => {
    if (url === REPO_URL) return new Response(repoBody);
    if (url === WEBSITE_URL) return new Response("", { status: websiteCode });

    const id = url.match(/^https:\/\/api\.statuspage\.io\/v1\/pages\/page\/components\/(\w+)\.json$/)?.[1];
    assert.ok(id, `unexpected fetch: ${url}`);
    assert.equal(options.method, "PATCH");
    assert.equal(options.headers.Authorization, "OAuth key");
    updates[id] = JSON.parse(options.body).component.status;
    return new Response("{}", { status: failing.includes(id) ? 500 : 200 });
  });
  return updates;
}

for (const [name, options, expected] of [
  ["all healthy", {}, { repo: "operational", website: "operational" }],
  ["repo read-only", { repoBody: '{"status":"READ_ONLY"}' }, { repo: "under_maintenance", website: "operational" }],
  ["repo returns non-JSON", { repoBody: "<html>" }, { repo: "under_maintenance", website: "operational" }],
  ["website down", { websiteCode: 503 }, { repo: "operational", website: "major_outage" }],
]) {
  test(name, async () => {
    const updates = stubFetch(options);
    await handler();
    assert.deepEqual(updates, expected);
  });
}

test("repo update failure still updates the website, then throws", async () => {
  const updates = stubFetch({ failing: ["repo"] });
  await assert.rejects(handler(), /failed for component repo/);
  assert.equal(updates.website, "operational");
});

test("website update failure throws", async () => {
  stubFetch({ failing: ["website"] });
  await assert.rejects(handler(), /failed for component website/);
});

test("both failures are reported together", async () => {
  stubFetch({ failing: ["repo", "website"] });
  await assert.rejects(handler(), /Multiple errors.*component repo.*component website/);
});
