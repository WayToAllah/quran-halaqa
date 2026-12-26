import { useTenantControls } from '../tenant/TenantContext';
import { DEFAULT_TENANT } from '../../config';
import { isFirebaseDemo } from '../../data/firebaseDemo';
import { sameTenant } from '../../domain/tenant';
import { useState } from 'preact/hooks';
import type { AuthState } from './useAuth';
import { loginErrorMessage } from '../../domain/authErrors';

interface Props {
  auth: AuthState;
}

export function LoginScreen({ auth }: Props) {
  const { tenant, resetTenant } = useTenantControls();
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
          ? 'هذا الحساب غير مسجَّل كمشرف على هذه الحلقة.'
          : auth.status === 'unreachable'
            ? // Deliberately NOT phrased as a rejection: we never got an answer.
              // Saying "غير مصرّح" here is what locked the teacher out before.
              'مقدرناش نتأكد من صلاحيتك — الاتصال مش شغال. الجلسة لسه مفتوحة.'
            : 'سجّل الدخول لمتابعة الحلقة';

  async function handleSubmit(e: Event) {
    e.preventDefault();
    setError('');
    if (!email || !password) return;
    setSubmitting(true);
    try {
      await auth.signIn(email, password);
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

  const showForm = auth.status === 'signed-out' || auth.status === 'denied';

  return (
    <div
      class="fixed inset-0 z-50 flex flex-col overflow-y-auto px-5 py-6"
      style={{ background: 'linear-gradient(165deg, #0F3D2E, #0A2E22)' }}
      dir="rtl"
    >
      <div class="m-auto w-full max-w-sm bg-white rounded-2xl shadow-xl px-6 py-7 text-center space-y-4">
        <img
          class="mx-auto rounded-2xl"
          src={import.meta.env.BASE_URL + 'icons/icon-192.png'}
          width="68"
          height="68"
          alt=""
        />
        <h1 class="text-xl font-extrabold text-ink-dark">متابعة حفظ القرآن</h1>
        <p class="text-sm text-[#645C51]">{statusText}</p>
        {isFirebaseDemo && (
          <div class="rounded-xl bg-parchment px-3 py-2 text-sm text-forest">
            تجربة محلية ببيانات وهمية. استخدم حساب التجربة فقط.
            <div dir="ltr">owner@halaqa.example.test</div>
            <div dir="ltr">HalaqaDemo4!</div>
          </div>
        )}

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
              <label class="text-sm font-semibold text-[#5B5646]" for="login-email">
                البريد الإلكتروني
              </label>
              <input
                id="login-email"
                type="email"
                required
                dir="ltr"
                class="w-full border border-hairline rounded-xl px-3.5 py-2.5 text-base text-left text-ink-dark focus:outline-none focus:ring-2 focus:ring-forest"
                value={email}
                onInput={(e) => setEmail((e.target as HTMLInputElement).value)}
                autocomplete="username"
              />
            </div>
            <div class="space-y-1">
              <label class="text-sm font-semibold text-[#5B5646]" for="login-password">
                كلمة السر
              </label>
              <input
                id="login-password"
                type="password"
                required
                dir="ltr"
                class="w-full border border-hairline rounded-xl px-3.5 py-2.5 text-base text-left text-ink-dark focus:outline-none focus:ring-2 focus:ring-forest"
                value={password}
                onInput={(e) => setPassword((e.target as HTMLInputElement).value)}
                autocomplete="current-password"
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
              {submitting ? 'جاري الدخول…' : 'دخول'}
            </button>
            <button
              type="button"
              class="text-sm text-forest underline block mx-auto py-2"
              onClick={handleReset}
            >
              نسيت كلمة السر؟
            </button>
            {import.meta.env.MODE === 'android' && (
              <p class="text-center text-xs leading-5 text-[#645C51] border-t border-hairline pt-3">
                نسخة أندرويد التجريبية · أي تعديل هيتحفظ في بيانات حلقتك الفعلية.
              </p>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
