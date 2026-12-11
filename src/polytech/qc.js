// Контроль качества партии по спецификациям (ТУ) и формирование паспорта.
// Диапазоны — стартовые, из технических данных проекта; утверждаются в ТУ.

export const SPECS = {
  "СД-45": {
    title: "Дисперсия акриловая самосшивающаяся СД-45",
    params: {
      solidsPct: { label: "Массовая доля нелетучих веществ, %", min: 44, max: 46 },
      pH: { label: "pH", min: 7.5, max: 8.8 },
      viscosityMPas: { label: "Вязкость по Брукфилду (#4, 60 об/мин, 25 °C), мПа·с", min: 1000, max: 4500 },
      mftC: { label: "МТП, °C", min: 45, max: 52 },
      coagulumPct: { label: "Коагулюм (сито 100 мкм), %", max: 0.05 },
      particleSizeNm: { label: "Средний размер частиц, нм", min: 60, max: 120 },
      residualMonomerPpm: { label: "Остаточные мономеры, ppm", max: 1000 },
    },
  },
  "Пол-37": {
    title: "Краска акриловая для бетонных полов «Пол-37»",
    params: {
      solidsPct: { label: "Массовая доля нелетучих веществ, %", min: 57, max: 61 },
      pH: { label: "pH", min: 8.0, max: 9.0 },
      viscosityKU: { label: "Вязкость по Стормеру, KU", min: 95, max: 110 },
      densityGml: { label: "Плотность, г/мл", min: 1.38, max: 1.50 },
      grindUm: { label: "Степень перетира, мкм", max: 40 },
      adhesionMPa: { label: "Адгезия к бетону (отрыв), МПа", min: 1.5 },
      dryToTouchMin: { label: "Высыхание до степени 3 при 20 °C, мин", max: 60 },
    },
  },
  "БМЖ-01": {
    title: "Смола полиэфирная ненасыщенная БМЖ-01 (п-ЭГМФ в стироле)",
    params: {
      viscosityMPas: { label: "Динамическая вязкость (Хепплер, 25 °C), мПа·с", min: 295, max: 345 },
      densityGml: { label: "Плотность при 23 °C, г/см³", min: 1.105, max: 1.116 },
      styrenePct: { label: "Содержание стирола, %", min: 40, max: 43 },
      gelTimeMin: { label: "Время желатинизации при 25 °C, мин", min: 7, max: 12 },
      exothermPeakC: { label: "Экзотермический пик при 80 °C, °C", min: 175, max: 190 },
      acidNumber: { label: "Кислотное число, мг KOH/г (внутренний норматив)", max: 35 },
    },
  },
  "БМЖ-02": {
    title: "Смола полиэфирная ненасыщенная БМЖ-02 (п-ПГМФ в стироле)",
    params: {
      viscosityMPas: { label: "Динамическая вязкость (Хепплер, 25 °C), мПа·с", min: 315, max: 385 },
      densityGml: { label: "Плотность при 23 °C, г/см³", min: 1.134, max: 1.149 },
      styrenePct: { label: "Содержание стирола, %", min: 40, max: 43 },
      gelTimeMin: { label: "Время желатинизации при 25 °C, мин", min: 9, max: 14 },
      exothermPeakC: { label: "Экзотермический пик при 80 °C, °C", min: 175, max: 200 },
      acidNumber: { label: "Кислотное число, мг KOH/г (внутренний норматив)", max: 35 },
    },
  },
  "БМЖ-06": {
    title: "Гидрогель влагосорбционный БМЖ-06 (полиэфир – акриловая кислота)",
    params: {
      alpha: { label: "Равновесная степень набухания α в воде (единицы отчёта НИР), не ниже 80 % лабораторной", min: 3148 },
      moisturePct: { label: "Влажность, %", max: 8 },
      fraction05to2Pct: { label: "Фракция 0,5–2 мм, %", min: 90 },
    },
  },
};

export function checkBatch({ product, batchNumber, date, measured, specOverride }) {
  const spec = specOverride || SPECS[product];
  if (!spec) throw new Error(`Нет спецификации для «${product}». Доступны: ${Object.keys(SPECS).join(", ")}`);
  const results = Object.entries(spec.params).map(([key, lim]) => {
    const v = measured?.[key];
    const range = lim.min != null && lim.max != null ? `${lim.min}–${lim.max}` : lim.min != null ? `не менее ${lim.min}` : `не более ${lim.max}`;
    if (v === undefined || v === null || v === "") return { key, label: lim.label, norm: range, value: null, result: "не измерено" };
    const n = Number(v);
    const ok = (lim.min == null || n >= lim.min) && (lim.max == null || n <= lim.max);
    return { key, label: lim.label, norm: range, value: n, result: ok ? "соответствует" : "НЕ СООТВЕТСТВУЕТ" };
  });
  const failed = results.filter((r) => r.result === "НЕ СООТВЕТСТВУЕТ");
  const missing = results.filter((r) => r.result === "не измерено");
  const verdict = failed.length ? "БРАК — партия не допускается к отгрузке" : missing.length ? "НЕ ЗАВЕРШЁН — есть неизмеренные показатели" : "ГОДНА — партия соответствует спецификации";
  const passport = [
    `ПАСПОРТ КАЧЕСТВА`,
    `${spec.title}`,
    `Партия № ${batchNumber || "—"} от ${date || "—"}`,
    ``,
    ...results.map((r, i) => `${i + 1}. ${r.label}: норма ${r.norm}; факт ${r.value ?? "—"} — ${r.result}`),
    ``,
    `Заключение: ${verdict}`,
  ].join("\n");
  return { product, batchNumber: batchNumber || null, verdict, failed: failed.map((r) => r.key), missing: missing.map((r) => r.key), results, passport };
}
