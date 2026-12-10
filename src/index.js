import express from "express";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import {
  listProcessingPlans,
  getProcessingPlanDetail,
  listProductionTasks,
  getProductionTaskDetail,
  getProfitByProduct,
  getMarginBySegment,
  getStockAll,
  listProducts,
  getCompanySettings,
  getReconciliationReport,
  listStores,
  listCounterparties,
  listShipmentsByStore,
} from "./moysklad.js";
import { foxTg, analyzeRecipe, scaleBatch, monitorAccumulation, checkBatch, SPECS } from "./polytech/index.js";
import { loadCollectors } from "./polytech/acquisition/collector.js";
import { PANEL_HTML } from "./polytech/acquisition/panel.js";

// Сборщики данных реакторов (Modbus TCP). Включаются, если задан путь к конфигурации.
const collectors = process.env.POLYTECH_REACTORS ? loadCollectors(process.env.POLYTECH_REACTORS) : new Map();
for (const c of collectors.values()) c.start();
function getCollector(id) {
  const c = collectors.get(id);
  if (!c) throw new Error(collectors.size ? `Нет реактора «${id}». Доступны: ${[...collectors.keys()].join(", ")}` : "Сбор данных не настроен: задайте POLYTECH_REACTORS (путь к config/reactors.json)");
  return c;
}

