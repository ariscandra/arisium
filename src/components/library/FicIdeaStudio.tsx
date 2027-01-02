'use client';

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import {
  Archive,
  ArrowLeft,
  Check,
  ChevronDown,
  Compass,
  Copy,
  Download,
  FilePlus2,
  FileText,
  Folder,
  FolderDown,
  Plus,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { copyTextToClipboard } from '@/components/desk/pin-utils';
import { mutateLocal } from '@/lib/db/mutations';
import {
  FIC_RATINGS,
  buildFicBriefMarkdown,
  buildPreAuthoringPrompt,
  buildStarterKitFiles,
  buildStarterKitZipBlob,
  createDefaultFicDraft,
  deriveFandomTags,
  exportStarterKitToDirectory,
  isAgentChoiceField,
  isPresetOverridden,
  loadFicDraftFromStorage,
  markEmptyFieldsAsAgentChoice,
  resetFicDraftStorage,
  resolveActiveRules,
  saveFicDraftToStorage,
  supportsDirectFolderExport,
  toggleAgentChoiceField,
  wrapAntigravityPrompt,
  type AgentChoiceFieldId,
  type CustomFicRule,
  type FicIdeaDraft,
  type FicRating,
  type FicSpoilerPolicy,
} from '@/lib/fic-studio/generator';
import {
  FIC_RULE_CATEGORY_LABELS,
  FIC_RULE_PRESETS,
} from '@/lib/fic-studio/presets';
import { useToast } from '@/lib/hooks/use-toast';
import { countWords } from '@/lib/import/sanitize';
import type { Note } from '@/lib/types';

type OutputTab = 'prompt' | 'brief' | 'kit';
type CopyTarget = 'brief' | 'prompt' | 'antigravity' | 'kitFile';
type SectionKey = 'concept' | 'cast' | 'structure' | 'rules';

const SSR_INITIAL_PROJECT_ID = '00000000-0000-4000-8000-000000000000';
const SSR_INITIAL_CREATED_AT = '2026-01-01T00:00:00.000Z';

const INSPECTABLE_KIT_PATHS: readonly string[] = [
  'AGENTS.md',
  'brief.md',
  'fic-manifest.json',
  'rules/story-rules.md',
  'docs/prompts/TEMPLATE.md',
  'docs/prompts/pass-1-pre-authoring.md',
  'references/continuity-ledger.md',
  'tools/verify-chapters.mjs',
  '.agents/continuity-auditor.md',
] as const;

const SCAFFOLD_EMPTY_DIRS: readonly string[] = [
  'chapters/',
  'outline/',
] as const;

const INPUT_CLASS =
  'h-9 w-full rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-3 text-[13px] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none transition-colors duration-150 focus:border-[var(--border-focus)]';

const TEXTAREA_CLASS =
  'w-full resize-y rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-inset)] px-3 py-2 text-[13px] leading-[1.55] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none transition-colors duration-150 focus:border-[var(--border-focus)]';

function createInitialSsrDraft(): FicIdeaDraft {
  return {
    ...createDefaultFicDraft(),
    projectId: SSR_INITIAL_PROJECT_ID,
    createdAt: SSR_INITIAL_CREATED_AT,
  };
}

function subscribeNoop(): () => void {
  return () => {};
}

function getServerFolderExportSnapshot(): boolean {
  return false;
}

function downloadBlobFile(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function downloadMarkdownFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  downloadBlobFile(filename, blob);
}

function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

interface StudioSectionCardProps {
  title: string;
  meta?: string;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}

function StudioSectionCard({
  title,
  meta,
  open,
  onToggle,
  children,
}: StudioSectionCardProps) {
  return (
    <section className="rounded-[10px] border border-[var(--border-subtle)] bg-[var(--bg-glass)] backdrop-blur-md">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-150 hover:bg-[var(--bg-surface)]/40"
      >
        <span className="font-pixel text-[10px] leading-[1.2] font-normal tracking-[0.06em] text-[var(--ink-primary)] uppercase">
          {title}
        </span>
        <span className="flex items-center gap-2.5">
          {meta ? (
            <span className="tnum font-mono text-[11px] text-[var(--ink-muted)]">
              {meta}
            </span>
          ) : null}
          <ChevronDown
            size={14}
            strokeWidth={1.75}
            className={`text-[var(--ink-muted)] transition-transform duration-150 ${
              open ? 'rotate-180' : ''
            }`}
            aria-hidden="true"
          />
        </span>
      </button>
      {open ? (
        <div className="space-y-3.5 border-t border-[var(--border-subtle)] px-4 pt-3.5 pb-4">
          {children}
        </div>
      ) : null}
    </section>
  );
}

interface CreativeFieldBlockProps {
  id: string;
  label: string;
  agentChoice: boolean;
  onToggleAgentChoice: () => void;
  children: ReactNode;
}

function CreativeFieldBlock({
  id,
  label,
  agentChoice,
  onToggleAgentChoice,
  children,
}: CreativeFieldBlockProps) {
  return (
    <div className="space-y-1.5">
      <div className="flex min-h-[22px] items-center justify-between gap-2">
        <label
          htmlFor={id}
          className="text-[12px] font-medium text-[var(--ink-secondary)]"
        >
          {label}
        </label>
        <button
          type="button"
          aria-pressed={agentChoice}
          aria-label={`Toggle Agent's call for ${label}`}
          onClick={onToggleAgentChoice}
          className={`inline-flex h-[22px] shrink-0 cursor-pointer items-center gap-1 rounded-[5px] border px-2 text-[11px] font-medium whitespace-nowrap transition-colors duration-120 active:scale-[0.97] ${
            agentChoice
              ? 'border-[var(--border-warm)] bg-[var(--accent-lamp-soft)] text-[var(--accent-lamp)]'
              : 'border-[var(--border-subtle)] bg-[var(--bg-surface)]/75 text-[var(--ink-muted)] hover:border-[var(--border-default)] hover:text-[var(--ink-secondary)]'
          }`}
        >
          <Compass size={11} strokeWidth={1.85} aria-hidden="true" />
          <span>Agent&apos;s call</span>
        </button>
      </div>
      {agentChoice ? (
        <div className="flex min-h-9 items-center gap-2 rounded-[7px] border border-dashed border-[var(--border-warm)]/45 bg-[var(--bg-inset)]/80 px-3 py-2 text-[12.5px] leading-[1.45] text-[var(--ink-secondary)]">
          <Compass
            size={13}
            strokeWidth={1.75}
            className="shrink-0 text-[var(--accent-lamp)]"
            aria-hidden="true"
          />
          <span>
            Agent will internalise the brief and choose the strongest direction.
          </span>
        </div>
      ) : (
        children
      )}
    </div>
  );
}

export function FicIdeaStudio() {
  const { toast, undoToast } = useToast();
  const hydratedRef = useRef(false);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const canExportFolder = useSyncExternalStore(
    subscribeNoop,
    supportsDirectFolderExport,
    getServerFolderExportSnapshot,
  );

  const [draft, setDraft] = useState<FicIdeaDraft>(() =>
    createInitialSsrDraft(),
  );
  const [outputTab, setOutputTab] = useState<OutputTab>('prompt');
  const [selectedKitPath, setSelectedKitPath] = useState<string>(
    'docs/prompts/pass-1-pre-authoring.md',
  );
  const [manualBrief, setManualBrief] = useState<string | null>(null);
  const [manualPrompt, setManualPrompt] = useState<string | null>(null);
  const [copiedTarget, setCopiedTarget] = useState<CopyTarget | null>(null);

  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>({
    concept: true,
    cast: true,
    structure: true,
    rules: true,
  });
  const [expandedRuleIds, setExpandedRuleIds] = useState<Record<string, boolean>>(
    {},
  );
  const [addingCustomRule, setAddingCustomRule] = useState(false);
  const [newRuleTitle, setNewRuleTitle] = useState('');
  const [newRuleBody, setNewRuleBody] = useState('');
  const [savingNote, setSavingNote] = useState(false);
  const [exportingKit, setExportingKit] = useState(false);

  // Hydrate persisted draft client-side to keep SSR and initial render aligned.
  useEffect(() => {
    const frame = window.requestAnimationFrame(() => {
      const stored = loadFicDraftFromStorage();
      hydratedRef.current = true;
      setDraft(stored);
    });
    return () => window.cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    if (!hydratedRef.current) return;
    saveFicDraftToStorage(draft);
  }, [draft]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  const generatedBrief = useMemo(() => buildFicBriefMarkdown(draft), [draft]);
  const generatedPrompt = useMemo(
    () => buildPreAuthoringPrompt(draft, 'standard'),
    [draft],
  );

  const activeBrief = manualBrief ?? generatedBrief;
  const activePrompt = manualPrompt ?? generatedPrompt;

  const kitBundle = useMemo(
    () =>
      buildStarterKitFiles(draft, {
        briefMarkdown: activeBrief,
        preAuthoringPrompt: activePrompt,
      }),
    [draft, activeBrief, activePrompt],
  );

  const kitTotalBytes = useMemo(
    () =>
      kitBundle.files.reduce(
        (sum, file) => sum + utf8ByteLength(file.content),
        0,
      ),
    [kitBundle],
  );

  const selectedKitFile = useMemo(
    () =>
      kitBundle.files.find((file) => file.path === selectedKitPath) ??
      kitBundle.files[0],
    [kitBundle, selectedKitPath],
  );

  const activeOutputText = outputTab === 'brief' ? activeBrief : activePrompt;
  const isCurrentOutputEdited =
    outputTab === 'brief'
      ? manualBrief !== null
      : outputTab === 'prompt'
        ? manualPrompt !== null
        : false;

  const outputStats = useMemo(() => {
    const chars = activeOutputText.length;
    const lines =
      activeOutputText.length === 0
        ? 0
        : activeOutputText.replace(/\n$/, '').split('\n').length;
    return { chars, lines };
  }, [activeOutputText]);

  const activeRuleCount = useMemo(
    () => resolveActiveRules(draft).length,
    [draft],
  );

  const enabledRuleSet = useMemo(
    () => new Set(draft.enabledRuleIds),
    [draft.enabledRuleIds],
  );

  const updateDraftField = useCallback(
    <K extends keyof FicIdeaDraft>(key: K, value: FicIdeaDraft[K]) => {
      setDraft((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const handleToggleAgentChoice = useCallback((field: AgentChoiceFieldId) => {
    setDraft((prev) => toggleAgentChoiceField(prev, field));
  }, []);

  const handleLeaveOpenFieldsToAgent = useCallback(() => {
    const previousFields = draft.agentChoiceFields;
    const { nextDraft, addedFields } = markEmptyFieldsAsAgentChoice(draft);
    if (addedFields.length === 0) {
      toast({
        message: 'All open creative fields are already filled or delegated.',
        tone: 'default',
      });
      return;
    }

    setDraft(nextDraft);
    const count = addedFields.length;
    undoToast(
      `Delegated ${count} open ${count === 1 ? 'field' : 'fields'} to agent.`,
      () => {
        setDraft((prev) => ({ ...prev, agentChoiceFields: previousFields }));
      },
    );
  }, [draft, toast, undoToast]);

  const toggleSection = useCallback((section: SectionKey) => {
    setOpenSections((prev) => ({ ...prev, [section]: !prev[section] }));
  }, []);

  const togglePresetRule = useCallback((ruleId: string) => {
    setDraft((prev) => {
      const exists = prev.enabledRuleIds.includes(ruleId);
      return {
        ...prev,
        enabledRuleIds: exists
          ? prev.enabledRuleIds.filter((id) => id !== ruleId)
          : [...prev.enabledRuleIds, ruleId],
      };
    });
  }, []);

  const toggleRuleExpanded = useCallback((ruleId: string) => {
    setExpandedRuleIds((prev) => ({ ...prev, [ruleId]: !prev[ruleId] }));
  }, []);

  const updatePresetOverride = useCallback((ruleId: string, body: string) => {
    setDraft((prev) => ({
      ...prev,
      ruleOverrides: {
        ...prev.ruleOverrides,
        [ruleId]: body,
      },
    }));
  }, []);

  const restorePresetDefault = useCallback((ruleId: string) => {
    setDraft((prev) => {
      const nextOverrides = { ...prev.ruleOverrides };
      delete nextOverrides[ruleId];
      return {
        ...prev,
        ruleOverrides: nextOverrides,
      };
    });
  }, []);

  const handleAddCustomRule = useCallback(() => {
    const title = newRuleTitle.trim();
    const body = newRuleBody.trim();
    if (!title && !body) return;
    const rule: CustomFicRule = {
      id: `custom-${crypto.randomUUID().slice(0, 8)}`,
      title: title || 'Custom rule',
      body: body || '- Follow this custom project rule consistently.',
    };
    setDraft((prev) => ({
      ...prev,
      customRules: [...prev.customRules, rule],
    }));
    setNewRuleTitle('');
    setNewRuleBody('');
    setAddingCustomRule(false);
  }, [newRuleTitle, newRuleBody]);

  const handleUpdateCustomRule = useCallback(
    (id: string, patch: Partial<Pick<CustomFicRule, 'title' | 'body'>>) => {
      setDraft((prev) => ({
        ...prev,
        customRules: prev.customRules.map((rule) =>
          rule.id === id ? { ...rule, ...patch } : rule,
        ),
      }));
    },
    [],
  );

  const handleRemoveCustomRule = useCallback((id: string) => {
    setDraft((prev) => ({
      ...prev,
      customRules: prev.customRules.filter((rule) => rule.id !== id),
    }));
  }, []);

  const triggerCopiedFeedback = useCallback((target: CopyTarget) => {
    if (copyTimerRef.current) {
      clearTimeout(copyTimerRef.current);
    }
    setCopiedTarget(target);
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setCopiedTarget(null);
    }, 1500);
  }, []);

  const handleCopyBrief = useCallback(async () => {
    const ok = await copyTextToClipboard(activeBrief);
    if (ok) triggerCopiedFeedback('brief');
    toast({
      message: ok
        ? 'Copied brief.md to clipboard.'
        : 'Could not access clipboard. Select and copy manually.',
      tone: ok ? 'default' : 'warn',
    });
  }, [activeBrief, toast, triggerCopiedFeedback]);

  const handleDownloadBrief = useCallback(() => {
    downloadMarkdownFile('brief.md', activeBrief);
    toast({
      message: 'Downloaded brief.md.',
      tone: 'success',
    });
  }, [activeBrief, toast]);

  const handleCopyPrompt = useCallback(async () => {
    const ok = await copyTextToClipboard(activePrompt);
    if (ok) triggerCopiedFeedback('prompt');
    toast({
      message: ok
        ? 'Copied Pre-authoring prompt to clipboard.'
        : 'Could not access clipboard. Select and copy manually.',
      tone: ok ? 'default' : 'warn',
    });
  }, [activePrompt, toast, triggerCopiedFeedback]);

  const handleCopyAntigravity = useCallback(async () => {
    const wrapped = wrapAntigravityPrompt(activePrompt, draft);
    const ok = await copyTextToClipboard(wrapped);
    if (ok) triggerCopiedFeedback('antigravity');
    toast({
      message: ok
        ? 'Copied Pre-authoring prompt for Antigravity.'
        : 'Could not access clipboard. Select and copy manually.',
      tone: ok ? 'default' : 'warn',
    });
  }, [activePrompt, draft, toast, triggerCopiedFeedback]);

  const handleDownloadPrompt = useCallback(() => {
    downloadMarkdownFile('pass-1-pre-authoring.md', activePrompt);
    toast({
      message: 'Downloaded pass-1-pre-authoring.md.',
      tone: 'success',
    });
  }, [activePrompt, toast]);

  const handleCopyKitFile = useCallback(async () => {
    if (!selectedKitFile) return;
    const ok = await copyTextToClipboard(selectedKitFile.content);
    if (ok) triggerCopiedFeedback('kitFile');
    toast({
      message: ok
        ? `Copied ${selectedKitFile.path} to clipboard.`
        : 'Could not access clipboard. Select and copy manually.',
      tone: ok ? 'default' : 'warn',
    });
  }, [selectedKitFile, toast, triggerCopiedFeedback]);

  const handleDownloadKitZip = useCallback(async () => {
    if (exportingKit) return;
    setExportingKit(true);
    try {
      const blob = await buildStarterKitZipBlob(draft, {
        briefMarkdown: activeBrief,
        preAuthoringPrompt: activePrompt,
      });
      const filename = `${kitBundle.rootSlug}.zip`;
      downloadBlobFile(filename, blob);
      toast({
        message: `Downloaded ${filename} (${kitBundle.files.length} files).`,
        tone: 'success',
      });
    } catch {
      toast({
        message: 'Could not build starter kit archive.',
        tone: 'danger',
      });
    } finally {
      setExportingKit(false);
    }
  }, [activeBrief, activePrompt, draft, exportingKit, kitBundle, toast]);

  const handleExportFolder = useCallback(async () => {
    if (exportingKit) return;
    setExportingKit(true);
    try {
      const result = await exportStarterKitToDirectory(draft, {
        briefMarkdown: activeBrief,
        preAuthoringPrompt: activePrompt,
      });
      toast({
        message: `Exported ${result.rootSlug}/ (${result.fileCount} files).`,
        tone: 'success',
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return;
      }
      toast({
        message: 'Could not export folder. Download the .zip kit instead.',
        tone: 'danger',
      });
    } finally {
      setExportingKit(false);
    }
  }, [activeBrief, activePrompt, draft, exportingKit, toast]);

  const handleResetEdits = useCallback(() => {
    if (outputTab === 'brief') {
      setManualBrief(null);
    } else if (outputTab === 'prompt') {
      setManualPrompt(null);
    }
  }, [outputTab]);

  const handleResetDraft = useCallback(() => {
    const previousDraft = draft;
    const previousManualBrief = manualBrief;
    const previousManualPrompt = manualPrompt;

    const fresh = resetFicDraftStorage();
    setDraft(fresh);
    setManualBrief(null);
    setManualPrompt(null);
    setExpandedRuleIds({});
    setAddingCustomRule(false);
    setNewRuleTitle('');
    setNewRuleBody('');

    undoToast('Draft reset to defaults.', () => {
      setDraft(previousDraft);
      setManualBrief(previousManualBrief);
      setManualPrompt(previousManualPrompt);
      saveFicDraftToStorage(previousDraft);
    });
  }, [draft, manualBrief, manualPrompt, undoToast]);

  const handleSaveBriefToNotes = useCallback(async () => {
    if (savingNote) return;
    setSavingNote(true);
    try {
      const noteId = crypto.randomUUID();
      const effectiveTitle = isAgentChoiceField(draft, 'title')
        ? ''
        : draft.title.trim();
      const baseName =
        effectiveTitle || draft.fandoms.trim() || 'Untitled fic';
      const noteTitle = `${baseName} brief`.slice(0, 300);
      const fandomTags = deriveFandomTags(draft.fandoms);
      const tags = ['fic-brief', ...fandomTags].slice(0, 32);
      const contentMarkdown = activeBrief;
      const savedPrompt = activePrompt.slice(0, 50_000);

      await mutateLocal('notes', noteId, (_prev, now): Note => ({
        id: noteId,
        title: noteTitle,
        kind: 'scratch',
        contentMarkdown,
        previousTidyBackup: null,
        tags,
        isPinned: false,
        wordCount: countWords(contentMarkdown),
        lastBrainstormPrompt: savedPrompt,
        lastBrainstormAt: now,
        createdAt: now,
        updatedAt: now,
        deletedAt: null,
      }));

      toast({
        message: 'Saved fic brief to notes.',
        tone: 'success',
        actionLabel: 'Open note',
        actionHref: `/notes/${noteId}`,
        durationMs: 5500,
      });
    } catch {
      toast({
        message: 'Could not save brief to notes.',
        tone: 'danger',
      });
    } finally {
      setSavingNote(false);
    }
  }, [activeBrief, activePrompt, draft, savingNote, toast]);

  return (
    <div className="mx-auto w-full max-w-[1060px] space-y-5">
      {/* Studio header */}
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Link
            href="/library"
            className="inline-flex h-8 items-center gap-1.5 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-glass)] px-2.5 text-[12.5px] font-medium whitespace-nowrap text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-default)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
          >
            <ArrowLeft size={13} strokeWidth={1.75} aria-hidden="true" />
            <span>Library</span>
          </Link>
          <h1 className="font-pixel text-[20px] leading-[1.2] font-normal tracking-[0.02em] text-[var(--ink-primary)]">
            Fic idea studio
          </h1>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={savingNote}
            onClick={() => void handleSaveBriefToNotes()}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-glass)] px-3 text-[12.5px] font-medium whitespace-nowrap text-[var(--ink-primary)] transition-colors duration-150 hover:border-[var(--border-warm)] hover:bg-[var(--bg-surface)] active:scale-[0.97] disabled:cursor-default disabled:opacity-60"
          >
            <FilePlus2 size={13} strokeWidth={1.75} aria-hidden="true" />
            <span>Save brief to notes</span>
          </button>

          <button
            type="button"
            onClick={handleResetDraft}
            className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12.5px] font-medium whitespace-nowrap text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-default)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
          >
            <RotateCcw size={13} strokeWidth={1.75} aria-hidden="true" />
            <span>Reset draft</span>
          </button>
        </div>
      </header>

      {/* Main 2-column studio grid */}
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1.06fr)_minmax(0,0.94fr)]">
        {/* Left column: Idea scratchpad */}
        <div className="space-y-4">
          {/* Scratchpad header */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
            <div className="flex items-center gap-2">
              <span className="font-pixel text-[10px] leading-[1.2] font-normal tracking-[0.06em] text-[var(--ink-muted)] uppercase">
                Idea scratchpad
              </span>
              {draft.agentChoiceFields.length > 0 ? (
                <span className="tnum font-mono text-[11px] text-[var(--accent-lamp)]">
                  · {draft.agentChoiceFields.length} agent&apos;s call
                </span>
              ) : null}
            </div>

            <button
              type="button"
              onClick={handleLeaveOpenFieldsToAgent}
              className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-glass)] px-2.5 text-[12px] font-medium whitespace-nowrap text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-warm)] hover:text-[var(--accent-lamp)] active:scale-[0.97]"
            >
              <Compass size={12.5} strokeWidth={1.85} aria-hidden="true" />
              <span>Leave open fields to agent</span>
            </button>
          </div>

          {/* 1. Core concept */}
          <StudioSectionCard
            title="Core concept"
            open={openSections.concept}
            onToggle={() => toggleSection('concept')}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_168px]">
              <CreativeFieldBlock
                id="fic-title"
                label="Working title"
                agentChoice={isAgentChoiceField(draft, 'title')}
                onToggleAgentChoice={() => handleToggleAgentChoice('title')}
              >
                <input
                  id="fic-title"
                  type="text"
                  value={draft.title}
                  onChange={(e) => updateDraftField('title', e.target.value)}
                  placeholder="Optional title, or toggle Agent's call"
                  className={INPUT_CLASS}
                />
              </CreativeFieldBlock>

              <div className="space-y-1.5">
                <div className="flex min-h-[22px] items-center">
                  <label
                    htmlFor="fic-author"
                    className="block text-[12px] font-medium text-[var(--ink-secondary)]"
                  >
                    Author label
                  </label>
                </div>
                <input
                  id="fic-author"
                  type="text"
                  value={draft.authorLabel}
                  onChange={(e) =>
                    updateDraftField('authorLabel', e.target.value)
                  }
                  placeholder="Aris"
                  className={INPUT_CLASS}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="fic-fandoms"
                className="block text-[12px] font-medium text-[var(--ink-secondary)]"
              >
                Fandom / source works
              </label>
              <input
                id="fic-fandoms"
                type="text"
                value={draft.fandoms}
                onChange={(e) => updateDraftField('fandoms', e.target.value)}
                placeholder="Attack on Titan, Dune, Original"
                className={INPUT_CLASS}
              />
            </div>

            <CreativeFieldBlock
              id="fic-canon-point"
              label="Timeline / canon point"
              agentChoice={isAgentChoiceField(draft, 'canonPoint')}
              onToggleAgentChoice={() => handleToggleAgentChoice('canonPoint')}
            >
              <input
                id="fic-canon-point"
                type="text"
                value={draft.canonPoint}
                onChange={(e) => updateDraftField('canonPoint', e.target.value)}
                placeholder="Six months after Shiganshina, pre-Marley arc"
                className={INPUT_CLASS}
              />
            </CreativeFieldBlock>

            <CreativeFieldBlock
              id="fic-premise"
              label="Premise & hook"
              agentChoice={isAgentChoiceField(draft, 'premise')}
              onToggleAgentChoice={() => handleToggleAgentChoice('premise')}
            >
              <textarea
                id="fic-premise"
                rows={4}
                value={draft.premise}
                onChange={(e) => updateDraftField('premise', e.target.value)}
                placeholder="Central conflict, stakes, and what sets the story in motion"
                className={TEXTAREA_CLASS}
              />
            </CreativeFieldBlock>
          </StudioSectionCard>

          {/* 2. Cast & voice */}
          <StudioSectionCard
            title="Cast & voice"
            meta={draft.rating}
            open={openSections.cast}
            onToggle={() => toggleSection('cast')}
          >
            <CreativeFieldBlock
              id="fic-protagonist"
              label="Protagonist & POV"
              agentChoice={isAgentChoiceField(draft, 'protagonist')}
              onToggleAgentChoice={() => handleToggleAgentChoice('protagonist')}
            >
              <input
                id="fic-protagonist"
                type="text"
                value={draft.protagonist}
                onChange={(e) =>
                  updateDraftField('protagonist', e.target.value)
                }
                placeholder="Third-person close POV, main character name and role"
                className={INPUT_CLASS}
              />
            </CreativeFieldBlock>

            <CreativeFieldBlock
              id="fic-characters"
              label="Characters & pairings"
              agentChoice={isAgentChoiceField(draft, 'charactersAndPairings')}
              onToggleAgentChoice={() =>
                handleToggleAgentChoice('charactersAndPairings')
              }
            >
              <textarea
                id="fic-characters"
                rows={2}
                value={draft.charactersAndPairings}
                onChange={(e) =>
                  updateDraftField('charactersAndPairings', e.target.value)
                }
                placeholder="Key canon cast, OCs, and relationships or pairings"
                className={TEXTAREA_CLASS}
              />
            </CreativeFieldBlock>

            <CreativeFieldBlock
              id="fic-tone"
              label="Tone & genres"
              agentChoice={isAgentChoiceField(draft, 'toneAndGenre')}
              onToggleAgentChoice={() =>
                handleToggleAgentChoice('toneAndGenre')
              }
            >
              <input
                id="fic-tone"
                type="text"
                value={draft.toneAndGenre}
                onChange={(e) =>
                  updateDraftField('toneAndGenre', e.target.value)
                }
                placeholder="Grounded, bittersweet resilience, tactical action"
                className={INPUT_CLASS}
              />
            </CreativeFieldBlock>

            <div className="space-y-1.5">
              <span className="block text-[12px] font-medium text-[var(--ink-secondary)]">
                Rating
              </span>
              <div
                role="radiogroup"
                aria-label="Content rating"
                className="inline-flex h-8 flex-wrap items-center rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5"
              >
                {FIC_RATINGS.map((rating: FicRating) => {
                  const active = draft.rating === rating;
                  return (
                    <button
                      key={rating}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => updateDraftField('rating', rating)}
                      className={`h-[26px] cursor-pointer rounded-[5px] border px-3 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 ${
                        active
                          ? 'border-[var(--border-warm)]/60 bg-[var(--bg-surface)] text-[var(--accent-lamp)]'
                          : 'border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {rating}
                    </button>
                  );
                })}
              </div>
            </div>
          </StudioSectionCard>

          {/* 3. Structure & guardrails */}
          <StudioSectionCard
            title="Structure & guardrails"
            meta={`${draft.minWordsPerChapter.toLocaleString('en-US')}+ w/ch`}
            open={openSections.structure}
            onToggle={() => toggleSection('structure')}
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <CreativeFieldBlock
                id="fic-target-chapters"
                label="Target chapters"
                agentChoice={isAgentChoiceField(draft, 'targetChapters')}
                onToggleAgentChoice={() =>
                  handleToggleAgentChoice('targetChapters')
                }
              >
                <input
                  id="fic-target-chapters"
                  type="text"
                  value={draft.targetChapters}
                  onChange={(e) =>
                    updateDraftField('targetChapters', e.target.value)
                  }
                  placeholder="12 chapters, or open-ended arc"
                  className={INPUT_CLASS}
                />
              </CreativeFieldBlock>

              <div className="space-y-1.5">
                <div className="flex min-h-[22px] items-center">
                  <label
                    htmlFor="fic-min-words"
                    className="block text-[12px] font-medium text-[var(--ink-secondary)]"
                  >
                    Min words per chapter
                  </label>
                </div>
                <input
                  id="fic-min-words"
                  type="number"
                  min={300}
                  max={25000}
                  step={100}
                  value={draft.minWordsPerChapter}
                  onChange={(e) => {
                    const parsed = Number.parseInt(e.target.value, 10);
                    updateDraftField(
                      'minWordsPerChapter',
                      Number.isFinite(parsed) ? parsed : 2800,
                    );
                  }}
                  className={`${INPUT_CLASS} tnum font-mono`}
                />
              </div>
            </div>

            <CreativeFieldBlock
              id="fic-must-haves"
              label="Must-haves & beats"
              agentChoice={isAgentChoiceField(draft, 'mustHaves')}
              onToggleAgentChoice={() => handleToggleAgentChoice('mustHaves')}
            >
              <textarea
                id="fic-must-haves"
                rows={2}
                value={draft.mustHaves}
                onChange={(e) => updateDraftField('mustHaves', e.target.value)}
                placeholder="Themes, motifs, or specific scenes to include"
                className={TEXTAREA_CLASS}
              />
            </CreativeFieldBlock>

            <div className="space-y-1.5">
              <label
                htmlFor="fic-hard-nos"
                className="block text-[12px] font-medium text-[var(--ink-secondary)]"
              >
                Hard boundaries
              </label>
              <textarea
                id="fic-hard-nos"
                rows={2}
                value={draft.hardNos}
                onChange={(e) => updateDraftField('hardNos', e.target.value)}
                placeholder="Tropes, character turns, or elements to exclude"
                className={TEXTAREA_CLASS}
              />
            </div>

            <div className="space-y-1.5">
              <span className="block text-[12px] font-medium text-[var(--ink-secondary)]">
                Spoiler policy
              </span>
              <div
                role="radiogroup"
                aria-label="Spoiler policy"
                className="inline-flex h-8 flex-wrap items-center rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5"
              >
                {(
                  [
                    {
                      id: 'strict_surprise' as FicSpoilerPolicy,
                      label: 'Surprise me · No spoilers',
                    },
                    {
                      id: 'high_level_only' as FicSpoilerPolicy,
                      label: 'High-level check-ins',
                    },
                  ] as const
                ).map((option) => {
                  const active = draft.spoilerPolicy === option.id;
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => updateDraftField('spoilerPolicy', option.id)}
                      className={`h-[26px] cursor-pointer rounded-[5px] border px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 ${
                        active
                          ? 'border-[var(--border-warm)]/60 bg-[var(--bg-surface)] text-[var(--accent-lamp)]'
                          : 'border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                      }`}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </div>
              <p className="text-[11.5px] leading-[1.45] text-[var(--ink-muted)]">
                {draft.spoilerPolicy === 'strict_surprise'
                  ? 'Outline stays writer-only. Chat reports only chapter title, word count, warnings, and files updated.'
                  : 'Outline stays writer-only. Agent may confirm major arc direction without revealing scene twists.'}
              </p>
            </div>
          </StudioSectionCard>

          {/* 4. Agent rules */}
          <StudioSectionCard
            title="Agent rules"
            meta={`${activeRuleCount} active`}
            open={openSections.rules}
            onToggle={() => toggleSection('rules')}
          >
            <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-[8px] border border-[var(--border-subtle)] bg-[var(--bg-inset)]">
              {FIC_RULE_PRESETS.map((preset) => {
                const enabled = enabledRuleSet.has(preset.id);
                const expanded = Boolean(expandedRuleIds[preset.id]);
                const modified = isPresetOverridden(draft, preset);
                const currentBody =
                  draft.ruleOverrides[preset.id] ?? preset.body;

                return (
                  <div key={preset.id} className="px-3 py-2.5">
                    <div className="flex items-start gap-2.5">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={enabled}
                        aria-label={`Toggle ${preset.title}`}
                        onClick={() => togglePresetRule(preset.id)}
                        className={`mt-0.5 inline-flex h-[18px] w-[18px] shrink-0 cursor-pointer items-center justify-center rounded-[4px] border transition-colors duration-120 active:scale-[0.94] ${
                          enabled
                            ? 'border-[var(--accent-lamp)] bg-[var(--accent-lamp)] text-[var(--ink-on-lamp)]'
                            : 'border-[var(--border-default)] bg-[var(--bg-desk)] text-transparent hover:border-[var(--border-interactive)]'
                        }`}
                      >
                        <Check size={12} strokeWidth={2.5} aria-hidden="true" />
                      </button>

                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => toggleRuleExpanded(preset.id)}
                            className={`cursor-pointer text-left text-[13px] font-medium transition-colors duration-120 hover:text-[var(--ink-primary)] ${
                              enabled
                                ? 'text-[var(--ink-primary)]'
                                : 'text-[var(--ink-muted)]'
                            }`}
                          >
                            {preset.title}
                          </button>
                          <span className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--ink-muted)]">
                            {FIC_RULE_CATEGORY_LABELS[preset.category]}
                          </span>
                          {modified ? (
                            <span className="rounded-[4px] border border-[var(--border-warm)]/60 bg-[var(--accent-lamp-soft)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--accent-lamp)]">
                              Modified
                            </span>
                          ) : null}
                        </div>
                        <p className="mt-0.5 text-[12px] leading-[1.45] text-[var(--ink-secondary)]">
                          {preset.summary}
                        </p>
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleRuleExpanded(preset.id)}
                        aria-expanded={expanded}
                        aria-label={`Customize ${preset.title}`}
                        className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[5px] text-[var(--ink-muted)] transition-colors duration-120 hover:bg-[var(--bg-surface)] hover:text-[var(--ink-primary)]"
                      >
                        <ChevronDown
                          size={14}
                          strokeWidth={1.75}
                          className={`transition-transform duration-150 ${
                            expanded ? 'rotate-180' : ''
                          }`}
                          aria-hidden="true"
                        />
                      </button>
                    </div>

                    {expanded ? (
                      <div className="mt-2.5 space-y-2 pl-[28px]">
                        <textarea
                          data-lenis-prevent
                          rows={5}
                          aria-label={`${preset.title} instructions`}
                          value={currentBody}
                          onChange={(e) =>
                            updatePresetOverride(preset.id, e.target.value)
                          }
                          className="w-full resize-y rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-desk)] p-2.5 font-mono text-[11.5px] leading-[1.55] text-[var(--ink-primary)] outline-none transition-colors duration-150 focus:border-[var(--border-focus)]"
                        />
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-[var(--ink-muted)]">
                            {enabled
                              ? 'Included in brief.md and rules/story-rules.md.'
                              : 'Currently disabled. Toggle on to include.'}
                          </span>
                          {modified ? (
                            <button
                              type="button"
                              onClick={() => restorePresetDefault(preset.id)}
                              className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-[5px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-2 text-[11.5px] font-medium text-[var(--ink-secondary)] transition-colors duration-120 hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
                            >
                              <RotateCcw
                                size={11}
                                strokeWidth={1.75}
                                aria-hidden="true"
                              />
                              <span>Restore default</span>
                            </button>
                          ) : null}
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>

            {/* Custom user rules */}
            {draft.customRules.length > 0 ? (
              <div className="space-y-2">
                {draft.customRules.map((rule) => (
                  <div
                    key={rule.id}
                    className="space-y-2 rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-inset)] p-3"
                  >
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        aria-label="Custom rule title"
                        value={rule.title}
                        onChange={(e) =>
                          handleUpdateCustomRule(rule.id, {
                            title: e.target.value,
                          })
                        }
                        placeholder="Custom rule title"
                        className="h-8 flex-1 rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-desk)] px-2.5 text-[12.5px] font-medium text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none focus:border-[var(--border-focus)]"
                      />
                      <button
                        type="button"
                        onClick={() => handleRemoveCustomRule(rule.id)}
                        aria-label={`Remove ${rule.title || 'custom rule'}`}
                        className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--ink-muted)] transition-colors duration-120 hover:border-[var(--state-danger)]/50 hover:text-[var(--state-danger)] active:scale-[0.97]"
                      >
                        <Trash2 size={13} strokeWidth={1.75} aria-hidden="true" />
                      </button>
                    </div>
                    <textarea
                      data-lenis-prevent
                      rows={3}
                      aria-label="Custom rule instructions"
                      value={rule.body}
                      onChange={(e) =>
                        handleUpdateCustomRule(rule.id, {
                          body: e.target.value,
                        })
                      }
                      placeholder="Write exact instructions for this custom rule"
                      className="w-full resize-y rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-desk)] p-2.5 font-mono text-[11.5px] leading-[1.55] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none focus:border-[var(--border-focus)]"
                    />
                  </div>
                ))}
              </div>
            ) : null}

            {/* Inline custom rule builder */}
            {addingCustomRule ? (
              <div className="space-y-2.5 rounded-[8px] border border-[var(--border-warm)]/45 bg-[var(--bg-inset)] p-3">
                <input
                  type="text"
                  value={newRuleTitle}
                  onChange={(e) => setNewRuleTitle(e.target.value)}
                  placeholder="Rule title (e.g. Strict magic system limits)"
                  aria-label="New custom rule title"
                  className={INPUT_CLASS}
                />
                <textarea
                  data-lenis-prevent
                  rows={3}
                  value={newRuleBody}
                  onChange={(e) => setNewRuleBody(e.target.value)}
                  placeholder="- Describe the exact constraint the authoring agent should follow"
                  aria-label="New custom rule instructions"
                  className="w-full resize-y rounded-[7px] border border-[var(--border-default)] bg-[var(--bg-desk)] p-2.5 font-mono text-[11.5px] leading-[1.55] text-[var(--ink-primary)] placeholder:text-[var(--ink-muted)] outline-none focus:border-[var(--border-focus)]"
                />
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setAddingCustomRule(false);
                      setNewRuleTitle('');
                      setNewRuleBody('');
                    }}
                    className="inline-flex h-8 cursor-pointer items-center rounded-[6px] border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 text-[12px] font-medium text-[var(--ink-secondary)] transition-colors duration-120 hover:text-[var(--ink-primary)] active:scale-[0.97]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!newRuleTitle.trim() && !newRuleBody.trim()}
                    onClick={handleAddCustomRule}
                    className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-[6px] bg-[var(--accent-lamp)] px-3 text-[12px] font-semibold text-[var(--ink-on-lamp)] transition-colors duration-120 hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97] disabled:cursor-default disabled:opacity-45"
                  >
                    <Plus size={13} strokeWidth={2.2} aria-hidden="true" />
                    <span>Add rule</span>
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setAddingCustomRule(true)}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[7px] border border-dashed border-[var(--border-default)] bg-[var(--bg-inset)] px-3 text-[12.5px] font-medium text-[var(--ink-secondary)] transition-colors duration-150 hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
              >
                <Plus size={13} strokeWidth={2} aria-hidden="true" />
                <span>Add custom rule</span>
              </button>
            )}
          </StudioSectionCard>
        </div>

        {/* Right column: Sticky handoff studio */}
        <aside className="rounded-[10px] border border-[var(--border-default)] bg-[var(--bg-glass)] backdrop-blur-md lg:sticky lg:top-[56px]">
          {/* Output tab header + tabular counters */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
            <div
              role="tablist"
              aria-label="Handoff output format"
              className="inline-flex h-8 flex-wrap items-center rounded-[7px] border border-[var(--border-subtle)] bg-[var(--bg-inset)] p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={outputTab === 'prompt'}
                onClick={() => setOutputTab('prompt')}
                className={`h-[26px] cursor-pointer rounded-[5px] border px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 ${
                  outputTab === 'prompt'
                    ? 'border-[var(--border-warm)]/60 bg-[var(--bg-surface)] text-[var(--accent-lamp)]'
                    : 'border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                Pre-authoring prompt
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={outputTab === 'brief'}
                onClick={() => setOutputTab('brief')}
                className={`h-[26px] cursor-pointer rounded-[5px] border px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 ${
                  outputTab === 'brief'
                    ? 'border-[var(--border-warm)]/60 bg-[var(--bg-surface)] text-[var(--accent-lamp)]'
                    : 'border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                brief.md
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={outputTab === 'kit'}
                onClick={() => setOutputTab('kit')}
                className={`h-[26px] cursor-pointer rounded-[5px] border px-2.5 text-[12px] font-medium whitespace-nowrap transition-colors duration-120 ${
                  outputTab === 'kit'
                    ? 'border-[var(--border-warm)]/60 bg-[var(--bg-surface)] text-[var(--accent-lamp)]'
                    : 'border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]'
                }`}
              >
                Project kit
              </button>
            </div>

            <div className="flex items-center gap-2">
              {isCurrentOutputEdited ? (
                <button
                  type="button"
                  onClick={handleResetEdits}
                  className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-[5px] border border-[var(--border-warm)]/50 bg-[var(--accent-lamp-soft)] px-2 text-[11px] font-medium whitespace-nowrap text-[var(--accent-lamp)] transition-colors duration-120 hover:bg-[rgba(242,184,102,0.2)] active:scale-[0.97]"
                >
                  <RotateCcw size={10.5} strokeWidth={2} aria-hidden="true" />
                  <span>Reset edits</span>
                </button>
              ) : null}
              <span className="tnum font-mono text-[11px] text-[var(--ink-muted)]">
                {outputTab === 'kit'
                  ? `${kitBundle.files.length} files · ${formatByteSize(kitTotalBytes)}`
                  : `${outputStats.chars.toLocaleString('en-US')} chars · ${outputStats.lines.toLocaleString('en-US')} lines`}
              </span>
            </div>
          </div>

          {/* Preview area */}
          <div className="space-y-3 p-4">
            {outputTab === 'kit' ? (
              <div className="space-y-2.5">
                {/* Clickable starter folder tree */}
                <div className="rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-inset)] p-2.5">
                  <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11.5px] font-medium text-[var(--accent-lamp)]">
                      <Folder size={13} strokeWidth={1.85} aria-hidden="true" />
                      <span className="break-all">{kitBundle.rootSlug}/</span>
                    </span>
                    <span className="tnum font-mono text-[10.5px] text-[var(--ink-muted)]">
                      {kitBundle.files.length} files ·{' '}
                      {formatByteSize(kitTotalBytes)}
                    </span>
                  </div>

                  <div
                    role="listbox"
                    data-lenis-prevent
                    aria-label="Starter kit files"
                    className="max-h-[205px] space-y-0.5 overflow-y-auto pr-0.5"
                  >
                    {INSPECTABLE_KIT_PATHS.map((filePath) => {
                      const entry = kitBundle.files.find(
                        (file) => file.path === filePath,
                      );
                      const active = selectedKitPath === filePath;
                      const byteSize = entry
                        ? utf8ByteLength(entry.content)
                        : 0;
                      return (
                        <button
                          key={filePath}
                          type="button"
                          role="option"
                          aria-selected={active}
                          onClick={() => setSelectedKitPath(filePath)}
                          className={`flex w-full cursor-pointer items-center justify-between gap-2 rounded-[5px] border px-2 py-1.5 text-left font-mono text-[11.5px] transition-colors duration-120 ${
                            active
                              ? 'border-[var(--border-warm)]/60 bg-[var(--bg-surface)] text-[var(--ink-primary)]'
                              : 'border-transparent text-[var(--ink-secondary)] hover:bg-[var(--bg-surface)]/50 hover:text-[var(--ink-primary)]'
                          }`}
                        >
                          <span className="inline-flex min-w-0 items-center gap-1.5">
                            <FileText
                              size={12}
                              strokeWidth={1.75}
                              className={
                                active
                                  ? 'shrink-0 text-[var(--accent-lamp)]'
                                  : 'shrink-0 text-[var(--ink-muted)]'
                              }
                              aria-hidden="true"
                            />
                            <span className="truncate">{filePath}</span>
                          </span>
                          <span className="tnum shrink-0 text-[10.5px] text-[var(--ink-muted)]">
                            {formatByteSize(byteSize)}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-[var(--border-subtle)] px-1 pt-1.5 font-mono text-[10.5px] text-[var(--ink-muted)]">
                    <span>Empty folders:</span>
                    {SCAFFOLD_EMPTY_DIRS.map((dir) => (
                      <span
                        key={dir}
                        className="rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-desk)] px-1.5 py-0.5 text-[var(--ink-secondary)]"
                      >
                        {dir}
                      </span>
                    ))}
                  </div>
                </div>

                {/* Read-only monospace file inspector */}
                <div className="overflow-hidden rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-inset)]">
                  <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-desk)] px-3 py-1.5">
                    <span className="truncate font-mono text-[11px] font-medium text-[var(--ink-primary)]">
                      {selectedKitFile?.path ?? ''}
                    </span>
                    <span className="tnum shrink-0 font-mono text-[10.5px] text-[var(--ink-muted)]">
                      {selectedKitFile
                        ? `${selectedKitFile.content.replace(/\n$/, '').split('\n').length} lines`
                        : '0 lines'}
                    </span>
                  </div>
                  <pre
                    data-lenis-prevent
                    aria-label={`Read-only preview of ${selectedKitFile?.path ?? 'selected file'}`}
                    className="h-[clamp(210px,32dvh,350px)] overflow-auto p-3.5 font-mono text-[11.5px] leading-[1.58] whitespace-pre-wrap break-words text-[var(--ink-primary)] [tab-size:2]"
                  >
                    {selectedKitFile?.content ?? ''}
                  </pre>
                </div>
              </div>
            ) : (
              <textarea
                data-lenis-prevent
                spellCheck={false}
                aria-label={
                  outputTab === 'brief'
                    ? 'Editable brief.md preview'
                    : 'Editable Pre-authoring prompt preview'
                }
                value={activeOutputText}
                onChange={(e) => {
                  if (outputTab === 'brief') {
                    setManualBrief(e.target.value);
                  } else {
                    setManualPrompt(e.target.value);
                  }
                }}
                className="h-[clamp(320px,48dvh,520px)] w-full resize-none rounded-[8px] border border-[var(--border-default)] bg-[var(--bg-inset)] p-3.5 font-mono text-[12px] leading-[1.58] text-[var(--ink-primary)] [tab-size:2] outline-none transition-colors duration-150 focus:border-[var(--border-focus)]"
              />
            )}

            {/* Prominent starter kit export actions */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={exportingKit}
                onClick={() => void handleDownloadKitZip()}
                className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] bg-[var(--accent-lamp)] px-3 text-[12.5px] font-semibold whitespace-nowrap text-[var(--ink-on-lamp)] transition-[background-color,transform] duration-[110ms] hover:bg-[var(--accent-lamp-hover)] active:scale-[0.97] disabled:cursor-default disabled:opacity-60"
              >
                <Archive size={13} strokeWidth={2} aria-hidden="true" />
                <span>Download kit (.zip)</span>
              </button>

              {canExportFolder ? (
                <button
                  type="button"
                  disabled={exportingKit}
                  onClick={() => void handleExportFolder()}
                  className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] border border-[var(--border-warm)]/60 bg-[var(--bg-surface)] px-3 text-[12.5px] font-medium whitespace-nowrap text-[var(--ink-primary)] transition-colors duration-[110ms] hover:border-[var(--border-warm)] hover:bg-[var(--bg-desk)] active:scale-[0.97] disabled:cursor-default disabled:opacity-60"
                >
                  <FolderDown size={13} strokeWidth={1.85} aria-hidden="true" />
                  <span>Export folder</span>
                </button>
              ) : null}
            </div>

            {/* Tab-specific copy & single-file actions */}
            <div className="flex flex-wrap items-center gap-2 border-t border-[var(--border-subtle)] pt-3">
              {outputTab === 'prompt' ? (
                <>
                  <button
                    type="button"
                    onClick={() => void handleCopyPrompt()}
                    className={`inline-flex h-8 cursor-pointer items-center rounded-[6px] border bg-[var(--bg-surface)] px-3 text-[12.5px] font-medium whitespace-nowrap transition-colors duration-[110ms] active:scale-[0.97] ${
                      copiedTarget === 'prompt'
                        ? 'border-[var(--state-success)]/45 text-[var(--ink-primary)]'
                        : 'border-[var(--border-default)] text-[var(--ink-primary)] hover:border-[var(--border-warm)] hover:bg-[var(--bg-desk)]'
                    }`}
                  >
                    <span className="inline-grid items-center">
                      <span
                        className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5 ${
                          copiedTarget === 'prompt' ? 'invisible' : ''
                        }`}
                      >
                        <Copy size={13} strokeWidth={1.85} aria-hidden="true" />
                        <span>Copy prompt</span>
                      </span>
                      <span
                        className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5 ${
                          copiedTarget === 'prompt' ? '' : 'invisible'
                        }`}
                      >
                        <Check
                          size={13}
                          strokeWidth={2.2}
                          className="text-[var(--state-success)]"
                          aria-hidden="true"
                        />
                        <span>Copied</span>
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleCopyAntigravity()}
                    className={`inline-flex h-8 cursor-pointer items-center rounded-[6px] border bg-[var(--bg-surface)] px-3 text-[12.5px] font-medium whitespace-nowrap transition-colors duration-[110ms] active:scale-[0.97] ${
                      copiedTarget === 'antigravity'
                        ? 'border-[var(--state-success)]/45 text-[var(--ink-primary)]'
                        : 'border-[var(--border-default)] text-[var(--ink-secondary)] hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)]'
                    }`}
                  >
                    <span className="inline-grid items-center">
                      <span
                        className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5 ${
                          copiedTarget === 'antigravity' ? 'invisible' : ''
                        }`}
                      >
                        <Copy size={13} strokeWidth={1.75} aria-hidden="true" />
                        <span>Copy for Antigravity</span>
                      </span>
                      <span
                        className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5 ${
                          copiedTarget === 'antigravity' ? '' : 'invisible'
                        }`}
                      >
                        <Check
                          size={13}
                          strokeWidth={2.2}
                          className="text-[var(--state-success)]"
                          aria-hidden="true"
                        />
                        <span>Copied</span>
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadPrompt}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 text-[12.5px] font-medium whitespace-nowrap text-[var(--ink-secondary)] transition-colors duration-[110ms] hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
                  >
                    <Download size={13} strokeWidth={1.75} aria-hidden="true" />
                    <span>Download prompt.md</span>
                  </button>
                </>
              ) : outputTab === 'brief' ? (
                <>
                  <button
                    type="button"
                    onClick={() => void handleCopyBrief()}
                    className={`inline-flex h-8 cursor-pointer items-center rounded-[6px] border bg-[var(--bg-surface)] px-3 text-[12.5px] font-medium whitespace-nowrap transition-colors duration-[110ms] active:scale-[0.97] ${
                      copiedTarget === 'brief'
                        ? 'border-[var(--state-success)]/45 text-[var(--ink-primary)]'
                        : 'border-[var(--border-default)] text-[var(--ink-primary)] hover:border-[var(--border-warm)] hover:bg-[var(--bg-desk)]'
                    }`}
                  >
                    <span className="inline-grid items-center">
                      <span
                        className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5 ${
                          copiedTarget === 'brief' ? 'invisible' : ''
                        }`}
                      >
                        <Copy size={13} strokeWidth={1.85} aria-hidden="true" />
                        <span>Copy brief.md</span>
                      </span>
                      <span
                        className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5 ${
                          copiedTarget === 'brief' ? '' : 'invisible'
                        }`}
                      >
                        <Check
                          size={13}
                          strokeWidth={2.2}
                          className="text-[var(--state-success)]"
                          aria-hidden="true"
                        />
                        <span>Copied</span>
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadBrief}
                    className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-[6px] border border-[var(--border-default)] bg-[var(--bg-surface)] px-3 text-[12.5px] font-medium whitespace-nowrap text-[var(--ink-secondary)] transition-colors duration-[110ms] hover:border-[var(--border-warm)] hover:text-[var(--ink-primary)] active:scale-[0.97]"
                  >
                    <Download size={13} strokeWidth={1.75} aria-hidden="true" />
                    <span>Download brief.md</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => void handleCopyKitFile()}
                  className={`inline-flex h-8 cursor-pointer items-center rounded-[6px] border bg-[var(--bg-surface)] px-3 text-[12.5px] font-medium whitespace-nowrap transition-colors duration-[110ms] active:scale-[0.97] ${
                    copiedTarget === 'kitFile'
                      ? 'border-[var(--state-success)]/45 text-[var(--ink-primary)]'
                      : 'border-[var(--border-default)] text-[var(--ink-primary)] hover:border-[var(--border-warm)] hover:bg-[var(--bg-desk)]'
                  }`}
                >
                  <span className="inline-grid items-center">
                    <span
                      className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5 ${
                        copiedTarget === 'kitFile' ? 'invisible' : ''
                      }`}
                    >
                      <Copy size={13} strokeWidth={1.85} aria-hidden="true" />
                      <span>Copy selected file</span>
                    </span>
                    <span
                      className={`col-start-1 row-start-1 inline-flex items-center justify-center gap-1.5 ${
                        copiedTarget === 'kitFile' ? '' : 'invisible'
                      }`}
                    >
                      <Check
                        size={13}
                        strokeWidth={2.2}
                        className="text-[var(--state-success)]"
                        aria-hidden="true"
                      />
                      <span>Copied</span>
                    </span>
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Quiet 3-step handoff micro-guide */}
          <div className="border-t border-[var(--border-subtle)] px-4 py-3 text-[12px] leading-[1.5] text-[var(--ink-muted)]">
            1. Export or unzip the project folder and open it in your agent. 2. Run Pass 1 to research, outline, and slice Act and final prompts from docs/prompts/TEMPLATE.md. 3. Run each Act pass and the final audit, then drop the folder into Import.
          </div>
        </aside>
      </div>
    </div>
  );
}
