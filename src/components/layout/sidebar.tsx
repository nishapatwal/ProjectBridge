"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { UserRole } from "@/types";
import { signOutAction } from "@/actions/auth";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Terminal, FolderKanban, Users2, Sparkles, BookOpen, LogOut } from "lucide-react";

interface SidebarProps {
  role: UserRole;
  userName?: string;
  userEmail?: string;
}

export function DashboardSidebar({ role, userName, userEmail }: SidebarProps) {
  const pathname = usePathname();

  const clientLinks = [
    { href: "/client/dashboard", label: "Dashboard", icon: FolderKanban },
    { href: "/client/requests", label: "My Requests", icon: BookOpen },
    { href: "/client/requests/new", label: "New Request", icon: Sparkles },
  ];

  const studentLinks = [
    { href: "/student/dashboard", label: "My Projects", icon: FolderKanban },
    { href: "/student/projects/new", label: "Add Project", icon: Sparkles },
  ];

  const mentorLinks = [
    { href: "/mentor/dashboard", label: "Overview", icon: FolderKanban },
    { href: "/mentor/requests", label: "Client Requests", icon: Users2 },
  ];

  const links = role === "client" ? clientLinks : role === "student" ? studentLinks : mentorLinks;

  // Highlight only the most specific matching link.
  const activeHref = links
    .filter((link) => pathname === link.href || pathname.startsWith(`${link.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;

  const roleLabel = role === "client" ? "Client" : role === "student" ? "Student" : "Mentor";
  const roleBadgeVariant = role === "client" ? "default" : role === "student" ? "secondary" : "success";

  return (
    <aside className="sticky top-0 flex h-screen w-64 shrink-0 flex-col border-r border-slate-800 bg-[#06080d]">
      <div className="flex items-center justify-between border-b border-slate-800/80 p-5">
        <Link href="/" className="flex items-center space-x-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg border border-indigo-500/30 bg-indigo-600/20 text-indigo-400">
            <Terminal className="h-4 w-4" />
          </div>
          <span className="text-base font-bold tracking-tight text-white">
            Project<span className="text-indigo-400">Bridge</span>
          </span>
        </Link>
        <Badge variant={roleBadgeVariant} className="px-2 py-0.5 text-[10px] font-bold uppercase">
          {role}
        </Badge>
      </div>

      <nav className="flex-1 space-y-1 overflow-y-auto p-4">
        <div className="px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500">Navigation</div>
        {links.map((link) => {
          const Icon = link.icon;
          const isActive = link.href === activeHref;
          return (
            <Link
              key={link.href}
              href={link.href}
              className={cn(
                "flex items-center space-x-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors",
                isActive
                  ? "border border-indigo-500/20 bg-indigo-600/15 font-semibold text-indigo-300"
                  : "text-slate-400 hover:bg-slate-900/60 hover:text-slate-200",
              )}
            >
              <Icon className={cn("h-4 w-4 shrink-0", isActive ? "text-indigo-400" : "text-slate-500")} />
              <span>{link.label}</span>
            </Link>
          );
        })}
      </nav>

      <div className="border-t border-slate-800/80 bg-slate-950/40 p-4">
        <div className="mb-3 flex items-center space-x-3">
          <div className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-700 bg-slate-800 text-xs font-semibold text-indigo-300">
            {userName ? userName.charAt(0) : "U"}
          </div>
          <div className="min-w-0 flex-1">
            <p className="truncate text-xs font-semibold text-white">{userName || "Active User"}</p>
            <p className="truncate text-[10px] text-slate-500">{userEmail || roleLabel}</p>
          </div>
        </div>

        <form action={signOutAction}>
          <Button
            type="submit"
            variant="ghost"
            size="sm"
            className="w-full justify-start px-2.5 text-xs text-slate-400 hover:bg-rose-500/10 hover:text-rose-300"
          >
            <LogOut className="mr-2 h-3.5 w-3.5" />
            Sign Out
          </Button>
        </form>
      </div>
    </aside>
  );
}
