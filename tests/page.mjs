/**
 * Plays the whole page like a visitor, in a real browser and on the test network. The journeys run
 * side by side, and the longest ones wait for the real deadlines of the contract: about four minutes
 * in all. So `npm test` leaves it out: use `npm run test:page`.
 *
 *   npm run test:page webkit            another browser
 *   npm run test:page chromium look rain    only some journeys
 *
 * The browser comes with `npx playwright install chromium`. With `ADDRESS=https://…`, it plays a page
 * that is already online instead of the one of this folder.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as browsers from "playwright";

process.env.PORT ??= "4104";
const { ADDRESS = `http://localhost:${process.env.PORT}/` } = process.env;
const { server } = process.env.ADDRESS ? {} : await import("../serve.mjs");
const [name = "chromium", ...chosen] = process.argv.slice(2);
/** How many journeys at the same time: each one opens satellite files. */
const TOGETHER = 5;
/** The journeys with a deadline of the contract. They mostly wait, so they start first. */
const LONGEST = ["rain", "anywhere", "cut", "haze", "square"];

/** An agreement of the demo that is closed, with a photo and the radar. */
const closed = JSON.parse(readFileSync("deployments/testnet.json")).stories.at(-1).agreement;

/** What a visitor does on one page. */
function visitor(page) {
  const button = (text) => page.getByRole("button", { name: text, exact: true });
  /** What a visitor does with an agreement, in one section of the page. */
  const board = (section) => {
    const board = page.locator(section);
    const press = (text) => board.getByRole("button", { name: text, exact: true }).click();
    return {
      press,
      says: (text) => board.getByText(text).first().waitFor(),
      story: (text) => page.getByRole("radio", { name: text }).click(),
      async lock() {
        await press("Lock the money");
        await board.locator(".pictures button:enabled").first().waitFor();
      },
      async show(image, who) {
        await board.locator(".who button").filter({ hasText: who }).click();
        await board.locator(".pictures button:enabled").filter({ hasText: image }).click();
        // The buttons sleep while the image is on its way. Then the time to answer may be over.
        const next = board.locator(".pictures button:enabled").first();
        await next.or(board.getByRole("button", { name: "Move the money", exact: true })).waitFor();
      },
      async settle() {
        await press("Move the money");
        await board.getByRole("button", { name: "Play again" }).waitFor();
      },
      async money() {
        const shares = await board.locator(".money > div:not(.empty)").allInnerTexts();
        return Object.fromEntries(shares.map((share) => share.split(/\s*\n\s*/)));
      },
    };
  };
  return {
    page,
    button,
    board,
    reading: (section = "#look") => page.locator(`${section} .grids`).innerText(),
    /** Waits for the answer of the contract, after the immediate reading of the browser. */
    answered: (section = "#look") =>
      page.locator(section).getByText("Read just now by contract").waitFor(),
    async open(screen) {
      await page.evaluate((screen) => (location.hash = screen), screen);
    },
  };
}

