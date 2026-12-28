import { invitationLocation } from './data/invitations';
import { AcceptInvitation } from './features/tenant/Invitations';
import { useEffect } from 'preact/hooks';
import { useRef, useState } from 'preact/hooks';
import { useAppBarHeight } from './ui/appBar';
import { ToastProvider } from './ui/ToastProvider';
import { useAuth } from './features/auth/useAuth';
import { LoginScreen } from './features/auth/LoginScreen';
import { StudentsScreen } from './features/students/StudentsScreen';
import { LogScreen } from './features/log/LogScreen';
import { StatsScreen } from './features/stats/StatsScreen';
import { RecordScreen } from './features/record/RecordScreen';
import { RecordIcon, StudentsIcon, LogIcon, StatsIcon } from './ui/NavIcons';
import { NiyyahBar } from './features/niyyat/NiyyahBar';
import { NiyyatModal } from './features/niyyat/NiyyatModal';
import { useNiyyat } from './hooks/useNiyyat';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { TenantProvider, useTenant } from './features/tenant/TenantContext';
import { DraftGuardProvider } from './features/tenant/DraftGuard';
import { TenantSwitcher } from './features/tenant/TenantSwitcher';
import type { SessionRecord } from './types';
import type { JSX } from 'preact';

type Tab = 'record' | 'students' | 'log' | 'stats';

const TABS: { id: Tab; label: string; Icon: (p: { class?: string }) => JSX.Element }[] = [
  { id: 'record', label: 'تسجيل', Icon: RecordIcon },
  { id: 'log', label: 'السجل', Icon: LogIcon },
  { id: 'students', label: 'الطلاب', Icon: StudentsIcon },
  { id: 'stats', label: 'إحصائيات', Icon: StatsIcon },
];

