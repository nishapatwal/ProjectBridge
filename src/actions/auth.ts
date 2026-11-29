"use server";

import { z } from "zod";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { isUserRole, type UserRole } from "@/types";
import { getAuthMode } from "@/lib/auth-config";

const signUpSchema = z.object({
  email: z.string().email("Please provide a valid email address."),
  password: z.string().min(8, "Password must be at least 8 characters long."),
  full_name: z.string().min(2, "Full name must be at least 2 characters."),
  role: z.enum(["client", "student"], {
    errorMap: () => ({
      message:
        "Self-registration is only allowed for Client or Student roles. Mentor accounts require administrative provisioning.",
    }),
  }),
});

const signInSchema = z.object({
  email: z.string().email("Please provide a valid email address."),
  password: z.string().min(1, "Password is required."),
});

const DEMO_USERS: Record<string, { password: string; role: UserRole; fullName: string }> = {
  "sarah.jenkins@cybershield.demo": {
    password: "ClientDemo2026!",
    role: "client",
    fullName: "Sarah Jenkins",
  },
  "alex.rivera@student.demo": {
    password: "StudentDemo2026!",
    role: "student",
    fullName: "Alex Rivera",
  },
  "marcus.vance@mentor.demo": {
    password: "MentorDemo2026!",
    role: "mentor",
    fullName: "Marcus Vance",
  },
};

export interface AuthActionResult {
  success?: boolean;
  error?: string;
}

export async function signUpAction(
  prevState: AuthActionResult | null,
  formData: FormData
): Promise<AuthActionResult> {
  const rawData = {
    email: formData.get("email"),
    password: formData.get("password"),
    full_name: formData.get("full_name"),
    role: formData.get("role"),
  };

  const parsed = signUpSchema.safeParse(rawData);
  if (!parsed.success) {
    return {
      error: parsed.error.errors.map((e) => e.message).join(" "),
    };
  }

  const { email, password, full_name, role } = parsed.data;

  const authMode = getAuthMode();
  if (authMode === "unconfigured") {
    return { error: "Authentication is not configured. Contact the application administrator." };
  }

  if (authMode === "demo") {
    // Demo Mode Registration
    const cookieStore = cookies();
    cookieStore.set("pb_demo_role", role, { path: "/", httpOnly: true });
    cookieStore.set("pb_demo_name", full_name, { path: "/", httpOnly: true });
    cookieStore.set("pb_demo_email", email, { path: "/", httpOnly: true });

    redirect(`/${role}/dashboard`);
  }

  const supabase = createClient();
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: {
        full_name,
        role,
      },
    },
  });

  if (error) {
    return { error: error.message };
  }

  if (data?.user) {
    redirect(`/${role}/dashboard`);
  }

  return { success: true };
}

export async function signInAction(
  prevState: AuthActionResult | null,
  formData: FormData
): Promise<AuthActionResult> {
  const rawData = {
    email: formData.get("email"),
    password: formData.get("password"),
  };

  const parsed = signInSchema.safeParse(rawData);
  if (!parsed.success) {
    return {
      error: parsed.error.errors.map((e) => e.message).join(" "),
    };
  }

  const { email, password } = parsed.data;

  const authMode = getAuthMode();
  if (authMode === "unconfigured") {
    return { error: "Authentication is not configured. Contact the application administrator." };
  }

  if (authMode === "demo") {
    // Demo Mode Sign-in Matching
    const demoUser = DEMO_USERS[email.toLowerCase()];
    if (!demoUser || demoUser.password !== password) {
      return { error: "Invalid demo email or password." };
    }

    const cookieStore = cookies();
    cookieStore.set("pb_demo_role", demoUser.role, { path: "/", httpOnly: true, sameSite: "lax" });
    cookieStore.set("pb_demo_name", demoUser.fullName, { path: "/", httpOnly: true, sameSite: "lax" });
    cookieStore.set("pb_demo_email", email, { path: "/", httpOnly: true, sameSite: "lax" });

    redirect(`/${demoUser.role}/dashboard`);
  }

  const supabase = createClient();
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  });

  if (error) {
    return { error: error.message };
  }

  if (!data?.user) {
    return { error: "Authentication failed. Please verify credentials." };
  }

  // Retrieve user role from protected profiles table
  const { data: profile, error: profileError } = await supabase
    .from("profiles")
    .select("role")
    .eq("id", data.user.id)
    .single();

  if (profileError || !profile || !isUserRole(profile.role)) {
    await supabase.auth.signOut();
    return { error: "Your account profile is unavailable. Contact the application administrator." };
  }

  redirect(`/${profile.role}/dashboard`);
}

export async function signOutAction() {
  const cookieStore = cookies();
  cookieStore.delete("pb_demo_role");
  cookieStore.delete("pb_demo_name");
  cookieStore.delete("pb_demo_email");

  if (getAuthMode() === "supabase") {
    const supabase = createClient();
    await supabase.auth.signOut();
  }

  redirect("/login");
}
