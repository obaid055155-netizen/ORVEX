import type { PermissionAction } from '../shared/types';
import { canOpenScreen } from './navContext';

export interface EmployeesHubConfig {
  allCodes: string[];
  visibleCodes: string[];
  overflowCodes: string[];
  hubEntryScreen: string;
  hasHub: boolean;
}

export function getEmployeesHubConfig(
  can: (screen: string, action?: PermissionAction) => boolean,
): EmployeesHubConfig {
  const listCandidates = [
    'ORV-079', // الموظفون
    'ORV-080', // المستخدمون والصلاحيات
    'ORV-081', // الأدوار القياسية
    'ORV-083', // الحضور والانصراف
    'ORV-084', // الرواتب والسلف
    'ORV-082', // الصلاحيات التفصيلية
  ];

  const allCodes = listCandidates.filter((code) => canOpenScreen(code, can));
  const hasHub = allCodes.length > 1;
  const visibleCodes = allCodes;
  const overflowCodes: string[] = [];
  const hubEntryScreen = allCodes[0] || 'ORV-079';

  return {
    allCodes,
    visibleCodes,
    overflowCodes,
    hubEntryScreen,
    hasHub,
  };
}
