// Menu rules used by both the browser and the API. The column rules come from the Menu_Item and
// Recipe_Line schemas (schemas.ts); messages are copied from design/menu.html.
import { Form, Errors } from './validate';
import { Menu_Item, Recipe_Line, fieldErrors, columnErrors } from './schemas';
import { MENU_CATEGORIES } from './codes';

// a recipe line: which ingredient, how much per serving, in which unit
export type RecipeLine = { ingredientId: string; qty: string | number; unit: string };

// an ingredient as the menu sees it: its unit, cost per unit and usable stock
export type MenuIngredient = { id: string; name: string; unit: string; cost: number; stock: number; deleted: boolean; archived: boolean };

// units that convert into each other, as a size in the smallest unit (g ↔ kg, ml ↔ l; pcs stays pcs)
const FAMILIES: Record<string, number>[] = [{ mg: 0.001, g: 1, kg: 1000 }, { ml: 1, l: 1000 }];
const familyOf = (unit: string) => FAMILIES.find(f => unit in f);

// the units a recipe line can use for an ingredient kept in `unit` (kg stock can be used in g or mg)
export const recipeUnits = (unit: string) => Object.keys(familyOf(unit) ?? { [unit]: 1 });

// the unit a new recipe line starts with: small amounts for bulk stock (kg → g, l → ml)
export const defaultRecipeUnit = (unit: string) => (unit === 'kg' ? 'g' : unit === 'l' ? 'ml' : unit);

// how much of the ingredient's own unit one serving uses (180 g of a kg ingredient = 0.18)
export function needed(line: { qty: string | number; unit: string }, ing: { unit: string }) {
  const family = familyOf(ing.unit);
  const factor = family && line.unit in family ? family[line.unit] / family[ing.unit] : 1;
  return Number(line.qty) * factor;
}

// the recipe lines that are filled in: an ingredient and a quantity above 0
export const completeLines = (recipe: RecipeLine[]) =>
  recipe.filter(l => !!l.ingredientId && isFinite(Number(l.qty)) && Number(l.qty) > 0);

// total ingredient cost of one serving
export const dishCost = (recipe: RecipeLine[], ings: Record<string, MenuIngredient>) =>
  completeLines(recipe).reduce((sum, l) => sum + (ings[l.ingredientId] ? ings[l.ingredientId].cost * needed(l, ings[l.ingredientId]) : 0), 0);

// margin in percent: how much of the price is left after ingredient cost
export const marginOf = (price: number, cost: number) => (price > 0 ? ((price - cost) / price) * 100 : 0);

// is this recipe line short? (ingredient deleted, or less stock than one serving needs)
export const isLacking = (line: RecipeLine, ing?: MenuIngredient) => !ing || ing.deleted || ing.stock < needed(line, ing) - 1e-9;

// the availability pill: archived > switched off > lacking ingredients > how many can be made
export function availability(d: { archived: boolean; available: boolean; recipe: RecipeLine[] }, ings: Record<string, MenuIngredient>) {
  if (d.archived) return { state: 'arch', cls: 'archb', label: 'Archived' };
  if (!d.available) return { state: 'off', cls: 'offb', label: 'Unavailable' };
  const missing = d.recipe.filter(l => isLacking(l, ings[l.ingredientId])).length;
  if (missing) return { state: 'off', cls: 'offb', label: `Unavailable · lack of ${missing} ingredient${missing === 1 ? '' : 's'}` };
  const portions = Math.min(...d.recipe.map(l => Math.floor(ings[l.ingredientId].stock / needed(l, ings[l.ingredientId]) + 1e-9)));
  if (portions <= 5) return { state: 'on', cls: 'warn', label: `Only ${portions} left` };
  return { state: 'on', cls: 'on', label: `Can make ${portions} more` };
}

// the categories to choose from: the system's list plus any typed under "Others"
export const menuCategoryChoices = (inUse: string[]) => [...new Set([...MENU_CATEGORIES, ...inUse])].sort();

// what the dish check needs to know: other dish names, categories, ingredients that can be used
export type DishContext = { names: string[]; categories: string[]; ingredients: { id: string; unit: string }[] };

// add / edit a menu item
export function checkDish(f: Form, recipe: RecipeLine[], ctx: DishContext) {
  const cat = (f.eCat ?? '').trim(), newCat = (f.eCatNew ?? '').trim();
  const e: Errors = fieldErrors(Menu_Item, {
    Item_Name: (f.eName ?? '').trim(), Category: cat === '__new' ? newCat : cat, Selling_Price: (f.ePrice ?? '').trim(),
  }, { Item_Name: 'eName', Category: 'eCat', Selling_Price: 'ePrice' });

  // name: not already on this shop's menu (Item_Name is unique per shop)
  if (!e.eName && ctx.names.includes((f.eName ?? '').trim().toLowerCase())) e.eName = 'This dish is already on your menu';

  // category: one from the list, or a new one under "Others" (a new one must not already exist)
  if (cat === '__new') {
    if (!newCat) e.eCat = 'Give the new category a name';
    else if (!e.eCat && ctx.categories.some(c => c.toLowerCase() === newCat.toLowerCase())) e.eCat = 'That category already exists';
  } else if (!ctx.categories.includes(cat)) e.eCat = 'Choose a category';

  // recipe: at least one filled-in line; each a real ingredient, used once (the key is item + ingredient),
  // a good amount (Recipe_Line.Quantity_Per_Serving) and a unit that converts to the ingredient's unit
  // (a line with an ingredient picked must have a good quantity; fully empty lines are ignored, as in the mock)
  const lines = completeLines(recipe);
  const picked = recipe.filter(l => !!l.ingredientId);
  const ids = picked.map(l => l.ingredientId);
  const bad = picked.find(l => !ctx.ingredients.some(i => i.id === l.ingredientId));
  const qtyError = picked.map(l => columnErrors(Recipe_Line, { Quantity_Per_Serving: String(l.qty).trim() }).Quantity_Per_Serving).find(Boolean);
  const unitOk = (l: RecipeLine) => recipeUnits(ctx.ingredients.find(i => i.id === l.ingredientId)!.unit).includes(l.unit);
  if (!lines.length) e.eRecipe = 'Add at least one recipe line with an ingredient and a quantity above 0';
  else if (bad) e.eRecipe = 'Choose an ingredient from the list';
  else if (new Set(ids).size < ids.length) e.eRecipe = 'Each ingredient can only be used once in a recipe';
  else if (qtyError) e.eRecipe = qtyError;
  else if (lines.some(l => !unitOk(l))) e.eRecipe = 'Choose a unit that converts to the ingredient’s unit';
  return e;
}
