// alive.js: what the page scripts get when the extension behind them is gone (it was
// reloaded or updated while the page stayed open). A real reload can't be made in the test
// browser, so the extension's side is played by a stand-in `chrome` that first answers and
// then throws the way an invalidated one does.
// Usage: node tests/extension/alive.mjs <extension folder>
import { createRequire } from "module";
import os from "os"; import fs from "fs"; import path from "path";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_PATH || os.homedir() + "/.npm/_npx/705bc6b22212b352/node_modules/playwright");
const EXT = path.resolve(process.argv[2]);
let failures = 0;
const check = (name, ok, extra = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra !== "" ? "  — " + extra : ""}`);
  if (!ok) failures++;
};
const b = await chromium.launch({ channel: "chromium" });
const p = await b.newPage();
const errors = [];
p.on("pageerror", (e) => errors.push(e.message));
await p.setContent("<!doctype html><button id=b>x</button>");
await p.evaluate(() => {
  const gone = () => { throw new Error("Extension context invalidated."); };
  window.fake = { alive: true, sent: [], stored: { a: 1 } };
  window.chrome = {
    runtime: {
      get id() { return fake.alive ? "abc" : undefined; },
      sendMessage: (m) => (fake.alive ? (fake.sent.push(m), Promise.resolve({ ok: true })) : gone()),
      getURL: (f) => (fake.alive ? "chrome-extension://abc/" + f : gone()),
      connect: () => (fake.alive ? { onMessage: { addListener() {} }, onDisconnect: { addListener() {} }, postMessage() {}, disconnect() {} } : gone()),
    },
    storage: { local: { get: (k) => (fake.alive ? Promise.resolve({ ...(typeof k === "object" ? k : {}), ...fake.stored }) : gone()), set: (o) => (fake.alive ? (Object.assign(fake.stored, o), Promise.resolve()) : gone()) } },
  };
});
await p.addScriptTag({ content: fs.readFileSync(path.join(EXT, "alive.js"), "utf8") });
await p.addScriptTag({ content: fs.readFileSync(path.join(EXT, "listen/client.js"), "utf8") });

const live = await p.evaluate(async () => {
  window.told = 0;
  HFAlive.onGone(() => told++);
  return { ok: HFAlive.ok(), sent: await HFAlive.send({ type: "x" }), got: await HFAlive.get({ a: 0, b: 2 }), set: await HFAlive.set({ c: 3 }).then(() => fake.stored.c), url: HFAlive.url("f.json"), told };
});
check("while the extension is there, everything goes through as it is", live.ok && live.sent.ok && live.got.a === 1 && live.got.b === 2 && live.set === 3 && live.url === "chrome-extension://abc/f.json" && live.told === 0, JSON.stringify(live));

const dead = await p.evaluate(async () => {
  fake.alive = false;
  const out = {};
  out.sent = await HFAlive.send({ type: "y" });
  out.got = await HFAlive.get({ a: 0, b: 2 });
  out.named = await HFAlive.get("a");
  out.set = await HFAlive.set({ d: 4 });
  out.url = HFAlive.url("f.json");
  out.ok = HFAlive.ok();
  out.told = told;
  let late = 0;
  HFAlive.onGone(() => late++);
  out.late = late;
  let closed = 0;
  const l = HFListen.connect(() => {}, () => closed++);
  l.send({ cmd: "ping" });
  l.close();
  await new Promise((r) => setTimeout(r, 50));
  out.closed = closed;
  out.reached = fake.sent.length;
  return out;
});
check("once it is gone, a message gets no answer and nothing throws", dead.sent === undefined && dead.reached === 1, JSON.stringify(dead));
check("settings read then are the defaults that were asked for", dead.got.a === 0 && dead.got.b === 2 && JSON.stringify(dead.named) === "{}" && dead.set === undefined, JSON.stringify(dead));
check("a file's address fetches nothing", dead.url === "about:invalid");
check("whoever asked is told once, and a late asker at once", dead.ok === false && dead.told === 1 && dead.late === 1, JSON.stringify(dead));
check("a listener can't be reached: the client says so instead of throwing", dead.closed === 1);

// Told by itself too: at the next press, before the page's own handlers.
const p2 = await b.newPage();
p2.on("pageerror", (e) => errors.push(e.message));
await p2.setContent("<!doctype html><button id=b>x</button>");
await p2.evaluate(() => {
  window.alive = true;
  window.chrome = { runtime: { get id() { return alive ? "abc" : undefined; } } };
});
await p2.addScriptTag({ content: fs.readFileSync(path.join(EXT, "alive.js"), "utf8") });
await p2.evaluate(() => {
  window.order = [];
  HFAlive.onGone(() => order.push("gone"));
  document.getElementById("b").addEventListener("pointerdown", () => order.push("button"));
  alive = false;
});
await p2.click("#b");
check("a press finds out first, before the page's own handlers", JSON.stringify(await p2.evaluate(() => order)) === '["gone","button"]', JSON.stringify(await p2.evaluate(() => order)));
check("no page errors", errors.length === 0, errors.join(" | "));
console.log(failures ? `\n${failures} FAILED` : "\nALL PASSED");
await b.close();
process.exit(failures ? 1 : 0);
