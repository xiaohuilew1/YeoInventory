// Every fixed value the database stores, written in full words exactly as the data dictionary lists them.
// The screens show the same words; the few places where a screen says it differently have their own label map here.

export const SIGN_IN_METHOD = ['Password', 'Google'] as const;
export const ACCOUNT_STATUS = ['Active', 'Deactivated', 'Locked'] as const;          // Administrator, General_Staff
export const OWNER_STATUS = ['Active', 'Deactivated'] as const;                      // Business_Owner is never Locked
export const ID_TYPE = ['IC', 'Passport'] as const;                                  // Administrator, General_Staff
export const RECORD_STATUS = ['Active', 'Archived'] as const;                        // Supplier, Ingredient, Menu_Item, Report
export const AVAILABILITY = ['Available', 'Unavailable'] as const;
export const MOVEMENT_TYPE = ['Restock', 'Deduction', 'Removal', 'Return'] as const;
export const ORDER_STATUS = ['Processing', 'Completed', 'Amended', 'Voided', 'Archived'] as const;
export const PO_STATUS = ['Draft', 'Awaiting Approval', 'Approved', 'Rejected', 'Received', 'Cancelled'] as const;
export const REPORT_TYPE = ['Business Performance', 'Inventory Health', 'Wastage Exceptions'] as const;
export const PERIOD_TYPE = ['Weekly', 'Monthly', 'Yearly', 'Date Range'] as const;
export const AUDIT_ACTION = ['Create', 'Update', 'Delete'] as const;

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

// the label for a key of a label map, e.g. label(GENDER, 'M') → "Male" (an unknown key shows as itself)
export function label<T extends Record<string, string>>(map: T, key: string) {
  return (map as Record<string, string>)[key] ?? key;
}

// is this text one of a list's values? e.g. oneOf(ORDER_STATUS, 'Completed')
export const oneOf = <T extends string>(list: readonly T[], v: unknown): v is T => (list as readonly unknown[]).includes(v);

// the 15 tables of the data dictionary (Audit_Log.Table_Name must be one of these)
export const TABLES = [
  'Business_Owner', 'Administrator', 'General_Staff', 'Ingredient', 'Batch', 'Stock_Movement', 'Menu_Item',
  'Recipe_Line', 'Order', 'Order_Item', 'Supplier', 'Purchase_Order', 'Purchase_Order_Line', 'Report', 'Audit_Log',
] as const;
export type TableName = (typeof TABLES)[number];

// the lists the system offers (each form also has "Others…" where the mock has it)
export const BUSINESS_TYPES = ['Mamak stall', 'Kopitiam', 'Café', 'Restaurant'];
export const POSITIONS = ['Cashier', 'Kitchen'];
export const INGREDIENT_CATEGORIES = ['Baking & Confectionery', 'Dairy & Chilled', 'Dry Goods & Pantry', 'Meat & Seafood', 'Vegetables & Herbs'];
export const MENU_CATEGORIES = ['Breakfast', 'Drinks', 'Mains', 'Pastries'];
export const STORAGE_LOCATIONS = [
  'Chiller 1 · Shelf 1', 'Chiller 1 · Shelf 2', 'Chiller 2 · Tray rack', 'Chiller 2 · Crisper',
  'Dry Store · Rack A', 'Dry Store · Rack B', 'Dry Store · Rack C', 'Freezer · Drawer 1',
];
export const PAYMENT_TERMS = ['COD', 'Net 7', 'Net 14', 'Net 30'];

// supplier lead time: stored as whole days 0 to 5, shown like the mock ("Same day", "1 day", "3 days")
export const LEAD_DAYS = [0, 1, 2, 3, 5];
export const leadLabel = (days: number) => (days === 0 ? 'Same day' : days === 1 ? '1 day' : `${days} days`);

// the largest values the DECIMAL columns hold: quantities are DECIMAL(10,3), money is DECIMAL(10,2)
export const MAX_QTY = 9999999.999;
export const MAX_AMOUNT = 99999999.99;
