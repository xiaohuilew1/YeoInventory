-- A stand-in for the restaurant's till: it writes one order into the sales feed (the order_intake table), the way a
-- real till would. Yeo Inventory checks the feed every 10 seconds, so the order appears on the Orders page as
-- Processing within a few seconds, with its ingredients taken out of stock. An order that fails a check (wrong
-- price, an unavailable item, not enough stock, a duplicate number) stays in the feed as Rejected with the reason:
-- the business owner or an administrator sees it under Orders → Sales feed.
--
-- How to run it: open the database in MySQL Workbench (or `mysql yeo_inventory < sql/sample_orders.sql`), put your
-- company code (shown on your profile, e.g. YEO-AB12) in the first line, and run the whole script. Each run sends
-- one new order with up to 3 menu items that are available right now, at their selling price.
-- The Orders page has the same thing as a button (Sales feed → Send sample orders).

SET @company_code = 'YEO-XXXX';

SET @company = (SELECT Business_Owner_ID FROM Business_Owner WHERE Company_Code = @company_code);

-- the next free order number: ORD and 6 digits, after every number already used or waiting in the feed
SET @order_no = (
  SELECT CONCAT('ORD', LPAD(COALESCE(MAX(CAST(SUBSTRING(n, 4) AS UNSIGNED)), 0) + 1, 6, '0'))
  FROM (
    SELECT Order_No AS n FROM Orders WHERE Business_Owner_ID = @company
    UNION ALL
    SELECT order_no FROM order_intake WHERE company_id = @company AND order_no REGEXP '^ORD[0-9]{6}$'
  ) used
);

-- one line per menu item: the same order number and time on every line, 1 to 3 of each item, at its selling price
INSERT INTO order_intake (company_id, order_no, ordered_at, menu_item_id, quantity, unit_price)
SELECT @company, @order_no, NOW(), Menu_Item_ID, 1 + FLOOR(RAND() * 3), Selling_Price
FROM Menu_Item
WHERE Business_Owner_ID = @company AND Status = 'Active' AND Availability_Status = 'Available'
ORDER BY RAND()
LIMIT 3;

-- what was sent (nothing when the company code is wrong or no menu item is available)
SELECT order_no, ordered_at, menu_item_id, quantity, unit_price, status
FROM order_intake WHERE company_id = @company AND order_no = @order_no;
