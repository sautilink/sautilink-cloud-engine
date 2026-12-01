import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const binary = (path) => readFileSync(new URL(`../${path}`, import.meta.url));
const home = read("public/index.html");
const faq = read("public/faq.html");
const headers = read("public/_headers");
const robots = read("public/robots.txt");
const sitemap = read("public/sitemap.xml");
const manifest = read("public/site.webmanifest");
const llms = read("public/llms.txt");
const shell = read("public/assets/brand/product-shell.css");

function pngDimensions(path) {
  const data = binary(path);
  assert.equal(data.subarray(1, 4).toString("ascii"), "PNG", `${path} must be a PNG`);
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20) };
}

function cspHash(scriptText) {
  return `sha256-${createHash("sha256").update(scriptText).digest("base64")}`;
}

function jsonLdBlocks(html) {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((match) => match[1]);
}

test("every Cloud Engine page uses the verified self-hosted SautiLink logo in its header and footer", () => {
  const path = "public/assets/brand/sautilink-logo.png";
  assert.deepEqual(pngDimensions(path), { width: 656, height: 316 });
  assert.equal(createHash("sha256").update(binary(path)).digest("hex"), "a025a51ff675d607ea2277746fdfea39eca187b867cda9828b376b5eeb99aba3");
  const pages = readdirSync(new URL("../public/", import.meta.url), { recursive: true })
    .filter((path) => path.endsWith(".html"))
    .map((path) => ({ path, html: read(`public/${path}`) }))
    .filter(({ html }) => html.includes('data-product-design="ios"'));
  assert.equal(pages.length, 36);
  for (const { path, html } of pages) {
    assert.match(html, /<div class="ce-global-bar">[\s\S]*?<img class="brand-mark" src="\/assets\/brand\/sautilink-symbol\.png"[\s\S]*?<\/div><\/div>\s*<header class="site-header[^>]*data-pilot-header/, path);
    assert.match(html, /class="ce-global-bar"/, path);
    assert.match(html, /class="ce-local-bar"/, path);
    assert.match(html, /rel="icon" href="\/favicon\/sautilink\.png\?v=1"/, path);
    assert.match(html, /pilot-header\.css\?v=2/, path);
    assert.match(html, /<footer class="site-footer[^>]*data-pilot-footer[\s\S]*?<img class="product-footer-logo" src="\/assets\/brand\/sautilink-symbol\.png"/, path);
    const footer = html.match(/<footer class="site-footer[^>]*data-pilot-footer[\s\S]*?<\/footer>/)?.[0] || "";
    assert.equal((footer.match(/class="product-footer-group"/g) || []).length, 3, path);
    assert.match(html, /ios-ui\.css\?v=20261201-1/, path);
    assert.doesNotMatch(html, /https:\/\/sautilink\.com\/logo\.png/i, path);
  }
  assert.doesNotMatch(shell, /https:\/\/sautilink\.com\/logo\.png/i);
  assert.match(headers, /img-src 'self' data: https:\/\/sautilink\.com/);
  assert.doesNotMatch(home, /raw\.githubusercontent\.com/i);
});

test("homepage exposes real Telegram, legal and SautiLink ecosystem destinations", () => {
  assert.match(home, /https:\/\/t\.me\/sautilinkcloud_bot/i);
  assert.match(home, /href="\/privacy"/i);
  assert.match(home, /href="\/terms"/i);
  assert.match(home, /href="\/account-deletion"/i);
  assert.match(home, /https:\/\/sautilink\.com\/sautinote/i);
  assert.match(home, /https:\/\/facebook\.com\/sautilink/i);
  assert.match(home, /https:\/\/tiktok\.com\/@sautilink/i);
  assert.match(home, /https:\/\/linktr\.ee\/sautilink/i);
});

test("share preview and app icon files have the expected formats and dimensions", () => {
  const required = [
    "public/assets/brand/cloud-engine-share.png",
    "public/favicon/favicon-32.png",
    "public/favicon/apple-touch-icon.png",
    "public/favicon/icon-192.png",
    "public/favicon/icon-512.png",
    "public/assets/brand/product-mark.svg",
  ];
  for (const path of required) {
    assert.equal(existsSync(path), true, `${path} should exist`);
    assert.ok(statSync(path).size > 100, `${path} should be non-empty`);
  }
  assert.deepEqual(pngDimensions("public/assets/brand/cloud-engine-share.png"), { width: 1200, height: 630 });
  assert.deepEqual(pngDimensions("public/favicon/favicon-32.png"), { width: 32, height: 32 });
  assert.deepEqual(pngDimensions("public/favicon/apple-touch-icon.png"), { width: 180, height: 180 });
  assert.deepEqual(pngDimensions("public/favicon/icon-192.png"), { width: 192, height: 192 });
  assert.deepEqual(pngDimensions("public/favicon/icon-512.png"), { width: 512, height: 512 });
  assert.match(home, /cloud-engine-share\.png/);
  assert.match(home, /og:image:width" content="1200"/);
  assert.match(home, /og:image:height" content="630"/);
});

test("web manifest uses first-party favicon and install icons", () => {
  assert.match(manifest, /SautiLink Cloud Engine/);
  assert.match(manifest, /\/favicon\/favicon\.svg/);
  assert.match(manifest, /\/favicon\/icon-192\.png/);
  assert.match(manifest, /\/favicon\/icon-512\.png/);
});

test("FAQ is indexable and exposes FAQ structured data", () => {
  assert.match(faq, /<title>Cloud Engine FAQ — SautiLink<\/title>/);
  assert.match(faq, /"@type":"FAQPage"/);
  assert.match(faq, /What is SautiLink Cloud Engine\?/);
  assert.match(faq, /href="\/faq\.css"/);
  assert.doesNotMatch(faq, /<style>/i);
  assert.match(faq, /href="\/privacy"/i);
  assert.match(faq, /https:\/\/t\.me\/sautilinkcloud_bot/i);
  assert.match(sitemap, /https:\/\/cloudengine\.sautilink\.com\/faq/);
});

test("structured-data blocks are explicitly allowed by the strict CSP", () => {
  const blocks = [...jsonLdBlocks(home), ...jsonLdBlocks(faq)];
  assert.ok(blocks.length >= 2);
  for (const block of blocks) {
    assert.match(headers, new RegExp(cspHash(block).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
  assert.doesNotMatch(headers, /script-src[^\n]*'unsafe-inline'/i);
});

test("search and AI discovery rules allow public crawling while protecting account routes", () => {
  assert.match(robots, /User-agent: OAI-SearchBot[\s\S]*Allow: \/[\s\S]*Disallow: \/account\//);
  assert.match(robots, /User-agent: PerplexityBot[\s\S]*Allow: \/[\s\S]*Disallow: \/account\//);
  assert.match(robots, /Sitemap: https:\/\/cloudengine\.sautilink\.com\/sitemap\.xml/);
  assert.match(llms, /SautiLink Cloud Engine/);
  assert.match(llms, /https:\/\/cloudengine\.sautilink\.com\/faq/);
  assert.match(llms, /https:\/\/cloudengine\.sautilink\.com\/privacy/);
  assert.match(llms, /https:\/\/cloudengine\.sautilink\.com\/account-deletion/);
  assert.match(sitemap, /https:\/\/cloudengine\.sautilink\.com\/privacy/);
  assert.match(sitemap, /https:\/\/cloudengine\.sautilink\.com\/terms/);
  assert.match(sitemap, /https:\/\/cloudengine\.sautilink\.com\/account-deletion/);
});

test("homepage provides Organization, WebSite and WebApplication structured data", () => {
  assert.match(home, /"@type": "Organization"/);
  assert.match(home, /"@type": "WebSite"/);
  assert.match(home, /"@type": "WebApplication"/);
  assert.match(home, /"logo": "https:\/\/cloudengine\.sautilink\.com\/assets\/brand\/sautilink-logo\.png"/);
  assert.match(home, /"applicationCategory": "DeveloperApplication"/);
});
