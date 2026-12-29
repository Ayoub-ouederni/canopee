/** The small server gives the page and its data, and nothing else of the folder. */
import assert from "node:assert/strict";
import http from "node:http";
import { after, before, test } from "node:test";

process.env.PORT = "4103";
const { server } = await import("../serve.mjs");

before(() => server.listening || new Promise((resolve) => server.once("listening", resolve)));
after(() => server.close());

/** Asks for a path exactly as written: `fetch` would clean it first. */
const status = (path) =>
  new Promise((resolve, reject) => {
    const request = http.get({ port: 4103, host: "127.0.0.1", path, agent: false }, (answer) => {
      answer.resume();
      resolve(answer.statusCode);
    });
    request.on("error", reject);
  });

test("the page and its data are served", async () => {
  for (const path of ["/", "/data/demo.json", "/deployments/testnet.json"]) {
    assert.equal(await status(path), 200, path);
  }
});

test("nothing else is served", async () => {
  const paths = [
    "/package.json",
    "/../package.json",
    "/data/../package.json",
    "/data/%2e%2e/LICENSE",
  ];
  for (const path of [...paths, "/data", "/.git/config", "/site/index.html"]) {
    assert.equal(await status(path), 404, path);
  }
});

test("the relay only answers for names of images", async () => {
  const paths = [
    "/receipt/",
    "/receipt/https:%2F%2Fexample.com",
    "/receipt/S2A_MSIL2A_20260822T143821_N0512_R096_T20LKP_20260823T020511.SAFE",
    "/issuer/../receipt/x",
    "/other/S2A_MSIL2A_20260822T143821_N0512_R096_T20LKP_20260823T020511",
  ];
  for (const path of paths) assert.equal(await status(path), 404, path);
});

test("a broken address does not stop the server", async () => {
  assert.equal(await status("/%"), 404);
  assert.equal(await status("/data/%00"), 404);
  assert.equal(await status("/"), 200);
});
