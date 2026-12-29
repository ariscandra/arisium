import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Privacy policy',
  description: 'Privacy policy for arisium, a private single-user personal study desk.',
};

export default function PrivacyPage() {
  return (
    <main className="relative z-[var(--z-content)] mx-auto min-h-dvh max-w-[680px] px-6 py-14 text-[var(--ink-primary)]">
      <div className="mb-8 flex items-center justify-between gap-4">
        <Link
          href="/login"
          className="text-[13px] font-medium text-[var(--ink-secondary)] transition-colors duration-[120ms] hover:text-[var(--accent-lamp)]"
        >
          Back to arisium
        </Link>
        <span className="font-mono text-[11.5px] text-[var(--ink-muted)]">
          Updated Dec 29, 2026
        </span>
      </div>

      <article className="rounded-xl border border-[var(--border-default)] bg-[var(--bg-surface)] p-8 shadow-[0_20px_50px_rgba(4,7,13,0.4)]">
        <h1 className="font-serif text-[26px] font-medium tracking-[-0.018em] text-[var(--ink-primary)]">
          Privacy policy
        </h1>
        <p className="mt-3 text-[14.5px] leading-[1.6] text-[var(--ink-secondary)]">
          arisium is a private, single-user personal study workspace operated solely for its owner account. Public registration is disabled.
        </p>

        <section className="mt-7 space-y-2.5">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--ink-muted)]">
            Google account & calendar data
          </h2>
          <p className="text-[14px] leading-[1.65] text-[var(--ink-secondary)]">
            When you sign in with Google, arisium receives your basic Google profile (name, email address, and profile image) to verify owner access, along with the narrow <code className="font-mono text-[12.5px] text-[var(--ink-primary)]">calendar.events.owned</code> permission to create, update, and delete calendar events for tasks you explicitly choose to sync from your study board.
          </p>
        </section>

        <section className="mt-6 space-y-2.5">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--ink-muted)]">
            Storage & security
          </h2>
          <p className="text-[14px] leading-[1.65] text-[var(--ink-secondary)]">
            Workspace notes, reading library items, pinned links, and tasks are stored locally in your browser (IndexedDB) and synced to a private Neon Postgres database owned by the operator. Google OAuth tokens are encrypted at rest.
          </p>
        </section>

        <section className="mt-6 space-y-2.5">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--ink-muted)]">
            AI features & third parties
          </h2>
          <p className="text-[14px] leading-[1.65] text-[var(--ink-secondary)]">
            When you explicitly invoke Mochi chat or Markdown tidy, the relevant note or prompt context is sent to Google Gemini solely to generate your requested reply or formatting diff. arisium never sells, rents, or shares user data or Google Calendar data for advertising or analytics, and adheres to the Google API Services User Data Policy, including the Limited Use requirements.
          </p>
        </section>

        <section className="mt-6 space-y-2.5">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--ink-muted)]">
            Data control & deletion
          </h2>
          <p className="text-[14px] leading-[1.65] text-[var(--ink-secondary)]">
            You can export a full JSON backup, permanently delete trashed items, or disconnect Google Calendar access at any time from Desk settings or your Google Account permissions page.
          </p>
        </section>

        <section className="mt-6 space-y-2.5">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--ink-muted)]">
            Contact
          </h2>
          <p className="text-[14px] leading-[1.65] text-[var(--ink-secondary)]">
            For questions regarding this private workspace, contact{' '}
            <a
              href="mailto:candraris111@gmail.com"
              className="text-[var(--accent-lamp)] underline-offset-2 hover:underline"
            >
              candraris111@gmail.com
            </a>
            .
          </p>
        </section>
      </article>
    </main>
  );
}
