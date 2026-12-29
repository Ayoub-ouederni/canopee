/**
 * Plays the whole page like a visitor, in a real browser and on the test network. It takes six
 * minutes, so `npm test` leaves it out: use `npm run test:page`, or `npm run test:page webkit`.
 *
 * The browser comes with `npx playwright install chromium`. With `ADDRESS=https://…`, it plays a page
 * that is already online instead of the one of this folder.
 */
import assert from "node:assert/strict";
import * as browsers from "playwright";

process.env.PORT ??= "4104";
const { ADDRESS = `http://localhost:${process.env.PORT}/` } = process.env;
const { server } = process.env.ADDRESS ? {} : await import("../serve.mjs");
const name = process.argv[2] ?? "chromium";
const browser = await browsers[name].launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.setDefaultTimeout(120_000);
const problems = [];
page.on("pageerror", (error) => problems.push(error.message));

const button = (text) => page.getByRole("button", { name: text, exact: true });
const story = (text) => page.getByRole("radio", { name: text }).click();
const reading = () => page.locator("#look .grids").innerText();
const step = async (what, job) => {
  const start = Date.now();
  await job();
  console.log(`  ok  ${what} (${((Date.now() - start) / 1000).toFixed(1)} s)`);
};

/** Waits for the answer of the contract, after the immediate reading of the browser. */
const answered = (section = "#look") =>
  page.locator(section).getByText("Read just now by contract").waitFor();
/** What a visitor does with an agreement, in one section of the page. */
const boardIn = (section) => {
  const board = page.locator(section);
  const press = (text) => board.getByRole("button", { name: text, exact: true }).click();
  return {
    says: (text) => board.getByText(text).waitFor(),
    async lock() {
      await press("Lock the money");
      const ready = board.locator(".pictures button:enabled").first();
      await ready.waitFor().catch(async (error) => {
        console.log(await board.locator(".journal").innerText());
        throw error;
      });
    },
    async show(day, who) {
      await board.locator(".who button").filter({ hasText: who }).click();
      await board.locator(".pictures button").filter({ hasText: day }).click();
    },
    settle: () => press("Move the money"),
    async money() {
      const shares = await board.locator(".money > div:not(.empty)").allInnerTexts();
      return Object.fromEntries(shares.map((share) => share.split(/\s*\n\s*/)));
    },
  };
};
const { lock, show, says, settle, money } = boardIn("#play");

try {
  await page.goto(ADDRESS);
  await step(
    "the cleared forest: the delivered map says green, the contract no forest",
    async () => {
      await answered();
      assert.match(await reading(), /100 %\s+vegetation[^]*1 %\s+forest/);
    },
  );
  await step("the standing forest", async () => {
    await button("Standing forest").click();
    await answered();
    assert.match(await reading(), /100 %\s+vegetation[^]*100 %\s+forest/);
  });
  await step("a square moved with the keyboard", async () => {
    await page.locator(".square").focus();
    await page.keyboard.press("Shift+ArrowUp");
    await page.getByRole("application", { name: "column 1647, row 1215" }).waitFor();
    await answered();
  });

  const refusals = [
    "ImageModified",
    "ReceiptModified",
    "WrongImageTile",
    "OutsidePeriod",
    "NoDecision",
    "NotAForest",
  ];
  await step("six ways to cheat, six names", async () => {
    await button("Try all six").click();
    for (const [i, refusal] of refusals.entries()) {
      await page.locator(".cheats li").nth(i).getByText(refusal, { exact: true }).waitFor();
    }
  });
  await step("each cheat is also refused as a real transaction", async () => {
    for (const i of refusals.keys()) {
      await page.locator(".cheats li").nth(i).getByRole("button").click();
    }
    const sent = page.waitForFunction(
      (count) =>
        [...document.querySelectorAll(".proof")].filter((proof) =>
          proof.textContent.startsWith("Your refused transaction"),
        ).length === count,
      refusals.length,
    );
    await sent.catch(async (error) => {
      console.log(await page.locator(".cheats").innerText());
      throw error;
    });
    const names = await page.locator(".answer code").allInnerTexts();
    assert.deepEqual(names, refusals);
  });

  await step("only the good photo: a neighbour shows the next one", async () => {
    await story("Only the good photo");
    await lock();
    await show("4 Sept 2025", "village");
    await says("The contract sees the forest");
    await show("22 Aug 2026", "neighbour");
    await says("The contract sees a loss");
    // Taken after the period, but in time to answer: it only shows no forest either.
    await show("4 Sept 2026", "village");
    await says("AlreadyReported");
    assert.deepEqual(await money(), { "Frozen in the contract": "850", Village: "200" });
    await settle();
    await says("The contract now remembers these pixels");
    assert.deepEqual(await money(), { Fund: "800", Village: "200", Neighbour: "50" });
  });
  await step("the donor sees the four transactions", async () => {
    await button("See it as a donor").click();
    await page.locator(".timeline li").nth(3).waitFor();
    assert.equal(await page.locator(".timeline a").count(), 4);
  });
  await step("a hazy last day: the village answers with a picture of the next month", async () => {
    await story("A hazy last day");
    await lock();
    await show("16 July 2026", "neighbour");
    await says("The contract sees a loss");
    await show("31 July 2026", "village");
    await says("The contract sees the forest");
    await settle();
    await says("The village has its 1,000 dollars");
  });
  await step("the square of the visitor stands, and the village is paid", async () => {
    await story("The square you placed");
    await lock();
    await show("22 Aug 2026", "village");
    await settle();
    await says("The village has its 1,000 dollars");
    assert.deepEqual(await money(), { Fund: "50", Village: "1,000" });
  });
  await step("a forest that is not in the repository, with a picture of this year", async () => {
    await page.getByLabel("Latitude, longitude").fill("1.42, 28.58");
    await button("Look there").click();
    await answered("#anywhere");
    assert.match(await page.locator("#anywhere .grids").innerText(), /100 %\s+forest/);
  });
  await step("a real clearing that is not in the repository: play money, then a loss", async () => {
    const own = boardIn("#anywhere");
    await button("Cleared in 2026, Papua").click();
    await answered("#anywhere");
    await button("Was it a forest before?").click();
    await own.lock();
    // The first day of the tip: a loss that is old enough for the money to move now.
    const [day] = /\d+ \w+ \d{4}/.exec(await page.locator("#anywhere .tip").innerText());
    await own.show(day, "neighbour");
    await own.says("The contract sees a loss");
    await own.settle();
    await own.says("The contract now remembers these pixels");
    assert.deepEqual(await own.money(), { Fund: "800", Village: "200", Neighbour: "50" });
  });
  await step("without the network, the page still reads the signed file", async () => {
    await page.route(/stellar\.org|gateway\.fm/, (route) => route.abort());
    await button("Farm field").click();
    const alone = "This is what your browser reads in the same signed file";
    await page.locator("#look").getByText(alone).waitFor();
    assert.match(await reading(), /100 %\s+forest, reads your browser/);
  });
  assert.deepEqual(problems, []);
  console.log(`Every journey works in ${name}.`);
} finally {
  await browser.close();
  server?.close();
}
