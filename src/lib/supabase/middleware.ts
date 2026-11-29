import { createServerClient, type CookieOptions } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { isUserRole, type UserRole } from "@/types";
import { getAuthMode } from "@/lib/auth-config";

export async function updateSession(request: NextRequest) {
  let response = NextResponse.next({
    request: {
      headers: request.headers,
    },
  });

  const authMode = getAuthMode();
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  const pathname = request.nextUrl.pathname;
  const isClientRoute = pathname.startsWith("/client");
  const isStudentRoute = pathname.startsWith("/student");
  const isMentorRoute = pathname.startsWith("/mentor");
  const isProtectedRoute = isClientRoute || isStudentRoute || isMentorRoute;
  const isAuthRoute = pathname === "/login" || pathname === "/signup";

  // Check demo session cookie for local demo testing
  const cookieRole = request.cookies.get("pb_demo_role")?.value;
  const demoRoleCookie: UserRole | undefined = isUserRole(cookieRole) ? cookieRole : undefined;

  if (authMode === "demo") {
    // Running in Demo Mode
    if (isProtectedRoute) {
      if (!demoRoleCookie) {
        const loginUrl = new URL("/login", request.url);
        loginUrl.searchParams.set("next", pathname);
        return NextResponse.redirect(loginUrl);
      }

      if (isClientRoute && demoRoleCookie !== "client") {
        return NextResponse.redirect(new URL("/access-denied", request.url));
      }
      if (isStudentRoute && demoRoleCookie !== "student") {
        return NextResponse.redirect(new URL("/access-denied", request.url));
      }
      if (isMentorRoute && demoRoleCookie !== "mentor") {
        return NextResponse.redirect(new URL("/access-denied", request.url));
      }
    }

    if (isAuthRoute && demoRoleCookie) {
      return NextResponse.redirect(
        new URL(`/${demoRoleCookie}/dashboard`, request.url)
      );
    }

    return response;
  }

  if (authMode === "unconfigured") {
    if (isProtectedRoute) {
      return NextResponse.redirect(new URL("/access-denied", request.url));
    }
    return response;
  }
  if (!supabaseUrl || !supabaseAnonKey) {
    return isProtectedRoute
      ? NextResponse.redirect(new URL("/access-denied", request.url))
      : response;
  }

  // Supabase live session evaluation
  const supabase = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      get(name: string) {
        return request.cookies.get(name)?.value;
      },
      set(name: string, value: string, options: CookieOptions) {
        request.cookies.set({ name, value, ...options });
        response = NextResponse.next({
          request: {
            headers: request.headers,
          },
        });
        response.cookies.set({ name, value, ...options });
      },
      remove(name: string, options: CookieOptions) {
        request.cookies.set({ name, value: "", ...options });
        response = NextResponse.next({
          request: {
            headers: request.headers,
          },
        });
        response.cookies.set({ name, value: "", ...options });
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (isProtectedRoute) {
    if (!user) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("next", pathname);
      return NextResponse.redirect(loginUrl);
    }

    // Fetch user profile role from protected profiles table
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .single();

    if (profileError || !profile || !isUserRole(profile.role)) {
      return NextResponse.redirect(new URL("/access-denied", request.url));
    }
    const userRole = profile.role;

    if (isClientRoute && userRole !== "client") {
      return NextResponse.redirect(new URL("/access-denied", request.url));
    }
    if (isStudentRoute && userRole !== "student") {
      return NextResponse.redirect(new URL("/access-denied", request.url));
    }
    if (isMentorRoute && userRole !== "mentor") {
      return NextResponse.redirect(new URL("/access-denied", request.url));
    }
  }

  if (isAuthRoute && user) {
    const { data: profile, error: profileError } = await supabase
      .from("profiles")
      .select("role")
      .eq("id", user.id)
      .single();

    if (profileError || !profile || !isUserRole(profile.role)) {
      return NextResponse.redirect(new URL("/access-denied", request.url));
    }
    const userRole = profile.role;
    return NextResponse.redirect(new URL(`/${userRole}/dashboard`, request.url));
  }

  return response;
}
