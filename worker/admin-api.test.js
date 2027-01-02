import test from "node:test";
import assert from "node:assert/strict";
import worker from "./admin-api.js";

const origin = "https://nav.chi.qzz.io";
const clientId = "test-client";
const validData = [{ taxonomy: "工具", links: [{ title: "Example", url: "https://example.com", description: "測試" }] }];
const encodedData = btoa(unescape(encodeURIComponent(JSON.stringify(validData))));
const env = { NAV_GITHUB_TOKEN: "test-token", CHI_AUTH_CLIENT_ID: clientId, GITHUB_REPOSITORY: "47tsai/nav", GITHUB_BRANCH: "main" };

async function withFetch(mock, fn) {
  const original = globalThis.fetch;
  globalThis.fetch = mock;
  try { await fn(); } finally { globalThis.fetch = original; }
}

test("health returns 503 when required configuration is missing", async () => {
  const response = await worker.fetch(new Request("https://api.test/health"), {});
  assert.equal(response.status, 503);
  assert.equal((await response.json()).ok, false);
});

test("health verifies the GitHub data source", async () => {
  await withFetch(async () => new Response(JSON.stringify({
    type: "file", sha: "abc123", content: encodedData
  }), { status: 200 }), async () => {
    const response = await worker.fetch(new Request("https://api.test/health"), env);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.github.ok, true);
    assert.equal(body.github.sites, 1);
  });
});

test("health reports GitHub failures as 503", async () => {
  await withFetch(async () => new Response(JSON.stringify({ message: "Forbidden" }), { status: 403 }), async () => {
    const response = await worker.fetch(new Request("https://api.test/health"), env);
    assert.equal(response.status, 503);
    assert.equal((await response.json()).github.ok, false);
  });
});

test("admin API rejects requests without a bearer token", async () => {
  const response = await worker.fetch(new Request("https://api.test/api/admin/sites", {
    headers: { Origin: origin }
  }), env);
  assert.equal(response.status, 401);
  assert.equal(response.headers.get("Access-Control-Allow-Origin"), origin);
});

test("admin API rejects unapproved browser origins", async () => {
  const response = await worker.fetch(new Request("https://api.test/api/admin/sites", {
    headers: { Origin: "https://attacker.example" }
  }), env);
  assert.equal(response.status, 403);
});

test("admin API reports Chi Auth network failures as temporary errors", async () => {
  await withFetch(async () => { throw new TypeError("network unavailable"); }, async () => {
    const response = await worker.fetch(new Request("https://api.test/api/admin/sites", {
      headers: { Origin: origin, Authorization: "Bearer " + "a".repeat(48) }
    }), env);
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /Chi Auth/);
  });
});

test("admin API rejects a valid token belonging to a different account", async () => {
  await withFetch(async () => new Response(JSON.stringify({
    sub: "another-user", aud: clientId
  }), { status: 200, headers: { "Content-Type": "application/json" } }), async () => {
    const response = await worker.fetch(new Request("https://api.test/api/admin/sites", {
      headers: { Origin: origin, Authorization: "Bearer " + "a".repeat(48) }
    }), env);
    assert.equal(response.status, 403);
    assert.match((await response.json()).error, /沒有 NAV 管理權限/);
  });
});

test("admin API rejects a token for a different OAuth client", async () => {
  await withFetch(async () => new Response(JSON.stringify({
    sub: "chi-owner", aud: "different-client"
  }), { status: 200, headers: { "Content-Type": "application/json" } }), async () => {
    const response = await worker.fetch(new Request("https://api.test/api/admin/sites", {
      headers: { Origin: origin, Authorization: "Bearer " + "a".repeat(48) }
    }), env);
    assert.equal(response.status, 403);
  });
});

