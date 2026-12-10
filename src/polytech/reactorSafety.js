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

export const DEFAULT_MONITOR_PARAMS = {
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
};

/** Потоковый монитор: принимает замеры по одному (для работы с датчиками в реальном времени). */
export class AccumulationMonitor {
  constructor(params) {
    this.p = { ...DEFAULT_MONITOR_PARAMS, ...stripUndef(params) };
    if (!(this.p.initialMassKg > 0)) throw new Error("Задайте initialMassKg — массу начальной загрузки");
    if (!(this.p.plannedMonomerKg > 0)) throw new Error("Задайте plannedMonomerKg — массу мономеров по рецептуре");
    this.mass = this.p.initialMassKg;
    this.fed = this.p.initialMonomerKg;
    this.reacted = 0;
    this.prev = null;
    this.timeline = [];
    this.firstStop = null;
  }

  /** Добавляет замер; возвращает строку расчёта (или null для первого замера). */
  addSample(sample) {
    const b = normalize(sample);
    const a = this.prev;
    this.prev = b;
    if (!a) return null;
    const p = this.p;
    const dt = (b.tMin - a.tMin) * 60;
    if (!(dt > 0)) throw new Error(`Замер на ${b.tMin} мин: время должно возрастать`);
    const avg = (k) => (a[k] + b[k]) / 2;
    const tr = avg("reactorTempC");
    const monoFeedKgH = avg("monomerFeedKgH");
    const totalFeedKgH = a.totalFeedKgH != null && b.totalFeedKgH != null ? avg("totalFeedKgH") : monoFeedKgH;

    const qCool = (avg("coolantFlowKgH") / 3600) * p.coolantCpKJkgK * (avg("jacketOutC") - avg("jacketInC"));
    const qFeed = (totalFeedKgH / 3600) * p.feedCpKJkgK * (tr - p.feedTempC);
    const qAcc = this.mass * p.cpMixKJkgK * ((b.reactorTempC - a.reactorTempC) / dt);
    const qr = Math.max(0, qCool + qFeed + qAcc - p.stirrerPowerKW);

    this.mass += (totalFeedKgH / 3600) * dt;
    this.fed += (monoFeedKgH / 3600) * dt;
    this.reacted = Math.min(this.fed, this.reacted + (qr * dt) / p.dHpKJkg);
    const accum = Math.max(0, this.fed - this.reacted);
    const accumPct = (accum / p.plannedMonomerKg) * 100;
    const dTad = (accum * p.dHpKJkg) / (this.mass * p.cpMixKJkgK);
    const mtsr = b.reactorTempC + dTad;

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
      tMin: round(b.tMin, 2), reactorTempC: round(b.reactorTempC, 2), qReactionKW: round(qr, 1), qCoolingKW: round(qCool, 1),
      monomerFedKg: round(this.fed, 1), monomerReactedKg: round(this.reacted, 1), accumulatedKg: round(accum, 1),
      accumulationPct: round(accumPct, 2), instantConversionPct: round(this.fed > 0 ? (this.reacted / this.fed) * 100 : 0, 1),
      adiabaticRiseC: round(dTad, 1), mtsrC: round(mtsr, 1), status, reasons,
    };
    if (status === "СТОП ПОДАЧИ" && !this.firstStop) this.firstStop = row;
    this.timeline.push(row);
    return row;
  }

  summary() {
    const out = this.timeline;
    const maxRow = out.length ? out.reduce((m, r) => (r.mtsrC > m.mtsrC ? r : m), out[0]) : null;
    const recommendation = {};
    if (this.p.coolingCapacityKW) {
      recommendation.maxSafeMonomerFeedKgH = round((this.p.coolingCapacityKW / this.p.dHpKJkg) * 3600 * 0.8, 1);
      recommendation.note = "Подача мономера, при которой выделение тепла не превышает 80 % мощности охлаждения (запас 20 %).";
    }
    return {
      verdict: this.firstStop ? "СТОП ПОДАЧИ" : out.some((r) => r.status === "внимание") ? "внимание" : "норма",
      firstStopAtMin: this.firstStop?.tMin ?? null,
      maxMtsrC: maxRow?.mtsrC ?? null, maxMtsrAtMin: maxRow?.tMin ?? null,
      finalConversionPct: round((this.reacted / this.p.plannedMonomerKg) * 100, 1),
      recommendation,
    };
  }
}

/** Пакетный расчёт по готовому массиву замеров. */
export function monitorAccumulation(samples, params) {
  if (!Array.isArray(samples) || samples.length < 2) throw new Error("Нужно минимум два замера");
  const m = new AccumulationMonitor(params);
  for (const s of [...samples].sort((a, b) => a.tMin - b.tMin)) m.addSample(s);
  return { ...m.summary(), timeline: m.timeline };
}

function normalize(s) {
  const n = (v) => (v === undefined || v === null || v === "" ? 0 : Number(v));
  const out = {
    tMin: Number(s.tMin), reactorTempC: n(s.reactorTempC), jacketInC: n(s.jacketInC), jacketOutC: n(s.jacketOutC),
    coolantFlowKgH: n(s.coolantFlowKgH), monomerFeedKgH: n(s.monomerFeedKgH),
    totalFeedKgH: s.totalFeedKgH === undefined || s.totalFeedKgH === null ? null : Number(s.totalFeedKgH),
  };
  for (const [k, v] of Object.entries(out)) if (v !== null && !Number.isFinite(v)) throw new Error(`Замер: некорректное значение ${k}`);
  return out;
}
function stripUndef(o) { return Object.fromEntries(Object.entries(o || {}).filter(([, v]) => v !== undefined && v !== null)); }
