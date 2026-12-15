// Overlay links of the whole network, derived from the identifiers by the Kademlia k-bucket rule.
//
// The network model keeps a routing table only for the victim (the B closest live nodes). For the
// picture of the whole overlay every live node gets, for each bucket b (identifiers whose common
// prefix with it is exactly b bits), up to KB contacts spread over the bucket the way Kademlia
// buckets fill in practice: contact j is the live identifier nearest to a pseudo-random point of the
// bucket derived from (identifier, b, j). The result is a pure function of the live identifiers, so
// it is deterministic and changes only locally under churn; it is not used by the model and is marked
// as illustrative in the UI.

export const KB = 2; // contacts per bucket

export interface Overlay {
  /** Flat directed edge list: from[i] -> to[i]. */
  from: Int32Array;
  to: Int32Array;
  count: number;
  /** Contacts per node, for routing. */
  contacts: number[][];
}

const xor = (a: number, b: number): number => (a ^ b) >>> 0;

const mix = (a: number, b: number): number => {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 0x632be5ab, 0xc2b2ae35);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return (h ^ (h >>> 16)) >>> 0;
};

export function buildOverlay(nodes: { id: number; alive: boolean }[], skip: number[] = []): Overlay {
  const live: { i: number; id: number }[] = [];
  for (let i = 0; i < nodes.length; i++) if (nodes[i].alive && !skip.includes(i)) live.push({ i, id: nodes[i].id >>> 0 });
  live.sort((a, b) => a.id - b.id || a.i - b.i);
  const ids = Float64Array.from(live, (x) => x.id);
  const lowerBound = (v: number): number => {
    let lo = 0;
    let hi = ids.length;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (ids[mid] < v) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };
  const contacts: number[][] = nodes.map(() => []);
  const from: number[] = [];
  const to: number[] = [];
  for (const { i, id } of live) {
    for (let b = 0; b < 32; b++) {
      // bucket b: same first b bits, bit b flipped -> a contiguous identifier range
      const flip = 2 ** (31 - b); // positive, unlike 1 << 31
      const prefixMask = b === 0 ? 0 : (~0 << (32 - b)) >>> 0;
      const bit = Math.floor(id / flip) % 2; // bit b of id
      const lowFrom = ((id & prefixMask) >>> 0) + (bit ? 0 : flip);
      const span = flip; // range size
      const start = lowerBound(lowFrom);
      const end = lowerBound(lowFrom + span);
      if (start >= end) continue;
      const picked: number[] = [];
      for (let j = 0; j < KB && picked.length < end - start; j++) {
        const target = lowFrom + (mix(id, b * 8 + j) % span);
        let p = Math.min(Math.max(lowerBound(target), start), end - 1);
        // nearest identifier to the target in the range not yet picked
        let l = p - 1;
        let r = p;
        p = -1;
        while (l >= start || r < end) {
          const dl = l >= start ? Math.abs(ids[l] - target) : Infinity;
          const dr = r < end ? Math.abs(ids[r] - target) : Infinity;
          const c = dl <= dr ? l-- : r++;
          if (!picked.includes(live[c].i)) {
            p = c;
            break;
          }
        }
        if (p >= 0) picked.push(live[p].i);
      }
      for (const j of picked) {
        contacts[i].push(j);
        from.push(i);
        to.push(j);
      }
    }
  }
  return { from: Int32Array.from(from), to: Int32Array.from(to), count: from.length, contacts };
}

/**
 * Greedy XOR routing towards a key over the contacts (one hop = closest known contact to the key).
 * Stops when no contact is closer than the current node.
 */
export function greedyRoute(nodes: { id: number }[], ov: Overlay, start: number, key: number, maxHops = 32): number[] {
  const path = [start];
  let cur = start;
  for (let h = 0; h < maxHops; h++) {
    let best = cur;
    let bd = xor(nodes[cur].id, key);
    for (const j of ov.contacts[cur]) {
      const d = xor(nodes[j].id, key);
      if (d < bd) {
        bd = d;
        best = j;
      }
    }
    if (best === cur) break;
    path.push(best);
    cur = best;
  }
  return path;
}