test("site updates report GitHub read failures as upstream errors", async () => {
  let githubReads = 0;
  const dataWithId = [{ taxonomy: "工具", links: [{
    id: "nav_example", title: "Example", url: "https://example.com", description: "測試"
  }] }];
  const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(dataWithId))));
  await withFetch(async (input) => {
    const url = String(input);
    if (url.startsWith("https://auth.chi.qzz.io/")) {
      return new Response(JSON.stringify({ sub: "chi-owner", aud: clientId }), {
        status: 200, headers: { "Content-Type": "application/json" }
      });
    }
    githubReads++;
    if (githubReads === 1) {
      return new Response(JSON.stringify({ type: "file", sha: "abc123", content: encoded }), {
        status: 200, headers: { "Content-Type": "application/json" }
      });
    }
    return new Response(JSON.stringify({ message: "Service Unavailable" }), { status: 503 });
  }, async () => {
    const response = await worker.fetch(new Request("https://api.test/api/admin/sites/nav_example", {
      method: "PUT",
      headers: {
        Origin: origin,
        Authorization: "Bearer " + "a".repeat(48),
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        title: "Example Updated", url: "https://example.com", description: "測試",
        taxonomy: "工具", subcategory: ""
      })
    }), env);
    assert.equal(response.status, 502);
    assert.match((await response.json()).error, /GitHub 讀取失敗/);
  });
});

test("site creation refuses to overwrite data changed after the initial read", async () => {
  let githubReads = 0, githubWrites = 0;
  const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(validData))));
  await withFetch(async (input, init = {}) => {
    const url = String(input);
    if (url.startsWith("https://auth.chi.qzz.io/")) {
      return new Response(JSON.stringify({ sub: "chi-owner", aud: clientId }), {
        status: 200, headers: { "Content-Type": "application/json" }
      });
    }
    if (init.method === "PUT") {
      githubWrites++;
      return new Response(JSON.stringify({ message: "unexpected write" }), { status: 500 });
    }
    githubReads++;
    return new Response(JSON.stringify({
      type: "file",
      sha: githubReads === 1 ? "initial-sha" : "changed-sha",
      content: encoded
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }, async () => {
    const response = await worker.fetch(new Request("https://api.test/api/admin/sites", {
      method: "POST",
      headers: {
        Origin: origin,
        Authorization: "Bearer " + "a".repeat(48),
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        title: "New Example", url: "https://new-example.com", description: "測試",
        taxonomy: "工具", subcategory: ""
      })
    }), env);
    const body = await response.json();
    assert.equal(response.status, 409);
    assert.equal(body.code, "DATA_CONFLICT");
    assert.equal(githubReads, 2);
    assert.equal(githubWrites, 0);
  });
});

test("site creation maps GitHub content-write conflicts to DATA_CONFLICT", async () => {
  for (const status of [409, 422]) {
    let githubReads = 0;
    const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(validData))));
    await withFetch(async (input, init = {}) => {
      const url = String(input);
      if (url.startsWith("https://auth.chi.qzz.io/")) {
        return new Response(JSON.stringify({ sub: "chi-owner", aud: clientId }), {
          status: 200, headers: { "Content-Type": "application/json" }
        });
      }
      if (init.method === "PUT") {
        return new Response(JSON.stringify({ message: "sha conflict" }), { status });
      }
      githubReads++;
      return new Response(JSON.stringify({
        type: "file", sha: "stable-sha", content: encoded
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    }, async () => {
      const response = await worker.fetch(new Request("https://api.test/api/admin/sites", {
        method: "POST",
        headers: {
          Origin: origin,
          Authorization: "Bearer " + "a".repeat(48),
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          title: "New Example", url: "https://new-example.com", description: "測試",
          taxonomy: "工具", subcategory: ""
        })
      }), env);
      const body = await response.json();
      assert.equal(response.status, 409, "GitHub HTTP " + status);
      assert.equal(body.code, "DATA_CONFLICT", "GitHub HTTP " + status);
      assert.equal(githubReads, 2);
    });
  }
});

