import { registerSystemIpc } from './system';
import { registerAuth } from '../modules/auth';
import { registerProducts } from '../modules/products';
import { registerSales } from '../modules/sales';
import { registerCredit } from '../modules/credit';
import { registerPurchases } from '../modules/purchases';
import { registerMoney } from '../modules/money';
import { registerEmployees } from '../modules/employees';
import { registerReports } from '../modules/reports';
import { registerPrint } from '../modules/print';
import { registerBackup } from '../modules/backup';
import { registerCloud } from '../cloud';

export function registerIpc(opts: { isDev: boolean }): void {
  registerSystemIpc(opts.isDev);
  registerAuth();
  registerProducts();
  registerSales();
  registerCredit();
  registerPurchases();
  registerMoney();
  registerEmployees();
  registerReports();
  registerPrint();
  registerBackup();
  registerCloud();
}
