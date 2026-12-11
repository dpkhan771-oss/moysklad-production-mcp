// Рецептуры НИР «Обоснование концепции создания опытного производства сополимеров
// ненасыщенных полиэфирных смол…» (гос. рег. № 0118РКИ0213, отчёт 2018 г.).
// Данные — из таблиц 1, 6, 9, 10 отчёта; расчёт загрузки — по стехиометрии.

const M = { EG: 62.07, PG: 76.09, MA: 98.06, PA: 148.12, H2O: 18.015, BPO: 242.23, DMA: 121.18 };

const round = (x, d = 2) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);

/** Таблица 1: состав исходной смеси (моль) и выход полиэфира, катализатор — хлорид переходного металла, 403–413 К. */
export const NIR_POLYESTERS = {
  "п-ЭГМ": { glycol: "EG", glycolMol: 1.05, maMol: 1, paMol: 0, yieldPct: 98.6 },
  "п-ПГМ": { glycol: "PG", glycolMol: 1.05, maMol: 1, paMol: 0, yieldPct: 98.1 },
  "п-ЭГМФ": { glycol: "EG", glycolMol: 1.05, maMol: 0.7, paMol: 0.3, yieldPct: 98.9 },
  "п-ПГМФ": { glycol: "PG", glycolMol: 1.05, maMol: 0.7, paMol: 0.3, yieldPct: 98.2 },
};

/** Режим стадии поликонденсации по НИР. */
export const POLYCONDENSATION = { tempMinC: 130, tempMaxC: 140, molecularMass: 2500 };

/** Таблица 6: сополимеры полиэфир (М1) — ненасыщенная кислота (М2) с наибольшей влагосорбцией, 293 К, [ПБ] = [ДМА] = 4,1 моль/м³. */
export const HYDROGEL_GRADES = {
  "БМЖ-03": { m1Pct: 13.87, m2Pct: 86.13, yieldPct: 74.46, alpha: 1386.8 },
  "БМЖ-04": { m1Pct: 14.09, m2Pct: 85.91, yieldPct: 67.26, alpha: 1512.5 },
  "БМЖ-05": { m1Pct: 14.22, m2Pct: 85.78, yieldPct: 87.12, alpha: 1998.3 },
  "БМЖ-06": { m1Pct: 14.12, m2Pct: 85.88, yieldPct: 87.12, alpha: 3934.8 },
};

/** Смола со стиролом: оптимальное соотношение полиэфир : стирол = 60 : 40 мас.% (заключение НИР). */
export const RESIN_STYRENE_FRACTION = 0.4;

/**
 * Загрузка стадии поликонденсации на заданную массу полиэфира.
 * Вода реакции — 1 моль на 1 моль ангидрида (раскрытие цикла + этерификация).
 */
export function polyesterCharge(type, kgPolyester) {
  const r = NIR_POLYESTERS[type];
  if (!r) throw new Error(`Нет рецептуры «${type}». Доступны: ${Object.keys(NIR_POLYESTERS).join(", ")}`);
  const kg = Number(kgPolyester);
  if (!(kg > 0)) throw new Error("Масса полиэфира должна быть больше нуля");
  const g = { glycol: r.glycolMol * M[r.glycol], ma: r.maMol * M.MA, pa: r.paMol * M.PA };
  const water = (r.maMol + r.paMol) * M.H2O;
  const product = g.glycol + g.ma + g.pa - water;
  const k = kg / product;
  return {
    type,
    glycol: r.glycol === "PG" ? "1,2-пропиленгликоль" : "этиленгликоль",
    kg: { glycol: round(g.glycol * k, 1), maleicAnhydride: round(g.ma * k, 1), phthalicAnhydride: round(g.pa * k, 1) },
    reactionWaterKg: round(water * k, 1),
    chargeKg: round((g.glycol + g.ma + g.pa) * k, 1),
    labYieldPct: r.yieldPct,
    regime: POLYCONDENSATION,
  };
}

