import sql from "@/lib/db";
import {
  sendJobClosedApplicantEmail,
  sendJobDeletedClientEmail,
  sendJobHiredClientEmail,
  sendJobLiveClientEmail,
  sendJobStatusAdminEmail,
} from "@/lib/email/job-status";
import { createNotification } from "@/lib/notifications";

// Single choke point for job lifecycle transitions.
//
// Every route that changes a job's status calls handleJobStatusChange()
// after its UPDATE, so each transition is (a) persisted to
// goodhive.job_status_changes for the admin status-history UI and
// (b) fanned out to whoever must hear about it. Before this, a client
// could close a job and nobody — not the admin, not the applicants —
// was told (Merkl, 2026-12-14).
//
// Everything here is best-effort: a logging/notification failure must
// never fail the status change itself, mirroring createNotification.

export type JobStatusActorRole = "company" | "admin" | "system";

export interface JobStatusChange {
  jobId: string;
  jobTitle?: string | null;
  companyName?: string | null;
  fromStatus: string | null;
  toStatus: string;
  actorUserId?: string | null;
  actorRole: JobStatusActorRole;
  note?: string | null;
}

export interface JobStatusNotifyOptions {
  /** Email the GoodHive admin inbox about this transition. */
  adminEmail?: boolean;
  /** In-app + email every applicant of the job (job closed/hired/deleted). */
  notifyApplicants?: boolean;
  /** In-app + email the owning company (job went live, or admin deleted/filled it). */
  notifyClient?: boolean;
  clientUserId?: string | null;
  clientEmail?: string | null;
  /**
   * Applicants captured BEFORE a delete. job_applications cascades on
   * job_offers, so by the time the delete returns they are gone; delete
   * callers must pass the result of loadJobApplicants() taken beforehand.
   */
  applicants?: JobApplicant[];
}

