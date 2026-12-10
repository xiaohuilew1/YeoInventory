// Who may do what. Every role signs in to the same pages, but each sees and does only its own part:
//   · business owner (BO): sees everything, and alone approves purchase orders, writes report remarks, makes date
//     range reports, manages staff accounts and the company (an administrator makes, edits and submits purchase orders)
//   · administrator (AD): runs the stock, menu, orders, suppliers and purchase orders, and reads the reports
//   · general staff (GS): records deliveries by hand, wastage and stock counts, views the menu, views and completes
//     orders, and looks suppliers up in the directory; nothing about purchase orders or reports
// The pages hide what a role can't do; these checks make the API refuse it as well.
import type { Request, Response, NextFunction } from 'express';
import type { Person } from './db';

export type Kind = Person['kind'];
export const MANAGERS: Kind[] = ['BO', 'AD'];

// a route only some roles may use
export const only = (...kinds: Kind[]) => (req: Request, res: Response, next: NextFunction) => {
  if (kinds.includes((res.locals.user as Person).kind)) return next();
  res.status(403).json({ error: kinds.length === 1 && kinds[0] === 'BO'
    ? 'Only the business owner can do that.'
    : 'Only the business owner or an administrator can do that.' });
};