function TenantShell() {
  const t = useTenant();
  return <AppShell key={JSON.stringify([t.mosqueId, t.halaqaId])} />;
}
function AppShell() {
  const { mosqueId, halaqaId } = useTenant();
  const auth = useAuth();
  const [tab, setTab] = useState<Tab>('record');
  // A session handed off from the log screen's ✏️ button to the record screen.
  const [editingRecord, setEditingRecord] = useState<SessionRecord | null>(null);
  const { niyyat, save: saveNiyyat } = useNiyyat(mosqueId, halaqaId, auth.status === 'ready');
  const [niyyatOpen, setNiyyatOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  useAppBarHeight(headerRef);
  const online = useOnlineStatus();
  const [invite, setInvite] = useState(invitationLocation);
  useEffect(() => {
    const changed = () => setInvite(invitationLocation());
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  if (invite && auth.user && !auth.user.isAnonymous && auth.status !== 'signed-out') {
    return (
      <AcceptInvitation
        key={invite.token + auth.user.uid}
        {...invite}
        auth={auth}
        done={() => setInvite(null)}
      />
    );
  }

  if (auth.status === 'loading' || auth.status === 'checking-membership') {
    return <LoginScreen auth={auth} />;
  }
  // 'unreachable' MUST be listed here. Anything not caught above falls through
  // to the shell, so a missing case would render the admin app to someone whose
  // membership was never confirmed.
  if (auth.status === 'signed-out' || auth.status === 'denied' || auth.status === 'unreachable') {
    return <LoginScreen auth={auth} />;
  }

  function handleEditRecord(rec: SessionRecord) {
    setEditingRecord(rec);
    setTab('record');
  }

  return (
    <div class="min-h-screen bg-parchment pb-20" dir="rtl">
      <header
        ref={headerRef}
        class="bg-white border-b border-hairline px-[18px] py-3 flex items-center gap-3 sticky top-0 z-10"
      >
        <div class="w-9 h-9 rounded-[10px] bg-forest flex items-center justify-center shrink-0">
          <svg viewBox="0 0 24 24" width="19" height="19" fill="none">
            <path
              d="M6 20.5V11c0-3.3 2.7-6 6-6s6 2.7 6 6v9.5"
              stroke="#C9A227"
              stroke-width="1.7"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <path d="M4.5 20.5h15" stroke="#C9A227" stroke-width="1.7" stroke-linecap="round" />
            <path d="M12 5.2v1.1" stroke="#C9A227" stroke-width="1.7" stroke-linecap="round" />
            <path
              d="M10.6 3.6l1.4 1.5 1.4-1.5"
              stroke="#C9A227"
              stroke-width="1.5"
              stroke-linecap="round"
              stroke-linejoin="round"
            />
            <circle cx="12" cy="14.5" r="2.1" stroke="#C9A227" stroke-width="1.4" />
          </svg>
        </div>

        {/* The mosque name sits on its own small line above the niyyah. Side
            by side they shared one row, and on a phone the niyyah was squeezed
            to a couple of letters with its ﴿ spilling onto the mosque name. */}
        <div class="flex-1 min-w-0 flex flex-col items-stretch gap-0.5">
          <TenantSwitcher uid={auth.user?.uid ?? null} />
          <NiyyahBar niyyat={niyyat} onEdit={() => setNiyyatOpen(true)} />
        </div>

        <button
          class="w-8 h-8 shrink-0 rounded-full border border-hairline bg-white flex items-center justify-center text-sm"
          aria-label="تسجيل الخروج"
          onClick={() => auth.signOutUser()}
        >
          🚪
        </button>
      </header>

      {/* Sticky under the header so it stays visible while scrolling: a save
          started offline is queued, not lost, but the teacher should know
          before they start rather than after the write appears to stall. */}
      {(!online || auth.offlineSession) && (
        <div
          role="status"
          class="sticky top-[var(--app-bar-h,69px)] z-10 bg-[#8C2F1E] text-white text-[12px] font-semibold px-[18px] py-2 text-center"
        >
          {online
            ? '📴 شغّال من نسخة الجهاز — البيانات ممكن تكون قديمة'
            : '📴 مفيش اتصال — اللي تسجّله هيتخزن على الجهاز ويترفع لوحده لما النت يرجع'}
        </div>
      )}

      {niyyatOpen && (
        <NiyyatModal niyyat={niyyat} onSave={saveNiyyat} onClose={() => setNiyyatOpen(false)} />
      )}

      <main>
        {/* All four screens stay mounted at all times; only the active one is
            shown (display:none on the rest). Switching tabs used to unmount
            RecordScreen entirely, silently wiping any unsaved session the
            teacher was mid-way through typing — this keeps that state alive
            across tab switches, matching what a teacher actually expects. */}
        <div class={tab === 'record' ? '' : 'hidden'}>
          <RecordScreen editRecord={editingRecord} onEditConsumed={() => setEditingRecord(null)} />
        </div>
        <div class={tab === 'students' ? '' : 'hidden'}>
          <StudentsScreen />
        </div>
        <div class={tab === 'log' ? '' : 'hidden'}>
          <LogScreen onEditRecord={handleEditRecord} />
        </div>
        <div class={tab === 'stats' ? '' : 'hidden'}>
          <StatsScreen />
        </div>
      </main>

      <nav class="fixed bottom-0 inset-x-0 z-20 bg-white border-t border-hairline flex px-1.5 pb-[env(safe-area-inset-bottom)]">
        {TABS.map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              class="flex-1 py-2.5 px-1 flex flex-col items-center gap-1"
              style={{ color: active ? '#0F3D2E' : '#B4AD98' }}
              onClick={() => setTab(t.id)}
            >
              <t.Icon />
              <span class="text-[10.5px] font-bold">{t.label}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}

export function App() {
  return (
    <ToastProvider>
      <TenantProvider>
        <DraftGuardProvider>
          <TenantShell />
        </DraftGuardProvider>
      </TenantProvider>
    </ToastProvider>
  );
}
