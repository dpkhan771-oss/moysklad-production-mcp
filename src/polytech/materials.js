// Справочник свойств сырья для технологических расчётов PolyTech.
// Порядок важен: срабатывает первое совпадение (например, «метакриловая
// кислота» проверяется раньше «акриловой кислоты», т.к. содержит её как подстроку).
//
// type:
//   water      — вода
//   binder     — плёнкообразующая дисперсия (solids — сухой остаток, density — плотность сухого полимера)
//   pigment    — пигменты и наполнители (входят в ОКП)
//   coalescent — коалесцент (эффективность 1,0)
//   cosolvent  — со-растворитель с частичной коалесцирующей способностью (бутилгликоль, 0,5)
//   solvent    — растворитель без коалесцирующего действия (МЭГ, аммиак)
//   silane     — силан (усилитель адгезии)
//   additive   — прочие добавки
//   monomer    — мономер (для расчёта Tg и тепла полимеризации)
//
// tgK  — температура стеклования гомополимера, К (справочные значения, Polymer Handbook)
// dHp  — теплота полимеризации, кДж/кг мономера (из молярных теплот, ΔHp/M)

export const MATERIALS = [
  // --- мономеры (проверяются первыми)
  { key: "MAA", pattern: /метакрилов\S*\s+кислот|\bmaa\b/i, type: "monomer", tgK: 501, dHp: 767, mw: 86.1 },
  { key: "MMA", pattern: /метилметакрилат|\bmma\b/i, type: "monomer", tgK: 378, dHp: 555, mw: 100.1 },
  { key: "MEMO", pattern: /метакрилоксипропил|\bmemo\b|kh-?570/i, type: "monomer", tgK: 263, dHp: 222, mw: 248.4 },
  { key: "BMA", pattern: /бутилметакрилат|\bbma\b/i, type: "monomer", tgK: 293, dHp: 422, mw: 142.2 },
  { key: "EHA", pattern: /этилгексилакрилат|\b2-?eha\b/i, type: "monomer", tgK: 223, dHp: 337, mw: 184.3 },
  { key: "BA", pattern: /бутилакрилат|\bba\b|\bn-?ba\b/i, type: "monomer", tgK: 219, dHp: 609, mw: 128.2 },
  { key: "AA", pattern: /акрилов\S*\s+кислот|\baa\b/i, type: "monomer", tgK: 379, dHp: 1069, mw: 72.1 },
  { key: "DAAM", pattern: /диацетонакриламид|\bdaam\b/i, type: "monomer", tgK: 350, dHp: 380, mw: 169.2 },
  { key: "ST", pattern: /стирол|styrene/i, type: "monomer", tgK: 373, dHp: 673, mw: 104.2 },

  // --- компоненты красок
  { key: "WATER", pattern: /(^|\s)вод|деминерализ|water/i, type: "water", solids: 0, density: 1.0 },
  { key: "BINDER", pattern: /дисперси|wa-?769|сд-?45|латекс|binder/i, type: "binder", solids: 0.45, density: 1.06 },
  { key: "TIO2", pattern: /диоксид\s+титана|tio2|tio₂|r-?996|рутил/i, type: "pigment", solids: 1, density: 4.1 },
  { key: "FEOX", pattern: /оксид\S*\s+железа|железоокис|iron\s+oxide/i, type: "pigment", solids: 1, density: 5.0 },
  { key: "CACO3", pattern: /кальцит|мрамор\S*\s+мук|\bмел\b|caco3/i, type: "pigment", solids: 1, density: 2.7 },
  { key: "QUARTZ", pattern: /кварц|quartz|silica/i, type: "pigment", solids: 1, density: 2.65 },
  { key: "TALC", pattern: /тальк|talc/i, type: "pigment", solids: 1, density: 2.75 },
  { key: "BARITE", pattern: /барит|baso4|barite/i, type: "pigment", solids: 1, density: 4.4 },
  { key: "WOLL", pattern: /волластонит/i, type: "pigment", solids: 1, density: 2.9 },
  { key: "COAL", pattern: /коалесцент|тексанол|texanol/i, type: "coalescent", solids: 0, density: 0.95 },
  { key: "BG", pattern: /бутилгликол|butyl\s*glycol/i, type: "cosolvent", solids: 0, density: 0.9 },
  { key: "MEG", pattern: /моноэтиленгликол|\bмэг\b|ethylene\s*glycol/i, type: "solvent", solids: 0, density: 1.11 },
  { key: "SILANE", pattern: /силан|h-?800|gptms|glymo/i, type: "silane", solids: 0.7, density: 1.07 },
  { key: "THICK", pattern: /загустит|hz\s*0?52|8116|thickener/i, type: "additive", solids: 0.3, density: 1.1 },
  { key: "DISP", pattern: /диспергатор|dispersant/i, type: "additive", solids: 0.4, density: 1.2 },
  { key: "WET", pattern: /смачиват|wetting/i, type: "additive", solids: 1, density: 1.0 },
  { key: "DEFOAM", pattern: /пеногас|defoam/i, type: "additive", solids: 1, density: 1.0 },
  { key: "BIOCIDE", pattern: /биоцид|biocide/i, type: "additive", solids: 0.1, density: 1.0 },
  { key: "PH", pattern: /регулятор\s+ph|\bph\b|аммиак|amp-?95|ammonia/i, type: "solvent", solids: 0, density: 0.95 },
];

const DEFAULT = { key: "UNKNOWN", type: "additive", solids: 1, density: 1.0 };

/** Подбирает свойства сырья по названию; override — явные свойства, имеющие приоритет. */
export function lookupMaterial(name, override = {}) {
  const found = MATERIALS.find((m) => m.pattern.test(String(name || "")));
  const base = found || DEFAULT;
  const { pattern, ...props } = base;
  return { ...props, recognized: Boolean(found), ...stripUndefined(override) };
}

function stripUndefined(obj) {
  return Object.fromEntries(Object.entries(obj || {}).filter(([, v]) => v !== undefined && v !== null));
}
