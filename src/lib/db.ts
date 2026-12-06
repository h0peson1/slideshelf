import fs from "fs";
import path from "path";
import bcrypt from "bcryptjs";
import { getSupabaseAdmin, isSupabaseConfigured, assertSupabaseConfigured } from "./supabase";
import { isLocalDemoModeAllowed } from "./env";

export type Role = "STUDENT" | "COURSE_REP";

export type DbUser = {
  id: string;
  name: string;
  email: string;
  passwordHash: string | null;
  role: Role;
  tokenVersion: number;
  createdAt: string;
  updatedAt: string;
};

export type DbCourse = {
  id: string;
  code: string;
  title: string;
  level: number;
  semester: number;
  lecturerName?: string | null;
  lecturerEmail?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type DbSlide = {
  id: string;
  courseId: string;
  title: string;
  week: number;
  fileName: string;
  fileType: string;
  fileSize: string;
  fileSizeBytes: number;
  storagePath: string;
  uploadedById: string;
  createdAt: string;
  updatedAt: string;
};

type DbSchema = {
  users: DbUser[];
  courses: DbCourse[];
  slides: DbSlide[];
};

const globalForDb = globalThis as unknown as { __slideshelf_db?: DbSchema };

function getDbDir(): string {
  if (isLocalDemoModeAllowed() && process.env.SLIDESHELF_LOCAL_STORAGE_DIR) {
    return process.env.SLIDESHELF_LOCAL_STORAGE_DIR;
  }
  return path.join(process.cwd(), "storage");
}

function getDbFile(): string {
  return path.join(getDbDir(), "database.json");
}

function getInitialSchema(): DbSchema {
  const defaultHash = bcrypt.hashSync("password123", 10);
  const now = new Date().toISOString();

  const initialUsers: DbUser[] = [
    {
      id: "usr_rep_1",
      name: "Alex Vance (Course Rep)",
      email: "rep@university.edu",
      passwordHash: defaultHash,
      role: "COURSE_REP",
      tokenVersion: 1,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: "usr_stu_1",
      name: "Sam Jordan",
      email: "student@university.edu",
      passwordHash: defaultHash,
      role: "STUDENT",
      tokenVersion: 1,
      createdAt: now,
      updatedAt: now,
    },
  ];

  const initialCourses: DbCourse[] = [
    { id: "c_cs201", code: "CS 201", title: "Data Structures", level: 200, semester: 1, lecturerName: "Dr. Kwesi Mensah", lecturerEmail: "kmensah@university.edu", createdAt: now, updatedAt: now },
    { id: "c_cs205", code: "CS 205", title: "Database Systems", level: 200, semester: 1, lecturerName: "Prof. Elena Rostova", lecturerEmail: "erostova@university.edu", createdAt: now, updatedAt: now },
    { id: "c_cs214", code: "CS 214", title: "Computer Networks", level: 200, semester: 2, lecturerName: "Dr. Marcus Sterling", lecturerEmail: "msterling@university.edu", createdAt: now, updatedAt: now },
    { id: "c_cs101", code: "CS 101", title: "Introduction to Computing", level: 100, semester: 1, lecturerName: "Dr. Sarah Adams", lecturerEmail: "sadams@university.edu", createdAt: now, updatedAt: now },
    { id: "c_cs110", code: "CS 110", title: "Programming Fundamentals", level: 100, semester: 2, lecturerName: "Dr. Michael Chen", lecturerEmail: "mchen@university.edu", createdAt: now, updatedAt: now },
    { id: "c_cs301", code: "CS 301", title: "Operating Systems", level: 300, semester: 1, lecturerName: "Prof. Arthur Pendelton", lecturerEmail: "apendelton@university.edu", createdAt: now, updatedAt: now },
    { id: "c_cs320", code: "CS 320", title: "Software Engineering", level: 300, semester: 2, lecturerName: "Dr. Rachel Osei", lecturerEmail: "rosei@university.edu", createdAt: now, updatedAt: now },
    { id: "c_cs410", code: "CS 410", title: "Distributed Systems", level: 400, semester: 1, lecturerName: "Prof. David Thorne", lecturerEmail: "dthorne@university.edu", createdAt: now, updatedAt: now },
  ];

  const initialSlides: DbSlide[] = [
    {
      id: "s1",
      courseId: "c_cs201",
      title: "Arrays & Linked Lists",
      week: 1,
      fileName: "week-01-arrays.pdf",
      fileType: "PDF",
      fileSize: "2.4 MB",
      fileSizeBytes: 2400000,
      storagePath: "slides/level-200/semester-1/cs-201/week-01/week-01-arrays.pdf",
      uploadedById: "usr_rep_1",
      createdAt: "2026-09-02T10:00:00.000Z",
      updatedAt: "2026-09-02T10:00:00.000Z",
    },
    {
      id: "s2",
      courseId: "c_cs201",
      title: "Stacks and Queues",
      week: 2,
      fileName: "week-02-stacks.pptx",
      fileType: "PPTX",
      fileSize: "4.1 MB",
      fileSizeBytes: 4100000,
      storagePath: "slides/level-200/semester-1/cs-201/week-02/week-02-stacks.pptx",
      uploadedById: "usr_rep_1",
      createdAt: "2026-09-09T10:00:00.000Z",
      updatedAt: "2026-09-09T10:00:00.000Z",
    },
    {
      id: "s3",
      courseId: "c_cs201",
      title: "Trees & Binary Search",
      week: 3,
      fileName: "week-03-trees.pdf",
      fileType: "PDF",
      fileSize: "3.0 MB",
      fileSizeBytes: 3000000,
      storagePath: "slides/level-200/semester-1/cs-201/week-03/week-03-trees.pdf",
      uploadedById: "usr_rep_1",
      createdAt: "2026-09-16T10:00:00.000Z",
      updatedAt: "2026-09-16T10:00:00.000Z",
    },
    {
      id: "s4",
      courseId: "c_cs201",
      title: "Hash Tables",
      week: 4,
      fileName: "week-04-hashing.pdf",
      fileType: "PDF",
      fileSize: "1.8 MB",
      fileSizeBytes: 1800000,
      storagePath: "slides/level-200/semester-1/cs-201/week-04/week-04-hashing.pdf",
      uploadedById: "usr_rep_1",
      createdAt: "2026-09-23T10:00:00.000Z",
      updatedAt: "2026-09-23T10:00:00.000Z",
    },
    {
      id: "s5",
      courseId: "c_cs201",
      title: "Graph Traversal",
      week: 5,
      fileName: "week-05-graphs.pptx",
      fileType: "PPTX",
      fileSize: "5.2 MB",
      fileSizeBytes: 5200000,
      storagePath: "slides/level-200/semester-1/cs-201/week-05/week-05-graphs.pptx",
      uploadedById: "usr_rep_1",
      createdAt: "2026-09-30T10:00:00.000Z",
      updatedAt: "2026-09-30T10:00:00.000Z",
    },
    {
      id: "s6",
      courseId: "c_cs205",
      title: "Relational Model",
      week: 1,
      fileName: "week-01-relational.pdf",
      fileType: "PDF",
      fileSize: "2.1 MB",
      fileSizeBytes: 2100000,
      storagePath: "slides/level-200/semester-1/cs-205/week-01/week-01-relational.pdf",
      uploadedById: "usr_rep_1",
      createdAt: "2026-09-03T10:00:00.000Z",
      updatedAt: "2026-09-03T10:00:00.000Z",
    },
    {
      id: "s7",
      courseId: "c_cs205",
      title: "SQL Queries",
      week: 2,
      fileName: "week-02-sql.pdf",
      fileType: "PDF",
      fileSize: "2.7 MB",
      fileSizeBytes: 2700000,
      storagePath: "slides/level-200/semester-1/cs-205/week-02/week-02-sql.pdf",
      uploadedById: "usr_rep_1",
      createdAt: "2026-09-10T10:00:00.000Z",
      updatedAt: "2026-09-10T10:00:00.000Z",
    },
  ];

  return {
    users: initialUsers,
    courses: initialCourses,
    slides: initialSlides,
  };
}

function ensureDbFile(): DbSchema {
  if (!isLocalDemoModeAllowed()) {
    assertSupabaseConfigured();
    throw new Error(
      "Server configuration error: Local fallback database is disabled outside explicit local development mode.",
    );
  }

  // 1. In-memory singleton hit
  if (globalForDb.__slideshelf_db) {
    return globalForDb.__slideshelf_db;
  }

  const dbDir = getDbDir();
  const dbFile = getDbFile();

  // 2. Best-effort read from disk
  try {
    if (fs.existsSync(/*turbopackIgnore: true*/ dbFile)) {
      const data = fs.readFileSync(/*turbopackIgnore: true*/ dbFile, "utf-8");
      const parsed = JSON.parse(data);
      if (parsed && Array.isArray(parsed.courses) && Array.isArray(parsed.slides)) {
        globalForDb.__slideshelf_db = parsed;
        return parsed;
      }
    }
  } catch {
    // Disk read failed, continue to fallback
  }

  // 3. Initialize fresh local dev schema
  const initialSchema = getInitialSchema();
  globalForDb.__slideshelf_db = initialSchema;

  // 4. Write to local disk
  try {
    if (!fs.existsSync(/*turbopackIgnore: true*/ dbDir)) {
      fs.mkdirSync(/*turbopackIgnore: true*/ dbDir, { recursive: true });
    }
    fs.writeFileSync(/*turbopackIgnore: true*/ dbFile, JSON.stringify(initialSchema, null, 2), "utf-8");
  } catch {
    // Local disk write failure is harmless
  }

  return initialSchema;
}

function saveDb(schema: DbSchema) {
  if (!isLocalDemoModeAllowed()) {
    throw new Error(
      "Server configuration error: Local fallback database is disabled.",
    );
  }
  globalForDb.__slideshelf_db = schema;
  try {
    const dbDir = getDbDir();
    const dbFile = getDbFile();
    if (!fs.existsSync(/*turbopackIgnore: true*/ dbDir)) {
      fs.mkdirSync(/*turbopackIgnore: true*/ dbDir, { recursive: true });
    }
    fs.writeFileSync(/*turbopackIgnore: true*/ dbFile, JSON.stringify(schema, null, 2), "utf-8");
  } catch {
    // Safe fallback in memory
  }
}

export const db = {
  user: {
    async findUnique(args: { where: { email?: string; id?: string } }): Promise<DbUser | null> {
      if (isSupabaseConfigured()) {
        const supabase = getSupabaseAdmin()!;
        let query = supabase.from("users").select("*");
        if (args.where.email) {
          query = query.ilike("email", args.where.email.trim());
        } else if (args.where.id) {
          query = query.eq("id", args.where.id);
        }
        const { data, error } = await query.maybeSingle();
        if (error) {
          throw new Error(`Supabase user query failed: ${error.message}`);
        }
        if (!data) {
          return null;
        }
        return {
          id: data.id,
          name: data.name,
          email: data.email,
          passwordHash: data.password_hash,
          role: data.role as Role,
          tokenVersion: typeof data.token_version === "number" ? data.token_version : 1,
          createdAt: data.created_at,
          updatedAt: data.updated_at,
        };
      }

      const data = ensureDbFile();
      const found =
        data.users.find(
          (u) =>
            (args.where.email && u.email.toLowerCase() === args.where.email.toLowerCase()) ||
            (args.where.id && u.id === args.where.id),
        ) ?? null;
      return found ? { ...found, tokenVersion: found.tokenVersion ?? 1 } : null;
    },

    async create(args: {
      data: { id?: string; name: string; email: string; passwordHash?: string | null; role: Role };
    }): Promise<DbUser> {
      if (isSupabaseConfigured()) {
        const supabase = getSupabaseAdmin()!;
        const insertPayload: Record<string, string | null> = {
          name: args.data.name,
          email: args.data.email.toLowerCase(),
          password_hash: args.data.passwordHash ?? null,
          role: args.data.role,
        };
        if (args.data.id) {
          insertPayload.id = args.data.id;
        }
        const { data, error } = await supabase
          .from("users")
          .insert(insertPayload)
          .select()
          .single();

        if (error || !data) {
          throw new Error(`Supabase user insert failed: ${error?.message ?? "No data returned"}`);
        }
        return {
          id: data.id,
          name: data.name,
          email: data.email,
          passwordHash: data.password_hash,
          role: data.role as Role,
          tokenVersion: typeof data.token_version === "number" ? data.token_version : 1,
          createdAt: data.created_at,
          updatedAt: data.updated_at,
        };
      }

      const data = ensureDbFile();
      const now = new Date().toISOString();
      const newUser: DbUser = {
        id: args.data.id || `usr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        name: args.data.name,
        email: args.data.email,
        passwordHash: args.data.passwordHash ?? null,
        role: args.data.role,
        tokenVersion: 1,
        createdAt: now,
        updatedAt: now,
      };
      data.users.push(newUser);
      saveDb(data);
      return newUser;
    },

    async incrementTokenVersion(userId: string): Promise<number> {
      if (isSupabaseConfigured()) {
        const supabase = getSupabaseAdmin()!;
        const current = await this.findUnique({ where: { id: userId } });
        if (!current) return 1;
        const nextVersion = (current.tokenVersion ?? 1) + 1;
        const { error } = await supabase
          .from("users")
          .update({ token_version: nextVersion })
          .eq("id", userId);
        if (error) {
          // Graceful warning if token_version migration is not yet applied
          console.warn("Could not increment token_version:", error.message);
          return current.tokenVersion ?? 1;
        }
        return nextVersion;
      }

      const data = ensureDbFile();
      const user = data.users.find((u) => u.id === userId);
      if (!user) return 1;
      user.tokenVersion = (user.tokenVersion ?? 1) + 1;
      user.updatedAt = new Date().toISOString();
      saveDb(data);
      return user.tokenVersion;
    },

    async updateRole(userId: string, role: Role): Promise<DbUser> {
      if (isSupabaseConfigured()) {
        const supabase = getSupabaseAdmin()!;
        const current = await this.findUnique({ where: { id: userId } });
        if (!current) {
          throw new Error("User not found");
        }
        const nextVersion = (current.tokenVersion ?? 1) + 1;
        const { data, error } = await supabase
          .from("users")
          .update({ role, token_version: nextVersion })
          .eq("id", userId)
          .select()
          .single();

        if (error || !data) {
          throw new Error(`Supabase user role update failed: ${error?.message ?? "No data"}`);
        }

        // Keep Supabase Auth app_metadata consistent if the auth user exists
        try {
          await supabase.auth.admin.updateUserById(userId, {
            app_metadata: { role },
          });
        } catch {
          // Non-fatal if user ID is a legacy usr_* ID rather than an auth.users UUID
        }

        return {
          id: data.id,
          name: data.name,
          email: data.email,
          passwordHash: data.password_hash,
          role: data.role as Role,
          tokenVersion: typeof data.token_version === "number" ? data.token_version : nextVersion,
          createdAt: data.created_at,
          updatedAt: data.updated_at,
        };
      }

      const data = ensureDbFile();
      const user = data.users.find((u) => u.id === userId);
      if (!user) throw new Error("User not found");
      user.role = role;
      user.tokenVersion = (user.tokenVersion ?? 1) + 1;
      user.updatedAt = new Date().toISOString();
      saveDb(data);
      return user;
    },
  },

  course: {
    async findMany(args?: {
      where?: { level?: number; semester?: number };
      orderBy?: { code?: "asc" | "desc" };
      include?: { _count?: { select?: { slides?: boolean } } };
    }) {
      if (isSupabaseConfigured()) {
        const supabase = getSupabaseAdmin()!;
        let query = supabase.from("courses").select("*, slides(count)");
        if (args?.where?.level !== undefined) {
          query = query.eq("level", args.where.level);
        }
        if (args?.where?.semester !== undefined) {
          query = query.eq("semester", args.where.semester);
        }
        query = query.order("code", { ascending: args?.orderBy?.code !== "desc" });

        const { data, error } = await query;
        if (error) {
          throw new Error(`Supabase course query failed: ${error.message}`);
        }
        return (data ?? []).map((c: {
          id: string;
          code: string;
          title: string;
          level: number;
          semester: number;
          lecturer_name?: string | null;
          lecturer_email?: string | null;
          created_at: string;
          updated_at: string;
          slides?: Array<{ count?: number }>;
        }) => ({
          id: c.id,
          code: c.code,
          title: c.title,
          level: c.level,
          semester: c.semester,
          lecturerName: c.lecturer_name ?? null,
          lecturerEmail: c.lecturer_email ?? null,
          createdAt: c.created_at,
          updatedAt: c.updated_at,
          _count: {
            slides: c.slides?.[0]?.count ?? 0,
          },
        }));
      }

      const data = ensureDbFile();
      let list = [...data.courses];

      if (args?.where) {
        if (args.where.level !== undefined) {
          list = list.filter((c) => c.level === args.where!.level);
        }
        if (args.where.semester !== undefined) {
          list = list.filter((c) => c.semester === args.where!.semester);
        }
      }

      list.sort((a, b) => a.code.localeCompare(b.code));

      return list.map((c) => ({
        ...c,
        _count: {
          slides: data.slides.filter((s) => s.courseId === c.id).length,
        },
      }));
    },

    async findUnique(args: {
      where: { id?: string; code?: string };
      include?: { _count?: { select?: { slides?: boolean } } };
    }) {
      if (isSupabaseConfigured()) {
        const supabase = getSupabaseAdmin()!;
        let query = supabase.from("courses").select("*, slides(count)");
        if (args.where.id) {
          query = query.eq("id", args.where.id);
        } else if (args.where.code) {
          query = query.ilike("code", args.where.code.trim());
        }
        const { data, error } = await query.maybeSingle();
        if (error) {
          throw new Error(`Supabase course findUnique failed: ${error.message}`);
        }
        if (!data) {
          return null;
        }
        return {
          id: data.id,
          code: data.code,
          title: data.title,
          level: data.level,
          semester: data.semester,
          lecturerName: data.lecturer_name ?? null,
          lecturerEmail: data.lecturer_email ?? null,
          createdAt: data.created_at,
          updatedAt: data.updated_at,
          _count: {
            slides: data.slides?.[0]?.count ?? 0,
          },
        };
      }

      const data = ensureDbFile();
      const course =
        data.courses.find(
          (c) =>
            (args.where.id && c.id === args.where.id) ||
            (args.where.code && c.code.toLowerCase() === args.where.code.toLowerCase()),
        ) ?? null;

      if (!course) return null;

      return {
        ...course,
        _count: {
          slides: data.slides.filter((s) => s.courseId === course.id).length,
        },
      };
    },

    async create(args: {
      data: {
        code: string;
        title: string;
        level: number;
        semester: number;
        lecturerName?: string | null;
        lecturerEmail?: string | null;
      };
    }) {
      if (isSupabaseConfigured()) {
        const supabase = getSupabaseAdmin()!;
        const { data, error } = await supabase
          .from("courses")
          .insert({
            code: args.data.code.trim().toUpperCase(),
            title: args.data.title.trim(),
            level: args.data.level,
            semester: args.data.semester,
            lecturer_name: args.data.lecturerName?.trim() || null,
            lecturer_email: args.data.lecturerEmail?.trim() || null,
          })
          .select()
          .single();

        if (error || !data) {
          throw new Error(`Supabase course create failed: ${error?.message ?? "No data returned"}`);
        }
        return {
          id: data.id,
          code: data.code,
          title: data.title,
          level: data.level,
          semester: data.semester,
          lecturerName: data.lecturer_name ?? null,
          lecturerEmail: data.lecturer_email ?? null,
          createdAt: data.created_at,
          updatedAt: data.updated_at,
        };
      }

      const data = ensureDbFile();
      const now = new Date().toISOString();
      const newCourse: DbCourse = {
        id: `c_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        code: args.data.code.trim().toUpperCase(),
        title: args.data.title.trim(),
        level: args.data.level,
        semester: args.data.semester,
        lecturerName: args.data.lecturerName?.trim() || null,
        lecturerEmail: args.data.lecturerEmail?.trim() || null,
        createdAt: now,
        updatedAt: now,
      };
      data.courses.push(newCourse);
      saveDb(data);
      return newCourse;
    },

    async update(args: {
      where: { id: string };
      data: {
        code?: string;
        title?: string;
        level?: number;
        semester?: number;
        lecturerName?: string | null;
        lecturerEmail?: string | null;
      };
    }) {
      if (isSupabaseConfigured()) {
        const supabase = getSupabaseAdmin()!;
        const updatePayload: Record<string, string | number | null> = {};
        if (args.data.code !== undefined) updatePayload.code = args.data.code.trim().toUpperCase();
        if (args.data.title !== undefined) updatePayload.title = args.data.title.trim();
        if (args.data.level !== undefined) updatePayload.level = args.data.level;
        if (args.data.semester !== undefined) updatePayload.semester = args.data.semester;
        if (args.data.lecturerName !== undefined) updatePayload.lecturer_name = args.data.lecturerName?.trim() || null;
        if (args.data.lecturerEmail !== undefined) updatePayload.lecturer_email = args.data.lecturerEmail?.trim() || null;

        const { data, error } = await supabase
          .from("courses")
          .update(updatePayload)
          .eq("id", args.where.id)
          .select()
          .single();

        if (error || !data) {
          throw new Error(`Supabase course update failed: ${error?.message ?? "Course not found"}`);
        }
        return {
          id: data.id,
          code: data.code,
          title: data.title,
          level: data.level,
          semester: data.semester,
          lecturerName: data.lecturer_name ?? null,
          lecturerEmail: data.lecturer_email ?? null,
          createdAt: data.created_at,
          updatedAt: data.updated_at,
        };
      }

      const data = ensureDbFile();
      const course = data.courses.find((c) => c.id === args.where.id);
      if (!course) throw new Error("Course not found");

      if (args.data.code !== undefined) course.code = args.data.code.trim().toUpperCase();
      if (args.data.title !== undefined) course.title = args.data.title.trim();
      if (args.data.level !== undefined) course.level = args.data.level;
      if (args.data.semester !== undefined) course.semester = args.data.semester;
      if (args.data.lecturerName !== undefined) course.lecturerName = args.data.lecturerName?.trim() || null;
      if (args.data.lecturerEmail !== undefined) course.lecturerEmail = args.data.lecturerEmail?.trim() || null;
      course.updatedAt = new Date().toISOString();

      saveDb(data);
      return course;
    },

    async delete(args: { where: { id: string } }) {
      if (isSupabaseConfigured()) {
        const supabase = getSupabaseAdmin()!;
        const { error } = await supabase.from("courses").delete().eq("id", args.where.id);
        if (error) {
          throw new Error(`Supabase course delete failed: ${error.message}`);
        }
        return { id: args.where.id };
      }

      const data = ensureDbFile();
      data.courses = data.courses.filter((c) => c.id !== args.where.id);
      data.slides = data.slides.filter((s) => s.courseId !== args.where.id);
      saveDb(data);
      return { id: args.where.id };
    },
  },

  slide: {
    async findMany(args?: {
      where?: { courseId?: string };
      take?: number;
      orderBy?: { week?: "asc" | "desc"; createdAt?: "asc" | "desc" };
      include?: { course?: { select?: { code?: boolean; title?: boolean } } };
    }) {
      if (isSupabaseConfigured()) {
        const supabase = getSupabaseAdmin()!;
        let query = supabase.from("slides").select("*, courses(code, title)");
        if (args?.where?.courseId) {
          query = query.eq("course_id", args.where.courseId);
        }
        if (args?.orderBy?.week) {
          query = query.order("week", { ascending: args.orderBy.week === "asc" });
        } else {
          query = query.order("created_at", { ascending: false });
        }
        if (args?.take) {
          query = query.limit(args.take);
        }

        const { data, error } = await query;
        if (error) {
          throw new Error(`Supabase slide query failed: ${error.message}`);
        }
        return (data ?? []).map((s: {
          id: string;
          course_id: string;
          title: string;
          week: number;
          file_name: string;
          file_type: string;
          file_size: string;
          file_size_bytes: number;
          storage_path: string;
          uploaded_by_id: string;
          created_at: string;
          updated_at: string;
          courses?: { code?: string; title?: string } | null;
        }) => ({
          id: s.id,
          courseId: s.course_id,
          title: s.title,
          week: s.week,
          fileName: s.file_name,
          fileType: s.file_type,
          fileSize: s.file_size,
          fileSizeBytes: s.file_size_bytes,
          storagePath: s.storage_path,
          uploadedById: s.uploaded_by_id,
          createdAt: new Date(s.created_at),
          updatedAt: new Date(s.updated_at),
          course: {
            code: s.courses?.code ?? "",
            title: s.courses?.title ?? "",
          },
        }));
      }

      const data = ensureDbFile();
      let list = [...data.slides];

      if (args?.where?.courseId) {
        list = list.filter((s) => s.courseId === args.where!.courseId);
      }

      if (args?.orderBy?.week) {
        list.sort((a, b) => (args.orderBy!.week === "desc" ? b.week - a.week : a.week - b.week));
      } else if (args?.orderBy?.createdAt) {
        list.sort((a, b) =>
          args.orderBy!.createdAt === "desc"
            ? new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
            : new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
        );
      }

      if (args?.take) {
        list = list.slice(0, args.take);
      }

      return list.map((s) => {
        const course = data.courses.find((c) => c.id === s.courseId);
        return {
          ...s,
          createdAt: new Date(s.createdAt),
          updatedAt: new Date(s.updatedAt),
          course: {
            code: course?.code ?? "",
            title: course?.title ?? "",
          },
        };
      });
    },

    async findUnique(args: { where: { id: string }; include?: { course?: boolean } }) {
      if (isSupabaseConfigured()) {
        const supabase = getSupabaseAdmin()!;
        const { data, error } = await supabase
          .from("slides")
          .select("*, courses(*)")
          .eq("id", args.where.id)
          .maybeSingle();

        if (error) {
          throw new Error(`Supabase slide findUnique failed: ${error.message}`);
        }
        if (!data) {
          return null;
        }
        return {
          id: data.id,
          courseId: data.course_id,
          title: data.title,
          week: data.week,
          fileName: data.file_name,
          fileType: data.file_type,
          fileSize: data.file_size,
          fileSizeBytes: data.file_size_bytes,
          storagePath: data.storage_path,
          uploadedById: data.uploaded_by_id,
          createdAt: new Date(data.created_at),
          updatedAt: new Date(data.updated_at),
          course: data.courses
            ? {
                id: data.courses.id,
                code: data.courses.code,
                title: data.courses.title,
                level: data.courses.level,
                semester: data.courses.semester,
                createdAt: data.courses.created_at,
                updatedAt: data.courses.updated_at,
              }
            : { id: data.course_id, code: "", title: "", level: 200, semester: 1, createdAt: "", updatedAt: "" },
        };
      }

      const data = ensureDbFile();
      const slide = data.slides.find((s) => s.id === args.where.id) ?? null;
      if (!slide) return null;

      const course = data.courses.find((c) => c.id === slide.courseId);
      return {
        ...slide,
        createdAt: new Date(slide.createdAt),
        updatedAt: new Date(slide.updatedAt),
        course: course ?? { id: slide.courseId, code: "", title: "", level: 200, semester: 1, createdAt: "", updatedAt: "" },
      };
    },

    async findFirst(args?: { where?: { courseId?: string; week?: number; title?: string } }) {
      if (isSupabaseConfigured()) {
        const supabase = getSupabaseAdmin()!;
        let query = supabase.from("slides").select("*").limit(1);
        if (args?.where?.courseId) query = query.eq("course_id", args.where.courseId);
        if (args?.where?.week) query = query.eq("week", args.where.week);
        if (args?.where?.title) query = query.ilike("title", args.where.title);

        const { data, error } = await query.maybeSingle();
        if (error) {
          throw new Error(`Supabase findFirst error: ${error.message}`);
        }
        if (!data) {
          return null;
        }
        return {
          id: data.id,
          courseId: data.course_id,
          title: data.title,
          week: data.week,
          fileName: data.file_name,
          fileType: data.file_type,
          fileSize: data.file_size,
          fileSizeBytes: data.file_size_bytes,
          storagePath: data.storage_path,
          uploadedById: data.uploaded_by_id,
          createdAt: new Date(data.created_at),
          updatedAt: new Date(data.updated_at),
        };
      }

      const data = ensureDbFile();
      const slide =
        data.slides.find(
          (s) =>
            (!args?.where?.courseId || s.courseId === args.where.courseId) &&
            (!args?.where?.week || s.week === args.where.week) &&
            (!args?.where?.title || s.title.toLowerCase() === args.where.title.toLowerCase()),
        ) ?? null;

      if (!slide) return null;
      return {
        ...slide,
        createdAt: new Date(slide.createdAt),
        updatedAt: new Date(slide.updatedAt),
      };
    },

    async create(args: {
      data: {
        courseId: string;
        title: string;
        week: number;
        fileName: string;
        fileType: string;
        fileSize: string;
        fileSizeBytes: number;
        storagePath: string;
        uploadedById: string;
      };
    }) {
      if (isSupabaseConfigured()) {
        const supabase = getSupabaseAdmin()!;
        const { data, error } = await supabase
          .from("slides")
          .insert({
            course_id: args.data.courseId,
            title: args.data.title,
            week: args.data.week,
            file_name: args.data.fileName,
            file_type: args.data.fileType,
            file_size: args.data.fileSize,
            file_size_bytes: args.data.fileSizeBytes,
            storage_path: args.data.storagePath,
            uploaded_by_id: args.data.uploadedById,
          })
          .select()
          .single();

        if (error || !data) {
          throw new Error(`Supabase slide insert failed: ${error?.message ?? "No data returned"}`);
        }
        return {
          id: data.id,
          courseId: data.course_id,
          title: data.title,
          week: data.week,
          fileName: data.file_name,
          fileType: data.file_type,
          fileSize: data.file_size,
          fileSizeBytes: data.file_size_bytes,
          storagePath: data.storage_path,
          uploadedById: data.uploaded_by_id,
          createdAt: new Date(data.created_at),
          updatedAt: new Date(data.updated_at),
        };
      }

      const data = ensureDbFile();
      const now = new Date().toISOString();
      const newSlide: DbSlide = {
        id: `s_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        ...args.data,
        createdAt: now,
        updatedAt: now,
      };
      data.slides.push(newSlide);
      saveDb(data);
      return {
        ...newSlide,
        createdAt: new Date(newSlide.createdAt),
        updatedAt: new Date(newSlide.updatedAt),
      };
    },

    async update(args: { where: { id: string }; data: Partial<DbSlide> }) {
      if (isSupabaseConfigured()) {
        const supabase = getSupabaseAdmin()!;
        const updatePayload: Record<string, string | number> = {};
        if (args.data.fileName) updatePayload.file_name = args.data.fileName;
        if (args.data.fileType) updatePayload.file_type = args.data.fileType;
        if (args.data.fileSize) updatePayload.file_size = args.data.fileSize;
        if (args.data.fileSizeBytes) updatePayload.file_size_bytes = args.data.fileSizeBytes;
        if (args.data.storagePath) updatePayload.storage_path = args.data.storagePath;

        const { data, error } = await supabase
          .from("slides")
          .update(updatePayload)
          .eq("id", args.where.id)
          .select()
          .single();

        if (error || !data) {
          throw new Error(`Supabase slide update error: ${error?.message ?? "Slide not found"}`);
        }
        return {
          id: data.id,
          courseId: data.course_id,
          title: data.title,
          week: data.week,
          fileName: data.file_name,
          fileType: data.file_type,
          fileSize: data.file_size,
          fileSizeBytes: data.file_size_bytes,
          storagePath: data.storage_path,
          uploadedById: data.uploaded_by_id,
          createdAt: new Date(data.created_at),
          updatedAt: new Date(data.updated_at),
        };
      }

      const data = ensureDbFile();
      const index = data.slides.findIndex((s) => s.id === args.where.id);
      if (index === -1) throw new Error("Slide not found");

      data.slides[index] = {
        ...data.slides[index],
        ...args.data,
        updatedAt: new Date().toISOString(),
      };
      saveDb(data);
      return {
        ...data.slides[index],
        createdAt: new Date(data.slides[index].createdAt),
        updatedAt: new Date(data.slides[index].updatedAt),
      };
    },

    async delete(args: { where: { id: string } }) {
      if (isSupabaseConfigured()) {
        const supabase = getSupabaseAdmin()!;
        const { error } = await supabase.from("slides").delete().eq("id", args.where.id);
        if (error) {
          throw new Error(`Supabase slide delete error: ${error.message}`);
        }
        return { id: args.where.id };
      }

      const data = ensureDbFile();
      data.slides = data.slides.filter((s) => s.id !== args.where.id);
      saveDb(data);
      return { id: args.where.id };
    },
  },
};