/** Растворение полиэфира в стироле: масса стирола и смолы. */
export function resinBatch(kgPolyester, styreneFraction = RESIN_STYRENE_FRACTION) {
  const kg = Number(kgPolyester);
  if (!(kg > 0)) throw new Error("Масса полиэфира должна быть больше нуля");
  if (!(styreneFraction >= 0.3 && styreneFraction <= 0.42)) {
    throw new Error("Доля стирола вне диапазона НИР 30–42 мас.%: выше — теряются конструкционные свойства, ниже — растёт вязкость");
  }
  const styrene = (kg * styreneFraction) / (1 - styreneFraction);
  return { polyesterKg: kg, styreneKg: round(styrene, 1), resinKg: round(kg + styrene, 1), styrenePct: round(styreneFraction * 100, 1) };
}

/**
 * Загрузка гидрогеля на массу полимер-мономерной смеси (полиэфир : акриловая кислота = 15 : 85).
 * Инициатор и активатор — 4,1 моль/м³ смеси; плотность смеси по умолчанию 1,05 кг/л.
 */
export function hydrogelBatch(kgMix, { grade = "БМЖ-06", polyesterPct = 15, densityKgL = 1.05 } = {}) {
  const g = HYDROGEL_GRADES[grade];
  if (!g) throw new Error(`Нет марки «${grade}». Доступны: ${Object.keys(HYDROGEL_GRADES).join(", ")}`);
  const kg = Number(kgMix);
  if (!(kg > 0)) throw new Error("Масса смеси должна быть больше нуля");
  const m3 = kg / densityKgL / 1000;
  return {
    grade,
    polyesterKg: round((kg * polyesterPct) / 100, 1),
    acrylicAcidKg: round((kg * (100 - polyesterPct)) / 100, 1),
    benzoylPeroxideKg: round((4.1 * m3 * M.BPO) / 1000, 3),
    dimethylanilineKg: round((4.1 * m3 * M.DMA) / 1000, 3),
    expectedDryGelKg: round((kg * g.yieldPct) / 100, 1),
    labAlpha: g.alpha,
    regime: { tempC: 20, layerMaxMm: 10, dryingTempC: 40 },
  };
}

/**
 * Подбор марки гидрогеля под условия применения по качественным закономерностям НИР:
 * при pH 2–6 набухание почти не меняется, при pH 6–9 резко растёт; соли NaCl/CaCl₂ и
 * органический растворитель его снижают (CaCl₂ сильнее). Возвращает ранжированные марки и предупреждения.
 */
export function recommendHydrogel({ pH, saltMolL = 0, bivalentSalt = false, organicSolventFraction = 0 } = {}) {
  const warnings = [];
  if (pH == null) throw new Error("Укажите pH среды применения");
  if (pH < 6) warnings.push("pH ниже 6: карбоксильные группы не ионизованы, гидрогель остаётся в сжатом состоянии");
  if (pH > 9) warnings.push("pH выше 9 — вне диапазона, изученного в НИР: нужна проверка на образце");
  if (saltMolL >= 0.01) warnings.push(`Соль ${bivalentSalt ? "CaCl₂ (бивалентная)" : "NaCl"} ${saltMolL} моль/л снижает набухание${bivalentSalt ? "; бивалентные ионы действуют сильнее" : ""}`);
  if (organicSolventFraction > 0) warnings.push("Органический растворитель в воде сжимает сетку геля");
  const ranked = Object.entries(HYDROGEL_GRADES)
    .sort((a, b) => b[1].alpha - a[1].alpha)
    .map(([grade, g]) => ({ grade, labAlpha: g.alpha, yieldPct: g.yieldPct }));
  return {
    regime: pH < 6 ? "коллапс" : pH <= 9 ? "набухание" : "не изучено",
    recommended: ranked[0].grade,
    ranked,
    warnings,
    note: "Количественный прогноз α строится по кривым НИР и уточняется по анализам опытных партий",
  };
}
