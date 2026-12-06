"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import {
  validateSlideFile,
  uploadSlideFile,
  deleteSlideFile,
  getSignedSlideUrl,
} from "@/lib/storage";

export type SlideItem = {
  id: string;
  courseId: string;
  title: string;
  week: number;
  fileName: string;
  fileType: string;
  fileSize: string;
  uploadedAt: string;
};

const idSchema = z.string().trim().min(1, "Identifier is required.").max(128);
const uploadFieldsSchema = z.object({
  courseId: idSchema,
  title: z
    .string()
    .trim()
    .min(1, "Slide title is required.")
    .max(200, "Slide title must be at most 200 characters."),
  week: z.coerce
    .number()
    .int("Week must be a whole number.")
    .min(1, "Week must be between 1 and 16.")
    .max(16, "Week must be between 1 and 16."),
});

/**
 * Retrieves slides for a specific course ordered by week (public student access)
 */
export async function getSlidesForCourse(courseId: string): Promise<SlideItem[]> {
  const validId = idSchema.safeParse(courseId);
  if (!validId.success) return [];

  try {
    const slides = await db.slide.findMany({
      where: { courseId: validId.data },
      orderBy: { week: "asc" },
    });

    return slides.map((slide) => ({
      id: slide.id,
      courseId: slide.courseId,
      title: slide.title,
      week: slide.week,
      fileName: slide.fileName,
      fileType: slide.fileType,
      fileSize: slide.fileSize,
      uploadedAt: slide.createdAt.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      }),
    }));
  } catch (err) {
    console.error("getSlidesForCourse error:", err);
    return [];
  }
}

/**
 * Retrieves recent slides across all courses (for Rep Desk only)
 */
export async function getRecentSlides(limit = 6) {
  const session = await getSession();
  if (!session || session.role !== "COURSE_REP") {
    return [];
  }

  const safeLimit = Math.min(Math.max(1, Math.trunc(limit) || 6), 50);

  try {
    const slides = await db.slide.findMany({
      take: safeLimit,
      orderBy: { createdAt: "desc" },
      include: {
        course: {
          select: { code: true, title: true },
        },
      },
    });

    return slides.map((slide) => ({
      id: slide.id,
      courseId: slide.courseId,
      courseCode: slide.course?.code ?? "",
      courseTitle: slide.course?.title ?? "",
      title: slide.title,
      week: slide.week,
      fileName: slide.fileName,
      fileType: slide.fileType,
      fileSize: slide.fileSize,
      uploadedAt: slide.createdAt.toLocaleDateString("en-US", {
        month: "short",
        day: "numeric",
        year: "numeric",
      }),
    }));
  } catch (err) {
    console.error("getRecentSlides error:", err);
    return [];
  }
}

/**
 * Uploads a new lecture slide (Course Rep only)
 */
export async function uploadSlide(formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== "COURSE_REP") {
    return {
      success: false,
      error: "Unauthorized: Course Representative login required.",
    };
  }

  const parsedFields = uploadFieldsSchema.safeParse({
    courseId: formData.get("courseId"),
    title: formData.get("title"),
    week: formData.get("week"),
  });

  if (!parsedFields.success) {
    return {
      success: false,
      error:
        parsedFields.error.issues[0]?.message ||
        "Course, slide title, and valid week number (1–16) are required.",
    };
  }

  const { courseId, title, week: weekNumber } = parsedFields.data;
  const file = formData.get("file") as File | null;

  if (!file || file.size === 0) {
    return {
      success: false,
      error: "Please choose a lecture file (.pdf, .ppt, or .pptx) to upload.",
    };
  }

  const course = await db.course.findUnique({
    where: { id: courseId },
  });

  if (!course) {
    return { success: false, error: "Selected course does not exist." };
  }

  const buffer = Buffer.from(await file.arrayBuffer());

  // Server-side file validation (size, extension, MIME type, magic bytes)
  const validation = validateSlideFile(file.name, file.type, file.size, buffer);
  if (!validation.valid) {
    return { success: false, error: validation.error };
  }

  // Format human-readable file size
  const sizeMB = file.size / (1024 * 1024);
  const formattedSize =
    sizeMB >= 1
      ? `${sizeMB.toFixed(1)} MB`
      : `${Math.max(1, Math.round(file.size / 1024))} KB`;

  // Upload to cloud / local storage driver
  let storagePath: string;
  try {
    const uploadResult = await uploadSlideFile({
      buffer,
      fileName: validation.sanitizedFileName,
      fileType: validation.canonicalMimeType,
      courseCode: course.code,
      level: course.level,
      semester: course.semester,
      week: weekNumber,
    });
    storagePath = uploadResult.storagePath;
  } catch (storageError) {
    console.error("Storage upload failure:", storageError);
    return {
      success: false,
      error: "Failed to upload file to cloud storage. Please try again.",
    };
  }

  // Save metadata to PostgreSQL with atomic rollback on error
  try {
    const slide = await db.slide.create({
      data: {
        courseId: course.id,
        title,
        week: weekNumber,
        fileName: validation.sanitizedFileName,
        fileType: validation.detectedType,
        fileSize: formattedSize,
        fileSizeBytes: file.size,
        storagePath,
        uploadedById: session.id,
      },
    });

    revalidatePath("/rep");
    revalidatePath("/student");
    revalidatePath(`/student/courses/${course.id}`);

    return { success: true, slide };
  } catch (dbError) {
    console.error("Database insert error, rolling back storage file:", dbError);
    await deleteSlideFile(storagePath);
    return {
      success: false,
      error:
        "Database error while shelving slide. The storage upload was safely rolled back.",
    };
  }
}

