// Every fixed value the database stores, written in full words exactly as the data dictionary lists them.
// The screens show the same words; the few places where a screen says it differently have their own label map here.

export const SIGN_IN_METHOD = ['Password', 'Google'] as const;
export const ACCOUNT_STATUS = ['Active', 'Deactivated', 'Locked'] as const;          // Administrator, General_Staff
export const OWNER_STATUS = ['Active', 'Deactivated'] as const;                      // Business_Owner is never Locked
export const RECORD_STATUS = ['Active', 'Archived'] as const;                        // Supplier, Ingredient, Menu_Item
export const AVAILABILITY = ['Available', 'Unavailable'] as const;
export const MOVEMENT_TYPE = ['Restock', 'Deduction', 'Removal', 'Return'] as const;
export const ORDER_STATUS = ['Processing', 'Completed', 'Edited', 'Voided', 'Archived'] as const;
export const PO_STATUS = ['Draft', 'Awaiting Approval', 'Approved', 'Rejected', 'Received', 'Cancelled'] as const;
export const REPORT_TYPE = ['Business Performance', 'Inventory Health', 'Wastage Exceptions'] as const;
export const PERIOD_TYPE = ['Weekly', 'Monthly', 'Yearly', 'Date Range'] as const;
export const AUDIT_ACTION = ['Create', 'Update', 'Delete'] as const;
// the company's own lists (the Category table)
export const CATEGORY_TYPE = ['Ingredient', 'Menu', 'Location'] as const;

// the identity document is not stored: a Malaysian (MYS) always gives an IC number, everyone else a passport
export const ID_TYPE = ['IC', 'Passport'] as const;

// gender is the one value still stored as a letter
export const GENDER = { M: 'Male', F: 'Female' } as const;
// the audit badges read Add · Edit · Delete, as in the mocks
export const AUDIT_LABEL = { Create: 'Add', Update: 'Edit', Delete: 'Delete' } as const;

export type SignInMethod = (typeof SIGN_IN_METHOD)[number];
export type AccountStatus = (typeof ACCOUNT_STATUS)[number];
export type IdType = (typeof ID_TYPE)[number];
export type OrderStatus = (typeof ORDER_STATUS)[number];
export type PoStatus = (typeof PO_STATUS)[number];
export type MovementType = (typeof MOVEMENT_TYPE)[number];
export type AuditAction = (typeof AUDIT_ACTION)[number];
export type ReportType = (typeof REPORT_TYPE)[number];
export type PeriodType = (typeof PERIOD_TYPE)[number];
export type CategoryType = (typeof CATEGORY_TYPE)[number];

// the label for a key of a label map, e.g. label(GENDER, 'M') → "Male" (an unknown key shows as itself)
export function label<T extends Record<string, string>>(map: T, key: string) {
  return (map as Record<string, string>)[key] ?? key;
}

// is this text one of a list's values? e.g. oneOf(ORDER_STATUS, 'Completed')
export const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);

// the tables whose changes the audit log records (Audit_Log.Table_Name is one of these). Stock movements are
// never edited or deleted, so they are a history of their own and are not repeated in the audit log.
export const TABLES = [
  'Business_Owner', 'Administrator', 'General_Staff', 'Supplier', 'Ingredient', 'Menu_Item', 'Recipe_Line',
  'Orders', 'Order_Item', 'Purchase_Order', 'Purchase_Order_Line', 'Batch', 'Report', 'Category',
] as const;
export type TableName = (typeof TABLES)[number];
// every table that has an id column the system numbers
export type IdTable = TableName | 'Stock_Movement' | 'Audit_Log';

// the lists the system offers; a business type or a position may also be typed in under "Others"
export const BUSINESS_TYPES = [
  'Hawker stall', 'Food court stall', 'Food truck', 'Bakery', 'Café', 'Kopitiam', 'Mamak restaurant',
  'Fast food restaurant', 'Full-service restaurant', 'Catering service',
];
export const POSITIONS = ['Cashier', 'Waiter', 'Kitchen Helper', 'Cook', 'Barista', 'Storekeeper'];
export const PAYMENT_TERMS = ['COD', 'Net 7', 'Net 14', 'Net 30'];

// why stock was removed (Stock_Movement.Reason): "Others" is saved as the description typed in (5 to 255
// characters). "Count correction" is the reason a stock count saves.
export const REMOVAL_REASONS = ['Expired', 'Spoiled', 'Spilled', 'Damaged', 'Preparation error', 'Staff meal', 'Count correction', 'Others'] as const;
export const COUNT_CORRECTION = 'Count correction';
// every removal except a count correction is wastage (reports and alerts); a reason that isn't one of the
// fixed ones was typed in under "Others"
export const reasonGroup = (reason: string) => ((REMOVAL_REASONS as readonly string[]).includes(reason) ? reason : 'Others');

// the units an ingredient is kept in and a recipe line is written in
export const UNITS = [
  'mg', 'g', 'kg', 'oz', 'lb', 'ml', 'L', 'tsp', 'tbsp', 'cup', 'fl oz', 'gallon', 'pcs', 'dozen',
  'pack', 'box', 'bag', 'bottle', 'can', 'tin', 'jar', 'carton', 'tray', 'tub', 'sachet', 'bunch', 'slice', 'loaf', 'roll', 'sheet',
] as const;
// units that convert into each other, as the size of each in the group's base unit (g, ml, pcs);
// every other unit (pack, box, bottle ...) only matches itself
export const UNIT_GROUPS: Record<string, number>[] = [
  { mg: 0.001, g: 1, kg: 1000, oz: 28.349523125, lb: 453.59237 },
  { ml: 1, L: 1000, tsp: 4.92892159375, tbsp: 14.78676478125, cup: 236.5882365, 'fl oz': 29.5735295625, gallon: 3785.411784 },
  { pcs: 1, dozen: 12 },
];

// supplier lead time: whole days 0 to 90, shown as "Same day", "1 day", "3 days"
export const LEAD_MAX = 90;
export const leadLabel = (days: number) => (days === 0 ? 'Same day' : days === 1 ? '1 day' : `${days} days`);

// limits of the data dictionary
export const MAX_QTY = 9999999.999;            // every quantity is DECIMAL(10,3)
export const MAX_PRICE = 99999.99;             // a unit price or a selling price
export const MAX_ORDER_TOTAL = 999999.99;      // Orders.Total_Amount
export const MAX_PO_TOTAL = 9999999.99;        // Purchase_Order.Total_Amount
export const MAX_RECIPE_LINES = 30;
export const MAX_ORDER_ITEMS = 50;
export const MAX_PO_LINES = 50;
export const MAX_REPORT_DAYS = 366;
