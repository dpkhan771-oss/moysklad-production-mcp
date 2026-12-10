// Имитатор контроллера реактора для пусконаладки и обучения операторов.
// node src/polytech/acquisition/sim-server.js [порт=5020] [ускорение=60] [ингибирование, мин: 30-90]
import { ReactorSimulator, startModbusSimulator } from "./simulator.js";

const [port = "5020", speed = "60", inh] = process.argv.slice(2);
const [from, to] = inh ? inh.split("-").map(Number) : [null, null];
const sim = new ReactorSimulator({ inhibitedFromMin: from, inhibitedToMin: to });
await startModbusSimulator(sim, { port: Number(port), host: "0.0.0.0" });
setInterval(() => sim.advance(Number(speed)), 1000);
console.log(`Имитатор реактора: Modbus TCP порт ${port}, ускорение ×${speed}${inh ? `, ингибирование ${inh} мин` : ""}`);