/**
 * Deletes a slide from database and storage (Course Rep only)
 */
export async function deleteSlide(slideId: string) {
  const session = await getSession();
  if (!session || session.role !== "COURSE_REP") {
    return {
      success: false,
      error: "Unauthorized: Course Representative login required.",
    };
  }

  const validId = idSchema.safeParse(slideId);
  if (!validId.success) {
    return { success: false, error: "Invalid slide identifier." };
  }

  try {
    const slide = await db.slide.findUnique({
      where: { id: validId.data },
    });

    if (!slide) {
      return { success: false, error: "Slide not found." };
    }

    // Delete DB record first so a DB failure never orphans a missing storage object
    await db.slide.delete({
      where: { id: validId.data },
    });

    await deleteSlideFile(slide.storagePath);

    revalidatePath("/rep");
    revalidatePath("/student");
    revalidatePath(`/student/courses/${slide.courseId}`);

    return { success: true };
  } catch (error) {
    console.error("Delete slide error:", error);
    return { success: false, error: "Failed to delete slide." };
  }
}

/**
 * Replaces a slide's file with a new upload while preserving metadata (Course Rep only)
 */
export async function replaceSlideFile(slideId: string, formData: FormData) {
  const session = await getSession();
  if (!session || session.role !== "COURSE_REP") {
    return {
      success: false,
      error: "Unauthorized: Course Representative login required.",
    };
  }

  const validId = idSchema.safeParse(slideId);
  if (!validId.success) {
    return { success: false, error: "Invalid slide identifier." };
  }

  const file = formData.get("file") as File | null;
  if (!file || file.size === 0) {
    return { success: false, error: "Please choose a replacement file." };
  }

  const existingSlide = await db.slide.findUnique({
    where: { id: validId.data },
    include: { course: true },
  });

  if (!existingSlide) {
    return { success: false, error: "Slide not found." };
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const validation = validateSlideFile(file.name, file.type, file.size, buffer);
  if (!validation.valid) {
    return { success: false, error: validation.error };
  }

  const sizeMB = file.size / (1024 * 1024);
  const formattedSize =
    sizeMB >= 1
      ? `${sizeMB.toFixed(1)} MB`
      : `${Math.max(1, Math.round(file.size / 1024))} KB`;

  const uploadResult = await uploadSlideFile({
    buffer,
    fileName: validation.sanitizedFileName,
    fileType: validation.canonicalMimeType,
    courseCode: existingSlide.course.code,
    level: existingSlide.course.level,
    semester: existingSlide.course.semester,
    week: existingSlide.week,
  });

  const oldStoragePath = existingSlide.storagePath;

  try {
    await db.slide.update({
      where: { id: validId.data },
      data: {
        fileName: validation.sanitizedFileName,
        fileType: validation.detectedType,
        fileSize: formattedSize,
        fileSizeBytes: file.size,
        storagePath: uploadResult.storagePath,
      },
    });

    await deleteSlideFile(oldStoragePath);

    revalidatePath("/rep");
    revalidatePath(`/student/courses/${existingSlide.courseId}`);

    return { success: true };
  } catch (error) {
    console.error("Replace slide error, rolling back new upload:", error);
    await deleteSlideFile(uploadResult.storagePath);
    return {
      success: false,
      error: "Failed to update slide in database. Upload rolled back.",
    };
  }
}

/**
 * Generates a signed temporary URL for viewing or downloading a slide (public student access)
 */
export async function getSlideSignedUrl(
  slideId: string,
  mode: "view" | "download" = "view",
) {
  const validId = idSchema.safeParse(slideId);
  if (!validId.success) {
    return { success: false, error: "Invalid slide identifier." };
  }

  const safeMode: "view" | "download" = mode === "download" ? "download" : "view";

  const slide = await db.slide.findUnique({
    where: { id: validId.data },
  });

  if (!slide) {
    return { success: false, error: "Slide not found." };
  }

  try {
    const url = await getSignedSlideUrl(
      slide.storagePath,
      slide.fileName,
      safeMode,
    );
    return { success: true, url, fileName: slide.fileName };
  } catch (error) {
    console.error("Signed URL generation error:", error);
    return {
      success: false,
      error: "Could not generate secure slide access link.",
    };
  }
}
