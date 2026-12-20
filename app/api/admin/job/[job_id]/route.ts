import { NextRequest, NextResponse } from "next/server";
import sql from "@/lib/db";
import { requireAdminAuth } from "@/app/lib/admin-auth";
import { logAdminAction } from "@/app/lib/admin-audit";
import {
  changedFieldLabels,
  notifyCompanyOfAdminChange,
} from "@/lib/email/admin-changes";
import { GOODHIVE_BASE_URL } from "@/lib/email/resend-sender";
import { handleJobStatusChange, loadJobApplicants } from "@/lib/jobs/status-changes";

const JOB_FIELD_LABELS: Record<string, string> = {
  title: "Title",
  description: "Description",
  type_engagement: "Engagement type",
  job_type: "Job type",
  project_type: "Project type",
  duration: "Duration",
  skills: "Skills",
  budget: "Budget",
  chain: "Chain",
  currency: "Currency",
  published: "Visibility (published)",
  image_url: "Image",
};

// Company email, falling back to the account email when the profile has none.
async function getJobOwnerContact(userId: string | null | undefined) {
  if (!userId) return { email: null, companyName: null };
  const [row] = await sql<{ email: string | null; company_name: string | null }[]>`
    SELECT
      COALESCE(NULLIF(TRIM(c.email), ''), NULLIF(TRIM(u.email), '')) AS email,
      c.designation AS company_name
    FROM goodhive.users u
    LEFT JOIN goodhive.companies c ON c.user_id = u.userid
    WHERE u.userid = ${userId}::uuid
    LIMIT 1
  `.catch(() => []);
  return { email: row?.email ?? null, companyName: row?.company_name ?? null };
}

const ADMIN_LOCKED_FIELDS = [
  "payment_token_address",
  "blockchain_job_id",
  "block_id",
] as const;

