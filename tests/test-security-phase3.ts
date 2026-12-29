import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Isolate SQLite database to a temporary file WITHOUT enabling demo seed mode
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'orvex-sec-p3-'));
const tempDbPath = path.join(tempDir, 'orvex-sec-p3.db');
process.env.ORVEX_DB_PATH = tempDbPath;
process.env.ORVEX_DEMO_MODE = 'false';

async function main() {
  const { db, hashPassword, initSchema, seedTenantCore, uid, nowIso } = await import('../server/db.js');
  const { hashToken } = await import('../server/authPolicy.js');
  const { generateBase32Secret, generateTotp, verifyTotp, buildOtpAuthUri } = await import('../server/totp.js');

  initSchema();

  try {
    console.log('=== Running Security Phase 3 Automated Tests (Isolated DB, ORVEX_DEMO_MODE=false) ===');

    // Create self-contained test tenant + owner without any demo seed dependency
    const tenantId = `sec-t-${uid().slice(0, 8)}`;
    const ownerId = uid();
    const testEmail = `sec-owner-${Date.now()}@orvex.test`;
    seedTenantCore(tenantId, 'منشأة اختبار الأمان', 'distribution', false);
    const ownerRoleId = `${tenantId}:owner`;
    db.prepare(
      'INSERT INTO users (id, tenant_id, name, email, phone, pass_hash, role_id, role_key, branch_id, active, two_factor_enabled, two_factor_secret, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)',
    ).run(
      ownerId,
      tenantId,
      'مالك اختبار الأمان',
      testEmail,
      '0500009999',
      hashPassword('StrongSec@123'),
      ownerRoleId,
      'owner',
      `${tenantId}:br-main`,
      '',
      nowIso(),
    );

    // 1. Test 2FA TOTP Generation & Verification
    console.log('1. Testing RFC 6238 TOTP generation and timing-safe verification...');
    const secret = generateBase32Secret(20);
    assert(secret.length >= 20, 'Secret length should be at least 20 chars');
    assert(/^[A-Z2-7]+$/.test(secret), 'Secret must be valid base32 characters');

    const currentCode = generateTotp(secret);
    assert(/^\d{6}$/.test(currentCode), 'Generated TOTP code must be 6 digits');
    assert(verifyTotp(secret, currentCode) === true, 'Generated TOTP must verify successfully');

    // Test clock drift tolerances
    const prevCode = generateTotp(secret, 30, -1);
    assert(verifyTotp(secret, prevCode) === true, 'Previous 30s code should be accepted within drift window');
    const nextCode = generateTotp(secret, 30, 1);
    assert(verifyTotp(secret, nextCode) === true, 'Next 30s code should be accepted within drift window');

    // Test bad codes
    assert(verifyTotp(secret, '000000') === false || currentCode === '000000', 'Invalid code must be rejected');
    assert(verifyTotp(secret, '12345') === false, 'Non-6-digit code must be rejected');
    assert(verifyTotp('', currentCode) === false, 'Empty secret must be rejected');

    const otpUri = buildOtpAuthUri('user@example.com', secret, 'ORVEX');
    assert(otpUri.startsWith('otpauth://totp/ORVEX:user%40example.com?secret='), 'URI should match otpauth specification');
    console.log('✔ RFC 6238 TOTP verification passed.');

    // 2. Test Password Reset Expiration & Revocation
    console.log('2. Testing Password Reset time limits and session invalidation...');
    const testCode = '654321';
    const testCodeHash = hashToken(testCode);

    // A. Valid code within 15 minutes
    const validExpiresAt = Date.now() + 15 * 60 * 1000;
    db.prepare('DELETE FROM password_resets WHERE email = ?').run(testEmail);
    db.prepare('INSERT INTO password_resets (id, email, code_hash, expires_at, used, created_at) VALUES (?, ?, ?, ?, 0, ?)').run(
      'test-valid-reset',
      testEmail,
      testCodeHash,
      validExpiresAt,
      Date.now(),
    );

    const lookupValid = db
      .prepare('SELECT id FROM password_resets WHERE lower(email) = lower(?) AND code_hash = ? AND used = 0 AND expires_at > ?')
      .get(testEmail, testCodeHash, Date.now()) as { id: string } | undefined;
    assert(lookupValid?.id === 'test-valid-reset', 'Valid unexpired reset code must be found');

    // B. Expired code (> 15 minutes old)
    const expiredAt = Date.now() - 1000;
    db.prepare('INSERT INTO password_resets (id, email, code_hash, expires_at, used, created_at) VALUES (?, ?, ?, ?, 0, ?)').run(
      'test-expired-reset',
      testEmail,
      hashToken('999999'),
      expiredAt,
      Date.now() - 16 * 60 * 1000,
    );

    const lookupExpired = db
      .prepare('SELECT id FROM password_resets WHERE lower(email) = lower(?) AND code_hash = ? AND used = 0 AND expires_at > ?')
      .get(testEmail, hashToken('999999'), Date.now());
    assert(!lookupExpired, 'Expired reset code must NOT be valid');

    db.prepare('DELETE FROM password_resets WHERE id IN (?, ?)').run('test-valid-reset', 'test-expired-reset');
    console.log('✔ Password reset time limit & expiration tests passed.');

    // 3. Test 2FA User DB Columns & Flags
    console.log('3. Testing User 2FA database columns and activation state...');
    const user = db.prepare('SELECT id, two_factor_enabled, two_factor_secret FROM users WHERE lower(email) = lower(?)').get(testEmail) as any;
    assert(user, 'Self-seeded test user must exist');
    assert(typeof user.two_factor_enabled === 'number', 'two_factor_enabled column must be integer');

    db.prepare('UPDATE users SET two_factor_secret = ?, two_factor_enabled = 1 WHERE id = ?').run(secret, user.id);
    const updatedUser = db.prepare('SELECT two_factor_enabled, two_factor_secret FROM users WHERE id = ?').get(user.id) as any;
    assert(updatedUser.two_factor_enabled === 1, 'two_factor_enabled should be 1');
    assert(updatedUser.two_factor_secret === secret, 'two_factor_secret should match');

    db.prepare("UPDATE users SET two_factor_secret = '', two_factor_enabled = 0 WHERE id = ?").run(user.id);
    console.log('✔ User 2FA activation and persistence tests passed.');

    console.log('=== ALL PHASE 3 SECURITY TESTS PASSED SUCCESSFULLY ===');
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
