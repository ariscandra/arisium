import { tool, type InferUITools, type UIDataTypes, type UIMessage } from 'ai';
import { z } from 'zod';
import {
  PET_REACTION_TO_ANIM,
  type MochiAnimState,
  type PetReactionAnimation,
} from '@/lib/mochi/events';

export { PET_REACTION_TO_ANIM };

export const DESK_HELPER_ROUTES = [
  '/',
  '/library',
  '/notes',
  '/board',
  '/settings',
] as const;

export type DeskHelperRoute = (typeof DESK_HELPER_ROUTES)[number];

export const deskHelperRouteSchema = z.enum(DESK_HELPER_ROUTES);

export const tidyNoteInput = z.object({
  targetType: z.enum(['note', 'library_chapter']),
  targetId: z.string().uuid(),
  mode: z.enum(['format_only', 'restructure_headings', 'summarize_top']),
  preserveWording: z.boolean().default(true),
  proposedMarkdown: z.string().min(1).max(30_000),
  changeSummary: z.array(z.string().min(1).max(120)).min(1).max(6),
});

export const offerCalendarTaskInput = z.object({
  title: z.string().trim().min(1).max(160),
  description: z.string().max(1000).optional(),
  dueAtIso: z.string().datetime({ offset: true }).optional(),
  isAllDay: z.boolean().default(true),
  priority: z.enum(['low', 'medium', 'high']).default('medium'),
  columnId: z.enum(['todo', 'in_progress']).default('todo'),
  syncToCalendar: z.boolean().default(true),
  tags: z.array(z.string().trim().min(1).max(32)).max(5).default([]),
});

export const craftBrainstormPromptInput = z.object({
  topic: z.string().trim().min(1).max(160),
  goal: z.enum([
    'deep_dive',
    'socratic_quiz',
    'architecture_critique',
    'connect_concepts',
    'custom',
  ]),
  promptTitle: z.string().trim().min(1).max(120),
  readyToPastePrompt: z.string().min(20).max(12_000),
  suggestedFollowUps: z.array(z.string().min(1).max(160)).max(4).default([]),
});

export const petReactionInput = z.object({
  animation: z.enum([
    'purr',
    'jump_joy',
    'curious',
    'meow',
    'sleepy',
    'knead',
    'alert',
  ]),
  bubbleText: z.string().max(48).optional(),
  durationMs: z.number().int().min(800).max(5000).default(2200),
});

export const deskHelperInput = z
  .object({
    action: z.enum(['navigate', 'open_importer', 'open_command_palette']),
    route: deskHelperRouteSchema.optional(),
    label: z.string().trim().min(1).max(60),
  })
  .superRefine((val, ctx) => {
    if (val.action === 'navigate' && !val.route) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['route'],
        message: 'route is required when action is navigate',
      });
    }
  });

export type TidyNoteInput = z.infer<typeof tidyNoteInput>;
export type OfferCalendarTaskInput = z.infer<typeof offerCalendarTaskInput>;
export type CraftBrainstormPromptInput = z.infer<
  typeof craftBrainstormPromptInput
>;
export type PetReactionInput = z.infer<typeof petReactionInput>;
export type DeskHelperInput = z.infer<typeof deskHelperInput>;

export interface TidyNoteOutput {
  status: 'preview_opened' | 'dismissed';
}

export interface OfferCalendarTaskOutput {
  status: 'created' | 'dismissed';
  taskId?: string;
  syncedToCalendar?: boolean;
}

export interface CraftBrainstormPromptOutput {
  status: 'copied' | 'opened_claude' | 'copied_antigravity';
}

export interface PetReactionOutput {
  ok: boolean;
}

export interface DeskHelperOutput {
  status: 'executed';
}

export function mapPetReactionToAnim(
  animation: PetReactionAnimation,
): MochiAnimState {
  return PET_REACTION_TO_ANIM[animation];
}

/**
 * All 5 tools omit server-side `execute` so zero silent destructive or mutating
 * actions ever run on the server without Aris's explicit UI confirmation.
 */
export const mochiTools = {
  tidyNote: tool({
    description:
      'Propose a non-destructive Markdown tidy preview for the currently open note or library chapter. Never silently overwrites; opens a diff preview for Aris to accept or dismiss.',
    inputSchema: tidyNoteInput,
    outputSchema: z.object({
      status: z.enum(['preview_opened', 'dismissed']),
    }),
  }),
  offerCalendarTask: tool({
    description:
      'Propose an editable task card that Aris can review and add to his Kanban board and optionally push to Google Calendar.',
    inputSchema: offerCalendarTaskInput,
    outputSchema: z.object({
      status: z.enum(['created', 'dismissed']),
      taskId: z.string().optional(),
      syncedToCalendar: z.boolean().optional(),
    }),
  }),
  craftBrainstormPrompt: tool({
    description:
      'Generate a structured, ready-to-paste Markdown brainstorming prompt with context from the active note or topic for handoff to Claude or Antigravity.',
    inputSchema: craftBrainstormPromptInput,
    outputSchema: z.object({
      status: z.enum(['copied', 'opened_claude', 'copied_antigravity']),
    }),
  }),
  petReaction: tool({
    description:
      'Play a brief expressive animation and optional short speech bubble on Mochi on the desk ledge. Purely visual; always still provide a helpful text response.',
    inputSchema: petReactionInput,
    outputSchema: z.object({
      ok: z.boolean(),
    }),
  }),
  deskHelper: tool({
    description:
      'Render a single-click action pill to navigate to an internal arisium route, open the file importer, or open the command palette.',
    inputSchema: deskHelperInput,
    outputSchema: z.object({
      status: z.literal('executed'),
    }),
  }),
};

export type MochiTools = typeof mochiTools;
export type MochiUITools = InferUITools<MochiTools>;
export type MochiUIMessage = UIMessage<never, UIDataTypes, MochiUITools>;
