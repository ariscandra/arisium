export type MochiAnimState =
  | 'IDLE_SIT'
  | 'BLINK'
  | 'WALK'
  | 'TROT'
  | 'LOAF'
  | 'CURL_SLEEP'
  | 'LIE_DOWN'
  | 'WAKE_UP'
  | 'WAKE_STRETCH'
  | 'YAWN'
  | 'PURR'
  | 'KNEAD'
  | 'GROOM'
  | 'ROLL_OVER'
  | 'BELLY_UP'
  | 'ROLL_BACK'
  | 'HELD'
  | 'FALL'
  | 'MEOW_CHAT'
  | 'ATTENTIVE_CHAT'
  | 'THINKING'
  | 'CURIOUS_LOOK'
  | 'STARTLED_ALERT'
  | 'EAT_TREAT'
  | 'LAND'
  | 'JUMP_JOY'
  | 'CROUCH'
  | 'POUNCE'
  | 'PERCH';

export type PetReactionAnimation =
  | 'purr'
  | 'jump_joy'
  | 'curious'
  | 'meow'
  | 'sleepy'
  | 'knead'
  | 'alert';

export const PET_REACTION_TO_ANIM: Readonly<
  Record<PetReactionAnimation, MochiAnimState>
> = {
  purr: 'PURR',
  jump_joy: 'JUMP_JOY',
  curious: 'CURIOUS_LOOK',
  meow: 'MEOW_CHAT',
  sleepy: 'CURL_SLEEP',
  knead: 'KNEAD',
  alert: 'STARTLED_ALERT',
};

export type MochiNudgeKind = 'lightbulb' | 'sparkle' | 'fish' | 'alert';

export interface MochiBridgeSnapshot {
  x: number;
  dir: 1 | -1;
  anim: MochiAnimState;
  energy: number;
  boredom: number;
  affection: number;
  activity: string;
  chatOpen: boolean;
  streaming: boolean;
  nudgeActive: boolean;
  nudgeKind: MochiNudgeKind | null;
}

export interface WorkspaceEventMap {
  'task:completed': { taskId: string; title: string };
  'task:created': { taskId: string; title: string };
  'doc:imported': {
    documentId: string;
    title: string;
    isMessyPlaintext?: boolean;
  };
  'note:tidied': {
    targetType: 'note' | 'library_chapter';
    targetId: string;
    title?: string;
  };
  'route:changed': { from: string; to: string };
  'ai:streaming': { active: boolean };
  'calendar:reconnect_needed': { needsReconnect: boolean };
  'mochi:reaction': {
    animation: PetReactionAnimation;
    bubbleText?: string;
    durationMs?: number;
  };
  'mochi:toggle-chat': {
    open?: boolean;
    prompt?: string;
    quote?: string;
    source?:
      | 'pet'
      | 'ledge'
      | 'hotkey'
      | 'nudge'
      | 'quote'
      | 'context-menu'
      | 'command-palette';
  };
  'mochi:chat-state': { open: boolean };
  'mochi:feed-treat': {
    source?: 'bowl' | 'middle-click' | 'context-menu' | 'nudge' | 'canvas-menu';
    x?: number;
  };
  'mochi:tidy-preview': {
    targetType: 'note' | 'library_chapter';
    targetId: string;
    proposedMarkdown: string;
    changeSummary: string[];
    mode?: 'format_only' | 'restructure_headings' | 'summarize_top';
  };
  'mochi:request-tidy': { route: string };
  'mochi:request-brainstorm': { route: string };
  'mochi:nudge-state': {
    active: boolean;
    kind?: MochiNudgeKind;
    label?: string;
  };
  'mochi:position': {
    x: number;
    dir: 1 | -1;
    anim: MochiAnimState;
    energy: number;
    boredom: number;
    affection: number;
    activity: string;
  };
  'ui:activity': { label: string };
}

export type WorkspaceEventName = keyof WorkspaceEventMap;
export type WorkspaceEventListener<K extends WorkspaceEventName> = (
  payload: WorkspaceEventMap[K],
) => void;

export const MOCHI_QUOTE_STORAGE_KEY = 'arisium:mochi-quote';

const MAX_RECENT_ACTIONS = 5;
const MAX_ACTION_CHARS = 80;

class WorkspaceEventBusImpl {
  private listeners = new Map<
    WorkspaceEventName,
    Set<WorkspaceEventListener<never>>
  >();
  private recentActions: string[] = [];
  private snapshot: MochiBridgeSnapshot = {
    x: 480,
    dir: 1,
    anim: 'IDLE_SIT',
    energy: 80,
    boredom: 30,
    affection: 50,
    activity: 'sitting',
    chatOpen: false,
    streaming: false,
    nudgeActive: false,
    nudgeKind: null,
  };

