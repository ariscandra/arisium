import type { Metadata } from 'next';
import Link from 'next/link';

export const metadata: Metadata = {
  title: 'Terms of service',
  description: 'Terms of service for arisium, a private personal study workspace.',
};

export default function TermsPage() {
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
          Terms of service
        </h1>
        <p className="mt-3 text-[14.5px] leading-[1.6] text-[var(--ink-secondary)]">
          arisium is a private personal web application built for a single authorized owner account. It is provided as-is for personal study, reading, note-taking, and task scheduling.
        </p>

        <section className="mt-6 space-y-2.5">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--ink-muted)]">
            Access & use
          </h2>
          <p className="text-[14px] leading-[1.65] text-[var(--ink-secondary)]">
            Access is restricted to the configured owner Google account. You retain full ownership of all notes, documents, tasks, and backups stored in the workspace.
          </p>
        </section>

        <section className="mt-6 space-y-2.5">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--ink-muted)]">
            Google Calendar integration
          </h2>
          <p className="text-[14px] leading-[1.65] text-[var(--ink-secondary)]">
            Optional Google Calendar synchronization creates, updates, and removes events only for tasks you choose to push from the study board. You may disconnect calendar access at any time in Desk settings.
          </p>
        </section>

        <section className="mt-6 space-y-2.5">
          <h2 className="text-[11px] font-semibold uppercase tracking-[0.07em] text-[var(--ink-muted)]">
            Privacy & contact
          </h2>
          <p className="text-[14px] leading-[1.65] text-[var(--ink-secondary)]">
            See the{' '}
            <Link
              href="/privacy"
              className="text-[var(--accent-lamp)] underline-offset-2 hover:underline"
            >
              Privacy policy
            </Link>{' '}
            for details on data handling, or email{' '}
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
