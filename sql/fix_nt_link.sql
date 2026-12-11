-- One-off fix for a database made before notification links could carry one "?name=value" part.
-- The old rule (^/[a-z]+$) refused the "PO0000006 was approved" alert, whose link is /suppliers?po=PO0000006, so
-- approving a purchase order failed and was undone. This replaces the rule with the one in schema.sql.
--
-- The API does the same once on start (setupDatabase in server/db.ts), so this file is only needed to fix the
-- database before the new code is running:  npm run deploy -- -Sql sql/fix_nt_link.sql
-- Running it again does no harm: it drops the rule and adds the same one back.
-- MySQL 8 syntax. On MariaDB (XAMPP) the first line is: ALTER TABLE notifications DROP CONSTRAINT nt_link;

ALTER TABLE notifications DROP CHECK nt_link;
ALTER TABLE notifications ADD CONSTRAINT nt_link CHECK (link REGEXP '^/[a-z]+([?][a-z]+=[A-Za-z0-9]+)?$');
