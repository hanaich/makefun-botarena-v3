// BotArena UI — Arena · Replay · Roster · Leaderboard · Analytics ·
// Versions · Builder · Developer. Every screen is driven by the real duel
// engine (12-bot league, playoff, heatmap, custom-bot tests); no mock data.
import { runDuel, START_CAPACITY } from "./duel-engine.js";
import { BUILTIN_BOTS, VERSIONED_BOTS, ROSTER_GROUPS, botById, BOT_INTERFACE_DOC } from "./bots.js";
import { hashDuelLog, exportDuelLogJson, importDuelLogJson, explainRowForBot,
  rowAtStep, ordersWonByStep, turningPoint } from "./replay-log.js";
import { runRoundRobinLeague } from "./leaderboard.js";
import { compareBotVersions } from "./version-compare.js";
import { winRateMatrix, bidDistribution, duelCurves, runPlayoff,
  CUSTOM_BOT_DEFAULTS, makeCustomBot, exportCustomBotJson, importCustomBotJson,
  testCustomBot } from "./analytics.js";
import { runHeadToHeadSweep, bidScatterPoints, whatIfBidOutcome,
  cheapestWinningBid, runGauntlet, printableDuelReport } from "./sweep-scatter.js";
import { runVersionAbDuel, capacityLedgerAtStep, hashChainForDuel,
  verifyHashChain } from "./ab-ledger.js";

const params = new URLSearchParams(location.search);
const shot = params.get("shot") || "";
const state = {
  screen: ["replay", "leaderboard", "versions", "roster", "analytics", "builder", "developer"]
    .includes(shot) ? shot : "arena",
  botX: params.get("a") || "sprint",
  botY: params.get("b") || "taktik-v2",
  seed: params.get("seed") || "arena-42",
  step: Number(params.get("step") || (shot === "replay" ? 41 : 17)),
  playing: false, timer: null,
  verX: "taktik", verY: "taktik-v2",
  importNote: "", builderNote: "",
  custom: { ...CUSTOM_BOT_DEFAULTS },
  analyticsBot: "falke",
  whatIfBid: null, // null = start from the losing bid on the revealed order
};
let duel = runDuel(botById(state.botX), botById(state.botY), state.seed);
let leagueCache = null;
const league = () => (leagueCache ??= runRoundRobinLeague(BUILTIN_BOTS));
const app = document.getElementById("app");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const resolveBot = (id) => id === "custom" ? makeCustomBot(state.custom) : botById(id);
const botName = (id) => { const b = resolveBot(id); return b.name + " " + b.version; };
const formHtml = (f) => `<span class="form">${[...f].map((c) => `<span class="${c}">${c}</span>`).join("")}</span>`;

