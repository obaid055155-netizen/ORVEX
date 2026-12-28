import type { PermissionAction, TenantSettings } from '../shared/types';
import type { CustodySummaryRow } from './appTypes';
import { canOpenScreen } from './navContext';

export interface CustodyHubConfig {
  isCustodyEnabled: boolean;
  allCodes: string[];
  visibleCodes: string[];
  overflowCodes: string[];
  hubEntryScreen: string;
  hasHub: boolean;
}

export function getCustodyHubConfig(
  can: (screen: string, action?: PermissionAction) => boolean,
  settings: TenantSettings | null | undefined,
  custodyList: CustodySummaryRow[],
  userRepId?: string | null,
): CustodyHubConfig {
  const isCustodyEnabled =
    canOpenScreen('ORV-058', can) &&
    (settings?.operationMode !== 'solo' || custodyList.length > 0 || Boolean(userRepId));

  const primaryCandidates = [
    ...(isCustodyEnabled ? ['ORV-058'] : []),
    'ORV-067',
    'ORV-071',
  ];

  const secondaryCandidates = [
    'ORV-066',
    ...(isCustodyEnabled ? ['ORV-063', 'ORV-065'] : []),
    'ORV-069',
    'ORV-147',
    'ORV-075',
    'ORV-076',
    'ORV-106',
  ];

  const allCodes = [...primaryCandidates, ...secondaryCandidates].filter((code) => {
    if (code === 'ORV-058' && !isCustodyEnabled) return false;
    return canOpenScreen(code, can);
  });

  const hasHub = allCodes.length > 1;
  const visibleCodes = allCodes;
  const overflowCodes: string[] = [];
  const hubEntryScreen = allCodes[0] || 'ORV-067';

  return {
    isCustodyEnabled,
    allCodes,
    visibleCodes,
    overflowCodes,
    hubEntryScreen,
    hasHub,
  };
}
