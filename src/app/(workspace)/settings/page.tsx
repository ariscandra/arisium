import { AccountCalendarCard } from '@/components/settings/AccountCalendarCard';
import { BackupExportCard } from '@/components/settings/BackupExportCard';
import { MochiPrefsCard } from '@/components/settings/MochiPrefsCard';
import { ReaderDefaultsCard } from '@/components/settings/ReaderDefaultsCard';
import { SearchEnginePrefsCard } from '@/components/settings/SearchEnginePrefsCard';
import { SyncInspectorCard } from '@/components/settings/SyncInspectorCard';
import { RoomCanvas } from '@/components/shell/RoomCanvas';
import { RevealGrid } from '@/components/ui/RevealGrid';

export default function SettingsPage() {
  return (
    <RoomCanvas>
      <div className="mx-auto w-full max-w-[1040px] space-y-5 pb-[var(--bottom-safe-area)]">
        <header className="space-y-1">
          <h1 className="font-pixel text-[20px] leading-[1.2] font-normal tracking-[0.02em] text-[var(--ink-primary)]">
            Desk settings
          </h1>
          <p className="text-[13px] text-[var(--ink-secondary)]">
            Preferences sync across devices and stay available offline.
          </p>
        </header>

        <RevealGrid className="grid grid-cols-1 gap-4 md:grid-cols-2 md:items-start">
          <AccountCalendarCard />
          <SearchEnginePrefsCard />
          <MochiPrefsCard />
          <SyncInspectorCard />
          <ReaderDefaultsCard />
          <BackupExportCard />
        </RevealGrid>
      </div>
    </RoomCanvas>
  );
}
