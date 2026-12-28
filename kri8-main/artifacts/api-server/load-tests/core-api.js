import http from "k6/http";
import { check, fail, sleep } from "k6";
import { Trend } from "k6/metrics";
import { SharedArray } from "k6/data";

const targetVUs = Number(__ENV.K6_VUS || "100");
const apiBaseUrl = (__ENV.KRI8_API_BASE_URL || "").replace(/\/+$/, "");
const tokenFile = __ENV.KRI8_TEST_TOKENS_FILE || "";
const tokens = new SharedArray("kri8-staging-test-tokens", () => tokenFile ? JSON.parse(open(tokenFile)) : []);

const coreApiLatency = new Trend("kri8_core_api_latency", true);
const ramp10 = Math.max(1, Math.ceil(targetVUs * 0.1));
const ramp50 = Math.max(1, Math.ceil(targetVUs * 0.5));

export const options = {
  stages: [
    { duration: "2m", target: ramp10 },
    { duration: "3m", target: ramp50 },
    { duration: "5m", target: targetVUs },
    { duration: "3m", target: targetVUs },
    { duration: "2m", target: 0 },
  ],
  thresholds: {
    http_req_failed: ["rate<0.01"],
    http_req_duration: ["p(95)<800", "p(99)<2000"],
    kri8_core_api_latency: ["p(95)<800"],
    checks: ["rate>0.99"],
  },
};

export function setup() {
  if (!apiBaseUrl.startsWith("https://")) {
    fail("KRI8_API_BASE_URL must be an HTTPS staging API origin");
  }
  if (__ENV.KRI8_LOAD_TEST_CONFIRM_STAGING !== "YES") {
    fail("Set KRI8_LOAD_TEST_CONFIRM_STAGING=YES only after confirming this is an isolated staging environment");
  }
  if (!Number.isSafeInteger(targetVUs) || targetVUs < 1) {
    fail("K6_VUS must be a positive integer");
  }
  if (!tokens || typeof tokens.length !== "number" || tokens.length < targetVUs) {
    fail("KRI8_TEST_TOKENS_FILE must contain at least one unique test-user token per target VU");
  }
  const uniqueTokens = new Set();
  for (let index = 0; index < targetVUs; index += 1) {
    if (typeof tokens[index] !== "string" || tokens[index].length < 20) {
      fail("Every test-user token must be a non-empty Clerk session token");
    }
    if (uniqueTokens.has(tokens[index])) {
      fail("Each VU must use a distinct Clerk session token; repeated tokens would distort per-account rate limits");
    }
    uniqueTokens.add(tokens[index]);
  }
  return {};
}

export default function () {
  // One distinct Clerk account per VU avoids testing the per-account limiter
  // instead of the API's multi-user behavior.
  const token = tokens[__VU - 1];
  const endpoints = [
    { path: "/api/users/me", name: "current_user" },
    { path: "/api/ideas?limit=50", name: "ideas_page" },
    { path: "/api/social/conversations?limit=50", name: "conversations_page" },
  ];
  const endpoint = endpoints[__ITER % endpoints.length];
  const response = http.get(apiBaseUrl + endpoint.path, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    tags: { endpoint: endpoint.name },
    timeout: "10s",
  });
  coreApiLatency.add(response.timings.duration, { endpoint: endpoint.name });
  check(response, {
    "core API returns HTTP 200": (res) => res.status === 200,
  });
  sleep(2);
}
