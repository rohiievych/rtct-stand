// Adversary service of one shared check (a beacon pulse).
//
// Every identity of the scope receives the same challenge at the same moment; identity i must deliver
// its token before its own deadline d_i (its verifier's receipt of the pulse + Δ, minus the adversary's
// minimal latency). The adversary owns `devices` devices of speed r = h_adv / h_min, i.e. D·r unit
// channels in the units of the rest of the stand (one unit channel = speed h_min).
//
// Two cases are solved exactly; both follow the earliest-deadline-first rule of PoolServer:
//   σ = 0  fully parallel work t1·X, X ~ Exp(1) drawn by the simulator and invisible to the adversary.
//          The whole fluid capacity R = D·r works on the earliest job; a job not finished by its
//          deadline is abandoned at the deadline and its work is lost (PoolServer with σ = 0 does the same).
//   σ = 1  sequential work t1 on one device, taking p = t1 / r on a device of speed r.
//          Without migration: jobs go to the earliest-free device; a job that cannot finish by its deadline
//          is skipped without work (M·⌊d·r/t1⌋ jobs for a common deadline d).
//          With migration (the state of a sequential computation, e.g. one group element of iterated
//          squaring, moves between devices; McNaughton's wrap-around rule): a job is accepted iff p ≤ d and
//          the jobs accepted so far plus this one fit, (n + 1)·p ≤ M·d (⌊M·d·r/t1⌋ jobs for a common d).
//          Greedy acceptance in deadline order is optimal for equal-length jobs.
// Jobs must be fed in non-decreasing deadline order; ties are broken by the caller (adversary priority).

export class PulseServer {
  readonly devices: number;
  readonly speed: number;
  readonly sigma: 0 | 1;
  readonly t1: number;
  readonly migrate: boolean;
  /** Unit-channel-seconds of work spent since start(). */
  busy = 0;
  /** Completion time of the last job served successfully. */
  finish = 0;
  private tau = 0; // σ = 0: time until which the fluid capacity is committed
  private free: Float64Array; // σ = 1: binary min-heap of device free times
  private lastDeadline = -Infinity;

  constructor(devices: number, speed: number, sigma: 0 | 1, t1: number, migrate = false) {
    if (sigma !== 0 && sigma !== 1) throw new Error('PulseServer solves σ = 0 and σ = 1 only');
    this.devices = devices;
    this.speed = speed;
    this.sigma = sigma;
    this.t1 = t1;
    this.migrate = migrate && sigma === 1;
    this.free = new Float64Array(sigma === 1 ? Math.max(0, devices) : 0);
  }

  /** New pulse: all devices free at time 0 (the adversary's receipt of the pulse). */
  start(): void {
    this.tau = 0;
    this.busy = 0;
    this.free.fill(0);
    this.lastDeadline = -Infinity;
  }

  /** Serve one job with relative deadline d; x is the job's Exp(1) draw (used only for σ = 0). */
  serve(d: number, x: number): boolean {
    if (d < this.lastDeadline - 1e-9) throw new Error('jobs must come in deadline order');
    this.lastDeadline = d;
    if (this.devices <= 0) return false;
    if (this.sigma === 0) {
      if (this.tau >= d) return false;
      const rate = this.devices * this.speed;
      const need = (this.t1 * x) / rate;
      if (this.tau + need <= d + 1e-12) {
        this.tau += need;
        this.busy += this.t1 * x;
        this.finish = this.tau;
        return true;
      }
      this.busy += (d - this.tau) * rate;
      this.tau = d;
      return false;
    }
    const dur = this.t1 / this.speed;
    if (this.migrate) {
      // tau holds the committed device-time divided by the number of devices (fluid makespan)
      const next = this.tau + dur / this.devices;
      if (dur > d + 1e-12 || next > d + 1e-12) return false;
      this.tau = next;
      this.finish = next;
      this.busy += this.t1;
      return true;
    }
    const f = this.free[0];
    if (f + dur > d + 1e-12) return false;
    this.free[0] = f + dur;
    this.finish = f + dur;
    this.siftDown();
    this.busy += this.t1;
    return true;
  }

  private siftDown(): void {
    const h = this.free;
    const n = h.length;
    let i = 0;
    const v = h[0];
    while (true) {
      const l = 2 * i + 1;
      if (l >= n) break;
      const r = l + 1;
      const c = r < n && h[r] < h[l] ? r : l;
      if (h[c] >= v) break;
      h[i] = h[c];
      i = c;
    }
    h[i] = v;
  }
}
