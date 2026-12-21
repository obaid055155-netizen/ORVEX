import React, { useMemo, useState } from 'react';
import { Eye, EyeOff, Plus, Trash2, UserPlus, Users } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AppCtx } from '../lib/appTypes';
import type { PermissionAction, PermissionMap } from '../shared/types';
import { ConfirmSheet, ToggleSwitch, btnPrimary, btnSecondary, cardCls, inputCls } from './UiPrimitives';

interface WorkerFlags {
  sales: boolean;
  inventory: boolean;
  expenses: boolean;
  custody: boolean;
}

const WORKER_PERM_GROUPS: Array<{
  key: keyof WorkerFlags;
  label: string;
  desc: string;
  checkScreen: string;
  screens: Record<string, PermissionAction[]>;
}> = [
  {
    key: 'sales',
    label: 'المبيعات',
    desc: 'إصدار وعرض فواتير المبيعات والعملاء وسندات القبض',
    checkScreen: 'ORV-013',
    screens: {
      'ORV-012': ['view', 'export'],
      'ORV-013': ['view', 'add', 'edit', 'post'],
      'ORV-014': ['view', 'add'],
      'ORV-015': ['view', 'add', 'post'],
      'ORV-016': ['view'],
      'ORV-017': ['view', 'export'],
      'ORV-019': ['view', 'add', 'edit'],
      'ORV-020': ['view', 'add', 'post'],
      'ORV-021': ['view', 'add', 'post'],
      'ORV-022': ['view'],
      'ORV-023': ['view', 'add', 'edit'],
      'ORV-024': ['view'],
      'ORV-026': ['view', 'add', 'post'],
      'ORV-027': ['view'],
      'ORV-142': ['view'],
    },
  },
  {
    key: 'inventory',
    label: 'المخزون',
    desc: 'الأصناف، الكميات، الجرد، والتحويلات المخزنية',
    checkScreen: 'ORV-042',
    screens: {
      'ORV-042': ['view', 'export'],
      'ORV-043': ['view', 'add', 'edit'],
      'ORV-044': ['view'],
      'ORV-045': ['view', 'edit'],
      'ORV-046': ['view'],
      'ORV-048': ['view', 'add', 'post'],
      'ORV-049': ['view'],
      'ORV-050': ['view', 'add', 'post'],
      'ORV-051': ['view'],
      'ORV-052': ['view', 'export'],
      'ORV-053': ['view', 'add'],
      'ORV-054': ['view', 'add'],
      'ORV-055': ['view', 'add'],
      'ORV-057': ['view', 'export'],
    },
  },
  {
    key: 'expenses',
    label: 'المصروفات',
    desc: 'تسجيل ومراجعة سندات المصروفات اليومية',
    checkScreen: 'ORV-068',
    screens: {
      'ORV-067': ['view', 'export'],
      'ORV-068': ['view', 'add', 'post'],
      'ORV-069': ['view', 'edit'],
      'ORV-070': ['view', 'export'],
    },
  },
  {
    key: 'custody',
    label: 'العهدة',
    desc: 'إدارة العهدة النقدية والبضاعية والتسليمات',
    checkScreen: 'ORV-058',
    screens: {
      'ORV-058': ['view'],
      'ORV-059': ['view', 'add', 'post'],
      'ORV-060': ['view', 'add'],
      'ORV-061': ['view', 'add', 'post'],
      'ORV-062': ['view', 'add', 'post'],
      'ORV-065': ['view'],
      'ORV-066': ['view'],
    },
  },
];

function buildWorkerPerms(flags: WorkerFlags): PermissionMap {
  const perms: PermissionMap = {
    'ORV-007': ['view'],
  };
  for (const grp of WORKER_PERM_GROUPS) {
    if (!flags[grp.key]) continue;
    for (const [code, acts] of Object.entries(grp.screens)) {
      const existing = (perms[code] || []) as PermissionAction[];
      perms[code] = Array.from(new Set<PermissionAction>([...existing, ...acts]));
    }
  }
  return perms;
}

function readWorkerFlags(permsJson?: string | null): WorkerFlags {
  let parsed: PermissionMap = {};
  try {
    parsed = permsJson ? (JSON.parse(permsJson) as PermissionMap) : {};
  } catch {
    parsed = {};
  }
  const hasView = (code: string) => {
    const arr = parsed[code] as string[] | undefined;
    return Boolean(arr?.includes('view') || arr?.includes('*'));
  };
  return {
    sales: hasView('ORV-013') || hasView('ORV-012'),
    inventory: hasView('ORV-042'),
    expenses: hasView('ORV-068') || hasView('ORV-067'),
    custody: hasView('ORV-058'),
  };
}

