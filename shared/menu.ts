// Menu rules used by both the browser and the API. The column rules come from the Menu_Item and
// Recipe_Line schemas (schemas.ts); messages are copied from the UI description.
import { Form, Errors, cleanForm } from './validate';
import { Menu_Item, Recipe_Line, fieldErrors, columnErrors, cleanText, noSpaces, sameName } from './schemas';
import { UNIT_GROUPS, MAX_RECIPE_LINES } from './codes';

// the dish form as it is checked and saved: name and category cleaned, no spaces in the price
export const cleanDish = (f: Form) => cleanForm(f, ['eName', 'eCat'], ['ePrice']);
// recipe lines as they are checked and saved: no spaces in the quantity
export const cleanRecipe = <T extends { qty: string | number }>(lines: T[]) => lines.map(l => ({ ...l, qty: noSpaces(l.qty) }));

// a recipe line: which ingredient, how much per serving, in which unit
export type RecipeLine = { ingredientId: string; qty: string | number; unit: string };

// an ingredient as the menu sees it: its unit, cost per unit and usable (not expired) stock
export type MenuIngredient = { id: string; name: string; unit: string; cost: number; stock: number; deleted: boolean; archived: boolean };

const groupOf = (unit: string) => UNIT_GROUPS.find(g => unit in g);

// the units a recipe line can use for an ingredient kept in `unit` (kg stock can be used in g, mg, oz or lb;
// a packaging unit such as a bottle only in bottles)
export const recipeUnits = (unit: string) => Object.keys(groupOf(unit) ?? { [unit]: 1 });

// the unit a new recipe line starts with: small amounts for bulk stock (kg → g, L → ml)
export const defaultRecipeUnit = (unit: string) => (unit === 'kg' ? 'g' : unit === 'L' ? 'ml' : unit);

// how much of the ingredient's own unit one serving uses (180 g of a kg ingredient = 0.18)
export function needed(line: { qty: string | number; unit: string }, ing: { unit: string }) {
  const group = groupOf(ing.unit);
  const factor = group && line.unit in group ? group[line.unit] / group[ing.unit] : 1;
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

// is this recipe line short? (ingredient gone or archived, or less usable stock than one serving needs)
export const isLacking = (line: RecipeLine, ing?: MenuIngredient) =>
  !ing || ing.deleted || ing.archived || ing.stock < needed(line, ing) - 1e-9;

// can one serving be made? Every menu item needs a recipe, and every ingredient enough usable stock for one serving.
// This decides Availability_Status: the system keeps it up to date (server/availability.ts).
export const canMake = (recipe: RecipeLine[], ings: Record<string, MenuIngredient>) =>
  recipe.length > 0 && recipe.every(l => !isLacking(l, ings[l.ingredientId]));

// how many servings the usable stock still covers
export const portions = (recipe: RecipeLine[], ings: Record<string, MenuIngredient>) =>
  recipe.length ? Math.min(...recipe.map(l => (ings[l.ingredientId] ? Math.floor(ings[l.ingredientId].stock / needed(l, ings[l.ingredientId]) + 1e-9) : 0))) : 0;

// the availability pill: archived > no recipe > lacking ingredients > how many can be made
export function availability(d: { archived: boolean; recipe: RecipeLine[] }, ings: Record<string, MenuIngredient>) {
  if (d.archived) return { state: 'arch', cls: 'archb', label: 'Archived' };
  if (!d.recipe.length) return { state: 'off', cls: 'offb', label: 'Unavailable · no recipe yet' };
  const missing = d.recipe.filter(l => isLacking(l, ings[l.ingredientId])).length;
  if (missing) return { state: 'off', cls: 'offb', label: `Unavailable · lack of ${missing} ingredient${missing === 1 ? '' : 's'}` };
  const n = portions(d.recipe, ings);
  if (n <= 5) return { state: 'on', cls: 'warn', label: `Only ${n} left` };
  return { state: 'on', cls: 'on', label: `Can make ${n} more` };
}

// what the dish check needs to know: other dish names, the company's menu categories, active ingredients
export type DishContext = { names: string[]; categories: string[]; ingredients: { id: string; unit: string }[] };

// add / edit a menu item
export function checkDish(f: Form, recipe: RecipeLine[], ctx: DishContext) {
  const cat = cleanText(f.eCat);
  const e: Errors = fieldErrors(Menu_Item, {
    Item_Name: cleanText(f.eName), Category: cat, Selling_Price: noSpaces(f.ePrice),
  }, { Item_Name: 'eName', Category: 'eCat', Selling_Price: 'ePrice' });

  // name: not already on this company's menu (Item_Name is unique per company; the cleaned names are compared)
  if (!e.eName && ctx.names.some(n => sameName(n, f.eName ?? ''))) e.eName = 'This dish is already on your menu';

  // category: one of the company's menu categories (added under Manage categories)
  if (!ctx.categories.length) e.eCat = 'Add a category first · Manage categories';
  else if (!ctx.categories.includes(cat)) e.eCat = 'Choose a category';

  // recipe: optional (without one the item stays Unavailable), at most 30 lines; each line an active ingredient
  // used once (the key is item + ingredient), a good amount (Recipe_Line.Quantity_Per_Serving) and a unit
  // that converts to the ingredient's unit
  const picked = recipe.filter(l => !!l.ingredientId || noSpaces(l.qty) !== '');
  const ids = picked.map(l => l.ingredientId);
  const bad = picked.find(l => !ctx.ingredients.some(i => i.id === l.ingredientId));
  const qtyError = picked.map(l => columnErrors(Recipe_Line, { Quantity_Per_Serving: noSpaces(l.qty) }).Quantity_Per_Serving).find(Boolean);
  const unitOk = (l: RecipeLine) => recipeUnits(ctx.ingredients.find(i => i.id === l.ingredientId)!.unit).includes(l.unit);
  if (picked.length > MAX_RECIPE_LINES) e.eRecipe = `A recipe can have at most ${MAX_RECIPE_LINES} ingredients`;
  else if (bad) e.eRecipe = 'Choose an ingredient from the list';
  else if (new Set(ids).size < ids.length) e.eRecipe = 'Each ingredient can only be used once in a recipe';
  else if (qtyError) e.eRecipe = qtyError;
  else if (picked.some(l => !unitOk(l))) e.eRecipe = 'Choose a unit that converts to the ingredient’s unit';
  return e;
}