function buildServer() {
  const server = new McpServer({
    name: "moysklad-production",
    version: "1.0.0",
  });

  server.tool(
    "list_processing_plans",
    "Список технологических карт (техкарт) производства. Можно искать по названию. По умолчанию возвращает до 1000 карт; используй all=true, чтобы получить полный список за несколько запросов, либо offset для ручной постраничной навигации.",
    {
      search: z.string().optional().describe("Поиск по названию техкарты"),
      limit: z.number().int().min(1).max(1000).optional().describe("Максимум записей за один запрос (по умолчанию 1000)"),
      offset: z.number().int().min(0).optional().describe("Смещение для постраничной навигации"),
      all: z.boolean().optional().describe("Забрать все страницы целиком, игнорируя limit/offset"),
    },
    async ({ search, limit, offset, all }) => {
      const plans = await listProcessingPlans({ search, limit, offset, all });
      return { content: [{ type: "text", text: JSON.stringify(plans, null, 2) }] };
    }
  );

  server.tool(
    "get_processing_plan_detail",
    "Подробности техкарты: состав материалов (сырья) с нормами расхода и выпускаемая продукция. Используй для анализа и оптимизации производственных карт.",
    { id: z.string().describe("UUID техкарты, полученный из list_processing_plans") },
    async ({ id }) => {
      const detail = await getProcessingPlanDetail(id);
      return { content: [{ type: "text", text: JSON.stringify(detail, null, 2) }] };
    }
  );

  server.tool(
    "list_production_tasks",
    "Список производственных заданий (заказов на производство) с их статусом и количеством.",
    {
      momentFrom: z.string().optional().describe("Дата начала периода, формат YYYY-MM-DD HH:MM:SS"),
      momentTo: z.string().optional().describe("Дата конца периода, формат YYYY-MM-DD HH:MM:SS"),
    },
    async ({ momentFrom, momentTo }) => {
      const tasks = await listProductionTasks({ momentFrom, momentTo });
      return { content: [{ type: "text", text: JSON.stringify(tasks, null, 2) }] };
    }
  );

  server.tool(
    "get_production_task_detail",
    "Диагностика: подробности конкретного производственного задания, включая распознанные позиции выпускаемой продукции и сырых ключей объекта (для проверки реальных названий полей МойСклад).",
    { id: z.string().describe("UUID производственного задания, полученный из list_production_tasks") },
    async ({ id }) => {
      const detail = await getProductionTaskDetail(id);
      return { content: [{ type: "text", text: JSON.stringify(detail, null, 2) }] };
    }
  );

  server.tool(
    "get_profit_by_product",
    "Отчёт по марже и себестоимости для каждого товара за период (выручка, себестоимость, прибыль, % маржи).",
    {
      momentFrom: z.string().optional().describe("Начало периода, YYYY-MM-DD HH:MM:SS"),
      momentTo: z.string().optional().describe("Конец периода, YYYY-MM-DD HH:MM:SS"),
    },
    async ({ momentFrom, momentTo }) => {
      const rows = await getProfitByProduct({ momentFrom, momentTo });
      return { content: [{ type: "text", text: JSON.stringify(rows, null, 2) }] };
    }
  );

  server.tool(
    "get_margin_by_segment",
    "Маржинальность, сгруппированная по сегментам (категориям/группам товаров) за период.",
    {
      momentFrom: z.string().optional().describe("Начало периода, YYYY-MM-DD HH:MM:SS"),
      momentTo: z.string().optional().describe("Конец периода, YYYY-MM-DD HH:MM:SS"),
    },
    async ({ momentFrom, momentTo }) => {
      const rows = await getMarginBySegment({ momentFrom, momentTo });
      return { content: [{ type: "text", text: JSON.stringify(rows, null, 2) }] };
    }
  );

  server.tool(
    "list_stores",
    "Список складов организации (например, Астана, Алматы) с их ID. Используй storeId отсюда в get_stock_all, чтобы получить остатки по конкретному складу вместо суммы по всем сразу.",
    {},
    async () => {
      const stores = await listStores();
      return { content: [{ type: "text", text: JSON.stringify(stores, null, 2) }] };
    }
  );

  server.tool(
    "get_stock_all",
    "Остатки товаров на складах (сырьё и готовая продукция): количество, резерв, цена. Поиск по названию фильтруется на стороне сервера (МойСклад не поддерживает search для этого отчёта). Без storeId суммирует остатки по ВСЕМ складам сразу — передай storeId (см. list_stores), чтобы получить остатки только по одному складу (например, отдельно Астана и отдельно Алматы). Возвращает только позиции с ненулевым остатком — для товаров с нулевым остатком (полностью израсходованное сырьё/комплектующие) используй list_products и поле lastPurchasePrice.",
    {
      search: z.string().optional().describe("Поиск по названию товара (подстрока, без учёта регистра)"),
      storeId: z.string().optional().describe("UUID склада из list_stores — ограничить остатки одним складом"),
    },
    async ({ search, storeId }) => {
      const stock = await getStockAll({ search, storeId });
      return { content: [{ type: "text", text: JSON.stringify(stock, null, 2) }] };
    }
  );

  server.tool(
    "list_products",
    "Список товаров (справочник) с их ID, названием, кодом, артикулом и ценой последней закупки (lastPurchasePrice — учётная себестоимость на карточке товара, доступна даже при нулевом остатке, в отличие от get_stock_all). По умолчанию до 1000 записей за запрос; используй all=true, чтобы получить полный список за несколько запросов, либо offset для постраничной навигации.",
    {
      search: z.string().optional().describe("Поиск по названию товара"),
      limit: z.number().int().min(1).max(1000).optional().describe("Максимум записей за один запрос (по умолчанию 1000)"),
      offset: z.number().int().min(0).optional().describe("Смещение для постраничной навигации"),
      all: z.boolean().optional().describe("Забрать все страницы целиком, игнорируя limit/offset"),
    },
    async ({ search, limit, offset, all }) => {
      const products = await listProducts({ search, limit, offset, all });
      return { content: [{ type: "text", text: JSON.stringify(products, null, 2) }] };
    }
  );

  server.tool(
    "get_company_settings",
    "Настройки организации МойСклад: валюта, учёт себестоимости и прочие общие параметры.",
    {},
    async () => {
      const settings = await getCompanySettings();
      return { content: [{ type: "text", text: JSON.stringify(settings, null, 2) }] };
    }
  );

  server.tool(
    "list_counterparties",
    "Список контрагентов (покупатели, поставщики) с городом и адресом. Используй city для фильтра по городу (например 'Алматы') — ищет без учёта регистра по структурированному полю город и по текстовым адресам; такой поиск всегда забирает контрагентов постранично целиком, так как МойСклад не поддерживает серверный фильтр по городу. Без city — обычный список (до 1000 записей за запрос, offset для навигации, all=true — забрать всё).",
    {
      search: z.string().optional().describe("Поиск по названию контрагента (серверный поиск МойСклад)"),
      city: z.string().optional().describe("Фильтр по городу, например 'Алматы' (без учёта регистра, ищет и по структурированному полю, и по тексту адреса)"),
      limit: z.number().int().min(1).max(1000).optional().describe("Максимум записей за один запрос (по умолчанию 1000, игнорируется при указанном city)"),
      offset: z.number().int().min(0).optional().describe("Смещение для постраничной навигации (игнорируется при указанном city)"),
      all: z.boolean().optional().describe("Забрать все страницы целиком, игнорируя limit/offset"),
    },
    async ({ search, city, limit, offset, all }) => {
      const counterparties = await listCounterparties({ search, city, limit, offset, all });
      return { content: [{ type: "text", text: JSON.stringify(counterparties, null, 2) }] };
    }
  );

  server.tool(
    "list_shipments_by_store",
    "Отгруженный товар (реализованные позиции по проведённым отгрузкам-демандам) с конкретного склада за период: агрегирует количество по каждому товару и число отгрузок, в которых он встречался. Передай storeId (см. list_stores), например склад Алматы.",
    {
      storeId: z.string().describe("UUID склада из list_stores"),
      momentFrom: z.string().optional().describe("Начало периода, YYYY-MM-DD HH:MM:SS"),
      momentTo: z.string().optional().describe("Конец периода, YYYY-MM-DD HH:MM:SS"),
    },
    async ({ storeId, momentFrom, momentTo }) => {
      const report = await listShipmentsByStore({ storeId, momentFrom, momentTo });
      return { content: [{ type: "text", text: JSON.stringify(report, null, 2) }] };
    }
  );

  server.tool(
    "get_reconciliation_report",
    "Акт сверки взаиморасчётов с контрагентом за период: находит контрагента по названию, собирает отгрузки, приёмки, оплаты и возвраты, и строит таблицу с бегущим сальдо (начальный остаток, дебет/кредит по каждому документу, конечный остаток).",
    {
      counterpartyName: z.string().describe("Название контрагента для поиска, например 'ИП Хаузер'"),
      momentFrom: z.string().optional().describe("Начало периода, YYYY-MM-DD HH:MM:SS. Если не указано — начальный остаток считается нулевым"),
      momentTo: z.string().optional().describe("Конец периода, YYYY-MM-DD HH:MM:SS"),
    },
    async ({ counterpartyName, momentFrom, momentTo }) => {
      const report = await getReconciliationReport({ counterpartyName, momentFrom, momentTo });
      return { content: [{ type: "text", text: JSON.stringify(report, null, 2) }] };
    }
  );

  // ---------------- PolyTech: технологические расчёты ----------------
  const componentSchema = z.object({
    name: z.string().describe("Название компонента (по нему подбираются свойства из справочника)"),
    kg: z.number().describe("Количество, кг"),
    price: z.number().optional().describe("Цена, ₸/кг"),
    type: z.enum(["water", "binder", "pigment", "coalescent", "cosolvent", "solvent", "silane", "additive", "monomer"]).optional().describe("Явный тип, если справочник не распознал"),
    solids: z.number().optional().describe("Сухой остаток, доля 0–1"),
    density: z.number().optional().describe("Плотность сухого вещества, г/см³"),
    stage: z.string().optional().describe("Стадия загрузки (для загрузочной ведомости)"),
  });
  const json = (x) => ({ content: [{ type: "text", text: JSON.stringify(x, null, 2) }] });

  server.tool(
    "polytech_analyze_recipe",
    "PolyTech: анализ рецептуры водно-дисперсионной краски — ОКП, отношение пигмент:связующее, сухой остаток, эффективный коалесцент относительно МТП дисперсии, доля силана, метанол от силана, себестоимость сырья и предупреждения технолога.",
    {
      components: z.array(componentSchema).describe("Компоненты рецептуры"),
      binderMftC: z.number().optional().describe("МТП дисперсии, °C (например 50 для WA-769)"),
      minApplicationTempC: z.number().optional().describe("Минимальная температура нанесения, °C (по умолчанию 10)"),
      maxPvcPct: z.number().optional().describe("Предельная ОКП, % (по умолчанию 40 — промышленный пол)"),
    },
    async ({ components, ...options }) => json(analyzeRecipe(components, options))
  );

  server.tool(
    "polytech_analyze_processing_plan",
    "PolyTech: берёт техкарту из МоегоСклада (материалы и нормы), распознаёт сырьё и выполняет анализ рецептуры; по желанию подтягивает цены последней закупки товаров для себестоимости.",
    {
      id: z.string().describe("UUID техкарты из list_processing_plans"),
      withPrices: z.boolean().optional().describe("Подтянуть lastPurchasePrice из справочника товаров"),
      binderMftC: z.number().optional().describe("МТП дисперсии, °C"),
      minApplicationTempC: z.number().optional(),
    },
    async ({ id, withPrices, ...options }) => {
      const plan = await getProcessingPlanDetail(id);
      let prices = new Map();
      if (withPrices) {
        const products = await listProducts({ all: true });
        prices = new Map(products.map((p) => [p.name, p.lastPurchasePrice]));
      }
      const components = plan.materials.map((m) => ({ name: m.name, kg: Number(m.quantity) || 0, price: prices.get(m.name) ?? undefined }));
      return json({ plan: { id: plan.id, name: plan.name, products: plan.products }, analysis: analyzeRecipe(components, options) });
    }
  );

  server.tool(
    "polytech_fox_tg",
    "PolyTech: расчёт температуры стеклования сополимера по уравнению Фокса и средней теплоты полимеризации смеси мономеров (MMA, BA, МАК, АК, стирол, DAAM, MEMO, 2-EHA, BMA).",
    { monomers: z.array(z.object({ name: z.string(), kg: z.number(), tgK: z.number().optional().describe("Tg гомополимера, К — если мономера нет в справочнике") })) },
    async ({ monomers }) => json(foxTg(monomers))
  );

  server.tool(
    "polytech_scale_batch",
    "PolyTech: загрузочная ведомость — масштабирует рецептуру до массы партии или до объёма реактора с учётом коэффициента заполнения, с группировкой по стадиям.",
    {
      components: z.array(componentSchema),
      batchKg: z.number().optional().describe("Масса партии, кг"),
      reactorVolumeM3: z.number().optional().describe("Объём реактора/ёмкости, м³ (если batchKg не задан)"),
      fillRatio: z.number().optional().describe("Коэффициент заполнения, по умолчанию 0,8"),
      densityKgL: z.number().optional().describe("Плотность продукта, кг/л"),
    },
    async ({ components, ...opt }) => json(scaleBatch(components, opt))
  );

  server.tool(
    "polytech_monitor_reactor",
    "PolyTech: калориметрический контроль безопасности синтеза — по замерам температур реактора и рубашки, расхода теплоносителя и подачи мономера считает тепло реакции, накопление непрореагировавшего мономера, адиабатический подъём температуры и MTSR; выдаёт статус «норма / внимание / СТОП ПОДАЧИ».",
    {
      samples: z.array(z.object({
        tMin: z.number().describe("Время от начала, мин"),
        reactorTempC: z.number(), jacketInC: z.number(), jacketOutC: z.number(),
        coolantFlowKgH: z.number().describe("Расход теплоносителя через рубашку, кг/ч"),
        monomerFeedKgH: z.number().describe("Подача мономера, кг/ч"),
        totalFeedKgH: z.number().optional().describe("Общая подача предэмульсии, кг/ч"),
      })).min(2),
      initialMassKg: z.number().describe("Масса начальной загрузки, кг"),
      plannedMonomerKg: z.number().describe("Мономеры по рецептуре на партию, кг"),
      initialMonomerKg: z.number().optional(),
      dHpKJkg: z.number().optional().describe("Теплота полимеризации, кДж/кг (см. polytech_fox_tg)"),
      tMaxC: z.number().optional().describe("Максимально допустимая температура, °C"),
      coolingCapacityKW: z.number().optional().describe("Мощность охлаждения, кВт — для расчёта безопасной подачи"),
      accumWarnPct: z.number().optional(), accumStopPct: z.number().optional(),
    },
    async ({ samples, ...params }) => json(monitorAccumulation(samples, params))
  );

  server.tool(
    "polytech_check_batch",
    `PolyTech: проверка партии по спецификации и паспорт качества. Продукты: ${Object.keys(SPECS).join(", ")}.`,
    {
      product: z.string().describe("Код продукта: " + Object.keys(SPECS).join(", ")),
      batchNumber: z.string().optional(),
      date: z.string().optional(),
      measured: z.record(z.number()).describe("Измеренные показатели, ключи — как в спецификации (solidsPct, pH, viscosityMPas, mftC …)"),
    },
    async (args) => json(checkBatch(args))
  );

  server.tool(
    "polytech_reactor_status",
    "PolyTech: текущее состояние реакторов по данным датчиков в реальном времени — связь с контроллером, температуры, подача, накопление мономера, MTSR, статус «норма / внимание / СТОП ПОДАЧИ», последние события. Без id — все реакторы.",
    { id: z.string().optional().describe("ID реактора из конфигурации, например R2") },
    async ({ id }) => json(id ? getCollector(id).status() : [...collectors.values()].map((c) => c.status()))
  );

  server.tool(
    "polytech_reactor_start_batch",
    "PolyTech: начать контроль новой партии на реакторе (обнуляет баланс, открывает журнал партии).",
    {
      id: z.string().describe("ID реактора"),
      batchId: z.string().optional(), product: z.string().optional(),
      initialMassKg: z.number().describe("Масса начальной загрузки, кг"),
      plannedMonomerKg: z.number().describe("Мономеры на партию, кг"),
      initialMonomerKg: z.number().optional(), dHpKJkg: z.number().optional(), tMaxC: z.number().optional(),
    },
    async ({ id, ...params }) => json(getCollector(id).startBatch(params))
  );

  server.tool(
    "polytech_reactor_finish_batch",
    "PolyTech: завершить партию на реакторе — итог (вердикт, максимум MTSR, конверсия) записывается в журнал.",
    { id: z.string() },
    async ({ id }) => json(getCollector(id).stopBatch())
  );

  return server;
}

