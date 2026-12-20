import * as React from "react";

import AdminChangeTemplate from "@/app/email-templates/admin-change";
import { sendEmail } from "@/lib/email/resend-sender";
import { createNotification } from "@/lib/notifications";

// Tells a company when the GoodHive team edits or removes something of
// theirs (a job, their profile, their account). Best-effort like the rest of
// the job status notifications: a failure here never fails the admin action.

export interface CompanyAdminNotice {
  /** Set when the account still exists, so an in-app notification can land. */
  userId?: string | null;
  email?: string | null;
  companyName?: string | null;
  /** Short subject / in-app title, e.g. 'Your job "X" was updated'. */
  title: string;
  message: string;
  /** Changed or removed items, shown as a list. */
  details?: string[];
  link?: string;
  data?: Record<string, unknown>;
}

export async function notifyCompanyOfAdminChange(
  notice: CompanyAdminNotice,
): Promise<void> {
  if (notice.userId) {
    await createNotification({
      userId: notice.userId,
      type: "admin_update",
      title: notice.title,
      body: notice.message,
      data: notice.data,
    });
  }

  const email = notice.email?.trim();
  if (!email) return;

  try {
    await sendEmail({
      react: React.createElement(AdminChangeTemplate, {
        name: notice.companyName?.trim() || "there",
        message: notice.message,
        details: notice.details,
        jobLink: notice.link,
      }),
      subject: notice.title,
      text: [
        notice.message,
        ...(notice.details ?? []).map((detail) => `- ${detail}`),
        notice.link ? `\n${notice.link}` : "",
      ].join("\n"),
      to: email,
    });
  } catch (error) {
    console.error("Failed to email company about admin change:", error);
  }
}

/** Comparable form of a field value: empty and null match, numbers compare numerically. */
function normalize(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return JSON.stringify(value);
  if (typeof value === "number") return String(value);
  const text = String(value).trim();
  if (text !== "" && Number.isFinite(Number(text))) return String(Number(text));
  return text;
}

/** Labels of the fields whose value differs between `before` and `after`. */
export function changedFieldLabels(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  labels: Record<string, string>,
): string[] {
  return Object.entries(labels)
    .filter(([field]) => normalize(before[field]) !== normalize(after[field]))
    .map(([, label]) => label);
}
