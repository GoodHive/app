import { NextRequest } from "next/server";
import sql from "@/lib/db";
import { requireAdminAuth } from "@/app/lib/admin-auth";
import { logAdminAction } from "@/app/lib/admin-audit";
import { notifyCompanyOfAdminChange } from "@/lib/email/admin-changes";
import {
  handleJobStatusChange,
  loadJobApplicants,
  type JobApplicant,
} from "@/lib/jobs/status-changes";

export const dynamic = "force-dynamic";

export async function DELETE(
  request: NextRequest,
  { params }: { params: { id: string } }
) {
  try {
    // 1. Verify admin token
    const authError = requireAdminAuth(request);
    if (authError) return authError;

    // 2. Validate userId
    const { id } = params;
    if (!id) {
      return new Response(
        JSON.stringify({ message: "User ID is required" }),
        { status: 400 }
      );
    }

    // 3. Get user's related data counts (for response)
    const talents = await sql`
      SELECT user_id FROM goodhive.talents WHERE user_id = ${id}
    `;

    const companies = await sql`
      SELECT user_id FROM goodhive.companies WHERE user_id = ${id}
    `;

    const companyIds = companies.map((c) => c.user_id);

    // Captured now: the account (and its email) is gone after the delete.
    const [accountContact] = companyIds.length
      ? await sql<{ email: string | null; designation: string | null }[]>`
          SELECT COALESCE(NULLIF(TRIM(c.email), ''), NULLIF(TRIM(u.email), '')) AS email,
            c.designation
          FROM goodhive.companies c
          LEFT JOIN goodhive.users u ON u.userid = c.user_id
          WHERE c.user_id = ${id}
        `
      : [];

    // Applicants are only emailed when the admin ticked "notify applicants"
    // (e.g. unticked when removing a spam or test account). Defaults to
    // silent so a bare API call never emails real applicants by accident.
    const body = (await request.json().catch(() => null)) as {
      notifyApplicants?: unknown;
    } | null;
    const notifyApplicants = body?.notifyApplicants === true;

    let jobs: {
      id: string;
      title: string | null;
      company_name: string | null;
      review_status: string | null;
    }[] = [];
    if (companyIds.length > 0) {
      jobs = await sql`
        SELECT id, title, company_name, review_status
        FROM goodhive.job_offers WHERE user_id = ANY(${companyIds})
      `;
    }

    // job_applications cascades with job_offers, so capture applicants
    // before the delete or there is nobody left to tell.
    const applicantsByJob = new Map<string, JobApplicant[]>();
    if (notifyApplicants) {
      for (const job of jobs) {
        applicantsByJob.set(job.id, await loadJobApplicants(job.id));
      }
    }

    // 4. CASCADE DELETE (order matters for foreign keys)
    // Delete jobs first (depends on companies)
    if (companyIds.length > 0) {
      await sql`
        DELETE FROM goodhive.job_offers WHERE user_id = ANY(${companyIds})
      `;

      // Always log each removed job; notify applicants only if requested.
      // The company itself is never notified: its account is being removed.
      for (const job of jobs) {
        const applicants = applicantsByJob.get(job.id) ?? [];
        await handleJobStatusChange(
          {
            jobId: job.id,
            jobTitle: job.title,
            companyName: job.company_name,
            fromStatus: job.review_status,
            toStatus: "deleted",
            actorRole: "admin",
            note: "Removed with the company's user account",
          },
          { notifyApplicants: applicants.length > 0, applicants },
        );
      }
    }

    // Delete talents and companies (depend on users)
    await sql`DELETE FROM goodhive.talents WHERE user_id = ${id}`;
    await sql`DELETE FROM goodhive.companies WHERE user_id = ${id}`;

    // Finally delete the user
    const result = await sql`
      DELETE FROM goodhive.users WHERE userid = ${id} RETURNING *
    `;

    if (result.length === 0) {
      return new Response(
        JSON.stringify({ message: "User not found" }),
        { status: 404 }
      );
    }

    await logAdminAction({ action: "user.deleted", targetType: "user", targetId: id });

    // The account no longer exists, so this is email-only (no in-app notice).
    if (accountContact) {
      await notifyCompanyOfAdminChange({
        email: accountContact.email,
        companyName: accountContact.designation,
        title: "Your GoodHive account was removed by the GoodHive team",
        message: "The GoodHive team removed your account.",
        details: jobs.length
          ? [`${jobs.length} job posting(s) were removed with it`]
          : undefined,
      });
    }

    // 5. Return success with deletion summary
    return new Response(
      JSON.stringify({
        message: "User deleted successfully",
        deleted: {
          talents: talents.length,
          companies: companies.length,
          jobs: jobs.length,
        },
      }),
      { status: 200 }
    );
  } catch (error) {
    console.error("Error deleting user:", error);

    return new Response(
      JSON.stringify({
        message: "Failed to delete user",
        error: error instanceof Error ? error.message : "Unknown error",
      }),
      { status: 500 }
    );
  }
}