function SimpleToggle({
  checked,
  disabled,
  onChange,
  label,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
  label: string;
}) {
  return <ToggleSwitch checked={checked} disabled={disabled} onChange={onChange} ariaLabel={label} />;
}

export function TeamWorkersCard({ ctx }: { ctx: AppCtx }) {
  const isOwner = ctx.user.roleKey === 'owner';
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState('');
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [flags, setFlags] = useState<WorkerFlags>({
    sales: true,
    inventory: false,
    expenses: false,
    custody: false,
  });
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);

  const workers = useMemo(
    () => (ctx.ops?.users || []).filter((u) => u.role_key !== 'owner' && u.role_key !== 'platform'),
    [ctx.ops?.users],
  );

  if (!isOwner) return null;

  async function handleAddWorker(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !loginId.trim() || password.length < 6) {
      ctx.notify('أدخل اسم العامل ورقم الدخول وكلمة مرور من 6 أحرف على الأقل.', 'warn');
      return;
    }
    if (!flags.sales && !flags.inventory && !flags.expenses && !flags.custody) {
      ctx.notify('فعّل صلاحية واحدة على الأقل للعامل.', 'warn');
      return;
    }
    setBusyId('new');
    try {
      const trimmedLogin = loginId.trim();
      const isEmail = trimmedLogin.includes('@');
      await apiFetch('/api/hr/users', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          loginId: trimmedLogin,
          email: isEmail ? trimmedLogin : '',
          phone: isEmail ? '' : trimmedLogin,
          password,
          roleKey: 'sales',
          isRep: flags.custody,
          perms: buildWorkerPerms(flags),
          autoEnableTeamMode: true,
        }),
      });
      setName('');
      setLoginId('');
      setPassword('');
      setFlags({ sales: true, inventory: false, expenses: false, custody: false });
      setFormOpen(false);
      await ctx.refreshAll();
      ctx.notify('تمت إضافة العامل وحفظ صلاحياته بنجاح', 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر إضافة العامل', 'err');
    } finally {
      setBusyId(null);
    }
  }

  async function handleUpdateWorkerFlag(worker: (typeof workers)[number], key: keyof WorkerFlags, next: boolean) {
    const current = readWorkerFlags(worker.perms_json);
    const updated: WorkerFlags = { ...current, [key]: next };
    setBusyId(worker.id);
    try {
      await apiFetch(`/api/hr/users/${worker.id}/permissions`, {
        method: 'PUT',
        body: JSON.stringify({
          perms: buildWorkerPerms(updated),
          isRep: updated.custody,
        }),
      });
      await ctx.refreshAll();
      ctx.notify('تم تحديث صلاحيات العامل', 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر تحديث الصلاحيات', 'err');
    } finally {
      setBusyId(null);
    }
  }

  async function handleToggleActive(workerId: string, active: boolean) {
    setBusyId(workerId);
    try {
      await apiFetch(`/api/hr/users/${workerId}/toggle`, {
        method: 'PUT',
        body: JSON.stringify({ active }),
      });
      await ctx.refreshAll();
      ctx.notify(active ? 'تم تفعيل حساب العامل' : 'تم إيقاف حساب العامل', 'ok');
    } catch (err) {
      ctx.notify(err instanceof Error ? err.message : 'تعذر تغيير حالة العامل', 'err');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className={`${cardCls} p-4 space-y-3`}>
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Users className="w-4 h-4 text-[var(--brand)] shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-bold text-[var(--text)]">فريق العمل / إضافة عامل</div>
            <div className="text-[11px] text-[var(--text-muted)]">
              {workers.length === 0 ? 'تعمل حالياً بمفردك كمالك للمنشأة' : `${workers.length} عامل مسجل بصلاحيات محددة`}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setFormOpen((v) => !v)}
          className={`${formOpen ? btnSecondary : btnPrimary} min-h-[40px] px-3 text-xs shrink-0`}
        >
          <Plus className="w-4 h-4" />
          <span>{formOpen ? 'إخفاء' : 'إضافة عامل'}</span>
        </button>
      </div>

      {formOpen && (
        <form onSubmit={handleAddWorker} className="space-y-3 rounded-[var(--r-tile)] border border-[var(--border)] bg-[var(--surface-2)]/60 p-3">
          <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--brand)]">
            <UserPlus className="w-4 h-4" />
            <span>بيانات العامل الجديد</span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5">
            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-[var(--text)]">اسم العامل</span>
              <input
                className={inputCls}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="مثال: أحمد محمد"
                required
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-[var(--text)]">رقم الدخول أو الجوال أو البريد</span>
              <input
                dir="ltr"
                className={`${inputCls} font-mono-num text-start`}
                value={loginId}
                onChange={(e) => setLoginId(e.target.value)}
                placeholder="05xxxxxxxx أو 1001"
                required
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-[var(--text)]">كلمة المرور (6 أحرف فأكثر)</span>
              <div className="relative">
                <input
                  type={showPass ? 'text' : 'password'}
                  dir="ltr"
                  className={`${inputCls} pe-11 text-start`}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••"
                  minLength={6}
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPass((v) => !v)}
                  aria-label={showPass ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                  className="absolute inset-y-0 end-0 w-10 flex items-center justify-center text-[var(--text-muted)] cursor-pointer"
                >
                  {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </label>
          </div>

          <div className="pt-1 space-y-2">
            <div className="text-[11.5px] font-bold text-[var(--text)]">صلاحيات العامل</div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {WORKER_PERM_GROUPS.map((grp) => (
                <div key={grp.key} className="flex items-center justify-between gap-3 rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[var(--text)]">{grp.label}</div>
                    <div className="text-[10.5px] text-[var(--text-muted)] leading-snug">{grp.desc}</div>
                  </div>
                  <SimpleToggle
                    label={grp.label}
                    checked={flags[grp.key]}
                    onChange={(next) => setFlags((prev) => ({ ...prev, [grp.key]: next }))}
                  />
                </div>
              ))}
            </div>
          </div>

          <button type="submit" disabled={busyId === 'new'} className={`${btnPrimary} w-full`}>
            <UserPlus className="w-4 h-4" />
            <span>{busyId === 'new' ? 'جاري الحفظ...' : 'حفظ وإضافة العامل'}</span>
          </button>
        </form>
      )}

      {workers.length > 0 && (
        <div className="space-y-2.5">
          {workers.map((w) => {
            const wf = readWorkerFlags(w.perms_json);
            const isActive = Boolean(w.active);
            const loginDisplay = w.phone || w.email;
            return (
              <div key={w.id} className="rounded-[var(--r-tile)] border border-[var(--border)] bg-[var(--surface-2)]/40 p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-[var(--text)] truncate">{w.name}</div>
                    <div dir="ltr" className="text-[10.5px] font-mono-num text-[var(--text-muted)] truncate text-start">
                      {loginDisplay}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className={`text-[10.5px] font-bold ${isActive ? 'text-[var(--income)]' : 'text-[var(--text-muted)]'}`}>
                      {isActive ? 'مفعل' : 'موقوف'}
                    </span>
                    <SimpleToggle
                      label={`تفعيل ${w.name}`}
                      checked={isActive}
                      disabled={busyId === w.id}
                      onChange={(next) => handleToggleActive(w.id, next)}
                    />
                    <button
                      type="button"
                      aria-label={`حذف ${w.name}`}
                      disabled={busyId === w.id}
                      onClick={() => setPendingDelete({ id: w.id, name: w.name })}
                      className="w-8 h-8 rounded-[var(--r-sm)] inline-flex items-center justify-center text-[var(--expense)] active:bg-[var(--expense-soft)] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[var(--border)]/70">
                  {WORKER_PERM_GROUPS.map((grp) => (
                    <div key={grp.key} className="flex items-center justify-between gap-2 rounded-[var(--r-sm)] bg-[var(--surface)] border border-[var(--border)] px-2.5 py-2">
                      <span className="text-[11px] font-semibold text-[var(--text)]">{grp.label}</span>
                      <SimpleToggle
                        label={`${grp.label} - ${w.name}`}
                        checked={wf[grp.key]}
                        disabled={busyId === w.id}
                        onChange={(next) => handleUpdateWorkerFlag(w, grp.key, next)}
                      />
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <ConfirmSheet
        open={Boolean(pendingDelete)}
        title="حذف حساب العامل"
        message={`هل تريد حذف حساب العامل (${pendingDelete?.name || ''})؟ لن يتمكن من الدخول بعد الحذف، بينما تبقى الفواتير السابقة محفوظة.`}
        confirmLabel="حذف العامل"
        cancelLabel="تراجع"
        tone="danger"
        busy={Boolean(pendingDelete && busyId === pendingDelete.id)}
        onCancel={() => setPendingDelete(null)}
        onConfirm={async () => {
          if (!pendingDelete) return;
          setBusyId(pendingDelete.id);
          try {
            await apiFetch(`/api/hr/users/${pendingDelete.id}`, { method: 'DELETE' });
            setPendingDelete(null);
            await ctx.refreshAll();
            ctx.notify('تم حذف حساب العامل', 'ok');
          } catch (err) {
            ctx.notify(err instanceof Error ? err.message : 'تعذر حذف العامل', 'err');
          } finally {
            setBusyId(null);
          }
        }}
      />
    </div>
  );
}
