import { AccountCalendarCard } from '@/components/settings/AccountCalendarCard';
import { BackupExportCard } from '@/components/settings/BackupExportCard';
import { MochiPrefsCard } from '@/components/settings/MochiPrefsCard';
import { ReaderDefaultsCard } from '@/components/settings/ReaderDefaultsCard';
import { SyncInspectorCard } from '@/components/settings/SyncInspectorCard';
import { TrashPurgeModal } from '@/components/settings/TrashPurgeModal';
import { RoomCanvas } from '@/components/shell/RoomCanvas';

export default function SettingsPage() {
  return (
    <RoomCanvas>
      <div className="max-w-[720px] space-y-5">
        <header className="space-y-1">
          <h1 className="font-serif text-[24px] leading-[1.25] font-medium tracking-[-0.018em] text-[var(--ink-primary)]">
            Desk settings
          </h1>
        </header>

        <AccountCalendarCard />
        <SyncInspectorCard />
        <MochiPrefsCard />
        <ReaderDefaultsCard />
        <BackupExportCard />
        <TrashPurgeModal />
      </div>
    </RoomCanvas>
  );
}
