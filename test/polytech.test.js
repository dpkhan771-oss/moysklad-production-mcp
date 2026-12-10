import { test } from "node:test";
import assert from "node:assert/strict";
import { lookupMaterial, foxTg, analyzeRecipe, scaleBatch, monitorAccumulation, checkBatch } from "../src/polytech/index.js";

// Рецептура WA769 заказчика (100 кг)
const WA769 = [
  ["Деминерализованная вода", 10.2], ["Диспергатор", 1], ["Смачиватель", 0.2], ["Бутилгликоль", 1.6],
  ["Моноэтиленгликоль (МЭГ)", 0.8], ["Коалесцент", 1.2], ["Пеногаситель (для диспергирования)", 0.3],
  ["Биоцид", 0.15], ["Регулятор pH", 0.15], ["Диоксид титана R-996", 5], ["Микрокальцит М5", 20],
  ["Микрокальцит М10", 10], ["Тальк", 5], ["Барит", 5], ["Акриловая дисперсия WA769", 37],
  ["Пеногаситель (финишный)", 0.2], ["Загуститель 8116", 0.8], ["PU-загуститель HZ 052", 0.4], ["H800", 1],
].map(([name, kg]) => ({ name, kg }));

test("справочник: метакриловая кислота не путается с акриловой, мономеры раньше дисперсии", () => {
  assert.equal(lookupMaterial("Метакриловая кислота").key, "MAA");
  assert.equal(lookupMaterial("Акриловая кислота").key, "AA");
  assert.equal(lookupMaterial("Метилметакрилат").key, "MMA");
  assert.equal(lookupMaterial("Бутилакрилат").key, "BA");
  assert.equal(lookupMaterial("Акриловая дисперсия WA769").type, "binder");
  assert.equal(lookupMaterial("H800").type, "silane");
  assert.equal(lookupMaterial("Неизвестная добавка").recognized, false);
});

test("Tg по Фоксу для СД-45 ≈ 48 °C (как в расчёте Excel)", () => {
  const r = foxTg([
    { name: "MMA", kg: 312.4 }, { name: "BA", kg: 105.6 }, { name: "МАК метакриловая кислота", kg: 8.8 },
    { name: "DAAM", kg: 8.8 }, { name: "MEMO", kg: 4.4 },
  ]);
  assert.ok(Math.abs(r.tgC - 48.5) < 0.3, `Tg=${r.tgC}`);
  assert.ok(r.heatOfPolymerizationKJperKg > 500 && r.heatOfPolymerizationKJperKg < 620);
});

test("анализ WA769: ОКП ≈ 49 %, предупреждения по ОКП, силану и кальциту", () => {
  const r = analyzeRecipe(WA769, { binderMftC: 50, minApplicationTempC: 10 });
  assert.equal(r.totalKg, 100);
  assert.ok(Math.abs(r.pvcPct - 49.3) < 0.3, `ОКП=${r.pvcPct}`);
  assert.equal(r.binderDryKg, 16.65);
  assert.ok(Math.abs(r.silanePctOnBinder - 6.0) < 0.05);
  assert.ok(r.warnings.some((w) => w.includes("ОКП")));
  assert.ok(r.warnings.some((w) => w.includes("Силан")));
  assert.ok(r.warnings.some((w) => w.includes("карбонат")));
  assert.equal(r.rawMaterialCost, null);
});

test("себестоимость считается по ценам", () => {
  const r = analyzeRecipe([{ name: "Вода", kg: 50, price: 5 }, { name: "Дисперсия", kg: 50, price: 850 }]);
  assert.equal(r.rawMaterialCost.total, 42750);
  assert.equal(r.rawMaterialCost.perKg, 427.5);
});

test("масштабирование на реактор 3 м³", () => {
  const r = scaleBatch([{ name: "A", kg: 60, stage: "1" }, { name: "B", kg: 40, stage: "2" }], { reactorVolumeM3: 3, fillRatio: 0.8, densityKgL: 1.03 });
  assert.equal(r.batchKg, 2472);
  assert.equal(r.lines[0].kg, 1483.2);
  assert.equal(r.stages.length, 2);
  assert.throws(() => scaleBatch([{ name: "A", kg: 1 }], { reactorVolumeM3: 3, fillRatio: 0.95 }));
});

function runSamples(reactFraction) {
  // 4 ч подачи 1100 кг мономера (275 кг/ч); реагирует доля reactFraction поданного
  const samples = [];
  const flow = 15000, cpw = 4.18, dHp = 600;
  for (let t = 0; t <= 240; t += 10) {
    const qr = (275 * reactFraction / 3600) * dHp; // кВт
    const qFeed = (550 / 3600) * 3.0 * (83 - 25);
    const dT = (qr - qFeed) / ((flow / 3600) * cpw);
    samples.push({ tMin: t, reactorTempC: 83, jacketInC: 30, jacketOutC: 30 + dT, coolantFlowKgH: flow, monomerFeedKgH: 275, totalFeedKgH: 550 });
  }
  return monitorAccumulation(samples, { initialMassKg: 600, plannedMonomerKg: 1100, dHpKJkg: dHp, tMaxC: 95, coolingCapacityKW: 120 });
}

test("монитор реактора: нормальный режим — накопление мало", () => {
  const r = runSamples(0.99);
  assert.equal(r.verdict, "норма");
  assert.ok(r.timeline.at(-1).accumulationPct < 2);
  assert.equal(r.recommendation.maxSafeMonomerFeedKgH, 576);
});

test("монитор реактора: реакция заглохла (ингибитор) — команда СТОП подачи", () => {
  const r = runSamples(0.3);
  assert.equal(r.verdict, "СТОП ПОДАЧИ");
  assert.ok(r.firstStopAtMin <= 60, `стоп на ${r.firstStopAtMin} мин`);
  assert.ok(r.maxMtsrC > 95);
});

test("контроль качества: брак и паспорт", () => {
  const ok = checkBatch({ product: "СД-45", batchNumber: "1", measured: { solidsPct: 45.2, pH: 8.2, viscosityMPas: 2100, mftC: 49, coagulumPct: 0.02, particleSizeNm: 95, residualMonomerPpm: 600 } });
  assert.match(ok.verdict, /ГОДНА/);
  const bad = checkBatch({ product: "БМЖ-01", measured: { viscosityMPas: 400 } });
  assert.match(bad.verdict, /БРАК/);
  assert.deepEqual(bad.failed, ["viscosityMPas"]);
  assert.match(bad.passport, /ПАСПОРТ КАЧЕСТВА/);
  assert.throws(() => checkBatch({ product: "Нет такого", measured: {} }));
});
