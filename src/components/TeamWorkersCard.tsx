import React, { useEffect, useMemo, useState } from 'react';
import { Check, Eye, EyeOff, Pencil, Plus, ShieldAlert, Trash2, UserPlus, Users, Warehouse } from 'lucide-react';
import { apiFetch } from '../lib/api';
import type { AppCtx, OperationsBundle } from '../lib/appTypes';
import {
  buildEmptyModuleMatrix,
  countGrantedModuleActions,
  isWorkerJobPresetKey,
  moduleMatrixToPerms,
  permsToModuleMatrix,
  WORKER_JOB_PRESET_MAP,
  WORKER_JOB_PRESETS,
  WORKER_PERM_MODULES,
  WORKER_SIMPLE_ACTIONS,
  type WorkerJobPresetKey,
  type WorkerModuleKey,
  type WorkerModuleMatrix,
  type WorkerSimpleAction,
} from '../shared/workerJobs';
import { BottomSheet, ConfirmSheet, ToggleSwitch, btnPrimary, btnSecondary, cardCls, inputCls, listGroupCls } from './UiPrimitives';

type WorkerUserRow = OperationsBundle['users'][number];

function parseWhList(raw?: string | null): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map((x) => String(x)).filter(Boolean) : [];
  } catch {
    return [];
  }
}

function inferPresetFromWorker(w: WorkerUserRow): WorkerJobPresetKey {
  if (isWorkerJobPresetKey(w.job_preset)) return w.job_preset;
  if (w.role_key === 'stock') return 'stock';
  if (w.role_key === 'accountant') return 'accountant';
  if (w.role_key === 'supervisor') return 'supervisor';
  if (w.role_key === 'sales' && w.rep_id) return 'rep';
  return 'custom';
}

