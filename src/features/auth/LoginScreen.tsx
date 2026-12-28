import { CreateMosqueModal } from '../tenant/CreateMosqueModal';
import { useMemberships } from '../../hooks/useMemberships';
import { useTenantControls } from '../tenant/TenantContext';
import { DEFAULT_TENANT } from '../../config';
import { sameTenant } from '../../domain/tenant';
import { useState } from 'preact/hooks';
import type { AuthState } from './useAuth';
import { loginErrorMessage } from '../../domain/authErrors';

interface Props {
  auth: AuthState;
}

function MosqueChoices({ uid }: { uid: string }) {
  const { tenant, setTenant } = useTenantControls();
  const { options, loading } = useMemberships(uid, tenant);
  const [creating, setCreating] = useState(false);
  return (
    <>
      {loading && <p>جاري البحث عن حلقاتك…</p>}
      {options.map((o) => (
        <button
          key={o.mosqueId + '/' + o.halaqaId}
          class="w-full rounded-xl border border-forest p-2 text-forest"
          onClick={() => setTenant({ mosqueId: o.mosqueId, halaqaId: o.halaqaId })}
        >
          {o.mosqueName} · {o.halaqaName}
        </button>
      ))}
      <button
        class="w-full bg-forest text-parchment rounded-xl py-3 font-bold"
        onClick={() => setCreating(true)}
      >
        إنشاء مسجد جديد
      </button>
      {creating && (
        <CreateMosqueModal
          ownerUid={uid}
          onClose={() => setCreating(false)}
          onCreated={setTenant}
        />
      )}
    </>
  );
}

export function LoginScreen({ auth }: Props) {
  const { tenant, resetTenant } = useTenantControls();
  const [register, setRegister] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [resetSent, setResetSent] = useState(false);

  const statusText =
    auth.status === 'loading'
      ? 'جاري التحقق من الجلسة…'
      : auth.status === 'checking-membership'
        ? 'جاري التحقق من الصلاحية…'
        : auth.status === 'denied'
          ? 'اختار حلقتك أو أنشئ مسجدك عشان تبدأ.'
          : auth.status === 'unreachable'
            ? // Deliberately NOT phrased as a rejection: we never got an answer.
              // Saying "غير مصرّح" here is what locked the teacher out before.
              'مقدرناش نتأكد من صلاحيتك — الاتصال مش شغال. الجلسة لسه مفتوحة.'
            : register
              ? 'أنشئ حسابك، وبعدها أضف مسجدك وحلقتك.'
              : 'سجّل الدخول لمتابعة الحلقة';

  async function handleSubmit(e: Event) {
    e.preventDefault();
    setError('');
    if (!email || !password) return;
    setSubmitting(true);
    try {
      if (register) await auth.signUp(email, password);
      else await auth.signIn(email.trim(), password);
    } catch (err) {
      console.error('login failed:', err);
      setError(loginErrorMessage(err));
    } finally {
      setSubmitting(false);
    }
  }

  async function handleReset() {
    if (!email) {
      setError('اكتب بريدك الإلكتروني أولاً ثم اضغط "نسيت كلمة السر".');
      return;
    }
    try {
      await auth.resetPassword(email);
      setResetSent(true);
    } catch (err) {
      console.error('reset failed:', err);
      setError('تعذّر إرسال رابط إعادة التعيين.');
    }
  }

  const showForm = auth.status === 'signed-out';

  return (
    <div
      class="fixed inset-0 z-50 flex items-center justify-center p-6"
      style={{ background: 'linear-gradient(165deg, #0F3D2E, #0A2E22)' }}
      dir="rtl"
    >
      <div class="w-full max-w-sm max-h-full overflow-y-auto bg-white rounded-2xl shadow-xl p-8 text-center space-y-4">
        <div class="text-4xl">📖</div>
        <h1 class="text-xl font-extrabold text-ink-dark">متابعة حفظ القرآن</h1>
        <p class="text-sm text-taupe">{statusText}</p>

        {auth.status === 'unreachable' && (
          <div class="space-y-2">
            <button
              class="w-full bg-forest text-parchment rounded-xl py-3 text-sm font-bold"
              onClick={() => auth.retryMembership()}
            >
              حاول تاني
            </button>
            <button class="text-xs text-taupe underline" onClick={() => auth.signOutUser()}>
              تسجيل خروج
            </button>
          </div>
        )}

        {auth.status === 'denied' && (
          <div class="flex flex-col items-center gap-2">
            {auth.user && !auth.user.isAnonymous && (
              <MosqueChoices key={auth.user.uid} uid={auth.user.uid} />
            )}
            {/* The device remembers the last mosque it was on. If the account
                has no membership there, signing in again just walks back into
                the same denial — so offer the way back explicitly rather than
                leaving "clear your browser data" as the only escape. */}
            {!sameTenant(tenant, DEFAULT_TENANT) && (
              <button class="text-xs text-forest underline font-semibold" onClick={resetTenant}>
                الرجوع إلى المسجد الافتراضي
              </button>
            )}
            <button class="text-xs text-taupe underline" onClick={() => auth.signOutUser()}>
              تسجيل خروج وتجربة حساب آخر
            </button>
          </div>
        )}

        {showForm && (
          <form class="space-y-3 text-right" onSubmit={handleSubmit}>
            <div class="space-y-1">
              <label class="text-xs font-semibold text-[#5B5646]">البريد الإلكتروني</label>
              <input
                type="email"
                required
                dir="ltr"
                class="w-full border border-hairline rounded-xl px-3.5 py-2.5 text-sm text-left text-ink-dark focus:outline-none focus:ring-2 focus:ring-forest"
                value={email}
                onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
                autocomplete="username"
              />
            </div>
            <div class="space-y-1">
              <label class="text-xs font-semibold text-[#5B5646]">كلمة السر</label>
              <input
                type="password"
                required
                dir="ltr"
                class="w-full border border-hairline rounded-xl px-3.5 py-2.5 text-sm text-left text-ink-dark focus:outline-none focus:ring-2 focus:ring-forest"
                value={password}
                onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
                minLength={register ? 6 : undefined}
                autocomplete={register ? 'new-password' : 'current-password'}
              />
            </div>

            {error && <div class="text-xs text-red-600">{error}</div>}
            {resetSent && (
              <div class="text-xs text-forest">تم إرسال رابط إعادة التعيين إلى بريدك.</div>
            )}

            <button
              type="submit"
              disabled={submitting}
              class="w-full bg-forest text-parchment rounded-xl py-3 text-sm font-bold disabled:opacity-60"
            >
              {submitting ? 'لحظة…' : register ? 'إنشاء الحساب' : 'دخول'}
            </button>
            <button
              type="button"
              disabled={submitting}
              class="text-sm text-forest font-bold block mx-auto"
              onClick={() => {
                setRegister(!register);
                setError('');
                setPassword('');
                setResetSent(false);
              }}
            >
              {register ? 'عندي حساب بالفعل' : 'إنشاء حساب جديد'}
            </button>
            {register ? (
              <p class="text-xs text-taupe">
                كلمة السر ٦ أحرف على الأقل. بريدك ظاهر لإدارة التطبيق.
              </p>
            ) : (
              <button
                type="button"
                class="text-xs text-taupe underline block mx-auto"
                onClick={handleReset}
              >
                نسيت كلمة السر؟
              </button>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
