import { useState, useEffect } from 'preact/hooks';
import type { AuthState } from '../auth/useAuth';
import { useTenantControls } from './TenantContext';
import type { TenantOption } from '../../domain/memberships';
import {
  createInvitation,
  join,
  readInvitation,
  roster,
  revoke,
  assign,
  type Ticket,
} from '../../data/invitations';

const panel =
  'w-full max-w-sm rounded-2xl bg-white p-5 space-y-4 text-right max-h-[88dvh] overflow-y-auto text-sm text-ink-dark';
const button = 'w-full rounded-xl bg-forest text-white font-bold p-3 disabled:opacity-50';
const overlay = 'fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4';

export function AcceptInvitation({
  mosque,
  token,
  auth,
  done,
}: {
  done: () => void;
  mosque: string;
  token: string;
  auth: AuthState;
}) {
  const [data, setData] = useState<Ticket>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { setTenant } = useTenantControls();
  useEffect(() => {
    let live = true;
    readInvitation(mosque, token)
      .then((d) => {
        if (live) setData(d);
      })
      .catch(() => {
        if (live)
          setError('الدعوة انتهت أو استُخدمت، أو تعذّر الاتصال. راجع الرابط مع مدير المسجد.');
      });
    return () => {
      live = false;
    };
  }, [mosque, token]);
  function exit() {
    history.replaceState(null, '', location.pathname);
    done();
  }
  async function accept() {
    const user = auth.user;
    if (!data || !user?.email) return;
    setBusy(true);
    try {
      await join(mosque, token, data, user.uid, user.email);
      setTenant({ mosqueId: mosque, halaqaId: data.halaqaIds[0] });
      exit();
      auth.retryMembership();
    } catch {
      setError(
        'تعذّر القبول. لو أنت عضو بالفعل، اطلب من المالك تعديل حلقاتك. وإلا راجع صلاحية الدعوة.',
      );
      setBusy(false);
    }
  }
  return (
    <div class={overlay} dir="rtl">
      <div class={panel}>
        <h2 class="font-bold text-lg">دعوة للانضمام {data?.mosqueName}</h2>
        {data ? (
          <>
            <p>
              {data.role === 'admin'
                ? 'مدير لكل حلقات المسجد'
                : 'محفّظ في ' + data.names.join('، ')}
            </p>
            <p class="break-all">هتنضم بحساب {auth.user?.email}، وبريدك هيظهر لإدارة المسجد.</p>
            <button class={button} disabled={busy} onClick={accept}>
              قبول الدعوة
            </button>
          </>
        ) : (
          !error && <p>جاري التحقق من الدعوة…</p>
        )}
        {error && <p role="alert">{error}</p>}
        <button disabled={busy} onClick={() => auth.signOutUser()}>
          استخدام حساب آخر
        </button>
        <button class="block" disabled={busy} onClick={exit}>
          إلغاء
        </button>
      </div>
    </div>
  );
}

