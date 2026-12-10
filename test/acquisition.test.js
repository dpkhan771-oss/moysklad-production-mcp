import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { decodeTag } from "../src/polytech/acquisition/modbus.js";
import { ReactorSimulator, startModbusSimulator, SIM_REGISTER_MAP } from "../src/polytech/acquisition/simulator.js";
import { ReactorCollector } from "../src/polytech/acquisition/collector.js";

const TAGS = Object.fromEntries(Object.entries(SIM_REGISTER_MAP).map(([k, a]) => [k, { address: a, type: "float32" }]));

async function run(simOpt, { minutes = 120, interlock = true } = {}) {
  const journalDir = fs.mkdtempSync(path.join(os.tmpdir(), "polytech-"));
  const sim = new ReactorSimulator(simOpt);
  const { server, port } = await startModbusSimulator(sim);
  const col = new ReactorCollector({ id: "R2", tags: TAGS, modbus: { host: "127.0.0.1", port }, journalDir, interlock: { enabled: interlock, coil: 0 } });
  col.startBatch({ batchId: "t1", initialMassKg: 600, plannedMonomerKg: 1100, dHpKJkg: 600, tMaxC: 95 });
  let stopTrueAccum = null, stopEstAccum = null;
  for (let m = 0; m < minutes; m += 2) {
    sim.advance(120);
    const r = await col.pollOnce();
    if (r?.row?.status === "СТОП ПОДАЧИ" && stopTrueAccum === null) { stopTrueAccum = sim.trueAccumulationKg(); stopEstAccum = r.row.accumulatedKg; }
  }
  const status = col.status();
  const summary = col.stopBatch();
  col.stop(); server.close();
  const journal = fs.readFileSync(path.join(journalDir, "R2", "t1.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
  return { sim, status, summary, journal, stopTrueAccum, stopEstAccum };
}

test("Modbus: декодирование float32 ABCD/CDAB и int16 со шкалой", () => {
  const b = Buffer.alloc(4); b.writeFloatBE(83.25, 0);
  const hi = b.readUInt16BE(0), lo = b.readUInt16BE(2);
  assert.equal(decodeTag([hi, lo], { type: "float32" }), 83.25);
  assert.equal(decodeTag([lo, hi], { type: "float32", wordOrder: "CDAB" }), 83.25);
  assert.equal(decodeTag([0xfff6], { type: "int16", scale: 0.1 }), -1);
  assert.equal(decodeTag([832], { type: "uint16", scale: 0.1 }), 83.2);
});

test("датчики → монитор: нормальная партия без тревог, журнал пишется", async () => {
  const r = await run({});
  assert.equal(r.summary.summary.verdict, "норма");
  assert.equal(r.sim.feedStopped, false);
  assert.ok(r.journal.length > 50);
  assert.equal(r.journal.at(-1).type, "summary");
  assert.equal(r.status.connection, "в норме");
});

test("датчики → монитор: ингибирование — стоп подачи через контроллер, оценка накопления близка к истинной", async () => {
  const r = await run({ inhibitedFromMin: 30, inhibitedToMin: 90 });
  assert.equal(r.summary.summary.verdict, "СТОП ПОДАЧИ");
  assert.ok(r.summary.summary.firstStopAtMin <= 66, `стоп на ${r.summary.summary.firstStopAtMin} мин`);
  assert.equal(r.sim.feedStopped, true, "катушка блокировки не записана в контроллер");
  assert.ok(Math.abs(r.stopEstAccum - r.stopTrueAccum) < 15, `оценка ${r.stopEstAccum} кг, истина ${r.stopTrueAccum.toFixed(1)} кг`);
  assert.ok(r.status.events.some((e) => e.type === "interlock"));
});

test("блокировка выключена в конфигурации — только тревога, подача не трогается", async () => {
  const r = await run({ inhibitedFromMin: 30, inhibitedToMin: 90 }, { minutes: 80, interlock: false });
  assert.equal(r.summary.summary.verdict, "СТОП ПОДАЧИ");
  assert.equal(r.sim.feedStopped, false);
});

test("нет связи с контроллером — ошибка в статусе, без падения", async () => {
  const col = new ReactorCollector({ id: "X", tags: TAGS, modbus: { host: "127.0.0.1", port: 1, timeoutMs: 500 }, journalDir: false });
  const r = await col.pollOnce();
  assert.equal(r, null);
  assert.match(col.status().connection, /ошибка/);
  col.stop();
});

test("конфигурация без обязательного тега отклоняется", () => {
  assert.throws(() => new ReactorCollector({ id: "Y", tags: { reactorTempC: { address: 0 } }, modbus: { host: "x" } }), /jacketInC/);
});
