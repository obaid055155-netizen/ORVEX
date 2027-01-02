import React, { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  LogIn,
  Moon,
  PlusCircle,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import { apiFetch, setAuthToken } from '../lib/api';
import { ARAB_COUNTRIES, CURRENCIES } from '../shared/catalog';
import type { TenantSettings, UserSession } from '../shared/types';
import { OrvexBrandLockup, OrvexLogo, btnPrimary, btnSecondary, cardCls, inputCls } from './UiPrimitives';

export function AuthViews({
  authScreen,
  setAuthScreen,
  dark,
  setDark,
  demoMode,
  onAuthenticated,
}: {
  authScreen: 'ORV-001' | 'ORV-002' | 'ORV-003' | 'ORV-005' | 'ORV-006';
  setAuthScreen: (s: 'ORV-001' | 'ORV-002' | 'ORV-003' | 'ORV-005' | 'ORV-006') => void;
  dark: boolean;
  setDark: (d: boolean) => void;
  demoMode: boolean;
  onAuthenticated: (user: UserSession, settings: TenantSettings) => void;
}) {
  const [email, setEmail] = useState(demoMode ? 'owner@orvex.app' : '');
  const [password, setPassword] = useState('');
  const [showPass, setShowPass] = useState(false);
  const [requires2FA, setRequires2FA] = useState(false);
  const [twoFactorCode, setTwoFactorCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Onboarding registration state (ORV-003 -> ORV-005)
  const [regName, setRegName] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regPass, setRegPass] = useState('');
  const [showRegPass, setShowRegPass] = useState(false);
  const [regTemplate, setRegTemplate] = useState<'retail' | 'distribution' | 'services' | 'enterprise'>('distribution');
  const [regCountry, setRegCountry] = useState('SA');
  const [regCurrency, setRegCurrency] = useState('SAR');
  const [regTaxEnabled, setRegTaxEnabled] = useState(true);
  const [regTaxRate, setRegTaxRate] = useState(15);
  const [regOpeningCash, setRegOpeningCash] = useState<string>('0');
  const [emailExists, setEmailExists] = useState(false);
  const [checkingEmail, setCheckingEmail] = useState(false);

  // Auth history stack for exact Back navigation across ORV-001..ORV-006
  const [authHistory, setAuthHistory] = useState<Array<'ORV-001' | 'ORV-002' | 'ORV-003' | 'ORV-005' | 'ORV-006'>>([]);

  function goAuth(next: 'ORV-001' | 'ORV-002' | 'ORV-003' | 'ORV-005' | 'ORV-006') {
    if (next === authScreen) return;
    setAuthHistory((prev) => [...prev.slice(-29), authScreen]);
    setAuthScreen(next);
  }

  function goAuthBack() {
    if (authHistory.length > 0) {
      const target = authHistory[authHistory.length - 1];
      setAuthHistory((prev) => prev.slice(0, -1));
      setAuthScreen(target);
      return;
    }
    const fallbackMap: Record<'ORV-001' | 'ORV-002' | 'ORV-003' | 'ORV-005' | 'ORV-006', 'ORV-001' | 'ORV-002' | 'ORV-003'> = {
      'ORV-001': 'ORV-001',
      'ORV-002': 'ORV-001',
      'ORV-003': 'ORV-001',
      'ORV-005': 'ORV-003',
      'ORV-006': 'ORV-002',
    };
    setAuthScreen(fallbackMap[authScreen]);
  }


  async function handleLogin(loginEmail = email, loginPass = password) {
    setError('');
    if (!loginEmail.trim() || !loginPass) {
      setError('يرجى إدخال البريد أو رقم الجوال وكلمة المرور.');
      return;
    }
    if (requires2FA && twoFactorCode.trim().length < 6) {
      setError('يرجى إدخال رمز التحقق الثنائي المكون من 6 أرقام.');
      return;
    }
    setLoading(true);
    try {
      const resp = await apiFetch<{
        token?: string;
        user?: UserSession;
        settings?: TenantSettings;
        requires2FA?: boolean;
        message?: string;
      }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({
          email: loginEmail.trim(),
          password: loginPass,
          ...(requires2FA ? { twoFactorCode: twoFactorCode.trim() } : {}),
        }),
      });
      if (resp.requires2FA) {
        setRequires2FA(true);
        setError(resp.message || 'يرجى إدخال رمز التحقق الثنائي (2FA).');
        return;
      }
      if (!resp.token || !resp.user || !resp.settings) {
        throw new Error('استجابة دخول غير مكتملة من الخادم.');
      }
      setRequires2FA(false);
      setTwoFactorCode('');
      setAuthToken(resp.token);
      onAuthenticated(resp.user, resp.settings);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل الدخول');
    } finally {
      setLoading(false);
    }
  }

  async function handleCompleteWizard(skipOpening = false) {
    setError('');
    setEmailExists(false);
    if (regTaxEnabled && (!Number.isFinite(regTaxRate) || regTaxRate < 0 || regTaxRate > 100)) {
      setError('نسبة الضريبة يجب أن تكون بين 0 و 100.');
      return;
    }
    const parsedOpeningCash = skipOpening || regOpeningCash.trim() === '' ? 0 : Number(regOpeningCash);
    if (!skipOpening && (!Number.isFinite(parsedOpeningCash) || parsedOpeningCash < 0)) {
      setError('العهدة الافتتاحية يجب أن تكون رقماً غير سالب.');
      return;
    }
    setLoading(true);
    try {
      const resp = await apiFetch<{ token: string; user: UserSession; settings: TenantSettings }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({
          name: regName.trim(),
          email: regEmail.trim().toLowerCase(),
          phone: regPhone.trim(),
          password: regPass,
          activityTemplate: regTemplate,
          country: regCountry,
          currency: regCurrency,
          taxEnabled: regTaxEnabled,
          taxRate: regTaxRate,
          openingCash: skipOpening ? 0 : parsedOpeningCash,
        }),
      });
      setAuthToken(resp.token);
      onAuthenticated(resp.user, resp.settings);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'تعذر إنشاء الحساب';
      if (msg.includes('مسجل مسبقاً')) {
        setEmailExists(true);
      }
      setError(msg);
    } finally {
      setLoading(false);
    }
  }

  const wizardStep = authScreen === 'ORV-003' ? 1 : authScreen === 'ORV-005' ? 2 : 0;

  return (
    <div className="relative min-h-dvh flex flex-col bg-[var(--bg)] text-[var(--text)] overflow-x-clip">
      <div className="pointer-events-none fixed inset-x-0 top-0 z-0 flex justify-center overflow-hidden">
        <svg viewBox="0 0 430 340" preserveAspectRatio="xMidYMin slice" aria-hidden="true" className="w-full max-w-[460px] h-[300px] opacity-90">
          <path d="M-20 0 H450 V88 C360 150 230 92 118 158 C55 195 10 218 -20 205 Z" fill="var(--wave-1)" />
          <path d="M150 -10 C215 62 325 32 450 92 L450 -10 Z" fill="var(--wave-2)" opacity="0.55" />
        </svg>
      </div>
      <header className="w-full border-b border-[var(--border)]/70 bg-[var(--surface)]/90 backdrop-blur-md text-[var(--text)] sticky top-0 z-20 pt-[env(safe-area-inset-top)]">
        <div className="max-w-[460px] mx-auto px-4 min-h-[56px] flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            {authScreen !== 'ORV-001' && (
              <button
                type="button"
                data-testid="auth-back-btn"
                onClick={goAuthBack}
                className="min-w-[44px] min-h-[44px] rounded-[var(--r-tile)] border border-[var(--bd)] bg-[var(--card)] shadow-[var(--sh)] hover:border-[var(--pri)] active:border-[var(--pri)] text-[var(--tx)] inline-flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                aria-label="رجوع"
              >
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => goAuth('ORV-001')}
              className="flex items-center gap-2.5 min-h-[44px] text-start cursor-pointer min-w-0"
            >
              <OrvexLogo size={32} variant="plain" />
              <div className="min-w-0">
                <div className="font-semibold text-[14px] leading-tight text-[#1F1F1F] dark:text-[#E8EAED] truncate">
                  أورفكس <span className="opacity-40 font-normal">|</span>{' '}
                  <span dir="ltr"><span className="text-[#00A88F]">O</span>RVE<span className="text-[#00A88F]">X</span></span>
                </div>
              </div>
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setDark(!dark)}
              aria-label="تبديل الوضع فاتح/داكن"
              className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center rounded-[var(--r-tile)] border border-[var(--bd)] bg-[var(--card)] shadow-[var(--sh)] hover:border-[var(--pri)] active:border-[var(--pri)] text-[var(--tx)] cursor-pointer transition-colors"
            >
              {dark ? <Sun className="w-4 h-4 text-[var(--gold)]" /> : <Moon className="w-4 h-4 text-[var(--tx)]" />}
            </button>
            {authScreen !== 'ORV-002' && (
              <button
                type="button"
                onClick={() => goAuth('ORV-002')}
                className="inline-flex items-center justify-center gap-1 min-h-[44px] rounded-[var(--r-tile)] border border-[var(--bd)] bg-[var(--card)] shadow-[var(--sh)] hover:border-[var(--pri)] active:border-[var(--pri)] text-[var(--tx)] px-3 text-[12px] font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors"
              >
                <LogIn className="w-3.5 h-3.5 text-[var(--pri)]" />
                <span>دخول</span>
              </button>
            )}
            {authScreen !== 'ORV-003' && authScreen !== 'ORV-005' && (
              <button
                type="button"
                onClick={() => goAuth('ORV-003')}
                className="inline-flex items-center justify-center gap-1 min-h-[44px] rounded-[var(--r-tile)] orvex-pri-grad px-3.5 text-[12px] font-bold whitespace-nowrap shrink-0 cursor-pointer transition-all"
              >
                <span>ابدأ</span>
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1 w-full max-w-[460px] mx-auto px-4 pt-5 pb-[max(2rem,env(safe-area-inset-bottom))] flex flex-col justify-center">
        {/* ORV-001 WELCOME */}
        {authScreen === 'ORV-001' && (
          <div data-testid="welcome-view" className="space-y-4">
            <section className={`${cardCls} p-5 space-y-4 flex flex-col justify-between`}>
              <div className="space-y-4">
                <div className="flex flex-col items-center gap-1.5 pb-4 border-b border-[var(--bd)] text-center">
                  <OrvexBrandLockup size={68} />
                  <div className="text-[12px] font-semibold text-[var(--pri)] mt-1">نظام المحاسبة وإدارة الأعمال</div>
                </div>
                <div>
                  <div className="text-[12px] font-bold text-[var(--pri)] mb-1">
                    نظام موحد لإدارة المبيعات والمخزون والمحاسبة والعهد
                  </div>
                  <h1 className="text-[20px] font-bold text-[var(--text)] leading-snug text-balance">
                    تحكم كامل في مبيعاتك ومخزونك ومحاسبتك من جوالك
                  </h1>
                  <p className="text-[var(--text-muted)] mt-2 text-[13px] leading-relaxed">
                    منصة عملية لإدارة الفواتير الضريبية، متابعة العملاء والتحصيلات، ضبط عهد المندوبين، والتقارير المالية الدقيقة.
                  </p>
                </div>
              </div>

              <div className="flex flex-col gap-2.5 pt-2">
                <button type="button" onClick={() => goAuth('ORV-003')} className={`${btnPrimary} w-full`}>
                  <PlusCircle className="w-4 h-4" />
                  <span>إنشاء مساحة عمل جديدة</span>
                </button>
                <button type="button" onClick={() => goAuth('ORV-002')} className={`${btnSecondary} w-full`}>
                  <LogIn className="w-4 h-4 text-[var(--pri)]" />
                  <span>تسجيل الدخول لمنشأة</span>
                </button>
              </div>
            </section>

            <div className="flex flex-col gap-3.5">
              <section className={`${cardCls} overflow-hidden`}>
                <div className="px-4 py-3 border-b border-[var(--bd)]">
                  <div className="font-extrabold text-[15px] text-[var(--tx)]">مزايا التشغيل والرقابة</div>
                </div>
                <div className="divide-y divide-[var(--bd)]">
                  <div className="px-4 py-3">
                    <div className="font-bold text-[14px] text-[var(--text)]">محاسبة مزدوجة آلية</div>
                    <p className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 leading-relaxed">
                      ترحيل قيود تلقائي ومتوازن مع 22 حساباً قياسياً وميزان مراجعة فوري.
                    </p>
                  </div>
                  <div className="px-4 py-3">
                    <div className="font-bold text-[14px] text-[var(--text)]">إدارة مرنة (فردي أو مع عمال)</div>
                    <p className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 leading-relaxed">
                      ابدأ فوراً بصفتك مالك المنشأة، وأضف عمالك متى ما أردت بمفاتيح صلاحيات واضحة.
                    </p>
                  </div>
                  <div className="px-4 py-3">
                    <div className="font-bold text-[14px] text-[var(--text)]">جاهز للعمل بدون إنترنت</div>
                    <p className="text-[12.5px] font-medium text-[var(--text-muted)] mt-0.5 leading-relaxed">
                      حفظ تلقائي للعمليات محلياً عند انقطاع الشبكة ومزامنة فور عودة الاتصال.
                    </p>
                  </div>
                </div>
              </section>

              <section className={`${cardCls} p-4 flex flex-col gap-1`}>
                <div className="flex items-center justify-between gap-2 text-[14px]">
                  <div className="flex items-center gap-1.5 font-bold text-[var(--tx)]">
                    <ShieldCheck className="w-4 h-4 text-[var(--pri)] shrink-0" />
                    <span>الباقة المجانية · 22 دولة عربية</span>
                  </div>
                  <span className="text-[12.5px] font-extrabold text-[var(--pri)]">40 عملية</span>
                </div>
                <span className="text-[12.5px] font-medium text-[var(--mu)]">
                  تتضمن تجربة جميع الأقسام والطباعة والتقارير ورمز ZATCA.
                </span>
              </section>
            </div>
          </div>
        )}

          {/* ORV-002 LOGIN */}
          {authScreen === 'ORV-002' && (
            <div data-testid="login-view" className="w-full max-w-[460px] mx-auto space-y-3.5">
              <section className={`${cardCls} p-5`}>
                <div className="flex flex-col items-center text-center gap-2 mb-4 pb-4 border-b border-[var(--bd)]">
                  <OrvexBrandLockup size={56} />
                  <div className="min-w-0 mt-1">
                    <h1 className="text-[16px] font-extrabold text-[var(--tx)]">تسجيل الدخول</h1>
                    <p className="text-[12.5px] font-medium text-[var(--mu)] mt-0.5">
                      أدخل البريد الإلكتروني أو رقم الجوال/الدخول وكلمة المرور.
                    </p>
                  </div>
                </div>

                {error && (
                  <div className="mb-3 px-3 py-2.5 rounded-[var(--r-control)] bg-[var(--error-soft)] border border-[var(--er)]/35 text-[var(--er)] text-[13px] font-semibold">
                    {error}
                  </div>
                )}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    handleLogin();
                  }}
                  className="space-y-3"
                >
                  <div>
                    <label className="block text-[12.5px] font-semibold text-[var(--text)] mb-1">البريد الإلكتروني أو رقم الدخول / الجوال</label>
                    <input
                      dir="ltr"
                      autoComplete="username"
                      disabled={requires2FA}
                      className={inputCls}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@company.com"
                      required
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[12.5px] font-semibold text-[var(--text)]">كلمة المرور</label>
                      <button
                        type="button"
                        onClick={() => goAuth('ORV-006')}
                        className="text-[12.5px] font-semibold text-[var(--brand)] active:underline cursor-pointer min-h-[48px] px-1"
                      >
                        نسيت كلمة المرور؟
                      </button>
                    </div>
                    <div className="relative">
                      <input
                        dir="ltr"
                        autoComplete="current-password"
                        disabled={requires2FA}
                        type={showPass ? 'text' : 'password'}
                        className={`${inputCls} pe-12`}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        required
                      />
                      <button
                        type="button"
                        onClick={() => setShowPass((v) => !v)}
                        aria-label={showPass ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                        className="absolute inset-y-0 end-0 min-w-[48px] flex items-center justify-center text-[var(--text-muted)] active:text-[var(--text)] cursor-pointer"
                      >
                        {showPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {requires2FA && (
                    <div data-testid="login-2fa-box" className="space-y-1.5 pt-1 border-t border-[var(--border)]">
                      <div className="flex items-center justify-between">
                        <label className="text-[12.5px] font-semibold text-[var(--text)]">رمز التحقق الثنائي (6 أرقام)</label>
                        <button
                          type="button"
                          onClick={() => {
                            setRequires2FA(false);
                            setTwoFactorCode('');
                            setError('');
                          }}
                          className="text-[12px] font-semibold text-[var(--text-muted)] cursor-pointer"
                        >
                          تغيير الحساب
                        </button>
                      </div>
                      <input
                        dir="ltr"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        maxLength={6}
                        className={`${inputCls} font-mono-num text-center tracking-widest`}
                        value={twoFactorCode}
                        onChange={(e) => setTwoFactorCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                        placeholder="000000"
                        required
                      />
                    </div>
                  )}

                  <div className="flex items-center gap-2 pt-1">
                    <button type="submit" disabled={loading} className={`${btnPrimary} flex-1`}>
                      <Lock className="w-4 h-4" />
                      <span>{loading ? 'جاري التحقق...' : requires2FA ? 'تأكيد الرمز والدخول' : 'دخول آمن'}</span>
                    </button>
                  </div>
                </form>

                <div className="mt-4 pt-3 border-t border-[var(--border)] flex flex-wrap items-center justify-between gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => goAuth('ORV-003')}
                    className="font-semibold text-[var(--brand)] active:underline cursor-pointer min-h-[48px] px-1"
                  >
                    إنشاء حساب جديد
                  </button>
                  <button
                    type="button"
                    onClick={goAuthBack}
                    className="text-[var(--text-muted)] active:text-[var(--text)] cursor-pointer min-h-[48px] px-1"
                  >
                    رجوع للسابق
                  </button>
                </div>
              </section>
            </div>
          )}

          {/* ONBOARDING STEPPER (ORV-003 / ORV-005) */}
          {wizardStep > 0 && (
            <div className="w-full max-w-[480px] mx-auto space-y-3.5">
              <div className="flex items-center justify-between gap-1.5 px-0.5">
                {[
                  { step: 1, label: 'البيانات' },
                  { step: 2, label: 'النشاط والعملة' },
                ].map((s, idx) => {
                  const active = wizardStep === s.step;
                  const done = wizardStep > s.step;
                  return (
                    <React.Fragment key={s.step}>
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span
                          className={`w-6 h-6 rounded-full text-[12px] font-mono-num font-bold inline-flex items-center justify-center shrink-0 ${
                            done
                              ? 'bg-[var(--success-solid)] text-[var(--on-success)]'
                              : active
                                ? 'orvex-pri-grad'
                                : 'bg-[var(--surface-2)] text-[var(--text-muted)]'
                          }`}
                        >
                          {done ? <Check className="w-3.5 h-3.5" /> : s.step}
                        </span>
                        <span
                          className={`text-[13px] leading-snug ${
                            active ? 'font-bold text-[var(--tx)]' : 'font-medium text-[var(--mu)]'
                          }`}
                        >
                          {s.label}
                        </span>
                      </div>
                      {idx < 1 && <div className="flex-1 h-px bg-[var(--bd)]" />}
                    </React.Fragment>
                  );
                })}
              </div>

              {authScreen === 'ORV-003' && (
                <div data-testid="register-view" className={`${cardCls} p-4`}>
                  <h2 className="text-[17px] font-extrabold mb-0.5">إنشاء حساب جديد</h2>
                  <p className="text-[13px] font-medium text-[var(--mu)] mb-2">عرّف اسم نشاطك وبيانات التواصل الأساسية للبدء فوراً.</p>
                  <div className="mb-3 px-3 py-2 rounded-[var(--r-control)] bg-[var(--surface-2)] text-[12px] text-[var(--text-muted)] leading-relaxed">
                    يبدأ حسابك كمالك منشأة بوضع فردي مرن، ويمكنك إضافة عمالك وصلاحياتهم في أي وقت دون فقد بيانات (بديل شاشة اختيار نوع الحساب ORV-004).
                  </div>
                  {error && (
                    <div className="mb-3 p-2.5 rounded-[var(--r-control)] bg-[var(--error-soft)] border border-[var(--er)]/40 text-[var(--er)] text-[13px] font-semibold space-y-2">
                      <div>{error}</div>
                      {emailExists && (
                        <button
                          type="button"
                          data-testid="duplicate-email-login-btn"
                          onClick={() => {
                            const clean = regEmail.trim().toLowerCase();
                            if (clean) setEmail(clean);
                            setError('');
                            setEmailExists(false);
                            goAuth('ORV-002');
                          }}
                          className={`${btnPrimary} w-full`}
                        >
                          <LogIn className="w-4 h-4" />
                          <span>تسجيل الدخول</span>
                        </button>
                      )}
                    </div>
                  )}
                  <div className="space-y-3">
                    <div>
                      <label className="block text-[12.5px] font-semibold mb-1">اسم النشاط أو المتجر</label>
                      <input
                        className={inputCls}
                        value={regName}
                        onChange={(e) => setRegName(e.target.value)}
                        placeholder="مثال: متجر النور"
                      />
                    </div>
                    <div className="grid grid-cols-1 gap-3">
                      <div>
                        <label className="block text-[12.5px] font-semibold mb-1">البريد الإلكتروني</label>
                        <input
                          dir="ltr"
                          autoComplete="email"
                          type="email"
                          className={inputCls}
                          value={regEmail}
                          onChange={(e) => {
                            setRegEmail(e.target.value);
                            if (emailExists) {
                              setEmailExists(false);
                              setError('');
                            }
                          }}
                          placeholder="name@company.com"
                        />
                      </div>
                      <div>
                        <label className="block text-[12.5px] font-semibold mb-1">رقم الجوال</label>
                        <input dir="ltr" inputMode="tel" className={`${inputCls} font-mono-num`} value={regPhone} onChange={(e) => setRegPhone(e.target.value)} placeholder="05xxxxxxxx" />
                      </div>
                    </div>
                    <div>
                      <label className="block text-[12.5px] font-semibold mb-1">كلمة المرور (6 أحرف فأكثر)</label>
                      <div className="relative">
                        <input
                          dir="ltr"
                          autoComplete="new-password"
                          type={showRegPass ? 'text' : 'password'}
                          className={`${inputCls} pe-12`}
                          value={regPass}
                          onChange={(e) => setRegPass(e.target.value)}
                        />
                        <button
                          type="button"
                          onClick={() => setShowRegPass((v) => !v)}
                          aria-label={showRegPass ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                          className="absolute inset-y-0 end-0 min-w-[48px] flex items-center justify-center text-[var(--text-muted)] cursor-pointer"
                        >
                          {showRegPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-[var(--bd)]">
                      <div className="flex items-center gap-1.5">
                        <button type="button" onClick={goAuthBack} className={btnSecondary}>
                          <ArrowRight className="w-3.5 h-3.5" />
                          <span>رجوع</span>
                        </button>
                        <button type="button" onClick={() => goAuth('ORV-002')} className={btnSecondary}>
                          لدي حساب
                        </button>
                      </div>
                      <button
                        type="button"
                        disabled={checkingEmail}
                        onClick={async () => {
                          const cleanEmail = regEmail.trim().toLowerCase();
                          if (!regName.trim() || !cleanEmail || regPass.length < 6) {
                            setEmailExists(false);
                            setError('أدخل الاسم والبريد وكلمة مرور لا تقل عن 6 أحرف.');
                            return;
                          }
                          if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
                            setEmailExists(false);
                            setError('صيغة البريد الإلكتروني غير صالحة.');
                            return;
                          }
                          setCheckingEmail(true);
                          setEmailExists(false);
                          setError('');
                          try {
                            const check = await apiFetch<{ exists: boolean }>('/api/auth/check-email', {
                              method: 'POST',
                              body: JSON.stringify({ email: cleanEmail }),
                            });
                            if (check.exists) {
                              setEmailExists(true);
                              setError('البريد مسجل مسبقاً.');
                              return;
                            }
                            goAuth('ORV-005');
                          } catch (err) {
                            setError(err instanceof Error ? err.message : 'تعذر التحقق من البريد الإلكتروني');
                          } finally {
                            setCheckingEmail(false);
                          }
                        }}
                        className={btnPrimary}
                      >
                        <span>{checkingEmail ? 'جاري التحقق...' : 'التالي'}</span>
                        <ArrowLeft className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              )}


              {authScreen === 'ORV-005' && (
                <div className={`${cardCls} p-4`}>
                  <h2 className="text-[17px] font-extrabold mb-0.5">تهيئة النشاط والأرصدة الافتتاحية</h2>
                  <p className="text-[13px] font-medium text-[var(--mu)] mb-4">إعداد الدولة والعملة والضريبة وقالب النشاط.</p>
                  {error && (
                    <div className="mb-3 p-2.5 rounded-[var(--r-control)] bg-[var(--error-soft)] border border-[var(--er)]/40 text-[var(--er)] text-[13px] font-semibold space-y-2">
                      <div>{error}</div>
                      {emailExists && (
                        <button
                          type="button"
                          onClick={() => {
                            const clean = regEmail.trim().toLowerCase();
                            if (clean) setEmail(clean);
                            setError('');
                            setEmailExists(false);
                            goAuth('ORV-002');
                          }}
                          className={`${btnPrimary} w-full`}
                        >
                          <LogIn className="w-4 h-4" />
                          <span>تسجيل الدخول</span>
                        </button>
                      )}
                    </div>
                  )}
                  <div className="grid grid-cols-1 gap-3">
                    <div>
                      <label className="block text-[12.5px] font-semibold mb-1">قالب النشاط</label>
                      <select className={inputCls} value={regTemplate} onChange={(e) => setRegTemplate(e.target.value as typeof regTemplate)}>
                        <option value="distribution">تجارة وتوزيع</option>
                        <option value="retail">بيع تجزئة</option>
                        <option value="services">خدمات واستشارات</option>
                        <option value="enterprise">منشأة متعددة الفروع</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[12.5px] font-semibold mb-1">الدولة (22 دولة عربية)</label>
                      <select
                        className={inputCls}
                        value={regCountry}
                        onChange={(e) => {
                          const code = e.target.value;
                          setRegCountry(code);
                          const meta = ARAB_COUNTRIES.find((c) => c.code === code);
                          if (meta) {
                            setRegCurrency(meta.currency);
                            setRegTaxEnabled(meta.defaultTaxEnabled);
                            setRegTaxRate(meta.defaultTaxRate);
                          }
                        }}
                      >
                        {ARAB_COUNTRIES.map((c) => (
                          <option key={c.code} value={c.code}>
                            {c.nameAr} ({c.currency})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-2 gap-2.5">
                      <div>
                        <label className="block text-[12.5px] font-semibold mb-1">العملة الأساسية</label>
                        <select className={inputCls} value={regCurrency} onChange={(e) => setRegCurrency(e.target.value)}>
                          {CURRENCIES.map((c) => (
                            <option key={c.code} value={c.code}>
                              {c.code} — {c.symbol}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[12.5px] font-semibold mb-1">العهدة الافتتاحية</label>
                        <input
                          type="number"
                          min={0}
                          placeholder="0"
                          className={`${inputCls} font-mono-num`}
                          value={regOpeningCash}
                          onChange={(e) => setRegOpeningCash(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5 pt-1">
                      <input id="taxEn" type="checkbox" checked={regTaxEnabled} onChange={(e) => setRegTaxEnabled(e.target.checked)} className="w-4 h-4 accent-[var(--brand)]" />
                      <label htmlFor="taxEn" className="text-[13px] font-semibold">تفعيل ضريبة القيمة المضافة</label>
                    </div>
                    {regTaxEnabled && (
                      <div>
                        <label className="block text-[12.5px] font-semibold mb-1">نسبة الضريبة (%)</label>
                        <input type="number" className={`${inputCls} font-mono-num`} value={regTaxRate} onChange={(e) => setRegTaxRate(Number(e.target.value))} />
                      </div>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mt-4 pt-3 border-t border-[var(--border)]">
                    <button type="button" onClick={goAuthBack} className={btnSecondary}>
                      <ArrowRight className="w-3.5 h-3.5" />
                      <span>رجوع</span>
                    </button>
                    <div className="flex items-center gap-2">
                      <button type="button" disabled={loading} onClick={() => handleCompleteWizard(true)} className={btnSecondary}>
                        تخطي
                      </button>
                      <button type="button" disabled={loading} onClick={() => handleCompleteWizard(false)} className={btnPrimary}>
                        <CheckCircle2 className="w-4 h-4" />
                        <span>{loading ? 'جاري التأسيس...' : 'حفظ وبدء'}</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ORV-006 PASSWORD RECOVERY */}
          {authScreen === 'ORV-006' && (
            <div className={`${cardCls} w-full max-w-[460px] mx-auto p-5`}>
              <h2 className="text-[17px] font-extrabold mb-2">استعادة كلمة المرور</h2>
              <div className="mb-4 p-3 rounded-[var(--r-control)] bg-[var(--warning-soft)] border border-[var(--wa)]/40 text-[var(--text)] text-[13px] font-semibold leading-relaxed">
                استعادة كلمة المرور غير متاحة حالياً، تواصل مع مسؤول المنشأة
              </div>
              <div className="flex items-center justify-start pt-1">
                <button type="button" onClick={goAuthBack} className={btnSecondary}>
                  <ArrowRight className="w-3.5 h-3.5" />
                  <span>رجوع</span>
                </button>
              </div>
            </div>
          )}
      </main>
    </div>
  );
}
