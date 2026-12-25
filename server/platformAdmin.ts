import { db, hashPassword, nowIso, seedTenantCore, writeAudit } from './db.js';
import type { RoleKey } from '../src/shared/types.js';

export interface CreatePlatformAdminInput {
  email: string;
  password: string;
  name?: string;
}

export type CreatePlatformAdminResult =
  | {
      created: true;
      userId: string;
      tenantId: string;
      email: string;
      mustChangePassword: true;
    }
  | {
      created: false;
      reason: 'already_exists';
      existingId: string;
      existingEmail: string;
    };

export const PLATFORM_SYSTEM_TENANT_ID = 'platform-system';

export function createPlatformAdmin(input: CreatePlatformAdminInput): CreatePlatformAdminResult {
  const email = String(input.email || '').trim().toLowerCase();
  const password = String(input.password || '');
  const name = String(input.name || 'مدير المنصة').trim() || 'مدير المنصة';

  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('يرجى إدخال بريد إلكتروني صحيح لمدير المنصة.');
  }
  if (!password || password.length < 8) {
    throw new Error('كلمة المرور المؤقتة يجب ألا تقل عن 8 أحرف.');
  }

  const runTx = db.transaction((): CreatePlatformAdminResult => {
    const existingPlatform = db
      .prepare(
        `SELECT u.id, u.email
         FROM users u
         JOIN tenants t ON t.id = u.tenant_id
         WHERE u.role_key = 'platform' AND t.is_demo = 0
         LIMIT 1`,
      )
      .get() as { id: string; email: string } | undefined;

    if (existingPlatform) {
      return {
        created: false,
        reason: 'already_exists',
        existingId: existingPlatform.id,
        existingEmail: existingPlatform.email,
      };
    }

    const emailConflict = db
      .prepare('SELECT id FROM users WHERE lower(email) = lower(?) LIMIT 1')
      .get(email) as { id: string } | undefined;
    if (emailConflict) {
      throw new Error('البريد الإلكتروني المحدد مستخدم مسبقاً لحساب آخر.');
    }

    seedTenantCore(PLATFORM_SYSTEM_TENANT_ID, 'إدارة منصة ORVEX', 'enterprise', false);

    const userId = `${PLATFORM_SYSTEM_TENANT_ID}:u-platform`;
    const roleId = `${PLATFORM_SYSTEM_TENANT_ID}:platform`;
    const roleKey: RoleKey = 'platform';
    const createdAt = nowIso();

    db.prepare(
      `INSERT INTO users (
        id, tenant_id, name, email, phone, pass_hash, role_id, role_key,
        branch_id, rep_id, perms_json, is_independent, must_change_password, active, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`,
    ).run(
      userId,
      PLATFORM_SYSTEM_TENANT_ID,
      name,
      email,
      '',
      hashPassword(password),
      roleId,
      roleKey,
      `${PLATFORM_SYSTEM_TENANT_ID}:br-main`,
      null,
      null,
      0,
      1,
      createdAt,
    );

    writeAudit(
      PLATFORM_SYSTEM_TENANT_ID,
      'create_platform_admin',
      'users',
      userId,
      null,
      { email, roleKey, mustChangePassword: true },
      { id: userId, name },
      'إنشاء حساب مدير المنصة عبر أداة التهيئة الرسمية',
    );

    return {
      created: true,
      userId,
      tenantId: PLATFORM_SYSTEM_TENANT_ID,
      email,
      mustChangePassword: true,
    };
  });

  return runTx();
}
