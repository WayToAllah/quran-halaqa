// Everything in this model is fictional and lives for one page session only.
// A membership is scoped to a specific user and circle, never to the device.
export type Account = { id: string; name: string; mail: string };
export type Circle = {
  id: string;
  mosque: string;
  name: string;
  manager: string;
  teachers: string[];
  students: string[];
  present: string[];
  pending: boolean;
};
export type Invitation = { code: string; circle: string; usedBy?: string };
export type Demo = {
  accounts: Account[];
  circles: Circle[];
  invitations: Invitation[];
  recent: Record<string, string>;
};

export function initial(): Demo {
  const circle = (
    id: string,
    mosque: string,
    name: string,
    teachers: string[],
    students: string[],
  ): Circle => ({
    id,
    mosque,
    name,
    teachers,
    students,
    manager: 'admin',
    pending: false,
    present: [],
  });
  return {
    accounts: [
      { id: 'omar', name: 'عمر محمود', mail: 'omar@example.test' },
      { id: 'ahmed', name: 'أحمد سالم', mail: 'ahmed@example.test' },
      { id: 'admin', name: 'محمود حسن', mail: 'mahmoud@example.test' },
    ],
    circles: [
      circle(
        'fajr',
        'مسجد النور',
        'حلقة الفجر',
        ['omar'],
        ['يوسف محمد', 'بلال علي', 'يحيى حسن', 'مصطفى وليد'],
      ),
      circle(
        'asr',
        'مسجد النور',
        'حلقة العصر',
        ['omar'],
        ['سليم محمود', 'حمزة إبراهيم', 'زياد سعيد'],
      ),
      circle(
        'maghrib',
        'مسجد الرحمن',
        'حلقة المغرب',
        ['omar'],
        ['عبد الله عمرو', 'مالك خالد', 'أنس محمود', 'علي حازم', 'عمر طارق'],
      ),
      circle('isha', 'مسجد الهدى', 'حلقة العشاء', ['ahmed'], ['ياسين عادل', 'آدم عامر', 'سيف حسن']),
    ],
    invitations: [{ code: '246810', circle: 'fajr' }],
    recent: {},
  };
}
export function available(data: Demo, id: string) {
  return data.circles.filter((c) => !c.pending && (c.manager === id || c.teachers.includes(id)));
}
export function destination(data: Demo, id: string) {
  const options = available(data, id);
  const last = options.find((c) => c.id === data.recent[id]);
  if (last || options.length === 1) return (last ?? options[0]).id;
  if (options.length > 1) return 'choose';
  if (data.circles.some((c) => c.pending && c.manager === id)) return 'waiting';
  return 'start';
}
export function invitationNumber(value: string) {
  return value.replace(/[٠-٩]/g, (ch) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(ch))).replace(/\s/g, '');
}
export function accept(data: Demo, user: string, code: string): Demo {
  const offer = data.invitations.find((i) => i.code === code && !i.usedBy);
  if (!offer || !data.accounts.some((a) => a.id === user)) return data;
  const target = data.circles.find((c) => c.id === offer.circle && !c.pending);
  if (!target || target.manager === user || target.teachers.includes(user)) return data;
  return {
    ...data,
    invitations: data.invitations.map((i) => (i === offer ? { ...i, usedBy: user } : i)),
    circles: data.circles.map((c) =>
      c === target ? { ...c, teachers: [...c.teachers, user] } : c,
    ),
  };
}
export function number(n: number) {
  return n.toLocaleString('ar-EG');
}
export function count(n: number, single: string, pair: string, plural: string) {
  if (n === 1) return single + ' واحدة';
  if (n === 2) return pair;
  return number(n) + ' ' + (n > 2 && n < 11 ? plural : single);
}
export function studentCount(n: number) {
  if (n === 0) return 'لا يوجد طلاب';
  if (n === 1) return 'طالب واحد';
  if (n === 2) return 'طالبان';
  return number(n) + (n <= 10 ? ' طلاب' : ' طالبًا');
}
