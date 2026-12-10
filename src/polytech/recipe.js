import { lookupMaterial } from "./materials.js";

const COALESCING_POWER = { coalescent: 1.0, cosolvent: 0.5 };

const round = (x, d = 2) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);

/**
 * Температура стеклования сополимера по уравнению Фокса: 1/Tg = Σ wi / Tgi.
 * monomers: [{ name, kg, tgK? }] — tgK берётся из справочника, если не задан.
 */
export function foxTg(monomers) {
  const rows = monomers.map((m) => {
    const props = lookupMaterial(m.name, { tgK: m.tgK, dHp: m.dHp });
    if (!props.tgK) throw new Error(`Нет Tg гомополимера для «${m.name}» — передайте tgK явно`);
    return { name: m.name, kg: Number(m.kg), tgK: props.tgK, dHp: props.dHp ?? null };
  });
  const total = rows.reduce((s, r) => s + r.kg, 0);
  if (!(total > 0)) throw new Error("Сумма мономеров должна быть больше нуля");
  const inv = rows.reduce((s, r) => s + r.kg / total / r.tgK, 0);
  const withHeat = rows.filter((r) => r.dHp);
  const dHpMix = withHeat.length === rows.length ? rows.reduce((s, r) => s + (r.kg / total) * r.dHp, 0) : null;
  return {
    tgK: round(1 / inv, 1),
    tgC: round(1 / inv - 273.15, 1),
    heatOfPolymerizationKJperKg: round(dHpMix, 0),
    composition: rows.map((r) => ({ name: r.name, kg: r.kg, massFraction: round(r.kg / total, 4), tgC: round(r.tgK - 273.15, 1) })),
  };
}

/**
 * Анализ рецептуры водно-дисперсионной краски.
 * components: [{ name, kg, price?, type?, solids?, density?, stage? }]
 * options: { binderMftC, minApplicationTempC, coalescentEffCPerPct, maxPvcPct, maxSilanePctOnBinder }
 */
