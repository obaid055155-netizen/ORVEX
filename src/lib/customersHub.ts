import type { PermissionAction } from '../shared/types';
import { canOpenScreen } from './navContext';

export interface CustomersHubConfig {
  allCodes: string[];
  hubEntryScreen: string;
  hasHub: boolean;
}

export const CUSTOMERS_HUB_CANDIDATES = [
  'ORV-022', // العملاء
  'ORV-027', // ديون العملاء
  'ORV-012', // فواتير البيع
  'ORV-019', // عروض الأسعار
  'ORV-106', // خط السير
  'ORV-028', // المجموعات وحدود الائتمان
  'ORV-029', // تخصيص الدفعات
] as const;

export function getCustomersHubConfig(
  can: (screen: string, action?: PermissionAction) => boolean,
): CustomersHubConfig {
  const allCodes = CUSTOMERS_HUB_CANDIDATES.filter((code) => canOpenScreen(code, can));
  const hasHub = allCodes.length > 1;
  const customersOwnedEntry = ['ORV-022', 'ORV-027', 'ORV-028', 'ORV-029'].find((code) => allCodes.includes(code as typeof CUSTOMERS_HUB_CANDIDATES[number]));
  const hubEntryScreen = customersOwnedEntry || allCodes[0] || 'ORV-022';

  return {
    allCodes,
    hubEntryScreen,
    hasHub,
  };
}
