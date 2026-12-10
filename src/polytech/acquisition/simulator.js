// Имитатор реактора эмульсионной полимеризации с сервером Modbus TCP.
// Нужен для проверки сборщика данных и монитора без реального оборудования.
// Температура реакции держится термостатом рубашки (вода 10…95 °C, постоянный расход).
// Карта регистров (holding, float32 ABCD): 0 Tr, 2 Tвх рубашки, 4 Tвых рубашки,
// 6 расход воды кг/ч, 8 подача мономера кг/ч, 10 общая подача кг/ч, 12 время партии, мин.
// Катушка 0: 1 = подача остановлена (блокировка).
import net from "node:net";

export const SIM_REGISTER_MAP = {
  reactorTempC: 0, jacketInC: 2, jacketOutC: 4, coolantFlowKgH: 6, monomerFeedKgH: 8, totalFeedKgH: 10, tMin: 12,
};

export class ReactorSimulator {
  constructor(opt = {}) {
    this.o = {
      initialMassKg: 600, monomerKg: 1100, feedMin: 240, monomerFraction: 0.5,
      dHpKJkg: 600, cpMix: 3.6, cpFeed: 3.0, feedTempC: 25, coolantInC: 25,
      setpointC: 83, uaKWperK: 2.5, kPerS: 1 / 90, coolantFlowKgH: 8000, kp: 6, ki: 0.004,
      inhibitedFromMin: null, inhibitedToMin: null, inhibitionFactor: 0.05,
      ...opt,
    };
    this.t = 0; this.mass = this.o.initialMassKg; this.free = 0; this.reacted = 0; this.fed = 0;
    this.Tr = this.o.setpointC; this.coolant = this.o.coolantFlowKgH; this.Tin = this.o.setpointC - 5; this.Tout = this.Tin; this.integ = 0; this.feedStopped = false;
    this.monoFeed = 0; this.totFeed = 0;
  }
  get tMin() { return this.t / 60; }
  /** Продвигает модель на seconds секунд (шаг интегрирования 1 с). */
  advance(seconds) {
    const o = this.o;
    for (let i = 0; i < seconds; i++) {
      const feeding = this.tMin < o.feedMin && !this.feedStopped && this.fed < o.monomerKg;
      this.monoFeed = feeding ? (o.monomerKg / o.feedMin) * 60 : 0;
      this.totFeed = this.monoFeed / o.monomerFraction;
      const inh = o.inhibitedFromMin != null && this.tMin >= o.inhibitedFromMin && this.tMin < (o.inhibitedToMin ?? Infinity);
      const k = o.kPerS * (inh ? o.inhibitionFactor : 1) * Math.exp(0.06 * (this.Tr - o.setpointC));
      const r = Math.min(this.free, k * this.free); // кг/с
      const qr = r * o.dHpKJkg;
      // термостат рубашки (ПИ-регулятор температуры воды на входе, 10…95 °C)
      const err = this.Tr - o.setpointC;
      this.integ = Math.min(60, Math.max(-60, this.integ + o.ki * err));
      this.Tin = Math.min(95, Math.max(10, o.setpointC - 5 - o.kp * err - this.integ * 10));
      const C = (this.coolant / 3600) * 4.18;
      const qCool = (o.uaKWperK * (this.Tr - this.Tin)) / (1 + o.uaKWperK / (2 * C));
      this.Tout = this.Tin + qCool / C;
      const qFeed = (this.totFeed / 3600) * o.cpFeed * (this.Tr - o.feedTempC);
      this.Tr += (qr - qCool - qFeed) / (this.mass * o.cpMix);
      this.free += this.monoFeed / 3600 - r; this.reacted += r; this.fed += this.monoFeed / 3600;
      this.mass += this.totFeed / 3600; this.t += 1;
    }
  }
  values() {
    return { reactorTempC: this.Tr, jacketInC: this.Tin, jacketOutC: this.Tout, coolantFlowKgH: this.coolant,
      monomerFeedKgH: this.monoFeed, totalFeedKgH: this.totFeed, tMin: this.tMin };
  }
  /** Истинное накопление мономера в модели — для проверки монитора. */
  trueAccumulationKg() { return this.free; }
}

export function startModbusSimulator(sim, { port = 0, host = "127.0.0.1" } = {}) {
  const server = net.createServer((sock) => {
    let buf = Buffer.alloc(0);
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 8) {
        const len = buf.readUInt16BE(4);
        if (buf.length < 6 + len) break;
        const f = buf.subarray(0, 6 + len); buf = buf.subarray(6 + len);
        const fc = f[7]; let pdu;
        if (fc === 3 || fc === 4) {
          const addr = f.readUInt16BE(8), qty = f.readUInt16BE(10);
          const regs = registers(sim);
          if (addr + qty > regs.length) pdu = Buffer.from([fc | 0x80, 2]);
          else { pdu = Buffer.alloc(2 + qty * 2); pdu[0] = fc; pdu[1] = qty * 2; for (let i = 0; i < qty; i++) pdu.writeUInt16BE(regs[addr + i], 2 + i * 2); }
        } else if (fc === 5) {
          const addr = f.readUInt16BE(8);
          if (addr === 0) { sim.feedStopped = f.readUInt16BE(10) === 0xff00; pdu = f.subarray(7, 12); } else pdu = Buffer.from([fc | 0x80, 2]);
        } else pdu = Buffer.from([fc | 0x80, 1]);
        const head = Buffer.alloc(7); f.copy(head, 0, 0, 7); head.writeUInt16BE(pdu.length + 1, 4);
        sock.write(Buffer.concat([head, pdu]));
      }
    });
    sock.on("error", () => {});
  });
  return new Promise((resolve) => server.listen(port, host, () => resolve({ server, port: server.address().port })));
}

function registers(sim) {
  const v = sim.values(); const regs = new Array(14).fill(0);
  for (const [k, addr] of Object.entries(SIM_REGISTER_MAP)) {
    const b = Buffer.alloc(4); b.writeFloatBE(v[k], 0); regs[addr] = b.readUInt16BE(0); regs[addr + 1] = b.readUInt16BE(2);
  }
  return regs;
}
