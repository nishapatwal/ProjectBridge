import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { DashboardLayoutClient } from "@/components/layout/dashboard-layout";
import { isUserRole } from "@/types";
import { getAuthMode } from "@/lib/auth-config";

export default async function StudentLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const cookieStore = cookies();
  const roleCookie = cookieStore.get("pb_demo_role")?.value;
  const demoRole = isUserRole(roleCookie) ? roleCookie : undefined;
  const demoName = cookieStore.get("pb_demo_name")?.value || "Alex Rivera (Demo)";
  const demoEmail = cookieStore.get("pb_demo_email")?.value || "alex.rivera@student.demo";

  const authMode = getAuthMode();
  if (authMode === "demo") {
    if (!demoRole) {
      redirect("/login?next=/student/dashboard");
    }
    if (demoRole !== "student") {
      redirect("/access-denied");
    }

    return (
      <DashboardLayoutClient
        role="student"
        userName={demoName}
        userEmail={demoEmail}
      >
        {children}
      </DashboardLayoutClient>
    );
  }
  if (authMode === "unconfigured") redirect("/access-denied");

  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login?next=/student/dashboard");
  }

  const { data: profile } = await supabase
    .from("profiles")
    .select("role, full_name, email")
    .eq("id", user.id)
    .single();

  if (!profile || profile.role !== "student") {
    redirect("/access-denied");
  }

  return (
    <DashboardLayoutClient
      role="student"
      userName={profile?.full_name || user.user_metadata?.full_name}
      userEmail={profile?.email || user.email}
    >
      {children}
    </DashboardLayoutClient>
  );
}