export function Staff({
  uid,
  options,
  close,
}: {
  uid: string;
  options: TenantOption[];
  close: () => void;
}) {
  const { mosqueId: m, mosqueName, ownerUid } = options[0];

  const [ids, setIds] = useState<string[]>([]);
  const [editing, setEditing] = useState('');
  const [admin, setAdmin] = useState(false);
  const [link, setLink] = useState('');
  const [people, setPeople] = useState<Awaited<ReturnType<typeof roster>>>([]);
  const owner =
    ownerUid === uid || (!ownerUid && people.some((p) => p.uid === uid && p.role === 'owner'));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    roster(m)
      .then(setPeople)
      .catch(() => setMessage('تعذّر تحميل الأعضاء'));
  }, [m]);
  async function run(action: () => Promise<void>) {
    setBusy(true);
    setMessage('');
    try {
      await action();
    } catch {
      setMessage('تعذّر تنفيذ الطلب. راجع الاتصال والصلاحيات.');
    } finally {
      setBusy(false);
    }
  }
  const selection = options.filter((o) => ids.includes(o.halaqaId));
  function reset() {
    setEditing('');
    setIds([]);
    setAdmin(false);
    setLink('');
  }
  async function save() {
    if (editing) {
      await assign(
        m,
        editing,
        selection.map((o) => o.halaqaId),
      );
      reset();
      setPeople(await roster(m));
      setMessage('تم تحديث الحلقات');
    } else {
      setLink(
        await createInvitation(uid, admin ? 'admin' : 'teacher', admin ? [options[0]] : selection),
      );
    }
  }
  return (
    <div class={overlay} dir="rtl">
      <div class={panel} role="dialog" aria-label="إدارة المحفظين">
        <div class="flex justify-between">
          <h2 class="font-bold">إدارة المحفظين · {mosqueName}</h2>
          <button disabled={busy} onClick={close}>
            إغلاق
          </button>
        </div>
        <fieldset disabled={busy} class="space-y-2">
          <legend>{editing ? 'تعديل حلقات المحفّظ' : 'دعوة عضو جديد'}</legend>
          {owner && !editing && (
            <select
              class="w-full p-2 border rounded-xl"
              value={admin ? 'admin' : 'teacher'}
              onChange={(e) => {
                setAdmin(e.currentTarget.value === 'admin');
                setLink('');
              }}
            >
              <option value="teacher">محفّظ لحلقات محددة</option>
              <option value="admin">مدير لكل الحلقات</option>
            </select>
          )}
          {!admin &&
            options.map((o) => (
              <label key={o.halaqaId} class="block p-2">
                <input
                  type="checkbox"
                  checked={ids.includes(o.halaqaId)}
                  onChange={(e) => {
                    setLink('');
                    setIds(
                      e.currentTarget.checked
                        ? [...ids, o.halaqaId]
                        : ids.filter((i) => i !== o.halaqaId),
                    );
                  }}
                />{' '}
                {o.halaqaName}
              </label>
            ))}
          <button
            class={button}
            disabled={!!link || (!admin && (!selection.length || selection.length > 50))}
            onClick={() => run(save)}
          >
            {editing ? 'حفظ الحلقات' : 'إنشاء رابط دعوة'}
          </button>
          {editing && <button onClick={reset}>إلغاء التعديل</button>}
          {link && (
            <>
              <p>الرابط لأول شخص يقبله خلال ٤٨ ساعة. ابعته للمقصود فقط.</p>
              <input
                class="w-full border p-2"
                readOnly
                dir="ltr"
                value={link}
                onFocus={(e) => e.currentTarget.select()}
              />
              <button
                onClick={() =>
                  run(async () => {
                    await navigator.clipboard.writeText(link);
                    setMessage('تم النسخ');
                  })
                }
              >
                نسخ الرابط
              </button>
              <a
                class="mx-4"
                href={'https://wa.me/?text=' + encodeURIComponent(link)}
                target="_blank"
                rel="noreferrer"
              >
                واتساب
              </a>
              <button onClick={reset}>دعوة أخرى</button>
            </>
          )}
        </fieldset>
        {message && <p role="status">{message}</p>}
        <h3 class="font-bold">الأعضاء</h3>
        {people.map((person) => (
          <div key={person.uid} class="border-t py-2 break-all">
            <p>{person.email || person.uid}</p>
            <p>
              {person.role === 'teacher'
                ? options
                    .filter((o) => person.halaqaIds?.includes(o.halaqaId))
                    .map((o) => o.halaqaName)
                    .join('، ')
                : person.role === 'owner'
                  ? 'مالك'
                  : 'مدير'}
            </p>
            {owner && person.uid !== uid && person.role !== 'owner' && (
              <div class="flex gap-4">
                {person.role === 'teacher' && (
                  <button
                    disabled={busy}
                    onClick={() => {
                      reset();
                      setEditing(person.uid);
                      setIds(person.halaqaIds ?? []);
                    }}
                  >
                    تعديل الحلقات
                  </button>
                )}
                <button
                  class="text-red-700"
                  disabled={busy}
                  onClick={() => {
                    if (confirm('سحب صلاحية ' + (person.email || person.uid) + '؟'))
                      void run(async () => {
                        await revoke(m, person.uid);
                        reset();
                        setPeople(await roster(m));
                      });
                  }}
                >
                  سحب الصلاحية
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