test("site updates and deletes reject a stale client data revision before writing", async () => {
  const dataWithId = [{
    taxonomy: "工具",
    links: [{ id: "nav_example", title: "Example", url: "https://example.com", description: "測試" }]
  }];
  const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(dataWithId))));
  for (const method of ["PUT", "DELETE"]) {
    let githubWrites = 0;
    await withFetch(async (input, init = {}) => {
      const url = String(input);
      if (url.startsWith("https://auth.chi.qzz.io/")) {
        return new Response(JSON.stringify({ sub: "chi-owner", aud: clientId }), {
          status: 200, headers: { "Content-Type": "application/json" }
        });
      }
      if (init.method === "PUT") {
        githubWrites++;
        return new Response(JSON.stringify({ message: "unexpected write" }), { status: 500 });
      }
      return new Response(JSON.stringify({
        type: "file", sha: "current-sha", content: encoded
      }), { status: 200 });
    }, async () => {
      const headers = {
        Origin: origin,
        Authorization: "Bearer " + "a".repeat(48),
        "If-Match": "stale-sha"
      };
      if (method === "PUT") headers["Content-Type"] = "application/json";
      const response = await worker.fetch(new Request("https://api.test/api/admin/sites/nav_example", {
        method, headers,
        ...(method === "PUT" ? { body: JSON.stringify({
          title: "Example Updated", url: "https://example.com", description: "測試",
          taxonomy: "工具", subcategory: ""
        }) } : {})
      }), env);
      const body = await response.json();
      assert.equal(response.status, 409, method + " must reject stale data");
      assert.equal(body.code, "DATA_CONFLICT", method);
      assert.equal(githubWrites, 0, method + " must not write");
    });
  }
});

test("health rejects a dataset containing duplicate site IDs", async () => {
  const duplicateData = [{
    taxonomy: "工具",
    links: [
      { id: "nav_duplicate", title: "First", url: "https://first.example", description: "" },
      { id: "nav_duplicate", title: "Second", url: "https://second.example", description: "" }
    ]
  }];
  const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(duplicateData))));
  await withFetch(async () => new Response(JSON.stringify({
    type: "file", sha: "duplicate-sha", content: encoded
  }), { status: 200 }), async () => {
    const response = await worker.fetch(new Request("https://api.test/health"), env);
    const body = await response.json();
    assert.equal(response.status, 503);
    assert.equal(body.ok, false);
    assert.equal(body.github.ok, false);
  });
});

test("site creation rejects a stale client data revision before writing", async () => {
  let githubWrites = 0;
  const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(validData))));
  await withFetch(async (input, init = {}) => {
    const url = String(input);
    if (url.startsWith("https://auth.chi.qzz.io/")) {
      return new Response(JSON.stringify({ sub: "chi-owner", aud: clientId }), {
        status: 200, headers: { "Content-Type": "application/json" }
      });
    }
    if (init.method === "PUT") {
      githubWrites++;
      return new Response(JSON.stringify({ message: "unexpected write" }), { status: 500 });
    }
    return new Response(JSON.stringify({
      type: "file", sha: "current-sha", content: encoded
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }, async () => {
    const response = await worker.fetch(new Request("https://api.test/api/admin/sites", {
      method: "POST",
      headers: {
        Origin: origin,
        Authorization: "Bearer " + "a".repeat(48),
        "Content-Type": "application/json",
        "If-Match": "stale-sha"
      },
      body: JSON.stringify({
        title: "New Example", url: "https://new-example.com", description: "測試",
        taxonomy: "工具", subcategory: ""
      })
    }), env);
    const body = await response.json();
    assert.equal(response.status, 409);
    assert.equal(body.code, "DATA_CONFLICT");
    assert.equal(githubWrites, 0);
  });
});



test("site creation rejects non-string fields before reading or writing GitHub data", async () => {
  for (const site of [
    { title: 123, url: "https://new-example.com", description: "測試", taxonomy: "工具", subcategory: "" },
    { title: "New Example", url: "https://new-example.com", description: { text: "測試" }, taxonomy: "工具", subcategory: "" },
    { title: "New Example", url: "https://new-example.com", description: "測試", taxonomy: "工具", subcategory: ["工具"] }
  ]) {
    let githubCalls = 0;
    await withFetch(async (input) => {
      if (String(input).startsWith("https://auth.chi.qzz.io/")) {
        return new Response(JSON.stringify({ sub: "chi-owner", aud: clientId }), {
          status: 200, headers: { "Content-Type": "application/json" }
        });
      }
      githubCalls++;
      return new Response(JSON.stringify({ message: "unexpected GitHub request" }), { status: 500 });
    }, async () => {
      const response = await worker.fetch(new Request("https://api.test/api/admin/sites", {
        method: "POST",
        headers: {
          Origin: origin,
          Authorization: "Bearer " + "a".repeat(48),
          "Content-Type": "application/json"
        },
        body: JSON.stringify(site)
      }), env);
      assert.equal(response.status, 400);
      assert.match((await response.json()).error, /必須是文字/);
      assert.equal(githubCalls, 0, "invalid fields must be rejected before GitHub access");
    });
  }
});

test("site creation reports GitHub response-body read failures as upstream errors", async () => {
  const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(validData))));
  await withFetch(async (input, init = {}) => {
    const url = String(input);
    if (url.startsWith("https://auth.chi.qzz.io/")) {
      return new Response(JSON.stringify({ sub: "chi-owner", aud: clientId }), {
        status: 200, headers: { "Content-Type": "application/json" }
      });
    }
    if (init.method === "PUT") {
      return new Response(new ReadableStream({ start(controller) { controller.error(new Error("response stream interrupted")); } }), { status: 200 });
    }
    return new Response(JSON.stringify({ type: "file", sha: "stable-sha", content: encoded }), { status: 200 });
  }, async () => {
    const response = await worker.fetch(new Request("https://api.test/api/admin/sites", {
      method: "POST",
      headers: {
        Origin: origin,
        Authorization: "Bearer " + "a".repeat(48),
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        title: "New Example", url: "https://new-example.com", description: "測試",
        taxonomy: "工具", subcategory: ""
      })
    }), env);
    const body = await response.json();
    assert.equal(response.status, 502);
    assert.match(body.error, /GitHub 連線失敗/);
  });
});

