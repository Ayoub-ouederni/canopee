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
import { alertsOf, endingOf } from "../sdk/alerts.js";

const { GITHUB_TOKEN, GITHUB_REPOSITORY, PAGE } = process.env;
const { GITHUB_API_URL = "https://api.github.com" } = process.env;
const [file] = process.argv.slice(2).filter((word) => !word.startsWith("--"));
const send = process.argv.includes("--send");
if (!file) fail("Usage: npm run alert -- watch.json [--send] [--trial]");
if (send && !(GITHUB_TOKEN && GITHUB_REPOSITORY)) fail("--send needs GITHUB_TOKEN");
const LABEL = "forest alert";
const MARK = /<!-- canopee ([0-9a-f]{64}) (\w+) (.+) -->/;
const OVER = "over and closed";
/** Who can write an issue that this command trusts, besides the tasks of GitHub. */
const TEAM = ["OWNER", "MEMBER", "COLLABORATOR"];
const today = new Date().toISOString().slice(0, 10).replaceAll("-", "");

const known = send ? await knownIssues() : [];
const watched = JSON.parse(fs.readFileSync(file));
if (!Array.isArray(watched)) fail(`The watcher failed: ${watched.error}`);
// Nothing is known today of an agreement that the watcher could not read: its issues stay as they are.
const results = watched.filter(({ error }) => !error);
for (const result of results) {
  const alerts = alertsOf(result, today);
  for (const alert of alerts) await tell(result, alert);
  // A suspect photo that did not open today says nothing: neither good news nor bad news.
  const isUnsure = result.unread?.length > 0 && result.parcels.some(({ settled }) => !settled);
  const isOver = ({ id, kind }) =>
    id === result.agreement &&
    kind !== "trial" &&
    !(kind === "loss" && isUnsure) &&
    !alerts.some((alert) => alert.kind === kind);
  for (const issue of known.filter(isOver)) await close(result, issue);
}
if (process.argv.includes("--trial")) {
  const [any] = watched;
  if (!any) fail("There is no agreement to watch");
  await tell(any, {
    kind: "trial",
    stage: today,
    title: "Trial: this is how an alert arrives",
    body: "Nothing happened to any forest. This message only checks that the alerts of Canopée reach you. Real ones say where the money is, what is missing, and until when. You can close it.",
  });
}

/** One issue for each trouble of each agreement, and a comment when there is something new. */
async function tell({ agreement: id, contract }, { kind, stage, title, body }) {
  const page = PAGE && `[See this forest](${new URL(`#fund/${id}`, PAGE)}) · `;
  const record = `https://stellar.expert/explorer/testnet/contract/${contract}`;
  const proof = contract ? `[public record](${record}) · ` : "";
  const text = `${body}\n\n---\n${page || ""}${proof}play money, on a test network`;
  const same = known.find((issue) => issue.id === id && issue.kind === kind);
  // Someone who closed the issue by hand knows this already, and does not want it again every day.
  if (same && !isNews(stage, same.stage)) return console.log(`Already said: ${title}`);
  console.log(`${same ? "News" : "New"}: ${title}\n\n${text}\n`);
  if (!send) return;
  const marked = `${text}\n${markOf(id, kind, stage)}`;
  if (!same) return github("issues", { title, body: marked, labels: [LABEL] });
  await github(`issues/${same.number}/comments`, { body: text });
  await github(`issues/${same.number}`, { title, body: marked, state: "open" }, "PATCH");
}

/** A suspicion only comes back when it grows. */
function isNews(stage, before) {
  const [now, then] = [stage, before].map((text) => /^suspected (\d+)$/.exec(text)?.[1]);
  return now && then ? Number(now) > Number(then) : stage !== before;
}

async function close(result, { number, id, kind, state, text }) {
  const isOpen = state === "open";
  if (isOpen) {
    const body = endingOf(result, kind);
    console.log(`Closed: issue ${number}. ${body}`);
    await github(`issues/${number}/comments`, { body });
  }
  // The same trouble can come back one day: it will then be a new issue.
  const body = text.replace(MARK, markOf(id, kind, OVER));
  await github(`issues/${number}`, { body, state: "closed" }, "PATCH");
}

/** What an issue is about, hidden at its end. */
function markOf(id, kind, stage) {
  return `<!-- canopee ${id} ${kind} ${stage} -->`;
}

/** The latest issues that this command made, except those of the troubles that are over. */
async function knownIssues() {
  const query = new URLSearchParams({ state: "all", labels: LABEL, per_page: "100" });
  const issues = await github(`issues?${query}`);
  return issues.flatMap(({ number, state, body: text, ...issue }) => {
    // Anyone can open an issue in a public repository, and copy the mark.
    const isOurs = issue.user?.type === "Bot" || TEAM.includes(issue.author_association);
    const [, id, kind, stage] = (isOurs && MARK.exec(text)) || [];
    return id && stage !== OVER ? [{ number, state, text, id, kind, stage }] : [];
  });
}

async function github(path, body, method = body ? "POST" : "GET") {
  const answer = await fetch(`${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/${path}`, {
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
