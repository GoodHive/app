import * as React from "react";

import { GoodHiveContractEmail } from "@/app/constants/common";
import JobStatusChangeTemplate from "@/app/email-templates/job-status-change";
import { GOODHIVE_BASE_URL, sendEmail } from "@/lib/email/resend-sender";

// Emails for job lifecycle transitions that previously notified nobody:
// a client closing their job (the Merkl case, 2026-12-14), a job going
// live, a job being deleted. Submission/approval/rejection emails already
// exist in lib/email/job-review.ts and are not duplicated here.

const STATUS_LABELS: Record<string, string> = {
  active: "is now live",
  closed: "has been closed",
  hired: "has been filled",
  deleted: "has been deleted",
};

export async function sendJobStatusAdminEmail(params: {
  jobId: string;
  jobTitle: string;
  companyName?: string | null;
  fromStatus?: string | null;
  toStatus: string;
  actorRole: "company" | "admin" | "system";
}) {
  const adminUrl = `${GOODHIVE_BASE_URL}/admin/job/${params.jobId}`;
  const label = STATUS_LABELS[params.toStatus] ?? `changed to ${params.toStatus}`;
  const subject = `Job ${label}: ${params.jobTitle}`;
  const message =
    `The job "${params.jobTitle}" ${label} on GoodHive ` +
    `(status ${params.fromStatus ?? "new"} -> ${params.toStatus}, ` +
    `by the ${params.actorRole}). ` +
    (params.toStatus === "closed"
      ? "Applicants have been notified that the job is closed."
      : params.toStatus === "hired"
        ? "Applicants have been notified that the role has been filled."
        : "");
  const text = `${message}\n\nJob: ${params.jobTitle}\nCompany: ${params.companyName ?? "unknown"}\nAdmin: ${adminUrl}`;

  await sendEmail({
    react: React.createElement(JobStatusChangeTemplate, {
      companyName: params.companyName ?? undefined,
      jobLink: adminUrl,
      jobTitle: params.jobTitle,
      message,
      name: "GoodHive team",
    }),
    subject,
    text,
    to: GoodHiveContractEmail,
  });
}

export async function sendJobClosedApplicantEmail(params: {
  applicantName?: string | null;
  applicantEmail: string;
  jobTitle: string;
  companyName?: string | null;
  deleted?: boolean;
  hired?: boolean;
}) {
  const jobsUrl = `${GOODHIVE_BASE_URL}/jobs`;
  const subject = params.deleted
    ? `Update on your application: "${params.jobTitle}"`
    : params.hired
      ? `"${params.jobTitle}" has been filled`
      : `"${params.jobTitle}" has been closed`;
  const message = params.deleted
    ? `The job "${params.jobTitle}" you applied to has been removed from GoodHive, so your application will not move forward. Thank you for applying — new jobs are posted regularly.`
    : params.hired
      ? `The role "${params.jobTitle}" you applied to has been filled, so your application will not move forward. Thank you for applying — new jobs are posted regularly.`
      : `The job "${params.jobTitle}" you applied to has been closed by the company, so your application will not move forward. Thank you for applying — new jobs are posted regularly.`;
  const text = `${message}\n\nBrowse open jobs: ${jobsUrl}`;

  await sendEmail({
    react: React.createElement(JobStatusChangeTemplate, {
      companyName: params.companyName ?? undefined,
      jobLink: jobsUrl,
      jobTitle: params.jobTitle,
      message,
      name: params.applicantName?.trim() || "there",
    }),
    subject,
    text,
    to: params.applicantEmail,
  });
}

export async function sendJobDeletedClientEmail(params: {
  companyName?: string | null;
  companyEmail: string;
  jobTitle: string;
}) {
  const dashboardUrl = `${GOODHIVE_BASE_URL}/companies/dashboard/jobs`;
  const subject = `Your job "${params.jobTitle}" was removed by the GoodHive team`;
  const message =
    `Your job "${params.jobTitle}" has been removed from GoodHive by our team. ` +
    "If you believe this was a mistake, reply to this email and we will look into it.";
  const text = `${message}\n\nDashboard: ${dashboardUrl}`;

  await sendEmail({
    react: React.createElement(JobStatusChangeTemplate, {
      companyName: params.companyName ?? undefined,
      jobLink: dashboardUrl,
      jobTitle: params.jobTitle,
      message,
      name: params.companyName?.trim() || "there",
    }),
    subject,
    text,
    to: params.companyEmail,
  });
}

export async function sendJobLiveClientEmail(params: {
  companyName?: string | null;
  companyEmail: string;
  jobId: string;
  jobTitle: string;
}) {
  const jobUrl = `${GOODHIVE_BASE_URL}/jobs/${params.jobId}`;
  const subject = `Your job "${params.jobTitle}" is now live`;
  const message =
    `Your job "${params.jobTitle}" is now live on GoodHive and visible to talents, ` +
    "who can start applying. You can manage it from your jobs dashboard.";
  const text = `${message}\n\nJob: ${jobUrl}`;

  await sendEmail({
    react: React.createElement(JobStatusChangeTemplate, {
      companyName: params.companyName ?? undefined,
      jobLink: jobUrl,
      jobTitle: params.jobTitle,
      message,
      name: params.companyName?.trim() || "there",
    }),
    subject,
    text,
    to: params.companyEmail,
  });
}

export async function sendJobHiredClientEmail(params: {
  companyName?: string | null;
  companyEmail: string;
  jobTitle: string;
}) {
  const dashboardUrl = `${GOODHIVE_BASE_URL}/companies/dashboard/jobs`;
  const subject = `Your job "${params.jobTitle}" is now marked as filled`;
  const message =
    `Your job "${params.jobTitle}" has been marked as filled (hired) on GoodHive. ` +
    "It stays visible on the site with a filled badge and no longer accepts applications. " +
    "Applicants have been notified. If this was a mistake, reply to this email and we will look into it.";
  const text = `${message}\n\nDashboard: ${dashboardUrl}`;

  await sendEmail({
    react: React.createElement(JobStatusChangeTemplate, {
      companyName: params.companyName ?? undefined,
      jobLink: dashboardUrl,
      jobTitle: params.jobTitle,
      message,
      name: params.companyName?.trim() || "there",
    }),
    subject,
    text,
    to: params.companyEmail,
  });
}
