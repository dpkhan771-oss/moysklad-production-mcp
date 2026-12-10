// Демонстрация: имитатор реактора (Modbus TCP) + сборщик PolyTech.
// Сценарий «ингибитор»: с 30-й по 90-ю минуту реакция почти останавливается.
// Запуск: npm run demo:reactor   (время ускорено: 1 цикл = 1 мин процесса)
import { ReactorSimulator, startModbusSimulator, SIM_REGISTER_MAP } from "./simulator.js";
import { ReactorCollector } from "./collector.js";

const sim = new ReactorSimulator({ inhibitedFromMin: 30, inhibitedToMin: 90 });
const { server, port } = await startModbusSimulator(sim);
const tags = Object.fromEntries(Object.entries(SIM_REGISTER_MAP).map(([k, a]) => [k, { address: a, type: "float32" }]));
const col = new ReactorCollector({ id: "R2-demo", tags, modbus: { host: "127.0.0.1", port }, journalDir: false, interlock: { enabled: true, coil: 0 } });
col.startBatch({ batchId: "demo", initialMassKg: 600, plannedMonomerKg: 1100, dHpKJkg: 600, tMaxC: 95 });
for (let m = 0; m < 150; m += 5) {
  sim.advance(300);
  const r = await col.pollOnce();
  if (r?.row) console.log(`${String(r.row.tMin).padStart(5)} мин | Tr ${r.row.reactorTempC.toFixed(1)} °C | накопление ${r.row.accumulatedKg} кг (${r.row.accumulationPct} %) | MTSR ${r.row.mtsrC} °C | ${r.row.status}${col.interlockSent ? " | ПОДАЧА ОСТАНОВЛЕНА" : ""}`);
}
col.stop(); server.close();