test("site creation reports GitHub network outages as upstream errors", async () => {
  const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(validData))));
  let githubReads = 0;
  await withFetch(async (input, init = {}) => {
    const url = String(input);
    if (url.startsWith("https://auth.chi.qzz.io/")) {
      return new Response(JSON.stringify({ sub: "chi-owner", aud: clientId }), {
        status: 200, headers: { "Content-Type": "application/json" }
      });
    }
    if (init.method === "PUT") throw new TypeError("connect ECONNRESET");
    githubReads++;
    return new Response(JSON.stringify({
      type: "file", sha: "stable-sha", content: encoded
    }), { status: 200, headers: { "Content-Type": "application/json" } });
  }, async () => {
    const response = await worker.fetch(new Request("https://api.test/api/admin/sites", {
      method: "POST",
      headers: {
        Origin: origin,
        Authorization: "Bearer " + "a".repeat(48),
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        title: "New Example", url: "https://new-example.com", description: "測試",
        taxonomy: "工具", subcategory: ""
      })
    }), env);
    const body = await response.json();
    assert.equal(response.status, 502);
    assert.match(body.error, /GitHub 連線失敗/);
    assert.equal(githubReads, 2);
  });
});


test("health rejects malformed category list and subcategory terms", async () => {
  const invalidDatasets = [
    [{ taxonomy: "工具", list: "not-an-array", links: [] }],
    [{ taxonomy: "工具", list: [{ term: " ", links: [] }] }],
    [{ taxonomy: "工具", list: [{ term: 123, links: [] }] }],
    [{ taxonomy: "工具", list: [{ term: "x".repeat(81), links: [] }] }]
  ];
  for (const invalidData of invalidDatasets) {
    const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(invalidData))));
    await withFetch(async () => new Response(JSON.stringify({
      type: "file", sha: "invalid-shape", content: encoded
    }), { status: 200 }), async () => {
      const response = await worker.fetch(new Request("https://api.test/health"), env);
      const body = await response.json();
      assert.equal(response.status, 503);
      assert.equal(body.ok, false);
      assert.equal(body.github.ok, false);
    });
  }
});


