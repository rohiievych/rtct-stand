// Read-only observation of the network model for the visual stand.
//
// The model (src/network.ts) is not changed. The UI wraps four of its methods on one instance and
// forwards every call unchanged, so the trajectory is bit-identical to an unobserved instance; the
// wrappers only report what happened, with exact model times:
//   challenge(node, isEvent)   a check is issued (resident or event stream)
//   handle(e)                  honest replies (exact verdict and response time), victim lookups
//   note(kind, node)           evictions and re-entries
//   server.advanceTo(t)        verdicts for Sybil identities served by the adversary pool
// The shared-check network (src/shared/network-shared.ts) has the same hooks, no pool server, and one more:
//   verdict(node, ok, ...)     the final verdict on every identity's token of a pulse (honest and Sybil)
// The wrapped names are private in TypeScript; a missing one fails loudly at construction.

import type { Network } from '../../network.ts';
import type { Outcome, PoolServer } from '../../pool.ts';
import { SharedNetwork } from '../../shared/network-shared.ts';

export type Fx =
  | { k: 'check'; t: number; node: number; isEvent: boolean; byVictim: boolean }
  | { k: 'verdict'; t: number; node: number; ok: boolean; isEvent: boolean; rt: number; streak: number; evicted: boolean; late?: boolean; rejected?: boolean }
  | { k: 'evict'; t: number; node: number; sybil: boolean }
  | { k: 'join'; t: number; node: number }
  | { k: 'lookup'; t: number; node: number; outcome: 'hijacked' | 'honest' | 'waiting' | 'blocked' };

export interface OpenCheck {
  node: number;
  t0: number;
  isEvent: boolean;
  byVictim: boolean;
}

type ModelEvent = { k: string; node?: number; ok?: boolean; isEvent?: boolean };

interface Internals {
  challenge(node: number, isEvent: boolean): void;
  handle(e: ModelEvent): void;
  note(kind: string, node: number): void;
  server: PoolServer | null;
  verdict?(node: number, ok: boolean, rt: number, late: boolean, rejected: boolean, pulse: number, index: number): void;
}

export class Observer {
  /** Checks in flight, per node: the verifier's state bounded by the window (base, 5.5). */
  readonly open = new Map<number, OpenCheck[]>();
  openCount = 0;
  openPeak = 0;
  readonly server: PoolServer | null;
  private readonly net: Network | SharedNetwork;

  constructor(net: Network | SharedNetwork, sink: (fx: Fx) => void) {
    this.net = net;
    const inner = net as unknown as Internals;
    const shared = net instanceof SharedNetwork;
    for (const name of ['challenge', 'handle', 'note', ...(shared ? (['verdict'] as const) : [])] as const) {
      if (typeof inner[name] !== 'function') throw new Error(`network model has no method "${name}"; update src/ui/sim/instrument.ts`);
    }
    if (!('server' in inner)) throw new Error('network model has no field "server"; update src/ui/sim/instrument.ts');
    this.server = inner.server;

    const challenge = inner.challenge;
    const handle = inner.handle;
    const note = inner.note;
    let inLookup = false;
    let lookupTarget = -1;
    let waitingBefore = 0;

    inner.challenge = (node: number, isEvent: boolean): void => {
      if (net.nodes[node].alive) {
        const c: OpenCheck = { node, t0: net.now, isEvent, byVictim: inLookup && node === lookupTarget };
        const list = this.open.get(node);
        if (list) list.push(c);
        else this.open.set(node, [c]);
        this.openCount++;
        if (this.openCount > this.openPeak) this.openPeak = this.openCount;
        sink({ k: 'check', t: net.now, node, isEvent, byVictim: c.byVictim });
      }
      challenge.call(net, node, isEvent);
    };

    inner.handle = (e: ModelEvent): void => {
      if (e.k === 'lookup') {
        const table = net.routingTable();
        lookupTarget = table.length ? table[0] : -1;
        waitingBefore = lookupTarget >= 0 ? net.nodes[lookupTarget].waitingLookups : 0;
        inLookup = true;
      }
      const evBefore = e.k === 'honestReply' ? net.nodes[e.node!].evictions : 0;
      handle.call(net, e);
      if (e.k === 'lookup') inLookup = false;
      if (e.k === 'honestReply') {
        const node = e.node!;
        const n = net.nodes[node];
        const c = this.take(node, e.isEvent!);
        sink({ k: 'verdict', t: net.now, node, ok: e.ok!, isEvent: e.isEvent!, rt: c ? net.now - c.t0 : Number.NaN, streak: n.honestStreak, evicted: n.evictions > evBefore });
      }
    };

    if (shared) {
      const verdict = inner.verdict!;
      inner.verdict = (node, ok, rt, late, rejected, pulse, index): void => {
        const n = net.nodes[node];
        const alive = n.alive;
        const evBefore = n.evictions;
        verdict.call(net, node, ok, rt, late, rejected, pulse, index);
        if (!alive) return;
        const c = this.take(node, false);
        sink({ k: 'verdict', t: net.now, node, ok, isEvent: false, rt: c ? net.now - c.t0 : rt, streak: net.streakOf(node), evicted: n.evictions > evBefore, late, rejected });
      };
    }

    inner.note = (kind: string, node: number): void => {
      note.call(net, kind, node);
      if (kind === 'evict') sink({ k: 'evict', t: net.now, node, sybil: net.nodes[node].sybil });
      else if (kind === 'join') sink({ k: 'join', t: net.now, node });
      else if (kind === 'lookupBlocked') sink({ k: 'lookup', t: net.now, node, outcome: 'blocked' });
      else if (kind === 'lookup' && (shared || node === lookupTarget)) {
        const n = net.nodes[node];
        const outcome = n.waitingLookups > waitingBefore ? 'waiting' : n.sybil ? 'hijacked' : 'honest';
        sink({ k: 'lookup', t: net.now, node, outcome });
      }
    };

    const srv = this.server;
    if (srv) {
      const advanceTo = srv.advanceTo;
      srv.advanceTo = (t: number): Outcome[] => {
        const outs = advanceTo.call(srv, t);
        for (const o of outs) {
          const node = net.cfg.honest + o.identity; // Sybils follow the honest nodes in creation order
          const c = this.take(node, o.isEvent);
          sink({ k: 'verdict', t: o.time, node, ok: o.ok, isEvent: o.isEvent, rt: c ? o.time - c.t0 : Number.NaN, streak: srv.streakOf(o.identity), evicted: o.evicted });
        }
        return outs;
      };
    }
  }

  private take(node: number, isEvent: boolean): OpenCheck | undefined {
    const list = this.open.get(node);
    if (!list) return undefined;
    const i = list.findIndex((c) => c.isEvent === isEvent);
    if (i < 0) return undefined;
    const [c] = list.splice(i, 1);
    if (!list.length) this.open.delete(node);
    this.openCount--;
    return c;
  }

  /** Current consecutive misses of a node (j counter towards j*). */
  streak(node: number): number {
    if (this.net instanceof SharedNetwork) return this.net.streakOf(node);
    const n = this.net.nodes[node];
    if (!n.sybil) return n.honestStreak;
    return this.server ? this.server.streakOf(n.resource) : 0;
  }
}