export interface JobApplicant {
  applicant_user_id: string | null;
  applicant_name: string | null;
  applicant_email: string | null;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function asUuid(value: string | null | undefined): string | null {
  return value && UUID_PATTERN.test(value) ? value : null;
}

export async function recordJobStatusChange(
  change: JobStatusChange,
): Promise<void> {
  try {
    await sql`
      INSERT INTO goodhive.job_status_changes (
        job_id, job_title, company_name, from_status, to_status,
        actor_user_id, actor_role, note
      ) VALUES (
        ${change.jobId}::uuid,
        ${change.jobTitle ?? null},
        ${change.companyName ?? null},
        ${change.fromStatus},
        ${change.toStatus},
        ${asUuid(change.actorUserId)}::uuid,
        ${change.actorRole},
        ${change.note ?? null}
      )
    `;
  } catch (error) {
    console.error("Failed to record job status change:", error);
  }
}

/**
 * Applicants still waiting on a decision. Hired and rejected applicants
 * already have an outcome, so "your application will not move forward"
 * would be wrong (or redundant) for them.
 */
export async function loadJobApplicants(jobId: string): Promise<JobApplicant[]> {
  try {
    return await sql<JobApplicant[]>`
      SELECT DISTINCT ON (applicant_user_id)
        applicant_user_id, applicant_name, applicant_email
      FROM goodhive.job_applications
      WHERE job_id = ${jobId}::uuid
        AND status NOT IN ('hired', 'rejected')
      ORDER BY applicant_user_id, created_at ASC
    `;
  } catch (error) {
    console.error("Failed to load applicants for job-end notice:", error);
    return [];
  }
}

async function notifyApplicantOfJobEnd(
  applicant: JobApplicant,
  change: JobStatusChange,
  jobTitle: string,
): Promise<void> {
  const deleted = change.toStatus === "deleted";
  const hired = change.toStatus === "hired";
  if (applicant.applicant_user_id) {
    await createNotification({
      userId: applicant.applicant_user_id,
      type: deleted ? "job_deleted" : hired ? "job_hired" : "job_closed",
      title: deleted
        ? `"${jobTitle}" was removed`
        : hired
          ? `"${jobTitle}" has been filled`
          : `"${jobTitle}" has been closed`,
      body: deleted
        ? "The job you applied to has been removed from GoodHive."
        : hired
          ? "This role has been filled, so your application will not move forward."
          : "The company closed this job, so your application will not move forward.",
      data: { jobId: change.jobId },
    });
  }
  if (applicant.applicant_email?.trim()) {
    try {
      await sendJobClosedApplicantEmail({
        applicantName: applicant.applicant_name,
        applicantEmail: applicant.applicant_email.trim(),
        companyName: change.companyName,
        deleted,
        hired,
        jobTitle,
      });
    } catch (error) {
      console.error("Failed to email applicant about job end:", error);
    }
  }
}

const APPLICANT_NOTIFY_BATCH_SIZE = 10;

async function notifyApplicantsOfJobEnd(
  change: JobStatusChange,
  options: JobStatusNotifyOptions,
): Promise<void> {
  const jobTitle = change.jobTitle?.trim() || "GoodHive job";
  const applicants =
    options.applicants ?? (await loadJobApplicants(change.jobId));

  // Bounded parallelism: one slow send must not serialise a job with many
  // applicants into a request timeout. Per-applicant errors are already
  // swallowed in notifyApplicantOfJobEnd.
  for (let i = 0; i < applicants.length; i += APPLICANT_NOTIFY_BATCH_SIZE) {
    await Promise.allSettled(
      applicants
        .slice(i, i + APPLICANT_NOTIFY_BATCH_SIZE)
        .map((applicant) => notifyApplicantOfJobEnd(applicant, change, jobTitle)),
    );
  }
}

async function notifyClientOfJobEnd(
  change: JobStatusChange,
  options: JobStatusNotifyOptions,
): Promise<void> {
  const hired = change.toStatus === "hired";
  const jobTitle = change.jobTitle?.trim() || "GoodHive job";
  const clientUserId = asUuid(options.clientUserId);
  if (clientUserId) {
    await createNotification({
      userId: clientUserId,
      type: hired ? "job_hired" : "job_deleted",
      title: hired
        ? `"${jobTitle}" is marked as filled`
        : `"${jobTitle}" was removed`,
      body: hired
        ? "Your job was marked as filled by the GoodHive team. It stays visible with a filled badge."
        : "Your job was removed by the GoodHive team.",
      data: { jobId: change.jobId },
    });
  }
  if (options.clientEmail?.trim()) {
    try {
      if (hired) {
        await sendJobHiredClientEmail({
          companyEmail: options.clientEmail.trim(),
          companyName: change.companyName,
          jobTitle,
        });
      } else {
        await sendJobDeletedClientEmail({
          companyEmail: options.clientEmail.trim(),
          companyName: change.companyName,
          jobTitle,
        });
      }
    } catch (error) {
      console.error("Failed to email client about job end:", error);
    }
  }
}

async function notifyClientOfJobLive(
  change: JobStatusChange,
  options: JobStatusNotifyOptions,
): Promise<void> {
  const jobTitle = change.jobTitle?.trim() || "GoodHive job";
  const clientUserId = asUuid(options.clientUserId);
  if (clientUserId) {
    await createNotification({
      userId: clientUserId,
      type: "job_live",
      title: `"${jobTitle}" is now live`,
      body: "Your job is visible to talents, who can now apply.",
      data: { jobId: change.jobId },
    });
  }
  if (options.clientEmail?.trim()) {
    try {
      await sendJobLiveClientEmail({
        companyEmail: options.clientEmail.trim(),
        companyName: change.companyName,
        jobId: change.jobId,
        jobTitle,
      });
    } catch (error) {
      console.error("Failed to email client about job going live:", error);
    }
  }
}

/**
 * Record a job status transition and notify whoever the caller flags.
 * Call AFTER the status UPDATE has succeeded. Never throws.
 */
export async function handleJobStatusChange(
  change: JobStatusChange,
  options: JobStatusNotifyOptions = {},
): Promise<void> {
  await recordJobStatusChange(change);

  if (options.adminEmail) {
    try {
      await sendJobStatusAdminEmail({
        actorRole: change.actorRole,
        companyName: change.companyName,
        fromStatus: change.fromStatus,
        jobId: change.jobId,
        jobTitle: change.jobTitle?.trim() || "GoodHive job",
        toStatus: change.toStatus,
      });
    } catch (error) {
      console.error("Failed to send job status admin email:", error);
    }
  }

  if (options.notifyApplicants) {
    await notifyApplicantsOfJobEnd(change, options);
  }

  if (options.notifyClient) {
    if (change.toStatus === "active") {
      await notifyClientOfJobLive(change, options);
    } else {
      await notifyClientOfJobEnd(change, options);
    }
  }
}
