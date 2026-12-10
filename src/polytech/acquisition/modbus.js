// Минимальный клиент Modbus TCP без внешних зависимостей.
// Поддерживает функции 03 (holding), 04 (input), 05 (запись одиночной катушки).
import net from "node:net";

const EXC = { 1: "недопустимая функция", 2: "недопустимый адрес", 3: "недопустимое значение", 4: "отказ устройства" };

export class ModbusTcpClient {
  constructor({ host, port = 502, unitId = 1, timeoutMs = 3000 }) {
    this.host = host; this.port = port; this.unitId = unitId; this.timeoutMs = timeoutMs;
    this.socket = null; this.tid = 0; this.pending = new Map(); this.buf = Buffer.alloc(0);
  }

  async connect() {
    if (this.socket && !this.socket.destroyed) return;
    await new Promise((resolve, reject) => {
      const s = net.createConnection({ host: this.host, port: this.port });
      const t = setTimeout(() => { s.destroy(); reject(new Error(`Modbus: нет связи с ${this.host}:${this.port}`)); }, this.timeoutMs);
      s.once("connect", () => { clearTimeout(t); resolve(); });
      s.once("error", (e) => { clearTimeout(t); reject(e); });
      s.on("data", (d) => this._onData(d));
      s.on("close", () => this._failAll(new Error("Modbus: соединение закрыто")));
      s.on("error", () => {});
      this.socket = s;
    });
  }

  close() { this.socket?.destroy(); this.socket = null; }

  _failAll(err) { for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(err); } this.pending.clear(); }

  _onData(d) {
    this.buf = Buffer.concat([this.buf, d]);
    while (this.buf.length >= 7) {
      const len = this.buf.readUInt16BE(4);
      if (this.buf.length < 6 + len) break;
      const frame = this.buf.subarray(0, 6 + len); this.buf = this.buf.subarray(6 + len);
      const tid = frame.readUInt16BE(0); const p = this.pending.get(tid);
      if (!p) continue;
      this.pending.delete(tid); clearTimeout(p.timer);
      const fc = frame[7];
      if (fc & 0x80) p.reject(new Error(`Modbus исключение ${frame[8]}: ${EXC[frame[8]] || "неизвестно"}`));
      else p.resolve(frame.subarray(8));
    }
  }

  async _request(pdu) {
    await this.connect();
    this.tid = (this.tid + 1) & 0xffff;
    const tid = this.tid;
    const head = Buffer.alloc(7);
    head.writeUInt16BE(tid, 0); head.writeUInt16BE(0, 2); head.writeUInt16BE(pdu.length + 1, 4); head[6] = this.unitId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.pending.delete(tid); reject(new Error("Modbus: таймаут ответа")); }, this.timeoutMs);
      this.pending.set(tid, { resolve, reject, timer });
      this.socket.write(Buffer.concat([head, pdu]));
    });
  }

  async readRegisters(address, quantity, kind = "holding") {
    const pdu = Buffer.alloc(5);
    pdu[0] = kind === "input" ? 0x04 : 0x03; pdu.writeUInt16BE(address, 1); pdu.writeUInt16BE(quantity, 3);
    const data = await this._request(pdu);
    const bytes = data[0];
    const regs = [];
    for (let i = 0; i < bytes / 2; i++) regs.push(data.readUInt16BE(1 + i * 2));
    return regs;
  }

  async writeCoil(address, value) {
    const pdu = Buffer.alloc(5);
    pdu[0] = 0x05; pdu.writeUInt16BE(address, 1); pdu.writeUInt16BE(value ? 0xff00 : 0x0000, 3);
    await this._request(pdu);
  }
}

/** Декодирует значение тега из регистров. type: int16 | uint16 | float32; wordOrder: ABCD | CDAB. */
export function decodeTag(regs, { type = "float32", wordOrder = "ABCD", scale = 1, offset = 0 }) {
  let v;
  if (type === "float32") {
    const b = Buffer.alloc(4);
    const [hi, lo] = wordOrder === "CDAB" ? [regs[1], regs[0]] : [regs[0], regs[1]];
    b.writeUInt16BE(hi, 0); b.writeUInt16BE(lo, 2); v = b.readFloatBE(0);
  } else if (type === "int16") v = regs[0] > 0x7fff ? regs[0] - 0x10000 : regs[0];
  else if (type === "uint16") v = regs[0];
  else throw new Error(`Неизвестный тип тега ${type}`);
  return v * scale + offset;
}

export const tagWidth = (type) => (type === "float32" ? 2 : 1);