const JOURNEYS = {
  async look({ page, button, reading, answered }) {
    // The map delivered with the photo says green, and the contract says no forest.
    await answered();
    assert.match(await reading(), /100 %\s+vegetation[^]*1 %\s+dense forest/);
    await button("Standing forest").click();
    await answered();
    assert.match(await reading(), /100 %\s+vegetation[^]*100 %\s+dense forest/);
    await page.locator(".square").focus();
    await page.keyboard.press("Shift+ArrowUp");
    await page.getByRole("application", { name: "column 1647, row 1215" }).waitFor();
    await answered();
    // Without the network, the page still reads the signed file.
    await page.route(/stellar\.org|gateway\.fm/, (route) => route.abort());
    await button("Farm field").click();
    await page
      .locator("#look")
      .getByText("This is what your browser reads in the same signed file")
      .waitFor();
    assert.match(await reading(), /100 %\s+dense forest, reads your browser/);
  },

  async clouds({ page, button }) {
    const rain = page.locator("#rain");
    await rain.getByText("Both numbers were computed just now by contract").waitFor();
    const changes = await rain.locator(".changes p b").allInnerTexts();
    assert.deepEqual(changes, ["0.71", "13.13"]);
    await button("One pass alone").click();
    await rain.getByText("A single pass is grainy like sand").waitFor();
  },

  async cheats({ page, button }) {
    const refusals = [
      "ImageModified",
      "ReceiptModified",
      "WrongImageTile",
      "ImageModified",
      "MissingPiece",
      "OutsidePeriod",
      "NothingToSee",
      "NotAForest",
    ];
    await button("Try all eight").click();
    const lines = page.locator(".cheats li");
    for (const [i, refusal] of refusals.entries()) {
      await lines.nth(i).getByText(refusal, { exact: true }).waitFor();
    }
    // Each one is also refused as a real transaction.
    for (const i of refusals.keys()) await lines.nth(i).getByRole("button").click();
    await page.waitForFunction(
      (count) =>
        [...document.querySelectorAll(".proof")].filter((proof) =>
          proof.textContent.startsWith("Your refused transaction"),
        ).length === count,
      refusals.length,
    );
    assert.deepEqual(await page.locator(".answer code").allInnerTexts(), refusals);
  },

  /** The village only shows the good photo, and a neighbour shows the next one. */
  async cut({ page, board, button }) {
    const { story, lock, show, says, settle, money } = board("#play");
    await story("Only the good photo");
    await lock();
    await show("4 Sept 2025", "village");
    await says("The contract saw the forest, but long before the end of the period");
    await show("16 July 2026", "neighbour");
    await says("The contract sees a loss");
    assert.deepEqual(await money(), { "Locked in the contract": "850", Village: "200" });
    // Trees do not come back in two weeks.
    await show("31 July 2026", "village");
    await says("The contract sees a loss");
    await settle();
    const { Fund, Village, Neighbour } = await money();
    assert.equal(Village, "200");
    assert.equal(Number(Fund.replace(",", "")) + Number(Neighbour), 850);
    await button("See it as the fund").click();
    await page.locator("#fund .timeline li, .fund-page .timeline li").nth(4).waitFor();
  },

  /** Two parcels under the clouds: the radar vouches for the one that stands. */
  async rain({ page, board, button }) {
    const { story, lock, show, says, settle, press, money } = board("#play");
    await story("Clouds for months");
    await lock();
    await show("17 Jan 2026", "village");
    await says("NothingToSee");
    await show("Radar", "village");
    await says("ChangedOnRadar");
    await says("The contract sees the forest");
    await show("12 Aug 2025", "neighbour");
    await says("The contract sees a loss");
    await button("See it as the village").click();
    await page.locator(".village-page .state.alert").waitFor();
    await page.getByRole("link", { name: "The fund", exact: true }).click();
    await page.locator(".fund-page .facts").getByText("An answer from the village").waitFor();
    await page.getByRole("link", { name: "Back", exact: true }).click();
    // The village is paid for the parcel that stands before the other one is closed.
    await press("Move the money of the west parcel now");
    await says("The money moves, west");
    await settle();
    assert.deepEqual(await money(), { Fund: "433.33", Village: "600", Neighbour: "16.67" });
  },

  /** Haze looks like a loss: the village answers with a photo of the next month. */
  async haze({ board }) {
    const { story, lock, show, says, settle, money } = board("#play");
    await story("A hazy last day");
    await lock();
    await show("16 July 2026", "neighbour");
    await says("The contract sees a loss");
    await show("31 July 2026", "village");
    await says("The contract sees the forest");
    await settle();
    assert.deepEqual(await money(), { Fund: "50", Village: "1,000" });
  },

  /** An agreement on a square that nobody prepared. */
  async square({ page, board, answered }) {
    await answered();
    await page.getByRole("button", { name: "Standing forest", exact: true }).click();
    await page.locator(".square").focus();
    await page.keyboard.press("Shift+ArrowUp");
    await page.getByRole("application", { name: "column 1647, row 1215" }).waitFor();
    const { story, lock, show, says, settle, money } = board("#play");
    await story("The square you placed");
    await lock();
    await show("22 Aug 2026", "village");
    await says("The contract sees the forest");
    await settle();
    assert.equal((await money()).Village, "1,000");
  },

  /** A clearing of this year that is not in the repository. */
  async anywhere({ page, button, board, answered, reading }) {
    await page.getByLabel("Latitude, longitude").fill("1.42, 28.58");
    await button("Look there").click();
    await answered("#anywhere");
    assert.match(await reading("#anywhere"), /100 %\s+dense forest/);
    const { lock, show, says, settle, money } = board("#anywhere");
    await button("Cleared in 2026, Papua").click();
    await answered("#anywhere");
    await button("Was it a forest before?").click();
    await lock();
    const [day] = /\d+\s\w+\s\d{4}/.exec(await page.locator("#anywhere .tip").innerText());
    await show(day, "neighbour");
    await says("The contract sees a loss");
    await settle();
    assert.equal((await money()).Village, "200");
  },

  /** The two screens, on the agreements of the deployment. */
  async screens({ page, button, open }) {
    await open("fund");
    const table = page.locator(".fund-page table tbody tr");
    await table.nth(6).waitFor();
    const facts = page.locator(".fund-page .facts");
    await facts.getByText(/dollars are locked/).waitFor();
    await facts.getByText(/ at the latest/).waitFor();
    await open("village");
    const village = page.locator(".village-page");
    await village.getByText("Your forest, 449 hectares").waitFor();
    await button("Português").click();
    await village.getByText("Sua floresta").first().waitFor();
    await button("Français").click();
    await village.getByText("Votre forêt").first().waitFor();
    await button("English").click();
    // A true look at the forest, on the latest photos.
    await button("Look at my forest now").click();
    await village
      .getByText(/looks cut|No clear photo/)
      .first()
      .waitFor();
  },

  /** The page for the donors, on an agreement that is closed: one sheet of paper. */
  async report({ page, open }) {
    await open(`report/${closed}`);
    const report = page.locator(".report");
    await report.getByText("Before: ").waitFor();
    await report.getByText("After: ").waitFor();
    // Every line gives a transaction, and not only the address of the contract.
    const proofs = await report.locator("section a").allInnerTexts();
    assert.ok(proofs.length >= 3);
    for (const proof of proofs) assert.match(proof, /\/tx\/[0-9a-f]{64}$/);
    if (name !== "chromium") return;
    const paper = await page.pdf({ preferCSSPageSize: true, printBackground: true });
    assert.equal(paper.toString("latin1").match(/\/Type \/Page\b/g).length, 1);
  },

  /** On a phone, nothing is wider than the screen. */
  async phone({ page, open, answered }) {
    await page.setViewportSize({ width: 360, height: 780 });
    await answered();
    await page.locator("#follow .fund-view .landmap").waitFor();
    for (const screen of ["look", "fund", "village", "report"]) {
      await open(screen);
      await page.waitForTimeout(2_000);
      const width = await page.evaluate(() => document.documentElement.scrollWidth);
      assert.equal(width, 360, screen);
    }
  },
};

