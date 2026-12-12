// The trend insight of a report, written by the AI service (Groq) from the report's key figures. It is advice
// only. When the service isn't set up (GROQ_API_KEY), is slow (8 seconds) or fails, the template insight from
// shared/insights.ts is used instead, so every report always has one.
import { insightFor, esc } from '../shared/insights';
import { rangeLabel } from '../shared/reports';

// the figures the AI sees: totals and the top few rows, never names of people
function keyFigures(type: string, d: any) {
  if (type === 'Business Performance') {
    return { orders: d.current.orders, itemsSold: d.current.items, sales: d.current.sales, ingredientCost: d.current.cost,
      previousOrders: d.previous.orders, previousSales: d.previous.sales,
      topItems: d.dishes.slice(0, 5).map((x: any) => ({ item: x.n, sold: x.sold, previous: x.prev, revenue: x.revenue })),
      categoryShare: d.categories.slice(0, 5) };
  }
  if (type === 'Inventory Health') {
    return { closingValue: d.closingValue, usedByOrdersValue: d.usedValue, wastedValue: d.wastedValue, outOfStock: d.stockOuts.slice(0, 5),
      expiringWithin7Days: d.expiringSoon, mostUsed: d.usage.slice(0, 5),
      movement: d.movement.slice(0, 8).map((m: any) => ({ ingredient: m.name, unit: m.unit, opening: m.opening, received: m.received, used: m.used, wasted: m.wasted, countCorrection: m.adjusted, closing: m.closing })) };
  }
  return { totalWastedValue: d.total, usedByOrdersValue: d.usedValue, byReason: d.reasons.slice(0, 6), byIngredient: d.ingredients.slice(0, 6), events: d.events.length };
}

// plain text from the AI, made safe to show: no HTML, **bold** becomes <b>, narrow spaces become normal ones
function clean(text: string) {
  return esc(text.replace(/ | /g, ' ').replace(/\s+/g, ' ').trim().slice(0, 700))
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/\*/g, '');
}

export async function writeInsight(type: string, data: any, from: string, to: string) {
  const template = insightFor(type, data);
  const key = process.env.GROQ_API_KEY;
  if (!key) return template;
  const model = process.env.GROQ_MODEL || 'openai/gpt-oss-20b';
  // a reasoning model (gpt-oss) thinks before it answers and the thinking counts toward max_tokens: keep it short
  // and leave it out of the reply, or the budget runs out and the answer comes back empty
  const reasoning = /gpt-oss/i.test(model) ? { reasoning_effort: 'low', include_reasoning: false } : {};
  try {
    const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(8000),
      body: JSON.stringify({
        model, ...reasoning,
        temperature: 0.3, max_tokens: 1024,
        messages: [
          { role: 'system', content: 'You advise the owner of a small Malaysian restaurant. Write 2 or 3 short sentences of trend insight from the report figures given. Mention the most important number, a trend or comparison, and one practical suggestion. Money is in RM. Use **bold** for at most three key figures or names. No lists, no headings, no greeting.' },
          { role: 'user', content: `${type} report for ${rangeLabel(from, to)}:\n${JSON.stringify(keyFigures(type, data))}` },
        ],
      }),
    });
    if (!res.ok) return template;
    const json: any = await res.json();
    const text = String(json?.choices?.[0]?.message?.content ?? '').trim();
    return text.length >= 20 ? clean(text) : template;
  } catch {
    return template;
  }
}
