"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { getSession } from "@/lib/auth";
import { deleteSlideFile } from "@/lib/storage";

export type CourseWithCount = {
  id: string;
  code: string;
  title: string;
  level: number;
  semester: number;
  lecturerName?: string | null;
  lecturerEmail?: string | null;
  slideCount: number;
};

const VALID_LEVELS = [100, 200, 300, 400] as const;

const courseCreateSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2, "Course code must be at least 2 characters.")
    .max(24, "Course code must be at most 24 characters.")
    .regex(
      /^[A-Za-z0-9 _-]+$/,
      "Course code may only contain letters, numbers, spaces, hyphens, and underscores.",
    ),
  title: z
    .string()
    .trim()
    .min(2, "Course title must be at least 2 characters.")
    .max(160, "Course title must be at most 160 characters."),
  level: z.coerce
    .number()
    .int()
    .refine(
      (n): n is (typeof VALID_LEVELS)[number] =>
        (VALID_LEVELS as readonly number[]).includes(n),
      "Level must be 100, 200, 300, or 400.",
    ),
  semester: z.coerce
    .number()
    .int()
    .refine((n) => n === 1 || n === 2, "Semester must be 1 or 2."),
  lecturerName: z
    .string()
    .trim()
    .max(120, "Lecturer name must be at most 120 characters.")
    .optional(),
  lecturerEmail: z
    .string()
    .trim()
    .max(254, "Lecturer email is too long.")
    .refine(
      (val) => val === "" || z.string().email().safeParse(val).success,
      "Please enter a valid lecturer email address.",
    )
    .optional(),
});

const courseUpdateSchema = courseCreateSchema.partial();

const idSchema = z.string().trim().min(1).max(128);

/**
 * Retrieves courses filtered by level and semester with slide counts
 */
export async function getCourses(
  level?: number,
  semester?: number,
): Promise<CourseWithCount[]> {
  try {
    const whereClause: { level?: number; semester?: number } = {};
    if (level !== undefined && (VALID_LEVELS as readonly number[]).includes(level)) {
      whereClause.level = level;
    }
    if (semester !== undefined && (semester === 1 || semester === 2)) {
      whereClause.semester = semester;
    }

    const courses = await db.course.findMany({
      where: whereClause,
      orderBy: { code: "asc" },
      include: {
        _count: {
          select: { slides: true },
        },
      },
    });

    return courses.map((course) => ({
      id: course.id,
      code: course.code,
      title: course.title,
      level: course.level,
      semester: course.semester,
      lecturerName: course.lecturerName ?? null,
      lecturerEmail: course.lecturerEmail ?? null,
      slideCount: course._count.slides,
    }));
  } catch (err) {
    console.error("getCourses error:", err);
    return [];
  }
}

/**
 * Retrieves a single course by its unique ID
 */
export async function getCourseById(
  courseId: string,
): Promise<CourseWithCount | null> {
  const validId = idSchema.safeParse(courseId);
  if (!validId.success) return null;

  try {
    const course = await db.course.findUnique({
      where: { id: validId.data },
      include: {
        _count: {
          select: { slides: true },
        },
      },
    });

    if (!course) return null;

    return {
      id: course.id,
      code: course.code,
      title: course.title,
      level: course.level,
      semester: course.semester,
      lecturerName: course.lecturerName ?? null,
      lecturerEmail: course.lecturerEmail ?? null,
      slideCount: course._count.slides,
    };
  } catch (err) {
    console.error("getCourseById error:", err);
    return null;
  }
}

/**
 * Adds a new course (Course Rep only)
 */