  on<K extends WorkspaceEventName>(
    event: K,
    listener: WorkspaceEventListener<K>,
  ): () => void {
    let bucket = this.listeners.get(event);
    if (!bucket) {
      bucket = new Set();
      this.listeners.set(event, bucket);
    }
    bucket.add(listener as WorkspaceEventListener<never>);
    return () => {
      this.off(event, listener);
    };
  }

  off<K extends WorkspaceEventName>(
    event: K,
    listener: WorkspaceEventListener<K>,
  ): void {
    this.listeners.get(event)?.delete(listener as WorkspaceEventListener<never>);
  }

  emit<K extends WorkspaceEventName>(
    event: K,
    payload: WorkspaceEventMap[K],
  ): void {
    this.syncInternalState(event, payload);

    const bucket = this.listeners.get(event);
    if (!bucket || bucket.size === 0) return;

    for (const listener of [...bucket]) {
      try {
        (listener as WorkspaceEventListener<K>)(payload);
      } catch {
        // Isolate listener failures so one subscriber never breaks Mochi or workspace flows
      }
    }
  }

  private syncInternalState<K extends WorkspaceEventName>(
    event: K,
    payload: WorkspaceEventMap[K],
  ): void {
    switch (event) {
      case 'mochi:position': {
        const p = payload as WorkspaceEventMap['mochi:position'];
        this.snapshot = {
          ...this.snapshot,
          x: p.x,
          dir: p.dir,
          anim: p.anim,
          energy: p.energy,
          boredom: p.boredom,
          affection: p.affection,
          activity: p.activity,
        };
        break;
      }
      case 'mochi:chat-state': {
        const p = payload as WorkspaceEventMap['mochi:chat-state'];
        this.snapshot = { ...this.snapshot, chatOpen: p.open };
        break;
      }
      case 'ai:streaming': {
        const p = payload as WorkspaceEventMap['ai:streaming'];
        this.snapshot = { ...this.snapshot, streaming: p.active };
        break;
      }
      case 'mochi:nudge-state': {
        const p = payload as WorkspaceEventMap['mochi:nudge-state'];
        this.snapshot = {
          ...this.snapshot,
          nudgeActive: p.active,
          nudgeKind: p.active ? (p.kind ?? null) : null,
        };
        break;
      }
      case 'task:completed': {
        const p = payload as WorkspaceEventMap['task:completed'];
        this.recordRecentAction(`Completed task: ${p.title}`);
        break;
      }
      case 'task:created': {
        const p = payload as WorkspaceEventMap['task:created'];
        this.recordRecentAction(`Created task: ${p.title}`);
        break;
      }
      case 'doc:imported': {
        const p = payload as WorkspaceEventMap['doc:imported'];
        this.recordRecentAction(`Imported book: ${p.title}`);
        break;
      }
      case 'note:tidied': {
        const p = payload as WorkspaceEventMap['note:tidied'];
        this.recordRecentAction(
          p.title ? `Tidied Markdown: ${p.title}` : 'Tidied Markdown',
        );
        break;
      }
      case 'route:changed': {
        const p = payload as WorkspaceEventMap['route:changed'];
        this.recordRecentAction(`Opened ${p.to}`);
        break;
      }
      case 'ui:activity': {
        const p = payload as WorkspaceEventMap['ui:activity'];
        this.recordRecentAction(p.label);
        break;
      }
      default:
        break;
    }
  }

  getSnapshot(): Readonly<MochiBridgeSnapshot> {
    return this.snapshot;
  }

  recordRecentAction(label: string): void {
    const clean = label.trim().replace(/\s+/g, ' ').slice(0, MAX_ACTION_CHARS);
    if (!clean) return;
    this.recentActions = [
      clean,
      ...this.recentActions.filter((entry) => entry !== clean),
    ].slice(0, MAX_RECENT_ACTIONS);
  }

  getRecentActions(): string[] {
    return [...this.recentActions];
  }

  resetForTest(): void {
    this.listeners.clear();
    this.recentActions = [];
    this.snapshot = {
      x: 480,
      dir: 1,
      anim: 'IDLE_SIT',
      energy: 80,
      boredom: 30,
      affection: 50,
      activity: 'sitting',
      chatOpen: false,
      streaming: false,
      nudgeActive: false,
      nudgeKind: null,
    };
  }
}

export const workspaceBus = new WorkspaceEventBusImpl();

export function getMochiSnapshot(): Readonly<MochiBridgeSnapshot> {
  return workspaceBus.getSnapshot();
}

export function getRecentActions(): string[] {
  return workspaceBus.getRecentActions();
}

export function recordRecentAction(label: string): void {
  workspaceBus.recordRecentAction(label);
}