const browser = await browsers[name].launch();
const failures = [];
const start = Date.now();
async function play(what) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  page.setDefaultTimeout(LONGEST.includes(what) ? 200_000 : 60_000);
  const problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  const began = Date.now();
  const seconds = () => ((Date.now() - began) / 1000).toFixed(0);
  try {
    await page.goto(ADDRESS);
    await page.locator("#look .grids svg").first().waitFor();
    await JOURNEYS[what](visitor(page));
    assert.deepEqual(problems, []);
    console.log(`  ok  ${what} (${seconds()} s)`);
  } catch (error) {
    failures.push(what);
    console.log(`  FAILED  ${what} (${seconds()} s)\n${error.message}`);
    const said = page.locator(".journal, .problem, .cheats").filter({ visible: true });
    console.log((await said.allInnerTexts().catch(() => [])).join("\n"));
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${what}.png` });
  }
  await context.close();
}

const waiting = chosen.length ? chosen : Object.keys(JOURNEYS);
const total = waiting.length;
try {
  waiting.sort((a, b) => LONGEST.includes(b) - LONGEST.includes(a));
  await Promise.all(
    Array.from({ length: TOGETHER }, async () => {
      for (let what; (what = waiting.shift());) await play(what);
    }),
  );
  assert.deepEqual(failures, []);
  const minutes = ((Date.now() - start) / 60_000).toFixed(1);
  console.log(`${total} journeys work in ${name} (${minutes} min).`);
} finally {
  await browser.close();
  server?.close();
}