export function analyzeRecipe(components, options = {}) {
  const opt = {
    binderMftC: null,
    minApplicationTempC: 10,
    coalescentEffCPerPct: 3.5, // снижение МТП, °C, на 1 % эффективного коалесцента от сухого связующего
    maxPvcPct: 40,
    maxPigmentBinderRatio: 2.0,
    maxSilanePctOnBinder: 3,
    ...options,
  };
  if (!Array.isArray(components) || components.length === 0) throw new Error("Пустая рецептура");

  const lines = components.map((c) => {
    const p = lookupMaterial(c.name, { type: c.type, solids: c.solids, density: c.density });
    const kg = Number(c.kg) || 0;
    const dryKg = kg * (p.solids ?? 0);
    const dryVolL = p.density ? dryKg / p.density : 0;
    const price = c.price != null ? Number(c.price) : null;
    return {
      name: c.name, stage: c.stage ?? null, kg, type: p.type, recognized: p.recognized,
      solids: p.solids ?? 0, density: p.density ?? null, dryKg, dryVolL,
      price, cost: price != null ? kg * price : null,
    };
  });

  const sum = (f, filter = () => true) => lines.filter(filter).reduce((s, l) => s + f(l), 0);
  const totalKg = sum((l) => l.kg);
  const pigmentKg = sum((l) => l.kg, (l) => l.type === "pigment");
  const pigmentVol = sum((l) => l.dryVolL, (l) => l.type === "pigment");
  const binderDryKg = sum((l) => l.dryKg, (l) => l.type === "binder");
  const binderVol = sum((l) => l.dryVolL, (l) => l.type === "binder");
  const solidsKg = sum((l) => l.dryKg);
  const effCoalKg = sum((l) => l.kg * (COALESCING_POWER[l.type] || 0));
  const silaneKg = sum((l) => l.kg, (l) => l.type === "silane");
  const priced = lines.filter((l) => l.cost != null);
  const costTotal = priced.reduce((s, l) => s + l.cost, 0);

  const pvc = pigmentVol + binderVol > 0 ? (pigmentVol / (pigmentVol + binderVol)) * 100 : null;
  const pbRatio = binderDryKg > 0 ? pigmentKg / binderDryKg : null;
  const coalPct = binderDryKg > 0 ? (effCoalKg / binderDryKg) * 100 : null;
  const silanePct = binderDryKg > 0 ? (silaneKg / binderDryKg) * 100 : null;

  let coalescentNeededPct = null;
  let filmMftEstimateC = null;
  if (opt.binderMftC != null && coalPct != null) {
    const target = opt.minApplicationTempC - 2;
    coalescentNeededPct = Math.max(0, (opt.binderMftC - target) / opt.coalescentEffCPerPct);
    filmMftEstimateC = opt.binderMftC - coalPct * opt.coalescentEffCPerPct;
  }

  const warnings = [];
  const unknown = lines.filter((l) => !l.recognized).map((l) => l.name);
  if (unknown.length) warnings.push(`Не распознаны (приняты как добавка, сухой остаток 100 %): ${unknown.join(", ")}. Передайте type/solids/density явно.`);
  if (binderDryKg === 0) warnings.push("В рецептуре не найдено связующее (дисперсия).");
  if (pvc != null && pvc > opt.maxPvcPct) warnings.push(`ОКП ${round(pvc, 1)} % выше ${opt.maxPvcPct} % — для промышленного пола мало связующего (истирание, следы шин, мокрая уборка).`);
  if (pbRatio != null && pbRatio > opt.maxPigmentBinderRatio) warnings.push(`Отношение пигмент : связующее ${round(pbRatio, 2)} > ${opt.maxPigmentBinderRatio}.`);
  if (coalescentNeededPct != null && coalPct < coalescentNeededPct) warnings.push(`Эффективного коалесцента ${round(coalPct, 1)} % на сухое связующее, а для МТП ${opt.binderMftC} °C и нанесения от +${opt.minApplicationTempC} °C нужно ≈ ${round(coalescentNeededPct, 1)} % — риск трещин и плохой плёнки.`);
  if (silanePct != null && silanePct > opt.maxSilanePctOnBinder) warnings.push(`Силан ${round(silanePct, 1)} % на сухое связующее — выше ${opt.maxSilanePctOnBinder} %: риск роста вязкости при хранении; обычно 1–3 %.`);
  if (silaneKg > 0 && pigmentKg > 0) {
    const carbonate = sum((l) => l.kg, (l) => /кальцит|мел|caco3|мрамор/i.test(l.name));
    if (carbonate / pigmentKg > 0.5) warnings.push("Больше половины наполнителя — карбонат кальция: силан с ним почти не связывается, эффективнее кварц/волластонит.");
  }
  if (priced.length && priced.length < lines.length) warnings.push(`Цены заданы не для всех позиций (${priced.length} из ${lines.length}) — себестоимость неполная.`);

  return {
    totalKg: round(totalKg, 3),
    solidsPct: round((solidsKg / totalKg) * 100, 1),
    pigmentKg: round(pigmentKg, 3),
    binderDryKg: round(binderDryKg, 3),
    pvcPct: round(pvc, 1),
    pigmentBinderRatio: round(pbRatio, 2),
    effectiveCoalescentPctOnBinder: round(coalPct, 1),
    coalescentNeededPctOnBinder: round(coalescentNeededPct, 1),
    filmMftEstimateC: round(filmMftEstimateC, 1),
    silanePctOnBinder: round(silanePct, 2),
    methanolFromSilanePct: round((silaneKg * 0.407 / totalKg) * 100, 3),
    rawMaterialCost: priced.length ? { total: round(costTotal, 2), perKg: round(costTotal / totalKg, 2), pricedLines: priced.length, totalLines: lines.length } : null,
    lines: lines.map((l) => ({ ...l, dryKg: round(l.dryKg, 3), dryVolL: round(l.dryVolL, 3), sharePct: round((l.kg / totalKg) * 100, 2), cost: round(l.cost, 2) })),
    warnings,
  };
}

/**
 * Масштабирование рецептуры до производственной партии (загрузочная ведомость).
 * Либо batchKg, либо reactorVolumeM3 (+ fillRatio, densityKgL).
 */
export function scaleBatch(components, { batchKg, reactorVolumeM3, fillRatio = 0.8, densityKgL = 1.0, precision = 1 } = {}) {
  const base = components.reduce((s, c) => s + Number(c.kg || 0), 0);
  if (!(base > 0)) throw new Error("Сумма рецептуры должна быть больше нуля");
  let target = batchKg;
  if (target == null) {
    if (reactorVolumeM3 == null) throw new Error("Задайте batchKg или reactorVolumeM3");
    if (fillRatio <= 0 || fillRatio > 0.9) throw new Error("fillRatio должен быть в пределах (0; 0,9] — над зеркалом нужен свободный объём");
    target = reactorVolumeM3 * 1000 * fillRatio * densityKgL;
  }
  const k = target / base;
  const step = 10 ** precision;
  const lines = components.map((c, i) => ({
    order: i + 1, stage: c.stage ?? null, name: c.name, kg: Math.round(Number(c.kg) * k * step) / step,
  }));
  const stages = [];
  for (const l of lines) {
    const key = l.stage ?? "—";
    let s = stages.find((x) => x.stage === key);
    if (!s) stages.push((s = { stage: key, items: [], kg: 0 }));
    s.items.push(l); s.kg = Math.round((s.kg + l.kg) * step) / step;
  }
  return { baseKg: base, batchKg: Math.round(target * step) / step, scaleFactor: Math.round(k * 1e5) / 1e5, stages, lines };
}
