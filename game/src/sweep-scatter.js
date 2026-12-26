// Head-to-head sweep, bid scatter, what-if bid lab and printable report.
// Every number is recomputed from the real duel engine — no stored results.
import { runDuel, resolveSealedBidOrder, validateBid } from "./duel-engine.js";

// Run the same pairing over many seeds: is one duel luck, or a real edge?
export function runHeadToHeadSweep(botX, botY, seedCount = 20, seedPrefix = "sweep") {
  const rows = [];
  let winsX = 0, winsY = 0, draws = 0, totalX = 0, totalY = 0;
  for (let i = 1; i <= seedCount; i++) {
    const seed = seedPrefix + "-" + i;
    const duel = runDuel(botX, botY, seed);
    if (duel.winner === botX.id) winsX++;
    else if (duel.winner === botY.id) winsY++;
    else draws++;
    totalX += duel.totalX; totalY += duel.totalY;
    rows.push({ seed, totalX: duel.totalX, totalY: duel.totalY, winner: duel.winner });
  }
  return { rows, winsX, winsY, draws, totalX, totalY, duels: seedCount,
    avgX: totalX / seedCount, avgY: totalY / seedCount,
    verdict: winsX === winsY ? "dead even over " + seedCount + " seeds"
      : (winsX > winsY ? botX.name + " " + botX.version : botY.name + " " + botY.version) +
        " leads the " + seedCount + "-seed sweep" };
}

// One point per bid a bot makes: x = headroom on offer, y = margin asked.
// Won bids and lost bids separate visually — greedy asks lose, cheap asks earn little.
export function bidScatterPoints(bot, opponents, seeds = ["scatter-1", "scatter-2", "scatter-3"]) {
  const points = [];
  for (const opp of opponents) {
    if (opp.id === bot.id) continue;
    for (const seed of seeds) {
      const duel = runDuel(bot, opp, seed);
      for (const r of duel.rows) {
        const mine = r.seatA === bot.id ? r.bidA : r.bidB;
        if (mine === null) continue;
        points.push({ headroom: r.ceiling - r.cost, margin: mine - r.cost,
          size: r.size, won: r.winner === bot.id, opponent: opp.id });
      }
    }
  }
  const won = points.filter((p) => p.won);
  return { points, bids: points.length, won: won.length,
    winRate: points.length ? Math.round((won.length / points.length) * 100) : 0,
    avgMarginWon: won.length ? won.reduce((s, p) => s + p.margin, 0) / won.length : 0 };
}

// What-if: replay one revealed order with a different bid from one seat.
// The rival bid, capacity and tie priority stay exactly as they were.
export function whatIfBidOutcome(order, seat, myBid, rivalBid, capacityLeft, rivalCapacity) {
  const check = validateBid(myBid, order, capacityLeft);
  const resolved = seat === "A"
    ? resolveSealedBidOrder(order, myBid, rivalBid, capacityLeft, rivalCapacity)
    : resolveSealedBidOrder(order, rivalBid, myBid, rivalCapacity, capacityLeft);
  const iWin = resolved.winnerSeat === seat;
  return { valid: check.valid, reason: check.reason, iWin,
    profit: iWin ? resolved.profit : 0, why: resolved.why,
    label: !check.valid ? "invalid — " + check.reason
      : iWin ? "you take it, +" + resolved.profit + " pts (bid " + myBid + " − cost " + order.cost + ")"
      : "rival keeps it — " + resolved.why };
}

// The most profitable bid that would still have taken this order.
// Seat A can match the rival (tie priority); Seat B must undercut by one.
// (Any lower bid also wins — the lowest valid bid takes it — but earns less.)
export function cheapestWinningBid(order, seat, rivalBid, capacityLeft) {
  for (let bid = order.ceiling; bid > order.cost; bid--) {
    if (whatIfBidOutcome(order, seat, bid, rivalBid, capacityLeft, 24).iWin) {
      return { bid, profit: bid - order.cost };
    }
  }
  return null;
}

// Gauntlet: one bot against the whole roster, seed after seed, until it falls.
// Returns the longest unbeaten run — a quick "is my bot actually good?" test.
export function runGauntlet(bot, opponents, seeds = ["gauntlet-1", "gauntlet-2", "gauntlet-3"]) {
  const legs = [];
  let wins = 0, draws = 0, losses = 0, streak = 0, bestStreak = 0;
  for (const seed of seeds) {
    for (const opp of opponents) {
      if (opp.id === bot.id) continue;
      const duel = runDuel(bot, opp, seed);
      const result = duel.winner === bot.id ? "W" : duel.winner === null ? "D" : "L";
      if (result === "W") { wins++; streak++; bestStreak = Math.max(bestStreak, streak); }
      else if (result === "D") { draws++; streak = 0; }
      else { losses++; streak = 0; }
      legs.push({ seed, opponent: opp.id, result, totalX: duel.totalX, totalY: duel.totalY });
    }
  }
  return { legs, wins, draws, losses, bestStreak, duels: legs.length };
}

// Plain-text duel report for printing / pasting into a post-mortem.
export function printableDuelReport(duel, hash, nameOf) {
  const lines = [
    "BotArena duel report — seed " + duel.seed + " — log hash #" + hash,
    nameOf(duel.botX) + " " + duel.totalX + " : " + duel.totalY + " " + nameOf(duel.botY) +
      " — " + (duel.winner ? nameOf(duel.winner) + " wins" : "draw"),
    "Rules: 30 orders x2 playings, seats swapped, 24 capacity each playing,",
    "cost 3/unit, lowest valid bid wins, equal bids -> Seat A, no valid bid -> nobody.",
    "",
  ];
  for (const r of duel.rows) {
    lines.push("P" + r.playing + " #" + String(r.index).padStart(2, "0") +
      " size " + r.size + " ceil " + r.ceiling + " cost " + r.cost +
      " | A " + nameOf(r.seatA) + " bid " + (r.bidA ?? "pass") +
      " | B " + nameOf(r.seatB) + " bid " + (r.bidB ?? "pass") +
      " | " + (r.winner ? nameOf(r.winner) + " +" + r.profit : "nobody") +
      " | cap " + r.capA + "/" + r.capB + " score " + r.scoreA + ":" + r.scoreB +
      " | " + r.why);
  }
  lines.push("", "Same seed + same bots = same log, byte for byte. Replay it in BotArena.");
  return lines.join("\n");
}