function PermissionsMatrixEditor({
  matrix,
  onChange,
}: {
  matrix: WorkerModuleMatrix;
  onChange: (next: WorkerModuleMatrix) => void;
}) {
  const toggleAction = (modKey: WorkerModuleKey, action: WorkerSimpleAction) => {
    const cur = matrix[modKey];
    const nextVal = !cur[action];
    const updated = { ...cur, [action]: nextVal };
    // Enabling any write/approve action also implies view so the worker can open the screen
    if (nextVal && action !== 'view') {
      updated.view = true;
    }
    // Disabling view clears dependent actions for clarity
    if (!nextVal && action === 'view') {
      updated.add = false;
      updated.edit = false;
      updated.delete = false;
      updated.approve = false;
    }
    onChange({ ...matrix, [modKey]: updated });
  };

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[13px] font-bold text-[var(--text)]">الصلاحيات القابلة للتعديل</span>
        <span className="text-[12px] font-semibold text-[var(--text-muted)] tabular-nums">
          {countGrantedModuleActions(matrix)} صلاحية مفعّلة
        </span>
      </div>

      <div className="space-y-2">
        {WORKER_PERM_MODULES.map((mod) => {
          const flags = matrix[mod.key];
          const anyOn = flags.view || flags.add || flags.edit || flags.delete || flags.approve;
          return (
            <div
              key={mod.key}
              className={`rounded-[var(--r-sm)] border px-3 py-2.5 space-y-2 transition ${
                anyOn
                  ? 'border-[var(--brand)]/40 bg-[var(--primary-soft)]/35'
                  : 'border-[var(--border)] bg-[var(--surface-2)]/50'
              }`}
            >
              <div className="min-w-0">
                <div className="text-[13.5px] font-bold text-[var(--text)]">{mod.label}</div>
                <div className="text-[11.5px] font-medium text-[var(--text-muted)] leading-snug">{mod.desc}</div>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {WORKER_SIMPLE_ACTIONS.map((act) => {
                  const checked = Boolean(flags[act.key]);
                  const disabled = act.key !== 'view' && mod[`${act.key}Screens`].length === 0;
                  return (
                    <button
                      key={act.key}
                      type="button"
                      disabled={disabled}
                      onClick={() => toggleAction(mod.key, act.key)}
                      aria-pressed={checked}
                      className={`min-h-[36px] rounded-[8px] border text-[11.5px] font-bold inline-flex items-center justify-center gap-0.5 transition cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                        checked
                          ? 'bg-[var(--brand)] text-white border-[var(--brand)]'
                          : 'bg-[var(--card)] text-[var(--text-muted)] border-[var(--border)]'
                      }`}
                    >
                      {checked && <Check className="w-3 h-3 shrink-0" />}
                      <span>{act.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function WarehouseScopePicker({
  warehouses,
  selected,
  onChange,
}: {
  warehouses: AppCtx['warehouses'];
  selected: string[];
  onChange: (ids: string[]) => void;
}) {
  if (warehouses.length === 0) return null;
  const toggleWh = (id: string) => {
    if (selected.includes(id)) {
      onChange(selected.filter((x) => x !== id));
    } else {
      onChange([...selected, id]);
    }
  };
  return (
    <div className="space-y-1.5 rounded-[var(--r-sm)] border border-[var(--border)] bg-[var(--surface-2)]/50 p-2.5">
      <div className="flex items-center gap-1.5 text-[12.5px] font-bold text-[var(--text)]">
        <Warehouse className="w-4 h-4 text-[var(--brand)]" />
        <span>المستودعات المسموح للعامل العمل بها</span>
      </div>
      <div className="text-[11.5px] text-[var(--text-muted)]">
        {selected.length === 0 ? 'إذا لم تحدد مستودعاً سيعمل على جميع مستودعات فرعه.' : `محدد: ${selected.length} مستودع`}
      </div>
      <div className="flex flex-wrap gap-1.5 pt-0.5">
        {warehouses.map((wh) => {
          const active = selected.includes(wh.id);
          return (
            <button
              key={wh.id}
              type="button"
              onClick={() => toggleWh(wh.id)}
              className={`min-h-[36px] px-3 rounded-[9px] border text-[12px] font-bold cursor-pointer transition ${
                active
                  ? 'bg-[var(--brand)] text-white border-[var(--brand)]'
                  : 'bg-[var(--card)] text-[var(--text)] border-[var(--border)]'
              }`}
            >
              {wh.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function TeamWorkersCard({ ctx }: { ctx: AppCtx }) {
  const isOwner = ctx.user.roleKey === 'owner';
  const [formOpen, setFormOpen] = useState(() => ctx.screenParam?.action === 'add');
  useEffect(() => {
    if (ctx.screenParam?.action === 'add') {
      setFormOpen(true);
    }
  }, [ctx.screenParam?.action]);

  // Add Worker form state
  const [name, setName] = useState('');
  const [loginId, setLoginId] = useState('');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [jobPreset, setJobPreset] = useState<WorkerJobPresetKey>('rep');
  const [jobTitle, setJobTitle] = useState(WORKER_JOB_PRESET_MAP.rep.defaultTitle);
  const [jobDesc, setJobDesc] = useState(WORKER_JOB_PRESET_MAP.rep.defaultDescription);
  const [allowedWh, setAllowedWh] = useState<string[]>([]);
  const [matrix, setMatrix] = useState<WorkerModuleMatrix>(() => WORKER_JOB_PRESET_MAP.rep.defaultMatrix());

  // Edit Worker sheet state
  const [editingWorker, setEditingWorker] = useState<WorkerUserRow | null>(null);
  const [editName, setEditName] = useState('');
  const [editPhone, setEditPhone] = useState('');
  const [editNewPass, setEditNewPass] = useState('');
  const [editPreset, setEditPreset] = useState<WorkerJobPresetKey>('custom');
  const [editJobTitle, setEditJobTitle] = useState('');
  const [editJobDesc, setEditJobDesc] = useState('');
  const [editAllowedWh, setEditAllowedWh] = useState<string[]>([]);
  const [editMatrix, setEditMatrix] = useState<WorkerModuleMatrix>(() => buildEmptyModuleMatrix());
  const [editShowPass, setEditShowPass] = useState(false);

  const [formError, setFormError] = useState('');
  const [editError, setEditError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ id: string; name: string } | null>(null);

  const workers = useMemo(
    () => (ctx.ops?.users || []).filter((u) => u.role_key !== 'owner' && u.role_key !== 'platform'),
    [ctx.ops?.users],
  );

  const whNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const w of ctx.warehouses) m.set(w.id, w.name);
    return m;
  }, [ctx.warehouses]);

  if (!isOwner) return null;

  const applyPresetToAdd = (key: WorkerJobPresetKey) => {
    const meta = WORKER_JOB_PRESET_MAP[key];
    setJobPreset(key);
    setJobTitle(meta.defaultTitle);
    setJobDesc(meta.defaultDescription);
    setMatrix(meta.defaultMatrix());
    if (key !== 'stock') {
      setAllowedWh([]);
    }
  };

  const openEditWorker = (w: WorkerUserRow) => {
    const preset = inferPresetFromWorker(w);
    const meta = WORKER_JOB_PRESET_MAP[preset];
    setEditingWorker(w);
    setEditName(w.name || '');
    setEditPhone(w.phone || '');
    setEditNewPass('');
    setEditPreset(preset);
    setEditJobTitle(w.job_title || meta.defaultTitle || '');
    setEditJobDesc(w.job_description || meta.defaultDescription || '');
    setEditAllowedWh(parseWhList(w.allowed_warehouses_json));
    setEditMatrix(permsToModuleMatrix(w.perms_json));
    setEditShowPass(false);
    setEditError('');
  };

  const applyPresetToEdit = (key: WorkerJobPresetKey) => {
    const meta = WORKER_JOB_PRESET_MAP[key];
    setEditPreset(key);
    setEditJobTitle(meta.defaultTitle);
    setEditJobDesc(meta.defaultDescription);
    setEditMatrix(meta.defaultMatrix());
  };

  async function handleAddWorker(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !loginId.trim() || password.length < 6) {
      const msg = 'أدخل اسم العامل ورقم الدخول وكلمة مرور من 6 أحرف على الأقل.';
      setFormError(msg);
      ctx.notify(msg, 'warn');
      return;
    }
    if (!jobTitle.trim()) {
      const msg = 'اختر وظيفة جاهزة أو اكتب المسمى الوظيفي للعامل.';
      setFormError(msg);
      ctx.notify(msg, 'warn');
      return;
    }
    setFormError('');
    const presetMeta = WORKER_JOB_PRESET_MAP[jobPreset];
    setBusyId('new');
    try {
      const trimmedLogin = loginId.trim();
      const isEmail = trimmedLogin.includes('@');
      const perms = moduleMatrixToPerms(matrix, jobPreset);
      await apiFetch('/api/hr/users', {
        method: 'POST',
        body: JSON.stringify({
          name: name.trim(),
          loginId: trimmedLogin,
          email: isEmail ? trimmedLogin : '',
          phone: isEmail ? '' : trimmedLogin,
          password,
          roleKey: presetMeta.baseRoleKey,
          jobPreset,
          jobTitle: jobTitle.trim(),
          jobDescription: jobDesc.trim(),
          isRep: presetMeta.isRep,
          allowedWarehouses: allowedWh.length > 0 ? allowedWh : undefined,
          perms,
          autoEnableTeamMode: true,
        }),
      });
      setName('');
      setLoginId('');
      setPassword('');
      setFormError('');
      applyPresetToAdd('rep');
      setFormOpen(false);
      await ctx.refreshAll();
      ctx.notify('تمت إضافة العامل وحفظ وظيفته وصلاحياته بنجاح', 'ok');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر إضافة العامل';
      setFormError(msg);
      ctx.notify(msg, 'err');
    } finally {
      setBusyId(null);
    }
  }

  async function handleSaveEditWorker(e: React.FormEvent) {
    e.preventDefault();
    if (!editingWorker) return;
    if (!editName.trim() || !editJobTitle.trim()) {
      const msg = 'اسم العامل والمسمى الوظيفي مطلوبان.';
      setEditError(msg);
      ctx.notify(msg, 'warn');
      return;
    }
    if (editNewPass.trim() && editNewPass.trim().length < 6) {
      const msg = 'كلمة المرور الجديدة يجب أن تكون 6 أحرف على الأقل.';
      setEditError(msg);
      ctx.notify(msg, 'warn');
      return;
    }
    setEditError('');
    const presetMeta = WORKER_JOB_PRESET_MAP[editPreset];
    setBusyId(editingWorker.id);
    try {
      await apiFetch(`/api/hr/users/${editingWorker.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          name: editName.trim(),
          phone: editPhone.trim(),
          newPassword: editNewPass.trim() || undefined,
          jobPreset: editPreset,
          jobTitle: editJobTitle.trim(),
          jobDescription: editJobDesc.trim(),
          isRep: presetMeta.isRep,
          allowedWarehouses: editAllowedWh,
          perms: moduleMatrixToPerms(editMatrix, editPreset),
        }),
      });
      setEditingWorker(null);
      setEditError('');
      await ctx.refreshAll();
      ctx.notify('تم تحديث بيانات ووظيفة وصلاحيات العامل', 'ok');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر تحديث بيانات العامل';
      setEditError(msg);
      ctx.notify(msg, 'err');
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

  const activeAddPresetMeta = WORKER_JOB_PRESET_MAP[jobPreset];
  const activeEditPresetMeta = WORKER_JOB_PRESET_MAP[editPreset];

  return (
    <div className={`${cardCls} p-4 space-y-3`}>
      <div className="flex items-center justify-between gap-2 border-b border-[var(--border)] pb-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Users className="w-4 h-4 text-[var(--brand)] shrink-0" />
          <div className="min-w-0">
            <div className="text-[15.5px] font-extrabold text-[var(--text)]">فريق العمل / إضافة عامل</div>
            <div className="text-[12.5px] font-medium text-[var(--text-muted)]">
              {workers.length === 0 ? 'تعمل حالياً بمفردك كمالك للمنشأة' : `${workers.length} عامل مسجل بصلاحيات محددة`}
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setFormOpen((v) => !v)}
          className={`${formOpen ? btnSecondary : btnPrimary} min-h-[44px] px-3.5 text-[13.5px] font-bold shrink-0`}
        >
          <Plus className="w-4 h-4" />
          <span>{formOpen ? 'إخفاء' : 'إضافة عامل'}</span>
        </button>
      </div>

      {formOpen && (
        <form onSubmit={handleAddWorker} className="space-y-3 rounded-[var(--r-tile)] border border-[var(--border)] bg-[var(--surface-2)]/60 p-3">
          <div className="flex items-center gap-1.5 text-xs font-bold text-[var(--brand)]">
            <UserPlus className="w-4 h-4" />
            <span>حساب مستقل للعامل الجديد</span>
          </div>
          {formError && (
            <div className="p-2.5 rounded-[var(--r-sm)] bg-[var(--expense-soft)] border border-[var(--expense)]/30 text-xs font-semibold text-[var(--expense)]">
              {formError}
            </div>
          )}

          <div className="grid grid-cols-1 gap-2.5">
            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-[var(--text)]">اسم العامل *</span>
              <input
                className={inputCls}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="مثال: أحمد محمد"
                required
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-[var(--text)]">رقم الدخول أو الجوال أو البريد *</span>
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
              <span className="font-semibold text-[var(--text)]">كلمة المرور (6 أحرف فأكثر) *</span>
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

          {/* Preset Job Picker */}
          <div className="space-y-2 pt-1">
            <div className="text-[13px] font-bold text-[var(--text)]">اختر وظيفة جاهزة أو اكتب وظيفة جديدة</div>
            <div className="flex flex-wrap gap-1.5">
              {WORKER_JOB_PRESETS.map((p) => {
                const active = jobPreset === p.key;
                return (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => applyPresetToAdd(p.key)}
                    className={`min-h-[38px] px-3 rounded-[10px] border text-[12.5px] font-bold cursor-pointer transition ${
                      active
                        ? 'bg-[var(--brand)] text-white border-[var(--brand)]'
                        : 'bg-[var(--card)] text-[var(--text)] border-[var(--border)]'
                    }`}
                  >
                    {p.label}
                  </button>
                );
              })}
            </div>

            <div className="flex items-start gap-2 rounded-[var(--r-sm)] bg-[var(--warning-soft)]/60 border border-[var(--warning)]/30 px-3 py-2 text-[12px] text-[var(--text)]">
              <ShieldAlert className="w-4 h-4 text-[var(--warning)] shrink-0 mt-0.5" />
              <span>{activeAddPresetMeta.boundaryNote}</span>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-[var(--text)]">المسمى الوظيفي المكتوب *</span>
              <input
                className={inputCls}
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                placeholder="مثال: مندوب المنطقة الشرقية / كاتب فواتير"
                maxLength={80}
                required
              />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-[var(--text)]">وصف عمل العامل</span>
              <textarea
                rows={2}
                className={`${inputCls} min-h-[60px] py-2`}
                value={jobDesc}
                onChange={(e) => setJobDesc(e.target.value)}
                placeholder="اشرح مهام العامل وحدود عمله اليومية..."
                maxLength={400}
              />
            </label>
          </div>

          {(jobPreset === 'stock' || matrix.inventory.view || matrix.receiving.view) && (
            <WarehouseScopePicker
              warehouses={ctx.warehouses}
              selected={allowedWh}
              onChange={setAllowedWh}
            />
          )}

          <PermissionsMatrixEditor matrix={matrix} onChange={setMatrix} />

          <button type="submit" disabled={busyId === 'new'} className={`${btnPrimary} w-full`}>
            <UserPlus className="w-4 h-4" />
            <span>{busyId === 'new' ? 'جاري الحفظ...' : 'حفظ وإضافة العامل'}</span>
          </button>
        </form>
      )}

      {workers.length > 0 && (
        <div className={listGroupCls}>
          {workers.map((w) => {
            const isActive = Boolean(w.active);
            const loginDisplay = w.phone || w.email;
            const wPreset = inferPresetFromWorker(w);
            const titleDisplay = (w.job_title || '').trim() || WORKER_JOB_PRESET_MAP[wPreset].label;
            const descDisplay = (w.job_description || '').trim();
            const whIds = parseWhList(w.allowed_warehouses_json);
            const permCount = countGrantedModuleActions(permsToModuleMatrix(w.perms_json));
            return (
              <div key={w.id} className="px-3.5 py-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-[15px] font-extrabold text-[var(--text)] truncate">{w.name}</span>
                      <span className="text-[11.5px] font-bold px-2 py-0.5 rounded-[6px] bg-[var(--primary-soft)] text-[var(--brand)]">
                        {titleDisplay}
                      </span>
                    </div>
                    <div dir="ltr" className="text-[12px] font-medium font-mono-num text-[var(--text-muted)] truncate text-start">
                      {loginDisplay}
                    </div>
                    {descDisplay && (
                      <div className="text-[12px] text-[var(--text-muted)] leading-snug">{descDisplay}</div>
                    )}
                    <div className="text-[11.5px] font-semibold text-[var(--text-muted)] tabular-nums">
                      {permCount} صلاحية مفعّلة
                      {whIds.length > 0 ? ` · المستودعات: ${whIds.map((id) => whNameMap.get(id) || id).join('، ')}` : ''}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <ToggleSwitch
                      ariaLabel={`تفعيل ${w.name}`}
                      checked={isActive}
                      disabled={busyId === w.id}
                      onChange={(next) => handleToggleActive(w.id, next)}
                    />
                    <button
                      type="button"
                      aria-label={`تعديل ${w.name}`}
                      disabled={busyId === w.id}
                      onClick={() => openEditWorker(w)}
                      className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-[10px] inline-flex items-center justify-center text-[var(--brand)] active:bg-[var(--primary-soft)] cursor-pointer"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      aria-label={`حذف ${w.name}`}
                      disabled={busyId === w.id}
                      onClick={() => setPendingDelete({ id: w.id, name: w.name })}
                      className="w-10 h-10 min-w-[40px] min-h-[40px] rounded-[10px] inline-flex items-center justify-center text-[var(--expense)] active:bg-[var(--expense-soft)] cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <BottomSheet
        open={Boolean(editingWorker)}
        onClose={() => {
          setEditingWorker(null);
          setEditError('');
        }}
        title={`تعديل العامل: ${editingWorker?.name || ''}`}
        subtitle="تحديث الوظيفة ووصف العمل والمستودعات والصلاحيات"
      >
        {editingWorker && (
          <form onSubmit={handleSaveEditWorker} className="space-y-3">
            {editError && (
              <div className="p-2.5 rounded-[var(--r-sm)] bg-[var(--expense-soft)] border border-[var(--expense)]/30 text-xs font-semibold text-[var(--expense)]">
                {editError}
              </div>
            )}
            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-[var(--text)]">الاسم *</span>
              <input className={inputCls} value={editName} onChange={(e) => { setEditName(e.target.value); setEditError(''); }} required />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="block space-y-1 text-xs">
                <span className="font-semibold text-[var(--text)]">رقم الدخول / الجوال</span>
                <input dir="ltr" className={`${inputCls} font-mono-num text-start`} value={editPhone} onChange={(e) => { setEditPhone(e.target.value); setEditError(''); }} />
              </label>
              <label className="block space-y-1 text-xs">
                <span className="font-semibold text-[var(--text)]">كلمة مرور جديدة (اختياري)</span>
                <div className="relative">
                  <input
                    type={editShowPass ? 'text' : 'password'}
                    dir="ltr"
                    className={`${inputCls} pe-10 text-start`}
                    value={editNewPass}
                    onChange={(e) => { setEditNewPass(e.target.value); setEditError(''); }}
                    placeholder="اتركها فارغة"
                  />
                  <button
                    type="button"
                    aria-label={editShowPass ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                    onClick={() => setEditShowPass((v) => !v)}
                    className="absolute inset-y-0 end-0 w-9 flex items-center justify-center text-[var(--text-muted)] cursor-pointer"
                  >
                    {editShowPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </label>
            </div>
            {editNewPass.trim().length > 0 && (
              <div className="text-[11px] text-[var(--text-muted)]">
                تغيير كلمة المرور ينهي جميع جلسات العامل النشطة فوراً.
              </div>
            )}

            <div className="space-y-2">
              <div className="text-[12.5px] font-bold text-[var(--text)]">تطبيق قالب وظيفة جاهزة (اختياري)</div>
              <div className="flex flex-wrap gap-1.5">
                {WORKER_JOB_PRESETS.map((p) => (
                  <button
                    key={p.key}
                    type="button"
                    onClick={() => applyPresetToEdit(p.key)}
                    className={`min-h-[36px] px-2.5 rounded-[9px] border text-[12px] font-bold cursor-pointer ${
                      editPreset === p.key
                        ? 'bg-[var(--brand)] text-white border-[var(--brand)]'
                        : 'bg-[var(--card)] text-[var(--text)] border-[var(--border)]'
                    }`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
              <div className="flex items-start gap-2 rounded-[var(--r-sm)] bg-[var(--warning-soft)]/60 border border-[var(--warning)]/30 px-3 py-2 text-[11.5px] text-[var(--text)]">
                <ShieldAlert className="w-4 h-4 text-[var(--warning)] shrink-0 mt-0.5" />
                <span>{activeEditPresetMeta.boundaryNote}</span>
              </div>
            </div>

            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-[var(--text)]">المسمى الوظيفي المكتوب *</span>
              <input className={inputCls} value={editJobTitle} onChange={(e) => setEditJobTitle(e.target.value)} maxLength={80} required />
            </label>

            <label className="block space-y-1 text-xs">
              <span className="font-semibold text-[var(--text)]">وصف عمل العامل</span>
              <textarea rows={2} className={`${inputCls} min-h-[60px] py-2`} value={editJobDesc} onChange={(e) => setEditJobDesc(e.target.value)} maxLength={400} />
            </label>

            {(editPreset === 'stock' || editMatrix.inventory.view || editMatrix.receiving.view) && (
              <WarehouseScopePicker
                warehouses={ctx.warehouses}
                selected={editAllowedWh}
                onChange={setEditAllowedWh}
              />
            )}

            <PermissionsMatrixEditor matrix={editMatrix} onChange={setEditMatrix} />

            <button type="submit" disabled={busyId === editingWorker.id} className={`${btnPrimary} w-full`}>
              <span>{busyId === editingWorker.id ? 'جاري الحفظ...' : 'حفظ التعديلات'}</span>
            </button>
          </form>
        )}
      </BottomSheet>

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
