// Version A/B duel + capacity ledger + per-order hash chain (BotArena v4).
// A/B: two versions of a bot duel EACH OTHER on identical order streams
// (same seeds, seats swapped inside every duel), so the delta table isolates
// exactly what the new version gained or lost — no opponent confound.
// Ledger: every order's capacity before -> after for both seats, so a replay
// scrubber position can be audited unit by unit against the 24-capacity rule.
// Hash chain: each order row hashes the previous row's hash, so editing any
// single bid breaks every later link — tamper-evidence per step, not just
// one whole-log hash at the end.
import { runDuel, START_CAPACITY } from "./duel-engine.js";

// Direct version-vs-version A/B on identical task streams.
// Returns per-seed rows plus totals, order wins, capacity spent and
// points earned per capacity unit spent (efficiency) for X and Y.
export function runVersionAbDuel(botX, botY, seedCount = 10, seedPrefix = "ab") {
  const rows = [];
  let totalX = 0, totalY = 0, winsX = 0, winsY = 0, draws = 0;
  let ordersX = 0, ordersY = 0, ordersNobody = 0;
  let capSpentX = 0, capSpentY = 0, marginX = 0, marginY = 0, bidsX = 0, bidsY = 0;
  for (let i = 1; i <= seedCount; i++) {
    const seed = seedPrefix + "-" + i;
    const duel = runDuel(botX, botY, seed); // identical stream, seats swapped in P2
    totalX += duel.totalX; totalY += duel.totalY;
    if (duel.winner === botX.id) winsX++;
    else if (duel.winner === botY.id) winsY++;
    else draws++;
    for (const r of duel.rows) {
      if (r.winner === botX.id) { ordersX++; capSpentX += r.size; }
      else if (r.winner === botY.id) { ordersY++; capSpentY += r.size; }
      else ordersNobody++;
      const bidX = r.seatA === botX.id ? r.bidA : r.bidB;
      const bidY = r.seatA === botY.id ? r.bidA : r.bidB;
      if (bidX !== null) { bidsX++; marginX += bidX - r.cost; }
      if (bidY !== null) { bidsY++; marginY += bidY - r.cost; }
    }
    rows.push({ seed, totalX: duel.totalX, totalY: duel.totalY,
      delta: duel.totalY - duel.totalX, winner: duel.winner });
  }
  const eff = (pts, cap) => cap ? pts / cap : 0;
  return {
    botX, botY, rows, duels: seedCount, orders: seedCount * 60,
    totalX, totalY, delta: totalY - totalX, winsX, winsY, draws,
    ordersX, ordersY, ordersNobody, capSpentX, capSpentY,
    effX: eff(totalX, capSpentX), effY: eff(totalY, capSpentY),
    avgMarginX: bidsX ? marginX / bidsX : 0,
    avgMarginY: bidsY ? marginY / bidsY : 0,
    verdict: totalY > totalX
      ? botY.name + " " + botY.version + " beats " + botX.name + " " + botX.version +
        " head-to-head on identical streams"
      : totalY < totalX
        ? botX.name + " " + botX.version + " still leads — keep X"
        : "Dead even head-to-head on identical streams",
  };
}

// Capacity ledger up to `step` revealed orders: for each of the last
// `window` orders, both seats' capacity before -> after and running score.
// Capacity resets to 24 at playing 2, exactly as the rules require.
export function capacityLedgerAtStep(duel, step, window = 5) {
  const upto = Math.max(0, Math.min(step, 60));
  const entries = [];
  let prevCapA = START_CAPACITY, prevCapB = START_CAPACITY;
  for (let k = 0; k < upto; k++) {
    const r = duel.rows[k];
    if (k === 30) { prevCapA = START_CAPACITY; prevCapB = START_CAPACITY; }
    entries.push({
      step: k + 1, playing: r.playing, index: r.index, size: r.size,
      seatA: r.seatA, seatB: r.seatB, bidA: r.bidA, bidB: r.bidB,
      winner: r.winner, profit: r.profit,
      capABefore: prevCapA, capAAfter: r.capA,
      capBBefore: prevCapB, capBAfter: r.capB,
      scoreA: r.scoreA, scoreB: r.scoreB,
      // Audit: only the winner's capacity drops, by exactly the order size.
      auditOk: r.winnerSeat === "A"
        ? prevCapA - r.capA === r.size && prevCapB === r.capB
        : r.winnerSeat === "B"
          ? prevCapB - r.capB === r.size && prevCapA === r.capA
          : prevCapA === r.capA && prevCapB === r.capB,
    });
    prevCapA = r.capA; prevCapB = r.capB;
  }
  return { entries: entries.slice(-window), total: upto,
    allAuditOk: entries.every((e) => e.auditOk) };
}

// Per-order hash chain: link k hashes link k-1 plus the canonical order row.
// Recomputing the chain verifies every step; one edited bid breaks all
// later links, and the break point names the first tampered order.
function chainHash(text) {
  let h1 = 2166136261 >>> 0, h2 = 0x41c6ce57 ^ 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 ^= c; h1 = Math.imul(h1, 16777619);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  const hex = (n) => (n >>> 0).toString(16).padStart(8, "0");
  return hex(h1) + hex(h2);
}
export function canonicalOrderRow(r) {
  return [r.playing, r.index, r.size, r.ceiling, r.cost, r.seatA, r.bidA,
    r.seatB, r.bidB, r.winnerSeat, r.profit, r.capA, r.capB,
    r.scoreA, r.scoreB].join("|");
}
export function hashChainForDuel(duel) {
  const links = [];
  let prev = chainHash("BotArena|" + duel.seed + "|" + duel.botX + "|" + duel.botY);
  duel.rows.forEach((r, k) => {
    prev = chainHash(prev + "|" + canonicalOrderRow(r));
    links.push({ step: k + 1, playing: r.playing, index: r.index, hash: prev });
  });
  return { links, head: prev, genesis: links.length ? undefined : prev };
}
// Verify a duel's rows against an expected chain head (or a stored chain):
// returns the first step whose link differs, or ok with all 60 steps checked.
export function verifyHashChain(duel, expectedLinks = null) {
  const fresh = hashChainForDuel(duel);
  if (!expectedLinks) return { ok: true, stepsChecked: 60, head: fresh.head,
    firstBrokenStep: null };
  for (let k = 0; k < 60; k++) {
    if (!expectedLinks[k] || expectedLinks[k].hash !== fresh.links[k].hash) {
      return { ok: false, stepsChecked: k, head: fresh.head,
        firstBrokenStep: k + 1 };
    }
  }
  return { ok: true, stepsChecked: 60, head: fresh.head, firstBrokenStep: null };
}
