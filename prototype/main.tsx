import { render, type ComponentChildren } from 'preact';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { Icon, Logo, type SymbolName } from './icons';
import {
  accept,
  available,
  count,
  destination,
  initial,
  invitationNumber,
  number,
  studentCount,
  type Account,
  type Circle,
  type Demo,
} from './model';

type Page =
  | 'welcome'
  | 'register'
  | 'login'
  | 'start'
  | 'create'
  | 'waiting'
  | 'code'
  | 'invitation'
  | 'choose'
  | 'group'
  | 'sent';
type Sheet = 'controls' | 'reset' | 'google' | 'member' | 'save' | 'recovery' | 'discard';
declare global {
  interface Window {
    halaqaBack?: () => boolean;
  }
}

function Action({
  children,
  click,
  icon,
  kind = '',
  submit = false,
}: {
  children: ComponentChildren;
  click?: () => void;
  icon?: SymbolName;
  kind?: string;
  submit?: boolean;
}) {
  return (
    <button type={submit ? 'submit' : 'button'} class={'action ' + kind} onClick={click}>
      {children}
      {icon && <Icon name={icon} size={20} />}
    </button>
  );
}
function Row({
  title,
  sub,
  icon,
  click,
}: {
  title: string;
  sub?: string;
  icon: SymbolName;
  click: () => void;
}) {
  return (
    <button class="row" onClick={click}>
      <i>
        <Icon name={icon} />
      </i>
      <span>
        <strong>{title}</strong>
        {sub && <small>{sub}</small>}
      </span>
      <Icon name="left" size={18} />
    </button>
  );
}
function Heading({ title, sub }: { title: string; sub?: string }) {
  return (
    <div class="heading">
      <h1>{title}</h1>
      {sub && <p>{sub}</p>}
    </div>
  );
}
function Field({
  title,
  value,
  change,
  placeholder = '',
  numeric = false,
}: {
  title: string;
  value: string;
  change: (s: string) => void;
  placeholder?: string;
  numeric?: boolean;
}) {
  return (
    <label class="field">
      {title}
      <input
        dir={numeric ? 'ltr' : 'rtl'}
        type="text"
        inputMode={numeric ? 'numeric' : 'text'}
        maxLength={numeric ? 8 : 55}
        autoComplete="off"
        class={numeric ? 'code' : ''}
        value={value}
        placeholder={placeholder}
        onInput={(e) => change(e.currentTarget.value)}
      />
    </label>
  );
}
function Modal({ close, children }: { close: () => void; children: ComponentChildren }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const d = ref.current!;
    d.showModal();
    return () => d.close();
  }, []);
  return (
    <dialog
      aria-label="خيارات"
      ref={ref}
      onClick={(e) => {
        if (e.target === ref.current) close();
      }}
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <section>
        <button class="circle dismiss" aria-label="إغلاق" onClick={close}>
          <Icon name="close" size={18} />
        </button>
        {children}
      </section>
    </dialog>
  );
}