export async function addCourse(data: {
  code: string;
  title: string;
  level: number;
  semester: number;
  lecturerName?: string;
  lecturerEmail?: string;
}) {
  const session = await getSession();
  if (!session || session.role !== "COURSE_REP") {
    return {
      success: false,
      error: "Unauthorized: Course Representative login required.",
    };
  }

  const parsed = courseCreateSchema.safeParse(data);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message || "Invalid course input.",
    };
  }

  const code = parsed.data.code.toUpperCase();
  const title = parsed.data.title;

  try {
    const existing = await db.course.findUnique({
      where: { code },
    });

    if (existing) {
      return { success: false, error: `Course code '${code}' already exists.` };
    }

    const course = await db.course.create({
      data: {
        code,
        title,
        level: parsed.data.level,
        semester: parsed.data.semester,
        lecturerName: parsed.data.lecturerName || null,
        lecturerEmail: parsed.data.lecturerEmail || null,
      },
    });

    revalidatePath("/rep");
    revalidatePath("/rep/courses");
    revalidatePath("/student");

    return { success: true, course };
  } catch (error) {
    console.error("Add course error:", error);
    return { success: false, error: "Failed to add course to database." };
  }
}

/**
 * Updates course details and lecturer contact info (Course Rep only)
 */
export async function updateCourse(
  courseId: string,
  data: {
    code?: string;
    title?: string;
    level?: number;
    semester?: number;
    lecturerName?: string;
    lecturerEmail?: string;
  },
) {
  const session = await getSession();
  if (!session || session.role !== "COURSE_REP") {
    return {
      success: false,
      error: "Unauthorized: Course Representative login required.",
    };
  }

  const validId = idSchema.safeParse(courseId);
  if (!validId.success) {
    return { success: false, error: "Invalid course identifier." };
  }

  const parsed = courseUpdateSchema.safeParse(data);
  if (!parsed.success) {
    return {
      success: false,
      error: parsed.error.issues[0]?.message || "Invalid course update input.",
    };
  }

  try {
    const existing = await db.course.findUnique({
      where: { id: validId.data },
    });

    if (!existing) {
      return { success: false, error: "Course not found." };
    }

    const normalizedCode = parsed.data.code?.toUpperCase();
    if (normalizedCode && normalizedCode !== existing.code.toUpperCase()) {
      const conflict = await db.course.findUnique({
        where: { code: normalizedCode },
      });
      if (conflict && conflict.id !== validId.data) {
        return {
          success: false,
          error: `Course code '${normalizedCode}' is already in use.`,
        };
      }
    }

    const updated = await db.course.update({
      where: { id: validId.data },
      data: {
        code: normalizedCode,
        title: parsed.data.title,
        level: parsed.data.level,
        semester: parsed.data.semester,
        lecturerName:
          parsed.data.lecturerName !== undefined
            ? parsed.data.lecturerName || null
            : undefined,
        lecturerEmail:
          parsed.data.lecturerEmail !== undefined
            ? parsed.data.lecturerEmail || null
            : undefined,
      },
    });

    revalidatePath("/rep");
    revalidatePath("/rep/courses");
    revalidatePath("/student");
    revalidatePath(`/student/courses/${validId.data}`);

    return { success: true, course: updated };
  } catch (error) {
    console.error("Update course error:", error);
    return { success: false, error: "Failed to update course details." };
  }
}

/**
 * Removes a course, cascaded slides, and associated storage files (Course Rep only)
 */
export async function deleteCourse(courseId: string) {
  const session = await getSession();
  if (!session || session.role !== "COURSE_REP") {
    return {
      success: false,
      error: "Unauthorized: Course Representative login required.",
    };
  }

  const validId = idSchema.safeParse(courseId);
  if (!validId.success) {
    return { success: false, error: "Invalid course identifier." };
  }

  try {
    const existing = await db.course.findUnique({
      where: { id: validId.data },
    });
    if (!existing) {
      return { success: false, error: "Course not found." };
    }

    const courseSlides = await db.slide.findMany({
      where: { courseId: validId.data },
    });

    await db.course.delete({
      where: { id: validId.data },
    });

    await Promise.allSettled(
      courseSlides.map((slide) => deleteSlideFile(slide.storagePath)),
    );

    revalidatePath("/rep");
    revalidatePath("/rep/courses");
    revalidatePath("/student");

    return { success: true };
  } catch (error) {
    console.error("Delete course error:", error);
    return { success: false, error: "Failed to delete course." };
  }
}
