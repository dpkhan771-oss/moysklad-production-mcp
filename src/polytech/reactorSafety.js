// Калориметрический мониторинг накопления непрореагировавшего мономера
// при полунепрерывной (с дозировкой) радикальной полимеризации.
//
// Тепловой баланс реактора на каждом интервале между замерами:
//   Qr = Qохл + Qпод + Qакк − Pмеш
//   Qохл = mохл·cpохл·(Tвых − Tвх)       — тепло, снятое рубашкой
//   Qпод = mпод·cpпод·(Tr − Tпод)        — нагрев поступающей предэмульсии
//   Qакк = M·cp·dTr/dt                   — накопление тепла массой реактора
// Прореагировавший мономер: Δm = Qr·Δt / ΔHp.
// Накопление: A = (загружено + подано) − прореагировало.
// Адиабатический подъём при отказе охлаждения: ΔTad = A·ΔHp / (M·cp),
// MTSR = Tr + ΔTad (Stoessel). При MTSR ≥ Tmax — немедленно остановить подачу.

const round = (x, d = 2) => (Number.isFinite(x) ? Math.round(x * 10 ** d) / 10 ** d : null);

export function monitorAccumulation(samples, params) {
  const p = {
    initialMassKg: null,          // масса начальной загрузки реактора
    initialMonomerKg: 0,          // мономер в начальной загрузке (затравка)
    plannedMonomerKg: null,       // весь мономер по рецептуре
    cpMixKJkgK: 3.6,              // теплоёмкость реакционной массы
    coolantCpKJkgK: 4.18,         // теплоносителя (вода)
    feedCpKJkgK: 3.0,             // предэмульсии
    feedTempC: 25,
    dHpKJkg: 600,                 // теплота полимеризации смеси мономеров
    stirrerPowerKW: 0,
    tMaxC: 95,                    // максимально допустимая температура (MTT)
    accumWarnPct: 5,
    accumStopPct: 10,
    coolingCapacityKW: null,
    ...params,
  };
  if (!(p.initialMassKg > 0)) throw new Error("Задайте initialMassKg — массу начальной загрузки");
  if (!(p.plannedMonomerKg > 0)) throw new Error("Задайте plannedMonomerKg — массу мономеров по рецептуре");
  if (!Array.isArray(samples) || samples.length < 2) throw new Error("Нужно минимум два замера");

  const s = [...samples].sort((a, b) => a.tMin - b.tMin);
  let mass = p.initialMassKg;
  let fed = p.initialMonomerKg;
  let reacted = 0;
  const out = [];
  let firstStop = null;

  for (let i = 1; i < s.length; i++) {
    const a = s[i - 1], b = s[i];
    const dt = (b.tMin - a.tMin) * 60;
    if (!(dt > 0)) throw new Error(`Замеры ${i} и ${i + 1}: время должно возрастать`);
    const avg = (k) => ((Number(a[k]) || 0) + (Number(b[k]) || 0)) / 2;
    const tr = avg("reactorTempC");
    const monoFeedKgH = avg("monomerFeedKgH");
    const totalFeedKgH = a.totalFeedKgH != null || b.totalFeedKgH != null ? avg("totalFeedKgH") : monoFeedKgH;

    const qCool = (avg("coolantFlowKgH") / 3600) * p.coolantCpKJkgK * (avg("jacketOutC") - avg("jacketInC"));
    const qFeed = (totalFeedKgH / 3600) * p.feedCpKJkgK * (tr - p.feedTempC);
    const qAcc = (mass * p.cpMixKJkgK * ((Number(b.reactorTempC) - Number(a.reactorTempC)) / dt));
    const qr = Math.max(0, qCool + qFeed + qAcc - p.stirrerPowerKW);

    mass += (totalFeedKgH / 3600) * dt;
    fed += (monoFeedKgH / 3600) * dt;
    reacted = Math.min(fed, reacted + (qr * dt) / p.dHpKJkg);
    const accum = Math.max(0, fed - reacted);
    const accumPct = (accum / p.plannedMonomerKg) * 100;
    const dTad = (accum * p.dHpKJkg) / (mass * p.cpMixKJkgK);
    const mtsr = Number(b.reactorTempC) + dTad;

    let status = "норма";
    const reasons = [];
    if (mtsr >= p.tMaxC) reasons.push(`MTSR ${round(mtsr, 1)} °C ≥ ${p.tMaxC} °C`);
    if (accumPct >= p.accumStopPct) reasons.push(`накопление ${round(accumPct, 1)} % ≥ ${p.accumStopPct} %`);
    if (reasons.length) status = "СТОП ПОДАЧИ";
    else if (accumPct >= p.accumWarnPct || mtsr >= p.tMaxC - 10) {
      status = "внимание";
      reasons.push(accumPct >= p.accumWarnPct ? `накопление ${round(accumPct, 1)} % ≥ ${p.accumWarnPct} %` : `MTSR ${round(mtsr, 1)} °C близко к ${p.tMaxC} °C`);
    }
    const row = {
      tMin: b.tMin, reactorTempC: b.reactorTempC, qReactionKW: round(qr, 1), qCoolingKW: round(qCool, 1),
      monomerFedKg: round(fed, 1), monomerReactedKg: round(reacted, 1), accumulatedKg: round(accum, 1),
      accumulationPct: round(accumPct, 2), instantConversionPct: round(fed > 0 ? (reacted / fed) * 100 : 0, 1),
      adiabaticRiseC: round(dTad, 1), mtsrC: round(mtsr, 1), status, reasons,
    };
    if (status === "СТОП ПОДАЧИ" && !firstStop) firstStop = row;
    out.push(row);
  }

  const maxRow = out.reduce((m, r) => (r.mtsrC > m.mtsrC ? r : m), out[0]);
  const recommendation = {};
  if (p.coolingCapacityKW) {
    // стационарный режим без накопления: всё поданное реагирует, тепло снимается рубашкой
    recommendation.maxSafeMonomerFeedKgH = round((p.coolingCapacityKW / p.dHpKJkg) * 3600 * 0.8, 1);
    recommendation.note = "Подача мономера, при которой выделение тепла не превышает 80 % мощности охлаждения (запас 20 %).";
  }
  return {
    verdict: firstStop ? "СТОП ПОДАЧИ" : out.some((r) => r.status === "внимание") ? "внимание" : "норма",
    firstStopAtMin: firstStop?.tMin ?? null,
    maxMtsrC: maxRow.mtsrC, maxMtsrAtMin: maxRow.tMin,
    finalConversionPct: round((reacted / p.plannedMonomerKg) * 100, 1),
    recommendation, timeline: out,
  };
}
