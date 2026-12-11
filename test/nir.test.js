import { test } from "node:test";
import assert from "node:assert/strict";
import { polyesterCharge, resinBatch, hydrogelBatch, recommendHydrogel, checkBatch } from "../src/polytech/index.js";

test("п-ПГМФ: загрузка на 1 т полиэфира по стехиометрии таблицы 1", () => {
  const r = polyesterCharge("п-ПГМФ", 1000);
  assert.equal(r.kg.glycol, 456.7);
  assert.equal(r.kg.maleicAnhydride, 392.3);
  assert.equal(r.kg.phthalicAnhydride, 254.0);
  assert.equal(r.reactionWaterKg, 103);
  assert.ok(Math.abs(r.chargeKg - r.reactionWaterKg - 1000) < 0.2);
});

test("смола 60:40 — 667 кг стирола на 1 т полиэфира; доля вне 30–42 % отклоняется", () => {
  assert.equal(resinBatch(1000).styreneKg, 666.7);
  assert.throws(() => resinBatch(1000, 0.5));
});

test("гидрогель: 280 кг смеси — 42 кг полиэфира, 238 кг АК, ~0,27 кг ПБ", () => {
  const r = hydrogelBatch(280);
  assert.equal(r.polyesterKg, 42);
  assert.equal(r.acrylicAcidKg, 238);
  assert.ok(Math.abs(r.benzoylPeroxideKg - 0.265) < 0.01);
  assert.equal(r.expectedDryGelKg, 243.9);
});

test("подбор гидрогеля: кислая среда — коллапс, нейтральная — набухание, БМЖ-06 первая", () => {
  assert.equal(recommendHydrogel({ pH: 4 }).regime, "коллапс");
  const r = recommendHydrogel({ pH: 7.5, saltMolL: 0.05, bivalentSalt: true });
  assert.equal(r.regime, "набухание");
  assert.equal(r.recommended, "БМЖ-06");
  assert.ok(r.warnings.some((w) => w.includes("CaCl₂")));
});

test("паспорт гидрогеля БМЖ-06 проверяет α, влажность и фракцию", () => {
  const p = checkBatch({ product: "БМЖ-06", batchNumber: "Г-001", date: "2027-06-01", measured: { alpha: 3500, moisturePct: 6.5, fraction05to2Pct: 93 } });
  assert.match(p.verdict, /ГОДНА/);
  const bad = checkBatch({ product: "БМЖ-06", batchNumber: "Г-002", date: "2027-06-02", measured: { alpha: 2000, moisturePct: 6.5, fraction05to2Pct: 93 } });
  assert.match(bad.verdict, /БРАК/);
});
