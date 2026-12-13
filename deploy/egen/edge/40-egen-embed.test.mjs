// Run with: node --test deploy/egen/edge/40-egen-embed.test.mjs
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
let out;
let confDir;
let snippet;

function run(env = {}) {
  return execFileSync("sh", [path.join(here, "40-egen-embed.sh")], {
    env: {
      PATH: process.env.PATH,
      EGEN_OUT_DIR: out,
      EGEN_NGINX_EGEN_DIR: confDir,
      EGEN_EMBED_SNIPPET: snippet,
      EGEN_CONFIG_TEMPLATE: path.join(here, "egen-config.json.template"),
      ...env,
    },
    encoding: "utf8",
  });
}

const origins = () => JSON.parse(readFileSync(path.join(out, "egen-host-origins.json"), "utf8")).hostOrigins;

// What nginx does with the generated map: the same regex and replacement, applied to a header value.
function rewrite(header) {
  const map = readFileSync(path.join(confDir, "00-egen-csp.conf"), "utf8");
  const [, regex, replacement] = map.match(/^\s*"~(.*)" "(.*)";$/m);
  const match = new RegExp(regex).exec(header);
  if (!match) return header;
  return replacement.replace(/\$\{(\w+)\}/g, (_, name) => match.groups[name]);
}

beforeEach(() => {
  const dir = mkdtempSync(path.join(tmpdir(), "egen-op-"));
  out = path.join(dir, "egen");
  confDir = path.join(dir, "conf");
  snippet = path.join(dir, "snippets", "egen-embed.conf");
});

describe("40-egen-embed.sh", () => {
  it("changes nothing without EGEN_FRAME_ANCESTORS", () => {
    run({ EGEN_PUBLIC_URL: "https://projets.example.org" });
    assert.equal(readFileSync(snippet, "utf8").trim(), "# embedding off");
    assert.deepEqual(readdirSync(confDir), []);
    assert.equal(existsSync(path.join(out, "egen-host-origins.json")), false);
    assert.equal(existsSync(path.join(out, "egen-config.json")), false);
  });

  it("drops the legacy header, extends OpenProject's own policy, publishes origins and a well-formed declaration", () => {
    run({
      EGEN_FRAME_ANCESTORS: "https://core.example.org, http://localhost:8080",
      EGEN_PUBLIC_URL: "https://projets.example.org/",
      EGEN_APP_VERSION: "2.3.4",
    });
    const conf = readFileSync(snippet, "utf8");
    assert.match(conf, /proxy_hide_header X-Frame-Options;/);
    assert.match(conf, /proxy_hide_header Content-Security-Policy;/);
    assert.match(conf, /add_header Content-Security-Policy \$egen_csp always;/);
    assert.deepEqual(origins(), ["https://core.example.org", "http://localhost:8080"]);
    const manifest = JSON.parse(readFileSync(path.join(out, "egen-config.json"), "utf8"));
    assert.equal(manifest.url, "https://projets.example.org");
    assert.equal(manifest.version, "2.3.4");
    assert.equal(manifest.route, "projets");
    assert.equal(manifest.name, "@civitas/esm-projets-app");
    assert.deepEqual(manifest.capabilities, { navigation: {} });
  });

  it("adds the origins after 'self' and leaves every other directive alone", () => {
    run({ EGEN_FRAME_ANCESTORS: "http://egen.com http://esm.egen.com" });
    const upstream =
      "default-src 'self'; frame-src 'self' https://x.example; frame-ancestors 'self'; img-src 'self' data:; script-src 'nonce-abc'";
    assert.equal(
      rewrite(upstream),
      "default-src 'self'; frame-src 'self' https://x.example; frame-ancestors 'self' http://egen.com http://esm.egen.com; img-src 'self' data:; script-src 'nonce-abc'",
    );
    // A policy without frame-ancestors, and the case where frame-ancestors is the last directive, stay valid.
    assert.equal(rewrite("default-src 'self'"), "default-src 'self'");
    assert.equal(
      rewrite("default-src 'self'; frame-ancestors 'self'"),
      "default-src 'self'; frame-ancestors 'self' http://egen.com http://esm.egen.com",
    );
  });

  it("accepts the platform domain over plain http, and only it (and localhost)", () => {
    run({
      EGEN_FRAME_ANCESTORS:
        "http://egen.com http://esm.egen.com http://projets.egen.com:8080 https://egen.com http://localhost:8081 http://[::1]:3000",
      EGEN_PUBLIC_URL: "http://projets.egen.com",
    });
    assert.deepEqual(origins(), [
      "http://egen.com",
      "http://esm.egen.com",
      "http://projets.egen.com:8080",
      "https://egen.com",
      "http://localhost:8081",
      "http://[::1]:3000",
    ]);
    assert.equal(JSON.parse(readFileSync(path.join(out, "egen-config.json"), "utf8")).url, "http://projets.egen.com");
  });

  it("refuses look-alike hosts and anything but a bare origin, and stays closed", () => {
    run({
      EGEN_FRAME_ANCESTORS:
        "* http://notegen.com http://xegen.com http://egen.com.evil.org http://evil.org/.egen.com http://a@projets.egen.com http://projets.egen.com/path http://evil.com https://a.example.org;x",
    });
    assert.equal(readFileSync(snippet, "utf8").trim(), "# embedding off");
    assert.deepEqual(readdirSync(confDir), []);
    assert.equal(existsSync(path.join(out, "egen-host-origins.json")), false);
  });

  it("takes the plain-http domains from EGEN_PLAIN_HTTP_DOMAINS", () => {
    run({ EGEN_FRAME_ANCESTORS: "http://egen.com http://core.example.org", EGEN_PLAIN_HTTP_DOMAINS: "example.org" });
    assert.deepEqual(origins(), ["http://core.example.org"]);
  });

  it("does not publish a declaration for a public URL that is not an origin", () => {
    run({ EGEN_FRAME_ANCESTORS: "https://core.example.org", EGEN_PUBLIC_URL: "http://projets.example.org" });
    assert.equal(existsSync(path.join(out, "egen-config.json")), false);
    assert.equal(existsSync(path.join(out, "egen-host-origins.json")), true);
  });

  it("removes everything a previous start wrote when embedding is switched off", () => {
    run({ EGEN_FRAME_ANCESTORS: "https://core.example.org", EGEN_PUBLIC_URL: "https://projets.example.org" });
    assert.equal(readdirSync(confDir).length, 1);
    run();
    assert.deepEqual(readdirSync(confDir), []);
    assert.equal(existsSync(path.join(out, "egen-host-origins.json")), false);
    assert.equal(existsSync(path.join(out, "egen-config.json")), false);
    assert.equal(readFileSync(snippet, "utf8").trim(), "# embedding off");
  });
});
