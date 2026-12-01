import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
test("home Account action has a compact blue pill and accessible press motion",()=>{
 const home=readFileSync("public/index.html","utf8");
 const css=readFileSync("public/home.css","utf8");
 assert.match(home,/<a href="\/account\/login" class="btn btn-primary ce-account-button">Account<\/a>/);
 assert.match(home,/home\.css\?v=20261201-1/);
 assert.match(css,/\.ce-account-button\s*\{[\s\S]*?min-height: 32px;[\s\S]*?border-radius: 999px;[\s\S]*?background: #2563eb;/);
 assert.match(css,/\.ce-account-button:active\s*\{[\s\S]*?transform: scale\(\.94\)/);
 assert.match(css,/\.ce-account-button:focus-visible/);
 assert.match(css,/prefers-reduced-motion: reduce/);
 assert.match(home,/class="cloud-icon-label btn btn-telegram"/);
});