const app = express();
app.use(express.json());

app.get("/health", (req, res) => res.json({ status: "ok" }));

// ---------------- PolyTech: экран оператора и API реакторов ----------------
function requireToken(req, res, next) {
  const token = process.env.POLYTECH_API_TOKEN;
  if (token && req.get("authorization") !== `Bearer ${token}`) return res.status(401).json({ error: "нужен токен" });
  next();
}
app.get("/polytech/panel", (req, res) => res.type("html").send(PANEL_HTML));
app.get("/polytech/reactors", (req, res) => res.json([...collectors.values()].map((c) => c.status())));
app.get("/polytech/reactors/:id", (req, res) => {
  try { res.json(getCollector(req.params.id).status()); } catch (e) { res.status(404).json({ error: e.message }); }
});
app.post("/polytech/reactors/:id/batch", requireToken, (req, res) => {
  try { res.json(getCollector(req.params.id).startBatch(req.body || {})); } catch (e) { res.status(400).json({ error: e.message }); }
});
app.post("/polytech/reactors/:id/batch/finish", requireToken, (req, res) => {
  try { res.json(getCollector(req.params.id).stopBatch()); } catch (e) { res.status(400).json({ error: e.message }); }
});

app.post("/mcp", async (req, res) => {
  try {
    const server = buildServer();
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined,
    });
    res.on("close", () => {
      transport.close();
      server.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) {
      res.status(500).json({ error: err.message });
    }
  }
});

const port = process.env.PORT || process.env.HTTP_PORT || 3000;
app.listen(port, () => {
  console.log(`moysklad-production-mcp слушает порт ${port}`);
});
