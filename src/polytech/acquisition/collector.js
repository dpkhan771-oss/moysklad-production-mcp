// Сборщик данных реактора: опрос контроллера по Modbus TCP → монитор накопления →
// журнал партии (JSONL) → статус для экрана оператора и MCP; при «СТОП ПОДАЧИ» —
// по желанию команда контроллеру остановить подачу (программная блокировка верхнего уровня;
// аппаратные блокировки ПЛК обязательны и не заменяются этим модулем).
import fs from "node:fs";
import path from "node:path";
import { ModbusTcpClient, decodeTag, tagWidth } from "./modbus.js";
import { AccumulationMonitor } from "../reactorSafety.js";

const REQUIRED = ["reactorTempC", "jacketInC", "jacketOutC", "coolantFlowKgH", "monomerFeedKgH"];

export class ReactorCollector {
  constructor(cfg, { client } = {}) {
    for (const k of REQUIRED) if (!cfg.tags?.[k]) throw new Error(`Реактор ${cfg.id}: в config.tags нет тега ${k}`);
    this.cfg = { pollIntervalSec: 10, journalDir: "logs/reactors", staleAfterSec: 60, ...cfg };
    this.client = client || new ModbusTcpClient(cfg.modbus);
    this.monitor = null; this.batch = null; this.last = null; this.lastRow = null;
    this.error = null; this.timer = null; this.t0 = null; this.interlockSent = false; this.events = []; this.lastStatus = "норма";
  }

  /** Начинает новую партию: параметры монитора (plannedMonomerKg, initialMassKg, …). */
  startBatch({ batchId, product, ...params }) {
    const id = batchId || new Date().toISOString().replace(/[:.]/g, "-");
    this.monitor = new AccumulationMonitor({ ...this.cfg.monitorDefaults, ...params });
    this.batch = { batchId: id, product: product || null, startedAt: new Date().toISOString(), params: this.monitor.p };
    this.t0 = null; this.interlockSent = false; this.events = []; this.lastRow = null; this.lastStatus = "норма";
    this._event("start", `Партия ${id} начата`);
    return this.batch;
  }

  stopBatch() {
    if (!this.batch) return null;
    const result = { ...this.batch, finishedAt: new Date().toISOString(), summary: this.monitor.summary() };
    this._journal({ type: "summary", ...result });
    this._event("finish", `Партия ${this.batch.batchId} завершена: ${result.summary.verdict}`);
    this.batch = null; this.monitor = null;
    return result;
  }

  async readTags() {
    const out = {};
    for (const [name, t] of Object.entries(this.cfg.tags)) {
      const regs = await this.client.readRegisters(t.address, tagWidth(t.type || "float32"), t.kind || "holding");
      out[name] = decodeTag(regs, t);
    }
    return out;
  }

  /** Один цикл опроса. now — время в мс (для тестов). */
  async pollOnce(now = Date.now()) {
    let v;
    try { v = await this.readTags(); this.error = null; }
    catch (e) { this.error = { at: new Date(now).toISOString(), message: e.message }; this._event("error", e.message); return null; }
    if (this.t0 === null) this.t0 = now;
    const tMin = this.cfg.tags.tMin ? v.tMin : (now - this.t0) / 60000;
    const sample = { ...v, tMin };
    this.last = { at: new Date(now).toISOString(), values: sample };
    if (!this.monitor) return { sample, row: null };
    const row = this.monitor.addSample(sample);
    if (row) {
      this.lastRow = row;
      this._journal({ type: "sample", at: this.last.at, ...sample, ...row });
      if (row.status !== this.lastStatus) {
        const type = row.status === "СТОП ПОДАЧИ" ? "alarm" : row.status === "внимание" ? "warning" : "normal";
        this._event(type, `${row.tMin} мин — ${row.status}${row.reasons.length ? ": " + row.reasons.join("; ") : ""}`);
        this.lastStatus = row.status;
      }
      if (row.status === "СТОП ПОДАЧИ" && this.cfg.interlock?.enabled && !this.interlockSent) {
        try { await this.client.writeCoil(this.cfg.interlock.coil, true); this.interlockSent = true; this._event("interlock", "Команда «стоп подачи» отправлена в контроллер"); }
        catch (e) { this._event("error", `Не удалось отправить блокировку: ${e.message}`); }
      }
    }
    return { sample, row };
  }

  start() {
    if (this.timer) return;
    const tick = () => this.pollOnce().catch((e) => this._event("error", e.message));
    tick(); this.timer = setInterval(tick, this.cfg.pollIntervalSec * 1000);
  }
  stop() { clearInterval(this.timer); this.timer = null; this.client.close?.(); }

  status() {
    const stale = this.last ? (Date.now() - Date.parse(this.last.at)) / 1000 > this.cfg.staleAfterSec : true;
    return {
      reactorId: this.cfg.id, name: this.cfg.name || this.cfg.id,
      connection: this.error ? `ошибка: ${this.error.message}` : stale ? "нет свежих данных" : "в норме",
      lastReadingAt: this.last?.at ?? null, values: this.last?.values ?? null,
      batch: this.batch ? { batchId: this.batch.batchId, product: this.batch.product, startedAt: this.batch.startedAt } : null,
      current: this.lastRow, summary: this.monitor ? this.monitor.summary() : null,
      interlockEnabled: Boolean(this.cfg.interlock?.enabled), interlockSent: this.interlockSent,
      events: this.events.slice(-20),
    };
  }

  _event(type, message) {
    const last = this.events.at(-1);
    if (last && last.type === type && last.message === message) return;
    this.events.push({ at: new Date().toISOString(), type, message });
    if (this.events.length > 200) this.events.shift();
  }
  _journal(obj) {
    if (!this.batch || this.cfg.journalDir === false) return;
    const dir = path.join(this.cfg.journalDir, this.cfg.id);
    fs.mkdirSync(dir, { recursive: true });
    fs.appendFileSync(path.join(dir, `${this.batch.batchId}.jsonl`), JSON.stringify(obj) + "\n");
  }
}

/** Загружает конфигурацию реакторов из JSON-файла и создаёт сборщики. */
export function loadCollectors(configPath) {
  const cfg = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const list = Array.isArray(cfg) ? cfg : cfg.reactors;
  return new Map(list.map((r) => [r.id, new ReactorCollector(r)]));
}