test("health rejects duplicate category and subcategory names", async () => {
  const invalidDatasets = [
    [
      { taxonomy: "工具", links: [] },
      { taxonomy: " 工具 ", links: [] }
    ],
    [{
      taxonomy: "工具",
      list: [
        { term: "實用工具", links: [] },
        { term: "實用工具 ", links: [] }
      ]
    }]
  ];
  for (const invalidData of invalidDatasets) {
    const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(invalidData))));
    await withFetch(async () => new Response(JSON.stringify({
      type: "file", sha: "duplicate-taxonomy", content: encoded
    }), { status: 200 }), async () => {
      const response = await worker.fetch(new Request("https://api.test/health"), env);
      const body = await response.json();
      assert.equal(response.status, 503);
      assert.equal(body.ok, false);
      assert.equal(body.github.ok, false);
    });
  }
});

test("check-links classifies dead, blocked and ok links separately", async () => {
  const data = [{ taxonomy: "工具", list: [{ term: "測試", links: [
    { id: "nav_ok", title: "OK", url: "https://ok.example.com", description: "" },
    { id: "nav_dead", title: "Dead", url: "https://dead.example.com", description: "" },
    { id: "nav_blocked", title: "Blocked", url: "https://blocked.example.com", description: "" },
    { id: "nav_head405", title: "Head405", url: "https://head405.example.com", description: "" },
    { id: "nav_head404ok", title: "Head404Ok", url: "https://head404ok.example.com", description: "" },
    { id: "nav_head404dead", title: "Head404Dead", url: "https://head404dead.example.com", description: "" },
    { id: "nav_down", title: "Down", url: "https://down.example.com", description: "" }
  ] }] }];
  const encoded = btoa(unescape(encodeURIComponent(JSON.stringify(data))));
  await withFetch(async (input, init = {}) => {
    const url = String(input);
    if (url.startsWith("https://auth.chi.qzz.io/")) {
      return new Response(JSON.stringify({ sub: "chi-owner", aud: clientId }), {
        status: 200, headers: { "Content-Type": "application/json" }
      });
    }
    if (url.startsWith("https://api.github.com/")) {
      return new Response(JSON.stringify({ type: "file", sha: "abc123", content: encoded }), {
        status: 200, headers: { "Content-Type": "application/json" }
      });
    }
    if (url.startsWith("https://ok.example.com")) return new Response(null, { status: 200 });
    if (url.startsWith("https://dead.example.com")) return new Response(null, { status: 404 });
    if (url.startsWith("https://blocked.example.com")) return new Response(null, { status: 403 });
    if (url.startsWith("https://head405.example.com")) {
      return new Response(null, { status: init.method === "HEAD" ? 405 : 200 });
    }
    if (url.startsWith("https://head404ok.example.com")) {
      return new Response(null, { status: init.method === "HEAD" ? 404 : 200 });
    }
    if (url.startsWith("https://head404dead.example.com")) {
      return new Response(null, { status: 404 });
    }
    throw new TypeError("fetch failed");
  }, async () => {
    const response = await worker.fetch(new Request("https://api.test/api/admin/check-links", {
      method: "POST",
      headers: {
        Origin: origin,
        Authorization: "Bearer " + "a".repeat(48),
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ offset: 0, limit: 20 })
    }), env);
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.total, 7);
    const byId = Object.fromEntries(body.results.map(r => [r.id, r]));
    assert.equal(byId.nav_ok.state, "ok");
    assert.equal(byId.nav_dead.state, "dead");
    assert.equal(byId.nav_dead.status, 404);
    assert.equal(byId.nav_blocked.state, "blocked");
    assert.equal(byId.nav_head405.state, "ok");
    assert.equal(byId.nav_head404ok.state, "ok");
    assert.equal(byId.nav_head404ok.status, 200);
    assert.equal(byId.nav_head404dead.state, "dead");
    assert.equal(byId.nav_head404dead.status, 404);
    assert.equal(byId.nav_down.state, "unreachable");
    assert.equal(byId.nav_down.status, null);
  });
});

test("check-links requires authentication", async () => {
  const response = await worker.fetch(new Request("https://api.test/api/admin/check-links", {
    method: "POST",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body: JSON.stringify({ offset: 0, limit: 20 })
  }), env);
  assert.equal(response.status, 401);
});
