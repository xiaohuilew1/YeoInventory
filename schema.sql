-- Yeo Inventory database, built from the data dictionary (15 tables).
-- The API runs this file on start, so it is safe to run again (it only creates what is missing).
-- To rebuild everything from this file, run `npm run db:reset` (it deletes all data first).
--
-- CHECK constraints are the last line of defence; the API checks every rule first and explains it.
-- Fixed values are stored as full words ("Active", "Awaiting Approval"), compared exactly (COLLATE utf8mb4_bin).
-- Rules that depend on today's date (not later than today, earlier than today, at least 18 years old)
-- can't be a CHECK in MySQL, so only the API enforces those.
-- Quantities are DECIMAL(10,3): 0.000 to 9,999,999.999. Money is DECIMAL(10,2): up to 99,999,999.99.

CREATE DATABASE IF NOT EXISTS yeo_inventory CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE yeo_inventory;

-- the business owner account and the company they registered
CREATE TABLE IF NOT EXISTS Business_Owner (
  Business_Owner_ID CHAR(6) NOT NULL PRIMARY KEY,
  Owner_Name VARCHAR(100) NOT NULL,
  Email VARCHAR(254) NOT NULL UNIQUE,
  Password_Hash VARCHAR(255) NULL,
  Google_ID VARCHAR(255) NULL UNIQUE,
  Sign_In_Method VARCHAR(10) NOT NULL,
  Company_Name VARCHAR(100) NOT NULL,
  Business_Type VARCHAR(30) NOT NULL,
  Company_Address VARCHAR(255) NOT NULL,
  Company_Contact_No VARCHAR(16) NOT NULL,
  Company_Code CHAR(8) NOT NULL UNIQUE,
  Failed_Attempts INTEGER NOT NULL DEFAULT 0,
  Locked_Until DATETIME NULL,
  Status VARCHAR(12) NOT NULL DEFAULT 'Active',
  Created_Date DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT bo_id CHECK (Business_Owner_ID REGEXP '^BO[0-9]{4}$'),
  CONSTRAINT bo_name CHECK (CHAR_LENGTH(Owner_Name) BETWEEN 2 AND 100 AND Owner_Name REGEXP '^[[:alpha:] /@''.-]+$'),
  CONSTRAINT bo_email CHECK (CHAR_LENGTH(Email) BETWEEN 6 AND 254 AND Email REGEXP '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
  CONSTRAINT bo_method CHECK (Sign_In_Method COLLATE utf8mb4_bin IN ('Password', 'Google')),
  CONSTRAINT bo_password CHECK (Sign_In_Method <> 'Password' OR Password_Hash IS NOT NULL),
  CONSTRAINT bo_google CHECK (Sign_In_Method <> 'Google' OR Google_ID IS NOT NULL),
  CONSTRAINT bo_company CHECK (CHAR_LENGTH(Company_Name) BETWEEN 2 AND 100),
  CONSTRAINT bo_type CHECK (CHAR_LENGTH(Business_Type) BETWEEN 2 AND 30),
  CONSTRAINT bo_address CHECK (CHAR_LENGTH(Company_Address) BETWEEN 2 AND 255),
  -- E.164: + followed by 7 to 15 digits
  CONSTRAINT bo_phone CHECK (Company_Contact_No REGEXP '^[+][1-9][0-9]{6,14}$'),
  CONSTRAINT bo_code CHECK (Company_Code REGEXP '^YEO-[0-9]{4}$'),
  CONSTRAINT bo_attempts CHECK (Failed_Attempts BETWEEN 0 AND 3),
  CONSTRAINT bo_locked CHECK (Locked_Until IS NULL OR Failed_Attempts = 3),
  CONSTRAINT bo_status CHECK (Status COLLATE utf8mb4_bin IN ('Active', 'Deactivated'))
);

-- administrator accounts the business owner creates (sign in with email + password, or Google)
CREATE TABLE IF NOT EXISTS Administrator (
  Administrator_ID CHAR(6) NOT NULL PRIMARY KEY,
  Admin_Name VARCHAR(100) NOT NULL,
  Email VARCHAR(254) NOT NULL UNIQUE,
  Password_Hash VARCHAR(255) NULL,
  Google_ID VARCHAR(255) NULL UNIQUE,
  Sign_In_Method VARCHAR(10) NOT NULL,
  ID_Type VARCHAR(8) NOT NULL,
  ID_No VARCHAR(20) NOT NULL,
  Gender CHAR(1) NOT NULL,
  Date_Of_Birth DATE NOT NULL,
  Nationality CHAR(3) NOT NULL,
  Phone_No VARCHAR(16) NOT NULL,
  Failed_Attempts INTEGER NOT NULL DEFAULT 0,
  Status VARCHAR(12) NOT NULL DEFAULT 'Active',
  Created_Date DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  Business_Owner_ID CHAR(6) NOT NULL,
  FOREIGN KEY (Business_Owner_ID) REFERENCES Business_Owner(Business_Owner_ID),
  -- an IC or passport number is unique together with the nationality it belongs to
  UNIQUE KEY one_id_per_nationality (Nationality, ID_No),
  CONSTRAINT ad_id CHECK (Administrator_ID REGEXP '^AD[0-9]{4}$'),
  CONSTRAINT ad_name CHECK (CHAR_LENGTH(Admin_Name) BETWEEN 2 AND 100 AND Admin_Name REGEXP '^[[:alpha:] /@''.-]+$'),
  CONSTRAINT ad_email CHECK (CHAR_LENGTH(Email) BETWEEN 6 AND 254 AND Email REGEXP '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
  CONSTRAINT ad_method CHECK (Sign_In_Method COLLATE utf8mb4_bin IN ('Password', 'Google')),
  CONSTRAINT ad_password CHECK (Sign_In_Method <> 'Password' OR Password_Hash IS NOT NULL),
  CONSTRAINT ad_google CHECK (Sign_In_Method <> 'Google' OR Google_ID IS NOT NULL),
  CONSTRAINT ad_id_type CHECK (ID_Type COLLATE utf8mb4_bin IN ('IC', 'Passport')),
  -- a Malaysian (MYS) always gives an IC
  CONSTRAINT ad_id_mys CHECK (Nationality <> 'MYS' OR ID_Type = 'IC'),
  -- IC: 12 digits YYMMDDPB###G whose first 6 digits are the date of birth · Passport: 5 to 20 capital letters and digits
  CONSTRAINT ad_id_no CHECK (
    (ID_Type = 'IC' AND ID_No REGEXP '^[0-9]{12}$'
      AND LEFT(ID_No, 6) = CONCAT(LPAD(MOD(YEAR(Date_Of_Birth), 100), 2, '0'), LPAD(MONTH(Date_Of_Birth), 2, '0'), LPAD(DAY(Date_Of_Birth), 2, '0')))
    OR (ID_Type = 'Passport' AND ID_No COLLATE utf8mb4_bin REGEXP '^[A-Z0-9]{5,20}$')),
  CONSTRAINT ad_gender CHECK (Gender COLLATE utf8mb4_bin IN ('M', 'F')),
  -- ISO 3166-1 alpha-3 country code: MYS, IDN, BGD ...
  CONSTRAINT ad_nationality CHECK (Nationality COLLATE utf8mb4_bin REGEXP '^[A-Z]{3}$'),
  CONSTRAINT ad_phone CHECK (Phone_No REGEXP '^[+][1-9][0-9]{6,14}$'),
  CONSTRAINT ad_attempts CHECK (Failed_Attempts BETWEEN 0 AND 3),
  CONSTRAINT ad_status CHECK (Status COLLATE utf8mb4_bin IN ('Active', 'Deactivated', 'Locked'))
);

-- general staff profiles that sign in with a 6 digit PIN on a shop device
CREATE TABLE IF NOT EXISTS General_Staff (
  General_Staff_ID CHAR(6) NOT NULL PRIMARY KEY,
  Staff_Name VARCHAR(100) NOT NULL,
  Email VARCHAR(254) NOT NULL UNIQUE,
  PIN_Hash VARCHAR(255) NOT NULL,
  ID_Type VARCHAR(8) NOT NULL,
  ID_No VARCHAR(20) NOT NULL,
  Gender CHAR(1) NOT NULL,
  Date_Of_Birth DATE NOT NULL,
  Nationality CHAR(3) NOT NULL,
  Phone_No VARCHAR(16) NOT NULL,
  Position VARCHAR(20) NOT NULL,
  Failed_Attempts INTEGER NOT NULL DEFAULT 0,
  Status VARCHAR(12) NOT NULL DEFAULT 'Active',
  Created_Date DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  Business_Owner_ID CHAR(6) NOT NULL,
  FOREIGN KEY (Business_Owner_ID) REFERENCES Business_Owner(Business_Owner_ID),
  -- an IC or passport number is unique together with the nationality it belongs to
  UNIQUE KEY one_id_per_nationality (Nationality, ID_No),
  CONSTRAINT gs_id CHECK (General_Staff_ID REGEXP '^GS[0-9]{4}$'),
  CONSTRAINT gs_name CHECK (CHAR_LENGTH(Staff_Name) BETWEEN 2 AND 100 AND Staff_Name REGEXP '^[[:alpha:] /@''.-]+$'),
  CONSTRAINT gs_email CHECK (CHAR_LENGTH(Email) BETWEEN 6 AND 254 AND Email REGEXP '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
  CONSTRAINT gs_pin CHECK (CHAR_LENGTH(PIN_Hash) BETWEEN 60 AND 255),
  CONSTRAINT gs_id_type CHECK (ID_Type COLLATE utf8mb4_bin IN ('IC', 'Passport')),
  -- a Malaysian (MYS) always gives an IC
  CONSTRAINT gs_id_mys CHECK (Nationality <> 'MYS' OR ID_Type = 'IC'),
  -- IC: 12 digits YYMMDDPB###G whose first 6 digits are the date of birth · Passport: 5 to 20 capital letters and digits
  CONSTRAINT gs_id_no CHECK (
    (ID_Type = 'IC' AND ID_No REGEXP '^[0-9]{12}$'
      AND LEFT(ID_No, 6) = CONCAT(LPAD(MOD(YEAR(Date_Of_Birth), 100), 2, '0'), LPAD(MONTH(Date_Of_Birth), 2, '0'), LPAD(DAY(Date_Of_Birth), 2, '0')))
    OR (ID_Type = 'Passport' AND ID_No COLLATE utf8mb4_bin REGEXP '^[A-Z0-9]{5,20}$')),
  CONSTRAINT gs_gender CHECK (Gender COLLATE utf8mb4_bin IN ('M', 'F')),
  -- ISO 3166-1 alpha-3 country code: MYS, IDN, BGD ...
  CONSTRAINT gs_nationality CHECK (Nationality COLLATE utf8mb4_bin REGEXP '^[A-Z]{3}$'),
  CONSTRAINT gs_phone CHECK (Phone_No REGEXP '^[+][1-9][0-9]{6,14}$'),
  CONSTRAINT gs_position CHECK (CHAR_LENGTH(Position) BETWEEN 2 AND 20),
  CONSTRAINT gs_attempts CHECK (Failed_Attempts BETWEEN 0 AND 3),
  CONSTRAINT gs_status CHECK (Status COLLATE utf8mb4_bin IN ('Active', 'Deactivated', 'Locked'))
);

-- the supplier directory (a supplier can exist with no ingredients linked yet)
CREATE TABLE IF NOT EXISTS Supplier (
  Supplier_ID CHAR(4) NOT NULL PRIMARY KEY,
  Supplier_Name VARCHAR(100) NOT NULL,
  Contact_Person VARCHAR(100) NOT NULL,
  Phone_No VARCHAR(16) NOT NULL,
  Email VARCHAR(254) NOT NULL,
  Lead_Time_Days INTEGER NOT NULL,
  Payment_Terms VARCHAR(10) NOT NULL,
  Status VARCHAR(10) NOT NULL DEFAULT 'Active',
  Business_Owner_ID CHAR(6) NOT NULL,
  FOREIGN KEY (Business_Owner_ID) REFERENCES Business_Owner(Business_Owner_ID),
  -- supplier names are unique inside each shop
  UNIQUE KEY one_name_per_shop (Business_Owner_ID, Supplier_Name),
  CONSTRAINT su_id CHECK (Supplier_ID REGEXP '^S[0-9]{3}$'),
  CONSTRAINT su_name CHECK (CHAR_LENGTH(Supplier_Name) BETWEEN 2 AND 100),
  CONSTRAINT su_contact CHECK (CHAR_LENGTH(Contact_Person) BETWEEN 2 AND 100),
  CONSTRAINT su_phone CHECK (Phone_No REGEXP '^[+][1-9][0-9]{6,14}$'),
  CONSTRAINT su_email CHECK (CHAR_LENGTH(Email) BETWEEN 6 AND 254 AND Email REGEXP '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$'),
  CONSTRAINT su_lead CHECK (Lead_Time_Days BETWEEN 0 AND 5),
  CONSTRAINT su_terms CHECK (Payment_Terms IN ('COD', 'Net 7', 'Net 14', 'Net 30')),
  CONSTRAINT su_status CHECK (Status COLLATE utf8mb4_bin IN ('Active', 'Archived'))
);

-- every ingredient; Quantity is always the sum of its batches' Quantity_Remaining.
-- Every ingredient has a supplier, so a supplier can't be removed while ingredients still point to it.
CREATE TABLE IF NOT EXISTS Ingredient (
  Ingredient_ID CHAR(5) NOT NULL PRIMARY KEY,
  Ingredient_Name VARCHAR(100) NOT NULL,
  Category VARCHAR(50) NOT NULL,
  Unit VARCHAR(10) NOT NULL,
  Quantity DECIMAL(10,3) NOT NULL DEFAULT 0.000,
  Minimum_Stock_Level DECIMAL(10,3) NOT NULL,
  Unit_Price DECIMAL(10,2) NOT NULL,
  Storage_Location VARCHAR(50) NOT NULL,
  Status VARCHAR(10) NOT NULL DEFAULT 'Active',
  Business_Owner_ID CHAR(6) NOT NULL,
  Supplier_ID CHAR(4) NOT NULL,
  FOREIGN KEY (Business_Owner_ID) REFERENCES Business_Owner(Business_Owner_ID),
  FOREIGN KEY (Supplier_ID) REFERENCES Supplier(Supplier_ID),
  -- ingredient names are unique inside each shop
  UNIQUE KEY one_name_per_shop (Business_Owner_ID, Ingredient_Name),
  CONSTRAINT in_id CHECK (Ingredient_ID REGEXP '^I[0-9]{4}$'),
  CONSTRAINT in_name CHECK (CHAR_LENGTH(Ingredient_Name) BETWEEN 2 AND 100),
  CONSTRAINT in_category CHECK (CHAR_LENGTH(Category) BETWEEN 2 AND 50),
  CONSTRAINT in_unit CHECK (CHAR_LENGTH(Unit) BETWEEN 1 AND 10),
  CONSTRAINT in_quantity CHECK (Quantity BETWEEN 0 AND 9999999.999),
  CONSTRAINT in_minimum CHECK (Minimum_Stock_Level BETWEEN 0 AND 9999999.999),
  CONSTRAINT in_price CHECK (Unit_Price BETWEEN 0.01 AND 99999999.99),
  CONSTRAINT in_location CHECK (CHAR_LENGTH(Storage_Location) BETWEEN 2 AND 50),
  CONSTRAINT in_status CHECK (Status COLLATE utf8mb4_bin IN ('Active', 'Archived'))
);

-- purchase orders: Draft → Awaiting Approval → Approved → Received (or Rejected / Cancelled).
-- The shop comes through Supplier_ID; Business_Owner_ID is the owner who approved or rejected it.
CREATE TABLE IF NOT EXISTS Purchase_Order (
  PO_ID CHAR(7) NOT NULL PRIMARY KEY,
  PO_No CHAR(7) NOT NULL UNIQUE,
  PO_Date DATE NOT NULL,
  Expected_Delivery_Date DATE NULL,
  Total_Amount DECIMAL(10,2) NOT NULL,
  Status VARCHAR(20) NOT NULL DEFAULT 'Draft',
  Rejection_Reason VARCHAR(255) NULL,
  Decision_Date DATETIME NULL,
  Supplier_ID CHAR(4) NOT NULL,
  Business_Owner_ID CHAR(6) NULL,
  FOREIGN KEY (Supplier_ID) REFERENCES Supplier(Supplier_ID),
  FOREIGN KEY (Business_Owner_ID) REFERENCES Business_Owner(Business_Owner_ID),
  CONSTRAINT po_id CHECK (PO_ID REGEXP '^PO[0-9]{5}$'),
  CONSTRAINT po_no CHECK (PO_No REGEXP '^PO-[0-9]{4}$'),
  CONSTRAINT po_expected CHECK (Expected_Delivery_Date IS NULL OR Expected_Delivery_Date >= PO_Date),
  CONSTRAINT po_total CHECK (Total_Amount BETWEEN 0 AND 99999999.99),
  CONSTRAINT po_status CHECK (Status COLLATE utf8mb4_bin IN ('Draft', 'Awaiting Approval', 'Approved', 'Rejected', 'Received', 'Cancelled')),
  CONSTRAINT po_reject CHECK (Status <> 'Rejected' OR COALESCE(CHAR_LENGTH(Rejection_Reason), 0) >= 2),
  CONSTRAINT po_decided CHECK (Status NOT IN ('Approved', 'Rejected') OR Decision_Date IS NOT NULL),
  CONSTRAINT po_decision CHECK (Decision_Date IS NULL OR DATE(Decision_Date) >= PO_Date)
);

-- the ingredients on each purchase order
CREATE TABLE IF NOT EXISTS Purchase_Order_Line (
  PO_ID CHAR(7) NOT NULL,
  Ingredient_ID CHAR(5) NOT NULL,
  Quantity_Ordered DECIMAL(10,3) NOT NULL,
  Quantity_Received DECIMAL(10,3) NOT NULL DEFAULT 0.000,
  Unit_Price DECIMAL(10,2) NOT NULL,
  PRIMARY KEY (PO_ID, Ingredient_ID),
  FOREIGN KEY (PO_ID) REFERENCES Purchase_Order(PO_ID) ON DELETE CASCADE,
  FOREIGN KEY (Ingredient_ID) REFERENCES Ingredient(Ingredient_ID),
  CONSTRAINT pl_ordered CHECK (Quantity_Ordered BETWEEN 0.001 AND 9999999.999),
  CONSTRAINT pl_received CHECK (Quantity_Received BETWEEN 0 AND Quantity_Ordered),
  CONSTRAINT pl_price CHECK (Unit_Price BETWEEN 0.01 AND 99999999.99)
);

-- each delivery of an ingredient is a batch with its own expiry date
CREATE TABLE IF NOT EXISTS Batch (
  Batch_ID CHAR(7) NOT NULL PRIMARY KEY,
  Quantity_Received DECIMAL(10,3) NOT NULL,
  Quantity_Remaining DECIMAL(10,3) NOT NULL,
  Expiry_Date DATE NOT NULL,
  Received_Date DATE NOT NULL,
  Ingredient_ID CHAR(5) NOT NULL,
  PO_ID CHAR(7) NULL,
  FOREIGN KEY (Ingredient_ID) REFERENCES Ingredient(Ingredient_ID),
  FOREIGN KEY (PO_ID) REFERENCES Purchase_Order(PO_ID),
  CONSTRAINT ba_id CHECK (Batch_ID REGEXP '^B[0-9]{6}$'),
  CONSTRAINT ba_received CHECK (Quantity_Received BETWEEN 0.001 AND 9999999.999),
  CONSTRAINT ba_remaining CHECK (Quantity_Remaining BETWEEN 0 AND Quantity_Received),
  CONSTRAINT ba_expiry CHECK (Expiry_Date > Received_Date)
);

-- the menu items the company sells
CREATE TABLE IF NOT EXISTS Menu_Item (
  Menu_Item_ID CHAR(5) NOT NULL PRIMARY KEY,
  Item_Name VARCHAR(100) NOT NULL,
  Category VARCHAR(50) NOT NULL,
  Selling_Price DECIMAL(10,2) NOT NULL,
  Availability_Status VARCHAR(12) NOT NULL DEFAULT 'Unavailable',
  Status VARCHAR(10) NOT NULL DEFAULT 'Active',
  Business_Owner_ID CHAR(6) NOT NULL,
  FOREIGN KEY (Business_Owner_ID) REFERENCES Business_Owner(Business_Owner_ID),
  -- menu item names are unique inside each shop
  UNIQUE KEY one_name_per_shop (Business_Owner_ID, Item_Name),
  CONSTRAINT mi_id CHECK (Menu_Item_ID REGEXP '^M[0-9]{4}$'),
  CONSTRAINT mi_name CHECK (CHAR_LENGTH(Item_Name) BETWEEN 2 AND 100),
  CONSTRAINT mi_category CHECK (CHAR_LENGTH(Category) BETWEEN 2 AND 50),
  CONSTRAINT mi_price CHECK (Selling_Price BETWEEN 0.01 AND 99999999.99),
  CONSTRAINT mi_available CHECK (Availability_Status COLLATE utf8mb4_bin IN ('Available', 'Unavailable')),
  CONSTRAINT mi_status CHECK (Status COLLATE utf8mb4_bin IN ('Active', 'Archived'))
);

-- how much of one ingredient one serving of a menu item uses
CREATE TABLE IF NOT EXISTS Recipe_Line (
  Menu_Item_ID CHAR(5) NOT NULL,
  Ingredient_ID CHAR(5) NOT NULL,
  Quantity_Per_Serving DECIMAL(10,3) NOT NULL,
  Unit VARCHAR(10) NOT NULL,
  PRIMARY KEY (Menu_Item_ID, Ingredient_ID),
  FOREIGN KEY (Menu_Item_ID) REFERENCES Menu_Item(Menu_Item_ID) ON DELETE CASCADE,
  FOREIGN KEY (Ingredient_ID) REFERENCES Ingredient(Ingredient_ID),
  CONSTRAINT rl_quantity CHECK (Quantity_Per_Serving BETWEEN 0.001 AND 9999999.999),
  CONSTRAINT rl_unit CHECK (CHAR_LENGTH(Unit) BETWEEN 1 AND 10)
);

-- the sales orders of each shop (Order_No is unique inside a shop: Business_Owner_ID + Order_No)
CREATE TABLE IF NOT EXISTS `Order` (
  Order_ID CHAR(8) NOT NULL PRIMARY KEY,
  Order_No CHAR(8) NOT NULL,
  Order_Date_Time DATETIME NOT NULL,
  Total_Amount DECIMAL(10,2) NOT NULL,
  Status VARCHAR(10) NOT NULL DEFAULT 'Processing',
  Reason VARCHAR(255) NULL,
  Business_Owner_ID CHAR(6) NOT NULL,
  FOREIGN KEY (Business_Owner_ID) REFERENCES Business_Owner(Business_Owner_ID),
  UNIQUE KEY one_number_per_shop (Business_Owner_ID, Order_No),
  KEY by_time (Business_Owner_ID, Order_Date_Time),
  CONSTRAINT or_id CHECK (Order_ID REGEXP '^O[0-9]{7}$'),
  CONSTRAINT or_no CHECK (Order_No REGEXP '^ORD-[0-9]{4}$'),
  CONSTRAINT or_total CHECK (Total_Amount BETWEEN 0 AND 99999999.99),
  CONSTRAINT or_status CHECK (Status COLLATE utf8mb4_bin IN ('Processing', 'Completed', 'Amended', 'Voided', 'Archived')),
  CONSTRAINT or_reason CHECK (Status NOT IN ('Amended', 'Voided') OR COALESCE(CHAR_LENGTH(Reason), 0) >= 2)
);

-- the menu items on each order
CREATE TABLE IF NOT EXISTS Order_Item (
  Order_ID CHAR(8) NOT NULL,
  Menu_Item_ID CHAR(5) NOT NULL,
  Quantity INTEGER NOT NULL,
  Unit_Price DECIMAL(10,2) NOT NULL,
  PRIMARY KEY (Order_ID, Menu_Item_ID),
  FOREIGN KEY (Order_ID) REFERENCES `Order`(Order_ID) ON DELETE CASCADE,
  FOREIGN KEY (Menu_Item_ID) REFERENCES Menu_Item(Menu_Item_ID),
  CONSTRAINT oi_quantity CHECK (Quantity BETWEEN 1 AND 999),
  CONSTRAINT oi_price CHECK (Unit_Price BETWEEN 0.01 AND 99999999.99)
);

-- every change to stock: Restock (a delivery), Deduction (by an order), Removal (wastage, corrections),
-- Return (back from an amended or voided order). Exactly one person is recorded on each.
CREATE TABLE IF NOT EXISTS Stock_Movement (
  Movement_ID CHAR(8) NOT NULL PRIMARY KEY,
  Movement_Type VARCHAR(15) NOT NULL,
  Quantity DECIMAL(10,3) NOT NULL,
  Reason VARCHAR(255) NULL,
  Note VARCHAR(255) NULL,
  Movement_Date DATETIME NOT NULL,
  Ingredient_ID CHAR(5) NOT NULL,
  Batch_ID CHAR(7) NULL,
  Order_ID CHAR(8) NULL,
  Business_Owner_ID CHAR(6) NULL,
  Administrator_ID CHAR(6) NULL,
  General_Staff_ID CHAR(6) NULL,
  FOREIGN KEY (Ingredient_ID) REFERENCES Ingredient(Ingredient_ID),
  FOREIGN KEY (Batch_ID) REFERENCES Batch(Batch_ID),
  FOREIGN KEY (Order_ID) REFERENCES `Order`(Order_ID),
  FOREIGN KEY (Business_Owner_ID) REFERENCES Business_Owner(Business_Owner_ID),
  FOREIGN KEY (Administrator_ID) REFERENCES Administrator(Administrator_ID),
  FOREIGN KEY (General_Staff_ID) REFERENCES General_Staff(General_Staff_ID),
  CONSTRAINT sm_id CHECK (Movement_ID REGEXP '^SM[0-9]{6}$'),
  CONSTRAINT sm_type CHECK (Movement_Type COLLATE utf8mb4_bin IN ('Restock', 'Deduction', 'Removal', 'Return')),
  CONSTRAINT sm_quantity CHECK (Quantity BETWEEN 0.001 AND 9999999.999),
  CONSTRAINT sm_reason CHECK (Movement_Type <> 'Removal' OR COALESCE(CHAR_LENGTH(Reason), 0) >= 2),
  CONSTRAINT sm_one_person CHECK ((Business_Owner_ID IS NOT NULL) + (Administrator_ID IS NOT NULL) + (General_Staff_ID IS NOT NULL) = 1)
);

-- the reports generated for each shop, with the trend insight and the business owner's remark
CREATE TABLE IF NOT EXISTS Report (
  Report_ID CHAR(5) NOT NULL PRIMARY KEY,
  Report_Type VARCHAR(30) NOT NULL,
  Period_Type VARCHAR(10) NOT NULL,
  Start_Date DATE NOT NULL,
  End_Date DATE NOT NULL,
  Trend_Insight TEXT NULL,
  Remarks VARCHAR(500) NULL,
  Generated_Date DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  Status VARCHAR(10) NOT NULL DEFAULT 'Active',
  Business_Owner_ID CHAR(6) NOT NULL,
  FOREIGN KEY (Business_Owner_ID) REFERENCES Business_Owner(Business_Owner_ID),
  CONSTRAINT re_id CHECK (Report_ID REGEXP '^R[0-9]{4}$'),
  CONSTRAINT re_type CHECK (Report_Type COLLATE utf8mb4_bin IN ('Business Performance', 'Inventory Health', 'Wastage Exceptions')),
  CONSTRAINT re_period CHECK (Period_Type COLLATE utf8mb4_bin IN ('Weekly', 'Monthly', 'Yearly', 'Date Range')),
  CONSTRAINT re_dates CHECK (End_Date >= Start_Date),
  CONSTRAINT re_status CHECK (Status COLLATE utf8mb4_bin IN ('Active', 'Archived'))
);

-- who created, updated or deleted which record (Old_Value / New_Value hold the changed columns as JSON).
-- Exactly one person is recorded on each line.
CREATE TABLE IF NOT EXISTS Audit_Log (
  Log_ID CHAR(8) NOT NULL PRIMARY KEY,
  Action VARCHAR(10) NOT NULL,
  Table_Name VARCHAR(30) NOT NULL,
  Record_ID VARCHAR(15) NOT NULL,
  Old_Value TEXT NULL,
  New_Value TEXT NULL,
  Log_Time DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  Business_Owner_ID CHAR(6) NULL,
  Administrator_ID CHAR(6) NULL,
  General_Staff_ID CHAR(6) NULL,
  FOREIGN KEY (Business_Owner_ID) REFERENCES Business_Owner(Business_Owner_ID),
  FOREIGN KEY (Administrator_ID) REFERENCES Administrator(Administrator_ID),
  FOREIGN KEY (General_Staff_ID) REFERENCES General_Staff(General_Staff_ID),
  KEY newest_first (Table_Name, Log_Time),
  CONSTRAINT al_id CHECK (Log_ID REGEXP '^L[0-9]{7}$'),
  CONSTRAINT al_action CHECK (Action COLLATE utf8mb4_bin IN ('Create', 'Update', 'Delete')),
  CONSTRAINT al_table CHECK (Table_Name IN ('Business_Owner', 'Administrator', 'General_Staff', 'Ingredient', 'Batch',
    'Stock_Movement', 'Menu_Item', 'Recipe_Line', 'Order', 'Order_Item', 'Supplier', 'Purchase_Order',
    'Purchase_Order_Line', 'Report', 'Audit_Log')),
  CONSTRAINT al_record CHECK (CHAR_LENGTH(Record_ID) BETWEEN 1 AND 15),
  CONSTRAINT al_old CHECK (Action <> 'Create' OR Old_Value IS NULL),
  CONSTRAINT al_new CHECK (Action <> 'Delete' OR New_Value IS NULL),
  CONSTRAINT al_one_person CHECK ((Business_Owner_ID IS NOT NULL) + (Administrator_ID IS NOT NULL) + (General_Staff_ID IS NOT NULL) = 1)
);

-- ==================================================================================================
-- TECHNICAL SUPPORT TABLES · NOT PART OF THE DATA DICTIONARY
-- The two tables below hold no business data. They exist only so the application can run:
-- `notifications` backs the bell in the navigation bar and `sessions` keeps people signed in.
-- ==================================================================================================

-- technical support table (not in the data dictionary): the alerts behind the bell, one shop's events,
-- newest first; rows older than 30 days are deleted when the API starts and every night
CREATE TABLE IF NOT EXISTS notifications (
  id INT AUTO_INCREMENT PRIMARY KEY,
  company_id CHAR(6) NOT NULL,
  type VARCHAR(10) NOT NULL,          -- po · stock · exp · ord · rep · staff (picks the icon)
  severity CHAR(1) NOT NULL,          -- r red · a amber · g green · n grey
  title VARCHAR(120) NOT NULL,
  body VARCHAR(255) NOT NULL,
  link VARCHAR(60) NOT NULL,          -- the page a click opens, e.g. /suppliers
  read_at DATETIME NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY newest_first (company_id, created_at),
  FOREIGN KEY (company_id) REFERENCES Business_Owner(Business_Owner_ID) ON DELETE CASCADE,
  CONSTRAINT nt_type CHECK (type IN ('po', 'stock', 'exp', 'ord', 'rep', 'staff')),
  CONSTRAINT nt_severity CHECK (severity IN ('r', 'a', 'g', 'n')),
  CONSTRAINT nt_link CHECK (link REGEXP '^/[a-z]+$')
);

-- technical support table (not in the data dictionary): signed-in sessions, read and written by
-- express-mysql-session
CREATE TABLE IF NOT EXISTS sessions (
  session_id VARCHAR(128) COLLATE utf8mb4_bin NOT NULL PRIMARY KEY,
  expires INT UNSIGNED NOT NULL,
  data MEDIUMTEXT COLLATE utf8mb4_bin
);
