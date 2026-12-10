// Экран оператора: простая HTML-страница со статусом реакторов (автообновление 5 с).
export const PANEL_HTML = `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>PolyTech — реакторы</title>
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font-family:Arial,sans-serif;background:#f4f5f7;margin:0;padding:16px;color:#222}h1{font-size:20px;margin:0 0 12px}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(360px,1fr));gap:16px}.card{background:#fff;border-radius:8px;padding:16px;box-shadow:0 1px 3px #0002}
.st{font-size:22px;font-weight:bold;padding:8px 12px;border-radius:6px;margin:8px 0;text-align:center}.ok{background:#e3f3e3;color:#1b5e20}.warn{background:#fff3cd;color:#8a6d00}.stop{background:#c62828;color:#fff}.na{background:#eee;color:#555}
table{width:100%;border-collapse:collapse;font-size:14px}td{padding:4px 2px;border-bottom:1px solid #eee}td:last-child{text-align:right;font-weight:bold}
.ev{font-size:12px;color:#555;max-height:120px;overflow:auto;margin-top:8px}</style></head><body>
<h1>PolyTech-Контроль · мониторинг реакторов</h1><div class="grid" id="g">загрузка…</div>
<script>
const f=(v,d=1)=>v==null?'—':Number(v).toFixed(d);
async function load(){try{const r=await fetch('/polytech/reactors');const list=await r.json();
document.getElementById('g').innerHTML=list.map(s=>{const c=s.current;const st=!s.batch?'na':!c?'na':c.status==='норма'?'ok':c.status==='внимание'?'warn':'stop';
const v=s.values||{};return '<div class="card"><b>'+s.name+'</b> · связь: '+s.connection+'<div class="st '+st+'">'+(s.batch?(c?c.status:'ожидание данных'):'партия не начата')+'</div>'
+(c&&c.reasons.length?'<div>'+c.reasons.join('; ')+'</div>':'')+'<table>'
+'<tr><td>Партия</td><td>'+(s.batch?s.batch.batchId:'—')+'</td></tr>'
+'<tr><td>Температура реактора, °C</td><td>'+f(v.reactorTempC)+'</td></tr>'
+'<tr><td>Рубашка вход / выход, °C</td><td>'+f(v.jacketInC)+' / '+f(v.jacketOutC)+'</td></tr>'
+'<tr><td>Подача мономера, кг/ч</td><td>'+f(v.monomerFeedKgH,0)+'</td></tr>'
+'<tr><td>Тепло реакции, кВт</td><td>'+f(c&&c.qReactionKW)+'</td></tr>'
+'<tr><td>Накопление мономера, кг (%)</td><td>'+f(c&&c.accumulatedKg)+' ('+f(c&&c.accumulationPct)+' %)</td></tr>'
+'<tr><td>MTSR при отказе охлаждения, °C</td><td>'+f(c&&c.mtsrC)+'</td></tr>'
+'<tr><td>Конверсия, %</td><td>'+f(c&&c.instantConversionPct)+'</td></tr>'
+'<tr><td>Блокировка подачи</td><td>'+(s.interlockEnabled?(s.interlockSent?'СРАБОТАЛА':'включена'):'выключена')+'</td></tr></table>'
+'<div class="ev">'+s.events.slice().reverse().map(e=>e.at.slice(11,19)+' '+e.message).join('<br>')+'</div></div>'}).join('')||'Реакторы не настроены (POLYTECH_REACTORS)'}
catch(e){document.getElementById('g').textContent='Нет связи с сервером: '+e.message}}
load();setInterval(load,5000);
</script></body></html>`;
