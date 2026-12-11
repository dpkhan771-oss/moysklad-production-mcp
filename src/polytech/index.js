// PolyTech — модуль технологических расчётов и контроля производства
// акриловых дисперсий, ЛКМ и ненасыщенных полиэфирных смол.
export { MATERIALS, lookupMaterial } from "./materials.js";
export { foxTg, analyzeRecipe, scaleBatch } from "./recipe.js";
export { monitorAccumulation } from "./reactorSafety.js";
export { SPECS, checkBatch } from "./qc.js";
export { NIR_POLYESTERS, HYDROGEL_GRADES, polyesterCharge, resinBatch, hydrogelBatch, recommendHydrogel } from "./nir.js";
export const POLYTECH_VERSION = "1.1.0";