function header() {
  const tabs = [["arena", "⚔ Arena"], ["replay", "↺ Replay"], ["roster", "🤖 Roster 12"],
    ["leaderboard", "🏆 League"], ["analytics", "📊 Analytics"], ["versions", "⇄ Versions"],
    ["builder", "🛠 Builder"], ["developer", "</> Developer"]];
  return `<header><div><div class="logo"><b>BOT</b><span>ARENA</span></div>
    <div class="tag">12-bot sealed-bid duel arena · A/B version duels · capacity ledger + hash-chain replay · league + playoff · what-if bid lab</div></div>
    <nav>${tabs.map(([id, label]) => `<button data-screen="${id}" class="${state.screen === id ? "on" : ""}">${label}</button>`).join("")}</nav></header>
  <div class="rules">30 orders · size 1–5 · ceiling 8–28 · <b>cost 3/unit</b> · <b>24 capacity</b> each ·
    <i>lowest valid bid wins</i> · equal → <b>Seat A priority</b> · no valid bid → nobody · <b>twice, seats swapped</b></div>`;
}
function seedBar() {
  const opts = (sel) => BUILTIN_BOTS.map((b) =>
    `<option value="${b.id}" ${b.id === sel ? "selected" : ""}>${b.name} ${b.version}</option>`).join("");
  return `<div class="seedbar"><label>Bot X <select id="botX">${opts(state.botX)}</select></label>
    <label>Bot Y <select id="botY">${opts(state.botY)}</select></label>
    <label>Seed <input type="text" id="seed" value="${esc(state.seed)}" size="12"></label>
    <button class="btn primary" id="newDuel">▶ New duel</button>
    <div class="hashbox"><div class="lab">SEED · DUEL-LOG HASH</div>
    <div><span class="seedbig">${esc(state.seed)}</span> <span class="val">#${hashDuelLog(duel).slice(0, 13)}</span></div></div></div>`;
}
function snapshot(step) {
  const rows = duel.rows;
  if (step <= 0) return { row: null, playing: 1, capX: 24, capY: 24, scoreX: 0, scoreY: 0 };
  const row = rows[Math.min(step, 60) - 1];
  const xIsA = row.seatA === duel.botX;
  return {
    row, playing: row.playing,
    capX: xIsA ? row.capA : row.capB, capY: xIsA ? row.capB : row.capA,
    scoreX: (row.playing === 2 ? duel.playing1.scoreA : 0) + (xIsA ? row.scoreA : row.scoreB),
    scoreY: (row.playing === 2 ? duel.playing1.scoreB : 0) + (xIsA ? row.scoreB : row.scoreA),
  };
}
function botPanel(botId, seatLabel, score, cap, bidHtml, isWinner, wonCount) {
  const b = resolveBot(botId);
  return `<div class="bot ${isWinner ? "win" : ""}">
    <div class="seat">${seatLabel} · ${b.style}</div>
    <div class="botname" style="color:${b.color}">${b.name} <span class="botver">${b.version}</span></div>
    <div class="score">${score}<small> pts total</small><span class="wonbadge">🏆 ${wonCount} orders won</span></div>
    <div class="caplab">CAPACITY <b class="capnum">${cap} / ${START_CAPACITY}</b> left · ${START_CAPACITY - cap} spent</div>
    <div class="capbar"><div class="capfill" style="width:${(cap / START_CAPACITY) * 100}%"></div></div>
    <div class="bid">${bidHtml}</div>
    <div class="caplab blurb">${esc(b.blurb)}</div></div>`;
}
function bidHtml(row, side) {
  if (!row) return `<span class="sealed">🔒 sealed bid…</span>`;
  const bid = side === "A" ? row.bidA : row.bidB;
  const valid = side === "A" ? row.validA : row.validB;
  const reason = side === "A" ? row.reasonA : row.reasonB;
  if (bid === null) return `PASS <span class="invalid">(${esc(reason)})</span>`;
  return `SEALED BID <b class="bidnum">${bid}</b> ${valid ? "✓ valid" : `<span class="invalid">✗ ${esc(reason)}</span>`}`;
}
function orderStrip(step) {
  const playing = step > 30 ? 2 : 1;
  let cells = "";
  for (let i = 1; i <= 30; i++) {
    const row = duel.rows[(playing - 1) * 30 + i - 1];
    const revealed = (playing - 1) * 30 + i <= step;
    const cls = !revealed ? "" : row.winner === duel.botX ? "wx" : row.winner === duel.botY ? "wy" : "wn";
    const cur = (playing - 1) * 30 + i === step ? " cur" : "";
    cells += `<div class="${cls}${cur}">${i}</div>`;
  }
  return `<div class="strip">${cells}</div>
    <div class="caplab">Playing ${playing} of 2 — gold = ${esc(botName(duel.botX))} won · teal = ${esc(botName(duel.botY))} won · grey = nobody / not yet revealed</div>`;
}
function duelView(step, controlsHtml) {
  const s = snapshot(step);
  const row = s.row;
  const seatAId = row ? row.seatA : duel.botX;
  const seatBId = row ? row.seatB : duel.botY;
  const scoreOf = (id) => id === duel.botX ? s.scoreX : s.scoreY;
  const capOf = (id) => id === duel.botX ? s.capX : s.capY;
  const won = ordersWonByStep(duel, step);
  const wonOf = (id) => id === duel.botX ? won.x : won.y;
  const order = row || duel.orders[0];
  const verdict = !row ? "Bids are sealed. Reveal order 1 →"
    : row.winner ? `🏆 ${esc(botName(row.winner))} wins order ${row.index} <span class="plus">+${row.profit} pts</span><br><small>${esc(row.why)}</small>`
    : `∅ Nobody takes order ${row.index}<br><small>${esc(row.why)}</small>`;
  const finalLine = step >= 60
    ? `<div class="why">DUEL RESULT — ${esc(botName(duel.botX))} ${duel.totalX} : ${duel.totalY} ${esc(botName(duel.botY))} · ${duel.winner ? "🏆 " + esc(botName(duel.winner)) + " wins the duel" : "🤝 draw"}</div>` : "";
  return `<div class="duel">
    ${botPanel(seatAId, "SEAT A · tie priority", scoreOf(seatAId), capOf(seatAId), bidHtml(row, "A"), row && row.winner === seatAId, wonOf(seatAId))}
    <div class="order"><div class="ono">PLAYING ${s.playing}/2 · ORDER ${order.index} / 30</div>
      <div class="big">📦 × ${order.size}</div>
      <div class="nums"><div>SIZE<b>${order.size}</b></div><div>CEILING<b>${order.ceiling}</b></div><div>COST 3×${order.size}<b>${order.cost}</b></div><div>HEADROOM<b>${order.ceiling - order.cost}</b></div></div>
      <div class="verdict">${verdict}</div></div>
    ${botPanel(seatBId, "SEAT B", scoreOf(seatBId), capOf(seatBId), bidHtml(row, "B"), row && row.winner === seatBId, wonOf(seatBId))}
  </div>${orderStrip(step)}${controlsHtml}${finalLine}`;
}
function controls() {
  return `<div class="controls">
    <button class="btn" id="back">⏮ Back</button>
    <button class="btn primary" id="playPause">${state.playing ? "⏸ Pause" : "▶ Play"}</button>
    <button class="btn" id="stepFwd">Step ⏭</button>
    <button class="btn" id="restart">↺ Restart</button>
    <span class="playing">Revealed <b>${state.step} / 60</b> orders (30 × 2 playings)</span>
    <span class="sp"></span>
    <button class="btn" id="toReplay">Open in Replay ↺</button></div>`;
}
function standingsChips() {
  const top = league().rows.slice(0, 5);
  return `<div class="chips"><span class="chip">🏆 LEAGUE TOP 5 · ${league().fixtures.length} duels</span>
    ${top.map((r) => `<span class="chip"><b>${r.rank}.</b> <span style="color:${r.bot.color}">${r.bot.name} ${r.bot.version}</span>
      ${r.points}pts <span class="rt">★${r.rating}</span></span>`).join("")}</div>`;
}
function whatIfStrip() {
  const row = rowAtStep(duel, Math.max(1, state.step));
  if (!row) return "";
  // Re-bid the revealed order from the losing seat (or Seat B if nobody won).
  const seat = row.winnerSeat === "A" ? "B" : "A";
  const myId = seat === "A" ? row.seatA : row.seatB;
  const rivalBid = seat === "A" ? row.bidB : row.bidA;
  const myCapBefore = (seat === "A" ? row.capA : row.capB) +
    (row.winnerSeat === seat ? row.size : 0);
  const rivalCap = seat === "A" ? row.capB : row.capA;
  const cheapest = cheapestWinningBid(row, seat, rivalBid, Math.max(myCapBefore, row.size));
  const startBid = state.whatIfBid ?? (cheapest ? cheapest.bid : row.ceiling);
  const outcome = whatIfBidOutcome(row, seat, startBid, rivalBid,
    Math.max(myCapBefore, row.size), rivalCap);
  const sweep = runHeadToHeadSweep(resolveBot(duel.botX), resolveBot(duel.botY), 20);
  return `<div class="whatif"><span class="lab">🧪 WHAT-IF BID LAB</span>
    <span>${esc(botName(myId))} (Seat ${seat}) re-bids order ${row.index}:</span>
    <input type="range" id="whatIf" min="${row.cost}" max="${row.ceiling + 2}" step="1" value="${startBid}">
    <b class="wbid">${startBid}</b>
    <span class="${outcome.iWin ? "pos" : "neg"}"><b>${esc(outcome.label)}</b></span>
    ${cheapest ? `<span class="caplab">best winning bid ${cheapest.bid} (+${cheapest.profit})</span>` : ""}
    <span class="sweepchip">⚔ 20-SEED SWEEP ${esc(botName(duel.botX))} ${sweep.winsX}W ${sweep.draws}D ${sweep.winsY}W ${esc(botName(duel.botY))} · avg ${sweep.avgX.toFixed(0)}:${sweep.avgY.toFixed(0)}</span></div>`;
}
function arenaScreen() {
  return `<section class="screen on">${seedBar()}${duelView(state.step, controls())}${whatIfStrip()}${standingsChips()}</section>`;
}
function sparkline() {
  const c = duelCurves(duel);
  const pts = (arr, max) => arr.map((v, i) =>
    `${(i / (arr.length - 1)) * 560},${46 - (v / max) * 40}`).join(" ");
  const maxScore = Math.max(...c.scoreX, ...c.scoreY, 1);
  const xAt = (state.step / 60) * 560;
  return `<svg width="580" height="52" viewBox="0 0 580 52" role="img" aria-label="score and capacity curves">
    <polyline points="${pts(c.scoreX, maxScore)}" fill="none" stroke="#ffb020" stroke-width="3"/>
    <polyline points="${pts(c.scoreY, maxScore)}" fill="none" stroke="#38e1c6" stroke-width="3"/>
    <polyline points="${pts(c.capX, 24)}" fill="none" stroke="#ffb020" stroke-width="1.5" stroke-dasharray="5 4" opacity="0.7"/>
    <polyline points="${pts(c.capY, 24)}" fill="none" stroke="#38e1c6" stroke-width="1.5" stroke-dasharray="5 4" opacity="0.7"/>
    <line x1="${xAt}" y1="2" x2="${xAt}" y2="50" stroke="#ffffff" stroke-width="2"/></svg>
    <div class="caplab">score curves (solid) + capacity left (dashed) · gold ${esc(botName(duel.botX))} · teal ${esc(botName(duel.botY))} · white line = scrubber position</div>`;
}
function ledgerHtml() {
  const ledger = capacityLedgerAtStep(duel, Math.max(1, state.step), 3);
  const chain = hashChainForDuel(duel);
  const check = verifyHashChain(duel, chain.links);
  const stepHash = chain.links[Math.max(1, state.step) - 1].hash.slice(0, 10);
  const lines = ledger.entries.map((e) =>
    `<div>P${e.playing} #${e.index} 📦${e.size} · A ${esc(botName(e.seatA))} bid ${e.bidA ?? "pass"} cap ${e.capABefore}→${e.capAAfter} · B ${esc(botName(e.seatB))} bid ${e.bidB ?? "pass"} cap ${e.capBBefore}→${e.capBAfter} · ${e.winner ? esc(botName(e.winner)) + " +" + e.profit : "nobody"} ${e.auditOk ? "✓" : "✗"}</div>`).join("");
  return `<div class="caplab">🧾 CAPACITY LEDGER — last ${ledger.entries.length} orders, audited unit by unit (only the winner's capacity drops, by order size) · ${ledger.allAuditOk ? "✓ all " + ledger.total + " steps audit-clean" : "✗ audit break"}</div>
    <div class="ledgerlines">${lines}</div>
    <div class="caplab">⛓ HASH CHAIN step ${Math.max(1, state.step)}/60 #${stepHash}… · head #${chain.head.slice(0, 10)}… · <span class="verify">${check.ok ? "✓ " + check.stepsChecked + "/60 links verified — one edited bid breaks every later link" : "✗ chain broken at step " + check.firstBrokenStep}</span></div>`;
}
function replayScreen() {
  const row = rowAtStep(duel, Math.max(1, state.step));
  const tp = turningPoint(duel);
  // Determinism proof, live: re-run the whole duel from the seed and compare.
  const rerun = runDuel(resolveBot(duel.botX), resolveBot(duel.botY), state.seed);
  const verified = hashDuelLog(rerun) === hashDuelLog(duel) &&
    exportDuelLogJson(rerun) === exportDuelLogJson(duel);
  return `<section class="screen on compact">
    <div class="replayhead"><div class="replayrow">
      <div><div class="lab">REPLAY · SEED</div><div class="seed52">${esc(state.seed)}</div></div>
      <div><div class="lab">DUEL-LOG HASH · same seed + same bots = same log, byte for byte</div>
      <div class="hash52">#${hashDuelLog(duel)}</div></div></div>
      <div class="sub">${esc(botName(duel.botX))} vs ${esc(botName(duel.botY))} · final ${duel.totalX} : ${duel.totalY} · ${duel.winner ? esc(botName(duel.winner)) + " won" : "draw"} · turning point: playing ${tp.playing} order ${tp.index} (+${tp.profit})
      <span class="verify">${verified ? "✓ RE-RUN VERIFIED — same seed, byte-identical log" : "✗ hash mismatch"}</span></div></div>
    ${duelView(state.step, controls())}
    <div class="scrub"><span class="pos">⏩ Scrub 0–60</span>
      <input type="range" id="scrubber" min="0" max="60" step="1" value="${state.step}">
      <span class="pos">${state.step} / 60</span></div>
    <div class="replayfoot"><div><div class="why">Why: ${esc(explainRowForBot(row, duel.botX))}</div>
    ${sparkline()}</div>
    <div class="ledger">${ledgerHtml()}</div></div></section>`;
}
function rosterScreen() {
  const rows = new Map(league().rows.map((r) => [r.bot.id, r]));
  const card = (id) => {
    const b = botById(id), r = rows.get(id);
    return `<div class="card" style="border-top:8px solid ${b.color}">
      <div class="sty">#${r.rank} · ${b.style}</div>
      <div class="nm" style="color:${b.color}">${b.name} <span class="botver">${b.version}</span></div>
      <div class="rt">★ ${r.rating}</div>
      <div class="bl">${esc(b.blurb)}</div>
      <div class="rec">${r.wins}W ${r.draws}D ${r.losses}L · ${r.points} pts · avg ${r.avgScore.toFixed(1)}<br>form ${formHtml(r.form)}</div></div>`;
  };
  return `<section class="screen on"><h2>🤖 Roster — 12 deterministic archetypes</h2>
    <p class="sub">Every rating, record and form line is computed from the season league (${league().fixtures.length} real duels).
    Pick any two in the Arena; add your own in the Builder.</p>
    ${ROSTER_GROUPS.map((g) => `<div class="group">${g.label}</div>
      <div class="roster">${g.ids.map(card).join("")}</div>`).join("")}</section>`;
}
function leaderboardScreen() {
  const lg = league();
  const rows = lg.rows.map((r) => `<tr class="${r.rank === 1 ? "champ" : r.playoff ? "playoff" : ""}">
    <td>${r.rank}. <span class="dot" style="background:${r.bot.color}"></span><b>${r.bot.name} ${r.bot.version}</b>
      <span class="caplab">${r.bot.style}</span>${r.playoff ? " <b style=\"color:var(--teal)\">· PLAYOFF</b>" : ""}</td>
    <td>${r.played}</td><td>${r.wins}</td><td>${r.draws}</td><td>${r.losses}</td>
    <td><b>${r.points}</b></td><td>★${r.rating}</td><td>${r.avgScore.toFixed(1)}</td>
    <td>${r.diff >= 0 ? "+" : ""}${r.diff}</td><td>${formHtml(r.form)}</td></tr>`).join("");
  const top4 = lg.rows.slice(0, 4).map((r) => r.bot);
  const po = runPlayoff(top4);
  const match = (label, d, cls = "") => `<div class="match ${cls}"><div class="caplab">${label} · seed ${d.seed}</div>
    ${esc(botName(d.botX))} <span class="sc">${d.totalX}</span><br>${esc(botName(d.botY))} <span class="sc">${d.totalY}</span>
    <div class="caplab">${d.winner ? "🏆 " + esc(botName(d.winner)) + " advances" : "🤝 draw — higher seed advances"}</div></div>`;
  return `<section class="screen on leaguefit"><h2>🏆 Season league — 12-bot round-robin + playoff</h2>
    <p class="sub">Each pair, both seat orders · seeds ${lg.seeds.join(", ")} · ${lg.fixtures.length} duels by the real engine ·
    league points 3 / win, 1 / draw · ★ = Elo rating · top 4 = playoff places</p>
    <table class="tight"><tr><th>Bot</th><th>Played</th><th>W</th><th>D</th><th>L</th><th>League pts</th><th>Rating</th><th>Avg score</th><th>Diff</th><th>Form</th></tr>${rows}</table>
    <div class="group">🏆 Playoff bracket — semifinals 1v4 · 2v3, then the final</div>
    <div class="bracket">${match("SEMIFINAL 1", po.semi1)}${match("SEMIFINAL 2", po.semi2)}
      ${match("🏆 FINAL — champion: " + botName(po.champion.id), po.final, "final")}</div></section>`;
}
function analyticsScreen() {
  const lg = league();
  const order = lg.rows.map((r) => r.bot);
  const matrix = winRateMatrix(BUILTIN_BOTS, lg.fixtures);
  const cls = (pct) => pct === null ? "" : pct >= 75 ? "h90" : pct >= 55 ? "h70" : pct >= 45 ? "h50" : pct >= 25 ? "h30" : "h10";
  const heat = `<table class="heat"><tr><th>win% vs →</th>${order.map((b) =>
    `<th style="color:${b.color}">${b.name.slice(0, 4)}</th>`).join("")}</tr>
    ${order.map((a) => `<tr><td><b style="color:${a.color}">${a.name} ${a.version}</b></td>
      ${order.map((b) => { const c = matrix[a.id][b.id];
        return `<td class="${cls(c.pct)}">${c.pct === null ? "—" : c.pct}</td>`; }).join("")}</tr>`).join("")}</table>`;
  const bot = botById(state.analyticsBot);
  const dist = bidDistribution(bot, BUILTIN_BOTS);
  const maxBucket = Math.max(...dist.buckets, 1);
  const bars = `<div class="bars">${dist.buckets.map((n, i) =>
    `<div class="bar"><div>${n}</div><div class="col" style="height:${Math.max(4, (n / maxBucket) * 120)}px"></div>
     <div class="lab">margin ${dist.labels[i]}</div></div>`).join("")}</div>`;
  const opts = BUILTIN_BOTS.map((b) =>
    `<option value="${b.id}" ${b.id === state.analyticsBot ? "selected" : ""}>${b.name} ${b.version}</option>`).join("");
  return `<section class="screen on"><h2>📊 Analytics — matchups & bidding fingerprints</h2>
    <p class="sub">Head-to-head win % from all ${lg.fixtures.length} league duels (rows ordered by league rank).
    Green = favourable matchup, red = bogey opponent.</p>${heat}
    <div class="grid2" style="margin-top:14px"><div>
      <label style="font-weight:900;color:var(--mut)">Bid fingerprint <select id="analyticsBot">${opts}</select></label>
      ${bars}<p class="sub">${bot.name} ${bot.version}: ${dist.bids} bids, ${dist.passes} passes,
      ${dist.wins} orders won across ${dist.orders} orders vs the roster (3 seeds each).</p></div>
    <div><div class="group" style="margin-top:0">How to read this</div>
      <p class="sub">A volume bot (Sprint/Blitz) piles up margin +1 bids; a miser (Geiz) barely bids but asks
      +11 or more; snipers (Falke) cluster at +2–3 on dense orders only. The heatmap shows why no single
      archetype dominates: every style has a counter in the roster — check the red cells in the champion's row.</p>
      <p class="sub">All numbers recompute from the engine on load — change a bot in
      <b>game/src/bots.js</b>, reload, and the matrix, ratings and fingerprints move.</p>
      <p class="sub">🥊 Gauntlet — ${bot.name} ${bot.version} vs the whole roster, 3 seeds each:
      <b>${runGauntlet(bot, BUILTIN_BOTS).wins}W ${runGauntlet(bot, BUILTIN_BOTS).draws}D ${runGauntlet(bot, BUILTIN_BOTS).losses}L</b>,
      best unbeaten streak ${runGauntlet(bot, BUILTIN_BOTS).bestStreak} duels.</p>
      <button class="btn" id="printReport">🖨 Print duel report (seed ${esc(state.seed)})</button></div></div></section>`;
}
function versionsScreen() {
  const opps = [botById("sprint"), botById("marge"), botById("zufall-fix")];
  const cmp = compareBotVersions(botById(state.verX), botById(state.verY), opps);
  const opts = (sel) => VERSIONED_BOTS.map((b) =>
    `<option value="${b.id}" ${b.id === sel ? "selected" : ""}>${b.name} ${b.version}</option>`).join("");
  const maxScore = Math.max(...cmp.perOpponent.flatMap((p) => [p.scoreX, p.scoreY]), 1);
  const per = cmp.perOpponent.map((p) => `<tr><td><span class="dot" style="background:${p.opponent.color}"></span><b>${p.opponent.name} ${p.opponent.version}</b></td>
    <td>${p.scoreX}</td><td>${p.scoreY}</td><td class="${p.diff >= 0 ? "pos" : "neg"}"><b>${p.diff >= 0 ? "+" : ""}${p.diff}</b></td></tr>
    <tr><td colspan="4" style="padding:4px 14px">
      <div style="background:#2a3760;border-radius:6px;height:12px;width:${(p.scoreX / maxScore) * 100}%"></div>
      <div style="background:var(--teal);border-radius:6px;height:12px;margin-top:3px;width:${(p.scoreY / maxScore) * 100}%"></div></td></tr>`).join("");
  const sweepXY = runHeadToHeadSweep(botById(state.verX), botById(state.verY), 20, "ver-sweep");
  const scatter = bidScatterPoints(botById(state.verY), BUILTIN_BOTS);
  const dots = scatter.points.map((p) => {
    const cx = 18 + (p.headroom / 25) * 250, cy = 82 - (Math.min(p.margin, 24) / 24) * 70;
    return `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="3.5" fill="${p.won ? "#9be15d" : "#ff5d5d"}" opacity="0.75"/>`;
  }).join("");
  const scatterSvg = `<svg width="290" height="96" viewBox="0 0 290 96" role="img" aria-label="bid scatter">
    <rect x="14" y="6" width="262" height="78" fill="#0a0f20" stroke="#2a3760" rx="8"/>${dots}
    <text x="18" y="95" fill="#9fb0d8" font-size="11" font-weight="800">headroom on offer →</text>
    <text x="232" y="18" fill="#9be15d" font-size="11" font-weight="800">● won</text>
    <text x="232" y="32" fill="#ff5d5d" font-size="11" font-weight="800">● lost</text></svg>`;
  const changed = cmp.changedOrders.slice(0, 3).map((c) => `<tr>
    <td>${esc(botName(c.opponent))} · ${c.seed} · P${c.playing} #${c.index}</td>
    <td>📦${c.size} ceil ${c.ceiling} cost ${c.cost}</td>
    <td>${c.xBid ?? "pass"} → ${c.xResult} ${c.xProfit ? "+" + c.xProfit : ""}</td>
    <td>${c.yBid ?? "pass"} → ${c.yResult} ${c.yProfit ? "+" + c.yProfit : ""}</td>
    <td class="${c.delta >= 0 ? "pos" : "neg"}"><b>${c.delta >= 0 ? "+" : ""}${c.delta}</b></td></tr>`).join("");
  return `<section class="screen on"><h2>⇄ Version comparison — identical tasks</h2>
    <p class="sub">X and Y face the <b>same 3 opponents, same 5 seeds</b> (${cmp.fixtures} duels each) — only the version changes. <b>${esc(cmp.verdict)}:</b> ${cmp.gainedCount} gained (+${cmp.gainedPts}), ${cmp.lostCount} lost (${cmp.lostPts}).</p>
    <div class="seedbar"><label>Version X <select id="verX">${opts(state.verX)}</select></label>
      <label>Version Y <select id="verY">${opts(state.verY)}</select></label>
      <div class="hashbox"><div class="lab">TOTAL X → Y · DIFFERENCE</div>
      <div class="diffbig">${cmp.totalX} → ${cmp.totalY} <span class="${cmp.diff >= 0 ? "pos" : "neg"}">${cmp.diff >= 0 ? "+" : ""}${cmp.diff}</span></div></div></div>
    <div class="grid2"><div><table><tr><th>Opponent</th><th>X score</th><th>Y score</th><th>Diff</th></tr>${per}
      <tr><td><b>Duels won</b></td><td>${cmp.winsX}W ${cmp.drawsX}D</td><td>${cmp.winsY}W ${cmp.drawsY}D</td><td></td></tr></table>
      <div class="scatterbox">
      <div class="sweepchip">⚔ HEAD-TO-HEAD SWEEP 20 seeds: ${esc(botName(state.verX))} ${sweepXY.winsX}W ${sweepXY.draws}D ${sweepXY.winsY}W ${esc(botName(state.verY))} · avg ${sweepXY.avgX.toFixed(0)}:${sweepXY.avgY.toFixed(0)}</div>
      <div class="caplab" style="margin-top:7px">Developer: bid(view) -&gt; integer | null · valid: cost &lt; bid ≤ ceiling, capacity ≥ size · Developer tab</div></div></div>
    <div><div class="caplab" style="margin-bottom:6px">ORDERS WHERE THE RESULT CHANGED (${cmp.changedOrders.length} total, biggest first)</div>
      <div class="scrollbox"><table><tr><th>Fixture · order</th><th>Order</th><th>X</th><th>Y</th><th>Δ</th></tr>${changed}</table></div>
      <div class="scatterbox"><div class="caplab">BID SCATTER — ${esc(botName(state.verY))} asks (margin ↑) vs headroom · ${scatter.won}/${scatter.bids} bids won (${scatter.winRate}%) · avg winning margin +${scatter.avgMarginWon.toFixed(1)}</div>
      ${scatterSvg}</div></div></div>${abDuelHtml()}</section>`;
}
function abDuelHtml() {
  const ab = runVersionAbDuel(botById(state.verX), botById(state.verY), 10);
  const seedCells = ab.rows.map((r) =>
    `<span class="chip">${r.seed} ${r.totalX}:${r.totalY} <b class="${r.delta >= 0 ? "pos" : "neg"}">${r.delta >= 0 ? "+" : ""}${r.delta}</b></span>`).join("");
  return `<div class="abbox"><div class="caplab">⚔ A/B VERSION DUEL — ${esc(botName(state.verX))} vs ${esc(botName(state.verY))} head-to-head, identical order streams, 10 seeds × 60 orders (seats swapped every duel)</div>
    <div class="abgrid"><span class="diffbig">${ab.totalX} → ${ab.totalY} <span class="${ab.delta >= 0 ? "pos" : "neg"}">${ab.delta >= 0 ? "+" : ""}${ab.delta}</span></span>
    <span>duels <b>${ab.winsX}W ${ab.draws}D ${ab.winsY}W</b> · orders won <b>${ab.ordersX} : ${ab.ordersY}</b> (${ab.ordersNobody} nobody)</span>
    <span>capacity spent <b>${ab.capSpentX} : ${ab.capSpentY}</b> · pts/capacity <b>${ab.effX.toFixed(2)} → ${ab.effY.toFixed(2)}</b></span>
    <span>avg margin <b>+${ab.avgMarginX.toFixed(1)} → +${ab.avgMarginY.toFixed(1)}</b></span></div>
    <div class="chips">${seedCells}</div>
    <div class="caplab">${esc(ab.verdict)} — same streams, so the delta is the version change alone.</div></div>`;
}
function builderScreen() {
  const p = state.custom;
  const bot = makeCustomBot(p);
  const test = testCustomBot(bot, BUILTIN_BOTS);
  const champ = league().rows[0];
  const slider = (id, label, min, max, step, val, fmt) =>
    `<div class="sliderrow"><label>${label}</label>
     <input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${val}">
     <output>${fmt}</output></div>`;
  const per = test.perOpponent.map((r) =>
    `<tr><td><span class="dot" style="background:${r.opponent.color}"></span><b>${r.opponent.name} ${r.opponent.version}</b></td>
     <td>${r.wins}W ${r.draws}D ${r.losses}L</td><td>${r.score}</td></tr>`).join("");
  return `<section class="screen on"><h2>🛠 Custom bot builder — tune, test, export</h2>
    <p class="sub">Parameters become a real <b>bid(view)</b> bot, tested live against all 12 roster bots
    (${test.duels} duels, 3 seeds each). Export the JSON, share it, import it back — same parameters, same bot.</p>
    <div class="grid2"><div>
      <div class="sliderrow"><label>Bot name</label>
        <input type="text" id="cbName" value="${esc(p.name)}" size="16"></div>
      ${slider("cbMargin", "Margin (% of headroom)", 2, 95, 1, Math.round(p.marginFrac * 100), Math.round(p.marginFrac * 100) + "%")}
      ${slider("cbMinHead", "Min headroom to bid", 1, 15, 1, p.minHeadroom, p.minHeadroom)}
      ${slider("cbMaxSize", "Max order size", 1, 5, 1, p.maxSize, p.maxSize)}
      ${slider("cbSnipe", "Snipe density (0 = off)", 0, 6, 0.2, p.snipePerUnit, p.snipePerUnit ? p.snipePerUnit + "/unit" : "off")}
      <div class="sliderrow"><label>Endgame dump (last 3 orders)</label>
        <button class="btn ${p.endgameDump ? "primary" : ""}" id="cbDump">${p.endgameDump ? "ON" : "OFF"}</button></div>
      <div class="caplab">CUSTOM BOT JSON — EXPORT / IMPORT</div>
      <textarea id="cbJson">${esc(exportCustomBotJson(p))}</textarea>
      <div class="controls"><button class="btn primary" id="cbImport">Import JSON</button>
      <button class="btn" id="cbDuel">⚔ Duel the champion (${champ.bot.name} ${champ.bot.version})</button>
      <span class="playing">${esc(state.builderNote)}</span></div></div>
    <div><div class="caplab">LIVE TEST vs THE 12-BOT ROSTER</div>
      <div class="bigstat">${test.wins}W ${test.draws}D ${test.losses}L
        <span class="pos">avg ${test.avgScore.toFixed(1)}</span></div>
      <p class="sub">League champion ${champ.bot.name} ${champ.bot.version} averages ${champ.avgScore.toFixed(1)} per duel —
      ${test.avgScore >= champ.avgScore ? "your bot is at championship pace 🏆" : "keep tuning to reach championship pace"}.</p>
      <div class="scrollbox" style="max-height:380px"><table class="tight">
        <tr><th>Opponent</th><th>Record (3 duels)</th><th>Score</th></tr>${per}</table></div></div></div></section>`;
}
function developerScreen() {
  return `<section class="screen on"><h2>&lt;/&gt; Developer page</h2>
    <p class="sub">A bot is a JavaScript function that receives the visible state and returns a bid or pass. No network, no build step — add a bot in <b>game/src/bots.js</b> and it joins the roster, league, analytics and playoff automatically.</p>
    <div class="grid2"><div><pre>${esc(BOT_INTERFACE_DOC)}

export const myBot = {
  id: "my-bot", name: "MyBot", version: "v1", style: "CUSTOM",
  blurb: "Bids cost + half the headroom.",
  bid(view) {
    const { order, capacityLeft } = view;
    if (capacityLeft &lt; order.size) return null;
    const headroom = order.ceiling - order.cost;
    if (headroom &lt; 2) return null;
    return order.cost + Math.round(headroom / 2);
  },
};
// Or skip code: tune parameters in the Builder tab and
// export/import the bot as JSON (makeCustomBot in analytics.js).</pre></div>
    <div><div class="caplab">DUEL LOG — JSON EXPORT (seed ${esc(state.seed)}, hash #${hashDuelLog(duel)})</div>
      <textarea id="logBox" readonly>${esc(exportDuelLogJson(duel))}</textarea>
      <div class="controls"><button class="btn primary" id="downloadLog">⬇ Download log JSON</button>
      <button class="btn" id="copyLog">Copy</button>
      <button class="btn" id="printReport">🖨 Print duel report</button></div>
      <pre class="report">${esc(printableDuelReport(duel, hashDuelLog(duel), botName).split("\n").slice(0, 9).join("\n"))}
… (full 60-order report prints / downloads from the button)</pre>
      <div class="caplab" style="margin-top:14px">IMPORT A DUEL LOG — re-runs its seed and verifies byte-for-byte</div>
      <textarea id="importBox" placeholder="Paste a BotArena duel log JSON here…"></textarea>
      <div class="controls"><button class="btn primary" id="importLog">Import + verify</button>
      <span class="playing">${esc(state.importNote)}</span></div></div></div></section>`;
}
function render() {
  const screens = { arena: arenaScreen, replay: replayScreen, roster: rosterScreen,
    leaderboard: leaderboardScreen, analytics: analyticsScreen, versions: versionsScreen,
    builder: builderScreen, developer: developerScreen };
  app.innerHTML = header() + screens[state.screen]() +
    `<footer>BotArena v4 · offline static app · same seed + same bots = same duel log (#${hashDuelLog(duel)}), re-run + hash-chain verified · Seat A tie priority, fixed · 12 bots · A/B version duels · capacity ledger · league + playoff · sweep · scatter · what-if lab · builder · print report</footer>`;
  wire();
}
function stopTimer() { if (state.timer) clearInterval(state.timer); state.timer = null; state.playing = false; }
function wire() {
  app.querySelectorAll("[data-screen]").forEach((b) => b.onclick = () => { stopTimer(); state.screen = b.dataset.screen; render(); });
  const on = (id, fn) => { const el = document.getElementById(id); if (el) el.onclick = fn; };
  on("newDuel", () => {
    state.botX = document.getElementById("botX").value;
    state.botY = document.getElementById("botY").value;
    state.seed = document.getElementById("seed").value.trim() || "arena-42";
    duel = runDuel(botById(state.botX), botById(state.botY), state.seed);
    state.step = 0; stopTimer(); render();
  });
  on("stepFwd", () => { state.whatIfBid = null; state.step = Math.min(60, state.step + 1); render(); });
  on("back", () => { stopTimer(); state.whatIfBid = null; state.step = Math.max(0, state.step - 1); render(); });
  on("restart", () => { stopTimer(); state.step = 0; render(); });
  on("toReplay", () => { stopTimer(); state.screen = "replay"; render(); });
  on("playPause", () => {
    if (state.playing) { stopTimer(); render(); return; }
    if (state.step >= 60) state.step = 0;
    state.playing = true; render();
    state.timer = setInterval(() => {
      state.step = Math.min(60, state.step + 1);
      if (state.step >= 60) stopTimer();
      render();
    }, 650);
  });
  const scrub = document.getElementById("scrubber");
  if (scrub) scrub.oninput = () => { stopTimer(); state.step = Number(scrub.value); render(); };
  const whatIf = document.getElementById("whatIf");
  if (whatIf) whatIf.oninput = () => { state.whatIfBid = Number(whatIf.value); render(); };
  on("printReport", () => {
    const blob = new Blob([printableDuelReport(duel, hashDuelLog(duel), botName)],
      { type: "text/plain" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "botarena-report-" + state.seed + ".txt";
    a.click(); URL.revokeObjectURL(a.href);
    window.print();
  });
  const vx = document.getElementById("verX"), vy = document.getElementById("verY");
  if (vx) vx.onchange = () => { state.verX = vx.value; render(); };
  if (vy) vy.onchange = () => { state.verY = vy.value; render(); };
  const ab = document.getElementById("analyticsBot");
  if (ab) ab.onchange = () => { state.analyticsBot = ab.value; render(); };
  // Builder wiring: every control re-tests the custom bot live.
  const bindSlider = (id, apply) => {
    const el = document.getElementById(id);
    if (el) el.oninput = () => { apply(Number(el.value)); render(); };
  };
  bindSlider("cbMargin", (v) => { state.custom.marginFrac = v / 100; });
  bindSlider("cbMinHead", (v) => { state.custom.minHeadroom = v; });
  bindSlider("cbMaxSize", (v) => { state.custom.maxSize = v; });
  bindSlider("cbSnipe", (v) => { state.custom.snipePerUnit = v; });
  const nameEl = document.getElementById("cbName");
  if (nameEl) nameEl.onchange = () => { state.custom.name = nameEl.value.trim() || "MyBot"; render(); };
  on("cbDump", () => { state.custom.endgameDump = !state.custom.endgameDump; render(); });
  on("cbImport", () => {
    const res = importCustomBotJson(document.getElementById("cbJson").value);
    if (res.ok) { state.custom = res.params; state.builderNote = "Imported ✓ bot rebuilt from JSON"; }
    else state.builderNote = res.error;
    render();
  });
  on("cbDuel", () => {
    const champ = league().rows[0].bot;
    const mine = makeCustomBot(state.custom);
    duel = runDuel(mine, champ, state.seed);
    state.botX = "custom"; state.botY = champ.id; state.step = 60;
    state.builderNote = mine.name + " vs " + champ.name + ": " + duel.totalX + " : " + duel.totalY;
    render();
  });
  on("copyLog", () => { const t = document.getElementById("logBox"); t.select(); document.execCommand("copy"); });
  on("downloadLog", () => {
    const blob = new Blob([exportDuelLogJson(duel)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "botarena-duel-" + state.seed + ".json";
    a.click(); URL.revokeObjectURL(a.href);
  });
  on("importLog", () => {
    const res = importDuelLogJson(document.getElementById("importBox").value);
    if (res.ok) {
      duel = res.duel; state.seed = res.log.seed; state.botX = res.log.botX; state.botY = res.log.botY;
      state.step = 60; state.importNote = res.note + " Hash #" + res.hash;
    } else state.importNote = res.error;
    render();
  });
}
render();
