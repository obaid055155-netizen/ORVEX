import type { PermissionAction, TenantSettings } from '../shared/types';
import { canOpenScreen } from './navContext';

export interface InventoryHubConfig {
  isSoloSingleWarehouse: boolean;
  allCodes: string[];
  visibleCodes: string[];
  overflowCodes: string[];
  hubEntryScreen: string;
  hasHub: boolean;
}

export function getInventoryHubConfig(
  can: (screen: string, action?: PermissionAction) => boolean,
  settings: TenantSettings | null | undefined,
  warehousesCount: number,
): InventoryHubConfig {
  const isSoloSingleWarehouse = settings?.operationMode === 'solo' && warehousesCount <= 1;

  const listCandidates = [
    'ORV-042', // المنتجات
    'ORV-049', // نواقص المخزون
    ...(!isSoloSingleWarehouse ? ['ORV-046'] : []), // المخازن والمستودعات (وضع الفريق / متعدد المستودعات)
    'ORV-044', // حركة المنتج
    ...(!isSoloSingleWarehouse ? ['ORV-048'] : []), // صرف وتحويل المخزون
    'ORV-050', // المحجوز والتالف والمنتهي
    'ORV-045', // التصنيفات والوحدات
    'ORV-047', // الباركود والملصقات
    'ORV-051', // تقييم المخزون
    'ORV-102', // تقرير المخزون والجرد
  ];

  const allCodes = listCandidates.filter((code) => canOpenScreen(code, can));

  const hasHub = allCodes.length > 1;
  const visibleCodes = allCodes;
  const overflowCodes: string[] = [];
  const hubEntryScreen = allCodes[0] || 'ORV-042';

  return {
    isSoloSingleWarehouse,
    allCodes,
    visibleCodes,
    overflowCodes,
    hubEntryScreen,
    hasHub,
  };
}
