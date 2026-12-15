// Hold-and-rent with state handoff for a sequential function (σ = 1, migration of the sequential state).
//
// At the adversary's receipt of a pulse (time 0) H held devices start the chains of the k identities;
// rented devices requested at time 0 start computing at t_boot. A chain needs `dur` = t1/r of sequential
// work and must end by the deadline d. Phase 1 [0, L1], L1 = min(t_boot, d), runs on the held devices
// only; phase 2 [t_boot, d] runs every unfinished chain on its own device (a held device, free after its
// phase-1 work, or a rented one).
//
// The plan is built explicitly and then checked, so the count of completed chains comes from the checked
// schedule rather than from a formula:
//   phase 1  every chain gets a = max(0, dur − max(0, d − t_boot)) of work (the least that phase 2 cannot
//            supply), packed by McNaughton's wrap-around rule on the H held devices in chain order; chains
//            that do not fit get the remainder of the last device or nothing;
//   phase 2  each chain with remaining work runs it on its own device from t_boot.
// The check verifies per device that pieces do not overlap, per chain that its pieces do not overlap in time
// (a sequential computation cannot run on two devices at once), that phase-2 pieces start at t_boot or
// later, and that the chain's total work equals dur and ends by d.

export interface Piece {
  chain: number;
  device: number; // 0 … H − 1 held, H … rented
  start: number;
  end: number;
}

export interface HandoffPlan {
  pieces: Piece[];
  rented: number;
}

export interface HandoffCheck {
  completed: number;
  violations: number;
  rented: number; // rented devices used by completed chains
}

const TOL = 1e-9;

export const planPulse = (k: number, held: number, dur: number, d: number, tBoot: number): HandoffPlan => {
  const pieces: Piece[] = [];
  const L1 = Math.min(tBoot, d);
  const room2 = Math.max(0, d - tBoot);
  const a = Math.max(0, dur - room2);
  const p1 = new Float64Array(k); // phase-1 work per chain
  if (a > 0 && held > 0 && L1 > 0) {
    let dev = 0;
    let t = 0;
    for (let c = 0; c < k && dev < held; c++) {
      let need = Math.min(a, L1);
      // wrap-around: fill device `dev` from t; the overflow goes to the start of the next device
      const first = Math.min(need, L1 - t);
      if (first > TOL) {
        pieces.push({ chain: c, device: dev, start: t, end: t + first });
        p1[c] += first;
        need -= first;
        t += first;
      }
      if (t >= L1 - TOL) {
        dev++;
        t = 0;
      }
      if (need > TOL && dev < held) {
        pieces.push({ chain: c, device: dev, start: 0, end: need });
        p1[c] += need;
        t = need;
      }
    }
  }
  // phase 2: each unfinished chain on its own device; the first H such chains reuse the held devices
  let next = 0;
  let rented = 0;
  if (room2 > 0) {
    for (let c = 0; c < k; c++) {
      const rem = dur - p1[c];
      if (rem <= TOL) continue;
      const device = next < held ? next : held + rented++;
      next++;
      pieces.push({ chain: c, device, start: tBoot, end: tBoot + Math.min(rem, room2) });
    }
  }
  return { pieces, rented };
};

export const checkPlan = (plan: HandoffPlan, k: number, held: number, dur: number, d: number, tBoot: number): HandoffCheck => {
  let violations = 0;
  const byDevice = new Map<number, Piece[]>();
  const byChain: Piece[][] = Array.from({ length: k }, () => []);
  for (const p of plan.pieces) {
    if (p.end < p.start - TOL || p.start < -TOL) violations++;
    if (p.device >= held && p.start < tBoot - TOL) violations++; // a rented device computes only after t_boot
    let list = byDevice.get(p.device);
    if (!list) byDevice.set(p.device, (list = []));
    list.push(p);
    byChain[p.chain].push(p);
  }
  const overlaps = (list: Piece[]): number => {
    list.sort((x, y) => x.start - y.start);
    let v = 0;
    for (let i = 1; i < list.length; i++) if (list[i].start < list[i - 1].end - TOL) v++;
    return v;
  };
  for (const list of byDevice.values()) violations += overlaps(list);
  let completed = 0;
  const usedRented = new Set<number>();
  for (let c = 0; c < k; c++) {
    const list = byChain[c];
    violations += overlaps(list);
    const work = list.reduce((s, p) => s + (p.end - p.start), 0);
    const last = list.reduce((m, p) => Math.max(m, p.end), 0);
    if (work >= dur - 1e-7 && last <= d + TOL) {
      completed++;
      for (const p of list) if (p.device >= held) usedRented.add(p.device);
    }
  }
  return { completed, violations, rented: usedRented.size };
};
