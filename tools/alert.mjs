/**
 * Warns the fund, for free and without any server: each trouble becomes an issue of this repository,
 * and GitHub sends an email to everyone who watches it. When the trouble is over, the issue closes.
 *
 *   npm run watch -- --json > watch.json
 *   npm run alert -- watch.json [--send] [--trial]
 *
 * Without `--send`, it only prints the messages. `--trial` adds an invented one, to check that the
 * emails arrive. It needs `GITHUB_TOKEN` and `GITHUB_REPOSITORY`, which GitHub gives to its tasks: see
 * `.github/workflows/watch.yml`. `PAGE` is the address of the page, if it is online.
 */
import fs from "node:fs";
import { alertsOf } from "../sdk/alerts.js";

const { GITHUB_TOKEN, GITHUB_REPOSITORY, PAGE } = process.env;
const [file] = process.argv.slice(2).filter((word) => !word.startsWith("--"));
const send = process.argv.includes("--send");
if (!file) fail("Usage: npm run alert -- watch.json [--send] [--trial]");
if (send && !(GITHUB_TOKEN && GITHUB_REPOSITORY)) fail("--send needs GITHUB_TOKEN");
const LABEL = "forest alert";
const today = new Date().toISOString().slice(0, 10).replaceAll("-", "");

const known = send ? await openIssues() : [];
// Nothing is known today of an agreement that the watcher could not read: its issues stay as they are.
const results = JSON.parse(fs.readFileSync(file)).filter(({ error }) => !error);
for (const result of results) {
  const alerts = alertsOf(result, today);
  for (const alert of alerts) await tell(result, alert);
  const isOver = ({ id, kind }) =>
    id === result.agreement && kind !== "trial" && !alerts.some((alert) => alert.kind === kind);
  for (const issue of known.filter(isOver)) await close(result, issue);
}
if (process.argv.includes("--trial")) {
  await tell(results[0], {
    kind: "trial",
    stage: today,
    title: "Trial: this is how an alert arrives",
    body: "Nothing happened to any forest. This message only checks that the alerts of Canopée reach you. Real ones say where the money is, what is missing, and until when. You can close it.",
  });
}

/** One issue for each trouble of each agreement, and a comment when there is something new. */
async function tell({ agreement: id, contract }, { kind, stage, title, body }) {
  const page = PAGE && `[See this forest](${new URL(`#fund/${id}`, PAGE)}) · `;
  const proof = `[public record](https://stellar.expert/explorer/testnet/contract/${contract})`;
  const text = `${body}\n\n---\n${page || ""}${proof} · play money, on a test network`;
  const mark = `<!-- canopee ${id} ${kind} ${stage} -->`;
  const same = known.find((issue) => issue.id === id && issue.kind === kind);
  if (same?.stage === stage) return console.log(`Already said: ${title}`);
  console.log(`${same ? "News" : "New"}: ${title}\n\n${text}\n`);
  if (!send) return;
  if (!same) return github("issues", { title, body: `${text}\n${mark}`, labels: [LABEL] });
  await github(`issues/${same.number}/comments`, { body: text });
  await github(`issues/${same.number}`, { title, body: `${text}\n${mark}` }, "PATCH");
}

async function close({ parcels }, { number, kind }) {
  const isPaid = parcels.every(({ settled }) => settled);
  const good =
    kind === "loss"
      ? "Good news: later images show these trees standing."
      : "Good news: an image shows the forest now.";
  const body = isPaid ? "The money has moved: this agreement is closed." : good;
  console.log(`Closed: issue ${number}. ${body}`);
  await github(`issues/${number}/comments`, { body });
  await github(`issues/${number}`, { state: "closed" }, "PATCH");
}

/** The open issues that this command made, with what their hidden mark says. */
async function openIssues() {
  const query = new URLSearchParams({ state: "open", labels: LABEL, per_page: "100" });
  const issues = await github(`issues?${query}`);
  return issues.flatMap(({ number, body }) => {
    const mark = /<!-- canopee ([0-9a-f]{64}) (\w+) (.+) -->/.exec(body ?? "");
    return mark ? [{ number, id: mark[1], kind: mark[2], stage: mark[3] }] : [];
  });
}

async function github(path, body, method = body ? "POST" : "GET") {
  const answer = await fetch(`https://api.github.com/repos/${GITHUB_REPOSITORY}/${path}`, {
    method,
    body: body && JSON.stringify(body),
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${GITHUB_TOKEN}`,
      "user-agent": "canopee",
      "x-github-api-version": "2022-11-28",
    },
  });
  if (!answer.ok) fail(`GitHub answers ${answer.status} for ${path}`);
  return answer.json();
}

function fail(message) {
  console.error(message);
  process.exit(1);
}