function App() {
  const [data, setData] = useState<Demo>(initial);
  const [uid, setUid] = useState('');
  const [group, setGroup] = useState('');
  const [stack, setStack] = useState<Page[]>(['welcome']);
  const [sheet, setSheet] = useState<Sheet>();
  const [manual, setManual] = useState(false);
  const [name, setName] = useState('');
  const [mosque, setMosque] = useState('');
  const [halaqa, setHalaqa] = useState('');
  const [student, setStudent] = useState('');
  const [code, setCode] = useState('');
  const [offerCode, setOfferCode] = useState('');
  const [error, setError] = useState('');
  const [attendance, setAttendance] = useState<string[]>([]);
  const [notice, setNotice] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const page = stack[stack.length - 1];
  const user = data.accounts.find((a) => a.id === uid);
  const groups = available(data, uid);
  const current = groups.find((c) => c.id === group);
  const pending = data.circles.filter((c) => c.manager === uid && c.pending);
  const offer = data.invitations.find((i) => i.code === offerCode);
  const invited = data.circles.find((c) => c.id === offer?.circle);
  const invitedRoute = stack.includes('invitation');
  const mine = current?.manager === uid;
  const dirty =
    page === 'group' &&
    current &&
    (attendance.length !== current.present.length ||
      attendance.some((n) => !current.present.includes(n)));
  const nextAction = useRef<() => void>(() => {});
  const sampleName = 'عبد الرحمن علي';
  const generatedMail = 'teacher' + (data.accounts.length + 1) + '@example.test';
  const change = (path: Page[]) => {
    setSheet(undefined);
    setStack(path);
    setError('');
    setNotice('');
  };
  const go = (page: Page) => change([...stack, page]);
  const flash = (message: string) => {
    clearTimeout(timer.current);
    setNotice(message);
    timer.current = setTimeout(() => setNotice(''), 3000);
  };
  function guard(fn: () => void) {
    if (!dirty) {
      fn();
      return;
    }
    nextAction.current = fn;
    setSheet('discard');
  }
  function back() {
    if (sheet) {
      setSheet(undefined);
      setError('');
      return true;
    }
    if (stack.length < 2) return false;
    guard(() => change(stack.slice(0, -1)));
    return true;
  }
  useLayoutEffect(() => {
    window.halaqaBack = back;
    return () => {
      delete window.halaqaBack;
    };
  });
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    document.getElementById('content')?.focus({ preventScroll: true });
  }, [page]);
  function logout() {
    setUid('');
    setGroup('');
    setAttendance([]);
    setName('');
    setMosque('');
    setHalaqa('');
    setCode('');
    setOfferCode('');
    setStudent('');
    change(['welcome']);
  }
  function reset() {
    logout();
    setData(initial());
    setManual(false);
  }
  function openGroup(state: Demo, account: string, id: string) {
    const found = available(state, account).find((c) => c.id === id);
    if (!found) return;
    setData({ ...state, recent: { ...state.recent, [account]: id } });
    setGroup(id);
    setAttendance(found.present);
    setStudent('');
    change(['choose', 'group']);
  }
  function signIn(account: Account, state = data) {
    setUid(account.id);
    setGroup('');
    setAttendance([]);
    setData(state);
    setName('');
    if (invitedRoute && offer && !offer.usedBy) {
      change(['choose', 'invitation']);
      return;
    }
    const target = destination(state, account.id);
    if (target === 'start' || target === 'choose') change([target]);
    else if (target === 'waiting') change(['choose', 'waiting']);
    else openGroup(state, account.id, target);
  }
  function register(fullName: string) {
    if (fullName.trim().length < 2) {
      setError('اكتب اسمًا من حرفين على الأقل.');
      return;
    }
    const a = { id: 'trial-' + data.accounts.length, name: fullName.trim(), mail: generatedMail };
    signIn(a, { ...data, accounts: [a, ...data.accounts] });
  }
  function openCreate() {
    setMosque('');
    setHalaqa('');
    go('create');
  }
  function create() {
    if (!user) return;
    const title = mosque.trim(),
      label = halaqa.trim() || 'الحلقة الرئيسية';
    if (title.length < 2) {
      setError('أدخل اسم المسجد أولًا.');
      return;
    }
    if (data.circles.some((c) => c.manager === uid && c.mosque === title)) {
      setError('لديك مسجد بهذا الاسم بالفعل.');
      return;
    }
    const c: Circle = {
      id: 'new-' + data.circles.length,
      name: label,
      mosque: title,
      students: [],
      present: [],
      teachers: [],
      manager: uid,
      pending: manual,
    };
    const state = { ...data, circles: [...data.circles, c] };
    setData(state);
    setGroup(c.id);
    if (manual) change(['choose', 'waiting']);
    else {
      openGroup(state, uid, c.id);
      flash('تم إنشاء المسجد وحلقتك الأولى');
    }
  }
  function approve(c: Circle) {
    if (c.manager !== uid || !c.pending) return;
    openGroup(
      { ...data, circles: data.circles.map((x) => (x.id === c.id ? { ...c, pending: false } : x)) },
      uid,
      c.id,
    );
    flash('تمت الموافقة على طلبك في التجربة');
  }
  function openCode() {
    setCode('');
    go('code');
  }
  function review() {
    const i = data.invitations.find((inv) => inv.code === invitationNumber(code));
    if (!i) {
      setError('الرمز غير صحيح. جرّب أحد رموز الدعوة الظاهرة.');
      return;
    }
    if (i.usedBy) {
      setError('استُخدمت الدعوة من قبل. اطلب رمزًا جديدًا.');
      return;
    }
    setOfferCode(i.code);
    go('invitation');
  }
  function join() {
    if (!invited || !offer || !user) return;
    const state = accept(data, user.id, offer.code);
    if (state === data) {
      setError('تعذّر قبول الدعوة. راجع الحساب أو الرمز.');
      return;
    }
    openGroup(state, user.id, invited.id);
    flash('انضممت إلى ' + invited.name);
  }
  function issue() {
    if (!current || !mine) return;
    const i = { code: String(541000 + data.invitations.length), circle: current.id };
    setData({ ...data, invitations: [...data.invitations, i] });
    setOfferCode(i.code);
    go('sent');
  }
  function saveCircle(next: Circle) {
    setData({ ...data, circles: data.circles.map((c) => (c.id === next.id ? next : c)) });
  }
  function add() {
    const label = student.trim();
    if (!current || !mine) return;
    if (label.length < 2 || current.students.includes(label)) {
      setError('اختر اسمًا جديدًا من حرفين على الأقل.');
      return;
    }
    saveCircle({ ...current, students: [...current.students, label] });
    setStudent('');
    setSheet(undefined);
    flash('تمت إضافة الطالب إلى الحلقة');
  }
  const actions = (
    <div class="options">
      <Row
        title="إنشاء مسجد جديد"
        sub="سمّ المسجد وأنشئ أول حلقة فيه"
        icon="mosque"
        click={openCreate}
      />
      <Row
        title="الانضمام بدعوة"
        sub="أدخل رمز دعوة من مسؤول المسجد"
        icon="ticket"
        click={openCode}
      />
    </div>
  );
  const accounts = data.accounts.map((a) => {
    const n = available(data, a.id).length;
    return (
      <Row
        key={a.id}
        title={a.name}
        icon="user"
        sub={
          n
            ? (available(data, a.id).some((c) => c.manager === a.id) ? 'مدير مسجد' : 'محفّظ') +
              ' · ' +
              count(n, 'حلقة', 'حلقتان', 'حلقات')
            : data.circles.some((c) => c.pending && c.manager === a.id)
              ? 'طلب قيد المراجعة'
              : 'حساب جديد'
        }
        click={() => signIn(a)}
      />
    );
  });
  const alert = error && (
    <div class="error" role="alert">
      {error}
    </div>
  );
  const free = data.invitations.filter((i) => !i.usedBy);
  function body() {
    switch (page) {
      case 'welcome':
        return (
          <>
            <div class="ornament">
              <span>✦</span>
            </div>
            <Heading
              title="أهلًا بك في حلقات"
              sub="نظّم حلقات القرآن وتابع حفظ طلابك من مكان واحد."
            />
            <Action icon="next" click={() => go('register')}>
              إنشاء حساب جديد
            </Action>
            <Action kind="outline" click={() => go('login')}>
              تسجيل الدخول
            </Action>
            <div class="split">أو</div>
            <button class="link ticket" onClick={openCode}>
              <Icon name="ticket" />
              الانضمام بدعوة
            </button>
          </>
        );
      case 'register':
        return (
          <>
            <Heading
              title="إنشاء حساب"
              sub={
                invitedRoute
                  ? 'أنشئ حسابًا للمتابعة إلى دعوة ' + invited?.mosque + '.'
                  : 'استخدم اسمًا افتراضيًا لتجربة حساب جديد.'
              }
            />
            <form
              onSubmit={(e) => {
                e.preventDefault();
                register(name);
              }}
            >
              <Field
                title="اسم المحفّظ"
                value={name}
                change={setName}
                placeholder="مثال: محمد أحمد"
              />
              <button type="button" class="link small" onClick={() => setName(sampleName)}>
                استخدم اسمًا تجريبيًا
              </button>
              {alert}
              <Action icon="next" submit>
                متابعة
              </Action>
            </form>
            <div class="split">أو</div>
            <Action kind="outline" click={() => setSheet('google')}>
              <Icon name="user" />
              تجربة التسجيل عبر Google
            </Action>
            <p class="hint">محاكاة محلية لا تطلب بريدك أو كلمة السر.</p>
          </>
        );
      case 'login':
        return (
          <>
            <Heading
              title="تسجيل الدخول"
              sub={
                invitedRoute
                  ? 'اختر الحساب الذي سيقبل الدعوة.'
                  : 'اختر حسابًا تجريبيًا لتشاهد حلقاته.'
              }
            />
            <div class="options">{accounts}</div>
            <button class="link" onClick={() => setSheet('recovery')}>
              نسيت كلمة السر؟
            </button>
          </>
        );
      case 'start':
        return (
          <>
            <Heading title={'أهلًا، ' + user?.name.split(' ')[0]} sub="كيف تحب أن تبدأ؟" />
            {actions}
            <p class="hint">يمكنك لاحقًا الانضمام إلى أكثر من مسجد بنفس الحساب.</p>
          </>
        );
      case 'create':
        return (
          <>
            <Heading title="إنشاء مسجد" sub="ستكون مدير المسجد ويمكنك دعوة المحفّظين." />
            <form
              onSubmit={(e) => {
                e.preventDefault();
                create();
              }}
            >
              <Field
                title="اسم المسجد"
                value={mosque}
                change={setMosque}
                placeholder="مسجد السلام"
              />
              <Field
                title="اسم الحلقة الأولى"
                value={halaqa}
                change={setHalaqa}
                placeholder="الحلقة الرئيسية"
              />
              <div class="callout">
                <Icon name={manual ? 'clock' : 'check'} />
                <span>
                  {manual
                    ? 'يُرسل الطلب إلى إدارة المنصة للمراجعة.'
                    : 'يُفعّل المسجد فور إتمام الخطوة.'}
                </span>
                <button type="button" class="link small" onClick={() => setSheet('controls')}>
                  تغيير
                </button>
              </div>
              {alert}
              <Action submit icon="next">
                {manual ? 'إرسال الطلب' : 'إنشاء المسجد'}
              </Action>
            </form>
          </>
        );
      case 'waiting':
        return (
          <>
            <Heading
              title="طلبك قيد المراجعة"
              sub="بعد موافقة إدارة المنصة ستتمكن من إدارة المسجد ودعوة المحفّظين."
            />
            {pending.map((c) => (
              <div key={c.id} class="summary">
                <Icon name="clock" />
                <h2>{c.mosque}</h2>
                <p>{c.name}</p>
                <Action click={() => approve(c)}>محاكاة موافقة الإدارة</Action>
              </div>
            ))}
            <Action kind="outline" click={() => change(['choose'])}>
              العودة إلى حسابي
            </Action>
          </>
        );
      case 'code':
        return (
          <>
            <Heading
              title="الانضمام بدعوة"
              sub="أدخل الرمز المكوّن من ٦ أرقام لمراجعة تفاصيل الدعوة."
            />
            <form
              onSubmit={(e) => {
                e.preventDefault();
                review();
              }}
            >
              <Field
                title="رمز الدعوة"
                value={code}
                change={setCode}
                numeric
                placeholder="— — — — — —"
              />
              {alert}
              <Action submit icon="next">
                عرض الدعوة
              </Action>
            </form>
            <div class="split">رموز للتجربة</div>
            {free.length ? (
              <div class="samples">
                {free.map((i) => (
                  <button
                    key={i.code}
                    onClick={() => {
                      setCode(i.code);
                      setError('');
                    }}
                  >
                    <Icon name="ticket" size={19} />
                    {data.circles.find((c) => c.id === i.circle)?.mosque}
                    <b dir="ltr">{i.code}</b>
                  </button>
                ))}
              </div>
            ) : (
              <p class="hint">استُخدمت كل الدعوات. يمكنك إنشاء دعوة كمدير أو إعادة التجربة.</p>
            )}
          </>
        );
      case 'invitation':
        return (
          <>
            <Heading title="دعوة للانضمام" sub="راجع الحلقة وصلاحيتك قبل قبول الدعوة." />
            <div class="summary">
              <Icon name="mosque" size={32} />
              <h2>{invited?.mosque}</h2>
              <p>{invited?.name} · محفّظ</p>
            </div>
            {user ? (
              <>
                <p class="hint">الحساب المختار · {user.name}</p>
                {groups.some((c) => c.id === invited?.id) ? (
                  <Action click={() => openGroup(data, uid, invited!.id)}>
                    أنت عضو بالفعل · افتح الحلقة
                  </Action>
                ) : (
                  <Action click={join} icon="check">
                    قبول الدعوة
                  </Action>
                )}
                <button class="link" onClick={() => go('login')}>
                  اختيار حساب آخر
                </button>
              </>
            ) : (
              <>
                <Action click={() => go('login')}>تسجيل الدخول للمتابعة</Action>
                <Action kind="outline" click={() => go('register')}>
                  إنشاء حساب جديد
                </Action>
              </>
            )}
            {alert}
          </>
        );
      case 'choose':
        return (
          <>
            <Heading title={groups.length ? 'اختر حلقتك' : 'حسابك'} sub={user?.name} />
            {pending.length > 0 && (
              <Row
                icon="clock"
                title="طلبات قيد المراجعة"
                sub={pending.map((p) => p.mosque).join('، ')}
                click={() => go('waiting')}
              />
            )}
            {Array.from(new Set(groups.map((c) => c.mosque))).map((m) => (
              <section key={m} class="mosque">
                <h2>
                  <Icon name="mosque" size={21} />
                  {m}
                </h2>
                <div class="options">
                  {groups
                    .filter((c) => c.mosque === m)
                    .map((c) => (
                      <Row
                        key={c.id}
                        title={c.name}
                        icon={
                          c.name.includes('العشاء') || c.name.includes('المغرب') ? 'moon' : 'sun'
                        }
                        sub={
                          (c.manager === uid ? 'مدير المسجد' : 'محفّظ') +
                          ' · ' +
                          studentCount(c.students.length)
                        }
                        click={() => openGroup(data, uid, c.id)}
                      />
                    ))}
                </div>
              </section>
            ))}
            {groups.length ? (
              <div class="pair">
                <Action kind="outline" icon="add" click={openCreate}>
                  إنشاء مسجد
                </Action>
                <Action kind="outline" icon="ticket" click={openCode}>
                  رمز دعوة
                </Action>
              </div>
            ) : (
              actions
            )}
          </>
        );
      case 'group':
        if (!current) return null;
        return (
          <>
            <button class="switch" onClick={() => guard(() => change(['choose']))}>
              <Icon name="mosque" />
              <span>{current.mosque}</span>
              <span class="link small">
                تبديل
                <Icon name="switch" size={17} />
              </span>
            </button>
            <Heading
              title={current.name}
              sub={user?.name + ' · ' + (mine ? 'مدير المسجد' : 'محفّظ')}
            />
            {mine && (
              <div class="pair">
                <Action
                  kind="outline"
                  icon="add"
                  click={() => {
                    setError('');
                    setStudent('');
                    setSheet('member');
                  }}
                >
                  إضافة طالب
                </Action>
                <Action kind="outline" icon="ticket" click={() => guard(issue)}>
                  دعوة محفّظ
                </Action>
              </div>
            )}
            {current.students.length ? (
              <>
                <div class="attendance">
                  <h2>حضور اليوم</h2>
                  <b>
                    {number(attendance.length)} من {number(current.students.length)}
                  </b>
                </div>
                <div class="list">
                  {current.students.map((n) => (
                    <label key={n}>
                      <input
                        type="checkbox"
                        checked={attendance.includes(n)}
                        onChange={(e) =>
                          setAttendance(
                            e.currentTarget.checked
                              ? [...attendance, n]
                              : attendance.filter((s) => s !== n),
                          )
                        }
                      />
                      {n}
                    </label>
                  ))}
                </div>
                <Action
                  click={() => {
                    saveCircle({ ...current, present: attendance });
                    setSheet('save');
                  }}
                >
                  حفظ الحضور
                </Action>
              </>
            ) : (
              <div class="empty">
                <Icon name="people" size={36} />
                <h2>الحلقة جاهزة</h2>
                <p>{mine ? 'أضف أول طالب لتجربة تسجيل الحضور.' : 'لم يُضف المدير طلابًا بعد.'}</p>
              </div>
            )}
          </>
        );
      case 'sent':
        return (
          <>
            <Heading title="دعوة محفّظ" sub={invited?.mosque + ' · ' + invited?.name} />
            <div class="summary">
              <Icon name="ticket" size={30} />
              <p>رمز للاستخدام مرة واحدة</p>
              <b dir="ltr" class="digits">
                {offerCode}
              </b>
            </div>
            <p class="hint">في التجربة، افتح الدعوة بحساب آخر على نفس الجهاز. لن تُرسل أي رسائل.</p>
            <Action click={() => guardFromInvitation()}>تجربة الدعوة كمحفّظ</Action>
            <button class="link" onClick={back}>
              العودة إلى الحلقة
            </button>
          </>
        );
    }
  }
  function guardFromInvitation() {
    setUid('');
    setGroup('');
    setAttendance([]);
    setName('');
    setStudent('');
    change(['welcome', 'invitation']);
  }
  function modalBody() {
    switch (sheet) {
      case 'google':
        return (
          <>
            <h2>اختر حسابًا تجريبيًا</h2>
            <p>محاكاة Google بدون أي اتصال بحسابك.</p>
            <Row
              title={sampleName}
              sub={generatedMail}
              icon="user"
              click={() => register(sampleName)}
            />
          </>
        );
      case 'recovery':
        return (
          <>
            <h2>استعادة كلمة السر</h2>
            <p>
              في التطبيق الفعلي يصلك رابط الاستعادة على بريدك. في هذه التجربة يمكنك اختيار أي حساب
              مباشرة.
            </p>
            <Action click={() => setSheet(undefined)}>اختيار حساب</Action>
          </>
        );
      case 'member':
        return (
          <>
            <h2>إضافة طالب</h2>
            <p>استخدم اسمًا افتراضيًا في التجربة.</p>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                add();
              }}
            >
              <Field
                title="اسم الطالب"
                value={student}
                change={setStudent}
                placeholder="مثال: بلال سعيد"
              />
              {alert}
              <Action submit>إضافة للحلقة</Action>
            </form>
          </>
        );
      case 'save':
        return (
          <>
            <h2>تم حفظ الحضور</h2>
            <p>
              حضر {number(attendance.length)} من {number(current?.students.length ?? 0)}. الحضور
              محفوظ داخل هذه التجربة فقط.
            </p>
            <Action click={() => setSheet(undefined)}>العودة للحلقة</Action>
          </>
        );
      case 'discard':
        return (
          <>
            <h2>لم تحفظ الحضور</h2>
            <p>هل تريد المغادرة وتجاهل التغييرات؟</p>
            <Action click={() => setSheet(undefined)}>البقاء في الحلقة</Action>
            <button
              class="link danger"
              onClick={() => {
                if (current) setAttendance(current.present);
                nextAction.current();
              }}
            >
              تجاهل التغييرات
            </button>
          </>
        );
      case 'reset':
        return (
          <>
            <h2>نبدأ من جديد؟</h2>
            <p>ستُمسح تغييراتك داخل النموذج فقط.</p>
            <Action click={reset}>إعادة التجربة</Action>
            <button class="link" onClick={() => setSheet(undefined)}>
              إلغاء
            </button>
          </>
        );
      case 'controls':
        return (
          <>
            <h2>إعدادات التجربة</h2>
            <p>جرّب بيانات افتراضية. تُمسح كل التغييرات عند إعادة تحميل الصفحة.</p>
            <h3>طريقة تفعيل المساجد الجديدة</h3>
            <div class="pair segment">
              {['تفعيل فوري', 'مراجعة الإدارة'].map((v, i) => (
                <button key={v} aria-pressed={manual === !!i} onClick={() => setManual(!!i)}>
                  {v}
                </button>
              ))}
            </div>
            {user && (
              <>
                <Row
                  title="حلقاتي"
                  icon="book"
                  sub={user.name}
                  click={() => guard(() => change(['choose']))}
                />
                <button class="link" onClick={() => guard(logout)}>
                  <Icon name="logout" size={18} />
                  تسجيل الخروج
                </button>
              </>
            )}
            <button class="link danger" onClick={() => setSheet('reset')}>
              <Icon name="reset" size={18} />
              إعادة التجربة
            </button>
            <Action click={() => setSheet(undefined)}>تم</Action>
          </>
        );
    }
  }
  return (
    <div class={'app ' + (page === 'welcome' ? 'welcome' : 'inner')}>
      <header>
        <Logo />
        <button class="control" onClick={() => setSheet('controls')} aria-label="إعدادات التجربة">
          <Icon name="menu" size={18} />
          وضع التجربة
        </button>
      </header>
      <main>
        <div class="scene" aria-hidden="true">
          <div class="arch">
            <div class="landscape" />
          </div>
          <div class="spark a">✦</div>
          <div class="spark b">✦</div>
          <div class="spark c">✦</div>
        </div>
        <div id="content" tabIndex={-1} key={page}>
          {page !== 'welcome' && (
            <div class="context">
              {stack.length > 1 && (
                <button class="link small" onClick={back}>
                  <Icon name="back" size={18} />
                  رجوع
                </button>
              )}
              {user && (
                <button class="link small logout" onClick={() => guard(logout)}>
                  خروج
                  <Icon name="logout" size={17} />
                </button>
              )}
            </div>
          )}
          {body()}
        </div>
      </main>
      <footer>
        <Icon name="lock" size={15} />
        تجربة محلية ببيانات افتراضية
      </footer>
      {notice && (
        <div role="status" class="toast">
          {notice}
        </div>
      )}
      {sheet && (
        <Modal
          key={sheet}
          close={() => {
            setSheet(undefined);
            setError('');
          }}
        >
          {modalBody()}
        </Modal>
      )}
    </div>
  );
}
render(<App />, document.getElementById('app')!);