export async function GET(
  request: NextRequest,
  { params }: { params: { job_id: string } },
) {
  try {
    const authError = requireAdminAuth(request);
    if (authError) return authError;

    const { job_id } = params;
    const jobs = await sql`
      SELECT * FROM goodhive.job_offers WHERE id = ${job_id}
    `;

    if (jobs.length === 0) {
      return NextResponse.json({ message: "Job not found" }, { status: 404 });
    }

    return NextResponse.json(jobs[0], { status: 200 });
  } catch (error) {
    console.error("Error fetching job:", error);
    return NextResponse.json(
      { message: "Error fetching job" },
      { status: 500 },
    );
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: { job_id: string } },
) {
  try {
    const authError = requireAdminAuth(request);
    if (authError) return authError;

    const { job_id } = params;
    const body = await request.json();

    const attemptedLockedFields = ADMIN_LOCKED_FIELDS.filter(
      (field) => body[field] !== undefined,
    );

    if (attemptedLockedFields.length > 0) {
      return NextResponse.json(
        {
          message: `These fields cannot be edited by admin: ${attemptedLockedFields.join(", ")}`,
        },
        { status: 403 },
      );
    }

    const {
      title,
      description,
      type_engagement,
      job_type,
      project_type,
      duration,
      skills,
      budget,
      chain,
      currency,
      published,
      image_url,
      is_test,
    } = body;

    const [previousJob] = await sql<
      {
        published: boolean | null;
        review_status: string | null;
        title: string | null;
        company_name: string | null;
        user_id: string | null;
      }[]
    >`
      SELECT published, review_status, title, company_name, user_id,
        description, type_engagement, job_type, project_type, duration,
        skills, budget, chain, currency, image_url
      FROM goodhive.job_offers WHERE id = ${job_id}
    `;

    const updatedJob = await sql`
      UPDATE goodhive.job_offers
      SET
        title = ${title},
        description = ${description},
        type_engagement = ${type_engagement},
        job_type = ${job_type},
        project_type = ${project_type},
        duration = ${duration},
        skills = ${skills},
        budget = ${budget},
        chain = ${chain},
        currency = ${currency},
        published = ${published},
        image_url = ${image_url},
        is_test = COALESCE(${typeof is_test === "boolean" ? is_test : null}, is_test)
      WHERE id = ${job_id}
      RETURNING *
    `;

    if (updatedJob.length === 0) {
      return NextResponse.json({ message: "Job not found" }, { status: 404 });
    }

    await logAdminAction({ action: "job.updated", targetType: "job", targetId: job_id });

    if (
      previousJob &&
      typeof published === "boolean" &&
      previousJob.published !== published
    ) {
      await handleJobStatusChange({
        jobId: job_id,
        jobTitle: title ?? previousJob.title,
        companyName: previousJob.company_name,
        fromStatus: previousJob.review_status,
        toStatus: published ? "published" : "unpublished",
        actorRole: "admin",
        note: "Published flag toggled in admin",
      });
    }

    // The owning company hears about every admin edit to their job.
    if (previousJob) {
      const changed = changedFieldLabels(
        previousJob as unknown as Record<string, unknown>,
        updatedJob[0],
        JOB_FIELD_LABELS,
      );
      if (changed.length > 0) {
        const contact = await getJobOwnerContact(previousJob.user_id);
        const jobTitle = updatedJob[0].title || previousJob.title || "your job";
        await notifyCompanyOfAdminChange({
          userId: previousJob.user_id,
          email: contact.email,
          companyName: contact.companyName ?? previousJob.company_name,
          title: `Your job "${jobTitle}" was updated by the GoodHive team`,
          message: `The GoodHive team edited your job "${jobTitle}".`,
          details: changed,
          link: `${GOODHIVE_BASE_URL}/companies/dashboard/jobs`,
          data: { jobId: job_id },
        });
      }
    }

    return NextResponse.json(updatedJob[0], { status: 200 });
  } catch (error) {
    console.error("Error updating job:", error);
    return NextResponse.json(
      { message: "Error updating job" },
      { status: 500 },
    );
  }
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: { job_id: string } }
) {
  try {
    // Verify admin token
    const authError = requireAdminAuth(request);
    if (authError) return authError;

    const { job_id } = params;

    if (!job_id) {
      return NextResponse.json(
        { message: "Job ID is required" },
        { status: 400 }
      );
    }

    // job_applications cascades on delete, so capture applicants first.
    const applicants = await loadJobApplicants(job_id);

    // Delete job sections if they exist
    await sql`DELETE FROM goodhive.job_sections WHERE job_id = ${job_id}`;

    // Delete job
    const result = await sql`
      DELETE FROM goodhive.job_offers WHERE id = ${job_id} RETURNING *
    `;

    if (result.length === 0) {
      return NextResponse.json(
        { message: "Job not found" },
        { status: 404 }
      );
    }

    await logAdminAction({ action: "job.deleted", targetType: "job", targetId: job_id });

    const deletedJob = result[0] as {
      user_id?: string;
      title?: string | null;
      company_name?: string | null;
      review_status?: string | null;
    };
    const [clientRows] = await sql<{ email: string | null }[]>`
      SELECT COALESCE(NULLIF(TRIM(c.email), ''), NULLIF(TRIM(u.email), '')) AS email
      FROM goodhive.users u
      LEFT JOIN goodhive.companies c ON c.user_id = u.userid
      WHERE u.userid = ${deletedJob.user_id ?? null}::uuid
      LIMIT 1
    `.catch(() => [null]);
    await handleJobStatusChange(
      {
        jobId: job_id,
        jobTitle: deletedJob.title,
        companyName: deletedJob.company_name,
        fromStatus: deletedJob.review_status ?? null,
        toStatus: "deleted",
        actorRole: "admin",
      },
      {
        notifyApplicants: true,
        applicants,
        notifyClient: true,
        clientUserId: deletedJob.user_id ?? null,
        clientEmail: clientRows?.email ?? null,
      },
    );

    return NextResponse.json(
      { message: "Job deleted successfully" },
      { status: 200 }
    );
  } catch (error) {
    console.error("Error deleting job:", error);

    return NextResponse.json(
      {
        message: "Failed to delete job",
        error: error instanceof Error ? error.message : "Unknown error",
      },
      { status: 500 }
    );
  }
}
